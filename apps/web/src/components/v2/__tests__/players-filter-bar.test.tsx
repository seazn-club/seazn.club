// The Players search box against a slow server: typing waits for a pause, is one history entry, and is never overwritten by the answer
// to what was typed before. Driven through the hook harness (no DOM here); e2e/directory-players-list.spec.ts drives the real page.
import type { FormEvent } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { propsOf, renderIsland } from "@/components/__tests__/_hook-harness";

const router = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));

import { PlayersFilterBar } from "@/components/v2/players-filter-bar";
import type { PlayersQuery } from "@/lib/players-list";

const BASE = "/o/riverside/directory?tab=players";
const PAUSE = 1_000; // longer than the bar waits
const query = (over: Partial<PlayersQuery> = {}): PlayersQuery => ({ q: "", club: "", added: false, page: 1, per: 25, ...over });

const ORIGIN = "https://seazn.test";
let heard: Record<string, ((event: unknown) => void) | undefined> = {};
const goBack = () => heard.popstate!({});
/** A click on a link anywhere on the page, not only in the bar. */
const clickLink = (href: string, attrs: Record<string, string> = {}, event: Record<string, unknown> = {}) =>
  heard.click?.({
    button: 0,
    defaultPrevented: false,
    target: { closest: () => ({ href: ORIGIN + href, getAttribute: (name: string) => attrs[name] ?? null }) },
    ...event,
  });
/** The address bar, moved by the test the way the router would once a page arrives. */
function at(href: string) {
  const { origin, pathname, search } = new URL(href, ORIGIN);
  vi.stubGlobal("window", {
    location: { origin, pathname, search, href: ORIGIN + href },
    addEventListener: (type: string, listener: (event: unknown) => void) => {
      heard[type] = listener;
    },
    removeEventListener: () => {},
  });
}

function mount(first = query()) {
  const props = (q: PlayersQuery) => ({ orgSlug: "riverside", query: q, total: 300, clubs: [{ id: "c-1", name: "Northgate" }] });
  const island = renderIsland(PlayersFilterBar, props(first));
  const find = (test: (p: Record<string, unknown>) => boolean) => propsOf(island.tree().find((el) => test(propsOf(el)))!);
  return {
    box: () => find((p) => p.type === "search").value,
    type: (value: string) => (find((p) => p.type === "search").onChange as (e: unknown) => void)({ target: { value } }),
    club: () => find((p) => p["data-testid"] === "players-club").value,
    pickClub: (value: string) => (find((p) => p["data-testid"] === "players-club").onChange as (e: unknown) => void)({ target: { value } }),
    submit: () => (find((p) => p.role === "search").onSubmit as (e: FormEvent) => void)({ preventDefault: () => {} } as FormEvent),
    answer: (q: PlayersQuery) => island.rerender(props(q)),
  };
}
const went = () => [router.push.mock.calls.map((c) => c[0]), router.replace.mock.calls.map((c) => c[0])];

beforeEach(() => {
  vi.useFakeTimers();
  router.push.mockReset();
  router.replace.mockReset();
  router.back.mockReset();
  heard = {};
  at(BASE);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("PlayersFilterBar", () => {
  it("asks once for a burst of typing, then replaces that entry while the typing goes on", () => {
    const bar = mount(query({ page: 3 }));
    for (const text of ["o", "ok", "oka"]) bar.type(text);
    expect(went()).toEqual([[], []]);
    vi.advanceTimersByTime(PAUSE);
    expect(went(), "one new entry, back on page 1").toEqual([[`${BASE}&q=oka`], []]);

    at(`${BASE}&q=oka`);
    bar.answer(query({ q: "oka" }));
    bar.type("okaf");
    vi.advanceTimersByTime(PAUSE);
    expect(went()).toEqual([[`${BASE}&q=oka`], [`${BASE}&q=okaf`]]);
  });

  it("keeps what was typed while an earlier answer was on its way", () => {
    const bar = mount();
    bar.type("ok");
    vi.advanceTimersByTime(PAUSE);
    bar.type("okafor");
    bar.answer(query({ q: "ok" }));
    expect(bar.box()).toBe("okafor");
    vi.advanceTimersByTime(PAUSE);
    expect(router.push.mock.calls.length + router.replace.mock.calls.length, "and still searches for it").toBe(2);
  });

  it("keeps what was typed AND asked for, when the answer to the words before it lands late", () => {
    const bar = mount();
    bar.type("ok");
    vi.advanceTimersByTime(PAUSE);
    bar.type("okafor");
    vi.advanceTimersByTime(PAUSE);
    expect(went()[0], "premise: both are out, nothing is waiting to be sent").toEqual([`${BASE}&q=ok`, `${BASE}&q=okafor`]);
    bar.answer(query({ q: "ok" }));
    expect(bar.box()).toBe("okafor");
    bar.answer(query({ q: "okafor" }));
    expect(bar.box()).toBe("okafor");
  });

  it("a link clicked inside the pause wins: the search never goes out over it", () => {
    const links = [
      `${BASE}&page=2`, // the pager
      `${BASE}&per=50`, // a page size
      BASE, // the Players tab, and the current page number
      "/o/riverside/directory?tab=clubs",
      "/o/riverside/streaming",
      "/",
    ];
    for (const href of links) {
      const bar = mount();
      bar.type("ada");
      clickLink(href);
      expect(bar.box(), `${href}: the box says what the list is`).toBe("");
      vi.advanceTimersByTime(PAUSE);
      expect(went(), href).toEqual([[], []]);
    }
    expect(links).toHaveLength(6);
  });

  it("a click that does not take this window anywhere leaves the search alone", () => {
    const clicks: [Record<string, string>, Record<string, unknown>][] = [
      [{}, { metaKey: true }],
      [{ target: "_blank" }, {}],
      [{ "data-nav-bar": "off" }, {}], // the pager's arrow at its end
      [{}, { target: { closest: () => null } }], // not a link
    ];
    for (const [attrs, event] of clicks) {
      router.push.mockReset();
      const bar = mount();
      bar.type("ada");
      clickLink(`${BASE}&page=2`, attrs, event);
      expect(bar.box()).toBe("ada");
      vi.advanceTimersByTime(PAUSE);
      expect(went()[0]).toEqual([`${BASE}&q=ada`]);
    }
    expect(clicks).toHaveLength(4);
  });

  it("a search overtaken by a link to the list already on screen: box and list agree, and it can be sent again", () => {
    const bar = mount();
    bar.type("ada");
    vi.advanceTimersByTime(PAUSE);
    clickLink(BASE);
    expect(bar.box(), "at once, not when the answer lands").toBe("");
    bar.answer(query());
    expect(bar.box()).toBe("");
    bar.type("ada");
    vi.advanceTimersByTime(PAUSE);
    expect(went()).toEqual([[`${BASE}&q=ada`, `${BASE}&q=ada`], []]);
  });

  it("the same, when what overtook it was not a link", () => {
    const bar = mount();
    bar.type("ada");
    vi.advanceTimersByTime(PAUSE);
    bar.answer(query());
    expect(bar.box()).toBe("");
    bar.type("ada");
    bar.submit();
    expect(went()).toEqual([[`${BASE}&q=ada`, `${BASE}&q=ada`], []]);
  });

  it("a search typed and then cleared leaves nothing behind for Back to stop at", () => {
    // The address behind: written out in full, or the bare one the navigation's Directory link has.
    const behind = [BASE, "/o/riverside/directory"];
    for (const start of behind) {
      router.push.mockReset();
      router.back.mockReset();
      at(start);
      const bar = mount();
      bar.type("ada");
      vi.advanceTimersByTime(PAUSE);
      at(`${BASE}&q=ada`);
      bar.answer(query({ q: "ada" }));
      bar.type("");
      vi.advanceTimersByTime(PAUSE);
      expect(router.back, start).toHaveBeenCalledTimes(1);
      goBack(); // the event our own step back raises
      expect(bar.box(), "does not bring the cleared words back").toBe("");
      at(start);
      bar.answer(query());
      expect(bar.box()).toBe("");
      bar.type("bob");
      vi.advanceTimersByTime(PAUSE);
      expect(went()).toEqual([[`${BASE}&q=ada`, `${BASE}&q=bob`], []]);
    }
    expect(behind).toHaveLength(2);
  });

  it("a search typed from page 3 and cleared goes to page 1, and Back still has page 3 to go to", () => {
    at(`${BASE}&page=3`);
    const bar = mount(query({ page: 3 }));
    bar.type("ada");
    vi.advanceTimersByTime(PAUSE);
    at(`${BASE}&q=ada`);
    bar.answer(query({ q: "ada" }));
    bar.type("");
    vi.advanceTimersByTime(PAUSE);
    expect(router.back).not.toHaveBeenCalled();
    expect(went()).toEqual([[`${BASE}&q=ada`], [BASE]]);
  });

  it("one search stays one entry while two answers are on their way", () => {
    const bar = mount();
    bar.type("ok");
    vi.advanceTimersByTime(PAUSE);
    at(`${BASE}&q=ok`);
    bar.answer(query({ q: "ok" }));
    for (const text of ["oka", "okaf"]) {
      bar.type(text);
      vi.advanceTimersByTime(PAUSE);
    }
    expect(went()).toEqual([[`${BASE}&q=ok`], [`${BASE}&q=oka`, `${BASE}&q=okaf`]]);
  });

  it("a club picked while a new page size is on its way keeps the new size", () => {
    const bar = mount();
    clickLink(`${BASE}&per=50`);
    bar.pickClub("c-1");
    expect(went()).toEqual([[`${BASE}&club=c-1&per=50`], []]);
  });

  it("keeps the words typed in the moment before somebody else's answer lands", () => {
    const bar = mount(query({ q: "okafor", club: "c-1" }));
    bar.type("bob");
    bar.answer(query()); // a Clear link taken just before
    expect(bar.box()).toBe("bob");
    vi.advanceTimersByTime(PAUSE);
    expect(went()).toEqual([[`${BASE}&q=bob`], []]);
  });

  it("a page turned while a search was on its way wins, and the same words can be searched for again", () => {
    const bar = mount();
    bar.type("ada");
    vi.advanceTimersByTime(PAUSE);
    bar.answer(query({ page: 2 }));
    expect(bar.box()).toBe("");
    bar.type("ada");
    vi.advanceTimersByTime(PAUSE);
    expect(went()).toEqual([[`${BASE}&q=ada`, `${BASE}&q=ada`], []]);
  });

  it("asks once, however the server reads the answer: a club deleted since is not asked for over and over", () => {
    const bar = mount();
    bar.pickClub("c-1");
    bar.answer(query());
    expect(bar.club(), "the filter says what the list is").toBe("");
    vi.advanceTimersByTime(PAUSE * 10);
    expect(went()).toEqual([[`${BASE}&club=c-1`], []]);
  });

  it("follows an address somebody else changed: a cleared search, and Back", () => {
    const bar = mount(query({ q: "okafor" }));
    expect(bar.box()).toBe("okafor");
    bar.answer(query());
    expect(bar.box(), "a Clear search link").toBe("");
    bar.type("half a na");
    goBack();
    expect(bar.box(), "Back drops a search that never went out").toBe("");
    vi.advanceTimersByTime(PAUSE);
    expect(went()).toEqual([[], []]);
  });

  it("applies a club at once, with the words still in the box and the page size kept", () => {
    const bar = mount(query({ page: 4, per: 50 }));
    bar.type("ada");
    bar.pickClub("c-1");
    expect(went()).toEqual([[`${BASE}&q=ada&club=c-1&per=50`], []]);
    vi.advanceTimersByTime(PAUSE);
    expect(went()[0], "and the pause does not ask again").toHaveLength(1);
  });

  it("Enter searches without the pause, and a space on the end asks nothing", () => {
    const bar = mount();
    bar.type("ada");
    bar.submit();
    expect(went()[0]).toEqual([`${BASE}&q=ada`]);
    bar.type("ada ");
    vi.advanceTimersByTime(PAUSE);
    expect(went()).toEqual([[`${BASE}&q=ada`], []]);
  });
});
