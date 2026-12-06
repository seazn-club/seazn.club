// The staff gallery's `?sport=` filter, through the REAL page: one sport (the header chips' own link) or a comma list of them. Gallery check 4c loads the page ~70 times
// and reads only the cricket, "other" and (once a locale) clock-and-goal and set designs' cards; CI measured a load of the whole 557-cell page at ~9.5 s and a
// one-sport load at ~1 s (run 47705654742's heavy leg), so the sweep asks for exactly the sports it reads. This holds the page's half: the cells it hands the gallery are
// the matrix's own cells of those sports and nothing else, and nothing asked for is the whole matrix.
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
  it("no filter is every sport's cells; an unknown key is no filter at all; each sport's cell count is read off the unfiltered page", async () => {
    const all = await galleryProps({});
    expect(sportsOf(all.cells), "the unfiltered page draws every sport").toEqual([...OVERLAY_SPORT_KEYS].sort());
    expect(all.sport, "no sport is selected").toBeNull();
    const unknown = await galleryProps({ sport: "nope" });
    expect(unknown.cells.length, "an unknown sport is ignored, as it always was").toBe(all.cells.length);
    const empty = await galleryProps({ sport: "," });
    expect(empty.cells.length).toBe(all.cells.length);
  });

  it("a comma list holds exactly the cells of those sports, the same cells the unfiltered page holds for them, in the matrix's own order", async () => {
    const all = await galleryProps({});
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

  it("another sport, and one sport alone: the header chip's own link still filters, and marks its sport", async () => {
    const all = await galleryProps({});
    for (const sport of ["badminton", "cricket"]) {
      const one = await galleryProps({ sport });
      expect(sportsOf(one.cells), sport).toEqual([sport]);
      expect(one.cells.length, `${sport}: the unfiltered page's own count`).toBe(all.cells.filter((c) => c.sportKey === sport).length);
      expect(one.sport).toBe(sport);
    }
  });
});
