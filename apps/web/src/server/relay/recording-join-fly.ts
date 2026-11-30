// server/relay/recording-join-fly.ts — the replay join behind RecordingJoiner (Stage A Task 8): one Fly Machine per job that
// downloads each part's Cloudflare MP4, joins them with `ffmpeg -f concat -c copy` (a re-encode only if the copy is refused), and
// uploads the result into the replay-host video the caller made. The ruling (progress ledger, "Task 8 Step 1",
// task-8-join-check.md): neither Cloudflare Stream (a clip takes one source) nor Bunny (a fetch takes one URL) joins, so the join is
// ours, at about $0.10 per joined match hour.
//
// THE JOB'S IDENTITY is its `jobKey` (the caller's: it moves only when a join failed). The Machine is named
// `joinMachineName(jobKey)` and carries the key's digest as its session metadata (the client's create lookup, and ours), so a sweep
// that asks again lists the Machine by it and reads its state — never a second Machine for one key. `include_deleted`: the job is
// created `auto_destroy`, so a finished job is a DESTROYED Machine whose exit Fly still answers (C1 measured a destroyed Machine's
// GET and events). How long Fly keeps a destroyed Machine listed is UNMEASURED (Task 9 staging item); a job Fly stopped listing
// reads as none, and the caller's deadline (fix round 1, I2) turns that into a failed attempt.
//   * running, starting, stopping                 → `inprogress`.
//   * finished with exit 0                        → `ready`: the caller's video.
//   * finished otherwise, or failed to launch     → `failed{reason, final}`: the Machine destroyed if it is not already. The
//                                                    video is the caller's (it made it) and never touched here. `final` when the
//                                                    join itself refused the parts (no other attempt can do better).
//   * none for the key                            → the job is started (below) and answers `inprogress`.
// STARTING A JOB: a part longer than JOIN_MAX_PART_SECONDS is refused at once (`failed{part_over_download_limit, final}`:
// Cloudflare has no MP4 download for a live recording over 4 h; the parts are kept). Each part's download is asked for
// (`inprogress` until every one is ready), then the Machine is made.
//
// SECRETS (fix round 1, I4): Fly lists a Machine's whole configuration — env included, destroyed Machines too — to anyone holding
// the org's token. So the Machine is given NO download link and NO upload signature: only a short-lived job token
// (video/join-token.ts, expiring at the job's deadline) and the address of the route that trades it for them
// (`/api/internal/replay-join/job`). The job fetches them once, over TLS, and feeds them to ffmpeg and curl on their standard
// input, never on a command line or in a file; its own output is silenced, since ffmpeg and curl name the URL they failed on, so
// the job speaks through its exit code only. A failure here is logged by the job's name and the error's class.
//
// THE IMAGE: the relay runner's image has no ffmpeg (seazn.club.compositor docker/Dockerfile, `relay` stage: GStreamer and its
// libav plugin, no ffmpeg or curl binary), so the job runs its own image, REPLAY_JOIN_IMAGE — any image with sh, ffmpeg (with TLS),
// curl (7.55 or later, for `-H @-`) and coreutils' `timeout` — with JOIN_ENTRYPOINT as its process, in its own app,
// REPLAY_JOIN_APP, so the relay's daily orphan sweep never sees a join Machine. Building and pushing the image, and making the
// app, are Task 9's deploy items.
import { createHash } from "node:crypto";
import { log } from "@/server/logger";
import { type ReplayJoinConfig, SEAZN_JOIN_DEADLINE_SECONDS, SEAZN_REPLAY_CALL_TIMEOUT_MS } from "@/server/relay/config";
import { mintJoinToken } from "@/server/video/join-token";
import type { JoinAnswer, JoinPart, RecordingJoiner } from "@/server/video/replay-ports";
import {
  FlyApiError, FlyClient, type Machine, type MachineCreateInput, type MachineEvent, SESSION_METADATA_KEY, embeddedEventsOf, exitInfoFrom,
  exitRecorded,
} from "./fly-client";
import type { IngestProvider, ProviderCallRecorder } from "./ports";
import { ENV_METADATA_KEY, fromFlyState } from "./runner-fly";

/** Cloudflare Stream: "MP4 downloads are not supported for live recordings longer than 4 hours" (task-8-join-check.md §1). */
export const JOIN_MAX_PART_SECONDS = 4 * 3600;
/** The job's hard stop (coreutils `timeout`, exit 124), and its token's life: config.ts's SEAZN_JOIN_DEADLINE_SECONDS. */
export const JOIN_DEADLINE_SECONDS = SEAZN_JOIN_DEADLINE_SECONDS;
/** A join is input/output, not compute: shared-cpu-1x, 2 GB (the copy needs little; the re-encode fallback more). */
export const JOIN_GUEST = { cpus: 1, memory_mb: 2048, cpu_kind: "shared" } as const;
/** One Fly call's whole budget, retries included: under the tick's 8 s Seazn slice. */
export const JOIN_CALL_DEADLINE_MS = 6_000;
/** The Machine metadata key naming the video the job uploads into. */
export const JOIN_VIDEO_METADATA_KEY = "seazn_join_video";
/** The route a job trades its token at (app/api/internal/replay-join/job/route.ts). */
export const JOIN_JOB_PATH = "/api/internal/replay-join/job";

/** The job, as one POSIX sh script. Env: JOIN_TOKEN (the job token) and JOIN_JOB_URL (the route). The links and the ticket come
 *  from the route and travel only on standard input. Exit 0: uploaded. 10: neither the copy join nor the re-encode worked. 11: no
 *  work directory. 20: the upload was not created. 21: the upload did not complete. 30: the route refused the token. 31: the
 *  route's answer was not a manifest. 124: the hard stop. */
export const JOIN_SCRIPT = [
  "set -u",
  "umask 077",
  'work=$(mktemp -d) || exit 11',
  'out="$work/joined.mp4"',
  `manifest=$(printf 'Authorization: Bearer %s\\n' "$JOIN_TOKEN" | curl -fsS -H @- "$JOIN_JOB_URL" 2>/dev/null) || exit 30`,
  `parts=$(printf '%s\\n' "$manifest" | sed -n 's/^part //p')`,
  `endpoint=$(printf '%s\\n' "$manifest" | sed -n 's/^endpoint //p' | head -n 1)`,
  `headers=$(printf '%s\\n' "$manifest" | sed -n 's/^header //p')`,
  '[ -n "$parts" ] && [ -n "$endpoint" ] || exit 31',
  `list() { printf '%s\\n' "$parts" | while IFS= read -r u; do [ -n "$u" ] && printf "file '%s'\\n" "$u"; done; }`,
  'w="file,http,https,tcp,tls,crypto,pipe"',
  'if ! list | ffmpeg -loglevel quiet -protocol_whitelist "$w" -f concat -safe 0 -i pipe:0 -map 0:v -map "0:a?" -c copy -fflags +genpts -avoid_negative_ts make_zero -f mp4 "$out" 2>/dev/null; then',
  '  rm -f "$out"',
  '  list | ffmpeg -loglevel quiet -protocol_whitelist "$w" -f concat -safe 0 -i pipe:0 -map 0:v -map "0:a?" -c:v libx264 -preset veryfast -c:a aac -f mp4 "$out" 2>/dev/null || exit 10',
  "fi",
  'size=$(wc -c < "$out" | tr -d " ")',
  `hdrs() { printf 'Tus-Resumable: 1.0.0\\n'; printf '%s\\n' "$headers"; }`,
  `loc=$( { hdrs; printf 'Upload-Length: %s\\nUpload-Metadata: filetype dmlkZW8vbXA0\\n' "$size"; } | curl -fsS -o /dev/null -D - -X POST -H @- "$endpoint" 2>/dev/null | tr -d "\\r" | sed -n "s/^[Ll]ocation: *//p" | tail -n 1)`,
  '[ -n "$loc" ] || exit 20',
  'case "$loc" in http*) ;; *) loc="$(printf %s "$endpoint" | sed "s#^\\(https*://[^/]*\\).*#\\1#")$loc" ;; esac',
  `{ hdrs; printf 'Upload-Offset: 0\\nContent-Type: application/offset+octet-stream\\n'; } | curl -fsS -o /dev/null -X PATCH -H @- -T "$out" "$loc" 2>/dev/null || exit 21`,
  "exit 0",
].join("\n");
/** The Machine's process: the script under the hard stop. */
export const JOIN_ENTRYPOINT: readonly string[] = ["timeout", String(JOIN_DEADLINE_SECONDS), "/bin/sh", "-c", JOIN_SCRIPT];

const EXIT_REASONS: ReadonlyMap<number, string> = new Map([
  [10, "join_refused"], [11, "no_workspace"], [20, "upload_refused"], [21, "upload_incomplete"], [30, "token_refused"],
  [31, "bad_manifest"], [124, "timed_out"],
]);
/** The reasons no other attempt can do better: the join itself refused these parts (both the copy and the re-encode). */
const FINAL_REASONS: ReadonlySet<string> = new Set(["join_refused", "part_over_download_limit"]);

/** The key's digest: the Machine's session metadata and the root of its name. Hex, 32 characters (Fly names are DNS-safe). */
export function joinKeyDigest(jobKey: string): string {
  return createHash("sha256").update(jobKey).digest("hex").slice(0, 32);
}
export function joinMachineName(jobKey: string): string {
  return `join-${joinKeyDigest(jobKey)}`;
}

/** The create body for one job: pure, so the command line and the env are tested without a call. It holds the token and the
 *  route's address — never a download link or an upload signature (I4). */
export function joinMachineSpec(a: {
  jobKey: string; image: string; region: string; environment: string; videoId: string; token: string; jobUrl: string;
}): MachineCreateInput {
  return {
    name: joinMachineName(a.jobKey),
    region: a.region,
    config: {
      image: a.image,
      guest: { ...JOIN_GUEST },
      init: { entrypoint: [...JOIN_ENTRYPOINT] },
      // One shot: never restarted (a failed join is answered, and the caller's next attempt is a NEW job), gone when it exits.
      auto_destroy: true,
      restart: { policy: "no" },
      env: { JOIN_TOKEN: a.token, JOIN_JOB_URL: a.jobUrl },
      metadata: { [SESSION_METADATA_KEY]: joinKeyDigest(a.jobKey), [ENV_METADATA_KEY]: a.environment, [JOIN_VIDEO_METADATA_KEY]: a.videoId },
    },
  };
}

/** Why a finished job failed, in the joiner's own words. */
export function joinExitReason(state: "stopped" | "destroyed" | "failed", exit: { exitCode: number | null; oomKilled: boolean | null } | null): string {
  if (exit?.oomKilled) return "out_of_memory";
  const code = exit?.exitCode ?? null;
  if (code === null) return state === "failed" ? "machine_failed" : "no_exit";
  return EXIT_REASONS.get(code) ?? `exit_${code}`;
}

export interface FlyRecordingJoinerOptions {
  client: FlyClient;
  image: string;
  region: string;
  environment: string;
  /** This deployment's own address, where the job route answers. */
  appUrl: string;
  ingest: Pick<IngestProvider, "createDownload">;
  now?: () => Date;
}

const RUNNING = new Set(["pending", "running", "stopping", "destroying", "unknown"]);
const errClass = (e: unknown) => (e instanceof Error ? e.name : typeof e);
type JoinOpts = { jobKey: string; sessionId: string; videoId: string; timeoutMs?: number };

export class FlyRecordingJoiner implements RecordingJoiner {
  private readonly now: () => Date;
  constructor(private readonly o: FlyRecordingJoinerOptions) {
    this.now = o.now ?? (() => new Date());
  }

  /** The joiner a deployment runs (video/replay-driver.ts builds it once): its own Fly client on REPLAY_JOIN_APP, bound like the
   *  move's other calls — each request gives up at SEAZN_REPLAY_CALL_TIMEOUT_MS and the whole call inside the tick's Seazn slice. */
  static forDeployment(cfg: ReplayJoinConfig, deps: { appUrl: string; ingest: Pick<IngestProvider, "createDownload">; recorder?: ProviderCallRecorder; now?: () => Date }): FlyRecordingJoiner {
    const client = new FlyClient({
      token: cfg.token, app: cfg.app, recorder: deps.recorder, secrets: [cfg.token],
      requestTimeoutMs: SEAZN_REPLAY_CALL_TIMEOUT_MS, deadlineMs: JOIN_CALL_DEADLINE_MS, maxAttempts: 2,
    });
    return new FlyRecordingJoiner({ client, image: cfg.image, region: cfg.region, environment: cfg.environment, appUrl: deps.appUrl, ingest: deps.ingest, now: deps.now });
  }

  async join(parts: readonly JoinPart[], o: JoinOpts): Promise<JoinAnswer> {
    if (parts.length < 2) throw new RangeError(`a join needs two parts at least, got ${parts.length}`);
    const job = await this.jobOf(o.jobKey);
    return job ? this.answerFor(job, o.videoId) : this.start(parts, o);
  }

  /** Bounded by `o.timeoutMs` when given (final review M5): past it the discard throws, which the caller takes as transient. */
  async discard(jobKey: string, o: { timeoutMs?: number } = {}): Promise<void> {
    const work = this.discardNow(jobKey);
    if (o.timeoutMs === undefined) return work;
    const ms = o.timeoutMs;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const bound = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error(`replay join: discard gave up after ${ms} ms`)), ms);
    });
    try {
      await Promise.race([work, bound]);
    } finally {
      clearTimeout(timer);
    }
  }

  private async discardNow(jobKey: string): Promise<void> {
    const job = await this.jobOf(jobKey);
    if (job === null || fromFlyState(job.state) === "destroyed") return;
    await this.o.client.destroyMachine(job.id);
    log.info({ job: job.name }, "replay join: a job was discarded");
  }

  private async jobOf(jobKey: string): Promise<Machine | null> {
    const name = joinMachineName(jobKey);
    const listed = await this.o.client.listMachines({ metadata: { [SESSION_METADATA_KEY]: joinKeyDigest(jobKey) }, includeDeleted: true });
    return listed.find((m) => m.name === name) ?? null;
  }

  private async answerFor(m: Machine, videoId: string): Promise<JoinAnswer> {
    const state = fromFlyState(m.state);
    if (RUNNING.has(state)) return { state: "inprogress" };
    const finished = state as "stopped" | "destroyed" | "failed";
    const embedded = embeddedEventsOf(m);
    const events: MachineEvent[] = embedded !== null && embedded.length > 0 ? embedded : await this.eventsOf(m.id);
    // F-007: a stop answered before its exit is recorded is not an answer yet.
    if (finished === "stopped" && !exitRecorded(events)) return { state: "inprogress" };
    const exit = exitInfoFrom(events);
    const target = m.config?.metadata?.[JOIN_VIDEO_METADATA_KEY] ?? null;
    if (exit?.exitCode === 0 && target === videoId) return { state: "ready", source: { kind: "hosted", videoId } };
    const reason = target === videoId ? joinExitReason(finished, exit) : "not_the_job_video";
    if (finished !== "destroyed") {
      await this.o.client.destroyMachine(m.id).catch((e: unknown) => {
        log.warn({ job: m.name, errClass: errClass(e) }, "replay join: a failed job could not be destroyed — it ends at its own deadline");
      });
    }
    log.warn({ job: m.name, reason }, "replay join: the job failed");
    return { state: "failed", reason, final: FINAL_REASONS.has(reason) };
  }

  private async start(parts: readonly JoinPart[], o: JoinOpts): Promise<JoinAnswer> {
    const name = joinMachineName(o.jobKey);
    if (parts.some((p) => p.durationSeconds !== null && p.durationSeconds > JOIN_MAX_PART_SECONDS)) {
      log.warn({ job: name, parts: parts.length }, "replay join: a part is longer than the live provider's download limit — refused; the parts are kept");
      return { state: "failed", reason: "part_over_download_limit", final: true };
    }
    const timed = o.timeoutMs === undefined ? {} : { timeoutMs: o.timeoutMs };
    for (const p of parts) if ((await this.o.ingest.createDownload(p.uid, timed)) === "inprogress") return { state: "inprogress" };
    const expiresAt = new Date(this.now().getTime() + JOIN_DEADLINE_SECONDS * 1000);
    const token = await mintJoinToken({ sid: o.sessionId, jobKey: o.jobKey, videoId: o.videoId, uids: parts.map((p) => p.uid), expiresAt });
    const jobUrl = `${this.o.appUrl.replace(/\/$/, "")}${JOIN_JOB_PATH}`;
    try {
      await this.o.client.createMachine(joinMachineSpec({
        jobKey: o.jobKey, image: this.o.image, region: this.o.region, environment: this.o.environment, videoId: o.videoId, token, jobUrl,
      }));
    } catch (e) {
      if (e instanceof FlyApiError && e.status === 409) return { state: "inprogress" };   // another call holds the name: its job
      log.error({ job: name, errClass: errClass(e) }, "replay join: the job could not be created — the next sweep asks again");
      throw e;
    }
    log.info({ job: name, parts: parts.length, videoId: o.videoId }, "replay join: the job started");
    return { state: "inprogress" };
  }

  /** The Machine's events; a Machine Fly no longer answers for (404) has none. */
  private async eventsOf(id: string): Promise<MachineEvent[]> {
    try {
      return await this.o.client.machineEvents(id);
    } catch (e) {
      if (e instanceof FlyApiError && e.status === 404) return [];
      throw e;
    }
  }
}
