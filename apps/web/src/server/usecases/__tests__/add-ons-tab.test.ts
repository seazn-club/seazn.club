// v17 gap #293, SPEC-6 §A5 — the Add-ons tab's view model. Real-Postgres
// integration test: skips without DATABASE_URL. Mirrors credits-tab.test.ts.
//
// The brief's five cases are all HEALTHY fixtures, and every one of them passes
// against an implementation that derives the rendered cap from `groupOrgLimit`
// — which is the exact bug this tab has to avoid. The cases below the fold
// therefore discriminate on the states where the entitlement resolver and the
// customer's receipt disagree: dunning, an admin comp, a canceled rider, and a
// group standing above its base cap.
//
// READ-ONLY: extra organisation places are
// arranged by our team, so the view carries no payer flag, no floor, no ceiling
// and no price — the page states the count and links to the contact page. The
// floor arithmetic it used to render (`ridersInUse`) is the staff path's 423
// now, and is pinned there (extra-org-addon.test.ts) and in billing-group.test.ts.
import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { sql } from "@/lib/db";
import { walletIdFor } from "@/lib/credits";
import { groupOrgLimit } from "@/lib/billing-group";
import { seedOrg } from "./_seed";
import { setOrgPlan } from "@/lib/__tests__/_billing-group";
import { invalidateOrgEntitlements } from "@/lib/entitlements";
import { getAddOnsTab } from "../add-ons-tab";

const HAS_DB = !!process.env.DATABASE_URL;

/** Add `n` more live organisations to an existing group. */
async function addOrgsToGroup(
  walletId: string,
  createdBy: string | null,
  n: number,
): Promise<string[]> {
  const ids: string[] = [];
  for (let i = 0; i < n; i++) {
    const suffix = randomUUID().slice(0, 8);
    const [{ id }] = await sql<{ id: string }[]>`
      insert into organizations (name, slug, created_by, subscription_id)
      values (${"T6 " + suffix}, ${"t6-" + suffix}, ${createdBy}, ${walletId})
      returning id`;
    ids.push(id);
  }
  return ids;
}

/** A purchased rider, as the webhook writes it: group-wide, `active`, carrying
 *  a Stripe item id. The id is UNIQUE PER CALL on purpose — V324's unique index
 *  is on `stripe_item_id` ALONE, so a literal reused across tests upserts the
 *  previous test's row onto this wallet and both tests still pass. */
async function buyRiders(walletId: string, qty: number): Promise<void> {
  await sql`
    insert into org_addons (wallet_id, target_org_id, feature_key, delta_each, qty,
                            stripe_item_id, status)
    values (${walletId}, null, 'orgs.max_owned', 1, ${qty}, ${"si_" + randomUUID()}, 'active')`;
}

describe.skipIf(!HAS_DB)("getAddOnsTab", () => {
  afterAll(async () => {
    await sql.end({ timeout: 5 });
  });

  it("a Pro group sees the base cap, zero extra orgs, and a plan that holds places", async () => {
    const { auth } = await seedOrg("pro");
    const view = await getAddOnsTab(auth.orgId);
    expect(view.planKey).toBe("pro");
    expect(view.hasLiveSubscription).toBe(false); // smoke/tests never touch real Stripe
    expect(view.addonAvailable).toBe(true);
    expect(view.orgCap).toBe(5);
    expect(view.extraOrgCount).toBe(0);
    // The NEGATIVE half of the dunning case below. Without this, `capReduced`
    // could be hardcoded true and the whole suite would still be green — an
    // absence assertion needs a positive discriminator somewhere, and this is
    // the other end of it.
    expect(view.capReduced).toBe(false);
  });

  // The view SELLS nothing: exactly these fields,
  // on a Pro group with places and on a Community one. A price, a floor, a
  // ceiling or a payer flag coming back is the self-serve control's data
  // returning without the control — the shape a future "just re-add the
  // stepper" would need, and this reds first.
  it("carries no price, floor, ceiling or payer flag — on Pro with places and on Community", async () => {
    const READ_ONLY = [
      "addonAvailable",
      "capReduced",
      "extraOrgCount",
      "hasLiveSubscription",
      "liveOrgCount",
      "orgCap",
      "planKey",
    ];
    const pro = await seedOrg("pro");
    await buyRiders(await walletIdFor(pro.auth.orgId), 2);
    const community = await seedOrg("community");
    let checked = 0;
    for (const auth of [pro.auth, community.auth]) {
      expect(Object.keys(await getAddOnsTab(auth.orgId)).sort()).toEqual(READ_ONLY);
      checked++;
    }
    expect(checked).toBe(2);
  });

  it("community holds no extra organisation places", async () => {
    const { auth } = await seedOrg("community");
    const view = await getAddOnsTab(auth.orgId);
    expect(view.addonAvailable).toBe(false);
    expect(view.orgCap).toBe(1);
  });

  it("reflects a purchased extra-org row in both the cap and the count", async () => {
    const { auth } = await seedOrg("pro");
    const walletId = await walletIdFor(auth.orgId);
    await buyRiders(walletId, 2);

    const view = await getAddOnsTab(auth.orgId);
    expect(view.orgCap).toBe(7);
    expect(view.extraOrgCount).toBe(2);
  });

  // A member who does not pay is told the same as the payer: the view takes no
  // viewer at all, so there is nothing for it to vary on.
  it("takes the organisation alone — no viewer, no currency", () => {
    expect(getAddOnsTab.length).toBe(1);
  });

  // Was "pro_plus prices independently of pro", asserting a hardcoded cap of
  // 10 for the second paid tier. V393 deleted that tier, and the property is
  // repointed rather than deleted: what it really proved is that the tab reads
  // the org's OWN plan row after a plan change, instead of caching the plan it
  // was first seeded on. Community -> Pro exercises exactly that, and the caps
  // are now READ from the matrix, so the case keeps working when they move
  // again (this file already had 10 typed in it from a cap that had moved).
  it("re-reads the cap from the org's own plan after a plan change", async () => {
    const capFor = async (plan: string) => {
      const [row] = await sql<{ int_value: number | null }[]>`
        select int_value from plan_entitlements
        where plan_key = ${plan} and feature_key = 'orgs.max_owned'`;
      expect(row, `${plan} must carry an orgs.max_owned row`).toBeDefined();
      return row!.int_value;
    };
    const [communityCap, proCap] = await Promise.all([capFor("community"), capFor("pro")]);
    // Anti-vacuity: the whole case turns on the two caps DIFFERING. Equal
    // values would satisfy both assertions below whether or not the tab
    // re-read anything.
    expect(proCap).not.toBe(communityCap);

    const { auth } = await seedOrg("community");
    expect((await getAddOnsTab(auth.orgId)).orgCap).toBe(communityCap);

    await setOrgPlan(auth.orgId, "pro");
    await invalidateOrgEntitlements(auth.orgId);
    const view = await getAddOnsTab(auth.orgId);
    expect(view.planKey).toBe("pro");
    expect(view.orgCap).toBe(proCap);
  });

  // ── the cases the healthy fixtures above cannot fail on ──────────────────

  it("shows what the group BOUGHT while dunning degrades what it may add", async () => {
    // The whole reason `orgCap` is not `groupOrgLimit`. A Pro group past its
    // 14-day dunning grace resolves to the community base, so the resolver's
    // admission cap is 1 + 2 riders = 3 while the customer is paying for 5 + 2.
    const { auth } = await seedOrg("pro");
    const walletId = await walletIdFor(auth.orgId);
    await buyRiders(walletId, 2);
    await addOrgsToGroup(walletId, auth.userId, 4); // 5 live orgs in total
    await sql`
      update subscriptions
         set status = 'past_due',
             status_changed_at = now() - interval '30 days',
             stripe_subscription_id = ${"sub_" + randomUUID()}
       where id = ${walletId}`;
    const orgIds = await sql<{ id: string }[]>`
      select id from organizations where subscription_id = ${walletId}`;
    for (const o of orgIds) await invalidateOrgEntitlements(o.id);

    const view = await getAddOnsTab(auth.orgId);

    // Both numbers asserted IN THE SAME TEST, deliberately: it is their
    // DISAGREEMENT that is the requirement, so anyone who later "simplifies"
    // the two calls into one reds this line.
    expect(await groupOrgLimit(walletId)).toBe(3);
    expect(view.orgCap).toBe(7);
    expect(view.capReduced).toBe(true);

    // `hasLiveSubscription` admits past_due, so the staff-only note renders with
    // the places this bill still holds.
    expect(view.hasLiveSubscription).toBe(true);
    expect(view.extraOrgCount).toBe(2);
  });

  it("counts only ACTIVE riders as the bill's places, while a comp still lifts the cap", async () => {
    const { auth } = await seedOrg("pro");
    const walletId = await walletIdFor(auth.orgId);
    await buyRiders(walletId, 2);
    // An admin comp (SPEC-3): capacity the group was GIVEN. Real capacity, but
    // not a rider the customer may cancel — it has no Stripe item at all.
    await sql`
      insert into org_addons (wallet_id, target_org_id, feature_key, delta_each, qty,
                              stripe_item_id, status)
      values (${walletId}, null, 'orgs.max_owned', 1, 3, null, 'granted')`;
    // Frozen-not-deleted (V323/V324): a cancelled rider keeps its row for ever
    // and must count for nothing, in either number.
    await sql`
      insert into org_addons (wallet_id, target_org_id, feature_key, delta_each, qty,
                              stripe_item_id, status)
      values (${walletId}, null, 'orgs.max_owned', 1, 4, ${"si_" + randomUUID()}, 'canceled')`;

    const view = await getAddOnsTab(auth.orgId);
    expect(view.extraOrgCount).toBe(2); // not 5 (comp), not 6 (canceled), not 9
    expect(view.orgCap).toBe(10); // 5 base + 2 bought + 3 comped, canceled excluded
  });

  it("counts the live organisations standing on the places", async () => {
    const { auth } = await seedOrg("pro");
    const walletId = await walletIdFor(auth.orgId);
    await buyRiders(walletId, 2);
    await addOrgsToGroup(walletId, auth.userId, 6); // 7 live orgs on a base of 5

    const view = await getAddOnsTab(auth.orgId);
    expect(view.liveOrgCount).toBe(7);
    expect(view.orgCap).toBe(7);
    expect(view.extraOrgCount).toBe(2);
  });

  it("states the receipt, not the overhang, when a group holds more organisations than it bought", async () => {
    // Caps are ADMISSION-ONLY, so a group holding more organisations than its
    // capacity is an ordinary state (a downgrade, an expired comp).
    const { auth } = await seedOrg("pro");
    const walletId = await walletIdFor(auth.orgId);
    await buyRiders(walletId, 1);
    await addOrgsToGroup(walletId, auth.userId, 8); // 9 live orgs, capacity 6

    const view = await getAddOnsTab(auth.orgId);
    expect(view.liveOrgCount).toBe(9);
    expect(view.orgCap).toBe(6);
    expect(view.extraOrgCount).toBe(1);
  });

  // ── the `capReduced` ordering: an UNLIMITED purchased cap ────────────────
  //
  // `capReduced` asks `admissionCap !== null && (orgCap === null || admissionCap
  // < orgCap)`. The null arm is the whole reorder, and the naive ordering
  // (`orgCap !== null && …`) answers false for it while every healthy fixture
  // above stays green.
  //
  // Reaching it needs a group whose PURCHASED cap is unlimited while its
  // ADMISSION cap is finite. A null `int_value` override is unlimited
  // (lib/auth.ts, and the admin route writes `int_value ?? null` for exactly
  // that grant), and it SURVIVES the resolver's dunning degradation — so a
  // past_due group is not that state, and the pair of tests below says so in
  // both directions rather than asserting one and hoping.

  it("flags the reduction when the purchased cap is UNLIMITED and admission is not", async () => {
    const { auth } = await seedOrg("pro");
    const walletId = await walletIdFor(auth.orgId);
    // Staff-written UNLIMITED, on the org that resolves the group's cap.
    await sql`
      insert into org_entitlement_overrides (org_id, feature_key, int_value)
      values (${auth.orgId}, 'orgs.max_owned', null)`;
    // Every live organisation suspended. `groupOrgLimit`'s degenerate branch
    // then reads `plan_entitlements` straight — it documents that per-org
    // overrides are LOST there — so admission falls back to the Pro base of 5
    // while the receipt still says unlimited. That divergence is the state, and
    // moderation reaching it is not exotic.
    await sql`update organizations set status = 'suspended' where subscription_id = ${walletId}`;
    await sql`
      update subscriptions set stripe_subscription_id = ${"sub_" + randomUUID()}
       where id = ${walletId}`;
    await invalidateOrgEntitlements(auth.orgId);

    const view = await getAddOnsTab(auth.orgId);

    // FIRST, so the fixture cannot pass un-degraded: the purchased cap really
    // is unlimited, and admission really is finite and below it.
    expect(view.orgCap).toBeNull();
    expect(await groupOrgLimit(walletId)).toBe(5);
    expect(view.capReduced).toBe(true);
  });

  it("does NOT flag it when an unlimited override survives the degradation", async () => {
    // The negative half, and the reason `capReduced` is not simply
    // `orgCap === null`. Dunning degrades the PLAN, but the override outranks
    // the plan row in `resolve()`, so both caps stay unlimited and the two
    // agree — there is nothing to tell the customer.
    const { auth } = await seedOrg("pro");
    const walletId = await walletIdFor(auth.orgId);
    await sql`
      insert into org_entitlement_overrides (org_id, feature_key, int_value)
      values (${auth.orgId}, 'orgs.max_owned', null)`;
    await sql`
      update subscriptions
         set status = 'past_due', status_changed_at = now() - interval '20 days',
             stripe_subscription_id = ${"sub_" + randomUUID()}
       where id = ${walletId}`;
    await invalidateOrgEntitlements(auth.orgId);

    const view = await getAddOnsTab(auth.orgId);

    expect(view.orgCap).toBeNull();
    expect(await groupOrgLimit(walletId)).toBeNull();
    expect(view.capReduced).toBe(false);
  });

  it("reads a staff override as the base, not the plan row", async () => {
    // An override REPLACES the plan base, and the >= 25 population this feature
    // courts is exactly where staff write one. Reading `plan_entitlements`
    // instead would state a comped group's capacity as 5 + its places.
    const { auth } = await seedOrg("pro");
    const walletId = await walletIdFor(auth.orgId);
    await buyRiders(walletId, 2);
    await addOrgsToGroup(walletId, auth.userId, 9); // 10 live orgs
    await sql`
      insert into org_entitlement_overrides (org_id, feature_key, int_value)
      values (${auth.orgId}, 'orgs.max_owned', 30)`;
    await invalidateOrgEntitlements(auth.orgId);

    const view = await getAddOnsTab(auth.orgId);
    expect(view.orgCap).toBe(32); // 30 override + 2 riders, NOT 5 + 2
    expect(view.extraOrgCount).toBe(2);
  });
});
