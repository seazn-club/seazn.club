// The open pad lives in the address (`?pad=open`), so Back closes it and a reload comes back to it. The window below has a real
// history: entries with an address and a state, and a Back that answers later, as a browser's does.
//
// Sport-agnostic: an address rule, so no sport sweep. The browser itself is e2e/mobile/phone-pad-console.spec.ts.
import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { propsOf, renderIsland, walk } from "@/components/__tests__/_hook-harness";
import { padAddress, usePadOpen } from "../use-pad-open";

const PAGE = "https://club.test/o/seazn/f/4";

describe("padAddress", () => {
  it("opening adds pad=open and keeps the other parameters and the hash; closing takes only that one out", () => {
    const at = `${PAGE}?stream=open&tab=a%26b#ledger`;
    const opened = padAddress(at, true);
    expect(opened).toBe(`${PAGE}?stream=open&tab=a%26b&pad=open#ledger`);
    expect(padAddress(opened, false)).toBe(at);
    expect(padAddress(`${PAGE}?pad=open`, false)).toBe(PAGE);
  });
});

function Probe(): ReactElement {
  return createElement("div", { pad: usePadOpen() } as object);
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
      back: () => void asked.push(-1),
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
function mount() {
  const island = renderIsland(Probe, {}, walk, { hydrate: true });
  return { rerender: () => island.rerender({}), pad: () => propsOf(island.tree()[0]!).pad as ReturnType<typeof usePadOpen>, unmount: () => island.unmount() };
}

describe("usePadOpen", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("is closed on the server, whatever the address says", () => {
    expect(renderToStaticMarkup(createElement(() => createElement("i", null, String(usePadOpen().open))))).toBe("<i>false</i>");
  });

  it("opening twice pushes one entry; the browser's Back closes, Forward opens again", () => {
    const win = openWindow(`${PAGE}?tab=x`);
    const page = mount();
    expect(page.pad().open).toBe(false);
    page.pad().openPad();
    page.pad().openPad();
    expect(page.pad().open).toBe(true);
    expect(win.urls()).toEqual(["https://club.test/before", `${PAGE}?tab=x`, `${PAGE}?tab=x&pad=open`]);
    win.back();
    expect(page.pad().open).toBe(false);
    expect(win.here(), "still on the page").toBe(`${PAGE}?tab=x`);
    win.forward();
    expect(page.pad().open).toBe(true);
    page.unmount();
    expect(win.listeners.size).toBe(0);
  });

  it("closing goes back over the entry it pushed, once however often it is tapped, and also after a reload", () => {
    const win = openWindow(PAGE);
    const page = mount();
    page.pad().openPad();
    const { closePad } = page.pad();
    closePad();
    closePad();
    expect(win.settle(), "a second Back would leave the page").toBe(1);
    expect(page.pad().open).toBe(false);
    expect(win.here()).toBe(PAGE);

    win.forward();
    page.unmount();
    const reloaded = mount();
    expect(reloaded.pad().open).toBe(true);
    win.routerRefresh();
    reloaded.pad().closePad();
    expect(win.settle()).toBe(1);
    expect(reloaded.pad().open).toBe(false);
    reloaded.unmount();
  });

  it("the page reads itself again while the pad is open, which wipes the entry's state: closing still goes back", () => {
    const win = openWindow(PAGE);
    const page = mount();
    page.pad().openPad();
    win.routerRefresh();
    page.pad().closePad();
    expect(win.settle()).toBe(1);
    expect(win.here()).toBe(PAGE);
    page.unmount();
  });

  it("the same, and then a reload: the page's next drawing told the entry again, and kept the router's own state", () => {
    const win = openWindow(PAGE);
    const page = mount();
    page.pad().openPad();
    win.routerRefresh();
    page.rerender();
    expect(win.state()).toMatchObject({ __NA: true });
    page.unmount();
    const reloaded = mount();
    reloaded.pad().closePad();
    expect(win.settle(), "back over the entry, so no dead entry is left before it").toBe(1);
    expect(win.here()).toBe(PAGE);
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
    page.pad().openPad();
    history.replaceState = (state: { __NA?: boolean } | null, title: string, url?: string) => {
      if (!state?.__NA && url) routed = url;
      plain(state?.__NA || !url ? state : { ...state, __NA: true }, title, url);
    };
    page.rerender();
    expect(routed).toBe(`${PAGE}?pad=open`);
    plain({ __NA: true }, "", routed);
    page.rerender();
    expect(page.pad().open).toBe(true);
    page.pad().closePad();
    expect(win.settle(), "and closing still goes back over the entry it pushed").toBe(1);
    expect(win.here()).toBe(PAGE);
    page.unmount();
  });

  it("a pad opened by its address closes in place: the entry before it is another page", () => {
    const win = openWindow(`${PAGE}?tab=x&pad=open`);
    const page = mount();
    expect(page.pad().open).toBe(true);
    page.pad().closePad();
    expect(win.settle()).toBe(0);
    expect(page.pad().open).toBe(false);
    expect(win.urls()).toEqual(["https://club.test/before", `${PAGE}?tab=x`]);
    page.unmount();
  });
});
