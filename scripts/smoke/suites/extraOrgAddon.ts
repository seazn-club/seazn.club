// Shared state and helpers (pass/fail counters, check, sessions, the HTTP/DB helpers, tag): see the header of that file.
import {
  type Session, BASE, newSession, raw, call, check, skip, signIn, tag, smokeDb, setPlan, insertEntitlementOverride,
  removeEntitlementOverride, setStaff, smokeStripe,
} from "../harness.ts";
import { stripeArmGate } from "../stripe-target.ts";

/**
 * v17 gap #293 — the extra-organisation recurring add-on, end to end at the
 * wire. STAFF-ONLY:
 * no customer can buy a place, so no customer is offered one.
 *
 * PRO path (the payer): a Pro payer standing on their plan's 5-org cap is
 * refused a plain "create org #6" with the orgs.max_owned 402, which carries
 * NO purchase offer and whose reason names contact; the payer's own POST to
 * /api/billing/extra-orgs is refused 401 (superadmin only). A place staff add
 * then lifts the cap by exactly one and the SAME create succeeds. The refusal
 * is asserted BEFORE the place exists deliberately — "the create succeeded" is
 * evidence of a lift only if it was first proven refused.
 *
 * FREE path (community): an owner at the community one-org cap is refused on
 * the same wire path with no offer, and the route refuses them 401.
 *
 * NON-PAYER: an owner of organisations INSIDE the Pro group above, at the
 * very same cap, who is not that group's `subscriptions.owner_user_id`. Also
 * refused, also with no offer, and the route refuses them 401 too. Reachable
 * in production: transferGroup moves the payer and leaves org owners where
 * they are. The payer gate itself (`requireBillingOwner`, which guards every
 * payer-gated /api/billing/* route) refuses them 403 on the seats route, with
 * its own sentence: the real-wire witness of that gate now that this
 * route's own 403 is gone.
 *
 * The absences are worth something only beside a positive on the same wire:
 * each 402 is asserted to BE the orgs.max_owned refusal (feature_key, and a
 * reason naming contact), so a request that never reached the cap cannot pass
 * as "no offer". The 402 shape read is the TOP-LEVEL one (`lib/http.ts`
 * spreads `extra` next to `feature_key`; the /api/v1 serialiser deliberately
 * does not, and this route is not a v1 route).
 *
 * Nine of the ten organisations are seeded straight into the DB, and the
 * staff-added place writes the `org_addons` row the real webhook
 * (billing-events.syncOrgAddonsForSubscription) is the single writer of —
 * smoke has no live Stripe, exactly as setPlan's own doc comment describes for
 * plans. The attach HTTP round trip is already proven end to end by the
 * billing-group block in main(); this suite's job is the cap BOUNDARY, not
 * attach mechanics. No cache bust is needed after the add-on insert:
 * `getLimit` is the CACHED plan base plus an UNCACHED `org_addons` sum
 * (lib/entitlements.ts), unlike a raw `plan_key` write, which is why the plan
 * flip at the end goes through setPlan and the place does not.
 *
 * Own fresh group; keyless-safe, no Stripe calls.
 */
export async function extraOrgAddonSuite(): Promise<void> {
  // orgs.max_owned: community 1 / pro 5. V393 (entitlements v18) deleted the
  // `pro_plus` plan this suite used to start on. A tier with no cap would leave
  // this suite with no boundary to stand on and every refusal below vacuous,
  // so it runs on the two tiers that HAVE a finite cap: it fills Pro to
  // its cap of 5 and ends by dropping to community's 1. The rider RATE is
  // Stripe's business and is pinned by the BILLING_LIVE suite; what smoke owns
  // is the CAPACITY those caps bound.
  const PRO_ORG_CAP = 5;
  const COMMUNITY_ORG_CAP = 1;

  interface Refusal {
    feature_key?: string;
    reason?: string;
    offer?: string;
  }
  const refusal = (j: unknown) => j as Refusal;

  // Resolved entitlements for an org — the same endpoint the billing tab reads.
  const orgCap = async (s: Session, orgId: string) =>
    (
      (await call(s, `/api/orgs/${orgId}/entitlements`)) as {
        entitlements: Record<string, { limit?: number | null }>;
      }
    ).entitlements["orgs.max_owned"]?.limit;

  const payerEmail = `delivered+orgaddon_${tag}@resend.dev`;
  const payer = newSession();
  const auth = await signIn(payer, payerEmail);
  await setPlan(auth.org_id, "pro", payer); // busts the entitlement cache itself

  const db = smokeDb();
  try {
    const [ownerRow] = await db<{ id: string }[]>`
      select id from users where email = ${payerEmail}`;
    const [orgRow] = await db<{ wallet_id: string }[]>`
      select coalesce(subscription_id::text, id::text) as wallet_id
        from organizations where id = ${auth.org_id}`;
    const payerUserId = ownerRow.id;
    const walletId = orgRow.wallet_id;

    // Fill the group to the Pro cap of 5 — four more organisations on the
    // same subscription, owned by the payer. Both caps must read "at 5": the
    // PERSON cap (assertMayOwnAnotherOrg, which is what a bare create hits) and
    // the GROUP cap (attachOrgToGroup, not exercised here).
    const fillIds: string[] = [];
    for (let i = 0; i < PRO_ORG_CAP - 1; i++) {
      const [seeded] = await db<{ id: string }[]>`
        insert into organizations (name, slug, created_by, subscription_id)
        values (${`Org Addon Fill ${tag} ${i}`}, ${`org-addon-fill-${tag}-${i}`},
                ${payerUserId}, ${walletId})
        returning id`;
      await db`insert into org_members (org_id, user_id, role)
               values (${seeded.id}, ${payerUserId}, 'owner')`;
      fillIds.push(seeded.id);
    }
    const [groupSize] = await db<{ n: number }[]>`
      select count(*)::int as n from organizations where subscription_id = ${walletId}`;
    check(
      `extra-org: fixture built — one Pro bill carrying ${PRO_ORG_CAP} organisations, all owned by its payer`,
      groupSize?.n === PRO_ORG_CAP,
    );
    check(
      "extra-org: the resolved cap starts at the Pro base of 5 — nothing bought yet",
      (await orgCap(payer, auth.org_id)) === PRO_ORG_CAP,
    );

    // --- the refusal, asserted BEFORE anything is bought -----------------
    const blocked = await raw(payer, "/api/orgs", "POST", { name: `Org 6 ${tag}` });
    check(
      "extra-org: organisation #6 is REFUSED at the Pro cap of 5 (402)",
      blocked.status === 402,
    );
    check(
      "extra-org: the payer's 402 is the orgs.max_owned refusal, its reason names contact, and it carries NO purchase offer",
      refusal(blocked.json).feature_key === "orgs.max_owned" &&
        /contact us/i.test(refusal(blocked.json).reason ?? "") &&
        refusal(blocked.json).offer === undefined,
    );
    // The payer was the one person who could buy a place before places became staff-only. The route is superadmin-only now, refused before the body
    // is read and before any Stripe call — which is what makes it assertable here with no Stripe key at all.
    const payerBuy = await raw(payer, "/api/billing/extra-orgs", "POST", { count: 1, reason: "smoke payer" });
    check(
      "extra-org: the payer's own POST to the places route is refused 401 — extra organisation places are staff-only",
      payerBuy.status === 401,
    );

    // --- NON-PAYER: same group, same cap, no offer -----------------------
    // Co-owning the four seeded organisations puts this user at the same
    // PERSON cap (it counts organisations they own, on anyone's bill) while the
    // only group they belong to as payer is their own auto-provisioned
    // community one. Runs BEFORE the place is added on purpose — a place would
    // lift this cap to 6 and the refusal would stop being reachable.
    const nonPayerEmail = `delivered+orgaddon_nonpayer_${tag}@resend.dev`;
    const nonPayer = newSession();
    await signIn(nonPayer, nonPayerEmail);
    const [npRow] = await db<{ id: string }[]>`
      select id from users where email = ${nonPayerEmail}`;
    for (const id of fillIds) {
      await db`insert into org_members (org_id, user_id, role)
               values (${id}, ${npRow.id}, 'owner')`;
    }
    const npBlocked = await raw(nonPayer, "/api/orgs", "POST", { name: `NP Org ${tag}` });
    check(
      "extra-org/non-payer: an owner inside the same Pro group is refused at the same cap (402)",
      npBlocked.status === 402 && refusal(npBlocked.json).feature_key === "orgs.max_owned",
    );
    check(
      "extra-org/non-payer: ...and is offered NOTHING, with the same contact reason the payer got",
      refusal(npBlocked.json).offer === undefined && /contact us/i.test(refusal(npBlocked.json).reason ?? ""),
    );
    // Pointed at one of the payer's organisations (the one this user genuinely co-owns), the route still refuses them 401: it is
    // superadmin-only, and the gate runs before the organisation is even read.
    nonPayer.cookies["seazn_org"] = fillIds[0]!;
    const npBuy = await raw(nonPayer, "/api/billing/extra-orgs", "POST", { count: 1, reason: "smoke non-payer" });
    check(
      "extra-org/non-payer: the places route refuses them too (401) — staff-only",
      npBuy.status === 401,
    );
    // The payer gate (requireBillingOwner) on a payer-gated route that is still live: the same co-owner, on the same bill, is refused
    // 403 with the gate's own sentence. This bill has no live subscription, so without the gate the usecase would answer 400 ("Extra
    // seats require an active paid subscription"), never this 403. The Stripe arm of extraOrgPlacesStaffSuite repeats it on a REAL
    // subscription and reads the items back.
    const npSeats = await raw(nonPayer, "/api/billing/extra-seats", "POST", { seats: 1 });
    check(
      "extra-org/non-payer: the payer-gated seats route refuses an owner who does not pay the bill (403, the payer gate's own reason)",
      npSeats.status === 403 &&
        npSeats.json.error === "Only the person who pays for this billing group can manage its subscription.",
    );

    // --- FREE path: community sells no rider -----------------------------
    const freeEmail = `delivered+orgaddon_free_${tag}@resend.dev`;
    const free = newSession();
    await signIn(free, freeEmail);
    const freeBlocked = await raw(free, "/api/orgs", "POST", { name: `Free Org ${tag}` });
    check(
      "extra-org/free: a community owner is refused a second organisation (402, orgs.max_owned)",
      freeBlocked.status === 402 && refusal(freeBlocked.json).feature_key === "orgs.max_owned",
    );
    check(
      "extra-org/free: ...and is offered NOTHING — community has no rider SKU, so the remedy is an upgrade",
      refusal(freeBlocked.json).offer === undefined,
    );
    const freeBuy = await raw(free, "/api/billing/extra-orgs", "POST", { count: 1, reason: "smoke free" });
    check("extra-org/free: the places route refuses a community owner too (401) — staff-only", freeBuy.status === 401);
    // What a refused POST did NOT do to the bill is read where it can be seen: on a real Stripe subscription, in the Stripe arm of
    // extraOrgPlacesStaffSuite. This bill's subscription is a fixture with no Stripe behind it, and the route never writes
    // org_addons (the webhook is the single writer), so a row count here would stay 0 with the gate removed.

    // --- staff add one extra organisation place ----------------------------
    // The webhook is the SINGLE writer of these rows in production; this insert
    // stands in for it exactly as setPlan stands in for a real plan change. The
    // stripe_item_id is tag-unique on purpose: V324's unique index is on
    // stripe_item_id ALONE, so a shared literal would silently move another
    // run's row onto this wallet while every wallet-scoped read still passed.
    await db`
      insert into org_addons (wallet_id, target_org_id, feature_key, delta_each, qty,
                              stripe_item_id, status)
      values (${walletId}, null, 'orgs.max_owned', 1, 1,
              ${`si_smoke_orgaddon_${tag}`}, 'active')`;
    check(
      "extra-org: the staff-added place lifts the resolved cap by exactly one (5 → 6)",
      (await orgCap(payer, auth.org_id)) === PRO_ORG_CAP + 1,
    );

    const created = await raw(payer, "/api/orgs", "POST", { name: `Org 6 ${tag}` });
    check(
      "extra-org: the SAME create that 402'd above now succeeds — organisation #6 exists",
      created.status === 200 && !!(created.json.data as { id?: string } | undefined)?.id,
    );
    const org6Id = (created.json.data as { id?: string } | undefined)?.id;

    // --- the customer's ACTUAL next move: put #6 on the bill they bought for
    // A new organisation is minted on its OWN group, so the story so far ends
    // one step short of what the payer wanted — capacity on THIS bill. The
    // attach is governed by the GROUP cap (assertWithinGroupCap → groupOrgLimit)
    // rather than the PERSON cap the create hit, and that is a second reader of
    // the rider entirely. 5 held + 1 against a cap of 5 + 1 rider is exactly
    // at the line, so this passes only while the rider is being counted.
    //
    // This bill is Pro by SQL with no Stripe subscription, the staff-comp
    // shape, and that takes no new organisation (an
    // attach into it is a 409). Smoke has no Stripe, so the attach runs on the
    // bill as COMMUNITY, the one open bill with no Stripe, with the plan base
    // held at Pro's 5 by an `orgs.max_owned` override on the bill's OLDEST org
    // (groupOrgLimit resolves through it; getLimit adds the rider on top of an
    // override exactly as on a plan). The line is still 5 + 1 rider. Pro and the
    // plan's own cap come back straight after, because the tier change below
    // must start from Pro.
    await setPlan(auth.org_id, "community", payer);
    await insertEntitlementOverride(payer, auth.org_id, "orgs.max_owned", PRO_ORG_CAP);
    check(
      "extra-org: premise: the opened bill still resolves Pro's base plus the rider (5 + 1), so the attach is at the same line",
      (await orgCap(payer, auth.org_id)) === PRO_ORG_CAP + 1,
    );
    const paidMark = async () =>
      (
        await db<{ q: number }[]>`
          select quantity_paid as q from subscriptions where id = ${walletId}`
      )[0]?.q;
    const paidBefore = await paidMark();
    const attached6 = await raw(payer, "/api/billing/group/attach", "POST", {
      org_id: org6Id,
      subscription_id: walletId,
    });
    const [groupAfter] = await db<{ n: number }[]>`
      select count(*)::int as n from organizations
       where subscription_id = ${walletId} and deleted_at is null`;
    check(
      "extra-org: organisation #6 ATTACHES to the bill the rider was bought on — the GROUP cap counts it too (6 on one bill)",
      attached6.status === 200 && groupAfter?.n === PRO_ORG_CAP + 1,
    );
    // An organisation on a PAID rider place is billed by
    // the rider item only, so the attach charges nothing and the plan item's
    // paid mark does not rise. What this proves at the wire, honestly: smoke
    // has no Stripe, so this bill has no live subscription and the sync stops
    // before Stripe; the check pins that the attach route runs the new
    // capacity reads with a rider row present and moves no money. The plan-item
    // ARITHMETIC (P on the plan item, not P + 1) is pinned against the Stripe
    // fixture in billing-group-charged-attach.test.ts.
    const paidAfter = await paidMark();
    check(
      "extra-org: the attach onto the rider's place charges nothing and quantity_paid does not rise",
      typeof paidBefore === "number" &&
        paidAfter === paidBefore &&
        (attached6.json.data as { charged?: boolean } | undefined)?.charged === false,
    );
    await removeEntitlementOverride(payer, auth.org_id, "orgs.max_owned");
    await setPlan(auth.org_id, "pro", payer);
    check(
      "extra-org: premise: the bill is back on Pro's own base plus the rider (5 + 1) before the tier change",
      (await orgCap(payer, auth.org_id)) === PRO_ORG_CAP + 1,
    );

    // --- a tier change RE-PRICES the rider; it never resizes it -----------
    // The webhook's convergence (customer.subscription.updated moves the rider
    // item onto the new plan's price) is a RATE change and needs live Stripe —
    // it is the BILLING_LIVE suite's job. The half a customer would actually
    // notice is assertable here with no Stripe at all: after the tier moves,
    // the rider they are still paying for must still be worth exactly +1
    // against the NEW plan's base, never the old one and never nothing.
    // Pro → Community is the downgrade a real customer makes (cancelling Pro
    // drops them to it), and after v18 it is the only tier move left with a
    // finite base on both sides, so "+1 against the new base" is expressible.
    await setPlan(auth.org_id, "community", payer);
    check(
      "extra-org: after a Pro → Community tier change the rider still adds exactly one (1 → 2) — a re-price is never a capacity change",
      (await orgCap(payer, auth.org_id)) === COMMUNITY_ORG_CAP + 1,
    );

    // --- CANCELLING the rider gives the capacity back --------------------
    // The direction #293 exists to kill, and the one arm of the loop the rest
    // of this suite does not close: buy, create #11, cancel, keep 11 for ever.
    // Cancellation is a status flip, never a delete and never qty 0 (V323/V324
    // freeze-not-delete, and the CHECK forbids qty 0), so the whole question is
    // whether a 'canceled' row still COUNTS. Widening the counting statuses to
    // include it leaves every other check in this suite green.
    await db`
      update org_addons set status = 'canceled'
       where wallet_id = ${walletId} and stripe_item_id = ${`si_smoke_orgaddon_${tag}`}`;
    check(
      "extra-org: a CANCELED rider stops counting — the cap falls straight back to the plan base (2 → 1)",
      (await orgCap(payer, auth.org_id)) === COMMUNITY_ORG_CAP,
    );
  } finally {
    await db.end();
  }
}

/**
 * Staff set the extra organisation places, at the wire: POST /api/admin/orgs/[id]/extra-org-places.
 *
 * KEYLESS (always): only a superadmin may call it (a support member and a customer are refused 401, before the body is read); a
 * reason is required (400); a group with no live paid subscription is refused 409 with nothing written — no audit row, no email.
 *
 * STRIPE (only with a test-mode STRIPE_SECRET_KEY, a target server started on this machine (`stripeArmGate`) and the Pro catalog synced in that sandbox; skips cleanly otherwise, the
 * registration suites' convention): a real sandbox subscription on Pro monthly is linked to a fresh Pro group. Before staff touch it,
 * two customers are refused and the subscription's items are read back unchanged — the bill's own payer on the places route (401,
 * staff-only) and a co-owner who does not pay on the payer-gated seats route (403, `requireBillingOwner`): without either gate the
 * request would change this real subscription, so the read-back is a witness that can fail. Then staff set one place,
 * and the server answers charged on the next invoice; exactly one `extra_org_places_set` audit row (with the reason) and one
 * `extra_org_places_changed` email row (for that row) exist; a second identical save writes neither. The sandbox customer (and its
 * subscription with it) is deleted at the end.
 */
export async function extraOrgPlacesStaffSuite(): Promise<void> {
  const db = smokeDb();
  let checks = 0;
  const count = (label: string, cond: boolean) => {
    checks += 1;
    check(label, cond);
  };
  const auditsOf = async (orgId: string) =>
    db<{ id: string; detail: { reason?: string; charged?: boolean; next?: number } }[]>`
      select id, detail from staff_audit_log
       where action = 'extra_org_places_set' and target_type = 'org' and target_id = ${orgId}`;
  try {
    const staffEmail = `delivered+places_staff_${tag}@resend.dev`;
    const staff = newSession();
    await signIn(staff, staffEmail);
    const supportEmail = `delivered+places_support_${tag}@resend.dev`;
    const support = newSession();
    await signIn(support, supportEmail);
    const payerEmail = `delivered+places_payer_${tag}@resend.dev`;
    const payer = newSession();
    const auth = await signIn(payer, payerEmail);
    await setStaff(staffEmail, "superadmin");
    await db`update users set is_staff = true, staff_role = 'support' where email = ${supportEmail}`;
    const path = `/api/admin/orgs/${auth.org_id}/extra-org-places`;

    // --- KEYLESS ---------------------------------------------------------------------------------------------------------------
    count("places: support staff are refused (401)", (await raw(support, path, "POST", { count: 1, reason: "smoke support" })).status === 401);
    count("places: a customer is refused (401)", (await raw(payer, path, "POST", { count: 1, reason: "smoke customer" })).status === 401);
    count("places: a superadmin without a reason is refused (400)", (await raw(staff, path, "POST", { count: 1 })).status === 400);
    // The payer's own org starts on a community group: no live subscription to put a place on.
    const notLive = await raw(staff, path, "POST", { count: 1, reason: "smoke not live" });
    count(
      "places: a group with no live paid subscription is refused 409 with the shared copy",
      notLive.status === 409 && notLive.json.error === "Extra organisations require an active paid subscription.",
    );
    count("places: nothing refused wrote an audit row", (await auditsOf(auth.org_id)).length === 0);

    // --- STRIPE --------------------------------------------------------------------------------------------------------------
    const gate = stripeArmGate(BASE, process.env.STRIPE_SECRET_KEY);
    if (!gate.ok) {
      // A SKIP, never a pass (stripe-target.ts): a Stripe arm that did not run proved nothing, and `count(…, true)` would report it as proven.
      skip(`places: Stripe arm skipped (${gate.why})`);
      return;
    }
    const stripe = await smokeStripe();
    const [planPrice] = (await stripe.prices.list({ lookup_keys: ["seazn_pro_monthly"], active: true, limit: 1 })).data;
    const [riderPrice] = (await stripe.prices.list({ lookup_keys: ["seazn_extra_org_pro_monthly"], active: true, limit: 1 })).data;
    if (!planPrice || !riderPrice) {
      skip("places: Stripe arm skipped (the Pro catalog is not synced in this sandbox)");
      return;
    }
    const customer = await stripe.customers.create({ email: payerEmail, name: `Places smoke ${tag}` });
    try {
      await stripe.paymentMethods.attach("pm_card_visa", { customer: customer.id });
      const pms = await stripe.paymentMethods.list({ customer: customer.id, type: "card", limit: 1 });
      await stripe.customers.update(customer.id, { invoice_settings: { default_payment_method: pms.data[0].id } });
      const sub = await stripe.subscriptions.create({ customer: customer.id, items: [{ price: planPrice.id, quantity: 1 }] });
      await setPlan(auth.org_id, "pro", payer);
      const [org] = await db<{ subscription_id: string }[]>`select subscription_id from organizations where id = ${auth.org_id}`;
      await db`
        update subscriptions
           set stripe_subscription_id = ${sub.id}, stripe_customer_id = ${customer.id}, status = 'active', plan_key = 'pro',
               extra_org_places_paid = 0
         where id = ${org.subscription_id}`;

      // --- customers refused, on a REAL subscription: its items are read back, not a table the route never writes ----------------
      const itemsNow = async () =>
        (await stripe.subscriptions.retrieve(sub.id)).items.data.map((it) => `${it.price.id}:${it.quantity}`).sort();
      const untouched = await itemsNow();
      count("places: premise — the real subscription holds its plan item alone", untouched.length === 1 && untouched[0] === `${planPrice.id}:1`);
      payer.cookies["seazn_org"] = auth.org_id;
      const payerTry = await raw(payer, "/api/billing/extra-orgs", "POST", { count: 1, reason: `smoke payer ${tag}` });
      count("places: the bill's own payer is refused 401 on /api/billing/extra-orgs (staff-only)", payerTry.status === 401);
      count(
        "places: ...and the payer's real subscription is untouched (no rider), with no audit row",
        JSON.stringify(await itemsNow()) === JSON.stringify(untouched) && (await auditsOf(auth.org_id)).length === 0,
      );
      // An owner of the payer's organisation who does not pay its bill, on a payer-gated route: requireBillingOwner's 403.
      const coOwnerEmail = `delivered+places_coowner_${tag}@resend.dev`;
      const coOwner = newSession();
      await signIn(coOwner, coOwnerEmail);
      const [coRow] = await db<{ id: string }[]>`select id from users where email = ${coOwnerEmail}`;
      await db`insert into org_members (org_id, user_id, role) values (${auth.org_id}, ${coRow.id}, 'owner')`;
      coOwner.cookies["seazn_org"] = auth.org_id;
      const seatsTry = await raw(coOwner, "/api/billing/extra-seats", "POST", { seats: 1 });
      count(
        "places: an owner who does not pay the bill is refused 403 on the payer-gated seats route, with the payer gate's own reason",
        seatsTry.status === 403 &&
          seatsTry.json.error === "Only the person who pays for this billing group can manage its subscription.",
      );
      count("places: ...and the real subscription is still untouched (no seat item)", JSON.stringify(await itemsNow()) === JSON.stringify(untouched));

      const first = await raw(staff, path, "POST", { count: 1, reason: `smoke ${tag}` });
      const data = first.json.data as { charged?: boolean; timing?: string; previous?: number; extraOrgs?: number } | undefined;
      count(
        "places: a superadmin's first place on a live monthly bill is charged on the next invoice",
        first.status === 200 && data?.charged === true && data.timing === "next_invoice" && data.previous === 0 && data.extraOrgs === 1,
      );
      const audits = await auditsOf(auth.org_id);
      count(
        "places: exactly one audit row, carrying the reason and the charge",
        audits.length === 1 && audits[0].detail.reason === `smoke ${tag}` && audits[0].detail.charged === true,
      );
      const emails = audits.length
        ? await db<{ id: string }[]>`
            select id from email_outbox
             where kind = 'extra_org_places_changed' and ref_type = 'extra_org_places' and ref_id = ${audits[0].id}`
        : [];
      count("places: exactly one payer email for that change", emails.length === 1);
      const live = await stripe.subscriptions.retrieve(sub.id);
      const rider = live.items.data.filter((it) => it.price.id === riderPrice.id);
      count("places: Stripe holds one rider item at quantity 1", rider.length === 1 && rider[0].quantity === 1);

      // SEQUENCE: the same save again changes nothing.
      const again = await raw(staff, path, "POST", { count: 1, reason: `smoke ${tag} again` });
      count(
        "places: a second identical save charges nothing and writes no second audit row",
        again.status === 200 && (again.json.data as { charged?: boolean }).charged === false && (await auditsOf(auth.org_id)).length === 1,
      );
    } finally {
      // Deleting the sandbox customer cancels its subscription with it.
      await stripe.customers.del(customer.id).catch(() => undefined);
    }
  } finally {
    // The staff user stays a staff ACTOR in the audit log (cleanup keeps such users); it must not stay a superadmin.
    await setStaff(`delivered+places_staff_${tag}@resend.dev`, null).catch(() => undefined);
    await db`update users set is_staff = false, staff_role = null where email = ${`delivered+places_support_${tag}@resend.dev`}`;
    // The five keyless checks always run, so a skipped Stripe arm (which is not a check) still leaves five.
    check(`places: anti-vacuity — ${checks} checks ran`, checks >= 5);
    await db.end();
  }
}
