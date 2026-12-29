import "server-only";
// The free trial: what a quick match's stream may do (see ./index.ts; spec 2026-12-27-quick-match-streaming-design.md §6).
// Every quick match lives in the one system organisation, so the trial is keyed on that organisation and asked in the one start
// path: a guest's Go live and the phone's own start obey the same rules.
import { sql, type Tx } from "@/lib/db";
import { HttpError } from "@/lib/errors";
import { QUICK_MATCH_STREAM_MAX, QUICK_MATCH_STREAM_NO_VIDEO_MINUTES, QUICK_MATCH_SYSTEM_ORG_ID } from "@/lib/quick-match-constants";
import { DESTINATION_NOT_ALLOWED } from "@/lib/stream-destinations";
import { DEFAULT_LIMITS, type ExpiryLimits } from "@/server/relay/domain/expiry";
import { ACTIVE_STATES } from "@/server/relay/domain/session";

/** 409: the quick match has had all its streams. */
export const TRIAL_USED = "trial_used";
/** 409: another match of the same quick match is streaming. */
export const TRIAL_BUSY = "trial_busy";

/** Is a stream of this organisation a free trial? */
export const isTrialOrg = (orgId: string): boolean => orgId === QUICK_MATCH_SYSTEM_ORG_ID;

const TRIAL_LIMITS: ExpiryLimits = { ...DEFAULT_LIMITS, warmingTimeoutMinutes: QUICK_MATCH_STREAM_NO_VIDEO_MINUTES };
/** The expiry limits of a stream of this organisation: a trial waits less for a picture that never arrives. Every place that judges or
 *  states the wait reads it here, so the phone and the page are never told another time than the one that ends the stream. */
export const expiryLimitsOf = (orgId: string): ExpiryLimits => (isTrialOrg(orgId) ? TRIAL_LIMITS : DEFAULT_LIMITS);

export interface TrialUse {
  used: number;
  active: { sessionId: string; fixtureId: string | null } | null;
}

/** The quick match's streams. `used` counts each session that went live (`started_at`) or is still active, so a stream that is starting
 *  holds a place and gives it back if it never goes live. `active` is the one running now; its `fixtureId` is null once that match was
 *  deleted. Counted by the session's own `competition_id` (V410's admission snapshot), never through the fixture: a deleted match's
 *  session loses its `fixture_id`, and joining through it would hand the quick match that stream back. */
export async function trialUse(exec: Tx | typeof sql, competitionId: string): Promise<TrialUse> {
  return (await trialUses(exec, [competitionId])).get(competitionId)!;
}

/** The same count for many quick matches, in one read (the staff list): an entry for every competition asked about. */
export async function trialUses(exec: Tx | typeof sql, competitionIds: readonly string[]): Promise<ReadonlyMap<string, TrialUse>> {
  const rows = await exec<{ id: string; competition_id: string; fixture_id: string | null; active: boolean }[]>`
    select id, competition_id, fixture_id, state in ${exec([...ACTIVE_STATES])} as active
      from fixture_stream_sessions
     where org_id = ${QUICK_MATCH_SYSTEM_ORG_ID} and competition_id = any(${[...competitionIds]}::uuid[])
       and (started_at is not null or state in ${exec([...ACTIVE_STATES])})`;
  const uses = new Map(competitionIds.map((id): [string, TrialUse] => [id, { used: 0, active: null }]));
  for (const r of rows) {
    const use = uses.get(r.competition_id)!;
    use.used += 1;
    if (r.active) use.active ??= { sessionId: r.id, fixtureId: r.fixture_id };
  }
  return uses;
}

/** May this quick match start a stream on `fixtureId`? Asked under the organisation's lock (`takeOrgLock`), which every start takes
 *  first, so two starts can never both take the last stream. The match that is already streaming is left to `admit`, which answers it
 *  `active_session`, on its last stream too. */
export async function assertTrialStart(tx: Tx, a: { competitionId: string; fixtureId: string }): Promise<void> {
  const { used, active } = await trialUse(tx, a.competitionId);
  if (active?.fixtureId === a.fixtureId) return;
  if (used >= QUICK_MATCH_STREAM_MAX) throw new HttpError(409, "this quick match has used all its free streams", TRIAL_USED);
  if (active) throw new HttpError(409, "another match of this quick match is streaming", TRIAL_BUSY);
}

/** A trial streams to Seazn only: any other destination is refused with the code the phone and the automatic start already map. */
export const trialDestinationRefused = (): HttpError =>
  new HttpError(422, "a quick match streams to Seazn only", DESTINATION_NOT_ALLOWED);

/** A trial sends the phone's own picture: a composed one runs a paid server for a stream that costs no credit. Refused with the code a
 *  deployment that cannot compose answers, which the phone and the automatic start already map. */
export const trialModeRefused = (): HttpError =>
  new HttpError(503, "a quick match streams the phone's own picture only", "composed_unavailable");
