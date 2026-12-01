// Swiss per-round facts reach the pairer, on Postgres, through the REAL Generate / Pair next (`generateStageFixtures` ->
// `swissGen` -> the engine's `pairRound`). Engine 11.1 X-SW-32; FIDE C.04.3 (1 Feb 2026) Art. 1.4.2-1.4.4, [C7], [C14]-[C21].
//
// What this replaces: PR #1291 handed `pairRound` a downfloat COUNT per entrant (`history.floats`, deprecated by the engine
// since 11.1). A count cannot say WHICH round an entrant floated in, so [C14]/[C16] (the previous round, the one before) and
// the up/down split could not apply, and it never counted what FIDE Art. 1.4.3 does: a pairing-allocated bye and a forfeit
// win are downfloats. The pairer now takes the facts of every earlier round (`history.rounds`: each board with both sides'
// score before it, who won a board nobody played, the round's bye) and derives the floats itself.
//
// Every expected value is derived by hand from the FIDE criterion and the engine's rule row X-SW-32, over scores taken from
// the sport's DECLARED points rule applied to the recorded results (`earned`) - never from `swissGen`, `stageTablePoints` or a
// run of the new engine path. The history the engine was handed is read through a spy on `pairRound` (precedent:
// swiss-score-groups.test.ts). The OLD producer ("today") is replayed over the same stored stage: the same `played`,
// `colours` and `byes` plus the float COUNT as PR #1291 defined it, handed to the same engine with the same constraints.
//
// Sports: badminton (a set sport, win 2), chess (boardgame: half-points, draws, colours on) and ice hockey (IIHF, win 3).
//
// A points adjustment is in a round's score only when it was written before that round was paired: its ledger row's
// `division_events.seq` below the round's newest pairing row's (both rows of one per-division counter, taken under the
// division lock). An adjustment written later moved the table AFTER those boards were seated, so it cannot have made them
// unequal - the facts carry the score each round was PAIRED on.
import { afterAll, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { sql } from "@/lib/db";
import { builtinModules } from "@seazn/engine/sports";
import type { AnySportModule } from "@seazn/engine/sport";
import { swissDrawFactsOf, type PointsRule } from "@seazn/engine/competition";
import { pairKey, pairRound, type SwissConstraints, type SwissHistory, type SwissRoundFacts, type SwissStanding } from "@seazn/engine/scheduling";
import type { AuthCtx } from "@/server/api-v1/auth";
import { post } from "@/server/engine-db/__tests__/helpers/w2b-rig";
import { createCompetition } from "../competitions";
import { createDivision } from "../divisions";
import { createEntrants } from "../entrants";
import { adjustPoints } from "../points-adjustments";
import { startDivision } from "../schedule";
import { putStageRules } from "../stage-rules";
import { createStages, generateStageFixtures, unpairSwissRound } from "../stages";
import { withdrawEntrantCascade } from "../withdrawal";
import { seedOrg } from "./_seed";

const HAS_DB = !!process.env.DATABASE_URL;

afterAll(async () => {
  if (!HAS_DB) return;
  const globalForDb = globalThis as { _sql?: { end(): Promise<void> } };
  const client = globalForDb._sql;
  globalForDb._sql = undefined;
  await client?.end();
});

// ─── The rig ────────────────────────────────────────────────────────────────────────────────────────────────────────

interface Board {
  id: string;
  round_no: number;
  seq_in_round: number;
  status: string;
  home_entrant_id: string | null;
  away_entrant_id: string | null;
  outcome: { kind?: string; winner?: string } | null;
}

interface Sport {
  key: "badminton" | "boardgame" | "icehockey";
  variant: string;
  config: Record<string, unknown>;
  /** The scorer's ordinary result: `winner` wins the board outright. */
  win(auth: AuthCtx, board: Board, winner: string): Promise<void>;
}

const SPORTS: Sport[] = [
  {
    key: "badminton",
    variant: "bwf",
    config: {},
    async win(auth, b, winner) {
      await post(auth, b.id, "core.start");
      for (let i = 0; i < 2; i++) {
        await post(auth, b.id, "badminton.game.summary", winner === b.home_entrant_id ? { home: 21, away: 10 } : { home: 10, away: 21 });
      }
    },
  },
  {
    key: "boardgame",
    variant: "classical",
    config: { chess: true },
    async win(auth, b, winner) {
      await post(auth, b.id, "core.start");
      await post(auth, b.id, "boardgame.result", { winner, method: "resign" });
    },
  },
  {
    key: "icehockey",
    variant: "iihf",
    config: {},
    async win(auth, b, winner) {
      await post(auth, b.id, "core.start");
      await post(auth, b.id, "icehockey.goal", { by: winner });
      for (const to of ["P2", "P3", "FT"]) await post(auth, b.id, "icehockey.period.advance", { to });
    },
  },
];
const sportOf = (key: Sport["key"]): Sport => SPORTS.find((s) => s.key === key)!;

async function drawChess(auth: AuthCtx, b: Board): Promise<void> {
  await post(auth, b.id, "core.start");
  await post(auth, b.id, "boardgame.result", { winner: null, method: "agreement" });
}

const moduleOf = (key: string): AnySportModule => {
  const m = builtinModules.find((x) => x.key === key);
  if (m === undefined) throw new Error(`no sport ${key}`);
  return m as AnySportModule;
};

/** The sport's DECLARED Swiss points rule under its variant. */
function declaredRule(sport: Sport): PointsRule {
  const m = moduleOf(sport.key);
  return m.tablePointsRule(m.configSchema.parse(m.variants[sport.variant]), "swiss");
}

/** What a bye pays under `rule` (X-SW-5): a set sport's clean sweep, else the win - or the forfeit row where one is set. */
function byePoints(sport: Sport, rule: PointsRule): number {
  const m = moduleOf(sport.key);
  const facts = swissDrawFactsOf(m, m.configSchema.parse(m.variants[sport.variant]));
  if (rule.forfeit !== undefined) return rule.forfeit.winnerPoints;
  if (rule.bySetScore === undefined) return rule.win.regulation;
  const pair = rule.bySetScore[`${facts.setsToWin}-0`] ?? rule.bySetScore["*"];
  if (pair === undefined) throw new Error("premise: a set-score rule names its clean sweep or a catch-all");
  return pair[0];
}

interface Rig {
  sport: Sport;
  auth: AuthCtx;
  divisionId: string;
  stageId: string;
  /** "P1".."Pn" -> entrant id. */
  id: (name: string) => string;
  nameOf: (id: string | null | undefined) => string;
  /** The organiser's Add after Start (a late player): registers `name` at `seed` and remembers its id. */
  addPlayer: (name: string, seed: number) => Promise<void>;
}

/** Players P1..Pn seeded 1..n, one Swiss stage of `rounds` rounds (extra stage config and table rules when given), started. */
async function startedSwiss(
  sport: Sport,
  opts: { players: number; rounds: number; config?: Record<string, unknown>; tiebreakers?: string[] },
): Promise<Rig> {
  const { auth } = await seedOrg("pro");
  const comp = await createCompetition(auth, {
    ends_on: "2030-12-31",
    name: "Swiss facts " + randomUUID().slice(0, 6),
    visibility: "private",
    branding: {},
  });
  const division = await createDivision(auth, comp.id, {
    name: "Open",
    slug: "open-" + randomUUID().slice(0, 6),
    sport_key: sport.key,
    variant_key: sport.variant,
    config: {},
  });
  const kind = moduleOf(sport.key).entrantModel?.defaultKind ?? "individual";
  const entrants = await createEntrants(
    auth,
    division.id,
    Array.from({ length: opts.players }, (_, i) => ({ kind, display_name: `P${i + 1}`, seed: i + 1, members: [] })),
  );
  const [stage] = await createStages(auth, division.id, {
    seq: 1,
    kind: "swiss",
    name: "Swiss",
    config: { rounds: opts.rounds, ...sport.config, ...(opts.config ?? {}) },
    progression: null,
  });
  if (opts.tiebreakers !== undefined) await putStageRules(auth, stage!.id, { tiebreakers: opts.tiebreakers } as never);
  await startDivision(auth, division.id);
  const idOf = new Map(entrants.map((e) => [e.display_name, e.id]));
  return {
    sport,
    auth,
    divisionId: division.id,
    stageId: stage!.id,
    id: (name) => {
      const v = idOf.get(name);
      if (v === undefined) throw new Error(`rig: no entrant ${name}`);
      return v;
    },
    nameOf: (v) => {
      if (!v) return "-";
      for (const [name, x] of idOf) if (x === v) return name;
      return v;
    },
    addPlayer: async (name, seed) => {
      const [added] = await createEntrants(auth, division.id, [{ kind, display_name: name, seed, members: [] }]);
      idOf.set(name, added!.id);
    },
  };
}

const allRows = (stageId: string) =>
  sql<Board[]>`
    select id, round_no, seq_in_round, status, home_entrant_id, away_entrant_id, outcome from fixtures
    where stage_id = ${stageId} order by round_no, seq_in_round`;

const twoSeated = (b: Board): boolean => b.home_entrant_id !== null && b.away_entrant_id !== null;

/** A round's boards as unordered name pairs, sorted ("P1-P4"), and its bye holder's name, if any. */
async function seatsOf(r: Rig, round: number): Promise<{ boards: string[]; bye: string | null }> {
  const rows = (await allRows(r.stageId)).filter((f) => f.round_no === round);
  const boards = rows
    .filter(twoSeated)
    .map((f) => [r.nameOf(f.home_entrant_id), r.nameOf(f.away_entrant_id)].sort((a, b) => Number(a.slice(1)) - Number(b.slice(1))).join("-"))
    .sort();
  const bye = rows.find((f) => f.home_entrant_id !== null && f.away_entrant_id === null);
  return { boards, bye: bye ? r.nameOf(bye.home_entrant_id) : null };
}

/** The board of `round` that seats both `a` and `b`. */
async function boardOf(r: Rig, round: number, a: string, b: string): Promise<Board> {
  const want = [r.id(a), r.id(b)].sort().join("|");
  const board = (await allRows(r.stageId)).find(
    (f) => f.round_no === round && twoSeated(f) && [f.home_entrant_id!, f.away_entrant_id!].sort().join("|") === want,
  );
  if (board === undefined) throw new Error(`rig: no ${a}-${b} board in round ${round}`);
  return board;
}

interface Spied {
  standings: SwissStanding[];
  history: SwissHistory;
  constraints: SwissConstraints;
}

/** Pair the next round, reading what the engine was handed. */
async function pairSpied(r: Rig): Promise<Spied> {
  const engine = await import("@seazn/engine/scheduling");
  const spy = vi.spyOn(engine, "pairRound");
  try {
    await generateStageFixtures(r.auth, r.stageId);
    expect(spy.mock.calls.length, "anti-vacuity: the Pair called the engine once").toBe(1);
    const [standings, history, constraints] = spy.mock.calls[0]!;
    return { standings: [...standings], history, constraints: constraints ?? {} };
  } finally {
    spy.mockRestore();
  }
}

/** The points each entrant has EARNED in rounds 1..`through`, off the recorded rows under the sport's DECLARED rule - a
 *  decided win or an award pays the winner the rule's win (a bye its clean-sweep win), a draw pays each side the draw. */
async function earned(r: Rig, through: number): Promise<Map<string, number>> {
  const rule = declaredRule(r.sport);
  const out = new Map<string, number>();
  const add = (v: string, n: number) => out.set(v, (out.get(v) ?? 0) + n);
  for (const f of (await allRows(r.stageId)).filter((row) => row.round_no <= through)) {
    if (f.status !== "decided" && f.status !== "forfeited") continue;
    const o = f.outcome;
    if ((o?.kind === "win" || o?.kind === "award") && o.winner) add(o.winner, f.away_entrant_id === null ? byePoints(r.sport, rule) : rule.win.regulation);
    else if (o?.kind === "draw" && twoSeated(f)) {
      if (rule.draw == null) throw new Error("rig: this rule pays no draw");
      add(f.home_entrant_id!, rule.draw);
      add(f.away_entrant_id!, rule.draw);
    }
  }
  return out;
}

type Side = "home" | "away" | "none";

interface Oracle {
  /** The facts the engine is owed before round `target`, one entry per earlier round, oldest first. */
  rounds: SwissRoundFacts[];
  /** How many boards it read (anti-vacuity). */
  boards: number;
}

/**
 * The ORACLE for `history.rounds` before round `target`, by the engine's declaration (SwissRoundFacts): for every earlier round,
 * every two-seated board with each side's score going INTO that round - `earned` through the round before, plus any points
 * adjustment named in `adjustments` (by hand, from the round it is in force) - the side that won a board the rig walked over
 * (`forfeits`: fixture id -> the side), and the round's bye. Nothing here calls the builder or the engine.
 */
async function oracleRounds(
  r: Rig,
  target: number,
  opts: { forfeits?: ReadonlyMap<string, Side>; adjustments?: { round: number; name: string; delta: number }[] } = {},
): Promise<Oracle> {
  const rows = await allRows(r.stageId);
  const rounds: SwissRoundFacts[] = [];
  let boards = 0;
  for (let round = 1; round < target; round++) {
    const before = await earned(r, round - 1);
    const score = (id: string): number =>
      (before.get(id) ?? 0) + (opts.adjustments ?? []).filter((a) => r.id(a.name) === id && a.round <= round).reduce((s, a) => s + a.delta, 0);
    const mine = rows.filter((f) => f.round_no === round);
    const facts: SwissRoundFacts = {
      boards: mine.filter(twoSeated).map((f) => {
        boards++;
        const forfeit = opts.forfeits?.get(f.id);
        return {
          home: f.home_entrant_id!,
          away: f.away_entrant_id!,
          homeScore: score(f.home_entrant_id!),
          awayScore: score(f.away_entrant_id!),
          ...(forfeit === undefined ? {} : { forfeit }),
        };
      }),
    };
    const bye = mine.find((f) => f.home_entrant_id !== null && f.away_entrant_id === null);
    rounds.push(bye === undefined ? facts : { ...facts, bye: bye.home_entrant_id! });
  }
  return { rounds, boards };
}

/** Facts as readable, order-free rows: "P1-P3 (2:0)" - the two names in seed order with their scores going in, a forfeit named by
 *  the side that WON it ("forfeit P4", or "forfeit none" for a double forfeit) - and the round's bye. */
const readable = (r: Rig, rounds: readonly SwissRoundFacts[] | undefined) =>
  (rounds ?? []).map((round) => ({
    boards: round.boards
      .map((b) => {
        const [first, second] = [r.nameOf(b.home), r.nameOf(b.away)].map((n, i) => ({ n, score: i === 0 ? b.homeScore : b.awayScore }));
        const [x, y] = Number(first!.n.slice(1)) <= Number(second!.n.slice(1)) ? [first!, second!] : [second!, first!];
        const won = b.forfeit === undefined ? "" : ` forfeit ${b.forfeit === "none" ? "none" : b.forfeit === "home" ? r.nameOf(b.home) : r.nameOf(b.away)}`;
        return `${x.n}-${y.n} (${x.score}:${y.score})${won}`;
      })
      .sort(),
    bye: round.bye === undefined ? null : r.nameOf(round.bye),
  }));

/** The OLD producer's float COUNT (PR #1291, `swissFloatHistory`): per entrant, how many earlier rounds it was the higher side of a
 *  two-seated board whose sides came in on different scores. A bye is no board; a forfeit is whatever its scores say. */
async function todaysFloatCounts(r: Rig, target: number): Promise<Map<string, number>> {
  const floats = new Map<string, number>();
  for (let round = 1; round < target; round++) {
    const before = await earned(r, round - 1);
    for (const f of (await allRows(r.stageId)).filter((row) => row.round_no === round && twoSeated(row))) {
      const [h, a] = [before.get(f.home_entrant_id!) ?? 0, before.get(f.away_entrant_id!) ?? 0];
      if (h === a) continue;
      const down = h > a ? f.home_entrant_id! : f.away_entrant_id!;
      floats.set(down, (floats.get(down) ?? 0) + 1);
    }
  }
  return floats;
}

/** The SAME engine, constraints and stored stage, handed `history` instead: what it seats, as `seatsOf` reads a stored round. */
function replay(r: Rig, spied: Spied, history: SwissHistory): { boards: string[]; bye: string | null } {
  const res = pairRound(spied.standings, history, spied.constraints);
  if (!res.ok) throw new Error(`rig: the replay was refused: ${res.reason}`);
  const key = (a: string, b: string) => [r.nameOf(a), r.nameOf(b)].sort((x, y) => Number(x.slice(1)) - Number(y.slice(1))).join("-");
  return { boards: res.pairings.map((p) => key(p.home, p.away)).sort(), bye: res.bye === undefined ? null : r.nameOf(res.bye) };
}

/** What today's producer (PR #1291: the float COUNT, no per-round facts) makes the same engine seat for the same stored stage. */
async function pairedAsToday(r: Rig, spied: Spied, target: number) {
  const { played, colours, byes } = spied.history;
  return replay(r, spied, { played, colours, byes, floats: await todaysFloatCounts(r, target) });
}

/** What a pairer handed no float history at all seats - the defect before #1291. */
function pairedWithoutFloats(r: Rig, spied: Spied) {
  const { played, colours, byes } = spied.history;
  return replay(r, spied, { played, colours, byes });
}

// The base rig - six seeded players, three rounds, no draws. Every pairing below is hand-derived from the engine's declared
// rules (scheduling/swiss.ts header: order by score then seed; a score group pairs by fold; an odd group floats ONE down, the
// lowest-ranked among those the float criteria leave, P-Q1; a floater meets the top of the group below that it has not met)
// and from FIDE C.04.3 C14.
//   Round 1 (everyone on 0, fold): P1-P4, P2-P5, P3-P6. Results: P1, P2 and P6 win.
//   Round 2: the winners' group {P1, P2, P6} is odd and nobody has floated, so its lowest-ranked, P6, floats down; P6 has met
//            P3, so it meets P4; P1-P2; P3-P5. Results: P1 beats P2, P4 beats P6, P3 beats P5.
//   Round 3: P1 alone on two wins floats into the one-win group {P2, P3, P4, P6}, which then holds five, so one of its four
//            residents must float down to P5. P6 floated down in round 2: C14 says not P6 when another resident can go, and
//            the engine's rule takes the lowest-ranked of the rest - P4. P4 meets P5; P1 has met P2, so P1 meets P3; P2 meets
//            P6. Round 3 is P1-P3, P2-P6, P4-P5.
//            Without the history every resident reads as never floated and P6, the group's lowest-ranked, floats down a
//            second round running: P1-P3, P2-P4, P5-P6.
const ROUND_ONE = ["P1-P4", "P2-P5", "P3-P6"];
const ROUND_TWO = ["P1-P2", "P3-P5", "P4-P6"];
const ROUND_THREE = ["P1-P3", "P2-P6", "P4-P5"];
const ROUND_THREE_WITHOUT_HISTORY = ["P1-P3", "P2-P4", "P5-P6"];

/** Rounds 1 and 2 of the base rig, with the results above, asserting each round's seats on the way. `walkover` decides the
 *  round-2 P4-P6 board as a walkover (P6 does not show) instead of a played win. Returns round 2's spied Pair. */
async function playBaseRoundsOneAndTwo(r: Rig, opts: { walkover?: boolean } = {}): Promise<Spied> {
  await generateStageFixtures(r.auth, r.stageId); // Pair round 1
  expect((await seatsOf(r, 1)).boards, "premise: round 1 folds the seeds").toEqual(ROUND_ONE);
  await r.sport.win(r.auth, await boardOf(r, 1, "P1", "P4"), r.id("P1"));
  await r.sport.win(r.auth, await boardOf(r, 1, "P2", "P5"), r.id("P2"));
  await r.sport.win(r.auth, await boardOf(r, 1, "P3", "P6"), r.id("P6"));

  const two = await pairSpied(r); // Pair round 2
  expect((await seatsOf(r, 2)).boards, "round 2: P6, the odd winners' group's lowest-ranked, floats down to P4").toEqual(ROUND_TWO);
  await r.sport.win(r.auth, await boardOf(r, 2, "P1", "P2"), r.id("P1"));
  const p4p6 = await boardOf(r, 2, "P4", "P6");
  if (opts.walkover) await post(r.auth, p4p6.id, "core.forfeit", { by: r.id("P6"), reason: "walkover" });
  else await r.sport.win(r.auth, p4p6, r.id("P4"));
  await r.sport.win(r.auth, await boardOf(r, 2, "P3", "P5"), r.id("P3"));
  return two;
}

/** The side of `board` that `winner` holds - what a forfeit's marker must name. */
const sideOf = (board: Board, winner: string): Side => (board.home_entrant_id === winner ? "home" : "away");

// ─── Per-round facts ────────────────────────────────────────────────────────────────────────────────────────────────

describe.runIf(HAS_DB)("Swiss per-round facts reach the pairer (engine SwissHistory.rounds; X-SW-32, FIDE C.04.3 C14-C21)", () => {
  for (const sport of SPORTS) {
    it(`a bye is a downfloat: round 2 does not float the player who had round 1's bye again (${sport.key})`, async () => {
      // Five players, three rounds. Hand derivation:
      //   Round 1 (all on 0): the odd field gives the bye to the lowest eligible whose removal leaves a pairable rest - P5 - and
      //            the rest folds: P1-P3, P2-P4. Results: P1 beats P3, P2 beats P4. P5's bye pays the win, so P1, P2, P5 lead.
      //   Round 2: bye candidates, lowest score first: P4 (rank 4), then P3 - P4 sits out (P5 may not: P-A4). The leaders
      //            {P1, P2, P5} are odd, so one floats down to P3. FIDE Art. 1.4.3: the bye P5 had in round 1 WAS a downfloat, so
      //            C14 (minimise the resident downfloaters who downfloated the previous round) floats P1 or P2, not P5; the
      //            engine's order takes the lowest-ranked of the two: P2 floats to P3, P1 meets P5.
      //            Round 2 is P1-P5, P2-P3, bye P4.
      //   Today's producer sends no float for a bye (it counts played boards only), so every leader reads as never floated and
      //            the group's lowest-ranked, P5, floats down again: P1-P2, P3-P5, bye P4.
      const r = await startedSwiss(sport, { players: 5, rounds: 3 });
      // The empty case first: round 1 has no earlier round, and the pairer is told so (an empty list, not no list).
      const one = await pairSpied(r);
      expect(one.history.rounds, "round 1 is handed an EMPTY list of rounds").toEqual([]);
      expect([...one.history.played], "and nothing has met").toEqual([]);
      const seats1 = await seatsOf(r, 1);
      expect(seats1, "premise: P5 takes round 1's bye and the rest fold").toEqual({ boards: ["P1-P3", "P2-P4"], bye: "P5" });

      await r.sport.win(r.auth, await boardOf(r, 1, "P1", "P3"), r.id("P1"));
      await r.sport.win(r.auth, await boardOf(r, 1, "P2", "P4"), r.id("P2"));
      const level = await earned(r, 1);
      expect([level.get(r.id("P1")), level.get(r.id("P2"))], "premise: the bye pays the win, so P5 stands level with the winners").toEqual([
        level.get(r.id("P5")),
        level.get(r.id("P5")),
      ]);
      expect(level.get(r.id("P5")), "and that is more than nothing").toBeGreaterThan(0);

      const two = await pairSpied(r);
      const oracle = await oracleRounds(r, 2);
      expect(oracle.boards, "anti-vacuity: the oracle read round 1's two boards").toBe(2);
      expect(readable(r, two.history.rounds), "round 2 is handed round 1's facts, with P5's bye in them").toEqual(readable(r, oracle.rounds));
      expect(readable(r, two.history.rounds)[0]!.bye, "premise: the bye is named").toBe("P5");
      const seats2 = await seatsOf(r, 2);
      expect(seats2, "round 2 floats P2, not P5 a second round running (C14)").toEqual({ boards: ["P1-P5", "P2-P3"], bye: "P4" });
      // differential: today P1-P2, P3-P5 (bye P4)
      const today = await pairedAsToday(r, two, 2);
      expect(today, "today's producer, replayed over the same stored stage").toEqual({ boards: ["P1-P2", "P3-P5"], bye: "P4" });
      expect(seats2.boards, "the pairings CHANGED").not.toEqual(today.boards);
    }, 240_000);
  }

  for (const sport of SPORTS) {
    it(`a stage where nothing changes: the previous round's float was a PLAYED board's, so the facts seat what the count did (${sport.key})`, async () => {
      // The base rig (header): round 2 floated P6 down on a PLAYED board, which the old count already carried, so the new facts
      // must agree with it and the pairing must not move.
      const r = await startedSwiss(sport, { players: 6, rounds: 3 });
      await playBaseRoundsOneAndTwo(r);
      const three = await pairSpied(r);
      const oracle = await oracleRounds(r, 3);
      expect(oracle.boards, "anti-vacuity: the oracle read rounds 1 and 2, three boards each").toBe(6);
      expect(readable(r, three.history.rounds), "round 3 is handed rounds 1 and 2").toEqual(readable(r, oracle.rounds));
      const seats = await seatsOf(r, 3);
      expect(seats.boards, "round 3 floats P4, not P6 a second round running (C14)").toEqual(ROUND_THREE);
      // differential: today the same boards - nothing changes for this stage
      expect((await pairedAsToday(r, three, 3)).boards, "today's producer seats the same round").toEqual(ROUND_THREE);
      expect(pairedWithoutFloats(r, three).boards, "and the history-less pairer would not").toEqual(ROUND_THREE_WITHOUT_HISTORY);
    }, 240_000);
  }

  it("a second Pair of round 3 (Unpair, then Pair) is handed the same facts and seats the same boards", async () => {
    // single-sport: Unpair/Pair is sport-blind; the sweeps above already move the points unit.
    const r = await startedSwiss(sportOf("badminton"), { players: 6, rounds: 3 });
    await playBaseRoundsOneAndTwo(r);
    const first = await pairSpied(r);
    expect((await seatsOf(r, 3)).boards, "rig: round 3 as derived").toEqual(ROUND_THREE);
    expect((await unpairSwissRound(r.auth, r.stageId)).round, "rig: Unpair cleared round 3").toBe(3);
    expect((await seatsOf(r, 3)).boards, "rig: round 3 holds no board after the Unpair").toEqual([]);
    const second = await pairSpied(r);
    expect(readable(r, second.history.rounds), "the same facts on the second Pair").toEqual(readable(r, first.history.rounds));
    expect(second.history.rounds!.length, "anti-vacuity: and they hold rounds 1 and 2").toBe(2);
    expect([...second.history.played].sort(), "and the same meetings").toEqual([...first.history.played].sort());
    expect((await seatsOf(r, 3)).boards, "and the same round 3").toEqual(ROUND_THREE);
  }, 180_000);

  it("a forfeit WIN is a downfloat, a forfeit LOSS floats nobody, and the pair has not met (round 3 floats P6, not P4)", async () => {
    // single-sport: what a walkover pays is the sport's forfeit rule; badminton's declares none, so the walkover pays the
    // win and every score - and so every score group - is the played rig's.
    // Hand derivation: the base rig, but round 2's P4-P6 board is a walkover to P4 (P6 does not show).
    //   Round 3: scores P1 4; P2, P3, P4, P6 2; P5 0. P1 floats into the middle group, which then holds five, so one resident
    //            floats down to P5. FIDE Art. 1.4.3: P4's forfeit WIN was a downfloat, and P6's forfeit loss was none. C14 floats a
    //            resident who did NOT downfloat in round 2. P5 has met P2 and P3, so the floater is P4 or P6 - P6. P1 has met P4 and
    //            P2, so it meets P3; P2 takes P4 (P2 has not met P4: round 1 was P2-P5). P5 meets P6.
    //            Round 3 is P1-P3, P2-P4, P5-P6.
    //   Today's producer counted the walkover as a float for P6 (paired on 2 against 0) and for nobody else, so it floats P4:
    //            P1-P3, P2-P6, P4-P5.
    const r = await startedSwiss(sportOf("badminton"), { players: 6, rounds: 3 });
    expect(declaredRule(r.sport).forfeit, "premise: no forfeit row, so the walkover pays the win").toBeUndefined();
    await playBaseRoundsOneAndTwo(r, { walkover: true });
    const p4p6 = await boardOf(r, 2, "P4", "P6");
    expect(p4p6.outcome, "rig: the board is a walkover to P4").toMatchObject({ kind: "award", winner: r.id("P4") });

    const three = await pairSpied(r);
    expect(three.history.played.has(pairKey(r.id("P4"), r.id("P6"))), "premise: an unplayed pair has not met (X-SW-15)").toBe(false);
    const oracle = await oracleRounds(r, 3, { forfeits: new Map([[p4p6.id, sideOf(p4p6, r.id("P4"))]]) });
    expect(oracle.boards, "anti-vacuity: six boards read").toBe(6);
    expect(readable(r, three.history.rounds), "the facts name the walkover's WINNER's side").toEqual(readable(r, oracle.rounds));
    expect(
      three.history.rounds![1]!.boards.filter((b) => b.forfeit !== undefined).length,
      "positive pair: exactly one board of round 2 carries a forfeit marker",
    ).toBe(1);
    const seats = await seatsOf(r, 3);
    expect(seats.boards, "round 3 floats P6, not P4: P4's forfeit win was last round's downfloat").toEqual(["P1-P3", "P2-P4", "P5-P6"]);
    // differential: today P1-P3, P2-P6, P4-P5
    expect((await pairedAsToday(r, three, 3)).boards, "today's producer, replayed over the same stored stage").toEqual(ROUND_THREE);
    expect(seats.boards, "the pairings CHANGED").not.toEqual(ROUND_THREE);
  }, 180_000);

  it("rank_adjacent (the Swiss stage of Swiss Playoff and Swiss Knockout) reads the facts too", async () => {
    // single-sport: rank_adjacent changes only the partner order inside a score group (engine `orderCandidates`); who floats
    // out of an odd group is the same score-group pass, so badminton's rig is enough. The stage's order is `points` alone,
    // so a tie on points falls to the seed (engine tiebreakers, "seed then id") and the rank order is the seed order the
    // derivation above uses - never a lots draw.
    const r = await startedSwiss(sportOf("badminton"), {
      players: 6,
      rounds: 3,
      config: { pairing: "rank_adjacent" }, // the Swiss stage format-templates.ts builds for swiss_playoff / swiss_knockout
      tiebreakers: ["points"],
    });
    // Round 2 and 3 by rank_adjacent: the winners' group P1, P2 pairs neighbours P1-P2 either way, and every other board is
    // forced (a floater, or the last two), so the derived seats are the fold rig's.
    await playBaseRoundsOneAndTwo(r);
    const three = await pairSpied(r);
    const group = three.standings.filter((s) => s.score === three.standings.find((x) => x.entrantId === r.id("P2"))!.score);
    expect(group.map((s) => r.nameOf(s.entrantId)).sort(), "premise: the one-win group").toEqual(["P2", "P3", "P4", "P6"]);
    expect(
      [...group].sort((a, b) => a.rank - b.rank).map((s) => r.nameOf(s.entrantId)),
      "premise: the group's rank order is the seed order (a points-only table falls to the seed)",
    ).toEqual(["P2", "P3", "P4", "P6"]);
    expect(three.constraints.pairing, "premise: this Pair ran rank_adjacent").toBe("rank_adjacent");
    expect(readable(r, three.history.rounds), "the facts reach a rank_adjacent Pair").toEqual(readable(r, (await oracleRounds(r, 3)).rounds));
    expect(three.history.rounds!.length, "anti-vacuity: rounds 1 and 2").toBe(2);
    expect((await seatsOf(r, 3)).boards, "round 3 floats P4, not P6").toEqual(ROUND_THREE);
  }, 180_000);

  it("a points adjustment written after round 2 was paired is in neither earlier round's score", async () => {
    // single-sport: the cut is by ledger order, sport-blind; badminton's base rig is enough.
    // Hand derivation: the base rig (above) through round 2, then P3 is adjusted -1 BEFORE round 3 is paired. Rounds 1 and 2
    // were paired before the adjustment was written, so neither round's boards could have been unequal because of it: round
    // 1 was all level, and round 2's P3-P5 board was level on 0:0 (P3 is not at -1 going into it).
    // Counting the adjustment in every earlier round's score instead puts P3 at -1 going into round 2: the board reads -1:0.
    const r = await startedSwiss(sportOf("badminton"), { players: 6, rounds: 3 });
    await playBaseRoundsOneAndTwo(r);
    await adjustPoints(r.auth, r.stageId, { entrant_id: r.id("P3"), delta: -1, reason: "Late to court" });

    const three = await pairSpied(r);
    const p3 = three.standings.find((s) => s.entrantId === r.id("P3"))?.score;
    const p3Earned = (await earned(r, 2)).get(r.id("P3")) ?? 0;
    expect(p3, "positive pair: the adjustment IS on the table round 3 is paired on").toBeLessThan(p3Earned);
    const oracle = await oracleRounds(r, 3);
    expect(readable(r, three.history.rounds), "round 1 and round 2's scores carry no adjustment").toEqual(readable(r, oracle.rounds));
    expect(readable(r, three.history.rounds)[1]!.boards.filter((b) => b.includes("P3-P5")), "P3-P5 was level when paired").toEqual(["P3-P5 (0:0)"]);
  }, 180_000);

  it("a points adjustment written before round 2 was paired is in round 2's score, never round 1's", async () => {
    // single-sport: as above.
    // Hand derivation: round 1 of the base rig (P1, P2 and P6 win), then P1 is adjusted +1 BEFORE round 2 is paired.
    //   Round 2 (P1 one win and 1; P2, P6 one win; P3, P4, P5 none): P1 alone floats down to the top of the group below it
    //            has not met, P2; {P6} is left odd and floats down to P4 (it has met P3); P3-P5 - the base rig's round 2. Its
    //            facts are round 1 alone: the adjustment was written AFTER round 1 was paired, so round 1 stays all level.
    //   Results: P1 beats P2, P4 beats P6, P3 beats P5. Round 2's boards were paired with the adjustment already written,
    //            so P1-P2 reads (W+1):W. Round 3's facts: round 1 level, round 2 with P1 at W+1.
    // Counting the adjustment in round 1 too puts P1-P4 at 1:0; counting it nowhere loses P1's +1 in round 2.
    const r = await startedSwiss(sportOf("badminton"), { players: 6, rounds: 3 });
    await generateStageFixtures(r.auth, r.stageId); // Pair round 1
    expect((await seatsOf(r, 1)).boards, "premise: round 1 folds the seeds").toEqual(ROUND_ONE);
    await r.sport.win(r.auth, await boardOf(r, 1, "P1", "P4"), r.id("P1"));
    await r.sport.win(r.auth, await boardOf(r, 1, "P2", "P5"), r.id("P2"));
    await r.sport.win(r.auth, await boardOf(r, 1, "P3", "P6"), r.id("P6"));
    await adjustPoints(r.auth, r.stageId, { entrant_id: r.id("P1"), delta: 1, reason: "Fair play" });

    const two = await pairSpied(r); // Pair round 2
    expect((await seatsOf(r, 2)).boards, "round 2 as derived").toEqual(ROUND_TWO);
    expect(readable(r, two.history.rounds), "round 1 stays level: the adjustment came after it was paired").toEqual(
      readable(r, (await oracleRounds(r, 2)).rounds),
    );
    await r.sport.win(r.auth, await boardOf(r, 2, "P1", "P2"), r.id("P1"));
    await r.sport.win(r.auth, await boardOf(r, 2, "P4", "P6"), r.id("P4"));
    await r.sport.win(r.auth, await boardOf(r, 2, "P3", "P5"), r.id("P3"));

    const three = await pairSpied(r); // Pair round 3
    const oracle = await oracleRounds(r, 3, { adjustments: [{ round: 2, name: "P1", delta: 1 }] });
    expect(readable(r, three.history.rounds), "P1 went into round 2 on the adjustment").toEqual(readable(r, oracle.rounds));
    const w = declaredRule(r.sport).win.regulation;
    expect(readable(r, three.history.rounds)[1]!.boards.filter((b) => b.includes("P1-P2")), "positive pair: P1-P2 is unequal").toEqual([`P1-P2 (${w + 1}:${w})`]);
  }, 180_000);

  it("a round paired twice is cut at its NEWEST pairing row: an adjustment between the two Pairs is in its score", async () => {
    // single-sport: as above.
    // Hand derivation: round 1 of the base rig (P1, P2 and P6 win); round 2 is paired (its first row), THEN P1 is adjusted +1,
    // then round 2 is Unpaired and paired again (its second row). The boards round 2 holds were seated by the second Pair,
    // with the adjustment already written: P1 (one win and 1) alone floats down to P2, P6 floats down to P4, P3-P5 - the base
    // round 2, as in the test above. Results: P1 beats P2, P4 beats P6, P3 beats P5. Round 3's facts: P1-P2 reads (W+1):W.
    // Cut at round 2's OLDEST row instead, the adjustment comes after it, and P1-P2 reads W:W.
    const r = await startedSwiss(sportOf("badminton"), { players: 6, rounds: 3 });
    await generateStageFixtures(r.auth, r.stageId); // Pair round 1
    expect((await seatsOf(r, 1)).boards, "premise: round 1 folds the seeds").toEqual(ROUND_ONE);
    await r.sport.win(r.auth, await boardOf(r, 1, "P1", "P4"), r.id("P1"));
    await r.sport.win(r.auth, await boardOf(r, 1, "P2", "P5"), r.id("P2"));
    await r.sport.win(r.auth, await boardOf(r, 1, "P3", "P6"), r.id("P6"));
    await generateStageFixtures(r.auth, r.stageId); // Pair round 2, the first time
    expect((await seatsOf(r, 2)).boards, "rig: round 2, first Pair").toEqual(ROUND_TWO);
    const { adjustment } = await adjustPoints(r.auth, r.stageId, { entrant_id: r.id("P1"), delta: 1, reason: "Fair play" });
    expect((await unpairSwissRound(r.auth, r.stageId)).round, "rig: Unpair cleared round 2").toBe(2);
    const two = await pairSpied(r); // Pair round 2, the second time
    expect((await seatsOf(r, 2)).boards, "round 2 as derived, on the adjustment").toEqual(ROUND_TWO);
    expect(readable(r, two.history.rounds), "round 1 stays level: the adjustment came after it was paired").toEqual(
      readable(r, (await oracleRounds(r, 2)).rounds),
    );

    const pairRows = await sql<{ seq: number }[]>`
      select seq::int as seq from division_events
       where payload->>'stage_id' = ${r.stageId} and type = 'fixtures_generated' and payload->>'round' = '2' order by seq`;
    expect(pairRows.length, "premise: round 2 has two pairing rows").toBe(2);
    expect(pairRows[0]!.seq, "premise: the adjustment came after the first").toBeLessThan(adjustment.seq);
    expect(pairRows[1]!.seq, "premise: and before the second").toBeGreaterThan(adjustment.seq);

    await r.sport.win(r.auth, await boardOf(r, 2, "P1", "P2"), r.id("P1"));
    await r.sport.win(r.auth, await boardOf(r, 2, "P4", "P6"), r.id("P4"));
    await r.sport.win(r.auth, await boardOf(r, 2, "P3", "P5"), r.id("P3"));
    const three = await pairSpied(r); // Pair round 3
    const w = declaredRule(r.sport).win.regulation;
    expect(readable(r, three.history.rounds), "cut at the newest Pair: P1 went into round 2 on the adjustment").toEqual(
      readable(r, (await oracleRounds(r, 3, { adjustments: [{ round: 2, name: "P1", delta: 1 }] })).rounds),
    );
    expect(readable(r, three.history.rounds)[1]!.boards.filter((b) => b.includes("P1-P2")), "differential: not the oldest Pair's cut (W:W)").toEqual([`P1-P2 (${w + 1}:${w})`]);
  }, 180_000);

  it("a round whose pairing row names no round (a stage paired before rows carried one) reads every adjustment in force", async () => {
    // single-sport: as above. The legacy reading is the table as it stands now, the reading before rounds were cut by the ledger.
    // Hand derivation: the first adjustment test's rig, with round 2's pairing row stripped of its `round`. Round 1's row
    // still bounds round 1 (no adjustment in it, all level); round 2 has no bound, so P3's -1 is in round 2's score and P3-P5
    // reads (-1):0.
    const r = await startedSwiss(sportOf("badminton"), { players: 6, rounds: 3 });
    await playBaseRoundsOneAndTwo(r);
    await adjustPoints(r.auth, r.stageId, { entrant_id: r.id("P3"), delta: -1, reason: "Late to court" });
    const stripped = await sql`
      update division_events set payload = payload - 'round'
       where payload->>'stage_id' = ${r.stageId} and type = 'fixtures_generated' and payload->>'round' = '2'
      returning seq`;
    expect(stripped.length, "rig: round 2's one pairing row now names no round").toBe(1);

    const three = await pairSpied(r);
    const oracle = await oracleRounds(r, 3, { adjustments: [{ round: 2, name: "P3", delta: -1 }] });
    expect(readable(r, three.history.rounds), "round 2 reads the adjustment; round 1, still bounded, does not").toEqual(readable(r, oracle.rounds));
    expect(readable(r, three.history.rounds)[1]!.boards.filter((b) => b.includes("P3-P5")), "positive pair: P3-P5 reads -1:0").toEqual(["P3-P5 (-1:0)"]);
  }, 180_000);

  it("after a withdrawal the departed player's boards still count on the points he held, and his opponent's bye is a downfloat (chess)", async () => {
    // single-sport: chess - draws make the odd score groups this sequence needs on six players, and its colours must not
    // stand in the way (the seats below hold under either round-1 colour lot).
    // Hand derivation (chess pays 2 / 1 / 0):
    //   Round 1 P1-P4, P2-P5, P3-P6: P1-P4 drawn, P2 wins, P3-P6 drawn.
    //   Round 2 (P2 2; P1, P3, P4, P6 1; P5 0): P2 alone floats down to the top of the 1-point group it has not met, P1;
    //            {P3, P4, P6} is odd and nobody has floated, so its lowest-ranked, P6, floats down to P5; P3-P4. Downfloats:
    //            P2 and P6. P3-P4 is LEVEL, on the point P4 drew in round 1. Results: P1 beats P2, P3 beats P4, P6 beats P5.
    //   P4 withdraws, holding that 1 point.
    //   Round 3 (P1, P3, P6 3; P2 2; P5 0): five players, so the lowest, P5, takes the bye. {P1, P3, P6} is odd and P6
    //            floated down in round 2: C14 floats the lowest-ranked of the rest, P3, down to P2; P1-P6.
    //            Without the history P6 floats again: P1-P3, P2-P6. And a table that dropped the departed P4 to 0 would read
    //            P3-P4 as P3 floating down, so P3 and P6 would both have floated, P1 (who has met P2) could not go, and P6
    //            would float again - the same P1-P3, P2-P6.
    //   Results: P1 beats P6, P3 beats P2. Before round 4 the facts are round 1, round 2 (P4's board still there, on 1:1) and
    //            round 3 with P5's BYE in it - a downfloat, FIDE Art. 1.4.3, which the old count never held.
    const r = await startedSwiss(sportOf("boardgame"), { players: 6, rounds: 4 });
    await generateStageFixtures(r.auth, r.stageId); // Pair round 1
    expect((await seatsOf(r, 1)).boards, "premise: round 1 folds the seeds").toEqual(ROUND_ONE);
    await drawChess(r.auth, await boardOf(r, 1, "P1", "P4"));
    await r.sport.win(r.auth, await boardOf(r, 1, "P2", "P5"), r.id("P2"));
    await drawChess(r.auth, await boardOf(r, 1, "P3", "P6"));

    const two = await pairSpied(r); // Pair round 2
    expect(readable(r, two.history.rounds).length, "round 2 is handed round 1").toBe(1);
    expect((await seatsOf(r, 2)).boards, "round 2 as derived").toEqual(["P1-P2", "P3-P4", "P5-P6"]);
    await r.sport.win(r.auth, await boardOf(r, 2, "P1", "P2"), r.id("P1"));
    await r.sport.win(r.auth, await boardOf(r, 2, "P3", "P4"), r.id("P3"));
    await r.sport.win(r.auth, await boardOf(r, 2, "P5", "P6"), r.id("P6"));

    const held = (await earned(r, 1)).get(r.id("P4")) ?? 0;
    expect(held, "premise: P4 withdraws holding round 1's drawn point, so 'kept on the table' and 'read as 0' differ").toBe(declaredRule(r.sport).draw);
    expect(held, "and it is more than nothing").toBeGreaterThan(0);
    await withdrawEntrantCascade(r.auth, r.id("P4"));
    const three = await pairSpied(r); // Pair round 3
    expect(three.standings.map((s) => r.nameOf(s.entrantId)), "premise: P4 is out of round 3's field").not.toContain("P4");
    const oracle3 = await oracleRounds(r, 3);
    expect(oracle3.boards, "anti-vacuity: six boards read, two of them P4's").toBe(6);
    expect(readable(r, three.history.rounds), "the departed P4's boards are still facts, on the points he held").toEqual(readable(r, oracle3.rounds));
    expect(
      readable(r, three.history.rounds)[1]!.boards.filter((b) => b.includes("P4")),
      "P3-P4 is level on the point P4 holds: read as 0 it would be unequal",
    ).toEqual([`P3-P4 (${held}:${held})`]);
    expect([...three.history.played].some((k) => k.includes(r.id("P4"))), "and P4's meetings stand").toBe(true);
    const seats3 = await seatsOf(r, 3);
    expect(seats3.bye, "premise: P5, the lowest, sits out").toBe("P5");
    expect(seats3.boards, "round 3 floats P3, not P6 a second round running").toEqual(["P1-P6", "P2-P3"]);
    // differential: today the same boards (P6's float was on a played board, which the count carried) - nothing changes here
    expect((await pairedAsToday(r, three, 3)).boards, "today's producer, on the table that keeps P4, seats the same round").toEqual(["P1-P6", "P2-P3"]);
    expect(pairedWithoutFloats(r, three).boards, "and the history-less pairer would float P6 again").toEqual(["P1-P3", "P2-P6"]);

    await r.sport.win(r.auth, await boardOf(r, 3, "P1", "P6"), r.id("P1"));
    await r.sport.win(r.auth, await boardOf(r, 3, "P2", "P3"), r.id("P3"));
    const four = await pairSpied(r); // Pair round 4
    const oracle4 = await oracleRounds(r, 4);
    expect(oracle4.boards, "anti-vacuity: eight boards read").toBe(8);
    expect(readable(r, four.history.rounds), "round 4 is handed rounds 1-3, P5's bye in round 3").toEqual(readable(r, oracle4.rounds));
    expect(readable(r, four.history.rounds)[2]!.bye, "positive pair: P5's round-3 bye IS in the facts").toBe("P5");
    expect(readable(r, four.history.rounds)[0]!.bye, "and rounds 1 and 2 had none").toBeNull();
    expect(four.history.byes?.has(r.id("P5")), "and P5 is barred from a second bye").toBe(true);
  }, 240_000);

  it("a late entrant has no earlier rounds: the facts hold nothing of P5 before the round P5 joins", async () => {
    // single-sport: the late-entry door is sport-blind (swiss-late-entry.test.ts sweeps badminton and chess); badminton is enough.
    // Hand derivation: four players, round 1 P1-P3, P2-P4 (fold); P1 and P2 win. The organiser Adds P5 once round 1 is
    // decided: every seated round is decided, so P5 joins the NEXT Pair (X-SW-12 case (c)), from round 2.
    //   Round 2 (P1, P2 on W; P3, P4, P5 on 0): five players, so the lowest eligible, P5, takes the bye (a late entrant stays
    //            bye-eligible), and the rest pair by score group: P1-P2, P3-P4. P5's facts: round 1 holds no P5 at all.
    //   Results: P1 beats P2, P3 beats P4. Round 3's facts are round 1 (four players, no bye) and round 2 with P5's bye - and
    //            P5 on a board in neither.
    const r = await startedSwiss(sportOf("badminton"), { players: 4, rounds: 3 });
    await generateStageFixtures(r.auth, r.stageId); // Pair round 1
    expect((await seatsOf(r, 1)).boards, "premise: round 1 folds the seeds").toEqual(["P1-P3", "P2-P4"]);
    await r.sport.win(r.auth, await boardOf(r, 1, "P1", "P3"), r.id("P1"));
    await r.sport.win(r.auth, await boardOf(r, 1, "P2", "P4"), r.id("P2"));
    await r.addPlayer("P5", 5);

    const two = await pairSpied(r); // Pair round 2
    expect(two.standings.map((s) => r.nameOf(s.entrantId)).sort(), "premise: P5 is in round 2's field").toEqual(["P1", "P2", "P3", "P4", "P5"]);
    const oracle2 = await oracleRounds(r, 2);
    expect(readable(r, two.history.rounds), "round 2 is handed round 1 alone").toEqual(readable(r, oracle2.rounds));
    expect(JSON.stringify(readable(r, two.history.rounds)), "round 1's facts do not mention P5").not.toContain("P5");
    const seats2 = await seatsOf(r, 2);
    expect(seats2, "premise: P5 takes the bye, the rest pair by score").toEqual({ boards: ["P1-P2", "P3-P4"], bye: "P5" });
    await r.sport.win(r.auth, await boardOf(r, 2, "P1", "P2"), r.id("P1"));
    await r.sport.win(r.auth, await boardOf(r, 2, "P3", "P4"), r.id("P3"));

    const three = await pairSpied(r); // Pair round 3
    const oracle3 = await oracleRounds(r, 3);
    expect(oracle3.boards, "anti-vacuity: four boards read").toBe(4);
    expect(readable(r, three.history.rounds), "round 3 is handed rounds 1 and 2").toEqual(readable(r, oracle3.rounds));
    expect(readable(r, three.history.rounds)[1]!.bye, "positive pair: P5's round-2 bye IS in the facts").toBe("P5");
    expect(JSON.stringify(readable(r, three.history.rounds)[0]), "and round 1 still holds nothing of P5").not.toContain("P5");
  }, 240_000);
});
