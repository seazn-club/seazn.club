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

  it("drops a single-figure row whose cell is missing, NULL, zero, fractional or negative, and only that row", () => {
    // Each bad value is applied to ONE feature at a time; the other rows must survive it (so the drop is per row, not wholesale). The two
    // rows that quote a single figure have nothing left to say without it; the divisions/entrants row is its own describe below.
    const bad = [undefined, null, 0, 2.5, -3] as const;
    const FEATURE_TO_ROW: [string, "f1" | "f3"][] = [
      ["competitions.max_active", "f1"],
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
    expect(checked, "anti-vacuity: two features x five bad values").toBe(10);
  });

  describe("the divisions / entrants row (F2-2: one meaning per state, drop only the figure that cannot be read)", () => {
    const div = (c: ReturnType<typeof cell> | undefined): Record<string, Cells> => ({
      "divisions.per_competition.max": c ? { community: c } : {},
    });
    const ent = (c: ReturnType<typeof cell> | undefined): Record<string, Cells> => ({
      "entrants.per_division.max": c ? { community: c } : {},
    });

    it("says the format's maximum for a stored NULL entrants cap, and keeps the divisions figure", () => {
      expect(communityPlanRows(matrix(ent(cell(null)))).f2).toEqual({ key: "billing.community.f2.formatMax", vars: { divisions: 6 } });
    });

    it("reads a MISSING or unreadable entrants cell as a dash, apart from NULL, and keeps the divisions figure", () => {
      for (const c of [undefined, cell(0), cell(2.5), cell(-3)]) {
        expect(communityPlanRows(matrix(ent(c))).f2, JSON.stringify(c)).toEqual({ key: "billing.community.f2", vars: { divisions: 6, entrants: "—" } });
      }
      expect(communityPlanRows(matrix(ent(undefined))).f2).not.toEqual(communityPlanRows(matrix(ent(cell(null)))).f2);
    });

    it("reads a MISSING or unreadable divisions cell as a dash and keeps the entrants figure (a NULL one still reads as the format's maximum)", () => {
      for (const c of [undefined, cell(0), cell(-1), cell(2.5)]) {
        expect(communityPlanRows(matrix(div(c))).f2, JSON.stringify(c)).toEqual({ key: "billing.community.f2", vars: { divisions: "—", entrants: 48 } });
        expect(communityPlanRows(matrix({ ...div(c), ...ent(cell(null)) })).f2, JSON.stringify(c)).toEqual({ key: "billing.community.f2.formatMax", vars: { divisions: "—" } });
      }
    });

    it("drops the row for a stored NULL divisions cap, which the sentence cannot say (never a dash: NULL is not a missing row)", () => {
      expect(communityPlanRows(matrix(div(cell(null)))).f2).toBeNull();
      expect(communityPlanRows(matrix(div(undefined))).f2, "the missing row, by contrast, keeps the row").not.toBeNull();
    });

    it("drops the row only when neither figure can be read", () => {
      expect(communityPlanRows(matrix({ ...div(undefined), ...ent(undefined) })).f2).toBeNull();
      expect(communityPlanRows(matrix({ ...div(cell(0)), ...ent(cell(0)) })).f2).toBeNull();
    });
  });

  it("builds nothing from an empty matrix", () => {
    expect(communityPlanRows({})).toEqual({ f1: null, f2: null, f3: null });
  });
});

describe("proPlanRows", () => {
  it("says unlimited competitions only for a stored NULL, with the live divisions cap", () => {
    expect(proPlanRows(matrix()).f1).toEqual({ key: "billing.pro.f1", vars: { divisions: 33 } });
  });

  it("keeps the divisions figure when competitions are capped, and drops only the unlimited claim (F2-2)", () => {
    expect(proPlanRows(matrix({ "competitions.max_active": { pro: cell(50) } })).f1).toEqual({
      key: "billing.pro.f1.capped",
      vars: { competitions: 50, divisions: 33 },
    });
  });

  it("reads a missing or unreadable competitions row as a dash, never as unlimited, and keeps the divisions figure", () => {
    for (const comp of [{}, { pro: cell(0) }, { pro: cell(-2) }] as Cells[]) {
      const row = proPlanRows(matrix({ "competitions.max_active": comp })).f1;
      expect(row, JSON.stringify(comp)).toEqual({ key: "billing.pro.f1.capped", vars: { competitions: "—", divisions: 33 } });
    }
  });

  it("reads an unreadable divisions row as a dash and keeps the competitions claim it can still make", () => {
    for (const d of [{}, { pro: cell(0) }] as Cells[]) {
      expect(proPlanRows(matrix({ "divisions.per_competition.max": d })).f1, JSON.stringify(d)).toEqual({ key: "billing.pro.f1", vars: { divisions: "—" } });
      expect(proPlanRows(matrix({ "divisions.per_competition.max": d, "competitions.max_active": { pro: cell(50) } })).f1, JSON.stringify(d)).toEqual({
        key: "billing.pro.f1.capped",
        vars: { competitions: 50, divisions: "—" },
      });
    }
    // A stored NULL divisions cap is a different fact (unlimited) that the sentence cannot say, so the row goes rather than print a dash.
    expect(proPlanRows(matrix({ "divisions.per_competition.max": { pro: cell(null) } })).f1).toBeNull();
    // Neither figure readable: nothing left to say, the row goes.
    expect(proPlanRows(matrix({ "divisions.per_competition.max": {}, "competitions.max_active": {} })).f1).toBeNull();
  });

  it("quotes a finite entrants cap, and says the format's maximum for a stored NULL (never unlimited, never a number)", () => {
    expect(proPlanRows(matrix()).f2).toEqual({ key: "billing.pro.f2", vars: { entrants: 777 } });
    expect(proPlanRows(matrix({ "entrants.per_division.max": { pro: cell(null) } })).f2).toEqual({ key: "billing.pro.f2.formatMax", vars: {} });
  });

  it("reads a MISSING, zero or fractional entrants cell as a dash, apart from the stored NULL (a missing row is unreadable, not NULL)", () => {
    let checked = 0;
    for (const e of [{}, { pro: cell(0) }, { pro: cell(1.5) }, { pro: cell(-1) }] as Cells[]) {
      const row = proPlanRows(matrix({ "entrants.per_division.max": e })).f2;
      expect(row, JSON.stringify(e)).toEqual({ key: "billing.pro.f2", vars: { entrants: "—" } });
      expect(row, "never the stored-NULL sentence").not.toEqual(proPlanRows(matrix({ "entrants.per_division.max": { pro: cell(null) } })).f2);
      checked += 1;
    }
    expect(checked, "anti-vacuity: four unreadable shapes").toBe(4);
  });

  it("builds nothing from an empty matrix except the entrants dash (the one figure with a three-way reading)", () => {
    expect(proPlanRows({})).toEqual({ f1: null, f2: { key: "billing.pro.f2", vars: { entrants: "—" } } });
  });
});
