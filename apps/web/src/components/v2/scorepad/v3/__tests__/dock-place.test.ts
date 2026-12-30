// Where the wide pad's question about a point is held on the screen. It comes up under the keys, below what a 900 px screen shows, and the page was
// scrolled to it: the halves moved from under the mouse, and the next click recorded a Time-out or "Game awarded". Now the page stands still. The numbers
// are pixels from the top of the screen, measured on the real pad at 1280 x 900 (scorebug 162 high, the question 160 to 213). No sport is asked here.
import { describe, expect, it } from "vitest";
import { dockHold, type Span } from "../dock-place";

const span = (top: number, height: number): Span => ({ top, bottom: top + height });
/** Under the site's own bar. */
const SCREEN = { top: 56, bottom: 900 };
/** The place it is given: its top and bottom on the screen, 12 px from its edge or from the key. */
const held = (at: Parameters<typeof dockHold>[0]) => {
  const hold = dockHold(at);
  const bottom = hold === "foot" ? at.screen.bottom - 12 : hold === "above" ? at.pressed!.top - 12 : null;
  return bottom === null ? null : { top: bottom - (at.dock.bottom - at.dock.top), bottom };
};
const apart = (a: Span, b: Span) => a.bottom <= b.top || b.bottom <= a.top;

describe("dockHold", () => {
  const dock = span(1052, 160);

  it("the halves are high on the screen: at the foot of it", () => {
    expect(held({ dock, pressed: span(100, 162), ribbon: span(274, 62), screen: SCREEN })).toEqual({ top: 728, bottom: 888 });
  });

  it("the halves are at the foot of it: right above them", () => {
    expect(held({ dock, pressed: span(738, 162), ribbon: null, screen: SCREEN })).toEqual({ top: 566, bottom: 726 });
  });

  it("the foot would hide the line with Take back: right above the halves", () => {
    expect(held({ dock, pressed: span(548, 162), ribbon: span(722, 62), screen: SCREEN })).toEqual({ top: 376, bottom: 536 });
  });

  it("no room above either: over that line, and not over the halves", () => {
    expect(held({ dock, pressed: span(200, 162), ribbon: span(740, 62), screen: SCREEN })).toEqual({ top: 728, bottom: 888 });
  });

  it("nothing was pressed (a page loaded again): at the foot", () => {
    expect(held({ dock, pressed: null, ribbon: null, screen: SCREEN })).toEqual({ top: 728, bottom: 888 });
  });

  it("it is on the screen where it comes up: it stays there", () => {
    expect(held({ dock: span(700, 160), pressed: span(100, 162), ribbon: null, screen: SCREEN })).toBeNull();
  });

  it("no place for it, as on a phone on its side", () => {
    expect(held({ dock, pressed: span(100, 162), ribbon: null, screen: { top: 56, bottom: 390 } })).toBeNull();
  });

  it("wherever the halves are, it is whole on the screen and never on them", () => {
    let checked = 0;
    for (const height of [720, 768, 900, 1024, 1080]) {
      for (const question of [160, 213]) {
        for (let top = 56; top + 162 <= height; top += 7) {
          const pressed = span(top, 162);
          const place = held({ dock: span(height + 100, question), pressed, ribbon: span(top + 174, 62), screen: { top: 56, bottom: height } });
          expect(place, `${height} ${question} ${top}`).not.toBeNull();
          expect([place!.top >= 56, place!.bottom <= height, apart(place!, pressed)], `${height} ${question} ${top}`).toEqual([true, true, true]);
          checked += 1;
        }
      }
    }
    expect(checked).toBeGreaterThan(900);
  });
});
