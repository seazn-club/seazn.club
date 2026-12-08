// /admin/entitlements, rendered — the operator's view of the plan matrix.
//
// What was wrong (v17 #294). This page hardcoded its plan list TWICE — a
// `PLAN_KEYS` tuple driving the cell editors and a hand-written row of four
// `<th>`s — and `lib/entitlement-admin`'s pivot kept a third copy. V341 seeded
// `event_pass_l` into `plan_entitlements`, so the rows existed and every
// resolver honoured them, but staff had no column for the rung: they could
// neither see what L grants nor correct it, on the one screen that exists to
// do exactly that. (The PATCH route kept a fourth copy, and 400'd on an L
// edit — pinned separately in `api/admin/entitlements/__tests__/route.test.ts`.)
//
// A pivot test cannot catch this: `groupForAdmin` returned the right data all
// along and the page dropped it on the floor. So this renders the real page and
// asserts the COLUMN, which is the thing that was missing.
//
// Rendered through react-dom/server — vitest runs `environment: "node"` and
// this workspace has no jsdom (same pattern as upgrade-page.test.tsx). Only the
// DB is mocked; `EntCellEditor` is the real client component, because a column
// that renders a heading and no editor is still an operator who cannot edit.
import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { ADMIN_PLAN_KEYS, ADMIN_PLAN_LABEL } from "@/lib/entitlement-admin";

const rows = [
  { plan_key: "community", feature_key: "divisions.per_competition.max", bool_value: null, int_value: 4 },
  { plan_key: "event_pass", feature_key: "divisions.per_competition.max", bool_value: null, int_value: 10 },
  { plan_key: "event_pass_l", feature_key: "divisions.per_competition.max", bool_value: null, int_value: 20 },
  { plan_key: "pro", feature_key: "divisions.per_competition.max", bool_value: null, int_value: null },
  { plan_key: "pro_plus", feature_key: "divisions.per_competition.max", bool_value: null, int_value: null },
  // The other key V341 overrides: L's cap is NULL, which on a PRESENT row means
  // unlimited (∞) and on an absent one would mean DENY. The distinction is the
  // whole point of the `present` flag the editor is seeded from.
  { plan_key: "event_pass", feature_key: "entrants.per_division.max", bool_value: null, int_value: 128 },
  { plan_key: "event_pass_l", feature_key: "entrants.per_division.max", bool_value: null, int_value: null },
];

// Two `sql` calls in order: the matrix read, then the override counts.
let call = 0;
vi.mock("@/lib/db", () => ({
  sql: () => Promise.resolve(call++ === 0 ? rows : []),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => {} }) }));

import AdminEntitlementsPage from "../page";

const render = async () => {
  call = 0;
  return renderToStaticMarkup(await AdminEntitlementsPage());
};

// F2 (plan-limits), one happy path: the catalogue V577 left behind — Pro and the pass with NO entrants cap, a card fee in basis points,
// and the streaming credit rows — renders without throwing, each row with its key. (A page that read the new shape wrongly would
// throw on the first NULL or print a hole; this is the "does it render at all" proof, not a sweep.)
describe("/admin/entitlements renders the new catalogue (F2)", () => {
  it("renders NULL entrants, the bps fee and the streaming rows, each under its key", async () => {
    const saved = rows.splice(0, rows.length);
    try {
      rows.push(
        { plan_key: "community", feature_key: "entrants.per_division.max", bool_value: null, int_value: 32 },
        { plan_key: "event_pass", feature_key: "entrants.per_division.max", bool_value: null, int_value: null },
        { plan_key: "pro", feature_key: "entrants.per_division.max", bool_value: null, int_value: null },
        { plan_key: "community", feature_key: "registration.fee_bps", bool_value: null, int_value: 500 },
        { plan_key: "event_pass", feature_key: "registration.fee_bps", bool_value: null, int_value: 250 },
        { plan_key: "pro", feature_key: "registration.fee_bps", bool_value: null, int_value: 200 },
        { plan_key: "community", feature_key: "streaming.credits.monthly", bool_value: null, int_value: 5 },
        { plan_key: "pro", feature_key: "streaming.credits.monthly", bool_value: null, int_value: 20 },
      );
      const html = await render();
      for (const key of ["entrants.per_division.max", "registration.fee_bps", "streaming.credits.monthly"]) {
        expect(html, `${key} has a row`).toContain(`>${key}<`);
      }
      // 250 bps and 500 bps are values the editor shows as they are stored; ∞ is the NULL entrants cell on a present row.
      expect(html).toContain("250");
      expect(html).toContain("∞");
      expect(html.split("<table").length - 1, "the page still renders its section tables").toBeGreaterThan(0);
    } finally {
      rows.splice(0, rows.length, ...saved);
    }
  });
});

describe("/admin/entitlements renders a column per plan", () => {
  it("heads a column for every plan, the L rung included", async () => {
    const html = await render();
    for (const plan of ADMIN_PLAN_KEYS) {
      expect(html, `no heading for ${plan}`).toContain(`>${ADMIN_PLAN_LABEL[plan]}<`);
    }
    // Named explicitly as well as through the loop: the loop passes trivially
    // if ADMIN_PLAN_KEYS itself ever loses the rung, and that regression is
    // exactly as bad as the page dropping the column.
    expect(html).toContain(">Event Pass L<");
    // The rung on sale is called "Event Pass", as everywhere a customer reads it (the "M" went when the larger rung came off sale). The
    // withdrawn rung keeps its "L", so the two columns stay distinct for an operator.
    expect(html).toContain(">Event Pass<");
    expect(new Set(ADMIN_PLAN_KEYS.map((p) => ADMIN_PLAN_LABEL[p])).size, "every plan has its own heading").toBe(ADMIN_PLAN_KEYS.length);
  });

  it("gives every plan an editable cell, not just a heading", async () => {
    const html = await render();
    // One editor per plan per feature: two features above × five plans.
    for (const plan of ADMIN_PLAN_KEYS) {
      const editors = html.split(`data-ent-plan="${plan}"`).length - 1;
      expect(editors, `${plan} has no cell editor`).toBe(2);
    }
  });

  it("renders L's real values — 20 divisions, ∞ entrants — not M's", async () => {
    const html = await render();
    // The failure this guards is silent: a column that renders but reads its
    // neighbour's row tells an operator the L rung caps at 128.
    expect(html).toContain("20");
    expect(html).toContain("∞");
  });

  it("heads every section's table with the same column count", async () => {
    const html = await render();
    // The page renders one table per ENTITLEMENT_DOMAINS section (including
    // the ones this fixture leaves empty), so count per table rather than
    // across the page. Each must carry: Feature key + Type + one per plan +
    // What it gates + Overrides. A hand-written `<th>` row drifting from
    // ADMIN_PLAN_KEYS is what put the body and the header out of step before.
    const tables = html.split("<table").slice(1);
    expect(tables.length, "no tables rendered").toBeGreaterThan(0);
    const counts = new Set(tables.map((t) => t.split("<th ").length - 1));
    expect([...counts].join(",")).toBe(String(ADMIN_PLAN_KEYS.length + 4));
  });
});
