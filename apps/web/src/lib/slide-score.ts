// The noticeboard slideshow's score, as a TV scoreboard (owner layout A, 2026-12-08): one line per side, the match figure, then one
// column per set or game, so no surface prints a score as one long string. Pure and client-safe: the slide builders
// (`server/slideshow-data.ts`) shape it, the board draws it.
//
// Read from the engine's STRUCTURED summary, never from its headline (as `lib/score/levels.ts`, which this shares its live level
// with):
//   - `perSide[].line` — each side's figure: sets or games won, goals, a cricket total, a chess point. A line may end in one
//     bracket ("2 (4p)" penalties, "2 (3)" a shoot-out, "142/4 (18.3)" overs, carrom's "1 (14)" game in play).
//   - `detail.sets` — `{home, away, closed, tb?, mtb?}[]` (badminton, table tennis, volleyball, tennis): the set columns.
//   - `detail.games` — `{score, winner}[]` (carrom): the game columns.
// A sport with neither table draws its figures alone — except what decides a match OUTSIDE its figures, which would otherwise
// leave two equal-looking lines under a bold winner:
//   - `detail.superOver` — `{home, away}` (cricket): its own labelled column.
//   - `detail.tiebreak` — `{rung?, score?}` (chess: rapid, blitz, Armageddon): the rung as the tag, its score as a column.
//   - the period kernel (`detail.phase`, hockey and ice hockey): the live period, a shoot-out, or overtime, as the tag.
// A summary with no per-side figures keeps its headline as text, so a row is never blank where there is something to read.
import type { Dict } from "@/lib/i18n-constants";
import type { MessageKey } from "@/lib/i18n-keys";
import { lookup } from "@/lib/i18n-runtime";
import { setBreakdown } from "@/lib/public-site";
import { levelWords, scoreLevels } from "@/lib/score/levels";
import type { SlotLabelLookup } from "@/lib/slot-label";

/** Home, away. */
export type SlideSide = 0 | 1;

export interface SlideFigure {
  /** The big figure: "3", "142/4", "½". */
  main: string;
  /** The line's closing bracket, drawn small beside it: "(4p)", "(18.3)". */
  note?: string;
}

export interface SlideCell {
  value: string;
  /** Tennis: the loser's tie-break points, drawn as a superscript beside the loser's games ("7-6(5)": 6⁵). */
  tiebreak?: string;
}

export interface SlideColumn {
  /** `set`: a finished (or stopped) set or game. `current`: tennis's games in the set in play. `points`: the live points.
   *  `decider`: a super over, or a chess tie-break's score. */
  kind: "set" | "current" | "points" | "decider";
  cells: [SlideCell, SlideCell];
  /** Who took it; null while it is open, and for a drawn game. */
  won: SlideSide | null;
  /** Drawn small in each cell: what the column is, where it is not the next set. */
  label?: string;
}

export type SlideScore =
  | { kind: "board"; figures: [SlideFigure, SlideFigure]; columns: SlideColumn[]; /** The match's own word beside it. */ tag?: string }
  /** Nothing structured to draw: the engine's own words, which the board wraps inside its box. */
  | { kind: "text"; text: string };

/** The reader's words for what the engine states as a token. */
export interface SlideWords {
  /** A tennis advantage point (`matchCentre.level.advantage`). */
  advantage: string;
  /** The super over column's label. */
  superOver: string;
  /** A period-sport phase in notation ("P2", "Q2", "OT", "SHOOTOUT"). */
  phase: (token: string) => string;
  /** A chess tie-break rung; null while one is being played. */
  tiebreak: (rung: string | null) => string;
}

/** The words in one locale: `dict` is the public catalog (the advantage point, the period notation), `ui` the organiser
 *  catalog's lookup (the super over's label and the tie-break rungs' names). */
export function slideWords(dict: Dict, ui: SlotLabelLookup): SlideWords {
  return {
    advantage: levelWords(dict).advantage,
    superOver: ui("slideshow.col.superOver"),
    phase: (token) => {
      const word = lookup(dict, `term.short.${token}`);
      return typeof word === "string" ? word : token;
    },
    tiebreak: (rung) => ui(rung === null ? "event.boardgame.tiebreak" : (`rules.field.tiebreakRungs.option.${rung}` as MessageKey)),
  };
}

export interface SlideScoreContext {
  homeId: string | null;
  awayId: string | null;
  /** The match is being played: its open set is live, not a stopped one. */
  inPlay: boolean;
  words: SlideWords;
  /** The fixture's stored outcome: `method` says an overtime win, `winner` which side a tie-break score belongs to. */
  outcome?: unknown;
}

/** A side whose figure the engine has not published, beside one that has. */
const NO_FIGURE = "–";
/** A board game not yet decided says only this: the board draws its own "vs". */
const UNPLAYED_HEADLINE = "vs";

type PerSide = { entrantId: string; line: string };

function perSideOf(summary: object): [PerSide, PerSide] | null {
  const raw = (summary as { perSide?: unknown }).perSide;
  if (!Array.isArray(raw) || raw.length !== 2) return null;
  const ok = raw.every((p) => typeof p === "object" && p !== null && typeof (p as PerSide).line === "string");
  return ok ? (raw as [PerSide, PerSide]) : null;
}

/** A line's figure and its closing bracket, apart. */
function figureOf(line: string, columns: boolean): SlideFigure {
  if (line === "") return { main: NO_FIGURE };
  const bracket = /^(.*\S) (\([^()]*\))$/.exec(line);
  if (bracket === null) return { main: line };
  // With a table beside it, the bracket is the open game's points, which the columns hold.
  return columns ? { main: bracket[1]! } : { main: bracket[1]!, note: bracket[2]! };
}

/** One set or game, in the ENGINE's orientation (its home first). */
type Entry = { home: number; away: number; closed: boolean; won: SlideSide | null; tb: { home: number; away: number } | null };

const num = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

/** `detail.sets` (the set and nested kernels), or `detail.games` (carrom). Empty for every other sport, and for a table with a row
 *  this cannot read (half a table would name the wrong set). */
function tableOf(summary: object, per: [PerSide, PerSide]): Entry[] {
  const detail = (summary as { detail?: unknown }).detail;
  if (typeof detail !== "object" || detail === null) return [];
  const sets = setBreakdown(summary, "");
  if (sets !== null) {
    const raw = (detail as { sets: { tb?: unknown }[] }).sets;
    return sets.sets.map((s, i) => {
      const tb = raw[i]!.tb as { home?: unknown; away?: unknown } | undefined;
      return {
        ...s,
        won: s.closed ? winnerByScore(s.home, s.away) : null,
        tb: tb !== undefined && num(tb.home) && num(tb.away) ? { home: tb.home, away: tb.away } : null,
      };
    });
  }
  const games = (detail as { games?: unknown }).games;
  if (!Array.isArray(games)) return [];
  const out: Entry[] = [];
  for (const g of games) {
    const { score, winner } = (g ?? {}) as { score?: { home?: unknown; away?: unknown }; winner?: unknown };
    if (!num(score?.home) || !num(score?.away)) return [];
    const won = winner === per[0].entrantId ? 0 : winner === per[1].entrantId ? 1 : null;
    out.push({ home: score.home, away: score.away, closed: winner !== null && winner !== undefined, won, tb: null });
  }
  return out;
}

const winnerByScore = (home: number, away: number): SlideSide | null => (home > away ? 0 : away > home ? 1 : null);

function columnOf(kind: SlideColumn["kind"], e: Entry): SlideColumn {
  const cells: [SlideCell, SlideCell] = [{ value: String(e.home) }, { value: String(e.away) }];
  if (e.tb !== null && e.won !== null) cells[e.won === 0 ? 1 : 0].tiebreak = String(Math.min(e.tb.home, e.tb.away));
  return { kind, cells, won: e.won };
}

function columnsOf(summary: object, table: Entry[], ctx: SlideScoreContext): SlideColumn[] {
  // The live level is the one reader's (`scoreLevels`): tennis's game points are split there, and nowhere else.
  const live = ctx.inPlay ? (scoreLevels(summary)?.live ?? null) : null;
  const gamePoints = live !== null && (live.kind === "game" || live.kind === "tiebreak");
  const out: SlideColumn[] = [];
  for (const e of table) {
    if (e.closed) out.push(columnOf("set", e));
    else if (ctx.inPlay) out.push(columnOf(gamePoints ? "current" : "points", e));
    // A match that is over keeps the set it stopped in, but not an untouched one.
    else if (e.home + e.away > 0) out.push(columnOf("set", e));
  }
  if (gamePoints && table.some((e) => !e.closed)) {
    const side = (i: SlideSide): SlideCell => ({ value: live.kind === "game" && live.sides[i] === "Ad" ? ctx.words.advantage : live.sides[i] });
    out.push({ kind: "points", cells: [side(0), side(1)], won: null });
  }
  return out;
}

/** The phases of the period kernel in which play is running (its own `periodLabels` and `otLabels`; halves are football's). */
const PLAY_PHASE = /^(?:[PQH]\d+|OT\d*)$/;

/** What stands outside the per-side figures: the deciding column, in the ENGINE's orientation, and the match's tag. */
function outsideTheFigures(detail: unknown, per: [PerSide, PerSide], ctx: SlideScoreContext): { column?: SlideColumn; tag?: string } {
  if (typeof detail !== "object" || detail === null) return {};
  const { superOver, tiebreak, phase, shootout } = detail as { superOver?: unknown; tiebreak?: unknown; phase?: unknown; shootout?: unknown };
  const outcome = (ctx.outcome ?? {}) as { method?: unknown; winner?: unknown };

  const over = superOver as { home?: unknown; away?: unknown } | null | undefined;
  if (num(over?.home) && num(over?.away)) {
    const won = ctx.inPlay ? null : winnerByScore(over.home, over.away);
    return { column: { kind: "decider", label: ctx.words.superOver, cells: [{ value: String(over.home) }, { value: String(over.away) }], won } };
  }

  if (typeof tiebreak === "object" && tiebreak !== null) {
    const { rung, score } = tiebreak as { rung?: unknown; score?: unknown };
    if (typeof rung !== "string") return ctx.inPlay ? { tag: ctx.words.tiebreak(null) } : {};
    const tag = ctx.words.tiebreak(rung);
    // The engine writes a tie-break's score winner first ("1½–½").
    const parts = typeof score === "string" ? score.split("–") : [];
    const winner = per.findIndex((p) => p.entrantId === outcome.winner);
    if (parts.length !== 2 || winner < 0) return { tag };
    const cells: [SlideCell, SlideCell] = [{ value: parts[winner === 0 ? 0 : 1]! }, { value: parts[winner === 0 ? 1 : 0]! }];
    return { tag, column: { kind: "decider", cells, won: winner as SlideSide } };
  }

  // The period kernel states its phase; no other sport does.
  if (typeof phase !== "string") return {};
  if (shootout !== undefined) return { tag: ctx.words.phase("SHOOTOUT") };
  if (ctx.inPlay) return PLAY_PHASE.test(phase) ? { tag: ctx.words.phase(phase) } : {};
  return outcome.method === "extra_time" ? { tag: ctx.words.phase("OT") } : {};
}

const flip = <T>([a, b]: [T, T]): [T, T] => [b, a];
const flipColumn = (c: SlideColumn): SlideColumn => ({ ...c, cells: flip(c.cells), won: c.won === null ? null : c.won === 0 ? 1 : 0 });

/** The score of one match as the board draws it, or null when there is nothing to draw (not started, or an undecided board game). */
export function slideScoreOf(summary: unknown, ctx: SlideScoreContext): SlideScore | null {
  if (typeof summary !== "object" || summary === null) return null;
  const headline = (summary as { headline?: unknown }).headline;
  const per = perSideOf(summary);
  const table = per === null ? [] : tableOf(summary, per);
  if (per === null || (table.length === 0 && per.every((p) => p.line === ""))) {
    return typeof headline === "string" && headline !== "" && headline !== UNPLAYED_HEADLINE ? { kind: "text", text: headline } : null;
  }
  const { column, tag } = outsideTheFigures((summary as { detail?: unknown }).detail, per, ctx);
  const columns = [...columnsOf(summary, table, ctx), ...(column === undefined ? [] : [column])];
  const figures: [SlideFigure, SlideFigure] = [figureOf(per[0].line, table.length > 0), figureOf(per[1].line, table.length > 0)];
  // The engine's home may not be the fixture's: the ids say which way round to draw it.
  const swapped =
    (ctx.awayId !== null && per[0].entrantId === ctx.awayId) || (ctx.homeId !== null && per[1].entrantId === ctx.homeId);
  const marked = tag === undefined ? {} : { tag };
  return swapped
    ? { kind: "board", figures: flip(figures), columns: columns.map(flipColumn), ...marked }
    : { kind: "board", figures, columns, ...marked };
}
