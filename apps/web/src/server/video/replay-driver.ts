import "server-only";
// server/video/replay-driver.ts — which replay host a process talks to (Task 21). REPLAY_DRIVER=fake|bunny picks it, once per
// process (a registry, like youtube/driver.ts). The choice and the Bunny settings are config.ts's (`replayDriverMode`,
// `bunnyConfig`): unset is the fake only where the relay driver is fake, so a deployment cannot move recordings into a fake host
// by omission.
//
// The fake is ONE instance per process, kept on globalThis: Next can bundle this module more than once (a route, the cron worker's
// entry), and two fakes would be two hosts — a fetch through one, a webhook read through the other.
//
// Stage A Task 8: the recording joiner rides the same choice (`recordingJoiner`). Fake: the fake joiner, uploading into this
// process's replay driver. Bunny: the Fly join (relay/recording-join-fly.ts), its settings `replayJoinConfig`'s, built once.
import { bunnyConfig, replayDriverMode, replayJoinConfig } from "@/server/relay/config";
import { dbRecorder, relayDrivers } from "@/server/relay/drivers";
import { FlyRecordingJoiner } from "@/server/relay/recording-join-fly";
import { BunnyReplayHost } from "./replay-bunny";
import { FakeReplayHost } from "./replay-fake";
import { FakeRecordingJoiner } from "./replay-join-fake";
import type { RecordingJoiner, ReplayHost } from "./replay-ports";

const FAKE_SLOT = Symbol.for("seazn.replay.fake");
const FAKE_JOIN_SLOT = Symbol.for("seazn.replay.join.fake");
const slots = globalThis as unknown as Record<symbol, FakeReplayHost | FakeRecordingJoiner | undefined>;

let override: ReplayHost | null = null;
let joinOverride: RecordingJoiner | null = null;
let bunny: BunnyReplayHost | null = null;
let flyJoiner: FlyRecordingJoiner | null = null;

/** The Bunny adapter, built once per process on first use. Its settings are checked HERE (`bunnyConfig`), so a process whose
 *  Bunny variables are missing refuses with their names instead of serving a fake, and a refusal caches nothing.
 *  Every call it makes is a provider-call row through `dbRecorder`, as the Cloudflare and Fly adapters' are (V542 admits
 *  `bunny` in that table's provider CHECK). */
function buildBunnyDriver(): ReplayHost {
  return (bunny ??= new BunnyReplayHost(bunnyConfig(), { recorder: dbRecorder }));
}

export function replayDriver(): ReplayHost {
  if (override) return override;
  if (replayDriverMode() === "fake") return (slots[FAKE_SLOT] ??= new FakeReplayHost()) as FakeReplayHost;
  return buildBunnyDriver();
}

/** Stage A Task 8: the joiner of a match's recording parts. Built on first use, so a process that never meets a two-part match never
 *  reads its settings. Null when the join is not configured (fix round 1, I5: REPLAY_JOIN_IMAGE or REPLAY_JOIN_APP unset — the
 *  match's parts then move on their own); a malformed setting refuses with its name (and caches nothing), which fails that
 *  match's lead, counted and retried. `appUrl`: this deployment's address, where a job trades its token (the job route). */
export function recordingJoiner(appUrl: string): RecordingJoiner | null {
  if (joinOverride) return joinOverride;
  if (replayDriverMode() === "fake") return (slots[FAKE_JOIN_SLOT] ??= new FakeRecordingJoiner()) as FakeRecordingJoiner;
  if (flyJoiner) return flyJoiner;
  const cfg = replayJoinConfig();
  if (cfg === null) return null;
  return (flyJoiner = FlyRecordingJoiner.forDeployment(cfg, { appUrl, ingest: relayDrivers().ingest, recorder: dbRecorder }));
}

/** Tests only. A host installs itself as the driver; `null` clears the override, the shared fake AND the built Bunny adapter,
 *  so the next test starts with an empty host built from its own settings. The joiner goes with it. */
export function setReplayDriverForTest(host: ReplayHost | null): void {
  override = host;
  if (host === null) {
    delete slots[FAKE_SLOT];
    delete slots[FAKE_JOIN_SLOT];
    bunny = null;
    flyJoiner = null;
  }
}

/** Tests only: a joiner installs itself; `null` clears it and the built ones. */
export function setRecordingJoinerForTest(joiner: RecordingJoiner | null): void {
  joinOverride = joiner;
  if (joiner === null) {
    delete slots[FAKE_JOIN_SLOT];
    flyJoiner = null;
  }
}
