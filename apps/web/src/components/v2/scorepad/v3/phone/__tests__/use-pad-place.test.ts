// Where the phone pad stands is in the address (`?pad=start`, `?pad=open`), so Back goes a step at a time and a reload stays. The window
// below has a real history: entries with an address and a state, and a Back that answers later, as a browser's does.
//
// Sport-agnostic: an address rule, so no sport sweep. The browser itself is e2e/mobile/phone-pad-console.spec.ts.
import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { propsOf, renderIsland, walk } from "@/components/__tests__/_hook-harness";
import { padAddress, usePadPlace, type PadPlace } from "../use-pad-place";

const PAGE = "https://club.test/o/seazn/f/4";

describe("padAddress", () => {
  it("each place has its value, and the other parameters and the hash stay; the page's takes only that one out", () => {
    const at = `${PAGE}?stream=open&tab=a%26b#ledger`;
    expect(padAddress(at, "start")).toBe(`${PAGE}?stream=open&tab=a%26b&pad=start#ledger`);
    const opened = padAddress(at, "pad");
    expect(opened).toBe(`${PAGE}?stream=open&tab=a%26b&pad=open#ledger`);
    expect(padAddress(opened, "page")).toBe(at);
    expect(padAddress(`${PAGE}?pad=open`, "page")).toBe(PAGE);
  });
});

function Probe({ unsaid = "page" }: { unsaid?: PadPlace }): ReactElement {
  return createElement("div", { pad: usePadPlace(unsaid) } as object);
}

/** A browser window on `href`, reached from `before`. */
function openWindow(href: string, state: unknown = null) {
  const entries = [{ href: "https://club.test/before", state: null as unknown }, { href, state }];
  let at = 1;
  const listeners = new Set<() => void>();
  const travel = (by: number) => {
    at = Math.min(Math.max(at + by, 0), entries.length - 1);
    for (const listener of [...listeners]) listener();
  };
  const asked: number[] = [];
  vi.stubGlobal("window", {
    get location() {
      return new URL(entries[at]!.href);
    },
    history: {
      get state() {
        return entries[at]!.state;
      },
      pushState: (next: unknown, _: string, url: string) => {
        entries.splice(at + 1, Infinity, { href: url, state: next });
        at += 1;
      },
      replaceState: (next: unknown, _: string, url?: string) => void (entries[at] = { href: url ?? entries[at]!.href, state: next }),
      go: (by: number) => void asked.push(by),
    },
    addEventListener: (type: string, listener: () => void) => {
      expect(type).toBe("popstate");
      listeners.add(listener);
    },
    removeEventListener: (_: string, listener: () => void) => void listeners.delete(listener),
  });
  return {
    listeners,
    urls: () => entries.map((entry) => entry.href),
    here: () => entries[at]!.href,
    state: () => entries[at]!.state,
    /** What Next's router does to the entry on `router.refresh()`: its own state over ours. */
    routerRefresh: () => void (entries[at]!.state = { __NA: true }),
    /** The browser's own buttons. */
    back: () => travel(-1),
    forward: () => travel(1),
    /** What `history.back()` asked for, carried out now. Answers how many there were. */
    settle: () => {
      const all = asked.splice(0);
      for (const by of all) travel(by);
      return all.length;
    },
  };
}
function mount(unsaid?: PadPlace) {
  const island = renderIsland(Probe, { unsaid }, walk, { hydrate: true });
  return { rerender: () => island.rerender({ unsaid }), pad: () => propsOf(island.tree()[0]!).pad as ReturnType<typeof usePadPlace>, unmount: () => island.unmount() };
}

describe("usePadPlace", () => {
  afterEach(() => vi.unstubAllGlobals());
  const START = `${PAGE}?pad=start`;
  const PAD = `${PAGE}?pad=open`;

  it("the server draws what the page says for an address that does not", () => {
    for (const unsaid of ["page", "pad"] as const) {
      expect(renderToStaticMarkup(createElement(() => createElement("i", null, usePadPlace(unsaid).place)))).toBe(`<i>${unsaid}</i>`);
    }
  });

  it("to the start screen, then to the pad: an entry each, however often it is asked; the browser's Back and Forward take the same steps", () => {
    const win = openWindow(`${PAGE}?tab=x`);
    const page = mount();
    expect(page.pad().place).toBe("page");
    page.pad().toStart();
    page.pad().toStart();
    expect(page.pad().place).toBe("start");
    page.pad().toPad();
    page.pad().toPad();
    expect(page.pad().place).toBe("pad");
    expect(win.urls()).toEqual(["https://club.test/before", `${PAGE}?tab=x`, `${PAGE}?tab=x&pad=start`, `${PAGE}?tab=x&pad=open`]);
    win.back();
    expect(page.pad().place).toBe("start");
    win.back();
    expect(page.pad().place).toBe("page");
    expect(win.here(), "still on the page").toBe(`${PAGE}?tab=x`);
    win.forward();
    expect(page.pad().place).toBe("start");
    page.unmount();
    expect(win.listeners.size).toBe(0);
  });

  it("straight to the pad: the start screen is behind it all the same", () => {
    const win = openWindow(PAGE);
    const page = mount();
    page.pad().toPad();
    expect(win.urls()).toEqual(["https://club.test/before", PAGE, START, PAD]);
    page.unmount();
  });

  it("the pad's Back, then the start screen's: each goes back over the entry it pushed, once however often it is tapped, and also after a reload", () => {
    const win = openWindow(PAGE);
    const page = mount();
    page.pad().toPad();
    const { toStart } = page.pad();
    toStart();
    toStart();
    expect(win.settle(), "a second Back would go too far").toBe(1);
    expect([page.pad().place, win.here()]).toEqual(["start", START]);
    page.pad().toPage();
    page.pad().toPage();
    expect(win.settle()).toBe(1);
    expect([page.pad().place, win.here()]).toEqual(["page", PAGE]);

    win.forward();
    win.forward();
    page.unmount();
    const reloaded = mount();
    expect(reloaded.pad().place).toBe("pad");
    win.routerRefresh();
    reloaded.pad().toStart();
    expect(win.settle()).toBe(1);
    expect(reloaded.pad().place).toBe("start");
    reloaded.unmount();
  });

  it("from the pad to the page in one go", () => {
    const win = openWindow(PAGE);
    const page = mount();
    page.pad().toPad();
    page.pad().toPage();
    expect(win.settle()).toBe(1);
    expect([page.pad().place, win.here()]).toEqual(["page", PAGE]);
    page.unmount();
  });

  it("the page reads itself again while the pad is open, which wipes the entry's state: Back still goes back", () => {
    const win = openWindow(PAGE);
    const page = mount();
    page.pad().toPad();
    win.routerRefresh();
    page.pad().toStart();
    expect(win.settle()).toBe(1);
    expect(win.here()).toBe(START);
    page.unmount();
  });

  it("the same, and then a reload: the page's next drawing told the entry again, and kept the router's own state", () => {
    const win = openWindow(PAGE);
    const page = mount();
    page.pad().toPad();
    win.routerRefresh();
    page.rerender();
    expect(win.state()).toMatchObject({ __NA: true });
    page.unmount();
    const reloaded = mount();
    reloaded.pad().toStart();
    expect(win.settle(), "back over the entry, so no dead entry is left before it").toBe(1);
    expect(win.here()).toBe(START);
    reloaded.unmount();
  });

  it("tapped before Next's router follows the history: it is told of the address, and the page's next refresh leaves the pad open", () => {
    const win = openWindow(PAGE, { __NA: true });
    // Next's app-router.js: it follows a call that does not carry its own mark, and writes the address it has at a refresh. Until its
    // effect has run, a call goes to the browser alone.
    let routed = PAGE;
    const { history } = window;
    const plain = history.replaceState.bind(history);
    const page = mount();
    page.pad().toPad();
    history.replaceState = (state: { __NA?: boolean } | null, title: string, url?: string) => {
      if (!state?.__NA && url) routed = url;
      plain(state?.__NA || !url ? state : { ...state, __NA: true }, title, url);
    };
    page.rerender();
    expect(routed).toBe(PAD);
    plain({ __NA: true }, "", routed);
    page.rerender();
    expect(page.pad().place).toBe("pad");
    page.pad().toStart();
    expect(win.settle(), "and Back still goes back over the entry it pushed").toBe(1);
    expect(win.here()).toBe(START);
    page.unmount();
  });

  it("a pad opened by its address goes to the start screen and to the page in place: the entry before it is another page", () => {
    const win = openWindow(`${PAGE}?tab=x&pad=open`);
    const page = mount();
    expect(page.pad().place).toBe("pad");
    page.pad().toStart();
    expect([win.settle(), page.pad().place]).toEqual([0, "start"]);
    // Its way in pushes, so the next Back has an entry to go to.
    page.pad().toPad();
    expect(win.urls()).toEqual(["https://club.test/before", `${PAGE}?tab=x&pad=start`, `${PAGE}?tab=x&pad=open`]);
    page.pad().toStart();
    expect(win.settle()).toBe(1);
    page.pad().toPage();
    expect(win.settle()).toBe(0);
    expect(page.pad().place).toBe("page");
    expect(win.urls()[1]).toBe(`${PAGE}?tab=x`);
    page.unmount();
  });

  it("a scoring link stands on the pad or on the start screen with nothing in its address, and has the same two steps", () => {
    const live = openWindow(PAGE);
    let page = mount("pad");
    expect(page.pad().place).toBe("pad");
    page.pad().toStart();
    expect([live.settle(), page.pad().place, live.here()]).toEqual([0, "start", START]);
    page.unmount();

    const before = openWindow(PAGE);
    page = mount("start");
    page.pad().toPad();
    expect(before.urls(), "the start screen has its name before it is left").toEqual(["https://club.test/before", START, PAD]);
    page.pad().toStart();
    expect([before.settle(), page.pad().place, before.here()]).toEqual([1, "start", START]);
    page.unmount();
  });

  // The match has started by then, and an address without a place means the pad.
  it("a scoring link opened before the Start and loaded again: on the pad one Back is the start screen, and there it stays there", () => {
    const seen = (["pad", "start"] as const).map((at) => {
      const win = openWindow(PAGE, { __NA: true });
      let page = mount("start");
      page.pad().toPad();
      if (at === "start") {
        page.pad().toStart();
        win.settle();
      }
      page.unmount();
      page = mount("pad");
      const loaded = page.pad().place;
      if (at === "pad") page.pad().toStart();
      const last = { loaded, travelled: win.settle(), place: page.pad().place, here: win.here(), state: win.state() };
      page.unmount();
      return last;
    });
    // The router finds its own state on the entry, or it would load the page.
    const there = { place: "start", here: START, state: { __NA: true } };
    expect(seen).toEqual([{ loaded: "pad", travelled: 1, ...there }, { loaded: "start", travelled: 0, ...there }]);
  });
});
