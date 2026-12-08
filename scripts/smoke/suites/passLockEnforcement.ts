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
  await passEndsNothingStops();
}

/**
 * Event Pass programme C4 (owner, 2026-12-08): the pass ending stops nothing that is under way, over real HTTP. Two of the three places that
 * used to stop something (the third, a sponsor paying a sent invoice, needs Stripe and is a vitest case): a ladder that exists keeps taking
 * challenges, and a save point from a division that holds more than the plan keeps replaces only the oldest.
 *
 * Each is a PAIR: what stays refused is asserted beside what no longer is, because a gate removed for everything passes the case alone.
 * Its own organisation, so the competition cap the suite above fills does not apply. The pass is made to end by dating its row (the clock
 * is the database's), the same forging the unit suites use.
 */
async function passEndsNothingStops(): Promise<void> {
  const s = newSession();
  const orgId = (await signIn(s, `delivered+passends_${tag}@resend.dev`)).org_id;
  const featureKey = (r: V1Res) => (r.json.error as { feature_key?: string } | undefined)?.feature_key;
  const GENERIC = { resultMode: "score", allowDraws: true, points: { w: 3, d: 1, l: 0 }, progressScore: false };
  const comp = v1data<{ id: string }>(
    await v1(s, "/api/v1/competitions", "POST", { name: `Pass Ends ${tag}`, ends_on: "2030-12-31", visibility: "private" }),
  );
  await grantPass(orgId, comp.id, "event_pass");
  const db = smokeDb();
  try {
    // First match 31 days ago: the 30 days are over.
    const endPass = (competitionId: string) => db`
      update competition_passes
         set purchased_at = now() - interval '1000 hours', clock_started_at = now() - interval '744 hours', safety_stop_at = now() + interval '1160 hours'
       where competition_id = ${competitionId}`;
    const division = async (competitionId: string, name: string) =>
      v1data<{ id: string }>(
        await v1(s, `/api/v1/competitions/${competitionId}/divisions`, "POST", { name, sport_key: "generic", variant_key: "score", config: GENERIC }),
      );
    // What community keeps, read from the resolver and never typed.
    const ent = (await call(s, `/api/orgs/${orgId}/entitlements`)) as { entitlements: Record<string, { limit?: number | null }> };
    const plan = ent.entitlements["schedule.checkpoints.max"]?.limit;

    // --- a ladder that exists keeps taking challenges
    const ladderDiv = await division(comp.id, "Ladder");
    await v1(s, `/api/v1/divisions/${ladderDiv.id}/entrants`, "POST",
      Array.from({ length: 5 }, (_, i) => ({ kind: "individual", display_name: `Rung ${i + 1}`, seed: i + 1 })));
    const players = v1data<{ id: string; display_name: string }[]>(await v1(s, `/api/v1/divisions/${ladderDiv.id}/entrants`, "GET"))
      .sort((a, b) => a.display_name.localeCompare(b.display_name));
    const ladder = await v1(s, `/api/v1/divisions/${ladderDiv.id}/stages`, "POST", [{ seq: 1, kind: "ladder", name: "Club ladder", config: { challengeRange: 3 } }]);
    const stageId = v1data<{ id: string }[]>(ladder)[0]?.id;
    await v1(s, `/api/v1/divisions/${ladderDiv.id}/start`, "POST");
    const challenge = (challenger: number, opponent: number) =>
      v1(s, `/api/v1/stages/${stageId}/challenges`, "POST", { challenger_id: players[challenger]?.id, opponent_id: players[opponent]?.id });
    const before = await challenge(1, 0);
    await endPass(comp.id);
    const after = await challenge(2, 1);
    const afterAgain = await challenge(3, 2);
    check(
      "pass ends/ladder: a challenge on a ladder that exists still lands after the pass ended (201, twice) - it was 402 formats.advanced",
      ladder.status === 201 && before.status === 201 && after.status === 201 && afterAgain.status === 201,
    );
    const other = await division(comp.id, "Second ladder division");
    const newLadder = await v1(s, `/api/v1/divisions/${other.id}/stages`, "POST", [{ seq: 1, kind: "ladder", name: "New ladder", config: { challengeRange: 3 } }]);
    check(
      "pass ends/ladder: ...and a NEW ladder stage is still refused (402 formats.advanced)",
      newLadder.status === 402 && featureKey(newLadder) === "formats.advanced",
    );

    // --- a save point from a division that holds more than the plan keeps replaces only the oldest
    // Its own competition, so the answer the resolver cached for the ladder's competition while its pass ran is not read again.
    const comp2 = v1data<{ id: string }>(
      await v1(s, "/api/v1/competitions", "POST", { name: `Pass Ends Save Points ${tag}`, ends_on: "2030-12-31", visibility: "private" }),
    );
    await grantPass(orgId, comp2.id, "event_pass");
    const spDiv = await division(comp2.id, "Save points");
    const manual = async () =>
      (v1data<{ label: string; kind?: string }[]>(await v1(s, `/api/v1/divisions/${spDiv.id}/checkpoints`, "GET")))
        .filter((r) => (r.kind ?? "manual") === "manual").map((r) => r.label);
    const HELD = 5;
    for (let i = 1; i <= HELD; i++) await v1(s, `/api/v1/divisions/${spDiv.id}/checkpoints`, "POST", { label: `sp ${i} ${tag}` });
    const heldBefore = await manual();
    await endPass(comp2.id);
    const sixth = await v1(s, `/api/v1/divisions/${spDiv.id}/checkpoints`, "POST", { label: `sp 6 ${tag}` });
    const evicted = (sixth.json.data as { evicted?: { label?: string; limit?: number } } | undefined)?.evicted;
    const heldAfter = await manual();
    check(
      "pass ends/save points: premise - the plan keeps fewer than the division holds",
      typeof plan === "number" && heldBefore.length === HELD && plan < HELD,
    );
    check(
      "pass ends/save points: a new one replaces ONLY the oldest - five held, it leaves five (it used to delete down to the plan's figure), and names that one and the plan's figure",
      sixth.status === 201 && heldAfter.length === HELD && !heldAfter.includes(`sp 1 ${tag}`) && heldAfter.includes(`sp 6 ${tag}`) &&
        evicted?.label === `sp 1 ${tag}` && evicted?.limit === plan,
    );
  } finally {
    await db.end();
  }
}
