// Withdrawing an individual from an AMERICANO (or mexicano) stage.
//
// The defect (driven live on 2026-11-18, americano of 8, round 1 played, Player 1 withdrawn): the cascade reported
// `policy: "none", voided: 0` and four scheduled matches still named the withdrawn player. An americano's fixtures
// name per-round PAIR entrants minted from the individuals (`pairEntrantsFor`, stages/generators.ts), so the cascade's
// "a fixture whose home or away IS the entrant" never matched a person withdrawn from the field.
//
// The rule (controller's PO call 2026-11-18, REPLACED by W7a app PR B Task 8 - RB7-O8, designer's call 314): the leave is recorded by
// round (`americano_presence.left_after_round`), the rounds with no started match are REDRAWN without them (never expunged), their court
// not started in a round they stayed for is a no-show, their court in play is abandoned (game-out), and their PLAYED results stand, so
// the personal points they earned stay on the leaderboard. A match is theirs when either of its pairs holds their person.
//
// Single sport (generic): the americano generator and the cascade read persons and pair entrants, never a sport module.
import { afterAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { sql } from "@/lib/db";
import { HttpError } from "@/lib/errors";
import { invalidateOrgEntitlements } from "@/lib/entitlements";
import { setOrgPlan } from "@/lib/__tests__/_billing-group";
import type { AuthCtx } from "@/server/api-v1/auth";
import { americanoView } from "../americano";
import { createCompetition } from "../competitions";
import { createDivision } from "../divisions";
import { createEntrants, patchEntrant } from "../entrants";
import { startDivision } from "../schedule";
import { scoreEvent } from "../scoring";
import { createStages, generateStageFixtures } from "../stages";
import { withdrawEntrantCascade } from "../withdrawal";
import { GENERIC_CONFIG, seedOrg } from "./_seed";

const HAS_DB = !!process.env.DATABASE_URL;

afterAll(async () => {
  if (!HAS_DB) return;
  const globalForDb = globalThis as { _sql?: { end(): Promise<void> } };
  const client = globalForDb._sql;
  globalForDb._sql = undefined;
  await client?.end();
});

interface Rig {
  auth: AuthCtx;
  divisionId: string;
  stageId: string;
  /** The individual entrants, seed order. */
  ids: string[];
  /** Their persons, same order. */
  persons: string[];
}

async function rig(opts: { mode?: "americano" | "mexicano"; players?: number; rounds?: number; start?: boolean } = {}): Promise<Rig> {
  const players = opts.players ?? 8;
  const { auth } = await seedOrg("pro");
  await setOrgPlan(auth.orgId, "pro");
  await invalidateOrgEntitlements(auth.orgId);
  const comp = await createCompetition(auth, {
    ends_on: "2030-12-31",
    name: "Americano " + randomUUID().slice(0, 6),
    visibility: "private",
    branding: {},
  });
  const division = await createDivision(auth, comp.id, {
    name: "Padel",
    slug: "padel",
    sport_key: "generic",
    variant_key: "score",
    config: GENERIC_CONFIG,
  });
  const persons: string[] = [];
  for (let i = 0; i < players; i++) {
    const [p] = await sql<{ id: string }[]>`
      insert into persons (org_id, full_name, consent) values (${auth.orgId}, ${"Pad " + (i + 1)}, ${sql.json({})}) returning id`;
    persons.push(p!.id);
  }
  const rows = await createEntrants(
    auth,
    division.id,
    persons.map((person_id, i) => ({
      kind: "individual" as const,
      display_name: `Player ${i + 1}`,
      seed: i + 1,
      members: [{ person_id, is_captain: false, roles: [] }],
    })),
  );
  const [stage] = await createStages(auth, division.id, {
    seq: 1,
    kind: "americano" as never,
    name: "Americano",
    config: { mode: opts.mode ?? "americano", courtCount: 2, rounds: opts.rounds ?? 5 },
  });
  await generateStageFixtures(auth, stage!.id);
  if (opts.start ?? true) await startDivision(auth, division.id);
  return { auth, divisionId: division.id, stageId: stage!.id, ids: rows.map((r) => r.id), persons };
}

interface Fx {
  id: string;
  round_no: number;
  status: string;
  /** The persons on both pairs of this match. */
  people: string[];
}

async function fixtures(stageId: string): Promise<Fx[]> {
  return sql<Fx[]>`
    select f.id, f.round_no, f.status,
           array(select em.person_id from entrant_members em
                 where em.entrant_id in (f.home_entrant_id, f.away_entrant_id)) as people
    from fixtures f where f.stage_id = ${stageId} order by f.round_no, f.seq_in_round`;
}

async function play(auth: AuthCtx, fixtureId: string, home: number, away: number): Promise<void> {
  await scoreEvent(auth, fixtureId, { expected_seq: 0, type: "core.start", payload: {} });
  await scoreEvent(auth, fixtureId, { expected_seq: 1, type: "generic.result", payload: { p1Score: home, p2Score: away } });
}

/** Every fixture of round `n` played 24-18 (the home pair wins), so each player has earned points before anyone leaves. */
async function playRound(r: Rig, n: number): Promise<number> {
  const round = (await fixtures(r.stageId)).filter((f) => f.round_no === n);
  for (const f of round) await play(r.auth, f.id, 24, 18);
  return round.length;
}

/** The `core.abandon` rows on a fixture: since Task 8 the cascade writes one on the leaver's court in play (game-out, reason `withdrew`, no
 *  expunge) and, on a mexicano, on her court in a round with no started match (expunged); a redrawn court carries none. */
async function abandonRows(fixtureId: string): Promise<{ reason: unknown; expunge: unknown }[]> {
  const rows = await sql<{ payload: { reason?: unknown; expunge?: unknown } }[]>`
    select payload from score_events where fixture_id = ${fixtureId} and type = 'core.abandon' order by seq`;
  return rows.map((r) => ({ reason: r.payload.reason, expunge: r.payload.expunge }));
}

describe.skipIf(!HAS_DB)("withdrawing an individual from an americano", () => {
  it("RB7-O8 redraws their unstarted rounds without them, expunges nothing, and leaves every played round alone", async () => {
    const r = await rig();
    const played = await playRound(r, 1);
    expect(played, "premise: round 1 has matches and they are decided").toBeGreaterThan(0);
    const before = await fixtures(r.stageId);
    const person = r.persons[0]!;
    // Anti-vacuity: the premise of the 2026-11-18 defect - the player has both a played and several unplayed matches.
    expect(before.some((f) => f.status === "decided" && f.people.includes(person)), "premise: they played round 1").toBe(true);
    expect(before.filter((f) => f.status === "scheduled" && f.people.includes(person)).length, "premise: they have unplayed matches").toBeGreaterThan(1);

    const out = await withdrawEntrantCascade(r.auth, r.ids[0]!);

    expect(out).toMatchObject({ status: "withdrawn", policy: "none", walkovers: 0, voided: 0, skipped_cancelled: 0 });
    const after = await fixtures(r.stageId);
    expect(after.filter((f) => f.round_no === 1), "round 1 stands as played").toEqual(before.filter((f) => f.round_no === 1));
    let later = 0;
    for (const f of after.filter((x) => x.round_no > 1)) {
      expect(f.people, `round ${f.round_no}: the leaver is redrawn out`).not.toContain(person);
      expect([f.status, await abandonRows(f.id)], `round ${f.round_no}: scheduled, never expunged`).toEqual(["scheduled", []]);
      later++;
    }
    expect(later, "seven present fill one court in each of rounds 2-5").toBe(4);
  });

  it("their played results stand: the leaderboard keeps what they earned and nobody else's points move", async () => {
    const r = await rig();
    await playRound(r, 1);
    const view0 = await americanoView(r.auth, r.stageId);
    const pointsOf = (v: typeof view0, name: string) => v.leaderboard.find((l) => l.name === name)?.points;
    const everyone = Object.fromEntries(view0.leaderboard.map((l) => [l.name, l.points]));
    expect(Object.keys(everyone).length, "premise: the leaderboard lists every player who played").toBe(8);

    await withdrawEntrantCascade(r.auth, r.ids[0]!);

    const view1 = await americanoView(r.auth, r.stageId);
    expect(pointsOf(view1, "Pad 1"), "the withdrawn player keeps the points they earned").toBe(everyone["Pad 1"]);
    for (const l of view1.leaderboard) expect(l.points, `${l.name} is unchanged`).toBe(everyone[l.name]);
    expect(view1.leaderboard.length).toBe(view0.leaderboard.length);
  });

  it("RB7-O10 a withdrawn player's played points stand and they are never re-seated", async () => {
    // W7a Task 9: the table is the one standings read; a withdrawn player stays on it with what they earned (by hand: the score their pair
    // typed in round 1) and the mexicano draw never seats them again, however many rounds follow.
    const r = await rig({ mode: "mexicano", rounds: 7 });
    await playRound(r, 1);
    const leaver = r.persons[0]!;
    const r1 = (await fixtures(r.stageId)).filter((f) => f.round_no === 1);
    const theirs = r1.find((f) => f.people.includes(leaver))!;
    const [home] = await sql<{ person_id: string }[]>`
      select em.person_id from entrant_members em join fixtures f on f.home_entrant_id = em.entrant_id
       where f.id = ${theirs.id} and em.person_id = ${leaver}`;
    const earned = home ? 24 : 18;
    await withdrawEntrantCascade(r.auth, r.ids[0]!);
    let rounds = 0;
    for (let round = 2; round <= 4; round++) {
      expect((await generateStageFixtures(r.auth, r.stageId)).created, `round ${round} is drawn`).toBe(1);
      const seated = (await fixtures(r.stageId)).filter((f) => f.round_no === round).flatMap((f) => f.people);
      expect(seated, `round ${round}: the leaver is not seated`).not.toContain(leaver);
      expect(new Set(seated).size, `round ${round}: one court of four`).toBe(4);
      await playRound(r, round);
      rounds++;
    }
    expect(rounds).toBe(3);
    const row = (await americanoView(r.auth, r.stageId)).leaderboard.find((l) => l.person_id === leaver)!;
    expect([row.points, row.games], "their played points stand").toEqual([earned, 1]);
  });

  it("RB7-O8 a second withdrawal redraws again: neither leaver is seated in an unstarted round, nothing is expunged", async () => {
    const r = await rig({ players: 9 });
    await playRound(r, 1);
    const first = await withdrawEntrantCascade(r.auth, r.ids[0]!);
    const second = await withdrawEntrantCascade(r.auth, r.ids[1]!);
    for (const out of [first, second]) expect(out).toMatchObject({ policy: "none", walkovers: 0, voided: 0 });
    const after = await fixtures(r.stageId);
    let later = 0;
    for (const f of after.filter((x) => x.round_no > 1)) {
      expect(f.people.filter((p) => p === r.persons[0] || p === r.persons[1]), `round ${f.round_no}`).toEqual([]);
      expect(await abandonRows(f.id)).toEqual([]);
      later++;
    }
    expect(later, "seven present fill one court in each of rounds 2-5").toBe(4);
  });

  it("RB7-O8 their match already in play is abandoned (game-out, never an expunge) and counted as voided", async () => {
    const r = await rig();
    await playRound(r, 1);
    const live = (await fixtures(r.stageId)).find((f) => f.round_no === 2 && f.people.includes(r.persons[0]!))!;
    await scoreEvent(r.auth, live.id, { expected_seq: 0, type: "core.start", payload: {} });
    expect((await fixtures(r.stageId)).find((f) => f.id === live.id)!.status, "premise: the match is in play").toBe("in_play");

    const out = await withdrawEntrantCascade(r.auth, r.ids[0]!);
    expect(out).toMatchObject({ voided: 1, walkovers: 0 });
    expect((await fixtures(r.stageId)).find((f) => f.id === live.id)!.status).toBe("abandoned");
    expect(await abandonRows(live.id)).toEqual([{ reason: "withdrew", expunge: undefined }]);
  });

  it("withdrawing the same player twice is refused 409 and voids nothing more", async () => {
    const r = await rig();
    await playRound(r, 1);
    await withdrawEntrantCascade(r.auth, r.ids[0]!);
    const snapshot = await fixtures(r.stageId);
    const err = await withdrawEntrantCascade(r.auth, r.ids[0]!).then(
      () => undefined,
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(HttpError);
    expect((err as HttpError).status).toBe(409);
    expect(await fixtures(r.stageId)).toEqual(snapshot);
  });

  it("a player with nothing left to play voids nothing and the policy is none (the empty case)", async () => {
    const r = await rig({ rounds: 1 });
    await playRound(r, 1); // the whole stage is played
    const out = await withdrawEntrantCascade(r.auth, r.ids[0]!);
    expect(out).toMatchObject({ policy: "none", voided: 0, walkovers: 0 });
    expect((await fixtures(r.stageId)).every((f) => f.status === "decided")).toBe(true);
  });

  it("RB7-O8 before Start a drawn americano is redrawn from round 1 without them, nothing settled", async () => {
    const r = await rig({ start: false });
    const out = await withdrawEntrantCascade(r.auth, r.ids[0]!);
    expect(out).toMatchObject({ policy: "none", voided: 0, walkovers: 0 });
    const after = await fixtures(r.stageId);
    expect(after.map((f) => f.round_no), "seven present: one court in each of the five rounds").toEqual([1, 2, 3, 4, 5]);
    for (const f of after) expect([f.status, f.people.includes(r.persons[0]!)]).toEqual(["scheduled", false]);
  });

  it("RB7-O5 a reinstatement re-joins: the rounds with no started match are redrawn with them again", async () => {
    const r = await rig();
    await playRound(r, 1);
    await withdrawEntrantCascade(r.auth, r.ids[0]!);
    await patchEntrant(r.auth, r.ids[0]!, { status: "registered" });
    const [e] = await sql<{ status: string }[]>`select status from entrants where id = ${r.ids[0]!}`;
    expect(e!.status).toBe("registered");
    const after = await fixtures(r.stageId);
    expect(after.filter((f) => f.round_no > 1).length, "eight present again: two courts in each of rounds 2-5").toBe(8);
    expect(after.some((f) => f.round_no > 1 && f.people.includes(r.persons[0]!)), "seated again").toBe(true);
  });

  it("a disqualification settles an americano exactly as a withdrawal does", async () => {
    const r = await rig();
    await playRound(r, 1);
    const out = await patchEntrant(r.auth, r.ids[2]!, { status: "disqualified" });
    expect((out as { cascade?: { voided: number; policy: string } }).cascade).toMatchObject({ policy: "none", voided: 0 });
    expect((await fixtures(r.stageId)).some((f) => f.round_no > 1 && f.people.includes(r.persons[2]!))).toBe(false);
  });

  it("the played rounds of every other player are untouched", async () => {
    const r = await rig();
    await playRound(r, 1);
    const before = await fixtures(r.stageId);
    await withdrawEntrantCascade(r.auth, r.ids[0]!);
    const after = await fixtures(r.stageId);
    const bystander = r.persons[7]!;
    const kept = before.filter((f) => f.round_no === 1 && f.people.includes(bystander));
    expect(kept.length, "premise: the bystander played round 1").toBe(1);
    for (const f of kept) expect(after.find((a) => a.id === f.id)).toEqual(f);
    expect(after.some((f) => f.round_no > 1 && f.people.includes(bystander)), "and plays on in the redrawn rounds").toBe(true);
  });
});

describe.skipIf(!HAS_DB)("withdrawing an individual from a mexicano", () => {
  it("control: with nobody withdrawn, round 2 generates once round 1 is played", async () => {
    const r = await rig({ mode: "mexicano", rounds: 3 });
    for (const f of (await fixtures(r.stageId)).filter((x) => x.round_no === 1)) await play(r.auth, f.id, 24, 18);
    await generateStageFixtures(r.auth, r.stageId);
    expect((await fixtures(r.stageId)).filter((f) => f.round_no === 2).length).toBeGreaterThan(0);
  });

  it("RB7-O8 a round with no started match is drawn again without them, and the next round still pairs the remaining field", async () => {
    // App PR B Task 8 fix round 1 (I2/I3; designer's call 314, RB7-O1, O9): a mexicano round nothing of which has started is drawn again,
    // whole, without the leaver - never expunged, so the three she would have played with are not left with nothing. She leaves after
    // the round before it. differential: before the fix her court was expunged (`core.abandon {expunge: true}`, policy "expunge").
    const r = await rig({ mode: "mexicano", rounds: 3 });
    const round1 = (await fixtures(r.stageId)).filter((f) => f.round_no === 1);
    expect(round1.length, "premise: mexicano generates round 1 only").toBeGreaterThan(0);
    const theirs = round1.find((f) => f.people.includes(r.persons[0]!))!;
    const out = await withdrawEntrantCascade(r.auth, r.ids[0]!);
    expect(out).toMatchObject({ policy: "none", walkovers: 0, voided: 0 });
    expect(await abandonRows(theirs.id), "nothing expunged").toEqual([]);
    const redrawn = (await fixtures(r.stageId)).filter((f) => f.round_no === 1);
    expect(redrawn.some((f) => f.people.includes(r.persons[0]!)), "she is in no row of round 1").toBe(false);
    expect(redrawn.length, "seven present: floor(7/4) courts").toBe(Math.floor(7 / 4));
    const [presence] = await sql<{ left_after_round: number }[]>`
      select left_after_round from americano_presence where stage_id = ${r.stageId} and person_id = ${r.persons[0]!}`;
    expect(presence?.left_after_round, "she left after round 0: round 1 had not started").toBe(0);
    // play round 1
    for (const f of redrawn) await play(r.auth, f.id, 24, 18);

    await generateStageFixtures(r.auth, r.stageId);
    const after = await fixtures(r.stageId);
    const round2 = after.filter((f) => f.round_no === 2);
    // The field for round 2 is the 7 who are still in. A match is 4 players (two pairs of two), so the rule - not the
    // generator - says 7 players fill floor(7/4) = 1 match and 3 sit out.
    const activeCount = (await sql<{ n: number }[]>`
      select count(*)::int as n from entrants where division_id = ${r.divisionId} and kind = 'individual' and status in ('registered','confirmed')`)[0]!.n;
    expect(activeCount, "premise: 7 of the 8 are still in").toBe(7);
    expect(round2.length, "7 players fill floor(7/4) matches").toBe(Math.floor(activeCount / 4));
    const playing = new Set(round2.flatMap((f) => f.people));
    expect(playing.size, "each match seats 4 distinct players").toBe(round2.length * 4);
    expect(playing.has(r.persons[0]!), "the withdrawn player is not paired again").toBe(false);
    expect(activeCount - playing.size, "the byes: everyone still in who is not playing").toBe(3);
  });
});

// The member read that keeps minted `pair` entrants out of the players must not also drop a TEAM entrant: a sport whose
// default entrant kind is `team` (football, hockey...) builds its americano over team entrants with a linked person each,
// and an "individual only" filter turned that into STAGE_NOT_READY (award-abandon-no-draw.test.ts seeds exactly this).
describe.skipIf(!HAS_DB)("an americano over TEAM entrants", () => {
  it("still generates its rounds from the teams' persons, and a minted pair is not counted as a player on the next generate", async () => {
    const { auth } = await seedOrg("pro");
    await setOrgPlan(auth.orgId, "pro");
    await invalidateOrgEntitlements(auth.orgId);
    const comp = await createCompetition(auth, { ends_on: "2030-12-31", name: "Teams " + randomUUID().slice(0, 6), visibility: "private", branding: {} });
    const division = await createDivision(auth, comp.id, { name: "Padel", slug: "padel", sport_key: "generic", variant_key: "score", config: GENERIC_CONFIG });
    const persons: string[] = [];
    for (let i = 0; i < 8; i++) {
      const [p] = await sql<{ id: string }[]>`
        insert into persons (org_id, full_name, consent) values (${auth.orgId}, ${"Tm " + (i + 1)}, ${sql.json({})}) returning id`;
      persons.push(p!.id);
    }
    await createEntrants(
      auth,
      division.id,
      persons.map((person_id, i) => ({ kind: "team" as const, display_name: `Team ${i + 1}`, seed: i + 1, members: [{ person_id, is_captain: false, roles: [] }] })),
    );
    const [stage] = await createStages(auth, division.id, { seq: 1, kind: "americano" as never, name: "Americano", config: { mode: "americano", courtCount: 2, rounds: 3 } });
    const first = await generateStageFixtures(auth, stage!.id);
    expect(first.created, "premise: the teams were read as players (a filter that dropped them is STAGE_NOT_READY)").toBeGreaterThan(0);
    const before = (await fixtures(stage!.id)).length;
    const again = await generateStageFixtures(auth, stage!.id);
    expect(again.created, "a second generate over the same field plans nothing new: the pairs round 1 minted are not players").toBe(0);
    expect((await fixtures(stage!.id)).length).toBe(before);
  });
});
