// The Players search box against a slow server: typing waits for a pause, is one history entry, and is never overwritten by the answer
// to what was typed before. Driven through the hook harness (no DOM here); e2e/directory-players-list.spec.ts drives the real page.
import type { FormEvent } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { propsOf, renderIsland } from "@/components/__tests__/_hook-harness";

const router = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));

import { PlayersFilterBar } from "@/components/v2/players-filter-bar";
import type { PlayersQuery } from "@/lib/players-list";

const BASE = "/o/riverside/directory?tab=players";
const PAUSE = 1_000; // longer than the bar waits
const query = (over: Partial<PlayersQuery> = {}): PlayersQuery => ({ q: "", club: "", added: false, page: 1, per: 25, ...over });

let goBack: () => void;
/** The address bar, moved by the test the way the router would once a page arrives. */
function at(href: string) {
  vi.stubGlobal("window", {
    location: { pathname: href.split("?")[0], search: `?${href.split("?")[1]}` },
    addEventListener: (type: string, listener: () => void) => {
      if (type === "popstate") goBack = listener;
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
