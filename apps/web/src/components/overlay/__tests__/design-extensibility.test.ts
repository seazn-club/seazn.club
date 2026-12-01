// Per-sport overlay T1 (was spec 2026-10-15 §5 / §4.7, R2007 step 2: "adding a template is one entry and one component;
// nothing else changes"). The bar is gone and a sport's look is now its DESIGN: adding one is one row in
// `DESIGN_BY_SPORT`, and nothing else changes.
//
// A throwaway design, declared HERE and nowhere else, has to reach every reader with no other edit: the gallery's cell
// source (and so every e2e sweep, which renders those cells 1:1), the gallery PAGE, and the stage's card layout (a new
// box moves the cards). The page- and stage-level legs mock the designs MODULE so their own `designFor` import carries
// the probe; the mock's `designFor` is the table lookup itself (an own-key row, else the fallback), so what is proven is
// that each reader asks `designFor` rather than naming a design.
//
// The STORED half of the old registry (a stream's saved template id: the picker and retired-id resolution) is not a
// design and keeps its own probe below.
import { beforeAll, describe, expect, it, vi } from "vitest";
import { createElement, isValidElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type * as DesignsModule from "../designs";
import type * as RegistryModule from "../template-registry";
import type { SportDesign } from "../designs/types";

const H = vi.hoisted(() => ({
  probeBox: { x: 1380, y: 54, width: 480, height: 600 },
  // Every design declares a sponsor slot per look (spec 2026-10-27 §3.5; T4's `chip`) — here clear of the probe's box, left side.
  probeSlots: {
    lower_third: { x: 60, y: 810, width: 1000, height: 120 },
    banner: { x: 96, y: 228, width: 560, height: 480 },
    chip: { x: 60, y: 834, width: 560, height: 96 },
  },
  /** The one sport the probe is registered for. */
  sport: "badminton",
}));

vi.mock("../designs", async (importOriginal) => {
  const orig = await importOriginal<typeof DesignsModule>();
  // A design T6+ would add: its own id and boxes, the legacy bug's drawing. The id is cast because T1's design ids are
  // the one literal the shipped table uses.
  const probe: SportDesign = {
    ...orig.LEGACY_BUG_DESIGN,
    id: "probe" as SportDesign["id"],
    sports: [H.sport],
    sceneCardSafeArea: H.probeBox,
    sponsorSlots: H.probeSlots,
  };
  const table: Readonly<Record<string, SportDesign>> = { ...orig.DESIGN_BY_SPORT, [H.sport]: probe };
  return {
    ...orig,
    DESIGN_BY_SPORT: table,
    designFor: (sportKey: string): SportDesign => (Object.hasOwn(table, sportKey) ? table[sportKey]! : orig.LEGACY_BUG_DESIGN),
  };
});

vi.mock("@/lib/admin", () => ({ requireStaff: vi.fn(async () => ({ id: "staff-1", is_staff: true })) }));
vi.mock("@/lib/resolve-locale", () => ({ resolveLocale: vi.fn(async () => "en") }));
vi.mock("@/server/overlay/gallery-snapshots", async (importOriginal) => {
  const orig = await importOriginal<typeof import("@/server/overlay/gallery-snapshots")>();
  return { ...orig, galleryResultVariants: vi.fn(() => []) };
});

let D: typeof DesignsModule;
let REAL: typeof DesignsModule;

beforeAll(async () => {
  D = await import("../designs");
  // The REAL module, unmocked: the shipped table, with no probe row.
  REAL = await vi.importActual<typeof DesignsModule>("../designs");
});

const VARIANTS = [{ status: "walkover", sportKey: "badminton" }];

describe("a throwaway design reaches every reader with no other edit", () => {
  it("premise: the probe is the mocked table's row for its sport, and the real table has no such row", () => {
    expect(D.designFor(H.sport).id).toBe("probe");
    expect(D.designFor("cricket").id, "every other sport keeps its shipped design").toBe(REAL.designFor("cricket").id);
    expect(REAL.designFor(H.sport).id).not.toBe("probe");
  });

  it("the gallery's cell source: the probe's sport carries the probe design on every cell, and no other sport does", async () => {
    const { galleryCells, GALLERY_CAROUSEL_SPORTS, GALLERY_MOMENT_SAMPLES, GALLERY_SNAPSHOT_KINDS, GALLERY_SPONSOR_FACE_SPORTS, GALLERY_SPONSOR_CARDS } =
      await import("../gallery-matrix");
    const { OVERLAY_SCENES, SPONSOR_CAROUSEL_SCENES } = await import("../overlay-scenes");
    const all = galleryCells(D.designFor, VARIANTS);
    const cells = all.filter((c) => c.designId === "probe");
    const firing = OVERLAY_SCENES.filter((s) => s.momentsFire).length;
    const samples = GALLERY_MOMENT_SAMPLES.filter((s) => s.sportKey === H.sport).length;
    const plain = cells.filter((c) => c.momentSampleId === null && c.resultStatus === null && c.sponsorSlot === null && !c.carousel && !c.lockup && c.cardSampleId === null);
    // T8: the probe's sport gets its lockup cell on the probe design too — one per sport, whatever the design.
    const lockup = cells.filter((c) => c.lockup);
    expect(lockup, "T8: one lockup cell, on the probe").toHaveLength(1);
    const moment = cells.filter((c) => c.momentSampleId !== null);
    const variant = cells.filter((c) => c.resultStatus !== null);
    const sponsor = cells.filter((c) => c.sponsorSlot !== null);
    const carousel = cells.filter((c) => c.carousel);
    const carouselScenes = OVERLAY_SCENES.filter((s) => SPONSOR_CAROUSEL_SCENES.includes(s.id)).length;
    expect(plain).toHaveLength(OVERLAY_SCENES.length * GALLERY_SNAPSHOT_KINDS.length);
    expect(moment).toHaveLength(samples * firing);
    expect(variant).toHaveLength(VARIANTS.length);
    const faces = (GALLERY_SPONSOR_FACE_SPORTS as readonly string[]).includes(H.sport) ? GALLERY_SPONSOR_CARDS.length : 1;
    expect(sponsor.map((c) => c.sponsorSlot).sort()).toEqual(Object.keys(H.probeSlots).flatMap((k) => Array(faces).fill(k)).sort());
    expect(carousel).toHaveLength((GALLERY_CAROUSEL_SPORTS as readonly string[]).includes(H.sport) ? carouselScenes : 0);
    expect(samples * firing, "anti-vacuity: the probe's sport has firing moment samples").toBeGreaterThan(0);
    for (const c of cells) expect(c.sportKey, c.key).toBe(H.sport);
    // Every one of the sport's cells moved to the probe — none was left on the design it had.
    expect(all.filter((c) => c.sportKey === H.sport && c.designId !== "probe")).toEqual([]);
    for (const c of cells) expect(c.key.startsWith("probe|"), c.key).toBe(true);
    console.log(
      `probe cells: ${cells.length} (plain ${plain.length}, moment ${moment.length}, variant ${variant.length}, sponsor ${sponsor.length}, carousel ${carousel.length})`,
    );
  });

  it("…and without the row, no probe cell (the cell source reads its ARGUMENT, not a module's table)", async () => {
    const { galleryCells } = await import("../gallery-matrix");
    const shipped = galleryCells(REAL.designFor, VARIANTS);
    expect(shipped.length, "anti-vacuity").toBeGreaterThan(0);
    expect(shipped.filter((c) => c.designId === "probe")).toHaveLength(0);
  });

  it("the gallery PAGE hands the client exactly galleryCells(designFor, variants) — so every e2e sweep sees the probe", async () => {
    const { galleryCells } = await import("../gallery-matrix");
    const { OverlayGallery } = await import("@/app/admin/overlay-gallery/overlay-gallery");
    const { default: Page } = await import("@/app/admin/overlay-gallery/page");
    const tree = (await Page({ searchParams: Promise.resolve({}) })) as ReactElement;
    const gallery = findElement(tree, (el) => el.type === OverlayGallery);
    expect(gallery, "the page renders an <OverlayGallery>").toBeDefined();
    const cells = (gallery!.props as { cells: { designId: string; sportKey: string }[] }).cells;
    const probe = cells.filter((c) => c.designId === "probe");
    expect(probe.length, "the probe's cells reach the page").toBeGreaterThan(0);
    for (const c of probe) expect(c.sportKey).toBe(H.sport);
    expect(cells).toEqual(galleryCells(D.designFor, []));
  });

  it("a new box moves the cards: the stage lays the card out in the probe's region, clear of the probe's box", async () => {
    const { cardRegionFor } = await import("../canvas-geometry");
    const region = cardRegionFor(H.probeBox);
    expect(region).not.toBeNull();
    const r = region!;
    const b = H.probeBox;
    const apart = r.x >= b.x + b.width || r.x + r.width <= b.x || r.y >= b.y + b.height || r.y + r.height <= b.y;
    expect(apart, `${JSON.stringify(r)} intersects ${JSON.stringify(b)}`).toBe(true);
    expect(r, "the probe's region differs from the legacy bug's").not.toEqual(cardRegionFor(REAL.LEGACY_BUG_DESIGN.sceneCardSafeArea));

    // The stage reads the box off `designFor(sportKey)` — the probe's sport gets the probe's region, another sport not.
    const { OverlayStage } = await import("../overlay-stage");
    const { decidedOutcomeTemplates } = await import("@/lib/scoring-vocab");
    const canvasStyleOf = (sportKey: string) =>
      /data-testid="ovl-root"[^>]*style="([^"]*)"/.exec(
        renderToStaticMarkup(
          createElement(OverlayStage, {
            fixtureId: "f1",
            initial: { status: "scheduled", summary: null, outcome: null, lastSeq: null, venueTz: "UTC" },
            realtime: false,
            sportKey,
            sides: [
              { id: "home", name: "Home" },
              { id: "away", name: "Away" },
            ],
            startLabel: null,
            dict: {},
            decidedTemplates: decidedOutcomeTemplates((k) => k),
            snapshotOnly: true,
          }),
        ),
      )?.[1] ?? "";
    expect(canvasStyleOf(H.sport)).toContain(`--ovl-card-x:${r.x}px`);
    expect(canvasStyleOf(H.sport)).toContain(`--ovl-safe-x:${b.x}px`);
    expect(canvasStyleOf("cricket"), "another sport keeps its own box").not.toContain(`--ovl-safe-x:${b.x}px`);
  });
});

describe("the stored half: a stream's saved template id (no design involved)", () => {
  let A: typeof RegistryModule;
  let REG: RegistryModule.TemplateRegistry;
  let RETIRED: RegistryModule.TemplateRegistry;
  beforeAll(async () => {
    A = await import("../template-registry");
    const probe: RegistryModule.OverlayTemplateDef<string> = { id: "probe", labelKey: "stream.tab.bug", sports: ["badminton"] };
    REG = { ...A.OVERLAY_TEMPLATES, probe };
    RETIRED = { ...REG, gone: { ...probe, id: "gone", retired: { replacedBy: "probe" } } };
  });

  it("the picker: offered to badminton (last, registry order), never to cricket", () => {
    const badminton = A.templatesForSportFrom(REG, "badminton").map((t) => t.id);
    expect(badminton[badminton.length - 1]).toBe("probe");
    expect(A.templatesForSportFrom(REG, "cricket").map((t) => t.id)).not.toContain("probe");
  });

  it("a retired id resolves to its replacement (a stored choice), and the picker hides it", () => {
    expect(A.resolveTemplateFrom(RETIRED, "gone", "badminton", "bug").id).toBe("probe");
    expect(A.templatesForSportFrom(RETIRED, "badminton").map((t) => t.id)).not.toContain("gone");
  });
});

/** Depth-first search of a React element tree for the first element `match` accepts. */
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
