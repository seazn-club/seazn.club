// /me's tab strip as a client island: a tap opens the tab in place and writes its address, Back reopens the one before it, and
// `/me#quick-matches` - a fragment, which never reaches the server - opens Matches and scrolls to the section even for an
// account whose own first tab is Officiating.
//
// Driven through the shared hook harness (no DOM here). The browser it reads is a small double of the four things it touches:
// the address, the history, the hashchange/popstate listeners and `getElementById`. `useSearchParams` answers from that same
// address, which is what Next's own hook does after a `pushState` (Next guide, "Native History API").
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactElement } from "react";
import { propsOf, renderIsland } from "@/components/__tests__/_hook-harness";

const browser = vi.hoisted(() => ({ url: new URL("https://seazn.test/me") }));
vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(browser.url.search),
}));

import { navTargetOf } from "@/components/nav-progress";
import { MeTabs } from "../me-tabs";
import type { MeTab } from "../me-tabs-model";

const listeners = new Map<string, Set<() => void>>();
const history: string[] = [];
const scrolledTo: string[] = [];

/** The address as the browser would hold it after a navigation or a Back. */
function goTo(href: string) {
  browser.url = new URL(href, browser.url);
}

beforeEach(() => {
  listeners.clear();
  history.length = 0;
  scrolledTo.length = 0;
  goTo("https://seazn.test/me");
  vi.stubGlobal("window", {
    get location() {
      return browser.url;
    },
    history: {
      pushState: (_state: unknown, _title: string, href: string) => {
        history.push(browser.url.href);
        goTo(href);
      },
    },
    addEventListener: (type: string, fn: () => void) => void (listeners.get(type) ?? listeners.set(type, new Set()).get(type)!).add(fn),
    removeEventListener: (type: string, fn: () => void) => void listeners.get(type)?.delete(fn),
  });
  vi.stubGlobal("document", {
    getElementById: (id: string) => ({ scrollIntoView: () => void scrolledTo.push(id) }),
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
});

const TABS: { key: MeTab; label: string; panel: string }[] = [
  { key: "matches", label: "Matches", panel: "matches panel" },
  { key: "stats", label: "Stats", panel: "stats panel" },
  { key: "teams", label: "Teams", panel: "teams panel" },
  { key: "settings", label: "Settings", panel: "settings panel" },
  { key: "officiating", label: "Officiating", panel: "officiating panel" },
];

function mount(fallback: MeTab, tabs = TABS) {
  const props = { label: "Player home", tabs, fallback };
  const island = renderIsland(MeTabs, props, undefined, { hydrate: true });
  const els = () => island.tree();
  return {
    island,
    /** What Next does after a history write: the hook's owner renders again. */
    settle: () => island.rerender(props),
    links: () => els().filter((e) => typeof propsOf(e).href === "string"),
    link: (key: MeTab) => els().find((e) => propsOf(e)["data-testid"] === `me-tab-${key}`) as ReactElement,
    current: () => els().filter((e) => propsOf(e)["aria-current"] === "page").map((e) => propsOf(e)["data-testid"]),
    open: () =>
      els()
        .filter((e) => String(propsOf(e).id ?? "").startsWith("me-panel-") && propsOf(e).hidden !== true)
        .map((e) => propsOf(e).id),
  };
}
const click = (el: ReactElement, over: Record<string, unknown> = {}) => {
  const event = { button: 0, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false, preventDefault: vi.fn(), ...over };
  (propsOf(el).onClick as (e: unknown) => void)(event);
  return event;
};

describe("/me tabs: tapping", () => {
  it("no tab starts the top loading bar, the open one included: nothing on the way would end it", () => {
    const me = mount("matches");
    const starts = me.links().map((e) => {
      const p = propsOf(e);
      return navTargetOf({ href: String(p.href), navBar: p["data-nav-bar"] as string | undefined }, "https://seazn.test/me");
    });
    expect(starts).toEqual([null, null, null, null, null]);
  });

  it("each tab is a link to its own address, and exactly one is current with its panel the only one showing", () => {
    const me = mount("matches");
    expect(me.links().map((e) => propsOf(e).href)).toEqual([
      "/me?tab=matches",
      "/me?tab=stats",
      "/me?tab=teams",
      "/me?tab=settings",
      "/me?tab=officiating",
    ]);
    expect(me.current()).toEqual(["me-tab-matches"]);
    expect(me.open()).toEqual(["me-panel-matches"]);
  });

  it("a tap opens the tab in place and adds one history entry; a second tap on it adds none; Back reopens the one before", () => {
    const me = mount("matches");
    const event = click(me.link("stats"));
    me.settle();
    expect(event.preventDefault, "no page load").toHaveBeenCalledTimes(1);
    expect(browser.url.search).toBe("?tab=stats");
    expect(me.current()).toEqual(["me-tab-stats"]);
    expect(me.open()).toEqual(["me-panel-stats"]);
    expect(history).toHaveLength(1);

    click(me.link("stats"));
    me.settle();
    expect(history, "the tab already open").toHaveLength(1);

    goTo(history[0]!); // Back
    me.settle();
    expect(me.open()).toEqual(["me-panel-matches"]);
  });

  it("a click meant for a new tab or window is left to the browser", () => {
    const me = mount("matches");
    let checked = 0;
    for (const over of [{ metaKey: true }, { ctrlKey: true }, { shiftKey: true }, { altKey: true }, { button: 1 }]) {
      const event = click(me.link("stats"), over);
      expect(event.preventDefault, JSON.stringify(over)).not.toHaveBeenCalled();
      checked++;
    }
    expect(checked).toBe(5);
    expect(history).toHaveLength(0);
  });
});

describe("/me tabs: the page read again", () => {
  const ladders = (count: number) => [
    ...TABS.slice(0, 1),
    { key: "ladders" as const, label: "Ladders", panel: "ladders panel", badge: { count, label: `${count} waiting` } },
    ...TABS.slice(1),
  ];

  it("the tab that opened because something waited stays open once it is answered, and its count goes", () => {
    const me = mount("ladders", ladders(1));
    const counts = () => me.island.tree().filter((e) => propsOf(e)["data-testid"] === "me-tab-ladders-count").length;
    expect(me.open()).toEqual(["me-panel-ladders"]);
    expect(counts()).toBe(1);
    // Answered: the page is read again, and with nothing waiting an account's first tab is Matches.
    me.island.rerender({ label: "Player home", tabs: ladders(0), fallback: "matches" });
    expect(me.open()).toEqual(["me-panel-ladders"]);
    expect(counts()).toBe(0);
  });

  it("a tab the account has no more gives way to its first one", () => {
    const me = mount("ladders", ladders(1));
    me.island.rerender({ label: "Player home", tabs: TABS, fallback: "matches" });
    expect(me.open()).toEqual(["me-panel-matches"]);
  });
});

describe("/me#quick-matches", () => {
  it("opens Matches and scrolls to the section for an account whose own first tab is Officiating", () => {
    goTo("/me#quick-matches");
    const me = mount("officiating");
    expect(me.current()).toEqual(["me-tab-matches"]);
    expect(me.open()).toEqual(["me-panel-matches"]);
    expect(scrolledTo).toEqual(["quick-matches"]);
  });

  it("where Matches opens anyway, the browser's own jump is left alone", () => {
    goTo("/me#quick-matches");
    const me = mount("matches");
    expect(me.open()).toEqual(["me-panel-matches"]);
    expect(scrolledTo).toEqual([]);
  });

  it("a tab tapped afterwards stays open, and Back returns to the section", () => {
    goTo("/me#quick-matches");
    const me = mount("officiating");
    click(me.link("officiating"));
    me.settle();
    expect(me.open()).toEqual(["me-panel-officiating"]);
    goTo(history[0]!); // Back
    me.settle();
    expect(me.open()).toEqual(["me-panel-matches"]);
    expect(scrolledTo).toEqual(["quick-matches", "quick-matches"]);
  });

  it("no fragment: the account's own first tab, and nothing scrolls", () => {
    const me = mount("officiating");
    expect(me.open()).toEqual(["me-panel-officiating"]);
    expect(scrolledTo).toEqual([]);
  });
});
