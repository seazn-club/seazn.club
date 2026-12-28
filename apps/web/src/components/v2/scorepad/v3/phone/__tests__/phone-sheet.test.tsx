// The end of a list on the phone's sheets. A list that is longer than the sheet can end exactly after a row, and then nothing said that it goes on: so it
// fades there. Nothing scrolls here, so this is the part between the browser's word and the style: how it looks is for a browser.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { ReactElement, ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { propsOf, renderIsland } from "@/components/__tests__/_hook-harness";
import { PhoneSheet } from "../phone-sheet";

afterEach(() => vi.unstubAllGlobals());

const open = (day = false) => {
  const watched: { tell: (inView: boolean) => void; options: IntersectionObserverInit; marks: unknown[]; over: boolean }[] = [];
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      readonly watch: (typeof watched)[number];
      constructor(tell: (entries: { isIntersecting: boolean }[]) => void, options: IntersectionObserverInit) {
        this.watch = { tell: (isIntersecting) => tell([{ isIntersecting }]), options, marks: [], over: false };
        watched.push(this.watch);
      }
      observe(mark: unknown) { this.watch.marks.push(mark); }
      disconnect() { this.watch.over = true; }
    },
  );
  vi.stubGlobal("document", { activeElement: null, addEventListener: () => {}, removeEventListener: () => {} });
  const sheet = renderIsland(PhoneSheet, { title: "Penalty", shown: "a", day, onDismiss: () => {}, children: <ul><li>Minor</li></ul> });
  const list = () => sheet.tree().find((e) => String(propsOf(e).className).includes("overflow-y-auto"))!;
  const inside = () => (propsOf(list()).children as ReactNode[]).filter(Boolean) as ReactElement[];
  /** What React does with the mark once it is on the page. */
  const box = { name: "the list" };
  const mark = { parentElement: box };
  const gone = (propsOf(inside().at(-1)!).ref as (el: unknown) => () => void)(mark);
  return { sheet, watched, box, mark, gone, goesOn: () => propsOf(list())["data-more-below"], inside };
};

describe("the end of a sheet's list", () => {
  it.each([false, true])("goes on below: from when the browser says that its end is out of view until it says that it is in view, however that came (day: %s)", (day) => {
    const { sheet, watched, box, mark, gone, goesOn, inside } = open(day);
    expect(inside().map(({ type }) => type), "the mark is at the end, after everything in the list").toEqual(["ul", "div"]);
    expect(watched.map(({ marks, options }) => [marks, options.root === (box as unknown)])).toEqual([[[mark], true]]);
    expect(goesOn(), "not before the browser has said anything").toBeUndefined();
    for (const inView of [false, true, false]) {
      watched[0]!.tell(inView);
      expect(goesOn(), `the end is in view: ${inView}`).toBe(inView ? undefined : true);
    }
    gone();
    expect(watched.map(({ over }) => over)).toEqual([true]);
    sheet.unmount();
  });

  it("is drawn by the style that goes by that, takes no tap, and has the two places: over the buttons that stay, and over the edge", () => {
    const css = readFileSync(join(import.meta.dirname, "../../../../../../app/globals.css"), "utf8");
    const [both, buttons, edge] = [...css.matchAll(/\n\[data-more-below\][^{]*\{[^}]*\}/g)].map(([rule]) => rule);
    expect(both).toMatch(/\.phone-foot[\s\S]*sheet-foot[\s\S]*::before,[\s\S]*::after[\s\S]*pointer-events: none/);
    expect(buttons).toMatch(/::before \{\s*position: absolute;\s*inset: auto 0 100%;/);
    expect(edge).toMatch(/:not\(:has\([\s\S]*::after \{\s*position: sticky;\s*bottom: 0;[\s\S]*margin-top: -32px;/);
  });
});
