// The billing panel's figure rows (F2 of plan-limits): each is a dictionary key plus the figures its placeholders take, built from
// `plan_entitlements` and DROPPED (null) when the cells are not the shape its sentence describes. The expected rows are worked by hand
// from the fixture's cells, which are NOT today's catalogue, so a row that kept a typed figure cannot agree by luck. Pure: no DB.
import { describe, expect, it } from "vitest";
import { communityPlanRows, proPlanRows } from "../billing-plan-rows";
import type { MatrixData } from "../pricing-matrix";

const cell = (int: number | null) => ({ bool_value: null, int_value: int });
type Cells = Record<string, ReturnType<typeof cell>>;

const matrix = (over: Record<string, Cells> = {}): MatrixData => ({
  "competitions.max_active": { community: cell(7), pro: cell(null) },
  "divisions.per_competition.max": { community: cell(6), pro: cell(33) },
  "entrants.per_division.max": { community: cell(48), pro: cell(777) },
  "dashboard.public.max": { community: cell(9), pro: cell(null) },
  ...over,
} as MatrixData);

describe("communityPlanRows", () => {
  it("builds each row from its own cells", () => {
    expect(communityPlanRows(matrix())).toEqual({
      f1: { key: "billing.community.f1", vars: { competitions: 7 } },
      f2: { key: "billing.community.f2", vars: { divisions: 6, entrants: 48 } },
      f3: { key: "billing.community.f3", vars: { dashboards: 9 } },
    });
  });

  it("follows the cells: a different catalogue gives different figures", () => {
    const rows = communityPlanRows(
      matrix({
        "competitions.max_active": { community: cell(1) },
        "divisions.per_competition.max": { community: cell(2) },
        "entrants.per_division.max": { community: cell(3) },
        "dashboard.public.max": { community: cell(4) },
      }),
    );
    expect(rows.f1!.vars).toEqual({ competitions: 1 });
    expect(rows.f2!.vars).toEqual({ divisions: 2, entrants: 3 });
    expect(rows.f3!.vars).toEqual({ dashboards: 4 });
  });

  it("drops a row whose cell is missing, NULL, zero, fractional or negative, and only that row", () => {
    // Each bad value is applied to ONE feature at a time; the other two rows must survive it (so the drop is per row, not wholesale).
    const bad = [undefined, null, 0, 2.5, -3] as const;
    const FEATURE_TO_ROW: [string, "f1" | "f2" | "f3"][] = [
      ["competitions.max_active", "f1"],
      ["divisions.per_competition.max", "f2"],
      ["entrants.per_division.max", "f2"],
      ["dashboard.public.max", "f3"],
    ];
    let checked = 0;
    for (const [feature, row] of FEATURE_TO_ROW) {
      for (const value of bad) {
        const m = matrix();
        m[feature] = value === undefined ? {} : { community: cell(value as number | null) };
        const rows = communityPlanRows(m);
        expect(rows[row], `${feature}=${String(value)} drops ${row}`).toBeNull();
        for (const other of ["f1", "f2", "f3"] as const) if (other !== row) expect(rows[other], `${other} survives ${feature}=${String(value)}`).not.toBeNull();
        checked += 1;
      }
    }
    expect(checked, "anti-vacuity: four features x five bad values").toBe(20);
  });

  it("builds nothing from an empty matrix", () => {
    expect(communityPlanRows({})).toEqual({ f1: null, f2: null, f3: null });
  });
});

describe("proPlanRows", () => {
  it("says unlimited competitions only for a stored NULL, with the live divisions cap", () => {
    expect(proPlanRows(matrix()).f1).toEqual({ key: "billing.pro.f1", vars: { divisions: 33 } });
  });

  it("drops the unlimited sentence for a capped, missing or unreadable competitions row", () => {
    for (const comp of [{ pro: cell(50) }, {}, { pro: cell(0) }] as Cells[]) {
      expect(proPlanRows(matrix({ "competitions.max_active": comp })).f1, JSON.stringify(comp)).toBeNull();
    }
    // …and for an unreadable divisions row, which the sentence also quotes.
    for (const div of [{}, { pro: cell(null) }, { pro: cell(0) }] as Cells[]) {
      expect(proPlanRows(matrix({ "divisions.per_competition.max": div })).f1, JSON.stringify(div)).toBeNull();
    }
  });

  it("quotes a finite entrants cap, and says the format's maximum for a stored NULL (never unlimited, never a number)", () => {
    expect(proPlanRows(matrix()).f2).toEqual({ key: "billing.pro.f2", vars: { entrants: 777 } });
    expect(proPlanRows(matrix({ "entrants.per_division.max": { pro: cell(null) } })).f2).toEqual({ key: "billing.pro.f2.formatMax", vars: {} });
  });

  it("drops the entrants row for a missing, zero or fractional cell (a missing row is unreadable, not NULL)", () => {
    for (const ent of [{}, { pro: cell(0) }, { pro: cell(1.5) }, { pro: cell(-1) }] as Cells[]) {
      expect(proPlanRows(matrix({ "entrants.per_division.max": ent })).f2, JSON.stringify(ent)).toBeNull();
    }
  });

  it("builds nothing from an empty matrix", () => {
    expect(proPlanRows({})).toEqual({ f1: null, f2: null });
  });
});
