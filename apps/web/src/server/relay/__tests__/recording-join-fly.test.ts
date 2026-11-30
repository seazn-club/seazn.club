// Stage A Task 8: the replay join's Fly adapter (FlyRecordingJoiner) over a FlyClient whose fetch is a scripted Machines API, the
// Cloudflare fake (downloads and tokens) and the replay fake (the upload ticket). No network. What is proved here:
//   1. the job's command line and env (`joinMachineSpec`), and the job script itself, RUN under sh with stub ffmpeg and curl;
//   2. idempotency per jobKey: one Machine per key, its state read back on every later call, a failed key failed for good;
//   3. the 4 h refusal: a part Cloudflare has no MP4 download for is refused before any call;
//   4. no secret (a signed download URL's token, the upload ticket's signature) in a log line, a provider-call record or an error.
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { log } from "@/server/logger";
import { createPlaybackTokenCache } from "@/server/video/cf-playback";
import { FakeReplayHost } from "@/server/video/replay-fake";
import type { JoinPart } from "@/server/video/replay-ports";
import { FlyClient } from "../fly-client";
import { FakeIngest, FakeRecorder } from "../fakes";
import {
  JOIN_DEADLINE_SECONDS, JOIN_MAX_PART_SECONDS, JOIN_SCRIPT, JOIN_VIDEO_METADATA_KEY, FlyRecordingJoiner, joinExitReason, joinKeyDigest,
  joinMachineName, joinMachineSpec,
} from "../recording-join-fly";
import { ENV_METADATA_KEY, SESSION_METADATA_KEY } from "../runner-fly";

const APP = "seazn-join-test";
const TOKEN = "fly-token-ZZ-9d1e";
const NOW = new Date("2026-11-30T10:00:00.000Z");
const INTO = { collectionId: "col-1", title: "seazn:s1:v-a" };

/** A scripted Fly Machines API: create, list (metadata and include_deleted), get, events, destroy. */
function flyApi() {
  type M = { id: string; name: string; state: string; config: { env: Record<string, string>; metadata: Record<string, string>; init?: unknown; image: string }; events: unknown[] };
  const machines: M[] = [];
  const calls: { method: string; path: string }[] = [];
  let createStatus = 200;
  const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    const method = init?.method ?? "GET";
    const path = url.pathname.replace(`/v1/apps/${APP}`, "");
    calls.push({ method, path: `${path}${url.search}` });
    if (method === "POST" && path === "/machines") {
      if (createStatus !== 200) return json(createStatus, { error: "nope" });
      const body = JSON.parse(String(init!.body)) as { name: string; config: M["config"] };
      if (machines.some((m) => m.name === body.name && m.state !== "destroyed")) return json(409, { error: `already_exists: unique machine name violation, machine ID m-x already exists with name "${body.name}"` });
      const m: M = { id: `m-${machines.length + 1}`, name: body.name, state: "started", config: body.config, events: [] };
      machines.push(m);
      return json(200, m);
    }
    if (method === "GET" && path === "/machines") {
      const wantDeleted = url.searchParams.get("include_deleted") === "true";
      const meta = [...url.searchParams.entries()].filter(([k]) => k.startsWith("metadata.")).map(([k, v]) => [k.slice(9), v] as const);
      return json(200, machines.filter((m) => (wantDeleted || m.state !== "destroyed") && meta.every(([k, v]) => m.config.metadata[k] === v)));
    }
    const events = /^\/machines\/([^/]+)\/events$/.exec(path);
    if (method === "GET" && events) return json(200, machines.find((m) => m.id === events[1])?.events ?? []);
    const one = /^\/machines\/([^/]+)$/.exec(path);
    if (one && method === "DELETE") {
      const m = machines.find((x) => x.id === one[1]);
      if (m) m.state = "destroyed";
      return json(200, { ok: true });
    }
    if (one && method === "GET") {
      const m = machines.find((x) => x.id === one[1]);
      return m ? json(200, m) : json(404, { error: "not found" });
    }
    return json(500, { error: `unscripted ${method} ${path}` });
  }) as typeof fetch;
  /** The job ended: destroyed (auto_destroy), its exit recorded. */
  const exit = (name: string, code: number | null, o: { state?: string } = {}) => {
    const m = machines.find((x) => x.name === name)!;
    m.state = o.state ?? "destroyed";
    m.events = code === null ? [] : [{ type: "start", timestamp: 1 }, { type: "exit", timestamp: 2, request: { exit_event: { exit_code: code } } }];
  };
  return { machines, calls, fetchImpl, exit, refuseCreates: (status: number) => { createStatus = status; } };
}

function world() {
  const api = flyApi();
  const recorder = new FakeRecorder();
  const client = new FlyClient({ token: TOKEN, app: APP, fetchImpl: api.fetchImpl, recorder, sleep: async () => {}, maxAttempts: 1 });
  const ingest = new FakeIngest({ clock: () => NOW.getTime() });
  const host = new FakeReplayHost({ idPrefix: "joined" });
  const joiner = new FlyRecordingJoiner({
    client, image: "registry.fly.io/seazn-join:test", region: "lhr", environment: "test", ingest, tokenCache: createPlaybackTokenCache(), replay: host,
    now: () => NOW,
  });
  const parts: JoinPart[] = ["v-a", "v-b"].map((uid, k) => {
    ingest.addVideo({ videoId: uid, inputId: "fake-in-1-x", createdAt: new Date(NOW.getTime() + k * 300_000).toISOString(), inProgress: false, durationSeconds: 1800 });
    return { uid, startedAt: new Date(NOW.getTime() + k * 300_000), durationSeconds: 1800 };
  });
  return { api, recorder, client, ingest, host, joiner, parts };
}

beforeEach(() => { vi.stubEnv("STREAM_PLAYBACK_HOST", "customer-join.example.test"); });
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });

describe("FlyRecordingJoiner: the job's command line", () => {
  it("one shot, never restarted, gone when it exits; the script under the hard stop; the URLs, ticket and video in env and metadata", () => {
    const spec = joinMachineSpec({
      jobKey: "s1:a0:v-a,v-b", image: "img:1", region: "lhr", environment: "stg", partUrls: ["https://h/t1/downloads/default.mp4", "https://h/t2/downloads/default.mp4"],
      upload: { videoId: "vid-1", endpoint: "https://up.example/tus", headers: { A: "1", B: "two" } },
    });
    expect(spec.name).toBe(`join-${joinKeyDigest("s1:a0:v-a,v-b")}`);
    expect(spec.name).toMatch(/^join-[0-9a-f]{32}$/);
    expect(spec.config).toMatchObject({ image: "img:1", auto_destroy: true, restart: { policy: "no" }, guest: { cpus: 1, memory_mb: 2048, cpu_kind: "shared" } });
    expect(spec.config.init?.entrypoint).toEqual(["timeout", "7200", "/bin/sh", "-c", JOIN_SCRIPT]);
    expect(JOIN_DEADLINE_SECONDS).toBe(7200);
    expect(spec.config.env).toEqual({
      JOIN_PART_URLS: "https://h/t1/downloads/default.mp4\nhttps://h/t2/downloads/default.mp4",
      JOIN_UPLOAD_ENDPOINT: "https://up.example/tus",
      JOIN_UPLOAD_HEADERS: "A: 1\nB: two",
    });
    expect(spec.config.metadata).toEqual({ [SESSION_METADATA_KEY]: joinKeyDigest("s1:a0:v-a,v-b"), [ENV_METADATA_KEY]: "stg", [JOIN_VIDEO_METADATA_KEY]: "vid-1" });
    expect(JOIN_SCRIPT).toContain("-f concat -safe 0");
    expect(JOIN_SCRIPT).toContain("-c copy");
    expect(execFileSync("/bin/sh", ["-n", "-c", JOIN_SCRIPT]).toString(), "the script parses under sh").toBe("");
  });

  describe("the script, run under sh with stub ffmpeg and curl", () => {
    let dir: string;
    beforeEach(() => { dir = mkdtempSync(join(tmpdir(), "join-script-")); });
    afterEach(() => { rmSync(dir, { recursive: true, force: true }); });

    /** Stubs on PATH: ffmpeg logs its args and writes `joined` to its last arg (fails the copy when COPY_FAILS); curl logs its args,
     *  answers the POST with a Location header (none when NO_LOCATION), and fails the PATCH when PATCH_FAILS. */
    function run(env: Record<string, string> = {}) {
      const bin = join(dir, "bin");
      execFileSync("/bin/mkdir", ["-p", bin]);
      writeFileSync(join(bin, "ffmpeg"), [
        "#!/bin/sh",
        `printf '%s\\n' "$*" >> "${dir}/ffmpeg.log"`,
        `for a; do last="$a"; done`,
        `case "$*" in *"-c copy"*) [ -n "\${COPY_FAILS:-}" ] && exit 1 ;; esac`,
        `cp "$(printf '%s' "$*" | sed -n 's/.* -i \\([^ ]*\\) .*/\\1/p')" "${dir}/list.txt"`,
        `printf joined > "$last"`,
      ].join("\n"));
      writeFileSync(join(bin, "curl"), [
        "#!/bin/sh",
        `printf '%s\\n' "$*" >> "${dir}/curl.log"`,
        `case "$*" in *"-X POST"*) [ -n "\${NO_LOCATION:-}" ] && exit 0; printf 'HTTP/1.1 201 Created\\r\\nLocation: /tusupload/abc\\r\\n\\r\\n' ;; *"-X PATCH"*) [ -n "\${PATCH_FAILS:-}" ] && exit 22 ;; esac`,
        "exit 0",
      ].join("\n"));
      chmodSync(join(bin, "ffmpeg"), 0o755);
      chmodSync(join(bin, "curl"), 0o755);
      const r = spawnSync("/bin/sh", ["-c", JOIN_SCRIPT], {
        env: {
          PATH: `${bin}:/usr/bin:/bin`, JOIN_PART_URLS: "https://h/tok-1/downloads/default.mp4\nhttps://h/tok-2/downloads/default.mp4",
          JOIN_UPLOAD_ENDPOINT: "https://video.example/tusupload", JOIN_UPLOAD_HEADERS: "AuthorizationSignature: sig-1\nVideoId: vid-1", ...env,
        } as unknown as NodeJS.ProcessEnv,
      });
      const read = (f: string) => { try { return readFileSync(join(dir, f), "utf8"); } catch { return ""; } };
      return { code: r.status, stdout: r.stdout.toString(), stderr: r.stderr.toString(), ffmpeg: read("ffmpeg.log"), curl: read("curl.log"), list: read("list.txt") };
    }

    it("joins the parts in the order given with -c copy, then creates and sends the upload with the ticket's headers: exit 0, and says nothing", () => {
      const r = run();
      expect(r.code).toBe(0);
      expect(r.list).toBe("file 'https://h/tok-1/downloads/default.mp4'\nfile 'https://h/tok-2/downloads/default.mp4'\n");
      expect(r.ffmpeg.trim().split("\n"), "one ffmpeg run: the copy join").toHaveLength(1);
      expect(r.ffmpeg).toContain("-f concat -safe 0 -i");
      expect(r.ffmpeg).toContain("-c copy");
      const [post, patch] = r.curl.trim().split("\n");
      expect(post).toContain("-X POST -H Tus-Resumable: 1.0.0 -H AuthorizationSignature: sig-1 -H VideoId: vid-1 -H Upload-Length: 6");
      expect(post).toContain("https://video.example/tusupload");
      expect(patch).toContain("-X PATCH -H Tus-Resumable: 1.0.0 -H AuthorizationSignature: sig-1 -H VideoId: vid-1 -H Upload-Offset: 0");
      expect(patch, "a relative Location is made absolute on the endpoint's host").toContain("https://video.example/tusupload/abc");
      expect([r.stdout, r.stderr], "the job prints nothing (a URL in its log would be a leak)").toEqual(["", ""]);
    });

    it("re-encodes only when the copy is refused; each failing step has its own exit code", () => {
      const copyRefused = run({ COPY_FAILS: "1" });
      expect(copyRefused.code).toBe(0);
      const runs = copyRefused.ffmpeg.trim().split("\n");
      expect(runs).toHaveLength(2);
      expect(runs[1]).toContain("-c:v libx264");
      expect(run({ NO_LOCATION: "1" }).code, "the upload was not created").toBe(20);
      expect(run({ PATCH_FAILS: "1" }).code, "the upload did not complete").toBe(21);
      expect([joinExitReason("destroyed", { exitCode: 20, oomKilled: null }), joinExitReason("destroyed", { exitCode: 21, oomKilled: false }),
        joinExitReason("destroyed", { exitCode: 10, oomKilled: false }), joinExitReason("destroyed", { exitCode: 124, oomKilled: false }),
        joinExitReason("destroyed", { exitCode: 3, oomKilled: false }), joinExitReason("failed", null), joinExitReason("destroyed", { exitCode: 137, oomKilled: true })])
        .toEqual(["upload_refused", "upload_incomplete", "join_refused", "timed_out", "exit_3", "machine_failed", "out_of_memory"]);
    });
  });
});

describe("FlyRecordingJoiner: idempotent per jobKey", () => {
  it("the first call starts ONE job (downloads, tokens, ticket, Machine); later calls with the key read it back: inprogress, then ready, never a second Machine", async () => {
    const w = world();
    const key = "s1:a0:v-a,v-b";
    expect(await w.joiner.join(w.parts, { jobKey: key, into: INTO })).toEqual({ state: "inprogress" });
    expect(w.api.machines).toHaveLength(1);
    const m = w.api.machines[0]!;
    expect(m.name).toBe(joinMachineName(key));
    expect(w.ingest.downloadCalls, "each part's download, in order").toEqual(["v-a", "v-b"]);
    const urls = m.config.env.JOIN_PART_URLS!.split("\n");
    expect(urls.map((u) => new URL(u).pathname.split("/")[1]!.split(".")[1]), "the URLs are the parts', in the order given").toEqual(["v-a", "v-b"]);
    expect(urls.every((u) => /^https:\/\/customer-join\.example\.test\/fake\.v-[ab]\.\d+\.dl\/downloads\/default\.mp4$/.test(u))).toBe(true);
    const videoId = m.config.metadata[JOIN_VIDEO_METADATA_KEY]!;
    expect(w.host.videoIds(), "the ticket's video, made once").toEqual([videoId]);
    expect((await w.host.video(videoId)).title).toBe(INTO.title);

    expect(await w.joiner.join(w.parts, { jobKey: key, into: INTO })).toEqual({ state: "inprogress" });
    w.api.exit(m.name, 0);
    expect(await w.joiner.join(w.parts, { jobKey: key, into: INTO })).toEqual({ state: "ready", source: { kind: "hosted", videoId } });
    expect(await w.joiner.join(w.parts, { jobKey: key, into: INTO }), "asked again: the same answer").toEqual({ state: "ready", source: { kind: "hosted", videoId } });
    expect(w.api.calls.filter((c) => c.method === "POST")).toHaveLength(1);
    expect(w.host.uploadsMade).toBe(1);
    expect(w.ingest.downloadCalls, "no second download").toHaveLength(2);
  });

  it("a download still being made answers inprogress and starts nothing; a stop not yet recorded is not an answer", async () => {
    const w = world();
    w.ingest.scriptDownload("v-b", ["inprogress"]);
    expect(await w.joiner.join(w.parts, { jobKey: "k", into: INTO })).toEqual({ state: "inprogress" });
    expect([w.api.machines.length, w.host.uploadsMade]).toEqual([0, 0]);
    expect(await w.joiner.join(w.parts, { jobKey: "k", into: INTO })).toEqual({ state: "inprogress" });
    expect(w.api.machines).toHaveLength(1);
    w.api.exit(w.api.machines[0]!.name, null, { state: "stopped" });
    expect(await w.joiner.join(w.parts, { jobKey: "k", into: INTO }), "stopped with no exit recorded yet (F-007)").toEqual({ state: "inprogress" });
  });

  it("a failed job answers failed with its reason, removes its video, and stays failed for that key; a new key starts a new job", async () => {
    const w = world();
    await w.joiner.join(w.parts, { jobKey: "k1", into: INTO });
    const first = w.api.machines[0]!;
    w.api.exit(first.name, 21);
    expect(await w.joiner.join(w.parts, { jobKey: "k1", into: INTO })).toEqual({ state: "failed", reason: "upload_incomplete" });
    expect(w.host.videoIds(), "the half-made video is removed").toEqual([]);
    expect(await w.joiner.join(w.parts, { jobKey: "k1", into: INTO })).toEqual({ state: "failed", reason: "upload_incomplete" });
    expect(w.api.machines).toHaveLength(1);
    expect(await w.joiner.join(w.parts, { jobKey: "k2", into: INTO })).toEqual({ state: "inprogress" });
    expect(w.api.machines.map((m) => m.name)).toEqual([joinMachineName("k1"), joinMachineName("k2")]);
  });

  it("a create Fly refuses removes the ticket's video and throws; a 409 is the other call's job (inprogress)", async () => {
    const w = world();
    w.api.refuseCreates(500);
    await expect(w.joiner.join(w.parts, { jobKey: "k", into: INTO })).rejects.toThrow();
    expect([w.host.uploadsMade, w.host.videoIds()]).toEqual([1, []]);
    w.api.refuseCreates(200);
    await w.joiner.join(w.parts, { jobKey: "k", into: INTO });
    // The listing misses the Machine (Fly's list-consistency window): the create 409s on its name, and that job is the answer.
    const listMachines = vi.spyOn(w.client, "listMachines").mockResolvedValueOnce([]);
    expect(await w.joiner.join(w.parts, { jobKey: "k", into: INTO })).toEqual({ state: "inprogress" });
    expect(listMachines).toHaveBeenCalled();
    expect(w.api.machines).toHaveLength(1);
    expect(w.host.videoIds(), "the spare ticket's video is removed").toHaveLength(1);
  });

  it("fewer than two parts is a caller's bug: refused before any call", async () => {
    const w = world();
    await expect(w.joiner.join(w.parts.slice(0, 1), { jobKey: "k", into: INTO })).rejects.toBeInstanceOf(RangeError);
    expect(w.api.calls).toEqual([]);
  });
});

describe("FlyRecordingJoiner: a recording over 4 h", () => {
  it("is refused at once (failed, part_over_download_limit): no download, no ticket, no Machine — the parts are kept", async () => {
    const w = world();
    expect(JOIN_MAX_PART_SECONDS).toBe(14_400);
    const del = vi.spyOn(w.ingest, "deleteVideo");
    const long = [w.parts[0]!, { ...w.parts[1]!, durationSeconds: 14_401 }];
    expect(await w.joiner.join(long, { jobKey: "k", into: INTO })).toEqual({ state: "failed", reason: "part_over_download_limit" });
    expect([w.ingest.downloadCalls, w.host.uploadsMade, w.api.calls.filter((c) => c.method === "POST")]).toEqual([[], 0, []]);
    expect(del).not.toHaveBeenCalled();
    // Exactly 4 h is still downloadable.
    expect(await w.joiner.join([w.parts[0]!, { ...w.parts[1]!, durationSeconds: 14_400 }], { jobKey: "k2", into: INTO })).toEqual({ state: "inprogress" });
  });
});

describe("FlyRecordingJoiner: no secret in a log line, a record or an error", () => {
  it("through a start, a failed job and a refused create: no download token, no ticket signature, no Fly token anywhere", async () => {
    const lines: string[] = [];
    for (const level of ["info", "warn", "error"] as const) {
      vi.spyOn(log, level).mockImplementation(((...args: unknown[]) => { lines.push(JSON.stringify(args)); }) as never);
    }
    const w = world();
    const errors: string[] = [];
    await w.joiner.join(w.parts, { jobKey: "k1", into: INTO });
    const m = w.api.machines[0]!;
    const secrets = [
      ...m.config.env.JOIN_PART_URLS!.split("\n").map((u) => new URL(u).pathname.split("/")[1]!),   // the download tokens
      ...m.config.env.JOIN_UPLOAD_HEADERS!.split("\n").map((h) => h.split(": ")[1]!).filter((v) => v.startsWith("ticket-")),   // the ticket
      TOKEN,
    ];
    expect(secrets.length, "PREMISE: two tokens, one ticket and the Fly token").toBe(4);
    w.api.exit(m.name, 20);
    await w.joiner.join(w.parts, { jobKey: "k1", into: INTO });
    w.api.refuseCreates(500);
    await w.joiner.join(w.parts, { jobKey: "k2", into: INTO }).catch((e: unknown) => { errors.push(String(e), JSON.stringify(e)); });
    expect(lines.length, "PREMISE: the start, the failure and the refused create were logged").toBeGreaterThanOrEqual(3);
    expect(errors.length, "PREMISE: the refused create threw").toBe(2);
    const records = JSON.stringify(w.recorder.calls);
    expect(w.recorder.calls.length, "PREMISE: the calls were recorded").toBeGreaterThan(0);
    for (const secret of secrets) {
      for (const line of lines) expect(line, "a log line").not.toContain(secret);
      expect(records, "a provider-call record").not.toContain(secret);
      for (const e of errors) expect(e, "an error").not.toContain(secret);
    }
  });
});
