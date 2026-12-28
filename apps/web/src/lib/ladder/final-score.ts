// The final score a player types for a ladder match, and the engine's events that record it (W7b PR 2, player report).
//
// A player never scores a match event by event: he says "21-19, 18-21, 21-19" and his opponent confirms it. `finalScoreForm` says what to ask
// for in this sport and format; `finalScoreEvents` turns the answer into the events of that whole match and plays them through the sport's own
// rules before it answers, so a score the rules cannot end a match at is refused here with a reason. Home is the challenger, everywhere.
//
// Pure and client-safe: the page that asks and the server that records read the same module. The scoring door stays the authority: it knows the
// line-ups and the stage, and this module does not.
//
// Three sports have no event for a whole score, so theirs is COMPOSED, and only the total is what the player said: the goals of football and
// hockey all stand in the first period, a carrom game is split into boards that add up to it, and the kicks of a shoot-out are put in an order
// that ends at its score. Nothing may be read from those details.
import { z } from "zod";
import { EngineError, foldMatchWithStoppage, outcomeOf, summaryOf, type EventEnvelope, type FoldedOutcomeFacts } from "@seazn/engine/core";
import {
  badmintonPadRules,
  carromPadRules,
  cricketPadRules,
  footballPadRules,
  genericPadRules,
  hockeyPadRules,
  icehockeyPadRules,
  tabletennisPadRules,
  tennisPadRules,
  volleyballPadRules,
  type PeriodPadRules,
  type SetBasedPadRules,
} from "@seazn/engine/pad";
import type { SportModule } from "@seazn/engine/sport";
import { boardgame } from "@seazn/engine/sports/boardgame";
import { carrom, type CarromCfg } from "@seazn/engine/sports/carrom";
import { cricket } from "@seazn/engine/sports/cricket";
import { football } from "@seazn/engine/sports/football";
import { generic } from "@seazn/engine/sports/generic";
import { hockey } from "@seazn/engine/sports/hockey";
import { icehockey } from "@seazn/engine/sports/icehockey";
import { badminton, tabletennis, volleyball } from "@seazn/engine/sports/setbased";
import { tennis } from "@seazn/engine/sports/tennis";

export type Side = "home" | "away";

const count = z.number().int().min(0).max(999);
const Score = z.object({ home: count, away: count });
type Score = z.infer<typeof Score>;
const Innings = z.object({ runs: count, wickets: count, balls: count });

/** What a player typed: the shape a request is parsed with, and the one that is stored until the opponent confirms. */
export const FinalScoreInput = z.discriminatedUnion("kind", [
  /** Who won; null for a draw. */
  z.object({ kind: z.literal("winner"), winner: z.enum(["home", "away"]).nullable() }),
  /** The score at the end, extra time included; the shoot-out's own score when one decided it. */
  z.object({ kind: z.literal("totals"), home: count, away: count, shootout: Score.optional() }),
  /** One row for each game or set played, none for the ones that were not needed; `tiebreak` is the points of that set's tie-break. */
  z.object({ kind: z.literal("sets"), sets: z.array(Score.extend({ tiebreak: Score.optional() })).min(1).max(15) }),
  /** The two innings in the order they were batted. Balls, not overs: 18.4 overs of six are 112. */
  z.object({ kind: z.literal("innings"), battedFirst: z.enum(["home", "away"]), innings: z.tuple([Innings, Innings]) }),
]);
export type FinalScoreInput = z.infer<typeof FinalScoreInput>;

export interface SetAsk {
  /** The points (tennis: games) this one is played to; a match tie-break's points. */
  target: number;
  /** The largest number a field takes. */
  max: number;
  /** Tennis: at this many games all the set goes to a tie-break, so `tiebreakAt + 1` to `tiebreakAt` asks its points too. Null: never. */
  tiebreakAt: number | null;
  /** Tennis: this set is a match tie-break, typed in points. */
  matchTiebreak: boolean;
}

/** What a player is asked. `draw`: a level match can stand, and is a draw (RB7-D31: the defender holds). */
export type FinalScoreForm =
  | { kind: "winner"; draw: boolean }
  /** `shootout`: a level score asks the shoot-out's score too. */
  | { kind: "totals"; unit: "points" | "goals"; max: number; draw: boolean; shootout: boolean }
  /** One entry of `sets` for each game or set of the match; the match is over once one side has won more than half of them. */
  | { kind: "sets"; unit: "game" | "set"; bestOf: number; sets: SetAsk[]; draw: boolean }
  /** `maxBalls` null: the innings has no limit. */
  | { kind: "innings"; maxWickets: number; ballsPerOver: number; maxBalls: number | null; draw: boolean };

export type FinalScoreRefusal =
  | "not_offered" // this sport or format has no final score to type: the organiser enters the result
  | "wrong_shape" // not an answer to this sport's form
  | "unfinished" // the match is not over at this score
  | "too_many" // a game or set after the match was already won
  | "impossible_score" // the sport's rules cannot end there
  | "level_not_allowed" // level, and the match needs a winner (or a tie-break or super over a final score cannot carry)
  | "tiebreak_needed" // a tennis set that went to a tie-break, without its points
  | "shootout_needed" // level, and the shoot-out's score is missing
  | "toss_differs"; // cricket: the toss already recorded put the other side in first

type Refusal = { ok: false; reason: FinalScoreRefusal; /** Which game, set or innings, from 0. */ at?: number };
export type FinalScoreEvent = { type: string; payload: Record<string, unknown> };
export type FinalScoreResult = { ok: true; events: FinalScoreEvent[] } | Refusal;

/** The entrants of the match, home the challenger: the events name them. */
export type FinalScoreSides = { home: string; away: string };

/** What the match's ledger already holds. `recordedToss`: the payload of its standing `cricket.toss` (null or absent: none; other sports ignore
 *  it). It is played under the score and not sent again, and a report that puts the other side in first is refused: the innings would be
 *  credited to the wrong sides. */
export type FinalScoreOnTopOf = { recordedToss?: { wonBy: string; elected: "bat" | "bowl" } | null };

type Kind = FinalScoreForm["kind"];
type FormOf<K extends Kind> = Extract<FinalScoreForm, { kind: K }>;
type InputOf<K extends Kind> = Extract<FinalScoreInput, { kind: K }>;
/** One event; `at` is the game, set or innings the player typed that it records. `stands`: the ledger has it already. */
type Step = FinalScoreEvent & { at?: number; stands?: true };

/** One sport's part: what it asks (null: nothing, in this format), and the events after `core.start` that say the answer. */
interface Rules<Cfg, State, K extends Kind> {
  form: (cfg: Cfg) => FormOf<K> | null;
  steps: (cfg: Cfg, input: InputOf<K>, sides: FinalScoreSides, form: FormOf<K>) => Step[] | Refusal;
  /** The events that must stand before the start. */
  before?: (input: InputOf<K>, sides: FinalScoreSides, ledger: FinalScoreOnTopOf) => Step[] | Refusal;
  /** The next whistle, while the sport owes one. */
  whistle?: (cfg: Cfg, played: FoldedOutcomeFacts<State>) => Step | null;
  /** The shoot-out of a level match. */
  shootout?: (cfg: Cfg, score: Score, sides: FinalScoreSides) => Step[] | null;
}

interface Reporter {
  form(config: unknown): FinalScoreForm | null;
  events(config: unknown, input: unknown, sides: FinalScoreSides, ledger: FinalScoreOnTopOf): FinalScoreResult;
}

const refuse = (reason: FinalScoreRefusal, at?: number): Refusal => ({ ok: false, reason, ...(at === undefined ? {} : { at }) });
const START: Step = { type: "core.start", payload: {} };
const other = (side: Side): Side => (side === "home" ? "away" : "home");
const repeat = <T>(n: number, item: T): T[] => Array.from({ length: n }, () => item);

/** A match of this format can end level and stand, asked of the sport as the scoring door asks it for a ladder. */
const standsLevel = <Cfg, Ev, State>(m: SportModule<Cfg, Ev, State>, cfg: Cfg): boolean => m.canEndLevel?.(cfg) ?? m.supportsDraws(cfg, "league");

const isLevel = (input: FinalScoreInput): boolean =>
  input.kind === "winner"
    ? input.winner === null
    : input.kind === "totals"
      ? input.home === input.away
      : input.kind === "innings" && input.innings[0].runs === input.innings[1].runs;

function reporter<Cfg, Ev, State, K extends Kind>(module: SportModule<Cfg, Ev, State>, rules: Rules<Cfg, State, K>): Reporter {
  const read = (config: unknown): Cfg | null => {
    const parsed = module.configSchema.safeParse(config);
    return parsed.success ? parsed.data : null;
  };
  /** The match these events make, each refused as the scoring door would refuse it. `onFolded` hears of every event that was taken. */
  const fold = (cfg: Cfg, sides: FinalScoreSides, steps: readonly Step[], onFolded?: () => void) =>
    foldMatchWithStoppage(
      module,
      cfg,
      { home: { entrantId: sides.home, slots: [] }, away: { entrantId: sides.away, slots: [] } },
      steps.map((s, i): EventEnvelope => ({ id: `e-${i + 1}`, fixtureId: "f", seq: i + 1, type: s.type, payload: s.payload, recordedAt: "2000-01-01T00:00:00.000Z", recordedBy: null })),
      { strictFromSeq: 1, ...(onFolded === undefined ? {} : { onFolded }) },
    );

  return {
    form: (config) => {
      const cfg = read(config);
      return cfg === null ? null : rules.form(cfg);
    },
    events: (config, typed, sides, ledger) => {
      const cfg = read(config);
      const form: FinalScoreForm | null = cfg === null ? null : rules.form(cfg);
      if (cfg === null || form === null) return refuse("not_offered");
      const parsed = FinalScoreInput.safeParse(typed);
      if (!parsed.success || parsed.data.kind !== form.kind) return refuse("wrong_shape");
      const input = parsed.data;
      const level = isLevel(input);
      const toShootout = level && form.kind === "totals" && form.shootout;
      if (level && !form.draw && !toShootout) return refuse("level_not_allowed");
      const shootout = input.kind === "totals" ? input.shootout : undefined;
      if (toShootout && shootout === undefined) return refuse("shootout_needed");
      if (!toShootout && shootout !== undefined) return refuse("impossible_score");

      const answer = input as InputOf<K>; // its kind is the form's, asked just above
      const played = rules.steps(cfg, answer, sides, form as FormOf<K>);
      if (!Array.isArray(played)) return played;
      const before = rules.before?.(answer, sides, ledger) ?? [];
      if (!Array.isArray(before)) return before;
      const steps = [...before, START, ...played];
      let taken = 0;
      try {
        for (;;) {
          const next = rules.whistle?.(cfg, fold(cfg, sides, steps)) ?? null;
          if (next === null) break;
          steps.push(next);
        }
        if (shootout !== undefined) {
          const kicks = rules.shootout?.(cfg, shootout, sides);
          if (kicks == null) return refuse("impossible_score");
          steps.push(...kicks);
        }
        if (outcomeOf(module, fold(cfg, sides, steps, () => taken++)) === null) return refuse("unfinished");
      } catch (error) {
        if (!EngineError.is(error)) throw error;
        // The first event refused: after the match was won, or one its rules do not take.
        const won = outcomeOf(module, fold(cfg, sides, steps.slice(0, taken))) !== null;
        return refuse(won ? "too_many" : "impossible_score", steps[taken]?.at);
      }
      return { ok: true, events: steps.filter((s) => !s.stands).map(({ type, payload }) => ({ type, payload })) };
    },
  };
}

// ---------------------------------------------------------------------------
// Composing what no event says
// ---------------------------------------------------------------------------

/** The first run of moves from `at` to a position that is `done`, depth first, remembering the positions that lead nowhere. */
function run<S, M>(at: S, moves: (at: S) => Iterable<readonly [M, S]>, done: (at: S) => boolean, dead = new Set<string>()): M[] | null {
  if (done(at)) return [];
  const key = JSON.stringify(at);
  if (dead.has(key)) return null;
  for (const [move, to] of moves(at)) {
    const rest = run(to, moves, done, dead);
    if (rest !== null) return [move, ...rest];
  }
  dead.add(key);
  return null;
}

/** The most goals a side is taken to have scored, in the match or in its shoot-out: each one is an event of its own. */
const MAX_GOALS = 50;

type Kick = { side: Side; scored: boolean };

/** The kicks of a shoot-out that ends at `score`, the challenger first; null when none does. It is over as soon as one side cannot catch up in
 *  the `attempts` each still has, then after any pair that parts them. `opens` says who opens pair `n` (from 0) after those: the challenger? */
function shootoutKicks(score: Score, attempts: number, opens: (pair: number) => boolean): Kick[] | null {
  type At = { scored: Score; taken: Score };
  if (Math.max(score.home, score.away) > MAX_GOALS) return null;
  const longest = Math.max(attempts, score.home, score.away);
  const over = ({ scored, taken }: At): boolean =>
    (["home", "away"] as const).some((s) => {
      const o = other(s);
      return scored[s] > scored[o] + (taken[o] < attempts ? attempts - taken[o] : Math.max(0, taken[s] - taken[o]));
    });
  return run<At, Kick>(
    { scored: { home: 0, away: 0 }, taken: { home: 0, away: 0 } },
    function* (at) {
      if (over(at)) return;
      const { home, away } = at.taken;
      const side: Side = home === away ? (home < attempts || opens(home) ? "home" : "away") : home < away ? "home" : "away";
      if (at.taken[side] === longest) return;
      const taken = { ...at.taken, [side]: at.taken[side] + 1 };
      if (at.scored[side] < score[side]) yield [{ side, scored: true }, { taken, scored: { ...at.scored, [side]: at.scored[side] + 1 } }] as const;
      yield [{ side, scored: false }, { taken, scored: at.scored }] as const;
    },
    (at) => over(at) && at.scored.home === score.home && at.scored.away === score.away,
  );
}

type Board = { side: Side; coins: number; queen: boolean };

/** The boards of a carrom game that ends at `score`; null when none do. ICF Laws 52, 54, 56: first to `gameTo`, or the leader after `maxBoards`
 *  (level then, another board, or a drawn game); a board pays the coins the loser has left, and the queen below `queenCapAt`. The loser of a
 *  board always has a coin left: his last one would have won it. */
function carromBoards(cfg: CarromCfg, score: Score): Board[] | null {
  type At = Score & { boards: number };
  const over = ({ home, away, boards }: At): boolean =>
    Math.max(home, away) >= cfg.gameTo || (boards >= cfg.maxBoards && (home !== away || cfg.tieBoard === "draw"));
  const behind: Side = score.home < score.away ? "home" : "away";
  return run<At, Board>(
    { home: 0, away: 0, boards: 0 },
    function* (at) {
      if (over(at)) return;
      // The loser's boards first: a split that works in any order works in this one, and only the winner's last board can end the game.
      const side = at[behind] < score[behind] ? behind : other(behind);
      for (const queen of at[side] < cfg.queenCapAt ? [false, true] : [false])
        for (let coins = carromPadRules.opponentCoinsMax; coins > 0; coins--) {
          const points = at[side] + coins * cfg.pointsPerCoin + (queen ? cfg.queenPoints : 0);
          if (points <= score[side]) yield [{ side, coins, queen }, { ...at, [side]: points, boards: at.boards + 1 }] as const;
        }
    },
    (at) => over(at) && at.home === score.home && at.away === score.away,
  );
}

// ---------------------------------------------------------------------------
// The sports
// ---------------------------------------------------------------------------

/** Badminton, table tennis, volleyball: every game has its own summary event. */
const rallySport = <Cfg extends { bestOf: number }, Ev, State>(module: SportModule<Cfg, Ev, State>, pad: SetBasedPadRules, unit: "game" | "set"): Reporter =>
  reporter<Cfg, Ev, State, "sets">(module, {
    form: (cfg) => ({
      kind: "sets",
      unit,
      bestOf: cfg.bestOf,
      sets: Array.from({ length: cfg.bestOf }, (_, i) => ({ target: pad.setTarget(cfg, i), max: pad.scoreBound(cfg), tiebreakAt: null, matchTiebreak: false })),
      draw: standsLevel(module, cfg),
    }),
    steps: (_cfg, { sets }) => setSummaries(`${module.key}.${unit}.summary`, sets),
  });

const setSummaries = (type: string, sets: InputOf<"sets">["sets"]): Step[] =>
  sets.map(({ home, away, tiebreak }, at) => ({ type, payload: { home, away, ...(tiebreak === undefined ? {} : { tb: tiebreak }) }, at }));

const goals = (type: string, { home, away }: Score, sides: FinalScoreSides, payload: Record<string, unknown> = {}): Step[] | Refusal =>
  Math.max(home, away) > MAX_GOALS
    ? refuse("impossible_score")
    : [...repeat(home, { type, payload: { by: sides.home, ...payload } }), ...repeat(away, { type, payload: { by: sides.away, ...payload } })];

const kicked = (type: string, kicks: Kick[] | null, sides: FinalScoreSides): Step[] | null =>
  kicks && kicks.map(({ side, scored }) => ({ type, payload: { by: sides[side], scored } }));

/** Hockey and ice hockey. `opens`: whether the side that shot first opens pair `n` past the first `attempts` (`ShootoutOrder` in the engine). */
const periodSport = (module: typeof hockey, pad: PeriodPadRules, opens: (pair: number, attempts: number) => boolean): Reporter =>
  reporter(module, {
    form: (cfg): FormOf<"totals"> => ({ kind: "totals", unit: "goals", max: MAX_GOALS, draw: standsLevel(module, cfg), shootout: cfg.shootout !== null }),
    // Hockey will not take a goal without its kind, and a player is not asked: a field goal, the plain one.
    steps: (_cfg, score, sides) => goals(`${module.key}.goal`, score, sides, pad.goalKindRequired ? { kind: "fg" } : {}),
    whistle: (_cfg, played) => {
      const { nextAdvance: to } = summaryOf(module, played).detail as { nextAdvance: string | null };
      return to === null ? null : { type: `${module.key}.period.advance`, payload: { to } };
    },
    shootout: (cfg, score, sides) =>
      cfg.shootout &&
      kicked(`${module.key}.shootout.attempt`, shootoutKicks(score, cfg.shootout.attempts, (pair) => opens(pair, cfg.shootout!.attempts)), sides),
  });

const SPORTS: Readonly<Record<string, Reporter>> = {
  generic: reporter(generic, {
    form: (cfg): FormOf<"winner" | "totals"> =>
      cfg.resultMode === "score"
        ? { kind: "totals", unit: "points", max: genericPadRules.maxPlausibleScore, draw: cfg.allowDraws, shootout: false }
        : { kind: "winner", draw: cfg.allowDraws },
    steps: (_cfg, input, sides) => {
      if (input.kind === "winner") return [{ type: "generic.result", payload: input.winner === null ? { isDraw: true } : { winnerId: sides[input.winner] } }];
      if (Math.max(input.home, input.away) > genericPadRules.maxPlausibleScore) return refuse("impossible_score");
      return [{ type: "generic.result", payload: { p1Score: input.home, p2Score: input.away } }];
    },
  }),
  boardgame: reporter(boardgame, {
    form: (cfg): FormOf<"winner"> => ({ kind: "winner", draw: standsLevel(boardgame, cfg) }),
    steps: (_cfg, { winner }, sides) => [{ type: "boardgame.result", payload: { winner: winner && sides[winner] } }],
  }),
  badminton: rallySport(badminton, badmintonPadRules, "game"),
  tabletennis: rallySport(tabletennis, tabletennisPadRules, "game"),
  volleyball: rallySport(volleyball, volleyballPadRules, "set"),
  tennis: reporter(tennis, {
    form: (cfg): FormOf<"sets"> => {
      const set: SetAsk = { target: cfg.set.gamesTo, max: tennisPadRules.gamesFieldBound(cfg), tiebreakAt: cfg.set.tiebreakAt, matchTiebreak: false };
      const last: SetAsk =
        typeof cfg.finalSet === "object" && "matchTiebreakTo" in cfg.finalSet
          ? { target: cfg.finalSet.matchTiebreakTo, max: tennisPadRules.tiebreakFieldBound(cfg), tiebreakAt: null, matchTiebreak: true }
          : set;
      return { kind: "sets", unit: "set", bestOf: cfg.bestOf, sets: [...repeat(cfg.bestOf - 1, set), last], draw: standsLevel(tennis, cfg) };
    },
    steps: (_cfg, { sets }, _sides, form) => {
      const bare = sets.findIndex(({ home, away, tiebreak }, i) => {
        const all = form.sets[i]?.tiebreakAt;
        return tiebreak === undefined && all != null && Math.min(home, away) === all && Math.max(home, away) === all + 1;
      });
      return bare >= 0 ? refuse("tiebreak_needed", bare) : setSummaries("tennis.set_summary", sets);
    },
  }),
  carrom: reporter(carrom, {
    form: (cfg): FormOf<"sets"> => ({
      kind: "sets",
      unit: "game",
      bestOf: cfg.bestOf,
      sets: repeat(cfg.bestOf, {
        target: cfg.gameTo,
        // The board that wins the game starts a point short of it, or carries the queen from below her cap.
        max: carromPadRules.opponentCoinsMax * cfg.pointsPerCoin + Math.max(cfg.gameTo - 1, Math.min(cfg.queenCapAt, cfg.gameTo) - 1 + cfg.queenPoints),
        tiebreakAt: null,
        matchTiebreak: false,
      }),
      draw: standsLevel(carrom, cfg),
    }),
    steps: (cfg, { sets }, sides) => {
      const steps: Step[] = [];
      for (const [at, game] of sets.entries()) {
        const boards = game.tiebreak === undefined ? carromBoards(cfg, game) : null;
        if (boards === null) return refuse("impossible_score", at);
        for (const { side, coins, queen } of boards)
          steps.push({ type: "carrom.board.summary", payload: { winner: sides[side], opponentCoinsLeft: coins, ...(queen ? { queenTo: sides[side] } : {}) }, at });
      }
      return steps;
    },
  }),
  cricket: reporter(cricket, {
    // A two-innings match (declarations, follow-ons, a draw on time) and the balls of a super over are the organiser's to enter.
    form: (cfg): FormOf<"innings"> | null =>
      cfg.inningsPerSide !== 1
        ? null
        : { kind: "innings", maxWickets: Math.max(1, cfg.playersPerSide - 1), ballsPerOver: cricketPadRules.ballsPerOver(cfg), maxBalls: cfg.ballsPerInnings, draw: !cfg.superOver },
    // Home bats first unless a toss says otherwise, and only a toss can: the side that batted first is recorded as having won it.
    before: ({ battedFirst }, sides, { recordedToss: toss }) => {
      if (toss == null) return battedFirst === "home" ? [] : [{ type: "cricket.toss", payload: { wonBy: sides.away, elected: "bat" } }];
      const winner: Side = toss.wonBy === sides.home ? "home" : "away";
      return battedFirst === (toss.elected === "bat" ? winner : other(winner)) ? [{ type: "cricket.toss", payload: toss, stands: true }] : refuse("toss_differs");
    },
    steps: (_cfg, { innings }) =>
      innings.map(({ runs, wickets, balls }, at) => ({ type: "cricket.innings.summary", payload: { runs, wickets, legalBalls: balls }, at })),
  }),
  football: reporter(football, {
    form: (cfg): FormOf<"totals"> => ({ kind: "totals", unit: "goals", max: MAX_GOALS, draw: standsLevel(football, cfg), shootout: cfg.shootout }),
    steps: (_cfg, score, sides) => goals("football.goal", score, sides),
    whistle: (cfg, { state }) => {
      const [marker] = footballPadRules.legalPeriodMarkers(state.phase, cfg);
      return marker === undefined ? null : { type: "football.period", payload: { phase: marker } };
    },
    // IFAB: the side that kicked first opens every pair. Five kicks each unless the competition says otherwise.
    shootout: (cfg, score, sides) => kicked("football.shootout.kick", shootoutKicks(score, cfg.shootoutAttempts ?? 5, () => true), sides),
  }),
  // FIH General Tournament Regulations, Appendix 12: the opener changes with every series of `attempts` pairs.
  hockey: periodSport(hockey, hockeyPadRules, (pair, attempts) => Math.floor(pair / attempts) % 2 === 0),
  // IIHF Rule 84.4 IX: the side that shot second opens every tie-break pair.
  icehockey: periodSport(icehockey, icehockeyPadRules, () => false),
};

const reporterOf = (sportKey: string): Reporter | null => (Object.hasOwn(SPORTS, sportKey) ? SPORTS[sportKey]! : null);

/** What to ask the player of a match of this sport under `config` (the match's resolved cfg). Null: the organiser enters the result. */
export function finalScoreForm(sportKey: string, config: unknown): FinalScoreForm | null {
  return reporterOf(sportKey)?.form(config) ?? null;
}

/** The events that record the whole match, from `core.start` to its last, for a match nobody has scored yet; or why the score is refused.
 *  `ledger` names what may stand before the start. */
export function finalScoreEvents(sportKey: string, config: unknown, input: unknown, sides: FinalScoreSides, ledger: FinalScoreOnTopOf = {}): FinalScoreResult {
  return reporterOf(sportKey)?.events(config, input, sides, ledger) ?? refuse("not_offered");
}
