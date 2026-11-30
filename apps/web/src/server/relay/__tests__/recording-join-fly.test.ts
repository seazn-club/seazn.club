// Stage A Task 8: the replay join's Fly adapter (FlyRecordingJoiner) over a FlyClient whose fetch is a scripted Machines API and the
// Cloudflare fake (downloads). No network. What is proved here:
//   1. the job's command line and env (`joinMachineSpec`), and the job script itself, RUN under sh with stub ffmpeg and curl;
//   2. idempotency per jobKey: one Machine per key, its state read back on every later call, a failed key failed for good;
//      `discard` stops a running job and leaves a finished one alone;
//   3. the 4 h refusal: a part Cloudflare has no MP4 download for is refused before any call, and is final;
//   4. fix round 1, I4: the Machine's configuration holds a job token and the route's address — never a download link or an
//      upload signature — and the script passes the links and the ticket on standard input only, never on a command line.
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { log } from "@/server/logger";
import { verifyJoinToken } from "@/server/video/join-token";
import type { JoinPart } from "@/server/video/replay-ports";
import { FlyClient } from "../fly-client";
import { FakeIngest, FakeRecorder } from "../fakes";
import {
  JOIN_JOB_PATH, JOIN_MAX_PART_SECONDS, JOIN_SCRIPT, JOIN_VIDEO_METADATA_KEY, FlyRecordingJoiner, joinExitReason, joinKeyDigest, joinMachineName,
  joinMachineSpec,
} from "../recording-join-fly";
import { ENV_METADATA_KEY, SESSION_METADATA_KEY } from "../runner-fly";

const APP = "seazn-join-test";
const TOKEN = "fly-token-ZZ-9d1e";
const NOW = new Date("2026-11-30T10:00:00.000Z");
const SID = "11111111-1111-4111-8111-111111111111";
const VIDEO = "vid-joined-1";
const opts = (jobKey: string) => ({ jobKey, sessionId: SID, videoId: VIDEO });

/** A scripted Fly Machines API: create, list (metadata and include_deleted), get, events, destroy. */
function flyApi() {
  type M = { id: string; name: string; state: string; config: { env: Record<string, string>; metadata: Record<string, string>; init?: unknown; image: string }; events: unknown[] };
  const machines: M[] = [];
  const calls: { method: string; path: string }[] = [];
  const bodies: string[] = [];
  let createStatus = 200;
  const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    const method = init?.method ?? "GET";
    const path = url.pathname.replace(`/v1/apps/${APP}`, "");
    calls.push({ method, path: `${path}${url.search}` });
    if (init?.body) bodies.push(String(init.body));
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
  return { machines, calls, bodies, fetchImpl, exit, refuseCreates: (status: number) => { createStatus = status; } };
}

function world() {
  const api = flyApi();
  const recorder = new FakeRecorder();
  const client = new FlyClient({ token: TOKEN, app: APP, fetchImpl: api.fetchImpl, recorder, sleep: async () => {}, maxAttempts: 1 });
  const ingest = new FakeIngest({ clock: () => NOW.getTime() });
  const joiner = new FlyRecordingJoiner({ client, image: "registry.fly.io/seazn-join:test", region: "lhr", environment: "test", appUrl: "https://app.example.test/", ingest, now: () => NOW });
  const parts: JoinPart[] = ["v-a", "v-b"].map((uid, k) => {
    ingest.addVideo({ videoId: uid, inputId: "fake-in-1-x", createdAt: new Date(NOW.getTime() + k * 300_000).toISOString(), inProgress: false, durationSeconds: 1800 });
    return { uid, startedAt: new Date(NOW.getTime() + k * 300_000), durationSeconds: 1800 };
  });
  return { api, recorder, client, ingest, joiner, parts };
}

beforeEach(() => { vi.stubEnv("AUTH_SECRET", "test-auth-secret-for-join-tokens-0123456789"); });
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });

describe("FlyRecordingJoiner: the job's command line", () => {
  it("one shot, never restarted, gone when it exits; the script under the hard stop; only the token and the route in env", () => {
    const spec = joinMachineSpec({ jobKey: "s1:j0:v-a,v-b", image: "img:1", region: "lhr", environment: "stg", videoId: "vid-1", token: "tok.en", jobUrl: "https://app/x" });
    expect(spec.name).toBe(`join-${joinKeyDigest("s1:j0:v-a,v-b")}`);
    expect(spec.name).toMatch(/^join-[0-9a-f]{32}$/);
    expect(spec.config).toMatchObject({ image: "img:1", auto_destroy: true, restart: { policy: "no" }, guest: { cpus: 1, memory_mb: 2048, cpu_kind: "shared" } });
    expect(spec.config.init?.entrypoint).toEqual(["timeout", "7200", "/bin/sh", "-c", JOIN_SCRIPT]);
    expect(spec.config.env).toEqual({ JOIN_TOKEN: "tok.en", JOIN_JOB_URL: "https://app/x" });
    expect(spec.config.metadata).toEqual({ [SESSION_METADATA_KEY]: joinKeyDigest("s1:j0:v-a,v-b"), [ENV_METADATA_KEY]: "stg", [JOIN_VIDEO_METADATA_KEY]: "vid-1" });
    expect(JOIN_SCRIPT).toContain("-f concat -safe 0 -i pipe:0");
    expect(JOIN_SCRIPT).toContain("-c copy");
    expect(execFileSync("/bin/sh", ["-n", "-c", JOIN_SCRIPT]).toString(), "the script parses under sh").toBe("");
  });

  describe("the script, run under sh with stub ffmpeg and curl", () => {
    let dir: string;
    beforeEach(() => { dir = mkdtempSync(join(tmpdir(), "join-script-")); });
    afterEach(() => { rmSync(dir, { recursive: true, force: true }); });

    const MANIFEST = "part https://h/tok-1/downloads/default.mp4\npart https://h/tok-2/downloads/default.mp4\nendpoint https://video.example/tusupload\nheader AuthorizationSignature: sig-1\nheader VideoId: vid-1\n";

    /** Stubs on PATH. ffmpeg logs its args and its stdin (the list), and writes `joined` to its last arg (fails the copy when
     *  COPY_FAILS). curl logs its args and its stdin (the headers): a call with no -X is the manifest GET (MANIFEST, or a failure
     *  with NO_MANIFEST); a POST answers a relative Location (none when NO_LOCATION); a PATCH fails when PATCH_FAILS. */
    function run(env: Record<string, string> = {}) {
      const bin = join(dir, "bin");
      execFileSync("/bin/mkdir", ["-p", bin]);
      writeFileSync(join(bin, "ffmpeg"), [
        "#!/bin/sh",
        `printf 'ARGS %s\\n' "$*" >> "${dir}/ffmpeg.log"`,
        `cat > "${dir}/list.txt"`,
        `for a; do last="$a"; done`,
        `case "$*" in *"-c copy"*) [ -n "\${COPY_FAILS:-}" ] && exit 1 ;; esac`,
        `printf joined > "$last"`,
      ].join("\n"));
      writeFileSync(join(bin, "curl"), [
        "#!/bin/sh",
        `printf 'ARGS %s\\n' "$*" >> "${dir}/curl.log"`,
        `sed 's/^/STDIN /' >> "${dir}/curl.log"`,
        `case "$*" in`,
        `  *"-X POST"*) [ -n "\${NO_LOCATION:-}" ] && exit 0; printf 'HTTP/1.1 201 Created\\r\\nLocation: /tusupload/abc\\r\\n\\r\\n' ;;`,
        `  *"-X PATCH"*) [ -n "\${PATCH_FAILS:-}" ] && exit 22 ;;`,
        `  *) [ -n "\${NO_MANIFEST:-}" ] && exit 22; printf '%s' "$MANIFEST" ;;`,
        `esac`,
        "exit 0",
      ].join("\n"));
      chmodSync(join(bin, "ffmpeg"), 0o755);
      chmodSync(join(bin, "curl"), 0o755);
      const r = spawnSync("/bin/sh", ["-c", JOIN_SCRIPT], {
        env: { PATH: `${bin}:/usr/bin:/bin`, JOIN_TOKEN: "job-token-xyz", JOIN_JOB_URL: "https://app.example/api/internal/replay-join/job", MANIFEST, ...env } as unknown as NodeJS.ProcessEnv,
      });
      const read = (f: string) => { try { return readFileSync(join(dir, f), "utf8"); } catch { return ""; } };
      return { code: r.status, stdout: r.stdout.toString(), stderr: r.stderr.toString(), ffmpeg: read("ffmpeg.log"), curl: read("curl.log"), list: read("list.txt") };
    }

    it("fetches its manifest with the token, joins the parts in order with -c copy, uploads with the ticket's headers — exit 0, silent", () => {
      const r = run();
      expect(r.code).toBe(0);
      expect(r.list, "the concat list arrives on ffmpeg's stdin, in order").toBe("file 'https://h/tok-1/downloads/default.mp4'\nfile 'https://h/tok-2/downloads/default.mp4'\n");
      expect(r.ffmpeg.trim().split("\n"), "one ffmpeg run: the copy join").toHaveLength(1);
      expect(r.ffmpeg).toContain("-f concat -safe 0 -i pipe:0");
      expect(r.curl).toContain("ARGS -fsS -H @- https://app.example/api/internal/replay-join/job");
      expect(r.curl).toContain("STDIN Authorization: Bearer job-token-xyz");
      expect(r.curl).toMatch(/ARGS -fsS -o \/dev\/null -D - -X POST -H @- https:\/\/video\.example\/tusupload/);
      expect(r.curl).toContain("STDIN AuthorizationSignature: sig-1");
      expect(r.curl).toContain("STDIN Upload-Length: 6");
      expect(r.curl, "a relative Location is made absolute on the endpoint's host").toMatch(/ARGS -fsS -o \/dev\/null -X PATCH -H @- -T \S+ https:\/\/video\.example\/tusupload\/abc/);
      expect(r.curl).toContain("STDIN Upload-Offset: 0");
      // I4: no link, signature or token on any command line — only on standard input.
      const args = [...r.curl.split("\n"), ...r.ffmpeg.split("\n")].filter((l) => l.startsWith("ARGS"));
      for (const secret of ["tok-1", "tok-2", "sig-1", "job-token-xyz"]) for (const a of args) expect(a, "a command line").not.toContain(secret);
      expect([r.stdout, r.stderr], "the job prints nothing (a URL in its log would be a leak)").toEqual(["", ""]);
    });

    it("re-encodes only when the copy is refused; each failing step has its own exit code", () => {
      const copyRefused = run({ COPY_FAILS: "1" });
      expect(copyRefused.code).toBe(0);
      const runs = copyRefused.ffmpeg.trim().split("\n");
      expect(runs).toHaveLength(2);
      expect(runs[1]).toContain("-c:v libx264");
      expect(run({ NO_MANIFEST: "1" }).code, "the route refused the token").toBe(30);
      expect(run({ MANIFEST: "nothing useful\n" }).code, "not a manifest").toBe(31);
      expect(run({ NO_LOCATION: "1" }).code, "the upload was not created").toBe(20);
      expect(run({ PATCH_FAILS: "1" }).code, "the upload did not complete").toBe(21);
      expect([joinExitReason("destroyed", { exitCode: 20, oomKilled: null }), joinExitReason("destroyed", { exitCode: 21, oomKilled: false }),
        joinExitReason("destroyed", { exitCode: 10, oomKilled: false }), joinExitReason("destroyed", { exitCode: 124, oomKilled: false }),
        joinExitReason("destroyed", { exitCode: 30, oomKilled: false }), joinExitReason("destroyed", { exitCode: 3, oomKilled: false }),
        joinExitReason("failed", null), joinExitReason("destroyed", { exitCode: 137, oomKilled: true })])
        .toEqual(["upload_refused", "upload_incomplete", "join_refused", "timed_out", "token_refused", "exit_3", "machine_failed", "out_of_memory"]);
    });
  });
});

describe("FlyRecordingJoiner: idempotent per jobKey", () => {
  it("the first call starts ONE job (downloads, Machine); later calls with the key read it back: inprogress, then ready, never a second Machine", async () => {
    const w = world();
    const key = `${SID}:j0:v-a,v-b`;
    expect(await w.joiner.join(w.parts, opts(key))).toEqual({ state: "inprogress" });
    expect(w.api.machines).toHaveLength(1);
    const m = w.api.machines[0]!;
    expect(m.name).toBe(joinMachineName(key));
    expect(w.ingest.downloadCalls, "each part's download, in order").toEqual(["v-a", "v-b"]);
    expect(m.config.env.JOIN_JOB_URL).toBe(`https://app.example.test${JOIN_JOB_PATH}`);
    expect(m.config.metadata[JOIN_VIDEO_METADATA_KEY]).toBe(VIDEO);

    expect(await w.joiner.join(w.parts, opts(key))).toEqual({ state: "inprogress" });
    w.api.exit(m.name, 0);
    expect(await w.joiner.join(w.parts, opts(key))).toEqual({ state: "ready", source: { kind: "hosted", videoId: VIDEO } });
    expect(await w.joiner.join(w.parts, opts(key)), "asked again: the same answer").toEqual({ state: "ready", source: { kind: "hosted", videoId: VIDEO } });
    expect(w.api.calls.filter((c) => c.method === "POST")).toHaveLength(1);
    expect(w.ingest.downloadCalls, "no second download").toHaveLength(2);
  });

  it("a download still being made answers inprogress and starts nothing; a stop not yet recorded is not an answer", async () => {
    const w = world();
    w.ingest.scriptDownload("v-b", ["inprogress"]);
    expect(await w.joiner.join(w.parts, opts("k"))).toEqual({ state: "inprogress" });
    expect(w.api.machines).toHaveLength(0);
    expect(await w.joiner.join(w.parts, opts("k"))).toEqual({ state: "inprogress" });
    expect(w.api.machines).toHaveLength(1);
    w.api.exit(w.api.machines[0]!.name, null, { state: "stopped" });
    expect(await w.joiner.join(w.parts, opts("k")), "stopped with no exit recorded yet (F-007)").toEqual({ state: "inprogress" });
  });

  it("a failed job answers failed with its reason (final only when the join itself refused), and stays failed for that key; the video is never touched", async () => {
    const w = world();
    await w.joiner.join(w.parts, opts("k1"));
    w.api.exit(w.api.machines[0]!.name, 21);
    expect(await w.joiner.join(w.parts, opts("k1"))).toEqual({ state: "failed", reason: "upload_incomplete", final: false });
    expect(await w.joiner.join(w.parts, opts("k1"))).toEqual({ state: "failed", reason: "upload_incomplete", final: false });
    expect(w.api.machines).toHaveLength(1);
    await w.joiner.join(w.parts, opts("k2"));
    w.api.exit(w.api.machines[1]!.name, 10);
    expect(await w.joiner.join(w.parts, opts("k2"))).toEqual({ state: "failed", reason: "join_refused", final: true });
    expect(w.api.calls.some((c) => c.path.includes("videos")), "no replay-host call").toBe(false);
  });

  it("discard stops a running job, once; a finished job or a key with none is left alone", async () => {
    const w = world();
    await w.joiner.join(w.parts, opts("k"));
    await w.joiner.discard("k");
    expect(w.api.machines[0]!.state).toBe("destroyed");
    const deletes = () => w.api.calls.filter((c) => c.method === "DELETE").length;
    expect(deletes()).toBe(1);
    await w.joiner.discard("k");
    await w.joiner.discard("none");
    expect(deletes(), "nothing more to stop").toBe(1);
  });

  it("final review M5: discard gives up at its timeoutMs, so a hung provider cannot hold the sweep", async () => {
    const w = world();
    vi.spyOn(w.client, "listMachines").mockReturnValue(new Promise(() => {}));
    const t0 = Date.now();
    await expect(w.joiner.discard("k", { timeoutMs: 25 })).rejects.toThrow(/gave up after 25 ms/);
    expect(Date.now() - t0, "bounded by the caller's timeout, not the client's deadline").toBeLessThan(2_000);
  });

  it("a create Fly refuses throws; a 409 is the other call's job (inprogress)", async () => {
    const w = world();
    w.api.refuseCreates(500);
    await expect(w.joiner.join(w.parts, opts("k"))).rejects.toThrow();
    w.api.refuseCreates(200);
    await w.joiner.join(w.parts, opts("k"));
    // The listing misses the Machine (Fly's list-consistency window): the create 409s on its name, and that job is the answer.
    vi.spyOn(w.client, "listMachines").mockResolvedValueOnce([]);
    expect(await w.joiner.join(w.parts, opts("k"))).toEqual({ state: "inprogress" });
    expect(w.api.machines).toHaveLength(1);
  });

  it("fewer than two parts is a caller's bug: refused before any call", async () => {
    const w = world();
    await expect(w.joiner.join(w.parts.slice(0, 1), opts("k"))).rejects.toBeInstanceOf(RangeError);
    expect(w.api.calls).toEqual([]);
  });
});

describe("FlyRecordingJoiner: a recording over 4 h", () => {
  it("is refused at once (failed, part_over_download_limit, final): no download, no Machine — the parts are kept", async () => {
    const w = world();
    expect(JOIN_MAX_PART_SECONDS).toBe(14_400);
    const del = vi.spyOn(w.ingest, "deleteVideo");
    const long = [w.parts[0]!, { ...w.parts[1]!, durationSeconds: 14_401 }];
    expect(await w.joiner.join(long, opts("k"))).toEqual({ state: "failed", reason: "part_over_download_limit", final: true });
    expect([w.ingest.downloadCalls, w.api.calls.filter((c) => c.method === "POST")]).toEqual([[], []]);
    expect(del).not.toHaveBeenCalled();
    // Exactly 4 h is still downloadable.
    expect(await w.joiner.join([w.parts[0]!, { ...w.parts[1]!, durationSeconds: 14_400 }], opts("k2"))).toEqual({ state: "inprogress" });
  });
});

describe("FlyRecordingJoiner: I4 — the Machine's configuration carries no link and no signature", () => {
  it("only a job token (expiring at the deadline, naming the job) and the route's address; nothing signed in any request body, log line or record", async () => {
    const lines: string[] = [];
    for (const level of ["info", "warn", "error"] as const) {
      vi.spyOn(log, level).mockImplementation(((...args: unknown[]) => { lines.push(JSON.stringify(args)); }) as never);
    }
    const w = world();
    const key = `${SID}:j0:v-a,v-b`;
    await w.joiner.join(w.parts, opts(key));
    const config = JSON.stringify(w.api.machines[0]!.config);
    for (const banned of ["downloads/default.mp4", "fake.v-a", "fake.v-b", "Signature", "tusupload", TOKEN]) expect(config, "the Machine's config").not.toContain(banned);
    // The token expires 2 h after the fixed NOW; verify it at NOW, not on the wall clock (CI ran past 12:00Z and saw it expired).
    vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
    const claims = await verifyJoinToken(w.api.machines[0]!.config.env.JOIN_TOKEN!).finally(() => vi.useRealTimers());
    expect(claims).toEqual({ sid: SID, jobKey: key, videoId: VIDEO, uids: ["v-a", "v-b"], exp: Math.floor(NOW.getTime() / 1000) + 7200 });
    const jobToken = w.api.machines[0]!.config.env.JOIN_TOKEN!;
    expect(lines.length, "PREMISE: the start was logged").toBeGreaterThan(0);
    for (const line of lines) for (const secret of [jobToken, TOKEN]) expect(line, "a log line").not.toContain(secret);
    expect(JSON.stringify(w.recorder.calls), "a provider-call record").not.toContain(jobToken);
  });
});
