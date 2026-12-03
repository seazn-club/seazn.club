// R4 S7 — the staff gallery's sponsor cells, through the REAL page and the REAL client component (spec 2026-10-27 §3.5).
//
// `gallery-matrix.test.ts` proves the cell source declares design × sport × slot; this proves each such cell DRAWS
// it: the page's own props, the gallery's own `cellData`, the stage's own slot placement — rendered to markup, so a cell
// that lost its plan or its pinned card reads as a cell without a card here, not only in the CI-only e2e (check 9).
// Expected boxes come from the registry's declarations, the card's name from the gallery's declared cards.
import { describe, expect, it, vi } from "vitest";
import { isValidElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { CanvasBox } from "@/components/overlay/canvas-geometry";
import { LEGACY_BUG_DESIGN, designFor } from "@/components/overlay/designs";
import { CRICKET_DESIGN } from "@/components/overlay/designs/cricket/cricket-design";
import { CLOCK_GOAL_FOOTBALL, CLOCK_GOAL_HOCKEY, CLOCK_GOAL_ICEHOCKEY } from "@/components/overlay/designs/clock-goal/clock-goal-design";
import { SET_BADMINTON, SET_TABLETENNIS, SET_TENNIS, SET_VOLLEYBALL } from "@/components/overlay/designs/set/set-design";
import type { SportDesign } from "@/components/overlay/designs/types";
import type { SponsorStyle } from "@/lib/sponsor-plan";
import { GALLERY_SPONSOR_CARDS, GALLERY_SPONSOR_WITNESS_ID, type GalleryCell } from "@/components/overlay/gallery-matrix";
import { SPONSOR_CAROUSEL_SCENES } from "@/components/overlay/overlay-scenes";
import { sponsorShortLinkText } from "@/lib/sponsor-clicks";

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

/** One figure's markup per cell key: the gallery renders one `<figure data-gallery-cell>` per cell. */
function figures(html: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const part of html.split("<figure").slice(1)) {
    const key = /data-gallery-cell="([^"]+)"/.exec(part)?.[1];
    if (key !== undefined) out.set(key.replaceAll("&amp;", "&"), part);
  }
  return out;
}

const slotStyle = (b: CanvasBox) =>
  `--ovl-sponsor-x:${b.x}px;--ovl-sponsor-y:${b.y}px;--ovl-sponsor-w:${b.width}px;--ovl-sponsor-h:${b.height}px`;

/** How each design places a break card in its declared slot, as its markup shows it. The legacy bug writes the declared
 *  box onto the slot (`slotStyle`). Cricket (since T6b's switch) draws each tier's own look, whose CSS box
 *  `cricket-sponsor-looks.test.tsx` pins at the declared slot: at the gallery's break (an over's end, a MINOR break)
 *  the banner is the gold banner, the lower third the silver look, the chip the partner chip (spec §6.5, R10 — the
 *  title banner is the MAJOR break's alone). */
const PLACEMENT = new Map<SportDesign, (slot: SponsorStyle, box: CanvasBox) => string>([
  [LEGACY_BUG_DESIGN, (_slot, box) => slotStyle(box)],
  [CRICKET_DESIGN, (slot) => `cx-sp-slot--${({ banner: "gold", lower_third: "silver", chip: "partner" } as const)[slot]}`],
  // Groups 1-2 G4b: the clock-and-goal design draws T4's shared card in its declared slot, the legacy bug's way.
  [CLOCK_GOAL_FOOTBALL, (_slot, box) => slotStyle(box)],
  [CLOCK_GOAL_HOCKEY, (_slot, box) => slotStyle(box)],
  [CLOCK_GOAL_ICEHOCKEY, (_slot, box) => slotStyle(box)],
  // Groups 1-2 G5b: the set design draws T4's shared card in its declared slot (`.st-bslot` is the break slot's class; the scene carousel's cell is the core's own).
  [SET_TENNIS, (_slot, box) => slotStyle(box)],
  [SET_BADMINTON, (_slot, box) => slotStyle(box)],
  [SET_TABLETENNIS, (_slot, box) => slotStyle(box)],
  [SET_VOLLEYBALL, (_slot, box) => slotStyle(box)],
]);

async function renderGallery(keep: (c: GalleryCell) => boolean) {
  const { OverlayGallery } = await import("../overlay-gallery");
  const { default: Page } = await import("../page");
  const tree = (await Page({ searchParams: Promise.resolve({}) })) as ReactElement;
  const gallery = findElement(tree, (el) => el.type === OverlayGallery);
  expect(gallery, "the page renders an <OverlayGallery>").toBeDefined();
  const props = gallery!.props as Parameters<typeof OverlayGallery>[0];
  const cells = props.cells.filter(keep);
  return { cells, html: renderToStaticMarkup(<OverlayGallery {...props} cells={cells} />) };
}

describe("the gallery's sponsor cells draw the card in the sport's design's declared slot", () => {
  it("every sponsor-slot cell: one card, in its slot's declared box, its own card's face (name; link and logo when it has them)", async () => {
    const { cells, html } = await renderGallery((c) => c.sponsorSlot !== null);
    const byKey = figures(html);
    expect(sponsorShortLinkText(GALLERY_SPONSOR_CARDS[0]!.shortCode), "premise: the title card prints a short link").not.toBeNull();
    let checked = 0;
    let plainFaces = 0;
    let witnessFaces = 0;
    const perDesign = new Map<SportDesign, number>();
    for (const cell of cells) {
      const own = GALLERY_SPONSOR_CARDS.find((c) => c.id === cell.sponsorCard);
      expect(own, `${cell.key}: a gallery card`).toBeDefined();
      const link = sponsorShortLinkText(own!.shortCode);
      const fig = byKey.get(cell.key);
      expect(fig, `${cell.key} is drawn`).toBeDefined();
      const design = designFor(cell.sportKey);
      const declared = design.sponsorSlots[cell.sponsorSlot!];
      const placed = PLACEMENT.get(design);
      expect(placed, `${cell.key}: a design with no typed placement — add it to PLACEMENT`).toBeDefined();
      expect(fig!.match(/data-testid="ovl-sponsor-card"/g), `${cell.key}: exactly one card`).toHaveLength(1);
      expect(fig, `${cell.key}: the ${cell.sponsorSlot} slot`).toContain(`data-testid="ovl-sponsor-slot" data-slot="${cell.sponsorSlot}"`);
      expect(fig, `${cell.key}: the declared box`).toContain(placed!(cell.sponsorSlot!, declared));
      perDesign.set(design, (perDesign.get(design) ?? 0) + 1);
      expect(fig, `${cell.key}: the card in the slot's own look`).toContain(`data-style="${cell.sponsorSlot}"`);
      expect(fig, `${cell.key}: held, not folding`).toContain('data-phase="hold"');
      expect(fig).toContain(own!.name.replaceAll("&", "&amp;"));
      // The core's face classes lead each element's class list; a design's look may add its own after them (cricket's `cx-sp-*`).
      if (link !== null) expect(fig).toMatch(new RegExp(`data-testid="ovl-sponsor-link" class="ovl-sponsor-link(?: [^"]*)?">${link}<`));
      else expect(fig, `${cell.key}: no link without a code`).not.toContain("ovl-sponsor-link");
      expect(/class="ovl-sponsor-logo[ "]/.test(fig!), `${cell.key}: a logo iff the card has one`).toBe(own!.logoUrl !== null);
      expect(/class="ovl-sponsor-mono[ "]/.test(fig!), `${cell.key}: the monogram otherwise`).toBe(own!.logoUrl === null);
      if (link === null && own!.logoUrl === null) {
        plainFaces++;
        expect(fig, "its caption says so").toContain("Sponsor card without logo or link");
      }
      // Round 2: the witness (the longest name allowed) is captioned as such, and its face is marked for check 9.
      if (own!.id === GALLERY_SPONSOR_WITNESS_ID) {
        witnessFaces++;
        expect(fig, "its caption says so").toContain("Sponsor card with the longest name allowed");
        expect(fig).toContain('data-sponsor-face="witness"');
      }
      // The card is not ALSO drawn as a score moment.
      expect(fig, `${cell.key}: no moment`).not.toMatch(/data-testid="(overlay-moment|cricket-moment)"/);
      checked++;
    }
    console.log(`sponsor-slot cells drawn and checked: ${checked} (plain face: ${plainFaces}); per design: ${[...perDesign].map(([d, n]) => `${d.sports.length === 1 ? d.sports[0] : "legacy bug"} ${n}`).join(", ")}`);
    // Since the switch the cells draw through two designs: each one's cells are counted, so one cannot stand in for the other.
    for (const d of [LEGACY_BUG_DESIGN, CRICKET_DESIGN]) expect(perDesign.get(d) ?? 0, `anti-vacuity: ${d.sports.length === 1 ? d.sports[0] : "legacy bug"} cells`).toBeGreaterThan(0);
    expect(checked, "anti-vacuity").toBeGreaterThan(0);
    expect(plainFaces, "anti-vacuity (m3): the plain face is drawn").toBeGreaterThan(0);
    expect(witnessFaces, "anti-vacuity (round 2): the witness is drawn").toBeGreaterThan(0);
    expect(byKey.size).toBe(checked);
  });

  it("every carousel cell: the banner slot is placed (the showing starts in an effect, after the markup)", async () => {
    const { cells, html } = await renderGallery((c) => c.carousel);
    const byKey = figures(html);
    let checked = 0;
    for (const cell of cells) {
      expect(SPONSOR_CAROUSEL_SCENES).toContain(cell.scene);
      const fig = byKey.get(cell.key);
      expect(fig, `${cell.key} is drawn`).toBeDefined();
      const banner = designFor(cell.sportKey).sponsorSlots.banner;
      expect(fig, `${cell.key}: the carousel's slot`).toMatch(/data-testid="ovl-sponsor-slot" data-slot="banner" data-carousel=""/);
      expect(fig, `${cell.key}: the declared banner box`).toContain(slotStyle(banner));
      checked++;
    }
    console.log(`carousel cells drawn and checked: ${checked}`);
    expect(checked, "anti-vacuity").toBeGreaterThan(0);
  });

  it("a plain live cell carries no sponsor slot (the plan rides on sponsor and carousel cells only)", async () => {
    const { cells, html } = await renderGallery(
      (c) => c.sponsorSlot === null && !c.carousel && c.momentSampleId === null && c.resultStatus === null && c.snapshot === "live",
    );
    expect(cells.length, "anti-vacuity").toBeGreaterThan(0);
    expect(html).not.toContain('data-testid="ovl-sponsor-slot"');
  });
});
