// What a bracket tile reads from across the hall: a winner is not cut, a side waiting on a match keeps that match's number, a column
// is headed by the name the waiting sides call it, and the court lines join the matches the stored feed edges join.
//
// There is no layout engine here, so a name's room is worked out from the markup's own numbers (the tile's width, its score
// columns, the size its name is given) and checked against a width the code under test did not produce: Chrome's measure of the
// winner's weight, or the shared width estimate that `side-names.test.tsx` holds to Chrome.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { nameEm } from "@/components/kiosk/name-width";
import { getDictionary } from "@/lib/i18n";
import { t } from "@/lib/i18n-runtime";
import { msgFor } from "@/lib/messages-i18n";
import { publicRoundNamer } from "@/server/public-site/feeder-slot-label";
import { channelWords } from "@/server/slideshow-labels";
import { BracketScene } from "../bracket-scene";
import { bracketTurns, type BracketTurn } from "../bracket-turns";
import type { ChannelWords } from "../types";
import { SHAPES, entrantIds, slideFrom, storedRows, type StageKind, type StoredRow } from "./_bracket";
import { attr, elements, pct, styleOf, text, tilesOf } from "./_markup";

const LOCALES = ["en", "es", "fr", "nl"] as const;
const draw = (turn: BracketTurn, words: ChannelWords) => renderToStaticMarkup(createElement(BracketScene, { turn, words }));

/** The sheet's own numbers: the plot is 96cqw of the stage, a tile pads half of one each side, a score column stands 0.25 of the
 *  score's size from the next, and 16px of a 1280px stage is 1.25cqw. */
const PLOT = 96;
const TILE_PAD = 1;
const FLOOR = 1.25;

interface Side {
  words: string;
  /** In cqw: the room the side's name has, and the size it is drawn at. */
  room: number;
  size: number;
  dense: boolean;
}

/** Both sides of a tile as the markup gives them. */
function sidesOf(tile: string): Side[] {
  const tileSize = Number(/([\d.]+)cqw/.exec(styleOf(tile, "font-size")!)![1]);
  const scoreSize = Number(/--tvc-score-size:([\d.]+)cqw/.exec(attr(tile, "style")!)![1]);
  const grid = /grid-template-columns:minmax\(0,1fr\)([^;"]*)/.exec(tile)![1]!;
  const tracks = [...grid.matchAll(/repeat\((\d+),([\d.]+)cqw\)|([\d.]+)cqw/g)].flatMap((m) => (m[1] === undefined ? [Number(m[3])] : Array<number>(Number(m[1])).fill(Number(m[2]))));
  const room = (pct(tile, "width") * PLOT) / 100 - TILE_PAD - tracks.reduce((sum, t) => sum + t + 0.25 * scoreSize, 0);
  const names = [...tile.matchAll(/<span class="tvc-name[^"]*"[^>]*--tv-name-em:([\d.]+)[^>]*>/g)];
  return elements(tile.replace(/class="tvc-node-side"/g, 'class="tvc-node-side" data-testid="side"'), "side").map((side, i) => {
    const em = Number(names[i]![1]);
    return { words: text(side), room, size: Math.min(tileSize, Math.max(FLOOR, room / (em + 0.3))), dense: attr(tile, "data-dense") !== undefined };
  });
}

/** The lines a name takes at a width in em, breaking after a space or a hyphen as the browser does (a no-break space holds
 *  "match 5" together). */
function linesAt(name: string, em: number): number {
  let lines = 1;
  let line = "";
  for (const word of name.match(/[^ -]*(?:[ -]|$)/g)!.filter(Boolean)) {
    const longer = line + word;
    if (line === "" || nameEm(longer.replace(/ $/, "")) <= em) line = longer;
    else {
      lines++;
      line = word;
    }
    // A word wider than the line is cut however many lines there are.
    if (nameEm(line.replace(/ $/, "")) > em) return 99;
  }
  return lines;
}

describe("a winner is not cut for being heavy", () => {
  // Archivo at the winner's weight (900), in em, as Chrome measured these four: whole on one line, and the wider line of the best
  // break into two. The shared estimate is of weight 700 and is under.
  const HEAVY: Record<string, { one: number; two: number }> = {
    "Utrecht Strikers 11": { one: 10.14, two: 5.8 },
    "Haarlem Royals 13": { one: 9.92, two: 5.14 },
    "Northfield Cricket Club": { one: 12.16, two: 6.57 },
    "Amsterdam Challengers": { one: 12.92, two: 6.47 },
  };
  const TEAMS = Object.keys(HEAVY);
  const cricket = (home: string, away: string) => ({
    status: "decided",
    outcome: { kind: "win", winner: home, loser: away },
    summary: { perSide: [{ entrantId: home, line: "187/4 (18.3)" }, { entrantId: away, line: "182/9 (20)" }] },
  });

  it("premise: the heavy weight is wider than the estimate the size was worked from", () => {
    for (const name of TEAMS) expect(HEAVY[name]!.one, name).toBeGreaterThan(nameEm(name));
  });

  it("where eight cricket results stand in a column, every winner has the width of its heavy name", async () => {
    let checked = 0;
    for (const [kind, n, cfg] of [["double_elim", 16, { bracketReset: true }], ["knockout", 32, {}], ["knockout", 8, {}]] as const) {
      const rows = storedRows(kind, n, cfg).map((r): StoredRow => (r.home_entrant_id && r.away_entrant_id ? { ...r, ...cricket(r.home_entrant_id, r.away_entrant_id) } : r));
      const slide = await slideFrom(kind, rows, n, (i) => TEAMS[i % 4]!);
      for (const turn of bracketTurns(slide)) {
        for (const tile of elements(draw(turn, channelWords("en")), "slide-node")) {
          const winner = turn.fixtures.find((f) => f.id === attr(tile, "data-fixture"))!.winner;
          if (winner === undefined) continue;
          const side = sidesOf(tile)[winner]!;
          // On one line where the column is full, else on up to two.
          const need = side.dense ? HEAVY[side.words]!.one : HEAVY[side.words]!.two;
          expect(need * side.size, `${kind} ${n} ${turn.key}: ${side.words} in ${side.room.toFixed(1)}cqw at ${side.size.toFixed(2)}`).toBeLessThanOrEqual(side.room + 0.01);
          checked++;
        }
      }
    }
    expect(checked).toBeGreaterThan(20);
  });
});

/** The stored lines that feed a side: `[fixture, side]` to the feeding line. */
function feedersOf(rows: readonly StoredRow[]) {
  const out = new Map<string, StoredRow>();
  for (const r of rows) {
    for (const [to, slot] of [
      [r.winner_to_fixture, r.winner_to_slot],
      [r.loser_to_fixture, r.loser_to_slot],
    ]) {
      if (to) out.set(`${to}:${Number(slot) - 1}`, r);
    }
  }
  return out;
}

const FIELDS: readonly { kind: StageKind; n: number; cfg: Record<string, unknown> }[] = [
  ...[4, 5, 8, 12, 16, 32, 64].map((n) => ({ kind: "knockout" as const, n, cfg: {} })),
  ...[4, 6, 8, 12, 16, 24, 32].flatMap((n) => [
    { kind: "double_elim" as const, n, cfg: {} },
    { kind: "double_elim" as const, n, cfg: { bracketReset: true } },
  ]),
];

describe("a side waiting on a match keeps that match's number", () => {
  it("in all four languages: it ends with the number, fits its lines, and no two waiting sides read the same", async () => {
    let checked = 0;
    let screens = 0;
    for (const locale of LOCALES) {
      for (const { kind, n, cfg } of FIELDS) {
        const rows = storedRows(kind, n, cfg);
        const feeders = feedersOf(rows);
        const inRound = (of: StoredRow) => rows.filter((r) => r.round_no === of.round_no).length;
        const slide = await slideFrom(kind, rows, n, (i) => `Lim ${i}`, locale);
        for (const turn of bracketTurns(slide)) {
          const seen = new Map<string, string>();
          for (const tile of elements(draw(turn, channelWords(locale)), "slide-node")) {
            const id = attr(tile, "data-fixture")!;
            const stored = rows.find((r) => r.id === id)!;
            sidesOf(tile).forEach((side, i) => {
              const from = feeders.get(`${id}:${i}`);
              const seated = i === 0 ? stored.home_entrant_id : stored.away_entrant_id;
              if (from === undefined || seated !== null || inRound(from) < 2) return;
              const where = `${locale} ${kind} ${n} ${turn.key} ${id}:${i} "${side.words}"`;
              expect(side.words, `${where}: its match's number`).toMatch(new RegExp(`(?<!\\d)${from.seq_in_round}$`));
              // `text` folds the no-break space the label keeps its number with: put it back for the line count.
              const held = side.words.replace(/ (\d+)$/, "\u00a0$1");
              expect(linesAt(held, side.room / side.size), `${where}: in ${side.room.toFixed(1)}cqw`).toBeLessThanOrEqual(side.dense ? 1 : 2);
              expect(seen.get(side.words), `${where}: read twice on one screen`).toBeUndefined();
              seen.set(side.words, id);
              checked++;
            });
          }
          screens++;
        }
      }
    }
    console.log(`waiting sides: ${checked} checked on ${screens} screens`);
    expect(checked).toBeGreaterThan(1000);
  });

  it("where the sentence fits it is the sentence, and where it does not it is the product's round code", async () => {
    // Eight entrants have room in every language: the public site's own sentence.
    let checked = 0;
    for (const locale of LOCALES) {
      const slide = await slideFrom("knockout", storedRows("knockout", 8), 8, (i) => `Lim ${i}`, locale);
      const dict = await getDictionary(locale, "public");
      const sentence = t(dict, "knockout.feederWinner", { round: msgFor(locale, "bracket.round.quarter"), seq: 1 });
      expect(text(draw(bracketTurns(slide)[0]!, channelWords(locale))), locale).toContain(sentence.replace(/\s+/g, " "));
      checked++;
    }
    // Thirty-two in six columns have none in some: the round's code, the number whole. The winners' screen in Dutch, the longest of
    // the four; the losers' last screen in Spanish and French.
    const cases = [
      ["nl", "bracket.roundShort.roundOf", 32, 16],
      ["es", "bracket.roundShort.losersRound", 2, 8],
      ["fr", "bracket.roundShort.losersRound", 2, 8],
    ] as const;
    for (const [locale, key, n, last] of cases) {
      const slide = await slideFrom("double_elim", storedRows("double_elim", 32, { bracketReset: true }), 32, (i) => `Lim ${i}`, locale);
      const screens = bracketTurns(slide).map((turn) => text(draw(turn, channelWords(locale))));
      const code = msgFor(locale, key, { n });
      for (const seq of [1, last]) {
        expect(screens.join(" "), `${locale} ${seq}`).toContain(msgFor(locale, "slot.winner_match", { ext: `${code}·${seq}` }));
        checked++;
      }
    }
    expect(checked).toBe(10);
  });
});

describe("the short form belongs to a waiting side alone", () => {
  it("a seated side has none, and a seat a walkover was won over keeps that player's name", async () => {
    const rows = storedRows("knockout", 4);
    const final = rows.find((r) => r.round_no === 2)!;
    const [one, two] = rows.filter((r) => r.round_no === 1);
    const ids = entrantIds(4);
    const lim = (id: string) => `Lim ${ids.indexOf(id) + 1}`;
    const theFinal = async () => {
      const slide = await slideFrom("knockout", rows, 4, (i) => `Lim ${i}`);
      return slide.fixtures.find((x) => x.id === final.id)!;
    };
    const word = (seq: number) => msgFor("en", "slot.winner_match", { ext: `${msgFor("en", "bracket.roundShort.semi")}·${seq}` });
    let f = await theFinal();
    expect([f.home_short, f.away_short], "both waiting").toEqual([word(1), word(2)]);

    final.home_entrant_id = one!.home_entrant_id;
    f = await theFinal();
    expect([f.home, f.home_short, f.away_short], "one seated").toEqual([lim(one!.home_entrant_id!), undefined, word(2)]);

    // The first semi's winner withdrew before the final: the other side walked over them, and the empty seat names them.
    final.home_entrant_id = null;
    final.away_entrant_id = two!.home_entrant_id;
    final.status = "forfeited";
    final.outcome = { kind: "award", winner: two!.home_entrant_id!, loser: one!.home_entrant_id!, reason: "walkover" };
    f = await theFinal();
    expect([f.home, f.home_short, f.away_short], "walked over").toEqual([lim(one!.home_entrant_id!), undefined, undefined]);
  });
});

describe("a column is headed by the name the waiting sides call it", () => {
  it("every heading is the public namer's name for the matches under it, in all four languages", async () => {
    let checked = 0;
    for (const locale of LOCALES) {
      const dict = await getDictionary(locale, "public");
      for (const { kind, n, cfg } of FIELDS) {
        const rows = storedRows(kind, n, cfg);
        const namer = publicRoundNamer({ ui: (k, v) => msgFor(locale, k, v), dict, fixtures: rows as never, stageKind: () => kind });
        const words = channelWords(locale);
        for (const turn of bracketTurns(await slideFrom(kind, rows, n, (i) => `Lim ${i}`, locale))) {
          const html = draw(turn, words);
          const tiles = tilesOf(html);
          for (const head of elements(html, "tvc-column-head")) {
            const under = tiles.filter((t) => styleOf(t, "left") === styleOf(head, "left")).map((t) => attr(t, "data-fixture")!);
            const lines = under.filter((id) => !rows.find((r) => r.id === id)!.third_place);
            expect(lines.length, `${locale} ${kind} ${n} ${turn.key}: a heading over matches`).toBeGreaterThan(0);
            // The reset's column keeps the bracket's own short word: nothing waits on it.
            if (lines.every((id) => id === "gf-reset")) continue;
            for (const id of lines) {
              expect(text(head), `${locale} ${kind} ${n} ${turn.key} ${id}`).toBe(namer.roundLabel(id));
              checked++;
            }
          }
        }
      }
    }
    expect(checked).toBeGreaterThan(1000);
  });
});

describe("the court lines join the matches the stored feed edges join", () => {
  const num = (s: string) => Number(s.replace("%", ""));
  const near = (a: number, b: number) => Math.abs(a - b) < 0.01;

  /** The pairs the drawn lines join, read back from their end points and the tiles' places. */
  function joinsOf(html: string): { joins: string[]; loose: string[]; on: Set<string> } {
    const tiles = tilesOf(html).map((t) => ({ id: attr(t, "data-fixture")!, left: pct(t, "left"), width: pct(t, "width"), top: pct(t, "top") }));
    const lines = [...html.matchAll(/<line x1="([^"]+)" y1="([^"]+)" x2="([^"]+)" y2="([^"]+)"/g)].map((m) => ({ x1: num(m[1]!), y1: num(m[2]!), x2: num(m[3]!), y2: num(m[4]!) }));
    const joins: string[] = [];
    const loose: string[] = [];
    for (let i = 0; i < lines.length; ) {
      const a = lines[i]!;
      // Across, down and across; or one stroke straight down a ladder.
      const across = near(a.y1, a.y2) && !near(a.x1, a.x2);
      const b = across ? lines[i + 2]! : a;
      const edge = (x: number, y: number) =>
        tiles.find((t) => near(t.top, y) && (across ? near(t.left, x) || near(t.left + t.width, x) : near(t.left + t.width / 2, x)));
      const from = edge(a.x1, a.y1);
      const to = edge(b.x2, b.y2);
      if (from && to) joins.push(`${from.id}>${to.id}`);
      else loose.push(JSON.stringify([a, b]));
      i += across ? 3 : 1;
    }
    return { joins, loose, on: new Set(tiles.map((t) => t.id)) };
  }

  it("every shape: each edge between two matches on a screen has its line, and no line stands without one", async () => {
    let checked = 0;
    let screens = 0;
    for (const s of SHAPES) {
      const rows = storedRows(s.kind, s.n, s.cfg);
      for (const turn of bracketTurns(await slideFrom(s.kind, rows, s.n))) {
        const { joins, loose, on } = joinsOf(draw(turn, channelWords("en")));
        const stored = new Set<string>();
        for (const r of rows) {
          if (!on.has(r.id)) continue;
          // No line into the reset: it is the grand final again. A page play-off also draws the loser's way down.
          if (r.winner_to_fixture && on.has(r.winner_to_fixture) && r.winner_to_fixture !== "gf-reset") stored.add(`${r.id}>${r.winner_to_fixture}`);
          if (s.kind === "page_playoff" && r.loser_to_fixture && on.has(r.loser_to_fixture)) stored.add(`${r.id}>${r.loser_to_fixture}`);
        }
        expect(loose, `${s.label} ${turn.key}`).toEqual([]);
        expect([...new Set(joins)].sort(), `${s.label} ${turn.key}`).toEqual([...stored].sort());
        checked += stored.size;
        screens++;
      }
    }
    console.log(`court lines: ${checked} feed edges on ${screens} screens`);
    expect(checked).toBeGreaterThan(1000);
  });
});
