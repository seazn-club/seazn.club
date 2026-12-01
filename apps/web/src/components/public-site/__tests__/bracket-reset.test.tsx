// W6 app PR B, Task 11 (X-DE-11, R24 picks 3 and 4): the PUBLIC double-elimination bracket draws the grand-final reset by the form its stored row is in
// (`lib/reset-row.ts`, told by `ext_key`, never by `conditional`): "If needed" in a dashed card before the grand final is settled, an ordinary card when the
// reset is owed or played, and NOTHING once it is not needed - no card, no "Reset" caption, no reserved column (the tree is as wide as a reset-less one).
// A public reader never throws: a reset row no form can read draws as the ordinary card it did before. Node env: read off the real markup, in English.
// Sport-free by construction (M6): the reset's forms are told by stored columns (ext_key, status, outcome, the two seats) that no sport's rule reads, and nothing in this renderer / builder reads a sport field to decide them, so ONE sport (or none) is the whole input space - the hub and match-page builders, which do take a sport, sweep the registry in server/public-site/__tests__/if-needed-header.test.ts.
import { beforeAll, describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";
import { Bracket, type BracketCopy } from "../bracket";
import { msg } from "@/lib/messages";
import { resolveSlotLabel } from "@/lib/slot-label";
import type { SlotLabel } from "@/server/usecases/stage-seeding";
import { getDictionary } from "@/lib/i18n";
import { publicScheduleCopy } from "@/server/public-site/schedule-copy";

let enCopy: BracketCopy;
beforeAll(async () => {
  enCopy = publicScheduleCopy(await getDictionary("en", "public"), msg);
});
const boardText = (_stageId: string, label: SlotLabel | null) => resolveSlotLabel(label, msg, "schedule.tbd");

const F = (id: string, round: number, seq: number, home: string | null, away: string | null, extra: Record<string, unknown> = {}) => ({
  id, division_id: "d", stage_id: "s", pool_id: null, round_no: round, seq_in_round: seq, home_entrant_id: home, away_entrant_id: away,
  home_slot_label: null, away_slot_label: null, scheduled_at: null, venue: null, court_label: null, status: "scheduled", outcome: null, summary: null,
  lane: null, is_final: false, third_place: false, conditional: false, ...extra,
});
const names = { a: "Ants", b: "Bees", c: "Cats", d: "Dogs" };
type Form = "if_needed" | "owed" | "not_owed" | "played";
/** The reset line in its four stored forms; `conditional` is false on all of them (a legacy row), the key tells it. */
const RESET: Record<Form, Record<string, unknown>> = {
  if_needed: { status: "scheduled", outcome: null, home_entrant_id: null, away_entrant_id: null },
  owed: { status: "scheduled", outcome: null, home_entrant_id: "a", away_entrant_id: "b" },
  not_owed: { status: "abandoned", outcome: null, home_entrant_id: null, away_entrant_id: null },
  played: { status: "decided", outcome: { kind: "win", winner: "a", loser: "b" }, home_entrant_id: "a", away_entrant_id: "b" },
};
/** A four-entrant double elimination (k=2: WB 1-2, LB 5-6, GF 9, reset 10); `reset` null = a bracket with no reset line at all. */
const fixtures = (reset: Record<string, unknown> | null, resetExtra: Record<string, unknown> = { ext_key: "gf-reset" }) => [
  F("w1", 1, 1, "a", "b"), F("w2", 1, 2, "c", "d"), F("wf", 2, 1, null, null), F("l1", 5, 1, null, null), F("lf", 6, 1, null, null),
  F("gf", 9, 1, "a", "b", { ext_key: "gf", is_final: true }),
  ...(reset === null ? [] : [F("gfr", 10, 1, null, null, { is_final: true, ...reset, ...resetExtra })]),
];
const html = (fx: ReturnType<typeof fixtures>) =>
  renderToStaticMarkup(
    createElement(Bracket, { kind: "double_elim", fixtures: fx as never, entrantNames: names, fixtureHref: (id: string) => `/f/${id}`, lookup: msg, slotText: boardText, copy: enCopy, tz: "UTC", locale: "en" }),
  );
const treeWidth = (h: string) => Number(/data-bracket="double-elim"[\s\S]*?<div class="relative" style="width:(\d+)px/.exec(h)?.[1] ?? NaN);
const captions = (h: string, word: string) => (h.match(new RegExp(`>${word}<`, "g")) ?? []).length;
const ifNeededCards = (h: string) => [...h.matchAll(/<[a-z]+[^>]*data-testid="bracket-reset-if-needed"[^>]*>[\s\S]*?<\/[a-z]+>/g)].map((m) => m[0]);

describe("X-DE-11 the public bracket: \"If needed\" before the grand final, nothing once it is not needed", () => {
  it("X-DE-11 an \"if needed\" reset is a dashed card reading \"If needed\", no names, no link - under the Reset caption in the reserved column", () => {
    const h = html(fixtures(RESET.if_needed));
    const cards = ifNeededCards(h);
    expect(cards.length, "anti-vacuity: exactly one if-needed card").toBe(1);
    expect(cards[0], "the owner's word").toContain(">If needed<");
    expect(cards[0], "dashed").toContain("border-dashed");
    expect(cards[0], "no names").not.toMatch(/Ants|Bees/);
    // differential: today the card read two slot labels and TBD ("Winner of Grand final / Loser of Grand final / TBD"), a promise of a match
    expect(h, "not the slot labels").not.toMatch(/Winner of|Loser of/);
    expect(h, "no link to the reset's match page").not.toContain('href="/f/gfr"');
    expect(captions(h, "Reset"), "the Reset caption stays over it").toBe(1);
    expect(treeWidth(h), "anti-vacuity: the tree has a width").toBeGreaterThan(0);
    expect(treeWidth(h), "the reserved column: as wide as an owed reset's tree").toBe(treeWidth(html(fixtures(RESET.owed))));
  });

  it("X-DE-11 the sequence: \"if needed\", then GF1 settles and it is not needed - the card, the caption and the column go, and the tree is as wide as one with no reset", () => {
    const before = html(fixtures(RESET.if_needed));
    const after = html(fixtures(RESET.not_owed));
    expect(ifNeededCards(before).length, "anti-vacuity: the card was there").toBe(1);
    expect(captions(before, "Reset"), "anti-vacuity: so was the caption").toBe(1);
    expect(ifNeededCards(after), "no if-needed card").toEqual([]);
    expect(after, "no 'If needed' word").not.toContain("If needed");
    expect(captions(after, "Reset"), "no Reset caption").toBe(0);
    expect(after, "no link").not.toContain('href="/f/gfr"');
    const none = html(fixtures(null));
    expect(treeWidth(none), "anti-vacuity: measured").toBeGreaterThan(0);
    expect(treeWidth(after), "the column is gone: as wide as a bracket with no reset").toBe(treeWidth(none));
    expect(treeWidth(after), "narrower than before").toBeLessThan(treeWidth(before));
    expect(after, "the grand final stays").toContain('href="/f/gf"');
  });

  it("X-DE-11 an owed and a played reset are ordinary cards: linked, with the Reset caption and the two names", () => {
    let checked = 0;
    for (const form of ["owed", "played"] as const) {
      const h = html(fixtures(RESET[form]));
      expect(h, `${form}: linked`).toContain('href="/f/gfr"');
      expect(captions(h, "Reset"), `${form}: the caption`).toBe(1);
      expect(ifNeededCards(h), `${form}: not the if-needed card`).toEqual([]);
      expect(h, `${form}: not the word`).not.toContain("If needed");
      checked++;
    }
    expect(checked, "anti-vacuity").toBe(2);
  });

  it("X-DE-11 told by the key, never by `conditional`; a reset no form can read draws as before, and never throws", () => {
    // a void-shaped line that only CARRIES `conditional`, with another key, is not the reset: the draw-dead line is left blank, the column is kept
    const other = html(fixtures(RESET.not_owed, { ext_key: "lb-r0-i0", conditional: true }));
    expect(captions(other, "Reset"), "a void line is left out whole, caption with it (as before)").toBe(0);
    expect(treeWidth(other), "but the reserved column stays: that line is not THE reset").toBe(treeWidth(html(fixtures(RESET.owed))));
    // a cancelled reset: no form, the ordinary card it always was
    let h = "";
    expect(() => { h = html(fixtures({ status: "cancelled", outcome: null, home_entrant_id: null, away_entrant_id: null })); }).not.toThrow();
    expect(h).toContain('href="/f/gfr"');
    expect(h).not.toContain("If needed");
    expect(captions(h, "Reset")).toBe(1);
  });
});
