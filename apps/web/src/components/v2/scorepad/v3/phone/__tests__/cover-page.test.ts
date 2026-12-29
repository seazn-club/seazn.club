// What a keyboard and a screen reader can reach while the phone pad is up. This environment has no DOM, so the tree below has only
// what `coverPage` uses. The browser's side of it (Tab, the crash, the page after closing) is e2e/mobile/phone-pad-console.spec.ts.
import type { ReactElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { propsOf } from "@/components/__tests__/_hook-harness";
import { coverPage, OVER_PAD, sheetTabTarget } from "../cover-page";
import { OverPad } from "../over-pad";

class Node {
  readonly nodeType = 1;
  parentElement: Node | null = null;
  readonly attributes = new Set<string>();
  readonly children: Node[] = [];
  constructor(readonly name: string, children: Node[] = [], ...attributes: string[]) {
    for (const child of children) this.append(child);
    for (const attribute of attributes) this.attributes.add(attribute);
  }
  append(child: Node) {
    child.parentElement = this;
    this.children.push(child);
  }
  hasAttribute = (name: string) => this.attributes.has(name);
  setAttribute = (name: string) => void this.attributes.add(name);
  removeAttribute = (name: string) => void this.attributes.delete(name);
  /** Every element somebody can no longer reach, by name. */
  inert(): string[] {
    return this.hasAttribute("inert") ? [this.name] : this.children.flatMap((child) => child.inert());
  }
}

describe("coverPage", () => {
  afterEach(() => vi.unstubAllGlobals());

  function page() {
    const frame = new Node("frame", [new Node("keys")]);
    const main = new Node("main", [new Node("notice", [], OVER_PAD), new Node("panels"), new Node("section", [new Node("door"), new Node("pad", [frame])])]);
    const body = new Node("body", [new Node("header"), new Node("closed already", [], "inert"), main, new Node("footer")]);
    const watched = new Map<Node, true>();
    let tell: (records: { addedNodes: Node[] }[]) => void = () => {};
    vi.stubGlobal("document", { body });
    vi.stubGlobal(
      "MutationObserver",
      class {
        constructor(callback: typeof tell) {
          tell = callback;
        }
        observe = (at: Node) => void watched.set(at, true);
        disconnect = () => watched.clear();
      },
    );
    return {
      body,
      frame: frame as unknown as Element,
      /** The page draws something new while the pad is up. */
      draw: (at: string, node: Node) => {
        const find = (from: Node): Node | undefined => (from.name === at ? from : from.children.map(find).find(Boolean));
        const parent = find(body)!;
        parent.append(node);
        if (watched.has(parent)) tell([{ addedNodes: [node] }]);
      },
    };
  }

  it("everything but the frame is out of reach, the notice over it stays in reach, and all of it comes back", () => {
    const { body, frame } = page();
    const uncover = coverPage(frame);
    expect(body.inert()).toEqual(["header", "closed already", "panels", "door", "footer"]);
    uncover();
    expect(body.inert(), "what was inert before is not ours to give back").toEqual(["closed already"]);
  });

  it("a dialog of the page that was open before the pad stays in reach: the phone was turned on its side and back", () => {
    const { body, frame } = page();
    const over = OverPad({ up: true, dialog: "confirm", onOutside: () => {}, children: "a dialog" }) as unknown as { children: ReactElement };
    body.append(new Node("dialog", [], ...Object.keys(propsOf(over.children))));
    coverPage(frame);
    expect(body.inert()).toEqual(["header", "closed already", "panels", "door", "footer"]);
  });

  it("what the page draws meanwhile is covered too; a dialog the pad itself opens at the end of the body is not", () => {
    const { body, frame, draw } = page();
    const uncover = coverPage(frame);
    draw("main", new Node("gate"));
    draw("main", new Node("late notice", [], OVER_PAD));
    draw("body", new Node("dialog"));
    expect(body.inert()).toEqual(["header", "closed already", "panels", "door", "gate", "footer"]);
    uncover();
    expect(body.inert()).toEqual(["closed already"]);
    draw("main", new Node("after"));
    expect(body.inert()).toEqual(["closed already"]);
  });
});

describe("sheetTabTarget", () => {
  const sheet = ["one", "two", "three"];
  it("without a notice Tab goes round the sheet, and between its ends the browser's own order holds", () => {
    expect(sheetTabTarget([], sheet, null, false)).toBe("one");
    expect(sheetTabTarget([], sheet, null, true)).toBe("three");
    expect(sheetTabTarget([], sheet, "three", false)).toBe("one");
    expect(sheetTabTarget([], sheet, "one", true)).toBe("three");
    expect(sheetTabTarget([], sheet, "one", false)).toBeNull();
    expect(sheetTabTarget([], [], null, false)).toBeNull();
  });

  // An armed row's keys have the focus as a group, which is not a stop: the next Tab is Cancel, and not the top of the sheet.
  it("from something in the sheet that is not a stop the browser goes on, in both directions; from the sheet itself Tab goes to its first", () => {
    for (const over of [[], ["dismiss"]]) for (const back of [false, true]) {
      expect(sheetTabTarget(over, sheet, "a group", back, true)).toBeNull();
      expect(sheetTabTarget(over, sheet, "the sheet", back, false)).toBe(back ? "three" : (over[0] ?? "one"));
    }
  });

  it("a notice over the pad is one more stop on the way round, in both directions", () => {
    expect(sheetTabTarget(["dismiss"], sheet, null, false)).toBe("dismiss");
    expect(sheetTabTarget(["dismiss"], sheet, "dismiss", false)).toBe("one");
    expect(sheetTabTarget(["dismiss"], sheet, "three", false)).toBe("dismiss");
    expect(sheetTabTarget(["dismiss"], sheet, "one", true)).toBe("dismiss");
    expect(sheetTabTarget(["dismiss"], sheet, "dismiss", true)).toBe("three");
    expect(sheetTabTarget(["dismiss"], sheet, "two", false)).toBeNull();
  });
});
