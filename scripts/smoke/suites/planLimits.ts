// Shared state and helpers (pass/fail counters, check, sessions, the HTTP/DB helpers, tag): see the header of that file.
import { readFileSync } from "node:fs";
import { newSession, call, check, signIn, tag, v1, v1data, smokeDb, planCap, html, setPlan, insertEntitlementOverride, removeEntitlementOverride } from "../harness.ts";

/**
 * The plan's entrant cap (`entrants.per_division.max`), over real HTTP against a Community organisation.
 *
 * The cap counts the places a division HOLDS - live entrants plus sign-ups that hold a place - at every door where an entrant can
 * join, and applies before Start only. Each check below is sized to fail on the ONE behaviour it guards:
 *
 *   1. the cap-th entrant is accepted and the next is refused 402, and the refusal names `entrants.per_division.max`;
 *   2. a division that has started takes a late entrant past the cap;
 *   3. Reinstate on a started division takes a returning entrant past the cap;
 *   4. the same division, not started, refuses its Reinstate at the cap;
 *   5. direct entrants plus sign-ups share the one allowance: with some entered directly, the sign-up that would pass the cap waits.
 *
 * The cap is read from `plan_entitlements` (the table the resolver reads), never typed here, so a re-cut moves the checks with it.
 * Every count that is checked is printed, so a run that checked nothing is visible.
 */
export async function planLimitsSuite(): Promise<void> {
  const db = smokeDb();
  let cap: number;
  try {
    const [row] = await db<{ int_value: number | null }[]>`
      select int_value from plan_entitlements where plan_key = 'community' and feature_key = 'entrants.per_division.max'`;
    if (!row || row.int_value === null) throw new Error("plan limits: community has no finite entrants.per_division.max");
    cap = row.int_value;
  } finally {
    await db.end();
  }
  check("plan limits: premise - the cap leaves room for the direct-plus-sign-up case", cap > 4);

  const owner = newSession();
  const who = await signIn(owner, `delivered+smoke-plan-limits-${tag}@resend.dev`);
  // A brand-new account is on Community: the plan under test. The org is read back rather than assumed.
  const orgs = (await call(owner, "/api/orgs")) as { id: string; slug: string }[];
  const orgSlug = orgs.find((o) => o.id === who.org_id)?.slug ?? "";
  check("plan limits: the org's slug resolves", orgSlug !== "");

  const comp = v1data<{ id: string; slug: string }>(
    await v1(owner, "/api/v1/competitions", "POST", { name: `Plan Limits ${tag}`, ends_on: "2030-12-31", visibility: "public" }),
  );
  const newDivision = async (name: string): Promise<string> =>
    v1data<{ id: string }>(
      await v1(owner, `/api/v1/competitions/${comp.id}/divisions`, "POST", {
        name,
        sport_key: "football",
        variant_key: "11-a-side",
        config: {},
      }),
    ).id;
  const team = (n: string) => ({ kind: "team", display_name: n, members: [] });
  const addTeams = (divisionId: string, label: string, count: number) =>
    v1(owner, `/api/v1/divisions/${divisionId}/entrants`, "POST", Array.from({ length: count }, (_, i) => team(`${label} ${i + 1}`)));
  const listEntrants = async (divisionId: string) =>
    v1data<{ id: string; status: string }[]>(await v1(owner, `/api/v1/divisions/${divisionId}/entrants`));

  // --- 1. create: the cap-th is accepted, the next is refused 402 -----------------------------------------------------------------
  const full = await newDivision("Full Table");
  const filled = await addTeams(full, "Seed", cap);
  check(`plan limits: ${cap} entrants (the cap) are accepted in one batch`, filled.status === 201);
  const over = await addTeams(full, "Over", 1);
  const overErr = (over.json.error as { feature_key?: string } | undefined) ?? {};
  check("plan limits: the next entrant is refused 402", over.status === 402);
  check("plan limits: the refusal names entrants.per_division.max", overErr.feature_key === "entrants.per_division.max");
  const heldAfterRefusal = (await listEntrants(full)).length;
  check("plan limits: the refused entrant was not written", heldAfterRefusal === cap);
  console.log(`plan limits: create - cap ${cap}, entrants after the refused add ${heldAfterRefusal}`);

  // --- 2 + 3. a started division takes a late entry and a Reinstate past the cap ----------------------------------------------------
  const stage = await v1(owner, `/api/v1/divisions/${full}/stages`, "POST", { seq: 1, kind: "league", name: "League", config: { legs: 1 } });
  check("plan limits: a league stage is created over the full field", stage.status === 201);
  const started = await v1(owner, `/api/v1/divisions/${full}/start`, "POST");
  check("plan limits: a division holding the cap starts (Start never asks the plan)", started.status === 200 || started.status === 201);
  const late = await addTeams(full, "Late", 1);
  check("plan limits: late entry into the started division is accepted past the cap", late.status === 201);
  const lateHeld = (await listEntrants(full)).filter((e) => e.status !== "withdrawn").length;
  check("plan limits: the started division holds more than the cap", lateHeld > cap);
  const first = (await listEntrants(full))[0]!;
  const withdrawn = await v1(owner, `/api/v1/entrants/${first.id}`, "PATCH", { status: "withdrawn" });
  check("plan limits: an entrant withdraws from the started division", withdrawn.status === 200);
  const back = await v1(owner, `/api/v1/entrants/${first.id}`, "PATCH", { status: "confirmed" });
  check("plan limits: Reinstate on the started division is accepted past the cap", back.status === 200);
  console.log(`plan limits: started - held after late add ${lateHeld}, cap ${cap}`);

  // --- 4. the same Reinstate, before Start, at the cap -----------------------------------------------------------------------------
  const table = await newDivision("Not Started");
  await addTeams(table, "Row", cap);
  const rows = await listEntrants(table);
  await v1(owner, `/api/v1/entrants/${rows[0]!.id}`, "PATCH", { status: "withdrawn" });
  const refill = await addTeams(table, "Refill", 1);
  check("plan limits: a withdrawn entrant's place is takeable (withdrawn rows hold nothing)", refill.status === 201);
  const refused = await v1(owner, `/api/v1/entrants/${rows[0]!.id}`, "PATCH", { status: "confirmed" });
  check("plan limits: Reinstate before Start into a full division is refused 402", refused.status === 402);

  // --- 5. direct entrants and sign-ups share one allowance -------------------------------------------------------------------------
  const DIRECT = cap - 12;
  const SIGNUPS = 13; // one more than the room left: the last one waits
  const mixed = await newDivision("Mixed Roster");
  await v1(owner, `/api/v1/divisions/${mixed}/registration-settings`, "PUT", {
    enabled: true,
    entrant_kind: "team",
    fee_cents: 0,
    approval: "auto",
    form_fields: [],
    capacity: null,
  });
  await addTeams(mixed, "Direct", DIRECT);
  const statuses: string[] = [];
  for (let n = 1; n <= SIGNUPS; n++) {
    const res = await v1(
      newSession(),
      `/api/v1/public/orgs/${orgSlug}/competitions/${comp.slug}/register`,
      "POST",
      {
        contact: { name: `Rep ${n}`, email: `delivered+smoke-plan-limits-${tag}-${n}@resend.dev` },
        privacy_consent: true,
        entries: [
          { division_id: mixed, entrant_kind: "team", team_name: `Sign-up FC ${n}`, players: [{ full_name: `Captain ${n}` }], answers: {} },
        ],
      },
    );
    statuses.push(v1data<{ entries: { status: string }[] }>(res).entries[0]?.status ?? `http ${res.status}`);
  }
  const letIn = statuses.filter((s) => s !== "waitlisted").length;
  const waiting = statuses.filter((s) => s === "waitlisted").length;
  check(`plan limits: ${DIRECT} direct + ${cap - DIRECT} sign-ups fill the division`, letIn === cap - DIRECT);
  check("plan limits: the sign-up past the cap waits", waiting === SIGNUPS - (cap - DIRECT) && statuses[SIGNUPS - 1] === "waitlisted");
  console.log(`plan limits: mixed roster - direct ${DIRECT}, sign-ups let in ${letIn}, waiting ${waiting}, cap ${cap}`);

  // --- 6. teams: the cap-th saved team is accepted, the next is refused 402 --------------------------------------------------------
  const teamsCap = await planCap("community", "teams.max");
  const teamsBefore = v1data<{ id: string }[]>(await v1(owner, "/api/v1/teams")).length;
  check("plan limits: premise - the org has room to fill the teams cap", teamsBefore < teamsCap);
  let teamsMade = 0;
  for (let n = teamsBefore + 1; n <= teamsCap; n++) {
    const made = await v1(owner, "/api/v1/teams", "POST", { name: `Cap Team ${n} ${tag}` });
    if (made.status === 201) teamsMade += 1;
  }
  check(`plan limits: teams up to the cap (${teamsCap}) are accepted`, teamsBefore + teamsMade === teamsCap);
  const teamOver = await v1(owner, "/api/v1/teams", "POST", { name: `Over Team ${tag}` });
  const teamOverErr = (teamOver.json.error as { feature_key?: string } | undefined) ?? {};
  check("plan limits: the team past the cap is refused 402", teamOver.status === 402);
  check("plan limits: the refusal names teams.max", teamOverErr.feature_key === "teams.max");
  const teamsAfter = v1data<{ id: string }[]>(await v1(owner, "/api/v1/teams")).length;
  check("plan limits: the refused team was not written", teamsAfter === teamsCap);
  console.log(`plan limits: teams - cap ${teamsCap}, before ${teamsBefore}, after the refused add ${teamsAfter}`);

  // --- 7. registration capacity: new past the cap refused; a stored value above it saves, lowers, and is not raised ------------------
  const capDiv = await newDivision("Capacity Door");
  const putCapacity = (capacity: number | null, extra: Record<string, unknown> = {}) =>
    v1(owner, `/api/v1/divisions/${capDiv}/registration-settings`, "PUT", {
      enabled: true,
      entrant_kind: "team",
      fee_cents: 0,
      approval: "auto",
      form_fields: [],
      capacity,
      ...extra,
    });
  const capErr = (r: { json: { error?: unknown } }) => (r.json.error as { code?: string; limit?: number } | undefined) ?? {};
  const newOver = await putCapacity(cap + 1);
  check("plan limits: a NEW capacity past the entrant cap is refused 422", newOver.status === 422);
  check("plan limits: the refusal is coded CAPACITY_OVER_PLAN and carries the limit", capErr(newOver).code === "CAPACITY_OVER_PLAN" && capErr(newOver).limit === cap);
  check("plan limits: a capacity of exactly the cap saves", (await putCapacity(cap)).status === 200);
  const storedAbove = 2 * cap;
  const storeDb = smokeDb();
  try {
    await storeDb`update registration_settings set capacity = ${storedAbove} where division_id = ${capDiv}`;
  } finally {
    await storeDb.end();
  }
  const closesAt = "2031-01-01T00:00:00.000Z";
  const resave = await putCapacity(storedAbove, { closes_at: closesAt });
  check("plan limits: the stored capacity above the cap saves unchanged with a new closes_at", resave.status === 200);
  const resaved = v1data<{ capacity: number | null; closes_at: string | null }>(resave);
  check("plan limits: the capacity stayed and the new closes_at landed", resaved.capacity === storedAbove && new Date(resaved.closes_at ?? 0).toISOString() === closesAt);
  check("plan limits: raising the stored capacity above the cap is refused 422", (await putCapacity(storedAbove + 1, { closes_at: closesAt })).status === 422);
  check("plan limits: lowering it, still above the cap, saves", (await putCapacity(storedAbove - 1, { closes_at: closesAt })).status === 200);
  console.log(`plan limits: capacity - cap ${cap}, stored ${storedAbove}, refused new ${cap + 1}`);

  // --- 8. competitions: the cap-th active competition is accepted, the next is refused 402 -------------------------------------------
  const compsCap = await planCap("community", "competitions.max_active");
  const compsBefore = v1data<{ items: { id: string }[] }>(await v1(owner, "/api/v1/competitions")).items.length;
  check("plan limits: premise - the org has room to fill the competitions cap", compsBefore < compsCap);
  let compsMade = 0;
  for (let n = compsBefore + 1; n <= compsCap; n++) {
    const made = await v1(owner, "/api/v1/competitions", "POST", { name: `Cap Comp ${n} ${tag}`, ends_on: "2030-12-31", visibility: "public" });
    if (made.status === 201) compsMade += 1;
  }
  check(`plan limits: competitions up to the cap (${compsCap}) are accepted`, compsBefore + compsMade === compsCap);
  const compOver = await v1(owner, "/api/v1/competitions", "POST", { name: `Over Comp ${tag}`, ends_on: "2030-12-31", visibility: "public" });
  const compOverErr = (compOver.json.error as { feature_key?: string } | undefined) ?? {};
  check("plan limits: the competition past the cap is refused 402", compOver.status === 402);
  check("plan limits: the refusal names competitions.max_active", compOverErr.feature_key === "competitions.max_active");
  const compsAfter = v1data<{ items: { id: string }[] }>(await v1(owner, "/api/v1/competitions")).items.length;
  check("plan limits: the refused competition was not written", compsAfter === compsCap);
  console.log(`plan limits: competitions - cap ${compsCap}, before ${compsBefore}, after the refused create ${compsAfter}`);

  // --- 9. the new-division builder states the limit before the wall (B3) -----------------------------------------------------------
  // The picked card's line, read off the server-rendered page and anchored on `="` (React writes an omitted attribute as `"$undefined"`).
  // Expected sentences are the en dictionary's own, with the plan's figure read from `plan_entitlements` put in: never typed here.
  const ui = JSON.parse(readFileSync(new URL("../../../apps/web/src/dictionaries/en/ui.json", import.meta.url), "utf8")) as Record<string, string>;
  const grouped = (n: number) => new Intl.NumberFormat("en").format(n);
  const pattern = (key: string, vars: Record<string, string>): RegExp =>
    new RegExp("^" + ui[key]!.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\\\{(\w+)\\\}/g, (_m, name: string) => vars[name] ?? `{${name}}`) + "$");
  const builderLine = async (): Promise<{ status: number; kind: string | null; text: string | null; lines: number }> => {
    const page = await html(owner, `/o/${orgSlug}/c/${comp.slug}/d/new`);
    const found = [...page.body.matchAll(/<span[^>]*data-testid="division-builder-max-entrants"[^>]*data-cap-line="([^"]*)"[^>]*>([^<]*)</g)];
    return {
      status: page.status,
      kind: found[0]?.[1] ?? null,
      text: found[0]?.[2]?.replaceAll("&#x27;", "'").replaceAll("&amp;", "&") ?? null,
      lines: found.length,
    };
  };
  const community = await builderLine();
  check("plan limits: the builder page renders for a Community organisation", community.status === 200);
  check("plan limits: the picked card carries exactly one cap line", community.lines === 1);
  check('plan limits: a Community viewer is shown the plan line (data-cap-line="plan")', community.kind === "plan");
  const communityMatch = pattern("divBuilder.card.capCommunity", { cap: grouped(cap), max: "([\\d,]+)" }).exec(community.text ?? "");
  check("plan limits: the line says Community's figure beside the format's maximum, from the dictionary's sentence", communityMatch !== null);
  const formatMax = communityMatch === null ? NaN : Number(communityMatch[1]!.replaceAll(",", ""));
  check("plan limits: the format's maximum on the line is above the plan's figure (else Pro would add nothing)", formatMax > cap);
  console.log(`plan limits: builder line (Community) - cap ${cap}, format max ${formatMax}, text ${JSON.stringify(community.text)}`);

  // The same Community organisation with a staff limit on this key: the limit in force is no longer Community's figure, so the card states
  // the smaller of that limit and the format's maximum and names no plan (B3 fix round, review I3).
  const special = cap * 2;
  check("plan limits: premise - a staff limit of twice Community's figure is still below the format's maximum", special < formatMax);
  await insertEntitlementOverride(owner, who.org_id, "entrants.per_division.max", special);
  const overridden = await builderLine();
  await removeEntitlementOverride(owner, who.org_id, "entrants.per_division.max");
  check('plan limits: a Community organisation with a staff limit is shown the format line (data-cap-line="format")', overridden.kind === "format");
  const overriddenMatch = pattern("divBuilder.card.maxEntrants", { max: "([\\d,]+)" }).exec(overridden.text ?? "");
  check("plan limits: the card states the staff limit, not Community's figure", overriddenMatch !== null && Number(overriddenMatch[1]!.replaceAll(",", "")) === special);
  check("plan limits: the card never names Community for a limit that is not Community's", !(overridden.text ?? "").includes("Community"));
  const restored = await builderLine();
  check('plan limits: with the staff limit taken back the Community line returns (data-cap-line="plan")', restored.kind === "plan");

  // The same competition on Pro: no plan limit, so the line is the format's maximum alone and never names Community.
  await setPlan(who.org_id, "pro", owner);
  const pro = await builderLine();
  check("plan limits: the builder page renders for a Pro organisation", pro.status === 200);
  check('plan limits: a Pro viewer is shown the format line (data-cap-line="format")', pro.kind === "format");
  const proMatch = pattern("divBuilder.card.maxEntrants", { max: "([\\d,]+)" }).exec(pro.text ?? "");
  check("plan limits: the Pro line is the dictionary's format-maximum sentence", proMatch !== null);
  // The two lines are the same format on the same page: the maximum Community's line promises on Pro is the one Pro's own line states.
  check(
    "plan limits: the maximum on the Community line is the number on the Pro line",
    proMatch !== null && Number(proMatch[1]!.replaceAll(",", "")) === formatMax,
  );
  check("plan limits: a Pro viewer is never shown Community", !(pro.text ?? "").includes("Community"));
  console.log(`plan limits: builder line (Pro) - text ${JSON.stringify(pro.text)}`);
}
