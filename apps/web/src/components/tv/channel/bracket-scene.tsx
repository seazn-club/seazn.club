// One screen of a knockout stage (design §5, Review Focus 5): court lines for connectors, winners heavy, losers standing back,
// the live match outlined in the signal colour. The turn (`bracket-turns.ts`) says what is on it; this places it. Everything
// is a share of the plot, so nothing is measured in the browser and nothing leaves the screen. The geometry is the
// old noticeboard's own: the engine's layouts, the two sides facing, the lanes over one another.
import type { CSSProperties, ReactElement } from "react";
import { doubleElimBracket, pagePlayoffBracket, twoSidedBracket } from "@seazn/engine/scheduling/bracket-layout";
import { LineCells, ScoreTag, scoreTracks, type ScoreTracks } from "@/components/v2/slideshow-score";
import { nameEm, playerLines, twoLineEm } from "../designs/shared/names";
import { SideName, widthStyle } from "../designs/shared/side-name";
import { BRACKET_NAME_FLOOR_PX, roundColumns, type BracketTurn } from "./bracket-turns";
import type { BracketSlideFixture, ChannelWords } from "./types";

/** In `cqw` of the 16:9 stage: the plot's width, the room between columns for the lines, a tile's side padding, the widest a
 *  name's room is let grow, and the least and most room worth keeping the finished games for. */
const PLOT = 96;
const GAP = 1.4;
const PAD = 1;
const NAME_MOST = 34;
const KEEP_GAMES = { least: 10, most: 15 } as const;
/** The floor in `cqw`: 16px of a 1280 wide stage. */
const FLOOR = BRACKET_NAME_FLOOR_PX / 12.8;
/** A tile's text, by how many matches stand one above another on the screen. */
const sizeFor = (down: number): number => (down <= 2 ? 1.9 : down <= 4 ? 1.7 : 1.45);
/** A column of more than four matches draws a side on one line; a shorter one beside it keeps two. */
const DENSE_OVER = 4;
/** The score's own text, no larger than the names' (smaller still where eight stand in a column), and its columns' gap in em
 *  of it. */
const scoreSizeFor = (down: number): number => (down <= DENSE_OVER ? Math.min(sizeFor(down), 1.6) : 1.35);
const SCORE_GAP_EM = 0.25;
/** Between two tiles of a column, as a share of the plot's height. */
const APART = 0.012;
/** A winner's name is set heavy (weight 900), about this much wider than the estimate, which is of weight 700. */
const HEAVY = 1.08;
/** What a name's size leaves beside it, in em of the name (the sheet's `+ 0.3`). */
const SPARE_EM = 0.3;
/** The least a column's names keep, in `cqw`, when it hands width to a fuller one. */
const LEAST_ROOM = 9;

const round3 = (n: number): number => Math.round(n * 1000) / 1000;
const pct = (share: number): string => `${round3(share * 100)}%`;

/** One match's place: its column, the share of the plot's height where its middle is, and the share it may take. */
interface Tile {
  f: BracketSlideFixture;
  column: number;
  y: number;
  room: number;
  caption?: string;
  /** A name standing just over a tile that is alone half way down its column, where a heading at the top would be far off. */
  over?: string;
  /** What the old slideshow's tests and the e2e read a place by. */
  data?: Record<`data-${string}`, string>;
}
/** A court line from one tile to another; `drop` is a loser's way down (dashed), `bend` moves where it turns. */
interface Link {
  from: Tile;
  to: Tile;
  drop?: true;
  bend?: number;
}
/** What a layout asks for: how many columns, the heading over each (none where the tiles carry their own), the tiles, the lines,
 *  the words standing in the plot, and how many matches deep its text is sized for. */
interface Plan {
  columns: number;
  heads: (string | undefined)[];
  tiles: Tile[];
  links: Link[];
  notes: { word: string; y: number }[];
  down: number;
  /** Two halves facing: a column and the one across from it are always drawn alike. */
  mirrored?: true;
}

const fill = (template: string, n: number): string => template.replace("{n}", String(n));

/** A round that is not its lane's last, by how many rounds before it: the names the waiting sides call it by (the public namer's). */
const earlier = (back: number, words: ChannelWords): string =>
  back === 1 ? words.rounds.semi : back === 2 ? words.rounds.quarter : fill(words.rounds.roundOf, 2 ** (back + 1));

type SideNo = 0 | 1;
const SIDES: readonly SideNo[] = [0, 1];
const shortOf = (f: BracketSlideFixture, side: SideNo): string | undefined => (side === 0 ? f.home_short : f.away_short);

/** What a side reads: its name or its feeder's sentence (the short form where its column takes it), else the TBD word. */
const sideText = (f: BracketSlideFixture, side: SideNo, short: boolean, words: ChannelWords): string =>
  (short ? shortOf(f, side) : undefined) ?? (side === 0 ? f.home : f.away) ?? words.tbd;

/** The least width, in em, at which a name takes no more than two lines: a pair's longer player; else its best break, after a
 *  space or a hyphen as the browser's; one long word breaks anywhere. */
function twoLines(name: string): number {
  const breaks = [...name.matchAll(/[ -]/g)].map((m) => m.index + 1).filter((at) => at < name.length);
  if (breaks.length === 0 || playerLines(name).length > 1) return twoLineEm(name);
  return Math.min(...breaks.map((at) => Math.max(nameEm(name.slice(0, at).replace(/ $/, "")), nameEm(name.slice(at)))));
}

/** A side's width in em as it is drawn: on one line where its column is full, else on two; wider if it won. */
const sideEm = (f: BracketSlideFixture, side: SideNo, words: ChannelWords, short: boolean, dense: boolean): number =>
  (dense ? nameEm : twoLines)(sideText(f, side, short, words)) * (f.winner === side ? HEAVY : 1);

/** Evenly down a column: the middle of row `row` of `rows`, between `top` and `bottom`. */
const spread = (row: number, rows: number, top = 0, bottom = 1): { y: number; room: number } => ({
  y: top + ((row + 0.5) / rows) * (bottom - top),
  room: (bottom - top) / rows - APART,
});

/** The lines from one column's tiles into the next's, two into one or one straight on. */
function joined(from: readonly Tile[], to: readonly Tile[]): Link[] {
  const ratio = from.length / to.length;
  return Number.isInteger(ratio) ? from.map((tile, i) => ({ from: tile, to: to[Math.floor(i / ratio)]! })) : [];
}

/** Two sides facing each other, the final between them; a part of the draw with no final is its two halves facing. */
function knockout(turn: BracketTurn, words: ChannelWords): Plan {
  const rounds = roundColumns(turn.fixtures);
  const named = (round: number): string => (round === turn.rounds.last ? words.final : earlier(turn.rounds.last - round, words));
  const hasFinal = rounds.at(-1)![0]!.round_no === turn.rounds.last;
  const sides = hasFinal ? rounds.slice(0, -1) : rounds;
  const columns = 2 * sides.length + (hasFinal ? 1 : 0);
  const heads: Plan["heads"] = Array.from({ length: columns });
  const tiles: Tile[] = [];
  const links: Link[] = [];
  const halves = (["L", "R"] as const).map((side) =>
    sides.map((round, depth) => {
      const half = side === "L" ? round.slice(0, round.length / 2) : round.slice(round.length / 2);
      const column = side === "L" ? depth : columns - 1 - depth;
      heads[column] = named(round[0]!.round_no);
      return half.map((f, row): Tile => ({ f, column, ...spread(row, half.length), data: { "data-side": side } }));
    }),
  );
  for (const half of halves) {
    half.forEach((column, depth) => {
      tiles.push(...column);
      if (depth > 0) links.push(...joined(half[depth - 1]!, column));
    });
  }
  if (hasFinal) {
    const laid = twoSidedBracket(turn.fixtures);
    const thirdId = laid.ok ? laid.layout.thirdPlaceId : undefined;
    const centre = sides.length;
    heads[centre] = words.final;
    for (const f of rounds.at(-1)!) {
      if (f.id === thirdId) {
        tiles.push({ f, column: centre, y: 0.83, room: 0.32, caption: words.rounds.thirdPlace, data: { "data-side": "center" } });
        continue;
      }
      const final: Tile = { f, column: centre, y: 0.5, room: thirdId === undefined ? 0.6 : 0.3, data: { "data-side": "center" } };
      tiles.push(final);
      for (const half of halves) for (const from of half.at(-1) ?? []) links.push({ from, to: final });
    }
  }
  return { columns, heads, tiles, links, notes: [], down: Math.max(...halves[0]!.map((c) => c.length), 1), mirrored: true };
}

/** One lane of a double elimination, left to right; the winners' ends in the grand final and, while one may be owed, its reset. */
function lane(turn: BracketTurn, words: ChannelWords): Plan {
  const winners = turn.lane === "winners";
  // A reset nobody owes has no tile, no heading and no column (the owner's rule for the slideshow's bracket).
  const rounds = roundColumns(turn.fixtures.filter((f) => f.reset !== "not_owed"));
  // What comes after the lane's own rounds, on the winners' screen only: the grand final, then its reset.
  const beyond = rounds.filter((round) => round[0]!.round_no > turn.rounds.last);
  const heads = rounds.map((round) => {
    const no = round[0]!.round_no;
    if (beyond.includes(round)) return round === beyond[0] ? words.grandFinal : words.reset;
    if (no === turn.rounds.last) return winners ? words.rounds.winnersFinal : words.rounds.losersFinal;
    return winners ? earlier(turn.rounds.last - no, words) : fill(words.rounds.losersRound, no - turn.rounds.first + 1);
  });
  const columns = rounds.map((round, column) =>
    round.map((f, row): Tile => {
      const grand = f.round_no > turn.rounds.last;
      return { f, column, ...spread(row, round.length), data: { "data-lane": grand ? "GF" : winners ? "WB" : "LB" } };
    }),
  );
  // No line into the reset: it is the grand final again, not a round after it.
  const links = columns.flatMap((column, i) => (i > 0 && rounds[i] !== beyond[1] ? joined(columns[i - 1]!, column) : []));
  return { columns: columns.length, heads, tiles: columns.flat(), links, notes: [], down: Math.max(...rounds.map((r) => r.length)) };
}

/** A small double elimination whole: winners over losers, the grand final between their ends. */
function tree(turn: BracketTurn, words: ChannelWords): Plan {
  // A reset nobody owes is not handed to the layout, which then is a bracket's with no reset: no tile, no name, no column.
  const fixtures = turn.fixtures.filter((f) => f.reset !== "not_owed");
  const laid = doubleElimBracket(fixtures);
  if (!laid.ok) return { columns: 0, heads: [], tiles: [], links: [], notes: [], down: 1 };
  const { nodes, connectors, k, lbCols, wbRows, lbRows, resetId } = laid.layout;
  const byId = new Map(fixtures.map((f) => [f.id, f]));
  const lanes = Math.max(k, lbCols);
  const columns = lanes + (resetId === undefined ? 1 : 2);
  // Each lane under its own name, the winners' share of the height by how many matches stand in it.
  const CAPTION = 0.07;
  const split = wbRows / (wbRows + lbRows);
  const tiles: Tile[] = [];
  const place = (id: string, column: number, spot: { y: number; room: number }, inLane: string) => {
    const tile: Tile = { f: byId.get(id)!, column, ...spot, data: { "data-lane": inLane } };
    tiles.push(tile);
    return tile;
  };
  const inColumn = (name: "WB" | "LB", column: number) => nodes.filter((n) => n.lane === name && n.col === column).sort((a, b) => a.row - b.row);
  const sides = (["WB", "LB"] as const).map((name) =>
    Array.from({ length: name === "WB" ? k : lbCols }, (_, column) => {
      const list = inColumn(name, column);
      const [top, bottom] = name === "WB" ? [CAPTION, split - APART] : [split + CAPTION, 1];
      return list.map((n, row) => place(n.fixtureId, column, spread(row, list.length, top, bottom), name));
    }),
  );
  const links = connectors.flatMap((c) => {
    const side = sides[c.lane === "WB" ? 0 : 1]!;
    return [{ from: side[c.col - 1]![c.fromRow]!, to: side[c.col]![c.toRow]! }];
  });
  const finals = sides.flatMap((side) => side.at(-1)?.slice(0, 1) ?? []);
  const middle = finals.reduce((sum, t) => sum + t.y, 0) / finals.length;
  for (const n of nodes.filter((x) => x.lane === "GF")) {
    const tile = place(n.fixtureId, lanes + n.col, { y: middle, room: 0.24 }, "GF");
    tile.over = n.col === 0 ? words.grandFinal : words.reset;
    if (n.col === 0) links.push(...finals.map((from) => ({ from, to: tile })));
  }
  const notes = [
    { word: words.winnersBracket, y: 0 },
    { word: words.losersBracket, y: split },
  ];
  return { columns, heads: [], tiles, links, notes, down: wbRows + lbRows };
}

/** Rungs one above another, the final at the top; each says which rung it is, counted from the bottom of the whole ladder. */
function ladder(turn: BracketTurn, words: ChannelWords): Plan {
  const rungs = roundColumns(turn.fixtures).flat().reverse();
  const tiles = rungs.map(
    (f, row): Tile => ({
      f,
      column: 0,
      ...spread(row, rungs.length),
      caption: f.round_no === turn.rounds.last ? words.final : fill(words.rung, f.round_no - turn.rounds.first + 1),
    }),
  );
  return { columns: 1, heads: [], tiles, links: tiles.slice(1).map((from, i) => ({ from, to: tiles[i]! })), notes: [], down: rungs.length };
}

/** The page play-off's card: qualifier 1 over the eliminator, qualifier 2, the final. */
function pagePlayoff(turn: BracketTurn, words: ChannelWords): Plan {
  const laid = pagePlayoffBracket(turn.fixtures);
  if (!laid.ok) return { columns: 0, heads: [], tiles: [], links: [], notes: [], down: 1 };
  const spot = {
    q1: { column: 0, y: 0.2, caption: words.qualifier1 },
    eliminator: { column: 0, y: 0.78, caption: words.eliminator },
    q2: { column: 1, y: 0.62, caption: words.qualifier2 },
    final: { column: 2, y: 0.36, caption: words.final },
  } as const;
  const byId = new Map(turn.fixtures.map((f) => [f.id, f]));
  const by = {} as Record<keyof typeof spot, Tile>;
  for (const n of laid.layout.nodes) by[n.slot] = { f: byId.get(n.fixtureId)!, ...spot[n.slot], room: 0.34, data: { "data-slot": n.slot } };
  const links: Link[] = [
    { from: by.q1, to: by.q2, drop: true },
    { from: by.eliminator, to: by.q2 },
    { from: by.q1, to: by.final, bend: 0.8 },
    { from: by.q2, to: by.final },
  ];
  return { columns: 3, heads: [], tiles: Object.values(by), links, notes: [], down: 2 };
}

function planOf(turn: BracketTurn, words: ChannelWords): Plan {
  switch (turn.stageKind) {
    case "knockout":
      return knockout(turn, words);
    case "double_elim":
      return turn.lane === "all" ? tree(turn, words) : lane(turn, words);
    case "stepladder":
      return ladder(turn, words);
    case "page_playoff":
      return pagePlayoff(turn, words);
  }
}

/** A match's score without its finished games: the figure stands alone. */
const figureOnly = (score: BracketSlideFixture["score"]): BracketSlideFixture["score"] => (score?.kind === "board" ? { ...score, columns: [] } : score);

/** The name room under which the finished games give way: what the widest name on the screen takes at the floor, so a name is
 *  not cut to make room for a game's points. Where eight stand in a column a pair's two players share one line, so the most. */
function roomWorthKeeping(plan: Plan, words: ChannelWords): number {
  if (plan.down > DENSE_OVER) return KEEP_GAMES.most;
  // A waiting side can always be said shorter, so the games never give way for it.
  const widest = Math.max(0, ...plan.tiles.flatMap((t) => SIDES.map((side) => sideEm(t.f, side, words, true, false))));
  return Math.min(KEEP_GAMES.most, Math.max(KEEP_GAMES.least, widest * FLOOR));
}

/** What each column's names take at the floor, in `cqw`: its widest side, no less than a column keeps and no more than a name is
 *  ever given. */
function wantsOf(plan: Plan, words: ChannelWords, short: ReadonlySet<number>, dense: readonly boolean[]): number[] {
  const wants = dense.map((full, column) => {
    const ems = plan.tiles
      .filter((t) => t.column === column && t.f.noMatch !== true)
      .flatMap((t) => (t.f.reset === "if_needed" ? [nameEm(words.ifNeeded)] : SIDES.map((side) => sideEm(t.f, side, words, short.has(column), full))));
    return Math.min(NAME_MOST, Math.max(LEAST_ROOM, (Math.max(0, ...ems) + SPARE_EM) * FLOOR));
  });
  return plan.mirrored ? wants.map((want, i) => Math.max(want, wants[wants.length - 1 - i]!)) : wants;
}

/** An even share each, unless a column needs more than that: then the width goes where the names are. The smallest needs are met
 *  first (a waiting side's sentence on two lines asks little), and the fullest columns split what is left. */
function byNeed(share: number, wants: readonly number[]): number[] {
  if (wants.every((want) => want <= share)) return wants.map(() => share);
  let left = share * wants.length;
  const rooms = wants.map(() => 0);
  const smallestFirst = wants.map((_, i) => i).sort((a, b) => wants[a]! - wants[b]!);
  smallestFirst.forEach((column, met) => {
    rooms[column] = Math.min(wants[column]!, left / (wants.length - met));
    left -= rooms[column]!;
  });
  return rooms.map((room) => room + left / wants.length);
}

/** The columns across the plot: the names' room (an even share, moved by need), each column as much more as its own scores
 *  take. Where the finished games would leave the names too little, the match figure stands alone. */
function widths(plan: Plan, score: number, least: number, wants: readonly number[]) {
  const inColumn = Array.from({ length: plan.columns }, (_, i) => plan.tiles.filter((t) => t.column === i).map((t) => t.f));
  const measured = (games: boolean) => {
    const tracks = inColumn.map((items): ScoreTracks | null =>
      items.some((f) => f.score !== null || !!f.tag) ? scoreTracks(games ? items : items.map((f) => ({ ...f, score: figureOnly(f.score) }))) : null,
    );
    const taken = tracks.map((t) => (t === null ? 0 : (t.figure + t.sets * t.set + SCORE_GAP_EM * (1 + t.sets)) * score));
    const name = (PLOT - GAP * (plan.columns - 1) - PAD * plan.columns - taken.reduce((a, b) => a + b, 0)) / plan.columns;
    return { tracks, taken, name };
  };
  const whole = measured(true);
  const games = whole.name >= least;
  const { tracks, taken, name } = games ? whole : measured(false);
  const rooms = byNeed(Math.min(NAME_MOST, name), wants);
  const width = taken.map((t, i) => rooms[i]! + PAD + t);
  const total = width.reduce((a, b) => a + b, 0) + GAP * (plan.columns - 1);
  const left = width.map((_, i) => (PLOT - total) / 2 + width.slice(0, i).reduce((a, b) => a + b, 0) + GAP * i);
  return { games, tracks, width, left, rooms };
}

type Columns = ReturnType<typeof widths>;

/** The columns laid out, and which of them say their waiting sides short: a sentence that cannot stand in its column would be cut
 *  before its match number, so every waiting side of that column takes the round's code. */
function laidOut(plan: Plan, words: ChannelWords, score: number): { columns: Columns; short: ReadonlySet<number>; dense: boolean[] } {
  const dense = Array.from({ length: plan.columns }, (_, i) => plan.tiles.filter((t) => t.column === i).length > DENSE_OVER);
  const least = roomWorthKeeping(plan, words);
  const whole = widths(plan, score, least, wantsOf(plan, words, new Set(), dense));
  const cut = (column: number) =>
    plan.tiles.some(
      (t) =>
        t.column === column && SIDES.some((side) => shortOf(t.f, side) !== undefined && (sideEm(t.f, side, words, false, dense[column]!) + SPARE_EM) * FLOOR > whole.rooms[column]!),
    );
  const short = new Set(dense.map((_, i) => i).filter((i) => cut(i) || (plan.mirrored === true && cut(plan.columns - 1 - i))));
  return { columns: short.size === 0 ? whole : widths(plan, score, least, wantsOf(plan, words, short, dense)), short, dense };
}

function Lines({ links, columns }: { links: readonly Link[]; columns: Columns }) {
  const x = (cqw: number) => pct(cqw / PLOT);
  return (
    <svg className="tvc-court-lines" aria-hidden="true">
      {links.flatMap(({ from, to, drop, bend }, i) => {
        // A void line draws no tile, so nothing leads from it.
        if (from.f.noMatch === true || to.f.noMatch === true) return [];
        const stroke = drop ? { className: "tvc-drop" } : {};
        if (from.column === to.column) {
          const middle = x(columns.left[from.column]! + columns.width[from.column]! / 2);
          return [<line key={i} x1={middle} y1={pct(from.y)} x2={middle} y2={pct(to.y)} {...stroke} />];
        }
        const rightward = from.column < to.column;
        const start = columns.left[from.column]! + (rightward ? columns.width[from.column]! : 0);
        const end = columns.left[to.column]! + (rightward ? 0 : columns.width[to.column]!);
        const turn = x(start + (end - start) * (bend ?? 0.5));
        return [
          <line key={`${i}a`} x1={x(start)} y1={pct(from.y)} x2={turn} y2={pct(from.y)} {...stroke} />,
          <line key={`${i}b`} x1={turn} y1={pct(from.y)} x2={turn} y2={pct(to.y)} {...stroke} />,
          <line key={`${i}c`} x1={turn} y1={pct(to.y)} x2={x(end)} y2={pct(to.y)} {...stroke} />,
        ];
      })}
    </svg>
  );
}

function Match({ tile, columns, size, scoreSize, dense, short, words }: { tile: Tile; columns: Columns; size: number; scoreSize: number; dense: boolean; short: boolean; words: ChannelWords }) {
  const { f, column, y, room, caption } = tile;
  const over = tile.over === undefined ? null : <span className="tvc-node-over">{tile.over}</span>;
  const place: CSSProperties = {
    left: pct(columns.left[column]! / PLOT),
    width: pct(columns.width[column]! / PLOT),
    top: pct(y),
    maxHeight: pct(room),
    fontSize: `${size}cqw`,
  };
  const cap = caption === undefined ? null : <span className="tvc-node-cap">{caption}</span>;
  if (f.reset === "if_needed") {
    return (
      <div className="tvc-node tvc-if-needed-tile" data-testid="slide-reset-if-needed" data-fixture={f.id} style={place} {...tile.data}>
        {over}
        {cap}
        <span>{words.ifNeeded}</span>
      </div>
    );
  }
  const tracks = columns.tracks[column];
  const score = columns.games ? f.score : figureOnly(f.score);
  // One size for the two sides, from the wider: whole on one line where a side has one line, else on its two.
  const em = round3(Math.max(...SIDES.map((side) => sideEm(f, side, words, short, dense))));
  const sets = tracks && tracks.sets > 0 ? ` repeat(${tracks.sets},${round3(tracks.set * scoreSize)}cqw)` : "";
  const figure = tracks ? ` ${round3(tracks.figure * scoreSize)}cqw${sets}` : "";
  // Words where a scoreboard would stand: a result that credits nobody (its tag), or a summary with nothing structured in it.
  const instead = score === null ? f.tag : score.kind === "text" ? score.text : null;
  return (
    <div
      className="tvc-node"
      data-testid="slide-node"
      data-fixture={f.id}
      data-live={f.status === "in_play" && f.notFinished !== true ? "true" : undefined}
      data-dense={dense || undefined}
      style={{ ...place, "--tvc-floor": `${Math.ceil((FLOOR / size) * 1000) / 1000}em`, "--tvc-score-size": `${scoreSize}cqw` } as CSSProperties}
      {...tile.data}
    >
      {over}
      {cap}
      <div className="tvc-score" style={{ gridTemplateColumns: `minmax(0,1fr)${figure}` }}>
        {SIDES.map((side) => (
          <div key={side} className="contents">
            <span
              className="tvc-node-side"
              data-won={f.winner === side ? "true" : undefined}
              data-lost={f.winner !== undefined && f.winner !== side ? "true" : undefined}
              style={{ gridColumn: 1, gridRow: side + 1 }}
            >
              <SideName name={sideText(f, side, short, words)} className="tvc-name" style={widthStyle(em)} />
            </span>
            <LineCells score={score} side={side} winner={f.winner} first={2} />
          </div>
        ))}
        {instead && (
          <span className="tvc-node-words" style={{ gridColumn: `2 / span ${1 + (tracks?.sets ?? 0)}`, gridRow: "1 / span 2" }}>
            {instead}
          </span>
        )}
      </div>
      {/* The match's own word ("OT", a tie-break's rung) sits on the tile's top edge, taking no room from the two lines. */}
      {f.notFinished === true ? (
        // #240: idle for 24 hours, so no live outline above; this is its tag, in place of the score's own word.
        <span data-testid="slide-not-finished" className="tvc-node-tag whitespace-nowrap uppercase">
          {words.notFinished}
        </span>
      ) : (
        <ScoreTag score={f.score} className="tvc-node-tag" />
      )}
    </div>
  );
}

export function BracketScene({ turn, words }: { turn: BracketTurn; words: ChannelWords }): ReactElement {
  const plan = planOf(turn, words);
  const size = sizeFor(plan.down);
  const scoreSize = scoreSizeFor(plan.down);
  const { columns, short, dense } = laidOut(plan, words, scoreSize);
  return (
    <section className="tvc-body tvc-bracket" data-testid="tvc-bracket" data-lane={turn.lane}>
      <div className="tvc-head">
        <h2 className="tvc-title">{turn.title}</h2>
        {turn.lane !== "all" && <span className="tvc-lane">{turn.lane === "winners" ? words.winnersBracket : words.losersBracket}</span>}
      </div>
      <div className="tvc-tree" data-testid="slide-bracket">
        {plan.heads.some((h) => h !== undefined) && (
          <div className="tvc-caps">
            {plan.heads.map((head, i) =>
              head === undefined ? null : (
                <span
                  key={i}
                  className="tvc-cap"
                  data-testid="tvc-column-head"
                  style={
                    {
                      left: pct(columns.left[i]! / PLOT),
                      width: pct(columns.width[i]! / PLOT),
                      "--tvc-cap-room": `${round3(columns.width[i]!)}cqw`,
                      ...widthStyle(twoLineEm(head)),
                    } as CSSProperties
                  }
                >
                  {head}
                </span>
              ),
            )}
          </div>
        )}
        <div className="tvc-plot">
          <Lines links={plan.links} columns={columns} />
          {plan.notes.map((note) => (
            <span key={note.word} className="tvc-lane-note" style={{ top: pct(note.y) }}>
              {note.word}
            </span>
          ))}
          {plan.tiles
            // A void line keeps its place (the layout above counted it) and draws nothing.
            .filter((t) => t.f.noMatch !== true)
            .map((t) => (
              <Match key={t.f.id} tile={t} columns={columns} size={size} scoreSize={scoreSize} dense={dense[t.column]!} short={short.has(t.column)} words={words} />
            ))}
        </div>
      </div>
    </section>
  );
}
