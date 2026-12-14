// Places per division on every rung (plan limits PR 4, D8). Owner decision 2026-12-13: Community 16, Pro 64, Event Pass 128 - a place is one
// team, pair or player, and a squad's members do not count. Before it Pro held no figure (the format's own maximum was its only bound), so
// the doors' Pro path was never exercised past a few entrants. Every case here drives the REAL door against a real Postgres.
//
// Expected values: the three figures are the owner's decision, written below ONCE as `DECIDED` and proved equal to the plan table in the first
// case (a catalogue edit reds there, not in every case after it); every case reads its figure from the rung it is about, never from a literal.
// The format maximum is the app's own declaration (`formatMaxEntrants`).
//
// Sports: the add door and the sign-up door are swept over football (team entrants) and chess (individual entrants) both, as the Community
// file beside it does. The format-maximum drive is one sport: a maximum is a function of the first stage alone (that file sweeps every
// sport's formats), so football stands for them all.
//
// Real Postgres required (skipped without DATABASE_URL).
import { afterAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { sql } from "@/lib/db";
import { getLimit, invalidateOrgEntitlements } from "@/lib/entitlements";
import { PaymentRequiredError } from "@/lib/errors";
import { setOrgPlan } from "@/lib/__tests__/_billing-group";
import { planInt } from "@/lib/__tests__/_plan-catalogue";
import { formatMaxEntrants } from "@/lib/format-max-entrants";
import { DEPARTED_STATUS_KEYS } from "@/lib/departed-status-keys";
import { SPOT_HOLDERS } from "@/lib/registration-status";
import type { AuthCtx } from "@/server/api-v1/auth";
import { createCompetition } from "../competitions";
import { createDivision } from "../divisions";
import { createEntrants, patchEntrant } from "../entrants";
import { createStages } from "../stages";
import { startDivision } from "../schedule";
import { putRegistrationSettings } from "../registrations";
import { submitRegistrationGroup } from "../registration-submit";
import { ENTRANT_CAP_KEY } from "../entrant-plan-cap";
import { seedOwner } from "./_external-play-seed";
import { SETTINGS_BASE } from "./_registration-fixtures";

const HAS_DB = !!process.env.DATABASE_URL;

/** The owner's decision, 2026-12-13: places per division on each rung. The ONE place these three numbers are typed. */
const DECIDED = { community: 16, pro: 64, event_pass: 128 } as const;
type Rung = keyof typeof DECIDED;
const RUNGS = Object.keys(DECIDED) as Rung[];
/** A staff override that lifts a Pro organisation past the pass (the staff figure wins over the plan's). */
const STAFF_LIMIT = 200;

afterAll(async () => {
  if (HAS_DB) await sql.end({ timeout: 2 }).catch(() => undefined);
});

type Sport = "football" | "chess";
const SPORTS: readonly Sport[] = ["football", "chess"];
const KIND: Record<Sport, "team" | "individual"> = { football: "team", chess: "individual" };

interface Scene {
  auth: AuthCtx;
  sport: Sport;
  competitionId: string;
  compSlug: string;
  orgSlug: string;
  divisionId: string;
}

/** A fresh organisation on `rung` (the pass rung is a Community organisation that bought a pass for THIS competition) or `staff` (a Pro
 *  organisation with a staff limit of STAFF_LIMIT), one competition, one division of `sport`. */
async function scene(sport: Sport, rung: Rung | "staff"): Promise<Scene> {
  const auth = await seedOwner(); // a Pro organisation, with the boardgame sport seeded
  if (rung === "community" || rung === "event_pass") await setOrgPlan(auth.orgId, "community");
  if (rung === "staff") {
    await sql`insert into org_entitlement_overrides (org_id, feature_key, int_value, reason) values (${auth.orgId}, ${ENTRANT_CAP_KEY}, ${STAFF_LIMIT}, 'test - staff entrant limit')`;
  }
  await invalidateOrgEntitlements(auth.orgId);
  const competition = await createCompetition(auth, {
    name: "Ladder Cup " + randomUUID().slice(0, 6),
    visibility: "public",
    branding: {},
    starts_on: "2030-11-01",
    ends_on: "2030-11-02",
  });
  if (rung === "event_pass") {
    await sql`insert into competition_passes (competition_id, org_id) values (${competition.id}, ${auth.orgId}) on conflict (competition_id) do nothing`;
    await invalidateOrgEntitlements(auth.orgId);
  }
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
  const [org] = await sql<{ slug: string }[]>`select slug from organizations where id = ${auth.orgId}`;
  return { auth, sport, competitionId: competition.id, compSlug: competition.slug, orgSlug: org!.slug, divisionId: division.id };
}

/** The limit the resolver gives this scene's division: the premise of every case (read, never assumed). */
const limitOf = (s: Scene): Promise<number | null> => getLimit(s.auth.orgId, ENTRANT_CAP_KEY, s.competitionId);

/** `n` live entrants, inserted directly (the subject is the ONE entrant added on top, not a hundred round trips). */
async function fill(s: Scene, n: number, status = "confirmed"): Promise<string[]> {
  if (n <= 0) return [];
  const rows = await sql<{ id: string }[]>`
    insert into entrants (division_id, kind, display_name, status)
    select ${s.divisionId}, ${KIND[s.sport]}, 'Seed ' || g, ${status} from generate_series(1, ${n}) g
    returning id`;
  return rows.map((r) => r.id);
}

/** The places held, counted HERE from the vocabularies' own declarations, never by asking the module under test. */
const held = async (divisionId: string): Promise<number> =>
  (
    await sql<{ n: number }[]>`
      select (
        (select count(*)::int from entrants where division_id = ${divisionId} and status not in ${sql([...DEPARTED_STATUS_KEYS])})
        + (select count(*)::int from registrations where division_id = ${divisionId}
             and status in ${sql([...SPOT_HOLDERS])} and entrant_id is null and free_agent = false)
      ) as n`
  )[0]!.n;

/** One entrant through the real add door. */
function addOne(s: Scene): Promise<unknown> {
  const label = "Added " + randomUUID().slice(0, 6);
  return createEntrants(s.auth, s.divisionId, [
    s.sport === "football"
      ? { display_name: label, kind: "team", members: [] }
      : { display_name: label, kind: "individual", members: [{ new_person: { full_name: label }, is_captain: false, roles: [] }] },
  ]);
}

type Verdict = "ok" | "plan";
/** What the add door answered: the plan's own 402, or no refusal. Anything else is a failure of the test, not an answer. */
async function verdictOf(run: () => Promise<unknown>): Promise<Verdict> {
  try {
    await run();
    return "ok";
  } catch (err) {
    if (err instanceof PaymentRequiredError) return "plan";
    throw err;
  }
}

/** Registration open, free, offline, auto-approve, no capacity of its own: the plan's limit is the only bound. */
async function openRegistration(s: Scene): Promise<void> {
  await putRegistrationSettings(s.auth, s.divisionId, {
    ...SETTINGS_BASE,
    entrant_kind: KIND[s.sport],
    payment_method: "offline",
    fee_cents: 0,
    capacity: null,
    approval: "auto",
    allow_free_agents: false,
  } as never);
}

/** One public sign-up through the real door; answers its status. */
async function signUp(s: Scene, n: number): Promise<string> {
  const entry =
    s.sport === "football"
      ? { division_id: s.divisionId, entrant_kind: "team", team_name: `Sign-up FC ${n}`, players: [{ full_name: `Captain ${n}` }], answers: {} }
      : { division_id: s.divisionId, entrant_kind: "individual", registering_self: true, players: [{ full_name: `Solo ${n}` }], answers: {} };
  const res = await submitRegistrationGroup(
    { orgSlug: s.orgSlug, compSlug: s.compSlug },
    { contact: { name: "Alex Rep", email: `rep-${randomUUID().slice(0, 8)}@test.local` }, privacy_consent: true, entries: [entry] } as never,
  );
  return res.entries[0]!.status;
}

describe.skipIf(!HAS_DB)("places per division on every rung", () => {
  it("premise: the plan table holds the owner's decision, and the resolver gives each rung's division that figure", async () => {
    const figures = new Map<Rung, number | null>();
    for (const rung of RUNGS) figures.set(rung, await planInt(sql, rung, ENTRANT_CAP_KEY));
    expect(Object.fromEntries(figures), "plan_entitlements, per rung").toEqual(DECIDED);
    let checked = 0;
    for (const rung of RUNGS) {
      const s = await scene("football", rung);
      expect(await limitOf(s), `${rung}: the limit the resolver gives its division`).toBe(DECIDED[rung]);
      checked++;
    }
    expect(checked, "rungs read").toBe(RUNGS.length);
    // The ladder is strictly rising, so a sweep that passes on one rung's figure cannot pass on another's.
    expect(DECIDED.community).toBeLessThan(DECIDED.pro);
    expect(DECIDED.pro).toBeLessThan(DECIDED.event_pass);
  });

  it("the add door admits the place AT the limit and refuses the one past it, on every rung and for both entrant kinds", async () => {
    let rungs = 0;
    let admitted = 0;
    let refused = 0;
    for (const rung of RUNGS) {
      for (const sport of SPORTS) {
        const s = await scene(sport, rung);
        const limit = DECIDED[rung];
        await fill(s, limit - 1);
        expect(await verdictOf(() => addOne(s)), `${rung}/${sport}: place ${limit}, the last one the plan holds`).toBe("ok");
        admitted++;
        expect(await held(s.divisionId), `${rung}/${sport}: holds the limit`).toBe(limit);
        expect(await verdictOf(() => addOne(s)), `${rung}/${sport}: place ${limit + 1}`).toBe("plan");
        refused++;
        expect(await held(s.divisionId), `${rung}/${sport}: the refused entrant was not written`).toBe(limit);
      }
      rungs++;
    }
    console.info(`[places per division] add door: ${rungs} rungs x ${SPORTS.length} sports, admitted ${admitted}, refused ${refused}`);
    expect(rungs, "anti-vacuity: every rung driven").toBe(3);
    expect(admitted, "an admit on every rung and sport").toBe(RUNGS.length * SPORTS.length);
    expect(refused, "a refusal on every rung and sport").toBe(RUNGS.length * SPORTS.length);
  }, 300_000);

  it("the public sign-up door holds the same limit: the place past it waits, on every rung and for both entrant kinds", async () => {
    let driven = 0;
    for (const rung of RUNGS) {
      for (const sport of SPORTS) {
        const s = await scene(sport, rung);
        const limit = DECIDED[rung];
        await openRegistration(s);
        await fill(s, limit - 1);
        expect(await signUp(s, 1), `${rung}/${sport}: the last place`).not.toBe("waitlisted");
        expect(await held(s.divisionId), `${rung}/${sport}: holds the limit`).toBe(limit);
        expect(await signUp(s, 2), `${rung}/${sport}: the place past it`).toBe("waitlisted");
        expect(await held(s.divisionId), `${rung}/${sport}: the waiting sign-up holds nothing`).toBe(limit);
        driven++;
      }
    }
    expect(driven, "rung x sport pairs driven").toBe(RUNGS.length * SPORTS.length);
  }, 300_000);

  it("a staff limit of 200 on Pro wins over the plan: the 129th place is admitted, where the pass's 128 would have refused it", async () => {
    const s = await scene("football", "staff");
    expect(await limitOf(s), "premise: the staff figure is what the resolver gives").toBe(STAFF_LIMIT);
    expect(STAFF_LIMIT, "premise: the staff figure is past the pass's").toBeGreaterThan(DECIDED.event_pass);
    await fill(s, DECIDED.event_pass);
    expect(await verdictOf(() => addOne(s)), "place 129").toBe("ok");
    expect(await held(s.divisionId)).toBe(DECIDED.event_pass + 1);
    // ...and it still binds at its own figure.
    await fill(s, STAFF_LIMIT - DECIDED.event_pass - 1);
    expect(await held(s.divisionId), "premise: holds the staff figure").toBe(STAFF_LIMIT);
    expect(await verdictOf(() => addOne(s)), "place 201").toBe("plan");
  }, 120_000);

  it("the sequence: at the limit one withdrawal frees exactly one place, and Reinstate past the limit is refused before Start", async () => {
    let checked = 0;
    for (const rung of RUNGS) {
      const s = await scene("football", rung);
      const limit = DECIDED[rung];
      const ids = await fill(s, limit);
      expect(await verdictOf(() => addOne(s)), `${rung}: full`).toBe("plan");
      await sql`update entrants set status = 'withdrawn' where id = ${ids[0]!}`;
      expect(await verdictOf(() => addOne(s)), `${rung}: the freed place is taken`).toBe("ok");
      expect(await verdictOf(() => addOne(s)), `${rung}: and the division is full again`).toBe("plan");
      // The withdrawn entrant wants back in a division that is full again: refused before Start, by the same limit.
      expect(await verdictOf(() => patchEntrant(s.auth, ids[0]!, { status: "confirmed" })), `${rung}: Reinstate into a full division`).toBe("plan");
      expect(await held(s.divisionId), `${rung}: never past the limit`).toBe(limit);
      checked++;
    }
    expect(checked).toBe(RUNGS.length);
  }, 300_000);

  it("a running division is never blocked: Reinstate and a late entry past Pro's 64 are admitted (a league holds it before Start)", async () => {
    const s = await scene("football", "pro");
    const limit = DECIDED.pro;
    const ids = await fill(s, limit);
    await createStages(s.auth, s.divisionId, { seq: 1, kind: "league", name: "League", config: { legs: 1 }, progression: null });
    await startDivision(s.auth, s.divisionId);
    expect(formatMaxEntrants({ kind: "league", config: { legs: 1 } }), "premise: the format holds more than the plan does").toBeGreaterThan(limit + 2);
    await sql`update entrants set status = 'withdrawn' where id = ${ids[0]!}`;
    expect(await verdictOf(() => addOne(s)), "a late entrant takes the freed place").toBe("ok");
    expect(await verdictOf(() => addOne(s)), "and another past the plan's figure").toBe("ok");
    expect(await verdictOf(() => patchEntrant(s.auth, ids[0]!, { status: "confirmed" })), "Reinstate past the plan's figure").toBe("ok");
    expect(await held(s.divisionId), "the running division holds more than the plan's figure").toBe(limit + 2);
  }, 300_000);

  it("a Pro organisation whose format holds fewer than 64 is capped by the format: the lower of the two rules (a started eight-leg league)", async () => {
    // Eight legs: every pair meets eight times, so a Start's line budget holds far fewer than Pro's 64 (asserted below, not assumed).
    const config = { legs: 8 };
    const max = formatMaxEntrants({ kind: "league", config });
    expect(max, "premise: this format declares a maximum").not.toBeNull();
    expect(max!, "premise: and it is below Pro's figure").toBeLessThan(DECIDED.pro);
    const s = await scene("football", "pro");
    await createStages(s.auth, s.divisionId, { seq: 1, kind: "league", name: "League", config, progression: null });
    await fill(s, max!);
    await startDivision(s.auth, s.divisionId);
    await expect(addOne(s), "a late entrant past the format's maximum, under Pro's 64").rejects.toMatchObject({ code: "FORMAT_TOO_MANY_ENTRANTS" });
    expect(await held(s.divisionId), "nothing was written").toBe(max);
  }, 300_000);
});
