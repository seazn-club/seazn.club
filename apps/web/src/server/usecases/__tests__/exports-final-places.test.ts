// Owner's decision of 2026-12-16 on the printed standings (CSV, PDF, print): "1 (shared)" only while the stage is being played; once it
// is complete the sheet reads the real places 1, 2, 3. And a withdrawn Swiss player is printed last, as the table draws her.
import { describe, expect, it } from "vitest";
import type { StandingsRow, TableLayout } from "@seazn/engine/competition";
import { builtinModules } from "@seazn/engine/sports";
import en from "@/dictionaries/en/public.json";
import type { Dict } from "@/lib/i18n-constants";
import { t } from "@/lib/i18n-runtime";
import { standingsTableSections, type StandingsExportInput } from "../exports-standings";

const LAYOUT: TableLayout = { apart: [], unit: "whole", ballsPerOver: 6 };
const row = (entrantId: string, over: Partial<StandingsRow>): StandingsRow => ({ entrantId, played: 1, won: 0, drawn: 0, lost: 0, points: 0, metrics: {}, ...over });
const print = (rows: StandingsRow[], over: Partial<StandingsExportInput> = {}) => {
  const sections = standingsTableSections({
    title: "T",
    common: {} as never,
    rows,
    metricSpecs: builtinModules[0]!.metrics as never,
    cascade: ["points"],
    layout: LAYOUT,
    nameOf: (id) => id.toUpperCase(),
    msg: (k, v) => t(en as Dict, k, v),
    ...over,
  });
  const printed = sections.flatMap((s) => s.table?.rows ?? []);
  expect(printed.length, "anti-vacuity: rows were printed").toBe(rows.length);
  return printed.map((r) => [r[0], r[1]]);
};

describe("a printed standings sheet", () => {
  const lots = () => {
    const ids = ["x", "y", "z"];
    return [
      ...ids.map((id, i) => row(id, { rank: i + 1, points: 1, won: 1, tieUnbroken: true, tieBreak: { key: "lots", with: ids.filter((o) => o !== id) } })),
      row("w", { rank: 4, lost: 1 }),
    ];
  };

  it("a lots tie prints '1 (shared)' while the stage is played and 1, 2, 3 once it is complete", () => {
    expect(print(lots(), { stageComplete: false })).toEqual([["1 (shared)", "X"], ["1 (shared)", "Y"], ["1 (shared)", "Z"], [4, "W"]]);
    expect(print(lots(), { stageComplete: true })).toEqual([[1, "X"], [2, "Y"], [3, "Z"], [4, "W"]]);
  });

  it("a withdrawn Swiss player is printed last, the places behind her closed up; a league keeps the stored order", () => {
    const field = () => [
      row("a", { rank: 1, points: 2, won: 2 }),
      row("w", { rank: 2, points: 1, won: 1, lost: 1 }),
      row("c", { rank: 3, points: 1, won: 1, lost: 1 }),
      row("d", { rank: 4, lost: 2 }),
    ];
    const statuses = { w: "withdrawn" };
    expect(print(field(), { stageKind: "swiss", entrantStatuses: statuses })).toEqual([[1, "A"], [2, "C"], [3, "D"], [4, "W"]]);
    expect(print(field(), { stageKind: "league", entrantStatuses: statuses })).toEqual([[1, "A"], [2, "W"], [3, "C"], [4, "D"]]);
  });
});
