// W6 app PR B, Task 16 fix wave A2 (T72 / I1b, surface 1): the public Schedule tab (and the embed schedule widget and the paged schedule, which paint the same row) listed a
// grand-final reset nobody owes yet as an ordinary match - "Winner of Grand final" over "Loser of Grand final" with a time. It reads the one marker every public surface reads
// (`isIfNeededReset`) and says the org's word in the first name's place; the second line is left empty. Once the reset is owed (both finalists seated) it is an ordinary row again.
// Node env: read off the markup. The word is the copy's (`ScheduleCopy.ifNeeded`, from `publicScheduleCopy`), never typed in the component.
import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { PublicFixture } from "@/server/public-site/data";
import { Schedule, ScorebugRow, type ScheduleCopy } from "../schedule";

const F = (over: Partial<PublicFixture>): PublicFixture => ({
  id: "f", division_id: "d1", stage_id: "s", pool_id: null, round_no: 1, seq_in_round: 1, home_entrant_id: null, away_entrant_id: null,
  home_slot_label: null, away_slot_label: null, scheduled_at: null, venue: null, court_label: null, venue_name: null, court_name: null,
  status: "scheduled", outcome: null, summary: null, last_seq: null, ...over,
});
const COPY: ScheduleCopy = {
  timeTbd: "(time tbd)", allEntrants: "(all)", live: "(live)", ended: "(ended)", tbd: "(tbd)", held: "(held)", filterLabel: "(filter)", viewLabel: "(view)",
  viewDay: "(day)", viewRound: "(round)", calendar: "(calendar)", timesIn: "(times in {zone})", empty: "(empty)", roundOpened: "(opened)", ifNeeded: "(if needed)",
};
/** The reset row (`ext_key` "gf-reset") in its stored forms: nobody seated and no outcome = if needed; both seated = owed. */
const reset = (over: Partial<PublicFixture> = {}) => F({ id: "gfr", round_no: 10, ext_key: "gf-reset", ...over } as Partial<PublicFixture>);
const SLOTS = { "gfr:home": "(winner of GF)", "gfr:away": "(loser of GF)", "plain:home": "(plain home)", "plain:away": "(plain away)" };
const NAMES = { e1: "One", e2: "Two" };

function schedule(fixtures: PublicFixture[], copy: ScheduleCopy = COPY): string {
  return renderToStaticMarkup(
    createElement(Schedule, {
      fixtures, entrantNames: NAMES, divisionPath: "/live/o/c/d", tz: "UTC", slotLabels: SLOTS, roundLabels: { gfr: "(reset round)", plain: "(plain round)" },
      stageOrder: { s: 1 }, stageNames: { s: "(stage)" }, copy, locale: "en",
    }),
  );
}

describe("T72 the public schedule row of an 'if needed' reset", () => {
  it("round view and day view: the word replaces both slot labels, in a link that still opens the match page", () => {
    for (const [view, fixtures] of [["round", [reset()]], ["day", [reset({ scheduled_at: "2030-08-01T09:00:00.000Z" })]]] as const) {
      const html = schedule([...fixtures]);
      if (view === "day") expect(html, "premise: a timed line is the day view").toMatch(/aria-pressed="true"[^>]*>\(day\)/);
      expect(html, `${view}: the row is listed and links to its match page`).toContain('/fixtures/gfr"');
      expect(html, `${view}: the word`).toContain("(if needed)");
      expect(html, `${view}: no slot label`).not.toMatch(/\(winner of GF\)|\(loser of GF\)/);
    }
  });

  it("the pair: an owed reset (both seated) is named by its two entrants and carries no word; an ordinary unseated fixture still names its slot labels", () => {
    const owed = schedule([reset({ home_entrant_id: "e1", away_entrant_id: "e2" })]);
    expect(owed).toContain(">One<");
    expect(owed).toContain(">Two<");
    expect(owed, "no word once owed").not.toContain("(if needed)");
    const plain = schedule([F({ id: "plain", round_no: 1 })]);
    expect(plain, "an ordinary fixture's slot labels").toContain("(plain home)");
    expect(plain).toContain("(plain away)");
    expect(plain, "and no word").not.toContain("(if needed)");
  });

  it("only the RESET row: any other unseated line of the same stage keeps its slot labels beside it", () => {
    const html = schedule([F({ id: "plain", round_no: 1 }), reset()]);
    expect(html).toContain("(plain home)");
    expect(html).toContain("(plain away)");
    expect(html.split('data-testid="schedule-if-needed"').length - 1, "the word on one row: the reset's").toBe(1);
    expect(html, "the reset's slot labels are gone").not.toContain("(winner of GF)");
  });

  it("a copy with no word (a caller that hands none) reads as before: the slot labels, never the key or an empty row", () => {
    const without = { ...COPY, ifNeeded: undefined };
    const html = schedule([reset()], without);
    expect(html).toContain("(winner of GF)");
    expect(html).toContain("(loser of GF)");
  });

  it("the shared row (also painted by the paged schedule) says the word the same way", () => {
    const row = (f: PublicFixture) =>
      renderToStaticMarkup(
        createElement(ScorebugRow, { fixture: f, entrantNames: NAMES, href: "/x", railMode: "time", tz: "UTC", slotLabels: SLOTS, copy: COPY, dateTag: "en-GB", forfeit: undefined, watch: null, roundOpenedAt: null }),
      );
    expect(row(reset())).toContain("(if needed)");
    expect(row(reset())).not.toContain("(winner of GF)");
    expect(row(reset({ home_entrant_id: "e1", away_entrant_id: "e2" }))).not.toContain("(if needed)");
  });
});
