// The channel's champion (`server/tv/channel/crown.ts`): the one champion rule's reading (`divisionTitleRead`), named. This
// file holds no title rule of its own to test against; every expected name is read off the stored final (its outcome, or its
// two seats for a joint ruling) or the stored table's rank 1. Real writes through the usecases for the database half.
import { afterAll, describe, expect, it, vi } from "vitest";

vi.mock("next/cache", () => ({
  unstable_cache: (fn: (...args: unknown[]) => unknown) => fn,
  revalidateTag: vi.fn(),
  revalidatePath: vi.fn(),
}));
vi.mock("@/lib/posthog-server", () => ({ captureServer: vi.fn(async () => undefined) }));

import { sql } from "@/lib/db";
import { buildTemplateStages } from "@/lib/format-templates";
import { seedBracket, type SeededBracket } from "@/server/engine-db/__tests__/helpers/seed-bracket";
import { playBadminton, post, rowsOf } from "@/server/engine-db/__tests__/helpers/w2b-rig";
import { getPublicDivision } from "@/server/public-site/data";
import { declareJointWinners } from "@/server/usecases/joint-winners";
import { completeStage, confirmSeedProposal, createStages, generateStageFixtures, getSeedProposal } from "@/server/usecases/stages";
import { withdrawEntrantCascade } from "@/server/usecases/withdrawal";
import { truthRig } from "@/server/usecases/__tests__/_americano-truth-rig";
import { finishTimesOf, organiserDeck, publicDeck } from "@/server/tv/channel/deck";
import { divisionCrown } from "@/server/tv/channel/crown";

const HAS_DB = !!process.env.DATABASE_URL;

afterAll(async () => {
  if (!HAS_DB) return;
  const g = globalThis as { _sql?: { end(): Promise<void> } };
  const c = g._sql;
  g._sql = undefined;
  await c?.end();
});

describe("the crown names what the champion rule read", () => {
  const ko = [{ id: "s1", seq: 1, kind: "knockout", status: "active" }];
  const final = (extra: Record<string, unknown>) => [
    { id: "f", stage_id: "s1", round_no: 1, status: "decided", is_final: true, outcome: null, home_entrant_id: "a", away_entrant_id: "b", ...extra },
  ];
  const names: Record<string, string> = { a: "Ada", b: "Bo" };
  const nameOf = (id: string) => names[id];

  it("nothing to crown: no stages, no final result", () => {
    expect(divisionCrown([], [], [], [], nameOf)).toBeNull();
    expect(divisionCrown(ko, final({ status: "scheduled" }), [], [], nameOf)).toBeNull();
  });

  it("champion, joint and vacant", () => {
    expect(divisionCrown(ko, final({ outcome: { winner: "b" } }), [], [], nameOf)).toEqual({ kind: "champion", name: "Bo" });
    expect(divisionCrown(ko, final({ joint_winners_at: "2030-01-01T00:00:00Z" }), [], [], nameOf)).toEqual({ kind: "joint", names: ["Ada", "Bo"] });
    expect(divisionCrown(ko, final({ status: "forfeited", outcome: { kind: "double_walkover" } }), [], [], nameOf)).toBeNull();
  });

  it("a winner nobody can name is no crown, never a blank one", () => {
    expect(divisionCrown(ko, final({ outcome: { winner: "zz" } }), [], [], nameOf)).toBeNull();
    expect(divisionCrown(ko, final({ joint_winners_at: "2030-01-01T00:00:00Z" }), [], [], (id) => (id === "a" ? "Ada" : undefined))).toBeNull();
  });
});

describe.skipIf(!HAS_DB)("the crown through the real writes, organiser and public alike", () => {
  /** Both decks' crowns for a seeded division whose competition is opened to the public. */
  async function crowns(orgId: string, divisionId: string) {
    await sql`update competitions set visibility = 'public' where id = (select competition_id from divisions where id = ${divisionId})`;
    const [d] = await sql<{ id: string; name: string; sport_key: string; status: string; org: string; comp: string; div: string }[]>`
      select d.id, d.name, d.sport_key, d.status, o.slug as org, c.slug as comp, d.slug as div
        from divisions d join competitions c on c.id = d.competition_id join organizations o on o.id = c.org_id
       where d.id = ${divisionId}`;
    const organiser = await organiserDeck({ orgId }, d!, { timeZone: "UTC" });
    const data = await getPublicDivision(d!.org, d!.comp, d!.div);
    if (!data) throw new Error("rig: the public read answers nothing");
    const open = await publicDeck(data, { locale: "en", finishedAt: await finishTimesOf(data.fixtures.map((f) => f.id)) });
    return [organiser.crown, open.crown] as const;
  }

  const entrantName = async (id: string) => (await sql<{ n: string }[]>`select display_name as n from entrants where id = ${id}`)[0]!.n;

  /** A four-entrant knockout: the stored final, read after the semi-finals seat it. */
  async function finalOf(s: SeededBracket) {
    const [f] = (await rowsOf(s.stageId)).filter((r) => r.winner_to_fixture === null && r.loser_to_fixture === null).sort((a, b) => b.round_no - a.round_no);
    if (!f) throw new Error("rig: no final");
    return f;
  }

  async function playFootball(s: SeededBracket, id: string): Promise<void> {
    const [f] = await sql<{ home_entrant_id: string }[]>`select home_entrant_id from fixtures where id = ${id}`;
    await post(s.auth, id, "core.start");
    await post(s.auth, id, "football.goal", { by: f!.home_entrant_id });
    await post(s.auth, id, "football.period", { phase: "HT" });
    await post(s.auth, id, "football.period", { phase: "FT" });
  }

  it.each([
    { sport: "badminton", variant: "bwf" },
    { sport: "football", variant: "11-a-side" },
  ])("$sport knockout: none while unfinished, the champion once the final is decided, none again after the final is voided", async ({ sport, variant }) => {
    const s = await seedBracket({ sport, variant, stageKind: "knockout", entrants: 4 });
    const play = async (id: string) => {
      if (sport === "badminton") await playBadminton(s.auth, id, true);
      else await playFootball(s, id);
    };
    expect(await crowns(s.auth.orgId, s.divisionId), "drawn, unplayed").toEqual([null, null]);
    for (const id of s.fixtureIds) await play(id);
    expect(await crowns(s.auth.orgId, s.divisionId), "semi-finals played").toEqual([null, null]);
    const final = await finalOf(s);
    await play(final.id);
    const [stored] = await sql<{ winner: string }[]>`select outcome->>'winner' as winner from fixtures where id = ${final.id}`;
    const champion = { kind: "champion", name: await entrantName(stored!.winner) };
    expect(await crowns(s.auth.orgId, s.divisionId), "decided").toEqual([champion, champion]);

    const live = await sql<{ id: string }[]>`
      select e.id from score_events e
       where e.fixture_id = ${final.id} and e.type <> 'core.void'
         and not exists (select 1 from score_events v where v.fixture_id = e.fixture_id and v.voids_event_id = e.id)
       order by e.seq desc`;
    expect(live.length, "rig: the final holds events to take back").toBeGreaterThan(0);
    for (const e of live) await post(s.auth, final.id, "core.void", { event_id: e.id });
    expect(await crowns(s.auth.orgId, s.divisionId), "voided").toEqual([null, null]);
  }, 180_000);

  it("joint winners name both finalists; a vacant title names nobody", async () => {
    const joint = await seedBracket({ sport: "badminton", variant: "bwf", stageKind: "knockout", entrants: 4 });
    for (const id of joint.fixtureIds) await playBadminton(joint.auth, id, true);
    const jf = await finalOf(joint);
    await declareJointWinners(joint.auth, jf.id);
    const both = { kind: "joint", names: [await entrantName(jf.home_entrant_id!), await entrantName(jf.away_entrant_id!)] };
    expect(await crowns(joint.auth.orgId, joint.divisionId)).toEqual([both, both]);

    const vacant = await seedBracket({ sport: "badminton", variant: "bwf", stageKind: "knockout", entrants: 4 });
    for (const id of vacant.fixtureIds) await playBadminton(vacant.auth, id, true);
    const vf = await finalOf(vacant);
    // Both finalists leave: the departure double walkover, the one door a final takes it through (X-CH-3).
    await withdrawEntrantCascade(vacant.auth, vf.home_entrant_id!, {});
    await withdrawEntrantCascade(vacant.auth, vf.away_entrant_id!, {});
    expect((await sql<{ k: string }[]>`select outcome->>'kind' as k from fixtures where id = ${vf.id}`)[0]!.k, "premise").toBe("double_walkover");
    expect(await crowns(vacant.auth.orgId, vacant.divisionId)).toEqual([null, null]);
  }, 180_000);

  it("a groups-only division of two pools has none; a league played out names its table's first", async () => {
    const groups = await seedBracket({ sport: "badminton", variant: "bwf", stageKind: "group", entrants: 6, stageConfig: { pools: { count: 2 } } });
    for (const id of groups.fixtureIds) await playBadminton(groups.auth, id, true);
    expect((await sql`select id from pools where stage_id = ${groups.stageId}`).length, "premise: two pools").toBe(2);
    expect(await crowns(groups.auth.orgId, groups.divisionId)).toEqual([null, null]);

    const league = await seedBracket({ sport: "badminton", variant: "bwf", stageKind: "league", entrants: 4 });
    for (const [i, id] of league.fixtureIds.entries()) {
      expect((await crowns(league.auth.orgId, league.divisionId))[0], `after ${i} of ${league.fixtureIds.length}`).toBeNull();
      await playBadminton(league.auth, id, true);
    }
    const [snap] = await sql<{ rows: { entrantId: string; rank: number }[] }[]>`select rows from standings_snapshots where stage_id = ${league.stageId}`;
    const first = { kind: "champion", name: await entrantName(snap!.rows.find((r) => r.rank === 1)!.entrantId) };
    expect(await crowns(league.auth.orgId, league.divisionId)).toEqual([first, first]);
  }, 300_000);

  // The champion scene is a new place a player's name reaches a wall: it must be the masked one.
  it("a youth division's champion is never named in full", async () => {
    const s = await seedBracket({ sport: "badminton", variant: "bwf", stageKind: "knockout", entrants: 4 });
    await sql`
      with n as (select id, row_number() over (order by id) as i from entrants where division_id = ${s.divisionId})
      update entrants e set display_name = (array['Ada','Bea','Cal','Dot'])[n.i::int] || ' Longsurname' from n where e.id = n.id`;
    expect((await sql`select id from entrants where division_id = ${s.divisionId} and kind = 'team'`).length, "premise: people, not teams").toBe(0);
    await sql`update divisions set youth = true where id = ${s.divisionId}`;
    for (const id of s.fixtureIds) await playBadminton(s.auth, id, true);
    const final = await finalOf(s);
    await playBadminton(s.auth, final.id, true);
    const [stored] = await sql<{ n: string }[]>`
      select e.display_name as n from fixtures f join entrants e on e.id = (f.outcome->>'winner')::uuid where f.id = ${final.id}`;
    const first = stored!.n.split(" ")[0]!;
    const named = await crowns(s.auth.orgId, s.divisionId);
    expect(named.length, "decks checked").toBe(2);
    for (const crown of named) {
      expect(crown?.kind).toBe("champion");
      const name = crown?.kind === "champion" ? crown.name : "";
      expect(name.startsWith(first), name).toBe(true);
      expect(name).not.toContain("Longsurname");
    }
  }, 240_000);

  // The plate is the later stage by `seq`: only the stored progression says it is a consolation.
  it("a knockout with a plate crowns the main draw's winner, never the plate's", async () => {
    const s = await seedBracket({ sport: "badminton", variant: "bwf", stageKind: "knockout", entrants: 4 });
    const draft = buildTemplateStages("ko_plate", { qualified: 2, poolCount: 2, swissRounds: 3, legs: 1 })[1]!;
    const [plate] = await createStages(s.auth, s.divisionId, { seq: 2, kind: "knockout", name: draft.name, config: draft.config, progression: draft.progression } as never);
    await generateStageFixtures(s.auth, plate!.id);
    for (const id of s.fixtureIds) await playBadminton(s.auth, id, true);
    const final = await finalOf(s);
    await playBadminton(s.auth, final.id, true);
    await completeStage(s.auth, s.stageId);
    const proposal = await getSeedProposal(s.auth, plate!.id);
    expect(proposal?.status, "premise: the completed main draw proposes the plate's field").toBe("draft");
    await confirmSeedProposal(s.auth, plate!.id, { proposalId: proposal!.id });
    // The plate's match, seated by the main draw's first-match losers; the AWAY side wins it, so the two winners differ.
    const [consolation] = await sql<{ id: string; home_entrant_id: string | null; away_entrant_id: string | null }[]>`
      select id, home_entrant_id, away_entrant_id from fixtures where stage_id = ${plate!.id}`;
    expect([consolation?.home_entrant_id, consolation?.away_entrant_id].filter(Boolean).length, "premise: the plate is seated").toBe(2);
    await playBadminton(s.auth, consolation!.id, false);
    const winnerOf = async (id: string) => (await sql<{ w: string }[]>`select outcome->>'winner' as w from fixtures where id = ${id}`)[0]!.w;
    const [main, other] = [await winnerOf(final.id), await winnerOf(consolation!.id)];
    expect(main, "premise: two different winners").not.toBe(other);
    const champion = { kind: "champion", name: await entrantName(main) };
    expect(await crowns(s.auth.orgId, s.divisionId)).toEqual([champion, champion]);
  }, 240_000);

  // An americano has a table but no table SLIDE: the organiser's crown must read its stored table all the same.
  it("a finished americano: the two sharing first are the joint winners on both decks", async () => {
    const r = await truthRig({ players: 4, rounds: 1 });
    const [match] = await sql<{ id: string }[]>`select id from fixtures where division_id = ${r.divisionId}`;
    await post(r.auth, match!.id, "core.start");
    await post(r.auth, match!.id, "generic.result", { p1Score: 21, p2Score: 10 });
    expect(await crowns(r.auth.orgId, r.divisionId), "not flagged complete yet").toEqual([null, null]);
    await completeStage(r.auth, r.stageId);
    const [snap] = await sql<{ rows: { entrantId: string; rank: number }[] }[]>`select rows from standings_snapshots where stage_id = ${r.stageId}`;
    const firsts = snap!.rows.filter((x) => x.rank === 1);
    expect(firsts.length, "premise: the winning pair shares first").toBe(2);
    const [organiser, open] = await crowns(r.auth.orgId, r.divisionId);
    expect(organiser?.kind).toBe("joint");
    // The public side masks nobody here, so the two decks name the same pair (full names: no youth rule, no opt-out).
    const both = { kind: "joint", names: [await entrantName(firsts[0]!.entrantId), await entrantName(firsts[1]!.entrantId)] };
    expect([organiser, open]).toEqual([both, both]);
  }, 180_000);
});
