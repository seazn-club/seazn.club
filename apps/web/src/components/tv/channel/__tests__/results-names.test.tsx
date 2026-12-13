// The results scene's names beside five set columns, priced in a real face (hall TV slideshow, Task 8, review I2). Ported from the old
// board's `slideshow-tv-rows` first block ("the fixtures row on a TV: five set columns beside names that are whole"): a match is two
// lines of a scoreboard, the name takes whatever the figure and the set columns leave, shrinks to that before it is cut, and a name that
// cannot stand on one line at its floor takes a second. `apps/web` vitest has no layout, so a name is priced the way a browser would,
// from the scene's OWN markup (the score grid's tracks, gap and size, the name's width estimate and its three sizes) and the sheet's own
// rules (`channel.css`: the results grid, the list's inset, the side's padding), in the committed faces that stand in for the TV's
// (Archivo is a webfont no test can open): Inter Medium for names (wider than the TV's at the weight it draws them), Barlow Condensed
// SemiBold for the figure. A name that fits there fits the TV. Priced at 1920x1080 only, the only size the channel is verified at.
//
// What it cannot see, and the renders exist for: real kerning (unkerned widths err wide, the safe direction for "fits"), the height of
// two lines of two names in a listed row, and the face's real width.
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { openFace, textWidth } from "@/components/public-site/__tests__/font-advance";
import { getDictionary } from "@/lib/i18n";
import { LOCALES } from "@/lib/i18n-constants";
import { t } from "@/lib/i18n-runtime";
import type { SlideScore } from "@/lib/slide-score";
import { channelWords } from "@/server/slideshow-labels";
import { playerLines } from "../../designs/shared/names";
import { ResultsScene } from "../results-scene";
import type { FixtureSlideItem, FixturesSlide } from "../types";
import { attr, elements, styleOf } from "./_markup";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const FONTS = path.resolve(HERE, "../../../../../assets/fonts");
const NAME_FACE = openFace(path.join(FONTS, "Inter-Medium.otf"), "Inter Medium");
const NUMBER_FACE = openFace(path.join(FONTS, "BarlowCondensed-SemiBold.ttf"), "Barlow Condensed SemiBold");

// ---- the sheet's own numbers (read out of `channel.css`, never typed here) ----------------------------------------------------------
const CSS = readFileSync(path.join(HERE, "../channel.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
function rule(selector: string): Record<string, string> {
  const re = new RegExp(`(?:^|\\n)${selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*\\{([^}]*)\\}`);
  const body = re.exec(CSS)?.[1];
  if (body === undefined) throw new Error(`channel.css has no rule "${selector}"`);
  return Object.fromEntries(body.split(";").flatMap((d) => (d.includes(":") ? [[d.slice(0, d.indexOf(":")).trim(), d.slice(d.indexOf(":") + 1).trim()]] : [])));
}
const STAGE = 1920;
const cqwPx = (value: string | undefined, what: string): number => {
  const m = /^(-?[\d.]+)cqw$/.exec(value ?? "");
  if (!m) throw new Error(`${what}: "${value}" is not a cqw length`);
  return (Number(m[1]) * STAGE) / 100;
};
const emOf = (value: string, what: string): number => {
  const m = /^(-?[\d.]+)em$/.exec(value);
  if (!m) throw new Error(`${what}: "${value}" is not an em length`);
  return Number(m[1]);
};
const BODY_PAD = cqwPx(rule(".tvc .tvc-body").padding?.split(/\s+/)[1], "body padding");
const RESULTS = rule(".tvc .tvc-results");
const HEADLINE_COLUMN = cqwPx(/minmax\(0,\s*([\d.]+cqw)\)/.exec(RESULTS["grid-template-columns"] ?? "")?.[1], "headline column");
const RESULTS_GAP = cqwPx(RESULTS["column-gap"], "results gap");
const LIST_INSET = cqwPx(rule(".tvc .tvc-list").padding?.split(/\s+/)[3], "list inset") + 1; // and its 1px rule
const SIDE_PAD_EM = emOf(rule(".tvc .tvc-side")["padding-right"]!, "side padding");
// The winner's plate: 0.35em of padding before the name and 0.6em after it (`.tvc-side[data-won] .tvc-name`), counted for both sides.
const PLATE_EM = (() => {
  const parts = rule('.tvc .tvc-side[data-won="true"] .tvc-name').padding?.split(/\s+/) ?? [];
  return emOf(parts[1]!, "plate right") + emOf(parts[3]!, "plate left");
})();
/** The sheet sizes a name from `100cqi / (em + K)`: K is the plate's room in em. */
const SIZE_K = Number(/calc\(100cqi \/ \(var\(--tv-name-em, 1\) \+ ([\d.]+)\)\)/.exec(CSS)?.[1]);

// ---- the scene --------------------------------------------------------------------------------------------------------------------
const WORDS = channelWords("en");
const col = (home: string, away: string, won: 0 | 1, tb?: string) => ({ kind: "set" as const, cells: [{ value: home }, { value: away, ...(tb === undefined ? {} : { tiebreak: tb }) }] as [{ value: string }, { value: string; tiebreak?: string }], won });
/** Five sets, 3-2: the most columns a match draws beside a name. */
const FIVE: SlideScore = { kind: "board", figures: [{ main: "3" }, { main: "2" }], columns: [col("6", "3", 0), col("4", "6", 1), col("7", "6", 0, "5"), col("2", "6", 1), col("7", "6", 0, "9")] };
const item = (home: string, away: string): FixtureSlideItem => ({ home, away, homeLogo: null, awayLogo: null, score: FIVE, status: "decided", round: 1, winner: 0 });
const scene = (...items: FixtureSlideItem[]): string =>
  renderToStaticMarkup(createElement(ResultsScene, { slide: { kind: "fixtures", key: "results", scene: "results", division: "Cup", title: "Latest results", items } satisfies FixturesSlide, words: WORDS }));

interface Priced {
  name: string;
  /** The room the name has beside the figure and the sets, less the side's own padding, in px. */
  room: number;
  /** The size the sheet draws it at, in px, and the sheet's floor, wrap size and ceiling. */
  used: number;
  floor: number;
  wrap: number;
  ceiling: number;
  /** `headline` or `list`. */
  where: "headline" | "list";
}

/** Every name of one rendered score block, priced the way the sheet sizes it. */
function pricedOf(block: string, where: Priced["where"], width: number): Priced[] {
  const open = /<div class="tvc-score" style="([^"]*)"/.exec(block)![1]!;
  const style = (prop: string) => new RegExp(`(?:^|;)${prop}:([^;]+)`).exec(open)?.[1] ?? "";
  const size = cqwPx(style("font-size"), "score size"); // 1em of the score, in px
  const gap = emOf(style("column-gap"), "column gap") * size;
  const tracks = style("grid-template-columns")
    .replace(/repeat\((\d+),([^)]*)\)/g, (_, n: string, track: string) => Array.from({ length: Number(n) }, () => track).join(" "))
    .split(" ");
  expect(tracks[0], "the name's is the first track and takes the free space").toBe("minmax(0,1fr)");
  const figureCell = /data-testid="slide-figure"[^>]*>([^<]*)</.exec(block)?.[1] ?? "0";
  // An `auto` figure track is as wide as the figure it holds, drawn at twice the score's size (`.tvc-headline [data-testid=slide-figure]`).
  const fixed = tracks.slice(1).map((tr) => (tr === "auto" ? textWidth(NUMBER_FACE, figureCell, size * 2) : emOf(tr, `track ${tr}`) * size));
  const room = width - fixed.reduce((a, b) => a + b, 0) - gap * (tracks.length - 1) - SIDE_PAD_EM * size;
  const floor = emOf(style("--tvc-name-min"), "name min") * size;
  const wrap = emOf(style("--tvc-name-wrap"), "name wrap") * size;
  const ceiling = emOf(style("--tvc-name-max"), "name max") * size;
  const nameStyles = [...block.matchAll(/class="tvc-name[^"]*" style="--tv-name-em:([\d.]+);--tvc-line-em:([\d.]+)"/g)];
  const names = elements(block, "tvc-side-name").map((el) => el.replace(/<[^>]+>/g, "").replace(/&#x27;/g, "'").replace(/&amp;/g, "&"));
  expect(nameStyles.length, "a width estimate on each of the two sides").toBe(2);
  expect(names.length).toBe(2);
  return nameStyles.map((m, i) => {
    const em = Number(m[1]);
    const lineEm = Number(m[2]);
    // `.tvc-side .tvc-name`: clamp(min, max(room / (em + K), min(wrap, room / (lineEm + K))), max).
    const used = Math.max(floor, Math.min(Math.max(room / (em + SIZE_K), Math.min(wrap, room / (lineEm + SIZE_K))), ceiling));
    return { name: names[i]!, room, used, floor, wrap, ceiling, where };
  });
}

/** The headline's score block and each listed row's, priced. */
function everyName(html: string): Priced[] {
  const body = BODY_PAD;
  const inner = STAGE - 2 * body;
  const headline = elements(html, "tvc-headline").map((el) => pricedOf(el, "headline", HEADLINE_COLUMN));
  const listWidth = inner - HEADLINE_COLUMN - RESULTS_GAP - LIST_INSET;
  const listed = elements(html, "tvc-result").map((el) => pricedOf(el, "list", listWidth));
  return [...headline, ...listed].flat();
}

/** Whole: a single name stands on one line, or two when it takes the second, at the size the sheet picked; a pair, one player a line. A word
 *  wider than the room is broken mid-word by the sheet (`overflow-wrap`), which is not whole. */
function lines(name: string, width: number, used: number): number | null {
  const players = playerLines(name);
  if (players.length > 1) return players.every((p) => textWidth(NAME_FACE, p, used) <= width) ? players.length : null;
  const words = name.split(/\s+/);
  if (words.some((w) => textWidth(NAME_FACE, w, used) > width)) return null;
  let count = 1;
  let run = "";
  for (const w of words) {
    const next = run === "" ? w : `${run} ${w}`;
    if (run !== "" && textWidth(NAME_FACE, next, used) > width) {
      count++;
      run = w;
    } else run = next;
  }
  return count;
}
const isWhole = (p: Priced): boolean => {
  // The plate (the winner's) is drawn inside the room the sheet sized the name from; both sides are priced with it, the safe direction.
  const free = p.room - PLATE_EM * p.used;
  const n = lines(p.name, free, p.used);
  return n !== null && n <= 2;
};

// ---- the names -------------------------------------------------------------------------------------------------------------------
const LONG43 = "Northern Harbour Rovers Football Club U18 A";
const PAIR = "Vandenberghe-Okonkwo / Featherstonehaugh";

async function pairs(locale: (typeof LOCALES)[number]): Promise<[string, string][]> {
  const [ui, pub] = await Promise.all([getDictionary(locale, "ui"), getDictionary(locale, "public")]);
  const round = t(ui, "bracket.round.semi");
  const feeder = (seq: number) => t(pub, "knockout.feederWinner", { round, seq });
  expect(feeder(1).startsWith("knockout."), "the feeder key resolves").toBe(false);
  return [
    ["North Harbour Rovers", "West"], // an ordinary pair of names
    [feeder(1), feeder(2)], // the final between two unplayed semi-finals, in the org's language
    [LONG43, LONG43],
    [PAIR, "Kalb / Ruiz"],
  ];
}

describe("the results scene: five set columns beside names that are whole", () => {
  it("premise: the numbers read out of the sheet are the ones the scene is built on", () => {
    expect(HEADLINE_COLUMN, "the headline column").toBeGreaterThan(0);
    expect(LIST_INSET).toBeGreaterThan(1);
    expect(SIZE_K, "the plate's room in the size formula").toBeGreaterThan(0);
    expect(PLATE_EM, "the winner's plate").toBeGreaterThan(0);
    // The sheet's formula is the one priced here: its floor, wrap size and ceiling are the three the scene hands it.
    expect(rule(".tvc .tvc-side .tvc-name")["font-size"]).toContain("clamp(");
  });

  // A feeder label ("Winner of Semi-finals, match 1") is the name of a seat nobody has taken, so a decided five-set match never carries
  // one: it is priced in the listed rows (the scene's widest room for a name beside five sets). The headline is priced with the names a
  // scored match can carry. (Measured, not asserted: beside five sets the headline's 416 px holds the en, fr and nl labels in two lines
  // and cuts the es "Ganador: Semifinales, partido 2" on a third; see the task report.)
  it("at 1920, in every language, no name is cut: the feeder final in the list, two 43-character names and a long pair in the headline and the list (counted)", async () => {
    let checked = 0;
    for (const locale of LOCALES) {
      const all = await pairs(locale);
      for (const [index, [home, away]] of all.entries()) {
        const feeder = index === 1;
        // The pair under test as the headline (not a feeder pair), and as a listed row behind a different headline.
        const drawn = [...(feeder ? [] : [scene(item(home, away))]), scene(item("A", "B"), item(home, away))];
        for (const html of drawn) {
          const priced = everyName(html).filter((p) => p.name === home || p.name === away);
          expect(priced.length, `${locale}: ${home} v ${away} priced`).toBeGreaterThanOrEqual(2);
          for (const p of priced) {
            expect(isWhole(p), `${locale} ${p.where} "${p.name}" in ${p.room.toFixed(0)}px at ${p.used.toFixed(1)}px (floor ${p.floor.toFixed(1)}px)`).toBe(true);
            checked++;
          }
        }
      }
    }
    // 4 locales x (3 pairs in the headline + 4 pairs in the list) x 2 names.
    expect(checked, "names priced").toBe(4 * (3 + 4) * 2);
  });

  it("an ordinary name is drawn at the size the room allows, not shrunk to its floor: whole on one line in a listed row, in two at the wrap size in the headline", () => {
    const headline = everyName(scene(item("North Harbour Rovers", "West"))).filter((p) => p.name === "North Harbour Rovers");
    const listed = everyName(scene(item("A", "B"), item("North Harbour Rovers", "West"))).filter((p) => p.name === "North Harbour Rovers");
    expect([headline.length, listed.length], "one of each").toEqual([1, 1]);
    const [h, l] = [headline[0]!, listed[0]!];
    expect(h.used, "the headline draws it at its wrap size, never the floor").toBeGreaterThanOrEqual(h.wrap);
    expect(h.used).toBeGreaterThan(h.floor);
    expect(lines(h.name, h.room - PLATE_EM * h.used, h.used), "the headline: whole in at most two lines").toBeLessThanOrEqual(2);
    expect(l.used, "a listed row draws it above its floor").toBeGreaterThan(l.floor);
    expect(lines(l.name, l.room - PLATE_EM * l.used, l.used), "a listed row: one line").toBe(1);
  });

  it("the probe can see a cut: the 43-character name does not fit ONE line at the floor beside five sets, and a name no size can hold is not whole", () => {
    const headline = everyName(scene(item(LONG43, LONG43))).filter((p) => p.where === "headline");
    expect(headline.length).toBe(2);
    for (const p of headline) expect(textWidth(NAME_FACE, p.name, p.floor), `a one-line ${p.name} at the floor needs more than ${p.room.toFixed(0)}px`).toBeGreaterThan(p.room - PLATE_EM * p.floor);
    // A word no room can hold is broken mid-word, and a name of five long words needs three lines: neither is whole.
    const long = "Wolfeschlegelsteinhausenbergerdorffweiler Sr.";
    const unwhole = everyName(scene(item(long, long))).filter((p) => p.where === "headline");
    expect(unwhole.map(isWhole), "the predicate can say no").toEqual([false, false]);
    const five = "Aaaaaaaaaaaa Bbbbbbbbbbbb Cccccccccccc Dddddddddddd Eeeeeeeeeeee Ffffffffffff Gggggggggggg";
    expect(everyName(scene(item(five, five))).filter((p) => p.where === "headline").map(isWhole)).toEqual([false, false]);
  });
});

// Keep the markup helpers honest: they must see the scene they price.
describe("the pricing reads the scene it prices", () => {
  it("a headline and four listed rows, two names each, every score block carrying its own sizes", () => {
    const html = scene(item("A", "B"), item("C", "D"), item("E", "F"), item("G", "H"), item("I", "J"));
    const all = everyName(html);
    expect(all.length, "1 headline + 4 listed rows, two names each").toBe(10);
    expect(all.filter((p) => p.where === "headline").length).toBe(2);
    expect(attr(elements(html, "tvc-result")[0]!, "data-testid")).toBe("tvc-result");
    expect(styleOf(`<i style="a:1;b:2">`, "b")).toBe("2");
  });
});
