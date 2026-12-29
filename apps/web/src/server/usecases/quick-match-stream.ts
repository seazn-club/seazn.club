import "server-only";
// Quick match streaming, Task 2 (spec docs/superpowers/specs/2026-12-27-quick-match-streaming-design.md): what a guest holding a quick
// match link may do with its free streams: show the code a phone scans, go live, stop, read the state, watch.
//
// WHO MAY DO WHAT. The guest has no session: the credential is the home token (`/q/<token>`), resolved by the caller into the row these
// functions take. The stream usecases ask for an organiser, so they are driven as the quick match system user (`systemAuth`). Every quick
// match lives in that ONE organisation, so neither they nor RLS can tell one guest from another. `ownFixture` can: it runs FIRST in every
// function that takes a match, before any read, mint or provider call. Another quick match's match, a club's and an id that is no match at
// all are the same 404.
//
// THE LIMITS are not here. Three streams a quick match, one at a time, three on the whole site, the recording minutes left for clubs, and
// Seazn's own hosting of the phone's own picture are asked inside the one start path (stream-sessions/start.ts, trial.ts), which the
// phone's own start takes too. So is the week a start gives the quick match. This module only says how many are left.
//
// WHAT A GUEST IS TOLD. The stream usecases answer an organiser: their refusals name the plan, the credits, the free minutes, and an
// unexpected error's own message would reach the page. `guestSafe` turns all of that into the seven codes the page words, or one plain
// `stream_unavailable`; the answers are fields named one by one. The inside goes on the log (ids and codes) and on the error's `cause`,
// which `handler` reports for a fault. No token, stream code or signed address is ever logged or put in a message.
//
// RATE LIMIT. Per quick match: Code and Go live share one bucket, spent after the match is known to be the guest's own, so a guess at
// someone else's match costs nobody anything. Stop has its own, spent only on a running stream of the match: everyone watching holds the
// link, and none of them may use up the Stop of the person filming. A 429 passes through as it is, with its `Retry-After`. The two reads
// spend the viewers' per-address limit in their routes.
//
// `deps` IS A FUNCTION, called inside `guestSafe`: building the relay throws on a deployment missing a setting, and that error names it.
import { SEAZN_RECORDING_SHOWN_BY_MS } from "@/components/public-site/match-centre/seazn-video-hold";
import { sql } from "@/lib/db";
import { captureQrV2Text } from "@/lib/capture-qr";
import { HttpError } from "@/lib/errors";
import { systemAuth } from "@/lib/quick-match-auth";
import { QUICK_MATCH_STREAM_MAX, QUICK_MATCH_SYSTEM_ORG_ID } from "@/lib/quick-match-constants";
import { DEVICE_LINK_MINT_LIMIT, rateLimit } from "@/lib/rate-limit";
import { assertUuid } from "@/server/api-v1/auth";
import type { PublicFixtureVideo, StreamSessionState } from "@/server/api-v1/schemas";
import { log } from "@/server/logger";
import { isTerminal } from "@/server/relay/domain/session";
import { seaznOfferable } from "@/server/relay/seazn-offerable";
import { seaznFixtureVideoForOrg, seaznReplaySessionIdsForOrg } from "@/server/video/seazn-video";
import type { QuickMatchRef } from "./quick-match-row";
import { ensureStreamCode, startModeFor } from "./stream-codes";
import { streamPhone } from "./stream-phone";
import { ACTIVE_STATES, type SessionDeps, createSession, disablePhoneInput, stopSession, tickSession } from "./stream-sessions";
import { TRIAL_BUSY, TRIAL_USED, trialUse } from "./stream-sessions/trial";
import { seaznOfferOf } from "./stream-targets";

/** What the home's streaming card reads. Exactly these fields: nothing of the organisation's balance, destination or code. */
export interface GuestStream {
  /** Seazn hosting is on for this deployment and for the quick matches' organisation. */
  available: boolean;
  /** Free streams left, 0 to 3. One that is starting holds its place, and gives it back if it never goes live. */
  left: number;
  /** The stream running now, whichever match it is on. */
  active: { fixtureId: string; sessionId: string; state: StreamSessionState; endsAt: string | null } | null;
  /** The phone of the match asked about; with none asked about, the streaming match's. */
  phone: { standing: "none" | "ready" | "silent"; model: string | null; battery: number | null };
  /** The streamed match with something to play, newest first. */
  videoFixtureId: string | null;
  /** Every match with a replay to play, newest first. */
  replays: string[];
  /** The match whose replay is on its way: its stream was the last one live, it is over, and nothing of that match plays yet. Null once it
   *  plays, and once no recording can come any more. */
  replayComingFixtureId: string | null;
}

/** The match `fixtureId` belongs to THIS quick match, or 404. The only wall between two guests: every function asks it first. */
async function ownFixture(qm: QuickMatchRef, fixtureId: string): Promise<void> {
  assertUuid(fixtureId, "fixture");
  const [own] = await sql`
    select 1 from fixtures f join divisions d on d.id = f.division_id
     where f.id = ${fixtureId} and d.competition_id = ${qm.competitionId}`;
  if (!own) throw new HttpError(404, "fixture not found");
}

/** One tap on Code or Go live: the match is the guest's own, then the quick match's bucket. */
async function ownTap(qm: QuickMatchRef, fixtureId: string): Promise<void> {
  await ownFixture(qm, fixtureId);
  await rateLimit(`qm-stream:${qm.id}`, DEVICE_LINK_MINT_LIMIT);
}

/** The refusals the page tells apart, each worded for a guest. Any other is `stream_unavailable`. */
const TOLD: Readonly<Record<string, string>> = {
  [TRIAL_USED]: "this quick match has used all its free streams",
  [TRIAL_BUSY]: "another match of this quick match is streaming",
  courts_at_once: "every free stream on Seazn is in use right now",
  storage_exhausted: "there is no room for a new free stream right now",
  phone_not_paired: "no phone is connected to this match",
  phone_not_responding: "the phone connected to this match is not answering",
  active_session: "this match is already streaming",
};

/** Run what an organiser would ask, and answer a guest. */
async function guestSafe<T>(qm: QuickMatchRef, fixtureId: string | null, work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (err) {
    const { status, code } = err instanceof HttpError ? err : { status: 500, code: undefined };
    if (status === 404) throw new HttpError(404, "not found");
    log.warn({ quickMatchId: qm.id, fixtureId, status, code }, "quick match stream: refused");
    // `Object.hasOwn`: a code is a string from elsewhere, and `constructor` is on every object.
    if (code !== undefined && Object.hasOwn(TOLD, code)) throw new HttpError(409, TOLD[code]!, code);
    const plain = new HttpError(status >= 500 ? 503 : 409, "streaming is not available right now", "stream_unavailable");
    plain.cause = err;
    throw plain;
  }
}

/** The text a phone scans to become this match's camera: its stream code, made now if it has none. Idempotent. */
export async function showGuestStreamCode(qm: QuickMatchRef, fixtureId: string): Promise<{ text: string }> {
  await ownTap(qm, fixtureId);
  return guestSafe(qm, fixtureId, async () => ({ text: captureQrV2Text((await ensureStreamCode(systemAuth(), fixtureId)).qr) }));
}

/** Go live on the match's phone, to Seazn. */
export async function startGuestStream(qm: QuickMatchRef, fixtureId: string, deps: () => SessionDeps): Promise<{ sessionId: string }> {
  await ownTap(qm, fixtureId);
  return guestSafe(qm, fixtureId, async () => {
    const [target] = await sql<{ id: string }[]>`
      select id from org_stream_targets where org_id = ${QUICK_MATCH_SYSTEM_ORG_ID} and kind = 'seazn' and archived_at is null`;
    if (!target) throw new Error("the quick matches' organisation has no Seazn destination");
    const { sessionId } = await createSession(systemAuth(), fixtureId, { mode: startModeFor(), targetId: target.id }, deps());
    return { sessionId };
  });
}

/** End the match's stream. A stream of any other match is a 404, and one that has ended is done already, even when the match is streaming
 *  again. Neither spends the limit. */
export async function stopGuestStream(qm: QuickMatchRef, fixtureId: string, sessionId: string, deps: () => SessionDeps): Promise<void> {
  await ownFixture(qm, fixtureId);
  assertUuid(sessionId, "stream");
  const [named] = await sql<{ state: StreamSessionState }[]>`
    select state from fixture_stream_sessions where id = ${sessionId} and fixture_id = ${fixtureId}`;
  if (!named) throw new HttpError(404, "stream not found");
  if (isTerminal(named.state)) return;
  await rateLimit(`qm-stream-stop:${qm.id}`, DEVICE_LINK_MINT_LIMIT);
  await guestSafe(qm, fixtureId, () => stopSession(systemAuth(), fixtureId, sessionId, deps()));
}

/** The match's live or replay, as the player reads it (signed addresses included: they go nowhere else). */
export async function guestFixtureVideo(qm: QuickMatchRef, fixtureId: string, now: Date): Promise<PublicFixtureVideo> {
  await ownFixture(qm, fixtureId);
  return guestSafe(qm, fixtureId, () => seaznFixtureVideoForOrg(QUICK_MATCH_SYSTEM_ORG_ID, fixtureId, now));
}

/** The streaming card's state, as the card asks for it. That poll is also what moves the stream along: reading an active one is its tick
 *  first, and many people reading at once ask the provider at most once a window (`claimIngestPoll`). The tick alone, never
 *  `currentSession`: that reads the organiser's whole view, which no guest is shown. */
export async function readGuestStream(qm: QuickMatchRef, fixtureId: string | null, makeDeps: () => SessionDeps): Promise<GuestStream> {
  if (fixtureId !== null) await ownFixture(qm, fixtureId);
  return guestSafe(qm, fixtureId, async () => {
    const deps = makeDeps();
    const { active } = await trialUse(sql, qm.competitionId);
    // One whose match was deleted has no match to name: the page can neither show nor stop it, and it ends by its own clock.
    if (active !== null && active.fixtureId !== null) await tickSession(active.sessionId, deps, "poll");
    return stateOf(qm, fixtureId, deps.now());
  });
}

/** The same state as it is stored, for drawing the page: no tick, and no relay to ask. The page is where a match is scored, so it never
 *  waits for the video provider, whose calls have no time limit; the card's own poll is the tick. */
export async function storedGuestStream(qm: QuickMatchRef, fixtureId: string | null, now: Date): Promise<GuestStream> {
  if (fixtureId !== null) await ownFixture(qm, fixtureId);
  return guestSafe(qm, fixtureId, () => stateOf(qm, fixtureId, now));
}

async function stateOf(qm: QuickMatchRef, fixtureId: string | null, now: Date): Promise<GuestStream> {
  const available = seaznOfferable() && (await seaznOfferOf(QUICK_MATCH_SYSTEM_ORG_ID)).offered;
  const { used, active: running } = await trialUse(sql, qm.competitionId);
  const active = await activeOf(running);
  return {
    available,
    left: Math.max(0, QUICK_MATCH_STREAM_MAX - used),
    active,
    phone: await phoneOf(fixtureId ?? active?.fixtureId ?? null, now),
    ...(await videosOf(qm, now)),
  };
}

/** The quick match's running stream, or null: also for one that has just ended, and for one whose match was deleted (it still counts). */
async function activeOf(running: { sessionId: string; fixtureId: string | null } | null): Promise<GuestStream["active"]> {
  if (running === null || running.fixtureId === null) return null;
  const [s] = await sql<{ state: StreamSessionState; started_at: Date | null; max_duration_minutes: number }[]>`
    select state, started_at, max_duration_minutes from fixture_stream_sessions where id = ${running.sessionId}`;
  if (!s || isTerminal(s.state)) return null;
  const endsAt = s.started_at === null ? null : new Date(new Date(s.started_at).getTime() + s.max_duration_minutes * 60_000).toISOString();
  return { fixtureId: running.fixtureId, sessionId: running.sessionId, state: s.state, endsAt };
}

async function phoneOf(fixtureId: string | null, now: Date): Promise<GuestStream["phone"]> {
  const phone = fixtureId === null ? null : (await streamPhone(systemAuth(), fixtureId, { now: () => now })).phone;
  if (phone === null) return { standing: "none", model: null, battery: null };
  // A silent phone's last battery is old news.
  if (phone.silent) return { standing: "silent", model: phone.model, battery: null };
  return { standing: "ready", model: phone.model, battery: phone.beat.battery?.percent ?? null };
}

/** What there is to watch, and what is coming. The match to play is the one whose stream went live last and still has something to play: it
 *  is live, or a recording of it is ready. A replay is COMING for the newest stream that went live, once it is over (stopped or failed: both
 *  may have a recording), until its own recording plays or none can come any more (`SEAZN_RECORDING_SHOWN_BY_MS` after its end, as the
 *  match page has it). It may be the match that plays: a match streamed twice has a replay from before. */
async function videosOf(qm: QuickMatchRef, now: Date): Promise<Pick<GuestStream, "videoFixtureId" | "replays" | "replayComingFixtureId">> {
  const streamed = await sql<{ id: string; fixture_id: string; state: StreamSessionState; ended_at: Date | null }[]>`
    select id, fixture_id, state, ended_at from (
      select distinct on (fixture_id) id, fixture_id, state, ended_at, started_at
        from fixture_stream_sessions
       where org_id = ${QUICK_MATCH_SYSTEM_ORG_ID} and competition_id = ${qm.competitionId}
         and fixture_id is not null and started_at is not null
       order by fixture_id, started_at desc) newest
     order by started_at desc`;
  const [last] = streamed;
  const replays: string[] = [];
  let lastPlays = false;
  for (const f of streamed) {
    const recorded = f.state === "live" ? [] : await seaznReplaySessionIdsForOrg(QUICK_MATCH_SYSTEM_ORG_ID, f.fixture_id, now);
    if (f === last) lastPlays = recorded.includes(f.id);
    if (recorded.length > 0) replays.push(f.fixture_id);
  }
  const coming = last !== undefined && !lastPlays && last.ended_at !== null
    && now.getTime() < new Date(last.ended_at).getTime() + SEAZN_RECORDING_SHOWN_BY_MS;
  const videoFixtureId = streamed.find((f) => f.state === "live" || replays.includes(f.fixture_id))?.fixture_id ?? null;
  return { videoFixtureId, replays, replayComingFixtureId: coming ? last.fixture_id : null };
}

/** How long a delete waits for the streams to be stopped: the provider's own calls have no limit. */
const STOP_LIMIT_MS = 10_000;

/** End every stream of the quick match, before it is deleted: a stream loses its match with the delete, and `stopSession` can no longer
 *  find it. A stream that ended in the last hour has its phone's input switched off again: its own Stop stands even when the provider
 *  refused that, and until its addresses run out, an hour later, somebody may still be watching. Holds nothing back: a stop that fails is
 *  logged, and one with no answer in ten seconds is left to go on by itself. `deps` is built only when there is a stream to stop or switch
 *  off, and a relay that cannot be built is a stop that failed. `leftRunning`: one of these streams was not seen to stop, so its phone may
 *  still be sending. */
export async function stopQuickMatchStreams(competitionId: string, deps: () => SessionDeps): Promise<{ leftRunning: boolean }> {
  const active = sql`state in ${sql([...ACTIVE_STATES])}`;
  // The running ones first: the ten seconds are theirs before anyone else's.
  const streams = await sql<{ id: string; running_on: string | null }[]>`
    select id, case when ${active} then fixture_id end as running_on
      from fixture_stream_sessions
     where org_id = ${QUICK_MATCH_SYSTEM_ORG_ID} and competition_id = ${competitionId}
       and ((${active} and fixture_id is not null) or (not (${active}) and ended_at > now() - interval '1 hour'))
     order by running_on nulls last`;
  // Never rejects: it may outlive this call, and then nobody is left to catch it.
  const stopAll = async (): Promise<boolean> => {
    let allOff = true;
    for (const s of streams) {
      let off = false;
      try {
        const relay = deps();
        if (s.running_on !== null) await stopSession(systemAuth(), s.running_on, s.id, relay);
        // The stop stands even when the provider refused to switch the phone's input off, and nothing else tries that again. So it is
        // switched off once more here (harmless when it already is), and this answer is the one that counts.
        off = await disablePhoneInput(s.id, relay);
      } catch (err) {
        log.error({ err, competitionId, sessionId: s.id }, "quick match stream: a stream may not have been stopped before its quick match was deleted");
      }
      allOff &&= off;
    }
    return allOff;
  };
  let timer: ReturnType<typeof setTimeout> | undefined;
  const limit = new Promise<"late">((resolve) => { timer = setTimeout(() => resolve("late"), STOP_LIMIT_MS); });
  const answer = await Promise.race([stopAll(), limit]).finally(() => clearTimeout(timer));
  if (answer === "late") {
    log.error({ competitionId, sessionIds: streams.map((s) => s.id) }, "quick match stream: the stop had no answer in time, so the quick match is deleted without it");
  }
  return { leftRunning: answer !== true };
}
