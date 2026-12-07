// The figures a TV design draws, in ONE place so the board and the wall's cell cannot disagree about which number is which (the
// shared-reader rule `lib/score/levels.ts` states for Match Day and the public match page). Pure; no sport is read: a set sport's
// levels, or a sport's headline lines, arrive in the match already read by the read model.
import { interpolate } from "@/lib/i18n-runtime";
import type { CourtMatch, TvLabels } from "../types";

/** Nothing published yet: a dash, never an invented "0". */
const NO_FIGURE = "–";

/** Whole seconds since kick-off as `mm:ss`, counting up, minutes unbounded (football's 67:12, a long final's 119:59). Total: a
 *  negative, fractional or non-finite reading is the clock's floor or its whole seconds, never NaN. */
export function formatClock(seconds: number): string {
  const s = Number.isFinite(seconds) ? Math.max(0, Math.floor(seconds)) : 0;
  const mm = String(Math.floor(s / 60)).padStart(2, "0");
  const ss = String(s % 60).padStart(2, "0");
  return `${mm}:${ss}`;
}

/** A figure's size bucket, stepping down with its length so it stays inside its half: a score ("21"), a three-digit run ("142"),
 *  a cricket line ("142/4"), a long one ("142/10"). The sheet maps each bucket to a size in its container's units. */
export function figureSize(text: string): "xl" | "l" | "m" | "s" {
  const n = [...text].length;
  if (n <= 2) return "xl";
  if (n <= 3) return "l";
  if (n <= 5) return "m";
  return "s";
}

/** What each half draws for a match in play: the open level's points (a set's, a tennis game's, a tie-break's), else the engine's
 *  per-side headline lines (goals, a cricket total, the sets won between sets), else a dash. A game point called advantage is the
 *  reader's word (`labels.advantage`), never the engine's English "Ad". */
export function figuresOf(match: CourtMatch, labels: Pick<TvLabels, "advantage">): [string, string] {
  const live = match.levels?.live ?? null;
  if (live !== null) {
    const side = (i: 0 | 1): string => (live.kind === "game" && live.sides[i] === "Ad" ? labels.advantage : live.sides[i]);
    return [side(0), side(1)];
  }
  return match.lines ?? [NO_FIGURE, NO_FIGURE];
}

export interface LevelEntry {
  label: string;
  value: string;
}

/** The pill under the court: the sets (or games) won and, in tennis, the games of the set in play. Only while a level is open: with
 *  none the halves already read the sets won, and the pill would say it twice. */
export function levelsPill(match: CourtMatch, labels: Pick<TvLabels, "levelWon" | "levelMid">): LevelEntry[] {
  const levels = match.levels;
  if (levels === null || levels.live === null) return [];
  const out: LevelEntry[] = [{ label: labels.levelWon, value: `${levels.won[0]}–${levels.won[1]}` }];
  if (levels.mid !== null)
    out.push({
      label: labels.levelMid,
      value: `${levels.mid[0]}–${levels.mid[1]}`,
    });
  return out;
}

export interface HistoryEntry {
  /** "Game 2", in the caller's words (`labels.historyGame`, its `{n}` filled). */
  label: string;
  /** A completed game's scores, home then away ("21–17"); the open game's is the caller's "in play". */
  value: string;
  /** True for the game being played: the one entry the sheet paints in the signal colour. */
  open: boolean;
}

/** The set-history pill (badminton's, the owner-signed mock's "Game 1 21–17 | Game 2 in play"): each COMPLETED game's own scores in play
 *  order (`levels.closed`), then the game in play. Between games there is no open entry and the completed ones still read; with
 *  nothing completed and nothing in play (a match not yet started) there is no pill. The sets-won pill (`levelsPill`) is the same
 *  numbers summed, so a design draws one pill or the other, never both. */
export function historyPill(match: CourtMatch, labels: Pick<TvLabels, "historyGame" | "historyInPlay">): HistoryEntry[] {
  const levels = match.levels;
  if (levels === null) return [];
  // The view arrives as JSON from a server that may be a deploy behind this screen's script: a levels object with no `closed` list
  // (the field is new) reads as no completed games, never as a crash of a screen nobody is standing at.
  const closed = Array.isArray(levels.closed) ? levels.closed : [];
  const out: HistoryEntry[] = closed.map((g, i) => ({
    label: interpolate(labels.historyGame, { n: i + 1 }),
    value: `${g.home}–${g.away}`,
    open: false,
  }));
  if (levels.live !== null)
    out.push({
      label: interpolate(labels.historyGame, { n: out.length + 1 }),
      value: labels.historyInPlay,
      open: true,
    });
  return out;
}

/** A standings row's size bucket: the table steps down as its rows grow so all of them stay on the board (up to the eight the read
 *  model keeps), larger for a short table that has the room. */
export function tableSize(rows: number): "l" | "m" | "s" {
  if (rows <= 4) return "l";
  if (rows <= 6) return "m";
  return "s";
}
