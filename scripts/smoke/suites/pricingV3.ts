// Shared state and helpers (pass/fail counters, check, sessions, the HTTP/DB helpers, tag): see the header of that file.
import {
  newSession, raw, call, check, signIn, tag, grantPass, renderedAttr, html, v1, v1data, setPlan, planCap, passRungBeatsPlan, smokeDb,
} from "../harness.ts";

/**
 * Run a pass past its 90 days, directly via SQL (v17 gap #301).
 *
 * Same disposable-DB, SQL-flip convention as grantPass/setPlan, and for the
 * same reason: the thing under test is what every SURFACE says once the
 * resolver stops honouring a pass, and no journey through the product makes 90
 * days pass. The pass ROW stays — that is the whole point of the gap: the row
 * outlives its own usefulness.
 */
async function endPass(competitionId: string): Promise<void> {
  const sql = smokeDb();
  try {
    await sql`
      update competition_passes set purchased_at = now() - interval '2161 hours', safety_stop_at = now() - interval '1 hour'
       where competition_id = ${competitionId}`;
  } finally {
    await sql.end();
  }
}

/** PROMPT-36 (v3/07 §2–3): the plan matrix v3 + Event Pass, free → pass →
 *  pro → downgrade, on a fresh community owner. */
export async function pricingV3Suite(): Promise<void> {
  const genericDivision = {
    sport_key: "generic",
    variant_key: "score",
    config: { points: { w: 3, d: 1, l: 0 }, progressScore: false },
  };
  const buyer = newSession();
  const who = await signIn(buyer, `delivered+pass_${tag}@resend.dev`);
  const orgId = who.org_id;

  // Free caps, READ from `plan_entitlements` (the matrix has been re-cut more than once; a typed figure here went stale each time).
  // Community runs up to `competitions.max_active` live competitions with `divisions.per_competition.max` divisions inside each.
  // The pass lifts the per-competition DIVISION cap — that is the boundary this test drives. Three competitions are made below
  // and community allows two live at once, which holds only because compA's pass (granted before the third is created) buys it
  // out of the count: the order of the steps is part of the test.
  const communityDivCap = await planCap("community", "divisions.per_competition.max");
  const passDivCap = await planCap("event_pass", "divisions.per_competition.max");
  check(
    `p36: premise — the pass's division cap (${passDivCap}) is past community's (${communityDivCap}) by more than the one step the checks below take`,
    passDivCap > communityDivCap + 1,
  );
  const compA = v1data<{ id: string; slug: string }>(
    await v1(buyer, "/api/v1/competitions", "POST", { ends_on: "2030-12-31",
      name: `Pass Cup ${tag}`,
    }),
  );
  const secondComp = await v1(buyer, "/api/v1/competitions", "POST", { ends_on: "2030-12-31",
    name: `Second Cup ${tag}`,
  });
  check("p36: 2nd active competition allowed on free", secondComp.status === 201);
  for (let n = 1; n <= communityDivCap; n++) {
    const d = await v1(buyer, `/api/v1/competitions/${compA.id}/divisions`, "POST", {
      name: `Div ${n}`,
      ...genericDivision,
    });
    check(`p36: free org creates div ${n}`, d.status === 201);
  }
  const divOverBlocked = await v1(buyer, `/api/v1/competitions/${compA.id}/divisions`, "POST", {
    name: `Div ${communityDivCap + 1}`,
    ...genericDivision,
  });
  check(`p36: division ${communityDivCap + 1} blocked on free (402, community's cap is ${communityDivCap})`, divOverBlocked.status === 402);

  // Event Pass on comp A lifts ITS per-competition caps — the division it
  // just refused now lands.
  await grantPass(orgId, compA.id, "event_pass");
  const divOver = await v1(buyer, `/api/v1/competitions/${compA.id}/divisions`, "POST", {
    name: `Div ${communityDivCap + 1}`,
    ...genericDivision,
  });
  check("p36: pass lifts division cap on the passed comp", divOver.status === 201);
  const compB = v1data<{ id: string }>(
    await v1(buyer, "/api/v1/competitions", "POST", { ends_on: "2030-12-31",
      name: `Sibling Cup ${tag}`,
    }),
  );
  check("p36: a sibling competition is created (compA's pass bought it out of the live-competition count)", !!compB.id);

  // …while the sibling competition — no pass — stays on the community DIVISION
  // cap, proving the pass is scoped to comp A and not the org.
  let sibFilled = 0;
  for (let n = 1; n <= communityDivCap; n++) {
    const r = await v1(buyer, `/api/v1/competitions/${compB.id}/divisions`, "POST", {
      name: `S${n}`,
      ...genericDivision,
    });
    if (r.status === 201) sibFilled++;
  }
  const sibBlocked = await v1(buyer, `/api/v1/competitions/${compB.id}/divisions`, "POST", {
    name: `S${communityDivCap + 1}`,
    ...genericDivision,
  });
  check(
    `p36: sibling comp takes its ${communityDivCap} (got ${sibFilled}) and is then still community-capped (402)`,
    sibFilled === communityDivCap && sibBlocked.status === 402,
  );

  // A Pro org may buy a pass exactly when the pass beats Pro somewhere (v17 #327) — the route refuses on coverage ("already
  // includes everything") before Stripe otherwise. Which of the two is DATA: worked out from the catalogue, so the answer moves
  // with the matrix instead of asserting that Pro always makes a pass pointless (it stopped when the pass out-ran Pro on
  // divisions and the card fee). A sale that is allowed through may 503 on an unsynced price here; only the coverage gate's own
  // answer is asserted. passGrants drives a paid purchase through the webhook; this is the same gate on the path the buyer takes.
  await setPlan(orgId, "pro", buyer);
  const proBuy = await raw(buyer, "/api/billing/pass-checkout", "POST", {
    competition_id: compB.id,
  });
  const passBeatsPro = await passRungBeatsPlan("event_pass", "pro");
  const proRefusedOnCoverage =
    proBuy.status === 400 && (proBuy.json.error ?? "").includes("already includes everything");
  check(
    `p36: pass purchase on Pro is ${passBeatsPro ? "NOT refused on coverage (the pass beats Pro per the catalogue)" : "refused on coverage (the pass beats Pro nowhere)"} (got ${proBuy.status} ${proBuy.json.error ?? ""})`,
    proRefusedOnCoverage === !passBeatsPro,
  );
  const sibUnderPro = await v1(buyer, `/api/v1/competitions/${compB.id}/divisions`, "POST", {
    name: `S${communityDivCap + 1}`,
    ...genericDivision,
  });
  check("p36: pro lifts the sibling comp", sibUnderPro.status === 201);

  // Downgrade: the pass survives — comp A keeps its division headroom (its pass cap, past community's).
  await setPlan(orgId, "community", buyer);
  const afterDowngrade = await v1(buyer, `/api/v1/competitions/${compA.id}/divisions`, "POST", {
    name: `Div ${communityDivCap + 2}`,
    ...genericDivision,
  });
  check("p36: pass survives downgrade (comp A still lifted)", afterDowngrade.status === 201);

  // The upgrade page reflects the pass state.
  const [orgRow] = (await call(buyer, "/api/orgs")) as {
    id: string;
    slug: string;
  }[];
  const upgradePage = await html(buyer, `/o/${orgRow.slug}/c/${compA.slug}/upgrade`);
  check(
    "p36: upgrade page shows pass active",
    upgradePage.status === 200 && renderedAttr(upgradePage.body, "data-pass-active"),
  );

  // Finishing the competition ends nothing: the pass runs for its own 30 days.
  const finish = await v1(buyer, `/api/v1/competitions/${compA.id}`, "PATCH", { status: "completed" });
  const upgradeFinished = await html(buyer, `/o/${orgRow.slug}/c/${compA.slug}/upgrade`);
  check(
    `p301: the upgrade page still marks the pass ACTIVE on a finished competition (${finish.status}, ${upgradeFinished.status})`,
    finish.status === 200 &&
      upgradeFinished.status === 200 &&
      renderedAttr(upgradeFinished.body, "data-pass-active") &&
      !renderedAttr(upgradeFinished.body, "data-pass-ended"),
  );

  // v17 gap #301: run the pass out and prove every surface stops calling it
  // "active". The row stays, so anything still reading row existence alone keeps
  // saying active and fails here — which is exactly the defect, and the reason
  // these are integration checks rather than more unit tests: each surface
  // passed its own tests while disagreeing with the resolver.
  await endPass(compA.id);

  const upgradeEnded = await html(buyer, `/o/${orgRow.slug}/c/${compA.slug}/upgrade`);
  // Three separate checks, deliberately. The first version ANDed all three into
  // one boolean and failed in CI without saying WHICH part failed — the same
  // "reports less than it knows" defect this wave keeps finding in guards.
  //
  // All marker checks go through `renderedAttr`, never `body.includes(name)`:
  // the flight payload carries the prop NAME in both states (see its doc), so a
  // bare-name check passed here in the wrong state and failed in the right one.
  check(
    `p301: the upgrade page still renders for a finished competition (got ${upgradeEnded.status})`,
    upgradeEnded.status === 200,
  );
  check(
    "p301: upgrade page marks the pass ENDED once its window is over",
    renderedAttr(upgradeEnded.body, "data-pass-ended"),
  );
  check(
    "p301: upgrade page drops the ACTIVE marker once its window is over",
    !renderedAttr(upgradeEnded.body, "data-pass-active"),
  );

  // Match Day C7: the org home hides a finished competition until "Show finished" is on (`?finished=1`), so the page is
  // read with it on, and the card is asserted PRESENT first: without it the HELD check below passes on an empty page.
  const dashboardEnded = await html(buyer, `/o/${orgRow.slug}?finished=1`);
  check(
    "p301: the finished competition's card is on the org home with Show finished on",
    dashboardEnded.status === 200 && dashboardEnded.body.includes(`data-comp="${compA.slug}"`),
  );
  check(
    "p301: dashboard card seal shows ENDED once the window is over",
    dashboardEnded.status === 200 && renderedAttr(dashboardEnded.body, "data-pass-ended"),
  );
  check(
    "p301: dashboard card seal drops the HELD marker once the window is over",
    !renderedAttr(dashboardEnded.body, "data-pass-held"),
  );

  const billingEnded = await html(buyer, `/o/${orgRow.slug}/settings/billing`);
  check(
    "p301: billing page marks the purchase ended and does not re-offer that competition",
    billingEnded.status === 200 &&
      billingEnded.body.includes('data-pass-status="ended"') &&
      !billingEnded.body.includes(`href="/o/${orgRow.slug}/c/${compA.slug}/upgrade"`),
  );

  const rebuyEnded = await raw(buyer, "/api/billing/pass-checkout", "POST", {
    competition_id: compA.id,
  });
  check(
    "p301: re-buying an ENDED pass still 400s, with the sentence that is true in both states",
    rebuyEnded.status === 400 &&
      typeof rebuyEnded.json.error === "string" &&
      /on file/i.test(rebuyEnded.json.error),
  );
}
