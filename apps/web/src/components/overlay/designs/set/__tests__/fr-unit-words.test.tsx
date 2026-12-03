// Whole-branch review I-2 (lens 1, owner call 1): the French dictionary wrote the GAME unit with tennis's own word. "JEU {n}" aired for badminton
// and table tennis, whose rulebooks call the unit a MANCHE, while tennis (whose set is made of jeux) is the one sport that means "jeu".
// The overlay already keys the unit by sport - `GAME_UNIT_SPORTS` (badminton, table tennis) take the `*.game*` / `endOfGameN` / `intervalN` /
// `timeoutGameN` / `inGames` keys, tennis and volleyball the `*.set*` ones - so the repair is the French words of the game-unit keys, and
// this test holds every surface that reads them: through the REAL producers (the moment rules over a real ledger, the break cards over a
// real ledger, the scene view's unit keys), in the REAL French dictionary, for every set sport.
//
// The unit each sport counts in is the registry's `GAME_UNIT_SPORTS` (never a typed sport list); the French word of each unit is the
// ruling's (owner call 1, 2026-12-03: badminton / table tennis "manche", tennis / volleyball "set"). Counted: zero checked is a failure.
import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { GAME_UNIT_SPORTS } from "@/lib/public-site";
import { SetBreakCard } from "../break-card";
import { columnHeadKey, unitLineKey } from "../../shared/scene-view";
import { cardFrame, setWalks } from "./_set-card-frames";
import { SET_SPORTS, momentsAt, msgOf, pointMomentsOf, setFrame, startedLedger, winSet } from "./_set-frames";
import { dictOf } from "../../clock-goal/__tests__/_group1-frames";

/** The French word each UNIT is written with (the ruling): a game-unit sport counts in manches, the others in sets. */
const WORD = { game: "MANCHE", set: "SET" } as const;
type Unit = keyof typeof WORD;
const unitOf = (sport: string): Unit => (GAME_UNIT_SPORTS.has(sport) ? "game" : "set");
/** Tennis's own word, which the game-unit repair must never take away from it. */
const TENNIS_GAME = /\bJEUX?\b/i;

const FR = msgOf("fr");
const unescape = (t: string): string => t.replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">");
const textOf = (html: string): string => unescape(html.replace(/<[^>]*>/g, " "));

const seen: Record<Unit, number> = { game: 0, set: 0 };
/** One French text the viewer reads for `sport`: the unit's word is in it, and the other unit's (and tennis's game word) is not. */
function expectUnitWord(sport: string, what: string, text: string): void {
  const unit = unitOf(sport);
  const other: Unit = unit === "game" ? "set" : "game";
  expect(text.toUpperCase(), `${sport} ${what}: "${text}" names the sport's unit (${WORD[unit]})`).toContain(WORD[unit]);
  expect(text.toUpperCase(), `${sport} ${what}: "${text}" never names the other unit (${WORD[other]})`).not.toContain(WORD[other]);
  if (unit === "game") expect(text, `${sport} ${what}: "${text}" never says tennis's jeu`).not.toMatch(TENNIS_GAME);
  seen[unit]++;
}

describe("the unit word on every French surface follows the sport's unit (GAME_UNIT_SPORTS), through the real producers", () => {
  it("premise: the registry's game-unit sports and the set design's sports overlap in both units (a split with nothing on one side proves nothing)", () => {
    const units = new Set(SET_SPORTS.map(unitOf));
    expect(units, "badminton + table tennis are game-unit, tennis + volleyball are set-unit").toEqual(new Set(["game", "set"]));
    expect(SET_SPORTS.filter((s) => unitOf(s) === "game").length).toBe(GAME_UNIT_SPORTS.size);
  });

  it("the set-won headline (GAME n -> MANCHE n) and the set / game point headline, off a real ledger, in the real dictionary", () => {
    let checked = 0;
    for (const sport of SET_SPORTS) {
      const rig = startedLedger(sport);
      winSet(rig, 0);
      const frame = setFrame(rig, { msg: FR });
      const won = rig.events.map((e) => momentsAt(frame, e.seq).find((m) => m.kind === "setWon")).find((m) => m !== undefined);
      expect(won, `${sport}: a won set raises the setWon moment`).toBeDefined();
      expectUnitWord(sport, "set-won headline", won!.headline);
      checked++;
      const points = pointMomentsOf(sport, { msg: FR }).filter((p) => p.kind === "point.set");
      expect(points.length, `${sport}: a set / game point is raised`).toBeGreaterThan(0);
      for (const p of points) {
        expectUnitWord(sport, "set / game point headline", p.moment.headline);
        checked++;
      }
    }
    expect(checked, "anti-vacuity").toBeGreaterThanOrEqual(2 * SET_SPORTS.length);
  });

  it("every break card each set sport carries (interval, timeout, end of game or set, changeover): the title and the cells name the unit's word", () => {
    let checked = 0;
    const walks = setWalks();
    expect(walks.length, "anti-vacuity: the walks exist").toBeGreaterThan(0);
    for (const w of walks) {
      const text = textOf(renderToStaticMarkup(createElement(SetBreakCard, { frame: cardFrame(w, { msg: FR }) })));
      // A tennis changeover names the set in play, and the sport that plays sets in it ("CHANGEMENT DE COTE, SET 2"): the unit word is the sport's.
      expectUnitWord(w.sport, `${w.kind} card`, text);
      checked++;
    }
    expect(checked).toBe(walks.length);
    for (const sport of SET_SPORTS) expect(walks.some((w) => w.sport === sport), `${sport}: a card walk`).toBe(true);
  });

  it("the producer's own headline word for the break that ends a set / game (overlay.break.set_end, overlay.break.game_end), off the real break-card producer", () => {
    // The card draws `endOfGameN` / `endOfSetN` once a game has finished; the producer's headline word is what the moment carries (and what a
    // card with no finished game falls back to), so it is read off the moment the real producer raised for each walk, never off the dictionary.
    let checked = 0;
    const kinds = new Set<string>();
    for (const w of setWalks().filter((x) => x.kind === "game_end" || x.kind === "set_end")) {
      const on = cardFrame(w, { msg: FR }).onAir;
      if (on?.kind !== "break-card") throw new Error(`premise: ${w.name} puts a break card on air`);
      expectUnitWord(w.sport, `${w.kind} headline`, on.moment.headline);
      kinds.add(`${unitOf(w.sport)}:${w.kind}`);
      checked++;
    }
    expect([...kinds].sort(), "a game-unit game_end and a set-unit set_end were both read").toEqual(["game:game_end", "set:set_end"]);
    expect(checked, "anti-vacuity: badminton + table tennis game_end, tennis + volleyball set_end").toBe(4);
  });

  it("the result's unit line, the box's column head and the break caption (the scene view's own keys), in the real dictionary", () => {
    const fr = dictOf("fr");
    let checked = 0;
    for (const sport of SET_SPORTS) {
      for (const key of [unitLineKey(sport), columnHeadKey(sport)]) {
        const template = fr[key];
        expect(template, `${key} is in the French dictionary`).toBeDefined();
        expectUnitWord(sport, key, template!.replace("{n}", "2"));
        checked++;
      }
    }
    // The game-unit sports' break caption (`overlay.breakCaption.game_end`, the sponsor card's name for the break between games).
    expectUnitWord("badminton", "breakCaption.game_end", fr["overlay.breakCaption.game_end"]!);
    checked++;
    expect(checked).toBe(2 * SET_SPORTS.length + 1);
  });

  it("tennis keeps its own game word: the tiebreak game is still a JEU DECISIF (the repair did not take jeu away from the sport that plays games)", () => {
    expect(dictOf("fr")["overlay.box.tiebreak"]).toMatch(TENNIS_GAME);
    expect(unitOf("tennis")).toBe("set");
  });

  it("counted: both units were read, many texts each", () => {
    expect(seen.game, "game-unit texts read").toBeGreaterThan(0);
    expect(seen.set, "set-unit texts read").toBeGreaterThan(0);
    console.log(`fr unit words read: game ${seen.game}, set ${seen.set}`);
  });
});
