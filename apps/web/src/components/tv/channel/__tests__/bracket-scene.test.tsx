// What the bracket scene hands the browser. `apps/web` vitest has no layout, so this holds the markup's own decisions: which
// matches are tiles, where each stands, what it says and how small it may go. What Chrome draws is the renders' and the e2e's.
// Every bracket here comes out of the app's generator and the real slide builder (`_bracket.ts`).
import { foldMatchWithStoppage, outcomeOf, type EventEnvelope } from "@seazn/engine/core";
import { builtinModules } from "@seazn/engine/sports";
import { defaultLineupPair, makeEnvelope } from "@seazn/engine/testkit";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import enUi from "@/dictionaries/en/ui.json";
import frUi from "@/dictionaries/fr/ui.json";
import { msgFor } from "@/lib/messages-i18n";
import { channelWords } from "@/server/slideshow-labels";
import { BracketScene } from "../bracket-scene";
import { bracketTurns, type BracketTurn } from "../bracket-turns";
import type { BracketSlide, ChannelWords } from "../types";
import { SHAPES, bracketSlide, slideFrom, storedRows, type StoredRow } from "./_bracket";

const WORDS = channelWords("en");
const draw = (turn: BracketTurn, words: ChannelWords = WORDS) => renderToStaticMarkup(createElement(BracketScene, { turn, words }));
const text = (markup: string) =>
  markup
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x27;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();
const times = (markup: string, word: string) => markup.split(`>${word.replace(/'/g, "&#x27;")}<`).length - 1;

/** The markup of each element carrying `data-testid="id"`, to its matching close. */
function elements(markup: string, id: string): string[] {
  const out: string[] = [];
  const open = new RegExp(`<([a-z0-9]+)[^>]*data-testid="${id}"[^>]*>`, "g");
  for (let m = open.exec(markup); m !== null; m = open.exec(markup)) {
    const tag = m[1]!;
    const step = new RegExp(`<${tag}[\\s>/]|</${tag}>`, "g");
    step.lastIndex = m.index + 1;
    let depth = 1;
    let end = markup.length;
    for (let s = step.exec(markup); s !== null; s = step.exec(markup)) {
      depth += s[0].startsWith("</") ? -1 : 1;
      if (depth === 0) {
        end = s.index + s[0].length;
        break;
      }
    }
    out.push(markup.slice(m.index, end));
  }
  return out;
}
const attr = (element: string, name: string) => new RegExp(`^<[^>]*\\s${name}="([^"]*)"`).exec(element)?.[1];
const styleOf = (element: string, prop: string) => new RegExp(`(?:^|;)${prop}:([^;]+)`).exec(attr(element, "style") ?? "")?.[1];
const pct = (element: string, prop: string) => Number(/(-?[\d.]+)%/.exec(styleOf(element, prop) ?? "")?.[1] ?? NaN);
const tilesOf = (markup: string) => [...elements(markup, "slide-node"), ...elements(markup, "slide-reset-if-needed")];
const tileOf = (markup: string, id: string) => tilesOf(markup).find((t) => attr(t, "data-fixture") === id);
const columnsAcross = (markup: string) => new Set(tilesOf(markup).map((t) => styleOf(t, "left"))).size;

/** The turn that holds the grand final: the one-tree form, or the winners'. */
const finalsTurn = (slide: BracketSlide) => bracketTurns(slide).find((t) => t.fixtures.some((f) => f.id === "gf"))!;

type Form = "if_needed" | "not_owed" | "owed" | "played" | "none";
/** A double elimination with its reset line stored in each of its forms (`lib/reset-row.ts`). */
async function withReset(n: number, form: Form) {
  const rows = storedRows("double_elim", n, { bracketReset: form !== "none" });
  const stored = rows.map((r): StoredRow => {
    if (r.ext_key !== "gf-reset") return r;
    if (form === "not_owed") return { ...r, status: "abandoned" };
    if (form === "owed") return { ...r, home_entrant_id: "e2", away_entrant_id: "e1" };
    if (form === "played") {
      return { ...r, home_entrant_id: "e1", away_entrant_id: "e2", status: "decided", outcome: { kind: "win", winner: "e1", loser: "e2" }, summary: { perSide: [{ line: "2" }, { line: "0" }] } };
    }
    return r;
  });
  const slide = await slideFrom("double_elim", stored, n);
  return { slide, html: draw(finalsTurn(slide)) };
}

describe("the grand-final reset: \"If needed\" before the grand final, nothing once it is not needed", () => {
  // Four entrants draw as one tree, sixteen as the winners' own screen: both paths.
  const SIZES = [4, 16];

  it("an \"if needed\" reset is a dashed tile with the word and no names, under the Reset caption in its own column", async () => {
    let checked = 0;
    for (const n of SIZES) {
      const { slide, html } = await withReset(n, "if_needed");
      const tiles = elements(html, "slide-reset-if-needed");
      expect(tiles.length, `${n}: one tile`).toBe(1);
      // The tile's own words: the "Reset" that stands over it in the one-tree form is the column's heading, not the tile's.
      expect(text(tiles[0]!.replace(/<span class="tvc-node-over">[^<]*<\/span>/, ""))).toBe(enUi["fixture.status.ifNeeded"]);
      expect(attr(tiles[0]!, "class")).toContain("tvc-if-needed-tile");
      const line = slide.fixtures.find((f) => f.id === "gf-reset")!;
      expect(line.home, "premise: the wire names the two slots").toBeTruthy();
      expect(text(html)).not.toContain(line.home!);
      expect(times(html, enUi["bracket.reset"]), `${n}: the caption`).toBe(1);
      expect(columnsAcross(html), `${n}: as many columns as an owed reset's`).toBe(columnsAcross((await withReset(n, "owed")).html));
      checked++;
    }
    expect(checked).toBe(2);
  });

  it("once the grand final settles it and it is not needed, the tile, the caption and the column are gone", async () => {
    let checked = 0;
    for (const n of SIZES) {
      const before = (await withReset(n, "if_needed")).html;
      const after = (await withReset(n, "not_owed")).html;
      const none = (await withReset(n, "none")).html;
      expect(elements(before, "slide-reset-if-needed").length, "anti-vacuity: the tile was there").toBe(1);
      expect(elements(after, "slide-reset-if-needed")).toEqual([]);
      expect(tileOf(after, "gf-reset")).toBeUndefined();
      expect(after).not.toContain(enUi["fixture.status.ifNeeded"]);
      expect(times(after, enUi["bracket.reset"]), `${n}: no caption`).toBe(0);
      expect(columnsAcross(after), `${n}: the column is gone`).toBe(columnsAcross(before) - 1);
      // Not merely no tile: every match stands exactly where it does in a bracket that never had a reset, so no room is held.
      const places = (html: string) => tilesOf(html).map((t) => [attr(t, "data-fixture"), styleOf(t, "left"), styleOf(t, "width"), styleOf(t, "top")]);
      expect(places(after).length).toBeGreaterThan(0);
      expect(places(after), `${n}: as a bracket with no reset`).toEqual(places(none));
      expect(times(after, enUi["bracket.grandFinal"]), `${n}: the grand final's caption stays`).toBe(1);
      checked++;
    }
    expect(checked).toBe(2);
  });

  it("an owed and a played reset are ordinary tiles under the Reset caption", async () => {
    let checked = 0;
    for (const n of SIZES) {
      for (const form of ["owed", "played"] as const) {
        const { html } = await withReset(n, form);
        expect(elements(html, "slide-reset-if-needed"), `${n} ${form}`).toEqual([]);
        expect(attr(tileOf(html, "gf-reset")!, "data-testid"), `${n} ${form}`).toBe("slide-node");
        expect(times(html, enUi["bracket.reset"]), `${n} ${form}`).toBe(1);
        checked++;
      }
    }
    expect(checked).toBe(4);
  });
});

describe("what a tile says", () => {
  it("a void line keeps its place: it draws nothing, and every other tile stands where it did", async () => {
    const rows = storedRows("double_elim", 8);
    const dead = rows.filter((r) => r.lane === "LB").sort((a, b) => a.round_no - b.round_no)[0]!.id;
    const losers = async (stored: StoredRow[]) => draw(bracketTurns(await slideFrom("double_elim", stored, 8)).find((t) => t.lane === "losers")!);
    const before = await losers(rows);
    const after = await losers(rows.map((r) => (r.id === dead ? { ...r, status: "abandoned" } : r)));
    expect(tileOf(before, dead), "anti-vacuity: the tile was there").toBeDefined();
    expect(tileOf(after, dead)).toBeUndefined();
    const places = (html: string) => tilesOf(html).filter((t) => attr(t, "data-fixture") !== dead).map((t) => [attr(t, "data-fixture"), styleOf(t, "left"), styleOf(t, "top")]);
    expect(places(after).length).toBeGreaterThan(0);
    expect(places(after)).toEqual(places(before));
  });

  it("a double walkover shows its tag, never 0 and 0", async () => {
    const m = builtinModules.find((x) => x.key === "badminton")!;
    const lineup = defaultLineupPair(m.positions);
    const events: EventEnvelope[] = [makeEnvelope(1, { type: "core.forfeit", payload: { by: "both", reason: "walkover" } })];
    const folded = foldMatchWithStoppage(m as never, m.configSchema.parse(Object.values(m.variants ?? {})[0] ?? {}) as never, lineup, events);
    const outcome = outcomeOf(m as never, folded);
    expect((outcome as { kind?: string }).kind, "premise: a double walkover").toBe("double_walkover");
    const rows = storedRows("knockout", 4).map((r) =>
      r.round_no === 1 && r.seq_in_round === 1 ? { ...r, status: "forfeited", outcome, summary: m.summary(folded.state as never) as never } : r,
    );
    const html = draw(bracketTurns(await slideFrom("knockout", rows, 4))[0]!);
    const tile = tileOf(html, rows[0]!.id)!;
    expect(text(tile)).toContain(msgFor("en", "forfeit.tag.doubleWalkover"));
    expect(elements(tile, "slide-figure")).toEqual([]);
  });

  it("an unknown side names its feeder, as the product does today, else the TBD word", async () => {
    const slide = await bracketSlide("knockout", 8);
    const [turn] = bracketTurns(slide);
    const html = draw(turn!);
    const waiting = slide.fixtures.filter((f) => f.round_no > 1);
    let checked = 0;
    for (const f of waiting) {
      for (const side of [f.home!, f.away!]) {
        expect(side, "premise: the builder names the feeder").toMatch(/\S/);
        expect(side, "premise: not the bare TBD word").not.toBe(WORDS.tbd);
        // The labels keep "match 1" together with a no-break space, which `text` folds like any other.
        expect(text(tileOf(html, f.id)!)).toContain(side.replace(/\s+/g, " "));
        checked++;
      }
    }
    expect(checked, "anti-vacuity").toBe(6);
    const unnamed = { ...turn!, fixtures: turn!.fixtures.map((f) => (f.id === waiting[0]!.id ? { ...f, home: null } : f)) };
    expect(text(tileOf(draw(unnamed), waiting[0]!.id)!)).toContain(enUi["bracket.tbd"]);
  });

  it("winners are heavy and losers stand back; only a live match is outlined", async () => {
    const rows = storedRows("knockout", 8).map((r) => {
      if (r.round_no !== 1) return r;
      if (r.seq_in_round === 1) return { ...r, status: "decided", outcome: { kind: "win", winner: r.away_entrant_id!, loser: r.home_entrant_id! }, summary: { perSide: [{ line: "0" }, { line: "2" }] } };
      return r.seq_in_round === 2 ? { ...r, status: "in_play", summary: { perSide: [{ line: "1" }, { line: "0" }] } } : r;
    });
    const html = draw(bracketTurns(await slideFrom("knockout", rows, 8))[0]!);
    const sidesOf = (id: string) => [...tileOf(html, id)!.matchAll(/<span[^>]*class="tvc-node-side"[^>]*>/g)].map((m) => [attr(m[0], "data-won"), attr(m[0], "data-lost")]);
    const first = rows.filter((r) => r.round_no === 1).sort((a, b) => a.seq_in_round - b.seq_in_round);
    expect(sidesOf(first[0]!.id)).toEqual([
      [undefined, "true"],
      ["true", undefined],
    ]);
    expect(sidesOf(first[1]!.id)).toEqual([
      [undefined, undefined],
      [undefined, undefined],
    ]);
    expect(tilesOf(html).filter((t) => attr(t, "data-live") === "true").map((t) => attr(t, "data-fixture"))).toEqual([first[1]!.id]);
  });

  it("scores are the scoreboard's cells: a figure a side and a column a set", async () => {
    const summary = { perSide: [{ line: "2" }, { line: "1" }], detail: { sets: [{ home: 21, away: 17, closed: true }, { home: 18, away: 21, closed: true }, { home: 21, away: 19, closed: true }] } };
    const rows = storedRows("knockout", 8).map((r) => (r.round_no === 1 && r.seq_in_round === 1 ? { ...r, status: "decided", outcome: { kind: "win", winner: r.home_entrant_id!, loser: r.away_entrant_id! }, summary } : r));
    const html = draw(bracketTurns(await slideFrom("knockout", rows, 8))[0]!);
    const tile = tileOf(html, rows[0]!.id)!;
    expect(elements(tile, "slide-figure").map(text)).toEqual(["2", "1"]);
    // Row by row: the home side's three games, then the away side's.
    expect(elements(tile, "slide-set").map(text)).toEqual(["21", "18", "21", "17", "21", "19"]);
  });

  // Names come before a game's points: the same bracket with the same results keeps the games for short names, and drops them
  // where a long name would be cut to hold them.
  it("a long name is given the room the finished games would take", async () => {
    const summary = { perSide: [{ line: "2" }, { line: "1" }], detail: { sets: [{ home: 21, away: 17, closed: true }, { home: 18, away: 21, closed: true }, { home: 21, away: 19, closed: true }] } };
    const rows = storedRows("knockout", 8).map((r) => (r.round_no === 1 ? { ...r, status: "decided", outcome: { kind: "win", winner: r.home_entrant_id!, loser: r.away_entrant_id! }, summary } : r));
    const drawn = async (nameOf: (i: number) => string) => draw(bracketTurns(await slideFrom("knockout", rows, 8, nameOf))[0]!);
    const short = await drawn((i) => `Lim ${i}`);
    const long = await drawn((i) => `Ananya Venkataraman ${i} / Priyanka Chattopadhyay`);
    expect(elements(short, "slide-set").length, "premise: short names leave room for the games").toBe(24);
    expect(elements(long, "slide-set")).toEqual([]);
    expect(elements(long, "slide-figure").length).toBe(8);
  });

  // Seven games a side in six columns would leave a name no room: the finished games give way, the figure stays.
  it("where the games would crowd the names off, the match figure stands alone", async () => {
    const games = Array.from({ length: 7 }, (_, i) => ({ home: 11, away: 5 + (i % 3), closed: true }));
    const summary = { perSide: [{ line: "4" }, { line: "3" }], detail: { sets: games } };
    const rows = storedRows("double_elim", 16, { bracketReset: true }).map((r) => ({ ...r, home_entrant_id: "e1", away_entrant_id: "e2", status: "decided", outcome: { kind: "win", winner: "e1", loser: "e2" }, summary }));
    const html = draw(bracketTurns(await slideFrom("double_elim", rows, 16))[0]!);
    expect(elements(html, "slide-figure").length).toBeGreaterThan(0);
    expect(elements(html, "slide-set")).toEqual([]);
  });
});

describe("the headings", () => {
  it("name each knockout column by its round, counted from the whole bracket", async () => {
    const [eight] = bracketTurns(await bracketSlide("knockout", 8));
    const html = draw(eight!);
    const heads = elements(html, "tvc-column-head").map(text);
    expect(heads).toEqual([enUi["bracket.round.quarter"], enUi["bracket.round.semi"], enUi["bracket.round.final"], enUi["bracket.round.semi"], enUi["bracket.round.quarter"]]);
    const [early] = bracketTurns(await bracketSlide("knockout", 32));
    const of = (n: number) => enUi["bracket.round.roundOf"].replace("{n}", String(n));
    expect(elements(draw(early!), "tvc-column-head").map(text)).toEqual([of(32), of(16), of(16), of(32)]);
    expect(text(draw(early!))).toContain("Cup");
  });

  it("name a lane once, in the heading, and its columns by their round", async () => {
    const [winners, losers] = bracketTurns(await bracketSlide("double_elim", 8, { bracketReset: true }));
    const round = (n: number) => enUi["bracket.round.plain"].replace("{n}", String(n));
    expect(text(draw(winners!))).toContain(enUi["bracket.winners"]);
    expect(elements(draw(winners!), "tvc-column-head").map(text)).toEqual([round(1), round(2), enUi["bracket.round.winnersFinal"], enUi["bracket.grandFinal"], enUi["bracket.reset"]]);
    expect(text(draw(losers!))).toContain(enUi["bracket.losers"]);
    expect(elements(draw(losers!), "tvc-column-head").map(text)).toEqual([round(1), round(2), round(3), enUi["bracket.round.losersFinal"]]);
  });

  it("name the third place, the page play-off's four matches and a ladder's rungs", async () => {
    const third = draw(bracketTurns(await bracketSlide("knockout", 4, { thirdPlace: true }))[0]!);
    expect(times(third, enUi["bracket.round.thirdPlace"])).toBe(1);
    const page = draw(bracketTurns(await bracketSlide("page_playoff", 4))[0]!);
    for (const key of ["bracket.round.qualifier1", "bracket.round.eliminator", "bracket.round.qualifier2", "bracket.round.final"] as const) expect(times(page, enUi[key]), key).toBe(1);
    const ladder = draw(bracketTurns(await bracketSlide("stepladder", 4))[0]!);
    const rung = (n: number) => enUi["slideshow.rung"].replace("{n}", String(n));
    expect([times(ladder, enUi["bracket.round.final"]), times(ladder, rung(1)), times(ladder, rung(2))]).toEqual([1, 1, 1]);
  });

  it("answer in the screen's language", async () => {
    const [turn] = bracketTurns(await bracketSlide("knockout", 8));
    const heads = elements(draw(turn!, channelWords("fr")), "tvc-column-head").map(text);
    expect(heads).toContain(frUi["bracket.round.quarter"]);
    expect(heads).not.toContain(enUi["bracket.round.quarter"]);
  });
});

describe("every screen of every shape", () => {
  it("draws every match it holds, inside the screen, no tile over another, and no name under 16px at 1280x720", async () => {
    let screens = 0;
    let tiles = 0;
    let names = 0;
    for (const s of SHAPES) {
      for (const turn of bracketTurns(await bracketSlide(s.kind, s.n, s.cfg))) {
        const html = draw(turn);
        const where = `${s.label} ${turn.key}`;
        expect(elements(html, "slide-bracket").length, where).toBe(1);
        const drawn = tilesOf(html);
        // The unbuilt lines (void, or a reset not owed) draw none; these slides have neither.
        expect(drawn.map((t) => attr(t, "data-fixture")).sort(), where).toEqual(turn.fixtures.map((f) => f.id).sort());
        const columns = new Map<string, { top: number; room: number; left: number; width: number }[]>();
        for (const tile of drawn) {
          const left = pct(tile, "left");
          const width = pct(tile, "width");
          const top = pct(tile, "top");
          const room = pct(tile, "max-height");
          expect(left, where).toBeGreaterThanOrEqual(0);
          expect(left + width, where).toBeLessThanOrEqual(100.01);
          expect(top - room / 2, where).toBeGreaterThanOrEqual(-0.01);
          expect(top + room / 2, where).toBeLessThanOrEqual(100.01);
          const key = String(left);
          columns.set(key, [...(columns.get(key) ?? []), { top, room, left, width }]);
          tiles++;
        }
        const across = [...columns.values()].map((c) => c[0]!).sort((a, b) => a.left - b.left);
        across.slice(1).forEach((c, i) => expect(across[i]!.left + across[i]!.width, `${where}: columns apart`).toBeLessThanOrEqual(c.left + 0.01));
        for (const column of columns.values()) {
          const down = [...column].sort((a, b) => a.top - b.top);
          down.slice(1).forEach((t, i) => expect(t.top - down[i]!.top, `${where}: tiles apart`).toBeGreaterThanOrEqual((t.room + down[i]!.room) / 2 - 0.01));
        }
        // The smallest a name can be drawn: the floor (in em of the tile) on the tile's own size (in cqw of a 1280px stage).
        for (const tile of elements(html, "slide-node")) {
          const size = Number(/([\d.]+)cqw/.exec(styleOf(tile, "font-size")!)![1]);
          const floor = Number(/([\d.]+)em/.exec(styleOf(tile, "--tvc-floor")!)![1]);
          expect(Math.round(size * floor * 12.8 * 10) / 10, `${where}: floor px`).toBeGreaterThanOrEqual(16);
          expect(size * 12.8, `${where}: size px`).toBeGreaterThanOrEqual(16);
          names += 2;
        }
        screens++;
      }
    }
    console.log(`bracket scene: ${screens} screens, ${tiles} tiles, ${names} names checked`);
    expect(screens).toBeGreaterThan(0);
    expect(tiles).toBeGreaterThan(0);
    expect(names).toBeGreaterThan(0);
  });
});
