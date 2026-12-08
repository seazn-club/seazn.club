// W7a app PR B Task 8 (X-AM-7; RB7-A12, O5, O6, O8, O9, E13, E15): the americano redraw planner, pure.
//
// Every expected value is the ENGINE's or the rulebook's, never the planner's: the stored rows are built from the engine's own
// `generateAmericano`, the redraw handed in is the engine's `redrawAmericano` (wrapped only to record its input), and the expectations are
// rulebook facts - O6 (played and started rounds are untouched), O9 (no unplayed row names a player who left, nobody seated twice in a
// round), E13 (below four present: every unstarted row is cancelled, nothing else), E15 (a cancelled court's pairs are not history),
// RB7-A5a (no repeat partner while R <= the full-whist length) and the History rule (expunged and cancelled courts excluded).
import { describe, expect, it } from "vitest";
import { generateAmericano, redrawAmericano, type AmericanoRedrawInput as EngineRedrawInput } from "@seazn/engine/scheduling";
import { planAmericanoRedraw, redrawFromRound, type AmericanoRedrawPlan, type StoredAmericanoRow } from "@/lib/americano-redraw";

const SEED = 20261206;
const eight = ["p01", "p02", "p03", "p04", "p05", "p06", "p07", "p08"];

/** The stored rows of a fresh 7-round, 2-court session over `players`: the engine's own draw, every row scheduled and unstarted. */
function storedSession(players: readonly string[], opts: { courts?: number; rounds?: number } = {}): StoredAmericanoRow[] {
  const draw = generateAmericano(players, { courtCount: opts.courts ?? 2, rounds: opts.rounds ?? 7, drawSeed: SEED });
  return draw.flatMap((round) =>
    round.matches.map((m) => ({
      id: `fx-${m.id}`,
      ext_key: m.id,
      round_no: m.roundNo,
      started: false,
      status: "scheduled",
      expunged: false,
      home_persons: [...m.team1].sort(),
      away_persons: [...m.team2].sort(),
    })),
  );
}

/** Rounds 1..n played: started and decided. */
const played = (rows: StoredAmericanoRow[], n: number): StoredAmericanoRow[] =>
  rows.map((r) => (r.round_no <= n ? { ...r, started: true, status: "decided" } : r));

/** The engine's redraw, recording what it was asked. */
function recording(): { redraw: typeof redrawAmericano; asked: EngineRedrawInput[] } {
  const asked: EngineRedrawInput[] = [];
  return { asked, redraw: (input) => (asked.push(input), redrawAmericano(input)) };
}

/** The rows after the plan is applied (cancelled, updated, inserted, deleted), so a test reads the session the plan leaves. */
function applied(rows: readonly StoredAmericanoRow[], plan: AmericanoRedrawPlan): StoredAmericanoRow[] {
  if (plan.kind === "noop") return [...rows];
  if (plan.kind === "cancel_rest") return rows.map((r) => (plan.cancel.includes(r.id) ? { ...r, status: "cancelled" } : r));
  const upd = new Map(plan.update.map((u) => [u.id, u]));
  const kept = rows
    .filter((r) => !plan.delete.includes(r.id))
    .map((r) => {
      const u = upd.get(r.id);
      return u ? { ...r, status: "scheduled", home_persons: [...u.team1].sort(), away_persons: [...u.team2].sort() } : r;
    });
  const added = plan.insert.map((i) => ({
    id: `new-${i.ext_key}`,
    ext_key: i.ext_key,
    round_no: i.round_no,
    started: false,
    status: "scheduled",
    expunged: false,
    home_persons: [...i.team1].sort(),
    away_persons: [...i.team2].sort(),
  }));
  return [...kept, ...added];
}

const partnerships = (rows: readonly StoredAmericanoRow[]) =>
  rows.filter((r) => r.status !== "cancelled" && !r.expunged).flatMap((r) => [r.home_persons.join("+"), r.away_persons.join("+")]);
const seatedIn = (rows: readonly StoredAmericanoRow[], round: number) =>
  rows.filter((r) => r.round_no === round && r.status !== "cancelled").flatMap((r) => [...r.home_persons, ...r.away_persons]);
const base = { courtCount: 2, rounds: 7, sitOuts: new Map<string, number>(), drawSeed: SEED };

describe("W7a-B T8 the americano redraw planner", () => {
  it("RB7-O9 an unchanged unstarted session is a noop", () => {
    const { redraw, asked } = recording();
    const rows = storedSession(eight);
    expect(rows.length, "premise: 7 rounds x 2 courts").toBe(14);
    expect(planAmericanoRedraw({ ...base, rows, present: eight }, redraw)).toEqual({ kind: "noop" });
    // The engine was asked from round 1 with no history: its fresh-input path, the draw Generate stored.
    expect(asked.map((a) => [a.fromRound, a.toRound, a.history.length])).toEqual([[1, 7, 0]]);
  });

  it("RB7-E13 four present → three: cancel_rest lists every unstarted row after the last started round, and nothing else", () => {
    const { redraw, asked } = recording();
    // Rounds 1-2 played; in round 3 court 1 is in play (started) and court 2 is not; rounds 4-7 unstarted. T15 F5 (review I6): round 3 is
    // started, so its unstarted court 2 is a round the leaver stayed for - kept for the cascade's no-show (OWNER 314), never cancelled.
    const rows = played(storedSession(eight), 2).map((r) => (r.ext_key === "am-r3-c1" ? { ...r, started: true, status: "in_play" } : r));
    const unstarted = rows.filter((r) => !r.started && r.round_no >= 4).map((r) => r.id);
    expect(unstarted.length, "premise: rounds 4-7").toBe(4 * 2);
    expect(rows.filter((r) => !r.started && r.round_no === 3).length, "premise: round 3 court 2 unstarted").toBe(1);
    const plan = planAmericanoRedraw({ ...base, rows, present: ["p01", "p02", "p03"] }, redraw);
    expect(plan).toEqual({ kind: "cancel_rest", cancel: unstarted });
    expect(asked.length, "nothing is drawn below four").toBe(0);
    // R27 second call: every unstarted row already cancelled - nothing left to do.
    expect(planAmericanoRedraw({ ...base, rows: applied(rows, plan), present: ["p01", "p02", "p03"] }, redraw)).toEqual({ kind: "noop" });
    // An expunged unstarted row is left as it is too (it left the table already).
    const withExpunged = rows.map((r) => (r.ext_key === "am-r7-c2" ? { ...r, expunged: true } : r));
    const again = planAmericanoRedraw({ ...base, rows: withExpunged, present: ["p01", "p02", "p03"] }, redraw);
    expect(again.kind === "cancel_rest" && again.cancel.length).toBe(unstarted.length - 1);
  });

  it("RB7-E13 exactly four present still draws (the threshold is 4, not 3)", () => {
    const rows = played(storedSession(eight), 3);
    const plan = planAmericanoRedraw({ ...base, rows, present: ["p01", "p02", "p03", "p04"] }, redrawAmericano);
    expect(plan.kind).toBe("patch");
    const after = applied(rows, plan);
    for (let round = 4; round <= 7; round++) expect(seatedIn(after, round).sort(), `round ${round}: the four on one court`).toEqual(["p01", "p02", "p03", "p04"]);
  });

  it("the empty input: no stored row draws the whole session from round 1 as inserts", () => {
    const plan = planAmericanoRedraw({ ...base, rows: [], present: eight }, redrawAmericano);
    expect(plan.kind).toBe("patch");
    if (plan.kind !== "patch") return;
    expect([plan.fromRound, plan.update.length, plan.delete.length, plan.insert.length]).toEqual([1, 0, 0, 14]);
    expect(redrawFromRound([]), "no row: a join is before round 1").toBe(1);
  });

  it("X-AM-7 RB7-O6 a late arrival before round 4 redraws rounds 4-7 only, by key, with no repeat partner", () => {
    const { redraw, asked } = recording();
    const rows = played(storedSession(eight), 3);
    const nine = [...eight, "p09"];
    const plan = planAmericanoRedraw({ ...base, rows, present: nine, sitOuts: new Map([["p09", 0]]) }, redraw);
    expect(plan.kind).toBe("patch");
    if (plan.kind !== "patch") return;
    expect(plan.fromRound).toBe(4);
    const early = new Set(rows.filter((r) => r.round_no <= 3).map((r) => r.id));
    expect([...plan.update.map((u) => u.id), ...plan.delete].filter((id) => early.has(id)), "rounds 1-3 untouched").toEqual([]);
    expect(plan.insert.every((i) => i.round_no >= 4)).toBe(true);
    // The history the engine was handed: rounds 1-3 exactly, every court.
    expect(asked[0]!.history.map((h) => [h.roundNo, h.matches.length])).toEqual([[1, 2], [2, 2], [3, 2]]);
    const after = applied(rows, plan);
    for (let round = 4; round <= 7; round++) {
      const seated = seatedIn(after, round);
      expect(new Set(seated).size, `round ${round}: nobody seated twice`).toBe(seated.length);
      expect(seated.length, `round ${round}: 9 players fill 2 courts`).toBe(8);
    }
    expect(new Set(rows.filter((r) => r.round_no <= 3).map((r) => r.id)).size).toBe(6);
    // RB7-A5a: 9 players, 2 courts, 7 rounds: R <= min(floor(9*8/8), 8) = 8, so no partnership repeats.
    const all = partnerships(after);
    expect(all.length, "anti-vacuity: 14 courts x 2 pairs").toBe(28);
    expect(new Set(all).size, "0 repeat partners").toBe(all.length);
    expect(seatedIn(after, 4).concat(seatedIn(after, 5), seatedIn(after, 6), seatedIn(after, 7))).toContain("p09");
  });

  it("RB7-O8 RB7-O9 an early leaver after round 5: rounds 6-7 redrawn without them, no row of theirs left unplayed", () => {
    const rows = played(storedSession(eight), 5);
    const seven = eight.filter((p) => p !== "p03");
    const plan = planAmericanoRedraw({ ...base, rows, present: seven }, redrawAmericano);
    expect(plan.kind).toBe("patch");
    if (plan.kind !== "patch") return;
    expect(plan.fromRound).toBe(6);
    const after = applied(rows, plan);
    for (const round of [6, 7]) {
      const seated = seatedIn(after, round);
      expect(seated, `round ${round}: the leaver is not seated`).not.toContain("p03");
      // 7 players fill floor(7/4) = 1 court: the second court's key is deleted.
      expect(seated.length, `round ${round}: one court`).toBe(4);
    }
    expect(plan.delete.length, "rounds 6-7 court 2 deleted").toBe(2);
    for (let round = 1; round <= 5; round++) expect(seatedIn(after, round), `round ${round} stands`).toEqual(seatedIn(rows, round));
  });

  it("RB7-E15 a cancelled court's partnership is not history; an expunged one neither; a no-show's is", () => {
    const { redraw, asked } = recording();
    const rows = played(storedSession(eight), 3).map((r) =>
      r.ext_key === "am-r2-c1" ? { ...r, status: "cancelled" } : r.ext_key === "am-r3-c1" ? { ...r, status: "abandoned", expunged: true } : r.ext_key === "am-r1-c2" ? { ...r, status: "forfeited" } : r,
    );
    planAmericanoRedraw({ ...base, rows, present: [...eight, "p09"] }, redraw);
    const history = asked[0]!.history;
    expect(history.map((h) => [h.roundNo, h.matches.length]), "round 2 and 3 each lose the excluded court").toEqual([[1, 2], [2, 1], [3, 1]]);
    const pairsIn = history.flatMap((h) => h.matches.flatMap((m) => [[...m.team1].sort().join("+"), [...m.team2].sort().join("+")]));
    const cancelled = rows.find((r) => r.ext_key === "am-r2-c1")!;
    expect(pairsIn).not.toContain(cancelled.home_persons.join("+"));
    const noShow = rows.find((r) => r.ext_key === "am-r1-c2")!;
    expect(pairsIn, "the forfeited (no-show) court is history").toContain(noShow.home_persons.join("+"));
  });

  it("RB7-O6 rounds before the last started round are kept even when they hold no started court", () => {
    // Round 5 has a started court; round 4 has none. Only 6-7 are redrawn.
    const rows = played(storedSession(eight), 3).map((r) => (r.ext_key === "am-r5-c2" ? { ...r, started: true, status: "in_play" } : r));
    expect(redrawFromRound(rows)).toBe(6);
    const plan = planAmericanoRedraw({ ...base, rows, present: [...eight, "p09"] }, redrawAmericano);
    expect(plan.kind === "patch" && plan.fromRound).toBe(6);
    const touched = plan.kind === "patch" ? [...plan.update.map((u) => u.id), ...plan.delete] : [];
    const kept = new Set(rows.filter((r) => r.round_no <= 5).map((r) => r.id));
    expect(touched.filter((id) => kept.has(id))).toEqual([]);
  });

  it("a session whose every round has started is a noop", () => {
    expect(planAmericanoRedraw({ ...base, rows: played(storedSession(eight), 7), present: [...eight, "p09"] }, redrawAmericano)).toEqual({ kind: "noop" });
  });

  it("a court an earlier cancel_rest cancelled is drawn again when the field is back to four or more", () => {
    const rows = played(storedSession(eight), 5);
    const cancelledPlan = planAmericanoRedraw({ ...base, rows, present: ["p01", "p02", "p03"] }, redrawAmericano);
    const cancelled = applied(rows, cancelledPlan);
    const plan = planAmericanoRedraw({ ...base, rows: cancelled, present: ["p01", "p02", "p03", "p04"] }, redrawAmericano);
    expect(plan.kind).toBe("patch");
    const after = applied(cancelled, plan);
    for (const round of [6, 7]) expect(seatedIn(after, round).sort()).toEqual(["p01", "p02", "p03", "p04"]);
  });

  it("refuses a broken input by name: a player listed twice, a key stored twice, a side that is not a pair", () => {
    const rows = storedSession(eight);
    expect(() => planAmericanoRedraw({ ...base, rows, present: [...eight, "p01"] }, redrawAmericano)).toThrow(/listed twice/);
    expect(() => planAmericanoRedraw({ ...base, rows: [...rows, { ...rows[13]!, id: "dup" }], present: eight }, redrawAmericano)).toThrow(/stored twice/);
    const broken = rows.map((r, i) => (i === 0 ? { ...r, round_no: 1, started: true, home_persons: ["p01"] } : r));
    expect(() => planAmericanoRedraw({ ...base, rows: broken, present: [...eight, "p09"] }, redrawAmericano)).toThrow(/not a pair/);
  });
});
