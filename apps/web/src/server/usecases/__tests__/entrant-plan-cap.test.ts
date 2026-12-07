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
import { PaymentRequiredError } from "@/lib/errors";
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
import { putRegistrationSettings } from "../registrations";
import { promoteFromWaitlist } from "../registration-approval";
import { submitRegistrationGroup } from "../registration-submit";
import { DEPARTED_STATUS_KEYS } from "@/lib/departed-status-keys";
import { SPOT_HOLDERS } from "@/lib/registration-status";
import { ENTRANT_CAP_KEY, isRunningDivision, planCapIn } from "../entrant-plan-cap";
import { seedOwner } from "./_external-play-seed";
import { SETTINGS_BASE, seedRegistration } from "./_registration-fixtures";

const HAS_DB = !!process.env.DATABASE_URL;
const FEES = { fee_cents: 0, currency: "gbp", payment_method: "offline" as const };
/** The server source tree, for the scans that name where a door applies the format maximum. */
const SERVER = join(import.meta.dirname, "..", "..");

/** Community's per-division cap, read from the plan catalogue in `beforeAll`: never typed here. */
let CAP = 0;

beforeAll(async () => {
  if (!HAS_DB) return;
  CAP = await planFiniteInt(sql, "community", ENTRANT_CAP_KEY);
  // Anti-vacuity: every case below needs room for a batch of two under the cap, and a cap that a handful of entrants can reach.
  expect(CAP, "premise: Community's cap leaves room for a batch of two").toBeGreaterThan(4);
});

afterAll(async () => {
  if (HAS_DB) await sql.end({ timeout: 2 }).catch(() => undefined);
});

// ─── The rig ─────────────────────────────────────────────────────────────────────────────────────────────────

type Sport = "football" | "chess";
const SPORTS: readonly Sport[] = ["football", "chess"];
/** The entrant kind each sport takes: football plays teams, chess is individual-only (owner ruling 2026-10-26). */
const KIND: Record<Sport, "team" | "individual"> = { football: "team", chess: "individual" };

interface Scene {
  auth: AuthCtx;
  sport: Sport;
  competitionId: string;
  compSlug: string;
  orgSlug: string;
  divisionId: string;
}

/** A fresh organisation on `plan`, one competition, one division of `sport`. A Community org holds two live competitions, so a scene
 *  that needs a second division asks for a second scene. The cap the resolver reads back for it is the premise of every case. */
async function scene(sport: Sport, plan: "community" | "pro"): Promise<Scene> {
  const auth = await seedOwner(); // a Pro organisation, with the boardgame sport seeded
  if (plan === "community") await setOrgPlan(auth.orgId, "community");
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
      : await createDivision(auth, competition.id, {
          name: "Open",
          slug: "open",
          sport_key: "boardgame",
          variant_key: "classical",
          config: { variant: "classical", clock: { base: 600, increment: 5 } },
        } as never);
  expect(await getLimit(auth.orgId, ENTRANT_CAP_KEY, competition.id), `premise: ${plan} reads back its per-division cap`).toBe(plan === "community" ? CAP : null);
  const [org] = await sql<{ slug: string }[]>`select slug from organizations where id = ${auth.orgId}`;
  return { auth, sport, competitionId: competition.id, compSlug: competition.slug, orgSlug: org!.slug, divisionId: division.id };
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
  const entry: CreateEntrant =
    s.sport === "football"
      ? { display_name: label, kind: "team", members: [] }
      : { display_name: label, kind: "individual", members: [{ new_person: { full_name: label }, is_captain: false, roles: [] }] };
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

/** One public sign-up through the real door; answers the entry's status. */
async function signUp(s: Scene, n: number): Promise<string> {
  const entry =
    s.sport === "football"
      ? { division_id: s.divisionId, entrant_kind: "team", team_name: `Sign-up FC ${n}`, players: [{ full_name: `Captain ${n}` }], answers: {} }
      : { division_id: s.divisionId, entrant_kind: "individual", registering_self: true, players: [{ full_name: `Solo ${n}` }], answers: {} };
  const res = await submitRegistrationGroup(
    { orgSlug: s.orgSlug, compSlug: s.compSlug },
    {
      contact: { name: "Alex Rep", email: `rep-${randomUUID().slice(0, 8)}@test.local` },
      privacy_consent: true,
      entries: [entry],
    } as never,
  );
  return res.entries[0]!.status;
}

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
    const s = await scene("football", "pro");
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
  const csvOf = (n: number, prefix = "Import"): { filename: string; contentType: string; buffer: Buffer } => ({
    filename: "teams.csv",
    contentType: "text/csv",
    buffer: Buffer.from(
      [
        "Club,Team,Player,DOB,Number,Position,Captain,Division",
        ...Array.from({ length: n }, (_, i) => `${prefix} Club ${i + 1},${prefix} Team ${i + 1},${prefix} Player ${i + 1},2014-01-0${(i % 8) + 1},${i + 1},,y,open`),
      ].join("\r\n"),
      "utf8",
    ),
  });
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
  it("20 direct + 12 sign-ups hold the cap: the next sign-up waits (football team and chess individual)", async () => {
    const DIRECT = 20;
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
      await fill(s, 20);
      for (let i = 0; i < 5; i++) await seedRegistration(s.competitionId, s.divisionId, FEES, { status: "pending", displayName: `Pending ${i + 1}` });
      const info = await publicRegistrationInfo(s.orgSlug, s.compSlug);
      const d = info.divisions.find((x) => x.division_id === s.divisionId)!;
      expect(d.remaining, `${sport}: places left`).toBe(CAP - 25);
      checked += 1;
    }
    expect(checked).toBe(SPORTS.length);
  }, 180_000);

  it("the organiser's Promote counts the same places: refused at the cap, accepted after a place is freed (football and chess)", async () => {
    let checked = 0;
    for (const sport of SPORTS) {
      const s = await scene(sport, "community");
      await openRegistration(s, "manual");
      const direct = await fill(s, 20);
      for (let i = 0; i < CAP - 20; i++) await seedRegistration(s.competitionId, s.divisionId, FEES, { status: "pending", displayName: `Pending ${i + 1}` });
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
    // americano / mexicano, ladder, a page playoff); they are reported, never given an invented number.
    const noMaxKinds = [...new Set(noMax.map((o) => o.stages[0]!.kind))].sort();
    console.info(`[plan cap sweep] ${pairs} sport x format pairs: ${withMax.length} declare a maximum, ${noMax.length} declare none (first-stage kinds: ${noMaxKinds.join(", ")})`);
    expect(withMax.length + noMax.length, "every pair is in exactly one group").toBe(pairs);
    expect(noMax.length, "anti-vacuity: the formats with no declared maximum are present in the sweep").toBeGreaterThan(0);
    // A first stage with no declared maximum must be one the header names (its Start draw does not grow with the field); a NEW kind
    // without a maximum fails here, so it gets a decision instead of an unbounded field on a plan with no cap.
    const NAMED_BY_THE_HEADER = ["americano", "mexicano", "ladder", "page_playoff"];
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
      const s = await scene("football", "pro");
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
      const s = await scene(sport, "pro");
      await fill(s, CAP + 8);
      expect(await verdictOf(() => addOne(s)), `${sport}: past Community's figure on a plan with none`).toBe("ok");
      expect(await held(s.divisionId)).toBe(CAP + 9);
      checked += 1;
    }
    expect(checked).toBe(SPORTS.length);
  }, 120_000);
});
