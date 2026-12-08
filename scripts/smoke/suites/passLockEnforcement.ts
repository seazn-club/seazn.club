// Shared state and helpers (pass/fail counters, check, sessions, the HTTP/DB helpers, tag): see the header of that file.
import { newSession, raw, call, check, signIn, tag, grantPass, smokeDb, type V1Res, v1, v1data } from "../harness.ts";

/**
 * The two enforcement sites that read the Event Pass outside the entitlement resolver, over real HTTP: the active-competition count and
 * the checkout. `passGrantsSuite` covers the resolver itself; #347 and #353 survived because the rule was right there and these two sites
 * never asked it.
 *
 * Both legs are PAIRS, because "refuses everything" passes a refusal on its own: the same competition whose pass has an hour left is still
 * out of the count, and the same competition reopened can be sold a pass again.
 *
 * Keyless: the quota leg is pure app SQL, and the checkout leg asserts the refusal STATUS rather than a completed purchase, so it never
 * needs Stripe.
 */
export async function passLockEnforcementSuite(): Promise<void> {
  const featureKey = (r: V1Res) =>
    (r.json.error as { feature_key?: string } | undefined)?.feature_key;
  // Long past on any calendar: what the two legs below show is that this date alone decides nothing.
  const PAST_END_DATE = "2024-12-15";

  const s = newSession();
  const orgId = (await signIn(s, `delivered+passlock_${tag}@resend.dev`)).org_id;
  // READ, never typed. This was `const COMMUNITY_COMP_CAP = 10` on a comment
  // citing V319; entitlements v18 (V393) cut `competitions.max_active` on
  // community, so the fixture loop below 402'd on a create, threw on
  // `v1data(...).id` and ABORTED the entire run from here down — which is a
  // large part of why nobody had a green smoke on this branch. The figure has
  // moved more than once since; the next move must not cost another run.
  const capEnt = (await call(s, `/api/orgs/${orgId}/entitlements`)) as {
    entitlements: Record<string, { limit?: number | null }>;
  };
  const resolvedCompCap = capEnt.entitlements["competitions.max_active"]?.limit;
  check(
    "pass lock/quota: community resolves a FINITE competitions.max_active to fill",
    typeof resolvedCompCap === "number" && resolvedCompCap >= 2,
  );
  const COMMUNITY_COMP_CAP = typeof resolvedCompCap === "number" ? resolvedCompCap : 0;
  const mkComp = async (name: string) =>
    v1data<{ id: string }>(
      await v1(s, "/api/v1/competitions", "POST", { ends_on: "2030-12-31", name: `${name} ${tag}`, visibility: "unlisted" }),
    );

  const db = smokeDb();
  try {
    // Fill the org to its cap: one live competition per place the plan gives,
    // the last one carrying a pass. Creating the last is itself legal (the
    // others + this one = the cap).
    const ids: string[] = [];
    for (let i = 0; i < COMMUNITY_COMP_CAP; i++) ids.push((await mkComp(`Lock Quota ${i}`)).id);
    const passed = ids[COMMUNITY_COMP_CAP - 1];
    await grantPass(orgId, passed, "event_pass");
    check(
      `pass lock/quota: fixture built — ${COMMUNITY_COMP_CAP} live competitions on a community org, the last one passed`,
      ids.length === COMMUNITY_COMP_CAP,
    );

    // === OVER: the pass's 90 days ran out an hour ago and nothing in the
    // competition was ever started, so it is back inside the quota and the org
    // is genuinely full. Nothing retires such a competition, which is what made
    // the free slot permanent rather than transient.
    await db`update competition_passes set purchased_at = now() - interval '2161 hours', safety_stop_at = now() - interval '1 hour'
              where competition_id = ${passed}`;
    const overCap = await v1(s, "/api/v1/competitions", "POST", { ends_on: "2030-12-31",
      name: `Lock Quota Over ${tag}`,
      visibility: "unlisted",
    });
    check(
      "pass lock/quota: an ended pass stops buying its competition out of competitions.max_active — the next create 402s (#347)",
      overCap.status === 402 && featureKey(overCap) === "competitions.max_active",
    );

    // === AN HOUR LEFT, on a competition whose end date is long past: the pass
    // still applies, so the competition is still exempt and there is room. The
    // end date is the half that fails if it ever decides this again.
    await db`update competition_passes set purchased_at = now() - interval '2159 hours', safety_stop_at = now() + interval '1 hour'
              where competition_id = ${passed}`;
    await db`update competitions set ends_on = ${PAST_END_DATE} where id = ${passed}`;
    const stillLive = await v1(s, "/api/v1/competitions", "POST", { ends_on: "2030-12-31",
      name: `Lock Quota Boundary ${tag}`,
      visibility: "unlisted",
    });
    check(
      "pass lock/quota: a pass with an hour left still buys its competition out, long past its end date — the same create succeeds (201)",
      stillLive.status === 201,
    );

    // === #353 — the checkout route refuses to SELL a pass for a competition
    // that is over. Its own org and its own competition: an org that already
    // holds a pass is refused for a different reason, and a refusal that fires
    // for the wrong reason proves nothing.
    const buyer = newSession();
    await signIn(buyer, `delivered+passsell_${tag}@resend.dev`);
    const buyComp = v1data<{ id: string }>(
      await v1(buyer, "/api/v1/competitions", "POST", { ends_on: "2030-12-31",
        name: `Lock Sell ${tag}`,
        visibility: "unlisted",
      }),
    );
    const finished = await v1(buyer, `/api/v1/competitions/${buyComp.id}`, "PATCH", { status: "completed" });
    const sellEnded = await raw(buyer, "/api/billing/pass-checkout", "POST", {
      competition_id: buyComp.id,
    });
    check(
      "pass lock/sell: buying a pass for a completed competition is REFUSED with 410 (#353)",
      finished.status === 200 && sellEnded.status === 410,
    );
    const [minted] = await db<{ n: number }[]>`
      select count(*)::int as n from competition_passes where competition_id = ${buyComp.id}`;
    check("pass lock/sell: ...and nothing was minted", minted?.n === 0);

    // The pair again, and deliberately NOT asserted as 200: with no Stripe key
    // this route cannot reach a session, so what is asserted is that it does not
    // reach the refusal. A gate that 410s everything passes the case above on
    // its own. Reopened AND long past its end date: an event that overran its
    // planned end is still being played, and a pass bought now is worth 30 days.
    const reopened = await v1(buyer, `/api/v1/competitions/${buyComp.id}`, "PATCH", { status: "live" });
    await db`update competitions set ends_on = ${PAST_END_DATE} where id = ${buyComp.id}`;
    const sellReopened = await raw(buyer, "/api/billing/pass-checkout", "POST", {
      competition_id: buyComp.id,
    });
    check(
      `pass lock/sell: reopened, and long past its end date, it can be bought for again — whatever else happens, it is not the 410 (got ${sellReopened.status})`,
      reopened.status === 200 && sellReopened.status !== 410,
    );
  } finally {
    await db.end();
  }
}
