// Groups 1-2 G5b - the set design's other card surfaces: the MATCH TAG (R9) and the SPONSOR look at a break (R11, R21), with the R62
// language check over every word the card, the tag and the title banner draw in es / fr / nl. The frames are the real ledger's through
// the loader's own chain (`_set-card-frames.ts`); the break sizes are the engine's own `naturalBreaks`. Counted: zero checked is a failure.
import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { moduleOf } from "@/server/overlay/__tests__/_ledgers";
import { SPONSOR_STYLE_BY_TIER } from "@/lib/sponsor-plan";
import { englishRunsIn, forbiddenIn } from "../../clock-goal/__tests__/_english-runs";
import { SET_CORNER, setDesign } from "../set-design";
import { matchTagPartsOf } from "../match-tag";
import { SET_BREAK_CAPTION_KEYS, SET_MAJOR_BREAKS, isMajorSetBreak, setTitleCaptionOf } from "../sponsor-look";
import { cardFrame, setWalks, sponsorOnSet } from "./_set-card-frames";
import { SET_SPORTS, msgOf, setFrame, startedLedger } from "./_set-frames";

const draw = (sport: (typeof SET_SPORTS)[number], frame: ReturnType<typeof setFrame>): string => renderToStaticMarkup(createElement(setDesign(sport).Component, { frame }));
/** The markup of the `.st-stack` element, by balanced <div> depth (no DOM in this environment). */
function insideStack(html: string): string {
  const start = html.indexOf('<div class="st-stack"');
  if (start < 0) return "";
  let depth = 0;
  for (const m of html.slice(start).matchAll(/<div\b|<\/div>/g)) {
    depth += m[0] === "</div>" ? -1 : 1;
    if (depth === 0) return html.slice(start, start + m.index! + m[0].length);
  }
  return "";
}
const textsOf = (html: string, id: string): string[] =>
  [...html.matchAll(new RegExp(`<(\\w+)[^>]*data-testid="${id}"[^>]*>([\\s\\S]*?)</\\1>`, "g"))].map((m) => m[2]!.replace(/<[^>]*>/g, ""));

describe("the match tag: drawn iff the core says it is visible, in the sport's corner", () => {
  it("hidden when the core hides it, drawn once per frame when it shows it - top box inside the stack, bottom box beside the root's children (every sport)", () => {
    let checked = 0;
    for (const sport of SET_SPORTS) {
      const frame = setFrame(startedLedger(sport));
      const hidden = draw(sport, { ...frame, matchTag: { text: "", visible: false } });
      const shown = draw(sport, { ...frame, matchTag: { text: "x", visible: true } });
      expect(hidden, `${sport}: hidden`).not.toContain("ovl-match-tag");
      expect(shown.match(/data-testid="ovl-match-tag"/g)?.length, `${sport}: drawn once`).toBe(1);
      expect(/<div data-testid="ovl-match-tag"/.test(shown)).toBe(true);
      const inStack = insideStack(shown).includes('data-testid="ovl-match-tag"');
      expect(inStack, `${sport}: ${SET_CORNER[sport]} box - the tag sits ${SET_CORNER[sport] === "top" ? "in" : "outside"} the stack`).toBe(SET_CORNER[sport] === "top");
      checked++;
    }
    expect(checked).toBe(4);
  });

  it("reads the model's own names and label: the sides in full upper-cased, the stage label else the competition's, in the locale's own `vs`", () => {
    const rig = startedLedger("tennis");
    const parts = matchTagPartsOf({ ...setFrame(rig), model: { ...setFrame(rig).model, slateMeta: { competition: "Club Open", stage: "Semi-final" } } });
    expect(parts).toEqual({ sides: "HARBOUR HAWKS v RIVERSIDE ROYALS", label: "SEMI-FINAL" });
    const comp = matchTagPartsOf({ ...setFrame(rig), model: { ...setFrame(rig).model, slateMeta: { competition: "Club Open" } } });
    expect(comp.label, "no stage: the competition").toBe("CLUB OPEN");
    expect(matchTagPartsOf(setFrame(rig)).label, "no label at all: none drawn, never an empty element").toBe("");
    const bare = draw("tennis", { ...setFrame(rig), matchTag: { text: "", visible: true } });
    expect(bare).not.toContain("ovl-match-tag-label");
    for (const [locale, vs] of [["es", "vs"], ["fr", "contre"], ["nl", "tegen"]] as const) {
      expect(matchTagPartsOf(setFrame(rig, { msg: msgOf(locale) })).sides, locale).toBe(`HARBOUR HAWKS ${vs} RIVERSIDE ROYALS`);
    }
  });
});

describe("the sponsor look at a break: the title banner at a MAJOR break, T4's card in the break slot otherwise", () => {
  it("SET_MAJOR_BREAKS is the engine's own declaration: exactly the kinds each set module declares `major` (counted)", () => {
    let checked = 0;
    for (const sport of SET_SPORTS) {
      const declared = moduleOf(sport).naturalBreaks!.kinds;
      const major = declared.filter((k) => k.size === "major").map((k) => k.kind);
      expect(major.length, `${sport}: premise - the engine declares a major break`).toBeGreaterThan(0);
      expect([...SET_MAJOR_BREAKS[sport]!].sort(), sport).toEqual([...major].sort());
      for (const k of declared) expect(isMajorSetBreak(sport, `7:sponsor.${k.kind}`), `${sport}/${k.kind}`).toBe(k.size === "major");
      for (const k of major) expect(Object.hasOwn(SET_BREAK_CAPTION_KEYS, k), `${sport}/${k}: a caption word`).toBe(true);
      checked++;
    }
    expect(checked).toBe(4);
  });

  it("a title sponsor at a MAJOR break draws the banner (`st-tb`) with the tier + break caption; at a minor break, a gold card at any break, the core card in `.st-bslot` (counted)", () => {
    let banner = 0;
    let slot = 0;
    for (const sport of SET_SPORTS) {
      const declared = moduleOf(sport).naturalBreaks!.kinds;
      for (const k of declared) {
        const major = k.size === "major";
        const title = draw(sport, sponsorOnSet(sport, "title", k.kind));
        if (major) {
          expect(title, `${sport}/${k.kind}`).toContain('data-look="title"');
          expect(title).toMatch(/class="st-tb st-tb--hold"/);
          expect(textsOf(title, "ovl-sponsor-caption")[0], `${sport}/${k.kind}`).toBe(`TITLE SPONSOR · ${k.kind === "set_end" ? "SET BREAK" : "GAME BREAK"}`);
          banner++;
        } else {
          expect(title, `${sport}/${k.kind}: a minor break`).not.toContain('data-look="title"');
          expect(title).toContain('class="ovl-sponsor-slot st-bslot"');
          slot++;
        }
        const gold = draw(sport, sponsorOnSet(sport, "gold", k.kind));
        expect(gold, `${sport}/${k.kind}: gold`).toContain('class="ovl-sponsor-slot st-bslot"');
        expect(gold).toContain(`data-style="${SPONSOR_STYLE_BY_TIER.gold}"`);
        slot++;
      }
    }
    expect(banner, "title banners drawn").toBe(4);
    expect(slot).toBeGreaterThanOrEqual(12);
  });

  it("the major test is per SPORT: another sport's major kind is not this sport's (tennis has no game_end, badminton no set_end) - the core card, not the banner", () => {
    let checked = 0;
    for (const sport of SET_SPORTS) {
      const own = new Set(SET_MAJOR_BREAKS[sport]!);
      for (const kind of ["set_end", "game_end"]) {
        if (own.has(kind)) continue;
        const html = draw(sport, sponsorOnSet(sport, "title", kind));
        expect(html, `${sport}/${kind}: not its major break`).not.toContain('data-look="title"');
        expect(html).toContain('class="ovl-sponsor-slot st-bslot"');
        checked++;
      }
    }
    expect(checked, "every sport lacks exactly one of the two").toBe(4);
  });

  it("a sponsor the plan does not hold draws nothing; no sponsor on air draws no slot (the empty case)", () => {
    for (const sport of SET_SPORTS) {
      expect(draw(sport, sponsorOnSet(sport, "gold", "set_end", { held: false }))).not.toContain("ovl-sponsor-slot");
      expect(draw(sport, setFrame(startedLedger(sport)))).not.toContain("ovl-sponsor-slot");
    }
  });

  it("the caption has no word for a kind the design does not caption (null, never a blank sentence)", () => {
    expect(setTitleCaptionOf("timeout", msgOf("en"))).toBeNull();
    expect(setTitleCaptionOf("set_end", msgOf("en"))).toBe("TITLE SPONSOR · SET BREAK");
  });
});

describe("R62 - every word the cards draw in es / fr / nl is translated (English runs are refused by name)", () => {
  it("the break card, its cells, the match tag and the title banner carry no English run (counted)", () => {
    let scanned = 0;
    for (const locale of ["es", "fr", "nl"] as const) {
      const forbidden = forbiddenIn(locale);
      expect(forbidden.size, `${locale}: premise - the forbidden set is not empty`).toBeGreaterThan(100);
      const msg = msgOf(locale);
      const texts: string[] = [];
      let bySentences = 0;
      for (const w of setWalks()) {
        const html = draw(w.sport, { ...cardFrame(w, { msg }), matchTag: { text: "", visible: true } });
        for (const id of ["ovl-break-title", "ovl-match-tag-text"]) texts.push(...textsOf(html, id));
        texts.push(...[...html.matchAll(/class="st-bc-cell-(?:label|value)">([^<]*)</g)].map((m) => m[1]!));
        texts.push(...[...html.matchAll(/class="cx-fit st-bc-cell-value"[^>]*>([^<]*)</g)].map((m) => m[1]!));
        // A timeout's called-by sentence (review I-1): the words round the name, name included (a team in the allowed list).
        const at = html.indexOf('data-testid="ovl-break-by"');
        if (at >= 0) {
          texts.push(html.slice(at, html.indexOf("</small>", at)).replace(/<[^>]*>/g, " ").replace(/^[^>]*>/, ""));
          bySentences++;
        }
      }
      for (const sport of SET_SPORTS) {
        for (const kind of SET_MAJOR_BREAKS[sport]!) {
          const f = sponsorOnSet(sport, "title", kind);
          texts.push(...textsOf(draw(sport, { ...f, msg }), "ovl-sponsor-caption"));
        }
      }
      expect(bySentences, `${locale}: the two timeout cards' called-by sentences were scanned`).toBe(2);
      const { hits, scanned: n } = englishRunsIn(texts, forbidden, ["Harbour Hawks", "Riverside Royals", "Kestrel & Finch Roofing"]);
      expect(hits, `${locale}: English words on a card`).toEqual([]);
      scanned += n;
    }
    console.log(`set card texts scanned across es/fr/nl: ${scanned}`);
    expect(scanned, "anti-vacuity").toBeGreaterThan(100);
  });
});
