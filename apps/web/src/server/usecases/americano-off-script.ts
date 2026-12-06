import "server-only";
// W7a app PR A Task 7 (RB7-O13, O1 writer half): the americano no-show - the organiser names the PERSONS who did not turn up for a
// match, and the match is forfeited as a walkover by the pair holding them (by "both" when both pairs hold one).
//
// Storage (V576 `fixture_absences`): one row per absent person. Why rows at all: a walkover by a PAIR says the pair did not play, but
// americano credits persons (O1): with rows, only the listed persons are absent and a lone absentee's partner is present; a forfeit
// with no rows reads as the forfeiting side absent. So a pair-level forfeit must never stand without its rows (pre-flight F3).
//
// ONE transaction (F3): the rows and the ledger write commit or roll back together. The old set is deleted, the forfeit is recorded through
// the one append path (`appendEventInTx`), and the new rows are written naming it (`forfeit_event_id`), all in the same transaction - a
// forfeit the engine refuses (a walkover once play is recorded; scoring closed before the division's Start) writes no row, a row that
// fails takes the forfeit back with it, and no window exists in which the forfeit stands without its rows. The after-commit work
// `scoreEvent` runs for a decision runs once, after the commit (`afterNoShow`; the shape `void-lines.ts` set for a server write that is
// not one scorer tap), with `appendEvent`'s own after-commit logs and RESULT_ENTERED capture for each append (`afterAppend`; a shared
// after-append helper with append-event.ts is a follow-up).
//
// Re-record (F3: "settled" is decided / finalized / cancelled - and abandoned, the withdrawal's expunge, R27): a match forfeited by an
// earlier WALKOVER is not settled - a second call replaces the set. When the forfeiting side changes, the standing walkover is voided
// (`core.void`) and the new one recorded, both in the same transaction; when it does not, only the rows change and the ledger is left
// alone. A forfeit for any other reason (a retirement, a disqualification, a withdrawal's) is a settled result, never a no-show to
// replace.
//
// THE READING RULE (Task 9 reads it through `standingAbsences`, below): each row names the forfeit event it belongs to
// (`forfeit_event_id`: the walkover this writer recorded, or the standing walkover a same-side re-record kept), and the rows count only
// while that event is the fixture's STANDING forfeit - the fixture is `forfeited` (or `finalized` after it: a finalize locks the
// forfeit, it does not undo it) and the event is not voided. UNDO: the engine's own
// `core.void` of the forfeit event (the pad's or console's Undo, `scoreEvent`) takes the match back to scheduled; the rows stay and are
// unread, and stay unread if the scorer then forfeits the match again (another walkover, a retirement): they name the voided event, not
// the new one. The next no-show on the match replaces them.
//
// Locks, in the house order (division: -> stage seats -> fixture: -> division-config:): `division:` first (a withdrawal cascade takes
// its lock row under it, withdrawal-cascade-lock.ts, so a running cascade is seen or has not started), then the stage's seats, then the
// fixture's append lock; `appendEventInTx` re-takes the fixture lock (re-entrant) and takes `division-config:` shared after it.
import { EngineError } from "@seazn/engine/core";
import { ABSENCE_READ_STATUSES } from "@/lib/americano-standings";
import { withTenant, type Tx } from "@/lib/db";
import { DIVISION_GATE_REASON, divisionScoringClosed } from "@/lib/division-phase";
import { HttpError } from "@/lib/errors";
import { EVENTS } from "@/lib/analytics-events";
import { captureServer } from "@/lib/posthog-server";
import { divisionMessages, fixtureMessage, publishFixtureUpdate } from "@/lib/realtime";
import { NoShowRequest } from "@/server/api-v1/schemas";
import type { AuthCtx } from "@/server/api-v1/auth";
import { appendEventInTx, type AppendResult, type FirstResult } from "@/server/engine-db/append-event";
import { lockStageSeats } from "@/server/engine-db/fed-seats";
import { log } from "@/server/logger";
import { broadcastWithMatchDay } from "./match-day-nudges";
import { schedulePlayerStatsRefresh } from "./player-stats-refresh";
// Imported at the call, never at module load: americano.ts (reached by the public read's chain through the standings seam) imports this
// file for `standingAbsencesSql`, and scoring.ts drags org-posts.ts's module-load `sql` in with it - a suite that mocks `@/lib/db` with no
// exports (external-play-read-module-load, fetch-registrant-details) would fail to load.
const scoring = () => import("./scoring");
import { withdrawalCascadeRunning } from "./withdrawal-cascade-lock";

export type NoShowRefusalCode = "NO_SHOW_NOT_AMERICANO" | "NO_SHOW_ALREADY_SETTLED" | "NO_SHOW_PERSON_NOT_SEATED" | "NO_SHOW_WITHDRAWAL_RUNNING";

/** Each refusal's status and the server's English sentence (Task 10 localises the codes, pre-flight F5, as Task 6's were). 422 when no
 *  re-send can succeed; 409 when the match's or the division's state refuses it. */
export const NO_SHOW_REFUSALS: Readonly<Record<NoShowRefusalCode, { status: number; en: string }>> = {
  NO_SHOW_NOT_AMERICANO: { status: 422, en: "Only an americano or mexicano match records a no-show." },
  NO_SHOW_ALREADY_SETTLED: { status: 409, en: "This match is already settled, so a no-show cannot be recorded on it." },
  NO_SHOW_PERSON_NOT_SEATED: { status: 422, en: "Only a player seated in this match can be marked absent." },
  NO_SHOW_WITHDRAWAL_RUNNING: { status: 409, en: "A withdrawal is being applied in this division. Try again in a moment." },
};

function noShowRefusal(code: NoShowRefusalCode, details?: Record<string, unknown>): HttpError {
  const { status, en } = NO_SHOW_REFUSALS[code];
  return new HttpError(status, en, code, details);
}

/** Statuses that hold a result a no-show would overwrite (global constraints' terminal set, less `forfeited`, which is asked below). */
const SETTLED: ReadonlySet<string> = new Set(["decided", "finalized", "abandoned", "cancelled"]);

export interface NoShowResult {
  fixture_id: string;
  status: "forfeited";
  absent: string[];
}

interface FixtureRow {
  id: string;
  division_id: string;
  stage_id: string;
  stage_kind: string;
  division_status: string;
  status: string;
  home_entrant_id: string | null;
  away_entrant_id: string | null;
}

async function readFixture(tx: Tx, fixtureId: string): Promise<FixtureRow> {
  const [f] = await tx<FixtureRow[]>`
    select f.id, f.division_id, f.stage_id, s.kind as stage_kind, d.status as division_status, f.status,
           f.home_entrant_id, f.away_entrant_id
      from fixtures f join stages s on s.id = f.stage_id join divisions d on d.id = f.division_id
     where f.id = ${fixtureId}`;
  if (!f) throw new HttpError(404, "fixture not found");
  return f;
}

/** The forfeit standing on the fixture's ledger (not voided), newest first; null when none stands. */
async function standingForfeit(tx: Tx, fixtureId: string): Promise<{ id: string; by: string; reason: string } | null> {
  const [e] = await tx<{ id: string; payload: { by: string; reason: string } }[]>`
    select e.id, e.payload from score_events e
     where e.fixture_id = ${fixtureId} and e.type = 'core.forfeit'
       and not exists (select 1 from score_events v where v.fixture_id = e.fixture_id and v.voids_event_id = e.id)
     order by e.seq desc limit 1`;
  return e ? { id: e.id, by: e.payload.by, reason: e.payload.reason } : null;
}

/** One append this writer made, as `appendEvent` would see it after its commit (its logs and its RESULT_ENTERED capture). */
interface Appended {
  appended: AppendResult;
  firstResult: FirstResult | null;
}

interface Written {
  divisionId: string;
  /** The appends, in ledger order (a void of the replaced walkover, then the new walkover); empty for a rows-only re-record. */
  appends: Appended[];
  released: string[];
}

/**
 * Record the persons `absentPersonIds` absent from an americano (or mexicano) match: their rows replace the match's absence set, and
 * the match is forfeited as a walkover by the pair holding them, or by "both". Refused, nothing written: 400 (empty, a person named
 * twice, more than four, not ids); 404 (no such fixture in this org); 422 NO_SHOW_NOT_AMERICANO; 409 NO_SHOW_ALREADY_SETTLED; 409
 * NO_SHOW_WITHDRAWAL_RUNNING; 422 NO_SHOW_PERSON_NOT_SEATED; the engine's own refusal of the forfeit (WRONG_PHASE before the division's
 * Start, FORFEIT_REASON_WRONG_PHASE once play is recorded).
 */
export async function recordAmericanoNoShow(
  auth: AuthCtx,
  fixtureId: string,
  absentPersonIds: readonly string[],
  /** App PR B Task 8 (designer's call 314): the withdrawal cascade records its leaver's unstarted court as a no-show - it IS the running
   *  withdrawal this writer otherwise waits out (NO_SHOW_WITHDRAWAL_RUNNING), so it alone skips that refusal. */
  opts: { byCascade?: true } = {},
): Promise<NoShowResult> {
  const { absent } = NoShowRequest.parse({ absent: [...absentPersonIds] });
  let written: Written;
  try {
    written = await withTenant(auth.orgId, async (tx) => {
      const first = await readFixture(tx, fixtureId);
      await tx`select pg_advisory_xact_lock(hashtext(${"division:" + first.division_id}))`;
      await lockStageSeats(tx, first.stage_id);
      await tx`select pg_advisory_xact_lock(hashtext(${"fixture:" + fixtureId}))`;
      const f = await readFixture(tx, fixtureId);

      if (f.stage_kind !== "americano") throw noShowRefusal("NO_SHOW_NOT_AMERICANO", { fixtureId, kind: f.stage_kind });
      if (SETTLED.has(f.status)) throw noShowRefusal("NO_SHOW_ALREADY_SETTLED", { fixtureId, status: f.status });
      const standing = f.status === "forfeited" ? await standingForfeit(tx, fixtureId) : null;
      // A forfeited match is a no-show's to replace only when a walkover stands on it; any other forfeit is a settled result.
      if (f.status === "forfeited" && standing?.reason !== "walkover") {
        throw noShowRefusal("NO_SHOW_ALREADY_SETTLED", { fixtureId, status: f.status, reason: standing?.reason ?? null });
      }
      if (opts.byCascade !== true && (await withdrawalCascadeRunning(tx, f.division_id))) throw noShowRefusal("NO_SHOW_WITHDRAWAL_RUNNING", { divisionId: f.division_id });
      if (f.home_entrant_id === null || f.away_entrant_id === null) {
        throw noShowRefusal("NO_SHOW_PERSON_NOT_SEATED", { fixtureId, notSeated: absent });
      }

      // Who sits on which side: the members of the match's two pair entrants.
      const seats = await tx<{ person_id: string; entrant_id: string }[]>`
        select person_id, entrant_id from entrant_members where entrant_id in (${f.home_entrant_id}, ${f.away_entrant_id})`;
      const sideOf = new Map(seats.map((s) => [s.person_id, s.entrant_id]));
      const notSeated = absent.filter((p) => !sideOf.has(p));
      if (notSeated.length > 0) throw noShowRefusal("NO_SHOW_PERSON_NOT_SEATED", { fixtureId, notSeated });

      // The scoring door's division gate (scoring.ts `assertEntitledToScore`; void-lines.ts asks it the same way): before the Start the
      // forfeit is refused, as Task 1 observation 2a recorded.
      if (divisionScoringClosed(f.division_status)) {
        throw new EngineError("WRONG_PHASE", "division has not started — scoring is closed", {
          divisionStatus: f.division_status,
          reason: DIVISION_GATE_REASON.notStarted,
        });
      }

      const sides = new Set(absent.map((p) => sideOf.get(p)!));
      const by = sides.size === 2 ? "both" : [...sides][0]!;

      // The set is replaced whole: the old rows go first, whichever event they named.
      await tx`delete from fixture_absences where fixture_id = ${fixtureId}`;
      const writeRows = async (forfeitEventId: string) => {
        await tx`
          insert into fixture_absences ${tx(
            absent.map((person_id) => ({ fixture_id: fixtureId, person_id, org_id: auth.orgId, forfeit_event_id: forfeitEventId, recorded_by: auth.userId })),
          )}`;
      };

      // A standing walkover by the same side already says what this no-show says: the ledger is left alone, the rows name that walkover.
      if (standing !== null && standing.by === by) {
        await writeRows(standing.id);
        return { divisionId: f.division_id, appends: [], released: [] };
      }
      const [{ tip }] = await tx<{ tip: number }[]>`select coalesce(max(seq), 0)::int as tip from score_events where fixture_id = ${fixtureId}`;
      let seq = tip;
      const appends: Appended[] = [];
      if (standing !== null) {
        const voided = await appendEventInTx(tx, auth.orgId, fixtureId, seq, {
          type: "core.void",
          payload: { event_id: standing.id },
          voids: standing.id,
          recordedBy: auth.userId,
        });
        seq = voided.appended.seq;
        appends.push(voided);
      }
      const forfeit = await appendEventInTx(tx, auth.orgId, fixtureId, seq, {
        type: "core.forfeit",
        payload: { by, reason: "walkover" },
        recordedBy: auth.userId,
      });
      appends.push(forfeit);
      // The engine decides the walkover; anything else is not the state this writer exists to leave (the rows would then describe a
      // match that is not forfeited).
      if (forfeit.appended.status !== "forfeited") {
        throw new Error(`recordAmericanoNoShow: fixture ${fixtureId} is ${forfeit.appended.status} after the walkover, not forfeited`);
      }
      // Then the rows, naming the walkover just recorded - in this transaction, so neither stands without the other.
      await writeRows(forfeit.appended.event.id);
      return { divisionId: f.division_id, appends, released: appends.flatMap((a) => a.appended.released) };
    });
  } catch (err) {
    if (err instanceof EngineError && err.code !== "SEQ_CONFLICT") err.message = await (await scoring()).humanizeEngineMessage(auth.orgId, err.message);
    throw err;
  }
  await afterNoShow(auth, fixtureId, written);
  return { fixture_id: fixtureId, status: "forfeited", absent };
}

/** The after-commit work of a no-show, once - what `scoreEvent` runs after a decision (scoring.ts): the player-stats refresh, the
 *  decision's hooks (`onDecided`: the table, the bracket, the stage's auto-advance), the discipline fold and the news draft, then the
 *  public caches and the pushes. A rows-only re-record moves no decision, so it only drops the caches and pushes. The write already
 *  stands: a hook that fails is logged by name, except `onDecided`'s own fill, which stays loud as it is for a score; the caches always
 *  go last (`finally`). */
async function afterNoShow(auth: AuthCtx, fixtureId: string, written: Written): Promise<void> {
  const { invalidatePublicCache, onDecided, refreshDiscipline, refreshNews } = await scoring();
  for (const a of written.appends) await afterAppend(auth.orgId, fixtureId, a);
  const ledgerMoved = written.appends.length > 0;
  let advanced: readonly string[] = written.released;
  try {
    if (ledgerMoved) {
      schedulePlayerStatsRefresh(auth.orgId, { fixtureId });
      const filled = await onDecided(auth, fixtureId, { autoAdvance: true, standingsCause: "result" });
      advanced = [...written.released, ...filled.filter((id) => !written.released.includes(id))];
      try {
        await refreshDiscipline(auth, fixtureId);
      } catch (err) {
        log.error({ err, event: "discipline_refresh_failed", fixtureId }, "no-show: the discipline fold did not run (the no-show stands)");
      }
      await refreshNews(auth, fixtureId);
    }
  } finally {
    await invalidatePublicCache(
      auth.orgId,
      fixtureId,
      ledgerMoved,
      (scope) => {
        broadcastWithMatchDay(
          scope?.matchDay,
          [fixtureMessage(fixtureId, "event"), ...(scope ? divisionMessages(scope.divisionId, "score") : []), ...advanced.map((id) => fixtureMessage(id, "schedule"))],
          "score",
        );
      },
      advanced,
    ).catch((err: unknown) => {
      log.error({ err, fixtureId, divisionId: written.divisionId }, "no-show: public cache invalidation failed (the no-show stands)");
      void publishFixtureUpdate(fixtureId, "event");
    });
  }
}

/** `appendEvent`'s after-commit half for one append this writer made in its own transaction (append-event.ts, after its `withTenant`):
 *  the "scoring event appended" log, the "fixture decided" log, and the activation funnel's RESULT_ENTERED capture when the append is
 *  the fixture's first result - so a no-show that is a fixture's first decided result is counted exactly as a scorer's walkover is.
 *  Kept line for line with append-event.ts; a shared after-append helper is a follow-up (Task 7 review m1). */
async function afterAppend(orgId: string, fixtureId: string, { appended, firstResult }: Appended): Promise<void> {
  log.info(
    {
      fixtureId,
      sportKey: appended.sportKey,
      eventType: appended.event.type,
      seq: appended.seq,
      phase: (appended.state as { phase?: unknown }).phase ?? null,
      status: appended.status,
    },
    "scoring event appended",
  );
  if (firstResult !== null) {
    log.info(
      {
        fixtureId,
        sportKey: firstResult.sportKey,
        kind: (appended.outcome as { kind?: unknown }).kind ?? null,
        method: (appended.outcome as { method?: unknown }).method ?? null,
      },
      "fixture decided",
    );
    await captureServer({
      event: EVENTS.RESULT_ENTERED,
      distinctId: firstResult.distinctId,
      orgId,
      properties: {
        sport_key: firstResult.sportKey,
        status: firstResult.status,
        fixture_id: fixtureId,
        source: firstResult.source,
      },
    });
  }
}

/**
 * THE reading of a fixture's absence set (the rule at the head of this file; V576), as a SQL fragment over the `fixtures` row `on` names in
 * the enclosing query: the persons recorded absent, as a uuid array, counted only while the fixture is `forfeited` (or `finalized` after it:
 * `ABSENCE_READ_STATUSES`, lib/americano-standings.ts, the one list the standings read too) and the forfeit event the rows name is not
 * voided - i.e. it is the fixture's standing forfeit. Empty when no row counts. Task 9 (n3): the standings loader folds this into the SAME
 * statement that reads the fixtures' statuses and ledger, so the three are read from one snapshot; `standingAbsences` below is the same
 * fragment over a list of fixtures. Never read the table any other way.
 */
export function standingAbsencesSql(tx: Tx, on = "f") {
  const f = tx(on);
  return tx`array(
    select a.person_id
      from fixture_absences a
      join score_events e on e.id = a.forfeit_event_id and e.fixture_id = a.fixture_id and e.type = 'core.forfeit'
     where a.fixture_id = ${f}.id
       and ${f}.status in ${tx([...ABSENCE_READ_STATUSES])}
       and not exists (select 1 from score_events v where v.fixture_id = a.fixture_id and v.voids_event_id = a.forfeit_event_id)
     order by a.person_id)`;
}

/** The standing absences of each of `fixtureIds` (`standingAbsencesSql`, one statement). A fixture whose rows do not count is absent from
 *  the map. */
export async function standingAbsences(tx: Tx, fixtureIds: readonly string[]): Promise<Map<string, string[]>> {
  const out = new Map<string, string[]>();
  if (fixtureIds.length === 0) return out;
  const rows = await tx<{ fixture_id: string; absent: string[] }[]>`
    select f.id as fixture_id, ${standingAbsencesSql(tx, "f")} as absent
      from fixtures f
     where f.id in ${tx([...fixtureIds])}
     order by f.id`;
  for (const r of rows) if (r.absent.length > 0) out.set(r.fixture_id, r.absent);
  return out;
}
