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
import { DESIGN_BY_SPORT, designFor } from "@/components/overlay/designs";
import { CRICKET_DESIGN } from "@/components/overlay/designs/cricket/cricket-design";
import { CLOCK_GOAL_FOOTBALL, CLOCK_GOAL_HOCKEY, CLOCK_GOAL_ICEHOCKEY } from "@/components/overlay/designs/clock-goal/clock-goal-design";
import { SET_BADMINTON, SET_TABLETENNIS, SET_TENNIS, SET_VOLLEYBALL } from "@/components/overlay/designs/set/set-design";
import { OTHER_CARROM, OTHER_CHESS, OTHER_GENERIC } from "@/components/overlay/designs/other/other-design";
import type { SportDesign } from "@/components/overlay/designs/types";
import { SPONSOR_STYLE_BY_TIER, type SponsorStyle } from "@/lib/sponsor-plan";
import { builtinModules } from "@seazn/engine/sports";
import { GALLERY_SPONSOR_CARDS, GALLERY_SPONSOR_WITNESS_ID, GROUP12_SPORTS, GROUP3_SPORTS, type GalleryCell } from "@/components/overlay/gallery-matrix";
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

/** How each design places a break card in its declared slot, as its markup shows it. The shared designs write the declared
 *  box onto the slot (`slotStyle`). Cricket (since T6b's switch) draws each tier's own look, whose CSS box
 *  `cricket-sponsor-looks.test.tsx` pins at the declared slot: at the gallery's break (an over's end, a MINOR break)
 *  the banner is the gold banner, the lower third the silver look, the chip the partner chip (spec §6.5, R10 — the
 *  title banner is the MAJOR break's alone). */
const PLACEMENT = new Map<SportDesign, (slot: SponsorStyle, box: CanvasBox) => string>([
  [CRICKET_DESIGN, (slot) => `cx-sp-slot--${({ banner: "gold", lower_third: "silver", chip: "partner" } as const)[slot]}`],
  // Groups 1-2 G4b: the clock-and-goal design draws T4's shared card in its declared slot (`slotStyle`).
  [CLOCK_GOAL_FOOTBALL, (_slot, box) => slotStyle(box)],
  [CLOCK_GOAL_HOCKEY, (_slot, box) => slotStyle(box)],
  [CLOCK_GOAL_ICEHOCKEY, (_slot, box) => slotStyle(box)],
  // Groups 1-2 G5b: the set design draws T4's shared card in its declared slot (`.st-bslot` is the break slot's class; the scene carousel's cell is the core's own).
  [SET_TENNIS, (_slot, box) => slotStyle(box)],
  [SET_BADMINTON, (_slot, box) => slotStyle(box)],
  [SET_TABLETENNIS, (_slot, box) => slotStyle(box)],
  [SET_VOLLEYBALL, (_slot, box) => slotStyle(box)],
  // Group 3 H6: the other design draws T4's shared card in its declared slot (`.ot-bslot`), the legacy bug's way. H7 and H8 add their constants (chess is the last).
  [OTHER_CARROM, (_slot, box) => slotStyle(box)],
  [OTHER_GENERIC, (_slot, box) => slotStyle(box)],
  [OTHER_CHESS, (_slot, box) => slotStyle(box)],
]);

async function renderGallery(keep: (c: GalleryCell) => boolean) {
  const { OverlayGallery } = await import("../overlay-gallery");
  const { default: Page } = await import("../page");
  const tree = (await Page({ searchParams: Promise.resolve({ sport: "all" }) })) as ReactElement;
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
    console.log(`sponsor-slot cells drawn and checked: ${checked} (plain face: ${plainFaces}); per design: ${[...perDesign].map(([d, n]) => `${d.sports.length === 1 ? d.sports[0] : "design"} ${n}`).join(", ")}`);
    // Every design the registry hands a sport draws cells: each one's are counted, so one cannot stand in for another.
    const registryDesigns = [...new Set(Object.values(DESIGN_BY_SPORT))];
    expect(registryDesigns.length, "anti-vacuity: designs in the registry").toBeGreaterThan(0);
    for (const d of registryDesigns) expect(perDesign.get(d) ?? 0, `anti-vacuity: ${d.sports.length === 1 ? d.sports[0] : "a design"} cells`).toBeGreaterThan(0);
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
      (c) =>
        c.sponsorSlot === null &&
        !c.carousel &&
        c.momentSampleId === null &&
        c.resultStatus === null &&
        c.sponsorTier === null &&
        c.snapshot === "live",
    );
    expect(cells.length, "anti-vacuity").toBeGreaterThan(0);
    expect(html).not.toContain('data-testid="ovl-sponsor-slot"');
  });
});


// Groups 1-2 G7 — every tier's sponsor at every break its design cards, drawn through the real page and the real client component. The expected
// look is the tier's (`SPONSOR_STYLE_BY_TIER`); the title banner's caption (C12) is expected exactly where the ENGINE declares the break MAJOR —
// read off `naturalBreaks`, never off the design's own caption table.
describe("G7 — the sponsor-at-break cells draw each tier's look, the title's caption at a major break only", () => {
  it("every cell: the slot of its tier's look; the caption iff the title tier at an engine-major break", async () => {
    const { cells, html } = await renderGallery((c) => c.sponsorTier !== null);
    const byKey = figures(html);
    let checked = 0;
    let captioned = 0;
    let bare = 0;
    for (const cell of cells) {
      const fig = byKey.get(cell.key);
      expect(fig, `${cell.key} is drawn`).toBeDefined();
      const look = SPONSOR_STYLE_BY_TIER[cell.sponsorTier!];
      expect(fig, `${cell.key}: the ${look} slot`).toMatch(new RegExp(`data-testid="ovl-sponsor-slot"[^>]*data-slot="${look}"|data-slot="${look}"[^>]*data-testid="ovl-sponsor-slot"`));
      const declared = builtinModules.find((m) => m.key === cell.sportKey)!.naturalBreaks!.kinds.find((k) => k.kind === cell.sponsorBreakKind);
      expect(declared, `${cell.key}: the engine declares the break`).toBeDefined();
      const wantCaption = cell.sponsorTier === "title" && declared!.size === "major";
      if (wantCaption) {
        expect(fig, `${cell.key}: the title banner's caption`).toContain('data-testid="ovl-sponsor-caption"');
        expect(fig, cell.key).toContain('data-look="title"');
        captioned++;
      } else {
        expect(fig, `${cell.key}: no caption`).not.toContain('data-testid="ovl-sponsor-caption"');
        bare++;
      }
      checked++;
    }
    console.log(`sponsor-at-break cells drawn: ${checked}, captioned: ${captioned}, bare: ${bare}`);
    expect(checked, "anti-vacuity").toBeGreaterThan(0);
    expect(captioned, "anti-vacuity: some title cell is at a major break").toBeGreaterThan(0);
    expect(bare, "anti-vacuity: some cell is not").toBeGreaterThan(0);
    expect(checked).toBe(captioned + bare);
  });

  it("a sponsor-at-break cell is drawn over the match AT that break (the break-card snapshot), never the live sample: its bug reads what the interval cell reads, nothing the plain live cell reads (M4)", async () => {
    const { cells, html } = await renderGallery(
      (c) => c.sponsorTier !== null || c.stateSampleId?.includes("-interval-") === true || c.key === `${c.designId}|${c.sportKey}|live|live`,
    );
    const byKey = figures(html);
    // The text the design draws on its canvas (the caption above it is the cell's own label), one token per text node.
    const tokensOf = (key: string): string[] => {
      const fig = byKey.get(key);
      expect(fig, `${key} is drawn`).toBeDefined();
      const root = fig!.indexOf('data-testid="ovl-root"');
      expect(root, `${key}: the canvas is drawn`).toBeGreaterThan(-1);
      return fig!.slice(fig!.indexOf(">", root) + 1).replace(/<[^>]+>/g, "|").split("|").map((x) => x.trim()).filter((x) => x !== "");
    };
    let checked = 0;
    let alike = 0;
    const sports = new Set<string>();
    for (const cell of cells.filter((c) => c.sponsorTier !== null)) {
      const interval = cells.find((c) => c.stateSampleId === `${cell.sportKey}-interval-${cell.sponsorBreakKind}`);
      const live = cells.find((c) => c.sportKey === cell.sportKey && c.key === `${c.designId}|${c.sportKey}|live|live`);
      expect(interval, `${cell.key}: the break's interval cell`).toBeDefined();
      expect(live, `${cell.key}: the sport's plain live cell`).toBeDefined();
      const atBreak = new Set(tokensOf(interval!.key));
      const atLive = new Set(tokensOf(live!.key));
      const mine = new Set(tokensOf(cell.key));
      const onlyBreak = [...atBreak].filter((x) => !atLive.has(x));
      const onlyLive = [...atLive].filter((x) => !atBreak.has(x));
      // Where the two frames read alike on a sport's screen the difference cannot be seen; counted, and every sport must still be seen somewhere.
      if (onlyBreak.length === 0 || onlyLive.length === 0) {
        alike++;
        continue;
      }
      const missing = onlyBreak.filter((x) => !mine.has(x));
      const leaked = onlyLive.filter((x) => mine.has(x));
      expect(missing, `${cell.key}: what the break reads (and the live sample does not) is on the cell; missing ${JSON.stringify(missing)}`).toEqual([]);
      expect(leaked, `${cell.key}: what only the live sample reads is not on the cell; leaked ${JSON.stringify(leaked)}`).toEqual([]);
      sports.add(cell.sportKey);
      checked++;
    }
    console.log(`sponsor-at-break cells over their break's snapshot: ${checked} (frames alike: ${alike}); sports ${[...sports].sort().join(",")}`);
    expect(checked, "anti-vacuity").toBeGreaterThan(0);
    // Groups 1-2, and the group 3 sports whose design cards a break (carrom, H9): each has a sponsor cell that tells its break from its live frame.
    const carded3 = GROUP3_SPORTS.filter((s) => designFor(s).breakCards.length > 0);
    expect(carded3, "premise: carrom is the one group 3 sport that cards a break").toEqual(["carrom"]);
    expect([...sports].sort(), "every sport that cards a break has a cell that tells its two frames apart").toEqual([...GROUP12_SPORTS, ...carded3].sort());
  });

  it("state, side-variant and break-card cells all render through the real page (a cell that lost its snapshot would throw by name)", async () => {
    const { cells, html } = await renderGallery((c) => c.stateSampleId !== null || c.sideVariant !== null || c.cardSampleId?.includes("-break-card-") === true);
    const byKey = figures(html);
    expect(cells.length, "anti-vacuity").toBeGreaterThan(0);
    for (const cell of cells) expect(byKey.has(cell.key), cell.key).toBe(true);
    // The side variants draw THEIR sides, not the gallery's: the long names reach the markup, the gallery's own away name does not.
    const longs = cells.filter((c) => c.sideVariant === "long-names");
    expect(longs.length, "anti-vacuity").toBeGreaterThan(0);
    for (const cell of longs) {
      expect(byKey.get(cell.key), cell.key).toMatch(/Royal Winchester|ROYAL WINCHESTER/);
      expect(byKey.get(cell.key), cell.key).not.toMatch(/Ashgrove|ASHGROVE/);
    }
  });

  it("MATCH WON cells air the slab for the winner (with the PENS line after a shoot-out); no other state cell airs a slab", async () => {
    const { cells, html } = await renderGallery((c) => c.stateSampleId !== null);
    const byKey = figures(html);
    let won = 0;
    let pens = 0;
    let none = 0;
    for (const cell of cells) {
      const fig = byKey.get(cell.key)!;
      const slabs = fig.match(/data-testid="overlay-moment"[^>]*data-kind="matchWon"|data-kind="matchWon"[^>]*data-testid="overlay-moment"/g) ?? [];
      if (cell.stateSampleId!.includes("-match-won")) {
        expect(slabs, `${cell.key}: one MATCH WON slab`).toHaveLength(1);
        won++;
        if (cell.stateSampleId!.endsWith("-match-won-shootout")) {
          expect(fig, `${cell.key}: the shoot-out's PENS line`).toContain('data-testid="overlay-moment-pens"');
          pens++;
        }
      } else {
        expect(slabs, `${cell.key}: no MATCH WON slab`).toHaveLength(0);
        none++;
      }
    }
    console.log(`state cells: MATCH WON ${won} (PENS ${pens}), without ${none}`);
    expect(won, "anti-vacuity").toBeGreaterThan(0);
    expect(pens, "anti-vacuity: the shoot-out wins").toBeGreaterThan(0);
    expect(none, "anti-vacuity").toBeGreaterThan(0);
  });
});
