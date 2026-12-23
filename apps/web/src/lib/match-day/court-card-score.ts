// Match Day court card, Option A (owner rulings 2026-12-22): what a court in play draws under its status row - each side's big
// figure, the small mark beside a side (who serves, bats or breaks; chess's colours) and the ONE quiet line under the two rows.
//
// The figures follow the hall TV court board's rule (components/tv/designs/shared/figures.ts `figuresOf`): the level in play first
// (a set's points, a tennis game's points, a carrom game's points), else each side's own engine line (goals, a cricket total, the
// sets or games won between them). Every word is one the product already uses for that sport: the public scoreboard's period words
// (`term.<phase>`), its Sets/Games headings, its tie-break and advantage marks (`levelWords`). Nothing here re-counts what the engine
// already counted: the set table is read through `scoreLevels`/`closedGames`, the period through `matchPhase`/`periodBreakdown`.
//
// ONE lookup keyed by sport (`CARD_RULES`); a sport the table does not name reads as Other (`generic`), so a new engine sport draws
// its own lines rather than nothing.
import type { Dict } from "@/lib/i18n-constants";
import { lookup, t } from "@/lib/i18n-runtime";
import { GAME_UNIT_SPORTS, matchPhase, periodBreakdown } from "@/lib/public-site";
import { closedGames, levelWords, liveSide, scoreLevels } from "@/lib/score/levels";

/** The mark beside one side's name: the dot of who serves, bats or breaks, or chess's colour. */
export type CardMark = "serving" | "batting" | "breaks" | "white" | "black";

export interface CardScore {
  /** Each side's big figure, home first; null when the sport counts nothing until its result (chess over the board). */
  figures: [string, string] | null;
  marks: [CardMark | null, CardMark | null];
  /** The quiet line's parts, in order; the card joins them with " · ". Empty: no line. */
  line: string[];
}

export interface CardInput {
  sportKey: string;
  summary: unknown;
  /** Who serves next, from the server's serve reader (set kernels); tennis's summary names its own server. */
  serving: "home" | "away" | null;
  homeId: string | null;
  awayId: string | null;
}

export interface CardWords {
  /** The ui dictionary (Match Day's own `matchDay.live.*` words). */
  dict: Dict;
  /** Match Day's slice of the public dictionary (`matchDayScoreDict`). */
  scoreDict: Dict;
  /** "Started 12:20" in the reader's clock, or null when the match has no start time. */
  started: string | null;
}

type Summary = { headline: string; perSide: { entrantId: string; line: string }[]; detail: Record<string, unknown> };
type Rule = (s: Summary, input: CardInput, words: CardWords) => CardScore;

const NO_MARKS: [null, null] = [null, null];

/** The marks with `mark` beside the side whose entrant (or side name) is `who`; none when `who` names neither. */
function markSide(mark: CardMark, who: unknown, input: CardInput): [CardMark | null, CardMark | null] {
  if (who === "home" || (who !== null && who === input.homeId)) return [mark, null];
  if (who === "away" || (who !== null && who === input.awayId)) return [null, mark];
  return NO_MARKS;
}

/** Each side's own engine line, home first; null when the engine has written neither (a match with nothing counted yet). */
function engineLines(s: Summary): [string, string] | null {
  const home = s.perSide[0]?.line ?? "";
  const away = s.perSide[1]?.line ?? "";
  return home === "" && away === "" ? null : [home, away];
}

const pair = (a: number | string, b: number | string) => `${a}–${b}`;

/** Other, and the fallback for any sport the table does not name: each side's line, and when it started. */
const otherRule: Rule = (s, _input, words) => ({
  figures: engineLines(s),
  marks: NO_MARKS,
  line: words.started === null ? [] : [words.started],
});

/**
 * A set table (badminton, table tennis, volleyball, tennis). In play: the open level's points are the figures; the line is the unit
 * and the games or sets won, then tennis's games in the set and its tie-break mark, or a set sport's finished games in play order.
 * Between games: the games won are the figures and the line is the finished games.
 */
const setRule: Rule = (s, input, words) => {
  const levels = scoreLevels(s);
  if (levels === null) return otherRule(s, input, { ...words, started: null });
  const lw = levelWords(words.scoreDict);
  const history = closedGames(s).map((g) => pair(g.home, g.away)).join(", ");
  const serving = input.sportKey === "tennis" ? (s.detail.serving ?? null) : input.serving;
  const marks = markSide("serving", serving, input);
  if (levels.live === null) {
    return { figures: [String(levels.won[0]), String(levels.won[1])], marks, line: history === "" ? [] : [history] };
  }
  const { live, mid, won } = levels;
  const unit = t(words.scoreDict, live.kind === "set" && GAME_UNIT_SPORTS.has(input.sportKey) ? "matchCentre.games" : "matchCentre.sets");
  const line = [`${unit} ${pair(won[0], won[1])}`];
  if (mid !== null) line.push(`${t(words.scoreDict, "matchCentre.games")} ${pair(mid[0], mid[1])}`);
  if (live.kind === "tiebreak") line.push(lw.tiebreak);
  if (live.kind === "matchTiebreak") line.push(lw.matchTiebreak);
  if (live.kind === "set" && history !== "") line.push(history);
  return { figures: [liveSide(live, 0, lw), liveSide(live, 1, lw)], marks, line };
};

/** The overs group the engine writes after a limited-overs side's total ("92/3 (11.2)"): its own notation, balls per over included.
 *  A match of more innings per side carries none. */
const OVERS = / \((\d+(?:\.\d+)?)\)$/;

/**
 * Cricket (mock ccl01): each side's runs and wickets are its figure - the engine's own line with its overs group taken off, so an
 * all-out total, a declaration and a second innings ("&") read as the engine writes them - and the dot is on the side whose innings
 * is open. The quiet line is that innings' over, in the engine's own notation, then in a chase what is still needed: the target the
 * engine names (`detail.target`, a revised one), else the first innings' runs + 1. A chase is the second innings of a limited-overs
 * match (its line carries overs); nothing is said that the summary does not hold (no balls left: Match Day is not sent the limit).
 */
const cricketRule: Rule = (s, input, words) => {
  type Inn = { entrantId?: unknown; runs?: unknown; closed?: unknown };
  const innings = Array.isArray(s.detail.innings) ? (s.detail.innings as Inn[]) : [];
  const open = innings.find((i) => i.closed === false);
  const marks = markSide("batting", open?.entrantId ?? null, input);
  const engine = engineLines(s);
  if (engine === null) return { figures: null, marks, line: [] };
  const figures: [string, string] = [engine[0].replace(OVERS, ""), engine[1].replace(OVERS, "")];
  const line: string[] = [];
  const batting = open === undefined ? -1 : s.perSide.findIndex((p) => p.entrantId === open.entrantId);
  const overs = batting < 0 ? null : (OVERS.exec(engine[batting === 0 ? 0 : 1])?.[1] ?? null);
  if (overs !== null) {
    line.push(t(words.dict, "matchDay.live.over", { overs }));
    const [first, second] = innings;
    if (innings.length === 2 && open === second && first?.closed === true && typeof first.runs === "number" && typeof second.runs === "number") {
      const target = typeof s.detail.target === "number" ? s.detail.target : first.runs + 1;
      const need = target - second.runs;
      if (need > 0) line.push(t(words.dict, "matchDay.live.need", { runs: need }));
    }
  }
  return { figures, marks, line };
};

/** Football, hockey, ice hockey: the goals, and the period in play in the public scoreboard's words - the kernel's own phase,
 *  else the open period (the last of football's list). An unknown token reads as itself rather than as a key name. */
const goalRule: Rule = (s, _input, words) => {
  const token = matchPhase(s) ?? periodBreakdown(s)?.at(-1)?.phase ?? null;
  const word = token === null ? null : lookup(words.scoreDict, `term.${token}`);
  return {
    figures: engineLines(s),
    marks: NO_MARKS,
    line: token === null ? [] : [typeof word === "string" ? word : token],
  };
};

/** Carrom: the open game's points, the dot on the breaker of the board in play, and the games won (the engine's own count, the
 *  head of each side's line), then which game and which board are being played. */
const carromRule: Rule = (s, input, words) => {
  const games = Array.isArray(s.detail.games) ? (s.detail.games as { winner?: unknown; score?: { home?: unknown; away?: unknown }; boards?: unknown }[]) : [];
  const at = games.findIndex((g) => g.winner === null);
  const open = at < 0 ? undefined : games[at]!;
  const marks = markSide("breaks", s.detail.breaker ?? null, input);
  const wonOf = (line: string | undefined) => /^\d+/.exec(line ?? "")?.[0] ?? null;
  const [wonH, wonA] = [wonOf(s.perSide[0]?.line), wonOf(s.perSide[1]?.line)];
  if (open === undefined || typeof open.score?.home !== "number" || typeof open.score?.away !== "number" || wonH === null || wonA === null) {
    return { figures: engineLines(s), marks, line: [] };
  }
  const boards = Array.isArray(open.boards) ? open.boards.length : 0;
  return {
    figures: [String(open.score.home), String(open.score.away)],
    marks,
    line: [
      `${t(words.scoreDict, "matchCentre.games")} ${pair(wonH, wonA)}`,
      t(words.scoreDict, "matchCentre.col.game", { n: at + 1 }),
      t(words.dict, "matchDay.live.board", { n: boards + 1 }),
    ],
  };
};

/** Chess over the board: nothing is counted until the result ("vs"), so no figures; each row carries its colour (the engine's
 *  `colorOfHome`), and the line says when it started and that the score is the result. */
const boardgameRule: Rule = (s, _input, words) => {
  const colour = s.detail.colorOfHome;
  const marks: [CardMark | null, CardMark | null] = colour === "W" ? ["white", "black"] : colour === "B" ? ["black", "white"] : NO_MARKS;
  const counted = s.headline !== "vs" ? engineLines(s) : null;
  return {
    figures: counted,
    marks,
    line: counted !== null ? [] : [...(words.started === null ? [] : [words.started]), t(words.dict, "matchDay.live.noScoreUntilResult")],
  };
};

/** The card's rule for each sport, keyed by the engine's sport key. */
export const CARD_RULES: Readonly<Record<string, Rule>> = {
  badminton: setRule,
  tabletennis: setRule,
  volleyball: setRule,
  tennis: setRule,
  cricket: cricketRule,
  football: goalRule,
  hockey: goalRule,
  icehockey: goalRule,
  carrom: carromRule,
  boardgame: boardgameRule,
  generic: otherRule,
};

/** The stored summary (`match_states.summary`: the engine's own `summaryOf`, written by the append path), checked for the shape the
 *  rules read; null when the engine has published none. It reads no module and no fold, so it does not carry the engine's name. */
function storedSummary(raw: unknown): Summary | null {
  if (typeof raw !== "object" || raw === null) return null;
  const { headline, perSide, detail } = raw as { headline?: unknown; perSide?: unknown; detail?: unknown };
  if (typeof headline !== "string" || headline === "" || !Array.isArray(perSide)) return null;
  const sides = perSide.map((p) => ({
    entrantId: String((p as { entrantId?: unknown } | null)?.entrantId ?? ""),
    line: typeof (p as { line?: unknown } | null)?.line === "string" ? (p as { line: string }).line : "",
  }));
  return { headline, perSide: sides, detail: typeof detail === "object" && detail !== null ? (detail as Record<string, unknown>) : {} };
}

/** The card's live score for a match in play, or null when the engine has published no score yet (the card says so itself). */
export function courtCardScore(input: CardInput, words: CardWords): CardScore | null {
  const s = storedSummary(input.summary);
  if (s === null) return null;
  const rule = Object.hasOwn(CARD_RULES, input.sportKey) ? CARD_RULES[input.sportKey]! : otherRule;
  return rule(s, input, words);
}
