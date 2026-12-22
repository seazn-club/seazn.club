// The Players sheet by itself: the match detail at the top of it, when the board has one, and nothing in its place when it has none.
// What a ball or a pick does to it while it is open is in question-sheet.test.tsx, through the real pad.
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { PlayersSheet } from "../players-sheet";
import type { PhoneDetail } from "../types";

const DETAIL: PhoneDetail = {
  previous: { label: "Over 12, Third", total: "14 runs", chips: [{ text: "4", tone: "boundary" }, { text: "·", tone: "dot" }, { text: "W", tone: "wicket" }] },
  facts: [
    { label: "Partnership", value: "31 (18)", share: 7.5 },
    { label: "Last wicket", who: "Second", value: "122/6", share: 8.2 },
    { label: "Extras", value: "9", share: 4.3 },
  ],
};
const html = (detail: PhoneDetail | null) =>
  renderToStaticMarkup(
    <PlayersSheet detail={detail} groups={[{ heading: "Batting", people: [{ id: "p1", name: "First", figures: "21 (34)", mark: "on" }] }]} picks={<button>Striker: First</button>} close={<button>Close</button>} />,
  );
const count = (markup: string, needle: string) => markup.split(needle).length - 1;

describe("the match detail in the Players sheet", () => {
  it("is above the picks and the people: the over before with its balls, then the boxes, each once", () => {
    const drawn = html(DETAIL);
    const order = ["Over 12, Third", "14 runs", ">4<", ">·<", ">W<", "Partnership", "31 (18)", "Last wicket", "Second", "122/6", "Extras", ">9<", "Striker: First", "Batting", "Close"].map((text) => drawn.indexOf(text));
    expect(order, "each is drawn").not.toContain(-1);
    expect(order, "in this order, which is the order it is read out in").toEqual([...order].sort((a, b) => a - b));
    for (const role of ["phone-previous", "phone-facts"]) expect(count(drawn, `data-role="${role}"`), role).toBe(1);
  });

  it("is text: nothing in it can be tapped or takes the focus", () => {
    const drawn = html(DETAIL);
    const detail = drawn.slice(0, drawn.indexOf("Striker: First"));
    expect(count(detail, "<button"), "the picks' own button is the first in the sheet").toBe(1);
    expect(detail).not.toMatch(/tabindex|<a |role="button"/);
  });

  it("the balls and the boxes have a ground of their own, not the sheet's", () => {
    const grounds = (drawn: string) => [...drawn.matchAll(/data-role="phone-(?:ball-before|fact)" class="([^"]*)"/g)].map(([, list]) => /(?:^| )(bg-phone-[\w-]+)/.exec(list!)?.[1]);
    expect(grounds(html(DETAIL))).toEqual(["bg-phone-ground", "bg-phone-ground", "bg-phone-ink", ...Array(3).fill("bg-phone-ground")]);
  });

  it("what is not known is not there: a part alone, and no frame of the other", () => {
    const boxes = html({ previous: null, facts: DETAIL.facts.slice(1) });
    expect(boxes).not.toContain('data-role="phone-previous"');
    expect(boxes).not.toContain("Partnership");
    expect(count(boxes, 'data-role="phone-fact"')).toBe(2);
    const over = html({ previous: DETAIL.previous, facts: [] });
    expect(over).toContain("Over 12, Third");
    expect(over).not.toContain('data-role="phone-facts"');
  });

  it("with nothing to show the sheet is what it is for a sport that has no detail: it starts with the picks", () => {
    const none = html(null);
    expect(none).toMatch(/^<div data-role="phone-players"[^>]*><div class="phone-borrowed"><button>Striker: First/);
    expect(html({ previous: null, facts: [] })).toBe(none);
  });
});
