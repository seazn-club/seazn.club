// What the hall TV channel shows next (design §5). Pure: the read's data in, turns out; the screen owns the timer.
//
// The MAIN list is the ticked divisions in their order, each scene by scene (champion, table, up next, bracket, results); the
// LIVE list is the matches in play, in the read's start order. While anything is live they take turns, one main, one live.
//
// A refresh rebuilds both lists under the turn on screen, so the cursor remembers WHAT it showed, not where in a list it was:
// the main turn by its key and its place in the order, the live one by its match. A scene that moved is found again; a scene
// that vanished is stepped over, and the rotation carries on from where it stood (Review Focus 4).
import { bracketTurns, type BracketTurn } from "./bracket-turns";
import type { ChannelData, DivisionDeck, Slide } from "./types";

export const SCENE_MS = 9_000;
export const LIVE_MS = 10_000;

export type SceneKind = "champion" | "table" | "upnext" | "bracket" | "results" | "live" | "holding";

export interface Turn {
  kind: SceneKind;
  /** Stable across refreshes: `{divisionId}:{slide key}` (a split bracket's part adds its own tail, `bracket-turns.ts`),
   *  `{divisionId}:champion`, `live:{fixtureId}` or `holding`. */
  key: string;
  order: readonly [division: number, scene: number, part: number];
  divisionId: string | null;
  ms: number;
}

export interface Playlist {
  main: Turn[];
  live: Turn[];
}

/** The main list's scenes, in the order a division shows them and the rail names them. */
const MAIN_KINDS = ["champion", "table", "upnext", "bracket", "results"] as const;
const rankOf = (kind: SceneKind): number => {
  const at = (MAIN_KINDS as readonly SceneKind[]).indexOf(kind);
  return at === -1 ? MAIN_KINDS.length : at;
};

/** Sorts before every division, so whatever follows a holding screen starts at the first scene. */
const HOLDING: Turn = { kind: "holding", key: "holding", order: [-1, -1, -1], divisionId: null, ms: SCENE_MS };

/** The scene a deck's slide is. A cached "in play" slide is none: live matches come from the read's own list, which is current. */
function kindOf(slide: Slide): "table" | "upnext" | "bracket" | "results" | null {
  if (slide.kind === "standings") return "table";
  if (slide.kind === "bracket") return "bracket";
  return slide.scene === "live" ? null : slide.scene;
}

function divisionTurns(deck: DivisionDeck, index: number): Turn[] {
  const turn = (kind: SceneKind, name: string, part: number): Turn => ({
    kind,
    key: `${deck.divisionId}:${name}`,
    order: [index, rankOf(kind), part],
    divisionId: deck.divisionId,
    ms: SCENE_MS,
  });
  return MAIN_KINDS.flatMap((kind) => {
    if (kind === "champion") return deck.crown === null ? [] : [turn("champion", "champion", 0)];
    // A bracket takes a turn a screen: none while it cannot be drawn, several where one would crowd the names.
    const names = deck.slides
      .filter((s) => kindOf(s) === kind)
      .flatMap((s) => (s.kind === "bracket" ? bracketTurns(s).map((t) => t.key) : [s.key]));
    return names.map((name, part) => turn(kind, name, part));
  });
}

export function playlistOf(data: ChannelData): Playlist {
  const live = data.live.map(
    (l, part): Turn => ({
      kind: "live",
      key: `live:${l.match.fixtureId}`,
      order: [data.divisions.findIndex((d) => d.divisionId === l.match.divisionId), rankOf("live"), part],
      divisionId: l.match.divisionId,
      ms: LIVE_MS,
    }),
  );
  // A match in play is a started channel even while every cached deck still says otherwise.
  const started = live.length > 0 || data.divisions.some((d) => d.started);
  const main = started ? data.divisions.flatMap(divisionTurns) : [];
  return main.length === 0 && live.length === 0 ? { main: [HOLDING], live } : { main, live };
}

/** The slide a turn draws. Champion, live and holding turns draw none. */
export function slideOfTurn(data: ChannelData, turn: Turn): Slide | undefined {
  const deck = data.divisions.find((d) => d.divisionId === turn.divisionId);
  return deck?.slides.find((s) => {
    const key = `${deck.divisionId}:${s.key}`;
    return turn.key === key || (s.kind === "bracket" && turn.key.startsWith(`${key}:`));
  });
}

/** The part of its bracket a bracket turn draws; none for any other turn, or once a refresh has taken it away. */
export function bracketTurnOf(data: ChannelData, turn: Turn): BracketTurn | undefined {
  const slide = slideOfTurn(data, turn);
  return slide?.kind === "bracket" ? bracketTurns(slide).find((t) => `${turn.divisionId}:${t.key}` === turn.key) : undefined;
}

/** When the holding screen says play starts: the earliest of the divisions, and nothing once any of them has started (a started
 *  channel with nothing to show must not announce a start that has passed). */
export function holdingStartsAt(data: ChannelData): string | null {
  if (data.live.length > 0 || data.divisions.some((d) => d.started)) return null;
  const starts = data.divisions.flatMap((d) => (d.firstStartsAt === null ? [] : [d.firstStartsAt]));
  return starts.sort((a, b) => Date.parse(a) - Date.parse(b))[0] ?? null;
}

export interface Cursor {
  /** The main turn last shown, by its place in the order. */
  main: Turn["order"] | null;
  /** The live turn last shown, by its key. */
  live: string | null;
  showing: "main" | "live";
  /** The main turn's key: it is found again wherever a refresh moved it. */
  mainKey?: string | null;
  /** Where the live turn stood: if its match ends, the one now standing there is next. */
  liveAt?: number;
}

/** Before the first turn. */
export const START: Cursor = { main: null, live: null, showing: "live" };

const compare = (a: Turn["order"], b: Turn["order"]): number => a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
const wrap = (i: number, n: number): number => ((i % n) + n) % n;

/** The main turn the cursor showed, or, where a refresh removed it, the gap it left: the place it would take in today's list.
 *  A division that is still on the list keeps the scene's place within it, wherever the division now stands; a division that is
 *  gone leaves its place to the next, which starts from its first scene. */
function mainAnchor(cursor: Cursor, main: readonly Turn[]): { at: number } | { gap: number } {
  const at = main.findIndex((t) => t.key === cursor.mainKey);
  if (at !== -1) return { at };
  const [index, scene, part] = cursor.main!;
  const divisionId = cursor.mainKey?.slice(0, cursor.mainKey.indexOf(":"));
  const mine = main.find((t) => t.divisionId === divisionId);
  const gone: Turn["order"] = mine === undefined ? [index, -1, -1] : [mine.order[0], scene, part];
  const gap = main.findIndex((t) => compare(t.order, gone) >= 0);
  return { gap: gap === -1 ? main.length : gap };
}

function mainAt(cursor: Cursor, main: readonly Turn[], move: "next" | "previous" | "this"): Turn {
  const n = main.length;
  if (cursor.main === null) return main[move === "previous" || move === "this" ? n - 1 : 0]!;
  const anchor = mainAnchor(cursor, main);
  if ("at" in anchor) return main[wrap(anchor.at + (move === "next" ? 1 : move === "previous" ? -1 : 0), n)]!;
  // A gap: the turn now standing in it is the next one; the one before it is both "previous" and what is shown in its place.
  return main[wrap(move === "next" ? anchor.gap : anchor.gap - 1, n)]!;
}

function liveAt(cursor: Cursor, live: readonly Turn[], move: "next" | "previous" | "this"): Turn {
  const n = live.length;
  if (cursor.live === null) return live[move === "next" ? 0 : n - 1]!;
  const at = live.findIndex((t) => t.key === cursor.live);
  if (at !== -1) return live[wrap(at + (move === "next" ? 1 : move === "previous" ? -1 : 0), n)]!;
  const gap = cursor.liveAt ?? 0;
  return live[wrap(move === "next" ? gap : gap - 1, n)]!;
}

const atMain = (cursor: Cursor, turn: Turn): Cursor => ({ ...cursor, main: turn.order, mainKey: turn.key });
const atLive = (cursor: Cursor, turn: Turn, live: readonly Turn[]): Cursor => ({ ...cursor, live: turn.key, liveAt: live.indexOf(turn) });

/** One turn on (`1`) or back (`-1`). Back undoes forward: the turn before, with the other list wound back to match. */
export function step(cursor: Cursor, list: Playlist, by: 1 | -1): { cursor: Cursor; turn: Turn } {
  const { main, live } = list;
  // `playlistOf` never returns this (it holds the holding turn); a caller that does has no screen to show.
  if (main.length === 0 && live.length === 0) throw new Error("channel playlist: nothing to step through");
  const toMain = (turn: Turn, from = cursor) => ({ cursor: { ...atMain(from, turn), showing: "main" as const }, turn });
  const toLive = (turn: Turn, from = cursor) => ({ cursor: { ...atLive(from, turn, live), showing: "live" as const }, turn });

  if (by === 1) {
    const liveTurn = live.length > 0 && (cursor.showing === "main" || main.length === 0);
    return liveTurn ? toLive(liveAt(cursor, live, "next")) : toMain(mainAt(cursor, main, "next"));
  }
  if (main.length === 0) return toLive(liveAt(cursor, live, "previous"));
  if (live.length === 0) return toMain(mainAt(cursor, main, cursor.showing === "live" ? "this" : "previous"));
  if (cursor.showing === "live") {
    // Back from a live match to the scene before it; the live list winds back so forward shows the same match again.
    const turn = mainAt(cursor, main, "this");
    return toMain(turn, atLive(cursor, liveAt(cursor, live, "previous"), live));
  }
  const turn = liveAt(cursor, live, "this");
  return toLive(turn, atMain(cursor, mainAt(cursor, main, "previous")));
}

export interface RailItem {
  kind: SceneKind;
  current: boolean;
  /** "2 of 3", on the current item alone and only when there is more than one to count. */
  count: { index: number; of: number } | null;
}

/** The rail under the turn on screen: the scenes its division has, then Live while anything is. A holding screen has none. */
export function railOf(turn: Turn, list: Playlist): RailItem[] {
  if (turn.kind === "holding") return [];
  const mine = list.main.filter((t) => t.divisionId === turn.divisionId);
  const counted = (parts: readonly Turn[]): RailItem["count"] => {
    const at = parts.findIndex((t) => t.key === turn.key);
    return at === -1 || parts.length < 2 ? null : { index: at + 1, of: parts.length };
  };
  const rail: RailItem[] = [];
  for (const kind of MAIN_KINDS) {
    const parts = mine.filter((t) => t.kind === kind);
    const current = turn.kind === kind;
    // The scene on screen keeps its segment even if a refresh has just emptied it.
    if (parts.length > 0 || current) rail.push({ kind, current, count: current ? counted(parts) : null });
  }
  const current = turn.kind === "live";
  if (list.live.length > 0 || current) rail.push({ kind: "live", current, count: current ? counted(list.live) : null });
  return rail;
}
