import "server-only";
// W7a app PR A Task 7 (RB7-O13, O1 writer half): the americano no-show - the organiser names the PERSONS who did not turn up for a
// match, and the match is forfeited as a walkover by the pair holding them (by "both" when both pairs hold one).
//
// Storage (V571 `fixture_absences`): one row per absent person. Why rows at all: a walkover by a PAIR says the pair did not play, but
// americano credits persons (O1): with rows, only the listed persons are absent and a lone absentee's partner is present; a forfeit
// with no rows reads as the forfeiting side absent. So a pair-level forfeit must never stand without its rows (pre-flight F3).
//
// ONE transaction (F3): the rows and the ledger write commit or roll back together. Rows first, then the forfeit through the one append
// path (`appendEventInTx`), in the same transaction - a forfeit the engine refuses (a walkover once play is recorded; scoring closed
// before the division's Start) rolls the rows back with it, and no window exists in which the forfeit stands without its rows. The
// after-commit work `scoreEvent` runs for a decision runs once, after the commit (`afterNoShow`; the shape `void-lines.ts` set for a
// server write that is not one scorer tap).
//
// Re-record (F3: "settled" is decided / finalized / cancelled - and abandoned, the withdrawal's expunge, R27): a match forfeited by an
// earlier WALKOVER is not settled - a second call replaces the set. When the forfeiting side changes, the standing walkover is voided
// (`core.void`) and the new one recorded, both in the same transaction; when it does not, only the rows change and the ledger is left
// alone. A forfeit for any other reason (a retirement, a disqualification, a withdrawal's) is a settled result, never a no-show to
// replace.
//
// UNDO (named for Task 9): the engine's own `core.void` of the forfeit event (the pad's or console's Undo, `scoreEvent`) takes the
// match back to scheduled. The rows stay; the standings loader reads them only while the fixture is `forfeited`, so an undone no-show
// leaves them unread, and the next no-show on the match replaces them.
//
// Locks, in the house order (division: -> stage seats -> fixture: -> division-config:): `division:` first (a withdrawal cascade takes
// its lock row under it, withdrawal-cascade-lock.ts, so a running cascade is seen or has not started), then the stage's seats, then the
// fixture's append lock; `appendEventInTx` re-takes the fixture lock (re-entrant) and takes `division-config:` shared after it.
import { EngineError } from "@seazn/engine/core";
import { withTenant, type Tx } from "@/lib/db";
import { DIVISION_GATE_REASON, divisionScoringClosed } from "@/lib/division-phase";
import { HttpError } from "@/lib/errors";
import { divisionMessages, fixtureMessage, publishFixtureUpdate } from "@/lib/realtime";
import { NoShowRequest } from "@/server/api-v1/schemas";
import type { AuthCtx } from "@/server/api-v1/auth";
import { appendEventInTx } from "@/server/engine-db/append-event";
import { lockStageSeats } from "@/server/engine-db/fed-seats";
import { log } from "@/server/logger";
import { broadcastWithMatchDay } from "./match-day-nudges";
import { schedulePlayerStatsRefresh } from "./player-stats-refresh";
import { humanizeEngineMessage, invalidatePublicCache, onDecided, refreshDiscipline, refreshNews } from "./scoring";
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

interface Written {
  divisionId: string;
  /** The ledger moved (a forfeit, possibly after the void of the one it replaces): the decision's after-commit work is owed. */
  ledgerMoved: boolean;
  released: string[];
}

/**
 * Record the persons `absentPersonIds` absent from an americano (or mexicano) match: their rows replace the match's absence set, and
 * the match is forfeited as a walkover by the pair holding them, or by "both". Refused, nothing written: 400 (empty, a person named
 * twice, more than four, not ids); 404 (no such fixture in this org); 422 NO_SHOW_NOT_AMERICANO; 409 NO_SHOW_ALREADY_SETTLED; 409
 * NO_SHOW_WITHDRAWAL_RUNNING; 422 NO_SHOW_PERSON_NOT_SEATED; the engine's own refusal of the forfeit (WRONG_PHASE before the division's
 * Start, FORFEIT_REASON_WRONG_PHASE once play is recorded).
 */
export async function recordAmericanoNoShow(auth: AuthCtx, fixtureId: string, absentPersonIds: readonly string[]): Promise<NoShowResult> {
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
      if (await withdrawalCascadeRunning(tx, f.division_id)) throw noShowRefusal("NO_SHOW_WITHDRAWAL_RUNNING", { divisionId: f.division_id });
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

      // Rows first: the set is replaced whole.
      await tx`delete from fixture_absences where fixture_id = ${fixtureId}`;
      await tx`
        insert into fixture_absences ${tx(absent.map((person_id) => ({ fixture_id: fixtureId, person_id, org_id: auth.orgId, recorded_by: auth.userId })))}`;

      // Then the ledger, in this transaction. A standing walkover by the same side already says what this no-show says.
      if (standing !== null && standing.by === by) return { divisionId: f.division_id, ledgerMoved: false, released: [] };
      const [{ tip }] = await tx<{ tip: number }[]>`select coalesce(max(seq), 0)::int as tip from score_events where fixture_id = ${fixtureId}`;
      let seq = tip;
      const released: string[] = [];
      if (standing !== null) {
        const voided = await appendEventInTx(tx, auth.orgId, fixtureId, seq, {
          type: "core.void",
          payload: { event_id: standing.id },
          voids: standing.id,
          recordedBy: auth.userId,
        });
        seq = voided.appended.seq;
        released.push(...voided.appended.released);
      }
      const forfeit = await appendEventInTx(tx, auth.orgId, fixtureId, seq, {
        type: "core.forfeit",
        payload: { by, reason: "walkover" },
        recordedBy: auth.userId,
      });
      // The engine decides the walkover; anything else is not the state this writer exists to leave (the rows would then describe a
      // match that is not forfeited).
      if (forfeit.appended.status !== "forfeited") {
        throw new Error(`recordAmericanoNoShow: fixture ${fixtureId} is ${forfeit.appended.status} after the walkover, not forfeited`);
      }
      released.push(...forfeit.appended.released);
      return { divisionId: f.division_id, ledgerMoved: true, released };
    });
  } catch (err) {
    if (err instanceof EngineError && err.code !== "SEQ_CONFLICT") err.message = await humanizeEngineMessage(auth.orgId, err.message);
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
  let advanced: readonly string[] = written.released;
  try {
    if (written.ledgerMoved) {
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
      written.ledgerMoved,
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
