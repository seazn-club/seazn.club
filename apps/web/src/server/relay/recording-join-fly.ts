// server/relay/recording-join-fly.ts — the replay join behind RecordingJoiner (Stage A Task 8): one Fly Machine per job that
// downloads each part's Cloudflare MP4, joins them with `ffmpeg -f concat -c copy` (a re-encode only if the copy is refused), and
// uploads the result to the replay host on a one-video ticket (ReplayHost.createUpload). The ruling (progress ledger, "Task 8 Step 1",
// task-8-join-check.md): neither Cloudflare Stream (a clip takes one source) nor Bunny (a fetch takes one URL) joins, so the join is
// ours, at about $0.10 per joined match hour.
//
// THE JOB'S IDENTITY is its `jobKey` (the caller's: the session, the lead's attempt count and the parts). The Machine is named
// `joinMachineName(jobKey)` and carries the key's digest as its session metadata (the client's create lookup, and ours), so a sweep
// that asks again lists the Machine by it and reads its state — never a second Machine for one key. `include_deleted`: the job is
// created `auto_destroy`, so a finished job is a DESTROYED Machine whose exit Fly still answers (C1 measured a destroyed Machine's
// GET and events). How long Fly keeps a destroyed Machine listed is UNMEASURED: the move asks every firing (a minute), so the
// window it needs is minutes (Task 9 staging item).
//   * running, starting, stopping                 → `inprogress`.
//   * finished with exit 0                        → `ready`: the video named in the Machine's `seazn_join_video` metadata.
//   * finished otherwise, or failed to launch     → `failed{reason}`: the job's video is removed (it is empty or half-made), and the
//                                                    Machine destroyed if it is not already. The same key answers `failed` again.
//   * none for the key                            → the job is started (below) and answers `inprogress`.
// STARTING A JOB: a part longer than JOIN_MAX_PART_SECONDS is refused at once (`failed{part_over_download_limit}`: Cloudflare has
// no MP4 download for a live recording over 4 h; the parts are kept). Each part's download is asked for (`inprogress` until every
// one is ready), each is signed (cf-playback.ts `signDownload`, a 6 h downloadable token), the upload ticket is made, then the
// Machine. A create that fails removes the ticket's video; a 409 (another call holds the name) is that call's job.
//
// SECRETS: the signed download URLs and the upload ticket ride in the Machine's env and nowhere else: never logged, never recorded
// (the client records paths, never bodies), never in an error raised here. The job's own output is silenced (`-loglevel quiet`,
// curl's errors to /dev/null), since ffmpeg and curl name the URL they failed on; the job speaks through its exit code only. A
// failure here is logged by the job's name and the error's class.
//
// THE IMAGE: the relay runner's image has no ffmpeg (seazn.club.compositor docker/Dockerfile, `relay` stage: GStreamer and its
// libav plugin, no ffmpeg or curl binary), so the job runs its own image, REPLAY_JOIN_IMAGE — any image with sh, ffmpeg (with TLS),
// curl and coreutils' `timeout` — with JOIN_ENTRYPOINT as its process, in its own app, REPLAY_JOIN_APP, so the relay's daily orphan
// sweep never sees a join Machine. Building and pushing the image, and making the app, are Task 9's deploy items.
import { createHash } from "node:crypto";
import { log } from "@/server/logger";
import { type ReplayJoinConfig, SEAZN_FETCH_URL_TTL_SECONDS, SEAZN_REPLAY_CALL_TIMEOUT_MS } from "@/server/relay/config";
import { type PlaybackTokenCache, signDownload } from "@/server/video/cf-playback";
import type { JoinAnswer, JoinPart, RecordingJoiner, ReplayHost } from "@/server/video/replay-ports";
import { FlyApiError, FlyClient, type Machine, type MachineCreateInput, type MachineEvent, SESSION_METADATA_KEY, embeddedEventsOf, exitInfoFrom, exitRecorded } from "./fly-client";
import type { IngestProvider, ProviderCallRecorder } from "./ports";
import { ENV_METADATA_KEY, fromFlyState } from "./runner-fly";

/** Cloudflare Stream: "MP4 downloads are not supported for live recordings longer than 4 hours" (task-8-join-check.md §1). */
export const JOIN_MAX_PART_SECONDS = 4 * 3600;
/** The job's hard stop (coreutils `timeout`, exit 124): a 4 h match is ~5.4 GB at 3 Mbps, minutes to fetch and to send; two hours
 *  is a wide margin and stays inside the download tokens' 6 h. */
export const JOIN_DEADLINE_SECONDS = 2 * 3600;
/** The upload ticket outlives the job's hard stop. */
export const JOIN_UPLOAD_TTL_SECONDS = SEAZN_FETCH_URL_TTL_SECONDS;
/** A join is input/output, not compute: shared-cpu-1x, 2 GB (the copy needs little; the re-encode fallback more). */
export const JOIN_GUEST = { cpus: 1, memory_mb: 2048, cpu_kind: "shared" } as const;
/** One Fly call's whole budget, retries included: under the tick's 8 s Seazn slice. */
export const JOIN_CALL_DEADLINE_MS = 6_000;
/** The Machine metadata key naming the video the job uploads into: the answer `ready` carries it. */
export const JOIN_VIDEO_METADATA_KEY = "seazn_join_video";

/** The job, as one POSIX sh script. Env: JOIN_PART_URLS (one signed URL a line, start order), JOIN_UPLOAD_ENDPOINT, and
 *  JOIN_UPLOAD_HEADERS (one `Name: value` a line). Exit 0: uploaded. 10: neither the copy join nor the re-encode worked. 11: no
 *  work directory. 20: the upload was not created. 21: the upload did not complete. 124: the hard stop. */
export const JOIN_SCRIPT = [
  "set -u",
  "umask 077",
  'work=$(mktemp -d) || exit 11',
  'list="$work/parts.txt"; out="$work/joined.mp4"',
  ': > "$list"',
  'while IFS= read -r u; do [ -n "$u" ] && printf "file \'%s\'\\n" "$u" >> "$list"; done <<EOF',
  "$JOIN_PART_URLS",
  "EOF",
  'w="file,http,https,tcp,tls,crypto"',
  'if ! ffmpeg -nostdin -loglevel quiet -protocol_whitelist "$w" -f concat -safe 0 -i "$list" -map 0:v -map "0:a?" -c copy -fflags +genpts -avoid_negative_ts make_zero -f mp4 "$out" 2>/dev/null; then',
  '  rm -f "$out"',
  '  ffmpeg -nostdin -loglevel quiet -protocol_whitelist "$w" -f concat -safe 0 -i "$list" -map 0:v -map "0:a?" -c:v libx264 -preset veryfast -c:a aac -f mp4 "$out" 2>/dev/null || exit 10',
  "fi",
  'size=$(wc -c < "$out" | tr -d " ")',
  'set -- -H "Tus-Resumable: 1.0.0"',
  'while IFS= read -r h; do [ -n "$h" ] && set -- "$@" -H "$h"; done <<EOF',
  "$JOIN_UPLOAD_HEADERS",
  "EOF",
  'loc=$(curl -fsS -o /dev/null -D - -X POST "$@" -H "Upload-Length: $size" -H "Upload-Metadata: filetype dmlkZW8vbXA0" "$JOIN_UPLOAD_ENDPOINT" 2>/dev/null | tr -d "\\r" | sed -n "s/^[Ll]ocation: *//p" | tail -n 1)',
  '[ -n "$loc" ] || exit 20',
  'case "$loc" in http*) ;; *) loc="$(printf %s "$JOIN_UPLOAD_ENDPOINT" | sed "s#^\\(https*://[^/]*\\).*#\\1#")$loc" ;; esac',
  'curl -fsS -o /dev/null -X PATCH "$@" -H "Upload-Offset: 0" -H "Content-Type: application/offset+octet-stream" -T "$out" "$loc" 2>/dev/null || exit 21',
  "exit 0",
].join("\n");
/** The Machine's process: the script under the hard stop. */
export const JOIN_ENTRYPOINT: readonly string[] = ["timeout", String(JOIN_DEADLINE_SECONDS), "/bin/sh", "-c", JOIN_SCRIPT];

const EXIT_REASONS: ReadonlyMap<number, string> = new Map([
  [10, "join_refused"], [11, "no_workspace"], [20, "upload_refused"], [21, "upload_incomplete"], [124, "timed_out"],
]);

/** The key's digest: the Machine's session metadata and the root of its name. Hex, 32 characters (Fly names are DNS-safe). */
export function joinKeyDigest(jobKey: string): string {
  return createHash("sha256").update(jobKey).digest("hex").slice(0, 32);
}
export function joinMachineName(jobKey: string): string {
  return `join-${joinKeyDigest(jobKey)}`;
}

/** The create body for one job: pure, so the command line and the env are tested without a call. */
export function joinMachineSpec(a: {
  jobKey: string; image: string; region: string; environment: string; partUrls: readonly string[];
  upload: { videoId: string; endpoint: string; headers: Readonly<Record<string, string>> };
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
      env: {
        JOIN_PART_URLS: a.partUrls.join("\n"),
        JOIN_UPLOAD_ENDPOINT: a.upload.endpoint,
        JOIN_UPLOAD_HEADERS: Object.entries(a.upload.headers).map(([k, v]) => `${k}: ${v}`).join("\n"),
      },
      metadata: { [SESSION_METADATA_KEY]: joinKeyDigest(a.jobKey), [ENV_METADATA_KEY]: a.environment, [JOIN_VIDEO_METADATA_KEY]: a.upload.videoId },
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
  ingest: Pick<IngestProvider, "createDownload" | "playbackToken">;
  tokenCache: PlaybackTokenCache;
  replay: Pick<ReplayHost, "createUpload" | "remove">;
  now?: () => Date;
}

const RUNNING = new Set(["pending", "running", "stopping", "destroying", "unknown"]);
const errClass = (e: unknown) => (e instanceof Error ? e.name : typeof e);

export class FlyRecordingJoiner implements RecordingJoiner {
  private readonly now: () => Date;
  constructor(private readonly o: FlyRecordingJoinerOptions) {
    this.now = o.now ?? (() => new Date());
  }

  async join(parts: readonly JoinPart[], o: { jobKey: string; into: { collectionId: string; title: string }; timeoutMs?: number }): Promise<JoinAnswer> {
    if (parts.length < 2) throw new RangeError(`a join needs two parts at least, got ${parts.length}`);
    const name = joinMachineName(o.jobKey);
    const listed = await this.o.client.listMachines({ metadata: { [SESSION_METADATA_KEY]: joinKeyDigest(o.jobKey) }, includeDeleted: true });
    const job = listed.find((m) => m.name === name);
    return job ? this.answerFor(job) : this.start(parts, o, name);
  }

  private async answerFor(m: Machine): Promise<JoinAnswer> {
    const state = fromFlyState(m.state);
    if (RUNNING.has(state)) return { state: "inprogress" };
    const finished = state as "stopped" | "destroyed" | "failed";
    const embedded = embeddedEventsOf(m);
    const events: MachineEvent[] = embedded !== null && embedded.length > 0 ? embedded : await this.eventsOf(m.id);
    // F-007: a stop answered before its exit is recorded is not an answer yet.
    if (finished === "stopped" && !exitRecorded(events)) return { state: "inprogress" };
    const exit = exitInfoFrom(events);
    const videoId = m.config?.metadata?.[JOIN_VIDEO_METADATA_KEY] ?? null;
    if (exit?.exitCode === 0 && videoId) return { state: "ready", source: { kind: "hosted", videoId } };
    const reason = videoId ? joinExitReason(finished, exit) : "no_target";
    if (videoId) await this.quietly(() => this.o.replay.remove(videoId), m.name, "remove_target");
    if (finished !== "destroyed") await this.quietly(() => this.o.client.destroyMachine(m.id), m.name, "destroy");
    log.warn({ job: m.name, reason }, "replay join: the job failed — its video removed; the next attempt is a new job");
    return { state: "failed", reason };
  }

  private async start(parts: readonly JoinPart[], o: { jobKey: string; into: { collectionId: string; title: string }; timeoutMs?: number }, name: string): Promise<JoinAnswer> {
    if (parts.some((p) => p.durationSeconds !== null && p.durationSeconds > JOIN_MAX_PART_SECONDS)) {
      log.warn({ job: name, parts: parts.length }, "replay join: a part is longer than the live provider's download limit — refused; the parts are kept");
      return { state: "failed", reason: "part_over_download_limit" };
    }
    const timed = o.timeoutMs === undefined ? {} : { timeoutMs: o.timeoutMs };
    for (const p of parts) if ((await this.o.ingest.createDownload(p.uid, timed)) === "inprogress") return { state: "inprogress" };
    const now = this.now();
    const partUrls: string[] = [];
    for (const p of parts) partUrls.push(await signDownload({ ingest: this.o.ingest, tokenCache: this.o.tokenCache }, p.uid, now, SEAZN_FETCH_URL_TTL_SECONDS, timed));
    const upload = await this.o.replay.createUpload({ ...o.into, expiresAt: new Date(now.getTime() + JOIN_UPLOAD_TTL_SECONDS * 1000) });
    try {
      await this.o.client.createMachine(joinMachineSpec({ jobKey: o.jobKey, image: this.o.image, region: this.o.region, environment: this.o.environment, partUrls, upload }));
    } catch (e) {
      // Nothing may hold a ticket no job uses. A Machine an ambiguous create DID make then fails its upload, and is answered failed.
      await this.quietly(() => this.o.replay.remove(upload.videoId), name, "remove_target");
      if (e instanceof FlyApiError && e.status === 409) return { state: "inprogress" };
      log.error({ job: name, errClass: errClass(e) }, "replay join: the job could not be created — the next sweep asks again");
      throw e;
    }
    log.info({ job: name, parts: parts.length, videoId: upload.videoId }, "replay join: the job started");
    return { state: "inprogress" };
  }

  /** The joiner a deployment runs (video/replay-driver.ts builds it once): its own Fly client on REPLAY_JOIN_APP, bound like the
   *  move's other calls — each request gives up at SEAZN_REPLAY_CALL_TIMEOUT_MS and the whole call inside the tick's Seazn slice. */
  static forDeployment(cfg: ReplayJoinConfig, deps: Omit<FlyRecordingJoinerOptions, "client" | "image" | "region" | "environment"> & { recorder?: ProviderCallRecorder }): FlyRecordingJoiner {
    const client = new FlyClient({
      token: cfg.token, app: cfg.app, recorder: deps.recorder, secrets: [cfg.token],
      requestTimeoutMs: SEAZN_REPLAY_CALL_TIMEOUT_MS, deadlineMs: JOIN_CALL_DEADLINE_MS, maxAttempts: 2,
    });
    return new FlyRecordingJoiner({ client, image: cfg.image, region: cfg.region, environment: cfg.environment, ingest: deps.ingest, tokenCache: deps.tokenCache, replay: deps.replay, now: deps.now });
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

  private async quietly(f: () => Promise<unknown>, job: string, step: string): Promise<void> {
    try {
      await f();
    } catch (e) {
      log.warn({ job, step, errClass: errClass(e) }, "replay join: a clean-up step failed — left as it is");
    }
  }
}
