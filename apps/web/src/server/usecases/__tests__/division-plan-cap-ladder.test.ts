// Divisions per competition on every rung (plan limits PR 4, D8). Owner decision 2026-12-13: Community 4 (unchanged), Pro 10 (was 15), Event
// Pass 15 (was 25). The door counts a division when one is CREATED and nowhere else, so a competition that already holds more than its new
// figure keeps every division it has and only a NEW one is refused. Every case here drives the REAL create door against a real Postgres.
//
// Expected values: the three figures are the owner's decision, written below ONCE as `DECIDED` and proved equal to the plan table in the
// first case (a catalogue edit reds there, not in every case after it); every case reads its figure from the rung it is about.
//
// Sports: the create door is swept over football and chess (a boardgame division) both, as the places-per-division file beside it does.
// A division's own sport takes no part in the count, so the over-the-figure and staff cases use football alone and say so.
//
// Real Postgres required (skipped without DATABASE_URL).
import { afterAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { sql } from "@/lib/db";
import { getLimit, invalidateOrgEntitlements } from "@/lib/entitlements";
import { PaymentRequiredError } from "@/lib/errors";
import { setOrgPlan } from "@/lib/__tests__/_billing-group";
import { planInt } from "@/lib/__tests__/_plan-catalogue";
import type { AuthCtx } from "@/server/api-v1/auth";
import { createCompetition } from "../competitions";
import { archiveDivision, createDivision } from "../divisions";
import { seedOwner } from "./_external-play-seed";

const HAS_DB = !!process.env.DATABASE_URL;
const KEY = "divisions.per_competition.max";

/** The owner's decision, 2026-12-13: divisions per competition on each rung. The ONE place these three numbers are typed. */
const DECIDED = { community: 4, pro: 10, event_pass: 15 } as const;
type Rung = keyof typeof DECIDED;
const RUNGS = Object.keys(DECIDED) as Rung[];

afterAll(async () => {
  if (HAS_DB) await sql.end({ timeout: 2 }).catch(() => undefined);
});

type Sport = "football" | "chess";
const SPORTS: readonly Sport[] = ["football", "chess"];

interface Scene {
  auth: AuthCtx;
  competitionId: string;
}

/** A fresh organisation on `rung` (the pass rung is a Community organisation that bought a pass for THIS competition) with one empty competition. */
async function scene(rung: Rung, override?: number): Promise<Scene> {
  const auth = await seedOwner(); // a Pro organisation, with the boardgame sport seeded
  if (rung === "community" || rung === "event_pass") await setOrgPlan(auth.orgId, "community");
  if (override !== undefined) {
    await sql`insert into org_entitlement_overrides (org_id, feature_key, int_value, reason) values (${auth.orgId}, ${KEY}, ${override}, 'test - staff division limit')`;
  }
  await invalidateOrgEntitlements(auth.orgId);
  const competition = await createCompetition(auth, {
    name: "Cap Cup " + randomUUID().slice(0, 6),
    visibility: "public",
    branding: {},
    starts_on: "2030-11-01",
    ends_on: "2030-11-02",
  });
  if (rung === "event_pass") {
    await sql`insert into competition_passes (competition_id, org_id) values (${competition.id}, ${auth.orgId}) on conflict (competition_id) do nothing`;
    await invalidateOrgEntitlements(auth.orgId);
  }
  return { auth, competitionId: competition.id };
}

/** One division through the real create door. */
function create(s: Scene, sport: Sport, n: number) {
  const slug = `d-${n}-${randomUUID().slice(0, 6)}`;
  return sport === "football"
    ? createDivision(s.auth, s.competitionId, { name: `Division ${n}`, slug, sport_key: "football", variant_key: "11-a-side", config: {} } as never)
    : createDivision(s.auth, s.competitionId, {
        name: `Division ${n}`,
        slug,
        sport_key: "boardgame",
        variant_key: "classical",
        config: { variant: "classical", clock: { base: 600, increment: 5 } },
      } as never);
}

/** The divisions the door counts, counted HERE from the table: not archived (nothing in these cases has recorded results). */
const live = async (competitionId: string): Promise<number> =>
  (await sql<{ n: number }[]>`select count(*)::int as n from divisions where competition_id = ${competitionId} and archived_at is null`)[0]!.n;

/** `n` divisions inserted directly, the way a competition made under the old figures holds them (the door is not asked). */
async function seedDivisions(s: Scene, n: number): Promise<void> {
  const [org] = await sql<{ id: string }[]>`select id from organizations where id = ${s.auth.orgId}`;
  for (let i = 0; i < n; i++) {
    const slug = `seed-${i}-${randomUUID().slice(0, 6)}`;
    await sql`
      insert into divisions (competition_id, org_id, name, slug, sport_key, variant_key, config, module_version)
      select ${s.competitionId}, ${org!.id}, ${"Seed " + i}, ${slug}, 'football', '11-a-side', '{}'::jsonb, module_version from sports where key = 'football'`;
  }
}

async function refusal(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (err) {
    return err;
  }
  return null;
}

describe.skipIf(!HAS_DB)("divisions per competition on every rung (D8)", () => {
  it("premise: the plan table holds the owner's three figures, and each rung's differs from the others (a swapped pair would be seen)", async () => {
    const figures = new Map<Rung, number | null>();
    for (const rung of RUNGS) figures.set(rung, await planInt(sql, rung, KEY));
    for (const rung of RUNGS) expect(figures.get(rung), rung).toBe(DECIDED[rung]);
    expect(new Set(figures.values()).size, "anti-vacuity: three distinct figures").toBe(3);
    expect(DECIDED.event_pass, "the pass is above Pro").toBeGreaterThan(DECIDED.pro);
    console.log(`division-plan-cap-ladder figures checked=${figures.size}`);
  });

  it("each rung admits divisions up to its figure and refuses the next, for both sports; the refusal names the key and nothing is written", async () => {
    let checked = 0;
    for (const sport of SPORTS) {
      for (const rung of RUNGS) {
        const s = await scene(rung);
        expect(await getLimit(s.auth.orgId, KEY, s.competitionId), `${rung}: the resolver gives the rung's figure`).toBe(DECIDED[rung]);
        for (let n = 1; n <= DECIDED[rung]; n++) await create(s, sport, n);
        expect(await live(s.competitionId), `${sport}/${rung}: admitted to the figure`).toBe(DECIDED[rung]);
        const err = await refusal(create(s, sport, DECIDED[rung] + 1));
        expect(err, `${sport}/${rung}: the next is refused`).toBeInstanceOf(PaymentRequiredError);
        expect((err as PaymentRequiredError).featureKey).toBe(KEY);
        expect(await live(s.competitionId), `${sport}/${rung}: nothing written by the refusal`).toBe(DECIDED[rung]);
        checked++;
      }
    }
    console.log(`division-plan-cap-ladder admit-and-refuse checked=${checked}`);
    expect(checked, "anti-vacuity: every rung on every sport").toBe(RUNGS.length * SPORTS.length);
  }, 120_000);

  it("a competition above its figure keeps every division and refuses only a new one: a pass competition holding 20 keeps all 20 and refuses the 21st", async () => {
    // Football alone: the count takes no account of a division's sport (swept in the case above).
    const s = await scene("event_pass");
    await seedDivisions(s, 20); // made when the pass held 25
    expect(await getLimit(s.auth.orgId, KEY, s.competitionId), "premise: the pass's figure is below what the competition holds").toBe(DECIDED.event_pass);
    expect(await live(s.competitionId), "premise: the competition holds more than the figure").toBeGreaterThan(DECIDED.event_pass);
    const err = await refusal(create(s, "football", 21));
    expect(err, "the 21st is refused").toBeInstanceOf(PaymentRequiredError);
    expect((err as PaymentRequiredError).featureKey).toBe(KEY);
    expect(await live(s.competitionId), "all 20 are still there").toBe(20);
    // The same on Pro (12 against its 10): the figure moved what can be created, and deleted nothing.
    const p = await scene("pro");
    await seedDivisions(p, 12);
    expect(await refusal(create(p, "football", 13)), "Pro: the 13th is refused").toBeInstanceOf(PaymentRequiredError);
    expect(await live(p.competitionId), "Pro: all 12 are still there").toBe(12);
  }, 120_000);

  it("sequence: at the figure, archiving one unplayed division frees its place for exactly one more, and the next is refused", async () => {
    let checked = 0;
    for (const rung of RUNGS) {
      const s = await scene(rung);
      const made = [];
      for (let n = 1; n <= DECIDED[rung]; n++) made.push(await create(s, "football", n));
      expect(await refusal(create(s, "football", 99)), `${rung}: at the figure`).toBeInstanceOf(PaymentRequiredError);
      await archiveDivision(s.auth, made[0]!.id);
      await create(s, "football", 100); // admitted into the freed place
      expect(await refusal(create(s, "football", 101)), `${rung}: the freed place is used once`).toBeInstanceOf(PaymentRequiredError);
      expect(await live(s.competitionId), `${rung}: back at the figure, no more`).toBe(DECIDED[rung]);
      checked++;
    }
    expect(checked, "anti-vacuity: every rung").toBe(RUNGS.length);
  }, 120_000);

  it("a staff override still wins over the plan, in both directions: a Community organisation with 6 admits 6, a Pro organisation with 3 refuses the 4th", async () => {
    const up = await scene("community", 6);
    expect(await getLimit(up.auth.orgId, KEY, up.competitionId), "premise: the override is the limit").toBe(6);
    for (let n = 1; n <= 6; n++) await create(up, "football", n);
    expect(await refusal(create(up, "football", 7)), "the 7th is refused").toBeInstanceOf(PaymentRequiredError);
    expect(await live(up.competitionId)).toBe(6);

    const down = await scene("pro", 3);
    expect(await getLimit(down.auth.orgId, KEY, down.competitionId), "premise: the override is below Pro's own figure").toBe(3);
    for (let n = 1; n <= 3; n++) await create(down, "football", n);
    expect(await refusal(create(down, "football", 4)), "the 4th is refused though Pro holds 10").toBeInstanceOf(PaymentRequiredError);
    expect(await live(down.competitionId)).toBe(3);
  }, 120_000);
});
