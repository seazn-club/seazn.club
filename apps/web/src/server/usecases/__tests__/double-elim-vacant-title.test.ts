// W6 app PR B, Task 5b (X-CH-9 <- RB6-C4, X-CH-3's rule widened to a double elimination; X-FR-8 <- RB6-R7: both finalists 2nd, nobody 1st;
// owner ruling 306(c); design §4.2 "vacant", §4.1): when both finalists are out before the deciding match, the title is VACANT. The deciding
// match is stored as a departure double walkover (`forfeited`, `{ kind: "double_walkover" }`, both seats held, no event) - the knockout's own
// shape - and Reinstate reverses it. In a double elimination the deciding match is GF1 while the reset is not owed, and the reset once it is owed.
//
// EXPECTED VALUES come from the rulebook's oracle (`placesRB6`, `resetOwedRB6`, `stageCompleteRB6` in packages/reference) and from rows this file
// reads BEFORE the step under test - never from the code under test. Who the two finalists are is read off the stored outcomes of the lanes' last
// lines; which of GF1's seats is home is never assumed (both orders of departure and both doors are driven).
//
// Doors: a Withdraw (the cascade) after a Withdraw, and a bare status flip (ruling 111's self-withdrawal, which cascades nothing) then a Withdraw.
//
// TO RUN (scoped):
//   cd <worktree>/apps/web && eval "$(~/.claude/skills/seazn-local-env/scripts/seazn-env.sh env --label <label>)" && \
//   npx vitest run --reporter=json --outputFile=<tmp>.json src/server/usecases/__tests__/double-elim-vacant-title.test.ts
import { afterAll, describe, expect, it, vi } from "vitest";

vi.mock("next/cache", () => ({
  unstable_cache: (fn: (...args: unknown[]) => unknown) => fn,
  revalidateTag: vi.fn(),
}));

import { builtinModules } from "@seazn/engine/sports";
import { forEachSportAsync } from "@seazn/engine/testkit";
import { sql } from "@/lib/db";
import type { AuthCtx } from "@/server/api-v1/auth";
import { RESET_EXT_KEY, resetRowForm, resetRowFormOrNull, type ResetRowForm } from "@/lib/reset-row";
import { bracketStageIsDecided } from "@/server/engine-db/competition";
import { stageOpenCount } from "@/server/engine-db/stage-open-count";
import { declaredVariant, legacyAbandon, seedBracket } from "@/server/engine-db/__tests__/helpers/seed-bracket";
import { rulebookPlaces } from "@/server/engine-db/__tests__/helpers/de-places";
import { fixtureRow, playBadminton, post, rowsOf, type FixtureRow } from "@/server/engine-db/__tests__/helpers/w2b-rig";
import { gf1AfterForfeitRB6, resetOwedRB6, stageCompleteRB6, type Gf1State } from "../../../../../../packages/reference/src/index.ts";
import { patchEntrant, writeEntrantPatch } from "../entrants";
import { completeStage, getStandings } from "../stages";
import { withdrawEntrantCascade } from "../withdrawal";
import { divisionHistory, undoDivision } from "../history";

const HAS_DB = !!process.env.DATABASE_URL;

afterAll(async () => {
  if (!HAS_DB) return;
  const g = globalThis as { _sql?: { end(): Promise<void> } };
  const client = g._sql;
  g._sql = undefined;
  await client?.end();
});

// ─── the rig ───────────────────────────────────────────────────────────────────────────────────────────────────────────

/** The labels the generator wrote on a stage's reset row, read BEFORE any play: what "labels as generated" means. */
const GENERATED_LABELS = new Map<string, { home: unknown; away: unknown }>();

async function scene(n: number, reset = true, sport = "badminton", variant = "bwf") {
  const s = await seedBracket({ sport, variant: declaredVariant(sport, variant), stageKind: "double_elim", entrants: n, stageConfig: { bracketReset: reset } });
  if (reset) {
    const r = await resetNow(s.stageId);
    GENERATED_LABELS.set(s.stageId, { home: r.homeLabel, away: r.awayLabel });
  }
  return s;
}
type Scene = Awaited<ReturnType<typeof scene>>;

const byKey = (rows: readonly FixtureRow[], key: string): FixtureRow => {
  const r = rows.find((x) => x.ext_key === key);
  if (r === undefined) throw new Error(`rig: no line ${key}`);
  return r;
};
/** The highest-numbered line of a lane (rounds number sparsely, so the round, never the position). */
const laneFinal = (rows: readonly FixtureRow[], prefix: "wb-" | "lb-"): FixtureRow => {
  const lane = rows.filter((r) => r.ext_key?.startsWith(prefix));
  if (lane.length === 0) throw new Error(`rig: no ${prefix} lane`);
  return [...lane].sort((a, b) => b.round_no - a.round_no || b.seq_in_round - a.seq_in_round)[0]!;
};
const notGfOrReset = (r: FixtureRow) => r.ext_key !== "gf" && r.ext_key !== RESET_EXT_KEY;

/** Every seated, scheduled line before GF1 played out (`how`: home wins by play, or the AWAY side forfeits by a recorded walkover - sport-blind,
 *  one loss in a double elimination). */
async function playToGf1(s: { auth: AuthCtx; stageId: string }, how: "play" | "walkover" = "play"): Promise<void> {
  for (let guard = 0; guard < 80; guard++) {
    const next = (await rowsOf(s.stageId)).find((r) => r.status === "scheduled" && r.home_entrant_id !== null && r.away_entrant_id !== null && notGfOrReset(r));
    if (next === undefined) return;
    if (how === "play") await playBadminton(s.auth, next.id, true);
    else await post(s.auth, next.id, "core.forfeit", { by: next.away_entrant_id!, reason: "walkover" });
  }
  throw new Error("rig: the bracket did not reach GF1 in 80 lines");
}

/** The two grand finalists as the rulebook names them: the WB champion won the WB final, the LB champion the LB final (n >= 3). */
async function champions(stageId: string): Promise<{ wb: string; lb: string }> {
  const rows = await rowsOf(stageId);
  const wb = laneFinal(rows, "wb-").outcome?.winner;
  const lb = laneFinal(rows, "lb-").outcome?.winner;
  if (wb === undefined || lb === undefined) throw new Error("rig: the lanes' last lines are not decided");
  return { wb, lb };
}

/** Decide GF1 by play for the WB champion or the LB champion - found by identity, never by which seat is home. */
async function decideGf1(s: Scene, who: "wb" | "lb"): Promise<void> {
  const gf = byKey(await rowsOf(s.stageId), "gf");
  const target = (await champions(s.stageId))[who];
  await playBadminton(s.auth, gf.id, gf.home_entrant_id === target);
}

interface ResetState {
  id: string;
  status: string;
  outcome: { kind?: string; winner?: string; loser?: string; reason?: string } | null;
  home: string | null;
  away: string | null;
  homeLabel: unknown;
  awayLabel: unknown;
  events: number;
  xmin: string;
}
async function resetNow(stageId: string): Promise<ResetState> {
  const [r] = await sql<ResetState[]>`
    select f.id, f.status, f.outcome, f.home_entrant_id as home, f.away_entrant_id as away,
           f.home_slot_label as "homeLabel", f.away_slot_label as "awayLabel", f.xmin::text as xmin,
           (select count(*)::int from score_events e where e.fixture_id = f.id) as events
      from fixtures f where f.stage_id = ${stageId} and f.ext_key = ${RESET_EXT_KEY}`;
  if (r === undefined) throw new Error("rig: the stage has no gf-reset row");
  return r;
}
const formOf = (r: ResetState): ResetRowForm => resetRowForm({ status: r.status, outcome: r.outcome, home_entrant_id: r.home, away_entrant_id: r.away });

/** The events the fold reads: neither a void nor voided. */
const liveEvents = async (fixtureId: string) =>
  (
    await sql<{ n: number }[]>`
      select count(*)::int as n from score_events e
       where e.fixture_id = ${fixtureId} and e.type <> 'core.void'
         and not exists (select 1 from score_events v where v.fixture_id = e.fixture_id and v.voids_event_id = e.id)`
  )[0]!.n;

/** Every row of the stage as stored, with its version: equal before and after means NOTHING was written. */
const snapshotOf = (stageId: string) =>
  sql`select id, status, outcome, home_entrant_id, away_entrant_id, home_slot_label, away_slot_label, xmin::text as xmin from fixtures where stage_id = ${stageId} order by id`;

/** The stored ranks of a stage's placement snapshot, by entrant. */
async function ranksOf(auth: AuthCtx, stageId: string): Promise<Map<string, number>> {
  const snap = await getStandings(auth, stageId);
  const rows = snap.rows as { entrantId: string; rank: number }[];
  expect(rows.length, "anti-vacuity: the snapshot has rows").toBeGreaterThan(0);
  return new Map(rows.map((r) => [r.entrantId, r.rank]));
}
const entrantIdsOf = async (divisionId: string) => (await sql<{ id: string }[]>`select id from entrants where division_id = ${divisionId}`).map((e) => e.id);

/** The two doors a second finalist's departure can come through (see the header). */
type Door = "withdraws" | "flip_then_withdraw";
async function bothOut(s: { auth: AuthCtx }, first: string, second: string, door: Door): Promise<void> {
  if (door === "withdraws") await withdrawEntrantCascade(s.auth, first, {});
  else await writeEntrantPatch(s.auth, first, { status: "withdrawn" });
  await withdrawEntrantCascade(s.auth, second, {});
}

// ─── the shapes (X-CH-9) ───────────────────────────────────────────────────────────────────────────────────────────────

interface Shape {
  key: "reset_on" | "reset_off" | "owed_reset";
  title: string;
  /** The stage's setting. */
  reset: boolean;
  /** GF1 decided by play for the LB champion first, so the reset is owed (and seated) when the finalists leave. */
  lbWonGf1: boolean;
  /** The (door, who leaves first) pairs driven - each one a fresh division. */
  combos: readonly { door: Door; first: "wb" | "lb" }[];
}
const SHAPES: readonly Shape[] = [
  {
    key: "reset_on",
    title: "X-CH-9 both finalists out before the grand final: the title is vacant and both are 2nd",
    reset: true,
    lbWonGf1: false,
    combos: [
      { door: "flip_then_withdraw", first: "wb" },
      { door: "flip_then_withdraw", first: "lb" },
      { door: "withdraws", first: "wb" },
      { door: "withdraws", first: "lb" },
    ],
  },
  {
    key: "reset_off",
    title: "X-CH-9 the same with the reset off",
    reset: false,
    lbWonGf1: false,
    combos: [
      { door: "flip_then_withdraw", first: "lb" },
      { door: "withdraws", first: "wb" },
    ],
  },
  {
    key: "owed_reset",
    title: "X-CH-9 both out between a grand final the LB champion won and the owed reset: the reset is the vacant match",
    reset: true,
    lbWonGf1: true,
    combos: [
      { door: "flip_then_withdraw", first: "wb" },
      { door: "withdraws", first: "wb" },
      { door: "withdraws", first: "lb" },
    ],
  },
];

/** The rulebook's GF1 state a shape starts from, and what it says about the reset: an owed reset exists only after the LB champion won GF1. */
function oracleOf(shape: Shape): { gf1: Gf1State; resetOwed: boolean } {
  const gf1: Gf1State = shape.lbWonGf1 ? "lb_won" : "unsettled";
  return { gf1, resetOwed: resetOwedRB6(shape.reset ? "reset_if_needed" : "single_match", gf1) };
}

const shapesAsserted = new Set<string>();

/** Bring a shape to its start: every line before GF1 played; for `lbWonGf1`, GF1 decided for the LB champion. */
async function startOf(shape: Shape): Promise<{ s: Scene; ch: { wb: string; lb: string } }> {
  const s = await scene(4, shape.reset);
  await playToGf1(s);
  const ch = await champions(s.stageId);
  const want = oracleOf(shape);
  if (shape.lbWonGf1) {
    await decideGf1(s, "lb");
    expect(formOf(await resetNow(s.stageId)), `${shape.key}: premise - the rulebook says the reset is owed, and the stored row is`).toBe(want.resetOwed ? "owed" : "not_owed");
  }
  return { s, ch };
}

/** The assertions every vacant shape shares. Returns how many readers it asked (anti-vacuity). */
async function expectVacant(s: Scene, shape: Shape, ch: { wb: string; lb: string }, label: string): Promise<number> {
  const rows = await rowsOf(s.stageId);
  const gf = byKey(rows, "gf");
  const deciding = shape.lbWonGf1 ? byKey(rows, RESET_EXT_KEY) : gf;
  expect([deciding.status, deciding.outcome], `${label}: the deciding match is a departure double walkover`).toEqual(["forfeited", { kind: "double_walkover" }]);
  expect([deciding.home_entrant_id, deciding.away_entrant_id].sort(), `${label}: both seats held, the run sheet names who did not play`).toEqual([ch.wb, ch.lb].sort());
  expect(await liveEvents(deciding.id), `${label}: no event, as a bye is written`).toBe(0);
  if (shape.lbWonGf1) {
    expect([gf.status, gf.outcome?.winner], `${label}: GF1 stays what play made it`).toEqual(["decided", ch.lb]);
  } else if (shape.reset) {
    const reset = await resetNow(s.stageId);
    expect(formOf(reset), `${label}: GF1 is vacant, so no reset is owed`).toBe("not_owed");
    expect([reset.status, reset.outcome, reset.home, reset.away, reset.events], `${label}: the stored void, unseated, no event`).toEqual(["abandoned", null, null, null, 0]);
    expect({ home: reset.homeLabel, away: reset.awayLabel }, `${label}: its open seats read as generated`).toEqual(GENERATED_LABELS.get(s.stageId));
  } else {
    expect(rows.some((r) => r.ext_key === RESET_EXT_KEY), `${label}: the setting is off, so there is no reset row`).toBe(false);
  }
  // The completion reads: nothing is left open, and the stage completes.
  expect(await sql.begin((tx) => bracketStageIsDecided(tx as never, s.stageId)), `${label}: the completion read`).toBe(true);
  expect(await sql.begin((tx) => stageOpenCount(tx as never, s.stageId, "double_elim")), `${label}: the open count`).toBe(0);
  expect(stageCompleteRB6(shape.reset ? "reset_if_needed" : "single_match", shape.lbWonGf1 ? "lb_won" : "vacant", shape.lbWonGf1 ? "settled" : "unplayed"), `${label}: oracle - complete`).toBe(true);
  const done = await completeStage(s.auth, s.stageId);
  expect(done.completed, `${label}: Complete finishes the stage`).toBe(true);
  // The places, from the rulebook's oracle over the stored exits: two at 2nd, nobody 1st.
  const ids = await entrantIdsOf(s.divisionId);
  const oracle = rulebookPlaces(await rowsOf(s.stageId), ids);
  expect(oracle.title.kind, `${label}: the oracle reads a vacant title`).toBe("vacant");
  expect([...oracle.places.values()].filter((p) => p === 1), `${label}: oracle - nobody is 1st`).toHaveLength(0);
  expect([...oracle.places.values()].filter((p) => p === 2), `${label}: oracle - both finalists are 2nd`).toHaveLength(2);
  expect(oracle.exits, `${label}: anti-vacuity - the oracle found exits to place`).toBeGreaterThan(0);
  const stored = await ranksOf(s.auth, s.stageId);
  expect([...stored.entries()].sort(), `${label}: the stored places are the oracle's`).toEqual([...oracle.places.entries()].sort());
  expect(stored.size, `${label}: every entrant is placed`).toBe(ids.length);
  return 4;
}

describe("W6 T5b: a vacant title in a double elimination (X-CH-9, X-FR-8)", () => {
  for (const shape of SHAPES) {
    it.skipIf(!HAS_DB)(shape.title, async () => {
      // differential: today GF1 is left open with both finalists out - scheduled, no outcome, nothing written - the stage can never complete, and no
      // title is shown (and by two Withdraws in a row: GF1 stays a walkover to a finalist who has since withdrawn).
      let readers = 0;
      for (const combo of shape.combos) {
        const { s, ch } = await startOf(shape);
        const [first, second] = combo.first === "wb" ? [ch.wb, ch.lb] : [ch.lb, ch.wb];
        await bothOut(s, first, second, combo.door);
        readers += await expectVacant(s, shape, ch, `${shape.key} / ${combo.door} / ${combo.first} first`);
      }
      expect(readers, "readers asserted, 4 per combination").toBe(shape.combos.length * 4);
      shapesAsserted.add(shape.key);
    }, 1_800_000);
  }

  // `it.skipIf(!HAS_DB)`, never a plain `it`: with no DATABASE_URL (the unit shards) the three shape tests above skip, so their count can never reach 3.
  it.skipIf(!HAS_DB)("X-CH-9 shapes asserted = 3 (the whole file ran: reset on, reset off, an owed reset)", () => {
    expect([...shapesAsserted].sort()).toEqual(["owed_reset", "reset_off", "reset_on"]);
  });

  // ─── Reinstate reverses it ───────────────────────────────────────────────────────────────────────────────────────────

  const stageStatus = async (stageId: string) => (await sql<{ status: string }[]>`select status from stages where id = ${stageId}`)[0]!.status;

  it.skipIf(!HAS_DB)("X-CH-9 Reinstate reverses a vacant grand final: a walkover to the first finalist back, the final open again for the second; the stored places follow", async () => {
    // differential: today the revival probe is knockout-only and answers null, so a double elimination's vacant GF1 stays vacant for good (the
    // Reinstate falls through to the knockout late-entry wait and writes nothing to the final).
    let cases = 0;
    let placesChecked = 0;
    for (const shape of SHAPES) {
      for (const back of ["wb", "lb"] as const) {
        const label = `${shape.key} / ${back} back first`;
        const { s, ch } = await startOf(shape);
        await bothOut(s, ch.wb, ch.lb, "withdraws");
        expect((await completeStage(s.auth, s.stageId)).completed, `${label}: premise - the stage completed on the vacant title`).toBe(true);
        const [x, y] = back === "wb" ? [ch.wb, ch.lb] : [ch.lb, ch.wb];
        const decidingOf = async () => {
          const rows = await rowsOf(s.stageId);
          return shape.lbWonGf1 ? byKey(rows, RESET_EXT_KEY) : byKey(rows, "gf");
        };
        const deciding = await decidingOf();

        // (1) the first finalist back: a walkover to them (`reviveVacantFinal` answers now: "walkover"), no event, no waiting flag.
        await patchEntrant(s.auth, x, { status: "confirmed" });
        const one = await decidingOf();
        expect([one.status, one.outcome], `${label}: a walkover to the finalist who is back`).toEqual(["forfeited", { kind: "award", winner: x, loser: y, reason: "withdrew" }]);
        expect(await liveEvents(deciding.id), `${label}: the revival writes no event`).toBe(0);
        expect((await sql<{ n: number }[]>`select count(*)::int as n from entrants where id = ${x} and knockout_waiting_stage_id is not null`)[0]!.n, `${label}: nobody waits`).toBe(0);
        if (shape.reset && !shape.lbWonGf1) {
          // RB6-C2: a walkover over an out finalist earns no reset.
          expect(resetOwedRB6("reset_if_needed", "walkover_over_out_finalist"), "oracle: no reset is owed").toBe(false);
          expect(formOf(await resetNow(s.stageId)), `${label}: the reset is still the stored void`).toBe("not_owed");
        }
        expect(await stageStatus(s.stageId), `${label}: the stage had completed and stays complete`).toBe("complete");
        const oracle = rulebookPlaces(await rowsOf(s.stageId), await entrantIdsOf(s.divisionId));
        expect(oracle.title, `${label}: oracle - the finalist who is back is champion`).toEqual({ kind: "champion", champion: x, runnerUp: y });
        const stored = await ranksOf(s.auth, s.stageId);
        expect([...stored.entries()].sort(), `${label}: the stored places follow (re-ranked in the Reinstate's transaction)`).toEqual([...oracle.places.entries()].sort());
        expect([stored.get(x), stored.get(y)], `${label}: champion and runner-up`).toEqual([1, 2]);
        placesChecked++;

        // (2) the second finalist back: the deciding match is open again and the stage with it.
        await patchEntrant(s.auth, y, { status: "confirmed" });
        const both = await decidingOf();
        expect([both.status, both.outcome], `${label}: open again`).toEqual(["scheduled", null]);
        expect([both.home_entrant_id, both.away_entrant_id].sort(), `${label}: both finalists seated`).toEqual([ch.wb, ch.lb].sort());
        if (shape.reset && !shape.lbWonGf1) {
          const reset = await resetNow(s.stageId);
          expect(formOf(reset), `${label}: GF1 is open, so the reset is 'if needed' again`).toBe("if_needed");
          expect({ home: reset.homeLabel, away: reset.awayLabel }, `${label}: labelled as generated`).toEqual(GENERATED_LABELS.get(s.stageId));
        }
        if (shape.lbWonGf1) expect(formOf(await resetNow(s.stageId)), `${label}: the reset is owed again, both finalists seated`).toBe("owed");
        expect(await stageStatus(s.stageId), `${label}: a completed stage whose deciding match is open is active`).toBe("active");
        expect((await completeStage(s.auth, s.stageId)).completed, `${label}: and does not complete`).toBe(false);
        cases++;
      }
    }
    expect(cases, "cases asserted: 3 shapes x 2 orders").toBe(6);
    expect(placesChecked, "anti-vacuity: the places were compared in every case").toBe(6);
  }, 3_600_000);

  it.skipIf(!HAS_DB)("X-CH-9 sequence: vacant, Reinstate both, GF1 replayed for the LB champion (the reset is owed), both out again: the reset is the vacant match", async () => {
    const { s, ch } = await startOf(SHAPES[0]!);
    await bothOut(s, ch.wb, ch.lb, "withdraws");
    await patchEntrant(s.auth, ch.wb, { status: "confirmed" });
    await patchEntrant(s.auth, ch.lb, { status: "confirmed" });
    expect(formOf(await resetNow(s.stageId)), "premise: reinstated, the reset is 'if needed'").toBe("if_needed");
    await decideGf1(s, "lb");
    expect(oracleOwed(), "oracle: the LB champion won GF1, so the reset is owed").toBe(true);
    expect(formOf(await resetNow(s.stageId)), "GF1 replayed for the LB champion: the reset is owed and seated").toBe("owed");
    await bothOut(s, ch.lb, ch.wb, "flip_then_withdraw");
    const rows = await rowsOf(s.stageId);
    const reset = byKey(rows, RESET_EXT_KEY);
    expect([reset.status, reset.outcome], "the reset is the vacant match").toEqual(["forfeited", { kind: "double_walkover" }]);
    expect([byKey(rows, "gf").status, byKey(rows, "gf").outcome?.winner], "GF1 stays what play made it").toEqual(["decided", ch.lb]);
    expect((await completeStage(s.auth, s.stageId)).completed).toBe(true);
    const oracle = rulebookPlaces(rows, await entrantIdsOf(s.divisionId));
    expect(oracle.title.kind).toBe("vacant");
    expect([...(await ranksOf(s.auth, s.stageId)).entries()].sort()).toEqual([...oracle.places.entries()].sort());
  }, 900_000);

  it.skipIf(!HAS_DB)("X-CH-9 Reinstate revives the RESET when GF1 was won by a recorded walkover and the reset was left vacant (two final rows, one probe)", async () => {
    // differential: a probe that takes either final row at random reads GF1 (forfeited, both seats, but event-backed) and answers null.
    const s = await scene(4);
    await playToGf1(s);
    const ch = await champions(s.stageId);
    await post(s.auth, byKey(await rowsOf(s.stageId), "gf").id, "core.forfeit", { by: ch.wb, reason: "walkover" });
    expect(gf1AfterForfeitRB6("wb_champion", "walkover"), "oracle: the WB champion's walkover is its one loss, the reset is owed").toBe("lb_won");
    expect(formOf(await resetNow(s.stageId)), "premise: owed").toBe("owed");
    await bothOut(s, ch.wb, ch.lb, "withdraws");
    const rows = await rowsOf(s.stageId);
    expect(byKey(rows, RESET_EXT_KEY).outcome, "premise: the reset is vacant").toEqual({ kind: "double_walkover" });
    expect([byKey(rows, "gf").status, byKey(rows, "gf").outcome?.reason], "premise: GF1 is a forfeited row with both seats and a live event behind it").toEqual(["forfeited", "walkover"]);
    expect(await liveEvents(byKey(rows, "gf").id)).toBeGreaterThan(0);
    await patchEntrant(s.auth, ch.lb, { status: "confirmed" });
    const after = await rowsOf(s.stageId);
    expect(byKey(after, RESET_EXT_KEY).outcome, "the reset is a walkover to the finalist who is back").toEqual({ kind: "award", winner: ch.lb, loser: ch.wb, reason: "withdrew" });
    expect([byKey(after, "gf").status, byKey(after, "gf").outcome], "GF1 is untouched").toEqual([byKey(rows, "gf").status, byKey(rows, "gf").outcome]);
  }, 900_000);

  // ─── Undo ────────────────────────────────────────────────────────────────────────────────────────────────────────────

  it.skipIf(!HAS_DB)("X-CH-9 Undo (an unlisted write): the withdrawals that leave GF1 vacant are no history step, Undo is refused and writes nothing, and Reinstate is the way back", async () => {
    // Read of `history/barriers.ts` + `queries.ts`: a bracket withdrawal writes no `division_events` row (only a league / group cascade writes
    // `table_withdrawal`, and a Reinstate's own row is internal), so there is no ledger step for Undo to invert - the one undoable row is the
    // day-one `fixtures_generated`, whose footprint holds results by then. The knockout's vacant title is the same unlisted write; a double
    // elimination's is no different. The way back is Reinstate (the test above).
    const { s, ch } = await startOf(SHAPES[0]!);
    const before = await divisionHistory(s.auth, s.divisionId);
    await bothOut(s, ch.wb, ch.lb, "withdraws");
    const after = await divisionHistory(s.auth, s.divisionId);
    expect(after.events.length, "anti-vacuity: the history lists rows").toBeGreaterThan(0);
    expect(after.events, "the withdrawals added no row to the history").toEqual(before.events);
    expect(after.events.filter((e) => e.undoable).map((e) => e.type), "the only step Undo could take is the day-one generation").toEqual(["fixtures_generated"]);
    const rowsBefore = await snapshotOf(s.stageId);
    await expect(undoDivision(s.auth, s.divisionId)).rejects.toMatchObject({ code: "ALREADY_DECIDED" });
    expect(await snapshotOf(s.stageId), "the refused Undo wrote nothing: GF1 stays vacant and the reset stays void").toEqual(rowsBefore);
    const gf = byKey(await rowsOf(s.stageId), "gf");
    expect([gf.status, gf.outcome]).toEqual(["forfeited", { kind: "double_walkover" }]);
    expect(formOf(await resetNow(s.stageId))).toBe("not_owed");
  }, 600_000);

  // ─── Sequence: both directions of every guard ────────────────────────────────────────────────────────────────────────

  it.skipIf(!HAS_DB)("X-CH-9 the second finalist's withdrawal sent twice: the second writes nothing", async () => {
    const { s, ch } = await startOf(SHAPES[0]!);
    await bothOut(s, ch.wb, ch.lb, "withdraws");
    const before = await snapshotOf(s.stageId);
    const eventsBefore = (await sql<{ n: number }[]>`select count(*)::int as n from score_events e join fixtures f on f.id = e.fixture_id where f.stage_id = ${s.stageId}`)[0]!.n;
    await expect(withdrawEntrantCascade(s.auth, ch.lb, {})).rejects.toMatchObject({ status: 409 });
    expect(await snapshotOf(s.stageId), "no row moved (versions included)").toEqual(before);
    expect((await sql<{ n: number }[]>`select count(*)::int as n from score_events e join fixtures f on f.id = e.fixture_id where f.stage_id = ${s.stageId}`)[0]!.n, "no event written").toBe(eventsBefore);
  }, 600_000);

  it.skipIf(!HAS_DB)("X-CH-9 one finalist out only: a walkover to the other, never vacant (the guard's other direction)", async () => {
    let cases = 0;
    for (const [out, stays] of [["wb", "lb"], ["lb", "wb"]] as const) {
      const { s, ch } = await startOf(SHAPES[0]!);
      await withdrawEntrantCascade(s.auth, ch[out], {});
      const gf = byKey(await rowsOf(s.stageId), "gf");
      expect([gf.status, gf.outcome], `${out} out: a walkover to ${stays}`).toEqual(["forfeited", { kind: "award", winner: ch[stays], loser: ch[out], reason: "withdrew" }]);
      expect(formOf(await resetNow(s.stageId)), `${out} out: a walkover over an out finalist owes no reset`).toBe("not_owed");
      const done = await completeStage(s.auth, s.stageId);
      expect((done.events[0] as { finalRanks: string[] }).finalRanks[0], `${out} out: ${stays} is champion`).toBe(ch[stays]);
      cases++;
    }
    // and a bare status flip of one finalist cascades nothing
    const { s, ch } = await startOf(SHAPES[0]!);
    const before = await snapshotOf(s.stageId);
    await writeEntrantPatch(s.auth, ch.wb, { status: "withdrawn" });
    expect(await snapshotOf(s.stageId), "the bare flip wrote nothing to the bracket").toEqual(before);
    cases++;
    expect(cases).toBe(3);
  }, 900_000);

  it.skipIf(!HAS_DB)("X-CH-9 a GF1 with recorded play (or a Start) is left to the organiser when both finalists are out, and a decided GF1 is never vacant", async () => {
    let cases = 0;
    // (1) a game scored, the line not decided: the engine's reading of "played" - named, nothing written.
    for (const how of ["played", "started"] as const) {
      const { s, ch } = await startOf(SHAPES[0]!);
      const gf = byKey(await rowsOf(s.stageId), "gf");
      await post(s.auth, gf.id, "core.start");
      if (how === "played") await post(s.auth, gf.id, "badminton.game.summary", { home: 21, away: 10 });
      const before = await snapshotOf(s.stageId);
      await writeEntrantPatch(s.auth, ch.wb, { status: "withdrawn" });
      const out = await withdrawEntrantCascade(s.auth, ch.lb, {});
      expect(out.left_to_organiser, `${how}: the line is named for the organiser`).toContain(gf.id);
      expect(await snapshotOf(s.stageId), `${how}: nothing was written to the bracket`).toEqual(before);
      cases++;
    }
    // (2) a decided GF1: no line of theirs is open, so both leaving writes nothing and the title stays the champion's.
    const { s, ch } = await startOf(SHAPES[0]!);
    await decideGf1(s, "wb");
    const decided = await snapshotOf(s.stageId);
    await bothOut(s, ch.lb, ch.wb, "withdraws");
    expect(await snapshotOf(s.stageId), "a played GF1 is never overwritten by a departure").toEqual(decided);
    expect(formOf(await resetNow(s.stageId)), "and the reset stays void").toBe("not_owed");
    cases++;
    expect(cases).toBe(3);
  }, 900_000);

  it.skipIf(!HAS_DB)("X-CH-9 a stale OWED reset: the deciding match is the reset, never GF1 beside it (the guard reached by a rig)", async () => {
    // The product keeps `settleReset` from ever leaving a seated reset behind an unsettled GF1; this rig writes that state (a lost settle) to reach
    // the predicate's other branch. GF1 is open AND the reset is seated: the match left vacant is the reset.
    const { s, ch } = await startOf(SHAPES[0]!);
    const gf = byKey(await rowsOf(s.stageId), "gf");
    const reset = await resetNow(s.stageId);
    await sql`update fixtures set home_entrant_id = ${gf.home_entrant_id}, away_entrant_id = ${gf.away_entrant_id}, home_slot_label = null, away_slot_label = null where id = ${reset.id}`;
    expect(formOf(await resetNow(s.stageId)), "rig: the reset is stored owed").toBe("owed");
    await bothOut(s, ch.wb, ch.lb, "flip_then_withdraw");
    const rows = await rowsOf(s.stageId);
    expect([byKey(rows, RESET_EXT_KEY).status, byKey(rows, RESET_EXT_KEY).outcome], "the reset is the vacant match").toEqual(["forfeited", { kind: "double_walkover" }]);
    expect([byKey(rows, "gf").status, byKey(rows, "gf").outcome], "GF1 is not written beside it").toEqual(["scheduled", null]);
  }, 600_000);

  it.skipIf(!HAS_DB)("X-CH-9 an owed reset an older build left abandoned on the record (rigged by SQL: the funnel refuses the abandon since Task 7; abandoned, no outcome, both seats held: no stored form) never 500s a withdrawal - one finalist's flip and the other's Withdraw complete, and the line is named for the organiser", async () => {
    // differential (fix round 1, I1): `isDecidingMatch` read the reset's form through the THROWING `resetRowForm` before the line was judged, so this
    // sequence was a `ResetRowShapeError` 500 and the entrant stayed registered; on fd4bcd6 the same sequence completes.
    const { s, ch } = await startOf(SHAPES[2]!);
    const reset = await resetNow(s.stageId);
    await post(s.auth, reset.id, "core.start");
    // the rig: the funnel refuses an organiser's abandon of an owed reset since Task 7 (X-DE-12), so the row an older build left is written by SQL
    await legacyAbandon(reset.id);
    const stored = await resetNow(s.stageId);
    expect([stored.status, stored.outcome], "premise: abandoned on the record, no outcome").toEqual(["abandoned", null]);
    expect([stored.home, stored.away].sort(), "premise: both finalists still seated").toEqual([ch.wb, ch.lb].sort());
    expect(resetRowFormOrNull({ status: stored.status, outcome: stored.outcome, home_entrant_id: stored.home, away_entrant_id: stored.away }), "premise: the stored shape is none of the four forms").toBeNull();
    const before = await snapshotOf(s.stageId);
    await writeEntrantPatch(s.auth, ch.wb, { status: "withdrawn" });
    const out = await withdrawEntrantCascade(s.auth, ch.lb, {});
    expect((await sql<{ status: string }[]>`select status from entrants where id = ${ch.lb}`)[0]!.status, "the withdrawal went through").toBe("withdrawn");
    expect(await snapshotOf(s.stageId), "nothing was written to the bracket: the played GF1 and the abandoned reset are the organiser's").toEqual(before);
    expect(out.walkovers, "no walkover written").toBe(0);
    expect(out.left_to_organiser.length, "a line is named for the organiser").toBeGreaterThan(0);
    expect(out.left_to_organiser, "and it is the reset the organiser abandoned (the line this entrant's withdrawal left unjudged)").toEqual([reset.id]);
  }, 600_000);

  it.skipIf(!HAS_DB)("X-CH-9 a BEGUN reset (a Start, nothing played) with both finalists out is left to the organiser, nothing written; their walkover on it then completes the stage with the rulebook's places", async () => {
    // The same branch as GF1's `left_to_organiser` (a Start the no-event write refuses; a final has no next match, so the console's double walkover is
    // refused too - D19), on the reset row: a live ledger is theirs to settle. Their settle here is the one a final accepts: a walkover to one finalist.
    // The bare status flip is the door that reaches it: a Withdraw of either finalist over a begun line writes the walkover to the other (X-CH-2).
    let cases = 0;
    for (const first of ["wb", "lb"] as const) {
      const label = `begun reset / ${first} flipped first`;
      const { s, ch } = await startOf(SHAPES[2]!);
      const [flipped, leaver, winner] = first === "wb" ? [ch.wb, ch.lb, ch.lb] : [ch.lb, ch.wb, ch.wb];
      const reset = await resetNow(s.stageId);
      await post(s.auth, reset.id, "core.start");
      const begun = await resetNow(s.stageId);
      expect([begun.status, begun.outcome, [begun.home, begun.away].sort()], `${label}: premise - begun, both finalists seated`).toEqual(["in_play", null, [ch.wb, ch.lb].sort()]);
      const before = await snapshotOf(s.stageId);
      await writeEntrantPatch(s.auth, flipped, { status: "withdrawn" });
      const gone = await withdrawEntrantCascade(s.auth, leaver, {});
      expect(gone.left_to_organiser, `${label}: the begun reset is named for the organiser`).toEqual([reset.id]);
      expect(gone.walkovers, `${label}: no walkover written over a live ledger`).toBe(0);
      expect(await snapshotOf(s.stageId), `${label}: nothing was written to the bracket`).toEqual(before);
      expect((await completeStage(s.auth, s.stageId)).completed, `${label}: the stage waits for the organiser`).toBe(false);
      // the organiser's own settle: the flipped finalist walks, so the other takes the reset
      await post(s.auth, reset.id, "core.forfeit", { by: flipped, reason: "walkover" });
      expect((await completeStage(s.auth, s.stageId)).completed, `${label}: Complete finishes the stage`).toBe(true);
      const oracle = rulebookPlaces(await rowsOf(s.stageId), await entrantIdsOf(s.divisionId));
      expect(oracle.title, `${label}: oracle - the finalist who did not walk is champion`).toEqual({ kind: "champion", champion: winner, runnerUp: flipped });
      expect([oracle.places.get(winner), oracle.places.get(flipped)], `${label}: oracle places`).toEqual([1, 2]);
      expect([...(await ranksOf(s.auth, s.stageId)).entries()].sort(), `${label}: the stored places are the oracle's`).toEqual([...oracle.places.entries()].sort());
      cases++;
    }
    expect(cases, "orders asserted").toBe(2);
  }, 900_000);

  it.skipIf(!HAS_DB)("X-CH-9 n = 2 (no losers' bracket): the WB final's two entrants are the finalists, and both out leaves the title vacant", async () => {
    const s = await scene(2);
    const rows0 = await rowsOf(s.stageId);
    expect(rows0.some((r) => r.ext_key?.startsWith("lb-")), "premise: n = 2 has no losers' bracket").toBe(false);
    const wbFinal = byKey(rows0, "wb-r0-i0");
    await playBadminton(s.auth, wbFinal.id, true);
    const gf0 = byKey(await rowsOf(s.stageId), "gf");
    const [a, b] = [gf0.home_entrant_id!, gf0.away_entrant_id!];
    expect([a, b].sort(), "premise: GF1 holds the WB final's two entrants").toEqual([wbFinal.home_entrant_id!, wbFinal.away_entrant_id!].sort());
    await bothOut(s, a, b, "withdraws");
    const rows = await rowsOf(s.stageId);
    expect([byKey(rows, "gf").status, byKey(rows, "gf").outcome]).toEqual(["forfeited", { kind: "double_walkover" }]);
    expect(formOf(await resetNow(s.stageId))).toBe("not_owed");
    expect((await completeStage(s.auth, s.stageId)).completed).toBe(true);
    const oracle = rulebookPlaces(rows, await entrantIdsOf(s.divisionId));
    expect([...oracle.places.entries()].sort(), "oracle: both are 2nd").toEqual([[a, 2], [b, 2]].sort());
    expect([...(await ranksOf(s.auth, s.stageId)).entries()].sort()).toEqual([...oracle.places.entries()].sort());
  }, 600_000);

  // ─── the knockout answers as before (pins) ──────────────────────────────────────────────────────────────────────────

  it.skipIf(!HAS_DB)("X-CH-9 a knockout's final and its third-place match answer as before (pin, 2 cases)", async () => {
    const final2 = await seedBracket({ sport: "badminton", variant: declaredVariant("badminton", "bwf"), stageKind: "knockout", entrants: 2 });
    const fin = (await rowsOf(final2.stageId)).find((r) => r.home_entrant_id !== null && r.away_entrant_id !== null)!;
    await bothOut(final2, fin.home_entrant_id!, fin.away_entrant_id!, "flip_then_withdraw");
    expect([(await fixtureRow(fin.id)).status, (await fixtureRow(fin.id)).outcome], "the final is the vacant title").toEqual(["forfeited", { kind: "double_walkover" }]);
    const bronze4 = await seedBracket({ sport: "badminton", variant: declaredVariant("badminton", "bwf"), stageKind: "knockout", entrants: 4, stageConfig: { thirdPlace: true } });
    for (const sf of (await rowsOf(bronze4.stageId)).filter((r) => r.home_entrant_id && r.away_entrant_id)) await playBadminton(bronze4.auth, sf.id, true);
    const [bronze] = await sql<{ id: string }[]>`select id from fixtures where stage_id = ${bronze4.stageId} and third_place`;
    const b0 = await fixtureRow(bronze!.id);
    await bothOut(bronze4, b0.home_entrant_id!, b0.away_entrant_id!, "flip_then_withdraw");
    expect((await fixtureRow(b0.id)).outcome, "the bronze match is a departure double walkover").toEqual({ kind: "double_walkover" });
    const finals = await sql<{ id: string }[]>`select id from fixtures where stage_id = ${bronze4.stageId} and is_final and not third_place`;
    expect([(await fixtureRow(finals[0]!.id)).status, (await fixtureRow(finals[0]!.id)).outcome], "the deciding final is untouched").toEqual(["scheduled", null]);
  }, 600_000);

  // ─── another sport ───────────────────────────────────────────────────────────────────────────────────────────────────

  it.skipIf(!HAS_DB)("X-CH-9 every sport: both finalists withdraw, GF1 is the vacant title and the reset is void (the sport-blind door)", async () => {
    let checked = 0;
    const sports = await forEachSportAsync(async ({ key, module: sportModule }) => {
      const variant = Object.keys(sportModule.variants)[0];
      if (variant === undefined) throw new Error(`${key} declares no variant`);
      const s = await scene(4, true, key, variant);
      await playToGf1(s, "walkover");
      const ch = await champions(s.stageId);
      await bothOut(s, ch.wb, ch.lb, "withdraws");
      const rows = await rowsOf(s.stageId);
      expect([byKey(rows, "gf").status, byKey(rows, "gf").outcome], `${key}: GF1 is the vacant title`).toEqual(["forfeited", { kind: "double_walkover" }]);
      expect(formOf(await resetNow(s.stageId)), `${key}: no reset is owed`).toBe("not_owed");
      expect((await completeStage(s.auth, s.stageId)).completed, `${key}: the stage completes`).toBe(true);
      const oracle = rulebookPlaces(await rowsOf(s.stageId), await entrantIdsOf(s.divisionId));
      expect([...(await ranksOf(s.auth, s.stageId)).entries()].sort(), `${key}: the stored places are the oracle's`).toEqual([...oracle.places.entries()].sort());
      checked++;
    });
    expect(sports, "the registry's whole size").toBe(builtinModules.length);
    expect(checked, "sports checked").toBe(builtinModules.length);
  }, 3_600_000);
});

/** The rulebook's answer to "is the reset owed once the LB champion won GF1", under the setting these tests run. */
const oracleOwed = (): boolean => resetOwedRB6("reset_if_needed", "lb_won");
