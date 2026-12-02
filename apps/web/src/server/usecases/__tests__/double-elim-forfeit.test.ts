// W6 app PR B, Task 4 (X-DE-13 <- RB6-F1, F2, F3, R6; X-DE-14 <- RB6-F11; X-DE-1 as amended <- RB6-F4; X-DW-2's LB case <- RB6-F5, F7;
// X-FR-3; X-LE-16; owner rulings 294, 301, 302; design §4.4, calls 8, 9): in a double elimination a forfeit - a walkover, a no-show or a
// retirement - is ONE loss. The forfeiting loser drops to the losers' bracket like any loser; a withdrawn or disqualified entrant is out
// of the stage. A knockout's third-place edge keeps today's reading for every reason (ruling 294 names the double elimination only).
//
// EXPECTED VALUES come from the rulebook's oracle in `packages/reference`, never from the code under test: `loserDropsRB6` (who drops),
// `placesRB6` (where each entrant ends, fed the EXITS read off the stored rows - `helpers/de-places.ts`) and `vacatedLbRoundRB6`. Seat
// facts (which LB seat) come from the STORED feed edges of the WB line (`loser_to_slot`), never from a generator re-derivation.
//
// Sports: badminton carries the bracket cases (the bracket reads no sport field; `core.forfeit` is the one sport-blind door to a forfeit
// that names a LOSER); the first case runs over the whole registry (`every sport`), cricket and boardgame in.
//
// TO RUN (scoped):
//   cd <worktree>/apps/web && eval "$(~/.claude/skills/seazn-local-env/scripts/seazn-env.sh env --label <label>)" && \
//   npx vitest run --reporter=json --outputFile=<tmp>.json src/server/usecases/__tests__/double-elim-forfeit.test.ts
import { afterAll, describe, expect, it } from "vitest";
import { builtinModules } from "@seazn/engine/sports";
import { forEachSportAsync } from "@seazn/engine/testkit";
import { sql, withTenant } from "@/lib/db";
import type { AuthCtx } from "@/server/api-v1/auth";
import { loadStageInputs } from "@/server/engine-db/competition/stage-inputs";
import { readBracketStage } from "@/server/engine-db/competition/bracket-stage";
import { releaseFedSeats } from "@/server/engine-db/fed-seats";
import { declaredVariant, seedBracket, insertLegacyEvents } from "@/server/engine-db/__tests__/helpers/seed-bracket";
import { rulebookPlaces } from "@/server/engine-db/__tests__/helpers/de-places";
import { fixtureRow, labelOf, playBadminton, post, rowsOf, seatOf, type FixtureRow } from "@/server/engine-db/__tests__/helpers/w2b-rig";
import { FORFEIT_REASONS, loserDropsRB6, type ForfeitReason } from "../../../../../../packages/reference/src/index.ts";
import { onDecided } from "../scoring";
import { completeStage, loadBracketFixtures, resolveBracketSeats } from "../stages";
import { withdrawEntrantCascade } from "../withdrawal";

const HAS_DB = !!process.env.DATABASE_URL;

afterAll(async () => {
  if (!HAS_DB) return;
  const g = globalThis as { _sql?: { end(): Promise<void> } };
  const client = g._sql;
  g._sql = undefined;
  await client?.end();
});

const BYE = "bracket.slot.bye";
const WAITING = "slot.loser_match";

// ─── the rig ───────────────────────────────────────────────────────────────────────────────────────────────────────────

const deScene = (n: number) => seedBracket({ sport: "badminton", variant: "bwf", stageKind: "double_elim", entrants: n });
const byKey = (rows: readonly FixtureRow[], key: string): FixtureRow => {
  const r = rows.find((x) => x.ext_key === key);
  if (r === undefined) throw new Error(`rig: no line ${key}`);
  return r;
};
const otherSlot = (slot: number | null): 1 | 2 => (slot === 1 ? 2 : 1);

/** Record `by`'s forfeit of `id` under `reason`, in the phase the reason needs: a walkover and a withdrawal need nothing played, a
 *  retirement and a disqualification come after play started (the engine's own phase rule, events.js), so one game is played first. */
async function forfeit(auth: AuthCtx, id: string, by: string, reason: ForfeitReason) {
  if (reason === "retired" || reason === "disqualified") {
    await post(auth, id, "core.start");
    await post(auth, id, "badminton.game.summary", { home: 21, away: 10 });
  }
  return post(auth, id, "core.forfeit", { by, reason });
}

/** Record a forfeit by `by` under `reason` the way a person can: the scorer door for a walkover, a retirement and a disqualification, and the
 *  WITHDRAWAL for `withdrew` (the one reason the scorer door refuses: `append-event` guards it as cascade-only). A disqualifying forfeit
 *  also withdraws the entrant from the stage, after the seats were filled (scoring.ts `disqualifyFromMatch`). */
async function record(auth: AuthCtx, id: string, by: string, reason: ForfeitReason) {
  if (reason === "withdrew") return withdrawEntrantCascade(auth, by, {});
  return forfeit(auth, id, by, reason);
}

/** A stored award over a line whose loser is still an ACTIVE entrant (nothing flipped their status), run through the real fill: the one
 *  way to isolate the READING of an award's reason from the entrant's status. `withdrew` has no scorer door that leaves the status alone. */
async function storeAward(auth: AuthCtx, id: string, outcome: { kind: "award"; winner: string; loser: string; reason: ForfeitReason }) {
  await sql`update fixtures set status = 'forfeited', outcome = ${sql.json(outcome)} where id = ${id}`;
  await onDecided(auth, id, { autoAdvance: false });
}

/** The seat of the LOSER edge of `wb`, read from the STORED edge: who sits there, and the row. */
async function lbSeatOf(wb: FixtureRow) {
  const lb = await fixtureRow(wb.loser_to_fixture!);
  return { lb, who: seatOf(lb, wb.loser_to_slot), label: labelOf(lb, wb.loser_to_slot) };
}

/** Play every seated, scheduled line `pick` accepts until none is left; home wins unless `homeWins` says otherwise. */
async function playRows(
  auth: AuthCtx,
  stageId: string,
  pick: (r: FixtureRow) => boolean = () => true,
  homeWins: (r: FixtureRow) => boolean = () => true,
): Promise<number> {
  let played = 0;
  for (let guard = 0; guard < 60; guard++) {
    const next = (await rowsOf(stageId)).find((r) => r.status === "scheduled" && r.home_entrant_id !== null && r.away_entrant_id !== null && pick(r));
    if (next === undefined) return played;
    await playBadminton(auth, next.id, homeWins(next));
    played++;
  }
  throw new Error("rig: the bracket did not finish in 60 lines");
}

/** The stored placement snapshot's ranks (written at completion). */
async function storedPlaces(stageId: string): Promise<Map<string, number>> {
  const [snap] = await sql<{ rows: { entrantId: string; rank: number }[] }[]>`select rows from standings_snapshots where stage_id = ${stageId} and pool_id is null`;
  expect(snap, "the placement snapshot is stored").toBeDefined();
  return new Map(snap!.rows.map((r) => [r.entrantId, r.rank]));
}

const idsOf = (rows: readonly FixtureRow[]): string[] => [...new Set(rows.flatMap((r) => [r.home_entrant_id, r.away_entrant_id]).filter((x): x is string => x !== null))];

// ─── X-DE-13: a walkover is one loss, so its loser drops ───────────────────────────────────────────────────────────────

describe("W6 T4: the forfeit's seating, through the real scorer door", () => {
  it.skipIf(!HAS_DB)("X-DE-13 a walkover on WB 1.1 seats the absent side in LB 1.1", async () => {
    // differential: today the LB seat is stamped dead and the opponent's LB rival walks over
    const s = await deScene(4);
    const wb11 = byKey(await rowsOf(s.stageId), "wb-r0-i0");
    const absent = wb11.away_entrant_id!;
    const opponent = wb11.home_entrant_id!;
    await forfeit(s.auth, wb11.id, absent, "walkover");

    const after = await fixtureRow(wb11.id);
    expect([after.status, after.outcome]).toEqual(["forfeited", { kind: "award", winner: opponent, loser: absent, reason: "walkover" }]);
    // the stored edge names the seat: the absent side is IN it, the line still waits for its other side, and nobody walks over
    const seat = await lbSeatOf(wb11);
    expect(seat.who, "the absent side is seated in LB 1.1, at the stored edge's slot").toBe(absent);
    expect(seat.lb.status).toBe("scheduled");
    expect(seat.lb.outcome).toBeNull();
    const rival = otherSlot(wb11.loser_to_slot);
    expect([seatOf(seat.lb, rival), labelOf(seat.lb, rival)], "the other seat still waits for WB 1.2's loser").toEqual([null, WAITING]);
    // the opponent advances by walkover into WB 2.1, at the WB line's stored winner edge
    const wb21 = await fixtureRow(wb11.winner_to_fixture!);
    expect(seatOf(wb21, wb11.winner_to_slot)).toBe(opponent);
    // the oracle's own answer for this reason in this lane
    expect(loserDropsRB6("double_elim", "WB", "walkover")).toBe("drops");
  }, 120_000);

  it.skipIf(!HAS_DB)("X-DE-13 the same entrant forfeits LB 1.1 and is out, ranked with that round", async () => {
    const s = await deScene(4);
    const rows = await rowsOf(s.stageId);
    const wb11 = byKey(rows, "wb-r0-i0");
    const wb12 = byKey(rows, "wb-r0-i1");
    const a = wb11.away_entrant_id!;
    await forfeit(s.auth, wb11.id, a, "walkover");
    await playBadminton(s.auth, wb12.id, true);
    const lb11 = byKey(await rowsOf(s.stageId), "lb-r0-i0");
    expect([lb11.home_entrant_id, lb11.away_entrant_id].includes(a), "rig: the forfeit loser is seated in LB 1.1").toBe(true);
    // the same entrant forfeits again, now in the LOSERS' bracket: their second loss
    await forfeit(s.auth, lb11.id, a, "walkover");
    const lbAfter = await fixtureRow(lb11.id);
    expect(lbAfter.outcome).toMatchObject({ kind: "award", loser: a, reason: "walkover" });
    await playRows(s.auth, s.stageId);
    expect((await completeStage(s.auth, s.stageId)).completed, "rig: completed").toBe(true);
    const all = await rowsOf(s.stageId);
    const want = rulebookPlaces(all, idsOf(all));
    // the later LB lines never seat them again
    const lateSeats = all.filter((r) => r.ext_key !== "lb-r0-i0" && r.ext_key !== "wb-r0-i0" && (r.home_entrant_id === a || r.away_entrant_id === a));
    expect(lateSeats.map((r) => r.ext_key), "out at its second loss: seated nowhere later").toEqual([]);
    expect(want.exits, "anti-vacuity: the reading placed entrants out").toBeGreaterThan(0);
    expect((await storedPlaces(s.stageId)).get(a)).toBe(want.places.get(a));
    // n = 4: the only LB round-1 loser is 4th
    expect(want.places.get(a)).toBe(4);
    expect(loserDropsRB6("double_elim", "LB", "walkover")).toBe("out");
  }, 180_000);

  it.skipIf(!HAS_DB)("X-DE-14 a retirement mid-match drops like a forfeit", async () => {
    const s = await deScene(4);
    const wb11 = byKey(await rowsOf(s.stageId), "wb-r0-i0");
    const retiring = wb11.away_entrant_id!;
    await forfeit(s.auth, wb11.id, retiring, "retired");
    const after = await fixtureRow(wb11.id);
    expect(after.outcome, "the engine recorded a retirement").toMatchObject({ kind: "award", loser: retiring, reason: "retired" });
    expect((await lbSeatOf(wb11)).who, "the retired side is seated in LB 1.1").toBe(retiring);
    expect(loserDropsRB6("double_elim", "WB", "retired")).toBe("drops");
  }, 120_000);

  it.skipIf(!HAS_DB)("X-DE-13 a legacy forfeit win drops too", async () => {
    // Two outcome shapes a forfeit takes: the W2b `award` (badminton through core.forfeit) and the LEGACY chess
    // `win{method:"forfeit"}` a pre-W2b stream still folds to (design call 8) - compared as one table.
    const observed: { shape: string; seated: string | null; outcomeKind: string | undefined }[] = [];
    const expected: typeof observed = [];
    for (const shape of ["award", "legacy_forfeit_win"] as const) {
      const s =
        shape === "award"
          ? await deScene(4)
          : await seedBracket({ sport: "boardgame", variant: declaredVariant("boardgame", "classical"), stageKind: "double_elim", entrants: 4 });
      const wb11 = byKey(await rowsOf(s.stageId), "wb-r0-i0");
      const loser = wb11.away_entrant_id!;
      if (shape === "award") {
        await forfeit(s.auth, wb11.id, loser, "walkover");
      } else {
        // Written before W2b retired the method on write (D15): raw SQL, then the next append folds it.
        await insertLegacyEvents(wb11.id, [
          { type: "core.start", payload: {} },
          { type: "boardgame.result", payload: { winner: wb11.home_entrant_id, method: "forfeit" } }, // legacy row
        ]);
        await post(s.auth, wb11.id, "core.note", { text: "arbiter's report" });
      }
      const after = await fixtureRow(wb11.id);
      observed.push({ shape, seated: (await lbSeatOf(wb11)).who, outcomeKind: after.outcome?.kind });
      // the oracle: both shapes DROP in the winners' bracket
      expect(loserDropsRB6("double_elim", "WB", shape === "award" ? "walkover" : "legacy_forfeit_win"), shape).toBe("drops");
      expected.push({ shape, seated: loser, outcomeKind: shape === "award" ? "award" : "win" });
    }
    expect(observed.length, "shapes checked").toBe(2);
    expect(observed).toEqual(expected);
  }, 180_000);

  it.skipIf(!HAS_DB)("X-DE-1 a withdrew or disqualified award still never drops", async () => {
    // RB6-F4: either takes the entrant out of the whole stage at once. Three producers, so the READING of the reason is isolated from the
    // entrant's status: a disqualifying forfeit through the scorer door (the seats are filled before the entrant is flipped), a STORED
    // `withdrew` award over an entrant nothing withdrew (the seam), and the real withdrawal (status flipped first).
    const cases: { name: string; make: (s: Awaited<ReturnType<typeof deScene>>, wb: FixtureRow, out: string) => Promise<unknown> }[] = [
      { name: "disqualified (the scorer door)", make: (s, wb, out) => forfeit(s.auth, wb.id, out, "disqualified") },
      {
        name: "withdrew (a stored award over an active entrant)",
        make: (s, wb, out) => storeAward(s.auth, wb.id, { kind: "award", winner: wb.home_entrant_id!, loser: out, reason: "withdrew" }),
      },
      { name: "withdrew (the real withdrawal)", make: (s, _wb, out) => withdrawEntrantCascade(s.auth, out, {}) },
    ];
    let checked = 0;
    for (const c of cases) {
      const reason = c.name.startsWith("disqualified") ? "disqualified" : "withdrew";
      expect(loserDropsRB6("double_elim", "WB", reason), c.name).toBe("out");
      const s = await deScene(4);
      const rows = await rowsOf(s.stageId);
      const wb11 = byKey(rows, "wb-r0-i0");
      const wb12 = byKey(rows, "wb-r0-i1");
      const out = wb11.away_entrant_id!;
      await c.make(s, wb11, out);
      const seat = await lbSeatOf(wb11);
      expect({ case: c.name, seated: seat.who }, "the LB seat is not the leaver's").toEqual({ case: c.name, seated: null });
      // later seats walk over: WB 1.2's loser arriving at LB 1.1 is awarded the line
      const w12 = await playBadminton(s.auth, wb12.id, true);
      const lb = await fixtureRow(wb11.loser_to_fixture!);
      expect([lb.status, lb.outcome?.kind, lb.outcome?.winner], c.name).toEqual(["forfeited", "award", w12.away_entrant_id]);
      expect(labelOf(lb, wb11.loser_to_slot), `${c.name}: the seat is stamped dead`).toBe(BYE);
      const inLosers = (await rowsOf(s.stageId)).filter((r) => r.ext_key?.startsWith("lb-")).flatMap((r) => [r.home_entrant_id, r.away_entrant_id]);
      expect(inLosers.includes(out), `${c.name}: never seated in the losers' bracket`).toBe(false);
      checked++;
    }
    expect(checked).toBe(3);
  }, 300_000);

  it.skipIf(!HAS_DB)("X-DW-2 a double walkover on WB 1.1 seats nobody in the LB; in the LB both are out", async () => {
    // (OWNER 301; RB6-F5, F7.) WB 1.1: nobody drops, the arriving loser of WB 1.2 walks over LB 1.1.
    const s = await deScene(4);
    const rows = await rowsOf(s.stageId);
    const wb11 = byKey(rows, "wb-r0-i0");
    const wb12 = byKey(rows, "wb-r0-i1");
    const both = [wb11.home_entrant_id!, wb11.away_entrant_id!];
    await post(s.auth, wb11.id, "core.forfeit", { by: "both", reason: "walkover" });
    const w12 = await playBadminton(s.auth, wb12.id, true);
    const lb = await fixtureRow(wb11.loser_to_fixture!);
    expect([lb.status, lb.outcome?.kind, lb.outcome?.winner]).toEqual(["forfeited", "award", w12.away_entrant_id]);
    const inLosers = (await rowsOf(s.stageId)).filter((r) => r.ext_key?.startsWith("lb-")).flatMap((r) => [r.home_entrant_id, r.away_entrant_id]);
    expect(both.filter((e) => inLosers.includes(e)), "neither of the pair is seated in the LB").toEqual([]);

    // LB 1.1 of an 8-draw: a double walkover there puts BOTH out in that round (RB6-F7).
    const e = await deScene(8);
    await playRows(e.auth, e.stageId, (r) => r.ext_key?.startsWith("wb-") === true);
    const lb11 = byKey(await rowsOf(e.stageId), "lb-r0-i0");
    expect(lb11.home_entrant_id !== null && lb11.away_entrant_id !== null, "rig: LB 1.1 is seated").toBe(true);
    const pair = [lb11.home_entrant_id!, lb11.away_entrant_id!];
    await post(e.auth, lb11.id, "core.forfeit", { by: "both", reason: "walkover" });
    await playRows(e.auth, e.stageId);
    expect((await completeStage(e.auth, e.stageId)).completed, "rig: completed").toBe(true);
    const all = await rowsOf(e.stageId);
    const want = rulebookPlaces(all, idsOf(all));
    const stored = await storedPlaces(e.stageId);
    expect(want.exits, "anti-vacuity").toBeGreaterThan(0);
    expect(pair.map((id) => stored.get(id)), "both are out together, at the rulebook's place").toEqual(pair.map((id) => want.places.get(id)));
    expect(stored.get(pair[0]!)).toBe(stored.get(pair[1]!));
  }, 300_000);
});

// ─── a knockout keeps today's reading ──────────────────────────────────────────────────────────────────────────────────

describe("W6 T4: the stage-kind split", () => {
  it.skipIf(!HAS_DB)("X-DE-1 a knockout's third-place seat keeps today's reading for every forfeit reason", async () => {
    // Ruling 294 names the double elimination only: a knockout's loser edge is the third-place seat, and a forfeit loser is out of the
    // tournament for EVERY reason. The oracle says so for the kind's one lane. The seat is stamped late (when the sibling resolves), so
    // the loser is not seated, and the third-place line is then awarded to the OTHER semi-final's loser.
    let checked = 0;
    for (const reason of FORFEIT_REASONS) {
      expect(loserDropsRB6("knockout", "WB", reason), `${reason}: a knockout's forfeit loser never drops`).toBe("out");
      const s = await seedBracket({ sport: "badminton", variant: "bwf", stageKind: "knockout", entrants: 4, stageConfig: { thirdPlace: true } });
      const [sf1Id, sf2Id] = s.fixtureIds;
      const sf1 = await fixtureRow(sf1Id!);
      const out = sf1.away_entrant_id!;
      await record(s.auth, sf1.id, out, reason);
      const third = await fixtureRow(sf1.loser_to_fixture!);
      expect({ reason, seated: seatOf(third, sf1.loser_to_slot) }, `${reason}: the forfeit loser is not seated in the third-place line`).toEqual({ reason, seated: null });
      const sf2 = await playBadminton(s.auth, sf2Id!, true);
      const after = await fixtureRow(third.id);
      expect(
        { reason, status: after.status, winner: after.outcome?.winner, stamped: labelOf(after, sf1.loser_to_slot) },
        `${reason}: the third-place line is walked over by the other semi-final's loser`,
      ).toEqual({ reason, status: "forfeited", winner: sf2.away_entrant_id, stamped: BYE });
      checked++;
    }
    expect(checked).toBe(FORFEIT_REASONS.length);
    expect(checked).toBe(4);
  }, 300_000);
});

// ─── ranks agree with seats ────────────────────────────────────────────────────────────────────────────────────────────

describe("W6 T4: ranks agree with seats (X-FR-3)", () => {
  it.skipIf(!HAS_DB)("X-DE-13 ranks agree with seats", async () => {
    // The forfeit loser is seated in the LB and PLAYS ON: wins LB 1.1 and LB 2.1, loses the grand final. A row that read "walked over,
    // out at WB round 1" would rank them last; the rulebook ranks the runner-up 2nd.
    const s = await deScene(4);
    const rows = await rowsOf(s.stageId);
    const wb11 = byKey(rows, "wb-r0-i0");
    const a = wb11.away_entrant_id!;
    await forfeit(s.auth, wb11.id, a, "walkover");
    // A wins every losers'-bracket line it is in, home or away, and loses the grand final (the winners' champion is its home side)
    await playRows(
      s.auth,
      s.stageId,
      () => true,
      (r) => r.ext_key === "gf" || r.away_entrant_id !== a,
    );
    expect((await completeStage(s.auth, s.stageId)).completed, "rig: completed").toBe(true);
    const all = await rowsOf(s.stageId);
    const want = rulebookPlaces(all, idsOf(all));
    const stored = await storedPlaces(s.stageId);
    expect(want.places.get(a), "the rulebook: the runner-up is 2nd").toBe(2);
    expect(stored.get(a), "stored place agrees with the seats").toBe(want.places.get(a));
    expect([...stored].sort(), "every entrant's stored place is the rulebook's").toEqual([...want.places].sort());
    expect(want.exits, "anti-vacuity").toBeGreaterThan(0);
  }, 180_000);

  it.skipIf(!HAS_DB)("X-DE-13 a forfeit loser who withdraws later is ranked where they vacate, not at their forfeit", async () => {
    // n = 8: A forfeits WB 1.1 (reason walkover) and drops to LB 1.1; A then WITHDRAWS before playing it. A's place is the place of
    // LB round 1 (7th, shared with the other LB-1 loser), never "out at WB round 1". differential: with walkedOver keyed on the
    // entrant's current status the row says walkedOver: "loser" and ranks disagree with seats.
    const s = await deScene(8);
    const rows = await rowsOf(s.stageId);
    const wb11 = byKey(rows, "wb-r0-i0");
    const a = wb11.away_entrant_id!;
    await forfeit(s.auth, wb11.id, a, "walkover");
    expect((await lbSeatOf(wb11)).who, "rig: A dropped to LB 1.1").toBe(a);
    await withdrawEntrantCascade(s.auth, a, {});

    // the WB 1.1 row reaches the engine with NO walkedOver, through both producers, the same row from each
    const viaRead = await withTenant(s.auth.orgId, async (tx) => {
      const inputs = await loadStageInputs(tx as never, s.stageId);
      return (await readBracketStage(tx, inputs, s.stageId)).bracketFixtures.find((b) => b.id === wb11.id);
    });
    const viaLoad = (await withTenant(s.auth.orgId, (tx) => loadBracketFixtures(tx, s.stageId))).find((b) => b.id === wb11.id);
    const shape = (b: typeof viaRead) => ({ winner: b?.winner, loser: b?.loser, walkedOver: b?.walkedOver, bracket: b?.bracket });
    expect(viaRead, "readBracketStage carries the row").toBeDefined();
    expect(viaLoad, "loadBracketFixtures carries the row").toBeDefined();
    expect(shape(viaRead)).toEqual({ winner: wb11.home_entrant_id, loser: a, walkedOver: undefined, bracket: "WB" });
    expect(shape(viaLoad)).toEqual(shape(viaRead));

    await playRows(s.auth, s.stageId);
    expect((await completeStage(s.auth, s.stageId)).completed, "rig: completed").toBe(true);
    const all = await rowsOf(s.stageId);
    const want = rulebookPlaces(all, idsOf(all), [{ entrantId: a, lane: "LB", round: 1 }]);
    const stored = await storedPlaces(s.stageId);
    expect(want.places.get(a), "the rulebook: LB round 1 of an 8-draw, shared").toBe(7);
    expect([...stored.values()].filter((p) => p === 7).length, "two share 7th").toBe(2);
    expect(stored.get(a)).toBe(want.places.get(a));
    expect([...stored].sort()).toEqual([...want.places].sort());
  }, 300_000);

  it.skipIf(!HAS_DB)("X-DE-13 a forfeit loser who plays on and then withdraws is ranked in the round they vacate", async () => {
    // The place that tells right from wrong: A forfeits WB 1.1, WINS LB 1.1, then withdraws with LB round 2 unplayed. The rulebook
    // places A with LB round 2 (5th); an "out at WB round 1" reading would place A with LB round 1 (7th).
    const s = await deScene(8);
    const rows = await rowsOf(s.stageId);
    const wb11 = byKey(rows, "wb-r0-i0");
    const wb12 = byKey(rows, "wb-r0-i1");
    const a = wb11.away_entrant_id!;
    await forfeit(s.auth, wb11.id, a, "walkover");
    await playBadminton(s.auth, wb12.id, true);
    const lb11 = byKey(await rowsOf(s.stageId), "lb-r0-i0");
    await playBadminton(s.auth, lb11.id, lb11.home_entrant_id === a);
    expect((await fixtureRow(lb11.id)).outcome?.winner, "rig: A won LB 1.1").toBe(a);
    await withdrawEntrantCascade(s.auth, a, {});
    await playRows(s.auth, s.stageId);
    expect((await completeStage(s.auth, s.stageId)).completed, "rig: completed").toBe(true);
    const all = await rowsOf(s.stageId);
    const want = rulebookPlaces(all, idsOf(all), [{ entrantId: a, lane: "LB", round: 2 }]);
    const stored = await storedPlaces(s.stageId);
    expect(want.places.get(a), "the rulebook: LB round 2 of an 8-draw, shared").toBe(5);
    expect(stored.get(a)).toBe(want.places.get(a));
    expect([...stored].sort()).toEqual([...want.places].sort());
  }, 300_000);
});

// ─── the two producers ─────────────────────────────────────────────────────────────────────────────────────────────────

describe("W6 T4: one mapping for both producers of an engine row", () => {
  it.skipIf(!HAS_DB)("X-DE-13 the two producers agree on every settled row", async () => {
    // n = 8: a one-loss walkover, a withdrawal-reason award (out), a double walkover and a played line, so every shape is a row. Each
    // settled row is read through `readBracketStage` (toBracketFixture) and through `loadBracketFixtures` (the carry-over producer).
    const s = await deScene(8);
    const rows = await rowsOf(s.stageId);
    const wb = (i: number) => byKey(rows, `wb-r0-i${i}`);
    await forfeit(s.auth, wb(0).id, wb(0).away_entrant_id!, "walkover");
    await withdrawEntrantCascade(s.auth, wb(1).away_entrant_id!, {});
    await post(s.auth, wb(2).id, "core.forfeit", { by: "both", reason: "walkover" });
    await playBadminton(s.auth, wb(3).id, true);

    const viaRead = await withTenant(s.auth.orgId, async (tx) => {
      const inputs = await loadStageInputs(tx as never, s.stageId);
      return (await readBracketStage(tx, inputs, s.stageId)).bracketFixtures;
    });
    const viaLoad = await withTenant(s.auth.orgId, (tx) => loadBracketFixtures(tx, s.stageId));
    const shape = (b: { winner?: string; loser?: string; walkedOver?: string; bracket?: string }) => ({ winner: b.winner, loser: b.loser, walkedOver: b.walkedOver, bracket: b.bracket });
    const settled = (await rowsOf(s.stageId)).filter((r) => r.outcome !== null);
    let compared = 0;
    for (const row of settled) {
      const a = viaRead.find((b) => b.id === row.id);
      const b = viaLoad.find((x) => x.id === row.id);
      expect(a, `${row.ext_key} via readBracketStage`).toBeDefined();
      expect(b, `${row.ext_key} via loadBracketFixtures`).toBeDefined();
      expect(shape(b!), `${row.ext_key}: the two producers agree`).toEqual(shape(a!));
      compared++;
    }
    expect(compared, "settled rows compared (the four above plus any cascade walkover)").toBeGreaterThanOrEqual(4);
    // the shapes themselves, from the oracle: a reason that drops names no walkedOver; one that takes the entrant out names "loser"
    const walkedOverOf = (reason: ForfeitReason) => (loserDropsRB6("double_elim", "WB", reason) === "out" ? "loser" : undefined);
    const readOf = (key: string) => viaRead.find((b) => b.id === byKey(rows, key).id)!;
    expect(readOf("wb-r0-i0").walkedOver, "walkover: one loss").toBe(walkedOverOf("walkover"));
    expect(readOf("wb-r0-i1").walkedOver, "withdrew: out").toBe(walkedOverOf("withdrew"));
    expect(readOf("wb-r0-i2").walkedOver, "double walkover: both").toBe("both");
    expect(readOf("wb-r0-i3").walkedOver, "played").toBeUndefined();
    expect(readOf("wb-r0-i0").loser, "the one-loss walkover still names its loser").toBe(wb(0).away_entrant_id);
  }, 240_000);
});

// ─── a taken-back forfeit ──────────────────────────────────────────────────────────────────────────────────────────────

describe("W6 T4: take-backs", () => {
  it.skipIf(!HAS_DB)("X-DE-13 a taken-back forfeit releases the LB seat it filled", async () => {
    const s = await deScene(4);
    const wb11 = byKey(await rowsOf(s.stageId), "wb-r0-i0");
    const absent = wb11.away_entrant_id!;
    const out = await forfeit(s.auth, wb11.id, absent, "walkover");
    expect((await lbSeatOf(wb11)).who, "rig: seated").toBe(absent);
    // record the forfeit, void it: the LB seat is empty and carries the generator's drawn label again, the opponent's seat is given back
    await post(s.auth, wb11.id, "core.void", { event_id: out.event_id });
    const empty = await lbSeatOf(wb11);
    expect({ who: empty.who, label: empty.label }).toEqual({ who: null, label: WAITING });
    const reopened = await fixtureRow(wb11.id);
    expect([reopened.status, reopened.outcome]).toEqual(["scheduled", null]);
    expect(seatOf(await fixtureRow(wb11.winner_to_fixture!), wb11.winner_to_slot), "the walkover win's seat is given back too").toBeNull();
    // record a played result: the REAL loser is seated
    const played = await playBadminton(s.auth, wb11.id, true);
    expect((await lbSeatOf(wb11)).who).toBe(played.away_entrant_id);
  }, 180_000);

  it.skipIf(!HAS_DB)("X-DE-13 a decision that turns a drop into an exit gives the seat it filled back (releaseFedSeats)", async () => {
    // The take-back function's contract is "who advanced changed". No scorer door writes one outcome over another in a single step (a
    // forfeit cannot be recorded on a decided line, and a Correct re-records only non-core events), so the function is called with the
    // two stored outcomes, as stage-lock-order.test.ts does. A walkover read as a withdrawal turns A's drop into an exit: seat given back.
    const s = await deScene(4);
    const wb11 = byKey(await rowsOf(s.stageId), "wb-r0-i0");
    const a = wb11.away_entrant_id!;
    const b = wb11.home_entrant_id!;
    await forfeit(s.auth, wb11.id, a, "walkover");
    expect((await lbSeatOf(wb11)).who, "rig: seated").toBe(a);
    const changed = await sql.begin((tx) =>
      releaseFedSeats(tx, wb11.id, { kind: "award", winner: b, loser: a, reason: "walkover" }, { kind: "award", winner: b, loser: a, reason: "withdrew" }),
    );
    expect(changed, "the LB seat is among the rows changed").toContain(wb11.loser_to_fixture);
    expect((await lbSeatOf(wb11)).who, "A no longer holds the seat").toBeNull();
  }, 180_000);

  it.skipIf(!HAS_DB)("X-DE-1 a played loss read as a walkover keeps the seat in a double elimination and gives it back in a knockout", async () => {
    // The stage-kind split, in the take-back: the same pair of stored outcomes (a played win, then a walkover over the same loser).
    // A double elimination's loser DROPS either way, so nothing moves; a knockout's walkover loser is out of the tournament, so the
    // third-place seat the played loss had filled is given back.
    const de = await deScene(4);
    const wb11 = byKey(await rowsOf(de.stageId), "wb-r0-i0");
    const played = await playBadminton(de.auth, wb11.id, true);
    const loser = played.away_entrant_id!;
    const walkover = { kind: "award", winner: played.home_entrant_id, loser, reason: "walkover" };
    const kept = await sql.begin((tx) => releaseFedSeats(tx, wb11.id, played.outcome, walkover));
    expect(kept, "a double elimination moves nothing").toEqual([]);
    expect((await lbSeatOf(wb11)).who).toBe(loser);

    const k = await seedBracket({ sport: "badminton", variant: "bwf", stageKind: "knockout", entrants: 4, stageConfig: { thirdPlace: true } });
    const sf = await playBadminton(k.auth, k.fixtureIds[0]!, true);
    const sfLoser = sf.away_entrant_id!;
    expect(seatOf(await fixtureRow(sf.loser_to_fixture!), sf.loser_to_slot), "rig: the third-place seat holds the played loser").toBe(sfLoser);
    const given = await sql.begin((tx) =>
      releaseFedSeats(tx, sf.id, sf.outcome, { kind: "award", winner: sf.home_entrant_id, loser: sfLoser, reason: "walkover" }),
    );
    expect(given, "a knockout gives the third-place seat back").toContain(sf.loser_to_fixture);
    expect(seatOf(await fixtureRow(sf.loser_to_fixture!), sf.loser_to_slot)).toBeNull();
  }, 180_000);
});

// ─── sequences ─────────────────────────────────────────────────────────────────────────────────────────────────────────

describe("W6 T4: sequences", () => {
  it.skipIf(!HAS_DB)("X-DE-13 the forfeit recorded twice: the second answers as any decided line does today, nothing re-seated", async () => {
    const s = await deScene(4);
    const rows = await rowsOf(s.stageId);
    const wb11 = byKey(rows, "wb-r0-i0");
    const wb12 = byKey(rows, "wb-r0-i1");
    const a = wb11.away_entrant_id!;
    await forfeit(s.auth, wb11.id, a, "walkover");
    const before = await rowsOf(s.stageId);
    const again = await post(s.auth, wb11.id, "core.forfeit", { by: a, reason: "walkover" }).then(
      () => null,
      (e: unknown) => e as { code?: string },
    );
    // nothing moved, and the forfeit loser still holds the one seat the first recording gave them
    const after = await rowsOf(s.stageId);
    expect(after.map((r) => [r.id, r.home_entrant_id, r.away_entrant_id, r.status, r.outcome]), "nothing re-seated").toEqual(
      before.map((r) => [r.id, r.home_entrant_id, r.away_entrant_id, r.status, r.outcome]),
    );
    expect((await lbSeatOf(wb11)).who, "the seat is still the one forfeit loser's").toBe(a);
    // the same attempt on a PLAYED line answers the same way
    await playBadminton(s.auth, wb12.id, true);
    const onPlayed = await post(s.auth, wb12.id, "core.forfeit", { by: wb12.away_entrant_id!, reason: "walkover" }).then(
      () => null,
      (e: unknown) => e as { code?: string },
    );
    expect(again, "a second forfeit is refused").not.toBeNull();
    expect(onPlayed, "so is a forfeit of a played line").not.toBeNull();
    expect(again?.code).toBe(onPlayed?.code);
  }, 180_000);

  it.skipIf(!HAS_DB)("X-DE-13 a two-entrant field: a forfeit of the WB final's loser still leaves a grand final to play", async () => {
    // Design §4.2's named case: with n = 2 there is no losers' bracket, the WB final's loser edge goes straight to GF1.
    // W6 app B Task 9: a new double elimination stores the reset ON, and the forfeiter (the losers' side) winning GF1 would then OWE the reset, so the stage
    // would not complete here. This case is the single-match setting ("whoever wins GF1 is champion"); the reset-on sequence is double-elim-reset-row.test.ts.
    const s = await seedBracket({ sport: "badminton", variant: "bwf", stageKind: "double_elim", entrants: 2, stageConfig: { bracketReset: false } });
    const wbf = byKey(await rowsOf(s.stageId), "wb-r0-i0");
    expect(wbf.loser_to_fixture, "rig: the WB final's loser edge is wired").not.toBeNull();
    const absent = wbf.away_entrant_id!;
    const opponent = wbf.home_entrant_id!;
    await forfeit(s.auth, wbf.id, absent, "walkover");
    const gf = await fixtureRow(wbf.loser_to_fixture!);
    expect(gf.ext_key).toBe("gf");
    expect([seatOf(gf, wbf.loser_to_slot), gf.status, gf.outcome], "the absent side takes the grand final's seat; the final is to play").toEqual([absent, "scheduled", null]);
    expect(seatOf(await fixtureRow(gf.id), wbf.winner_to_slot)).toBe(opponent);
    // and it can be played to a title: the forfeiter beat the opponent in the grand final
    await playBadminton(s.auth, gf.id, gf.home_entrant_id === absent);
    expect((await completeStage(s.auth, s.stageId)).completed, "completes").toBe(true);
    const all = await rowsOf(s.stageId);
    const want = rulebookPlaces(all, idsOf(all));
    expect(want.places.get(absent)).toBe(1);
    expect((await storedPlaces(s.stageId)).get(absent)).toBe(1);
  }, 180_000);

  it.skipIf(!HAS_DB)("X-DE-13 after a withdrawal of the opponent, the forfeit loser keeps the LB seat", async () => {
    const s = await deScene(4);
    const wb11 = byKey(await rowsOf(s.stageId), "wb-r0-i0");
    const a = wb11.away_entrant_id!;
    const opponent = wb11.home_entrant_id!;
    await forfeit(s.auth, wb11.id, a, "walkover");
    await withdrawEntrantCascade(s.auth, opponent, {});
    expect((await lbSeatOf(wb11)).who, "A is still seated in LB 1.1").toBe(a);
    const row = await fixtureRow(wb11.id);
    expect(row.outcome, "WB 1.1 is as recorded").toMatchObject({ kind: "award", loser: a, reason: "walkover" });
  }, 180_000);

  it.skipIf(!HAS_DB)("X-DE-13 every sport: a walkover on WB 1.1 seats the absent side in LB 1.1", async () => {
    // A boardgame bracket gives the same seats; cricket and the rest of the registry too (the seating never reads the sport).
    let seated = 0;
    const checked = await forEachSportAsync(async ({ key, module: sportModule }) => {
      const variant = Object.keys(sportModule.variants)[0];
      if (variant === undefined) throw new Error(`${key} declares no variant`);
      const s = await seedBracket({ sport: key, variant: declaredVariant(key, variant), stageKind: "double_elim", entrants: 4 });
      const wb11 = byKey(await rowsOf(s.stageId), "wb-r0-i0");
      const absent = wb11.away_entrant_id!;
      await post(s.auth, wb11.id, "core.forfeit", { by: absent, reason: "walkover" });
      expect((await lbSeatOf(wb11)).who, `${key}: the absent side is seated in LB 1.1`).toBe(absent);
      seated++;
    });
    expect(checked, "the registry's whole size").toBe(builtinModules.length);
    expect(seated).toBe(builtinModules.length);
    expect(builtinModules.some((m) => m.key === "cricket") && builtinModules.some((m) => m.key === "boardgame"), "cricket and boardgame in").toBe(true);
  }, 900_000);
});

// ─── the cascade reads the same rule as the fill ───────────────────────────────────────────────────────────────────────

describe("W6 T4: the cascade and the fill read one rule", () => {
  it.skipIf(!HAS_DB)("X-DE-13 the cascade reads a one-loss forfeit's open loser seat as live, a leaver's as dead (resolveBracketSeats agrees with the fill)", async () => {
    // The window between a decision and its fill (the seat is open for a moment: onDecided fills, THEN runs the cascade, and the sibling-fill
    // race tests show the cascade can see the seat first). Modelled as the decision stored and the fill not yet run: the cascade must not
    // stamp the seat dead where the loser is on his way (one loss), and must where he is not (a withdrawal or a disqualification). Expected
    // per reason from the rulebook's oracle (`loserDropsRB6`), never from the code under test.
    let checked = 0;
    for (const reason of FORFEIT_REASONS) {
      const s = await deScene(4);
      const rows = await rowsOf(s.stageId);
      const wb11 = byKey(rows, "wb-r0-i0");
      const wb12 = byKey(rows, "wb-r0-i1");
      const absent = wb11.away_entrant_id!;
      const lb0 = await fixtureRow(wb11.loser_to_fixture!);
      expect(lb0.id, "premise: both first-round lines drop into LB 1.1").toBe(wb12.loser_to_fixture);
      const sibling = await playBadminton(s.auth, wb12.id, true);
      const siblingLoser = sibling.away_entrant_id!;
      // the decision is stored, the fill has not run
      await sql`update fixtures set status = 'forfeited', outcome = ${sql.json({ kind: "award", winner: wb11.home_entrant_id!, loser: absent, reason })} where id = ${wb11.id}`;
      const before = await fixtureRow(lb0.id);
      expect([before.status, seatOf(before, wb11.loser_to_slot), seatOf(before, wb12.loser_to_slot)], `${reason}: premise: the seat is open, the sibling's loser is seated`).toEqual(["scheduled", null, siblingLoser]);
      const touched = await sql.begin((tx) => resolveBracketSeats(tx as never, s.stageId));
      const lb = await fixtureRow(lb0.id);
      const drops = loserDropsRB6("double_elim", "WB", reason) === "drops";
      if (drops) {
        expect({ reason, touched: touched.includes(lb.id), status: lb.status, outcome: lb.outcome, label: labelOf(lb, wb11.loser_to_slot) }, `${reason}: the seat is awaited, not stamped dead`).toEqual({
          reason,
          touched: false,
          status: "scheduled",
          outcome: null,
          label: WAITING,
        });
      } else {
        expect({ reason, touched: touched.includes(lb.id), status: lb.status, winner: lb.outcome?.winner, label: labelOf(lb, wb11.loser_to_slot) }, `${reason}: the seat is dead, the sibling's loser walks over it`).toEqual({
          reason,
          touched: true,
          status: "forfeited",
          winner: siblingLoser,
          label: BYE,
        });
      }
      checked++;
    }
    expect(checked, "anti-vacuity: every declared reason was read").toBe(FORFEIT_REASONS.length);
    expect(checked).toBe(4);
  }, 300_000);
});
