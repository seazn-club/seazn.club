// Where the focus goes when a Modal closes: back to what opened it, unless its caller names something else by then, because what opened it
// is gone (an Invite button once the invite is out). Sport: not applicable.
import { afterEach, describe, expect, it, vi } from "vitest";
import { renderIsland } from "@/components/__tests__/_hook-harness";
import { Modal } from "@/components/modal";

afterEach(() => vi.unstubAllGlobals());

describe("closing a Modal", () => {
  const closed = (ids: (string | undefined)[], onPage = ["row-1"]) => {
    const focused: string[] = [];
    const element = (name: string) => ({ focus: () => focused.push(name) });
    vi.stubGlobal("document", {
      activeElement: element("opener"),
      addEventListener: () => {},
      removeEventListener: () => {},
      getElementById: (id: string) => (onPage.includes(id) ? element(id) : null),
    });
    const props = (returnFocusId?: string) => ({ title: "T", onClose: () => {}, children: "x", returnFocusId });
    const island = renderIsland(Modal, props(ids[0]));
    for (const id of ids.slice(1)) island.rerender(props(id));
    expect(focused, "nothing moves while it is open").toEqual([]);
    island.unmount();
    return focused;
  };

  it("returns to what opened it", () => {
    expect(closed([undefined])).toEqual(["opener"]);
  });

  it("goes to what is named by the time it closes, and to the opener when that is not on the page", () => {
    expect(closed([undefined, "row-1"])).toEqual(["row-1"]);
    expect(closed(["row-1", undefined])).toEqual(["opener"]);
    expect(closed(["row-9"])).toEqual(["opener"]);
  });
});
