// Owner's decision of 2026-12-16 (amends spec D6 of the schedule-and-standings batch): "=1" shows only while a stage is still being
// played. Once the stage is COMPLETE (`stages.status = 'complete'`), a tie the lots or the seeding settled reads the real places
// 1, 2, 3, so the final table matches the champion and who qualified; the popup still says what set the order. Also from the review:
// an organiser's pinned row prints her own rank, the tie popup says "order set by" for a tie nothing split, and the "Rank N" the
// qualification marker speaks is the place the row shows.
//
// The rows here are the engine's own (`applyRankLocks` for the pinned one), the producers are the real builders, and the expected
// words are typed from the owner's sentences, never read back from the code under test.
import { describe, expect, it } from "vitest";
import { applyRankLocks, type StandingsRow } from "@seazn/engine/competition";
import { builtinModules } from "@seazn/engine/sports";
import { defaultOrderOf } from "@seazn/engine/testkit";
import en from "@/dictionaries/en/public.json";
import { jointPlaces } from "@/lib/standings-display";
import { plural, t, type TKey } from "@/lib/i18n-runtime";
import { buildTableView, tieNoteText, type TableViewInput } from "../standings-view";
import { buildQualificationView, divisionAwardAddsToLedger, divisionPointsBounds, type QualFixture, type QualificationViewInput } from "../qualification-view";

const msg: TableViewInput["msg"] = (key, vars) => (vars ? `${key}:${JSON.stringify(vars)}` : `${key}`);
const row = (entrantId: string, over: Partial<StandingsRow> = {}): StandingsRow => ({ entrantId, played: 0, won: 0, drawn: 0, lost: 0, points: 0, metrics: {}, ...over });

/** Three players level on 1 point, split only by the lot (the engine marks each `tieUnbroken` and names the other two), then one on 0. */
const lotsTie = (): StandingsRow[] => {
  const ids = ["x", "y", "z"];
  const tied = ids.map((id, i) =>
    row(id, { rank: i + 1, points: 1, played: 1, won: 1, tieUnbroken: true, rankLocked: true, tieBreak: { key: "lots", with: ids.filter((o) => o !== id), drawnAt: "2026-12-10T10:00:00Z" } }),
  );
  return [...tied, row("w", { rank: 4, played: 1, lost: 1 })];
};
const base: Omit<TableViewInput, "rows"> = {
  id: "d-s-overall",
  division: { id: "d", slug: "d", name: "D" },
  caption: "League",
  fullHref: "/live/o/c/d?tab=standings",
  rules: null,
  dateOf: () => null,
  metricSpecs: [],
  cascade: ["points"],
  entrantNames: {},
  entrantLogos: {},
  entrantColours: {},
  championIds: [],
  updatedAt: "2026-12-16T10:00:00Z",
  msg,
};

describe("a tie the lots settled: =1 while the stage is played, 1, 2, 3 once it is complete", () => {
  it("unfinished reads =1 on all three; complete reads the real places 1, 2, 3 and the next row 4, and neither is marked tied", () => {
    const playing = buildTableView({ ...base, rows: lotsTie(), stageComplete: false });
    expect(playing.rows.map((r) => [r.entrantId, r.rank, r.tied === true])).toEqual([["x", 1, true], ["y", 1, true], ["z", 1, true], ["w", 4, false]]);
    const complete = buildTableView({ ...base, rows: lotsTie(), stageComplete: true });
    expect(complete.rows.map((r) => [r.entrantId, r.rank, r.tied === true])).toEqual([["x", 1, false], ["y", 2, false], ["z", 3, false], ["w", 4, false]]);
    // the popup still says what set the order
    expect(complete.rows.map((r) => r.tieBreakText !== null)).toEqual([true, true, true, false]);
    // a caller that does not say is a stage still being played (the old behaviour)
    expect(buildTableView({ ...base, rows: lotsTie() }).rows.map((r) => r.rank)).toEqual([1, 1, 1, 4]);
  });
});

describe("a row an organiser pinned prints her own rank", () => {
  it("x, y, z tied on ranks 1-3 and x pinned to 6th: y and z share =1, x reads 6", () => {
    const rows = [...lotsTie().slice(0, 3), row("d", { rank: 4, points: 0 }), row("e", { rank: 5, points: 0 }), row("f", { rank: 6, points: 0 })];
    const locked = applyRankLocks(rows, [{ entrantId: "x", rank: 6 }]);
    const x = locked.find((r) => r.entrantId === "x")!;
    // premise: the engine leaves the tie note on the moved row, which is what made her print "=1"
    expect([x.rank, x.tieUnbroken, x.tieBreak?.with]).toEqual([6, true, ["y", "z"]]);
    const places = jointPlaces(locked);
    expect([places.get("x"), places.get("y"), places.get("z")]).toEqual([undefined, 1, 1]);
    const v = buildTableView({ ...base, rows: locked });
    expect(v.rows.find((r) => r.entrantId === "x")!).toMatchObject({ rank: 6 });
    expect(v.rows.find((r) => r.entrantId === "x")!.tied).toBeUndefined();
    expect(v.rows.filter((r) => r.tied === true).map((r) => [r.entrantId, r.rank])).toEqual([["y", 1], ["z", 1]]);
  });
});

describe("the tie popup for a tie nothing split says the order was set, not that it was split", () => {
  const rows = lotsTie();
  it("a lots tie names the new sentence and keeps the 'drawn by lots' line; a tie a cascade step split keeps the old sentence", () => {
    const text = tieNoteText(rows[0]!, rows, msg, (id) => id.toUpperCase(), (iso) => (iso.startsWith("2026-12-10") ? "10 Dec 2026" : null))!;
    expect(text.split("\n")).toEqual([
      'table.tieNote.orderSet:{"with":"Y, Z","rule":"table.tieBreak.lots"}',
      'table.tieNote.drawnAt:{"date":"10 Dec 2026"}',
    ]);
    const split = row("s", { rank: 2, tieBreak: { key: "diff", with: ["x"] } });
    expect(tieNoteText(split, [row("x", { rank: 1 }), split], msg, (id) => id, () => null)).toMatch(/^table\.tieBreak:/);
  });

  it("the words, in each language, are the owner's (the new key exists in all four)", async () => {
    const dicts = {
      en: ["Tied with Y, Z — order set by drawing of lots", en],
      fr: ["Ex æquo avec Y, Z — ordre fixé par tirage au sort", (await import("@/dictionaries/fr/public.json")).default],
      es: ["Empatado con Y, Z — orden fijado por sorteo", (await import("@/dictionaries/es/public.json")).default],
      nl: ["Gelijk met Y, Z — volgorde bepaald door loting", (await import("@/dictionaries/nl/public.json")).default],
    } as const;
    for (const [, [expected, dict]] of Object.entries(dicts)) {
      expect(tieNoteText(rows[0]!, rows, (k, v) => t(dict as never, k, v), (id) => id.toUpperCase(), () => null)!.split("\n")[0]).toBe(expected);
    }
  });
});

describe("the 'Rank N' the qualification marker speaks is the place the row shows", () => {
  // single-sport: the 'Rank N' marker reads the standings table's own places, never a sport; the generic module's plain points table is the one rig.
  const GENERIC = builtinModules.find((m) => m.key === "generic")!;
  const CFG = { resultMode: "score", allowDraws: true, points: { w: 3, d: 1, l: 0 }, progressScore: false };
  const BOUNDS = divisionPointsBounds(GENERIC, CFG)!;
  let n = 0;
  const won = (round: number, winner: string, loser: string): QualFixture => ({
    id: `f${++n}`, stage_id: "S", pool_id: null, round_no: round, status: "decided", home_entrant_id: winner, away_entrant_id: loser,
    outcome: { kind: "win", winner, loser }, played: false,
  });
  const open = (a: string, b: string): QualFixture => ({ ...won(6, a, b), status: "scheduled", outcome: null });
  /** A league of four with the cut at 1; B and C are level and the lot put B 2nd, C 3rd. */
  const input = (finished: boolean): QualificationViewInput => {
    const r = (id: string, rank: number, w: number, tie: boolean): StandingsRow =>
      row(id, {
        rank, played: 5, won: w, lost: 5 - w, points: w * BOUNDS.winFloor, metrics: { for: w, against: 5 - w, diff: 2 * w - 5 },
        ...(tie ? { tieUnbroken: true, tieBreak: { key: "lots", with: [id === "B" ? "C" : "B"] } } : {}),
      });
    return {
      stage: { id: "S", kind: "league", finished, meta: { qualifyCount: 1, qualifyPerGroup: false, nextStageName: "Finals", swissRounds: null, pointsRule: null, hasRankOverrides: false, tablePointsRule: null } },
      poolId: null,
      rows: [r("A", 1, 5, false), r("B", 2, 2, true), r("C", 3, 2, true), r("D", 4, 1, false)],
      fixtures: [
        won(1, "A", "C"), won(1, "B", "D"), won(2, "A", "D"), won(2, "B", "C"), won(3, "A", "B"), won(3, "C", "D"),
        won(4, "A", "C"), won(4, "D", "B"), won(5, "A", "D"), won(5, "C", "B"), open("A", "B"), open("C", "D"),
      ],
      entrantStatuses: { A: "confirmed", B: "confirmed", C: "confirmed", D: "confirmed" },
      bounds: BOUNDS,
      awardAddsToLedger: divisionAwardAddsToLedger(GENERIC, CFG),
      cascade: [...defaultOrderOf(GENERIC)],
      entrantNames: { A: "Ada", B: "Bo", C: "Cy", D: "Di" },
      msg: (k: TKey, v?: Record<string, string | number>) => t(en, k, v),
      plural: (k: string, c: number, v?: Record<string, string | number>) => plural(en, k, c, "en", v),
    };
  };
  const rankSpoken = (label: string) => Number(/^Rank (\d+),/.exec(label)![1]);

  it("while the stage is played the tied row C shows =2 and the marker says Rank 2; complete, it shows 3 and says Rank 3", () => {
    const playing = buildQualificationView(input(false))!;
    expect(Object.keys(playing.rows), "anti-vacuity: every row has a marker").toHaveLength(4);
    expect(["A", "B", "C", "D"].map((id) => rankSpoken(playing.rows[id]!.ariaLabel))).toEqual([1, 2, 2, 4]);
    const done = buildQualificationView(input(true))!;
    expect(["A", "B", "C", "D"].map((id) => rankSpoken(done.rows[id]!.ariaLabel))).toEqual([1, 2, 3, 4]);
  });
});
