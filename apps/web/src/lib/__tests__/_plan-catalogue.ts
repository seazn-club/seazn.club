// The plan catalogue a test sweeps, never the raw `plans` table (PR #1283 review G1). Six billing tests
// (lib/__tests__/billing-*.test.ts) each insert a temporary `plans` row and run in parallel on the same database (the
// threads pool), so a bare `select key from plans` sees one of them now and then and reds a sweep that has nothing to
// do with billing (CI run 45051019151, `tmp_rc_plan_*`). openapi-plan-claims.test.ts is the first reader fixed this way.
import { expect } from "vitest";
import { ALL_PLAN_KEYS, PASS_KEYS, type AnyPlanKey, type PassKey } from "@/lib/currency";
import type { sql as Sql } from "@/lib/db";
import { PASS_CREDIT_GRANT } from "@/lib/pricing-cards";

/** Every temporary `plans` key a test inserts starts with this. retired-matrix-keys.test.ts holds every test file that
 *  inserts into `plans` to it, so the exclusion below cannot quietly stop matching. */
export const TEMP_PLAN_KEY_PREFIX = "tmp_";

/** The plans the product declares (`ALL_PLAN_KEYS`, lib/currency.ts), each PROVEN a `plans` row: a key renamed on one
 *  side reds here instead of dropping out of the caller's sweep. */
export async function declaredPlanKeys(db: typeof Sql): Promise<AnyPlanKey[]> {
  const keys = [...ALL_PLAN_KEYS];
  const rows = new Set((await db<{ key: string }[]>`select key from plans where key = any(${keys})`).map((r) => r.key));
  expect(keys.filter((k) => !rows.has(k)), "every declared plan key is a row in `plans`").toEqual([]);
  expect(keys.length, "anti-vacuity: the catalogue has plans").toBeGreaterThan(2);
  return keys;
}

/** Every `plans` row but a test's temporary one: for the REVERSE-direction guards, which hold the table to exactly the
 *  plans the code knows (a retired plan back under a new name reds them), so they cannot filter by the declared keys. */
export async function livePlanRows(db: typeof Sql): Promise<{ key: string; name: string }[]> {
  return db<{ key: string; name: string }[]>`
    select key, name from plans where not starts_with(key, ${TEMP_PLAN_KEY_PREFIX}) order by key`;
}

/** One `plan_entitlements` int, read from the table: the expected figure in a door test (never typed, never the function
 *  under test, so the test moves with the catalogue). `null` is a real answer (unlimited); a missing row THROWS, because
 *  the resolver would answer 0 for it and a test that took 0 as the expectation would agree with the defect. */
export async function planInt(db: typeof Sql, plan: string, feature: string): Promise<number | null> {
  const [row] = await db<{ int_value: number | null }[]>`
    select int_value from plan_entitlements where plan_key = ${plan} and feature_key = ${feature}`;
  if (!row) throw new Error(`premise: no plan_entitlements row ${plan} / ${feature}`);
  return row.int_value;
}

/** `planInt` for a figure the test needs to be FINITE: null (unlimited) throws, so a catalogue edit that unlimits the row
 *  fails the premise loudly instead of letting a `toBe(null)` agree with it. */
export async function planFiniteInt(db: typeof Sql, plan: string, feature: string): Promise<number> {
  const n = await planInt(db, plan, feature);
  if (n === null) throw new Error(`premise: ${plan} / ${feature} is finite (it is unlimited now)`);
  return n;
}

/** One `plan_entitlements` bool, read from the table (the bool twin of `planInt`): a missing row THROWS, because the resolver
 *  answers `false` for it and a test that took `false` as the expectation would agree with a row that was never written. A
 *  NULL `bool_value` is not a bool answer either, so it throws too. */
export async function planBool(db: typeof Sql, plan: string, feature: string): Promise<boolean> {
  const [row] = await db<{ bool_value: boolean | null }[]>`
    select bool_value from plan_entitlements where plan_key = ${plan} and feature_key = ${feature}`;
  if (!row) throw new Error(`premise: no plan_entitlements row ${plan} / ${feature}`);
  if (row.bool_value === null) throw new Error(`premise: ${plan} / ${feature} carries no bool_value`);
  return row.bool_value;
}

/** The AI credits a pass of each rung grants, as the product declares them: the rung's own `ai.credits.monthly` row, read from the
 *  table, and for the one rung with no row (the retired L, `PASS_CREDIT_GRANT`) its constant. Every rung is checked to have EXACTLY
 *  one of the two (a rung with both would have two sources, one with neither would grant nothing), and the count is asserted, so a
 *  test built on it cannot pass over an empty declaration. Never typed: this is how a test learns the figure a purchase must grant. */
export async function passGrantsByRung(db: typeof Sql): Promise<Record<PassKey, number>> {
  const out = {} as Record<PassKey, number>;
  for (const key of PASS_KEYS) {
    const [row] = await db<{ int_value: number | null }[]>`
      select int_value from plan_entitlements where plan_key = ${key} and feature_key = 'ai.credits.monthly'`;
    const constant = (PASS_CREDIT_GRANT as Partial<Record<PassKey, number>>)[key];
    expect([row !== undefined, constant !== undefined], `${key}: the grant has exactly one source (a catalogue row XOR a constant)`).toSatisfy(
      ([a, b]: boolean[]) => a !== b,
    );
    out[key] = row ? (row.int_value as number) : (constant as number);
    expect(Number.isInteger(out[key]) && out[key] > 0, `${key}: the declared grant is a positive whole number`).toBe(true);
  }
  expect(Object.keys(out).length, "anti-vacuity: every rung declares a grant").toBe(PASS_KEYS.length);
  return out;
}
