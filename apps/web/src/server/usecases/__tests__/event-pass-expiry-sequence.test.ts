// The expiry sequence, end to end (Event Pass programme, Task C4): nothing stops in the middle of an event when a pass ends.
//
// One story, told through the real use cases, with the clock moved by dating the pass row (the clock is the database's; `pass_ends_at` is the one
// rule, and the same forging every Event Pass suite uses). A Community organisation holds a passed competition P with two divisions:
//   A: pre-start, 40 entrants (above the community cap of the plan; the pass lifts it);
//   B: started, holding one more than the community cap;
// and a second passed competition L whose card fee rate was locked while the pass ran. 4 of the pass's AI credits are spent, bought credits of
// both kinds are held beside the pass's. The organisation is held one competition under its active-competition limit, so that counting P would
// push it over, which is what makes "no freeze" a statement and not a coincidence.
//
// Then the pass ends and every claim of the brief is asserted in order: A's 40 stay and A starts; a 41st pre-start add to A is refused (the plan
// asks again before Start, and withdrawing one does not give the place back); a late add to B, and a new challenge on B's ladder, go through
// (rule 2); the unlocked competition now charges the community rate while the locked one keeps the pass's; the unspent pass credits expire and
// the bought ones are untouched, read through the app's own balance functions; no freeze while B runs; completing B while A runs changes
// nothing; completing A makes P count again (and the organisation is over its limit, nothing is running).
// Its own test: the 90 days a pass's end still excuses a division under way, the hour on each side of the bound.
//
// Where the expected values come from, never from the code under test:
//   - every figure of a plan (fee rates, the entrant cap, the competition limit, the pass's credits) is read from `plan_entitlements` in SQL;
//   - the hours of a pass are the design's, typed here: 30 days (720 h) from the first match, a 90-day stop (2160 h) from the purchase, and
//     2160 h of excuse for a division under way after the pass ended (owner rulings I2 and Q3, 2026-12-06 / 2026-12-08).
// One sport (generic) and ladders on purpose: every gate here reads the plan, the division's status and the stage kind, never the sport (the same
// reason all-stages-free.test.ts gives), and a ladder is the format whose Start, late add and completion need no fixtures to be played first.
//
// Not here: what a go-live costs on a passed competition (the organiser's own channel free, Seazn-hosted and composed one credit) is
// stream-credit-charge.test.ts's, with its sequences.
// Real Postgres required; skipped without DATABASE_URL. Seeds are run-unique.
import { afterAll, describe, expect, it, vi } from "vitest";
import { sql } from "@/lib/db";
import { getLimit, invalidateOrgEntitlements } from "@/lib/entitlements";
import { balance, lockWallet, reserve, settle, walletIdFor } from "@/lib/credits";
import type { AuthCtx } from "@/server/api-v1/auth";
import { createDivision } from "../divisions";
import { createEntrants, patchEntrant } from "../entrants";
import { countActiveCompetitions, frozenCompetitionIds } from "../entitlement-freeze";
import { effectiveFeeBpsFor } from "../registrations";
import { startDivision } from "../schedule";
import { scoreEvent } from "../scoring";
import { completeStage, createStages, issueChallenge } from "../stages";
import { creditBalance, creditBreakdown, lockOrg } from "../stream-credits";
import { GENERIC_CONFIG, seedOrg } from "./_seed";
import {
  aiPack, aiRows, buyPass, closeDb, held, passRowFigure, seaznPack, seaznRows, uniq,
} from "./_event-pass-credits-rig";

vi.mock("@/lib/stripe", () => ({ getStripe: () => ({}) }));

const HAS_DB = !!process.env.DATABASE_URL;

afterAll(async () => {
  if (HAS_DB) await closeDb();
});

/** The design's hours, typed here and never imported (see the header). */
const HOURS = { window: 720, stop: 2160, underWay: 2160 };
/** The pass runs: its first match was this many hours ago (24 days of the 30 are left); or it ended this many hours ago. */
const LIVE_FIRST_PLAY = 240;
const ENDED_AGO = 24;

/** Date a pass by the database's clock: first match `firstPlayHoursAgo` hours ago, bought a day before it, the stop 90 days after the purchase.
 *  The pass then ends 720 h after the first match, so "ended `h` hours ago" is a first match `720 + h` hours ago. */
async function datePass(competitionId: string, firstPlayHoursAgo: number): Promise<void> {
  const rows = await sql`
    update competition_passes
       set clock_started_at = now() - make_interval(hours => ${firstPlayHoursAgo}),
           purchased_at = now() - make_interval(hours => ${firstPlayHoursAgo + 24}),
           safety_stop_at = now() - make_interval(hours => ${firstPlayHoursAgo + 24}) + make_interval(hours => ${HOURS.stop})
     where competition_id = ${competitionId} returning 1`;
  if (rows.length !== 1) throw new Error(`premise: competition ${competitionId} holds no pass row to date`);
}
const endedHoursAgo = (h: number) => HOURS.window + h;

/** A plan's figure, read in SQL. */
async function catalogue(plan: string, feature: string): Promise<number> {
  const [row] = await sql<{ int_value: number | null }[]>`
    select int_value from plan_entitlements where plan_key = ${plan} and feature_key = ${feature}`;
  if (row?.int_value == null) throw new Error(`premise: ${plan} has no finite ${feature}`);
  return row.int_value;
}

/** A Community organisation with the subscription row every organisation has at creation (the pass arm needs it), and its auth. */
async function communityOrg(): Promise<{ orgId: string; auth: AuthCtx }> {
  const { auth } = await seedOrg("community");
  await sql`
    with _owner as (
      insert into users (email, display_name, email_verified)
      values ('seedowner-' || gen_random_uuid() || '@test.local', 'Seed Owner', true)
      returning id
    ),
    _seed_sub as (
      insert into subscriptions (owner_user_id, plan_key, status)
      select coalesce(o.created_by, (select id from _owner)), 'community', 'active' from organizations o where o.id = ${auth.orgId}
      returning id
    )
    update organizations set subscription_id = (select id from _seed_sub) where id = ${auth.orgId}`;
  await invalidateOrgEntitlements(auth.orgId);
  return { orgId: auth.orgId, auth };
}

/** A live public competition. `createdAt` is pinned in the past: it is the LEAST recently active, the one the freeze selector takes first. */
async function liveCompetition(orgId: string, label: string, createdAt: string): Promise<string> {
  const s = uniq();
  const [{ id }] = await sql<{ id: string }[]>`
    insert into competitions (org_id, name, slug, status, visibility, ends_on, created_at)
    values (${orgId}, ${`${label} ${s}`}, ${`${label.toLowerCase().replace(/\s+/g, "-")}-${s}`}, 'live', 'public', '2030-12-31', ${createdAt}::timestamptz)
    returning id`;
  return id;
}

async function plainActive(orgId: string, n: number): Promise<void> {
  const s = uniq();
  await sql`
    insert into competitions (org_id, name, slug, status, visibility)
    select ${orgId}, 'Plain ' || g || ' ' || ${s}, ${"plain-" + s + "-"} || g, 'live', 'private' from generate_series(1, ${n}) g`;
}

async function ladderDivision(auth: AuthCtx, competitionId: string, name: string, players: number) {
  const division = await createDivision(auth, competitionId, {
    name,
    slug: `${name.toLowerCase().replace(/\s+/g, "-")}-${uniq()}`,
    sport_key: "generic",
    variant_key: "score",
    config: GENERIC_CONFIG,
  } as never);
  const entrants = await createEntrants(
    auth,
    division.id,
    Array.from({ length: players }, (_, i) => ({ kind: "individual" as const, display_name: `${name} ${i + 1}`, seed: i + 1, members: [] })),
  );
  const [stage] = await createStages(auth, division.id, { seq: 1, kind: "ladder", name: `${name} ladder`, config: { challengeRange: 3 } } as never);
  return { division, stageId: stage!.id, ids: entrants.map((e) => e.id) };
}

const refusal = async (f: () => Promise<unknown>): Promise<{ status?: number; featureKey?: string }> =>
  f().then(() => ({}), (e) => e as { status?: number; featureKey?: string });
const count = async (text: Promise<{ n: number }[]>) => (await text)[0]!.n;
const entrantCount = (divisionId: string) =>
  count(sql<{ n: number }[]>`select count(*)::int as n from entrants where division_id = ${divisionId}`);
const divisionStatus = async (divisionId: string) =>
  (await sql<{ status: string }[]>`select status from divisions where id = ${divisionId}`)[0]!.status;

describe.skipIf(!HAS_DB)("the pass ends in the middle of an event: nothing stops (C4)", () => {
  it("the whole sequence, in order", async () => {
    // --- the plans' own figures
    const communityEntrantCap = await catalogue("community", "entrants.per_division.max");
    const communityFee = await catalogue("community", "registration.fee_bps");
    const passFee = await catalogue("event_pass", "registration.fee_bps");
    const aiGranted = await passRowFigure("ai.credits.monthly");
    const seaznGranted = await passRowFigure("streaming.credits.monthly");
    const SPENT = 4;
    const BOUGHT = 3;
    expect(communityFee, "premise: the two rates differ, or no fee case below can tell them apart").not.toBe(passFee);
    expect(aiGranted, "premise: some of the pass's AI credits are left unspent").toBeGreaterThan(SPENT);
    const A_PLAYERS = 40;
    expect(A_PLAYERS, "premise: A holds more than the community cap").toBeGreaterThan(communityEntrantCap);

    // --- the organisation: one competition under its limit, so that P counting would put it over
    const { orgId, auth } = await communityOrg();
    const limit = await getLimit(orgId, "competitions.max_active");
    expect(limit, "premise: community has a finite active limit").not.toBeNull();
    await plainActive(orgId, (limit as number) - 1);
    const P = await liveCompetition(orgId, "Passed Cup", "2020-01-01T00:00:00Z");
    const L = await liveCompetition(orgId, "Locked Cup", "2020-01-02T00:00:00Z");

    // --- the passes: P's is bought (it grants credits on both ledgers); L's is a row with no grant, so P's credits are the only ones to count
    await buyPass(orgId, P);
    await sql`insert into competition_passes (competition_id, org_id) values (${L}, ${orgId}) on conflict (competition_id) do nothing`;
    await datePass(P, LIVE_FIRST_PLAY);
    await datePass(L, LIVE_FIRST_PLAY);
    await invalidateOrgEntitlements(orgId);

    // --- while the pass runs: the plan's cap on a division's entrants is lifted, and 40 entrants are added to A, one more than the cap to B
    const capWhileLive = await getLimit(orgId, "entrants.per_division.max", P);
    expect(capWhileLive === null || capWhileLive >= A_PLAYERS, "premise: the pass lifts the entrant cap").toBe(true);
    const a = await ladderDivision(auth, P, "Division A", A_PLAYERS);
    const b = await ladderDivision(auth, P, "Division B", communityEntrantCap + 1);
    await startDivision(auth, b.division.id);
    expect(await divisionStatus(b.division.id), "premise: B is started").toBe("active");
    expect(await divisionStatus(a.division.id), "premise: A is not").toBe("setup");

    // --- the fee: the pass's rate on P; L's rate is locked by its first paid entry (what the production writer stores: competitions.fee_bps)
    await sql`update competitions set fee_bps = ${passFee} where id = ${L} and (fee_bps is null or fee_bps = 0)`;
    expect(await effectiveFeeBpsFor(P, orgId), "while the pass runs P pays the pass's rate").toBe(passFee);
    expect(await effectiveFeeBpsFor(L, orgId)).toBe(passFee);

    // --- credits: 4 of the pass's AI credits spent through a paid run; bought credits of both kinds beside the pass's
    const wallet = await walletIdFor(orgId);
    await aiPack(wallet, BOUGHT);
    await seaznPack(orgId, BOUGHT);
    const hold = await reserve(wallet, orgId, SPENT);
    await settle(hold, `run_${uniq()}`);
    expect(await balance(wallet), "AI: the pass's credits less the 4 spent, and the bought ones").toBe(aiGranted - SPENT + BOUGHT);
    expect(await creditBalance(sql, orgId), "Seazn: the pass's credits and the bought ones").toBe(seaznGranted + BOUGHT);

    // --- while the pass runs P is out of the count, and nothing is frozen
    expect(await countActiveCompetitions(orgId), "premise: P and L hold passes, so only the plain ones count").toBe((limit as number) - 1);

    // ======================= THE PASS ENDS =======================
    await datePass(P, endedHoursAgo(ENDED_AGO));
    await datePass(L, endedHoursAgo(ENDED_AGO));
    await invalidateOrgEntitlements(orgId);
    expect(await getLimit(orgId, "entrants.per_division.max", P), "the pass is over: the plan's cap is back").toBe(communityEntrantCap);

    // No freeze while B runs (owner ruling I2): P is out of the count because a division of it is under way; L has no division, so it counts.
    expect(await countActiveCompetitions(orgId), "P stays out while B runs; L now counts").toBe(limit);
    expect([...(await frozenCompetitionIds(orgId))], "nothing is frozen: the organisation is exactly at its limit").toEqual([]);

    // A's 40 stay, and a 41st pre-start add is refused (the plan is asked again before Start); withdrawing one does not give the place back.
    expect(await entrantCount(a.division.id), "A's 40 stay").toBe(A_PLAYERS);
    const extra = (name: string) => [{ kind: "individual" as const, display_name: name, seed: A_PLAYERS + 1, members: [] }];
    expect(await refusal(() => createEntrants(auth, a.division.id, extra("41st"))), "the 41st pre-start add").toMatchObject({
      status: 402,
      featureKey: "entrants.per_division.max",
    });
    expect(await entrantCount(a.division.id), "the refusal wrote nothing").toBe(A_PLAYERS);
    await patchEntrant(auth, a.ids[0]!, { status: "withdrawn" } as never);
    expect(await refusal(() => createEntrants(auth, a.division.id, extra("back in"))), "adding one back after a withdrawal").toMatchObject({
      status: 402,
      featureKey: "entrants.per_division.max",
    });

    // A starts: nothing stops it (a start asks whether the competition is frozen, and it is not).
    await startDivision(auth, a.division.id);
    expect(await divisionStatus(a.division.id), "A started after the pass ended").toBe("active");

    // A late add to B is accepted (a running division is not held to the plan's cap, though B holds more than it), and a challenge on B's ladder
    // goes through (rule 2): the ladder's own reach and order still apply.
    const [late] = await createEntrants(auth, b.division.id, [
      { kind: "individual" as const, display_name: "Late to B", seed: communityEntrantCap + 2, members: [] },
    ]);
    expect(await entrantCount(b.division.id), "the late add landed").toBe(communityEntrantCap + 2);
    const challenge = await issueChallenge(auth, b.stageId, { challenger_id: late!.id, opponent_id: b.ids[communityEntrantCap]! });
    expect(challenge.fixture_id).toBeTruthy();
    // ...and a match can still be scored after the pass ended: nothing under way is stopped.
    const [fx] = await sql<{ id: string; away_entrant_id: string }[]>`
      select id, away_entrant_id from fixtures where id = ${challenge.fixture_id}`;
    await scoreEvent(auth, fx!.id, { expected_seq: 0, type: "core.forfeit", payload: { by: fx!.away_entrant_id, reason: "walkover" } } as never);

    // The fee: the unlocked competition now charges the community rate; the locked one keeps the pass's (Q3).
    expect(await effectiveFeeBpsFor(P, orgId), "P, unlocked").toBe(communityFee);
    expect(await effectiveFeeBpsFor(L, orgId), "L, locked during the pass").toBe(passFee);

    // Credits: the pass's unspent credits are gone for every reader the moment it ended, the bought ones are not, and the next thing that touches
    // each ledger writes the expiry once.
    expect(await balance(wallet), "AI: only the bought credits are left").toBe(BOUGHT);
    expect(await creditBalance(sql, orgId), "Seazn: only the bought credits are left").toBe(BOUGHT);
    expect(await creditBreakdown(sql, orgId)).toEqual({ monthly: 0, pass: 0, pack: BOUGHT, total: BOUGHT });
    for (let i = 0; i < 2; i++) {
      await sql.begin((tx) => lockWallet(tx, wallet));
      await sql.begin((tx) => lockOrg(tx, orgId));
    }
    expect((await aiRows(wallet)).filter((r) => r.source === "expiry").map((r) => r.delta), "AI: the unspent credits expired, once").toEqual([-(aiGranted - SPENT)]);
    expect((await seaznRows(orgId)).filter((r) => r.reason === "expire").map((r) => r.delta), "Seazn: the pass's credits expired, once").toEqual([-seaznGranted]);
    expect(await held("ai", wallet), "AI: the bought pack is untouched").toEqual({ pack: BOUGHT });
    expect(await held("seazn", orgId), "Seazn: the bought pack is untouched").toEqual({ pack: BOUGHT });

    // Still no freeze, with both divisions running.
    expect(await countActiveCompetitions(orgId)).toBe(limit);
    expect([...(await frozenCompetitionIds(orgId))]).toEqual([]);

    // Complete B while A is still running: P stays out of the count.
    const open = await sql<{ id: string; away_entrant_id: string }[]>`
      select id, away_entrant_id from fixtures where stage_id = ${b.stageId} and status = 'scheduled'`;
    for (const f of open) {
      await scoreEvent(auth, f.id, { expected_seq: 0, type: "core.forfeit", payload: { by: f.away_entrant_id, reason: "walkover" } } as never);
    }
    await completeStage(auth, b.stageId);
    expect(await divisionStatus(b.division.id), "premise: B is finished").toBe("completed");
    expect(await divisionStatus(a.division.id), "premise: A is still running").toBe("active");
    expect(await countActiveCompetitions(orgId), "A is a started, unfinished division: P stays out").toBe(limit);
    expect([...(await frozenCompetitionIds(orgId))]).toEqual([]);

    // Complete A as well: nothing is running, so P counts again (the bounded rule of #347) and the organisation is one over its limit. A ladder
    // finishes when every challenge on it is decided, and A has none yet: one is played and forfeited first (the pass is over, and it goes through).
    const aChallenge = await issueChallenge(auth, a.stageId, { challenger_id: a.ids[2]!, opponent_id: a.ids[1]! });
    const [aFixture] = await sql<{ id: string; away_entrant_id: string }[]>`select id, away_entrant_id from fixtures where id = ${aChallenge.fixture_id}`;
    await scoreEvent(auth, aFixture!.id, { expected_seq: 0, type: "core.forfeit", payload: { by: aFixture!.away_entrant_id, reason: "walkover" } } as never);
    await completeStage(auth, a.stageId);
    expect(await divisionStatus(a.division.id), "premise: A is finished").toBe("completed");
    expect(await countActiveCompetitions(orgId), "both finished: P counts again").toBe((limit as number) + 1);
    expect((await frozenCompetitionIds(orgId)).size, "one competition is frozen, as many as the organisation is over (not necessarily P)").toBe(1);
  }, 180_000);
});

describe.skipIf(!HAS_DB)("what excuses a division under way ends 90 days after the pass ended (owner, 2026-12-08)", () => {
  /** A live competition whose pass ended `hoursAgo` hours ago, with one division of the given status (the status is all the count reads). */
  async function endedCompetition(orgId: string, hoursAgo: number, division: "active" | "completed"): Promise<string> {
    const id = await liveCompetition(orgId, "Ended Cup", "2020-01-01T00:00:00Z");
    await sql`insert into competition_passes (competition_id, org_id) values (${id}, ${orgId})`;
    await datePass(id, endedHoursAgo(hoursAgo));
    await sql`
      insert into divisions (competition_id, org_id, name, slug, sport_key, variant_key, config, module_version, status)
      values (${id}, ${orgId}, 'Open', ${"open-" + uniq()}, 'generic', 'score', '{}', '1.0.0', ${division})`;
    return id;
  }

  it("an hour before the bound the unfinished one is out of the count, an hour after it counts; a finished one counts at once", async () => {
    const { orgId } = await communityOrg();
    const cases: { label: string; endedAgo: number; division: "active" | "completed"; counts: boolean }[] = [
      { label: "unfinished, ended an hour short of 90 days ago", endedAgo: HOURS.underWay - 1, division: "active", counts: false },
      { label: "unfinished, ended an hour past 90 days ago", endedAgo: HOURS.underWay + 1, division: "active", counts: true },
      { label: "finished, ended an hour short of 90 days ago", endedAgo: HOURS.underWay - 1, division: "completed", counts: true },
      { label: "finished, ended an hour past 90 days ago", endedAgo: HOURS.underWay + 1, division: "completed", counts: true },
    ];
    const ids: string[] = [];
    for (const c of cases) ids.push(await endedCompetition(orgId, c.endedAgo, c.division));
    await invalidateOrgEntitlements(orgId);
    // Each alone, so the answer for one case is not read off the sum of the others.
    let checked = 0;
    for (const [i, c] of cases.entries()) {
      const before = await countActiveCompetitions(orgId);
      await sql`update competitions set status = 'archived' where id = ${ids[i]!}`;
      const after = await countActiveCompetitions(orgId);
      await sql`update competitions set status = 'live' where id = ${ids[i]!}`;
      expect(before - after, c.label).toBe(c.counts ? 1 : 0);
      checked++;
    }
    expect(checked, "anti-vacuity: every case ran").toBe(cases.length);
    expect(await countActiveCompetitions(orgId), "the four together").toBe(cases.filter((c) => c.counts).length);
  }, 60_000);
});
