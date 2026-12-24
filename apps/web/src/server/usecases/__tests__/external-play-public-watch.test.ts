// T16 — the spectator's board from the move ledger (`watchFromLedger`), the
// cases the database suite (public-fixture-external-play.test.ts) does not
// reach: no game yet, a ledger chess.js cannot replay in full, and when the
// clocks run. Expected positions are the rules' (FEN), not a replay of ours.
//
// Below it, the extra games of an online knockout (plan 2026-12-22 Task 11): the whole public answer of a match in every state of its
// tie-break, from boards the REAL writers moved there (the result door, the ready clock, the scoring door). Real Postgres.
import { afterAll, describe, expect, it, vi } from "vitest";

vi.mock("next/cache", () => ({
  unstable_cache: (fn: (...args: unknown[]) => unknown) => fn,
  revalidateTag: vi.fn(),
}));

import { sql, statementCount } from "@/lib/db";
import type { PublicExternalPlay } from "@/server/external-play/public-view";
import enPublic from "@/dictionaries/en/public.json";
import { bracketForfeitWords } from "@/lib/bracket-forfeit-words";
import { forfeitCopyOf } from "@/lib/forfeit-tag";
import { t as translate } from "@/lib/i18n-runtime";
import { rulesLineText } from "@/lib/rules-line";
import { resolveLatestModule } from "@/server/engine-db";
import { embedDivisionData } from "@/server/embed-data";
import { loadCompetitionHub } from "@/server/public-site/competition-hub";
import { getPublicCompetition, getPublicDivision, getPublicFixture } from "@/server/public-site/data";
import type { MatchCentreDocT } from "@/server/public-site/match-centre-schema";
import { readPlayerMatchLines } from "@/server/public-site/public-player-matches";
import { stageFormatLines } from "@/server/public-site/stage-format-lines";
import { loadOverlayLiveData } from "@/server/overlay/load";
import { mintOrgOwnerAuth } from "../external-play/auth";
import { reconcile } from "../external-play/reconcile";
import { settleReadyTime } from "../external-play/room-ready";
import { holdForOrganiser } from "../external-play/result";
import { loadDivisionWatch, publicFixtureBoard, watchFromLedger } from "../external-play-read";
import { getFixtureState } from "../fixtures";
import { publicFixture } from "../public";
import { scoreEvent } from "../scoring";
import { seedOnlineChessRound } from "./_external-play-seed";
import { drawCurrentGame, endedSnapshot, LINE, putGameOnFile, seedKnockoutGame, winCurrentGame, type SeededGame } from "./_extra-games-seed";

const HAS_DB = !!process.env.DATABASE_URL;
afterAll(async () => {
  if (HAS_DB) await sql.end({ timeout: 2 }).catch(() => undefined);
});

const row = (o: Partial<Parameters<typeof watchFromLedger>[0]> = {}): Parameters<typeof watchFromLedger>[0] => ({
  status: "live",
  challenge_id: "gm123456",
  white_side: "home",
  moves_uci: [],
  move_count: 0,
  white_ms: null,
  black_ms: null,
  last_move_at: null,
  ...o,
});

describe("watchFromLedger", () => {
  it("the empty case first: no game at Lichess ⇒ no board, whatever the status", () => {
    let checked = 0;
    for (const status of ["pending", "ready", "live", "finished", "needs_organiser"] as const) {
      expect(watchFromLedger(row({ status, challenge_id: null })), status).toBeNull();
      checked += 1;
    }
    expect(checked).toBe(5);
  });

  it("a ledger chess.js cannot replay in full shows the plies it could — the last move is one the board shows", () => {
    // 1.e4 e5, then a move no position allows (a king from e1 to e8).
    const w = watchFromLedger(row({ moves_uci: ["e2e4", "e7e5", "e1e8"], move_count: 3, white_ms: 1, black_ms: 1 }))!;
    expect(w.fen).toBe("rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2");
    expect(w).toMatchObject({ lastMove: "e7e5", ply: 2, turn: "white" });
  });

  it("the clocks run from ply 2 while the game is on and both are read — and not otherwise", () => {
    const cells: [string, Partial<Parameters<typeof watchFromLedger>[0]>, boolean][] = [
      ["ply 1", { moves_uci: ["e2e4"], move_count: 1, white_ms: 600_000, black_ms: 600_000 }, false],
      ["ply 2", { moves_uci: ["e2e4", "e7e5"], move_count: 2, white_ms: 600_000, black_ms: 600_000 }, true],
      ["ply 2, no clocks read", { moves_uci: ["e2e4", "e7e5"], move_count: 2 }, false],
      ["ply 2, over", { status: "finished", moves_uci: ["e2e4", "e7e5"], move_count: 2, white_ms: 1, black_ms: 1 }, false],
    ];
    let checked = 0;
    for (const [label, o, running] of cells) {
      expect(watchFromLedger(row(o))!.clockRunning, label).toBe(running);
      checked += 1;
    }
    expect(checked).toBe(cells.length);
  });
});

// ── the tie-break ────────────────────────────────────────────────────────
// The seed's board: 10+5, home has White in game 1 and so Black in game 2 (the colours swap), White again in game 3. The clocks of the extra
// games are the spec's: 5+3 then 3+2, or one of 3+2.

/** The players' five minutes are over, with these sides ready; the match is settled as the sweep settles it. */
async function timeIsUp(g: SeededGame, gameNo: number, ready: ("home" | "away")[]): Promise<void> {
  await sql`
    update fixture_external_play
       set ready_by = clock_timestamp() - interval '1 second',
           home_ready_at = ${ready.includes("home") ? sql`clock_timestamp() - interval '1 minute'` : null},
           away_ready_at = ${ready.includes("away") ? sql`clock_timestamp() - interval '1 minute'` : null}
     where fixture_id = ${g.fixtureId}`;
  const settled = await settleReadyTime(g.fixtureId, gameNo, { publish: async () => {}, room: { defer: () => {} } });
  expect(settled, "premise: the time limit settled the match").toBe(ready.length === 1 ? "walkover" : "organiser");
}
/** The organiser enters the main game's draw on the scoring pad. */
async function drawOnThePad(g: SeededGame): Promise<void> {
  const auth = await mintOrgOwnerAuth(g.orgId);
  const { last_seq } = await getFixtureState(auth, g.fixtureId);
  await scoreEvent(auth, g.fixtureId, { expected_seq: last_seq, type: "boardgame.result", payload: { winner: null } });
}
/** The organiser says who wins the level match, on the scoring pad. */
async function organiserSettles(g: SeededGame, winner: "home" | "away"): Promise<void> {
  const auth = await mintOrgOwnerAuth(g.orgId);
  const { last_seq } = await getFixtureState(auth, g.fixtureId);
  await scoreEvent(auth, g.fixtureId, { expected_seq: last_seq, type: "core.settle", payload: { winner: g[winner].entrantId, method: "organiser" } });
}
/** Lichess says the game on the row is over: the sweep reads it, with no player's stream open, exactly as in production. */
async function lichessEnds(g: SeededGame, over: Parameters<typeof endedSnapshot>[1]): Promise<void> {
  const read = await reconcile(g.fixtureId, "sweep", {
    readStream: async () => ({ ok: false, code: "unavailable", raw: "" }),
    exportGame: async (gameId) => endedSnapshot(gameId, over),
    publish: async () => {},
    room: { defer: () => {} },
  });
  expect(read?.source, "premise: the end was read").toBe("export");
}
/** The organiser takes back, on the scoring pad, the event of `type` that stands. */
async function takeBack(g: SeededGame, type: "boardgame.result" | "boardgame.tiebreak" | "core.forfeit"): Promise<void> {
  const auth = await mintOrgOwnerAuth(g.orgId);
  const [e] = await sql<{ id: string }[]>`
    select id from score_events e where fixture_id = ${g.fixtureId} and type = ${type}
       and not exists (select 1 from score_events u where u.voids_event_id = e.id) order by seq desc limit 1`;
  expect(e, `premise: a ${type} stands`).toBeDefined();
  const { last_seq } = await getFixtureState(auth, g.fixtureId);
  await scoreEvent(auth, g.fixtureId, { expected_seq: last_seq, type: "core.void", payload: { event_id: e!.id } });
}
/** A drawn knockout game: the match waits for game 2. */
async function waiting(extraGames: "two" | "one" = "two"): Promise<SeededGame> {
  const g = await seedKnockoutGame({ extraGames });
  await drawCurrentGame(g);
  return g;
}
async function onGame2(moves = 4, extraGames: "two" | "one" = "two"): Promise<SeededGame> {
  const g = await waiting(extraGames);
  await putGameOnFile(g, moves);
  return g;
}

const GAME_1 = { no: 1, clock: "10+5", score: "½–½", method: null, winner: null };
const NO_SCORE = { score: null, method: null, winner: null };
type Want = { play: Partial<Record<keyof PublicExternalPlay, unknown>>; board: Record<string, unknown> | null; link: unknown };
const LIVE = { kind: "live" };
const FINAL = (score: string) => ({ kind: "final", score, noResult: false });

/** Every state a match on its extra games can be in, and how it got there. */
const STATES: [string, () => Promise<SeededGame>, Want][] = [
  [
    "waiting for game 2: the drawn board stays on screen",
    () => waiting(),
    {
      play: { status: "pending", gameNo: 2, decided: false, hold: null, result: null, tiebreak: { state: "waiting", winner: null, by: null, undecided: null, games: [GAME_1] } },
      board: { gameNo: 1, ply: 4, over: true, clockRunning: false, whiteSide: "home", lastMove: LINE[3], whiteMs: 550_000, blackMs: 540_000 },
      link: LIVE,
    },
  ],
  [
    "game 2 is made, nobody has moved: its own board, at its own clock",
    () => onGame2(0),
    {
      play: { status: "ready", gameNo: 2, hold: null, tiebreak: { state: "playing", winner: null, by: null, undecided: null, games: [GAME_1, { no: 2, clock: "5+3", ...NO_SCORE }] } },
      board: { gameNo: 2, ply: 0, over: false, whiteSide: "away", whiteMs: 300_000, blackMs: 300_000 },
      link: LIVE,
    },
  ],
  [
    "game 2 is played",
    () => onGame2(3),
    {
      play: { status: "live", gameNo: 2, tiebreak: { state: "playing", winner: null, by: null, undecided: null, games: [GAME_1, { no: 2, clock: "5+3", ...NO_SCORE }] } },
      board: { gameNo: 2, ply: 3, over: false, clockRunning: true, whiteSide: "away" },
      link: LIVE,
    },
  ],
  [
    "game 2 was drawn too: waiting for game 3, game 2's board on screen",
    async () => {
      const g = await onGame2(6);
      await drawCurrentGame(g);
      return g;
    },
    {
      play: { gameNo: 3, tiebreak: { state: "waiting", winner: null, by: null, undecided: null, games: [GAME_1, { ...GAME_1, no: 2, clock: "5+3" }] } },
      board: { gameNo: 2, ply: 6, over: true, whiteSide: "away" },
      link: LIVE,
    },
  ],
  [
    "game 2 is won by White, who is away in it: the match's score stays drawn",
    async () => {
      const g = await onGame2();
      await winCurrentGame(g, "white");
      return g;
    },
    {
      play: {
        gameNo: 2, decided: true, hold: null,
        result: { kind: "win", winner: "away", score: "½–½" },
        tiebreak: { state: "decided", winner: "away", by: "game", undecided: null, games: [GAME_1, { no: 2, clock: "5+3", score: "1–0", method: "checkmate", winner: "away" }] },
      },
      board: { gameNo: 2, ply: 4, over: true, whiteSide: "away" },
      link: FINAL("½–½"),
    },
  ],
  [
    "every game was drawn: the organiser decides",
    async () => {
      const g = await onGame2(4, "one");
      await drawCurrentGame(g);
      return g;
    },
    {
      play: {
        status: "needs_organiser", gameNo: 2, decided: false, hold: "tiebreak", result: null,
        tiebreak: { state: "organiser", winner: null, by: null, undecided: "all_drawn", games: [GAME_1, { ...GAME_1, no: 2, clock: "3+2" }] },
      },
      board: { gameNo: 2, ply: 4, over: true, clockRunning: false, whiteSide: "away" },
      link: FINAL(""),
    },
  ],
  [
    "the organiser decided it: home wins",
    async () => {
      const g = await onGame2(4, "one");
      await drawCurrentGame(g);
      await organiserSettles(g, "home");
      return g;
    },
    {
      play: {
        decided: true, hold: null, result: { kind: "win", winner: "home", score: "½–½" },
        tiebreak: { state: "decided", winner: "home", by: "organiser", undecided: null, games: [GAME_1, { ...GAME_1, no: 2, clock: "3+2" }] },
      },
      board: { gameNo: 2, over: true, clockRunning: false },
      link: FINAL("½–½"),
    },
  ],
  [
    "nobody was ready in time: the organiser decides, over the drawn board",
    async () => {
      const g = await waiting();
      await timeIsUp(g, 2, []);
      return g;
    },
    {
      play: { status: "needs_organiser", gameNo: 2, hold: "tiebreak", tiebreak: { state: "organiser", winner: null, by: null, undecided: "none_ready", games: [GAME_1] } },
      board: { gameNo: 1, ply: 4, over: true, whiteSide: "home" },
      link: FINAL(""),
    },
  ],
  [
    "only home was ready in time: home wins the match, over the drawn board",
    async () => {
      const g = await waiting();
      await timeIsUp(g, 2, ["home"]);
      return g;
    },
    {
      play: {
        gameNo: 2, decided: true, hold: null, result: { kind: "win", winner: "home", score: "½–½" },
        tiebreak: { state: "decided", winner: "home", by: "ready", undecided: null, games: [GAME_1] },
      },
      board: { gameNo: 1, ply: 4, over: true, whiteSide: "home" },
      link: FINAL("½–½"),
    },
  ],
  [
    "Lichess ended game 2 for cheating: the public reads that a result is to be confirmed, over a board whose clocks stand, and nothing of why",
    async () => {
      const g = await onGame2();
      await lichessEnds(g, { status: "cheat", winner: "white" });
      return g;
    },
    {
      play: { status: "needs_organiser", hold: "confirm", tiebreak: { state: "organiser", winner: null, by: null, undecided: null, games: [GAME_1, { no: 2, clock: "5+3", ...NO_SCORE }] } },
      board: { gameNo: 2, ply: 4, over: true, clockRunning: false },
      link: null,
    },
  ],
  [
    "Lichess ended the MAIN game for cheating: the same, and no extra game is spoken of",
    async () => {
      const g = await seedKnockoutGame({ extraGames: "two" });
      await lichessEnds(g, { status: "cheat", winner: "white" });
      return g;
    },
    { play: { status: "needs_organiser", hold: "confirm", tiebreak: null }, board: { gameNo: 1, ply: 4, over: true, clockRunning: false }, link: null },
  ],
  [
    "home won because away was not ready, and the organiser took that back and gave the match to away: it is the organiser's decision",
    async () => {
      const g = await waiting();
      await timeIsUp(g, 2, ["home"]);
      await takeBack(g, "core.forfeit");
      const { externalPlay } = await publicFixtureBoard(g.fixtureId);
      expect(externalPlay, "in between, nobody has won").toMatchObject({ decided: false, result: null, watch: { over: true }, tiebreak: { state: "organiser", winner: null, by: null } });
      await organiserSettles(g, "away");
      return g;
    },
    {
      play: { decided: true, hold: null, result: { kind: "win", winner: "away" }, tiebreak: { state: "decided", winner: "away", by: "organiser", undecided: null, games: [GAME_1] } },
      board: { gameNo: 1, ply: 4, over: true },
      link: FINAL("½–½"),
    },
  ],
  [
    "home won game 2, and the organiser took that back: the game keeps its result, its clocks stand, and nobody has won the match",
    async () => {
      const g = await onGame2();
      await lichessEnds(g, { status: "mate", winner: "black" });
      expect((await publicFixtureBoard(g.fixtureId)).externalPlay!.tiebreak, "premise: home had won").toMatchObject({ winner: "home", by: "game" });
      await takeBack(g, "boardgame.tiebreak");
      return g;
    },
    {
      play: {
        status: "finished", decided: false, hold: null, result: null,
        tiebreak: { state: "organiser", winner: null, by: null, undecided: null, games: [GAME_1, { no: 2, clock: "5+3", score: "0–1", method: "checkmate", winner: "home" }] },
      },
      board: { gameNo: 2, over: true, clockRunning: false },
      link: FINAL(""),
    },
  ],
  [
    "home won game 2, the organiser took that back and gave the match to away: it is the organiser's decision, and game 2 keeps its result",
    async () => {
      const g = await onGame2();
      await lichessEnds(g, { status: "mate", winner: "black" });
      await takeBack(g, "boardgame.tiebreak");
      await organiserSettles(g, "away");
      return g;
    },
    {
      play: {
        decided: true, hold: null, result: { kind: "win", winner: "away" },
        tiebreak: { state: "decided", winner: "away", by: "organiser", undecided: null, games: [GAME_1, { no: 2, clock: "5+3", score: "0–1", method: "checkmate", winner: "home" }] },
      },
      board: { gameNo: 2, over: true, clockRunning: false },
      link: FINAL("½–½"),
    },
  ],
  [
    "the draw was taken back while game 2 waited, and recorded again later: the organiser decides, and no player is said to have been late",
    async () => {
      const g = await waiting();
      await takeBack(g, "boardgame.result");
      await drawOnThePad(g);
      await timeIsUp(g, 2, []);
      return g;
    },
    {
      play: { status: "needs_organiser", gameNo: 2, hold: "tiebreak", tiebreak: { state: "organiser", winner: null, by: null, undecided: null, games: [GAME_1] } },
      board: { gameNo: 1, ply: 4, over: true },
      link: FINAL(""),
    },
  ],
  [
    "a player's Lichess link went while the board waits: no game goes on, so the organiser has it",
    async () => {
      const g = await waiting();
      await holdForOrganiser({ fixtureId: g.fixtureId, reason: "token_revoked", detail: "the away player's Lichess link is gone", seat: "white" });
      return g;
    },
    {
      play: { status: "needs_organiser", hold: "confirm", tiebreak: { state: "organiser", winner: null, by: null, undecided: null, games: [GAME_1] } },
      board: { gameNo: 1, over: true },
      link: null,
    },
  ],
];

/** Everything about the match that its public answer may not hold: each game's id at Lichess, both players' Lichess names, the organiser's own line. */
async function secretsOf(g: SeededGame): Promise<string[]> {
  const [row] = await sql<{ id: string | null; error: string | null }[]>`
    select challenge_id as id, last_error as error from fixture_external_play where fixture_id = ${g.fixtureId}`;
  const kept = await sql<{ id: string }[]>`select game_id as id from fixture_external_games where fixture_id = ${g.fixtureId}`;
  return [g.gameId, row!.id, row!.error, ...kept.map((k) => k.id), g.home.lichessId, g.away.lichessId].filter((x): x is string => x !== null && x !== "");
}
/** Why a board is held is the organiser's, and a camera or a cheating reason above all. */
const PRIVATE_WORDS = /lichess|cheat|fair|camera|video|token|revoked|last_error|needs_reason/i;

async function slugsOf(g: SeededGame) {
  const [at] = await sql<{ org: string; comp: string; div: string }[]>`
    select o.slug as org, c.slug as comp, d.slug as div from divisions d
      join competitions c on c.id = d.competition_id join organizations o on o.id = d.org_id where d.id = ${g.divisionId}`;
  return [at!.org, at!.comp, at!.div] as const;
}
const pageOf = async (g: SeededGame) => getPublicFixture(...(await slugsOf(g)), g.fixtureId);

describe.runIf(HAS_DB)("the public answer of a match on its extra games", () => {
  it.each(STATES)("%s", async (_label, reach, want) => {
    const g = await reach();
    const doc = await publicFixtureBoard(g.fixtureId);
    expect(doc.externalPlay).toMatchObject(want.play);
    if (want.board === null) expect(doc.externalPlay!.watch).toBeNull();
    else expect(doc.externalPlay!.watch).toMatchObject(want.board);
    expect((await loadDivisionWatch(g.divisionId)).links[g.fixtureId] ?? null, "the Fixtures list").toEqual(want.link);

    // What leaves the server, as it leaves it: the poll's answer, and the whole data of the page.
    const page = await pageOf(g);
    expect(page!.externalPlay, "the page and its poll say the same").toEqual(doc.externalPlay);
    const secrets = await secretsOf(g);
    expect(secrets.length, "anti-vacuity: the main game's id and both names, at least").toBeGreaterThanOrEqual(3);
    for (const [door, answer] of [["the poll", doc], ["the page", page]] as const) {
      const wire = JSON.stringify(answer);
      for (const secret of secrets) expect(wire, `${door}: ${secret}`).not.toContain(secret);
    }
    expect(JSON.stringify(doc), "the poll").not.toMatch(PRIVATE_WORDS);
    // The page also carries the division's own settings, and where it is played online is one of them. That is no secret, and is all it may say.
    const setting = '"onlinePlay":"lichess"';
    expect(JSON.stringify(page).split(setting).length - 1, "premise: the page carries the setting").toBeGreaterThan(0);
    expect(JSON.stringify(page).replaceAll(setting, ""), "the page").not.toMatch(PRIVATE_WORDS);
  });

  it("the division page and the match page both say the stage's extra games, not the rungs a board would play", async () => {
    const TWO = "two extra games after a draw (5+3, then 3+2), a match still level after that waits for the organiser";
    // Drawn, so the fixture's rules are frozen: the line is read from the stage all the same.
    const g = await waiting();
    const page = await pageOf(g);
    const format = page!.matchCentre.info.rows.find((r) => r.label.key === "matchCentre.info.format");
    expect(format?.value.params?.format).toMatch(new RegExp(`${TWO.replace(/[()+]/g, "\\$&")}$`));
    const { division, stages } = (await getPublicDivision(...(await slugsOf(g))))!;
    const [line] = stageFormatLines("boardgame", resolveLatestModule("boardgame"), division.config, stages);
    expect(rulesLineText(enPublic as never, line!.line)).toBe(TWO.charAt(0).toUpperCase() + TWO.slice(1));
  });

  /** The result of a match in every public place that words it, its winner and loser named W and L. */
  const publicWords = async (g: SeededGame, winner: "home" | "away" = "home") => {
    const { header, timeline } = (await pageOf(g))!.matchCentre;
    const poll = (await publicFixture(g.fixtureId)) as { match_centre: MatchCentreDocT };
    expect(poll.match_centre.header.statusLine, "the page and its poll say the same").toEqual(header.statusLine);
    const [orgSlug, compSlug] = await slugsOf(g);
    const card = (await loadCompetitionHub(orgSlug, compSlug, new Date()))!.matches.find((m) => m.fixtureId === g.fixtureId)!;
    const { fixtures } = (await getPublicDivision(...(await slugsOf(g))))!;
    const named = header.sides.map((s) => s.name);
    const [W, L] = winner === "home" ? named : [...named].reverse();
    const embed = await embedDivisionData(g.divisionId);
    const tile = (of: Parameters<typeof bracketForfeitWords>[0]) =>
      bracketForfeitWords(of, { [g[winner].entrantId]: W!, [g[winner === "home" ? "away" : "home"].entrantId]: L! }, forfeitCopyOf((k) => translate(enPublic as never, k)))
        .get(g.fixtureId)?.sentence;
    const say = (text: string | undefined) => text?.replace(W!, "W").replace(L!, "L");
    return {
      page: say(translate(enPublic as never, header.statusLine!.key, header.statusLine!.params)),
      timeline: timeline!.map((l) => say(translate(enPublic as never, l.text.key, l.text.params))),
      card: say(card.forfeit?.sentence ?? card.resultLine ?? undefined),
      tile: say(tile(fixtures)),
      widget: say(embed.ok ? tile(embed.data.fixtures) : embed.reason),
    };
  };

  it("while the match waits for its next game the page's card and the hub's are live, and once it waits for the organiser both say the winner is to be decided", async () => {
    const header = ({ live, statusLine }: MatchCentreDocT["header"]) => ({
      live, line: statusLine === null ? null : translate(enPublic as never, statusLine.key, statusLine.params),
    });
    const hubCard = async (g: SeededGame) => {
      const [orgSlug, compSlug] = await slugsOf(g);
      return (await loadCompetitionHub(orgSlug, compSlug, new Date()))!.matches.find((m) => m.fixtureId === g.fixtureId)!;
    };
    /** The match page's card, the hub's with the list it is filed under, the status the division page and the embed read, the word on a player's
     *  own page, and how many matches the competition's share image calls live. */
    const said = async (g: SeededGame) => {
      const card = await hubCard(g);
      const embed = await embedDivisionData(g.divisionId);
      const [orgSlug, compSlug] = await slugsOf(g);
      const lines = await readPlayerMatchLines(sql, { personId: g.home.personId, competitionId: g.competitionId, orgSlug, compSlug, locale: "en" });
      const statusIn = (fixtures: readonly { id: string; status: string }[]) => fixtures.find((f) => f.id === g.fixtureId)!.status;
      return {
        page: header((await pageOf(g))!.matchCentre.header),
        hub: { ...header(card.header), bucket: card.bucket },
        division: statusIn((await getPublicDivision(...(await slugsOf(g))))!.fixtures),
        embed: embed.ok ? statusIn(embed.data.fixtures) : embed.reason,
        player: lines.map((l) => l.result),
        shareImage: (await getPublicCompetition(orgSlug, compSlug))!.liveNow.length,
      };
    };
    const live = { page: { live: true, line: null }, hub: { live: true, line: null, bucket: "live" }, division: "in_play", embed: "in_play", player: ["live"], shareImage: 1 };
    const owed = { live: false, line: "Level — winner to be decided" };
    const g = await waiting();
    expect(await said(g)).toEqual(live);
    await timeIsUp(g, 2, []);
    expect(await said(g)).toEqual({ page: owed, hub: { ...owed, bucket: "completed" }, division: "needs_decision", embed: "needs_decision", player: [null], shareImage: 0 });
    // Switched to over the board, the match is played on there: it waits for nobody.
    const plays = (where: "lichess" | "off") => sql`update divisions set config = config || ${sql.json({ onlinePlay: where })} where id = ${g.divisionId}`;
    await plays("off");
    expect(await said(g)).toEqual(live);
    await plays("lichess");
    await organiserSettles(g, "home");
    expect((await said(g)).page.line).toContain("wins the match, by the organiser's decision");
    expect((await hubCard(g)).resultLine).toContain("wins the match, by the organiser's decision");
  });

  it("one player was not ready for the extra game in time: every public place says so, and a walkover given any other way still says who did not turn up", async () => {
    const g = await waiting();
    await timeIsUp(g, 2, ["home"]);
    const said = "W wins the match: L was not ready for the extra game in time";
    expect(await loadOverlayLiveData(g.fixtureId), "the stream overlay's own read").toMatchObject({ outcome: { reason: "walkover" }, not_ready: true });
    expect(await publicWords(g)).toMatchObject({ page: said, card: said, tile: said, widget: said, timeline: expect.arrayContaining(["L was not ready for the extra game in time"]) });
    // The same walkover, entered by a person: what the server wrote carries a key of its own, and this one does not.
    await sql`update score_events set idempotency_key = 'entered-by-hand' where fixture_id = ${g.fixtureId} and type = 'core.forfeit'`;
    const absent = "L didn't turn up — walkover";
    expect((await loadOverlayLiveData(g.fixtureId)).not_ready).toBeUndefined();
    expect(await publicWords(g)).toMatchObject({ page: absent, card: absent, tile: absent, widget: absent, timeline: expect.arrayContaining(["Walkover — L didn't turn up"]) });
  });

  it("won in an extra game: the match page and the hub card say who won the tie-break, and over the board which game it was", async () => {
    const g = await onGame2();
    await winCurrentGame(g, "black");
    expect(await publicWords(g)).toMatchObject({ page: "W won the tie-break", card: "W won the tie-break" });
    await sql`update divisions set config = config || '{"onlinePlay":"off"}' where id = ${g.divisionId}`;
    expect(await publicWords(g)).toMatchObject({ page: "W won on blitz tie-break", card: "W won on blitz tie-break" });
  });

  it("the organiser picks who wins a level match: the match page, its timeline, its poll and the hub card say who wins the match, and over the board who advanced", async () => {
    const says = async (g: SeededGame) => {
      const { header, timeline } = (await pageOf(g))!.matchCentre;
      const { statusLine } = header;
      const poll = (await publicFixture(g.fixtureId)) as { match_centre: MatchCentreDocT };
      expect(poll.match_centre.header.statusLine, "the page and its poll say the same").toEqual(statusLine);
      const winner = String(statusLine!.params!.winner);
      const settle = timeline!.find((l) => l.text.key.startsWith("timeline.core.settle"))!.text;
      const [orgSlug, compSlug] = await slugsOf(g);
      const card = (await loadCompetitionHub(orgSlug, compSlug, new Date()))!.matches.find((m) => m.fixtureId === g.fixtureId)!;
      return [translate(enPublic as never, statusLine!.key, statusLine!.params), translate(enPublic as never, settle.key, settle.params), card.resultLine!].map(
        (text) => text.replace(winner, "NAME"),
      );
    };
    const online = await waiting();
    await organiserSettles(online, "home");
    expect(await says(online)).toEqual([
      "NAME wins the match, by the organiser's decision",
      "Settled by organiser's decision — NAME wins the match",
      "NAME wins the match, by the organiser's decision",
    ]);
    const board = await waiting();
    await sql`update divisions set config = config || '{"onlinePlay":"off"}' where id = ${board.divisionId}`;
    await organiserSettles(board, "home");
    expect(await says(board)).toEqual([
      "NAME advanced by organiser decision",
      "Settled by organiser's decision — NAME advances",
      "NAME advanced by organiser decision",
    ]);
  });

  it("a match on its MAIN game has no tie-break to speak of", async () => {
    const g = await seedKnockoutGame({ extraGames: "two" });
    const { externalPlay } = await publicFixtureBoard(g.fixtureId);
    expect(externalPlay).toMatchObject({ status: "live", gameNo: 1, tiebreak: null, watch: { gameNo: 1, ply: 4 } });
  });

  it("a match won in its extra game whose copy never got to the history (the server stopped): the game is read off the row", async () => {
    const g = await onGame2();
    await winCurrentGame(g, "black");
    const gone = await sql`delete from fixture_external_games where fixture_id = ${g.fixtureId} and game_no = 2 returning game_id`;
    expect(gone.length, "premise: the copy was there").toBe(1);
    const { externalPlay } = await publicFixtureBoard(g.fixtureId);
    expect(externalPlay!.tiebreak).toMatchObject({ by: "game", winner: "home", games: [GAME_1, { no: 2, clock: "5+3", score: "0–1", winner: "home" }] });
  });

  it("the Fixtures list costs ONE statement however many of its boards are on an extra game, and a page's poll the four it always did", async () => {
    const cost = async (read: () => Promise<unknown>) => {
      const before = statementCount();
      await read();
      return statementCount() - before;
    };
    const costs: Record<number, number> = {};
    for (const boards of [1, 4]) {
      const r = await seedOnlineChessRound({ fixtures: boards });
      await sql`insert into stage_round_opens (stage_id, org_id, round_no, opened_at, opened_by) values (${r.stageId}, ${r.orgId}, 1, now(), ${r.ownerUserId})`;
      // Labelled SQL: a waiting row as `resetForNextGame` (extra-games.ts) leaves it, one per board.
      for (const b of r.boards) {
        await sql`insert into fixture_external_play (fixture_id, org_id, status, scheduled_at_basis, white_side, game_no, ready_by)
                  values (${b.fixtureId}, ${r.orgId}, 'pending', now(), 'away', 2, now() + interval '5 minutes')`;
      }
      let links: Record<string, unknown> = {};
      costs[boards] = await cost(async () => ({ links } = await loadDivisionWatch(r.divisionId)));
      expect(Object.values(links), `${boards} boards, every one waiting`).toEqual(r.boards.map(() => LIVE));
    }
    expect(costs).toEqual({ 1: 1, 4: 1 });
    const g = await seedKnockoutGame({ extraGames: "two" });
    const polls: Record<string, number> = {};
    const poll = async (when: string) => {
      // What the scoring door still does after its answer (it tells the pages of the change) is not the poll's: let it finish first.
      for (let was = -1; was !== statementCount(); ) {
        was = statementCount();
        await new Promise((r) => setTimeout(r, 200));
      }
      polls[when] = await cost(() => publicFixtureBoard(g.fixtureId));
    };
    await poll("the main game");
    await drawCurrentGame(g);
    await poll("the wait");
    await putGameOnFile(g);
    await poll("game 2");
    await lichessEnds(g, { status: "mate", winner: "black" });
    await poll("won");
    await takeBack(g, "boardgame.tiebreak");
    await poll("the win taken back");
    expect(polls, "four before the extra games were read, and four in every state of them").toEqual({
      "the main game": 4, "the wait": 4, "game 2": 4, won: 4, "the win taken back": 4,
    });
  });
});
