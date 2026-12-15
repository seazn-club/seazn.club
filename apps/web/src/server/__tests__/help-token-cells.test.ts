// Every `{{plan:<feature>:<plan>}}` token the help content uses must have an INTEGER cell in the plan table, read the way the
// help page reads it (loadPricingMatrix, the same loader the pricing page uses). resolveHelpTokens THROWS for a missing or
// non-integer cell, so a token with no cell is an error page for a reader the first time the article is requested. The page is
// rendered on demand, never at build, so `next build` would not catch it; this test is what does.
//
// DB-backed: it runs where plan_entitlements exists (smoke-db in CI; a fresh `seazn-env` database locally). It lives under
// src/server so the smoke-db globs (`src/server src/lib`) pick it up with no ci.yml change.
// Sport: not applicable (plan table, not a sport rule).
import { afterAll, describe, expect, it } from "vitest";
import { sql } from "@/lib/db";
import type { MatrixData } from "@/lib/pricing-matrix";
import { loadPricingMatrix } from "@/lib/pricing-matrix-server";
import { SELLABLE_IDS, type SellableId } from "@/lib/on-sale";
import { allHelpArticles, renderHelpArticle } from "@/server/help-content";
import { helpTokensIn, resolveHelpTokens } from "@/server/help-tokens";

const HAS_DB = !!process.env.DATABASE_URL;

afterAll(async () => {
  if (!HAS_DB) return;
  const globalForDb = globalThis as { _sql?: { end(): Promise<void> } };
  const client = globalForDb._sql;
  globalForDb._sql = undefined;
  await client?.end();
});

/**
 * The features whose NULL cell a help token may print (as a phrase, not a figure): a cap the plan does not set itself. Written out
 * here from the brief (plan-limits F4), not read from the resolver's own table. Every other NULL is a fault.
 */
const NULL_CAP_FEATURES = ["entrants.per_division.max"];
const NULL_CAP_PHRASE = "the format's maximum";

/** Faults for a list of tokens against a matrix: every token needs an integer cell, or a NULL cap on a feature that may be one. */
function tokenCellFaults(tokens: { token: string; feature: string; plan: string }[], matrix: MatrixData): string[] {
  const faults: string[] = [];
  for (const { token, feature, plan } of tokens) {
    const cell = matrix[feature]?.[plan];
    if (!cell) faults.push(`${token}: no plan_entitlements row for '${feature}' on '${plan}'`);
    else if (Number.isInteger(cell.int_value)) continue;
    else if (cell.int_value === null && (cell.bool_value ?? null) === null && NULL_CAP_FEATURES.includes(feature)) continue;
    else faults.push(`${token}: '${feature}' on '${plan}' is not an integer (${String(cell.int_value)})`);
  }
  return faults;
}

describe("the token checker itself (no database)", () => {
  const matrix: MatrixData = {
    "registration.fee_bps": { community: { int_value: 500, bool_value: null }, pro: { int_value: null, bool_value: null } },
    "branding.custom_colour": { pro: { int_value: null, bool_value: true } },
  };
  const t = (feature: string, plan: string) => ({ token: `{{plan:${feature}:${plan}}}`, feature, plan });

  it("passes an integer cell and flags a missing plan, a missing feature, a null cell and a boolean cell", () => {
    expect(tokenCellFaults([t("registration.fee_bps", "community")], matrix)).toEqual([]);
    // A NULL cap on the listed feature is no fault; a NULL on any other feature, and a boolean on the listed one, still are.
    const caps: MatrixData = {
      "entrants.per_division.max": { pro: { int_value: null, bool_value: null }, flagged: { int_value: null, bool_value: true } },
      "divisions.per_competition.max": { pro: { int_value: null, bool_value: null } },
    };
    expect(tokenCellFaults([t("entrants.per_division.max", "pro")], caps)).toEqual([]);
    expect(tokenCellFaults([t("divisions.per_competition.max", "pro"), t("entrants.per_division.max", "flagged")], caps)).toHaveLength(2);
    const faults = tokenCellFaults(
      [
        t("registration.fee_bps", "event_pass_l"),
        t("no.such.feature", "pro"),
        t("registration.fee_bps", "pro"),
        t("branding.custom_colour", "pro"),
      ],
      matrix,
    );
    expect(faults).toHaveLength(4);
  });

  it("an article with no token yields an empty list, not an error", () => {
    expect(helpTokensIn("Plain text, {{ not one }}, 5% typed.")).toEqual([]);
  });
});

describe.skipIf(!HAS_DB)("every plan token in the help content has an integer cell (DB-backed)", () => {
  it("reads one integer per token from loadPricingMatrix, and the same integer straight from plan_entitlements", async () => {
    const matrix = await loadPricingMatrix();
    // The loader fails soft to {} when the table is empty; an empty matrix would make every check below vacuous.
    expect(Object.keys(matrix).length, "anti-vacuity: the plan table has rows").toBeGreaterThan(0);

    const articles = allHelpArticles();
    const tokens = [...articles.values()].flatMap((a) => helpTokensIn(a.markdown).map((x) => ({ ...x, slug: a.slug })));
    const distinct = new Map(tokens.map((x) => [x.token, x]));
    const slugs = new Set(tokens.map((x) => x.slug));
    console.log(
      `help-token-cells: articles scanned=${articles.size}, with tokens=${slugs.size}, tokens=${tokens.length}, distinct=${distinct.size}`,
    );
    expect(articles.size, "anti-vacuity: articles scanned").toBeGreaterThan(0);
    // Registration's fee table is the first token user; zero tokens means the sweep lost it (or the content did).
    expect(tokens.length, "anti-vacuity: no help article uses a plan token").toBeGreaterThan(0);

    expect(tokenCellFaults([...distinct.values()], matrix)).toEqual([]);

    // The second authority: the same integer, asked of plan_entitlements directly.
    for (const { token, feature, plan } of distinct.values()) {
      const rows = await sql<{ int_value: number | null }[]>`
        select int_value from plan_entitlements where feature_key = ${feature} and plan_key = ${plan}`;
      expect(rows.length, `${token}: exactly one plan_entitlements row`).toBe(1);
      // The fee cell is stored in basis points and printed as a percent (bps / 100, worked here, not through `feeNumber`);
      // every other cell prints as written.
      const stored = rows[0]!.int_value;
      // A NULL entrants cap prints as the phrase (the cell is read from the table here, the phrase is the brief's).
      if (stored === null) {
        expect(NULL_CAP_FEATURES, `${token}: a NULL cell on a feature that may not be one`).toContain(feature);
        expect(resolveHelpTokens(token, matrix), token).toBe(NULL_CAP_PHRASE);
        continue;
      }
      expect(resolveHelpTokens(token, matrix), token).toBe(feature === "registration.fee_bps" ? String(stored / 100) : String(stored));
    }
  });

  it("no entrants cap is NULL on the live table (16, 64 and 128 since 2026-12-13), so every page prints a number; the phrase branch is driven through a fixture cell", async () => {
    const matrix = await loadPricingMatrix();
    const tokens = [...allHelpArticles().values()].flatMap((a) => helpTokensIn(a.markdown));
    const entrants = tokens.filter(({ feature }) => NULL_CAP_FEATURES.includes(feature));
    // Pro and the Event Pass held no entrants figure until D8, and the pages quote both: zero tokens means the sweep lost them.
    expect(entrants.length, "anti-vacuity: the pages quote the entrants cap").toBeGreaterThan(0);
    expect(new Set(entrants.map((t) => t.plan)), "the pages quote Community, Pro and the pass").toEqual(new Set(["community", "pro", "event_pass"]));
    for (const { token, feature, plan } of entrants) {
      const live = matrix[feature]?.[plan]?.int_value;
      expect(typeof live, `${token}: a number on the live table, never NULL`).toBe("number");
      expect(resolveHelpTokens(token, matrix), token).toBe(String(live));
    }
    // The NULL branch still exists for a cell nobody set: a fixture cell, not the live table, proves it prints the phrase.
    const nulled = { ...matrix, "entrants.per_division.max": { ...matrix["entrants.per_division.max"], pro: { int_value: null, bool_value: null } } };
    expect(resolveHelpTokens("{{plan:entrants.per_division.max:pro}}", nulled)).toBe(NULL_CAP_PHRASE);
  });

  it("every article that carries a token renders through resolveHelpTokens without throwing", async () => {
    const matrix = await loadPricingMatrix();
    let rendered = 0;
    for (const a of allHelpArticles().values()) {
      if (helpTokensIn(a.markdown).length === 0) continue;
      expect(() => resolveHelpTokens(a.markdown, matrix), a.slug).not.toThrow();
      rendered++;
    }
    expect(rendered, "anti-vacuity: at least one article carries a token").toBeGreaterThan(0);
  });

  describe("every help page renders in every switch state, and a switched-off offer is gone from the page itself", () => {
    const registry = (on: boolean, ...except: SellableId[]): Record<SellableId, boolean> =>
      Object.fromEntries(SELLABLE_IDS.map((id) => [id, except.includes(id) ? !on : on])) as Record<SellableId, boolean>;

    for (const on of [true, false]) {
      it(`all ${on ? "on" : "off"}: every article renders to HTML with no token left standing`, async () => {
        const matrix = await loadPricingMatrix();
        let rendered = 0;
        for (const a of allHelpArticles().values()) {
          const { html } = await renderHelpArticle(a, async () => matrix, { registry: registry(on) });
          // Any token this layer owns left standing would print as text. (A literal `{{reference}}` the offline-payment page documents
          // as inline code is not one of them: help-no-typed-plan-figures.test.ts allows exactly that.)
          expect(html, `${a.slug} (${on ? "on" : "off"} sale)`).not.toMatch(/\{\{\s*(?:plan|online|price|stream|pass|[#/])/i);
          rendered++;
        }
        expect(rendered, "anti-vacuity: articles rendered").toBe(allHelpArticles().size);
        expect(rendered).toBeGreaterThan(0);
      });
    }

    it("the Event Pass offer: shown on sale, hidden off sale, on the rendered pages (the seam through the real renderer)", async () => {
      const matrix = await loadPricingMatrix();
      // ONLY the pass's switch moves, everything else stays on: a block gated on any other id would still show and fail the hide.
      const html = async (slug: string, on: boolean) =>
        (await renderHelpArticle(allHelpArticles().get(slug)!, async () => matrix, { registry: registry(true, ...(on ? [] : (["event_pass"] as SellableId[]))) })).html;
      // The text each block carries is the page's own wording (a how-to-buy heading, the price sentence, the list of buy places).
      const OFFERS: [slug: string, needle: string][] = [
        ["billing/buy-an-event-pass", "Buy it"],
        ["billing/event-pass", "button, with the price"],
        ["billing/event-pass", "you pay in your billing currency"],
      ];
      for (const [slug, needle] of OFFERS) {
        expect(await html(slug, true), `${slug} on sale shows '${needle}'`).toContain(needle);
        expect(await html(slug, false), `${slug} off sale hides '${needle}'`).not.toContain(needle);
      }
      // A held pass is still explained with the switch off: the page that says what a pass changes keeps its table.
      expect(await html("billing/event-pass", false)).toContain("What changes for the competition");
    });
  });

  it("a token for a plan with no cell would be caught (the check can fail)", async () => {
    const matrix = await loadPricingMatrix();
    expect(tokenCellFaults([{ token: "{{plan:registration.fee_bps:no_such_plan}}", feature: "registration.fee_bps", plan: "no_such_plan" }], matrix)).toHaveLength(1);
    expect(() => resolveHelpTokens("{{plan:registration.fee_bps:no_such_plan}}", matrix)).toThrow(/no_such_plan/);
  });
});
