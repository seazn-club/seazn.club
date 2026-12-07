// Per-sport overlay group 3 H12 - the staff gallery's cells for the "other" design (chess, carrom, generic), through the REAL page and the REAL client component.
//
// `gallery-matrix.test.ts` proves the cell source declares the cells and `gallery-snapshots.test.ts` that each state's snapshot is the state it names; this proves each
// such cell is DRAWN by the page: the design root of its sport, and a caption that is a dictionary string (a state kind with no label would print its raw key, a cell the
// staff could not tell from its neighbours). One small test: the admin gallery is staff-only, viewed at 1280, and its code is no mutation target (H12).
import { describe, expect, it, vi } from "vitest";
import { isValidElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { GALLERY_STATE_SAMPLES, GROUP3_SPORTS } from "@/components/overlay/gallery-matrix";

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

describe("the gallery draws every group 3 state cell, captioned in words", () => {
  it("each state, toss and side-variant cell of chess, carrom and generic is one figure on the other design's root, its caption a dictionary string", async () => {
    const { OverlayGallery } = await import("../overlay-gallery");
    const { default: Page } = await import("../page");
    const tree = (await Page({ searchParams: Promise.resolve({ sport: "all" }) })) as ReactElement;
    const gallery = findElement(tree, (el) => el.type === OverlayGallery);
    expect(gallery, "the page renders an <OverlayGallery>").toBeDefined();
    const props = gallery!.props as Parameters<typeof OverlayGallery>[0];
    const cells = props.cells.filter(
      (c) => GROUP3_SPORTS.includes(c.sportKey) && (c.stateSampleId !== null || c.cardSampleId !== null || c.sideVariant !== null),
    );
    const html = renderToStaticMarkup(<OverlayGallery {...props} cells={cells} />);
    const figures = new Map<string, string>();
    for (const part of html.split("<figure").slice(1)) {
      const key = /data-gallery-cell="([^"]+)"/.exec(part)?.[1];
      if (key !== undefined) figures.set(key.replaceAll("&amp;", "&"), part);
    }
    let states = 0;
    for (const cell of cells) {
      const fig = figures.get(cell.key);
      expect(fig, `${cell.key} is drawn`).toBeDefined();
      expect(fig, `${cell.key}: the other design's root`).toContain('data-testid="ovl-design-other"');
      const caption = /<figcaption[^>]*>([\s\S]*?)<\/figcaption>/.exec(fig!)?.[1] ?? "";
      expect(caption.replace(/<[^>]*>/g, "").trim(), `${cell.key}: a caption`).not.toBe("");
      expect(caption, `${cell.key}: a dictionary string, never a raw key`).not.toContain("admin.overlayGallery");
      if (cell.stateSampleId !== null) {
        expect(fig, `${cell.key}: names its state`).toContain(`data-state="${GALLERY_STATE_SAMPLES.find((s) => s.id === cell.stateSampleId)!.kind}"`);
        states++;
      }
    }
    console.log(`group 3 cells drawn: ${cells.length} (state cells ${states})`);
    expect(states, "anti-vacuity: group 3 state cells were drawn").toBeGreaterThan(0);
    expect(cells.length).toBeGreaterThan(states);
  });
});
