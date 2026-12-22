// The Players tab under a page of results: the pager's links, and what an empty list says. Rendered through the real panel; hrefs are
// typed out here, not built with the panel's own builder. Sport: not applicable.
import type { ReactElement, ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { expandWithHooks, propsOf, renderIsland, textOf, walk } from "@/components/__tests__/_hook-harness";
import { DictProvider } from "@/components/i18n/dict-provider";
import { PersonsPanel } from "@/components/v2/persons-panel";
import { PlayersPager } from "@/components/v2/players-pager";
import type { PlayersQuery } from "@/lib/players-list";
import type { Locale } from "@/lib/i18n-constants";
import en from "@/dictionaries/en/ui.json";
import nl from "@/dictionaries/nl/ui.json";

const api = vi.hoisted(() => vi.fn());
vi.mock("@/lib/client-v1", async (original) => ({ ...(await original<typeof import("@/lib/client-v1")>()), apiV1: api }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }) }));

const BASE = "/o/riverside/directory/players";
const person = (n: number) => ({
  id: `p-${n}`, full_name: `Player ${n}`, dob: null, gender: null, consent: {}, external_ref: null, photo_path: null, user_id: null,
});

function render(opts: { rows: number; total: number; pages: number; query?: Partial<PlayersQuery>; locale?: Locale }): string {
  const locale = opts.locale ?? "en";
  return renderToStaticMarkup(
    <DictProvider dict={(locale === "nl" ? nl : en) as never} locale={locale}>
      <PersonsPanel
        persons={Array.from({ length: opts.rows }, (_, i) => person(i + 1))}
        storageBase=""
        canEdit
        list={{
          orgSlug: "riverside",
          query: { q: "", club: "", added: false, page: 1, per: 25, ...opts.query },
          total: opts.total,
          pages: opts.pages,
          clubs: [{ id: "c-1", name: "Northgate" }],
        }}
      />
    </DictProvider>,
  );
}
/** The pager's markup, or null when there is none. */
const pagerOf = (html: string) => html.match(/<nav[^>]*data-testid="players-pager"[\s\S]*?<\/nav>/)?.[0] ?? null;
/** Every link of a piece of markup as [accessible name, href]. */
const linksOf = (html: string) =>
  [...html.matchAll(/<a ([^>]*)>([\s\S]*?)<\/a>/g)].map(([, attrs, body]) => [
    attrs!.match(/aria-label="([^"]*)"/)?.[1] ?? body!.replace(/<[^>]+>/g, ""),
    attrs!.match(/href="([^"]*)"/)![1]!.replaceAll("&amp;", "&"),
  ]);

describe("a player's name in the list", () => {
  it("opens their page with the list's own state, once in the table and once on the phone card", () => {
    const html = render({ rows: 2, total: 60, pages: 3, query: { q: "a b", club: "c-1", page: 2 } });
    const names = linksOf(html).filter(([name]) => name!.startsWith("Player "));
    const at = (id: string) => `${BASE}/${id}?q=a+b&club=c-1&page=2`;
    expect(names).toEqual([
      ["Player 1", at("p-1")],
      ["Player 2", at("p-2")],
      ["Player 1", at("p-1")],
      ["Player 2", at("p-2")],
    ]);
  });
});

describe("the Players pager", () => {
  it("says where you are and links every way on, keeping the search and the filters", () => {
    const html = render({ rows: 25, total: 1240, pages: 50, query: { q: "a b", club: "c-1", added: true, page: 5 } });
    const pager = pagerOf(html)!;
    expect(pager).toContain("101–125 of 1,240");
    const kept = `${BASE}?q=a+b&club=c-1&added=30`;
    const links = linksOf(pager);
    expect(links).toEqual([
      ["Previous page", `${kept}&page=4`],
      ["Page 1", kept],
      ["Page 4", `${kept}&page=4`],
      ["Page 5", `${kept}&page=5`],
      ["Page 6", `${kept}&page=6`],
      ["Page 50", `${kept}&page=50`],
      ["Next page", `${kept}&page=6`],
      ["25 per page", kept],
      ["50 per page", `${kept}&per=50`],
      ["100 per page", `${kept}&per=100`],
    ]);
    expect(pager.match(/aria-current="page"/g)).toHaveLength(1);
    expect(pager).toMatch(/^<nav[^>]*aria-label="[^"]+"/);
  });

  it("switches Previous off on the first page and Next off on the last, without taking the control away from under the focus", () => {
    const off = (page: number) => {
      const arrows = pagerOf(render({ rows: 10, total: 60, pages: 3, query: { page } }))!.match(/<a [^>]*aria-label="(?:Previous|Next) page"[^>]*>/g)!;
      expect(arrows, "both are there on every page").toHaveLength(2);
      return arrows.map((a) => a.includes('aria-disabled="true"'));
    };
    expect([off(1), off(2), off(3)]).toEqual([
      [true, false],
      [false, false],
      [false, true],
    ]);
  });

  it("an arrow switched off goes nowhere when it is pressed, and starts no loading bar", () => {
    const press = (page: number, rel: string) => {
      const pager = expandWithHooks(PlayersPager, {
        orgSlug: "riverside",
        query: { q: "", club: "", added: false, page, per: 25 },
        total: 60,
        pages: 3,
        onPaged: () => {},
      });
      const arrow = propsOf(walk(pager).find((el) => propsOf(el)["aria-label"] === rel)!);
      const held = vi.fn();
      (arrow.onNavigate as (event: { preventDefault: () => void }) => void)({ preventDefault: held });
      return [held.mock.calls.length, arrow["data-nav-bar"]];
    };
    expect(press(3, "Next page")).toEqual([1, "off"]);
    expect(press(1, "Previous page")).toEqual([1, "off"]);
    expect(press(2, "Next page"), "the pair: one that is on is let through").toEqual([0, undefined]);
  });

  it("says the new range politely", () => {
    expect(pagerOf(render({ rows: 25, total: 60, pages: 3 }))).toMatch(/<p[^>]*role="status"[^>]*data-testid="players-range"[^>]*>1–25 of 60</);
  });

  it("writes its numbers the reader's way", () => {
    expect(pagerOf(render({ rows: 25, total: 1240, pages: 50, locale: "nl" }))).toContain("1.240");
  });

  it("is not drawn when everyone fits on one page of the smallest size, and is drawn for one more", () => {
    expect(pagerOf(render({ rows: 25, total: 25, pages: 1 }))).toBeNull();
    expect(pagerOf(render({ rows: 26, total: 26, pages: 1, query: { per: 50 } }))).toContain("1–26 of 26");
  });
});

describe("an empty Players list", () => {
  const text = (html: string) => html.replace(/<[^>]+>/g, " ").replaceAll("&quot;", '"');

  it("nobody matches: says so, and offers to clear the search and the filters, each on its own", () => {
    const html = render({ rows: 0, total: 0, pages: 1, query: { q: "okafr", club: "c-1", per: 50 } });
    expect(text(html)).toContain('No players match "okafr" with these filters');
    const links = linksOf(html);
    expect(links).toContainEqual(["Clear search", `${BASE}?club=c-1&per=50`]);
    expect(links).toContainEqual(["Clear filters", `${BASE}?q=okafr&per=50`]);
    expect(text(html)).not.toContain(en["persons.empty"]);
  });

  it("offers only what is set", () => {
    const names = (query: Partial<PlayersQuery>) => linksOf(render({ rows: 0, total: 0, pages: 1, query })).map(([name]) => name);
    expect(names({ q: "zz" })).toEqual(["Clear search"]);
    expect(names({ added: true })).toEqual(["Clear filters"]);
  });

  it("nobody at all: the first-player copy, and nothing to search", () => {
    const html = render({ rows: 0, total: 0, pages: 1 });
    expect(text(html)).toContain(en["persons.empty"]);
    expect(html).not.toContain('role="search"');
    expect(linksOf(html)).toEqual([]);
    expect(render({ rows: 1, total: 1, pages: 1 }), "the pair: one player brings the search").toContain('role="search"');
  });
});

/** The panel with its state, driven without a DOM: a rename from a row, a page turned, and the answers that follow. */
function drive(rows: number[], first: Partial<PlayersQuery> = {}) {
  const propsFor = (ids: number[], q: Partial<PlayersQuery>, pages = 10) => ({
    persons: ids.map(person),
    storageBase: "",
    canEdit: true,
    list: {
      orgSlug: "riverside",
      query: { q: "", club: "", added: false, page: 1, per: 25, ...q },
      total: 230,
      pages,
      clubs: [],
    },
  });
  const island = renderIsland(PersonsPanel, propsFor(rows, first));
  const find = (test: (props: Record<string, unknown>) => boolean): ReactElement | undefined => island.tree().find((el) => test(propsOf(el)));
  const scrolled = vi.fn();
  (propsOf(find((p) => typeof p.className === "string" && p.className.includes("scroll-mt-"))!).ref as { current: unknown }).current = { scrollIntoView: scrolled };
  return {
    scrolled,
    answer: (ids: number[], q: Partial<PlayersQuery> = {}, pages?: number) => island.rerender(propsFor(ids, q, pages)),
    rename: (id: number, to: string) => {
      const columns = propsOf(find((p) => Array.isArray(p.columns))!).columns as { key: string; render: (p: unknown) => ReactNode }[];
      const cell = walk(columns.find((c) => c.key === "player")!.render(person(id))).find((el) => "onRename" in propsOf(el))!;
      return (propsOf(cell).onRename as (next: string) => Promise<boolean>)(to);
    },
    turnTo: (href: string) => (propsOf(find((p) => typeof p.onPaged === "function")!).onPaged as (href: string) => void)(href),
    notice: () => {
      const el = find((p) => typeof p["data-testid"] === "string" && (p["data-testid"] as string).startsWith("player-"));
      return el && { text: textOf(el), href: propsOf(walk(el).find((x) => "href" in propsOf(x))!).href };
    },
  };
}

describe("a rename", () => {
  beforeEach(() => {
    api.mockReset().mockImplementation(async (_url: string, init: { json: { full_name: string } }) => ({ full_name: init.json.full_name }));
  });

  it("that takes the player off the page says so, and links to them; the line goes when the organiser moves on", async () => {
    const panel = drive([1, 2, 3], { q: "Player" });
    expect(await panel.rename(2, "Zed Okafor")).toBe(true);
    expect(panel.notice(), "not before the list has answered").toBeUndefined();
    panel.answer([1, 3], { q: "Player" });
    expect(panel.notice()!.text).toContain("Name changed to Zed Okafor.");
    expect(panel.notice()!.href).toBe(`${BASE}?q=Zed+Okafor`);
    panel.answer([1, 3], { q: "Player" });
    expect(panel.notice(), "a refresh of the same page keeps it").toBeDefined();
    panel.answer([4, 5], { page: 2 });
    expect(panel.notice()).toBeUndefined();
  });

  it("that empties the last page says so over the page the list falls back to", async () => {
    const panel = drive([26], { q: "Player", page: 2 });
    await panel.rename(26, "Zed Okafor");
    panel.answer([1, 2, 3], { q: "Player", page: 1 }, 1);
    expect(panel.notice()!.text).toContain("Name changed to Zed Okafor.");
    panel.answer([1, 2, 3], { q: "Player", page: 1 }, 1);
    expect(panel.notice(), "a refresh of that page keeps it").toBeDefined();
  });

  it("followed by an earlier page before the list answered says nothing: the player was never on that one", async () => {
    const panel = drive([51], { page: 3 });
    await panel.rename(51, "Player 51b");
    panel.answer([1, 2, 3], { page: 1 }, 3);
    expect(panel.notice()).toBeUndefined();
  });

  it("followed by a search before the list answered says nothing over the results: they are not the page the player was on", async () => {
    const panel = drive([1, 2, 3]);
    await panel.rename(2, "Player 2b");
    panel.answer([7], { q: "ada" });
    expect(panel.notice()).toBeUndefined();
  });

  it("that leaves the player on the page says nothing, then or on the next page", async () => {
    const panel = drive([1, 2, 3]);
    await panel.rename(2, "Player 2b");
    panel.answer([1, 2, 3]);
    expect(panel.notice()).toBeUndefined();
    panel.answer([4, 5, 6], { page: 2 });
    expect(panel.notice()).toBeUndefined();
  });
});

describe("a page turned from the pager", () => {
  it("shows its first player; one overtaken by a search does not leave the next Back scrolling", () => {
    const panel = drive([1]);
    panel.turnTo(`${BASE}?page=2`);
    panel.answer([2], { page: 2 });
    expect(panel.scrolled).toHaveBeenCalledTimes(1);

    panel.turnTo(`${BASE}?page=3`);
    panel.answer([9], { q: "ada" }); // a search asked for a moment later wins
    panel.answer([2], { page: 2 }); // Back
    expect(panel.scrolled, "only the page that was turned").toHaveBeenCalledTimes(1);
  });
});
