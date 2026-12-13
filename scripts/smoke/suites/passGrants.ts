// Shared state and helpers (pass/fail counters, check, sessions, the HTTP/DB helpers, tag): see the header of that file.
import {
  BASE, newSession, cookieHeader, call, check, signIn, tag, grantPass, smokeDb, html, type V1Res, v1, v1data, planFigure, planCap,
  PASS_RUNGS, RETIRED_PASS_RUNGS, postSignedStripeWebhook, walletBalance, bustOrgEntitlements, ledger, timedFixture,
} from "../harness.ts";
// What one league can START, the engine's own declaration (the same import w5RoundRobinB makes of format-templates): a field one past it is
// the field no plan limit can be the reason for refusing a first league stage.
import { formatMaxEntrants } from "../../../apps/web/src/lib/format-max-entrants.ts";

/**
 * Task 23 — every grant an Event Pass actually delivers, end to end.
 *
 * ── The shape, and why it is the only honest one ────────────────────────────
 * ONE fresh community org, TWO competitions, a pass on exactly one of them.
 * Every grant is asserted as a PAIR against that same org in the same run:
 * the passed competition is ALLOWED, the sibling competition is REFUSED. A
 * check that a passless community org would also satisfy proves nothing about
 * the pass, and where a grant is a CEILING the pair is the only shape that can
 * fail for the right reason — "allowed past the cap" alone passes on a plan with
 * no ceiling at all, and "refused at the cap" alone passes on Community.
 *
 * The sibling competition is also the leak detector: `competition_passes` is
 * joined into the resolver per competition (lib/entitlements.ts resolveFromDb),
 * so a grant that shows up on the SIBLING is a pass escaping its scope.
 *
 * ── Two numbers the plan brief got wrong, deliberately not asserted ─────────
 *  • `branding` — V310 made it true on EVERY plan, so "the pass delivers
 *    branding" is a test that cannot fail. Dropped. It is NOT the same key as
 *    `dashboard.theme` (the brand-colour gate since V397 — it was
 *    `dashboard.branding`, which is now badge removal alone and enterprise
 *    only), which is Pro and above and which the pass does not grant, so
 *    neither is substituted for the other.
 *  • "the entrant cap" as a bare number — asserting Community's own cap
 *    asserts what a passless community org already gets, and the pass states no
 *    cap of its own now (NULL: the format's maximum is the only ceiling).
 * The live matrix (`plan_entitlements`, read through `planFigure` / `planCap`;
 * the `public` schema holds a stale pre-v3 copy) is the authority for every
 * figure below: nothing here types a cap.
 *
 * ── Keyless- and model-safe ────────────────────────────────────────────────
 * Nothing here needs Stripe, and nothing spends an Anthropic token. The one leg that signs a webhook (the paid-purchase leg at the end)
 * skips cleanly without the server's Stripe secrets. SMOKE_ONLY=passGrants runs the suite alone (SELECTABLE_SUITES).
 *
 * ── AI credits are no longer part of this pair pattern (v17 Phase 2) ────────
 * The old graded per-division AI run cap (a per-division count, seeded via fake
 * competition_events and read with `mode: "repair"` against an empty-scope
 * division to stay keyless-safe) was retired (V322): AI runs are now metered by
 * a prepaid, ORG-WIDE credit wallet (`ai_credit_ledger`, V320+). The pass DOES
 * carry an `ai.credits.monthly` row (V577), but it is a ONE-OFF top-up that a
 * purchase credits to that wallet, not a competition-scoped cap, so there
 * is still no pass-vs-sibling pair to assert
 * here (the grant is proven through every real fulfilment path in
 * billing-pass-ai-credits.test.ts, and the paid-purchase leg at the end of
 * this suite buys a pass over the wire and reads the wallet's delta). The wallet's
 * plan-matrix figure staying put org-wide, regardless of a competition-scoped
 * pass, is covered by the org-wide entitlements check further down instead.
 */
export async function passGrantsSuite(): Promise<void> {
  const genericDiv = {
    sport_key: "generic",
    variant_key: "score",
    config: { points: { w: 3, d: 1, l: 0 }, progressScore: false },
  };
  const featureKey = (r: V1Res) => (r.json.error as { feature_key?: string } | undefined)?.feature_key;

  const s = newSession();
  const orgId = (await signIn(s, `delivered+passgrant_${tag}@resend.dev`)).org_id;
  const orgs = (await call(s, "/api/orgs")) as { id: string; slug: string; name: string }[];
  const org = orgs.find((o) => o.id === orgId)!;

  // The rungs smoke seeds with (`PASS_RUNGS`, a hand-kept mirror: smoke cannot import the app's list) must still be the whole truth.
  // `plans` keeps the retired larger rung's row until the contract migration, so the pass-shaped keys it carries are exactly the
  // rungs on sale plus the retired ones; a rung added without this file learning of it leaves every assertion below incomplete.
  const passPlanKeys = await passPlanKeysInDb();
  check(
    `pass grants/ladder: plans carries exactly the rungs smoke knows about (${[...PASS_RUNGS, ...RETIRED_PASS_RUNGS].join(", ")}): ${passPlanKeys.length} found`,
    passPlanKeys.join(",") === [...PASS_RUNGS, ...RETIRED_PASS_RUNGS].sort().join(","),
  );

  // Unlisted, not public: `dashboard.public.max` is 2 on community (V396 —
  // the comment said 1 until the retired-plan copy sweep re-read the row), and
  // both competitions still resolve through the public read model (only
  // `private` is excluded from public_competitions_v), so the public player
  // card and the public register panel both stay reachable. `unlisted` is
  // still the right choice here: it takes the cap out of the picture entirely
  // rather than sitting one under it, which is what the assertions below
  // assume.
  const mkComp = async (name: string) =>
    v1data<{ id: string; slug: string }>(
      await v1(s, "/api/v1/competitions", "POST", { ends_on: "2030-12-31", name: `${name} ${tag}`, visibility: "unlisted" }),
    );
  const mkDiv = async (compId: string, name: string) =>
    v1data<{ id: string; slug: string }>(
      await v1(s, `/api/v1/competitions/${compId}/divisions`, "POST", { name, ...genericDiv }),
    );
  const entrants = (n: number, from: number, label: string) =>
    Array.from({ length: n }, (_, i) => ({
      kind: "individual",
      display_name: `${label}${from + i}`,
      seed: from + i,
    }));

  const passComp = await mkComp("Grants Passed");
  const plainComp = await mkComp("Grants Plain");
  await grantPass(orgId, passComp.id, "event_pass");
  check(
    "pass grants: fixture built — one community org, two competitions, one passed",
    !!passComp.id && !!plainComp.id && passComp.id !== plainComp.id,
  );

  // A person consented to a public card, seated as an entrant member in BOTH
  // competitions. public_players_v filters on consent + entrant membership and
  // is NOT competition-scoped, so seating them twice removes the only other
  // reason the card could 404 — whichever side 404s, it 404s on the
  // entitlement and nothing else.
  const person = v1data<{ id: string }>(
    await v1(s, "/api/v1/persons", "POST", {
      full_name: `Grants Player ${tag}`,
      consent: { public_name: true },
    }),
  );

  // Per competition: a board division carrying real fixtures (realtime, the
  // branded export and the player card all read it) plus the ceiling probes.
  const board: Record<"pass" | "plain", { divId: string; divSlug: string; fixtureId: string; stageId: string }> =
    {} as never;
  for (const [key, comp] of [["pass", passComp], ["plain", plainComp]] as const) {
    const div = await mkDiv(comp.id, "Board");
    await v1(s, `/api/v1/divisions/${div.id}/entrants`, "POST", [
      { kind: "individual", display_name: `Board One ${key}`, seed: 1, members: [{ person_id: person.id }] },
      { kind: "individual", display_name: `Board Two ${key}`, seed: 2 },
    ]);
    const stage = v1data<{ id: string }>(
      await v1(s, `/api/v1/divisions/${div.id}/stages`, "POST", { seq: 1, kind: "league", name: "League" }),
    );
    const fixtures = v1data<{ fixtures: { id: string }[] }>(
      await v1(s, `/api/v1/stages/${stage.id}/generate`, "POST"),
    ).fixtures;
    await v1(s, `/api/v1/divisions/${div.id}/start`, "POST");
    board[key] = { divId: div.id, divSlug: div.slug, fixtureId: fixtures[0].id, stageId: stage.id };
  }

  // === entrants.per_division.max — community's cap, lifted on the passed competition =======
  // Read, never typed. Community's cap comes off the table and the pass holds its own, higher figure (128, owner decision 2026-12-13). The field
  // is one past what a single league can START, from the engine's own declaration, which is under the pass's figure (the premise check below
  // reads both) and is also what the stage create below needs (a league cannot open that field, and says so with the format's 422, not a plan's 402).
  const communityEntrantCap = await planCap("community", "entrants.per_division.max");
  const passEntrantCap = await planFigure("event_pass", "entrants.per_division.max");
  const leagueMax = formatMaxEntrants({ kind: "league" });
  const passField = (leagueMax ?? 0) + 1;
  check(
    `pass grants/entrants: premise — the field ${passField} (one past a league's maximum) is past community's ${communityEntrantCap} and under the pass's own cap (${passEntrantCap === null ? "none" : passEntrantCap})`,
    leagueMax !== null &&
      passField > communityEntrantCap &&
      passEntrantCap !== undefined &&
      (passEntrantCap === null || passEntrantCap >= passField),
  );
  const passCap = await mkDiv(passComp.id, "Entrant Cap");
  const plainCap = await mkDiv(plainComp.id, "Entrant Cap");
  const passToField = await v1(s, `/api/v1/divisions/${passCap.id}/entrants`, "POST", entrants(passField, 1, "P"));
  const plainToCap = await v1(s, `/api/v1/divisions/${plainCap.id}/entrants`, "POST", entrants(communityEntrantCap, 1, "C"));
  const plainOver = await v1(s, `/api/v1/divisions/${plainCap.id}/entrants`, "POST", entrants(1, communityEntrantCap + 1, "C"));
  check(
    `pass grants/entrants: the passed competition seats ${passField} — past community's ${communityEntrantCap}`,
    passToField.status === 201,
  );
  check(
    `pass grants/entrants: the sibling competition seats ${communityEntrantCap} (community's own cap)`,
    plainToCap.status === 201,
  );
  check(
    `pass grants/entrants: the sibling is refused at ${communityEntrantCap + 1} — the pass's lift did not leak org-wide`,
    plainOver.status === 402 && featureKey(plainOver) === "entrants.per_division.max",
  );

  // === AI credits (V320+) — no longer a per-division/per-competition cap ===
  // The old graded per-division AI run cap was retired (V322): AI runs are metered by a prepaid, ORG-WIDE credit wallet
  // (ai_credit_ledger), not a per-division count. The pass's `ai.credits.monthly` row is a one-off top-up credited at purchase
  // (see the header), so a pass neither raises nor otherwise touches the org's monthly allowance. `passAiDiv` still exists purely
  // as the passed competition's THIRD division, which the divisions.per_competition.max probe just below needs. The "AI credits
  // stay at the community figure org-wide, unaffected by the pass" half of this story is covered by the org-wide entitlements
  // check further down.
  await mkDiv(passComp.id, "AI Five");

  // === divisions.per_competition.max — community's cap, and the pass's =========
  // Both figures are read. The sibling (no pass) already holds two divisions (Board, Entrant Cap), the passed competition three
  // (those two and AI Five): each is filled to its own cap, the next is refused — so the pass's ceiling is the pass's and did not
  // leak to the sibling.
  const communityDivisionCap = await planCap("community", "divisions.per_competition.max");
  const passDivisionCap = await planCap("event_pass", "divisions.per_competition.max");
  // F6 m3 (plan-limits PR 1 gate fix): the premise the two halves below stand on. If the pass's ceiling equalled community's, "the sibling
  // is refused at community's cap" and "the passed competition takes the pass's cap" would both pass with no lift to prove.
  check(
    `pass grants/divisions: premise — the pass's ${passDivisionCap} divisions per competition differ from community's ${communityDivisionCap}, so a leaked lift would show`,
    passDivisionCap !== communityDivisionCap,
  );
  let plainDivisionsOk = true;
  for (let n = 3; n <= communityDivisionCap; n++) {
    const r = await v1(s, `/api/v1/competitions/${plainComp.id}/divisions`, "POST", { name: `Plain ${n}`, ...genericDiv });
    if (r.status !== 201) plainDivisionsOk = false;
  }
  const plainOverDivisions = await v1(s, `/api/v1/competitions/${plainComp.id}/divisions`, "POST", {
    name: "Plain over",
    ...genericDiv,
  });
  check(
    `pass grants/divisions: the sibling competition takes its ${communityDivisionCap} and is refused one more (community's cap)`,
    plainDivisionsOk &&
      plainOverDivisions.status === 402 &&
      featureKey(plainOverDivisions) === "divisions.per_competition.max",
  );
  let passDivisionsOk = true;
  for (let n = 4; n <= passDivisionCap; n++) {
    const r = await v1(s, `/api/v1/competitions/${passComp.id}/divisions`, "POST", {
      name: `Filler ${n}`,
      ...genericDiv,
    });
    if (r.status !== 201) passDivisionsOk = false;
  }
  const passOverDivisions = await v1(s, `/api/v1/competitions/${passComp.id}/divisions`, "POST", {
    name: "Pass over",
    ...genericDiv,
  });
  check(
    `pass grants/divisions: the passed competition takes all ${passDivisionCap} (past community's ${communityDivisionCap})`,
    passDivisionsOk,
  );
  check(
    `pass grants/divisions: the next one is refused (the pass ceiling is ${passDivisionCap})`,
    passOverDivisions.status === 402 && featureKey(passOverDivisions) === "divisions.per_competition.max",
  );

  // === realtime — community false, pass true ==============================
  // The noticeboard is the surface that resolves `realtime` WITH a competition
  // in hand (app/slideshow/divisions/[id]/page.tsx). The flag reaches the
  // client island as a prop (hall TV slideshow, Task 9: the channel's page
  // feed, `feed.realtime`), so it lands in the RSC payload embedded in the
  // page; the backslashes are the payload's own string escaping.
  const flightFlag = (body: string, want: boolean) =>
    body.replace(/\\/g, "").includes(`"realtime":${want}`);
  const passBoard = await html(s, `/slideshow/divisions/${board.pass.divId}`);
  const plainBoard = await html(s, `/slideshow/divisions/${board.plain.divId}`);
  check(
    "pass grants/realtime: the passed competition's noticeboard is live",
    passBoard.status === 200 && flightFlag(passBoard.body, true),
  );
  check(
    "pass grants/realtime: the sibling's noticeboard stays static — realtime did not leak",
    plainBoard.status === 200 && flightFlag(plainBoard.body, false),
  );

  // === exports.branded — community false, pass true =======================
  // Read the document, not the entitlement: docModelToXlsx writes the org name
  // as its own row ONLY when orgBranding() resolved (usecases/exports.ts keys
  // that on `exports.branded` with the competition id). XLSX rather than PDF
  // because pdfkit compresses its content streams, so byte-scanning a PDF for
  // the same string is unreliable.
  const ExcelJS = (await import("exceljs")).default;
  const exportColumnA = async (divisionId: string): Promise<string[]> => {
    const res = await fetch(`${BASE}/api/v1/divisions/${divisionId}/exports/timetable?format=xlsx`, {
      headers: { cookie: cookieHeader(s) },
    });
    if (res.status !== 200) return [`HTTP ${res.status}`];
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(await res.arrayBuffer());
    const cells: string[] = [];
    // eslint-disable-next-line @typescript-eslint/no-base-to-string -- exceljs CellValue includes object arms; this sheet's column 1 is text and the assertion compares text, so the existing stringification is kept rather than swapped for `.text`, which formats dates and numbers differently.
    wb.worksheets[0]?.eachRow((row) => cells.push(String(row.getCell(1).value ?? "")));
    return cells;
  };
  const passExport = await exportColumnA(board.pass.divId);
  const plainExport = await exportColumnA(board.plain.divId);
  check(
    "pass grants/exports: the passed competition's export carries branded chrome (org name row)",
    passExport[1] === org.name,
  );
  check(
    "pass grants/exports: the sibling's export renders plain — branding did not leak",
    plainExport.length > 1 && !plainExport.includes(org.name),
  );

  // === dashboard.player_profiles — community FALSE, pass TRUE again =======
  //
  // This cell has moved twice in one day and the history is why the comment is
  // this long. It was "community false, pass true" originally; V393
  // (entitlements v18 W2 T1) granted it on Community as one of design §2's
  // three "share loops go free" acquisition cells, and this block was inverted
  // to assert the card renders on BOTH sides. V396 (W2 T15, owner ruling
  // 2026-09-03) REVERSED that — the owner chose value capture over the loop,
  // with the acquisition argument put and overruled.
  //
  // So the pair is back to its original shape: the ONLY difference between a
  // 200 and a 404 is the pass. Do not "restore" the free cell on the strength
  // of design §2's prose — that prose is now the older decision, and §2's own
  // table has been amended.
  const passCard = await fetch(`${BASE}/live/${org.slug}/${passComp.slug}/players/${person.id}`);
  const plainCard = await fetch(`${BASE}/live/${org.slug}/${plainComp.slug}/players/${person.id}`);
  check(
    "pass grants/profiles: the public player card renders on the passed competition (200)",
    passCard.status === 200,
  );
  check(
    "pass grants/profiles: the UNPASSED sibling stays dark (404) — V396 made profiles paid again",
    plainCard.status === 404,
  );
  // Hub query perf T1 (V418): `public_entrants_v` now asks this entitlement
  // once per entrant row instead of twice per member. The pass is scoped to ONE
  // competition, so the anonymous entrants document must still publish the
  // consented member's id exactly where the card renders — and keep the member,
  // id withheld, on the sibling. Both sides read the same person.
  type BoardDoc = { entrants?: { display_name: string; members: { name: string; person_id: string | null }[] }[] };
  const boardMember = async (key: "pass" | "plain", compSlug: string) =>
    v1data<BoardDoc | undefined>(
      await v1(newSession(), `/api/v1/public/orgs/${org.slug}/competitions/${compSlug}/divisions/${board[key].divSlug}/entrants`),
    )?.entrants?.find((e) => e.display_name === `Board One ${key}`)?.members?.[0];
  const passMember = await boardMember("pass", passComp.slug);
  const plainMember = await boardMember("plain", plainComp.slug);
  check(
    "pass grants/profiles: the passed competition's public entrants document publishes the member's id",
    passMember?.person_id === person.id,
  );
  check(
    "pass grants/profiles: the unpassed sibling's document keeps the member but withholds the id",
    !!plainMember && plainMember.name.length > 0 && plainMember.person_id === null,
  );
  // Player profile — upcoming across the org (spec 2026-09-23). The passed
  // card's board fixture was generated and never started, so it is SCHEDULED
  // and upcoming. The plain competition is UNLISTED and is not this card's,
  // so its board fixture must never reach this card (R2). Positive and
  // negative read the same page body; both anchor on `="`.
  const passCardHtml = await passCard.text();
  check(
    "player upcoming: the passed card lists its own scheduled board fixture under Upcoming",
    passCardHtml.includes('data-testid="mh-player-upcoming"') &&
      passCardHtml.includes(`data-testid="mh-player-upcoming-row-${board.pass.fixtureId}"`),
  );
  check(
    "player upcoming: the sibling UNLISTED competition's fixture never reaches this card (R2)",
    !passCardHtml.includes(board.plain.fixtureId),
  );
  // Spectator W2 (Task 17, SM2) — the card's open page polls its match lines
  // from a public API. That API must refuse exactly where the card does, or a
  // Community org's paid-only lines are one curl away from the 404 above.
  const matchesPath = (compSlug: string, personId: string) =>
    `/api/v1/public/orgs/${org.slug}/competitions/${compSlug}/players/${personId}/matches`;
  //
  // The 200 carries NO lines, and that is the value, not a gap: the reader
  // lists a person's appearances only (`APPEARANCE_STATUSES`, completed or
  // in play — public-player-matches.ts), and this suite's board fixture is
  // generated and never started. Starting it here would move the officials
  // and device-link checks below, which read the same fixture. Lines a card
  // actually shows are proven in the browser by the player walkthrough
  // (spectator-player.spec.ts PP1/PP2), so the check pins the EMPTY list
  // exactly rather than accepting any array.
  //
  // SM3 (a score write retires the player-matches generation) is deferred on
  // purpose: the only thing it can witness is a Redis DEL, and no smoke
  // environment sets REDIS_URL (CI's smoke-e2e job has none), so it would pass
  // with the DEL deleted. The DEL is pinned by unit tests instead
  // (`player-matches-cache-keys.test.ts`, `hub-cache-invalidation.test.ts`).
  const passMatches = await v1(newSession(), matchesPath(passComp.slug, person.id));
  const passLines = v1data<{ matches?: unknown; generatedAt?: string } | undefined>(passMatches);
  check(
    "pass grants/profiles: the passed competition's player-matches API serves 200, a timestamp, and exactly no lines (its only fixture never started)",
    passMatches.status === 200 &&
      Array.isArray(passLines?.matches) &&
      passLines.matches.length === 0 &&
      !Number.isNaN(Date.parse(passLines?.generatedAt ?? "")),
  );
  const plainMatches = await v1(newSession(), matchesPath(plainComp.slug, person.id));
  check(
    "pass grants/profiles: the UNPASSED sibling's player-matches API is a 404, like its card",
    plainMatches.status === 404,
  );
  const junkMatches = await v1(newSession(), matchesPath(passComp.slug, "not-a-person"));
  check("pass grants/profiles: a non-uuid person on the player-matches API is a 404", junkMatches.status === 404);

  // === sponsors.tiers (sponsors, packages) + sponsors.monetize (an online deal) — community false, pass true ====
  const tierOn = async (competitionId: string, label: string) =>
    v1(s, `/api/v1/orgs/${orgId}/sponsors`, "POST", {
      name: `Grants Sponsor ${label} ${tag}`,
      tier: "gold",
      competition_id: competitionId,
    });
  const packageOn = async (competitionId: string, label: string) =>
    v1(s, `/api/v1/orgs/${orgId}/sponsor-packages`, "POST", {
      name: `Grants Package ${label}`,
      price_cents: 25000,
      currency: "gbp",
      tier: "gold",
      competition_id: competitionId,
    });
  const passTier = await tierOn(passComp.id, "pass");
  const plainTier = await tierOn(plainComp.id, "plain");
  const passPackage = await packageOn(passComp.id, "pass");
  const plainPackage = await packageOn(plainComp.id, "plain");
  check(
    "pass grants/sponsors: a tiered sponsor saves on the passed competition (201)",
    passTier.status === 201,
  );
  check(
    "pass grants/sponsors: the sibling refuses the same tiered sponsor (402 sponsors.tiers)",
    plainTier.status === 402 && featureKey(plainTier) === "sponsors.tiers",
  );
  check(
    "pass grants/sponsors: a priced package saves on the passed competition (201)",
    passPackage.status === 201,
  );
  // Sponsor deals Task 4 (F8): a package no longer reads `sponsors.monetize` (packages are on every plan). A GOLD package
  // is a tiered placement, so the sibling refuses it on `sponsors.tiers`, the key the pass lifts on its own competition
  // only — the same plan-scoping split as the sponsor rows above.
  check(
    "pass grants/sponsors: the sibling refuses the same gold package (402 sponsors.tiers)",
    plainPackage.status === 402 && featureKey(plainPackage) === "sponsors.tiers",
  );
  // Sponsor deals Task 7: selling online is `sponsors.monetize`, asked when an ONLINE DEAL is made. The pass lifts it on its
  // own competition: there the deal passes both plan gates and the next refusal is this org's missing Connect account (409),
  // never a plan's. Org-wide it is community's answer (402 sponsors.monetize). The sibling competition cannot witness it:
  // a scoped deal asks the placement gate first, which answers `sponsors.tiers`. Each deal row has its OWN sponsor (F33).
  const dealSponsor = async (label: string) =>
    v1data<{ id: string }>(await v1(s, `/api/v1/orgs/${orgId}/sponsors`, "POST", { name: `Grants Deal ${label} ${tag}`, tier: "partner" })).id;
  const orgWidePackage = v1data<{ id: string }>(
    await v1(s, `/api/v1/orgs/${orgId}/sponsor-packages`, "POST", { name: "Grants Partner", price_cents: 5000, currency: "gbp", tier: "partner" }),
  );
  const onlineDeal = async (label: string, packageId: string, competitionId: string | null) =>
    v1(s, `/api/v1/orgs/${orgId}/sponsors/${await dealSponsor(label)}/deals`, "POST", {
      package_id: packageId,
      competition_id: competitionId,
      payment_method: "online",
      go_live: "on_payment",
      sponsor_email: `delivered+grants_deal_${tag}@resend.dev`,
    });
  const passOnline = passPackage.status === 201 ? await onlineDeal("pass", v1data<{ id: string }>(passPackage).id, passComp.id) : null;
  const errorCode = (r: V1Res | null) => r?.json.error?.code;
  check(
    "pass grants/sponsors: an online deal on the passed competition passes both plan gates (409 connect_required, not 402)",
    passOnline?.status === 409 && errorCode(passOnline) === "connect_required",
  );
  const orgWideOnline = await onlineDeal("org-wide", orgWidePackage.id, null);
  check(
    "pass grants/sponsors: an org-wide online deal is refused (402 sponsors.monetize)",
    orgWideOnline.status === 402 && featureKey(orgWideOnline) === "sponsors.monetize",
  );

  // === officials.auto — community false, pass true (V393) =================
  // Auto-officials became a pass grant in v18. All THREE gates are probed,
  // because they resolve the competition by different routes: the two division
  // gates read `divisions.competition_id`, and `/stages/{id}/officials/source`
  // has to hop stages -> divisions first. A gate that forgot the competition
  // id would 402 on the passed side — the org paid for a feature it is then
  // refused — and one that resolved org-wide would 200 on the sibling.
  const officialsAuto = async (divisionId: string) =>
    v1(s, `/api/v1/divisions/${divisionId}/officials/auto`, "POST", {
      policy: { roles: ["referee"] },
    });
  const officialsApply = async (divisionId: string) =>
    v1(s, `/api/v1/divisions/${divisionId}/officials/apply`, "POST", { assignments: [] });
  const officialsSource = async (stageId: string) =>
    v1(s, `/api/v1/stages/${stageId}/officials/source`, "POST", {
      sources: [{ kind: "rank", fromStage: stageId, take: [{ rank: 1 }] }],
    });
  const passAuto = await officialsAuto(board.pass.divId);
  const plainAuto = await officialsAuto(board.plain.divId);
  const passApply = await officialsApply(board.pass.divId);
  const plainApply = await officialsApply(board.plain.divId);
  const passSource = await officialsSource(board.pass.stageId);
  const plainSource = await officialsSource(board.plain.stageId);
  check(
    "pass grants/officials: auto-assign runs on the passed competition (200, proposal returned)",
    passAuto.status === 200 &&
      Array.isArray(v1data<{ assignments: unknown[] }>(passAuto).assignments),
  );
  check(
    "pass grants/officials: the sibling is refused auto-assign (402 officials.auto) — no leak",
    plainAuto.status === 402 && featureKey(plainAuto) === "officials.auto",
  );
  check(
    "pass grants/officials: apply runs on the passed competition (200)",
    passApply.status === 200,
  );
  check(
    "pass grants/officials: the sibling is refused apply (402 officials.auto)",
    plainApply.status === 402 && featureKey(plainApply) === "officials.auto",
  );
  check(
    "pass grants/officials: rank sourcing runs on the passed competition (200) — stage -> division -> competition",
    passSource.status === 200,
  );
  check(
    "pass grants/officials: the sibling is refused rank sourcing (402 officials.auto)",
    plainSource.status === 402 && featureKey(plainSource) === "officials.auto",
  );

  // === stats.player — free on every plan since W3-A (2026-09-06, V399) =====
  // W2 T13 originally proved this pass-scoped (community false, pass true,
  // V393) — the same shape as the two blocks below. W3-A split it: the
  // per-division RECORD this endpoint reads is free everywhere now, pass or
  // no pass, so the "sibling 402s" half of that story is gone. Rewritten to
  // prove the record reads on BOTH competitions, not deleted, so a
  // regression that re-guards it on plan or pass reds here.
  const passStats = await v1(s, `/api/v1/divisions/${board.pass.divId}/stats/players`);
  const plainStats = await v1(s, `/api/v1/divisions/${board.plain.divId}/stats/players`);
  check(
    "pass grants/stats: the passed competition's player leaderboard reads (200)",
    passStats.status === 200,
  );
  check(
    "pass grants/stats: the sibling's leaderboard reads too (200) — W3-A froze stats.player free everywhere",
    plainStats.status === 200,
  );

  // === stats.player.career — the leverage half `stats.player` split off ====
  // (W3-A). `?group=sport` kept the pass-scoped story stats.player used to
  // tell, on its own key — `person` above is seated in BOTH board divisions,
  // so this is the happy-path wiring proof (the route reaches
  // personCareerStats and the passed competition's own gate passes); the
  // full bidirectional pass-scoping case (a person seated ONLY in the
  // unpassed competition, refused with the right key) is proven as real
  // Postgres integration coverage in
  // server/usecases/__tests__/pass-scope-w2.test.ts, mutation-checked there —
  // reproducing it here would mean seating a THIRD entrant into a division
  // this suite has already started, which `createEntrants` refuses.
  const careerRead = await v1(s, `/api/v1/persons/${person.id}/stats?group=sport`);
  check(
    "pass grants/career: the rollup reads for a person seated in the passed competition (200)",
    careerRead.status === 200,
  );

  // === scoring.device_links — free on every plan (V488) ===================
  // Was community false, pass true (V393): the sibling was refused 402. Owner
  // ruling 2026-11-02 made remote scoring free, so BOTH competitions mint — the
  // sibling's 201 is the witness that the gate is gone, not leaked. Minted
  // against the board fixtures generated above; both are still scheduled.
  const passLink = await v1(s, `/api/v1/fixtures/${board.pass.fixtureId}/device-links`, "POST", {
    label: "Pitch 1",
  });
  const plainLink = await v1(s, `/api/v1/fixtures/${board.plain.fixtureId}/device-links`, "POST", {
    label: "Pitch 1",
  });
  check(
    "pass grants/device links: a day-of scoring device mints on the passed competition (201)",
    passLink.status === 201,
  );
  check(
    "pass grants/device links: the sibling mints too (201) — free on every plan, no pass needed",
    plainLink.status === 201,
  );

  // === stages.per_division.max — free on every plan (V471) =================
  // Was community 2, pass 4 (V393): the pass lifted it and the sibling was
  // refused a 3rd. V471 ("all stages are free", owner ruling 2026-10-20) made
  // the count unlimited on every plan, so BOTH competitions now take a 3rd —
  // the sibling's 201 is the witness that the old cap is gone, not leaked.
  // Run on the ENTRANT-CAP divisions, which carry NO stages at all — the board
  // divisions already hold one and both competitions are at their division
  // ceiling, so there is no fresh division to take instead. Counting from ZERO
  // is load-bearing: an earlier draft started at seq 2 and the sibling's third
  // create was only its SECOND stage, so it proved nothing about the cap.
  //
  // The FIRST stage is a knockout, not a league: since W5 B4 (owner 2026-11-21,
  // max entrants per format, the same on every plan) a create that sets a
  // division's first stage on a field past that format's max is refused by
  // name, and the passed division seats `passField` - one past what a single
  // league can start (the engine's own figure, read above as `leagueMax`),
  // while a knockout of that field draws one line per entrant but one. Pinned
  // below, so this is a witness rather than a comment: the league create is
  // the FORMAT's 422, never the plan's 402. It writes nothing, so the count
  // still starts from zero. Stages after the first are not asked.
  const addStage = (divisionId: string, seq: number, kind: "league" | "knockout") =>
    v1(s, `/api/v1/divisions/${divisionId}/stages`, "POST", {
      seq,
      kind,
      name: `Cap Stage ${seq}`,
    });
  const passLeagueFirst = await addStage(passCap.id, 1, "league");
  check(
    `pass grants/stages: a league cannot be the first stage of the passed ${passField} (422 FORMAT_TOO_MANY_ENTRANTS, not a 402 stage cap)`,
    passLeagueFirst.status === 422 &&
      passLeagueFirst.json.error?.code === "FORMAT_TOO_MANY_ENTRANTS" &&
      (passLeagueFirst.json.error as { entrants?: unknown } | undefined)?.entrants === passField,
  );
  const passStages = [
    await addStage(passCap.id, 1, "knockout"),
    await addStage(passCap.id, 2, "league"),
    await addStage(passCap.id, 3, "league"),
  ];
  const plainStages = [
    await addStage(plainCap.id, 1, "knockout"),
    await addStage(plainCap.id, 2, "league"),
    await addStage(plainCap.id, 3, "league"),
  ];
  check(
    "pass grants/stages: the passed competition takes a 3rd stage — past community's old 2",
    passStages.every((r) => r.status === 201),
  );
  check(
    "pass grants/stages: the sibling (no pass) takes a 3rd stage too — free on every plan since V471",
    plainStages.length === 3 && plainStages.every((r) => r.status === 201),
  );

  // === registration.fee_bps — the pass cuts the org's rate ===============
  // Stated plainly, because this one is weaker than the rest and the reason
  // matters: the rate has NO competition-scoped read surface. `feeBpsFor`
  // is consumed in exactly two places (the registration checkout and the
  // sponsor checkout), and both feed it straight into a Stripe
  // `application_fee_amount` that never comes back out — so there is nothing
  // keyless to observe. What IS assertable is split in two:
  //   • the matrix itself — the pass row must still sit UNDER community's,
  //     which fails the moment a migration regresses the grant. Read from the
  //     table (in basis points, the key a charge reads: V577) and compared to
  //     each other rather than pinned to a number: the ladder has been re-cut
  //     twice (V398, V577), and the claim this suite is making is that the
  //     pass is CHEAPER, never that either rate is a particular number;
  //   • the org-wide resolution — the competition-scoped pass rate must not
  //     become the org's rate, which is the leak this suite exists to catch.
  // If a competition-scoped fee ever surfaces (a quote endpoint, or the
  // application fee echoed on the registration read), replace the first half
  // with the behavioural pair the other grants get.
  const feeDb = smokeDb();
  let feeMatrix: { plan_key: string; int_value: number | null }[] = [];
  try {
    feeMatrix = await feeDb<{ plan_key: string; int_value: number | null }[]>`
      select plan_key, int_value from plan_entitlements
      where feature_key = 'registration.fee_bps'
        and plan_key in ('community', 'event_pass')`;
  } finally {
    await feeDb.end();
  }
  const feeFor = (planKey: string) => feeMatrix.find((r) => r.plan_key === planKey)?.int_value;
  const passFee = feeFor("event_pass");
  const communityFee = feeFor("community");
  check(
    `pass grants/fee: the pass still cuts the platform rate (${passFee} bps against community's ${communityFee} bps)`,
    typeof passFee === "number" && typeof communityFee === "number" && passFee < communityFee,
  );

  // === The org itself is untouched — every grant above is competition-scoped
  const ent = (await call(s, `/api/orgs/${orgId}/entitlements`)) as {
    plan_key: string;
    entitlements: Record<string, { enabled?: boolean; limit?: number | null }>;
  };
  const flagOff = (key: string) => ent.entitlements[key]?.enabled === false;
  check(
    "pass grants/scope: the org still resolves the community plan",
    ent.plan_key === "community",
  );
  // `dashboard.player_profiles` left this list in V393, when Community was
  // granted the key and asserting a paywall would have asserted one that no
  // longer existed. V396 put the paywall back (owner ruling 2026-09-03), so the
  // key is pass-lifted again — it is asserted OFF org-wide in its own named
  // check below rather than folded into this && chain, because a chain this
  // long reports only "false" and this particular cell has now moved twice.
  check(
    "pass grants/scope: every boolean grant stays OFF org-wide (realtime, exports.branded, sponsors, and the V393 keys)",
    flagOff("realtime") &&
      flagOff("exports.branded") &&
      flagOff("sponsors.tiers") &&
      flagOff("sponsors.monetize") &&
      // W2 T13 — the leak half. Threading a competition id into these gates
      // must not turn a competition-scoped grant into an org-wide one: they
      // read TRUE on the passed competition above and FALSE for the org here.
      //
      // `stats.player` LEFT this list (W3-A, 2026-09-06, V399): it is true
      // org-wide now, on every plan — `flagOff("stats.player")` would itself
      // be false and break this whole chain. `stats.player.career`, the
      // split-off leverage half, took its place — it is what is still
      // genuinely denied org-wide here.
      flagOff("stats.player.career") &&
      flagOff("discipline.enforced") &&
      flagOff("officials.auto"),
  );
  check(
    "pass grants/scope: dashboard.player_profiles is OFF org-wide — paid again since V396, and pass-scoped",
    ent.entitlements["dashboard.player_profiles"]?.enabled === false,
  );
  const communityAiCredits = await planCap("community", "ai.credits.monthly");
  const passAiCredits = await planFigure("event_pass", "ai.credits.monthly");
  check(
    `pass grants/scope: premise — the pass's AI credits (${passAiCredits}) differ from community's (${communityAiCredits}), so "stays at community's" can tell a leak from no lift`,
    passAiCredits !== undefined && passAiCredits !== communityAiCredits,
  );
  check(
    `pass grants/scope: every quota stays at the community figure org-wide (${communityEntrantCap}/${communityDivisionCap}/${communityAiCredits} entrants/divisions/AI credits, fee ${communityFee} bps)`,
    ent.entitlements["entrants.per_division.max"]?.limit === communityEntrantCap &&
      ent.entitlements["divisions.per_competition.max"]?.limit === communityDivisionCap &&
      ent.entitlements["ai.credits.monthly"]?.limit === communityAiCredits &&
      // The org's own row, read out of the matrix above — never the literal.
      // This is the LEAK half: the passed competition resolves `passFee`, and
      // the org must still resolve its own, whatever V398 (or its successor)
      // set them to.
      ent.entitlements["registration.fee_bps"]?.limit === communityFee,
  );
  const communityCheckpoints = await planCap("community", "schedule.checkpoints.max");
  const passCheckpoints = await planFigure("event_pass", "schedule.checkpoints.max");
  check(
    `pass grants/scope: premise — the pass's save-point cap (${passCheckpoints === null ? "none" : passCheckpoints}) differs from community's (${communityCheckpoints})`,
    passCheckpoints !== undefined && passCheckpoints !== communityCheckpoints,
  );
  check(
    `pass grants/scope: the save-point cap stays at the community figure org-wide (${communityCheckpoints}), and the stage count reads unlimited (V471)`,
    ent.entitlements["schedule.checkpoints.max"]?.limit === communityCheckpoints &&
      ent.entitlements["stages.per_division.max"] !== undefined &&
      ent.entitlements["stages.per_division.max"]?.limit === null,
  );

  // === the clock: a pass ends with its own window, never with its competition ===============
  // Design §4: it applies from the purchase, its 30 days start at the first match that is started or scored, and it stops 90 days after the
  // purchase whatever was played. The probe is a tiered sponsor (sponsors.tiers, which the pass grants and the plan does not): boolean and state-free, so it
  // flips cleanly where the entrant cap, already lifted, would answer the same either way. The first point is scored over the wire; only
  // the passing of 90 days is forged, in SQL, with the resolver's cache busted after it as after every raw write in this suite.
  // Its own passed competition: the one above is full of divisions.
  const clockComp = await mkComp("Grants Clock");
  await grantPass(orgId, clockComp.id, "event_pass");
  const THIRTY_DAYS_IN_HOURS = 30 * 24;
  const NINETY_DAYS_IN_HOURS = 90 * 24;
  const clockDb = smokeDb();
  try {
    const clockOf = async (competitionId: string) => {
      const [row] = await clockDb<{ started: boolean; hours_from_start: number | null; hours_from_purchase: number; live: boolean }[]>`
        select clock_started_at is not null as started,
               (extract(epoch from pass_ends_at(purchased_at, clock_started_at, safety_stop_at) - clock_started_at) / 3600)::float8 as hours_from_start,
               (extract(epoch from pass_ends_at(purchased_at, clock_started_at, safety_stop_at) - purchased_at) / 3600)::float8 as hours_from_purchase,
               pass_ends_at(purchased_at, clock_started_at, safety_stop_at) > now() as live
          from competition_passes where competition_id = ${competitionId}`;
      return row;
    };

    const waiting = await clockOf(clockComp.id);
    check(
      `pass grants/clock: nothing played yet - the pass applies, its clock has not started and it would stop 90 days after the purchase (${waiting?.hours_from_purchase} h)`,
      waiting?.live === true && waiting.started === false && waiting.hours_from_purchase === NINETY_DAYS_IN_HOURS,
    );

    // The last organiser action on a passed competition is to finish it, and it must not cost them what they paid for.
    const complete = await v1(s, `/api/v1/competitions/${clockComp.id}`, "PATCH", { status: "completed" });
    const completedTier = await tierOn(clockComp.id, "completed");
    const reopen = await v1(s, `/api/v1/competitions/${clockComp.id}`, "PATCH", { status: "live" });
    const reopenedTier = await tierOn(clockComp.id, "reopened");
    check(
      `pass grants/clock: completing the competition ends nothing, and neither does reopening it (${complete.status}/${completedTier.status}, ${reopen.status}/${reopenedTier.status})`,
      complete.status === 200 && completedTier.status === 201 && reopen.status === 200 && reopenedTier.status === 201,
    );

    const match = await timedFixture(s, clockComp.id, { name: "Clock Match", ...genericDiv, entrants: entrants(2, 1, "Clock") });
    const beforePlay = await clockOf(clockComp.id);
    const pad = ledger(s, match.fixtureId);
    const started = await pad.send("core.start", {});
    const result = await pad.send("generic.result", { p1Score: 2, p2Score: 1 });
    const running = await clockOf(clockComp.id);
    check(
      `pass grants/clock: drawing and starting the division does not start it; the first match does (${started.status}, ${result.status}), and the pass then runs 30 days (${running?.hours_from_start} h)`,
      beforePlay?.started === false && started.status === 201 && running?.started === true && running.live && running.hours_from_start === THIRTY_DAYS_IN_HOURS,
    );

    await clockDb`
      update competition_passes
         set purchased_at = now() - make_interval(hours => ${NINETY_DAYS_IN_HOURS + 1}), clock_started_at = null, safety_stop_at = now() - interval '1 hour'
       where competition_id = ${clockComp.id}`;
    await bustOrgEntitlements(s, orgId);
    const endedTier = await tierOn(clockComp.id, "ended");
    check(
      "pass grants/clock: past 90 days the pass no longer lifts sponsors.tiers — the create that held under the pass now 402s",
      endedTier.status === 402 && featureKey(endedTier) === "sponsors.tiers",
    );
    // Out of the active count, so the paid-purchase leg below has the plan's places to itself.
    await v1(s, `/api/v1/competitions/${clockComp.id}`, "PATCH", { status: "archived" });
  } finally {
    await clockDb.end();
  }

  // === the money path — a paid session is filed as the one pass ===============
  // Driven through the app's REAL webhook route with a synthetic, correctly-signed `checkout.session.completed`, because that
  // handler is the only production writer of `competition_passes` and an embedded checkout cannot be completed headlessly. Two
  // sessions on two competitions of this org: the pass that is sold, and a session that was OPENED for the retired larger rung
  // before the change and completes after it (the buyer paid; they must hold the one pass and the credits it grants, and must not
  // be refused). The credit top-up is asserted as the wallet's DELTA against the pass's own catalogue row, read from the table.
  // Each competition is bought out of the plan's live count before the next is created (the passless sibling already holds one).
  const canSignWebhooks = !!process.env.STRIPE_WEBHOOK_SECRET && !!process.env.STRIPE_SECRET_KEY;
  if (canSignWebhooks) {
    const catalogueCredits = await planCap("event_pass", "ai.credits.monthly");
    const paid: string[] = [];
    for (const [label, claim] of [["the pass that is sold", "event_pass"], ["a session opened for the retired larger rung", "event_pass_l"]] as const) {
      const comp = await mkComp(`Grants Paid ${claim}`);
      const intent = `pi_smoke_${tag}_${claim}`;
      const before = await walletBalance(orgId);
      const ack = await postSignedStripeWebhook("checkout.session.completed", {
        id: `cs_smoke_${tag}_${claim}_${comp.id.slice(0, 8)}`,
        object: "checkout.session",
        mode: "payment",
        status: "complete",
        payment_status: "paid",
        currency: "usd",
        customer: null,
        payment_intent: intent,
        metadata: { org_id: orgId, competition_id: comp.id, pass_key: claim },
      });
      const row = await passRowFor(comp.id);
      const credited = (await walletBalance(orgId)) - before;
      check(
        `pass grants/paid: ${label} is accepted (200) and filed as event_pass, carrying its payment intent`,
        ack === 200 && row?.pass_key === "event_pass" && row?.stripe_payment_intent === intent,
      );
      check(
        `pass grants/paid: ${label} credits the wallet the pass's own catalogue row (ai.credits.monthly = ${catalogueCredits}), got ${credited}`,
        credited === catalogueCredits,
      );
      paid.push(comp.id);
    }
    check(`pass grants/paid: both sessions were driven through the webhook (${paid.length} of 2)`, paid.length === 2);

    // A pass's credits are its own bucket on both ledgers, and they last as long as it does. The two credits pages say so, and an ended pass is out of
    // what they say with no row written: nothing runs on the day a pass ends, so only its end is forged here.
    const seaznCredits = await planCap("event_pass", "streaming.credits.monthly");
    const aiCredits = catalogueCredits;
    const inPassBucket = await passBucket(paid);
    check(
      `pass grants/credits: both passes' credits are in the pass bucket of both ledgers (AI ${inPassBucket.ai}, Seazn ${inPassBucket.seazn})`,
      aiCredits > 0 && seaznCredits > 0 && inPassBucket.ai === 2 * aiCredits && inPassBucket.seazn === 2 * seaznCredits,
    );
    const creditsPage = async (kind: "ai" | "stream") => {
      const page = await html(s, `/o/${org.slug}/settings/credits${kind === "stream" ? "?kind=stream" : ""}`);
      const said = /Event Pass credits: (\d+)/.exec(page.body.replace(/<script[\s\S]*?<\/script>/g, ""));
      return { status: page.status, pass: said ? Number(said[1]) : null };
    };
    const held = { ai: await creditsPage("ai"), seazn: await creditsPage("stream"), wallet: await walletBalance(orgId) };
    check(
      `pass grants/credits: the two credits pages name them (AI ${held.ai.status}: ${held.ai.pass}, Seazn ${held.seazn.status}: ${held.seazn.pass})`,
      held.ai.pass === 2 * aiCredits && held.seazn.pass === 2 * seaznCredits,
    );
    await endPasses(paid.slice(0, 1));
    const one = { ai: await creditsPage("ai"), seazn: await creditsPage("stream"), wallet: await walletBalance(orgId) };
    check(
      `pass grants/credits: one pass ended, the other's credits are what is left (AI ${one.ai.pass}, Seazn ${one.seazn.pass}, wallet ${held.wallet} -> ${one.wallet})`,
      one.ai.pass === aiCredits && one.seazn.pass === seaznCredits && one.wallet === held.wallet - aiCredits,
    );
    await endPasses(paid);
    const none = { ai: await creditsPage("ai"), seazn: await creditsPage("stream"), wallet: await walletBalance(orgId) };
    check(
      `pass grants/credits: both ended, the pages answer and name no pass credits (AI ${none.ai.status}: ${none.ai.pass}, Seazn ${none.seazn.status}: ${none.seazn.pass})`,
      none.ai.status === 200 && none.seazn.status === 200 && none.ai.pass === null && none.seazn.pass === null && none.wallet === held.wallet - 2 * aiCredits,
    );
  } else {
    check(
      "pass grants/paid: skipped (no STRIPE_WEBHOOK_SECRET + STRIPE_SECRET_KEY — cannot sign a webhook this server will accept)",
      true,
    );
  }
}

/** The credits in the pass bucket of each ledger that came with these competitions' passes, as the rows say it. */
async function passBucket(competitionIds: string[]): Promise<{ ai: number; seazn: number }> {
  const sql = smokeDb();
  try {
    const [row] = await sql<{ ai: number; seazn: number }[]>`
      select (select coalesce(sum(delta), 0)::int from ai_credit_ledger where bucket = 'pass' and pass_competition_id in ${sql(competitionIds)}) as ai,
             (select coalesce(sum(delta), 0)::int from org_stream_credits where bucket = 'pass' and pass_competition_id in ${sql(competitionIds)}) as seazn`;
    return row;
  } finally {
    await sql.end();
  }
}

/** These passes moved past their safety stop: the passing of time is the one thing smoke cannot drive. */
async function endPasses(competitionIds: string[]): Promise<void> {
  const sql = smokeDb();
  try {
    await sql`
      update competition_passes
         set purchased_at = now() - interval '91 days', clock_started_at = null, safety_stop_at = now() - interval '1 hour'
       where competition_id in ${sql(competitionIds)}`;
  } finally {
    await sql.end();
  }
}

async function passRowFor(competitionId: string): Promise<{ pass_key: string; stripe_payment_intent: string | null } | null> {
  const sql = smokeDb();
  try {
    const [row] = await sql<{ pass_key: string; stripe_payment_intent: string | null }[]>`
      select pass_key, stripe_payment_intent from competition_passes where competition_id = ${competitionId}`;
    return row ?? null;
  } finally {
    await sql.end();
  }
}

/** The pass-shaped plan keys the `plans` table carries, sorted. */
async function passPlanKeysInDb(): Promise<string[]> {
  const sql = smokeDb();
  try {
    const rows = await sql<{ key: string }[]>`select key from plans where left(key, 10) = 'event_pass' order by key`;
    return rows.map((r) => r.key);
  } finally {
    await sql.end();
  }
}
