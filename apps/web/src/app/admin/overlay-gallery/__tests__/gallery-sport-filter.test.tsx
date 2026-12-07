// The staff gallery's `?sport=` filter, through the REAL page: no query is the default sport alone (badminton), `all` is every sport, one sport (the header chips' own link)
// or a comma list of them is exactly those. The whole 557-cell page is a ~9.5 s hydrate against ~1 s for one sport (CI run 47705654742's heavy leg), so staff open on
// one sport and ask for the rest (owner, 2026-12-07); gallery check 4c loads the page ~70 times and asks for exactly the sports it reads. This holds the page's half: the
// cells it hands the gallery are the matrix's own cells of the sports asked for and nothing else.
import { describe, expect, it, vi } from "vitest";
import { isValidElement, type ReactElement, type ReactNode } from "react";
import { OVERLAY_SPORT_KEYS } from "@/components/overlay/overlay-tokens";

vi.mock("@/lib/admin", () => ({ requireStaff: vi.fn(async () => ({ id: "staff-1", is_staff: true })) }));
vi.mock("@/lib/resolve-locale", () => ({ resolveLocale: vi.fn(async () => "en") }));

function findElement(node: ReactNode, match: (el: ReactElement) => boolean): ReactElement | undefined {
  if (Array.isArray(node)) {
    for (const child of node) {
      const hit = findElement(child, match);
      if (hit) return hit;
    }
    return undefined;
  }
  if (!isValidElement(node)) return undefined;
  if (match(node)) return node;
  return findElement((node.props as { children?: ReactNode }).children, match);
}

// Imported once, at collection: the page's module graph is the slow part (~20 s cold), and a test's own budget is for the calls.
const { OverlayGallery } = await import("../overlay-gallery");
const { default: Page } = await import("../page");

async function galleryProps(searchParams: Record<string, string>) {
  const tree = (await Page({ searchParams: Promise.resolve(searchParams) })) as ReactElement;
  const gallery = findElement(tree, (el) => el.type === OverlayGallery);
  expect(gallery, "the page renders an <OverlayGallery>").toBeDefined();
  return gallery!.props as Parameters<typeof OverlayGallery>[0];
}

const sportsOf = (cells: readonly { sportKey: string }[]) => [...new Set(cells.map((c) => c.sportKey))].sort();

describe("the gallery page's ?sport= filter", () => {
  it("no query is the default sport's cells alone, as the unfiltered `all` page holds them; an unknown or empty value is the same default", async () => {
    const all = await galleryProps({ sport: "all" });
    expect(sportsOf(all.cells), "`all` draws every sport").toEqual([...OVERLAY_SPORT_KEYS].sort());
    expect(all.sport, "`all` selects no one sport: the All chip is the active one").toBeNull();
    const none = await galleryProps({});
    expect(OVERLAY_SPORT_KEYS, "premise: the default sport is a sport the overlay has").toContain("badminton");
    expect(sportsOf(none.cells), "no query is badminton alone").toEqual(["badminton"]);
    expect(none.cells.length, "anti-vacuity: badminton has cells").toBeGreaterThan(0);
    expect(none.cells.length, "anti-vacuity: and far fewer than every sport's").toBeLessThan(all.cells.length);
    expect(none.cells.map((c) => c.key), "badminton's own cells of the whole page, in its own order").toEqual(
      all.cells.filter((c) => c.sportKey === "badminton").map((c) => c.key),
    );
    expect(none.sport, "the badminton chip is the active one").toBe("badminton");
    for (const sport of ["nope", ",", ""]) {
      const bad = await galleryProps({ sport });
      expect(bad.cells.map((c) => c.key), `${JSON.stringify(sport)} is the default sport, never the whole page`).toEqual(none.cells.map((c) => c.key));
    }
  });

  it("a comma list holds exactly the cells of those sports, the same cells the `all` page holds for them, in the matrix's own order", async () => {
    const all = await galleryProps({ sport: "all" });
    const want = ["cricket", "boardgame", "carrom", "generic"];
    const some = await galleryProps({ sport: want.join(",") });
    expect(sportsOf(some.cells), "only the sports asked for").toEqual([...want].sort());
    expect(some.cells.map((c) => c.key), "the matrix's own cells of those sports, in its own order").toEqual(
      all.cells.filter((c) => want.includes(c.sportKey)).map((c) => c.key),
    );
    expect(some.cells.length, "anti-vacuity: a list is narrower than the whole page").toBeLessThan(all.cells.length);
    expect(some.cells.length, "anti-vacuity: and not empty").toBeGreaterThan(0);
    expect(some.sport, "a list is no single sport: no header chip claims it").toBeNull();
  });

  it("another sport, and one sport alone: the header chip's own link loads only that sport's cells, and marks it", async () => {
    const all = await galleryProps({ sport: "all" });
    for (const sport of ["cricket", "badminton"]) {
      const one = await galleryProps({ sport });
      expect(sportsOf(one.cells), sport).toEqual([sport]);
      expect(one.cells.length, `${sport}: the \`all\` page's own count`).toBe(all.cells.filter((c) => c.sportKey === sport).length);
      expect(one.sport).toBe(sport);
    }
  });
});
