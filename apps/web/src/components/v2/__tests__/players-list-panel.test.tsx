// The Players tab under a page of results: the pager's links, and what an empty list says. Rendered through the real panel; hrefs are
// typed out here, not built with the panel's own builder. Sport: not applicable.
import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { DictProvider } from "@/components/i18n/dict-provider";
import { PersonsPanel } from "@/components/v2/persons-panel";
import type { PlayersQuery } from "@/lib/players-list";
import type { Locale } from "@/lib/i18n-constants";
import en from "@/dictionaries/en/ui.json";
import nl from "@/dictionaries/nl/ui.json";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }) }));

const BASE = "/o/riverside/directory?tab=players";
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

describe("the Players pager", () => {
  it("says where you are and links every way on, keeping the search and the filters", () => {
    const html = render({ rows: 25, total: 1240, pages: 50, query: { q: "a b", club: "c-1", added: true, page: 5 } });
    const pager = pagerOf(html)!;
    expect(pager).toContain("101–125 of 1,240");
    const kept = `${BASE}&q=a+b&club=c-1&added=30`;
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

  it("has no way back from the first page and none on from the last", () => {
    const names = (page: number) => linksOf(pagerOf(render({ rows: 10, total: 60, pages: 3, query: { page } }))!).map(([name]) => name);
    expect([names(1).includes("Previous page"), names(1).includes("Next page")]).toEqual([false, true]);
    expect([names(3).includes("Previous page"), names(3).includes("Next page")]).toEqual([true, false]);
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
    expect(links).toContainEqual(["Clear search", `${BASE}&club=c-1&per=50`]);
    expect(links).toContainEqual(["Clear filters", `${BASE}&q=okafr&per=50`]);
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
