// The innings board: what it draws from its data at each step of the fit, and that a long name never widens the page.
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { fitBoard, type BoardFit } from "../fit-board";
import { InningsBoard } from "../innings-board";
import type { PhoneInningsBoard } from "../types";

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
  notice: null,
};
const FULL = fitBoard(664);
const html = (board: Partial<PhoneInningsBoard> = {}, fit: Partial<BoardFit> = {}) => renderToStaticMarkup(<InningsBoard board={{ ...BOARD, ...board }} fit={{ ...FULL, ...fit }} players={null} covered={false} />);
const count = (markup: string, needle: string) => markup.split(needle).length - 1;

describe("InningsBoard", () => {
  it("draws the side, the score, each line, the people with one of them marked, and the strip", () => {
    const drawn = html();
    for (const text of [LONG, "153/7", "12.3 overs", ...BOARD.lines, "21 (34)", "8 (11)", "2.3-18-1", "Over 13", ">W<"]) expect(drawn).toContain(text);
    expect(count(drawn, 'data-role="phone-board-line"')).toBe(2);
    expect(count(drawn, 'aria-current="true"')).toBe(1);
    expect(drawn.indexOf('aria-current="true"')).toBeLessThan(drawn.indexOf("21 (34)"));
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
