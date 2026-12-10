// Shared state and helpers (pass/fail counters, check, sessions, the HTTP/DB helpers, tag): see the header of that file.
import { type Session, newSession, call, check, signIn, tag, html, v1, v1data, smokeDb, bustOrgEntitlements } from "../harness.ts";

/** SPEC-1 discipline (PROMPT-79): Pro org auto-accumulates a 5-yellow ban the
 *  organiser confirms (→ active + public strip); a free org gets 402 on the
 *  rules PUT and a PlusReveal on the Discipline tab. Cards must be seeded
 *  BEFORE checking (empty-doc false-green lesson). */
export async function disciplineSuite(
  admin: Session,
  proOrgId: string,
  proOrgSlug: string,
): Promise<void> {
  admin.cookies["seazn_org"] = proOrgId;

  const comp = v1data<{ id: string; slug: string }>(
    await v1(admin, "/api/v1/competitions", "POST", { ends_on: "2030-12-31",
      name: `Discipline Cup ${tag}`,
      visibility: "public",
    }),
  );
  const div = v1data<{ id: string; slug: string }>(
    await v1(admin, `/api/v1/competitions/${comp.id}/divisions`, "POST", {
      name: "Prem",
      sport_key: "football",
      variant_key: "11-a-side",
    }),
  );
  check("disc: football division created", !!div.id);

  const player = v1data<{ id: string }>(
    await v1(admin, "/api/v1/persons", "POST", {
      full_name: `Card Magnet ${tag}`,
      consent: { public_name: true },
    }),
  );
  const ents = v1data<{ id: string }[]>(
    await v1(admin, `/api/v1/divisions/${div.id}/entrants`, "POST", [
      {
        kind: "team",
        display_name: `Rovers ${tag}`,
        seed: 1,
        members: [{ person_id: player.id }],
      },
      { kind: "team", display_name: `City ${tag}`, seed: 2 },
    ]),
  );
  const rovers = ents[0].id;

  // Enable rules (FA default shape) — 5 yellows → 1 match.
  const put = await v1(admin, `/api/v1/divisions/${div.id}/discipline-rules`, "PUT", {
    enabled: true,
    rules: {
      accumulation: [
        { key: "yellow_5", color: "yellow", count: 5, ban_matches: 1 },
        { key: "yellow_10", color: "yellow", count: 10, ban_matches: 2 },
      ],
      dismissal: [
        { key: "second_yellow", color: "second_yellow", ban_matches: 1 },
        { key: "red", color: "red", ban_matches: 1 },
      ],
    },
  });
  check(
    "disc: pro enables rules",
    put.status === 200 && v1data<{ enabled: boolean }>(put).enabled === true,
  );

  // League with 5 legs → 5 Rovers-vs-City fixtures.
  const stageId = v1data<{ id: string }>(
    await v1(admin, `/api/v1/divisions/${div.id}/stages`, "POST", {
      seq: 1,
      kind: "league",
      name: "League",
      config: { legs: 5 },
    }),
  ).id;
  const fixtures = v1data<{ fixtures: { id: string }[] }>(
    await v1(admin, `/api/v1/stages/${stageId}/generate`, "POST"),
  ).fixtures;
  check("disc: 5 fixtures generated (legs:5)", fixtures.length === 5);
  await v1(admin, `/api/v1/divisions/${div.id}/start`, "POST");

  // Seed one yellow per fixture — lineup must carry the player for the card.
  for (const fx of fixtures) {
    await v1(admin, `/api/v1/fixtures/${fx.id}/lineups/${rovers}`, "PUT", {
      slots: [
        {
          person_id: player.id,
          slot: "starting",
          position_key: "FW",
          order_no: 1,
          roles: [],
        },
      ],
    });
    const started = await v1(admin, `/api/v1/fixtures/${fx.id}/events`, "POST", {
      expected_seq: 0,
      type: "core.start",
      payload: {},
    });
    const seq = v1data<{ seq: number }>(started).seq;
    await v1(admin, `/api/v1/fixtures/${fx.id}/events`, "POST", {
      expected_seq: seq,
      type: "football.card",
      payload: { by: rovers, person: player.id, color: "yellow" },
    });
  }

  const pending = v1data<{ id: string; status: string; source: string }[]>(
    await v1(admin, `/api/v1/divisions/${div.id}/suspensions?status=pending`),
  );
  const auto = pending.find((s) => s.source === "auto_accumulation");
  check("disc: 5 yellows raise a pending accumulation ban", !!auto);

  // Same guard as the news feed above: an unrecognised ?status= is refused
  // rather than widened. Serving served and waived bans to a caller who asked
  // for pending is a worse answer than an error.
  const badSusp = await v1(admin, `/api/v1/divisions/${div.id}/suspensions?status=pendign`);
  check(
    "disc: a misspelled ?status= 400s instead of listing every suspension " +
      `(status=${badSusp.status})`,
    badSusp.status === 400,
  );

  if (auto) {
    const confirmed = await v1(admin, `/api/v1/suspensions/${auto.id}`, "PATCH", {
      kind: "confirm",
    });
    check(
      "disc: confirm activates the ban",
      v1data<{ status: string }>(confirmed).status === "active",
    );
  }
  const active = v1data<{ status: string }[]>(
    await v1(admin, `/api/v1/divisions/${div.id}/suspensions?status=active`),
  );
  check("disc: ban listed active after confirm", active.length >= 1);

  // The strip sits under the standings, so it is in the Standings tab's own document (W5 follow-ups B3: the bare division
  // route carries the Schedule only; the proxy serves `?tab=standings` from `tab/standings`).
  const pub = await html(newSession(), `/live/${proOrgSlug}/${comp.slug}/${div.slug}?tab=standings`);
  check(
    "disc: public suspensions strip shows the ban",
    pub.status === 200 && pub.body.includes("Suspensions") && pub.body.includes("to serve"),
  );

  // --- Free path: 402 on the rules PUT + PlusReveal on the Discipline tab ---
  const free = newSession();
  await signIn(free, `delivered+disc_free_${tag}@resend.dev`);
  const freeOrgs = (await call(free, "/api/orgs")) as {
    id: string;
    slug: string;
  }[];
  const freeOrg = freeOrgs[0];
  const freeComp = v1data<{ id: string; slug: string }>(
    await v1(free, "/api/v1/competitions", "POST", { ends_on: "2030-12-31",
      name: `Free Disc ${tag}`,
      visibility: "public",
    }),
  );
  const freeDiv = v1data<{ id: string; slug: string }>(
    await v1(free, `/api/v1/competitions/${freeComp.id}/divisions`, "POST", {
      name: "Sunday",
      sport_key: "football",
      variant_key: "11-a-side",
    }),
  );
  const freePut = await v1(free, `/api/v1/divisions/${freeDiv.id}/discipline-rules`, "PUT", {
    enabled: true,
    rules: { accumulation: [], dismissal: [] },
  });
  check("disc: free rules PUT → 402", freePut.status === 402);
  const freeTab = await html(
    free,
    `/o/${freeOrg.slug}/c/${freeComp.slug}/d/${freeDiv.slug}?tab=discipline`,
  );
  check(
    "disc: free Discipline tab shows the PlusReveal",
    freeTab.status === 200 && freeTab.body.includes("discipline.enforced"),
  );

  // --- C4b (owner, 2026-12-10): the plan ends, and a division that ALREADY USES suspensions keeps them ---
  // A free org's competition holds an Event Pass (forged, as passGrants.ts does) while the rules are written and two bans are raised;
  // the pass then ends. The division keeps its list and its decisions, its rules are read-only (`locked`) and still cannot be changed,
  // and a sibling division that never used suspensions stays gated.
  const HOUR = 3_600_000;
  const keptComp = v1data<{ id: string; slug: string }>(
    await v1(free, "/api/v1/competitions", "POST", { ends_on: "2030-12-31", name: `Kept Disc ${tag}`, visibility: "private" }),
  );
  const keptDiv = v1data<{ id: string; slug: string }>(
    await v1(free, `/api/v1/competitions/${keptComp.id}/divisions`, "POST", { name: "Used", sport_key: "football", variant_key: "11-a-side" }),
  );
  const siblingDiv = v1data<{ id: string }>(
    await v1(free, `/api/v1/competitions/${keptComp.id}/divisions`, "POST", { name: "Never used", sport_key: "football", variant_key: "11-a-side" }),
  );
  const db = smokeDb();
  try {
    const now = Date.now();
    await db`insert into competition_passes (competition_id, org_id, pass_key, purchased_at, clock_started_at, safety_stop_at)
             values (${keptComp.id}, ${freeOrg.id}, 'event_pass', ${new Date(now - 240 * HOUR)}, ${new Date(now - 216 * HOUR)}, ${new Date(now - 240 * HOUR + 2160 * HOUR)})`;
    await bustOrgEntitlements(free, freeOrg.id);
    const rules = { accumulation: [], dismissal: [{ key: "red", color: "red", ban_matches: 1 }] };
    const written = await v1(free, `/api/v1/divisions/${keptDiv.id}/discipline-rules`, "PUT", { enabled: true, rules });
    check("disc/kept: premise — the rules are written while the pass runs (200)", written.status === 200);
    const keptPlayer = v1data<{ id: string }>(
      await v1(free, "/api/v1/persons", "POST", { full_name: `Kept Player ${tag}`, consent: { public_name: true } }),
    );
    const keptEntrants = await v1(free, `/api/v1/divisions/${keptDiv.id}/entrants`, "POST", [
      { kind: "team", display_name: `Kept A ${tag}`, seed: 1, members: [{ person_id: keptPlayer.id }] },
      { kind: "team", display_name: `Kept B ${tag}`, seed: 2 },
    ]);
    check("disc/kept: premise — the entrants are added (201)", keptEntrants.status === 201);
    const ban = v1data<{ id: string; status: string }>(
      await v1(free, `/api/v1/divisions/${keptDiv.id}/suspensions`, "POST", { person_id: keptPlayer.id, matches_total: 2, reason: "violent conduct" }),
    );
    check("disc/kept: premise — a ban is recorded while the pass runs (pending)", ban.status === "pending");

    await db`update competition_passes
                set purchased_at = ${new Date(now - 1000 * HOUR)}, clock_started_at = ${new Date(now - 744 * HOUR)},
                    safety_stop_at = ${new Date(now - 1000 * HOUR + 2160 * HOUR)}
              where competition_id = ${keptComp.id}`;
    await bustOrgEntitlements(free, freeOrg.id);

    const siblingBefore = await v1(free, `/api/v1/divisions/${siblingDiv.id}/suspensions`);
    check(`disc/kept: premise — the pass has ended: a division that never used suspensions is gated (${siblingBefore.status})`, siblingBefore.status === 402);
    const listed = await v1(free, `/api/v1/divisions/${keptDiv.id}/suspensions`);
    check(
      "disc/kept: the division that uses suspensions still lists them (200, the waiting ban is there)",
      listed.status === 200 && v1data<{ id: string }[]>(listed).some((r) => r.id === ban.id),
    );
    const readRules = await v1(free, `/api/v1/divisions/${keptDiv.id}/discipline-rules`);
    check(
      "disc/kept: its rules read back as stored and locked",
      readRules.status === 200 && v1data<{ enabled: boolean; locked: boolean }>(readRules).locked === true && v1data<{ enabled: boolean }>(readRules).enabled === true,
    );
    const changed = await v1(free, `/api/v1/divisions/${keptDiv.id}/discipline-rules`, "PUT", { enabled: false, rules });
    check(`disc/kept: changing the rules is still refused (402, ${changed.status})`, changed.status === 402);
    const decided = await v1(free, `/api/v1/suspensions/${ban.id}`, "PATCH", { kind: "confirm" });
    check(
      "disc/kept: the waiting ban can be confirmed (active)",
      decided.status === 200 && v1data<{ status: string }>(decided).status === "active",
    );
    const tab = await html(free, `/o/${freeOrg.slug}/c/${keptComp.slug}/d/${keptDiv.slug}?tab=discipline`);
    check(
      "disc/kept: the Discipline tab lists the ban and says the suspensions keep working",
      tab.status === 200 && tab.body.includes("Your suspensions keep working") && tab.body.includes(`Kept Player ${tag}`),
    );
    const siblingAfter = await v1(free, `/api/v1/divisions/${siblingDiv.id}/suspensions`);
    check(`disc/kept: the sibling division stays gated after all of it (${siblingAfter.status})`, siblingAfter.status === 402);
  } finally {
    await db.end();
  }
}
