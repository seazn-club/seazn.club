// Shared state and helpers (pass/fail counters, check, sessions, the HTTP/DB helpers, tag): see the header of that file.
import {
  newSession, raw, call, check, signIn, tag, PASS_RUNGS, type PassRung, type Session, grantPass, postSignedStripeWebhook,
  walletBalance, smokeDb, type V1Res, v1, v1data, setPlan, planFigure, planCap, betterCap, passRungBeatsPlan,
} from "../harness.ts";

/**
 * v17 #294 — the Event Pass **L** rung, over real HTTP.
 *
 * `passGrantsSuite` above proves WHAT an Event Pass delivers. This proves the
 * LADDER: that the rung a buyer pays for is the rung the platform stores, and
 * the rung it then enforces. Three legs, in the order the money travels.
 *
 * 1. **A paid purchase is filed as the rung that was bought.** Driven through
 *    the app's REAL webhook route with a synthetic, correctly-signed
 *    `checkout.session.completed`, because that handler is the only production
 *    writer of `competition_passes` and an embedded Stripe checkout cannot be
 *    completed headlessly. So this leg exercises `recordPassPurchase` itself —
 *    the pass row, the credit grant and the cache bust — rather than
 *    seeding the effects and admiring them. BOTH rungs are bought, on two
 *    competitions of one org: "L was stored as L" proves nothing against a
 *    writer that hardcodes L, and the M arm is what kills that mutation.
 *    Credits are asserted as a DELTA per purchase, per rung: the two rungs'
 *    grants differ by design, so a writer that credits both alike fails loudly.
 *
 * 2. **The stored rung is the enforced rung.** The two rungs state different
 *    entrant and division figures (read from `plan_entitlements`, never typed:
 *    this file once pinned L as "unlimited" and M as 128/10 and both went
 *    stale), asserted in the same passed-vs-sibling PAIR shape `passGrantsSuite`
 *    uses — except the sibling is doubled: a PASSLESS competition (community's
 *    own caps) and the OTHER rung's. A ceiling that leaks in either direction
 *    therefore fails for the right reason, and "seats past the cap" cannot be
 *    satisfied by a plan that simply has no ceiling.
 *
 * 3. **The buy route refuses what it cannot honour** — an unrecognised rung
 *    (400 from the zod enum, before any Stripe call) and a competition that
 *    already holds a pass (400, ahead of the price lookup). Both keyless.
 *
 * Plus the PRO path, which is not a formality here: a paid plan and a pass are
 * read TOGETHER, the BETTER of the two per axis. An L pass on a Pro org must
 * neither CAP Pro's own figure at L's (where Pro's is the higher one) nor fail
 * to LIFT it (where L's is). Both directions are wrong and both are asserted,
 * each against the better-of worked out from the table. That org's pass is
 * seeded with `grantPass`, which also gives the rung column's `not null default
 * 'event_pass'` landmine a live witness on every run. The buy gate is checked
 * against the same table: a rung is refused on coverage exactly when it beats
 * the plan nowhere.
 *
 * Own fresh orgs. Leg 1 needs the server's `STRIPE_WEBHOOK_SECRET` (and a
 * `STRIPE_SECRET_KEY`, which the route's verifier constructs a client from) and
 * skips cleanly without them — the same convention as `paymentMethodSuite`,
 * with the rungs seeded directly so legs 2 and 3 still run. Everything else is
 * keyless and spends no AI tokens.
 */
export async function passRungLSuite(): Promise<void> {
  const genericDiv = {
    sport_key: "generic",
    variant_key: "score",
    config: { points: { w: 3, d: 1, l: 0 }, progressScore: false },
  };
  const featureKey = (r: V1Res) =>
    (r.json.error as { feature_key?: string } | undefined)?.feature_key;
  const entrants = (n: number, from: number, label: string) =>
    Array.from({ length: n }, (_, i) => ({
      kind: "individual",
      display_name: `${label}${from + i}`,
      seed: from + i,
    }));

  // === the ladder itself ==================================================
  // Everything below reasons about "the OTHER rung", so smoke's hand-kept
  // PASS_RUNGS copy has to still be the whole truth. A third rung seeded
  // without touching this file would leave every pair assertion quietly
  // incomplete; this is the one check that notices.
  const rungsInDb = await passRungsInDb();
  check(
    `pass L/ladder: plans carries exactly the rungs smoke knows about (${PASS_RUNGS.join(", ")})`,
    rungsInDb.join(",") === [...PASS_RUNGS].sort().join(","),
  );

  const s = newSession();
  const orgId = (await signIn(s, `delivered+passl_${tag}@resend.dev`)).org_id;
  const mkComp = async (name: string) =>
    v1data<{ id: string; slug: string }>(
      await v1(s, "/api/v1/competitions", "POST", { ends_on: "2030-12-31",
        name: `${name} ${tag}`,
        visibility: "unlisted",
      }),
    );
  const mkDiv = (compId: string, name: string) =>
    v1(s, `/api/v1/competitions/${compId}/divisions`, "POST", { name, ...genericDiv });

  // The two passed competitions first, the passless one AFTER their passes: Community allows `competitions.max_active` live
  // competitions at once, and a competition an applying pass covers is bought out of that count — so a third create BEFORE
  // the passes would be refused by the plan limit, not by anything this suite is about.
  const lComp = await mkComp("Rung L");
  const mComp = await mkComp("Rung M");
  check("pass L: fixture started — one community org, the L and M competitions", !!lComp.id && !!mComp.id);

  // === Leg 1 — the money path ==============================================
  const canSignWebhooks = !!process.env.STRIPE_WEBHOOK_SECRET && !!process.env.STRIPE_SECRET_KEY;
  if (canSignWebhooks) {
    const startBalance = await walletBalance(orgId);

    const lIntent = `pi_smoke_${tag}_l`;
    const lAck = await postPaidPassWebhook({
      orgId,
      competitionId: lComp.id,
      passKey: "event_pass_l",
      paymentIntent: lIntent,
    });
    check("pass L/paid: the signed L checkout.session.completed is accepted (200)", lAck === 200);
    const lRow = await passRowFor(lComp.id);
    check(
      "pass L/paid: the purchase is FILED as the rung that was bought (pass_key event_pass_l, carrying its intent) — the $59 sale is not recorded as the $29 product",
      lRow?.pass_key === "event_pass_l" && lRow?.stripe_payment_intent === lIntent,
    );
    const afterL = await walletBalance(orgId);
    const lGrant = afterL - startBalance;
    check(
      "pass L/paid: a one-time AI credit grant fires on an L purchase",
      lGrant > 0,
    );

    const mIntent = `pi_smoke_${tag}_m`;
    const mAck = await postPaidPassWebhook({
      orgId,
      competitionId: mComp.id,
      passKey: "event_pass",
      paymentIntent: mIntent,
    });
    const mRow = await passRowFor(mComp.id);
    check(
      "pass L/paid: the same writer files an M purchase as event_pass — the rung is read from the session, not hardcoded",
      mAck === 200 && mRow?.pass_key === "event_pass" && mRow?.stripe_payment_intent === mIntent,
    );
    // PER RUNG since entitlements v18 W2 T5, and this check asserted the
    // opposite: it pinned a FLAT 25 on both rungs, with a literal, and W2 T12
    // then set L to 35. It had been red on the L leg ever since — a stale
    // assertion in the one path a customer can no longer reach, now that the L
    // rung is off sale (owner decision 2026-09-05), which is exactly why it
    // went unnoticed.
    //
    // The rungs are compared to EACH OTHER rather than to numbers. Smoke cannot
    // import the grants (no `@/` alias, no JSON import), and a literal here is
    // what rotted. They differ by design (M reads its catalogue row, L its own
    // constant), and that, not an ordering between them, is the product rule.
    const mGrant = (await walletBalance(orgId)) - afterL;
    check(
      `pass L/paid: each rung grants its OWN credit top-up — L ${lGrant}, M ${mGrant}, both positive and NOT equal`,
      mGrant > 0 && lGrant > 0 && lGrant !== mGrant,
    );
    // F6 m5 (plan-limits PR 1 gate fix): the M top-up is its catalogue row, read here from the table and not from the code that grants it.
    // "Positive and not equal to L" alone is satisfied by any figure, so a grant that stopped reading the row would stay green.
    const mRowCredits = await planCap("event_pass", "ai.credits.monthly");
    check(
      `pass L/paid: M's one-time AI credit top-up (${mGrant}) is the pass's catalogue row (ai.credits.monthly = ${mRowCredits})`,
      mGrant === mRowCredits,
    );
  } else {
    await grantPass(orgId, lComp.id, "event_pass_l");
    await grantPass(orgId, mComp.id, "event_pass");
    check(
      "pass L/paid: skipped (no STRIPE_WEBHOOK_SECRET + STRIPE_SECRET_KEY — cannot sign a webhook this server will accept); both rungs seeded directly instead",
      true,
    );
  }

  // === Leg 2 — the stored rung is the enforced rung ========================
  // Every figure below comes off `plan_entitlements`. The community sibling is created now that both passes are on (see the
  // fixture note above), so it counts as the org's first live competition.
  const plainComp = await mkComp("Rung Plain");
  check(
    "pass L: fixture built — one community org, three competitions (L, M, passless)",
    !!lComp.id && !!mComp.id && !!plainComp.id,
  );
  const communityEntCap = await planCap("community", "entrants.per_division.max");
  const communityDivCap = await planCap("community", "divisions.per_competition.max");
  const rungs = [
    {
      name: "L",
      comp: lComp,
      ent: await planFigure("event_pass_l", "entrants.per_division.max"),
      div: await planCap("event_pass_l", "divisions.per_competition.max"),
    },
    {
      name: "M",
      comp: mComp,
      ent: await planFigure("event_pass", "entrants.per_division.max"),
      div: await planCap("event_pass", "divisions.per_competition.max"),
    },
  ];
  // The pair can only witness a leak if the two rungs differ, and a rung that does not beat community lifts nothing.
  const [rungL, rungM] = rungs;
  check(
    `pass L/premise: the rungs state DIFFERENT entrant figures (L ${rungL.ent ?? "no cap"}, M ${rungM.ent ?? "no cap"}) and DIFFERENT division caps (L ${rungL.div}, M ${rungM.div}), each past community's (${communityEntCap} entrants, ${communityDivCap} divisions)`,
    rungL.ent !== rungM.ent &&
      rungL.div !== rungM.div &&
      rungs.every((r) => r.ent !== undefined && (r.ent === null || r.ent > communityEntCap) && r.div > communityDivCap),
  );

  // Seats `from..to` in chunks of the bulk door's own limit (500); stops at the first refusal.
  const seat = async (as: Session, divisionId: string, from: number, to: number, label: string): Promise<V1Res> => {
    let last!: V1Res;
    for (let at = from; at <= to; at += 500) {
      last = await v1(as, `/api/v1/divisions/${divisionId}/entrants`, "POST", entrants(Math.min(500, to - at + 1), at, label));
      if (last.status !== 201) return last;
    }
    return last;
  };

  // entrants.per_division.max — a rung with a cap seats exactly that many and refuses the next; a rung with none seats one past
  // every finite ceiling in play, which the capped rung is refused (so an unlimited rung cannot be satisfied by a plan with no ceiling).
  const finiteEnt = rungs.flatMap((r) => (typeof r.ent === "number" ? [r.ent] : []));
  const entProbe = Math.max(communityEntCap, ...finiteEnt) + 1;
  for (const r of rungs) {
    const capDiv = v1data<{ id: string }>(await mkDiv(r.comp.id, `${r.name} Entrant Cap`));
    if (typeof r.ent === "number") {
      const atCap = await seat(s, capDiv.id, 1, r.ent, r.name);
      const over = await seat(s, capDiv.id, r.ent + 1, r.ent + 1, r.name);
      check(
        `pass L/entrants: the ${r.name}-passed competition seats its ${r.ent}, past community's ${communityEntCap}`,
        atCap.status === 201,
      );
      check(
        `pass L/entrants: the ${r.name}-passed competition is refused at ${r.ent + 1} — ${r.name}'s own ceiling, not the other rung's`,
        over.status === 402 && featureKey(over) === "entrants.per_division.max",
      );
    } else {
      const past = await seat(s, capDiv.id, 1, entProbe, r.name);
      check(
        `pass L/entrants: the ${r.name}-passed competition (no entrant cap of its own) seats ${entProbe} — past community's ${communityEntCap} and past the other rung's ceiling`,
        past.status === 201,
      );
    }
  }

  // divisions.per_competition.max — each rung fills to its own cap and is refused one more. Each competition already holds its
  // entrant-cap division, so the fillers start at 2. The passless sibling does the same at community's cap.
  for (const r of rungs) {
    let ok = true;
    for (let i = 2; i <= r.div; i++) {
      if ((await mkDiv(r.comp.id, `${r.name} Filler ${i}`)).status !== 201) ok = false;
    }
    const over = await mkDiv(r.comp.id, `${r.name} One Over`);
    check(`pass L/divisions: the ${r.name}-passed competition takes all ${r.div} (past community's ${communityDivCap})`, ok);
    check(
      `pass L/divisions: division ${r.div + 1} is refused — ${r.name}'s ceiling is ${r.div}, the other rung's (${rungs.find((o) => o !== r)!.div}) did not leak across`,
      over.status === 402 && featureKey(over) === "divisions.per_competition.max",
    );
  }

  let siblingOk = true;
  for (let i = 1; i <= communityDivCap; i++) {
    if ((await mkDiv(plainComp.id, `Sibling ${i}`)).status !== 201) siblingOk = false;
  }
  const siblingOver = await mkDiv(plainComp.id, "Sibling One Over");
  check(
    `pass L/divisions: the passless sibling stays on community's ${communityDivCap} — neither rung leaked org-wide`,
    siblingOk &&
      siblingOver.status === 402 &&
      featureKey(siblingOver) === "divisions.per_competition.max",
  );

  const ent = (await call(s, `/api/orgs/${orgId}/entitlements`)) as {
    plan_key: string;
    entitlements: Record<string, { enabled?: boolean; limit?: number | null }>;
  };
  check(
    `pass L/scope: two passes bought and the org still resolves community org-wide (${communityEntCap} entrants, ${communityDivCap} divisions) — a pass is not a plan`,
    ent.plan_key === "community" &&
      ent.entitlements["entrants.per_division.max"]?.limit === communityEntCap &&
      ent.entitlements["divisions.per_competition.max"]?.limit === communityDivCap,
  );

  // === Leg 3 — what the buy route refuses (keyless: both answer before Stripe)
  const badRung = await raw(s, "/api/billing/pass-checkout", "POST", {
    competition_id: plainComp.id,
    pass_key: "event_pass_xl",
  });
  // Both checks assert the REASON as well as the status. A 400 alone is the
  // route's answer to half a dozen unrelated refusals and to any body-schema
  // change — a renamed field would 400 on "competition_id is required" and keep
  // both of these green while proving nothing about the rung enum or the
  // one-pass rule. The reasons themselves are pinned in
  // lib/__tests__/pass-checkout-plan-gate.test.ts; this is the wire version.
  check(
    "pass L/checkout: an unrecognised rung is refused (400) by the SCHEMA, naming pass_key — the enum is built from PASS_KEYS, not a hardcoded list",
    badRung.status === 400 &&
      badRung.json.error === "Invalid input" &&
      (badRung.json.issues ?? []).some((i) => (i.path ?? []).includes("pass_key")),
  );
  const alreadyPassed = await raw(s, "/api/billing/pass-checkout", "POST", {
    competition_id: lComp.id,
    pass_key: "event_pass_l",
  });
  check(
    "pass L/checkout: a competition that already holds a pass refuses a second one (400), and says so",
    alreadyPassed.status === 400 &&
      (alreadyPassed.json.error ?? "").includes("already has an Event Pass"),
  );

  // === The pro path — a pass and a paid plan are read TOGETHER (v17 #327/#337)
  // Until V344 the overlay was skipped entirely under a paid plan, so an L
  // holder who subscribed to Pro silently lost unlimited entrants on the
  // competition they had already paid to unlock. Now the BETTER of the two
  // applies per axis, and each axis is checked against the better-of worked out
  // from `plan_entitlements` (`betterCap`), so the expectation moves when the
  // catalogue does. Which direction a given axis discriminates is DATA, not
  // history: an axis where the two figures are equal cannot witness which side
  // won (that is how the divisions leg stopped meaning anything once, V393), so
  // each leg first checks that its two figures differ.
  const pro = newSession();
  const proOrgId = (await signIn(pro, `delivered+passlpro_${tag}@resend.dev`)).org_id;
  await setPlan(proOrgId, "pro", pro);
  const proComp = v1data<{ id: string }>(
    await v1(pro, "/api/v1/competitions", "POST", { ends_on: "2030-12-31",
      name: `Rung L Pro ${tag}`,
      visibility: "unlisted",
    }),
  );
  const proPlainComp = v1data<{ id: string }>(
    await v1(pro, "/api/v1/competitions", "POST", { ends_on: "2030-12-31",
      name: `Rung L Pro Plain ${tag}`,
      visibility: "unlisted",
    }),
  );
  await grantPass(proOrgId, proComp.id, "event_pass_l");
  const proPass = await passRowFor(proComp.id);
  check(
    "pass L/pro: a directly-seeded L pass is STORED as event_pass_l — an omitted rung is filed as M by the column default (V271) with nothing red",
    proPass?.pass_key === "event_pass_l",
  );

  // The plan's own figures, read from the catalogue; the org's RESOLVED figures must agree with them (the cross-check that the
  // table this suite reads is the table the resolver reads).
  const proDivPlan = await planCap("pro", "divisions.per_competition.max");
  const proEntPlan = await planFigure("pro", "entrants.per_division.max");
  // F6 m1: a missing row is `undefined`, a row that states no cap is NULL. Both were read as "no cap" below (`?? null`), so a deleted
  // row would have turned the cross-check and the entrant figures into comparisons of nothing with nothing.
  check(
    `pass L/pro: the catalogue carries Pro's entrants row (${proEntPlan === undefined ? "MISSING" : proEntPlan === null ? "NULL: no cap of its own" : proEntPlan}) — a missing row is not "no cap"`,
    proEntPlan !== undefined,
  );
  const proEnt = (await call(pro, `/api/orgs/${proOrgId}/entitlements`)) as {
    entitlements: Record<string, { limit?: number | null }>;
  };
  check(
    `pass L/pro: the Pro org resolves the catalogue's own figures (${proDivPlan} divisions, ${proEntPlan ?? "no cap on entrants"})`,
    proEnt.entitlements["divisions.per_competition.max"]?.limit === proDivPlan &&
      (proEnt.entitlements["entrants.per_division.max"]?.limit ?? null) === (proEntPlan ?? null),
  );

  // DIVISIONS: the passed Pro competition reaches the better of Pro's and L's; the passless Pro competition stays on Pro's.
  const lDiv = rungL.div;
  const passedDivCap = betterCap(proDivPlan, lDiv) as number; // both finite: planCap threw otherwise
  check(
    `pass L/pro: the divisions figures differ (Pro ${proDivPlan}, L ${lDiv}) — so which side won is observable`,
    proDivPlan !== lDiv,
  );
  const fillProDivisions = async (compId: string, cap: number, label: string) => {
    const ids: string[] = [];
    let oneOver: V1Res | null = null;
    for (let i = 1; i <= cap + 1; i++) {
      const r = await v1(pro, `/api/v1/competitions/${compId}/divisions`, "POST", { name: `${label} ${i}`, ...genericDiv });
      if (i === cap + 1) oneOver = r;
      else if (r.status === 201) ids.push(v1data<{ id: string }>(r).id);
    }
    return { ids, oneOver };
  };
  const passedFill = await fillProDivisions(proComp.id, passedDivCap, "Pro Div");
  check(
    `pass L/pro: the L-passed Pro competition reaches the BETTER of the two (${passedDivCap}) — every one of its divisions lands, and only the one past it is refused (#327)`,
    passedFill.ids.length === passedDivCap &&
      passedFill.oneOver?.status === 402 &&
      featureKey(passedFill.oneOver) === "divisions.per_competition.max",
  );
  const plainFill = await fillProDivisions(proPlainComp.id, proDivPlan, "Plain Div");
  check(
    `pass L/pro: the passless Pro competition stays on Pro's own ${proDivPlan} — the pass on its neighbour did not widen the org`,
    plainFill.ids.length === proDivPlan &&
      plainFill.oneOver?.status === 402 &&
      featureKey(plainFill.oneOver) === "divisions.per_competition.max",
  );

  // ENTRANTS: the passed Pro competition reaches the better of Pro's and L's, so a pass with a FINITE ceiling must not cap a plan
  // with none (#337), and a plan with a lower ceiling than the pass is lifted to it.
  const lEnt = rungL.ent ?? null;
  const proEntNullable = proEntPlan ?? null;
  const passedEntCap = betterCap(proEntNullable, lEnt);
  check(
    `pass L/pro: the entrant figures differ (Pro ${proEntNullable ?? "no cap"}, L ${lEnt ?? "no cap"}) — so which side won is observable`,
    proEntNullable !== lEnt,
  );
  const proDivId = passedFill.ids[0];
  const entProProbe = Math.max(communityEntCap, ...[proEntNullable, lEnt].flatMap((v) => (typeof v === "number" ? [v] : []))) + 1;
  if (passedEntCap === null) {
    const past = await seat(pro, proDivId, 1, entProProbe, "R");
    check(
      `pass L/pro: the better entrant figure is NO cap, so the L pass does not cap Pro's — ${entProProbe} seats land, past L's ${lEnt ?? "no cap"} (#337)`,
      past.status === 201,
    );
  } else {
    const atCap = await seat(pro, proDivId, 1, passedEntCap, "R");
    const over = await seat(pro, proDivId, passedEntCap + 1, passedEntCap + 1, "R");
    check(
      `pass L/pro: the passed Pro competition seats the better of the two (${passedEntCap}) and is refused one more (#337)`,
      atCap.status === 201 && over.status === 402 && featureKey(over) === "entrants.per_division.max",
    );
  }

  // The SELLING half of the same decision (#327): a paid org may buy a rung that beats its plan, and only that rung. Expected
  // per (plan, rung) from the catalogue (`passRungBeatsPlan`), on a competition with no pass yet, because a competition that holds
  // one refuses any second purchase first. Plans that exist in `plans` are swept so a plan no rung beats is a REAL refusal
  // witness rather than an invented one; the cells are counted, and none checked is a failure.
  const proGateComp = v1data<{ id: string }>(
    await v1(pro, "/api/v1/competitions", "POST", { ends_on: "2030-12-31",
      name: `Rung L Pro Gate ${tag}`,
      visibility: "unlisted",
    }),
  );
  const coverageRefusal = (r: { status: number; json: { error?: string } }) =>
    r.status === 400 && (r.json.error ?? "").includes("already includes everything");
  const plansInDb = new Set(await planKeysInDb());
  let cells = 0;
  let refusedCells = 0;
  const wrong: string[] = [];
  const swept: string[] = [];
  for (const planKey of ["pro", "enterprise"]) {
    if (!plansInDb.has(planKey)) continue;
    swept.push(planKey);
    await setPlan(proOrgId, planKey, pro);
    for (const rung of PASS_RUNGS) {
      const expectRefused = !(await passRungBeatsPlan(rung, planKey));
      const r = await raw(pro, "/api/billing/pass-checkout", "POST", { competition_id: proGateComp.id, pass_key: rung });
      cells++;
      if (expectRefused) refusedCells++;
      // A sale that is NOT refused is allowed through to Stripe, so it may 503 (price unsynced) or 502 here: only the COVERAGE
      // gate's own answer is asserted, in both directions.
      if (coverageRefusal(r) !== expectRefused) wrong.push(`${planKey}/${rung}: expected ${expectRefused ? "refused" : "allowed"}, got ${r.status} ${r.json.error ?? ""}`);
    }
  }
  check(
    `pass L/pro: the buy gate refuses a rung on coverage exactly when it beats the plan nowhere — ${cells} plan x rung cells checked, ${refusedCells} expected refused, swept ${swept.join("+") || "NO plan"} (Pro must be one)${wrong.length ? `; WRONG: ${wrong.join("; ")}` : ""}`,
    cells >= PASS_RUNGS.length && swept.includes("pro") && wrong.length === 0,
  );
}

/** Every plan key the `plans` table carries. */
async function planKeysInDb(): Promise<string[]> {
  const sql = smokeDb();
  try {
    const rows = await sql<{ key: string }[]>`select key from plans order by key`;
    return rows.map((r) => r.key);
  } finally {
    await sql.end();
  }
}

/** Every Event Pass rung the `plans` table actually carries, sorted. Read with
 *  a plain `select key` and filtered in JS rather than a `like 'event\_pass%'`
 *  — the escaped underscore is a needless trap inside a tagged template. */
async function passRungsInDb(): Promise<string[]> {
  const sql = smokeDb();
  try {
    const rows = await sql<{ key: string }[]>`select key from plans order by key`;
    return rows.map((r) => r.key).filter((k) => k.startsWith("event_pass"));
  } catch {
    return [];
  } finally {
    await sql.end();
  }
}

/** The Event Pass row a competition actually holds — the rung the resolver will
 *  enforce and the money trace will name. Read back, never assumed: the whole
 *  point of the L rung is that storing the wrong one is silent. */
async function passRowFor(
  competitionId: string,
): Promise<{ pass_key: string; stripe_payment_intent: string | null } | null> {
  const sql = smokeDb();
  try {
    const [row] = await sql<{ pass_key: string; stripe_payment_intent: string | null }[]>`
      select pass_key, stripe_payment_intent from competition_passes
      where competition_id = ${competitionId}`;
    return row ?? null;
  } finally {
    await sql.end();
  }
}

/**
 * A PAID Event Pass checkout session, in the shape `buildPassCheckoutParams`
 * stamps and `handleCheckoutCompleted` reads: `metadata.pass_key` is what tells
 * the handler which rung was bought, and `payment_status: "paid"` is what makes
 * it record anything at all.
 *
 * Deliberately carries NO `amount_total`: nothing in the pass branch reads it,
 * and writing a price here would plant exactly the kind of stale `2900` literal
 * this rung ladder exists to stop. `customer` is null so the handler skips
 * `linkStripeCustomer` — smoke has no Stripe customer to link and does not need
 * one to prove which rung landed.
 */
async function postPaidPassWebhook(args: {
  orgId: string;
  competitionId: string;
  passKey: PassRung;
  paymentIntent: string;
}): Promise<number> {
  return postSignedStripeWebhook("checkout.session.completed", {
    id: `cs_smoke_${tag}_${args.passKey}_${args.competitionId.slice(0, 8)}`,
    object: "checkout.session",
    mode: "payment",
    status: "complete",
    payment_status: "paid",
    currency: "usd",
    customer: null,
    payment_intent: args.paymentIntent,
    metadata: {
      org_id: args.orgId,
      competition_id: args.competitionId,
      pass_key: args.passKey,
    },
  });
}
