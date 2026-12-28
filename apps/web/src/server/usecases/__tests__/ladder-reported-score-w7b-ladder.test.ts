// W7b PR 2: a match whose result came from a player's report shows the final score, and beside it only what the organiser entered (owner, 2026-12-28).
//
// Through the real writes over Postgres: 4 challenges 2, the organiser accepts for 2, 4 reports, the organiser confirms. Then the match is read as the
// public page, its poll and the video overlay read it. The three sports are the ones whose events are made up to carry a score (`final-score.ts`):
// football's goals, carrom's boards, cricket's toss.
import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it, vi } from "vitest";
vi.mock("next/cache", () => ({ unstable_cache: (fn: unknown) => fn, revalidateTag: () => {}, revalidatePath: () => {}, updateTag: () => {} }));

import { sql } from "@/lib/db";
import { invalidateOrgEntitlements } from "@/lib/entitlements";
import { setOrgPlan } from "@/lib/__tests__/_billing-group";
import type { FinalScoreInput } from "@/lib/ladder/final-score";
import type { AuthCtx } from "@/server/api-v1/auth";
import { loadOverlayLiveData } from "@/server/overlay/load";
import { getPublicFixture, type PublicFixture } from "@/server/public-site/data";
import type { MatchCentreDocT } from "@/server/public-site/match-centre-schema";
import { createCompetition } from "../competitions";
import { createDivision } from "../divisions";
import { createEntrants } from "../entrants";
import { getFixtureState } from "../fixtures";
import { acceptChallengeAsOrganiser, confirmResultAsOrganiser, reportResult } from "../ladder-selfserve";
import { divisionPlayerStats } from "../player-stats";
import { publicFixture } from "../public";
import { startDivision } from "../schedule";
import { scoreEvent } from "../scoring";
import { createStages, issueChallenge } from "../stages";
import { makeUser, seedOrg } from "./_seed";

const HAS_DB = !!process.env.DATABASE_URL;

afterAll(async () => {
  if (!HAS_DB) return;
  const g = globalThis as { _sql?: { end(): Promise<void> } };
  const c = g._sql;
  g._sql = undefined;
  await c?.end();
});

interface Match {
  auth: AuthCtx;
  divisionId: string;
  stageId: string;
  /** Entrant ids by seed. */
  ids: string[];
  fixtureId: string;
  player: string;
  slugs: [string, string, string];
}

/** An accepted challenge on a running ladder of four, and the account of its challenger. */
async function challenge(sport: string, variant: string): Promise<Match> {
  const { auth } = await seedOrg("pro");
  await setOrgPlan(auth.orgId, "pro");
  await invalidateOrgEntitlements(auth.orgId);
  const comp = await createCompetition(auth, { ends_on: "2030-12-31", name: "Reported " + randomUUID().slice(0, 6), visibility: "public", branding: {} });
  const division = await createDivision(auth, comp.id, { name: "Open", slug: "open", sport_key: sport, variant_key: variant, config: {} });
  const users: string[] = [];
  const entries: Parameters<typeof createEntrants>[2] = [];
  for (let seed = 1; seed <= 4; seed++) {
    users.push((await makeUser(`reported${seed}`)).id);
    const [person] = await sql<{ id: string }[]>`insert into persons (org_id, full_name, user_id) values (${auth.orgId}, ${`Player ${seed}`}, ${users[seed - 1]!}) returning id`;
    const kind = sport === "carrom" ? "individual" : "team";
    entries.push({ kind, display_name: `P${seed}`, seed, members: [{ person_id: person!.id, is_captain: kind === "team" }] } as (typeof entries)[number]);
  }
  const rows = await createEntrants(auth, division.id, entries);
  const [stage] = await createStages(auth, division.id, { seq: 1, kind: "ladder" as never, name: "Club ladder", config: {} });
  await startDivision(auth, division.id);
  const { fixture_id: fixtureId } = await issueChallenge(auth, stage!.id, { challenger_id: rows[3]!.id, opponent_id: rows[1]!.id });
  await acceptChallengeAsOrganiser(auth, stage!.id, fixtureId);
  const [org] = await sql<{ slug: string }[]>`select slug from organizations where id = ${auth.orgId}`;
  return { auth, divisionId: division.id, stageId: stage!.id, ids: rows.map((r) => r.id), fixtureId, player: users[3]!, slugs: [org!.slug, comp.slug, division.slug] };
}

async function reported(sport: string, variant: string, score: FinalScoreInput): Promise<Match> {
  const m = await challenge(sport, variant);
  await reportResult(m.player, m.fixtureId, score);
  await confirmResultAsOrganiser(m.auth, m.stageId, m.fixtureId, score);
  return m;
}

/** The match as the public page is served it, checked to be what the page's poll then brings. */
async function shown(m: Match) {
  const page = (await getPublicFixture(...m.slugs, m.fixtureId))!;
  const poll = (await publicFixture(m.fixtureId)) as PublicFixture & { match_centre: MatchCentreDocT };
  expect(poll.summary, "the poll keeps what the page was served with").toEqual(page.fixture.summary);
  const { tabs, timeline, sets, cricket } = page.matchCentre;
  expect(poll.match_centre).toMatchObject({ tabs, timeline, sets, cricket });
  for (const body of [poll, page.fixture]) expect(body).not.toHaveProperty("reported_span");
  return { summary: page.fixture.summary!, doc: page.matchCentre, overlay: await loadOverlayLiveData(m.fixtureId) };
}

/** The marker, as the organiser's open page reads it. */
const spanOf = async (m: Match) => (await getFixtureState(m.auth, m.fixtureId)).reported_span;
const ledger = (fixtureId: string) => sql<{ id: string; seq: number; type: string; payload: unknown }[]>`
  select id, seq, type, payload from score_events where fixture_id = ${fixtureId} order by seq`;
/** As the console and the pad send an entry: with a key of its own. */
const enters = (m: Match, expected_seq: number, type: string, payload: unknown) =>
  scoreEvent(m.auth, m.fixtureId, { expected_seq, type, payload, idempotency_key: randomUUID() });

const THREE_ONE: FinalScoreInput = { kind: "totals", home: 3, away: 1 };

describe("W7b PR 2: a reported result shows the score alone", () => {
  it.skipIf(!HAS_DB)("football: no goals, no periods; and once the organiser has corrected the match, their own entries alone", async () => {
    const m = await reported("football", "11-a-side", THREE_ONE);

    const { summary, doc, overlay } = await shown(m);
    expect(summary.headline).toBe("3 — 1");
    expect(summary.detail).not.toHaveProperty("periods");
    expect(doc).toMatchObject({ tabs: ["summary", "info"], timeline: [], sets: null, derivedComplete: true });
    expect(overlay.summary!.headline).toBe("3 — 1");
    expect(overlay.summary!.detail).not.toHaveProperty("periods");
    expect(overlay.recent!.filter((e) => e.type.startsWith("football."))).toEqual([]);
    expect(overlay).not.toHaveProperty("scorers");
    expect(overlay.outcome).toMatchObject({ kind: "win" });

    // A note and an award score nothing: they are on the page, alone.
    const events = await ledger(m.fixtureId);
    const reportedSpan = { from: 1, to: events.length, stands: true };
    expect(await spanOf(m)).toEqual(reportedSpan);
    await enters(m, events.length, "core.note", { text: "Played on court 2." });
    const [person] = await sql<{ id: string }[]>`select id from persons where user_id = ${m.player}`;
    await enters(m, events.length + 1, "core.award", { person: person!.id, key: "motm" });
    const { doc: noted } = await shown(m);
    expect(noted.tabs).toEqual(["summary", "timeline", "info"]);
    expect(noted.timeline).toMatchObject([
      { seq: events.length + 2, text: { params: { key: "motm" } } },
      { seq: events.length + 1, text: { params: { text: "Played on court 2." } } },
    ]);
    expect(noted.derivedComplete).toBe(true);

    // The organiser takes back one goal, then the final whistle, so the match is in play again. The goals they did not touch are still nobody's word.
    const seq = { note: events.length + 1, award: events.length + 2, goal: events.length + 5, whistle: events.length + 6 };
    await enters(m, events.length + 2, "core.void", { event_id: events.find((e) => e.type === "football.goal")!.id });
    expect(await spanOf(m)).toEqual(reportedSpan);
    const corrected = await shown(m);
    expect(corrected.summary.headline).toBe("2 — 1");
    expect(corrected.summary.detail).not.toHaveProperty("periods");
    expect(corrected.doc.timeline!.map((line) => line.seq)).toEqual([seq.award, seq.note]);
    expect(corrected.overlay.recent!.filter((e) => e.type.startsWith("football."))).toEqual([]);

    await enters(m, events.length + 3, "core.void", { event_id: events.at(-1)!.id });
    expect(await sql`select status from fixtures where id = ${m.fixtureId}`, "premise: it is open again").toEqual([{ status: "in_play" }]);
    expect(await spanOf(m)).toEqual(reportedSpan);
    // Then they enter one goal of their own and end the match: those two show, and nothing of the report.
    await enters(m, events.length + 4, "football.goal", { by: m.ids[3] });
    await enters(m, events.length + 5, "football.period", { phase: "FT" });
    expect(await spanOf(m)).toEqual(reportedSpan);
    const after = await shown(m);
    expect(after.summary.headline).toBe("3 — 1");
    expect(after.summary.detail).not.toHaveProperty("periods");
    expect(after.doc.timeline!.map((line) => line.seq)).toEqual([seq.whistle, seq.goal, seq.award, seq.note]);
    expect(after.overlay.recent!.filter((e) => e.type.startsWith("football.")).map((e) => e.type).sort()).toEqual(["football.goal", "football.period"]);
    expect(after.overlay.summary!.detail).not.toHaveProperty("periods");
  });

  it.skipIf(!HAS_DB)("football: once the organiser has taken the whole report back and scored the match, all of it is theirs and shows", async () => {
    const m = await reported("football", "11-a-side", { kind: "totals", home: 1, away: 0 });
    const events = await ledger(m.fixtureId);
    for (const [i, e] of [...events].reverse().entries()) await enters(m, events.length + i, "core.void", { event_id: e.id });
    expect(await spanOf(m), "the pad and the console still hide its entries, and no longer call the score reported").toEqual({ from: 1, to: events.length, stands: false });
    const own: [string, object][] = [["core.start", {}], ["football.period", { phase: "HT" }], ["football.goal", { by: m.ids[3] }], ["football.period", { phase: "FT" }]];
    for (const [i, [type, payload]] of own.entries()) await enters(m, 2 * events.length + i, type, payload);

    const { summary, doc, overlay } = await shown(m);
    expect(summary.headline).toBe("1 — 0");
    expect(summary.detail).toHaveProperty("periods");
    expect(overlay.summary!.detail).toHaveProperty("periods");
    expect(doc.timeline!.some((line) => line.seq === 2 * events.length + 3), "the goal").toBe(true);
  });

  it.skipIf(!HAS_DB)("football: the same score entered by the organiser while the report waits is the organiser's", async () => {
    const m = await challenge("football", "11-a-side");
    await reportResult(m.player, m.fixtureId, THREE_ONE);
    const [{ events }] = await sql<{ events: { type: string; payload: unknown }[] }[]>`select reported_result -> 'events' as events from ladder_challenges where fixture_id = ${m.fixtureId}`;
    expect(events.length).toBeGreaterThan(4);
    for (const [i, e] of events.entries()) await enters(m, i, e.type, e.payload);

    expect(await sql`select status from ladder_challenges where fixture_id = ${m.fixtureId}`).toEqual([{ status: "played" }]);
    expect(await spanOf(m)).toBeUndefined();
    expect((await shown(m)).doc.tabs).toContain("timeline");
  });

  it.skipIf(!HAS_DB)("carrom: the games' scores stay, their boards go", async () => {
    const m = await reported("carrom", "icf", { kind: "sets", sets: [{ home: 25, away: 14 }, { home: 25, away: 18 }] });
    const { summary, doc, overlay } = await shown(m);
    expect(summary.headline).toBe("2 — 0");
    for (const s of [summary, overlay.summary!]) {
      expect((s.detail as { games: unknown[] }).games).toMatchObject([
        { score: { home: 25, away: 14 }, boards: [] },
        { score: { home: 25, away: 18 }, boards: [] },
      ]);
    }
    expect(doc).toMatchObject({ tabs: ["summary", "info"], timeline: [] });
    expect(overlay.recent!.filter((e) => e.type.startsWith("carrom."))).toEqual([]);
  });

  it.skipIf(!HAS_DB)("carrom: a reported match counts as played and won in the players' statistics, its boards do not; the organiser's boards do", async () => {
    const m = await reported("carrom", "icf", { kind: "sets", sets: [{ home: 25, away: 14 }, { home: 25, away: 18 }] });
    // Another match of the ladder, which the organiser scores: 3 beats 1 by six boards of nine coins, three to a game.
    const { fixture_id: fixtureId } = await issueChallenge(m.auth, m.stageId, { challenger_id: m.ids[2]!, opponent_id: m.ids[0]! });
    const own = { ...m, fixtureId };
    await enters(own, 0, "core.start", {});
    for (let board = 1; board <= 6; board++) await enters(own, board, "carrom.board.summary", { winner: m.ids[2], opponentCoinsLeft: 9 });

    const stats = async () => Object.fromEntries((await divisionPlayerStats(m.auth, m.divisionId, {})).rows.map((r) => [r.full_name, r.stats]));
    const known = {
      "Player 1": { matches: 1, wins: 0 },
      "Player 2": { matches: 1, wins: 0 },
      "Player 3": { matches: 1, wins: 1, boards_won: 6 },
      "Player 4": { matches: 1, wins: 1 },
    };
    expect(await stats()).toEqual(known);

    // The organiser takes the last board back and enters what they saw: the one board anybody knows of counts, the others still do not.
    const boards = await ledger(m.fixtureId);
    await enters(m, boards.length, "core.void", { event_id: boards.at(-1)!.id });
    await enters(m, boards.length + 1, "carrom.board.summary", { winner: m.ids[3], opponentCoinsLeft: 9 });
    expect(await stats()).toEqual({ ...known, "Player 4": { matches: 1, wins: 1, boards_won: 1 } });
  });

  it.skipIf(!HAS_DB)("cricket: the innings stay with their sides, and no toss is told", async () => {
    // The defender batted first, which only a toss can say.
    const m = await reported("cricket", "t20", { kind: "innings", battedFirst: "away", innings: [{ runs: 150, wickets: 7, balls: 120 }, { runs: 151, wickets: 4, balls: 112 }] });
    expect((await ledger(m.fixtureId)).map((e) => e.type)).toContain("cricket.toss");
    const { summary, doc, overlay } = await shown(m);
    expect(summary.headline).toBe("151/4 (18.4) — 150/7 (20)");
    expect(doc.cricket).toMatchObject({ toss: null });
    expect(doc.info.rows.map((r) => r.label.key)).not.toContain("matchCentre.info.toss");
    expect(overlay).not.toHaveProperty("cricketToss");
  });

  it.skipIf(!HAS_DB)("cricket: a report made after the organiser took the innings back stands on no toss of the first one, and none is told", async () => {
    const innings = (runs: number, wickets: number, balls: number) => ({ runs, wickets, balls });
    // The first report made a toss up, because the defender batted first. The second has either side bat first.
    const cases: [FinalScoreInput, string][] = [
      [{ kind: "innings", battedFirst: "home", innings: [innings(180, 5, 120), innings(170, 9, 120)] }, "180/5 (20) — 170/9 (20)"],
      [{ kind: "innings", battedFirst: "away", innings: [innings(160, 7, 120), innings(161, 4, 112)] }, "161/4 (18.4) — 160/7 (20)"],
    ];
    let checked = 0;
    for (const [score, headline] of cases) {
      const m = await reported("cricket", "t20", { kind: "innings", battedFirst: "away", innings: [innings(150, 7, 120), innings(151, 4, 112)] });
      const events = await ledger(m.fixtureId);
      const listed = events.filter((e) => e.type !== "cricket.toss");
      expect(listed.length, "premise: the console lists all but the toss").toBe(events.length - 1);
      for (const [i, e] of listed.reverse().entries()) await enters(m, events.length + i, "core.void", { event_id: e.id });

      await reportResult(m.player, m.fixtureId, score);
      const tossOf = async () => (await shown(m)).doc.info.rows.map((r) => r.label.key).filter((key) => key === "matchCentre.info.toss");
      expect(await tossOf(), `${headline}: while it waits`).toEqual([]);
      await confirmResultAsOrganiser(m.auth, m.stageId, m.fixtureId, score);
      expect((await shown(m)).summary.headline).toBe(headline);
      expect(await tossOf(), headline).toEqual([]);
      checked++;
    }
    expect(checked).toBe(2);
  });
});
