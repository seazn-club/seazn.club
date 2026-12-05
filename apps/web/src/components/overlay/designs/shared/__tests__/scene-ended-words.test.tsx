// Groups 1-2 G6 review M2 / M3 (the two survivors of the review's mutation pass) - the words the Stream ended / Result card says when a match
// ends WITHOUT a winner, pinned by VALUE in every locale:
//   an abandoned or cancelled fixture: the headline "No result" and the kicker naming WHY (the status word the model carries);
//   a drawn match: the headline "Match drawn".
// Expected words are the locale dictionaries' own values. Every sweep reports its count; zero checked is a failure.
import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { designFor } from "../../index";
import type { OverlayFrame } from "../../types";
import { SPORTS, started } from "../../clock-goal/__tests__/_break-frames";
import { dictOf, group1Frame, msgOf } from "../../clock-goal/__tests__/_group1-frames";
import type { ClockGoalSport } from "../../clock-goal/clock-goal-design";
import { SET_SPORTS, setFrame, startedLedger, uiMsgOf } from "../../set/__tests__/_set-frames";

const LOCALES = ["en", "es", "fr", "nl"] as const;
const ALL = [...SPORTS, ...SET_SPORTS] as const;
const FINAL = { scene: "final", card: "result" } as const;
const isSet = (s: string): boolean => (SET_SPORTS as readonly string[]).includes(s);
const decode = (s: string): string => s.replaceAll("&#x27;", "'").replaceAll("&quot;", '"').replaceAll("&lt;", "<").replaceAll("&gt;", ">").replaceAll("&amp;", "&");
const draw = (frame: OverlayFrame): string => renderToStaticMarkup(createElement(designFor(frame.sportKey).Component, { frame }));
const textsOf = (html: string, id: string): string[] =>
  [...html.matchAll(new RegExp(`<(\\w+)[^>]*data-testid="${id}"[^>]*>([\\s\\S]*?)</\\1>`, "g"))].map((m) => decode(m[2]!.replace(/<[^>]*>/g, "")));

function frameOf(sport: (typeof ALL)[number], locale: (typeof LOCALES)[number], status: string): OverlayFrame {
  const msg = msgOf(locale);
  return isSet(sport)
    ? setFrame(startedLedger(sport as (typeof SET_SPORTS)[number]), { status, msg, ui: uiMsgOf(locale) })
    : group1Frame(started(sport as ClockGoalSport), { status, msg });
}

describe("a match that ends without a winner says so, in every locale (review M2, M3)", () => {
  it("abandoned and cancelled: the headline is 'No result' and the kicker is the status word - never the other status's, never English", () => {
    let checked = 0;
    const kickers = new Set<string>();
    for (const sport of ALL) {
      for (const locale of LOCALES) {
        const dict = dictOf(locale);
        for (const status of ["abandoned", "cancelled"] as const) {
          const frame = frameOf(sport, locale, status);
          expect(frame.model.decided, `${sport}/${status}: premise - an undecided fixture`).toBe(false);
          const html = draw({ ...frame, scene: FINAL as never });
          const at = `${sport}/${locale}/${status}`;
          expect(textsOf(html, "gs-scene-sentence"), `${at}: the headline`).toEqual([dict["matchCentre.result.no_result"]!]);
          expect(textsOf(html, "gs-scene-kicker"), `${at}: the kicker names why`).toEqual([dict[`overlay.status.${status}`]!]);
          kickers.add(`${locale}:${dict[`overlay.status.${status}`]}`);
          checked++;
        }
      }
    }
    expect(checked, "anti-vacuity: sports x locales x statuses").toBe(ALL.length * LOCALES.length * 2);
    // The two kickers differ in every locale (a card that said "Abandoned" for a cancelled match would collapse them).
    expect(kickers.size, "abandoned and cancelled read differently in every locale").toBe(LOCALES.length * 2);
  });

  it("a drawn match: the headline is 'Match drawn' in the locale's words (football and hockey draw; ice hockey and the set sports cannot)", () => {
    let checked = 0;
    for (const sport of ["football", "hockey"] as const) {
      for (const locale of LOCALES) {
        const base = frameOf(sport, locale, "finalized");
        // A level full-time result: the outcome is a draw, nobody leads, and the model has no winner sentence to say (`renderDecidedOutcome` words wins only).
        const drawn: OverlayFrame = {
          ...base,
          live: { ...base.live, outcome: { kind: "draw" } },
          model: { ...base.model, decided: true, result: undefined, sides: [{ ...base.model.sides[0], led: false }, { ...base.model.sides[1], led: false }] as typeof base.model.sides },
          scene: FINAL as never,
        };
        const html = draw(drawn);
        expect(textsOf(html, "gs-scene-sentence"), `${sport}/${locale}`).toEqual([dictOf(locale)["matchCentre.result.draw"]!]);
        checked++;
      }
    }
    expect(checked).toBe(2 * LOCALES.length);
  });

  it("fr: the hockey and ice hockey shoot-out line spells out the TAB the clock shows ('tirs au but'), and says so in French (review M7: it read 'aux shoot-out')", () => {
    const fr = dictOf("fr");
    const line = fr["overlay.result.inShootout"]!;
    expect(line, "no English word in a French line").not.toMatch(/shoot/i);
    // The abbreviation on the clock is the initials of the words the line spells out: "tirs au but" -> TAB.
    const initials = line.replace(/^aux\s+/, "").split(/\s+/).map((w) => w[0]!.toUpperCase()).join("");
    expect(fr["overlay.clock.shootout.hockey"], "the hockey clock's word").toBe(initials);
    expect(line, "football's penalties line is the same spelled-out words").toBe(fr["overlay.result.onPenalties"]);
  });
});
