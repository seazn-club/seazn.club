// Shared state and helpers (pass/fail counters, check, sessions, the HTTP/DB helpers, tag): see the header of that file.
import { readFileSync } from "node:fs";
import { assertPlayerCopyClean, planCapFragments, scanPlayerCopy, type PlayerPage } from "../../../apps/web/src/lib/player-plan-copy.ts";
import { newSession, call, check, signIn, tag, v1, v1data, smokeDb, planCap, planFigure, html, setPlan, grantPass, insertEntitlementOverride, removeEntitlementOverride } from "../harness.ts";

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
 *   5. direct entrants plus sign-ups share the one allowance: with some entered directly, the sign-up that would pass the cap waits;
 *   6. (B4) the organiser's desk says so: the entrants tab and the registration hub show the near-the-limit line, the at-the-limit line
 *      with who is waiting and the offer, nothing for a division that has started, and, after the upgrade, the room line (nobody promoted);
 *   7. (B4) a player is told none of it: every public page of the full division, in every language, is free of plan wording.
 *   8. (PR 5, E1b) the Seazn mark stays on the public site: `/live/<org>` carries the dictionary's "Powered by" text for a Community
 *      organisation, a Pro one and a Community one with an Event Pass (badge removal is staff-granted; no plan buys it).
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
  const first = (await listEntrants(full))[0];
  const withdrawn = await v1(owner, `/api/v1/entrants/${first.id}`, "PATCH", { status: "withdrawn" });
  check("plan limits: an entrant withdraws from the started division", withdrawn.status === 200);
  const back = await v1(owner, `/api/v1/entrants/${first.id}`, "PATCH", { status: "confirmed" });
  check("plan limits: Reinstate on the started division is accepted past the cap", back.status === 200);
  console.log(`plan limits: started - held after late add ${lateHeld}, cap ${cap}`);

  // --- 4. the same Reinstate, before Start, at the cap -----------------------------------------------------------------------------
  const table = await newDivision("Not Started");
  await addTeams(table, "Row", cap);
  const rows = await listEntrants(table);
  await v1(owner, `/api/v1/entrants/${rows[0].id}`, "PATCH", { status: "withdrawn" });
  const refill = await addTeams(table, "Refill", 1);
  check("plan limits: a withdrawn entrant's place is takeable (withdrawn rows hold nothing)", refill.status === 201);
  const refused = await v1(owner, `/api/v1/entrants/${rows[0].id}`, "PATCH", { status: "confirmed" });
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
  /** Each sign-up's status-page capability (`?rid=&token=`), kept for the player sweep below. */
  const capabilities: { group_id: string; access_token: string; status: string }[] = [];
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
    const made = v1data<{ group_id: string; access_token: string; entries: { status: string }[] }>(res);
    statuses.push(made.entries[0]?.status ?? `http ${res.status}`);
    capabilities.push({ group_id: made.group_id, access_token: made.access_token, status: made.entries[0]?.status ?? "" });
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

  // --- 9a. the organiser's desk says where the entrant limit stands (B4) ------------------------------------------------------------
  // Read off the server-rendered pages, anchored on `="` (React writes an omitted attribute as `"$undefined"`). Expected sentences are the
  // en dictionary's own, with the plan's figure read from `plan_entitlements` put in: never typed here. The state is made, not assumed: the
  // `mixed` division holds the cap with one person waiting, `full` has started, `nearly` holds 80% of the cap.
  const uiB4 = JSON.parse(readFileSync(new URL("../../../apps/web/src/dictionaries/en/ui.json", import.meta.url), "utf8")) as Record<string, string>;
  const count = (n: number) => new Intl.NumberFormat("en").format(n);
  const form = (n: number) => new Intl.PluralRules("en").select(n); // "one" | "other"
  const fill = (text: string, vars: Record<string, string | number>) => text.replace(/\{(\w+)\}/g, (_m, k: string) => String(vars[k]));
  const slugOf = async (id: string) => v1data<{ slug: string }>(await v1(owner, `/api/v1/divisions/${id}`)).slug;
  const deskNotice = async (id: string): Promise<{ status: number; kind: string | null; waitingKind: string | null; limit: string | null; waitingSentence: string | null; room: string | null; roomLink: string | null; offers: number; notices: number }> => {
    const page = await html(owner, `/o/${orgSlug}/c/${comp.slug}/d/${await slugOf(id)}?tab=entrants`);
    const text = (fragment: string | undefined) =>
      fragment === undefined ? null : fragment.replace(/<[^>]+>/g, "").replaceAll("&#x27;", "'").replaceAll("&amp;", "&").replace(/\s+/g, " ").trim();
    const head = page.body.match(/data-testid="plan-cap-notice"[^>]*data-limit-kind="([^"]*)"[^>]*data-waiting-kind="([^"]*)"/);
    const limitSegment = page.body.match(/data-testid="plan-cap-limit"[^>]*><p class="break-words">([\s\S]*?)<\/p>/)?.[1];
    const waitingSpan = limitSegment?.match(/data-testid="plan-cap-waiting"[^>]*>([^<]*)</)?.[1];
    return {
      status: page.status,
      kind: head?.[1] ?? null,
      waitingKind: head?.[2] ?? null,
      limit: text(limitSegment?.replace(/<span[^>]*data-testid="plan-cap-waiting"[^>]*>[^<]*<\/span>/, "")),
      waitingSentence: text(waitingSpan),
      room: text(page.body.match(/data-testid="plan-cap-room"[^>]*>([\s\S]*?)<\/p>/)?.[1]),
      roomLink: page.body.match(/<a [^>]*data-testid="plan-cap-waiting-link"[^>]*>/)?.[0] ?? null,
      offers: (page.body.match(/data-testid="plan-cap-offer"/g) ?? []).length,
      notices: (page.body.match(/data-testid="plan-cap-notice"/g) ?? []).length,
    };
  };

  // The `mixed` division: the cap held, one person waiting. At the limit, with who is waiting, and the one offer.
  const atCap = await deskNotice(mixed);
  check("plan limits: the entrants tab renders for the organiser", atCap.status === 200);
  check('plan limits: a division at the cap carries the at-the-limit strip (data-limit-kind="at")', atCap.kind === "at");
  check("plan limits: the at line is the dictionary's sentence with the cap", atCap.limit === fill(uiB4["planCap.at"], { cap: count(cap) }).replaceAll("&#x27;", "'"));
  check("plan limits: it says how many are waiting", atCap.waitingSentence === fill(uiB4[`planCap.atWaiting.${form(1)}`], { count: 1 }));
  check("plan limits: it offers the one way to raise the limit", atCap.offers === 1);

  // Community holds four divisions in a competition, and four exist by now (`full`, `table`, `mixed`, `capDiv`). `table` and `capDiv` are
  // finished with and have no results, so deleting them frees their slots (create.ts counts only live or played divisions).
  // Open registration blocks a delete (409 REGISTRATION_OPEN), and `capDiv` left it open: close it first.
  await v1(owner, `/api/v1/divisions/${capDiv}/registration-settings`, "PUT", { enabled: false, entrant_kind: "team", fee_cents: 0, approval: "auto", form_fields: [], capacity: null });
  for (const [id, what] of [[table, "the finished 'Not Started' division"], [capDiv, "the finished 'Capacity Door' division"]] as const) {
    const gone = await v1(owner, `/api/v1/divisions/${id}`, "DELETE");
    check(`plan limits: ${what} is deleted to free a slot for the desk checks (${gone.status})`, gone.status === 200 || gone.status === 204);
  }
  // A division with 80% of the cap held: near. No stage yet, so no format maximum holds Pro lower: the line says what Pro itself raises it
  // to (its own figure, read from the table), or that Pro has no limit on this format when the plan states none.
  const proPlaces = await planFigure("pro", "entrants.per_division.max");
  check("plan limits: premise - Pro states a figure above Community's, or none", proPlaces !== undefined && (proPlaces === null || proPlaces > cap));
  const nearCount = Math.ceil((cap * 4) / 5);
  const nearly = await newDivision("Nearly Full");
  await addTeams(nearly, "Near", nearCount);
  const nearNotice = await deskNotice(nearly);
  check('plan limits: a division at 80% of the cap carries the near strip (data-limit-kind="near")', nearNotice.kind === "near");
  check(
    "plan limits: the near line is the dictionary's sentence with the figures",
    nearNotice.limit ===
      (proPlaces === null || proPlaces === undefined
        ? fill(uiB4[`planCap.nearNoMax.${form(nearCount)}`], { n: count(nearCount), cap: count(cap) })
        : fill(uiB4[`planCap.near.${form(nearCount)}`], { n: count(nearCount), cap: count(cap), max: count(proPlaces) })),
  );
  check("plan limits: a near line has no offer pill of its own (the sentence names what Pro does)", nearNotice.offers === 0);
  // One short of the near band: nothing.
  const bandLow = Math.ceil((cap * 4) / 5) - 1;
  const quiet = await newDivision("Quiet");
  await addTeams(quiet, "Quiet", bandLow);
  const quietNotice = await deskNotice(quiet);
  check("plan limits: one place under the near band draws no strip at all", quietNotice.notices === 0 && quietNotice.kind === null);

  // `full` started in section 2 and holds more than the cap now: the plan no longer applies to it.
  const startedNotice = await deskNotice(full);
  check("plan limits: a division that has started carries no plan strip however many it holds", startedNotice.notices === 0);
  console.log(`plan limits: desk strips - at "${atCap.limit}" (${atCap.waitingSentence}), near "${nearNotice.limit}", started ${startedNotice.notices}, quiet ${quietNotice.notices}`);

  // The registration hub: the same strip on the division's row, and the meter measured against the cap.
  const hub = await html(owner, `/o/${orgSlug}/c/${comp.slug}/registration`);
  const rowOf = (id: string): string => {
    // Split on the row's own attribute only: `data-registration-hub-row-configure` sits inside every row (before its strip), so a bare
    // substring split cut each row short and its strip fell into a chunk no division id points at.
    const rows = hub.body.split(/data-registration-hub-row(?![-\w])/);
    return rows.find((r) => r.includes(`data-division-id="${id}"`)) ?? "";
  };
  const mixedRow = rowOf(mixed);
  check("plan limits: the registration hub renders and has the division's row", hub.status === 200 && mixedRow !== "");
  check('plan limits: the hub row carries the at-the-limit strip', /data-testid="plan-cap-notice"[^>]*data-limit-kind="at"/.test(mixedRow));
  // The meter counts the places the strip judges (entrants added by hand included): `cap` held, not the registrations alone.
  check(
    "plan limits: the hub row's meter counts the places held, against the cap (no capacity was stored)",
    mixedRow.includes(fill(uiB4["reg.hub.row.capacity.places"], { count: cap, capacity: cap })),
  );
  check(
    "plan limits: the hub row no longer says the registrations alone (the old reading contradicted its own strip)",
    !mixedRow.includes(fill(uiB4["reg.hub.row.capacity.limited"], { count: cap - DIRECT, capacity: cap })),
  );
  check("plan limits: a division with no notice carries no strip on its hub row", !/plan-cap-notice/.test(rowOf(quiet)));

  // --- 9b. a player is told none of it: the public pages of the full division, in every language ---------------------------------------
  // The `mixed` division is at the cap with one person waiting, so every page below is drawn in the state a leak would show in. Read as a
  // reader sees them (scripts and styles dropped), against the organiser's own plan-cap sentences and each language's upgrade words.
  const LOCALES = ["en", "es", "fr", "nl"] as const;
  const dictOf = (locale: string) => JSON.parse(readFileSync(new URL(`../../../apps/web/src/dictionaries/${locale}/ui.json`, import.meta.url), "utf8")) as Record<string, string>;
  const dicts = Object.fromEntries(LOCALES.map((l) => [l, dictOf(l)])) as Record<(typeof LOCALES)[number], Record<string, string>>;
  const fragments = Object.fromEntries(LOCALES.map((l) => [l, planCapFragments(dicts[l])]));
  const waitingEntry = capabilities.find((c) => c.status === "waitlisted");
  const letInEntry = capabilities.find((c) => c.status !== "waitlisted");
  check("plan limits: premise - one sign-up waits and one was let in, so both status pages can be read", waitingEntry !== undefined && letInEntry !== undefined);
  const mixedSlug = await slugOf(mixed);
  const publicPaths: [string, string][] = [
    ["organisation", `/live/${orgSlug}`],
    ["competition", `/live/${orgSlug}/${comp.slug}`],
    ["division", `/live/${orgSlug}/${comp.slug}/${mixedSlug}`],
    ["register", `/live/${orgSlug}/${comp.slug}/register`],
    ["waiting-list status", `/live/${orgSlug}/${comp.slug}/register/status?rid=${waitingEntry?.group_id}&token=${waitingEntry?.access_token}`],
    ["registration status", `/live/${orgSlug}/${comp.slug}/register/status?rid=${letInEntry?.group_id}&token=${letInEntry?.access_token}`],
  ];
  const visible = (body: string) =>
    body
      .replace(/<script[\s\S]*?<\/script>/g, " ")
      .replace(/<style[\s\S]*?<\/style>/g, " ")
      .replace(/<[^>]+>/g, " ")
      .replaceAll("&#x27;", "'")
      .replaceAll("&amp;", "&")
      .replaceAll("&nbsp;", " ");
  const pages: PlayerPage[] = [];
  for (const locale of LOCALES) {
    const reader = newSession();
    reader.cookies.seazn_locale = locale;
    for (const [name, path] of publicPaths) {
      const page = await html(reader, path);
      check(`plan limits: the public ${name} page renders in ${locale}`, page.status === 200);
      pages.push({ where: `${name} (${path.split("?")[0]})`, locale, text: visible(page.body) });
    }
  }
  // NOT read here: the register page's "Full - join the waiting list". That sentence is drawn by the division card on the Entries step, one
  // Continue past the Who step, and the server's markup holds only the first step - this HTTP-only suite cannot get there. The browser sweep
  // (`e2e/player-no-plan-copy.spec.ts`) drives the wizard to the Entries step, asserts the sentence in every language and scans that step too.
  const scan = scanPlayerCopy(pages, { fragments });
  assertPlayerCopyClean(scan, 8);
  check("plan limits: no public page shows plan wording to a player", scan.findings.length === 0);
  console.log(`plan limits: player sweep - pagesChecked=${scan.checked} findings=${scan.findings.length} empty=${scan.empty} locales=${LOCALES.length} routes=${publicPaths.length}`);

  // --- 9. the new-division builder states the limit before the wall (B3) -----------------------------------------------------------
  // The picked card's line, read off the server-rendered page and anchored on `="` (React writes an omitted attribute as `"$undefined"`).
  // Expected sentences are the en dictionary's own, with the plan's figure read from `plan_entitlements` put in: never typed here.
  const ui = JSON.parse(readFileSync(new URL("../../../apps/web/src/dictionaries/en/ui.json", import.meta.url), "utf8")) as Record<string, string>;
  const grouped = (n: number) => new Intl.NumberFormat("en").format(n);
  const pattern = (key: string, vars: Record<string, string>): RegExp =>
    new RegExp("^" + ui[key].replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\\\{(\w+)\\\}/g, (_m, name: string) => vars[name] ?? `{${name}}`) + "$");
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
  const formatMax = communityMatch === null ? NaN : Number(communityMatch[1].replaceAll(",", ""));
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
  check("plan limits: the card states the staff limit, not Community's figure", overriddenMatch !== null && Number(overriddenMatch[1].replaceAll(",", "")) === special);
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
    proMatch !== null && Number(proMatch[1].replaceAll(",", "")) === formatMax,
  );
  check("plan limits: a Pro viewer is never shown Community", !(pro.text ?? "").includes("Community"));
  console.log(`plan limits: builder line (Pro) - text ${JSON.stringify(pro.text)}`);

  // --- 10. the upgrade promotes nobody: room again, and the desk says who is still waiting (B4, ruling B1-3) ---------------------------
  // The `mixed` division held the cap with one person waiting. On Pro the limit is gone, so there is room - and the waiting person must
  // still be waiting, with the desk pointing at the Promote control rather than promoting them.
  const waitingAfter = (await listEntrants(mixed)).length;
  const waitlisted = v1data<{ status: string }[]>(await v1(owner, `/api/v1/divisions/${mixed}/registrations?status=waitlisted`));
  check("plan limits: after the upgrade the waiting sign-up is still waiting (an upgrade never promotes)", waitlisted.length === 1 && waitlisted.every((r) => r.status === "waitlisted"));
  const afterUpgrade = await deskNotice(mixed);
  check('plan limits: on Pro the limit strip is gone and the room strip is drawn (data-waiting-kind="room")', afterUpgrade.kind === "none" || afterUpgrade.kind === null);
  check(
    "plan limits: the room line is the dictionary's sentence with the count, then what to do about it",
    afterUpgrade.room === `${fill(uiB4[`planCap.roomWaiting.${form(1)}`], { count: 1 })} ${uiB4[`planCap.roomAction.${form(1)}`]}`,
  );
  check(
    "plan limits: the action is a link to this division's waiting list in the Registrants tab",
    afterUpgrade.roomLink !== null && /href="[^"]*tab=registrants[^"]*status=waitlisted"/.test(afterUpgrade.roomLink),
  );
  check("plan limits: the room line makes no offer", afterUpgrade.offers === 0);
  console.log(`plan limits: after the upgrade - entrants ${waitingAfter}, waiting ${waitlisted.length}, room line "${afterUpgrade.room}"`);

  // --- 11. the Seazn mark stays on the public site, on every plan (PR 5, E1b) --------------------------------------------------------
  // Badge removal (`dashboard.branding`) is switched on by staff for one organisation and no plan holds it, so the footer's "Powered by"
  // line must be in the server's HTML for Community, Pro and a Community organisation holding an Event Pass. The expected text is the en
  // dictionary's own sentence with the brand slot cut out (never typed here), counted in the page body.
  const publicDict = JSON.parse(readFileSync(new URL("../../../apps/web/src/dictionaries/en/public.json", import.meta.url), "utf8")) as Record<string, string>;
  const poweredBy = publicDict["layout.poweredBy"].split("{brand}")[0].trim();
  check("plan limits: premise - the dictionary's powered-by sentence has text before its brand slot", poweredBy.length > 0);
  const markCount = (body: string): number => body.split(poweredBy).length - 1;
  let markChecked = 0;
  // Read at the plan state each context needs: the page is fetched as soon as the organisation is put in that state.
  const readMark = async (label: string, path: string): Promise<void> => {
    const page = await html(owner, path);
    check(`plan limits: ${label} - the public page renders`, page.status === 200);
    const n = markCount(page.body);
    check(`plan limits: ${label} - the footer carries the Seazn mark ("${poweredBy}")`, n >= 1);
    markChecked++;
    console.log(`plan limits: Seazn mark - ${label}: "${poweredBy}" x${n}`);
  };
  // Pro: the organisation is on Pro here after section 9.
  await readMark("Pro", `/live/${orgSlug}`);
  await setPlan(who.org_id, "community", owner);
  await readMark("Community", `/live/${orgSlug}`);
  await grantPass(who.org_id, comp.id, "event_pass");
  await readMark("Community + Event Pass (organisation page)", `/live/${orgSlug}`);
  await readMark("Community + Event Pass (the passed competition)", `/live/${orgSlug}/${comp.slug}`);
  check("plan limits: the Seazn mark sweep checked every context (anti-vacuity)", markChecked === 4);
}
