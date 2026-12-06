// Shared state and helpers (pass/fail counters, check, sessions, the HTTP/DB helpers, tag): see the header of that file.
import {
  type Session, call, check, topUpWallet, walletBalance, walletBalanceByWalletId, setPlan, insertEntitlementOverride,
  removeEntitlementOverride,
} from "../harness.ts";

// --- Billing groups (#212): individual-by-default, sharing is opt-in. Before
// #212 (V309/V310) a Pro owner's second org was silently dropped onto the
// payer's EXISTING group and inherited Pro for the $9 tier the moment it was
// born. That auto-join is GONE: `createOrgForUser` now mints every new org its
// OWN community group, and joining a payer's group is a deliberate attach.
//
// This block proves the whole round trip in the NEW order — born individual,
// opt-in attached, detached back to individual — because nothing else in smoke
// would notice if the default regressed. Every other org here has its plan
// forced by setPlan, so a second org quietly auto-joining (or quietly failing
// to attach) would still pass every downstream assertion. Step 1 is exactly
// the #212 regression check the old block was missing: it used to assert org2
// was Pro straight after creation, which was the auto-join behaviour itself.
//
// Moved verbatim out of main() so SMOKE_ONLY can run it: `orgId` is main()'s `org.id` (the
// payer's Pro org), `org2Id` its `org2.id`. main() still runs it at the same point, before the cron reconcile.
export async function billingGroupRoundTripSuite(admin: Session, orgId: string, org2Id: string): Promise<void> {
  // 1. THE DEFAULT (#212). A brand-new org is born on its OWN community bill,
  // not the payer's Pro group. Its status is 'active' — a community group is a
  // real, active subscription row that simply resolves to the free plan.
  const org2Sub = (await call(admin, `/api/orgs/${org2Id}/subscription`)) as {
    plan_key: string;
    status: string;
  };
  check(
    "billing-group: a brand-new org starts on its own community bill, not the payer's group (#212)",
    org2Sub.plan_key === "community" && org2Sub.status === "active",
  );

  // 2. The payer's group, and proof org2 is on a DIFFERENT one. `GET
  // /api/billing/groups` is payer-gated and lists every group admin pays for,
  // so both the Pro payer group (org) and org2's fresh community group appear
  // here. It is also the only endpoint that returns the internal
  // `subscription_id` the attach below needs — `/api/orgs/[id]/subscription`
  // deliberately does not (it is member-gated and drops the payer's handles).
  // Smoke sets plans by SQL and never calls Stripe, so the payer group carries
  // no live subscription.
  type GroupListing = {
    id: string;
    quantity_paid: number;
    has_live_subscription: boolean;
    orgs: { id: string }[];
  };
  const beforeAttach = (await call(admin, "/api/billing/groups")) as GroupListing[];
  const payerGroup = beforeAttach.find((g) => g.orgs.some((o) => o.id === orgId));
  const org2Group = beforeAttach.find((g) => g.orgs.some((o) => o.id === org2Id));
  check("billing-group: GET /api/billing/groups lists the payer's group", !!payerGroup);
  check(
    "billing-group: the payer's group has no live Stripe subscription in smoke",
    payerGroup?.has_live_subscription === false,
  );
  // The #212 default, at the group level: org2's subscription_id is a group of
  // its own, distinct from the one the payer bills through.
  check(
    "billing-group: a brand-new org is on its own group, distinct from the payer's (#212)",
    !!org2Group && !!payerGroup && org2Group.id !== payerGroup.id,
  );

  // 2b. OPEN the payer's bill for the moves. A Pro plan with no live
  // Stripe subscription is the staff-comp shape, and it takes no new organisation: an attach into it is a 409. Smoke
  // has no Stripe, so the moves below run on the payer's group as COMMUNITY, the one open bill with no Stripe, with
  // `orgs.max_owned` lifted on its OLDEST org (groupOrgLimit resolves through it; community's own cap is 1). The
  // group turns Pro again for step 4's inheritance check and when the trip ends, because the rest of the run treats
  // orgId as Pro. Set BEFORE the wallet reads below, so a plan flip cannot move a balance between them.
  await setPlan(orgId, "community", admin);
  await insertEntitlementOverride(admin, orgId, "orgs.max_owned", 5);
  const opened = ((await call(admin, "/api/billing/groups")) as (GroupListing & { accepts_orgs: boolean })[]).find(
    (g) => g.id === payerGroup!.id,
  );
  check("billing-group: premise: the payer's bill is open to an attach (community, cap lifted)", opened?.accepts_orgs === true);

  // v17 gap #285: the group wallet a joining org leaves behind must not be
  // stranded — its balance has to land in the group's shared wallet, not
  // vanish on a subscription row nothing can resolve to any more.
  // The +7 is a deliberate top-up on TOP of the community grant org2 was
  // born with, so the balance under test is not a round plan number that
  // could coincide with a re-grant: the merge has to carry the org's WHOLE
  // wallet, grant included, not just the part smoke put there.
  await topUpWallet(org2Id, 7);
  const org2OldWalletId = org2Group!.id;
  const org2BalanceBeforeAttach = await walletBalance(org2Id);
  const groupBalanceBeforeAttach = await walletBalance(orgId);
  // Pin the linkage BEFORE the move: org2's balance really does live on the
  // wallet id we are about to assert is emptied. Without this, the post-attach
  // "old wallet holds nothing" check passes for the wrong reasons — a wallet
  // that was always empty, or one whose row was deleted rather than drained.
  check(
    "billing-group: the joining org's balance sits on the old group's wallet before the attach (#285)",
    (await walletBalanceByWalletId(org2OldWalletId)) === org2BalanceBeforeAttach &&
      org2BalanceBeforeAttach > 0,
  );

  // 3. OPT-IN ATTACH. The payer pulls org2 into their group explicitly (open as Community, see 2b) —
  // the deliberate step that used to happen automatically. No live Stripe
  // subscription here, so nothing is charged: `charged` is always false, and
  // whether a re-add into a freed slot is BILLED only exists on a group with a
  // live subscription — that is the DB-backed unit suite's job
  // (billing-group-move.test.ts), not smoke's. Smoke's job is that the HTTP
  // round trip itself works and actually moves the org.
  const attached = (await call(admin, "/api/billing/group/attach", "POST", {
    org_id: org2Id,
    subscription_id: payerGroup!.id,
  })) as { subscription_id: string; quantity: number; charged: boolean };
  check(
    "billing-group: attach moves the org into the payer's group",
    attached.subscription_id === payerGroup!.id && attached.charged === false,
  );
  check(
    "billing-group: attach merges the joining org's wallet balance into the group's (#285)",
    (await walletBalance(orgId)) ===
      groupBalanceBeforeAttach + org2BalanceBeforeAttach,
  );
  check(
    "billing-group: the joining org's OLD wallet is left holding nothing, not stranded (#285)",
    (await walletBalanceByWalletId(org2OldWalletId)) === 0,
  );

  // 4. ONLY NOW does org2 inherit the group's plan — and through the RESOLVER,
  // not merely the same plan NAME. A per-org plan column set to 'pro' would
  // satisfy the subscription check; only the entitlements resolver proves the
  // org is billing through the group. Quotas stay PER ORG — that headroom is
  // what the extra half-price seat buys, and confusing shared-vs-per-org would
  // make grouping look like a downgrade.
  //
  // The group turns Pro only NOW, after the attach (2b). setPlan(orgId) reprices the group orgId bills through, so
  // org2 reads Pro below only if the attach really put it on that group: on a bill of its own it would still read
  // community. setPlan busts orgId's entitlement cache; org2's was dropped by the attach itself and nothing has
  // resolved it since.
  await setPlan(orgId, "pro", admin);
  const attachedSub = (await call(admin, `/api/orgs/${org2Id}/subscription`)) as {
    plan_key: string;
    status: string;
  };
  check(
    "billing-group: an attached org inherits the payer's plan, not community",
    attachedSub.plan_key === "pro" && attachedSub.status === "active",
  );
  const org2Ent = (await call(admin, `/api/orgs/${org2Id}/entitlements`)) as {
    plan_key: string;
    entitlements: Record<string, { enabled?: boolean; limit?: number | null }>;
  };
  check(
    "billing-group: the attached org resolves the group's entitlements",
    org2Ent.plan_key === "pro" && org2Ent.entitlements["exports.branded"]?.enabled === true,
  );
  check(
    // 10, not 15: V393 (entitlements v18) re-cut the seat allowance. The
    // number is a LITERAL on purpose — this reads back through the live API,
    // which reads `plan_entitlements`, so deriving it from that table would
    // make the check a tautology.
    "billing-group: quotas are per org, not shared across the group",
    org2Ent.entitlements["members.max"]?.limit === 10,
  );

  // 5. The listing now shows BOTH orgs on the group, and quantity_paid is
  // untouched (a relationship, not a magic number — see the AGENTS brief). It
  // is only ever written once Stripe confirms the item, and this group has no
  // live subscription, so an attach must leave it exactly where it was rather
  // than inflate it to match the new (larger) org count.
  const afterAttach = (await call(admin, "/api/billing/groups")) as GroupListing[];
  const regrouped = afterAttach.find((g) => g.id === payerGroup!.id);
  check(
    "billing-group: the listing now shows both orgs on the group",
    !!regrouped &&
      regrouped.orgs.some((o) => o.id === orgId) &&
      regrouped.orgs.some((o) => o.id === org2Id),
  );
  check(
    "billing-group: quantity_paid is untouched by an attach with no live subscription",
    regrouped?.quantity_paid === payerGroup!.quantity_paid,
  );

  // 6. DETACH back out, onto a billing group of its own. The old group is
  // still paying for org1, so it must NOT be cancelled. And with no
  // current_period_end and no comped_until on a SQL-set plan there is no
  // paid-through date to inherit, so Community is the only safe landing —
  // detach must never mint a paid plan that nothing can ever expire.
  // `mode: "release"` exercises the removal-mode param end to end; on a group
  // with no live subscription both modes land the org in Community and leave
  // the payer's freed slot reusable, which the re-attach below then proves.
  const detached = (await call(admin, "/api/billing/group/detach", "POST", {
    org_id: org2Id,
    mode: "release",
  })) as { subscription_id: string; cancelled_group: string | null };
  check("billing-group: detach gives the org a group of its own", !!detached.subscription_id);
  check(
    "billing-group: detaching one org leaves the payer's group alive",
    detached.cancelled_group === null,
  );
  const afterDetach = (await call(admin, `/api/orgs/${org2Id}/subscription`)) as {
    plan_key: string;
  };
  check(
    "billing-group: a detached org with no paid-through date lands on community",
    afterDetach.plan_key === "community",
  );

  // 7. FREED-SLOT re-attach idempotency. A detach frees the slot org2 held;
  // the endpoint is idempotent-safe on its cap and ownership checks and must
  // not refuse a repeat move just because the org has already been through
  // this group. No live subscription, so the freed-slot re-add still charges
  // nothing. The group is Pro again since step 4, which is closed to an attach
  // (2b) even with the cap-lift override on (no reopening), so it
  // reopens as Community for the move; the cap lift is still on.
  await setPlan(orgId, "community", admin);
  const reAttached = (await call(admin, "/api/billing/group/attach", "POST", {
    org_id: org2Id,
    subscription_id: payerGroup!.id,
  })) as { subscription_id: string; quantity: number; charged: boolean };
  check(
    "billing-group: re-attaching a previously-detached org succeeds again",
    reAttached.subscription_id === payerGroup!.id,
  );
  check(
    "billing-group: the freed slot re-attach charges nothing (no live subscription)",
    reAttached.charged === false,
  );
  const backOnGroup = (await call(admin, "/api/billing/groups")) as GroupListing[];
  const regrouped2 = backOnGroup.find((g) => g.id === payerGroup!.id);
  check(
    "billing-group: the re-attached org is back on the payer's group",
    !!regrouped2 && regrouped2.orgs.some((o) => o.id === org2Id),
  );

  // Restore the invariant everything below this point depends on: org2 back on
  // a plain Community group of its own, exactly where the FIRST detach left it.
  // Every suite AFTER this block runs org2 as the FREE org — the v1 API 402
  // gate, the community theme checks, the division cap, the 'Powered by'
  // attribution — right up until the explicit setPlan(org2, "pro") further down
  // promotes it for jul3Suite onward. Leaving it attached would turn eight
  // paid-vs-free checks into assertions that silently prove nothing.
  //
  // Pro again BEFORE this detach, not after it (review m5): a paid group with no
  // period end and no comped_until has nothing to ride out to, so "org2 is back
  // on community" below witnesses detachOrgFromGroup handing it Community, never
  // an unexpiring paid plan. Detached from a Community group, that check would
  // pass whatever the detach did. The detach is not gated by the closed-bill rule.
  await setPlan(orgId, "pro", admin);
  const finalDetach = (await call(admin, "/api/billing/group/detach", "POST", {
    org_id: org2Id,
  })) as { subscription_id: string; cancelled_group: string | null };
  check(
    "billing-group: detaching again still leaves the payer's group alive",
    finalDetach.cancelled_group === null,
  );
  check(
    "billing-group: the round trip leaves org2 detached again for the suites below",
    !!finalDetach.subscription_id,
  );
  const finalOrg2Sub = (await call(admin, `/api/orgs/${org2Id}/subscription`)) as {
    plan_key: string;
  };
  check(
    "billing-group: org2 is back on community after the round trip",
    finalOrg2Sub.plan_key === "community",
  );

  // Hand the payer's org back exactly as the run had it before 2b: Pro (set above,
  // before the final detach), on its plan's own cap.
  await removeEntitlementOverride(admin, orgId, "orgs.max_owned");
  const restored = (await call(admin, `/api/orgs/${orgId}/subscription`)) as { plan_key: string };
  check("billing-group: the payer's org is Pro again for the suites below", restored.plan_key === "pro");
}
