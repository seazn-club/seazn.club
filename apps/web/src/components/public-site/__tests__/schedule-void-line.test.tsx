// W6 Task 14c (owner option C, public half): the public schedule leaves a stored VOID line out - in the day view and the round view alike, with no
// "TBD", no "Bye / Bye" and no heading of its own. Node env: read off the markup. The void lines are the reference's (`doubleElimDeadLines`, dead === 2).
import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { doubleElimDeadLines } from "../../../../../../packages/reference/src/index.ts";
import type { PublicFixture } from "@/server/public-site/data";
import { Schedule, type ScheduleCopy } from "../schedule";

const F = (over: Partial<PublicFixture>): PublicFixture => ({
  id: "f", division_id: "d1", stage_id: "s", pool_id: null, round_no: 1, seq_in_round: 1, home_entrant_id: null, away_entrant_id: null,
  home_slot_label: null, away_slot_label: null, scheduled_at: null, venue: null, court_label: null, venue_name: null, court_name: null,
  status: "scheduled", outcome: null, summary: null, last_seq: null, ...over,
});
const COPY: ScheduleCopy = {
  timeTbd: "(time tbd)", allEntrants: "(all)", live: "(live)", ended: "(ended)", tbd: "(tbd)", held: "(held)", filterLabel: "(filter)", viewLabel: "(view)",
  viewDay: "(day)", viewRound: "(round)", calendar: "(calendar)", timesIn: "(times in {zone})", empty: "(empty)", roundOpened: "(opened)",
};
const VOID_KEYS = doubleElimDeadLines(5).filter((d) => d.dead === 2).map((d) => `lb-r${d.round - 1}-i${d.game - 1}`);
const voidLine = (over: Partial<PublicFixture> = {}) =>
  F({ id: "void", stage_id: "s", round_no: 5, seq_in_round: 2, status: "abandoned", outcome: null, ...over, ext_key: VOID_KEYS[0]! } as Partial<PublicFixture>);
const real = F({ id: "real", round_no: 5, seq_in_round: 1, home_entrant_id: "e1", away_entrant_id: "e2" });

function render(fixtures: PublicFixture[], scheduled: boolean): string {
  const fx = scheduled ? fixtures.map((f) => (f.id === "real" ? { ...f, scheduled_at: "2030-08-01T09:00:00.000Z" } : f)) : fixtures;
  return renderToStaticMarkup(
    createElement(Schedule, {
      fixtures: fx, entrantNames: { e1: "One", e2: "Two" }, divisionPath: "/live/o/c/d", tz: "UTC", slotLabels: { "void:home": "(void-home)", "void:away": "(void-away)" },
      roundLabels: { real: "(losers 1)", void: "(losers 1)" }, stageOrder: { s: 1 }, stageNames: { s: "(stage)" }, copy: COPY, locale: "en",
    }),
  );
}
const links = (html: string) => [...html.matchAll(/\/fixtures\/([\w-]+)"/g)].map((m) => m[1]);

describe("W6 the public schedule leaves a void line out", () => {
  it("W6 anti-vacuity: n=5 owes one void line, and without the void line the real one is listed", () => {
    expect(VOID_KEYS, "the reference's n=5 void line (LB 1.2)").toEqual(["lb-r0-i1"]);
    expect(links(render([real], false))).toEqual(["real"]);
  });

  it("W6 round view: the void line has no row, and no slot text leaks (its stored seat words never print)", () => {
    const html = render([real, voidLine()], false);
    expect(links(html), "only the real line is listed").toEqual(["real"]);
    expect(html).not.toContain("(void-home)");
    expect(html).not.toContain("(void-away)");
    expect(html).toContain("(losers 1)");
  });

  it("W6 day view (a timed line makes it the day view): the same", () => {
    const html = render([real, voidLine()], true);
    expect(html, "the day view is the one rendered").toMatch(/aria-pressed="true"[^>]*>\(day\)/);
    expect(links(html)).toEqual(["real"]);
    expect(html).not.toContain("(void-home)");
  });

  it("W6 a division with only a void line shows no row and no group", () => {
    const html = render([voidLine()], false);
    expect(links(html)).toEqual([]);
    expect(html).not.toContain("(losers 1)");
  });

  it("W6 the pair: an abandoned line with a seat is NOT left out", () => {
    const seated = F({ id: "seated", round_no: 5, seq_in_round: 3, status: "abandoned", home_entrant_id: "e1", away_entrant_id: "e2" });
    expect(links(render([real, seated], false)).sort()).toEqual(["real", "seated"]);
  });
});
