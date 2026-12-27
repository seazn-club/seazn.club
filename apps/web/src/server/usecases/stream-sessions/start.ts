import "server-only";
// Go live: createSession and the ONE start path every start comes through (see ./index.ts).
import { sql } from "@/lib/db";
import { HttpError } from "@/lib/errors";
import { hasFeature, overrideRow } from "@/lib/entitlements";
import { QUICK_MATCH_STREAM_MINUTES, QUICK_MATCH_STREAM_RESERVE_MINUTES } from "@/lib/quick-match-constants";
import type { AuthCtx } from "@/server/api-v1/auth";
import type { CreateStreamSession } from "@/server/api-v1/schemas";
import { checkDestination } from "@/lib/stream-destinations";
import {
  CODE_GRACE_AFTER_FINISH_MINUTES,
  MAX_DURATION_MINUTES,
  PHONE_SILENT_FLOOR_SECONDS,
  overlayDelayDefaultMs,
  seaznVideoOrigins,
  tunable,
} from "@/server/relay/config";
import {
  ACTIVE_STATES,
  admit,
  admitMode,
  type PhoneStanding,
  type StartCause,
} from "@/server/relay/domain/session";
import { isPresent } from "@/server/relay/domain/pairing";
import { codeStatus } from "@/server/relay/domain/stream-code";
import { reservationMinutes } from "@/server/relay/domain/credits";
import { streamCost, streamPathOf } from "@/server/relay/domain/stream-cost";
import { composedUnavailable } from "@/server/relay/drivers";
import {
  lockStreamTarget,
  readPooledKey,
  readTargetSecret,
  wipeStreamCodeTok,
} from "@/server/relay/secret-columns";
import { abandonPrepared, attachPrepared, clearAutoBackoffAfterStart, prepareYoutubeBroadcast } from "@/server/youtube/prepare";
import { recordEvent, recordStorageSnapshot, type EventSource } from "@/server/relay/telemetry";
import { log } from "@/server/logger";
import { captureError } from "@/lib/sentry";
import { creditBalance, ensureMonthlyStreamGrant, restartAllowance, takeOrgLock } from "../stream-credits";
import { DestinationNotAllowedError, seaznClosed } from "../stream-targets";
import { clearLatchAfterStart, writeStreamSettings } from "../stream-codes";
import { assertCompetitionNotFrozen } from "../entitlement-freeze";
import { touchQuickMatchActivityForFixture } from "../quick-match-activity";
import { type SessionDeps, youtubeOf } from "./deps";
import { fixtureContext, activeSessionIdFor } from "./lookups";
import { isSeaznTarget, targetConnectionId } from "./destination";
import { applyExpiry } from "./expiry";
import { storageUsageForColumns, storageHeadroomMinutes } from "./storage";
import { targetHolderFor, tearDownPriorMachines, releasePriorOutputs, targetInUse } from "./holders";
import { refuse, unreadableRefusal, refuseUnreadableTarget, pooledKeyRefusal, seaznUnavailable, seaznVideoUnconfigured, isSerializationFailure, refuseRaceLoss } from "./refusals";
import { provisionSession } from "./provision";
import { countCourtSessions, courtsAtOnceMax } from "./courts";
import { assertTrialStart, isTrialOrg, trialDestinationRefused, trialModeRefused } from "./trial";
import { endOtherCourtSessions } from "../court-stream-sessions";

/** T11 (TEST-STRATEGY rule 4): the destination's source decides whether a broadcast was prepared, so a mismatch at the insert is
 *  a caller bug, refused by name. Reachable only through a race the probe cannot see (its answer and the locked row's differ). */
class PreparedMismatchError extends Error {
  constructor(apiBacked: boolean, fixtureId: string, targetId: string) {
    super(apiBacked
      ? `startBroadcast: an API-backed destination reached the session insert with no prepared broadcast (fixture ${fixtureId}, target ${targetId})`
      : `startBroadcast: a pasted destination reached the session insert with a prepared broadcast (fixture ${fixtureId}, target ${targetId})`);
    this.name = "PreparedMismatchError";
  }
}

export type { StartCause };

/** Capture QR v2 §5.3 (T6): who is starting. `userId` is the person the start is attributed to — the organiser, or for
 *  the phone's and the automatic start the stream code's `issued_by` (the issuer vouches for the phone, the device-link
 *  precedent). `pairingId` is the slot-0 pairing the start rides on; null only for an organiser's start on a fixture with
 *  none (a phone's or the automatic start always rides one, and is refused by name without it). */
export interface StartActor {
  userId: string;
  orgId: string;
  source: "organiser" | "phone" | "auto";
  pairingId: string | null;
}

/** The create action row's source per actor: the organiser's tab is the `client`, the phone is `phone` (A6, V430), and
 *  the automatic start is the domain's own decision. */
const START_EVENT_SOURCE = { organiser: "client", phone: "phone", auto: "domain" } as const satisfies Record<StartActor["source"], EventSource>;

/** O17 fix round 1: a court start whose match was switched off while it was being prepared. */
export const COURT_STREAM_OFF = "court_stream_off";

/** The organiser's Go live's phone: its pairing, its standing, and the court link it streams under (null: the fixture's own code). */
type CurrentPhone = { pairingId: string; standing: Exclude<PhoneStanding, "unpaired">; courtLinkId: string | null };
const standingOf = (p: { last_beat_at: Date; answered_poll_seconds: number }, now: Date): CurrentPhone["standing"] =>
  isPresent(
    { current: true, lastBeatAt: new Date(p.last_beat_at), answeredPoll: p.answered_poll_seconds },
    now, tunable("PHONE_SILENT_FLOOR_SECONDS", PHONE_SILENT_FLOOR_SECONDS),
  ) ? "present" : "silent";
/** W5 / T10 (§6.7.1, §6.9): slot 0's CURRENT pairing on the fixture's ACTIVE stream code, and its standing — `present`
 *  (current and not silent on `now`, admission's clock) or `silent` (owner ruling 2026-10-09: refused
 *  `phone_not_responding`, never `phone_not_paired`). Null is no current phone: `unpaired` to admission. Through the non-tenant `sql` (R1): V430's tables are FORCE RLS
 *  with no policy. At most one row: one active code per fixture, one current pairing per (code, slot) — V430's indexes.
 *  Both filters are load-bearing, and `c.ended_at is null` is the ONLY authority for a revoked code: T30 leaves a reissued
 *  code's pairings current "until they call", so without it the revoked phone would read present (witnesses: "W5 after
 *  Revoke & reissue" and "a SUPERSEDED pairing is not current").
 *  C2 (B7 re-review m-b, §6.12 "Code ended: no Go live"): the lookup EVALUATES the active code, on the same clock. Found
 *  expired, the first evaluation writes it (ended `expired`, tok wiped), as resolve, ensure and the panel's read do, and
 *  the code has no current phone: W5 answers `phone_not_paired`. An open session defers it (C2), so a Go live over one
 *  meets `active_session` as before.
 *  Court stream (Task 9): with NO active code of its own, one no phone has paired, or one whose phone is silent, the match's
 *  court phone (`courtPhoneOf`), with its `courtLinkId` — "whoever goes first wins" (owner 2026-12-04). */
async function currentPhoneOf(fixtureId: string, now: Date): Promise<CurrentPhone | null> {
  const [c] = await sql<{
    id: string; finished_at: Date | null; open: boolean; pairing_id: string | null; last_beat_at: Date | null; answered_poll_seconds: number | null;
  }[]>`
    select c.id, f.finished_at,
           exists (select 1 from fixture_stream_sessions s where s.fixture_id = c.fixture_id and s.state in ${sql([...ACTIVE_STATES])}) as open,
           p.id as pairing_id, p.last_beat_at, p.answered_poll_seconds
      from fixture_stream_codes c
      join fixtures f on f.id = c.fixture_id
      left join fixture_stream_pairings p on p.code_id = c.id and p.slot = 0 and p.ended_at is null
     where c.fixture_id = ${fixtureId} and c.ended_at is null`;
  if (!c) return courtPhoneOf(fixtureId, now);
  const grace = tunable("CODE_GRACE_AFTER_FINISH_MINUTES", CODE_GRACE_AFTER_FINISH_MINUTES);
  if (codeStatus({ endedAt: null, finishedAt: c.finished_at }, now, c.open, grace) === "expiry_due") {
    await sql.begin((tx) => wipeStreamCodeTok(tx, c.id, "expired", null));
    return null;
  }
  // An own code nobody has paired holds nothing ("whoever goes first wins", owner 2026-12-04): a switched-on match's court phone is
  // still its phone. With the switch off `courtPhoneOf` finds none, so the answer is unchanged: unpaired.
  if (c.pairing_id === null) return courtPhoneOf(fixtureId, now);
  const own: CurrentPhone = { pairingId: c.pairing_id, standing: standingOf({ last_beat_at: c.last_beat_at!, answered_poll_seconds: c.answered_poll_seconds! }, now), courtLinkId: null };
  if (own.standing === "present") return own;
  // A SILENT own phone has left: the match is the court's when its switch is on, and the court's phone — not a pairing the ON
  // left behind, or one that paired while the court's link was withdrawn — is its phone. With no court phone to name, the silent
  // own phone answers as ever (`phone_not_responding`). (An own session open on it fails admission as `active_session` either way.)
  return (await courtPhoneOf(fixtureId, now)) ?? own;
}

/** Court stream (spec 2026-11-14 §5.4, plan Task 9): a match whose Stream switch is on, and whose own code no phone holds, is
 *  streamed by its court's phone — slot 0's current pairing on the ACTIVE court code of the match's court link that is live
 *  at `now` (not withdrawn, `opens_at <= now < expires_at`, the window `liveCourtLinkFor` reads). Null when any of that is
 *  missing: admission then answers `phone_not_paired`, as for a match with no phone. A court code's own end is the court's
 *  resolver's to write (the link's window bounds it here), never this lookup's. */
async function courtPhoneOf(fixtureId: string, now: Date): Promise<CurrentPhone | null> {
  const [p] = await sql<{ link_id: string; pairing_id: string; last_beat_at: Date; answered_poll_seconds: number }[]>`
    select l.id as link_id, p.id as pairing_id, p.last_beat_at, p.answered_poll_seconds
      from fixtures f
      join fixture_stream_settings st on st.fixture_id = f.id and st.court_stream
      join court_stream_links l on l.court_id = f.court_id and l.org_id = f.org_id and l.withdrawn_at is null
                                and l.opens_at <= ${now} and ${now} < l.expires_at
      join fixture_stream_codes c on c.court_link_id = l.id and c.ended_at is null
      join fixture_stream_pairings p on p.code_id = c.id and p.slot = 0 and p.ended_at is null
     where f.id = ${fixtureId}`;
  return p ? { pairingId: p.pairing_id, standing: standingOf(p, now), courtLinkId: p.link_id } : null;
}

/** The court link's destination (O9): a court streams to its link's channel, never another. */
async function courtLinkTargetOf(linkId: string): Promise<string> {
  const [l] = await sql<{ target_id: string }[]>`select target_id from court_stream_links where id = ${linkId}`;
  if (!l) throw new HttpError(404, "fixture not found");
  return l.target_id;
}

/** The organiser's Go live (the route's caller; unchanged signature). It resolves the actor, asks whether the fixture's
 *  phone is present (W5), starts through the ONE start path, and saves the destination as the fixture's pre-pick. A match
 *  streamed by its court (Task 9) starts on the court phone, on the link's target, ends the court's older sessions, and
 *  saves no pre-pick. */
export async function createSession(
  auth: AuthCtx, fixtureId: string, body: CreateStreamSession, deps: SessionDeps,
): Promise<{ sessionId: string }> {
  const { orgId } = await fixtureContext(fixtureId);
  if (orgId !== auth.orgId) throw new HttpError(404, "fixture not found");
  // The ACTOR is a guard, not a fallback. `created_by` is `uuid not null` with no FK, and `fillReplayUrl` later acts AS
  // that user when it writes the replay link. The plan wrote `auth.userId ?? orgId`, which for a caller with no user (an
  // API key: AuthCtx.userId is null) stores an ORG id in a users column and then impersonates it — a plausible lie in
  // both places. A start that spends a credit is attributed to a person or it does not happen; the session-only idiom
  // (device-links.ts, checkin-token.ts) answers 403. A device link carries its issuing organiser, so it passes.
  const actorUserId = auth.userId;
  if (actorUserId === null) throw new HttpError(403, "A stream can only be started by a signed-in organiser");
  const phone = await currentPhoneOf(fixtureId, deps.now());
  const courtLinkId = phone?.courtLinkId ?? null;
  // Court stream (§5.4, plan Task 9): the match page's Go live of a court-streamed match — the desk's restart — rides the
  // court phone, on the LINK's target whatever the body names (O9; `startBroadcast`'s court guard refuses any other).
  // Its cause stays `organiser`, so the court's resolver holds it (R3) and never hands the court back over it.
  const targetId = courtLinkId === null ? body.targetId : await courtLinkTargetOf(courtLinkId);
  const started = await startBroadcast(
    { userId: actorUserId, orgId, source: "organiser", pairingId: phone?.pairingId ?? null },
    fixtureId,
    {
      targetId, startCause: "organiser", phone: phone?.standing ?? "unpaired", mode: body.mode,
      ...(courtLinkId === null ? {} : { courtLinkId }),
    },
    deps,
  );
  if (courtLinkId !== null) {
    // Court device check (2026-11-19, finding B; controller ruling): the desk's Go live is a person's start, so it clears the
    // match's latch (a Stop by the desk, the court phone or a handover) once it has committed — never before, so a refused start
    // leaves the latch and Automatic still never restarts the match.
    await clearLatchAfterStart(orgId, fixtureId, actorUserId, started.sessionId);
    // Start first, then end (§5.4): every OLDER session of the court ends, handed over to this one. A failure leaves the
    // start standing (it is running; an error would be retried into active_session), logged and reported, as for the
    // court's own starts. No pre-pick: the match's own destination choice is not the court's to change.
    try {
      await endOtherCourtSessions({ linkId: courtLinkId, keepSid: started.sessionId, actorUserId, source: "client" }, deps);
    } catch (err) {
      log.error({ err: String(err), sid: started.sessionId, orgId }, "stream session: ending the court's other sessions failed — the desk's start stands");
      captureError(err, { orgId, route: "relay.session.court_end_others", extra: { sid: started.sessionId } });
    }
    return started;
  }
  // T6 (§6.6): the destination this Go live used becomes the fixture's pre-pick, which the phone's own start reads.
  // AFTER the start, and never failing it: a broadcast that IS running must not answer an error the organiser would
  // retry straight into active_session. A failed save is logged and reported; the next Go live saves it again.
  try {
    await sql.begin((tx) => writeStreamSettings(tx, { orgId, fixtureId, targetId: body.targetId, updatedBy: actorUserId }));
  } catch (err) {
    log.warn({ err, fixtureId, targetId: body.targetId }, "stream session: the destination pre-pick was not saved — the session is running");
    captureError(err, { orgId, route: "relay.session.pre_pick" });
  }
  return started;
}

/** Task 11 review m1: can this deployment sign Seazn playback? Unset is false; so is a MALFORMED SEAZN_VIDEO_ORIGINS — a
 *  config fault answered as the same 503 `seazn_video_unconfigured`, never an unmapped 500 on every Seazn start. The parse
 *  error quotes the env value, so it is never logged: only which fault it was. */
function seaznOriginsSet(fixtureId: string, orgId: string): boolean {
  let origins: string[] | null;
  try {
    origins = seaznVideoOrigins();
  } catch {
    log.error({ fixtureId, orgId }, "stream session: SEAZN_VIDEO_ORIGINS is malformed (an entry is not a bare hostname) — Seazn start refused");
    return false;
  }
  if (origins === null) log.warn({ fixtureId, orgId }, "stream session: SEAZN_VIDEO_ORIGINS is not set on this deployment — Seazn start refused");
  return origins !== null;
}

/** Capture QR v2 §5.3 / §6.7 (T6): the ONE start path. The organiser's Go live (`createSession`), the phone operator's
 *  start and the automatic start all come through here, so admission, the destination doors, the storage read, the
 *  insert and provisioning are the same code for all three (A23); only the actor, `startCause` and `phone` differ.
 *  `phone` is the caller's answer: the organiser's is read from the pairing (unpaired, silent or present), the phone's
 *  and the automatic start's is `present` (the caller IS the current phone). */
export async function startBroadcast(
  actor: StartActor,
  fixtureId: string,
  opts: {
    targetId: string; startCause: StartCause; phone: PhoneStanding;
    /** R2006: REQUIRED, so no start path can stream a mode it did not decide. The organiser's Go live states the mode its
     *  panel showed; the phone's start and the automatic start read the fixture's stored choice (stream-codes.ts
     *  `startModeFor`). */
    mode: CreateStreamSession["mode"];
    /** The automatic start's instant (§7.2, final review m-1): stamped as `auto_started_at` IN the insert's transaction, so
     *  the session and "once per match" commit together. Given exactly when `actor.source` is `auto`. */
    autoStartedAt?: Date;
    /** Court stream (spec 2026-11-14 §5.3, plan Task 7): the court link this start streams under. Given, the pairing's code
     *  is that link's court code (not the fixture's own), and the session row stores `court_link_id`. Absent: today's
     *  rule, the fixture's own code. */
    courtLinkId?: string;
  },
  deps: SessionDeps,
): Promise<{ sessionId: string }> {
  const { orgId, competitionId } = await fixtureContext(fixtureId);
  if (orgId !== actor.orgId) throw new HttpError(404, "fixture not found");
  const actorUserId = actor.userId;
  // A quick match's free trial (./trial.ts): its own length, price, count and storage reserve, whoever starts it.
  const trial = isTrialOrg(orgId);
  const maxDurationMinutes = trial ? QUICK_MATCH_STREAM_MINUTES : MAX_DURATION_MINUTES;
  // Seazn-hosted video (Task 11): the destination's kind is read FIRST. The Seazn destination has no output of its own — viewers
  // play the session's OUTPUT input back (server/video/output-input.ts). Stage A (plan Task 6, owner decision 22): it runs the mode
  // the caller resolved, like any destination — passthrough, whose camera input becomes the output; the composed coercion is gone.
  const target = await isSeaznTarget(sql, orgId, opts.targetId);
  const seazn = target.seazn;
  const body = { mode: opts.mode, targetId: opts.targetId };
  // R2001: can this deployment run a composed session at all (drivers.ts `composedUnavailable()`, the ONE authority the
  // organiser UI reads too)? Read ONCE, here, and handed to every `admit` below. Asked only for a composed start — a
  // passthrough start reads no new fact and its path is unchanged.
  const composedRunnerDown = body.mode === "composed" && composedUnavailable();
  // An assumption made a guard: every caller reads its pairing FROM this fixture's code, so a pairing on another
  // fixture's code is a caller bug — refused before anything is weighed or written, never a session tied to the wrong
  // phone. Witness: "startBroadcast refuses a pairing from another fixture's code". A court start (`courtLinkId`) reads
  // its pairing from the court's code instead, and that is judged by `courtPairingOf`.
  const pairing = actor.pairingId === null ? null : await pairingFor(actor.pairingId, fixtureId, opts, deps.now());
  // §6.7.1 "the actor", made a guard (B4 review m-2): a phone's or the automatic start rides the slot's pairing and is
  // attributed to its stream code's `issued_by`, who vouches for the phone. A caller that names anyone else, or brings
  // no pairing, is a caller bug — refused by name before anything is weighed or written, so `created_by` and the
  // action row's actor can only ever be the issuer. Witness: "a phone or automatic start is attributed to its code's
  // issued_by".
  if (actor.source !== "organiser") {
    if (pairing === null) throw new Error(`startBroadcast: a ${actor.source} start rides the slot's pairing, and none was given for fixture ${fixtureId}`);
    if (actor.userId !== pairing.issued_by) {
      throw new Error(`startBroadcast: a ${actor.source} start is attributed to its stream code's issuer, not to user ${actor.userId}`);
    }
  }
  // Final review m-1, an assumption made a guard: the automatic start's stamp rides its own transaction below, so an auto
  // start that brings no instant (it would commit a session with no stamp — the second-start defect) and any other start
  // that brings one (it would mark a hand start as the match's automatic one) are caller bugs, refused before anything is
  // weighed or written. After the attribution guard, so that guard keeps answering first. Witness: "an automatic start
  // without its stamp instant, or a non-automatic start with one, is refused by name".
  if ((actor.source === "auto") !== (opts.autoStartedAt !== undefined)) {
    throw new Error(`startBroadcast: auto_started_at is stamped by an auto start and only by one (a ${actor.source} start ${opts.autoStartedAt === undefined ? "brought none" : "brought one"}) on fixture ${fixtureId}`);
  }
  // Match Day PB2 (owner 2026-11-02, "hide"; fix round 1 (a), controller ruling): a billing-frozen competition starts no
  // NEW stream by ANY path — the organiser's Go live (402 on the wire), the phone operator's start (`phoneStartRefusal`:
  // not_entitled) and the automatic start (`autoStartRefusalOf`: not_entitled, retried after the spacing) — because a stream
  // costs money. Asked HERE, the one start seam, after the caller-bug guards and before the relay, the credits, the storage
  // read and any provider call, so a refusal writes and spends nothing. Reading a session and stopping one never come
  // through here, so a stream already running keeps running (a frozen page's panel is Stop-only, fixture-stream-mount.ts).
  // Outside any transaction, as `frozenCompetitionIds` requires (entitlement-freeze.ts): no caller holds one here.
  await assertCompetitionNotFrozen(orgId, competitionId);
  // R5 (Task 14b): a production deployment with no RELAY_DRIVERS has no relay (drivers.ts `disabledRelayDrivers`).
  // Refused with the ingest's own 503 BEFORE anything else — no expiry, no provider call, no monthly grant, no row —
  // so nothing is faked and no credit moves. The Phone tab already reads this code.
  if (deps.drivers.disabled) {
    log.warn({ fixtureId, orgId }, "stream session: the relay is disabled on this deployment — start refused");
    throw new HttpError(503, "the streaming ingest is unavailable", "ingest_unavailable");
  }
  // Task 11: with SEAZN_HOSTED_LIVE off the Seazn destination does not exist for this deployment (no list or pick offers it),
  // so a start that names it anyway — a direct `targetId`, a pick saved while the flag was on — is refused by the pick's own
  // 422, before the mode is weighed and before anything is read, written or asked of a provider. Task 33: the same refusal, at
  // the same place, when the ORG switched Seazn off (V559 `offered`; `seaznClosed` is the one rule, shared with the pick's write).
  // It gates only this NEW start: a Seazn session already running never comes through here, so it keeps running and Stops normally.
  if (seaznClosed(target)) {
    log.warn({ fixtureId, orgId }, "stream session: the Seazn destination is not offered (deployment flag or the org's switch off) — start refused");
    throw seaznUnavailable();
  }
  // The trial is Seazn's own hosting and nothing else. A target this org cannot start on has no kind, and stays `admit`'s 404.
  if (trial && target.kind !== null && !seazn) throw trialDestinationRefused();
  if (trial && body.mode !== "passthrough") throw trialModeRefused();
  // R2001: a composed start on a deployment with no compositor runner is refused HERE — admission's FIRST gate, asked
  // alone (`admitMode`) because nothing later on the ladder can change its answer. No session row, input, credit or
  // runner is created: it comes before the expiry, the destination teardown, the monthly grant, the storage read, the
  // row, the Cloudflare input and the runner call. It used to be admitted and fail at the runner's constructor with the
  // row, the input and provisioning already made.
  const byMode = admitMode({ mode: body.mode, composedUnavailable: composedRunnerDown });
  if (!byMode.ok) {
    log.warn({ fixtureId, orgId }, "stream session: composed mode is unavailable on this deployment — start refused");
    refuse(byMode, 0);
  }
  // Task 11 (G5): Seazn playback is signed for the deployment's own hosts. Provisioning creates the OUTPUT input SIGNED on
  // EVERY relay, the fake included (Task 12; Stage A Task 6: `outputAccess`), so a deployment with no SEAZN_VIDEO_ORIGINS cannot make that
  // input on any driver — the start is refused here, by name, whatever the driver: after the composed gate (which keeps
  // answering first), before the row and before any provider call. Provisioning's own throw is the backstop, never reached.
  if (seazn && !seaznOriginsSet(fixtureId, orgId)) throw seaznVideoUnconfigured();
  // B: the fixture's own stuck session is expired here, not on a tick.
  const existing = await activeSessionIdFor(fixtureId);
  if (existing) await applyExpiry(existing, deps);
  // F-A5 over the destination doors (owner, 2026-09-29, "a match already streaming answers a second start before
  // credits, destination or storage are weighed"; applied to the holder guard by the owner's answer B, 2026-09-30): a
  // fixture STILL streaming after its own lazy expiry skips every destination door below — the holder guard and both
  // prior-teardown refusals, each a `target_in_use` naming ANOTHER match — and is carried to admission as this start's
  // session, so `admit` answers it `active_session` in its own order (the plan first), under the same target row lock,
  // with the same measurement as any refused admission and nothing spent. Carried, not re-read: were it to end between
  // here and the admission transaction, this start has skipped the destination doors and must not proceed on that.
  const stillRunning = existing ? await activeSessionIdFor(fixtureId) : null;
  let priorMachineSessionId: string | null = stillRunning;
  if (!stillRunning) {
    // The DESTINATION guard (gap 4), placed BEFORE the storage read and before `tearDownPriorMachines` — i.e. before any
    // provider call this create would make FOR THE NEW SESSION, so a refused start leaves no Cloudflare live input, no
    // Fly Machine and nothing to clean up. That early placement is the whole point of refusing in code at all (the index
    // alone would refuse only at the insert, after `ingest.storageUsage()` had already been called), and it is what
    // G-T1's zero-provider-call assertions witness. It sits AFTER this fixture's own lazy expiry on purpose: that expiry
    // can RELEASE this very target. The one provider call that can precede it belongs to that OLD session's teardown.
    const holder = await targetHolderFor(body.targetId, orgId, fixtureId, deps);
    if (holder) {
      log.warn({ fixtureId, targetId: body.targetId, holder: holder.sessionId, court: holder.courtName }, "stream session: the destination is already held by another fixture — start refused");
      throw targetInUse(holder);
    }
    // 2C-post m5: a PREVIOUS session's Machine the provider still lists is destroyed before this one may start; while
    // that destroy fails, admission answers `active_session` naming its session (outside the transaction: it calls the
    // provider). I1: ANOTHER fixture's ended session with a Machine still listed on this destination is destroyed the
    // same way; only when that destroy fails is the start `target_in_use`, naming its court, like an active holder.
    const prior = await tearDownPriorMachines(fixtureId, body.targetId, orgId, deps);
    if (prior.otherFixture) throw targetInUse(prior.otherFixture);
    // C1: the passthrough twin — an ended session whose output release failed is released now, refused only if it fails again.
    const priorOutput = await releasePriorOutputs(fixtureId, body.targetId, orgId, deps);
    if (priorOutput.otherFixture) throw targetInUse(priorOutput.otherFixture);
    priorMachineSessionId = prior.sameFixture ?? priorOutput.sameFixture;
  }

  // V426 (Task 14b, R3a): this month's free match credits are granted BEFORE the balance is read, so an org that has
  // never bought a pack is admitted on its plan's allowance. Idempotent and one indexed read once the period's row
  // exists. On the WALL clock, not deps.now(): the grant's period is the real UTC month (ledger rows carry the DB's
  // now()), and a test clock ticked across a month end must not mint a second grant mid-test. Outside the admission
  // transaction: it takes the org's money lock in a transaction of its own, which must not be held across `admit`.
  // m4 (lane-close fix): guarded the way relayCredits guards it — a grant that fails (a corrupt ledger's
  // `ledger_negative`, the lock, the plan read) is logged and reported, and admission reads the UNGRANTED balance. An
  // org with pack credits still goes live on them; one with nothing else gets the balance gate's own 402 no_credits.
  try {
    await ensureMonthlyStreamGrant(orgId);
  } catch (err) {
    log.error({ err, orgId, fixtureId }, "createSession: monthly grant failed; admitting on the ungranted balance");
    captureError(err, { orgId, route: "relay.session.monthly_grant" });
  }

  const [overlay, relay, balance, restartWithinReuseWindow, relayOverride, ownChannelFree, courtsMax, courtsEarly] = await Promise.all([
    hasFeature(orgId, "streaming.overlay", competitionId),
    hasFeature(orgId, "streaming.relay", competitionId),
    creditBalance(sql, orgId),
    // I2 (§5.2) + W23 (T6b): a FREE restart of THIS fixture — inside the reuse window, fewer than three counted since its
    // anchor — costs nothing, so `admit` waives the balance gate for it. The same authority consumeForSession asks at
    // go-live, on the same clock (deps.now()). A 4th is an ordinary paid start: the balance gate answers it.
    restartAllowance(sql, { orgId, fixtureId, excludeSessionId: null }, deps.now()).then((a) => a.free),
    // Dc: HOW the org got `streaming.relay` — a live staff override, or the plan. `overrideRow` is the
    // existing single authority (it already filters expired overrides); no resolver edit. Since V426 every
    // plan grants the relay, so the FALSE branch (plan-granted) is the common one; stream-sessions.test.ts
    // drives it through createSession on an org with no override row.
    overrideRow(orgId, "streaming.relay"),
    // PR 4 D1 (design 2026-12-06 §6): the organiser's own channel streams free while the competition holds a live Event Pass. Read
    // with the competition, so the pass answers it (`hasFeature`'s pass arm).
    hasFeature(orgId, "streaming.own_channel_free", competitionId),
    // PR 4 D2 (design 2026-12-06 §6): the courts this organisation may stream at once (a live pass on this competition answers it),
    // and an early count for the probes below. The count admission weighs is re-read under the organisation's lock.
    courtsAtOnceMax(orgId, competitionId),
    countCourtSessions(sql, orgId, opts.courtLinkId ?? null),
  ]);
  // PR 4 D1: what this stream costs, decided ONCE, here, from the one table (domain/stream-cost.ts), and stored on the session
  // below. The go-live charges what was stored and reads no pass, so a pass that ends in between changes nothing. A target this
  // org cannot start on (another org's, an archived one) has no kind: it is priced as a paid stream, so `admit` weighs it in the
  // order it always has and answers it 404 after the balance gate.
  const creditCost = target.kind === null
    ? 1
    : streamCost(streamPathOf({ mode: body.mode, targetKind: target.kind }), { ownChannelFree, trial }).credits;
  // W5 BEFORE the storage read (controller ruling, B4 fix round): a Go live with no phone to stream from asks Cloudflare
  // nothing. The probe is `admit` itself on everything it can weigh without storage, so the plan gates and
  // `active_session` (F-A5) still outrank W5 in admit's own order; only W5's answers are taken here — `phone_not_paired`
  // and, since the owner's 2026-10-09 split, `phone_not_responding` — and the courts limit (D2 fix 1, M1, below); every other
  // refusal is left to the admission below, measurement included (ruling 13). Nothing was measured, so this refusal records no storage snapshot. The
  // destination doors above still answer first (§17.10).
  const early = admit({
    overlay, relay, balance, restartWithinReuseWindow, creditCost, targetBelongsToOrg: true, phone: opts.phone, mode: body.mode, composedUnavailable: composedRunnerDown,
    courts: { streaming: courtsEarly, max: courtsMax },
    // R2004: room for every recording THIS mode makes, so the probe can never refuse on storage (it has not read it).
    headroomMinutes: reservationMinutes(body.mode, maxDurationMinutes), maxDurationMinutes,
    activeSessionId: (await activeSessionIdFor(fixtureId)) ?? priorMachineSessionId,
  });
  // D2 fix 1 (M1): the courts limit is taken here too. Left to the admission, a start this count refused had no broadcast prepared
  // (the probe below fails), and a court freed before the transaction's count (the storage read sits between them) admitted it onto
  // an API-backed destination with none: a PreparedMismatchError, a 500. It outranks nothing: `admit` answered it in its own order,
  // with everything above the courts passed, and the transaction's count, under the organisation's lock, stays the authority on a pass.
  if (!early.ok && (early.refusal === "phone_not_paired" || early.refusal === "phone_not_responding" || early.refusal === "courts_at_once")) refuse(early, 0);
  // M1 (B2 review): a saved key that will not open is refused BEFORE the storage read below — the first provider call a
  // create makes for itself — so an unreadable Go live asks Cloudflare nothing at all. A PROBE only: it answers solely for
  // this org's ACTIVE row (an archived or foreign id falls through to `admit`'s 404, never an oracle), only when `admit`
  // would otherwise pass (F-A5, see `refuseUnreadableTarget`), and the read inside the admission transaction stays the
  // authority for everything that row lock protects.
  // Task 11: the Seazn destination has no saved key to probe and no YouTube connection to prepare a broadcast on (G1), so it
  // skips the probe and with it the prepare below (`probed` false ⇒ `prepared` null). `admit` still weighs it in the admission.
  const probed = !seazn && await refuseUnreadableTarget(orgId, fixtureId, body.targetId, (activeSessionId) => admit({
    overlay, relay, balance, restartWithinReuseWindow, creditCost, targetBelongsToOrg: true, phone: opts.phone, mode: body.mode, composedUnavailable: composedRunnerDown,
    courts: { streaming: courtsEarly, max: courtsMax },
    headroomMinutes: reservationMinutes(body.mode, maxDurationMinutes), maxDurationMinutes,   // storage not weighed yet: it cannot refuse here (R2004: in either mode)
    activeSessionId: activeSessionId ?? priorMachineSessionId,
  }).ok);
  // YouTube Connect T11 (spec §6.2): an API-backed destination streams into a broadcast prepared at YouTube HERE — once the
  // probe has passed (so nothing `admit` answers first is outranked, F-A5), after the destination doors above (so a Stop → Go
  // live inside the grace has released the prior output and torn down the prior Machine, and the key frees and is reused), and
  // before the storage read. Outside every transaction: prepare holds no lock across a YouTube call. Null for a pasted row.
  // Server-side only: neither the broadcast nor the Prepared ever comes from the request.
  // The port is a THUNK (T11 fix round 1, m3): prepare resolves it only for an API row, so a misspelt YOUTUBE_DRIVER cannot fail a
  // pasted-key Go live, phone start or automatic start. `abandonPrepared` below is reached only with a Prepared, i.e. an API row.
  const youtube = () => youtubeOf(deps);
  const prepared = probed ? await prepareYoutubeBroadcast({ orgId, fixtureId, targetId: body.targetId, now: deps.now(), startCause: opts.startCause }, youtube) : null;
  // T11 (R12, spec §6.2): ANY throw between the prepare and the session's commit — the storage read, every admission refusal
  // and the 23505 mappers below, a pooled key that will not open, a mismatch — abandons the prepared broadcast before it is
  // rethrown: deleted at YouTube with its row `failed`, or a reused one's reservation released; never left "upcoming" for the
  // orphan sweep. Chained AFTER the transaction has rolled back, so no lock is held across the YouTube call.
  const abandonThenRethrow = async (err: unknown): Promise<never> => {
    if (prepared !== null) await abandonPrepared(prepared, youtube(), { startCause: opts.startCause, now: deps.now() });
    throw err;
  };
  const usage = await deps.drivers.ingest.storageUsage().then(storageUsageForColumns).catch(abandonThenRethrow);   // outside the transaction; G7: fitted to the integer columns
  const viaOverride = relayOverride?.bool_value === true;
  // R27 (per-sport overlay T7b): the delay is the server's alone — no organiser or club override is stored — and fixed per kind of
  // session: a composed match's `RELAY_OVERLAY_DELAY_DEFAULT_MS`, a court session's `COURT_PHONE_OVERLAY_DELAY_MS`. A passthrough
  // session has no compositor to delay, so it keeps the column's 0.
  const sessionDelayMs = body.mode === "composed" ? overlayDelayDefaultMs(opts.courtLinkId !== undefined) : 0;

  // D2 fix 1 (M2): a refused admission's storage measurement, written AFTER the transaction rolls back, on the pool. Written inside
  // it on the pool, it took a second connection while this one held the organisation's lock (lib/db.ts's starvation pattern: prod
  // `max: 5`). After the rollback it still outlives the refusal (ruling 13), and nothing else in the transaction uses the pool.
  let refusedSnapshot: Parameters<typeof recordStorageSnapshot>[1] | null = null;
  const sessionId = await (sql.begin(async (tx) => {
    // PR 4 D2 — LOCK ORDER (the rule of stream-credits.ts and apply.ts: the organisation's lock FIRST, then any row): every start of
    // this organisation queues here, so the courts it streams are counted by one start at a time and two starts can never both take
    // the last free court. Taken before the target row and the court's settings row below, never after one of them. `takeOrgLock`,
    // not `lockOrg`: admission writes no money, so it needs only its place in the order, not the ledger's pass expiry.
    await takeOrgLock(tx, orgId);
    if (trial) await assertTrialStart(tx, { competitionId, fixtureId });   // under the lock: two starts never both take the last stream
    const courtsStreaming = await countCourtSessions(tx, orgId, opts.courtLinkId ?? null);
    // Spec §5.2: the target ROW LOCK, taken inside the admission transaction and BEFORE admit reads it — Replace key and
    // Remove take the same lock, so a Remove cannot interleave with this Go live. An archived target is absent here
    // (`archived_at is null`), so `admit` answers the existing 404 target_not_found shape.
    const targetBelongsToOrg = await lockStreamTarget(tx, orgId, body.targetId);
    // Task 33 fix round 1 (m1): the org's Seazn switch (V559 `offered`) is re-read UNDER that lock. The early read above ran before
    // the storage read (a provider call: seconds), and the switch's PUT updates this same row, so the two serialise here: an off that
    // committed before this lock refuses this start by the same 422, before anything is written; one that commits after it finds
    // the session already admitted, which it never stops (owner ruling: the switch gates only NEW starts). A row archived since the
    // early read reads `seazn: false` here and `admit` answers it 404, as for any start.
    if (seazn && seaznClosed(await isSeaznTarget(tx, orgId, body.targetId))) {
      log.warn({ fixtureId, orgId }, "stream session: the org switched the Seazn destination off while this start was admitted — start refused");
      throw seaznUnavailable();
    }
    // O17 fix round 1 (finding 3): a court start re-reads the match's Stream switch under its settings-row lock, in the
    // transaction that inserts the session. `pairingFor` read it before the slow prepare; a switch-off landing in between
    // (setCourtStream holds the same row lock while it writes) is refused here by name, so no session is ever inserted for a
    // match the organiser has switched off. A switch-off committing after this lock finds the session and stops it.
    if (opts.courtLinkId !== undefined) {
      const [st] = await tx<{ court_stream: boolean }[]>`
        select court_stream from fixture_stream_settings where fixture_id = ${fixtureId} for update`;
      if (st?.court_stream !== true) throw new HttpError(409, "This match's Stream switch was turned off", COURT_STREAM_OFF);
    }
    const headroom = await storageHeadroomMinutes(tx, usage, deps.now(), "admission");   // E1: a negative reading is reported, never enforced on a running stream
    const snapshot = { source: "admission" as const, usedMinutes: usage.totalStorageMinutes, limitMinutes: usage.totalStorageMinutesLimit,
      reservedMinutes: usage.totalStorageMinutesLimit - usage.totalStorageMinutes - headroom, headroomMinutes: headroom, takenAt: deps.now() };
    // A trial is admitted on what is left after the clubs' reserve; the snapshot and the refusal keep the measured figure.
    const headroomMinutes = trial ? headroom - QUICK_MATCH_STREAM_RESERVE_MINUTES : headroom;
    const verdict = admit({
      overlay, relay, balance, restartWithinReuseWindow, creditCost, targetBelongsToOrg, headroomMinutes, phone: opts.phone, mode: body.mode, composedUnavailable: composedRunnerDown,
      courts: { streaming: courtsStreaming, max: courtsMax },   // D2: counted under the organisation's lock, above
      maxDurationMinutes, activeSessionId: (await activeSessionIdFor(fixtureId, tx)) ?? priorMachineSessionId,   // m2: on the tx, never a 2nd pooled connection
    });
    if (!verdict.ok) {
      refusedSnapshot = { ...snapshot, sessionId: null };   // recorded once this transaction has rolled back with the refusal (M2, above)
      refuse(verdict, headroom);
    }
    // A20 (Task 9 re-review): the allowlist can SHRINK after a target was saved (LinkedIn was dropped 2026-09-28), and
    // createStreamTarget's check ran only when the row was written. The STORED url is re-checked here through the ONE
    // validator — after `admit` (so a target of another org is still 404 `target_not_found`, and nothing is opened for
    // it) and before the insert, i.e. before any credit, Cloudflare input or Machine exists for this start. The refusal is
    // the same typed 422 the save would have given, and like it never carries the url (its path can hold the key).
    // B2 (B1 review): a saved key that will not open (a KEK change, a damaged byte) was an unmapped 500 here. It is the
    // organiser's to fix, so it is a typed 422 naming the remedy — thrown inside this transaction, so no row is written
    // and nothing is spent (the credit is consumed only at live). M1: `refuseUnreadableTarget` already asked this before
    // the storage read; this read, under the row lock, stays the authority (a Replace key cannot interleave with it).
    // T11 (post-T3 amendment): the LOCKED row's source decides `api_backed`, so the session's flag and its target agree. An
    // API-backed row has no saved key to re-check: its broadcast's pooled key is opened instead, so one that will not open is
    // refused here — inside this transaction, before anything is written — as youtube_unavailable, never "replace the key".
    const connectionId = await targetConnectionId(tx, orgId, body.targetId);
    if ((connectionId !== null) !== (prepared !== null)) throw new PreparedMismatchError(connectionId !== null, fixtureId, body.targetId);
    if (connectionId !== null && prepared !== null) {
      await readPooledKey(tx, orgId, prepared.keyId).catch((err: unknown) => { throw pooledKeyRefusal(err, fixtureId, body.targetId, connectionId); });
    } else if (!seazn) {
      // Task 11: skipped ONLY for the Seazn destination (V541's one_source check: it holds no key and no connection, so there
      // is nothing to open or re-check). A pasted destination is re-checked here exactly as before.
      const saved = await readTargetSecret(tx, orgId, body.targetId).catch((err: unknown) => { throw unreadableRefusal(err, fixtureId, body.targetId); });
      const destination = checkDestination(saved.url);
      if (!destination.ok) {
        log.warn({ fixtureId, targetId: body.targetId, rule: destination.rule }, "stream session: a saved destination the allowlist no longer admits — start refused");
        throw new DestinationNotAllowedError(destination.rule);
      }
    }
    // Db + Dc: the ADMISSION SNAPSHOT, written in the same statement as the row it describes.
    // These are snapshot facts with no FKs (`fixture_id` already joins) — they answer "what was
    // true when this stream started", which is not the same question as "what is true now": a
    // fixture can be rescheduled or moved to another court the day after a broadcast.
    // sport_key / competition_id / division_id / entitlement_via_override are NOT NULL with NO
    // default, so a producer that drops one fails 23502 here rather than writing a plausible lie.
    // Both race backstops (the fixture's and the destination's partial unique index) are mapped on the transaction
    // BOUNDARY below, never in a catch here: Note 4.
    const [s] = await tx<{ id: string }[]>`
      insert into fixture_stream_sessions (fixture_id, org_id, mode, state, target_id, max_duration_minutes, created_by,
                                           storage_minutes_at_admission, reserved_minutes, destination_kind,
                                           sport_key, competition_id, division_id, fixture_scheduled_at,
                                           venue_id, venue_address, org_timezone, entitlement_via_override,
                                           start_cause, code_id, pairing_id, court_link_id, overlay_delay_ms, api_backed, youtube_broadcast_id,
                                           credit_cost)
      select ${fixtureId}, ${orgId}, ${body.mode}, 'requested', ${body.targetId},
             ${maxDurationMinutes}, ${actorUserId},
             ${usage.totalStorageMinutes}, ${reservationMinutes(body.mode, maxDurationMinutes)}, (select kind from org_stream_targets where id = ${body.targetId}),
             d.sport_key, d.competition_id, f.division_id, f.scheduled_at,
             c.venue_id, v.address, o.timezone, ${viaOverride},
             ${opts.startCause}, ${pairing?.code_id ?? null}, ${actor.pairingId}, ${opts.courtLinkId ?? null},
             -- R27: the server's fixed delay for this kind of session, copied here so a running session never changes.
             ${sessionDelayMs},
             -- T11 (post-T1 amendment): written ONCE, here, and never updated — V479's broadcast_implies_api_backed holds them
             -- together, and the per-target index exempts an api_backed session from the moment it exists.
             ${connectionId !== null}, ${prepared?.broadcastId ?? null},
             -- PR 4 D1: what the go-live charges, decided above and never updated (the migration's trigger refuses a change).
             ${creditCost}
        from fixtures f
        join divisions d on d.id = f.division_id
        join organizations o on o.id = ${orgId}
        left join courts c on c.id = f.court_id          -- a fixture with no court leaves venue_* null
        left join venues v on v.id = c.venue_id
       where f.id = ${fixtureId}
      returning id`;
    // #981 follow-up: the insert copies its facts FROM the fixture row, so a fixture deleted after the entry's check
    // (`fixtureContext`) inserts nothing. Refused with that check's own 404 — never a bare TypeError 500, and never a
    // session (composed: one whose overlay page would name no fixture). Inside the transaction: nothing is written.
    if (!s) throw new HttpError(404, "fixture not found");
    const sid = s.id;
    // T11: the prepared broadcast goes live WITH its session — one transaction, so neither commits without the other.
    if (prepared !== null) await attachPrepared(tx, prepared, sid);
    await tx`insert into fixture_stream_inputs (session_id, slot) values (${sid}, 0)`;   // M3: same transaction
    // R2004: a composed session's programme input (Input B) — the compositor publishes to it and the output attaches to it.
    if (body.mode === "composed") await tx`insert into fixture_stream_inputs (session_id, slot, role) values (${sid}, 0, 'programme')`;
    // Final review m-1: "once per match" commits WITH the session it records — never in a statement of its own after this
    // transaction, where a failure (or a dead process) left an automatic session with no stamp, and the next beat past the
    // retry spacing started a second one. The claim's row (`maybeAutoStart`) is the one stamped; a start that finds none
    // is refused by name, and the whole transaction with it.
    if (opts.autoStartedAt !== undefined) {
      const stamped = await tx`update fixture_stream_settings
                                  set auto_started_at = ${opts.autoStartedAt}, auto_start_session_id = ${sid}, auto_start_refusal = null
                                where fixture_id = ${fixtureId}`;
      if (stamped.count !== 1) throw new Error(`startBroadcast: an auto start found no settings row to stamp auto_started_at on fixture ${fixtureId}`);
    }
    await recordStorageSnapshot(tx, { ...snapshot, sessionId: sid });
    await recordEvent(tx, { sessionId: sid, orgId, source: START_EVENT_SOURCE[actor.source], kind: "action", type: "create", actorUserId, occurredAt: deps.now(),
      payload: { mode: body.mode, targetId: body.targetId, headroomMinutes: headroom, credits: balance, startCause: opts.startCause, pairingId: actor.pairingId } });
    return sid;
  }) as Promise<string>).catch(async (err: unknown) => {
    // M2: the refusal's measurement, on the pool now that the transaction's connection and the organisation's lock are released.
    if (refusedSnapshot !== null) await recordStorageSnapshot(sql, refusedSnapshot);
    // The race backstops, mapped OUTSIDE `sql.begin` — Task 7's `staffRow` idiom and its measured reason: postgres.js
    // rethrows a query error at the transaction boundary even when the callback caught it. Note 4: the plan mapped the
    // FIXTURE index inside the transaction and left it so; that catch is gone, and both indexes are mapped here, BY NAME
    // (an unnamed 23505 would report a destination collision as "a session is already running for this fixture").
    // Witnesses: "Note 4: two creates on ONE fixture at once …" and "G-T6 the RACE".
    const pg = err as { code?: string; constraint_name?: string };
    if (pg.code === "23505" && pg.constraint_name === "fixture_stream_sessions_one_active") {
      // admit saw no active row; the index saw one land first. The winner committed before this insert could fail, so a
      // fresh read names it.
      refuse({ ok: false, refusal: "active_session", activeSessionId: (await activeSessionIdFor(fixtureId)) ?? undefined }, 0);
    }
    if (pg.code === "23505" && pg.constraint_name === "fixture_stream_sessions_one_active_target") {
      // Never `active_session` — a different fact with a different dictionary string. The message cannot name the holder
      // here (the transaction rolled back and the read is gone), which is exactly why `targetHolderFor` refuses first:
      // this branch is the loser of a real race (G-T6), not the path an organiser normally meets.
      throw new HttpError(409, "that destination is already streaming for another fixture", "target_in_use", { holder: null });
    }
    // Task 36d (defence in depth): a deadlock victim (40P01) or a serialization failure (40001) is answered as if the two starts
    // had run one after the other — never the raw error, a 500. Mapped before `abandonThenRethrow`, which still runs.
    if (isSerializationFailure(err)) await refuseRaceLoss(err, orgId, fixtureId, body.targetId);
    throw err;
  }).catch(abandonThenRethrow);

  try {
    await provisionSession(sessionId, deps);
  } catch (err) {
    // T11 fix round 1 (I-1): the admission HAS committed, so `abandonThenRethrow` is behind us. When provisioning then deletes the
    // session (Cloudflare refused the input: `provisionSession` removes the row and answers 503 ingest_unavailable), the FK nulls the
    // broadcast's `last_session_id` and leaves a NEW broadcast `live` with no session: the end rule never ends it (no session has
    // used it), its pooled key stays held, and it stays "upcoming" at YouTube (spec §6.2: deleted, never left upcoming).
    // `abandonPrepared` fails and deletes it — and only a row with no session: one whose session still exists keeps its
    // `last_session_id` and is left to that session's own end. A REUSED broadcast is left as it is, by `abandonPrepared`'s own
    // reused branch (it releases a reservation and never deletes): its earlier sessions stay on it, so it stays `live` and the end
    // rule ends it at their Stop + the grace; deleting it would delete a video that streamed.
    if (prepared !== null) await abandonPrepared(prepared, youtube(), { startCause: opts.startCause, now: deps.now() });
    throw err;
  }
  // Phase 0 review I1: the automatic start's channel window is cleared only now that its session has started (prepare cleared a
  // person's at once), so a start abandoned after a clean prepare keeps counting the window up.
  if (prepared !== null && opts.startCause === "automatic") await clearAutoBackoffAfterStart(prepared, deps.now());
  if (trial) await keepQuickMatch(fixtureId, sessionId, deps.now());
  return { sessionId };
}

/** An unsaved quick match never expires while it streams (spec 2026-12-27-quick-match-streaming-design.md): each start gives it seven more
 *  days, whoever started it. The stream is running by now, so a failure is logged and never answered: a guest would retry it into
 *  `active_session`. */
async function keepQuickMatch(fixtureId: string, sessionId: string, now: Date): Promise<void> {
  try {
    await touchQuickMatchActivityForFixture(fixtureId, now);
  } catch (err) {
    log.error({ err, sid: sessionId, fixtureId }, "stream session: the quick match's expiry was not moved; the stream is running");
  }
}

type GuardRow = {
  code_id: string; issued_by: string; code_fixture: string | null; court_link_id: string | null; link_court: string | null;
  link_target: string | null; withdrawn_at: Date | null; opens_at: Date | null; expires_at: Date | null; fixture_court: string | null; court_stream: boolean;
};

/** The start's pairing, judged against the fixture in ONE read (court stream plan Task 7). Without `courtLinkId` the
 *  pairing's code must be the fixture's own (today's rule). With it: the code is that court link's; the link is not
 *  withdrawn; its court is the fixture's court; the fixture's Stream switch is on; and the start's target is the link's
 *  (O9: a court streams to its link's channel, never another); and `now` is inside the link's day (m-1). Each failure is a caller bug, refused by name before
 *  anything is weighed or written. */
async function pairingFor(
  pairingId: string, fixtureId: string, opts: { targetId: string; courtLinkId?: string }, now: Date,
): Promise<{ code_id: string; issued_by: string }> {
  const [g] = await sql<GuardRow[]>`
    select p.code_id, c.issued_by, c.fixture_id as code_fixture, c.court_link_id, l.court_id as link_court, l.target_id as link_target,
           l.withdrawn_at, l.opens_at, l.expires_at, f.court_id as fixture_court, coalesce(st.court_stream, false) as court_stream
      from fixture_stream_pairings p
      join fixture_stream_codes c on c.id = p.code_id
      join fixtures f on f.id = ${fixtureId}
      left join court_stream_links l on l.id = c.court_link_id
      left join fixture_stream_settings st on st.fixture_id = f.id
     where p.id = ${pairingId}`;
  if (opts.courtLinkId === undefined) {
    if (!g || g.code_fixture !== fixtureId) throw new Error(`startBroadcast: pairing ${pairingId} is not on fixture ${fixtureId}'s stream code`);
    return { code_id: g.code_id, issued_by: g.issued_by };
  }
  const notOnLink = (why: string) => new Error(`startBroadcast: pairing ${pairingId} is not on fixture ${fixtureId}'s court link (${why})`);
  if (!g || g.court_link_id === null || g.court_link_id !== opts.courtLinkId) throw notOnLink("the pairing's code is not that link's");
  if (g.withdrawn_at !== null) throw notOnLink("the link is withdrawn");
  // Final review m-1: the link's own day (`opens_at <= now < expires_at`, the window `liveCourtLinkFor` reads).
  if (g.opens_at === null || g.expires_at === null || g.opens_at.getTime() > now.getTime() || now.getTime() >= g.expires_at.getTime()) {
    throw notOnLink("the link's day is not open");
  }
  if (g.link_court === null || g.fixture_court !== g.link_court) throw notOnLink("the match is on another court");
  if (!g.court_stream) throw notOnLink("the match's Stream switch is off");
  if (opts.targetId !== g.link_target) throw notOnLink("the target is not the link's");
  return { code_id: g.code_id, issued_by: g.issued_by };
}
