// The side-versus-side line, as the VIEWER reads it: the NAMES in capitals, the CONNECTOR in the dictionary's own case ("M. RAO v P. NAIR",
// never "M. RAO V P. NAIR"). The owner saw the upper-case V on a badminton match tag: the design built the line right (names
// upper-cased one by one, the connector as the dictionary says) and the STYLESHEET then upper-cased the whole line. A markup assertion
// cannot see that, so each line is read through the sheets' cascade (`_shown-text.ts`: the real markup, `text-transform` inherited).
//
// Every design that draws the line, through its REAL component, in all four locales (en "v", es "vs", fr "contre", nl "tegen"):
//   - the set design's match tag (tennis, badminton, table tennis, volleyball);
//   - the clock-and-goal design's match tag (football, hockey, ice hockey);
//   - the shoot-out tracker's last attempt, "TAKER v KEEPER" (the period sports: football's kick names no keeper, so it has no connector);
//   - the shared scene cards' Reconnecting pairing line and the Starting-soon connector between the two named sides (all seven sports,
//     a team pair as tiles and a person pair as named rows).
// Cricket is not swept: it builds its tag with a literal lower-case `v` and its scene card uses the slate's own word (`overlay.slate.vs`),
// neither of which this line is. Expected words come from the dictionaries and from the names the SCRIPT wrote - never from what a design drew.
import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { OverlaySideInput } from "@/lib/overlay-model";
import type { OverlayFrame } from "../../types";
import { designFor } from "../../index";
import { AWAY, HOME } from "@/server/overlay/__tests__/_ledgers";
import { SPORTS, started } from "../../clock-goal/__tests__/_break-frames";
import { NAMES as CG_NAMES, SIDES as CG_SIDES, group1Frame, msgOf } from "../../clock-goal/__tests__/_group1-frames";
import { inShootout, kick } from "../../clock-goal/__tests__/_shootout-rigs";
import { SET_SPORTS, SIDES as SET_SIDES, setFrame, startedLedger } from "../../set/__tests__/_set-frames";
import { OVERLAY_RULES, findAll, shownText, transformOf } from "./_shown-text";

const LOCALES = ["en", "es", "fr", "nl"] as const;
const ALL = [...SPORTS, ...SET_SPORTS] as const;

const draw = (frame: OverlayFrame): string => renderToStaticMarkup(createElement(designFor(frame.sportKey).Component, { frame }));
/** The ONE element `testId` names, as the viewer reads it. */
function seen(html: string, testId: string, what: string): string {
  const all = findAll(html, testId);
  expect(all, `${what}: exactly one ${testId}`).toHaveLength(1);
  return shownText(all[0]!);
}
const shownTag = { matchTag: { text: "", visible: true } } as const;

/** The connector the locale's dictionary words, with the premise that it can tell the right case from the wrong one. */
function connectorOf(locale: (typeof LOCALES)[number]): string {
  const word = msgOf(locale)("overlay.vs");
  expect(word, `${locale}: the dictionary has a connector`).not.toBe("");
  expect(word, `${locale}: it is lower-case, so an upper-casing stylesheet is a difference the test can see`).toBe(word.toLowerCase());
  expect(word.toUpperCase(), `${locale}: and upper-casing it changes it`).not.toBe(word);
  return word;
}

const upper = (side: OverlaySideInput): string => side.name.toUpperCase();
/** A person on the air is an initial and a surname (R37, the consent layer's own rule): "Lev Okoro" -> "L. Okoro". */
function initialSurname(full: string | undefined): string {
  expect(full, "premise: the script's person is named").toBeDefined();
  const [first, ...rest] = full!.split(" ");
  return `${first![0]}. ${rest.join(" ")}`;
}

describe("the sheets this test reads", () => {
  it("premise: the cascade reader sees the overlay's rules, and its own reading of a known rule is right (counted)", () => {
    const withTransform = OVERLAY_RULES.filter((r) => r.declarations.includes("text-transform"));
    expect(withTransform.length, "rules that declare text-transform").toBeGreaterThan(30);
    // A control the test does not depend on the fix for: the pill and the sudden-death word are upper-cased by their sheets.
    const pill = findAll(renderToStaticMarkup(createElement("div", { className: "gs-card" }, createElement("span", { className: "gs-pill", "data-testid": "p" }, "stage"))), "p");
    expect(pill).toHaveLength(1);
    expect(transformOf(pill[0]!.chain), "the stage pill is upper-cased").toBe("uppercase");
    expect(shownText(pill[0]!)).toBe("STAGE");
  });
});

describe("the match tag's sides line: names upper-case, the connector as the dictionary words it", () => {
  it("the set design (tennis, badminton, table tennis, volleyball) x 4 locales (counted)", () => {
    let checked = 0;
    for (const sport of SET_SPORTS) {
      for (const locale of LOCALES) {
        const frame = { ...setFrame(startedLedger(sport), { msg: msgOf(locale) }), ...shownTag };
        const line = seen(draw(frame), "ovl-match-tag-text", `${sport}/${locale}`);
        expect(line, `${sport}/${locale}`).toBe(`${upper(SET_SIDES[0])} ${connectorOf(locale)} ${upper(SET_SIDES[1])}`);
        checked++;
      }
    }
    expect(checked).toBe(SET_SPORTS.length * LOCALES.length);
  });

  it("the clock-and-goal design (football, hockey, ice hockey) x 4 locales, with and without the stage's label (counted)", () => {
    let checked = 0;
    for (const sport of SPORTS) {
      for (const locale of LOCALES) {
        const base = { ...group1Frame(started(sport), { msg: msgOf(locale) }), ...shownTag };
        const sides = `${upper(CG_SIDES[0])} ${connectorOf(locale)} ${upper(CG_SIDES[1])}`;
        expect(seen(draw(base), "ovl-match-tag-text", `${sport}/${locale}`), `${sport}/${locale}`).toBe(sides);
        const labelled = { ...base, model: { ...base.model, slateMeta: { ...(base.model.slateMeta ?? {}), stage: "Semi-final" } } } as OverlayFrame;
        expect(seen(draw(labelled), "ovl-match-tag-text", `${sport}/${locale}/label`), `${sport}/${locale}: the label leads, in capitals`).toBe(`SEMI-FINAL · ${sides}`);
        checked += 2;
      }
    }
    expect(checked).toBe(SPORTS.length * LOCALES.length * 2);
  });
});

describe("the shoot-out tracker's last attempt: TAKER v KEEPER", () => {
  it("the period sports (hockey, ice hockey) x 4 locales; the taker and keeper are the script's persons (counted)", () => {
    let checked = 0;
    for (const sport of SPORTS.filter((s) => s !== "football")) {
      for (const locale of LOCALES) {
        const rig = inShootout(sport);
        kick(rig, HOME, true);
        kick(rig, AWAY, false); // the last attempt: the away side takes it, the home goalkeeper faces it
        const frame = group1Frame(rig, { msg: msgOf(locale) });
        const taker = initialSurname(CG_NAMES[`${AWAY}-p9`]);
        const keeper = initialSurname(CG_NAMES[`${HOME}-p1`]);
        expect(seen(draw(frame), "ovl-tracker-last", `${sport}/${locale}`), `${sport}/${locale}`).toBe(`${taker.toUpperCase()} ${connectorOf(locale)} ${keeper.toUpperCase()}`);
        checked++;
      }
    }
    expect(checked).toBe(2 * LOCALES.length);
  });
});

describe("the shared scene cards: the Reconnecting pairing line and the Starting-soon connector", () => {
  const frameFor = (sport: (typeof ALL)[number], locale: (typeof LOCALES)[number], sides: [OverlaySideInput, OverlaySideInput]): OverlayFrame =>
    (SET_SPORTS as readonly string[]).includes(sport)
      ? setFrame(startedLedger(sport as (typeof SET_SPORTS)[number]), { msg: msgOf(locale), sides, status: "scheduled" })
      : group1Frame(started(sport as (typeof SPORTS)[number]), { msg: msgOf(locale), sides, status: "scheduled" });
  const PERSONS: [OverlaySideInput, OverlaySideInput] = [
    { id: HOME, name: "Nadira Okonkwo", kind: "person", masked: false },
    { id: AWAY, name: "Elin Marsh", kind: "person", masked: false },
  ];

  it("Reconnecting: NAME v NAME in capitals, the connector as worded - every sport x 4 locales (counted)", () => {
    let checked = 0;
    for (const sport of ALL) {
      for (const locale of LOCALES) {
        const frame = { ...frameFor(sport, locale, CG_SIDES), scene: { scene: "reconnecting", card: "reconnecting" } } as unknown as OverlayFrame;
        expect(seen(draw(frame), "gs-scene-pairing", `${sport}/${locale}`), `${sport}/${locale}`).toBe(`${upper(CG_SIDES[0])} ${connectorOf(locale)} ${upper(CG_SIDES[1])}`);
        checked++;
      }
    }
    expect(checked).toBe(ALL.length * LOCALES.length);
  });

  it("Starting soon: the connector between the two sides is the dictionary's word, tiles (teams) and rows (people), every sport x 4 locales (counted)", () => {
    let checked = 0;
    for (const sport of ALL) {
      for (const locale of LOCALES) {
        for (const [what, sides] of [["team tiles", CG_SIDES], ["person rows", PERSONS]] as const) {
          const frame = { ...frameFor(sport, locale, sides), scene: { scene: "starting", card: "upcoming" } } as unknown as OverlayFrame;
          const html = draw(frame);
          expect(html, `${sport}/${locale}/${what}: premise - the card names both sides (the pairing is drawn)`).toContain("gs-scene-name");
          expect(seen(html, "gs-scene-vs", `${sport}/${locale}/${what}`), `${sport}/${locale}/${what}`).toBe(connectorOf(locale));
          checked++;
        }
      }
    }
    expect(checked).toBe(ALL.length * LOCALES.length * 2);
  });
});
