// Shared state and helpers (pass/fail counters, check, sessions, the HTTP/DB helpers, tag): see the header of that file.
import { newSession, raw, call, check, signIn, tag, smokeDb, setPlan, insertEntitlementOverride } from "../harness.ts";

/**
 * A ride-out bill takes no new
 * organisation, proven at the wire.
 *
 * A ride-out is what `POST /api/billing/group/detach` with `mode: "ride_out"`
 * mints for an organisation leaving a paying group: the old plan, status
 * `active`, `comped_until` = the group's period end, and NO Stripe
 * subscription. It has no seat billing, so it takes no organisation: an attach
 * into it is refused.
 *
 * The ride-out is seeded through the REAL detach route (the producer), the
 * refusal is read through the REAL attach route (the consumer), and the
 * listing the create-org form filters on is read through
 * `GET /api/billing/groups`. Only the paying group the org rides out FROM is
 * seeded by SQL, because buying a plan is checkout's job and needs Stripe.
 *
 * Positive pair: the SAME organisation attaches into an open community bill of
 * the same payer, so the refusal is the closed-bill rule and not a blanket
 * "this payer cannot attach".
 *
 * A second case rides on the same fixture: a `ride_out` from a PAST_DUE bill lands the
 * org on Community with no comp — the server half of the past-due remove
 * dialog, which now says exactly that (and sends `release`).
 *
 * Own user, own groups; keyless-safe, no Stripe call (every group here is
 * non-live, so syncGroupQuantity returns before its first Stripe touch).
 */
export async function billingGroupsAttachSuite(): Promise<void> {
  // The exact copy attachOrgToGroup refuses with (server/usecases/billing-groups.ts).
  const CLOSED = "This bill has no card subscription, so it can't take another organisation.";
  let ran = 0;
  const c = (label: string, ok: boolean) => {
    ran++;
    check(`billing-groups-attach: ${label}`, ok);
  };

  const email = `delivered+bgattach_${tag}@resend.dev`;
  const payer = newSession();
  const auth = await signIn(payer, email);
  const orgA = auth.org_id;
  // Pro lifts the PERSON cap (orgs.max_owned) so the payer may own the extra
  // organisations below; it also makes A's own group the paying group.
  await setPlan(orgA, "pro", payer);

  const mkOrg = async (label: string) =>
    ((await call(payer, "/api/orgs", "POST", { name: `BG Attach ${label} ${tag}` })) as { id: string }).id;
  const orgB = await mkOrg("B");
  const orgC = await mkOrg("C");

  const db = smokeDb();
  try {
    const groupOf = async (orgId: string) =>
      (
        await db<{ subscription_id: string }[]>`
          select subscription_id from organizations where id = ${orgId}`
      )[0].subscription_id;
    const countOn = async (groupId: string) =>
      (
        await db<{ n: number }[]>`
          select count(*)::int as n from organizations
           where subscription_id = ${groupId} and deleted_at is null`
      )[0].n;

    // --- the paying group G: A's, Pro, active, a period end to ride out to ---
    const groupG = await groupOf(orgA);
    const periodEnd = new Date(Date.now() + 20 * 86_400_000).toISOString();
    await db`
      update subscriptions set current_period_end = ${periodEnd}, quantity_paid = 2
       where id = ${groupG}`;
    // B joins G by SQL: an attach into G would itself be refused now (Pro with
    // no Stripe is the comp shape), and this suite's subject is the ride-out.
    await db`update organizations set subscription_id = ${groupG} where id = ${orgB}`;
    c("premise: the paying group holds A and B", (await countOn(groupG)) === 2);

    // --- the producer: B rides out through the real detach route ----------
    const detached = await raw(payer, "/api/billing/group/detach", "POST", {
      org_id: orgB,
      mode: "ride_out",
    });
    const groupR = (detached.json.data as { subscription_id?: string } | undefined)?.subscription_id ?? "";
    c("detach ride_out answers 200 with B's new group", detached.status === 200 && !!groupR);
    const [rideOut] = await db<
      { plan_key: string; status: string; stripe_subscription_id: string | null; comped_until: string | null }[]
    >`
      select plan_key, status, stripe_subscription_id, comped_until::text
        from subscriptions where id = ${groupR}`;
    c(
      "premise: the detach minted the ride-out shape (pro, active, no Stripe, comped until the period end)",
      rideOut?.plan_key === "pro" &&
        rideOut.status === "active" &&
        rideOut.stripe_subscription_id === null &&
        rideOut.comped_until !== null,
    );

    // --- the listing the create-org form filters on -----------------------
    const listed = (await call(payer, "/api/billing/groups")) as {
      id: string;
      accepts_orgs: boolean;
      max_orgs: number | null;
      stripe_subscription_id?: unknown;
    }[];
    const rRow = listed.find((g) => g.id === groupR);
    c(
      "GET /api/billing/groups reports the ride-out closed, capped at the one org it holds",
      rRow?.accepts_orgs === false && rRow.max_orgs === 1,
    );
    c(
      "...and never ships the Stripe id it decided that from",
      listed.length > 0 && listed.every((g) => !("stripe_subscription_id" in g)),
    );

    // --- the consumer: an attach into the ride-out is refused, twice ------
    const qtyBefore = (
      await db<{ q: number }[]>`select quantity_paid as q from subscriptions where id = ${groupR}`
    )[0].q;
    for (const attempt of [1, 2]) {
      const refused = await raw(payer, "/api/billing/group/attach", "POST", {
        org_id: orgA,
        subscription_id: groupR,
      });
      c(
        `attach #${attempt} into the ride-out is refused 409 with the courtesy-period copy`,
        refused.status === 409 && refused.json.error === CLOSED,
      );
    }
    c("the refusal moved nothing: A is still on its paying group", (await groupOf(orgA)) === groupG);
    c("the ride-out still holds exactly one organisation", (await countOn(groupR)) === 1);
    c(
      "the ride-out's seat count did not move",
      (await db<{ q: number }[]>`select quantity_paid as q from subscriptions where id = ${groupR}`)[0].q ===
        qtyBefore,
    );

    // --- positive pair: the same org into an OPEN bill of the same payer ---
    // C was born on its own community group. Community's cap is 1, so lift it
    // on C (groupOrgLimit resolves through the group's oldest org) — the cap is
    // not this suite's subject, the closed rule is.
    const groupC = await groupOf(orgC);
    await insertEntitlementOverride(payer, orgC, "orgs.max_owned", 5);
    const openRow = ((await call(payer, "/api/billing/groups")) as { id: string; accepts_orgs: boolean }[]).find(
      (g) => g.id === groupC,
    );
    c("premise: C's community bill is listed open", openRow?.accepts_orgs === true);
    const accepted = await raw(payer, "/api/billing/group/attach", "POST", {
      org_id: orgA,
      subscription_id: groupC,
    });
    c(
      "the SAME attach into an open community bill succeeds — the 409 above is the closed-bill rule",
      accepted.status === 200 && (await groupOf(orgA)) === groupC,
    );
    // What the route reports is what the dialog states.
    // A bill that bills nothing charged nothing and names no timing, so no
    // "charged now" / "next invoice" copy can follow it. (The charged monthly
    // and yearly attaches need Stripe; this suite is keyless — the live sandbox
    // run drives them.)
    const acceptedData = accepted.json.data as { charged?: unknown; timing?: unknown } | undefined;
    c(
      "...and reports charged false with no timing: a bill that bills nothing names no charge",
      acceptedData?.charged === false && acceptedData !== undefined && !("timing" in acceptedData),
    );

    // --- a past_due bill hands out no paid period ---------------
    // The server half of what the past-due remove dialog now tells the payer
    // ("moves to Community now"). C's bill, holding C and A, becomes a past_due
    // Pro bill with a period end still ahead — everything a ride_out would
    // inherit — but no Stripe id, so the detach's post-commit sync stays
    // keyless. The discriminator is B's ride_out above: the same request from
    // an ACTIVE bill minted Pro to its period end.
    await db`
      update subscriptions set plan_key = 'pro', status = 'past_due', current_period_end = ${periodEnd}
       where id = ${groupC}`;
    c(
      "premise: C's bill is past_due Pro with a period end ahead, holding A and C",
      (
        await db<{ plan_key: string; status: string }[]>`
          select plan_key, status from subscriptions where id = ${groupC} and current_period_end is not null`
      )[0]?.status === "past_due" && (await countOn(groupC)) === 2,
    );
    const pastDue = await raw(payer, "/api/billing/group/detach", "POST", { org_id: orgA, mode: "ride_out" });
    const groupP = (pastDue.json.data as { subscription_id?: string } | undefined)?.subscription_id ?? "";
    c("detach ride_out from the past_due bill answers 200 with A's new group", pastDue.status === 200 && !!groupP);
    const [landed] = await db<{ plan_key: string; comped_until: string | null }[]>`
      select plan_key, comped_until::text from subscriptions where id = ${groupP}`;
    c(
      "...and A lands on Community now, with no comp: a bill that is not paying hands nothing on",
      landed?.plan_key === "community" && landed.comped_until === null,
    );
  } finally {
    await db.end();
  }

  check(`billing-groups-attach: ran ${ran} of 16 checks (fewer means one was skipped)`, ran === 16);
}
