// Plan limits PR 5 (E1a): the product knows two plans, Community and Pro. A key it does not know (a pass rung, a retired
// plan, a typo, a value off the wire) resolves Community everywhere, so a stray `plans` row is never read as a paid
// organisation. It used to be: `isPaidPlan` was `planKey !== "community"` and `viewerPlanFrom` called every other key
// "enterprise", so an unknown key was paid in one place and the top tier in another.
//
// The unknown keys are not typed here. They are every key the catalogue declares (`ALL_PLAN_KEYS`, lib/currency.ts) that
// is not a known plan, plus a fixed list of hostile spellings; the expected answers come from the plans' own rows.
import { afterAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { sql } from "@/lib/db";
import { ALL_PLAN_KEYS } from "@/lib/currency";
import { getLimit, hasFeature, invalidateOrgEntitlements, isPaidPlan, orgPlanKey } from "@/lib/entitlements";
import { knownPlanKey } from "@/lib/plan-keys";
import { PLAN_KEYS } from "@/lib/types";
import { viewerPlanFrom } from "@/lib/viewer-plan";
import { setOrgPlan } from "./_billing-group";

const HAS_DB = !!process.env.DATABASE_URL;

/** Design (PR 5): Community and Pro are the only plans there are. Stated once, as the rulebook row the sweeps below read. */
const KNOWN = ["community", "pro"] as const;

/** Spellings a stale client, a typo or a hostile body could send. Not one of them is a plan. */
const HOSTILE = ["", " pro", "pro ", "PRO", "Pro", "pro_plus", "business", "constructor", "__proto__", "toString", "hasOwnProperty"];

/** Every key the catalogue declares that is not a plan the product knows: the pass rungs and whatever is retired. */
const DECLARED_UNKNOWN = ALL_PLAN_KEYS.filter((k) => !(KNOWN as readonly string[]).includes(k));
const UNKNOWN: string[] = [...DECLARED_UNKNOWN, ...HOSTILE];

/** Values that are not even strings: what a missing column, a JSON body of the wrong shape or a coerced number would hand over. */
const NOT_STRINGS: unknown[] = [null, undefined, 0, 1, {}, ["pro"], true];

afterAll(async () => {
  if (!HAS_DB) return;
  const g = globalThis as { _sql?: { end(): Promise<void> } };
  const c = g._sql;
  g._sql = undefined;
  await c?.end();
});

describe("knownPlanKey", () => {
  it("the plans the product knows are Community and Pro (rulebook, PR 5)", () => {
    expect([...PLAN_KEYS]).toEqual([...KNOWN]);
  });

  it("a known key is itself, every other key (declared, hostile, not even a string) is community", () => {
    let checked = 0;
    for (const k of KNOWN) {
      expect(knownPlanKey(k), k).toBe(k);
      checked++;
    }
    for (const k of UNKNOWN) {
      expect(knownPlanKey(k), JSON.stringify(k)).toBe("community");
      checked++;
    }
    for (const k of NOT_STRINGS) {
      expect(knownPlanKey(k), String(k)).toBe("community");
      checked++;
    }
    console.info(`knownPlanKey: ${checked} keys checked (${DECLARED_UNKNOWN.length} declared-but-unknown: ${DECLARED_UNKNOWN.join(",")})`);
    expect(DECLARED_UNKNOWN.length, "anti-vacuity: the catalogue declares keys that are not plans (the pass rung at least)").toBeGreaterThan(0);
    expect(NOT_STRINGS.length, "anti-vacuity: the non-string sweep is not empty").toBeGreaterThan(0);
    expect(checked).toBe(KNOWN.length + UNKNOWN.length + NOT_STRINGS.length);
  });
});

describe("a key the product does not know reads as Community in every classifier", () => {
  it("isPaidPlan: Pro is paid, Community and every unknown key are not", () => {
    let checked = 0;
    expect(isPaidPlan("pro")).toBe(true);
    expect(isPaidPlan("community")).toBe(false);
    checked += 2;
    for (const k of UNKNOWN) {
      expect(isPaidPlan(k), JSON.stringify(k)).toBe(false);
      checked++;
    }
    console.info(`isPaidPlan: ${checked} keys checked`);
    expect(UNKNOWN.length, "anti-vacuity: the unknown-key sweep is not empty").toBeGreaterThan(0);
    expect(checked).toBe(2 + UNKNOWN.length);
  });

  it("viewerPlanFrom: an unknown key is sold Pro like a Community organisation, never withheld as a top tier", () => {
    let checked = 0;
    expect(viewerPlanFrom("pro")).toBe("pro");
    expect(viewerPlanFrom("community")).toBe("community");
    checked += 2;
    for (const k of UNKNOWN) {
      expect(viewerPlanFrom(k), JSON.stringify(k)).toBe("community");
      checked++;
    }
    console.info(`viewerPlanFrom: ${checked} keys checked`);
    expect(UNKNOWN.length, "anti-vacuity: the unknown-key sweep is not empty").toBeGreaterThan(0);
    expect(checked).toBe(2 + UNKNOWN.length);
  });
});

async function newOrg(plan: "community" | "pro" | "event_pass"): Promise<string> {
  const suffix = randomUUID().slice(0, 8);
  const [{ id: orgId }] = await sql<{ id: string }[]>`
    insert into organizations (name, slug) values (${"Plan Keys " + suffix}, ${"plan-keys-" + suffix}) returning id`;
  if (plan !== "community") await setOrgPlan(orgId, plan);
  await invalidateOrgEntitlements(orgId);
  return orgId;
}

type Cell = { feature_key: string; plan_bool: boolean | null; plan_int: number | null; base_bool: boolean | null; base_int: number | null };

/** The keys on which `plan` differs from `base`, each with BOTH rows' values read from `plan_entitlements`: the expected answer
 *  for an organisation that resolves as `base` is the base row, never a call to the function under test. */
async function differing(plan: string, base: string): Promise<Cell[]> {
  return sql<Cell[]>`
    select p.feature_key, p.bool_value as plan_bool, p.int_value as plan_int, b.bool_value as base_bool, b.int_value as base_int
      from plan_entitlements p
      join plan_entitlements b on b.plan_key = ${base} and b.feature_key = p.feature_key
     where p.plan_key = ${plan}
       and (p.bool_value is distinct from b.bool_value or p.int_value is distinct from b.int_value)
     order by p.feature_key`;
}

/** Every differing key, read through the resolver, against the row the org is supposed to resolve as. Returns the count. */
async function expectResolvesAs(orgId: string, cells: Cell[], as: "plan" | "base", label: string): Promise<number> {
  let checked = 0;
  for (const c of cells) {
    const bool = as === "plan" ? c.plan_bool : c.base_bool;
    const int = as === "plan" ? c.plan_int : c.base_int;
    if (bool !== null) {
      expect(await hasFeature(orgId, c.feature_key), `${label}: ${c.feature_key} (bool)`).toBe(bool === true);
      checked++;
    }
    if (int !== null) {
      expect(await getLimit(orgId, c.feature_key), `${label}: ${c.feature_key} (int)`).toBe(int);
      checked++;
    }
  }
  return checked;
}

describe.skipIf(!HAS_DB)("an unknown plan key resolves Community everywhere", () => {
  it("an org whose subscription row names a pass rung resolves Community on the plan, every entitlement it differs on, and every classifier; Pro stays Pro", async () => {
    // `event_pass` is a real `plans` row (the FK accepts it) and a pass rung, never a plan an organisation can hold.
    expect(DECLARED_UNKNOWN, "premise: the catalogue still declares the pass rung").toContain("event_pass");
    const vsCommunity = await differing("event_pass", "community");
    const vsPro = await differing("pro", "community");
    expect(vsCommunity.length, "anti-vacuity: the pass rung's row differs from Community on several keys").toBeGreaterThan(5);
    expect(vsPro.length, "anti-vacuity: Pro differs from Community on several keys").toBeGreaterThan(5);

    const orgId = await newOrg("event_pass");
    const [held] = await sql<{ plan_key: string }[]>`
      select s.plan_key from subscriptions s join organizations o on o.subscription_id = s.id where o.id = ${orgId}`;
    expect(held!.plan_key, "premise: the row really carries the unknown key").toBe("event_pass");

    let checked = 0;
    // Twice: the second read is the same answer, and neither is a cache artefact of the first.
    for (const pass of [1, 2]) {
      const key = await orgPlanKey(orgId);
      expect(key, `read ${pass}: the resolved plan`).toBe("community");
      expect(isPaidPlan(key), `read ${pass}: not paid`).toBe(false);
      expect(viewerPlanFrom(key), `read ${pass}: sold Pro`).toBe("community");
      checked += await expectResolvesAs(orgId, vsCommunity, "base", `read ${pass}: unknown key`);
      await invalidateOrgEntitlements(orgId);
    }

    // The sequence: Pro, then a row that names the unknown key, then Pro again. The entitlements move with the row each time.
    await setOrgPlan(orgId, "pro");
    await invalidateOrgEntitlements(orgId);
    expect(await orgPlanKey(orgId)).toBe("pro");
    expect(isPaidPlan(await orgPlanKey(orgId))).toBe(true);
    checked += await expectResolvesAs(orgId, vsPro, "plan", "pro");
    await setOrgPlan(orgId, "event_pass");
    await invalidateOrgEntitlements(orgId);
    expect(await orgPlanKey(orgId), "Pro to an unknown key: community again").toBe("community");
    checked += await expectResolvesAs(orgId, vsCommunity, "base", "unknown key again");
    await setOrgPlan(orgId, "pro");
    await invalidateOrgEntitlements(orgId);
    expect(await orgPlanKey(orgId), "and back to Pro").toBe("pro");

    console.info(`unknown plan key: ${checked} entitlement reads checked (${vsCommunity.length} keys differ for the pass rung, ${vsPro.length} for Pro)`);
    expect(checked, "anti-vacuity: entitlement reads checked").toBeGreaterThan(20);
  });
});
