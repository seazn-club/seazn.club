// W7b T7 (RB7-D27; S9): a ladder on the surfaces that used to read it as a league - its matches are challenges, not rounds, and its table is
// places and names alone, in the export, the public tables and the share picture. Beside each, a league keeps what it printed.
// Single sport (generic): the ladder lives in the stage.
import { describe, expect, it } from "vitest";
import type { StandingsRow } from "@seazn/engine/competition";
import { getDictionary, t } from "@/lib/i18n";
import { msgFor } from "@/lib/messages-i18n";
import { standingsCardModel } from "@/server/og/model";
import { resolveLatestModule } from "@/server/engine-db";
import { standingsTableSections } from "@/server/usecases/exports-standings";
import { publicRoundNamer } from "../feeder-slot-label";
import { tableColumns, tableLayoutFor } from "../standings-view";

const NAMES: Record<string, string> = { a: "Zed", b: "Mia" };
/** What a ladder stores: the rungs as places, every count 0. */
const ROWS = Object.keys(NAMES).map((entrantId, i) => ({ entrantId, rank: i + 1, played: 0, won: 0, drawn: 0, lost: 0, points: 0, metrics: {} })) as unknown as StandingsRow[];

describe("RB7-D27: a ladder's matches are challenges", () => {
  const namer = async (kind: string) =>
    publicRoundNamer({
      ui: (k, v) => msgFor("en", k as never, v),
      dict: await getDictionary("en", "public"),
      fixtures: [1, 2].map((n) => ({ id: `f${n}`, stage_id: "s", round_no: n, seq_in_round: 1 })),
      stageKind: () => kind,
    });

  it("each is a Challenge, and the schedule groups them under Challenges", async () => {
    const ladder = await namer("ladder");
    expect([1, 2].map((n) => ladder.roundLabel(`f${n}`))).toEqual(["Challenge", "Challenge"]);
    expect([1, 2].map((n) => ladder.roundHeading({ id: `f${n}`, stage_id: "s", round_no: n }))).toEqual(["Challenges", "Challenges"]);
  });

  it("a league keeps its rounds", async () => {
    const league = await namer("league");
    expect([1, 2].map((n) => [league.roundLabel(`f${n}`), league.roundHeading({ id: `f${n}`, stage_id: "s", round_no: n })])).toEqual([["Round 1", "Round 1"], ["Round 2", "Round 2"]]);
  });
});

describe("S9: a ladder's standings are places and names", () => {
  const columnsOf = (kind: string) => tableColumns([], [], ROWS, tableLayoutFor(null, kind)).map((c) => c.key);
  const share = (stageKind: string) =>
    standingsCardModel({ orgName: "Club", competitionName: "Night", divisionName: "Open", logo: null, branding: [], youth: false, entrantKind: "individual", names: NAMES, rules: null, stageKind, rows: ROWS.map((r) => ({ rank: r.rank!, entrantId: r.entrantId, played: r.played, points: r.points })) });

  it("in the export: the place and the name, with no played 0 and no points 0", async () => {
    const dict = await getDictionary("en", "public");
    const exported = (stageKind: string) =>
      standingsTableSections({
        title: "Club ladder",
        common: { printedAt: "2026-12-25T09:00:00.000Z" },
        rows: ROWS,
        metricSpecs: resolveLatestModule("generic").metrics,
        cascade: [],
        layout: tableLayoutFor(null, stageKind),
        stageKind,
        nameOf: (id) => NAMES[id]!,
        entrantKinds: { a: "individual", b: "individual" },
        msg: (k, v) => t(dict, k, v),
      }).map((s) => [s.table!.columns, ...s.table!.rows]);
    expect(exported("ladder")).toEqual([[["#", "Player"], [1, "Zed"], [2, "Mia"]]]);
    expect(exported("league")[0]![0]).toEqual(["#", "Player", "P", "W", "L", "Pts"]);
  });

  it("in the public tables and in the share picture", () => {
    expect(columnsOf("ladder")).toEqual([]);
    expect(columnsOf("league")).toEqual(["played", "won", "lost", "points"]);
    expect(share("ladder").rows).toEqual([
      { rank: "1", name: "Zed", played: null, points: null, leader: true },
      { rank: "2", name: "Mia", played: null, points: null, leader: false },
    ]);
    expect(share("league").rows[0]).toMatchObject({ played: 0, points: "0" });
  });
});
