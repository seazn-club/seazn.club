// The plan's entrant cap (`entrants.per_division.max`) judged on the places a division HOLDS - live entrants plus sign-ups that hold a
// place (`heldPlaces`) - at every door where an entrant can join: the organiser's add, the import, the public sign-up, the organiser's
// Promote, Reinstate, and the public places-left read. A division that is running is never blocked, and Start never asks the plan.
//
// Every case drives the REAL door (createEntrants, commitImport, submitRegistrationGroup, promoteFromWaitlist, patchEntrant,
// publicRegistrationInfo, startDivision) against a real Postgres. The plan figures are read back from the catalogue and the resolver
// (`planFiniteInt`, `getLimit`), never typed here; the format maximum is the app's own declaration (`formatMaxEntrants`).
//
// Another sport: football (team entrants) and chess (individual entrants) both, wherever a case is about the cap alone. Single-sport
// cases say why: the import builds TEAM entrants (chess is individual-only), and the format-maximum drive is a pure function of the
// first stage, so it runs on one sport and the sweep covers every sport's declared formats.
//
// Real Postgres required (skipped without DATABASE_URL).
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { builtinModules } from "@seazn/engine/sports";
import { effectiveEntrantModel } from "@seazn/engine/sport";
import { sql } from "@/lib/db";
import { getLimit, invalidateOrgEntitlements } from "@/lib/entitlements";
import { HttpError, PaymentRequiredError } from "@/lib/errors";
import { setOrgPlan } from "@/lib/__tests__/_billing-group";
import { planFiniteInt } from "@/lib/__tests__/_plan-catalogue";
import { buildTemplateStages, templatesForSport, type StageDraft } from "@/lib/format-templates";
import { formatMaxEntrants, formatMaxGate } from "@/lib/format-max-entrants";
import { PROMOTE_PLAN_LIMIT_CODE } from "@/lib/registration-promote";
import type { AuthCtx } from "@/server/api-v1/auth";
import type { CreateEntrant } from "@/server/api-v1/schemas";
import { createCompetition } from "../competitions";
import { createDivision } from "../divisions";
import { createEntrants, patchEntrant } from "../entrants";
import { createStages } from "../stages";
import { startDivision } from "../schedule";
import { commitImport, createImport } from "../imports";
import { publicRegistrationInfo } from "../registrations/settings";
import { putRegistrationSettings, sweepRegistrations } from "../registrations";
import { promoteFromWaitlist, rejectRegistration, withdrawRegistration } from "../registration-approval";
import { submitRegistrationGroup } from "../registration-submit";
import { DEPARTED_STATUS_KEYS } from "@/lib/departed-status-keys";
import { SPOT_HOLDERS } from "@/lib/registration-status";
import { IMPORT_DIVISION_GONE, IMPORT_DIVISIONS_CHANGED } from "@/lib/import-stale-plan";
import { assertImportEntrantRoom, ENTRANT_CAP_KEY, isRunningDivision, planCapIn } from "../entrant-plan-cap";
import { holdingDivisionLock } from "./_hold-division-lock";
import { truthRig } from "./_americano-truth-rig";
import { seedOwner } from "./_external-play-seed";
import { SETTINGS_BASE, seedRegistration } from "./_registration-fixtures";

const HAS_DB = !!process.env.DATABASE_URL;
const FEES = { fee_cents: 0, currency: "gbp", payment_method: "offline" as const };
/** The server source tree, for the scans that name where a door applies the format maximum. */
const SERVER = join(import.meta.dirname, "..", "..");

/** Community's and Pro's per-division caps, read from the plan catalogue in `beforeAll`: never typed here. */
let CAP = 0;
let PRO_CAP = 0;

beforeAll(async () => {
  if (!HAS_DB) return;
  CAP = await planFiniteInt(sql, "community", ENTRANT_CAP_KEY);
  PRO_CAP = await planFiniteInt(sql, "pro", ENTRANT_CAP_KEY);
  // Anti-vacuity: every case below needs room for a batch of two under the cap, and a cap that a handful of entrants can reach.
  expect(CAP, "premise: Community's cap leaves room for a batch of two").toBeGreaterThan(4);
});

afterAll(async () => {
  if (HAS_DB) await sql.end({ timeout: 2 }).catch(() => undefined);
});

// ─── The rig ─────────────────────────────────────────────────────────────────────────────────────────────────

type Sport = "football" | "chess" | "badminton";
/** The sports every case is swept over by default: a team sport and an individual-only one. Badminton (pairs) has its own cases below. */
const SPORTS: readonly Sport[] = ["football", "chess"];
/** The entrant kind each sport takes: football plays teams, chess is individual-only (owner ruling 2026-10-26), badminton doubles are pairs. */
const KIND: Record<Sport, "team" | "individual" | "pair"> = { football: "team", chess: "individual", badminton: "pair" };
const BADMINTON = builtinModules.find((m) => m.key === "badminton")!;

interface Scene {
  auth: AuthCtx;
  sport: Sport;
  competitionId: string;
  compSlug: string;
  orgSlug: string;
  divisionId: string;
}

/** A fresh organisation on `plan`, one competition, one division of `sport`. A Community org holds two live competitions, so a scene
 *  that needs a second division asks for a second scene. The cap the resolver reads back for it is the premise of every case.
 *  `unlimited` is a Pro organisation whose limit staff lifted (an override row with no figure: a null `int_value` is the answer "no limit"),
 *  the one shape with no plan cap since Pro itself holds a figure (owner decision 2026-12-13). */
async function scene(sport: Sport, plan: "community" | "pro" | "unlimited"): Promise<Scene> {
  const auth = await seedOwner(); // a Pro organisation, with the boardgame sport seeded
  if (plan === "community") await setOrgPlan(auth.orgId, "community");
  if (plan === "unlimited") {
    await sql`insert into org_entitlement_overrides (org_id, feature_key, int_value, reason) values (${auth.orgId}, ${ENTRANT_CAP_KEY}, null, 'test - no entrant limit')`;
  }
  await invalidateOrgEntitlements(auth.orgId);
  const competition = await createCompetition(auth, {
    name: "Cap Cup " + randomUUID().slice(0, 6),
    visibility: "public",
    branding: {},
    starts_on: "2030-11-01",
    ends_on: "2030-11-02",
  });
  const division =
    sport === "football"
      ? await createDivision(auth, competition.id, { name: "Open", slug: "open", sport_key: "football", variant_key: "11-a-side", config: {} } as never)
      : sport === "badminton"
        ? await createDivision(auth, competition.id, await badmintonDivisionBody())
        : await createDivision(auth, competition.id, {
            name: "Open",
            slug: "open",
            sport_key: "boardgame",
            variant_key: "classical",
            config: { variant: "classical", clock: { base: 600, increment: 5 } },
          } as never);
  expect(await getLimit(auth.orgId, ENTRANT_CAP_KEY, competition.id), `premise: ${plan} reads back its per-division cap`).toBe(plan === "community" ? CAP : plan === "pro" ? PRO_CAP : null);
  const [org] = await sql<{ slug: string }[]>`select slug from organizations where id = ${auth.orgId}`;
  return { auth, sport, competitionId: competition.id, compSlug: competition.slug, orgSlug: org!.slug, divisionId: division.id };
}

/** The body of a badminton (doubles, pair-kind) division: the sport and its first variant, as the engine declares them. */
async function badmintonDivisionBody(): Promise<never> {
  const variant = Object.keys(BADMINTON.variants)[0]!;
  await sql`
    insert into sports (key, name, module_version, position_catalog)
    values ('badminton', 'Badminton', ${BADMINTON.version}, ${sql.json(BADMINTON.positions as never)})
    on conflict (key) do nothing`;
  await sql`
    insert into sport_variants (sport_key, key, name, config, is_system)
    values ('badminton', ${variant}, ${variant}, ${sql.json((BADMINTON.variants[variant] ?? {}) as never)}, true)
    on conflict do nothing`;
  return { name: "Open", slug: "open", sport_key: "badminton", variant_key: variant, config: BADMINTON.variants[variant] ?? {} } as never;
}

/** `n` live entrants, inserted directly (the cap's subject is the ONE entrant added on top, not thirty round trips). */
async function fill(s: Scene, n: number, status = "confirmed"): Promise<string[]> {
  if (n <= 0) return [];
  const rows = await sql<{ id: string }[]>`
    insert into entrants (division_id, kind, display_name, status)
    select ${s.divisionId}, ${KIND[s.sport]}, 'Seed ' || g, ${status} from generate_series(1, ${n}) g
    returning id`;
  return rows.map((r) => r.id);
}

/** The places a division holds, counted HERE from the vocabularies' own declarations (a departed entrant holds nothing; a sign-up
 *  holds a place from pending, paid or confirmed until it is an entrant) - never by asking the module under test, so a wrong count
 *  there cannot agree with itself. */
const held = async (divisionId: string): Promise<number> =>
  (
    await sql<{ n: number }[]>`
      select (
        (select count(*)::int from entrants where division_id = ${divisionId} and status not in ${sql([...DEPARTED_STATUS_KEYS])})
        + (select count(*)::int from registrations where division_id = ${divisionId}
             and status in ${sql([...SPOT_HOLDERS])} and entrant_id is null and free_agent = false)
      ) as n`
  )[0]!.n;
const entrantRows = async (divisionId: string): Promise<number> =>
  (await sql<{ n: number }[]>`select count(*)::int as n from entrants where division_id = ${divisionId}`)[0]!.n;
const statusOf = async (divisionId: string): Promise<string> =>
  (await sql<{ status: string }[]>`select status from divisions where id = ${divisionId}`)[0]!.status;

/** One entrant through the real add door. */
function addOne(s: Scene, label = "Added " + randomUUID().slice(0, 6)): Promise<unknown> {
  const person = (name: string) => ({ new_person: { full_name: name }, is_captain: false, roles: [] });
  const entry: CreateEntrant =
    s.sport === "football"
      ? { display_name: label, kind: "team", members: [] }
      : s.sport === "badminton"
        ? { display_name: label, kind: "pair", members: [person(label + " A"), person(label + " B")] }
        : { display_name: label, kind: "individual", members: [person(label)] };
  return createEntrants(s.auth, s.divisionId, [entry]);
}

type Verdict = "ok" | "plan";
/** What a door answered: the plan's own 402, or no refusal at all. Anything else is a failure of the test, not an answer. */
async function verdictOf(run: () => Promise<unknown>): Promise<Verdict> {
  try {
    await run();
    return "ok";
  } catch (err) {
    if (err instanceof PaymentRequiredError) return "plan";
    throw err;
  }
}

/** Start a division the way an organiser does: one league stage, then Start (which draws it). */
async function startLeague(s: Scene): Promise<void> {
  await createStages(s.auth, s.divisionId, { seq: 1, kind: "league", name: "League", config: { legs: 1 }, progression: null });
  await startDivision(s.auth, s.divisionId);
  expect(await statusOf(s.divisionId), "premise: the division has started").toBe("active");
}

/** Registration settings for a division: open, free, offline, `approval`; team sign-ups for football, individual for chess. */
async function openRegistration(s: Scene, approval: "auto" | "manual"): Promise<void> {
  await putRegistrationSettings(s.auth, s.divisionId, {
    ...SETTINGS_BASE,
    entrant_kind: KIND[s.sport],
    payment_method: "offline",
    fee_cents: 0,
    capacity: null,
    approval,
    allow_free_agents: false,
  } as never);
}

/** One public sign-up through the real door; answers the registration's id and its status. */
async function signUpEntry(s: Scene, n: number): Promise<{ id: string; status: string }> {
  const entry =
    s.sport === "football"
      ? { division_id: s.divisionId, entrant_kind: "team", team_name: `Sign-up FC ${n}`, players: [{ full_name: `Captain ${n}` }], answers: {} }
      : s.sport === "badminton"
        ? {
            division_id: s.divisionId,
            entrant_kind: "pair",
            partner_name: `Partner ${n}`,
            registering_self: true,
            self_player_index: 1,
            players: [{ full_name: `Partner ${n}` }, { full_name: `Captain ${n}` }],
            answers: {},
          }
        : { division_id: s.divisionId, entrant_kind: "individual", registering_self: true, players: [{ full_name: `Solo ${n}` }], answers: {} };
  const res = await submitRegistrationGroup(
    { orgSlug: s.orgSlug, compSlug: s.compSlug },
    {
      contact: { name: "Alex Rep", email: `rep-${randomUUID().slice(0, 8)}@test.local` },
      privacy_consent: true,
      entries: [entry],
    } as never,
  );
  return { id: res.entries[0]!.registration_id, status: res.entries[0]!.status };
}
/** One public sign-up; answers the entry's status. */
async function signUp(s: Scene, n: number): Promise<string> {
  return (await signUpEntry(s, n)).status;
}

/** A team import of `n` new entrants into the division whose slug is `division` (default "open"); `prefix` keeps two files' names apart. */
const csvOf = (n: number, prefix = "Import", division = "open"): { filename: string; contentType: string; buffer: Buffer } => ({
  filename: "teams.csv",
  contentType: "text/csv",
  buffer: Buffer.from(
    [
      "Club,Team,Player,DOB,Number,Position,Captain,Division",
      ...Array.from({ length: n }, (_, i) => `${prefix} Club ${i + 1},${prefix} Team ${i + 1},${prefix} Player ${i + 1},2014-01-0${(i % 8) + 1},${i + 1},,y,${division}`),
    ].join("\r\n"),
    "utf8",
  ),
});

// ─── The two pure functions ──────────────────────────────────────────────────────────────────────────────────

describe("isRunningDivision / planCapIn: which divisions the plan judges", () => {
  it.skipIf(!HAS_DB)("every status a division can hold: only a started one is running, and only a not-started one is judged by the plan", async () => {
    // The statuses are the database's own declaration (the divisions_status_check constraint), never a list typed here.
    const [{ def }] = await sql<{ def: string }[]>`
      select pg_get_constraintdef(oid) as def from pg_constraint
      where conrelid = 'divisions'::regclass and conname = 'divisions_status_check'`;
    const statuses = [...def.matchAll(/'([a-z_]+)'::text/g)].map((m) => m[1]!);
    expect(statuses.length, "anti-vacuity: the constraint names the statuses").toBeGreaterThanOrEqual(4);
    const RUNNING = new Set(["active", "completed"]); // the ruling: a started division is never blocked by the plan
    let checked = 0;
    for (const status of statuses) {
      expect(isRunningDivision(status), status).toBe(RUNNING.has(status));
      expect(planCapIn(status, CAP), `${status} with a cap`).toBe(RUNNING.has(status) ? null : CAP);
      expect(planCapIn(status, null), `${status} with no cap`).toBeNull();
      checked += 1;
    }
    expect(checked, "statuses checked").toBe(statuses.length);
    expect(statuses.filter((s) => RUNNING.has(s)).length, "anti-vacuity: both sides of the line are present").toBe(RUNNING.size);
    expect(statuses.some((s) => !RUNNING.has(s))).toBe(true);
  });
});

// ─── 1-2: the organiser's add ────────────────────────────────────────────────────────────────────────────────

describe.skipIf(!HAS_DB)("create: the organiser's add is judged on held places", () => {
  it("the cap-th entrant is accepted and the next is refused 402; a batch of two at cap-1 writes nothing (football and chess)", async () => {
    let checked = 0;
    for (const sport of SPORTS) {
      const s = await scene(sport, "community");
      await fill(s, CAP - 2);
      expect(await verdictOf(() => addOne(s)), `${sport}: the (cap-1)th`).toBe("ok");
      expect(await verdictOf(() => addOne(s)), `${sport}: the cap-th`).toBe("ok");
      expect(await held(s.divisionId), `${sport}: holds the cap`).toBe(CAP);
      expect(await verdictOf(() => addOne(s)), `${sport}: the next one`).toBe("plan");
      expect(await entrantRows(s.divisionId), `${sport}: the refused entrant was not written`).toBe(CAP);

      const b = await scene(sport, "community");
      await fill(b, CAP - 1);
      const two: CreateEntrant[] = [0, 1].map((i) =>
        sport === "football"
          ? { display_name: `Batch ${i}`, kind: "team", members: [] }
          : { display_name: `Batch ${i}`, kind: "individual", members: [{ new_person: { full_name: `Batch ${i}` }, is_captain: false, roles: [] }] },
      );
      expect(await verdictOf(() => createEntrants(b.auth, b.divisionId, two)), `${sport}: cap-1 held + 2`).toBe("plan");
      expect(await entrantRows(b.divisionId), `${sport}: nothing of the batch was written`).toBe(CAP - 1);
      checked += 1;
    }
    expect(checked, "sports driven").toBe(SPORTS.length);
  }, 120_000);

  it("a withdrawn entrant holds no place: after a withdrawal the next add is accepted, and the division is full again after it (football and chess)", async () => {
    let checked = 0;
    for (const sport of SPORTS) {
      const s = await scene(sport, "community");
      const ids = await fill(s, CAP);
      expect(await verdictOf(() => addOne(s)), `${sport}: full`).toBe("plan");
      await sql`update entrants set status = 'withdrawn' where id = ${ids[0]!}`;
      expect(await held(s.divisionId), `${sport}: the withdrawal freed one place`).toBe(CAP - 1);
      expect(await verdictOf(() => addOne(s)), `${sport}: the freed place is takeable`).toBe("ok");
      expect(await verdictOf(() => addOne(s)), `${sport}: and the division is full again`).toBe("plan");
      expect(await entrantRows(s.divisionId), `${sport}: the withdrawn row is still a row`).toBe(CAP + 1);
      checked += 1;
    }
    expect(checked).toBe(SPORTS.length);
  }, 120_000);

  it("two adds racing for the last place seat at most the cap (football and chess)", async () => {
    // Five rounds per sport: a missing lock lets both pass only some of the time, so one round proves little.
    const ROUNDS = 5;
    let rounds = 0;
    let refused = 0;
    for (const sport of SPORTS) {
      for (let i = 0; i < ROUNDS; i++) {
        const s = await scene(sport, "community");
        await fill(s, CAP - 1);
        const verdicts = await Promise.all([verdictOf(() => addOne(s)), verdictOf(() => addOne(s))]);
        expect(await held(s.divisionId), `${sport} round ${i}: never over the cap`).toBeLessThanOrEqual(CAP);
        expect([...verdicts].sort(), `${sport} round ${i}: one seated, one refused`).toEqual(["ok", "plan"]);
        refused += verdicts.filter((v) => v === "plan").length;
        rounds += 1;
      }
    }
    expect(rounds, "races driven").toBe(SPORTS.length * ROUNDS);
    expect(refused, "anti-vacuity: every race had a loser").toBe(rounds);
  }, 300_000);
});

// ─── 3: late entry into a started division ───────────────────────────────────────────────────────────────────

describe.skipIf(!HAS_DB)("late entry: a started division takes the add past the plan cap, never past the format's maximum", () => {
  it("a started league holding the cap takes one more (football and chess); the same add before Start is refused", async () => {
    let checked = 0;
    for (const sport of SPORTS) {
      const s = await scene(sport, "community");
      await fill(s, CAP);
      expect(await verdictOf(() => addOne(s)), `${sport}: before Start`).toBe("plan");
      await startLeague(s);
      expect(await verdictOf(() => addOne(s)), `${sport}: late entry into the started league`).toBe("ok");
      expect(await entrantRows(s.divisionId), `${sport}: the late entrant was written`).toBe(CAP + 1);
      expect(await held(s.divisionId), `${sport}: the division now holds more than the plan cap`).toBe(CAP + 1);
      checked += 1;
    }
    expect(checked).toBe(SPORTS.length);
  }, 180_000);

  // single-sport: football - the format's maximum is a function of the first stage alone; every sport's formats are swept below.
  it("a started league at the format's maximum refuses the next entrant by name, on a plan with no cap", async () => {
    const max = formatMaxEntrants({ kind: "league", config: { legs: 1 } });
    expect(max, "premise: a league declares a maximum").not.toBeNull();
    const s = await scene("football", "unlimited");
    await fill(s, max!);
    await startLeague(s);
    await expect(addOne(s), "the field is at the maximum").rejects.toMatchObject({ code: "FORMAT_TOO_MANY_ENTRANTS" });
    expect(await entrantRows(s.divisionId), "nothing was written").toBe(max);
  }, 300_000);
});

// ─── 4: Reinstate ────────────────────────────────────────────────────────────────────────────────────────────

describe.skipIf(!HAS_DB)("Reinstate: judged like an add before Start, never blocked once the division is running", () => {
  const reinstate = (s: Scene, entrantId: string) => patchEntrant(s.auth, entrantId, { status: "confirmed" });

  it("before Start: a withdrawn entrant is not reinstated into a full division, and is when there is room (football and chess)", async () => {
    let checked = 0;
    for (const sport of SPORTS) {
      const s = await scene(sport, "community");
      const ids = await fill(s, CAP);
      await sql`update entrants set status = 'withdrawn' where id = ${ids[0]!}`;
      expect(await verdictOf(() => addOne(s)), `${sport}: the freed place is taken by an add`).toBe("ok");
      expect(await verdictOf(() => reinstate(s, ids[0]!)), `${sport}: the division is full again`).toBe("plan");
      const [row] = await sql<{ status: string }[]>`select status from entrants where id = ${ids[0]!}`;
      expect(row!.status, `${sport}: still withdrawn, nothing written`).toBe("withdrawn");
      await sql`update entrants set status = 'withdrawn' where id = ${ids[1]!}`;
      expect(await verdictOf(() => reinstate(s, ids[0]!)), `${sport}: with room it is reinstated`).toBe("ok");
      checked += 1;
    }
    expect(checked).toBe(SPORTS.length);
  }, 180_000);

  it("after Start: Reinstate past the cap is accepted (football and chess)", async () => {
    let checked = 0;
    for (const sport of SPORTS) {
      const s = await scene(sport, "community");
      const ids = await fill(s, CAP);
      await startLeague(s);
      expect(await verdictOf(() => addOne(s)), `${sport}: a late add past the cap`).toBe("ok");
      // One leaves through the real door, and comes back: the division holds more than the plan's cap either way.
      await patchEntrant(s.auth, ids[0]!, { status: "withdrawn" });
      expect(await held(s.divisionId), `${sport}: premise - holds the cap with one withdrawn`).toBe(CAP);
      await patchEntrant(s.auth, ids[1]!, { status: "withdrawn" });
      await expect(addOne(s), `${sport}: another late add`).resolves.toBeTruthy();
      await expect(addOne(s), `${sport}: and another`).resolves.toBeTruthy();
      expect(await held(s.divisionId), `${sport}: premise - one past the cap before the returns`).toBe(CAP + 1);
      expect(await verdictOf(() => reinstate(s, ids[0]!)), `${sport}: Reinstate past the cap`).toBe("ok");
      expect(await verdictOf(() => reinstate(s, ids[1]!)), `${sport}: a second Reinstate past the cap`).toBe("ok");
      expect(await held(s.divisionId), `${sport}: holds cap + 3 live`).toBe(CAP + 3);
      checked += 1;
    }
    expect(checked).toBe(SPORTS.length);
  }, 240_000);

  it("after Start, online chess: Reinstate past the plan cap is accepted - the online capacity (256, the size) still answers", async () => {
    const auth = await seedOwner();
    await setOrgPlan(auth.orgId, "community");
    await invalidateOrgEntitlements(auth.orgId);
    const competition = await createCompetition(auth, { name: "Online " + randomUUID().slice(0, 6), visibility: "private", branding: {}, starts_on: "2030-11-01", ends_on: "2030-11-02" });
    const division = await createDivision(auth, competition.id, {
      name: "Online",
      slug: "online",
      sport_key: "boardgame",
      variant_key: "classical",
      config: { variant: "classical", onlinePlay: "lichess", clock: { base: 600, increment: 5 } },
    } as never);
    // A division made online opens at the smallest size; move its one live package to 256 so the plan and 256 are the only lines in play.
    const moved = await sql`update division_online_packages set size = 256 where division_id = ${division.id} and refunded_at is null returning id`;
    expect(moved.length, "premise: the division has its one live package").toBe(1);
    const s: Scene = { auth, sport: "chess", competitionId: competition.id, compSlug: competition.slug, orgSlug: "", divisionId: division.id };
    const ids = await fill(s, CAP);
    await sql`update entrants set status = 'withdrawn' where id = ${ids[0]!}`;
    await sql`update divisions set status = 'active' where id = ${division.id}`;
    expect(await verdictOf(() => reinstate(s, ids[0]!)), "started online division, Reinstate to the cap").toBe("ok");
    await sql`update entrants set status = 'withdrawn' where id = ${ids[1]!}`;
    // Hold the cap again with a direct row, then bring one back: past the PLAN cap, inside 256.
    await fill(s, 1);
    expect(await verdictOf(() => reinstate(s, ids[1]!)), "started online division, Reinstate past the plan cap").toBe("ok");
    expect(await held(division.id), "holds more than the plan cap").toBe(CAP + 1);
  }, 180_000);
});

// ─── 5: import ───────────────────────────────────────────────────────────────────────────────────────────────

describe.skipIf(!HAS_DB)("import: a file's new entrants are judged on held places before Start, never once the division runs", () => {
  // single-sport: football - an import creates TEAM entrants, and chess is individual-only (refused by name before any cap).
  const teamCount = async (orgId: string): Promise<number> =>
    (await sql<{ n: number }[]>`select count(*)::int as n from teams where org_id = ${orgId}`)[0]!.n;

  it("before Start: two new entrants past the cap are refused and nothing is written; one that fits is imported", async () => {
    const s = await scene("football", "community");
    await fill(s, CAP - 1);
    const refused = await createImport(s.auth, csvOf(2));
    expect(refused.plan.issues, "premise: the file plans cleanly").toEqual([]);
    expect(refused.plan.stats.entrants, "premise: the file creates two entrants").toBe(2);
    await expect(commitImport(s.auth, refused.importId, "k-" + randomUUID())).rejects.toBeInstanceOf(PaymentRequiredError);
    expect(await entrantRows(s.divisionId), "no entrant was written").toBe(CAP - 1);
    expect(await teamCount(s.auth.orgId), "the whole commit rolled back: no team either").toBe(0);

    const fits = await createImport(s.auth, csvOf(1));
    await commitImport(s.auth, fits.importId, "k-" + randomUUID());
    expect(await entrantRows(s.divisionId), "the entrant that fits was imported").toBe(CAP);
    const more = await createImport(s.auth, csvOf(1, "Other"));
    await expect(commitImport(s.auth, more.importId, "k-" + randomUUID()), "the division is full").rejects.toBeInstanceOf(PaymentRequiredError);
  }, 180_000);

  it("into a started division the same file is accepted past the cap", async () => {
    const s = await scene("football", "community");
    await fill(s, CAP);
    await startLeague(s);
    const plan = await createImport(s.auth, csvOf(2));
    expect(plan.plan.issues, "premise: the file plans cleanly").toEqual([]);
    await commitImport(s.auth, plan.importId, "k-" + randomUUID());
    expect(await entrantRows(s.divisionId), "both new entrants were written").toBe(CAP + 2);
  }, 180_000);
});

// ─── 6: Start, and a division already over the cap ───────────────────────────────────────────────────────────

describe.skipIf(!HAS_DB)("Start never refuses on the plan cap; a division already over it keeps its entrants", () => {
  it("a not-started division holding more than the cap is edited, started, and refuses only a new place (football and chess)", async () => {
    let checked = 0;
    for (const sport of SPORTS) {
      const s = await scene(sport, "community");
      const OVER = CAP + 5;
      const ids = await fill(s, OVER);
      expect(await held(s.divisionId), `${sport}: premise - the division holds more than the cap`).toBe(OVER);
      // It keeps its entrants and can be edited.
      await expect(patchEntrant(s.auth, ids[0]!, { display_name: "Renamed" }), `${sport}: an edit`).resolves.toBeTruthy();
      expect(await entrantRows(s.divisionId), `${sport}: nobody was removed`).toBe(OVER);
      // Only a new place is refused: an add, and a Reinstate (a returning entrant is a new place).
      expect(await verdictOf(() => addOne(s)), `${sport}: an add`).toBe("plan");
      await sql`update entrants set status = 'withdrawn' where id = ${ids[1]!}`;
      expect(await held(s.divisionId), `${sport}: still over after one leaves`).toBe(OVER - 1);
      expect(await verdictOf(() => patchEntrant(s.auth, ids[1]!, { status: "confirmed" })), `${sport}: Reinstate while over`).toBe("plan");
      // And it starts.
      await startLeague(s);
      expect(await entrantRows(s.divisionId), `${sport}: the field is what it was`).toBe(OVER);
      checked += 1;
    }
    expect(checked).toBe(SPORTS.length);
  }, 240_000);
});

// ─── 9: a mixed roster, entrants added directly plus sign-ups ───────────────────────────────────────────────────

describe.skipIf(!HAS_DB)("a mixed roster - direct entrants plus sign-ups - never holds more than the cap", () => {
  it("direct entrants plus 4 sign-ups hold the cap: the next sign-up waits (football team and chess individual)", async () => {
    const DIRECT = CAP - 4;
    let checked = 0;
    for (const sport of SPORTS) {
      const s = await scene(sport, "community");
      await openRegistration(s, "auto");
      await fill(s, DIRECT);
      const places = CAP - DIRECT;
      for (let n = 1; n <= places; n++) expect(await signUp(s, n), `${sport}: sign-up ${n} of ${places}`).not.toBe("waitlisted");
      expect(await held(s.divisionId), `${sport}: the division holds the cap`).toBe(CAP);
      expect(await signUp(s, places + 1), `${sport}: the next sign-up`).toBe("waitlisted");
      expect(await held(s.divisionId), `${sport}: the waiting sign-up holds nothing`).toBe(CAP);
      checked += 1;
    }
    expect(checked).toBe(SPORTS.length);
  }, 240_000);

  it("a queue of sign-ups behind direct entrants: exactly the room left is taken, never a second cap's worth", async () => {
    const DIRECT = CAP - 2;
    let checked = 0;
    for (const sport of SPORTS) {
      const s = await scene(sport, "community");
      await openRegistration(s, "auto");
      await fill(s, DIRECT);
      const statuses: string[] = [];
      for (let n = 1; n <= CAP; n++) statuses.push(await signUp(s, n));
      expect(statuses.filter((v) => v !== "waitlisted").length, `${sport}: sign-ups let in`).toBe(CAP - DIRECT);
      expect(statuses.filter((v) => v === "waitlisted").length, `${sport}: sign-ups waiting`).toBe(statuses.length - (CAP - DIRECT));
      expect(await held(s.divisionId), `${sport}: never over the cap`).toBe(CAP);
      checked += 1;
    }
    expect(checked).toBe(SPORTS.length);
  }, 300_000);

  it("the public places-left count agrees: it counts direct entrants and sign-ups together", async () => {
    let checked = 0;
    for (const sport of SPORTS) {
      const s = await scene(sport, "community");
      await openRegistration(s, "manual");
      const DIRECT = CAP - 12; // Community's figure is small now: leave room for the five sign-ups and places still free
      await fill(s, DIRECT);
      for (let i = 0; i < 5; i++) await seedRegistration(s.competitionId, s.divisionId, FEES, { status: "pending", displayName: `Pending ${i + 1}` });
      const info = await publicRegistrationInfo(s.orgSlug, s.compSlug);
      const d = info.divisions.find((x) => x.division_id === s.divisionId)!;
      expect(d.remaining, `${sport}: places left`).toBe(CAP - DIRECT - 5);
      checked += 1;
    }
    expect(checked).toBe(SPORTS.length);
  }, 180_000);

  it("the organiser's Promote counts the same places: refused at the cap, accepted after a place is freed (football and chess)", async () => {
    let checked = 0;
    for (const sport of SPORTS) {
      const s = await scene(sport, "community");
      await openRegistration(s, "manual");
      const DIRECT = CAP - 12;
      const direct = await fill(s, DIRECT);
      for (let i = 0; i < CAP - DIRECT; i++) await seedRegistration(s.competitionId, s.divisionId, FEES, { status: "pending", displayName: `Pending ${i + 1}` });
      const { registration } = await seedRegistration(s.competitionId, s.divisionId, FEES, { status: "waitlisted", displayName: "Waiting" });
      expect(await held(s.divisionId), `${sport}: premise - the division holds the cap`).toBe(CAP);
      await expect(promoteFromWaitlist(s.auth, s.divisionId, { registrationId: registration.id }), `${sport}: promote at the cap`).rejects.toMatchObject({
        code: PROMOTE_PLAN_LIMIT_CODE,
      });
      await sql`update entrants set status = 'withdrawn' where id = ${direct[0]!}`;
      await expect(promoteFromWaitlist(s.auth, s.divisionId, { registrationId: registration.id }), `${sport}: promote after a place was freed`).resolves.toBeTruthy();
      checked += 1;
    }
    expect(checked).toBe(SPORTS.length);
  }, 240_000);
});

// ─── 7: a plan with no cap - the sports x formats sweep ──────────────────────────────────────────────────────

describe("a plan cap of NULL: the format's maximum is the bound, and the doors that apply it are named", () => {
  /** The first stage of every format a sport OFFERS, by the app's own declarations: the engine's registry of sports, each sport's entrant
   *  kinds, and the builder's templates for them (`templatesForSport`). The maximum is `formatMaxEntrants`, never a number typed here. */
  const OFFER = builtinModules.flatMap((m) => {
    const kinds = effectiveEntrantModel(m.entrantModel ?? null, null).kinds;
    return templatesForSport(m.key, kinds).map((t) => {
      const stages: StageDraft[] = buildTemplateStages(t.key, { qualified: 4, swissRounds: 5, poolCount: 2, legs: 1 });
      return { sport: m.key, template: t.key, stages, max: formatMaxEntrants(stages[0]!) };
    });
  });

  /** Where each door applies the format's maximum, by file and the call that applies it. A scan reads each file for its call, so a door
   *  that drops it fails here; the doors NOT listed are the findings in the report. */
  const MAX_DOORS: { door: string; file: string; call: string }[] = [
    { door: "Start", file: "usecases/stages/generate-tx.ts", call: "formatMaxGate(" },
    { door: "Generate (the draw)", file: "usecases/stages/generate-tx.ts", call: "formatMaxEntrants(" },
    { door: "creating a stage over a field", file: "usecases/stages/stage-graph.ts", call: "formatMaxEntrants(" },
    { door: "late entry into a started league or group", file: "usecases/roundrobin-late-entry.ts", call: "formatMaxGate(" },
    { door: "public sign-up", file: "usecases/registration-submit/submit-group.ts", call: "divisionFormatMaxes(" },
    { door: "organiser Promote / Confirm / Waive", file: "usecases/registrations/waitlist.ts", call: "divisionFormatMaxes(" },
    { door: "public places-left", file: "usecases/registrations/settings.ts", call: "divisionFormatMaxes(" },
  ];

  it("every sport x format the app offers: how many were swept, which declare a maximum, which declare none", () => {
    const pairs = OFFER.length;
    expect(builtinModules.length, "anti-vacuity: the sport registry is not empty").toBeGreaterThan(5);
    expect(pairs, "anti-vacuity: sport x format pairs swept").toBeGreaterThan(builtinModules.length);
    // Every sport offers at least one format that declares a maximum, so no sport is left with a field nothing bounds at Start.
    for (const m of builtinModules) {
      const mine = OFFER.filter((o) => o.sport === m.key);
      expect(mine.length, `${m.key}: offers formats`).toBeGreaterThan(0);
      expect(mine.some((o) => o.max !== null), `${m.key}: at least one format declares a maximum`).toBe(true);
    }
    const withMax = OFFER.filter((o) => o.max !== null);
    const noMax = OFFER.filter((o) => o.max === null);
    for (const o of withMax) {
      // The Start door's own predicate: a field AT the maximum passes, one past it is refused naming the maximum.
      expect(formatMaxGate(o.stages, o.max!), `${o.sport}/${o.template}: at the maximum`).toBeNull();
      expect(formatMaxGate(o.stages, o.max! + 1), `${o.sport}/${o.template}: one past the maximum`).toEqual({ max: o.max, entrants: o.max! + 1 });
    }
    // The formats with no declared maximum are the ones whose Start draw does not grow with the field (lib/format-max-entrants.ts header:
    // ladder, a page playoff); they are reported, never given an invented number.
    const noMaxKinds = [...new Set(noMax.map((o) => o.stages[0]!.kind))].sort();
    console.info(`[plan cap sweep] ${pairs} sport x format pairs: ${withMax.length} declare a maximum, ${noMax.length} declare none (first-stage kinds: ${noMaxKinds.join(", ")})`);
    expect(withMax.length + noMax.length, "every pair is in exactly one group").toBe(pairs);
    expect(noMax.length, "anti-vacuity: the formats with no declared maximum are present in the sweep").toBeGreaterThan(0);
    // A first stage with no declared maximum must be one the header names (its Start draw does not grow with the field); a NEW kind
    // without a maximum fails here, so it gets a decision instead of an unbounded field on a plan with no cap.
    const NAMED_BY_THE_HEADER = ["ladder", "page_playoff"];
    expect(noMaxKinds.filter((k) => !NAMED_BY_THE_HEADER.includes(k)), "a format with no declared maximum that the declaration does not name").toEqual([]);
  });

  it("each door that applies the maximum still calls it (a scan of the source), and there are as many as listed", () => {
    let found = 0;
    for (const d of MAX_DOORS) {
      const source = readFileSync(join(SERVER, d.file), "utf8");
      expect(source.includes(d.call), `${d.door}: ${d.file} calls ${d.call}`).toBe(true);
      found += 1;
    }
    expect(found, "doors scanned").toBe(MAX_DOORS.length);
  });

  it.skipIf(!HAS_DB)("Start refuses a field one past the maximum, by name, for every distinct first-stage shape the sweep found", async () => {
    // One drive per distinct shape (kind + config): the maximum is a function of the first stage alone, so the same shape on another
    // sport is the same answer (the sweep above covers every pair by declaration). Generic accepts every stage kind but the pair formats.
    const shapes = new Map<string, (typeof OFFER)[number]>();
    for (const o of OFFER) {
      if (o.max === null) continue;
      const first = o.stages[0]!;
      shapes.set(JSON.stringify([first.kind, first.config]), o);
    }
    expect(shapes.size, "anti-vacuity: distinct shapes driven").toBeGreaterThan(3);
    let checked = 0;
    for (const o of shapes.values()) {
      if (o.stages[0]!.kind === "americano") {
        // W7a: a session seats players (one person each), never teams, so its field is people in a division that takes individuals.
        const r = await truthRig({ players: 0, generate: false, start: false, mode: o.stages[0]!.config!.mode as "americano" | "mexicano", stageConfig: o.stages[0]!.config });
        await sql`
          with people as (insert into persons (org_id, full_name) select ${r.auth.orgId}, 'Seed ' || g from generate_series(1, ${o.max! + 1}) g returning id, full_name),
               players as (insert into entrants (division_id, kind, display_name, status) select ${r.divisionId}, 'individual', full_name, 'registered' from people returning id, display_name)
          insert into entrant_members (entrant_id, person_id) select e.id, p.id from players e join people p on p.full_name = e.display_name`;
        await expect(startDivision(r.auth, r.divisionId), `${o.template}: ${o.max! + 1} players`).rejects.toMatchObject({ code: "FORMAT_TOO_MANY_ENTRANTS" });
        expect(await statusOf(r.divisionId), `${o.template}: still not started`).not.toBe("active");
        checked += 1;
        continue;
      }
      const s = await scene("football", "unlimited");
      // Stage first (a stage over an already-too-large field is refused when it is created), then the field one past the maximum.
      await createStages(s.auth, s.divisionId, { seq: 1, kind: o.stages[0]!.kind, name: "First", config: o.stages[0]!.config, progression: null } as never);
      await fill(s, o.max! + 1, "registered");
      await expect(startDivision(s.auth, s.divisionId), `${o.template}: ${o.max! + 1} entrants`).rejects.toMatchObject({ code: "FORMAT_TOO_MANY_ENTRANTS" });
      expect(await statusOf(s.divisionId), `${o.template}: still not started`).not.toBe("active");
      checked += 1;
    }
    expect(checked, "shapes driven").toBe(shapes.size);
    console.info(`[plan cap sweep] Start refused one past the maximum for ${checked} distinct first-stage shapes`);
  }, 600_000);

  it.skipIf(!HAS_DB)("with no plan cap the add door never refuses on the plan, however many the division already holds (football and chess)", async () => {
    let checked = 0;
    for (const sport of SPORTS) {
      const s = await scene(sport, "unlimited");
      await fill(s, CAP + 8);
      expect(await verdictOf(() => addOne(s)), `${sport}: past Community's figure on a plan with none`).toBe("ok");
      expect(await held(s.divisionId)).toBe(CAP + 9);
      checked += 1;
    }
    expect(checked).toBe(SPORTS.length);
  }, 120_000);
});


// ─── Fix round 1 (I1): an AUTOMATIC promotion judges the plan's cap, for every sport ─────────────────────────────
//
// A registration that leaves (withdrawn, rejected, expired, a lapsed promotion window) frees a place only if the division holds fewer
// places than its cap afterwards; the waitlisted entry behind it is served then and only then. Before Start, a division that already holds
// its cap leaves the entry waiting (silently for the player); a running division is exempt. Each case drives the site's REAL door.

type Site = "withdraw" | "reject" | "expire" | "lapse";
const SITES: readonly Site[] = ["withdraw", "reject", "expire", "lapse"];
/** What the leaving registration reads once it has left, per site (the registration statuses' own words). */
const LEFT_AS: Record<Site, string> = { withdraw: "withdrawn", reject: "rejected", expire: "expired", lapse: "waitlisted" };
const regStatus = async (id: string): Promise<string> => (await sql<{ status: string }[]>`select status from registrations where id = ${id}`)[0]!.status;

/** A registration R holding a place that leaves through `site`'s real door, and a waitlisted W behind it. Manual approval, so W is
 *  served by moving to `pending` (nobody is seated on the organiser's behalf). */
async function leaverAndWaiter(s: Scene, site: Site): Promise<{ r: string; w: string; leave: () => Promise<unknown> }> {
  const stripe = { fee_cents: 500, currency: "gbp", payment_method: "stripe" as const };
  const { registration: r } = await seedRegistration(s.competitionId, s.divisionId, site === "expire" ? stripe : FEES, { status: "pending", displayName: "Leaving" });
  if (site === "expire") await sql`update registration_groups set expires_at = now() - interval '1 hour' where id = ${r.group_id}`;
  if (site === "lapse") await sql`update registrations set promoted_at = now() - interval '2 hours', promotion_expires_at = now() - interval '1 hour' where id = ${r.id}`;
  const { registration: w } = await seedRegistration(s.competitionId, s.divisionId, FEES, { status: "waitlisted", displayName: "Waiting" });
  const leave: Record<Site, () => Promise<unknown>> = {
    withdraw: () => withdrawRegistration(s.auth, r.id),
    reject: () => rejectRegistration(s.auth, r.id),
    expire: () => sweepRegistrations("https://example.test"),
    lapse: () => sweepRegistrations("https://example.test"),
  };
  return { r: r.id, w: w.id, leave: leave[site] };
}

/** `shape` is how many places the division holds when R leaves: "full" holds the cap AFTER R leaves (so R's place is not a free one),
 *  "room" holds one fewer, "running" is a started division holding the cap after R leaves. */
type Shape = "full" | "room" | "running";
async function leaveThenCount(sport: Sport, site: Site, shape: Shape) {
  const s = await scene(sport, "community");
  await openRegistration(s, "manual");
  await fill(s, shape === "room" ? CAP - 1 : CAP);
  if (shape === "running") await startLeague(s);
  const { r, w, leave } = await leaverAndWaiter(s, site);
  const before = await held(s.divisionId);
  await leave();
  return { s, before, after: await held(s.divisionId), rStatus: await regStatus(r), wStatus: await regStatus(w) };
}

describe.skipIf(!HAS_DB)("automatic promotion judges the plan's cap for every sport (withdrawal, rejection, expiry, a lapsed window)", () => {
  it("a division already holding the cap once the registration has left keeps the next in line waiting (football and chess, every site)", async () => {
    let checked = 0;
    for (const sport of SPORTS) {
      for (const site of SITES) {
        const o = await leaveThenCount(sport, site, "full");
        const at = `${sport}/${site}`;
        expect(o.before, `${at}: premise - the leaving registration's place is one past the cap`).toBe(CAP + 1);
        expect(o.rStatus, `${at}: premise - the registration left`).toBe(LEFT_AS[site]);
        expect(o.wStatus, `${at}: the cap is held, nobody is served`).toBe("waitlisted");
        expect(o.after, `${at}: the division holds exactly the cap`).toBe(CAP);
        checked += 1;
      }
    }
    expect(checked, "sites driven").toBe(SPORTS.length * SITES.length);
  }, 600_000);

  it("the same departure with a place really free serves the next in line (football and chess, every site)", async () => {
    let checked = 0;
    for (const sport of SPORTS) {
      for (const site of SITES) {
        const o = await leaveThenCount(sport, site, "room");
        const at = `${sport}/${site}`;
        expect(o.before, `${at}: premise - holds the cap while the registration is still in`).toBe(CAP);
        expect(o.rStatus, `${at}: premise - the registration left`).toBe(LEFT_AS[site]);
        expect(o.wStatus, `${at}: one place was freed and it is served`).toBe("pending");
        expect(o.after, `${at}: the division is full again, never past`).toBe(CAP);
        checked += 1;
      }
    }
    expect(checked, "sites driven").toBe(SPORTS.length * SITES.length);
  }, 600_000);

  it("a started division is never held back by the plan: the next in line is served though it holds the cap (football and chess, every site)", async () => {
    let checked = 0;
    for (const sport of SPORTS) {
      for (const site of SITES) {
        const o = await leaveThenCount(sport, site, "running");
        const at = `${sport}/${site}`;
        expect(o.before, `${at}: premise - holds the cap plus the leaving registration's place`).toBe(CAP + 1);
        expect(o.rStatus, `${at}: premise - the registration left`).toBe(LEFT_AS[site]);
        expect(o.wStatus, `${at}: served`).toBe("pending");
        expect(o.after, `${at}: it holds one more than the plan's cap`).toBe(CAP + 1);
        checked += 1;
      }
    }
    expect(checked, "sites driven").toBe(SPORTS.length * SITES.length);
  }, 600_000);

  it("the organiser takes a sign-up's entrant out and refills its place, then the registrant withdraws: the place is not freed twice (real doors; football and chess)", async () => {
    const DIRECT = CAP - 4;
    let checked = 0;
    for (const sport of SPORTS) {
      const sequence = async (refill: boolean) => {
        const s = await scene(sport, "community");
        await openRegistration(s, "auto");
        await fill(s, DIRECT);
        const signedUp: { id: string; status: string }[] = [];
        for (let n = 1; n <= CAP - DIRECT; n++) signedUp.push(await signUpEntry(s, n));
        const waiting = await signUpEntry(s, CAP - DIRECT + 1);
        expect(waiting.status, `${sport}: premise - the next sign-up waits`).toBe("waitlisted");
        expect(await held(s.divisionId), `${sport}: premise - the division holds the cap`).toBe(CAP);
        const [{ entrant_id }] = await sql<{ entrant_id: string | null }[]>`select entrant_id from registrations where id = ${signedUp[0]!.id}`;
        expect(entrant_id, `${sport}: premise - the first sign-up is an entrant`).not.toBeNull();
        await patchEntrant(s.auth, entrant_id!, { status: "withdrawn" });
        expect(await held(s.divisionId), `${sport}: premise - the organiser freed one place`).toBe(CAP - 1);
        if (refill) await addOne(s);
        await withdrawRegistration(s.auth, signedUp[0]!.id);
        return { s, waitingStatus: await regStatus(waiting.id) };
      };
      const refilled = await sequence(true);
      expect(refilled.waitingStatus, `${sport}: the place was refilled, so withdrawing the registration frees nothing`).toBe("waitlisted");
      expect(await held(refilled.s.divisionId), `${sport}: never past the cap`).toBe(CAP);
      const open = await sequence(false);
      expect(open.waitingStatus, `${sport}: the control - the place was never refilled, so the next in line is served`).not.toBe("waitlisted");
      expect(await held(open.s.divisionId), `${sport}: and the division is full again`).toBe(CAP);
      checked += 1;
    }
    expect(checked, "sports driven").toBe(SPORTS.length);
  }, 600_000);

  it("a promotion and an add racing for the one free place: exactly one takes it, never both (football and chess, five rounds each)", async () => {
    const ROUNDS = 5;
    let rounds = 0;
    let promotedRounds = 0;
    let addedRounds = 0;
    for (const sport of SPORTS) {
      for (let i = 0; i < ROUNDS; i++) {
        const s = await scene(sport, "community");
        await openRegistration(s, "auto");
        await fill(s, CAP - 2);
        const first = await signUpEntry(s, 1);
        const second = await signUpEntry(s, 2);
        const waiting = await signUpEntry(s, 3);
        expect([first.status, second.status, waiting.status], `${sport} round ${i}: premise`).toEqual(["confirmed", "confirmed", "waitlisted"]);
        const [{ entrant_id }] = await sql<{ entrant_id: string }[]>`select entrant_id from registrations where id = ${first.id}`;
        await patchEntrant(s.auth, entrant_id, { status: "withdrawn" }); // one place is free now, and the registration is still to withdraw
        expect(await held(s.divisionId), `${sport} round ${i}: premise - one place free`).toBe(CAP - 1);
        const [promotion, add] = await Promise.allSettled([withdrawRegistration(s.auth, first.id), addOne(s)]);
        expect(promotion.status, `${sport} round ${i}: the withdrawal itself never fails`).toBe("fulfilled");
        if (add.status === "rejected") expect(add.reason, `${sport} round ${i}: an add that lost is the plan's refusal`).toBeInstanceOf(PaymentRequiredError);
        const added = add.status === "fulfilled" ? 1 : 0;
        const promoted = (await regStatus(waiting.id)) !== "waitlisted" ? 1 : 0;
        expect(promoted + added, `${sport} round ${i}: exactly one took the place`).toBe(1);
        expect(await held(s.divisionId), `${sport} round ${i}: never over the cap`).toBe(CAP);
        promotedRounds += promoted;
        addedRounds += added;
        rounds += 1;
      }
    }
    expect(rounds, "races driven").toBe(SPORTS.length * ROUNDS);
    console.info(`[plan cap race] promotion vs add: ${promotedRounds} promotions won, ${addedRounds} adds won over ${rounds} rounds`);
  }, 900_000);
});

// ─── B2 Commit 0: a promotion that has nothing to count takes no lock ─────────────────────────────────────────────
//
// An automatic promotion counts and locks only where something is counted: before Start (the plan's cap applies) or for a division that
// plays online (its own size and 256 apply at any status). A started division of a sport that does not play online has nothing to judge,
// so a withdrawal, rejection, expiry or lapse there must not queue behind another door's `division:` lock.

/** The site's real door run while ANOTHER connection holds the division lock: did it queue, and what became of the waiter. */
async function leaveWhileLockHeld(sport: Sport, site: Site, shape: Exclude<Shape, "full">) {
  const s = await scene(sport, "community");
  await openRegistration(s, "manual");
  await fill(s, shape === "room" ? CAP - 1 : CAP);
  if (shape === "running") await startLeague(s);
  const { w, leave } = await leaverAndWaiter(s, site);
  const { waited, outcome } = await holdingDivisionLock(s.divisionId, leave);
  return { waited, outcome, waiter: await regStatus(w) };
}

describe.skipIf(!HAS_DB)("an automatic promotion on a started division that does not play online takes no division lock", () => {
  it("withdrawal, rejection, expiry and a lapsed window run past a held lock on a started Community division (football and chess)", async () => {
    let checked = 0;
    for (const sport of SPORTS) {
      for (const site of SITES) {
        const o = await leaveWhileLockHeld(sport, site, "running");
        const at = `${sport}/${site}`;
        expect(o.waited, `${at}: nothing is counted on a started division, so nothing is waited for`).toBe(false);
        expect(o.outcome.status, `${at}: the departure itself went through`).toBe("fulfilled");
        expect(o.waiter, `${at}: and the next in line was served`).toBe("pending");
        checked += 1;
      }
    }
    expect(checked, "sites driven").toBe(SPORTS.length * SITES.length);
  }, 600_000);

  it("control: the same departures before Start DO queue on the lock (the plan's cap is counted under it), so the probe can see a wait", async () => {
    let checked = 0;
    for (const sport of SPORTS) {
      for (const site of SITES) {
        const o = await leaveWhileLockHeld(sport, site, "room");
        const at = `${sport}/${site}`;
        expect(o.waited, `${at}: before Start the promotion counts under the lock`).toBe(true);
        expect(o.outcome.status, `${at}: and goes through once it is released`).toBe("fulfilled");
        expect(o.waiter, `${at}: serving the next in line`).toBe("pending");
        checked += 1;
      }
    }
    expect(checked, "sites driven").toBe(SPORTS.length * SITES.length);
  }, 600_000);
});


// ─── Fix round 1 (I2): the locks and the running exemption have teeth ───────────────────────────────────────────
//
// Two doors started together on the last free place: exactly one takes it. Without the `division:` lock both read the same count and
// both pass, so each race runs several rounds (a missing lock lets both through only some of the time).

describe.skipIf(!HAS_DB)("two doors racing for the last place under the plan's cap: exactly one wins", () => {
  const ROUNDS = 5;
  /** The door's outcome: accepted, or refused by the plan (402 / the Promote's own code). Any other failure is the test's. */
  const outcomeOf = (r: PromiseSettledResult<unknown>): "in" | "refused" => {
    if (r.status === "fulfilled") return "in";
    if (r.reason instanceof PaymentRequiredError) return "refused";
    if (r.reason instanceof HttpError && r.reason.code === PROMOTE_PLAN_LIMIT_CODE) return "refused";
    throw r.reason;
  };

  it("an add and a public sign-up at cap - 1: exactly one is let in, the division ends at the cap (football and chess)", async () => {
    let rounds = 0;
    for (const sport of SPORTS) {
      for (let i = 0; i < ROUNDS; i++) {
        const s = await scene(sport, "community");
        await openRegistration(s, "auto");
        await fill(s, CAP - 1);
        const [add, signup] = await Promise.allSettled([addOne(s), signUpEntry(s, 1)]);
        expect(signup.status, `${sport} round ${i}: a sign-up is never refused, it waits`).toBe("fulfilled");
        const signedUp = (signup as PromiseFulfilledResult<{ status: string }>).value.status !== "waitlisted" ? 1 : 0;
        const added = outcomeOf(add) === "in" ? 1 : 0;
        expect(added + signedUp, `${sport} round ${i}: exactly one took the place`).toBe(1);
        expect(await held(s.divisionId), `${sport} round ${i}: never over the cap`).toBe(CAP);
        rounds += 1;
      }
    }
    expect(rounds, "races driven").toBe(SPORTS.length * ROUNDS);
  }, 900_000);

  // single-sport: football - an import builds TEAM entrants (chess is individual-only).
  it("an import and an add at cap - 1: exactly one is let in, nothing of the loser is written, the division ends at the cap (football)", async () => {
    let rounds = 0;
    for (let i = 0; i < ROUNDS; i++) {
      const s = await scene("football", "community");
      await fill(s, CAP - 1);
      const planned = await createImport(s.auth, csvOf(1));
      expect(planned.plan.issues, `round ${i}: premise - the file plans cleanly`).toEqual([]);
      const [imported, add] = await Promise.allSettled([commitImport(s.auth, planned.importId, "k-" + randomUUID()), addOne(s)]);
      expect((outcomeOf(imported) === "in" ? 1 : 0) + (outcomeOf(add) === "in" ? 1 : 0), `round ${i}: exactly one took the place`).toBe(1);
      expect(await held(s.divisionId), `round ${i}: never over the cap`).toBe(CAP);
      expect(await entrantRows(s.divisionId), `round ${i}: the loser wrote no entrant`).toBe(CAP);
      rounds += 1;
    }
    expect(rounds, "races driven").toBe(ROUNDS);
  }, 600_000);

  // single-sport: football - an import builds TEAM entrants (chess is individual-only).
  it("an import takes the division lock before it counts: a place taken while it is queued is counted, and the import is refused (football)", async () => {
    const s = await scene("football", "community");
    await fill(s, CAP - 1);
    const planned = await createImport(s.auth, csvOf(1));
    expect(planned.plan.issues, "premise: the file plans cleanly").toEqual([]);
    const { waited, outcome } = await holdingDivisionLock(
      s.divisionId,
      () => commitImport(s.auth, planned.importId, "k-" + randomUUID()),
      async () => {
        await fill(s, 1); // someone else takes the last place while the import is queued
      },
    );
    expect(waited, "the import queued on the division lock").toBe(true);
    expect(outcomeOf(outcome), "it counted the place taken meanwhile and was refused").toBe("refused");
    expect(await held(s.divisionId), "never over the cap").toBe(CAP);
    expect(await entrantRows(s.divisionId), "the import wrote nothing").toBe(CAP);
  }, 180_000);

  it("an organiser's Promote and an add at cap - 1: exactly one takes the place (football and chess)", async () => {
    let rounds = 0;
    for (const sport of SPORTS) {
      for (let i = 0; i < ROUNDS; i++) {
        const s = await scene(sport, "community");
        await openRegistration(s, "manual");
        await fill(s, CAP - 1);
        const { registration } = await seedRegistration(s.competitionId, s.divisionId, FEES, { status: "waitlisted", displayName: "Waiting" });
        const [promote, add] = await Promise.allSettled([promoteFromWaitlist(s.auth, s.divisionId, { registrationId: registration.id }), addOne(s)]);
        expect((outcomeOf(promote) === "in" ? 1 : 0) + (outcomeOf(add) === "in" ? 1 : 0), `${sport} round ${i}: exactly one took the place`).toBe(1);
        expect(await held(s.divisionId), `${sport} round ${i}: never over the cap`).toBe(CAP);
        rounds += 1;
      }
    }
    expect(rounds, "races driven").toBe(SPORTS.length * ROUNDS);
  }, 900_000);
});

describe.skipIf(!HAS_DB)("a started division past the plan's cap still takes a sign-up, a Promote, and shows its places", () => {
  it("sign-up, organiser Promote and the public places-left each ignore the plan once the division is running (football and chess)", async () => {
    let checked = 0;
    for (const sport of SPORTS) {
      const a = await scene(sport, "community");
      await openRegistration(a, "auto");
      await fill(a, CAP);
      await startLeague(a);
      expect((await signUpEntry(a, 1)).status, `${sport}: a sign-up into the started division holding the cap`).not.toBe("waitlisted");
      expect(await held(a.divisionId), `${sport}: it holds one past the plan's cap`).toBe(CAP + 1);

      const b = await scene(sport, "community");
      await openRegistration(b, "manual");
      await fill(b, CAP);
      await startLeague(b);
      const { registration } = await seedRegistration(b.competitionId, b.divisionId, FEES, { status: "waitlisted", displayName: "Waiting" });
      await expect(promoteFromWaitlist(b.auth, b.divisionId, { registrationId: registration.id }), `${sport}: Promote past the cap`).resolves.toBeTruthy();
      expect(await regStatus(registration.id), `${sport}: promoted`).toBe("pending");

      const c = await scene(sport, "community");
      await openRegistration(c, "manual");
      await fill(c, CAP);
      await startLeague(c);
      for (let i = 0; i < 3; i++) await seedRegistration(c.competitionId, c.divisionId, FEES, { status: "pending", displayName: `Pending ${i + 1}` });
      const info = await publicRegistrationInfo(c.orgSlug, c.compSlug);
      const d = info.divisions.find((x) => x.division_id === c.divisionId)!;
      expect(d, `${sport}: the division is listed`).toBeDefined();
      // Places left once the division is running are the format's: its declared maximum less the team sign-ups holding a place. Typed
      // from the engine's own declaration (`formatMaxEntrants`), and past the plan's cap, so a plan-shaped answer (the cap) differs.
      const formatMax = formatMaxEntrants({ kind: "league", config: { legs: 1 } });
      expect(formatMax, `${sport}: premise - a league declares a maximum`).not.toBeNull();
      expect(formatMax! - 3, `${sport}: premise - the format's room is past the plan's cap`).toBeGreaterThan(CAP);
      expect(d.remaining, `${sport}: places left are the format's, not the plan's`).toBe(formatMax! - 3);
      checked += 1;
    }
    expect(checked, "sports driven").toBe(SPORTS.length);
  }, 600_000);
});

describe.skipIf(!HAS_DB)("an import planned before the divisions changed, and the guards behind it", () => {
  // single-sport: football - an import builds TEAM entrants (chess is individual-only).
  it("a file whose division did not exist when it was planned is refused 409 at commit, and nothing is written", async () => {
    const s = await scene("football", "community");
    const planned = await createImport(s.auth, csvOf(1, "Stale", "later"));
    expect(planned.plan.stats.entrants, "premise: planned against no division, so no entrant was planned").toBe(0);
    const later = await createDivision(s.auth, s.competitionId, { name: "Later", slug: "later", sport_key: "football", variant_key: "11-a-side", config: {} } as never);
    await sql`insert into entrants (division_id, kind, display_name, status)
              select ${later.id}, 'team', 'Seed ' || g, 'confirmed' from generate_series(1, ${CAP}) g`;
    await expect(commitImport(s.auth, planned.importId, "k-" + randomUUID()), "the division it now fills holds the cap").rejects.toMatchObject({ status: 409, code: IMPORT_DIVISIONS_CHANGED });
    expect(await entrantRows(later.id), "nothing was written").toBe(CAP);
    expect(await sql`select 1 from teams where org_id = ${s.auth.orgId}`, "no team either: the whole commit rolled back").toHaveLength(0);
  }, 180_000);

  it("a division that is gone when the commit counts it is refused 409, never skipped", async () => {
    const gone = randomUUID();
    // The code is what the wizard answers in the organiser's language (components/v2/import-refusal-text.ts), so it is part of the refusal.
    await expect(sql.begin((tx) => assertImportEntrantRoom(tx, new Map([[gone, 1]]), new Map([[randomUUID(), CAP]])))).rejects.toMatchObject({ status: 409, code: IMPORT_DIVISION_GONE });
  });
});

describe.skipIf(!HAS_DB)("adding nobody never refuses", () => {
  it("an empty add into a division already past the cap is not refused (football and chess)", async () => {
    let checked = 0;
    for (const sport of SPORTS) {
      const s = await scene(sport, "community");
      await fill(s, CAP + 3);
      expect(await held(s.divisionId), `${sport}: premise - past the cap`).toBe(CAP + 3);
      await expect(createEntrants(s.auth, s.divisionId, []), `${sport}: adding nobody`).resolves.toEqual([]);
      expect(await verdictOf(() => addOne(s)), `${sport}: the control - adding one is refused`).toBe("plan");
      checked += 1;
    }
    expect(checked, "sports driven").toBe(SPORTS.length);
  }, 180_000);
});

// ─── Fix round 1 (M5): a pair is one place ──────────────────────────────────────────────────────────────────────

describe.skipIf(!HAS_DB)("a pair sport (badminton doubles): a pair is one place at the add and sign-up doors", () => {
  const playersOf = async (divisionId: string): Promise<number> =>
    (
      await sql<{ n: number }[]>`
        select count(*)::int as n from entrant_members m join entrants e on e.id = m.entrant_id where e.division_id = ${divisionId}`
    )[0]!.n;

  it("add: the cap-th pair (two players) is accepted and the next refused; the count is pairs, not players", async () => {
    const s = await scene("badminton", "community");
    await fill(s, CAP - 1);
    expect(await verdictOf(() => addOne(s)), "the cap-th pair").toBe("ok");
    expect(await playersOf(s.divisionId), "premise: the pair that was added has two players").toBe(2);
    expect(await held(s.divisionId), "one place for the pair").toBe(CAP);
    expect(await verdictOf(() => addOne(s)), "the next pair").toBe("plan");
    expect(await entrantRows(s.divisionId), "the refused pair was not written").toBe(CAP);
  }, 180_000);

  it("sign-up: a pair takes one place; the next sign-up waits", async () => {
    const s = await scene("badminton", "community");
    await openRegistration(s, "auto");
    await fill(s, CAP - 1);
    const first = await signUpEntry(s, 1);
    expect(first.status, "the cap-th pair is let in").not.toBe("waitlisted");
    const [{ n: players }] = await sql<{ n: number }[]>`select count(*)::int as n from registration_players where registration_id = ${first.id}`;
    expect(players, "premise: the sign-up names two players").toBe(2);
    expect(await held(s.divisionId), "one place for the pair").toBe(CAP);
    expect((await signUpEntry(s, 2)).status, "the next pair waits").toBe("waitlisted");
  }, 180_000);
});
