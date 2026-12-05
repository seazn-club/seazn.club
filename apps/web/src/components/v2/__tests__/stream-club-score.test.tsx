// The Streaming page's "Score on stream" section (Seazn-hosted video, Phase 4, Task 38; per-sport overlay T7, R26 and R27): the Overlay
// preview card on a SAMPLE match with SAMPLE sponsors, switched by sport. It used to set the club's default style and timing; a sport has
// one design now and the timing's controls are gone, so there is nothing to set — and so no role to gate: an owner, an admin and a viewer
// are handed the same props and see the same card.
//
// `apps/web` vitest is `environment: "node"` — NO DOM. Two layers, each where it can be proven:
//   * the section as MARKUP (`renderToStaticMarkup` in the page's DictProvider): what a reader sees, in every locale, and which controls
//     there are at all (the card's six chips and the sport switch — nothing else is a button);
//   * the section DRIVEN (`renderIsland`): what it hands the card, the sport switch's wiring, and that a new sport is a new card.
// What none of this can see — layout at 320/768/1280, tap area, the paint — is `e2e/overlay-preview-card.spec.ts` and the screenshots.
//
// Sport-agnostic: the section reads the club's sports from its props; the sweep runs every overlay sport.
import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { createElement, type ReactElement } from "react";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { propsOf, renderIsland } from "@/components/__tests__/_hook-harness";
import { DictProvider } from "@/components/i18n/dict-provider";
import { designFor } from "@/components/overlay/designs";
import { CRICKET_DESIGN } from "@/components/overlay/designs/cricket/cricket-design";
import { LEGACY_BUG_DESIGN } from "@/components/overlay/designs";
import { OVERLAY_SPORT_KEYS } from "@/components/overlay/overlay-tokens";
import { messages, type MessageKey } from "@/lib/messages";
import type { Dict, Locale } from "@/lib/i18n-constants";
import { galleryPreviewStates } from "@/server/overlay/gallery-snapshots";
import { CLUB_PREVIEW_SPONSORS } from "@/server/stream-club-score";
import { OverlayPreviewCard, PREVIEW_CHIP_IDS, SampleNote, type OverlayPreviewCardProps } from "../overlay-preview-card";
import { StreamClubScore } from "../stream-club-score";

const m = (k: MessageKey, vars: Record<string, string | number> = {}): string =>
  Object.entries(vars).reduce((s, [n, v]) => s.replaceAll(`{${n}}`, String(v)), messages[k] as string);
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#x27;");
const LOCALES = ["en", "es", "fr", "nl"] as const;
const dictOf = (locale: (typeof LOCALES)[number]): Dict =>
  JSON.parse(readFileSync(join(__dirname, "..", "..", "..", "dictionaries", locale, "ui.json"), "utf8")) as Dict;
const PUBLIC: Record<string, string> = JSON.parse(readFileSync(join(__dirname, "..", "..", "..", "dictionaries", "en", "public.json"), "utf8"));

const NOW = Date.UTC(2026, 10, 30, 19, 30);
const SPORT_A = "football";
const SPORT_B = "cricket";
const STATES = galleryPreviewStates(NOW, [SPORT_A, SPORT_B]);
const SIDES: [{ id: string; name: string }, { id: string; name: string }] = [{ id: "home", name: "Ashgrove Rovers" }, { id: "away", name: "Northbridge Athletic" }];
type Props = Parameters<typeof StreamClubScore>[0];
const props = (over: Partial<Props> = {}): Props => ({
  sports: [{ key: SPORT_A, name: "Football" }], snapshots: STATES, sides: SIDES, sponsors: CLUB_PREVIEW_SPONSORS, overlayDict: PUBLIC, ...over,
});
const TWO_SPORTS = [{ key: SPORT_A, name: "Football" }, { key: SPORT_B, name: "Cricket" }];
function html(over: Partial<Props> = {}, dict: Dict = messages as unknown as Dict, locale: Locale = "en"): string {
  return renderToStaticMarkup(
    <DictProvider dict={dict} locale={locale}>
      <StreamClubScore {...props(over)} />
    </DictProvider>,
  );
}

const byTestId = (tree: ReactElement[], id: string): ReactElement | undefined => tree.find((el) => propsOf(el)["data-testid"] === id);
const cardEl = (tree: ReactElement[]): ReactElement => {
  const all = tree.filter((e) => e.type === OverlayPreviewCard);
  expect(all, "exactly one Overlay preview card in the section").toHaveLength(1);
  return all[0]!;
};
const cardProps = (tree: ReactElement[]) => propsOf(cardEl(tree)) as unknown as OverlayPreviewCardProps;
const buttonsIn = (markup: string): number => markup.split("<button").length - 1;

describe("what the section shows: the heading, the sub line, the card on a sample match and the footer that says so", () => {
  it("every locale: its own heading, sub line and sample-note line, no raw key, and the card is there", () => {
    let checked = 0;
    for (const locale of LOCALES) {
      const dict = dictOf(locale);
      const h = html({}, dict, locale);
      expect(h, `${locale}: the section`).toContain('data-testid="club-score"');
      expect(h, `${locale}: the card`).toContain('data-testid="overlay-preview-chip-live"');
      for (const k of ["streaming.club.heading", "streaming.club.sub", "streaming.club.preview.sample"] as const) {
        expect(typeof dict[k] === "string" && dict[k] !== "", `${locale}: ${k} is present`).toBe(true);
        expect(h, `${locale}: ${k}`).toContain(esc(dict[k] as string));
        if (locale !== "en") expect(dict[k], `${locale}: ${k} is translated, not English`).not.toBe(dictOf("en")[k]);
        checked++;
      }
      expect(h, `${locale}: no raw key`).not.toMatch(/streaming\.club\.|stream\.overlayPreview\./);
    }
    expect(checked, "anti-vacuity").toBe(3 * LOCALES.length);
  });

  it("the sub line is the retired section's no more: it says each sport has its own design, and the sample note says the match and sponsors are made up", () => {
    expect(m("streaming.club.sub")).toBe("How the score looks on your video. Each sport has its own design.");
    expect(m("streaming.club.preview.sample")).toBe("A sample match with sample sponsors. Your matches show their own.");
    const h = html();
    expect(h).toContain(esc(m("streaming.club.sub")));
    expect(h).toContain('data-testid="overlay-preview-sample"');
  });

  it("every reader gets the same card: the controls are the card's chips and nothing else — no input, and no button beyond the chips with one sport", () => {
    const one = html();
    expect(one, "no input").not.toContain("<input");
    expect(buttonsIn(one), "one sport: the six chips alone").toBe(PREVIEW_CHIP_IDS.length);
    for (const id of PREVIEW_CHIP_IDS) expect(one, `chip ${id}`).toContain(`data-testid="overlay-preview-chip-${id}"`);
    expect(one, "no sport switch for one sport").not.toContain("club-score-sports");
    // The positive pair: a second sport adds exactly its switch entries, still no input.
    const two = html({ sports: TWO_SPORTS });
    expect(buttonsIn(two), "two sports: the chips plus one button per sport").toBe(PREVIEW_CHIP_IDS.length + TWO_SPORTS.length);
    expect(two).not.toContain("<input");
    expect(two).toContain('data-testid="club-score-sports"');
  });
});

describe("the section, driven", () => {
  it("sweep › every overlay sport: the card is handed that sport, ITS states, the sample sponsors and sides, the phone host, and the sample footer", () => {
    let checked = 0;
    const all = galleryPreviewStates(NOW, OVERLAY_SPORT_KEYS);
    for (const sport of OVERLAY_SPORT_KEYS) {
      const island = renderIsland(StreamClubScore, props({ sports: [{ key: sport, name: sport }], snapshots: all }));
      const card = cardProps(island.tree());
      expect(card.sportKey, sport).toBe(sport);
      expect(card.states, `${sport}: its own states, never another sport's`).toBe(all[sport]);
      expect(card.sponsors, `${sport}: the sample sponsors, never an org's`).toBe(CLUB_PREVIEW_SPONSORS);
      expect(card.sides, `${sport}: the sample pair`).toBe(SIDES);
      expect(card.host, `${sport}: the card as the phone draws it`).toBe("phone");
      expect(card.startLabel, `${sport}: no fixture, no start time`).toBeNull();
      expect((card.footer as ReactElement).type, `${sport}: the sample note`).toBe(SampleNote);
      checked++;
    }
    console.log(`sports checked: ${checked}`);
    expect(checked, "anti-vacuity").toBe(OVERLAY_SPORT_KEYS.length);
    expect(checked).toBeGreaterThan(0);
  });

  it("the sport switch: one sport draws none; two draw a radio per sport, and choosing one hands the card THAT sport's states and nothing is sent", () => {
    const one = renderIsland(StreamClubScore, props());
    expect(byTestId(one.tree(), "club-score-sports"), "a single sport has nothing to switch").toBeUndefined();
    const two = renderIsland(StreamClubScore, props({ sports: TWO_SPORTS }));
    expect(byTestId(two.tree(), "club-score-sports")).toBeDefined();
    expect(propsOf(byTestId(two.tree(), `club-score-sport-${SPORT_A}`)!)["aria-checked"]).toBe(true);
    expect(propsOf(byTestId(two.tree(), `club-score-sport-${SPORT_B}`)!)["aria-checked"]).toBe(false);
    expect(cardProps(two.tree()).sportKey).toBe(SPORT_A);
    expect(cardProps(two.tree()).states, "A's own states").toBe(STATES[SPORT_A]);
    (propsOf(byTestId(two.tree(), `club-score-sport-${SPORT_B}`)!).onClick as () => void)();
    expect(cardProps(two.tree()).sportKey).toBe(SPORT_B);
    expect(cardProps(two.tree()).states, "B's own states").toBe(STATES[SPORT_B]);
    expect(STATES[SPORT_A], "premise: the two sports' states differ").not.toBe(STATES[SPORT_B]);
    expect(propsOf(byTestId(two.tree(), `club-score-sport-${SPORT_B}`)!)["aria-checked"]).toBe(true);
    expect(propsOf(byTestId(two.tree(), `club-score-sport-${SPORT_A}`)!)["aria-checked"]).toBe(false);
    // And back: the switch is a toggle between sports, not a one-way door.
    (propsOf(byTestId(two.tree(), `club-score-sport-${SPORT_A}`)!).onClick as () => void)();
    expect(cardProps(two.tree()).sportKey).toBe(SPORT_A);
  });

  it("a new sport is a NEW card: the card's key is the previewed sport, so the chip the organiser was on does not follow them to a design that draws it differently", () => {
    const island = renderIsland(StreamClubScore, props({ sports: TWO_SPORTS }));
    expect(cardEl(island.tree()).key, "A's card").toBe(SPORT_A);
    (propsOf(byTestId(island.tree(), `club-score-sport-${SPORT_B}`)!).onClick as () => void)();
    expect(cardEl(island.tree()).key, "B's card is another one").toBe(SPORT_B);
  });

  it("the switch changes the DRAWN design, not only the sport the card is told: football draws the clock-and-goal design, cricket its own, and back", () => {
    // The markup a browser receives for the card the section hands over (`data-design` cannot tell the designs apart: every id is "default").
    const island = renderIsland(StreamClubScore, props({ sports: TWO_SPORTS }));
    const drawn = (): string =>
      renderToStaticMarkup(
        <DictProvider dict={messages as unknown as Dict} locale="en">{createElement(OverlayPreviewCard, cardProps(island.tree()))}</DictProvider>,
      );
    const choose = (sport: string) => (propsOf(byTestId(island.tree(), `club-score-sport-${sport}`)!).onClick as () => void)();
    // What each sport draws comes from the engine's own table, never from the section.
    const cricketOwn = (sport: string) => designFor(sport) === CRICKET_DESIGN;
    expect(cricketOwn(SPORT_A), "premise: A draws a design that is not cricket's").toBe(false);
    expect(designFor(SPORT_A), "premise: and not the legacy bug either — the clock-and-goal design (G4b)").not.toBe(LEGACY_BUG_DESIGN);
    expect(cricketOwn(SPORT_B), "premise: B draws cricket's own design").toBe(true);
    let checked = 0;
    for (const sport of [SPORT_A, SPORT_B, SPORT_A]) {
      choose(sport);
      const html = drawn();
      expect(html.includes('data-testid="cricket-design"'), `${sport}: cricket's design root`).toBe(cricketOwn(sport));
      expect(html.includes('data-testid="ovl-design-clock-goal"'), `${sport}: the clock-and-goal design's root`).toBe(!cricketOwn(sport));
      checked++;
    }
    expect(checked, "anti-vacuity: three draws, two switches and a return").toBe(3);
  });

  it("choosing the sport that is already previewed is no switch: the SAME card stays (its key does not move), so the chip the organiser is on stays too", () => {
    // The page opens on the first sport, so its radio is already checked; only a different sport remounts the card. An e2e that
    // clicked the first sport and expected the card to reopen on Live was waiting for a remount that never comes.
    const island = renderIsland(StreamClubScore, props({ sports: TWO_SPORTS }));
    expect(propsOf(byTestId(island.tree(), `club-score-sport-${SPORT_A}`)!)["aria-checked"], "premise: A is the sport the page opens on").toBe(true);
    const before = cardEl(island.tree()).key;
    (propsOf(byTestId(island.tree(), `club-score-sport-${SPORT_A}`)!).onClick as () => void)();
    expect(cardEl(island.tree()).key, "the same card").toBe(before);
    expect(before, "and it is A's").toBe(SPORT_A);
  });

  it("the sports list moving under a chosen sport (it is no longer in the list) falls back to the first, never to an empty card", () => {
    const island = renderIsland(StreamClubScore, props({ sports: TWO_SPORTS }));
    (propsOf(byTestId(island.tree(), `club-score-sport-${SPORT_B}`)!).onClick as () => void)();
    expect(cardProps(island.tree()).sportKey, "premise: B is chosen").toBe(SPORT_B);
    island.rerender(props({ sports: [{ key: SPORT_A, name: "Football" }] }));
    expect(cardProps(island.tree()).sportKey, "B left the list: the first sport").toBe(SPORT_A);
    expect(cardProps(island.tree()).states).toBe(STATES[SPORT_A]);
  });
});
