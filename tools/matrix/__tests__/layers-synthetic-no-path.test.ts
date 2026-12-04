// RB7-R8 left NO real cell with no organiser path (the ten pair-format cells are refused now), so layers.ts's two
// noOrganiserPathCell branches (planL1Grid, planL2) are reached by no committed cell. This file keeps them tested: a SYNTHETIC
// no-path cell is injected through the catalogue seam and both planners must mark it 🚫 (never driven, never ░), counted.
import { describe, expect, it, vi } from "vitest";
import { routeTo } from "../lib/routing.ts";

const SYNTH = vi.hoisted(() => ({ cell: "" }));
vi.mock("../lib/catalogue.ts", async (importOriginal) => {
  const orig = await importOriginal<typeof import("../lib/catalogue.ts")>();
  return { ...orig, noOrganiserPathCell: (row: string, sport: string) => (`${row}|${sport}` === SYNTH.cell ? synthRoute() : null) };
});
function synthRoute() { return routeTo("W7", "synthetic: no organiser path (test seam)"); }

import { ALL_CELLS, layerCaseId, planL1Grid, planL2 } from "../lib/layers.ts";
import { loadL2Pairs } from "../lib/pairs.ts";
import { offlineBuilderDefault } from "../lib/variants.ts";
import { isRefusedCell } from "./refused-cells.ts";
import { TEMPLATE_ROW_KEYS } from "../lib/catalogue.ts";

const pairs = loadL2Pairs();
const run0 = pairs.runs.find((r) => (TEMPLATE_ROW_KEYS as readonly string[]).includes(r.row) && !isRefusedCell(`${r.row}|${r.sport}`))!;

describe("layers.ts noOrganiserPathCell branches, reached through a synthetic cell (RB7-R8 left no real one)", () => {
  it("L1: the synthetic cell is 🚫 with the route's wave and reason under the driven case's own id; every other cell is untouched", () => {
    SYNTH.cell = `${run0.row}|${run0.sport}`;
    const cases = planL1Grid(offlineBuilderDefault);
    const hit = cases.filter((c) => c.noPath !== null && c.spec === null && c.noPath.reason.startsWith("synthetic"));
    expect(hit.length).toBe(1);
    expect(hit[0]!.noPath!.wave).toBe("W7");
    expect(layerCaseId(hit[0]!)).toBe(`${run0.row}|${run0.sport}|${offlineBuilderDefault(run0.sport)}|LIFECYCLE@1280`);
    SYNTH.cell = "";
    const base = planL1Grid(offlineBuilderDefault);
    expect(cases.length).toBe(base.length);
    expect(base.filter((c) => c.noPath?.reason.startsWith("synthetic"))).toEqual([]);
  });
  it("L2: every run on the synthetic cell is 🚫 (spec null, notRun null), counted; runs elsewhere are not", () => {
    SYNTH.cell = `${run0.row}|${run0.sport}`;
    const onCell = pairs.runs.filter((r) => `${r.row}|${r.sport}` === SYNTH.cell);
    expect(onCell.length).toBeGreaterThan(0);
    const cases = planL2(pairs, ALL_CELLS);
    const hit = cases.filter((c) => c.noPath?.reason.startsWith("synthetic"));
    expect(hit.length).toBe(onCell.length);
    for (const c of hit) { expect(c.spec).toBeNull(); expect(c.notRun).toBeNull(); expect(c.noPath!.wave).toBe("W7"); }
    SYNTH.cell = "";
  });
});
