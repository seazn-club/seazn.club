// Owner's decision of 2026-12-16 on the standings slide: "=1" only while the stage is played, the real places 1, 2, 3 once it is
// complete; and a withdrawn Swiss player is drawn last, as the web table draws her (review of Tasks 17 and 18).
import { describe, expect, it } from "vitest";
import { builtinModules } from "@seazn/engine/sports";
import { buildPublicDivisionSlides, type Slide } from "@/server/slideshow-data";
import { unpinnedRulesDoc } from "@/server/engine-db/__tests__/helpers/table-rules-doc";

type Standings = Extract<Slide, { kind: "standings" }>;
const GENERIC = builtinModules.find((m) => m.key === "generic")!;

async function slide(kind: "league" | "swiss", status: string, rows: Record<string, unknown>[], entrantStatus: Record<string, string> = {}): Promise<[string, string][]> {
  const variant = Object.keys(GENERIC.variants)[0]!;
  const doc = unpinnedRulesDoc({ module: GENERIC, kind, divisionConfig: GENERIC.variants[variant] });
  const slides = await buildPublicDivisionSlides({
    division: { id: "d1", name: "Open", sport_key: GENERIC.key, module_version: GENERIC.version },
    stages: [{ id: "s1", kind, name: "Table", status, table_rules: doc }],
    pools: [],
    fixtures: [],
    standings: [{ stage_id: "s1", pool_id: null, rows: rows as never }],
    entrants: rows.map((r) => ({ id: String(r.entrantId), display_name: String(r.entrantId).toUpperCase(), status: entrantStatus[String(r.entrantId)] ?? "confirmed" })),
  });
  const standings = slides.filter((x): x is Standings => x.kind === "standings");
  expect(standings.length, "anti-vacuity: the standings slide was built").toBe(1);
  return standings[0]!.rows.map((r) => [r.rank, r.name]);
}
const r = (entrantId: string, over: Record<string, unknown>) => ({ entrantId, played: 1, won: 0, drawn: 0, lost: 0, points: 0, metrics: {}, ...over });

describe("the standings slide", () => {
  const lots = () => {
    const ids = ["x", "y", "z"];
    return [
      ...ids.map((id, i) => r(id, { rank: i + 1, points: 1, won: 1, tieUnbroken: true, tieBreak: { key: "lots", with: ids.filter((o) => o !== id) } })),
      r("w", { rank: 4, lost: 1 }),
    ];
  };

  it("a lots tie reads =1 on every slide row while the stage is active, and 1, 2, 3 once it is complete", async () => {
    expect(await slide("league", "active", lots())).toEqual([["=1", "X"], ["=1", "Y"], ["=1", "Z"], ["4", "W"]]);
    expect(await slide("league", "complete", lots())).toEqual([["1", "X"], ["2", "Y"], ["3", "Z"], ["4", "W"]]);
  });

  it("a withdrawn Swiss player is drawn last with the places behind her closed up; a league keeps the stored order", async () => {
    const field = () => [r("a", { rank: 1, points: 2, won: 2 }), r("w", { rank: 2, points: 1, won: 1, lost: 1 }), r("c", { rank: 3, points: 1, won: 1, lost: 1 }), r("d", { rank: 4, lost: 2 })];
    expect(await slide("swiss", "active", field(), { w: "withdrawn" })).toEqual([["1", "A"], ["2", "C"], ["3", "D"], ["4", "W"]]);
    expect(await slide("league", "active", field(), { w: "withdrawn" })).toEqual([["1", "A"], ["2", "W"], ["3", "C"], ["4", "D"]]);
  });
});
