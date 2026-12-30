// The door of the phone pad on the organiser's match page shows the page's own score. Five games of table tennis were one unbreakable
// line there, and at 320 the page became wider than the phone (`scorepad-v3-tabletennis-match.spec.ts` measures it in a browser).
import { isValidElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { PhonePadDoor } from "../phone-pad-door";

const props = (score: string | null) => ({ sportKey: "tabletennis", score, label: "Score", onOpen: () => {}, buttonRef: null });
const door = (score: string | null) => renderToStaticMarkup(<PhonePadDoor {...props(score)} />);
/** The keys of every list in the tree. A static render does not complain about a key that is there twice. */
function lists(node: ReactNode): (string | null)[][] {
  if (Array.isArray(node)) {
    const keys = node.filter(isValidElement).map(({ key }) => key);
    return [...(keys.some((key) => key !== null) ? [keys] : []), ...node.flatMap(lists)];
  }
  return isValidElement<{ children?: ReactNode }>(node) ? lists(node.props.children) : [];
}
/** What cannot be broken over two lines, in order. */
const whole = (html: string) => [...html.matchAll(/whitespace-nowrap">([^<]*)</g)].map(([, text]) => text);

describe("the score on the phone pad's door", () => {
  it("breaks between two games, never in one; two games with the same score are both there", () => {
    const score = "3 — 2 · 4–2, 0–3, 3–0, 0–3, 3–0";
    expect(whole(door(score))).toEqual(["3 — 2", "4–2,", "0–3,", "3–0,", "0–3,", "3–0"]);
    const keys = lists(PhonePadDoor(props(score)));
    expect(keys.map((list) => list.length), "the two parts, and the runs of each").toEqual([2, 1, 5]);
    for (const list of keys) expect(new Set(list).size, `each key once: ${list.join(" ")}`).toBe(list.length);
  });

  it("tennis has a space between its sets and no comma: it breaks there, and a set keeps its tie-break", () => {
    expect(whole(door("3 — 2 · 7–6(5) 4–6 6–3 3–6 [10–7]"))).toEqual(["3 — 2", "7–6(5)", "4–6", "6–3", "3–6", "[10–7]"]);
  });

  it("a short score is one line for each part, and nothing scored is no score", () => {
    expect(whole(door("1 — 0 · 11–7 (6–3)"))).toEqual(["1 — 0", "11–7 (6–3)"]);
    expect(door(null)).not.toContain("phone-pad-score");
  });
});
