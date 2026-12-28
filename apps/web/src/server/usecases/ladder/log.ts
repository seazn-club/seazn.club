import "server-only";
import type postgres from "postgres";
import { HttpError } from "@/lib/errors";
import { advancingSides } from "@/server/engine-db/fed-seats";
import {
  replayLadder,
  type LadderEvent,
  type LadderJoinEvent,
  type LadderLeaveEvent,
  type LadderOutcome,
  type LadderPlaceEvent,
} from "@/lib/ladder/replay";

type Tx = postgres.TransactionSql;

/** A ladder read from its log: the order, top rung first, and the events that made it (the `start` row and the taken-back
 *  results are not among them). */
export interface Ladder {
  order: string[];
  events: LadderEvent[];
}

interface LadderStage {
  division_id: string;
  /** `stages.config.ladder_order`, whatever was stored there. */
  cached: unknown;
}

interface LogRow {
  seq: number;
  kind: "start" | LadderEvent["kind"];
  payload: Record<string, unknown>;
  fixture_id: string | null;
  confirmed_at: Date;
}

/** An event the ladder plays, with the match it came from (a result's) and when it was confirmed. */
export interface LoggedEvent {
  event: LadderEvent;
  fixtureId: string | null;
  at: Date;
}

/** The division's entrants as a ladder sees them. */
export interface Field {
  /** In the field, in the order a ladder starts in (RB7-D6): seed, nulls last, then creation. */
  live: string[];
  /** Every entrant with a row, those who left included, by id. A payload has no foreign key, so a deleted entrant's id stays in it. */
  known: ReadonlyMap<string, { name: string; status: string }>;
}

export interface OpenedLadder extends Ladder {
  field: Field;
  /** The order the events are played from, and those events with their matches and dates. */
  from: string[];
  log: LoggedEvent[];
  /** The log has its `start`. Without one `order` is what the ladder would start from. */
  started: boolean;
}

async function readField(tx: Tx, divisionId: string): Promise<Field> {
  const rows = await tx<{ id: string; name: string; status: string; live: boolean }[]>`
    select id, display_name as name, status, status in ('registered','confirmed') as live from entrants
     where division_id = ${divisionId}
     order by seed nulls last, created_at, id`;
  return { live: rows.filter((r) => r.live).map((r) => r.id), known: new Map(rows.map(({ id, name, status }) => [id, { name, status }])) };
}

const readLog = (tx: Tx, stageId: string): Promise<LogRow[]> =>
  tx<LogRow[]>`select seq::int as seq, kind, payload, fixture_id, confirmed_at from ladder_events where stage_id = ${stageId} order by seq`;

/** What an unstarted ladder starts from: the order it already stored (a ladder older than its log), each live entrant once
 *  at their first place, then every live entrant it does not hold in RB7-D6 order. No stored order is all of them. */
function startingOrder(cached: unknown, live: readonly string[]): string[] {
  const inField = new Set(live);
  const stored = new Set(Array.isArray(cached) ? (cached as string[]).filter((id) => inField.has(id)) : []);
  return [...stored, ...live.filter((id) => !stored.has(id))];
}

/** One stored row as the replay reads it, or nothing: the `start` is the starting order and not an event, a result taken
 *  back is kept but not played, and an entrant whose row is gone never joins (a ghost rung). */
function eventOf(row: LogRow, known: Field["known"]): LoggedEvent[] {
  if (row.kind === "start" || row.payload.voided === true) return [];
  if (row.kind === "join" && !known.has(row.payload.entrant as string)) return [];
  return [{ event: { kind: row.kind, ...row.payload } as LadderEvent, fixtureId: row.fixture_id, at: row.confirmed_at }];
}

function ladderOf(rows: readonly LogRow[], cached: unknown, field: Field): OpenedLadder {
  const start = rows.find((r) => r.kind === "start");
  const from = start ? (start.payload.order as string[]).filter((id) => field.known.has(id)) : startingOrder(cached, field.live);
  const log = rows.flatMap((r) => eventOf(r, field.known));
  const events = log.map((e) => e.event);
  return { order: replayLadder(from, events), events, field, from, log, started: start !== undefined };
}

/** The ladder as it stands, with no lock and nothing written: for a reader that only shows it (the standings). */
export async function readLadder(tx: Tx, stageId: string): Promise<OpenedLadder> {
  const [stage] = await tx<LadderStage[]>`
    select division_id, config->'ladder_order' as cached from stages where id = ${stageId}`;
  if (!stage) throw new HttpError(404, "stage not found");
  return ladderOf(await readLog(tx, stageId), stage.cached, await readField(tx, stage.division_id));
}

/**
 * The ladder, for a writer. Locks the stage row FIRST: every writer replays the log in JS and rewrites the cache from it, so
 * two that read the same log would lose one of their events. The lock is the row's alone and never the `division:` lock,
 * because the result hook comes here holding `fixture:` (the one order: `division:`, stage seats, `fixture:`, rows).
 *
 * A ladder with no `start` gets it here (RB7-D3, D6), and the cache with it. One with nobody in the field gets neither: an
 * empty start would be the ladder's order for good. A started one first gets the results and the undos its log missed
 * (`logMissedResults`), and a cache that fell behind the log is written again.
 */
async function openLadder(tx: Tx, stageId: string): Promise<OpenedLadder> {
  const [stage] = await tx<LadderStage[]>`
    select division_id, config->'ladder_order' as cached from stages where id = ${stageId} for no key update`;
  if (!stage) throw new HttpError(404, "stage not found");
  const field = await readField(tx, stage.division_id);
  await logMissedResults(tx, stageId);
  const opened = ladderOf(await readLog(tx, stageId), stage.cached, field);
  if (opened.started) {
    if (JSON.stringify(stage.cached) !== JSON.stringify(opened.order)) await writeCache(tx, stageId, opened.order);
    return opened;
  }
  const from = startingOrder(stage.cached, field.live);
  if (from.length === 0) return opened;
  await startLadder(tx, stageId, from);
  return ladderOf(await readLog(tx, stageId), stage.cached, field);
}

/** The ladder starts in `order`, top rung first: its `start` and the cache. For a ladder with no log yet. */
export async function startLadder(tx: Tx, stageId: string, order: readonly string[]): Promise<void> {
  await tx`
    insert into ladder_events (stage_id, org_id, seq, kind, payload)
    select s.id, s.org_id, 0, 'start', ${tx.json({ order } as never)} from stages s where s.id = ${stageId}`;
  await writeCache(tx, stageId, order);
}

/** The log's word for a match with an outcome, by its winner. No winner - level, or neither side turned up - is a `draw`: nobody moves. */
function ladderOutcomeOf(outcome: unknown, challenger: string, defender: string): LadderOutcome {
  const { winner } = advancingSides(outcome, "ladder");
  return winner === challenger ? "challenger" : winner === defender ? "defender" : "draw";
}

/**
 * The repair of what the log missed. A score commits first and its hook writes the log in a second transaction, so a hook that failed
 * leaves a decided match with no event, or with the event of the result it replaced; and a result that was taken back still on the log,
 * its challenge closed. Every writer comes through here, and so does Finish: the next of them puts each match as it stands on the log,
 * in the order the results were confirmed.
 *
 * Confirmed is when the match got its result. `finished_at` is that too, save for a match held first: an abandoned one keeps the time of
 * the abandon through the settle or the walkover that decides it, maybe days later (V432), and those two are dated by their own event.
 *
 * Only a match decided since the ladder's `start`: an older one without an event is inside the starting order already.
 */
async function logMissedResults(tx: Tx, stageId: string): Promise<void> {
  const matches = await tx<{ id: string; challenger: string; defender: string; outcome: unknown; at: Date; logged: LadderOutcome | null; closed: boolean }[]>`
    select f.id, f.home_entrant_id as challenger, f.away_entrant_id as defender, f.outcome, confirmed.at,
           case when e.payload->'voided' = 'true'::jsonb then null else e.payload->>'outcome' end as logged,
           coalesce(c.status in ('played', 'walkover'), false) as closed
      from ladder_events s
      join fixtures f on f.stage_id = s.stage_id
      cross join lateral (
        select greatest(f.finished_at, max(d.recorded_at)) as at from score_events d
         where d.fixture_id = f.id and d.type in ('core.settle', 'core.forfeit')) confirmed
      left join ladder_events e on e.fixture_id = f.id
      left join ladder_challenges c on c.fixture_id = f.id
     where s.stage_id = ${stageId} and s.kind = 'start'
       and f.home_entrant_id is not null and f.away_entrant_id is not null
       and (e.id is not null or c.status in ('played', 'walkover') or (f.outcome is not null and confirmed.at > s.confirmed_at))
     order by confirmed.at, f.id`;
  for (const { id: fixtureId, challenger, defender, at, logged, closed, ...match } of matches) {
    if (match.outcome === null) {
      if (logged !== null || closed) await takeResultBack(tx, fixtureId);
      continue;
    }
    const outcome = ladderOutcomeOf(match.outcome, challenger, defender);
    if (outcome !== logged) await logResult(tx, { stageId, fixtureId, challenger, defender, outcome, at });
  }
}

/** `loadLadder` is `openLadder` as the rest of the app sees it: the order and the events. */
export async function loadLadder(tx: Tx, stageId: string): Promise<Ladder> {
  const { order, events } = await openLadder(tx, stageId);
  return { order, events };
}

/** The cache alone, merged server-side: no other key of the stage's config is written back over (design §T2). */
async function writeCache(tx: Tx, stageId: string, order: readonly string[]): Promise<void> {
  await tx`update stages set config = config || ${tx.json({ ladder_order: order } as never)} where id = ${stageId}`;
}

/** Whether anything has happened on the ladder yet, a challenge or an event. Until then its order is the seeds of whoever is in the field, so
 *  there is nobody to take off it. */
export async function ladderInUse(tx: Tx, stageId: string): Promise<boolean> {
  const [{ used }] = await tx<{ used: boolean }[]>`
    select exists (select 1 from ladder_events e where e.stage_id = ${stageId}) or exists (select 1 from fixtures f where f.stage_id = ${stageId}) as used`;
  return used;
}

/** After a write to the log, under the stage lock: replay it and store the order it gives. */
async function replayAndCache(tx: Tx, stageId: string): Promise<OpenedLadder> {
  const ladder = await readLadder(tx, stageId);
  if (ladder.started) await writeCache(tx, stageId, ladder.order);
  return ladder;
}

/** The row of a match's result, written or rewritten, and its challenge closed. `at` is when the result was confirmed, now unless the
 *  log is catching up. */
async function logResult(
  tx: Tx,
  r: { stageId: string; fixtureId: string; challenger: string; defender: string; outcome: LadderOutcome; by?: string | null; at?: Date },
): Promise<void> {
  const at = r.at ?? null;
  await tx`
    insert into ladder_events (stage_id, org_id, seq, kind, payload, fixture_id, confirmed_at, created_by)
    select s.id, s.org_id, (select coalesce(max(e.seq), 0) + 1 from ladder_events e where e.stage_id = s.id),
           'result', ${tx.json({ challenger: r.challenger, defender: r.defender, outcome: r.outcome })}, ${r.fixtureId},
           coalesce(${at}::timestamptz, now()), ${r.by ?? null}
      from stages s where s.id = ${r.stageId}
    on conflict (fixture_id) do update
      set payload = excluded.payload, created_by = coalesce(ladder_events.created_by, excluded.created_by)`;
  // `closed_at` is when the result was confirmed, the clock of the rematch cooldown (RB7-D18): a correction does not move it.
  await tx`
    update ladder_challenges set status = 'played', closed_at = coalesce(${at}::timestamptz, now())
     where fixture_id = ${r.fixtureId} and status in ('open', 'accepted')`;
}

/** A match has no result any more: its event is kept and not played, and its challenge is as open as it was before the result closed it. */
async function takeResultBack(tx: Tx, fixtureId: string): Promise<void> {
  await tx`update ladder_events set payload = payload || '{"voided": true}'::jsonb where fixture_id = ${fixtureId}`;
  await tx`
    update ladder_challenges set status = case when accepted_at is null then 'open' else 'accepted' end, closed_at = null
     where fixture_id = ${fixtureId} and status in ('played', 'walkover')`;
}

export type LadderResultRecord = {
  stageId: string;
  fixtureId: string;
  /** The home entrant of the challenge's match. */
  challenger: string;
  defender: string;
  /** The user who confirmed it; absent for the system and an API key. */
  by?: string | null;
} & ({ outcome: LadderOutcome; voided?: undefined } | { voided: true; outcome?: undefined });

/**
 * A challenge's match has a result, another result, or none any more; returns the ladder after it.
 *
 * One row per match (RB7-D4), keyed by the match. A first result goes to the end of the log. A correction rewrites the row
 * where it stands, a result taken back marks it `voided`, and scoring that match again clears the mark: all three keep the
 * row's `seq`, so everything confirmed after it is replayed in the order it was confirmed.
 *
 * Taking back a result the log does not hold writes nothing. That is an undo in the middle of a match (there was no result to
 * take back, and reserving a place now would date the coming result too early), or a result older than the log: that one is
 * inside the starting order, and correcting it puts its row at the END of the log. Accepted: the ladders older than V607
 * are the owner's own tests.
 */
export async function recordLadderResult(tx: Tx, record: LadderResultRecord): Promise<string[]> {
  const { stageId, fixtureId } = record;
  await openLadder(tx, stageId);
  if (record.voided) await takeResultBack(tx, fixtureId);
  else await logResult(tx, record);
  return (await replayAndCache(tx, stageId)).order;
}

/**
 * RB7-D1, D2, D4, D31: a match's result as it stands now, put on its ladder's log. Every way a result can change comes here: a
 * decision, a walkover, a level match, a correction, and an undo (no outcome: the result is taken back). The challenger is the HOME
 * entrant (`issueChallenge` seats them there). On any other kind of stage it is one read and nothing; a match that lost a side to a
 * deleted entrant has no result a ladder can read. The caller holds the match's `fixture:` lock.
 */
export async function recordLadderMatch(tx: Tx, fixtureId: string, by: string | null): Promise<void> {
  const [match] = await tx<{ stage_id: string; challenger: string | null; defender: string | null; outcome: unknown }[]>`
    select f.stage_id, f.home_entrant_id as challenger, f.away_entrant_id as defender, f.outcome
      from fixtures f join stages s on s.id = f.stage_id
     where f.id = ${fixtureId} and s.kind = 'ladder'`;
  if (!match || match.challenger === null || match.defender === null) return;
  const { stage_id: stageId, challenger, defender, outcome } = match;
  const at = { stageId, fixtureId, challenger, defender, by };
  await recordLadderResult(tx, outcome === null ? { ...at, voided: true } : { ...at, outcome: ladderOutcomeOf(outcome, challenger, defender) });
}

export type LadderWriteRefusal = "already_on_ladder" | "not_on_ladder" | "rung_out_of_range";

/** The event is one no ladder can hold: nothing was written. */
export class LadderWriteRefused extends Error {
  override readonly name = "LadderWriteRefused";
  constructor(readonly reason: LadderWriteRefusal) {
    super(`ladder event refused: ${reason}`);
  }
}

/**
 * An event that is no match's result: somebody joins at the bottom (RB7-D22, D25), leaves (D24), or is placed on a rung
 * (D23). Returns the ladder after it. The replay forgives a malformed event (it clamps a rung and skips a stranger), so the
 * log must never hold one: it is refused here, by the ladder as it stands.
 */
export async function appendLadderEvent(
  tx: Tx,
  stageId: string,
  event: LadderJoinEvent | LadderLeaveEvent | LadderPlaceEvent,
  by: string | null = null,
): Promise<string[]> {
  const { order } = await openLadder(tx, stageId);
  const holds = order.includes(event.entrant);
  if (event.kind === "join" && holds) throw new LadderWriteRefused("already_on_ladder");
  if (event.kind !== "join" && !holds) throw new LadderWriteRefused("not_on_ladder");
  if (event.kind === "place" && !(Number.isInteger(event.rung) && event.rung >= 1 && event.rung <= order.length)) {
    throw new LadderWriteRefused("rung_out_of_range");
  }
  const { kind, ...payload } = event;
  await tx`
    insert into ladder_events (stage_id, org_id, seq, kind, payload, created_by)
    select s.id, s.org_id, (select coalesce(max(e.seq), 0) + 1 from ladder_events e where e.stage_id = s.id),
           ${kind}, ${tx.json(payload as never)}, ${by}
      from stages s where s.id = ${stageId}`;
  return (await replayAndCache(tx, stageId)).order;
}

/** Every live entrant the ladder does not hold joins the bottom (RB7-D22), in the order a ladder starts in; returns the
 *  ladder after it. Idempotent: with nobody missing it only loads the ladder. */
export async function joinMissingEntrants(tx: Tx, stageId: string): Promise<OpenedLadder> {
  const ladder = await openLadder(tx, stageId);
  const missing = ladder.field.live.filter((id) => !ladder.order.includes(id));
  if (missing.length === 0) return ladder;
  await tx`
    insert into ladder_events (stage_id, org_id, seq, kind, payload)
    select s.id, s.org_id, last.seq + m.ord, 'join', jsonb_build_object('entrant', m.entrant)
      from stages s
      cross join (select coalesce(max(e.seq), 0) as seq from ladder_events e where e.stage_id = ${stageId}) last
      cross join unnest(${missing}::text[]) with ordinality as m(entrant, ord)
     where s.id = ${stageId}`;
  return replayAndCache(tx, stageId);
}
