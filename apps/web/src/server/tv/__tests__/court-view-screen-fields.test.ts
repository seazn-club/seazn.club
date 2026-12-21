// Hall TV court screens, plan Task 6b: what the court view carries for the three things the board could not draw. The badminton pill's
// "Game 1 21-17" (`levels.closed`), the up-next screen's time (`nextAt` + `timeZone`, never a countdown) and the day-over table
// (`standings`). Moved out of court-view.test.ts (which was past the 1500-line threshold) with its shared rig in `_court-view-rig.ts`.
//
// Real Postgres required (skipped without DATABASE_URL; CI runs them).
import { describe, expect, it, vi } from "vitest";
import { sql } from "@/lib/db";
import { scoreLevels } from "@/lib/score/levels";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { buildTvFrame } from "@/components/tv/core/build-tv-frame";
import { BADMINTON_DESIGN } from "@/components/tv/designs/badminton/badminton-design";
import { keyLabels, partOf, partsOf, textOf } from "@/components/tv/designs/__tests__/_frame";
import { systemAuth } from "@/lib/quick-match-auth";
import { appendEvent } from "@/server/engine-db/append-event";
import { post } from "@/server/engine-db/__tests__/helpers/w2b-rig";
import { goldenCorpora } from "@seazn/engine/testkit";
import { DEPARTED_STATUS_KEYS } from "@/lib/departed-status-keys";
import { createDivision } from "@/server/usecases/divisions";
import { createEntrants } from "@/server/usecases/entrants";
import { startDivision } from "@/server/usecases/schedule";
import { completeStage, createStages, generateStageFixtures } from "@/server/usecases/stages";
import { tvStandingsOf } from "@/server/tv/standings";
import { ORG_TZ, at, between, iso, place, setStatus, type Day } from "@/server/usecases/__tests__/_match-day-seed";
import { createQuickMatchTvLink, revokeTvLink, type TvLink } from "../links";
import { getCourtView, getWallView, type CourtView } from "../court-view";
import { BWF, badmintonFixtures, engineSays, record, voidOf, type GoldenEvent } from "./_serve-rig";
import { HAS_DB, courtLink, finish, makeQuickMatch, pairsOf, publish, rename, SIDES, seedCompetition, seedDay, start, registerCourtViewRig, setZone, wallLink, wholeCellOf } from "./_court-view-rig";

// The warnings the court view logged (the standings read's soft failure is the one these tests read), and a seam that makes the
// standings read fail on demand and counts its calls. Off by default: every other test reads the real table.
const logged = vi.hoisted(() => ({ warn: [] as unknown[][] }));
const standingsSeam = vi.hoisted(() => ({ fail: false, calls: 0 }));
vi.mock("@/server/logger", () => {
  const quiet: Record<string, unknown> = {
    info: () => undefined,
    warn: (...args: unknown[]) => {
      logged.warn.push(args);
    },
    error: () => undefined,
    debug: () => undefined,
    trace: () => undefined,
    fatal: () => undefined,
  };
  quiet.child = () => quiet;
  return { log: quiet };
});
vi.mock("@/server/tv/standings", async (orig) => {
  const real = await orig<typeof import("@/server/tv/standings")>();
  return {
    ...real,
    tvStandingsOf: async (...args: Parameters<typeof real.tvStandingsOf>) => {
      standingsSeam.calls++;
      if (standingsSeam.fail) throw new Error("the standings read failed (test seam)");
      return real.tvStandingsOf(...args);
    },
  };
});
vi.mock("@/lib/posthog-server", async (orig) => ({ ...(await orig<typeof import("@/lib/posthog-server")>()), captureServer: vi.fn() }));
registerCourtViewRig();

// ══ hall TV Task 6b: the completed games, the time up next, the table ═════════════════════════════════════════════════════
// Three things the board could not draw: the badminton pill's "Game 1 21–17" (the completed games), the up-next screen's time
// (never a countdown), and the standings state's table. Expected values come from the engine's own fold, the zones' own rules
// and the division's declared points (3/1/0), never from the module.

describe.skipIf(!HAS_DB)("getCourtView: the completed games (levels.closed, 6b)", () => {
  const START: GoldenEvent = BWF.events[0]!;
  const game = (home: number, away: number): GoldenEvent => ({ type: "badminton.game.summary", payload: { home, away } });
  const rally = (wonBy: "H" | "A"): GoldenEvent => ({ type: "badminton.rally", payload: { wonBy } });
  /** The engine's own set table for a ledger, read raw (not through `closedGames`): the completed games, in order. */
  const engineClosed = (events: readonly GoldenEvent[]) =>
    ((engineSays(events).summary.detail as { sets?: { home: number; away: number; closed: boolean }[] } | undefined)?.sets ?? [])
      .filter((s) => s.closed)
      .map((s) => ({ home: s.home, away: s.away }));
  const closedOf = (view: CourtView) => (view.match!.levels === null ? [] : view.match!.levels.closed);

  it("a three-game match read after EVERY event of its ledger: the completed games grow 0, 1, 2 as the engine closes them, and a voided game goes back out", async () => {
    const day = await seedDay();
    const [fx] = await badmintonFixtures(day.auth, day.comp.id, day.courts.c1);
    await place(day, fx!.id, 0, day.courts.c1);
    const link = await courtLink(day, day.courts.c1);
    // Game 1 21-17 to home, game 2 19-21 to away, then game 3 in play (home leads 2-1); then game 2's summary is taken back.
    const events: GoldenEvent[] = [START, game(21, 17), game(19, 21), rally("H"), rally("H"), rally("A"), voidOf(2)];
    const lengths: number[] = [];
    let reads = 0;
    for (let k = 0; k < events.length; k++) {
      await record(day.orgId, fx!, events.slice(0, k + 1), k);
      const view = await getCourtView(link.code, at(5));
      expect(view.state, `after event ${k}`).toBe("live");
      const expected = engineClosed(events.slice(0, k + 1));
      expect(closedOf(view), `after event ${k}`).toEqual(expected);
      lengths.push(expected.length);
      reads++;
    }
    expect(reads).toBe(events.length);
    // The games the test entered, as typed (the engine's reading is the oracle above; these are the scores the scorer wrote).
    expect(engineClosed(events.slice(0, 3))).toEqual([{ home: 21, away: 17 }, { home: 19, away: 21 }]);
    expect(new Set(lengths), "none, one and two completed games all occur in the walk").toEqual(new Set([0, 1, 2]));
    expect(lengths.at(-1), "the voided game is no longer completed").toBe(1);
  });

  it("the first game still open: no completed game, an empty list (never absent), and the levels keep their other three fields", async () => {
    const day = await seedDay();
    const [fx] = await badmintonFixtures(day.auth, day.comp.id, day.courts.c1);
    await place(day, fx!.id, 0, day.courts.c1);
    const events = [START, rally("H"), rally("A"), rally("H")];
    await record(day.orgId, fx!, events);
    const view = await getCourtView((await courtLink(day, day.courts.c1)).code, at(5));
    const engine = scoreLevels(engineSays(events).summary);
    expect(engine, "premise: the engine reads an open game").not.toBeNull();
    expect(view.match!.levels).toEqual({ ...engine!, closed: [] });
    expect(Object.keys(view.match!.levels!).sort()).toEqual(["closed", "live", "mid", "won"]);
    expect(view.match!.levels!.live, "premise: a game is open").not.toBeNull();
  });

  it("a sport with no set table has no levels at all, so no completed games (generic)", async () => {
    const day = await seedDay();
    const { p1, p2 } = pairsOf(day);
    const g = between(day.comp, p1, p2);
    await place(day, g.id, 0, day.courts.c1);
    await appendEvent(day.orgId, g.id, 0, { type: "core.start", payload: {} });
    await appendEvent(day.orgId, g.id, 1, { type: "generic.score", payload: { by: g.home, points: 2 } });
    const view = await getCourtView((await courtLink(day, day.courts.c1)).code, at(5));
    expect(view.state).toBe("live");
    expect(view.match!.levels).toBeNull();
  });

  it("a retired match and a walkover: while it is in play the games played are listed; once the forfeit decides it the screen holds no match (no history of a finished one)", async () => {
    const corpus = goldenCorpora().map(({ corpus }) => corpus as { key: string; streams: { events: GoldenEvent[] }[] }).find((c) => c.key === "badminton")!;
    const forfeitOf = (e: GoldenEvent | undefined) => (e?.type === "core.forfeit" ? (e.payload as { by: string; reason: string }) : null);
    const retired = corpus.streams.find((st) => st.events.filter((e) => e.type === "badminton.game.summary").length === 2 && forfeitOf(st.events.at(-1))?.reason === "retired")!.events;
    const walkover = corpus.streams.find((st) => st.events.length === 2 && forfeitOf(st.events.at(-1))?.reason === "walkover" && forfeitOf(st.events.at(-1))?.by === "A")!.events;
    expect(retired, "premise: the corpus has a retirement after two games").toBeDefined();
    expect(walkover, "premise: the corpus has a walkover").toBeDefined();
    const day = await seedDay();
    const [fRet, fWalk] = await badmintonFixtures(day.auth, day.comp.id, day.courts.c1);
    await place(day, fRet!.id, 0, day.courts.c1);
    await place(day, fWalk!.id, 0, day.courts.c2);
    const retiredLink = await courtLink(day, day.courts.c1);
    const walkLink = await courtLink(day, day.courts.c2);

    await record(day.orgId, fRet!, retired.slice(0, -1));
    const playing = await getCourtView(retiredLink.code, at(5));
    expect(playing.state).toBe("live");
    expect(closedOf(playing)).toEqual(engineClosed(retired.slice(0, -1)));
    expect(closedOf(playing).length, "premise: two games were played").toBe(2);
    await record(day.orgId, fRet!, retired, retired.length - 1);
    const [{ status }] = await sql<{ status: string }[]>`select status from fixtures where id = ${fRet!.id}`;
    expect(status, "premise: the forfeit decided it").not.toBe("in_play");
    const after = await getCourtView(retiredLink.code, at(5));
    expect(after.state).toBe("standings");
    expect(after.match).toBeNull();

    // A walkover: started, then forfeited before a point. In play it has no set table (so no levels); decided it is off the screen.
    await record(day.orgId, fWalk!, walkover.slice(0, 1));
    const walking = await getCourtView(walkLink.code, at(5));
    expect(walking.state).toBe("live");
    expect(walking.match!.levels).toBeNull();
    await record(day.orgId, fWalk!, walkover, 1);
    expect((await getCourtView(walkLink.code, at(5))).state).toBe("standings");
  });
});

describe.skipIf(!HAS_DB)("getCourtView: nextAt, the time of the match up next (6b)", () => {
  it("up next carries the time of the next match planned TODAY and the zone to read it in; a match for another local day carries neither (the day gate), and the answer follows the day call by call", async () => {
    const day = await seedDay();
    const { p1, p2, p3, p4 } = pairsOf(day);
    const early = between(day.comp, p1, p2);
    const late = between(day.comp, p3, p4);
    const tomorrow = between(day.comp, p1, p3);
    await place(day, late.id, 40, day.courts.c1);
    await place(day, early.id, 20, day.courts.c1);
    await place(day, tomorrow.id, 24 * 60, day.courts.c1);
    const link = await courtLink(day, day.courts.c1);

    const first = await getCourtView(link.code, at(0));
    expect(first.state).toBe("upnext");
    expect(first.match!.fixtureId, "the earliest today").toBe(early.id);
    expect(first.nextAt, "an absolute instant").toBe(iso(20));
    expect(first.timeZone, "the organisation's zone (the seed's)").toBe(ORG_TZ);
    expect(await getCourtView(link.code, at(0)), "a second read is the same answer").toEqual(first);

    await start(day, early.id, 21);
    const live = await getCourtView(link.code, at(22));
    expect([live.state, live.nextAt, live.timeZone], "the match in play carries no time").toEqual(["live", null, null]);

    await finish(early.id);
    const next = await getCourtView(link.code, at(30));
    expect(next.match!.fixtureId).toBe(late.id);
    expect([next.nextAt, next.timeZone]).toEqual([iso(40), ORG_TZ]);

    await finish(late.id);
    const over = await getCourtView(link.code, at(50));
    expect(over.state, "only tomorrow's match is left: the gate hides it").toBe("standings");
    expect([over.match, over.nextAt, over.timeZone], "and its time is not offered either").toEqual([null, null, null]);

    // The positive pair: the same match planned for today is offered, with its time.
    await place(day, tomorrow.id, 60, day.courts.c1);
    const today = await getCourtView(link.code, at(50));
    expect(today.match!.fixtureId).toBe(tomorrow.id);
    expect([today.nextAt, today.timeZone]).toEqual([iso(60), ORG_TZ]);
  });

  it("the zone is the organisation's and the gate reads the same one: 11:00Z is today in Amsterdam and the next day in Auckland (UTC+13 in November)", async () => {
    const day = await seedDay();
    const { p1, p2, p3 } = pairsOf(day);
    const justToday = between(day.comp, p1, p2);
    const afterMidnight = between(day.comp, p1, p3);
    await place(day, afterMidnight.id, 60, day.courts.c1); // 11:00Z, the 8th 00:00 in Auckland
    const link = await courtLink(day, day.courts.c1);
    const ams = await getCourtView(link.code, at(0));
    expect([ams.state, ams.nextAt, ams.timeZone]).toEqual(["upnext", iso(60), ORG_TZ]);
    await setZone(day.comp.divisionId, "Pacific/Auckland");
    const nz = await getCourtView(link.code, at(0));
    expect([nz.state, nz.nextAt, nz.timeZone], "tomorrow there: gated away, with its time").toEqual(["standings", null, null]);
    // 10:30Z is 23:30 on the 7th in Auckland: today there, and it names the zone it was read in.
    await place(day, justToday.id, 30, day.courts.c1);
    const nz2 = await getCourtView(link.code, at(0));
    expect(nz2.match!.fixtureId).toBe(justToday.id);
    expect([nz2.nextAt, nz2.timeZone]).toEqual([iso(30), "Pacific/Auckland"]);
  });

  it("the wall: each idle cell carries its own next match's time and zone, a live cell and a finished one carry none; each cell equals its court's own read", async () => {
    const day = await seedDay();
    const { p1, p2, p3, p4 } = pairsOf(day);
    const a = between(day.comp, p1, p2);
    const b = between(day.comp, p3, p4);
    const c = between(day.comp, p1, p3);
    await place(day, a.id, 25, day.courts.c1);
    await place(day, b.id, 0, day.courts.c2);
    await start(day, b.id, 1);
    await place(day, c.id, 0, day.courts.c3);
    await finish(c.id);
    const wall = await getWallView((await wallLink(day)).code, at(5));
    const c1 = wholeCellOf(wall, "Court 1");
    const c2 = wholeCellOf(wall, "Court 2");
    const c3 = wholeCellOf(wall, "Court 3");
    expect([c1.state, c1.nextAt, c1.timeZone]).toEqual(["upnext", iso(25), ORG_TZ]);
    expect([c2.state, c2.nextAt, c2.timeZone]).toEqual(["live", null, null]);
    expect([c3.state, c3.nextAt, c3.timeZone]).toEqual(["standings", null, null]);
    for (const [court, cell] of [[day.courts.c1, c1], [day.courts.c2, c2], [day.courts.c3, c3]] as const) {
      const own = await getCourtView((await courtLink(day, court)).code, at(5));
      expect({ nextAt: cell.nextAt, timeZone: cell.timeZone }, court).toEqual({ nextAt: own.nextAt, timeZone: own.timeZone });
    }
  });

  it("a quick match has no schedule and no zone: its next match is offered (no day gate) with NO time, even when a match carries one", async () => {
    const qm = await makeQuickMatch();
    const link = await createQuickMatchTvLink(qm);
    const plain = await getCourtView(link.code, at(0));
    expect([plain.state, plain.match !== null, plain.nextAt, plain.timeZone]).toEqual(["upnext", true, null, null]);
    // A time on every match, a week away: the gate does not apply (still offered), and with no zone to read it in no clock is guessed.
    await sql`
      update fixtures f set scheduled_at = ${iso(7 * 24 * 60)}::timestamptz
        from divisions d where d.id = f.division_id and d.competition_id = ${qm.competitionId}`;
    const timed = await getCourtView(link.code, at(0));
    expect([timed.state, timed.match !== null, timed.nextAt, timed.timeZone]).toEqual(["upnext", true, null, null]);
  });
});

// ── the standings table (6b C) ──────────────────────────────────────────────────────────────────────────────────────────
// The day's round robin of four pairs, every match on one court and decided through the real write path (`scoreEvent`): its refold
// writes the stored table the public pages read. Each result is 2-0 to the first named side. With the division's declared points
// (3 a win, 1 a draw, 0 a loss) the table by hand: the first pair wins three, the second two, the third one, the fourth none.
const WINS: readonly (readonly [number, number])[] = [[0, 1], [0, 2], [0, 3], [1, 2], [1, 3], [2, 3]];
const POINTS = ["9", "6", "3", "0"];

async function playRoundRobin(
  day: Day,
  comp: Day["comp"],
  court: string,
  firstMinute = 0,
  results: readonly (readonly [number, number])[] = WINS,
  draw = false,
): Promise<void> {
  // Scoring opens when the division starts (the product's own door); a division already started is left as it is.
  const [d] = await sql<{ status: string }[]>`select status from divisions where id = ${comp.divisionId}`;
  if (d!.status === "scheduled" || d!.status === "setup") await startDivision(day.auth, comp.divisionId);
  for (const [k, [w, l]] of results.entries()) {
    const f = between(comp, comp.pairs[w]!, comp.pairs[l]!);
    await place(day, f.id, firstMinute + k * 5, court);
    await post(day.auth, f.id, "core.start");
    const winnerIsHome = f.home === comp.pairs[w]!.id;
    await post(day.auth, f.id, "generic.result", draw ? { p1Score: 1, p2Score: 1 } : { p1Score: winnerIsHome ? 2 : 0, p2Score: winnerIsHome ? 0 : 2 });
  }
}
const storedRows = async (stageId: string): Promise<{ entrantId: string; rank?: number; played: number; points: number }[]> =>
  (await sql<{ rows: { entrantId: string; rank?: number; played: number; points: number }[] }[]>`select rows from standings_snapshots where stage_id = ${stageId} and pool_id is null`)[0]!.rows;

/** A league of `n` sides ("Side 1" .. "Side n") whose stored table is written by hand (rank i + 1, nine played, three points a win, in
 *  REVERSE rank order so a reader must order by rank, not by arrival) and whose court (c3) holds one decided match: the court's day is
 *  over. */
async function seedBigTable(day: Day, n: number): Promise<{ stageId: string; ents: { id: string; seed: number }[]; link: TvLink }> {
  const d = await createDivision(day.auth, day.comp.id, { name: "Big", sport_key: "generic", variant_key: "score", config: { points: { w: 3, d: 1, l: 0 }, progressScore: false } });
  await createEntrants(
    day.auth,
    d.id,
    Array.from({ length: n }, (_, i) => ({ kind: "individual" as const, display_name: `Side ${i + 1}`, seed: i + 1, members: [] })),
  );
  const [stage] = await createStages(day.auth, d.id, { seq: 1, kind: "league", name: "League", config: {} });
  await generateStageFixtures(day.auth, stage!.id);
  await publish(day.comp.id);
  const [one] = await sql<{ id: string }[]>`select id from fixtures where stage_id = ${stage!.id} order by round_no, seq_in_round limit 1`;
  await place(day, one!.id, 0, day.courts.c3);
  await setStatus(one!.id, "decided");
  const ents = await sql<{ id: string; seed: number }[]>`select id, seed from entrants where division_id = ${d.id} order by seed`;
  const rows = ents.map((e, i) => ({ entrantId: e.id, played: 9, won: 9 - i, drawn: 0, lost: i, points: (9 - i) * 3, metrics: {}, rank: i + 1 })).reverse();
  await sql`delete from standings_snapshots where stage_id = ${stage!.id}`;
  await sql`insert into standings_snapshots (stage_id, pool_id, rows, computed_through_seq) values (${stage!.id}, null, ${sql.json(rows as never)}, 0)`;
  return { stageId: stage!.id, ents, link: await courtLink(day, day.courts.c3) };
}

describe.skipIf(!HAS_DB)("getCourtView: the standings table when the court's day is over (6b)", () => {
  it("a league's table, top first: rank, name, played, points: the numbers the public table prints, worked by hand from the declared 3/1/0", async () => {
    const day = await seedDay();
    await playRoundRobin(day, day.comp, day.courts.c1);
    const view = await getCourtView((await courtLink(day, day.courts.c1)).code, at(60));
    expect(view.state).toBe("standings");
    const names = day.comp.pairs.map((p) => p.name);
    expect(view.standings).toEqual({
      divisionName: "Doubles",
      pool: null,
      total: 4,
      rows: names.map((name, i) => ({ rank: String(i + 1), name, played: "3", points: POINTS[i] })),
    });
    // And the stored table agrees entrant by entrant (the engine's own ranks, not a sort made here).
    const stored = await storedRows(day.comp.stageId);
    expect(stored.length, "premise: the stored table has the four pairs").toBe(4);
    for (const [i, pair] of day.comp.pairs.entries()) {
      const row = stored.find((r) => r.entrantId === pair.id)!;
      expect([row.rank, String(row.played), String(row.points)], pair.name).toEqual([i + 1, "3", POINTS[i]]);
    }
    expect(Object.keys(view.standings!).sort()).toEqual(["divisionName", "pool", "rows", "total"]);
    expect(Object.keys(view.standings!.rows[0]!).sort()).toEqual(["name", "played", "points", "rank"]);
    // A second read, the same; and a court still playing carries no table (the table belongs to the standings state only).
    expect(await getCourtView((await courtLink(day, day.courts.c1)).code, at(60))).toEqual(view);
  });

  it("only the standings state carries a table: up next, live and unavailable carry none, whatever the division holds", async () => {
    const day = await seedDay();
    await playRoundRobin(day, day.comp, day.courts.c1);
    const link = await courtLink(day, day.courts.c1);
    expect((await getCourtView(link.code, at(60))).standings, "premise: standings has one").not.toBeNull();
    // One match taken back to the queue (a result voided is not modelled; the status is what the screen reads): up next.
    const f = between(day.comp, day.comp.pairs[0]!, day.comp.pairs[1]!);
    await setStatus(f.id, "scheduled");
    const queued = await getCourtView(link.code, at(0));
    expect([queued.state, queued.standings]).toEqual(["upnext", null]);
    await setStatus(f.id, "in_play");
    const live = await getCourtView(link.code, at(0));
    expect([live.state, live.standings]).toEqual(["live", null]);
    await revokeTvLink(day.auth, link.id);
    expect((await getCourtView(link.code, at(0))).standings).toBeNull();
    // The wall never carries one: its cells never draw a table.
    await setStatus(f.id, "decided");
    const wall = await getWallView((await wallLink(day)).code, at(60));
    expect(wholeCellOf(wall, "Court 1").state).toBe("standings");
    expect(wholeCellOf(wall, "Court 1").standings).toBeNull();
  });

  it("names pass the division's own policy, exactly as the public table does: full, first-initial, a youth division's default (one play, three policies, each read live)", async () => {
    const day = await seedDay();
    const [p1, p2, p3, p4] = day.comp.pairs;
    await rename(p1!.id, "Ann Archer & Bob Bell");
    await rename(p2!.id, "Cat Cole & Dan Dorn");
    await rename(p3!.id, "Eve Ellis & Fay Fox");
    await rename(p4!.id, "Gus Gale & Hal Hart");
    await playRoundRobin(day, day.comp, day.courts.c1);
    const link = await courtLink(day, day.courts.c1);
    const full = ["Ann Archer & Bob Bell", "Cat Cole & Dan Dorn", "Eve Ellis & Fay Fox", "Gus Gale & Hal Hart"];
    const initials = ["Ann A. & Bob B.", "Cat C. & Dan D.", "Eve E. & Fay F.", "Gus G. & Hal H."];
    const rows: { setting: string | null; youth: boolean; masked: boolean }[] = [
      { setting: null, youth: false, masked: false },
      { setting: "first_initial", youth: false, masked: true },
      { setting: null, youth: true, masked: true },
      { setting: "full", youth: true, masked: false },
    ];
    let checked = 0;
    for (const row of rows) {
      await sql`update divisions set player_name_display = ${row.setting}, youth = ${row.youth} where id = ${day.comp.divisionId}`;
      const view = await getCourtView(link.code, at(60));
      expect(view.standings!.rows.map((r) => r.name), JSON.stringify(row)).toEqual(row.masked ? initials : full);
      checked++;
    }
    expect(checked).toBe(rows.length);
    // The consent axis: an opted-out person masks that entrant alone, in a full-names division.
    await sql`update divisions set player_name_display = null, youth = false where id = ${day.comp.divisionId}`;
    await sql`update persons set consent = ${sql.json({ public_name: false })} where id = ${day.comp.pairs[2]!.people[0]!.id}`;
    const one = await getCourtView(link.code, at(60));
    expect(one.standings!.rows.map((r) => r.name)).toEqual([full[0], full[1], initials[2], full[3]]);
  });

  it("the publish gate: a division still in setup, or archived, contributes nothing (no table); published again, the table returns", async () => {
    const day = await seedDay();
    await playRoundRobin(day, day.comp, day.courts.c1);
    const link = await courtLink(day, day.courts.c1);
    expect((await getCourtView(link.code, at(60))).standings, "premise: published").not.toBeNull();
    await sql`update divisions set status = 'setup' where id = ${day.comp.divisionId}`;
    const hidden = await getCourtView(link.code, at(60));
    expect([hidden.state, hidden.standings, hidden.match]).toEqual(["upnext", null, null]);
    await sql`update divisions set status = 'scheduled' where id = ${day.comp.divisionId}`;
    expect((await getCourtView(link.code, at(60))).standings).not.toBeNull();
    await sql`update divisions set archived_at = now() where id = ${day.comp.divisionId}`;
    expect((await getCourtView(link.code, at(60))).standings).toBeNull();
  });

  it("a division with a table AND a knockout: the court's last TABLE match decides which table (the league's), a knockout alone has no table at all", async () => {
    const day = await seedDay();
    // A knockout-only division: three matches (two semi-finals and the final), all over, on court 2.
    const cup = await createDivision(day.auth, day.comp.id, { name: "Cup", sport_key: "generic", variant_key: "score", config: { points: { w: 3, d: 1, l: 0 }, progressScore: false } });
    await createEntrants(
      day.auth,
      cup.id,
      ["Una", "Vic", "Wes", "Xan"].map((n, i) => ({ kind: "individual" as const, display_name: n, seed: i + 1, members: [] })),
    );
    const [stage] = await createStages(day.auth, cup.id, { seq: 1, kind: "knockout", name: "Cup", config: {} });
    await generateStageFixtures(day.auth, stage!.id);
    await publish(day.comp.id);
    const cupFixtures = await sql<{ id: string }[]>`select id from fixtures where stage_id = ${stage!.id}`;
    expect(cupFixtures.length, "premise: a four-side knockout is three matches").toBe(3);
    for (const [k, f] of cupFixtures.entries()) {
      await place(day, f.id, k * 5, day.courts.c2);
      await setStatus(f.id, "decided");
    }
    const cupView = await getCourtView((await courtLink(day, day.courts.c2)).code, at(60));
    expect(cupView.state, "everything is over").toBe("standings");
    expect(cupView.standings, "a knockout has no table: the screen falls back to its message").toBeNull();
    // Positive pair: the league on its own court has one.
    await playRoundRobin(day, day.comp, day.courts.c1);
    expect((await getCourtView((await courtLink(day, day.courts.c1)).code, at(60))).standings).not.toBeNull();
    // Both on one court: the league's table is shown (the knockout's matches are no table match), whichever was played last.
    for (const f of cupFixtures) await place(day, f.id, 500, day.courts.c1);
    const both = await getCourtView((await courtLink(day, day.courts.c1)).code, at(60));
    expect(both.standings!.divisionName, "the knockout (planned last) is not a table").toBe("Doubles");
    // The pick's own kind is the SECOND guard (the view's pick already skips a knockout): the league's stored table is no table under
    // a kind that has none, and is one under its own.
    const [leagueRow] = await sql<{ division_id: string; stage_id: string; pool_id: string | null }[]>`
      select f.division_id, f.stage_id, f.pool_id from fixtures f join divisions d on d.id = f.division_id
       where d.competition_id = ${day.comp.id} and d.name = 'Doubles' limit 1`;
    expect(leagueRow, "premise: the league's fixtures are there").toBeDefined();
    expect(await tvStandingsOf({ ...leagueRow!, stage_kind: "league" }), "its own kind reads its stored table").not.toBeNull();
    const refused = ["knockout", "americano", "unknown-kind", null];
    for (const kind of refused) expect(await tvStandingsOf({ ...leagueRow!, stage_kind: kind }), `a ${String(kind)} stage has no table`).toBeNull();
    expect(refused.length, "anti-vacuity: four kinds refused").toBe(4);
    expect(await tvStandingsOf(null), "no pick, no table").toBeNull();
    expect(await tvStandingsOf({ ...leagueRow!, stage_id: null, stage_kind: "league" }), "no stage, no table").toBeNull();
  });

  it("two divisions on one court: the table of the division whose table match was planned LAST, both orders", async () => {
    const day = await seedDay();
    const second = await seedCompetition(day.auth, "Second", [[day.people[0]!, day.people[1]!], [day.people[2]!, day.people[3]!], [day.people[4]!, day.people[5]!], [day.people[6]!, day.people[7]!]], {
      courts: [day.courts.c1],
      competitionId: day.comp.id,
      division: "Singles",
    });
    const link = await courtLink(day, day.courts.c1);
    await playRoundRobin(day, day.comp, day.courts.c1, 0);
    await playRoundRobin(day, second, day.courts.c1, 100);
    expect((await getCourtView(link.code, at(300))).standings!.divisionName, "Singles was planned last").toBe("Singles");
    // Swap the days: the first division's matches move to after the second's, so now it is last.
    await sql`update fixtures f set scheduled_at = f.scheduled_at + interval '300 minutes' where f.stage_id = ${day.comp.stageId}`;
    expect((await getCourtView(link.code, at(300))).standings!.divisionName, "Doubles is last now").toBe("Doubles");
  });

  it("a group stage names its pool by key only when the stage has several; a court of one pool shows that pool's table alone", async () => {
    const day = await seedDay();
    const d = await createDivision(day.auth, day.comp.id, { name: "Groups", sport_key: "generic", variant_key: "score", config: { points: { w: 3, d: 1, l: 0 }, progressScore: false } });
    await createEntrants(
      day.auth,
      d.id,
      ["G1", "G2", "G3", "G4", "G5", "G6"].map((n, i) => ({ kind: "individual" as const, display_name: n, seed: i + 1, members: [] })),
    );
    const [stage] = await createStages(day.auth, d.id, { seq: 1, kind: "group", name: "Groups", config: { legs: 1, pools: { count: 2 } } } as never);
    await generateStageFixtures(day.auth, stage!.id);
    await startDivision(day.auth, d.id);
    const fixtures = await sql<{ id: string; pool_key: string; home: string; away: string }[]>`
      select f.id, p.key as pool_key, f.home_entrant_id as home, f.away_entrant_id as away
        from fixtures f join pools p on p.id = f.pool_id where f.stage_id = ${stage!.id} order by p.key, f.round_no, f.seq_in_round`;
    expect([...new Set(fixtures.map((f) => f.pool_key))], "premise: two pools of three").toEqual(["A", "B"]);
    for (const [k, f] of fixtures.entries()) {
      const court = f.pool_key === "A" ? day.courts.c1 : day.courts.c2;
      await place(day, f.id, k * 5, court);
      await post(day.auth, f.id, "core.start");
      await post(day.auth, f.id, "generic.result", { p1Score: 2, p2Score: 0 });
    }
    for (const [court, key] of [[day.courts.c1, "A"], [day.courts.c2, "B"]] as const) {
      const view = await getCourtView((await courtLink(day, court)).code, at(120));
      expect(view.state, key).toBe("standings");
      expect(view.standings!.pool, key).toBe(key);
      const members = [...new Set(fixtures.filter((f) => f.pool_key === key).flatMap((f) => [f.home, f.away]))];
      expect(members.length, `premise: pool ${key} has three sides`).toBe(3);
      const poolNames = (await sql<{ display_name: string }[]>`select display_name from entrants where id in ${sql(members)}`).map((e) => e.display_name).sort();
      expect(view.standings!.rows.map((r) => r.name).sort(), `pool ${key}'s table lists its own three sides and no other`).toEqual(poolNames);
    }
  });

  it("a group stage of ONE pool names no pool: its table is the stage's (the pool is named only when the stage has several)", async () => {
    const day = await seedDay();
    const d = await createDivision(day.auth, day.comp.id, { name: "One group", sport_key: "generic", variant_key: "score", config: { points: { w: 3, d: 1, l: 0 }, progressScore: false } });
    await createEntrants(
      day.auth,
      d.id,
      ["H1", "H2", "H3", "H4"].map((n, i) => ({ kind: "individual" as const, display_name: n, seed: i + 1, members: [] })),
    );
    const [stage] = await createStages(day.auth, d.id, { seq: 1, kind: "group", name: "Group", config: { legs: 1, pools: { count: 1 } } } as never);
    await generateStageFixtures(day.auth, stage!.id);
    await startDivision(day.auth, d.id);
    const fixtures = await sql<{ id: string; pool_id: string | null }[]>`select id, pool_id from fixtures where stage_id = ${stage!.id} order by round_no, seq_in_round`;
    expect(fixtures.length, "premise: four sides play six matches").toBe(6);
    expect(
      fixtures.every((f) => f.pool_id !== null),
      "premise: the matches DO sit in a pool (so the naming rule, not an absent pool, is what answers)",
    ).toBe(true);
    for (const [k, f] of fixtures.entries()) {
      await place(day, f.id, k * 5, day.courts.c1);
      await post(day.auth, f.id, "core.start");
      await post(day.auth, f.id, "generic.result", { p1Score: 2, p2Score: 0 });
    }
    const view = await getCourtView((await courtLink(day, day.courts.c1)).code, at(120));
    expect(view.state).toBe("standings");
    expect(view.standings!.divisionName).toBe("One group");
    expect(view.standings!.pool, "one pool: no pool named").toBeNull();
    expect(view.standings!.rows.length, "anti-vacuity: its four sides").toBe(4);
  });

  it("empty and one-row tables: a stored table with no rows draws no table; one row draws one line", async () => {
    const day = await seedDay();
    await playRoundRobin(day, day.comp, day.courts.c1);
    const link = await courtLink(day, day.courts.c1);
    const [kept] = await sql<{ rows: { entrantId: string }[] }[]>`select rows from standings_snapshots where stage_id = ${day.comp.stageId} and pool_id is null`;
    await sql`update standings_snapshots set rows = '[]'::jsonb where stage_id = ${day.comp.stageId} and pool_id is null`;
    const empty = await getCourtView(link.code, at(60));
    expect([empty.state, empty.standings]).toEqual(["standings", null]);
    await sql`update standings_snapshots set rows = ${sql.json([kept!.rows[0]!] as never)} where stage_id = ${day.comp.stageId} and pool_id is null`;
    const one = await getCourtView(link.code, at(60));
    expect(one.standings!.rows.length).toBe(1);
    expect(one.standings!.total, "one row is a table of one").toBe(1);
    expect(one.standings!.rows[0]!.name).toBe(day.comp.pairs.find((p) => p.id === kept!.rows[0]!.entrantId)!.name);
    // No stored table at all (the stage was never folded): the same message screen.
    await sql`delete from standings_snapshots where stage_id = ${day.comp.stageId}`;
    expect((await getCourtView(link.code, at(60))).standings).toBeNull();
  });

  it("a tie: four sides level on points are listed in the stored table's own order with its own ranks, nobody dropped or merged", async () => {
    const day = await seedDay();
    await playRoundRobin(day, day.comp, day.courts.c1, 0, WINS, true); // every match drawn 1-1: each side has 3 points
    const view = await getCourtView((await courtLink(day, day.courts.c1)).code, at(60));
    expect(view.state).toBe("standings");
    const stored = await storedRows(day.comp.stageId);
    expect(stored.every((r) => r.points === 3), "premise: all four are level on points").toBe(true);
    expect(view.standings!.rows.map((r) => r.points)).toEqual(["3", "3", "3", "3"]);
    const nameOf = (id: string) => day.comp.pairs.find((p) => p.id === id)!.name;
    const byStoredRank = [...stored].sort((a, b) => (a.rank ?? 99) - (b.rank ?? 99));
    expect(view.standings!.rows.map((r) => r.name)).toEqual(byStoredRank.map((r) => nameOf(r.entrantId)));
    // Four sides level on every step, split only by the seed, in a stage still being played: all four are joint first (owner, 2026-12-16;
    // a complete stage reads 1, 2, 3, 4 - `standings.test.ts`).
    expect(view.standings!.rows.map((r) => r.rank)).toEqual(["=1", "=1", "=1", "=1"]);
  });

  it("the same four level sides once the stage is complete read the real places 1, 2, 3, 4 (the stage's own status, owner 2026-12-16)", async () => {
    const day = await seedDay();
    await playRoundRobin(day, day.comp, day.courts.c1, 0, WINS, true);
    const [before] = await sql<{ status: string }[]>`select status from stages where id = ${day.comp.stageId}`;
    expect(before!.status, "premise: the stage is still being played").not.toBe("complete");
    const link = await courtLink(day, day.courts.c1);
    expect((await getCourtView(link.code, at(60))).standings!.rows.map((r) => r.rank)).toEqual(["=1", "=1", "=1", "=1"]);
    await completeStage(day.auth, day.comp.stageId);
    const [after] = await sql<{ status: string }[]>`select status from stages where id = ${day.comp.stageId}`;
    expect(after!.status, "premise: the stage is complete").toBe("complete");
    expect((await getCourtView(link.code, at(60))).standings!.rows.map((r) => r.rank)).toEqual(["1", "2", "3", "4"]);
  });

  it("at most eight rows, the top eight by rank, of a table of ten (and the wire says how many there were)", async () => {
    const day = await seedDay();
    const { link } = await seedBigTable(day, 10);
    const view = await getCourtView(link.code, at(60));
    expect(view.standings!.rows.length).toBe(8);
    expect(view.standings!.total, "the table's own size travels with its top eight").toBe(10);
    expect(view.standings!.rows.map((r) => r.name)).toEqual(Array.from({ length: 8 }, (_, i) => `Side ${i + 1}`));
    expect(view.standings!.rows.map((r) => r.rank)).toEqual(["1", "2", "3", "4", "5", "6", "7", "8"]);
    expect(view.standings!.rows[0]).toEqual({ rank: "1", name: "Side 1", played: "9", points: "27" });
  });

  it("a table of twelve carries its top eight and a total of twelve: total > rows is how a screen can say 'top 8 of 12'", async () => {
    const day = await seedDay();
    const { link } = await seedBigTable(day, 12);
    const view = await getCourtView(link.code, at(60));
    expect(view.standings!.rows.length).toBe(8);
    expect(view.standings!.total).toBe(12);
    expect(view.standings!.total).toBeGreaterThan(view.standings!.rows.length);
  });

  it("the table is of the court's DAY: today's decided league beside a league planned for tomorrow shows today's, never tomorrow's empty one", async () => {
    const day = await seedDay();
    const second = await seedCompetition(day.auth, "Second", [[day.people[0]!, day.people[1]!], [day.people[2]!, day.people[3]!], [day.people[4]!, day.people[5]!], [day.people[6]!, day.people[7]!]], {
      courts: [day.courts.c1],
      competitionId: day.comp.id,
      division: "Singles",
    });
    const link = await courtLink(day, day.courts.c1);
    await playRoundRobin(day, day.comp, day.courts.c1, 0);
    // Singles: planned for TOMORROW, not played. 25 hours on from T0 is the next Amsterdam day.
    const tomorrows = await sql<{ id: string }[]>`select id from fixtures where stage_id = ${second.stageId} order by round_no, seq_in_round`;
    expect(tomorrows.length, "premise: Singles has its six matches").toBe(6);
    for (const [k, f] of tomorrows.entries()) await place(day, f.id, 25 * 60 + k * 5, day.courts.c1);
    const [snap] = await sql<{ rows: unknown[] }[]>`select rows from standings_snapshots where stage_id = ${second.stageId} and pool_id is null`;
    expect(snap?.rows.length, "premise: tomorrow's league already has a stored (level) table, the one a careless pick would show").toBe(4);
    const view = await getCourtView(link.code, at(300));
    expect(view.state, "today's matches are all over").toBe("standings");
    expect(view.standings!.divisionName, "today's table").toBe("Doubles");
    expect(view.standings!.rows.map((r) => r.played), "today's table has been played").toEqual(["3", "3", "3", "3"]);
    // Positive pair: tomorrow, the same court is Singles' business (up next), and Doubles' day is gone.
    const next = await getCourtView(link.code, at(25 * 60 + 10));
    expect([next.state, next.standings]).toEqual(["upnext", null]);
  });

  it("a court with no match of TODAY has no table: yesterday's league is not 'the day over' today, and is on its own day", async () => {
    const day = await seedDay();
    const link = await courtLink(day, day.courts.c1);
    await playRoundRobin(day, day.comp, day.courts.c1, -25 * 60);
    const today = await getCourtView(link.code, at(300));
    expect([today.state, today.standings], "nothing of today's: the message").toEqual(["standings", null]);
    const then = await getCourtView(link.code, at(-24 * 60));
    expect(then.state).toBe("standings");
    expect(then.standings!.divisionName, "on yesterday's own day it is the day over").toBe("Doubles");
  });

  it("one division, two pools, ONE court: the table is the pool of the match planned last, both orders, named by its key", async () => {
    const day = await seedDay();
    const d = await createDivision(day.auth, day.comp.id, { name: "Groups", sport_key: "generic", variant_key: "score", config: { points: { w: 3, d: 1, l: 0 }, progressScore: false } });
    await createEntrants(
      day.auth,
      d.id,
      ["G1", "G2", "G3", "G4", "G5", "G6"].map((n, i) => ({ kind: "individual" as const, display_name: n, seed: i + 1, members: [] })),
    );
    const [stage] = await createStages(day.auth, d.id, { seq: 1, kind: "group", name: "Groups", config: { legs: 1, pools: { count: 2 } } } as never);
    await generateStageFixtures(day.auth, stage!.id);
    await startDivision(day.auth, d.id);
    const fixtures = await sql<{ id: string; pool_key: string; home: string; away: string }[]>`
      select f.id, p.key as pool_key, f.home_entrant_id as home, f.away_entrant_id as away
        from fixtures f join pools p on p.id = f.pool_id where f.stage_id = ${stage!.id} order by p.key, f.round_no, f.seq_in_round`;
    const members = (key: string) => [...new Set(fixtures.filter((f) => f.pool_key === key).flatMap((f) => [f.home, f.away]))];
    expect([members("A").length, members("B").length], "premise: two pools of three").toEqual([3, 3]);
    expect(members("A").filter((m) => members("B").includes(m)), "premise: the pools share no side").toEqual([]);
    for (const f of fixtures) {
      await place(day, f.id, (f.pool_key === "A" ? 0 : 100) + fixtures.filter((x) => x.pool_key === f.pool_key).indexOf(f) * 5, day.courts.c1);
      await post(day.auth, f.id, "core.start");
      await post(day.auth, f.id, "generic.result", { p1Score: 2, p2Score: 0 });
    }
    const link = await courtLink(day, day.courts.c1);
    const namesOf = async (key: string) => (await sql<{ display_name: string }[]>`select display_name from entrants where id in ${sql(members(key))}`).map((e) => e.display_name).sort();
    const first = await getCourtView(link.code, at(400));
    expect([first.state, first.standings!.divisionName, first.standings!.pool], "pool B was planned last").toEqual(["standings", "Groups", "B"]);
    expect(first.standings!.rows.map((r) => r.name).sort()).toEqual(await namesOf("B"));
    await sql`update fixtures f set scheduled_at = f.scheduled_at + interval '300 minutes' from pools p where p.id = f.pool_id and p.key = 'A' and f.stage_id = ${stage!.id}`;
    const second = await getCourtView(link.code, at(700));
    expect([second.standings!.pool, second.standings!.rows.map((r) => r.name).sort()], "pool A is last now").toEqual(["A", await namesOf("A")]);
  });

  it("a quick match has no day to filter by: its table shows whenever its matches are planned (never, long ago, far ahead)", async () => {
    const qm = await makeQuickMatch();
    const link = await createQuickMatchTvLink(qm);
    const lines = await sql<{ id: string }[]>`
      select f.id from fixtures f join divisions d on d.id = f.division_id where d.competition_id = ${qm.competitionId} order by f.round_no, f.seq_in_round`;
    expect(lines.length, "premise: six matches").toBe(6);
    const auth = systemAuth();
    for (const f of lines) {
      await post(auth, f.id, "core.start");
      await post(auth, f.id, "badminton.game.summary", { home: 21, away: 10 });
      await post(auth, f.id, "badminton.game.summary", { home: 21, away: 10 });
    }
    let checked = 0;
    for (const planned of [null, "2020-01-01T10:00:00.000Z", "2099-01-01T10:00:00.000Z"]) {
      await sql`update fixtures f set scheduled_at = ${planned} from divisions d where d.id = f.division_id and d.competition_id = ${qm.competitionId}`;
      const view = await getCourtView(link.code, at(0));
      expect([view.state, view.standings?.rows.length], `planned ${String(planned)}`).toEqual(["standings", 4]);
      checked++;
    }
    expect(checked).toBe(3);
  });

  it("a withdrawn or disqualified entrant is not on the table: the leader board shows who is competing, the places closed up behind the departed (standard competition rank), and the total counts them only", async () => {
    const day = await seedDay();
    await playRoundRobin(day, day.comp, day.courts.c1);
    const link = await courtLink(day, day.courts.c1);
    const before = await getCourtView(link.code, at(60));
    expect([before.standings!.rows.length, before.standings!.total], "premise: four competing").toEqual([4, 4]);
    const [, second] = day.comp.pairs;
    let checked = 0;
    for (const status of DEPARTED_STATUS_KEYS) {
      await sql`update entrants set status = ${status} where id = ${second!.id}`;
      const view = await getCourtView(link.code, at(60));
      expect(view.standings!.rows.map((r) => r.name), `${status}: the departed pair is off`).toEqual(day.comp.pairs.filter((p) => p.id !== second!.id).map((p) => p.name));
      expect([view.standings!.total, view.standings!.rows.length], `${status}: three are competing`).toEqual([3, 3]);
      expect(view.standings!.rows.map((r) => r.rank), `${status}: the places close up behind the departed second (no 1, 3, 4)`).toEqual(["1", "2", "3"]);
      checked++;
    }
    expect(checked, "both departed statuses checked").toBe(DEPARTED_STATUS_KEYS.length);
    expect(checked).toBe(2);
    await sql`update entrants set status = 'confirmed' where id = ${second!.id}`;
    expect((await getCourtView(link.code, at(60))).standings!.rows.length, "back in the field, back on the table").toBe(4);
  });

  it("the cut of eight comes AFTER the departed are left out: a departed second place does not cost a competing ninth its row", async () => {
    const day = await seedDay();
    const { link, ents } = await seedBigTable(day, 10);
    await sql`update entrants set status = 'withdrawn' where id = ${ents[1]!.id}`;
    const view = await getCourtView(link.code, at(60));
    expect(view.standings!.rows.map((r) => r.name)).toEqual(["Side 1", "Side 3", "Side 4", "Side 5", "Side 6", "Side 7", "Side 8", "Side 9"]);
    expect(view.standings!.rows.map((r) => r.rank), "no hole where the departed second place was: eight competing sides, places 1 to 8").toEqual(["1", "2", "3", "4", "5", "6", "7", "8"]);
    expect(view.standings!.total, "nine are competing").toBe(9);
    // Everyone departed: nobody is competing, so no table (the message).
    for (const e of ents) await sql`update entrants set status = 'disqualified' where id = ${e.id}`;
    expect((await getCourtView(link.code, at(60))).standings).toBeNull();
  });

  it("a departed LEADER makes the next entrant first, a departed last place moves nobody, and a withdrawal undone puts every place back (a second read)", async () => {
    const day = await seedDay();
    await playRoundRobin(day, day.comp, day.courts.c1);
    const link = await courtLink(day, day.courts.c1);
    const field = await getCourtView(link.code, at(60));
    expect(field.standings!.rows.map((r) => r.rank), "premise: the engine's own places, before anyone leaves").toEqual(["1", "2", "3", "4"]);
    const byPlace = field.standings!.rows.map((r) => day.comp.pairs.find((p) => p.name === r.name)!);
    expect(new Set(byPlace.map((p) => p.id)).size, "premise: four distinct sides read off the table").toBe(4);
    await sql`update entrants set status = 'withdrawn' where id = ${byPlace[0]!.id}`;
    const noLeader = await getCourtView(link.code, at(60));
    expect([noLeader.standings!.rows.map((r) => r.name), noLeader.standings!.rows.map((r) => r.rank)], "the second place is first now").toEqual([byPlace.slice(1).map((p) => p.name), ["1", "2", "3"]]);
    await sql`update entrants set status = 'confirmed' where id = ${byPlace[0]!.id}`;
    await sql`update entrants set status = 'disqualified' where id = ${byPlace[3]!.id}`;
    const noLast = await getCourtView(link.code, at(60));
    expect([noLast.standings!.rows.map((r) => r.name), noLast.standings!.rows.map((r) => r.rank)], "the places above a departed last do not move").toEqual([byPlace.slice(0, 3).map((p) => p.name), ["1", "2", "3"]]);
    await sql`update entrants set status = 'confirmed' where id = ${byPlace[3]!.id}`;
    expect(await getCourtView(link.code, at(60)), "everyone back: the table is as it was, places and all").toEqual(field);
  });

  it("a standings read that fails is no table, never a failed screen: the message, a warning of ids only, and the next read recovers", async () => {
    const day = await seedDay();
    await playRoundRobin(day, day.comp, day.courts.c1);
    const link = await courtLink(day, day.courts.c1);
    const wall = await wallLink(day);
    const ok = await getCourtView(link.code, at(60));
    expect(ok.standings, "premise: the read works when it is left alone").not.toBeNull();
    logged.warn.length = 0;
    standingsSeam.fail = true;
    try {
      const failed = await getCourtView(link.code, at(60));
      expect(failed, "everything but the table is as it was").toEqual({ ...ok, standings: null });
      expect(logged.warn.length, "one warning").toBe(1);
      const [context, message] = logged.warn[0]! as [Record<string, unknown>, string];
      expect(Object.keys(context).sort(), "ids and the error, nothing a person typed").toEqual(["divisionId", "err", "poolId", "stageId"]);
      expect([context.divisionId, context.stageId, context.poolId]).toEqual([day.comp.divisionId, day.comp.stageId, null]);
      expect(message).toMatch(/standings/);
      expect(JSON.stringify([message, context.divisionId, context.stageId, context.poolId])).not.toContain(day.comp.pairs[0]!.name);
      // A wall never asks for the table (a cell has no room for one), so a failing read is not even reached.
      standingsSeam.calls = 0;
      logged.warn.length = 0;
      const w = await getWallView(wall.code, at(60));
      expect([w.courts.length > 0, standingsSeam.calls, logged.warn.length], "the wall: cells, no read, no warning").toEqual([true, 0, 0]);
    } finally {
      standingsSeam.fail = false;
    }
    expect(await getCourtView(link.code, at(60)), "the next read recovers").toEqual(ok);
  });

  it("a quick match's league: after the last match the screen shows its table (guest-typed names as written); mid-way it shows the next match, no table", async () => {
    const qm = await makeQuickMatch();
    const link = await createQuickMatchTvLink(qm);
    const lines = await sql<{ id: string; home: string; away: string }[]>`
      select f.id, f.home_entrant_id as home, f.away_entrant_id as away
        from fixtures f join divisions d on d.id = f.division_id
       where d.competition_id = ${qm.competitionId} order by f.round_no, f.seq_in_round`;
    expect(lines.length, "premise: four sides play six matches").toBe(6);
    const auth = systemAuth();
    for (const [k, f] of lines.entries()) {
      const mid = await getCourtView(link.code, at(0));
      expect([mid.state, mid.standings], `before match ${k}`).toEqual(["upnext", null]);
      await post(auth, f.id, "core.start");
      await post(auth, f.id, "badminton.game.summary", { home: 21, away: 10 });
      await post(auth, f.id, "badminton.game.summary", { home: 21, away: 10 });
    }
    const done = await getCourtView(link.code, at(0));
    expect(done.state).toBe("standings");
    expect(done.standings!.rows.length).toBe(4);
    expect(done.standings!.rows.map((r) => r.played)).toEqual(["3", "3", "3", "3"]);
    expect([...done.standings!.rows.map((r) => r.name)].sort()).toEqual([...SIDES].sort());
    const ranks = done.standings!.rows.map((r) => Number(r.rank));
    expect(ranks, "best first").toEqual([...ranks].sort((a, b) => a - b));
  });
});

// ── the seams, driven through their REAL producer and consumer (Task 6b) ────────────────────────────────────────────────────────────
// The court view's own output, read through the real `buildTvFrame` and drawn by the real badminton design: the one proof that the
// fields the view now carries reach a screen (a frame typed by hand on both ends would prove only the fixture).
describe.skipIf(!HAS_DB)("the new view fields reach the screen: view -> buildTvFrame -> the badminton board (6b)", () => {
  const draw = (view: CourtView, locale = "en"): string =>
    renderToStaticMarkup(createElement(BADMINTON_DESIGN.Board, { frame: buildTvFrame(view, { health: "live" }, { scoringQr: null }, { labels: keyLabels, locale }) }));
  const game = (n: number) => keyLabels.historyGame.replace("{n}", String(n));

  it("a badminton ledger of two completed games and a third in play: the pill lists the games the scorer wrote, in order, then the game in play", async () => {
    const day = await seedDay();
    const [fx] = await badmintonFixtures(day.auth, day.comp.id, day.courts.c1);
    await place(day, fx!.id, 0, day.courts.c1);
    const events: GoldenEvent[] = [BWF.events[0]!, { type: "badminton.game.summary", payload: { home: 21, away: 17 } }, { type: "badminton.game.summary", payload: { home: 19, away: 21 } }, { type: "badminton.rally", payload: { wonBy: "H" } }];
    await record(day.orgId, fx!, events);
    const view = await getCourtView((await courtLink(day, day.courts.c1)).code, at(5));
    const pill = partOf(draw(view), "tv-levels")!;
    expect(partsOf(pill, "tv-levels-entry").map(textOf)).toEqual([`${game(1)} 21–17`, `${game(2)} 19–21`, `${game(3)} ${keyLabels.historyInPlay}`]);
    // Taking game 2's summary back removes it from the pill on the next read (the sequence, not just the state).
    await record(day.orgId, fx!, [...events, voidOf(2)], events.length);
    const after = await getCourtView((await courtLink(day, day.courts.c1)).code, at(6));
    expect(partsOf(partOf(draw(after), "tv-levels")!, "tv-levels-entry").map(textOf)).toEqual([`${game(1)} 21–17`, `${game(2)} ${keyLabels.historyInPlay}`]);
  });

  it("the time up next: 10:20 UTC is 11:20 on the Amsterdam clock the organisation keeps, the screen says so in the caller's words; in Kolkata the same match reads 15:50", async () => {
    const day = await seedDay();
    const { p1, p2 } = pairsOf(day);
    const next = between(day.comp, p1, p2);
    await place(day, next.id, 20, day.courts.c1);
    const link = await courtLink(day, day.courts.c1);
    const note = (markup: string) => textOf(partOf(markup, "tv-upnext-at")!);
    expect(note(draw(await getCourtView(link.code, at(0))))).toBe(keyLabels.upNextAt.replace("{time}", "11:20"));
    await setZone(day.comp.divisionId, "Asia/Kolkata");
    expect(note(draw(await getCourtView(link.code, at(0))))).toBe(keyLabels.upNextAt.replace("{time}", "15:50"));
    // A quick match has no zone: the screen offers its match and says no time.
    const qm = await makeQuickMatch();
    const quick = await getCourtView((await createQuickMatchTvLink(qm)).code, at(0));
    expect(quick.state).toBe("upnext");
    expect(partOf(draw(quick), "tv-upnext-at")).toBeNull();
  });

  it("the day-over table: the rows the engine ranked, drawn under the division's name", async () => {
    const day = await seedDay();
    await playRoundRobin(day, day.comp, day.courts.c1);
    const view = await getCourtView((await courtLink(day, day.courts.c1)).code, at(60));
    const markup = draw(view);
    const rows = partsOf(markup, "tv-table-row").map((r) => textOf(r).replace(/&amp;/g, "&"));
    expect(rows).toEqual(day.comp.pairs.map((p, i) => `${i + 1} ${p.name} 3 ${POINTS[i]}`));
    expect(textOf(partOf(markup, "tv-standings-for")!)).toBe("Doubles");
    // A court of a knockout alone: the same screen keeps its message.
    const quickCourt = await getCourtView("nope", at(0));
    expect(partOf(draw(quickCourt), "tv-table")).toBeNull();
  });
});
