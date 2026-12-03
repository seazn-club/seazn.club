// Whole-branch review M6, M9: Dutch and French wordings the review ruled, held through the REAL producers (the set design's timeout card
// over a real ledger, the clock-and-goal bug's shoot-out word), never by reading the dictionary back:
//   - nl "CALLED BY {side}" is "TIME-OUT VAN" (was "AANGEVRAAGD DOOR", too long for the card's by-line);
//   (M8, es "SOLICITADO POR" for "PEDIDO POR", is NOT applied: at the loaded volleyball pair card it leaves 1 px of the caption row against
//   the 2 px the fit gate (`cards-fit.test.tsx`) holds - reported to the owner, who rules the Spanish words.)
//   - ice hockey's shoot-out word on the bug: nl "STRAFSCH." (was "BESLIS.", clipped), fr "BARRAGE" (was "TIRS", which is shots - and
//     hockey's own fr word, "TAB", is not ice hockey's). The French dictionary already names ice hockey's decider "TIRS DE BARRAGE" in
//     `overlay.shootout.title.icehockey`; `overlay.result.inShootout` still reads "aux tirs au but" for ice hockey (the football term) -
//     review M7, an owner call still pending, NOT held here.
// The expected words are the review's rulings (the rulebook of this copy), typed here once; the sport lists come from the registry's walks.
import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { SetBreakCard } from "../break-card";
import { shootoutWord } from "../../clock-goal/labels";
import { cardFrame, setWalks } from "./_set-card-frames";
import { msgOf } from "./_set-frames";

const unescape = (t: string): string => t.replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, "&");
const byLine = (html: string): string => {
  const at = html.indexOf('data-testid="ovl-break-by"');
  expect(at, "the card carries its by-line").toBeGreaterThan(-1);
  return unescape(html.slice(at, html.indexOf("</small>", at)).replace(/<[^>]*>/g, "").replace(/^[^>]*>/, "")).replace(/\s+/g, " ").trim();
};

describe("the timeout card's called-by sentence, in the words the review ruled", () => {
  const RULED = [["nl", "TIME-OUT VAN"]] as const;
  it("every timeout card of every set sport that records one: the ruled words, then the calling side (counted)", () => {
    const walks = setWalks().filter((w) => w.kind === "timeout");
    expect(walks.length, "anti-vacuity: the sports with a timeout card").toBeGreaterThan(0);
    let checked = 0;
    for (const [locale, words] of RULED) {
      for (const w of walks) {
        const frame = cardFrame(w, { msg: msgOf(locale) });
        const line = byLine(renderToStaticMarkup(createElement(SetBreakCard, { frame })));
        expect(line.startsWith(words), `${locale}/${w.name}: "${line}" opens with ${words}`).toBe(true);
        checked++;
      }
    }
    expect(checked).toBe(RULED.length * walks.length);
  });
});

describe("ice hockey's shoot-out word on the bug, in the words the review ruled", () => {
  it("nl STRAFSCH., fr BARRAGE - and fr is not hockey's own TAB (the sports are worded apart)", () => {
    expect(shootoutWord("icehockey", msgOf("nl"))).toBe("STRAFSCH.");
    expect(shootoutWord("icehockey", msgOf("fr"))).toBe("BARRAGE");
    // The differential: the French hockey word is a different one, so copying it across (or the football word) is caught.
    const fr = msgOf("fr");
    expect(shootoutWord("icehockey", fr)).not.toBe(shootoutWord("hockey", fr));
    expect(shootoutWord("icehockey", fr)).not.toBe(shootoutWord("football", fr));
  });
});
