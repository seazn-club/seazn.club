// The innings board: what it draws from its data at each step of the fit, and that a long name never widens the page.
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { fitBoard, type BoardFit } from "../fit-board";
import { InningsBoard } from "../innings-board";
import type { PhoneAction, PhoneInningsBoard } from "../types";

const LONG = "Venkataraghavan Subramaniam Ramakrishnan XI"; // 43 characters
const BOARD: PhoneInningsBoard = {
  kind: "innings",
  title: LONG,
  big: "153/7",
  bigNote: "12.3 overs",
  lines: ["Need 62 from 45 balls", "Innings 2 · RR 8.4"],
  joined: "Need 62 from 45 balls · Innings 2",
  people: [
    { id: "p1", name: LONG, figures: "21 (34)", mark: "on" },
    { id: "p2", name: "Second", figures: "8 (11)" },
    { id: "p3", name: "Third", figures: "2.3-18-1" },
  ],
  strip: { label: "Over 13", chips: [{ text: "1", tone: "run" }, { text: "W", tone: "wicket" }] },
  previous: null,
  facts: [],
  notice: null,
};
const FULL = fitBoard(844);
const html = (board: Partial<PhoneInningsBoard> = {}, fit: Partial<BoardFit> = {}, more: Partial<Parameters<typeof InningsBoard>[0]> = {}) =>
  renderToStaticMarkup(<InningsBoard board={{ ...BOARD, ...board }} fit={{ ...FULL, ...fit }} players={null} covered={false} act={() => () => {}} {...more} />);
const count = (markup: string, needle: string) => markup.split(needle).length - 1;

describe("InningsBoard", () => {
  it("draws the side, the score, each line, the people with one of them marked, and the strip", () => {
    const drawn = html();
    for (const text of [LONG, "153/7", "12.3 overs", ...BOARD.lines, "21 (34)", "8 (11)", "2.3-18-1", "Over 13", ">W<"]) expect(drawn).toContain(text);
    expect(count(drawn, 'data-role="phone-board-line"')).toBe(2);
    expect(count(drawn, 'aria-current="true"')).toBe(1);
    expect(drawn.indexOf('aria-current="true"')).toBeLessThan(drawn.indexOf("21 (34)"));
  });

  it("the strip with its label is one box of 60, whatever the notice beside it: a second line takes its room from the balls", () => {
    const box = (drawn: string) => /<div class="([^"]*)"><div class="[^"]*"><span[^>]*>Over 13/.exec(drawn)?.[1];
    expect(box(html())).toMatch(/(?:^| )h-\[60px\](?= |$)/);
    for (const notice of ["Free hit", "No bowler is eligible to open the next over."]) expect(box(html({ notice })), notice).toBe(box(html()));
  });

  it("a strip without its label keeps every ball, and a notice beside them", () => {
    const drawn = html({ notice: "Free hit" }, { strip: "row" });
    expect(count(drawn, 'data-role="phone-ball"')).toBe(BOARD.strip!.chips.length);
    expect(drawn).toContain("Free hit");
    expect(drawn).not.toContain("Over 13");
  });

  it("joins the lines and drops the strip when the fit says so; a notice stays", () => {
    const drawn = html({ notice: "Free hit" }, { linesJoined: true, strip: "off" });
    expect(count(drawn, 'data-role="phone-board-line"')).toBe(1);
    expect(drawn).toContain(">Need 62 from 45 balls · Innings 2<");
    const alone = html({ lines: ["Innings 1 · RR 8.4"], joined: undefined }, { linesJoined: true });
    expect(alone, "one line has nothing to join, and is drawn whole").toContain(">Innings 1 · RR 8.4<");
    expect(drawn).not.toContain("Over 13");
    expect(drawn).toContain("Free hit");
  });

  it("an over too long for one row keeps its last six balls, and says there were more", () => {
    const chips = Array.from({ length: 9 }, (_, i) => ({ text: `b${i + 1}`, tone: "extra" as const }));
    const drawn = html({ strip: { label: "Over 1", chips } });
    expect(count(drawn, 'data-role="phone-ball"')).toBe(6);
    expect(drawn).not.toContain(">b3<");
    for (const n of [4, 9]) expect(drawn).toContain(`>b${n}<`);
    expect(drawn).toContain("…");
    expect(html(), "a short over is whole").not.toContain("…");
  });
});

describe("the match detail", () => {
  const DETAIL: Partial<PhoneInningsBoard> = {
    previous: { label: `Over 12, ${LONG}`, total: "14 runs", chips: [{ text: "4", tone: "boundary" }, { text: "2", tone: "run" }] },
    facts: [
      { label: "Partnership", value: "31 (18)", share: 7 },
      { label: "Last wicket", who: LONG, value: "122/6", share: 8 },
      { label: "Extras", value: "9", share: 4 },
    ],
  };

  it("under this over: the over before with what it cost, then the boxes", () => {
    const drawn = html(DETAIL);
    const order = ["Over 13", "Over 12", "14 runs", ">4<", ">2<", "Partnership", "31 (18)", "Last wicket", "122/6", "Extras", ">9<"].map((text) => drawn.indexOf(text));
    expect(order, "each is drawn").not.toContain(-1);
    expect(order, "in this order").toEqual([...order].sort((a, b) => a - b));
    expect(count(drawn, 'data-role="phone-ball"'), "this over's balls").toBe(2);
    expect(count(drawn, 'data-role="phone-ball-before"'), "the over before's").toBe(2);
    expect(count(drawn, 'data-role="phone-fact"')).toBe(3);
  });

  it("each part goes when the fit has no room for it, the one without the other", () => {
    const noBoxes = html(DETAIL, { facts: false });
    expect(noBoxes).toContain("Over 12");
    expect(noBoxes).not.toContain("Partnership");
    const neither = html(DETAIL, { facts: false, previous: false });
    expect(neither).not.toContain("Over 12");
    expect(neither, "this over stays").toContain("Over 13");
  });

  it("before the first ball of an over the place of its balls is kept, so the over before does not move", () => {
    const place = (drawn: string) => /<div class="([^"]*)"[^>]*>(?=<span data-role="phone-ball"|<\/div><\/div><div data-role="phone-previous")/.exec(drawn)?.[1];
    expect(place(html(DETAIL))).toMatch(/\bh-10\b/);
    expect(place(html({ ...DETAIL, strip: { label: "Over 13", chips: [] } }))).toBe(place(html(DETAIL)));
  });

  it("with no detail there is no empty frame of one", () => {
    const drawn = html();
    for (const role of ["phone-previous", "phone-facts", "phone-fact"]) expect(drawn).not.toContain(`data-role="${role}"`);
  });
});

describe("a button beside somebody", () => {
  const CHANGE: PhoneAction = { label: "Change", name: "Change bowler, Third", open: { event: "some.event" } };
  const people = BOARD.people.map((person, index) => (index === 2 ? { ...person, quiet: true as const, action: CHANGE } : person));
  const button = (drawn: string) => /<button[^>]*data-role="phone-person-action"[^>]*>/.exec(drawn)?.[0];

  it("is in his row, after his name and before his figures, and is not inside the button over the board", () => {
    const drawn = html({ people }, {}, { players: { label: "Players", open: () => {} } });
    expect(button(drawn)).toContain('aria-label="Change bowler, Third"');
    expect(drawn).toMatch(/>Third<\/span><button[^>]*phone-person-action[^>]*>.*?Change<\/span><\/button><span[^>]*>2\.3-18-1</);
    const over = [...drawn.matchAll(/<button[^>]*data-role="phone-open-players"[^>]*>(.*?)<\/button>/g)];
    expect(over).toHaveLength(2);
    for (const [, inside] of over) expect(inside, "the Players button holds nothing").toBe("");
  });

  it("is not there without room, or when the pad cannot do it now; under a sheet it cannot be tapped", () => {
    expect(button(html({ people }, { action: false }))).toBeUndefined();
    expect(button(html({ people }, {}, { act: () => null }))).toBeUndefined();
    expect(button(html({ people }))).not.toContain("disabled");
    expect(button(html({ people }, {}, { covered: true }))).toContain('disabled=""');
  });

  it("his row and the list are as tall without the button as with it, so nothing under them moves", () => {
    const sizes = (drawn: string) => [/<ul class="[^"]*"/.exec(drawn)![0], ...[...drawn.matchAll(/<li[^>]*class="([^"]*)"/g)].map(([, list]) => list!)];
    const without = BOARD.people.map((person, index) => (index === 2 ? { ...person, quiet: true as const } : person));
    expect(sizes(html({ people }))).toHaveLength(4);
    expect(sizes(html({ people: without }))).toEqual(sizes(html({ people })));
  });

  it("between overs the list has the two batters only, and is as tall as with the bowler in it, so the strip stays", () => {
    const px = (list: string, name: "h" | "min-h") => {
      const [, exact, step] = new RegExp(`(?:^|\\s)${name}-(?:\\[(\\d+)px\\]|(\\d+))(?=\\s|$)`).exec(list) ?? [];
      return exact !== undefined ? Number(exact) : Number(step) * 4;
    };
    const tall = (drawn: string) => {
      const rows = [...drawn.matchAll(/<li[^>]*class="([^"]*)"/g)].map(([, list]) => px(list!, "h"));
      return { rows, list: Math.max(px(/<ul class="([^"]*)"/.exec(drawn)![1]!, "min-h"), rows.reduce((sum, row) => sum + row, 0)) };
    };
    // Two rows of 25, and one of 36 for the button, whether the bowler is there or not.
    expect(tall(html({ people }))).toEqual({ rows: [25, 25, 36], list: 86 });
    expect(tall(html({ people: people.slice(0, 2) }))).toEqual({ rows: [25, 25], list: 86 });
  });
});
