// Every DISPLAYED card fee reads `registration.fee_bps` and prints it one way (plan 2026-12-06 Task A2b; FP1).
//
// Until A2b the screens quoted the legacy integer-percent rows (Pro 2%, Event Pass 3%) while checkout charged 300 and 250 bps.
// These cases drive each reader through its REAL producer (the live `plan_entitlements` rows through `loadPricingMatrix`, the
// same call the pages make), never a fixture typed on both ends. Every expected number is worked from the `fee_bps` row by
// arithmetic (`bps / 100`), never taken from `feeNumber` or from any reader under test.
//
// The two key families are told apart on purpose: the legacy percent rows still sit beside the bps rows until batch G, and hold
// different numbers (Pro 2 against 300 bps; the pass 3 against 250). A reader still on the old key reds on the pass, which is the
// only rate whose decimal an integer column could never say.
//
// Another sport: N/A, the rate has no sport input. Real Postgres required; skipped without DATABASE_URL.
import { readFileSync } from "node:fs";
import { afterAll, describe, expect, it } from "vitest";
import enMarketing from "@/dictionaries/en/marketing.json";
import { getDictionary } from "@/lib/i18n";
import { sql } from "@/lib/db";
import { compareCell } from "@/lib/pass-comparison";
import { FREE_CARD_BULLETS, PASS_CARD_BULLETS, PRO_CARD_BULLETS, cardBullets } from "@/lib/pricing-cards";
import { buildPricingSections } from "@/lib/pricing-matrix";
import { loadPricingMatrix } from "@/lib/pricing-matrix-server";
import { resolveHelpTokens } from "@/server/help-tokens";

const HAS_DB = !!process.env.DATABASE_URL;
const EN = enMarketing as Record<string, string>;

afterAll(async () => {
  if (!HAS_DB) return;
  const g = globalThis as { _sql?: { end(): Promise<void> } };
  const client = g._sql;
  g._sql = undefined;
  await client?.end();
});

/** design §2 and §6 (owner rulings 2026-12-06): Community 5%, Pro 3%, Event Pass 2.5%. The ONE place a rate is typed in this file,
 *  as the rulebook the rows are held to; every other expectation is worked from the rows. */
const RULEBOOK_BPS = { community: 500, event_pass: 250, pro: 300 } as const;

async function feeRows(): Promise<{ bps: Record<string, number>; legacy: Record<string, number> }> {
  const rows = await sql<{ plan_key: string; feature_key: string; int_value: number | null }[]>`
    select plan_key, feature_key, int_value from plan_entitlements
     where feature_key in ('registration.fee_bps', 'registration.fee_percent')`;
  const bps: Record<string, number> = {};
  const legacy: Record<string, number> = {};
  for (const r of rows) (r.feature_key === "registration.fee_bps" ? bps : legacy)[r.plan_key] = r.int_value!;
  return { bps, legacy };
}

describe.skipIf(!HAS_DB)("the displayed card fee reads registration.fee_bps", () => {
  it("premise: the rows hold the rulebook rates, and the legacy percent rows disagree on the pass (so a reader on the old key is witnessed)", async () => {
    const { bps, legacy } = await feeRows();
    expect({ community: bps.community, event_pass: bps.event_pass, pro: bps.pro }).toEqual(RULEBOOK_BPS);
    expect(legacy.event_pass! * 100, "the old key cannot say 2.5").not.toBe(bps.event_pass);
    expect(legacy.pro! * 100, "the old key is a different rate from the one charged").not.toBe(bps.pro);
  });

  it("the pricing cards quote 2.5% for the pass and 3% for Pro, and Community's 5% as the comparator, from the fee_bps rows", async () => {
    const { bps } = await feeRows();
    const matrix = await loadPricingMatrix();
    const pct = (plan: string) => String(bps[plan]! / 100);
    const free = cardBullets(EN, FREE_CARD_BULLETS, matrix).join(". ");
    const pass = cardBullets(EN, PASS_CARD_BULLETS, matrix).join(". ");
    const pro = cardBullets(EN, PRO_CARD_BULLETS, matrix).join(". ");
    expect(free).toContain(`(${pct("community")}% fee on card payments)`);
    expect(pass).toContain(`${pct("event_pass")}% platform fee on entry fees taken by card, not ${pct("community")}%`);
    expect(pro).toContain(`${pct("pro")}% platform fee on entry fees taken by card`);
    // The differential: the pass bullet says 2.5, never the old row's 3, and it is a decimal an integer column could not carry.
    expect(pct("event_pass")).toBe("2.5");
    expect(pass).not.toMatch(/\b3% platform fee/);
  });

  it("a French card prints the decimal comma, so the pass reads 2,5 and not 2.5", async () => {
    const { bps } = await feeRows();
    const matrix = await loadPricingMatrix();
    const fr = (await getDictionary("fr", "marketing")) as Record<string, string>;
    const pass = cardBullets(fr, PASS_CARD_BULLETS, matrix, "fr").join(". ");
    const comma = String(bps.event_pass! / 100).replace(".", ",");
    expect(comma).toBe("2,5");
    expect(pass).toContain(`${comma} %`);
    expect(pass).not.toContain("2.5");
  });

  it("the comparison table's fee cell reads 2.5% on the pass column and 3% on Pro", async () => {
    const { bps } = await feeRows();
    const sections = buildPricingSections(await loadPricingMatrix(), { locale: "en", dict: EN, currency: "usd" });
    const row = sections.flatMap((s) => s.rows).find((r) => r.labelKey === "pricing.matrix.fees");
    expect(row, "the fees row exists").toBeDefined();
    expect(row!.cells.event_pass).toBe(`✓ ${bps.event_pass! / 100}%`);
    expect(row!.cells.pro).toBe(`✓ ${bps.pro! / 100}%`);
    expect(row!.cells.community).toBe(`✓ ${bps.community! / 100}%`);
  });

  it("the help token for the pass fee renders 2.5, and Pro's renders 3", async () => {
    const { bps } = await feeRows();
    const matrix = await loadPricingMatrix();
    expect(resolveHelpTokens("{{plan:registration.fee_bps:event_pass}}%", matrix)).toBe(`${bps.event_pass! / 100}%`);
    expect(resolveHelpTokens("{{plan:registration.fee_bps:event_pass}}%", matrix)).toBe("2.5%");
    expect(resolveHelpTokens("{{plan:registration.fee_bps:pro}}%", matrix)).toBe("3%");
    expect(resolveHelpTokens("{{plan:registration.fee_bps:community}}%", matrix)).toBe("5%");
  });

  it("the pass-vs-plan comparison on the upgrade page prints the fee from the bps cell", async () => {
    const { bps } = await feeRows();
    expect(compareCell("fee", { bool: null, int: bps.event_pass! })).toEqual({ type: "value", text: "2.5%" });
    expect(compareCell("fee", { bool: null, int: bps.pro! })).toEqual({ type: "value", text: "3%" });
    // An absent fee is unknown, never an unlimited promise (the rule the percent kind already held).
    expect(compareCell("fee", undefined)).toEqual({ type: "no" });
    expect(compareCell("fee", { bool: null, int: null })).toEqual({ type: "no" });
  });
});

// /admin is verified light (owner, 2026-09-28 and 12-06): one source guard that the org page reads the bps key and prints it through the
// shared label, with no second formatter and no percent-key read left behind. A source scan is the repo's own precedent for this
// page (admin-seazn-video-panel.test.tsx reads the same file); the label itself is unit-tested in fee-rate.test.ts.
describe("the /admin org page prints the card rate from the bps key through the shared label", () => {
  const PAGE = readFileSync(new URL("../../app/admin/orgs/[id]/page.tsx", import.meta.url), "utf8");

  it("reads registration.fee_bps via getLimit and renders staffFeeRateLabel, not the legacy percent reader", () => {
    expect(PAGE).toContain("staffFeeRateLabel(await getLimit(id, FEE_BPS_KEY))");
    expect(PAGE).not.toMatch(/feePercentFor|fee_percent/);
    // The editable key staff are pointed at is the bps one, with its unit spelled out.
    expect(PAGE).toContain("registration.fee_bps");
    expect(PAGE).toMatch(/basis points/);
  });
});
