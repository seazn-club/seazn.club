import { test, expect, type Page } from "@playwright/test";
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { builtinModules } from "@seazn/engine/sports";
import { signInStaff } from "./overlay-kit";
import { sponsorLinkHost } from "../src/lib/sponsor-clicks";
import { BOX_NAME_MAX_CHARS, teamShortOf } from "../src/lib/public-site";
import { FLOOR_EXCEPTIONS } from "../src/components/overlay/__tests__/_text-floor";
import { SPONSOR_STYLES } from "../src/lib/sponsor-styles";
import { GALLERY_CARD_SAMPLES, GALLERY_SIDE_VARIANTS, GALLERY_SPONSOR_FACE_SPORTS, GALLERY_STATE_SAMPLES, galleryCells, type GalleryCardKind, type GalleryCell } from "../src/components/overlay/gallery-matrix";
import { reconnectingFeedFor } from "../src/components/overlay/core/phase";
import type { OverlayHost } from "../src/components/overlay/live/overlay-live-transport";
import { SPONSOR_STYLE_BY_TIER } from "../src/lib/sponsor-plan";
import { SPONSOR_TIERS } from "../src/lib/sponsor-tiers";
import { MATCH_ELAPSED_CAP_MS } from "../src/components/overlay/use-match-elapsed";
import { designFor } from "../src/components/overlay/designs";
import { CLOCK_GOAL_FOOTBALL, CLOCK_GOAL_HOCKEY, CLOCK_GOAL_ICEHOCKEY } from "../src/components/overlay/designs/clock-goal/clock-goal-design";
import { SET_BADMINTON, SET_TABLETENNIS, SET_TENNIS, SET_VOLLEYBALL } from "../src/components/overlay/designs/set/set-design";
import { OTHER_CARROM, OTHER_CHESS, OTHER_GENERIC } from "../src/components/overlay/designs/other/other-design";
import { CRICKET_DESIGN, PLATE_TOP_PX, SCENE_FLOOR_PX, TAG_BOTTOM_PX } from "../src/components/overlay/designs/cricket/cricket-design";
import { FIT_FLOOR } from "../src/components/overlay/designs/cricket/fit";
import { cardRegionFor } from "../src/components/overlay/canvas-geometry";
import { RESULT_RUNG_NAMES } from "../src/components/overlay/result-ladder";
import { NAME_MAX_CHARS } from "../src/components/overlay/designs/shared/names";
import { resultLadderBudgetMs, resultLadderLoads } from "./helpers/overlay-gallery-budget";

// THE STAFF OVERLAY GALLERY (R2007; spec 2026-10-15 §4.5 and §4.8). Every sport's design × scene × state, every
// moment sample and every Result-card variant, drawn through the shared preview render — and this spec reads the
// RENDERED page against the floors and the layout the design declares (per-sport overlay T1: one design per sport,
// `designs/index.ts`; the bar template and its checks are gone):
//   1. render fidelity      every cell the page declares is drawn, each with exactly one overlay root
//   2. text floor           every visible text element in every cell computes ≥ 30 px (D9), bar ONE named exemption:
//                           the title lockup's PRESENTED BY label, exactly 20 px (owner ruling 2026-12-04, read off
//                           `_text-floor.ts`'s allow-list, never retyped here)
//   2b. priority            a chase/result line ellipsises only when it alone fills its row (§4)
//   (3. bar lift            DELETED with the bar, per-sport overlay T1 — the sponsor slots' lift is check 9's)
//   4. safe area            each design stays inside its declared box; every card stays out of it (G2), and fits
//                           its region without clipping, a wrapped tile score or a pill cut at its first letter; the
//                           slate's brand stays out of the design's box and off its own card; and R14 (T1 Step 9b):
//                           every cell draws exactly one Seazn watermark, top-right 48/36, clear of every
//                           card region, the design's box and the card
//   5. slab placement       each moment cell draws its slab in exactly one of its own design's slots, and nowhere else
//   6. no transport         the previews never fetch or subscribe (`snapshotOnly`)
//   7. frames               `?frame=844` / `?frame=390` render each preview at that width
//   8. figures              no crease figure or ball glyph is ellipsised, clipped or out of its entry, at every frame,
//                           and the striker's mark leads its name (review a and confirm pass, PR #974)
//   8b. squeeze             with every batter and bowler name on the cricket strip made hostile, it shrinks to FIT_FLOOR,
//                           ellipses, and every figure still sits whole inside its own entry
//   4c. Result card         every Result card fits by its measured headline ladder (owner ruling 1, 2026-10-19): every
//                           locale × every `fixture.decidedBy.*` sentence with a 43-character winner, through the real
//                           producer (the gallery's stress mode); never clamped, nothing hidden, each rung only when
//                           the one before does not fit on one line; the forced sentence on EVERY card that names a
//                           winner, naming the side the outcome credits by that side's own code
//   4d. side codes          two sides sharing a three-letter prefix (Harlow v Harrow) read two different codes on every
//                           sport's design — the bug, the tiles and the short Result rung — and each side ONE code
//                           everywhere (the public site's `disambiguatedShorts`, owner 2026-10-19), every engine sport
//                           drawn by exactly one design; and the widest four-letter codes the ladder mints (WOME, TOWN;
//                           WWWW, MMMM, ÆÆÆÆ, ØØØØ) fit the bug's code column and the tiles, at 1920, 844 and 390
//                           (#987 confirm pass N2 / M6)
//   4e. match timer         R25 (per-sport overlay T1 Step 9a): the timer sits whole in the bug header beside the
//                           longest period label each locale writes — every locale × every non-clock sport the
//                           legacy bug draws, an `h:mm:ss` reading through the real timer (`?elapsed=`); and, for the
//                           set design, the unit over the timer in the orange cell (`st-head` / `st-head-2`), neither
//                           row cut and the cell inside the declared safe area
//   9. sponsor slots        R4 S7 (spec 2026-10-27 §3.5): every sport × slot its design declares draws the
//                           real planner's card in that declared slot — clear of the scorebug's declared box, ≥ 150 px
//                           off the floor, every text ≥ 30 px, nothing overflowing the card, the 43-character name
//                           ellipsised (lower third, and T4's partner chip) or clamped at two lines (the legacy bug's
//                           banner; the clock-and-goal and set designs draw every name on one line, the banner too) inside
//                           it, on every look (`SPONSOR_STYLES`: since per-sport overlay T4 any tier airs in any
//                           sport, so every design declares a slot per look); and the scene
//                           carousel's card sits in the banner slot, clear of the scene's match card
//  10. cards and lockup     per-sport overlay T8: every card cell draws exactly its own card (the cricket design's over, batter
//                           and innings cards and the toss, each raised by the stage's own producer over its own state) and
//                           no other; every lockup cell draws the title sponsor's lockup inside the design's `lockupBox`
// The cells are `galleryCells(designFor, …)` — the gallery's one cell source — so a design or scene added to its table
// is swept here with no edit. Every check prints its count, and zero checked fails it. The per-check
// verdicts are `expect.soft`, so one run reports EVERY check that fails rather than stopping at the first.
//
// /admin is staff-only and desktop-only (owner, 2026-09-28): 1280 only, no phone widths.
// PARALLEL-SAFE: a fresh staff user of its own — the shared Pro owner's staff bit is never borrowed.

const CANVAS_W = 1920;
const CANVAS_H = 1080;
const TEXT_FLOOR_PX = 30; // spec §4.5 (D9)
/** The ONE exemption from the 30 px floor, in EVERY design (owner ruling 2026-12-04: the lockup's PRESENTED BY label, exactly 20 px). Read off the allow-list the unit
 *  tests hold (`overlay/__tests__/_text-floor.ts`) - the selector and the size are never retyped in this spec, so the two cannot drift apart. */
const FLOOR_EXCEPTION: { readonly selector: string; readonly px: number } = ((): { selector: string; px: number } => {
  if (FLOOR_EXCEPTIONS.length !== 1) throw new Error(`premise: the 30 px floor has exactly ONE exception (the allow-list holds ${FLOOR_EXCEPTIONS.length})`);
  const [only] = FLOOR_EXCEPTIONS;
  return { selector: only!.selector, px: only!.px };
})();
const BAR_BOTTOM_MIN_PX = 150; // spec §4.5 (D9) — the bar's lift once; check 9 still holds every sponsor card to it
/** Sub-pixel rounding of a box scaled ×0.5 and read back. */
const TOL = 1.5;

// PER-SPORT OVERLAY T6b STEP 5 (the switch): `designs/index.ts` maps cricket to CRICKET_DESIGN; groups 1-2 G4b maps football,
// hockey and ice hockey to the clock-and-goal design (CLOCK_GOAL_*); G5b maps tennis, badminton, table tennis and volleyball to the
// set design (SET_*); group 3 H6-H8 map carrom, generic and chess to the "other" design (OTHER_*).
// `data-design` is "default" for EVERY design, so a design is told apart by SPORT (`designFor`) and by the DOM it draws
// (`cricket-design`, `ovl-design-clock-goal`, `ovl-design-set` or `ovl-design-other`) — and the two must agree, or the switch is inert. Every check below
// reads each design family through its own DOM, counted APART: a sweep that reaches zero rows of a family fails, so one family's rows can never stand in
// for another's.
const ENGINE_SPORTS = builtinModules.map((m) => m.key);
/** The over the gallery plays (`GALLERY_PRESET.cricket` is "t20"): the engine's own `ballsPerOver` for that variant, never typed here. */
const BALLS_PER_OVER = ((): number => {
  const cricket = builtinModules.find((m) => m.key === "cricket");
  if (cricket === undefined) throw new Error("the engine has no cricket module");
  const cfg = cricket.configSchema.parse(cricket.variants.t20) as { ballsPerOver: number };
  if (!Number.isInteger(cfg.ballsPerOver) || cfg.ballsPerOver < 2) throw new Error(`premise: the t20 over is ${cfg.ballsPerOver} balls`);
  return cfg.ballsPerOver;
})();
const CRICKET_SPORTS = ENGINE_SPORTS.filter((k) => designFor(k) === CRICKET_DESIGN);
/** The sports the clock-and-goal design draws (groups 1-2 G4b), read off the registry, never listed here. */
const CLOCK_GOAL_DESIGNS = [CLOCK_GOAL_FOOTBALL, CLOCK_GOAL_HOCKEY, CLOCK_GOAL_ICEHOCKEY];
const CLOCK_GOAL_SPORTS = ENGINE_SPORTS.filter((k) => CLOCK_GOAL_DESIGNS.includes(designFor(k)));
/** The sports the set design draws (groups 1-2 G5b), read off the registry, never listed here. */
const SET_DESIGNS = [SET_TENNIS, SET_BADMINTON, SET_TABLETENNIS, SET_VOLLEYBALL];
const SET_SPORTS = ENGINE_SPORTS.filter((k) => SET_DESIGNS.includes(designFor(k)));
/** The sports the "other" design draws (group 3 H6-H8: carrom, generic and chess), read off the registry, never listed here. H12 owns the cells and checks written for it. */
const OTHER_DESIGNS = [OTHER_CARROM, OTHER_GENERIC, OTHER_CHESS];
const OTHER_SPORTS = ENGINE_SPORTS.filter((k) => OTHER_DESIGNS.includes(designFor(k)));
/** Group 3 H12 (check 4e): chess draws NO match timer (R41, R59e: an elapsed time reads as a chess clock); the other two sports of the design carry it in the header strip. */
const UNTIMED_OTHER_SPORTS: readonly string[] = OTHER_SPORTS.filter((k) => k === "boardgame");
const TIMED_OTHER_SPORTS: readonly string[] = OTHER_SPORTS.filter((k) => !UNTIMED_OTHER_SPORTS.includes(k));
const UNREAD_DESIGN_SPORTS = ENGINE_SPORTS.filter(
  (k) =>
    designFor(k) !== CRICKET_DESIGN &&
    !CLOCK_GOAL_DESIGNS.includes(designFor(k)) &&
    !SET_DESIGNS.includes(designFor(k)) &&
    !OTHER_DESIGNS.includes(designFor(k)),
);

/**
 * D9 for cricket (plan T6b "Carried from T6a", orchestrator decision 2026-12-01; the plan's line: "the floor stays 30 px
 * (at 1920) for names, scores and headlines. The owner-approved v4 mock's secondary marks (chip 26.4, balls 26.4, extras
 * 21.6, lockup label 21.6, overs suffix 23) are listed as named exemptions in the gallery check, each pinned to its mock
 * size, not a blanket lower floor" - the lockup label has since become THE one exemption of every design, `FLOOR_EXCEPTION`: 20 px, owner ruling
 * 2026-12-04, held to exactly that and counted apart), plus the mock v5 §5 long-name rule: "every name in a fixed box FITs — type shrinks to a
 * floor of 75 % of its normal size, then one line with an ellipsis". So under the 30 px floor, cricket text is one of:
 *   - a NAMED mark drawn at EXACTLY its pinned size (±0.1 px) — an exemption does not lower the floor, it pins a size;
 *   - FIT-shrunk text whose UNSHRUNK size (read with `--cx-fit` held at 1) is itself ≥ 30 px, or is a named mark's pinned
 *     size, and whose shrink is no deeper than FIT_FLOOR (imported from the design's own `fit.tsx`);
 * and anything else is a violation. Two marks the plan's list does not name are pinned here at the sizes the design's
 * stylesheet declares for them (`.cx-lockup`, "the title lockup's name and monogram"): the lockup name (26.4 base, FIT) and
 * its monogram tile's letter (18). They are reported as a finding (T6b-e2e-report.md), not silently added.
 *
 * `inGallery` says whether the gallery's own cells can draw the mark. The extras chip cannot: every cricket cell is the
 * seed-7 random walk's state (`server/overlay/gallery-snapshots.ts`), which bowls no wide or no-ball, so no gallery cell
 * has an extras chip. The mark stays in the table, so the day a cell draws one it is held to 21.6 and never to a blanket
 * floor, but it is exempt from the "was read" guard — which holds every OTHER mark to at least one read.
 */
const CRICKET_TEXT_EXEMPTIONS = [
  { name: "run/ball chip", selector: ".cx-chip:not(.cx-chip--extra)", px: 26.4, inGallery: true },
  { name: "extras chip", selector: ".cx-chip--extra", px: 21.6, inGallery: false },
  { name: "batter balls", selector: '[data-testid="cricket-balls"]', px: 26.4, inGallery: true },
  { name: "overs suffix", selector: ".cx-overs small", px: 23.04, inGallery: true },
  // The label is the one exemption of every design (`FLOOR_EXCEPTION`, from the unit tests' allow-list); cricket's cells also count it here, at its exact size.
  { name: "lockup label", selector: ".cx-lockup .ovl-lockup-label", px: FLOOR_EXCEPTION.px, inGallery: true },
  { name: "lockup name (beyond the plan's list)", selector: ".cx-lockup .ovl-lockup-name", px: 26.4, inGallery: true },
  { name: "lockup monogram (beyond the plan's list)", selector: ".cx-lockup .ovl-lockup-mono", px: 18, inGallery: true },
] as const;

interface FloorArgs {
  /** A selector for the boxes whose descendants are read, per cell root; null reads every descendant of the root. */
  scope: string | null;
  visibleOnly: boolean;
  floor: number;
  fitFloor: number;
  exempt: readonly { name: string; selector: string; px: number; inGallery: boolean }[];
  cricketSports: readonly string[];
  /** The ONE exemption from the floor, in every design: an element matching `selector` must compute EXACTLY `px` (±0.1), not more and not less. null reads none. */
  exception: { selector: string; px: number } | null;
}
interface FloorRead {
  key: string;
  sport: string;
  /** Text elements read. */
  checked: number;
  violators: string[];
  /** How many of them passed as ≥ the floor, as FIT-shrunk (cricket only), and as each named exemption (cricket only). */
  atFloor: number;
  fit: number;
  exempt: Record<string, number>;
  /** How many text elements were read under the ONE exemption (`exception` in the args), each at exactly its size. */
  exception: number;
}

/**
 * The text floor, read off the RENDERED page, per cell (checks 2 and 9). Self-contained (run through `page.evaluate`).
 * A text must compute ≥ `floor`. A cricket cell's text goes through the rule on
 * `CRICKET_TEXT_EXEMPTIONS`' doc comment: ≥ the floor, else a named mark at its exact pinned size, else FIT-shrunk
 * (its unshrunk size read by holding the nearest inline `--cx-fit` at 1 for one synchronous read, then restoring it).
 */
function probeTextFloor(a: FloorArgs): FloorRead[] {
  const reads: FloorRead[] = [];
  const baseSizeOf = (el: HTMLElement): number => {
    const holder = el.closest<HTMLElement>('[style*="--cx-fit"]');
    if (holder === null) return parseFloat(getComputedStyle(el).fontSize);
    const was = holder.style.getPropertyValue("--cx-fit");
    holder.style.setProperty("--cx-fit", "1");
    const base = parseFloat(getComputedStyle(el).fontSize);
    holder.style.setProperty("--cx-fit", was);
    return base;
  };
  for (const cell of document.querySelectorAll<HTMLElement>("[data-gallery-cell]")) {
    const root = cell.querySelector<HTMLElement>('[data-testid="ovl-root"]');
    const read: FloorRead = { key: cell.dataset.galleryCell ?? "", sport: cell.dataset.sport ?? "", checked: 0, violators: [], atFloor: 0, fit: 0, exempt: {}, exception: 0 };
    reads.push(read);
    if (!root) continue;
    const cricket = a.cricketSports.includes(read.sport);
    const scopes = a.scope === null ? [root] : [...root.querySelectorAll<HTMLElement>(a.scope)];
    for (const scope of scopes) {
      for (const el of scope.querySelectorAll<HTMLElement>("*")) {
        const ownText = [...el.childNodes].some((n) => n.nodeType === Node.TEXT_NODE && (n.textContent ?? "").trim() !== "");
        if (!ownText) continue;
        if (a.visibleOnly && !el.checkVisibility({ visibilityProperty: true, checkVisibilityCSS: true } as CheckVisibilityOptions)) continue;
        read.checked++;
        const size = parseFloat(getComputedStyle(el).fontSize);
        const what = `${el.className || el.tagName} ${size}px "${(el.textContent ?? "").trim().slice(0, 32)}"`;
        // The ONE exemption (owner ruling 2026-12-04): held to EXACTLY its size, so a label that drifts up toward the floor or down is a violator.
        if (a.exception !== null && el.matches(a.exception.selector)) {
          if (Math.abs(size - a.exception.px) > 0.1) {
            read.violators.push(`${what} (the one exemption is exactly ${a.exception.px}px)`);
            continue;
          }
          read.exception++;
          // Cricket's table also names this mark: count it there too, so that mark's own "was read" guard keeps its teeth.
          const named = cricket ? a.exempt.find((e) => el.matches(e.selector)) : undefined;
          if (named !== undefined) read.exempt[named.name] = (read.exempt[named.name] ?? 0) + 1;
          continue;
        }
        if (size >= a.floor) {
          read.atFloor++;
          continue;
        }
        if (!cricket) {
          read.violators.push(what);
          continue;
        }
        const named = a.exempt.find((e) => el.matches(e.selector));
        if (named !== undefined && Math.abs(size - named.px) <= 0.1) {
          read.exempt[named.name] = (read.exempt[named.name] ?? 0) + 1;
          continue;
        }
        const base = baseSizeOf(el);
        const baseOk = base >= a.floor - 0.05 || (named !== undefined && Math.abs(base - named.px) <= 0.1);
        if (size < base - 0.05 && baseOk && size >= a.fitFloor * base - 0.05) {
          read.fit++;
          if (named !== undefined) read.exempt[`${named.name}, FIT-shrunk`] = (read.exempt[`${named.name}, FIT-shrunk`] ?? 0) + 1;
          continue;
        }
        read.violators.push(`${what} (unshrunk ${base}px)`);
      }
    }
  }
  return reads;
}

interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

interface CellProbe {
  key: string;
  /** The cell's `data-design` (was `data-template` before the per-sport overlay T1). "default" for EVERY design now. */
  design: string;
  /** The cell's sport (`data-sport`), and the DOM it actually drew: a design family's root, or none. */
  sport: string;
  drawn: "cricket" | "clock-goal" | "set" | "other" | "none";
  snapshot: string;
  /** The cell's scene (`data-scene`), the host its preview draws as (`data-host`; the gallery's is a browser source), and the
   *  stale-score markers (`ovl-stale`) it draws: the Reconnecting scene's card is dropped on a host that keeps its video. */
  scene: string;
  host: string;
  stale: number;
  moment: string;
  resultStatus: string;
  safeArea: Box;
  roots: number;
  /** 1 — the caption's parts (state, scene), as a staff member reads them. */
  captionParts: string[];
  textChecked: number;
  violators: string[];
  /** 2 — cricket's reads of the floor (see `probeTextFloor`): ≥ floor, FIT-shrunk, and per named exemption. */
  atFloor: number;
  fit: number;
  exempt: Record<string, number>;
  /** 2 — text elements read under the ONE exemption (the lockup's PRESENTED BY label, exactly 20 px). */
  exception: number;
  templateBox: Box | null;
  cardBox: Box | null;
  /** 4 — cricket only: the raised plate's box (its top is `PLATE_TOP_PX`; the strip alone is the declared safe area). */
  plateBox: Box | null;
  /** 4 — cricket only: the scene WRAPPER's box (`[data-testid="cricket-scene"]`), the element the floor trim and the match tag's
   *  floor are declared on. The card's own box says nothing about them until a card is tall enough to reach them. */
  sceneBox: Box | null;
  /** 4 — R14 (per-sport overlay T1 Step 9b): the core's one Seazn mark (`core/watermark.tsx`), top-right on EVERY
   *  cell, clear of every card region, the design's declared box and the match card. */
  markBox: Box | null;
  marks: number;
  /** 4b — the card's own fit: content it clips, a score that wraps in its tile, a pill whose first letter is cut. */
  cardFit: string[];
  pillsChecked: number;
  /** 5 — every moment slot's class list, for the message. */
  slotClasses: string[];
  /** 5 — the clock-and-goal design's `.cg-moment-slot` boxes holding a slab, and slabs anywhere in the root. */
  clockGoalSlotsWithSlab: number;
  /** 5 — the set design's `.st-moment-slot` boxes holding a slab (groups 1-2 G5b). */
  setSlotsWithSlab: number;
  slabs: number;
  /** 5 — cricket's moment: `cricket-moment` elements, its stage (`.cx-event`) holding one, its id and kind, the root's
   *  on-air id, and any legacy slab drawn beside it. */
  cricketMoments: number;
  cricketStages: number;
  cricketMomentId: string;
  cricketMomentKind: string;
  onair: string;
  previewWidth: number;
}

/** Opens the gallery with `query`. The page's own default (no `?sport=`) is ONE sport, badminton (owner, 2026-12-07: the whole page is a heavy
 *  load), so a caller that names no sport gets `sport=all` here — every sweep that reads every sport keeps reading every sport; a caller that
 *  names its own (`?sport=football`, check 4c's lists) is passed through untouched. */
async function openGallery(page: Page, query = ""): Promise<number> {
  const asked = /(^|[?&])sport=/.test(query) ? query : `${query === "" ? "?" : `${query}&`}sport=all`;
  const res = await page.goto(`/admin/overlay-gallery${asked}`);
  expect(res?.status(), `/admin/overlay-gallery${asked}`).toBe(200);
  const root = page.locator('[data-testid="overlay-gallery"]');
  await expect(root).toHaveCount(1, { timeout: 60_000 });
  const declared = Number(await root.getAttribute("data-cell-count"));
  expect(declared, "anti-vacuity: the page declares cells").toBeGreaterThan(0);
  await expect(page.locator("[data-gallery-cell]")).toHaveCount(declared, { timeout: 60_000 });
  return declared;
}

/** Everything checks 1, 2b, 4 and 5 read, per cell, in canvas px (the preview's scale divided back out). The text floor (2)
 *  is `probeTextFloor`'s, merged in by the caller. */
async function probeCells(page: Page): Promise<CellProbe[]> {
  return page.evaluate(
    ({ canvasW }) => {
      const union = (rects: DOMRect[]): DOMRect | null => {
        const real = rects.filter((r) => r.width > 0 && r.height > 0);
        if (real.length === 0) return null;
        const left = Math.min(...real.map((r) => r.left));
        const top = Math.min(...real.map((r) => r.top));
        const right = Math.max(...real.map((r) => r.right));
        const bottom = Math.max(...real.map((r) => r.bottom));
        return new DOMRect(left, top, right - left, bottom - top);
      };
      return [...document.querySelectorAll<HTMLElement>("[data-gallery-cell]")].map((cell) => {
        const roots = cell.querySelectorAll('[data-testid="ovl-root"]');
        const root = roots[0] as HTMLElement | undefined;
        const sport = cell.dataset.sport ?? "";
        const base = {
          key: cell.dataset.galleryCell ?? "",
          design: cell.dataset.design ?? "",
          sport,
          snapshot: cell.dataset.snapshot ?? "",
          scene: cell.dataset.scene ?? "",
          host: cell.querySelector<HTMLElement>('[data-testid="ovl-preview"]')?.dataset.host ?? "",
          stale: cell.querySelectorAll('[data-testid="ovl-stale"]').length,
          moment: cell.dataset.moment ?? "",
          resultStatus: cell.dataset.resultStatus ?? "",
          safeArea: JSON.parse(cell.dataset.safeArea ?? "null"),
          roots: roots.length,
          captionParts: [...cell.querySelectorAll("figcaption > span")].map((s) => (s.textContent ?? "").trim()),
          previewWidth: cell.querySelector('[data-testid="ovl-preview"]')?.getBoundingClientRect().width ?? 0,
        };
        const none = {
          drawn: "none" as const,
          textChecked: 0,
          violators: [] as string[],
          atFloor: 0,
          fit: 0,
          exempt: {} as Record<string, number>,
          exception: 0,
          templateBox: null,
          cardBox: null,
          plateBox: null,
          sceneBox: null,
          markBox: null,
          marks: 0,
          cardFit: [] as string[],
          pillsChecked: 0,
          slotClasses: [] as string[],
          clockGoalSlotsWithSlab: 0,
          setSlotsWithSlab: 0,
          slabs: 0,
          cricketMoments: 0,
          cricketStages: 0,
          cricketMomentId: "",
          cricketMomentKind: "",
          onair: "",
        };
        if (!root) return { ...base, ...none };
        const canvas = root.getBoundingClientRect();
        const scale = canvas.width / canvasW;
        const toCanvas = (r: DOMRect | null) =>
          r === null
            ? null
            : { x: (r.left - canvas.left) / scale, y: (r.top - canvas.top) / scale, width: r.width / scale, height: r.height / scale };

        // Which design the cell actually drew — by its DOM, not by the registry the caller will hold it to.
        const cricketRoot = root.querySelector<HTMLElement>('[data-testid="cricket-design"]');
        const clockGoalRoot = root.querySelector<HTMLElement>('[data-testid="ovl-design-clock-goal"]');
        const setRoot = root.querySelector<HTMLElement>('[data-testid="ovl-design-set"]');
        const otherRoot = root.querySelector<HTMLElement>('[data-testid="ovl-design-other"]');
        const drawn =
          cricketRoot !== null
            ? ("cricket" as const)
            : clockGoalRoot !== null
              ? ("clock-goal" as const)
              : setRoot !== null
                ? ("set" as const)
                : otherRoot !== null
                  ? ("other" as const)
                  : ("none" as const);

        // 4 — the design's own elements and the card. The bug's: the `display: contents` wrapper's children. Cricket's: its
        // strip (the declared `sceneCardSafeArea` IS the strip's box) and, apart, the raised plate that stands above it.
        const strip = root.querySelector<HTMLElement>('[data-testid="cricket-strip"]');
        const plate = root.querySelector<HTMLElement>('[data-testid="cricket-plate"]');
        // The clock-and-goal design's scorebug box is what its declared `sceneCardSafeArea` holds: the bug, the match tag beside it and
        // the title lockup under it. The break card, the timers, the tracker and the slab live below that band, by design.
        const templateBox =
          drawn === "cricket"
            ? toCanvas(strip ? strip.getBoundingClientRect() : null)
            : drawn === "clock-goal"
              ? toCanvas(
                  union(
                    ['[data-testid="cg-bug"]', '[data-testid="ovl-match-tag"]', '[data-testid="ovl-lockup-slot"]']
                      .flatMap((sel) => [...clockGoalRoot!.querySelectorAll<HTMLElement>(sel)])
                      .map((el) => el.getBoundingClientRect()),
                  ),
                )
              : drawn === "set"
                ? // The set design's declared `sceneCardSafeArea` is the box and the title lockup under it (`safeAreaOf`): the match tag
                  // and the break items stand beside and clear of that band by design (`set-cards.css`), so they are not part of it.
                  toCanvas(
                    union(
                      ['[data-testid="st-box"]', '[data-testid="ovl-lockup-slot"]']
                        .flatMap((sel) => [...setRoot!.querySelectorAll<HTMLElement>(sel)])
                        .map((el) => el.getBoundingClientRect()),
                    ),
                  )
                : drawn === "other"
                  ? // The "other" design's declared `sceneCardSafeArea` is the box (its header strip and rows) and the title lockup under it; the match tag, the slab and the toss card stand clear of that band.
                    toCanvas(
                      union(
                        ['[data-testid="ot-box"]', '[data-testid="ovl-lockup-slot"]']
                          .flatMap((sel) => [...otherRoot!.querySelectorAll<HTMLElement>(sel)])
                          .map((el) => el.getBoundingClientRect()),
                      ),
                    )
                  : toCanvas(null);
        const plateBox = drawn === "cricket" && plate ? toCanvas(plate.getBoundingClientRect()) : null;
        const card = root.querySelector<HTMLElement>('[data-testid="ot-sc-card"], [data-testid="cricket-scene-card"], [data-testid="gs-scene-card"]');
        const cardBox = card ? toCanvas(card.getBoundingClientRect()) : null;
        const scene = drawn === "cricket" ? root.querySelector<HTMLElement>('[data-testid="cricket-scene"]') : null;
        const sceneBox = scene ? toCanvas(scene.getBoundingClientRect()) : null;
        const marks = root.querySelectorAll<HTMLElement>('[data-testid="ovl-watermark"]');
        const markBox = marks[0] ? toCanvas(marks[0].getBoundingClientRect()) : null;
        // 4b — a card that fits its region by clipping is not a fit (every plate is overflow: hidden, max-height 100%): its own overflow, then
        // cricket's total whole (never wrapped, never ellipsised: a figure is the fact the card exists for); the context line and the status
        // word with their first letter whole. The other design's plate is read by the clip test alone here (its text boxes are Fit boxes: check 4c).
        const cardFit: string[] = [];
        let pillsChecked = 0;
        const firstLetterCut = (host: HTMLElement): boolean => {
          const text = [...host.childNodes].find((n) => n.nodeType === Node.TEXT_NODE && (n.textContent ?? "").trim() !== "");
          if (!text) return false;
          const range = document.createRange();
          range.setStart(text, 0);
          range.setEnd(text, 1);
          return range.getBoundingClientRect().left < host.getBoundingClientRect().left - 1;
        };
        if (card) {
          if (card.scrollHeight > card.clientHeight + 1) cardFit.push(`card clips ${card.scrollHeight - card.clientHeight}px of content`);
          for (const fig of card.querySelectorAll<HTMLElement>('[data-testid="cricket-scene-figure"]')) {
            if (fig.scrollWidth > fig.clientWidth + 1) cardFit.push(`total is cut: "${(fig.textContent ?? "").slice(0, 24)}" (${fig.scrollWidth} in ${fig.clientWidth})`);
          }
          for (const score of card.querySelectorAll<HTMLElement>('[data-testid="cricket-scene-score"]')) {
            const cs = getComputedStyle(score);
            const line = parseFloat(cs.lineHeight) || parseFloat(cs.fontSize) * 1.2;
            if (score.getBoundingClientRect().height / scale > line * 1.5) cardFit.push(`total wraps: "${score.textContent}"`);
          }
          for (const pill of card.querySelectorAll<HTMLElement>('[data-testid="cricket-scene-context"], [data-testid="cricket-scene-kicker"]')) {
            pillsChecked++;
            if (firstLetterCut(pill)) cardFit.push(`context line cuts its first letter: "${(pill.textContent ?? "").slice(0, 24)}"`);
          }
        }

        // 5 — the slots and the slab: counted, so a second slot or a stray slab outside the design's slot is seen. Cricket
        // draws its moment on its own stage (`.cx-event`), once, carrying its id (`data-moment` = `<seq>:<kind>`).
        const slotClasses = [...root.querySelectorAll<HTMLElement>('[data-testid="ovl-moment-slot"]')].map((el) => el.className);
        const clockGoalSlotsWithSlab = [...root.querySelectorAll<HTMLElement>(".cg-moment-slot")].filter(
          (el) => el.querySelector('[data-testid="overlay-moment"]') !== null,
        ).length;
        const setSlotsWithSlab = [...root.querySelectorAll<HTMLElement>(".st-moment-slot")].filter(
          (el) => el.querySelector('[data-testid="overlay-moment"]') !== null,
        ).length;
        const slabs = root.querySelectorAll('[data-testid="overlay-moment"]').length;
        const moments = [...root.querySelectorAll<HTMLElement>('[data-testid="cricket-moment"]')];
        // Cricket's stage IS the moment's element (`cx-event cx-event--<look> cx-phase-<phase>`, `designs/cricket/moments.tsx`):
        // every `.cx-event` in the cell counts, and a moment that is not itself on one is -1 stages (never one).
        const stages = [...root.querySelectorAll<HTMLElement>(".cx-event")];
        const onStage = moments.every((m) => m.classList.contains("cx-event"));
        return {
          ...base,
          drawn,
          textChecked: 0,
          violators: [] as string[],
          atFloor: 0,
          fit: 0,
          exempt: {} as Record<string, number>,
          exception: 0,
          templateBox,
          cardBox,
          plateBox,
          sceneBox,
          markBox,
          marks: marks.length,
          cardFit,
          pillsChecked,
          slotClasses,
          clockGoalSlotsWithSlab,
          setSlotsWithSlab,
          slabs,
          cricketMoments: moments.length,
          cricketStages: onStage ? stages.length : -1,
          cricketMomentId: moments[0]?.dataset.moment ?? "",
          cricketMomentKind: moments[0]?.dataset.kind ?? "",
          onair: root.dataset.onair ?? "",
        };
      });
    },
    { canvasW: CANVAS_W },
  );
}

/** Checks 1–5's per-cell reads: `probeCells`' with the text floor merged in. */
async function readCells(page: Page): Promise<CellProbe[]> {
  const cells = await probeCells(page);
  const floor = await page.evaluate(probeTextFloor, {
    scope: null,
    visibleOnly: true,
    floor: TEXT_FLOOR_PX,
    fitFloor: FIT_FLOOR,
    exempt: CRICKET_TEXT_EXEMPTIONS,
    cricketSports: CRICKET_SPORTS,
    exception: FLOOR_EXCEPTION,
  });
  expect(floor.map((f) => f.key), "the floor probe reads the same cells, in the same order").toEqual(cells.map((c) => c.key));
  return cells.map((c, i) => {
    const f = floor[i]!;
    return { ...c, textChecked: f.checked, violators: f.violators, atFloor: f.atFloor, fit: f.fit, exempt: f.exempt, exception: f.exception };
  });
}

const inside = (b: Box, area: Box) =>
  b.x >= area.x - TOL &&
  b.y >= area.y - TOL &&
  b.x + b.width <= area.x + area.width + TOL &&
  b.y + b.height <= area.y + area.height + TOL;
const intersects = (a: Box, b: Box) =>
  a.x + TOL < b.x + b.width && b.x + TOL < a.x + a.width && a.y + TOL < b.y + b.height && b.y + TOL < a.y + a.height;
const fmt = (b: Box | null) => (b === null ? "none" : `{x:${b.x.toFixed(1)}, y:${b.y.toFixed(1)}, w:${b.width.toFixed(1)}, h:${b.height.toFixed(1)}}`);

/**
 * Check 4d's fit sweep (#987 confirm pass N2 / M6): name pairs whose codes — resolved by the REAL producer, the public
 * site's pair rule through the gallery's `?name=` / `?away=` — are the widest four-letter codes on air. The two real
 * cases are the review's own (fontkit, Barlow Condensed SemiBold 48 px, against the bug's 96 px column): WOME 100.4 and
 * TOWN 99.1. The other two are the face's widest capitals, four of each (Æ 35.3, W 31.9, Ø 28.7, M 25.8 px a glyph):
 * a code made of them is the worst any four-letter code can be, so a fit that holds here holds for every code the
 * ladder can mint in a Latin script. `codes` is the premise (each pair resolves to its widest code), checked off the
 * page before anything is measured — never the verdict.
 *
 * R51 (groups 1-2 G2b): the widest thing on air is no longer a four-letter code but a LABEL — a team's own name up to
 * `BOX_NAME_MAX_CHARS` (8) code points. "St. Ives" is eight code points and so now airs whole (`ST. IVES`, against its
 * rival's code), and the last two rows are the face's widest capitals EIGHT times over (the bug's column widens to hold
 * them at the 30 px text floor). Their lengths are built from the constant, never typed.
 */
const WIDE_CODE_PAIRS = [
  { name: "Manchester United", away: "Manchester United Women", codes: ["UNIT", "WOME"] },
  { name: "St. Ives", away: "St Ives Town", codes: ["ST. IVES", "TOWN"] },
  { name: "Wwww Wwww", away: "Wwww Wwww Mmmm", codes: ["WWWW", "MMMM"] },
  { name: "Ææææ Ææææ", away: "Ææææ Ææææ Øøøø", codes: ["ÆÆÆÆ", "ØØØØ"] },
  { name: `W${"w".repeat(BOX_NAME_MAX_CHARS - 1)}`, away: `M${"m".repeat(BOX_NAME_MAX_CHARS - 1)}`, codes: ["W".repeat(BOX_NAME_MAX_CHARS), "M".repeat(BOX_NAME_MAX_CHARS)] },
  { name: `Æ${"æ".repeat(BOX_NAME_MAX_CHARS - 1)}`, away: `Ø${"ø".repeat(BOX_NAME_MAX_CHARS - 1)}`, codes: ["Æ".repeat(BOX_NAME_MAX_CHARS), "Ø".repeat(BOX_NAME_MAX_CHARS)] },
] as const;
const FIT_FRAMES = ["", "844", "390"] as const;

/**
 * Check 4d's collision pairs (R51, G2b): the three ways two sides can meet on the page. The verdicts are name-agnostic (never one
 * string for both sides, ONE per side everywhere, every short Result rung names the credited side), so each pair is its own test.
 * `kind` is checked as a premise, off the real rules, before anything is read.
 *  - labels: both names fit `BOX_NAME_MAX_CHARS` and differ, so they air whole (HARLOW / HARROW) — no collision, the label layer.
 *  - tie: two EQUAL labels (C16), which must both fall back to codes, and the codes must differ.
 *  - collision: two long names whose three-letter team codes collide (#987), so the code ladder must widen them.
 */
const COLLISION_PAIRS = [
  { names: ["Harlow", "Harrow"], kind: "labels", why: "two names that fit the label bound" },
  { names: ["Hawks", "Hawks"], kind: "tie", why: "two equal labels" },
  { names: ["Harlow Athletic Club", "Harrow Athletic Club"], kind: "collision", why: "two long names sharing a three-letter prefix" },
] as const;

interface CodeFit {
  where: string;
  code: string;
  /** The code's painted width, in canvas px (the preview's scale divided back out). */
  ink: number;
  /** The room it has, in canvas px: the tile's content box. */
  room: number;
  /** Tiles only: the tile sits inside its card. */
  inCard?: boolean;
}

/** Check 4d's in-page read of every code a cell draws — the other design's Starting soon tiles; cricket's scene-card tiles
 *  (`scene`: the code against its tile's content box, the tile inside its card) and its strip's plate (`strip`: the hero code
 *  on the total row, which must stay whole — its box is the row's own content width). Self-contained. (The bar's tightest
 *  name rung was read here too until the bar went, per-sport overlay T1.) */
function probeCodeFit(canvasW: number) {
  const out = { tiles: [] as CodeFit[], scene: [] as CodeFit[], strip: [] as CodeFit[] };
  for (const cell of document.querySelectorAll<HTMLElement>("[data-gallery-cell]")) {
    const root = cell.querySelector<HTMLElement>('[data-testid="ovl-root"]');
    if (!root) continue;
    const where = cell.dataset.galleryCell ?? "?";
    const scale = root.getBoundingClientRect().width / canvasW;
    const inkOf = (el: Element) => {
      const range = document.createRange();
      range.selectNodeContents(el);
      return range.getBoundingClientRect().width / scale;
    };
    const text = (el: Element) => (el.textContent ?? "").trim();
    // The other design's Starting soon tiles (`ot-sc-tile`): the side's box label (whole name up to 12 characters, else its code) in a Fit box, beside chess's colour mark; the room is
    // the tile's content box less that mark and its gap.
    for (const el of root.querySelectorAll<HTMLElement>('[data-testid="ot-sc-code"]')) {
      const tile = el.closest<HTMLElement>('[data-testid="ot-sc-tile"]');
      if (!tile || text(el) === "") continue;
      const cs = getComputedStyle(tile);
      const mark = tile.querySelector<HTMLElement>(".ot-sc-mark");
      const beside = mark === null ? 0 : mark.getBoundingClientRect().width / scale + (parseFloat(cs.columnGap) || 0);
      const room = tile.clientWidth - (parseFloat(cs.paddingLeft) || 0) - (parseFloat(cs.paddingRight) || 0) - beside;
      const card = tile.closest<HTMLElement>('[data-testid="ot-sc-card"]');
      const t = tile.getBoundingClientRect();
      const c = card?.getBoundingClientRect();
      const inCard = c === undefined || (t.left >= c.left - 1 && t.right <= c.right + 1);
      out.tiles.push({ where, code: text(el), ink: inkOf(el), room, inCard });
    }
    for (const el of root.querySelectorAll<HTMLElement>('[data-testid="cricket-scene-code"]')) {
      const tile = el.closest<HTMLElement>(".cx-sn-tile");
      if (!tile || text(el) === "") continue;
      const cs = getComputedStyle(tile);
      const room = tile.clientWidth - (parseFloat(cs.paddingLeft) || 0) - (parseFloat(cs.paddingRight) || 0);
      const card = tile.closest<HTMLElement>('[data-testid="cricket-scene-card"]');
      const t = tile.getBoundingClientRect();
      const c = card?.getBoundingClientRect();
      const inCard = c === undefined || (t.left >= c.left - 1 && t.right <= c.right + 1);
      out.scene.push({ where, code: text(el), ink: inkOf(el), room, inCard });
    }
    for (const el of root.querySelectorAll<HTMLElement>('[data-testid="cricket-team"]')) {
      const line = el.closest<HTMLElement>(".cx-fit");
      if (!line || text(el) === "") continue;
      const cs = getComputedStyle(line);
      const room = line.clientWidth - (parseFloat(cs.paddingLeft) || 0) - (parseFloat(cs.paddingRight) || 0);
      // The line's whole content (team, score, overs) against its content box: the code is whole when nothing was cut.
      out.strip.push({ where, code: text(el), ink: line.scrollWidth - (parseFloat(cs.paddingLeft) || 0) - (parseFloat(cs.paddingRight) || 0), room });
    }
  }
  return out;
}

/** 400 characters with no digit, so check 8's "an ellipsised box holds a numeral" half never reads the name itself. */
const HOSTILE_NAME = "Wolfeschlegelsteinhausenbergerdorff ".repeat(12).slice(0, 400);

/**
 * Checks 8 and 8b's in-page read, for the cricket design (run through `page.evaluate`, so it is self-contained and async).
 *
 * The legacy bug's version of these checks read `.ovl-detail-figures` / `.ovl-ball-glyph` / `.ovl-detail-mark` — the crease
 * band, which ONLY cricket ever drew in the bug (no other sport's model carries crease lines): since T6b step 5 cricket
 * draws its own strip and the bug draws no figure for any sport, so that read is replaced, not kept beside this one (it
 * would read zero everywhere, and zero is a failure). Each sub-claim maps over:
 *   - a figure is never ellipsised or clipped: the batter's runs and balls, the bowler's figures, the team's score and overs,
 *     every ball chip — whole, inside their own entry (`cricket-batter` / `cricket-bowler` / `cricket-plate`), inside every
 *     ancestor that clips, inside the content box of the FIT line that holds them (the plate's slanted shoulders are that
 *     line's padding), and never on a fitted line that is itself ellipsised;
 *   - the striker's mark LEADS the name: in the name's own box (`.cx-who`), at its start edge — the pointer's own margin is
 *     all that stands between them — with the name between the mark and the figures; and the striker's is the only mark
 *     drawn (the other batter's pointer is transparent);
 *   - no ellipsised box in an entry holds a numeral.
 * With `hostile`, every batter and bowler name is replaced first (400 characters, no digits) and the REAL fit is driven: the
 * box is narrowed by 3 px so the design's own ResizeObserver re-measures (`fit.tsx` re-fits on a width change, never on a
 * text edit), and the read waits for it. Each name must then have shrunk to FIT_FLOOR and ellipsise — inside its own box.
 */
async function probeCreaseFigures(a: { hostile: string | null; fitFloor: number; cricketSports: readonly string[]; fullOver: number | null }) {
  const cut: string[] = [];
  const out = {
    cells: 0,
    figures: 0,
    stripFigures: 0,
    marks: 0,
    ellipsised: 0,
    namesSqueezed: 0,
    batterNames: 0,
    bowlerNames: 0,
    namesEllipsised: 0,
    namesAtFloor: 0,
    overs: 0,
    chipsFilled: 0,
    cut,
  };
  const visible = (el: HTMLElement) =>
    el.checkVisibility({ visibilityProperty: true, checkVisibilityCSS: true } as CheckVisibilityOptions);
  const roots = [...document.querySelectorAll<HTMLElement>("[data-gallery-cell]")]
    .filter((c) => a.cricketSports.includes(c.dataset.sport ?? ""))
    .map((c) => c.querySelector<HTMLElement>('[data-testid="ovl-root"]'))
    .filter((r): r is HTMLElement => r !== null);
  out.cells = roots.length;
  const keyOf = (el: HTMLElement) => el.closest<HTMLElement>("[data-gallery-cell]")?.dataset.galleryCell ?? "?";
  const names: HTMLElement[] = [];
  if (a.hostile !== null) {
    for (const root of roots) {
      for (const name of root.querySelectorAll<HTMLElement>('[data-testid="cricket-batter-name"], [data-testid="cricket-bowler-name"]')) {
        if (!visible(name)) continue;
        name.textContent = a.hostile;
        name.style.maxWidth = `${name.clientWidth - 3}px`;
        names.push(name);
        if (name.dataset.testid === "cricket-batter-name") out.batterNames++;
        else out.bowlerNames++;
      }
    }
    out.namesSqueezed = names.length;
    // The observer fires after layout; the fit's own re-measure then applies its scale: settle three frames.
    await new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(() => r()))));
    for (const name of names) {
      const fit = parseFloat(getComputedStyle(name).getPropertyValue("--cx-fit"));
      if (name.scrollWidth > name.clientWidth + 1) out.namesEllipsised++;
      else cut.push(`${keyOf(name)}: the hostile name was not cut (${name.scrollWidth} in ${name.clientWidth})`);
      if (Math.abs(fit - a.fitFloor) < 0.001) out.namesAtFloor++;
      else cut.push(`${keyOf(name)}: the hostile name's fit is ${fit}, not the floor ${a.fitFloor}`);
      const cs = getComputedStyle(name);
      if (cs.textOverflow !== "ellipsis" || cs.whiteSpace !== "nowrap") cut.push(`${keyOf(name)}: the hostile name is not one line with an ellipsis (${cs.whiteSpace}, ${cs.textOverflow})`);
      const entry = name.closest<HTMLElement>('[data-testid="cricket-batter"], [data-testid="cricket-bowler"]');
      const n = name.getBoundingClientRect();
      const e = entry?.getBoundingClientRect();
      if (e === undefined || n.left < e.left - 1 || n.right > e.right + 1) cut.push(`${keyOf(name)}: the hostile name spills out of its entry`);
    }
  }
  // T6b review m4: the gallery's seeded over is short (a few chips), so a chip row's spacing could grow to nothing the check
  // could see. With `fullOver`, every chip row on the page is topped up to a whole over — the newest chip cloned — and the
  // figure reads below then hold every chip of it: whole, inside the bowler's entry and every box that clips.
  if (a.fullOver !== null) {
    for (const root of roots) {
      for (const run of root.querySelectorAll<HTMLElement>(".cx-dots-run")) {
        if (!visible(run)) continue;
        const chips = () => run.querySelectorAll<HTMLElement>('[data-testid="cricket-chip"]');
        const newest = chips()[chips().length - 1];
        if (newest === undefined) continue;
        out.overs++;
        while (chips().length < a.fullOver) {
          run.append(newest.cloneNode(true));
          out.chipsFilled++;
        }
      }
    }
  }
  const figureSelector = [
    "cricket-runs",
    "cricket-balls",
    "cricket-figures",
    "cricket-score",
    "cricket-overs",
    "cricket-chip",
  ]
    .map((id) => `[data-testid="${id}"]`)
    .join(", ");
  const entrySelector = '[data-testid="cricket-batter"], [data-testid="cricket-bowler"], [data-testid="cricket-plate"]';
  /** The first ancestor that clips (overflow-x other than visible), up to and including the root, that the box runs out of. */
  const runsOutOf = (el: HTMLElement, root: HTMLElement): string | null => {
    const r = el.getBoundingClientRect();
    for (let anc = el.parentElement; anc !== null && anc !== root.parentElement; anc = anc.parentElement) {
      if (anc !== root && getComputedStyle(anc).overflowX === "visible") continue;
      const b = anc.getBoundingClientRect();
      if (r.left < b.left - 1 || r.right > b.right + 1) return `.${String(anc.className || anc.tagName).split(" ")[0]}`;
    }
    return null;
  };
  for (const root of roots) {
    const key = keyOf(root);
    const scale = root.getBoundingClientRect().width / root.offsetWidth;
    for (const fig of root.querySelectorAll<HTMLElement>(figureSelector)) {
      if (!visible(fig)) continue;
      out.figures++;
      if (fig.closest('[data-testid="cricket-strip"]') !== null) out.stripFigures++;
      const text = (fig.textContent ?? "").trim();
      if (fig.scrollWidth > fig.clientWidth + 1) cut.push(`${key}: "${text}" is ellipsised`);
      const r = fig.getBoundingClientRect();
      const entry = fig.closest<HTMLElement>(entrySelector);
      if (entry === null) cut.push(`${key}: "${text}" is in no entry`);
      else {
        const e = entry.getBoundingClientRect();
        if (r.left < e.left - 1 || r.right > e.right + 1) cut.push(`${key}: "${text}" spills out of its entry`);
      }
      const out2 = runsOutOf(fig, root);
      if (out2 !== null) cut.push(`${key}: "${text}" runs out of ${out2}`);
      // The FIT line that holds it (the plate's total row): itself whole, and the figure inside its content box — whose side
      // padding is the plate's slanted shoulder, read from the line's own computed style.
      const line = fig.closest<HTMLElement>(".cx-fit");
      if (line !== null) {
        if (line.scrollWidth > line.clientWidth + 1) cut.push(`${key}: "${text}" sits on a fitted line that is ellipsised (${line.scrollWidth} in ${line.clientWidth})`);
        const l = line.getBoundingClientRect();
        const ls = getComputedStyle(line);
        const left = l.left + (parseFloat(ls.paddingLeft) || 0) * scale;
        const right = l.right - (parseFloat(ls.paddingRight) || 0) * scale;
        if (r.left < left - 1 || r.right > right + 1) cut.push(`${key}: "${text}" is outside its line's content box`);
      }
    }
    for (const entry of root.querySelectorAll<HTMLElement>(entrySelector)) {
      for (const el of entry.querySelectorAll<HTMLElement>("*")) {
        const own = [...el.childNodes].some((n) => n.nodeType === Node.TEXT_NODE && (n.textContent ?? "").trim() !== "");
        if (!own || el.scrollWidth <= el.clientWidth + 1) continue;
        out.ellipsised++;
        if (/\d/.test(el.textContent ?? "")) cut.push(`${key}: "${(el.textContent ?? "").slice(0, 40)}" is cut and holds a numeral`);
      }
    }
    for (const batter of root.querySelectorAll<HTMLElement>('[data-testid="cricket-batter"]')) {
      if (!visible(batter)) continue;
      const mark = batter.querySelector<HTMLElement>('[data-testid="cricket-pointer"]');
      const striker = batter.dataset.onStrike === "1";
      if (mark === null) {
        cut.push(`${key}: a batter row with no pointer`);
        continue;
      }
      const lit = getComputedStyle(mark).borderLeftColor !== "rgba(0, 0, 0, 0)";
      if (lit !== striker) cut.push(`${key}: the ${striker ? "striker's" : "non-striker's"} mark is ${lit ? "lit" : "dark"}`);
      if (!striker) continue;
      out.marks++;
      const who = mark.parentElement;
      const name = who?.querySelector<HTMLElement>('[data-testid="cricket-batter-name"]') ?? null;
      const figs = batter.querySelector<HTMLElement>('[data-testid="cricket-runs"]')?.parentElement ?? null;
      if (who === null || !who.classList.contains("cx-who") || name === null) {
        cut.push(`${key}: the striker's mark is not in its name's box`);
      } else if (figs === null || who.contains(figs)) {
        cut.push(`${key}: the striker's mark shares a box with the figures`);
      } else {
        const m = mark.getBoundingClientRect();
        const n = name.getBoundingClientRect();
        const f = figs.getBoundingClientRect();
        // The name's START edge: the mark's own margin (its stylesheet's, read here) is all that may stand between them.
        const gap = n.left - m.right;
        const margin = (parseFloat(getComputedStyle(mark).marginRight) || 0) * scale;
        if (Math.abs(gap - margin) > 1) cut.push(`${key}: the striker's mark sits ${gap.toFixed(1)}px off its name's start edge (its margin is ${margin.toFixed(1)}px)`);
        if (n.right > f.left + 1) cut.push(`${key}: the striker's mark — the name does not stand between it and the figures`);
      }
      const markOut = runsOutOf(mark, root);
      if (markOut !== null) cut.push(`${key}: the striker's mark runs out of ${markOut}`);
    }
  }
  return out;
}

test.describe("the staff overlay gallery (R2007)", () => {
  test("checks 1–5 over every cell: fidelity, the 30 px floor, the safe area and the slab placement", async ({ page }) => {
    test.setTimeout(240_000);
    await signInStaff(page);
    const declared = await openGallery(page);
    const cells = await readCells(page);

    // 1 — render fidelity.
    expect(cells.length, "every declared cell is drawn").toBe(declared);
    const rootless = cells.filter((c) => c.roots !== 1).map((c) => `${c.key} (${c.roots} roots)`);
    console.log(`[1] cells: ${cells.length}, declared: ${declared}`);
    expect(rootless, "each cell holds exactly one overlay root").toEqual([]);
    // The switch (T6b step 5): every cell draws the design its sport's registry entry names, read off the DOM it drew. A
    // cell drawn by another design's DOM than the one its sport names is the registry and the page disagreeing.
    expect(UNREAD_DESIGN_SPORTS, "a sport on a per-sport design this spec reads no checks for").toEqual([]);
    const cricketCells = cells.filter((c) => CRICKET_SPORTS.includes(c.sport));
    const clockGoalCells = cells.filter((c) => CLOCK_GOAL_SPORTS.includes(c.sport));
    const setCells = cells.filter((c) => SET_SPORTS.includes(c.sport));
    const otherCells = cells.filter((c) => OTHER_SPORTS.includes(c.sport));
    console.log(`[1] cricket-design cells: ${cricketCells.length} (sports ${CRICKET_SPORTS.join(", ")}), clock-and-goal cells: ${clockGoalCells.length} (sports ${CLOCK_GOAL_SPORTS.join(", ")}), set-design cells: ${setCells.length} (sports ${SET_SPORTS.join(", ")}), other-design cells: ${otherCells.length} (sports ${OTHER_SPORTS.join(", ")})`);
    expect(cricketCells.length, "anti-vacuity: the gallery draws cricket-design cells").toBeGreaterThan(0);
    expect(clockGoalCells.length, "anti-vacuity: the gallery draws clock-and-goal cells").toBeGreaterThan(0);
    expect(SET_SPORTS.length, "anti-vacuity: the registry maps sports to the set design").toBeGreaterThan(0);
    expect(setCells.length, "anti-vacuity: the gallery draws set-design cells").toBeGreaterThan(0);
    expect(OTHER_SPORTS.length, "anti-vacuity: the registry maps sports to the other design").toBeGreaterThan(0);
    expect(otherCells.length, "anti-vacuity: the gallery draws other-design cells").toBeGreaterThan(0);
    expect(cricketCells.length + clockGoalCells.length + setCells.length + otherCells.length, "every cell belongs to exactly one design").toBe(cells.length);
    expect(
      [
        ...cricketCells.filter((c) => c.drawn !== "cricket"),
        ...clockGoalCells.filter((c) => c.drawn !== "clock-goal"),
        ...setCells.filter((c) => c.drawn !== "set"),
        ...otherCells.filter((c) => c.drawn !== "other"),
      ].map((c) => `${c.key}: drew ${c.drawn}`),
      "every cell draws the design its sport's registry entry names",
    ).toEqual([]);
    // Review (PR #974): the caption read "Broadcast bar Live Live" — the snapshot's state and the scene's name are two
    // different axes, so no caption may say the same word twice and leave the reader to guess which is which.
    const captionsRead = cells.filter((c) => c.captionParts.length > 0).length;
    const echoing = cells
      .filter((c) => new Set(c.captionParts.map((p) => p.toLowerCase())).size !== c.captionParts.length)
      .map((c) => `${c.key}: "${c.captionParts.join(" | ")}"`);
    console.log(`[1] captions read: ${captionsRead}, repeating a part: ${echoing.length}`);
    expect(captionsRead, "every cell has a caption").toBe(cells.length);
    expect.soft(echoing, "captions that say the same thing twice").toEqual([]);

    // 2 — the text floor, computed. Every other design's text: ≥ 30 px, flat. Cricket's: `CRICKET_TEXT_EXEMPTIONS`' rule —
    // ≥ 30, else a named mark at its exact pinned size, else FIT-shrunk from a base that clears the floor — counted apart.
    const textChecked = cells.reduce((n, c) => n + c.textChecked, 0);
    const cricketText = cricketCells.reduce((n, c) => n + c.textChecked, 0);
    const clockGoalText = clockGoalCells.reduce((n, c) => n + c.textChecked, 0);
    const setText = setCells.reduce((n, c) => n + c.textChecked, 0);
    const otherText = otherCells.reduce((n, c) => n + c.textChecked, 0);
    const below = cells.flatMap((c) => c.violators.map((v) => `${c.key}: ${v}`));
    const exemptReads: Record<string, number> = {};
    for (const c of cricketCells) for (const [k, n] of Object.entries(c.exempt)) exemptReads[k] = (exemptReads[k] ?? 0) + n;
    const cricketFit = cricketCells.reduce((n, c) => n + c.fit, 0);
    const cricketAtFloor = cricketCells.reduce((n, c) => n + c.atFloor, 0);
    // The ONE exemption (the lockup's label, exactly 20 px - `FLOOR_EXCEPTION`), counted per design: every design draws a lockup cell, so each must have read it.
    const exceptionBy = {
      "clock-and-goal": clockGoalCells.reduce((n, c) => n + c.exception, 0),
      set: setCells.reduce((n, c) => n + c.exception, 0),
      other: otherCells.reduce((n, c) => n + c.exception, 0),
      cricket: cricketCells.reduce((n, c) => n + c.exception, 0),
    };
    const exceptionReads = Object.values(exceptionBy).reduce((n, v) => n + v, 0);
    console.log(`[2] the one exemption (${FLOOR_EXCEPTION.selector} at exactly ${FLOOR_EXCEPTION.px}px): read ${exceptionReads} times, ${JSON.stringify(exceptionBy)}`);
    expect(exceptionReads, "anti-vacuity: the exemption was read (a lockup label was drawn and measured)").toBeGreaterThan(0);
    for (const [design, n] of Object.entries(exceptionBy)) expect(n, `anti-vacuity: the ${design} design's lockup label was read under the exemption`).toBeGreaterThan(0);
    console.log(`[2] cells: ${cells.length}, text elements checked: ${textChecked} (clock-and-goal ${clockGoalText}, set ${setText}, other ${otherText}, cricket ${cricketText}), below ${TEXT_FLOOR_PX}px: ${below.length}`);
    console.log(`[2] cricket: at or over the floor ${cricketAtFloor}, FIT-shrunk (unshrunk base ≥ ${TEXT_FLOOR_PX}, shrink ≥ ${FIT_FLOOR}) ${cricketFit}, named marks ${JSON.stringify(exemptReads)}`);
    expect(textChecked, "anti-vacuity: no text element was checked").toBeGreaterThan(0);
    expect(cricketText, "anti-vacuity: no cricket-design text element was checked").toBeGreaterThan(0);
    // The clock-and-goal design owes the flat floor (D9, no named exemptions: the plan's G4a/G4b rule), read by the
    // same probe — its sports are not cricket's, so the flat branch reads them.
    expect(clockGoalText, "anti-vacuity: no clock-and-goal text element was checked").toBeGreaterThan(0);
    // The set design owes the SAME flat floor (G5b: no named exemptions; its fitted names bottom out at 75 % of a base that clears it).
    expect(setText, "anti-vacuity: no set-design text element was checked").toBeGreaterThan(0);
    // The "other" design owes the same flat floor (H6: every box text exactly 30; its fitted names bottom out at 75 % of a base that clears it).
    expect(otherText, "anti-vacuity: no other-design text element was checked").toBeGreaterThan(0);
    expect(cells.filter((c) => c.textChecked === 0).map((c) => c.key), "a cell with no text read is a blank cell").toEqual([]);
    expect(cricketAtFloor, "anti-vacuity: no cricket text computed at or over the floor").toBeGreaterThan(0);
    expect(cricketFit, "anti-vacuity: no cricket text was read as FIT-shrunk").toBeGreaterThan(0);
    // An exemption nothing was read under pins nothing: every named mark the gallery CAN draw is drawn somewhere in it, at its size.
    let marksRead = 0;
    const unreached: string[] = [];
    for (const mark of CRICKET_TEXT_EXEMPTIONS) {
      const reads = (exemptReads[mark.name] ?? 0) + (exemptReads[`${mark.name}, FIT-shrunk`] ?? 0);
      if (mark.inGallery) expect(reads, `anti-vacuity: the named exemption "${mark.name}" (${mark.px}px) was read`).toBeGreaterThan(0);
      else if (reads === 0) unreached.push(mark.name);
      if (reads > 0) marksRead++;
    }
    expect(marksRead, "anti-vacuity: no named mark was read").toBeGreaterThan(0);
    console.log(`[2] named marks read: ${marksRead} of ${CRICKET_TEXT_EXEMPTIONS.length}; not drawable by the gallery's seed (no extra ball): ${unreached.join(", ") || "none"}`);
    expect.soft(below, `text below the ${TEXT_FLOOR_PX}px floor (bar the one exemption, exactly ${FLOOR_EXCEPTION.px}px; cricket: and not a named mark at its pinned size, nor FIT-shrunk from a base over the floor)`).toEqual([]);
    // 3 — the bar lift: DELETED with the bar (per-sport overlay T1). The bug sits at the canvas's top-left; the sponsor
    // cards' lift off the floor is still held, by check 9.

    // 4 — the safe area: each design's scorebug inside its declared box, each card out of it.
    const outside = cells
      .filter((c) => c.templateBox === null || !inside(c.templateBox, c.safeArea))
      .map((c) => `${c.key}: design ${fmt(c.templateBox)} vs declared ${fmt(c.safeArea)}`);
    // G10 F2 (capture finding 2): the Reconnecting scene draws NO centred match card on a host that keeps its video and loses the
    // SCORE (the phone, a browser source — the gallery's own, `data-host`): `staleScoreDecision` drops the card and the core marks the
    // score stale (`ovl-stale`) instead, beside the panel the design keeps drawing. So a Reconnecting cell that is not decided owes
    // that marker and NO card; a decided one still airs its Result card (on every host), and the compositor's Reconnecting card
    // ("camera") is drawn by no gallery cell. Which cells owe it is read off the host each cell DREW and the engine's own
    // `reconnectingFeedFor`, never typed here.
    const hostsRead = [...new Set(cells.map((c) => c.host))];
    expect(hostsRead.filter((h) => h !== "browser" && h !== "phone" && h !== "compositor"), "every cell's preview names a host the stage knows").toEqual([]);
    const staleOwed = cells.filter(
      (c) => c.scene === "reconnecting" && c.snapshot !== "ended" && c.resultStatus === "" && reconnectingFeedFor(c.host as OverlayHost) === "score",
    );
    const staleOwedKeys = new Set(staleOwed.map((c) => c.key));
    const staleBad = cells.filter((c) => (staleOwedKeys.has(c.key) ? c.stale !== 1 || c.cardBox !== null : c.stale !== 0)).map((c) => `${c.key}: ${c.stale} stale marker(s), card ${fmt(c.cardBox)}${staleOwedKeys.has(c.key) ? " (owes one marker and no card)" : " (owes none)"}`);
    console.log(`[4] reconnecting cells: ${cells.filter((c) => c.scene === "reconnecting").length}, owing the stale marker instead of a card: ${staleOwed.length} (hosts ${hostsRead.join(", ")}), wrong: ${staleBad.length}`);
    expect(staleOwed.length, "anti-vacuity: no Reconnecting cell owes the stale marker").toBeGreaterThan(0);
    expect.soft(staleBad, "a Reconnecting cell with the wrong stale marker / card pair: the undecided owe one marker and no card, every other cell no marker").toEqual([]);
    const cardOwed = cells.filter((c) => (c.snapshot === "warming" || c.snapshot === "ended" || c.resultStatus !== "") && !staleOwedKeys.has(c.key));
    const cardless = cardOwed.filter((c) => c.cardBox === null).map((c) => c.key);
    const withCard = cells.filter((c) => c.cardBox !== null);
    const overlapping = withCard
      .filter((c) => intersects(c.cardBox!, c.safeArea))
      .map((c) => `${c.key}: card ${fmt(c.cardBox)} meets declared ${fmt(c.safeArea)}`);
    console.log(
      `[4] cells: ${cells.length}, scorebugs checked: ${cells.length - cells.filter((c) => c.templateBox === null).length}, cards checked: ${withCard.length}, cards expected ≥ ${cardOwed.length}`,
    );
    // Information only (review m1): the measured union box per design, beside the declared one. Per DRAWN design — every
    // `data-design` reads "default", so grouping on it would fold every design into one box.
    for (const [label, group] of [["clock-and-goal bug", clockGoalCells], ["set box", setCells], ["other box", otherCells], ["cricket strip", cricketCells]] as const) {
      const boxes = group.filter((c) => c.templateBox).map((c) => c.templateBox!);
      expect(boxes.length, `anti-vacuity: ${label} boxes measured`).toBeGreaterThan(0);
      const x = Math.min(...boxes.map((b) => b.x));
      const y = Math.min(...boxes.map((b) => b.y));
      const right = Math.max(...boxes.map((b) => b.x + b.width));
      const bottom = Math.max(...boxes.map((b) => b.y + b.height));
      console.log(`[4] ${label}: measured union ${fmt({ x, y, width: right - x, height: bottom - y })}, declared ${fmt(group[0]!.safeArea)}`);
    }
    expect(withCard.length, "anti-vacuity: no card was checked").toBeGreaterThan(0);
    expect(withCard.length, "fewer cards than the warming, ended and variant cells owe").toBeGreaterThanOrEqual(cardOwed.length);
    expect.soft(cardless, "a warming, ended or variant cell with no card").toEqual([]);
    expect.soft(outside, "scorebugs outside their design's declared sceneCardSafeArea").toEqual([]);
    expect.soft(overlapping, "cards over the design's declared box").toEqual([]);
    // Cricket, beyond the declared box: its plate stands 38.4 px ABOVE the strip (`PLATE_TOP_PX`, the design's own export)
    // and the scene card must stay clear of it by the clearance the design reserves (`SCENE_FLOOR_PX`) — the card's
    // bottom above the floor, and never over the plate.
    const cricketCards = cricketCells.filter((c) => c.cardBox !== null);
    const plateOff = cricketCells
      .filter((c) => c.plateBox === null || Math.abs(c.plateBox.y - PLATE_TOP_PX) > TOL || c.plateBox.y + c.plateBox.height > c.safeArea.y + c.safeArea.height + TOL)
      .map((c) => `${c.key}: plate ${fmt(c.plateBox)} is not drawn from y ${PLATE_TOP_PX}`);
    const pastFloor = cricketCards
      .filter((c) => c.cardBox!.y + c.cardBox!.height > SCENE_FLOOR_PX + TOL)
      .map((c) => `${c.key}: card ${fmt(c.cardBox)} reaches past the scene floor y ${SCENE_FLOOR_PX}`);
    const overPlate = cricketCards.filter((c) => c.plateBox !== null && intersects(c.cardBox!, c.plateBox)).map((c) => `${c.key}: card ${fmt(c.cardBox)} meets plate ${fmt(c.plateBox)}`);
    // The trim itself, measured on the scene's WRAPPER (T6b review m3): the card is centred inside it and no gallery card is tall
    // enough to reach the floor, so a card read cannot see the trim go. The wrapper's own bottom is the core's region bottom (912,
    // below the floor) cut to the floor; its top is the region's top or the match tag's bottom, the lower. Expected values are the
    // design's own exports and the core's solver, never the wrapper's own CSS.
    const sceneCells = cricketCells.filter((c) => c.sceneBox !== null);
    const wrapperPastFloor = sceneCells
      .filter((c) => c.sceneBox!.y + c.sceneBox!.height > SCENE_FLOOR_PX + TOL)
      .map((c) => `${c.key}: scene box ${fmt(c.sceneBox)} ends past the scene floor y ${SCENE_FLOOR_PX}`);
    const wrapperUnderTag = sceneCells
      .filter((c) => c.sceneBox!.y < Math.max(cardRegionFor(c.safeArea)!.y, TAG_BOTTOM_PX) - TOL)
      .map((c) => `${c.key}: scene box ${fmt(c.sceneBox)} starts above the match tag's bottom ${TAG_BOTTOM_PX}`);
    const trimBound = sceneCells.filter((c) => Math.abs(c.sceneBox!.y + c.sceneBox!.height - SCENE_FLOOR_PX) <= TOL).length;
    console.log(`[4] cricket scene boxes: ${sceneCells.length}, past the floor ${wrapperPastFloor.length}, above the tag's bottom ${wrapperUnderTag.length}, cut exactly to the floor ${trimBound}`);
    expect(sceneCells.length, "anti-vacuity: no cricket scene box was read").toBeGreaterThan(0);
    expect(trimBound, "anti-vacuity: the trim binds somewhere (a region reaching below the floor, cut to it)").toBeGreaterThan(0);
    expect.soft(wrapperPastFloor, "a cricket scene box past the scene floor").toEqual([]);
    expect.soft(wrapperUnderTag, "a cricket scene box starting above the match tag's bottom").toEqual([]);
    console.log(`[4] cricket: plates checked ${cricketCells.filter((c) => c.plateBox !== null).length} of ${cricketCells.length}, scene cards checked against the floor ${cricketCards.length}, off the plate's top ${plateOff.length}, past the floor ${pastFloor.length}, over the plate ${overPlate.length}`);
    expect(cricketCards.length, "anti-vacuity: a cricket scene card was read").toBeGreaterThan(0);
    expect.soft(plateOff, "cricket's plate off its declared top").toEqual([]);
    expect.soft(pastFloor, "a cricket scene card past the scene floor").toEqual([]);
    expect.soft(overPlate, "a cricket scene card over the raised plate").toEqual([]);
    // R14 + R24 (owner 2026-11-29; T1 Step 9b): the core's ONE Seazn mark. Every
    // rendered cell draws exactly one; it sits top-right, its right edge 48 px in and its top 36 px down
    // (the pinned placement), and clear of every card region (`cardRegionFor`, the stage's own solver), the design's
    // declared box and the match card.
    const rendered = cells.filter((c) => c.roots === 1);
    const markCount = rendered.filter((c) => c.marks !== 1).map((c) => `${c.key}: ${c.marks} watermark(s)`);
    const withMark = rendered.filter((c) => c.markBox !== null);
    const markOff = withMark
      .filter((c) => Math.abs(c.markBox!.x + c.markBox!.width - (CANVAS_W - 48)) > TOL || Math.abs(c.markBox!.y - 36) > TOL)
      .map((c) => `${c.key}: watermark ${fmt(c.markBox)} is not top-right 48/36`);
    const markOver = withMark
      .filter((c) => {
        const region = cardRegionFor(c.safeArea);
        return intersects(c.markBox!, c.safeArea) || (region !== null && intersects(c.markBox!, region)) || (c.cardBox !== null && intersects(c.markBox!, c.cardBox));
      })
      .map((c) => `${c.key}: watermark ${fmt(c.markBox)} meets declared ${fmt(c.safeArea)}, its card region or card ${fmt(c.cardBox)}`);
    console.log(`[4] watermarks checked: ${withMark.length} of ${rendered.length} cells, miscounted: ${markCount.length}, off its corner: ${markOff.length}, over a card or box: ${markOver.length}`);
    expect(withMark.length, "anti-vacuity: no watermark was read").toBeGreaterThan(0);
    expect.soft(markCount, "every cell draws exactly one watermark").toEqual([]);
    expect.soft(markOff, "the watermark in its top-right corner").toEqual([]);
    expect.soft(markOver, "the watermark over a card region, the design's declared box or the match card").toEqual([]);
    const misfit = withCard.flatMap((c) => c.cardFit.map((f) => `${c.key}: ${f}`));
    const pills = cells.reduce((n, c) => n + c.pillsChecked, 0);
    const cricketPills = cricketCells.reduce((n, c) => n + c.pillsChecked, 0);
    console.log(`[4b] cards checked for fit: ${withCard.length} (cricket ${cricketCards.length}), pills checked: ${pills} (cricket context lines and status words ${cricketPills}), misfits: ${misfit.length}`);
    expect(cricketPills, "anti-vacuity: no cricket context line or status word was checked").toBeGreaterThan(0);
    expect.soft(misfit, "cards that clip, wrap a score, or cut a pill's first letter").toEqual([]);

    // 5 — the slab placement. Per-sport overlay T1: there is no per-template placement left to read (`data-slab-placement`
    // is gone with the bar's), so every moment cell owes exactly ONE slab, drawn in exactly one slot of its own design.
    const momentCells = cells.filter((c) => c.moment !== "");
    const cricketMomentCells = momentCells.filter((c) => c.drawn === "cricket");
    const clockGoalMomentCells = momentCells.filter((c) => c.drawn === "clock-goal");
    // The clock-and-goal design's slot is its own (`.cg-moment-slot`, no `--bug` modifier): the same claim, read where it draws.
    const clockGoalMisplaced = clockGoalMomentCells
      .filter((c) => c.clockGoalSlotsWithSlab !== 1 || c.slabs !== 1)
      .map((c) => `${c.key}: slots [${c.slotClasses.join(" | ")}], ${c.clockGoalSlotsWithSlab} .cg-moment-slot(s) holding a slab, ${c.slabs} slab(s)`);
    // The set design's slot is its own too (`.st-moment-slot`): the same claim, read where it draws.
    const setMomentCells = momentCells.filter((c) => c.drawn === "set");
    const setMisplaced = setMomentCells
      .filter((c) => c.setSlotsWithSlab !== 1 || c.slabs !== 1)
      .map((c) => `${c.key}: slots [${c.slotClasses.join(" | ")}], ${c.setSlotsWithSlab} .st-moment-slot(s) holding a slab, ${c.slabs} slab(s)`);
    console.log(`[5] set-design moment cells: ${setMomentCells.length}, slab in exactly one .st-moment-slot: ${setMomentCells.length - setMisplaced.length}`);
    expect(setMomentCells.length, "anti-vacuity: no set-design moment cell").toBeGreaterThan(0);
    expect.soft(setMisplaced, "set-design moment cells whose slab is not drawn once, in one .st-moment-slot").toEqual([]);
    console.log(`[5] clock-and-goal moment cells: ${clockGoalMomentCells.length}, slab in exactly one .cg-moment-slot: ${clockGoalMomentCells.length - clockGoalMisplaced.length}`);
    expect(clockGoalMomentCells.length, "anti-vacuity: no clock-and-goal moment cell").toBeGreaterThan(0);
    expect.soft(clockGoalMisplaced, "clock-and-goal moment cells whose slab is not drawn once, in one .cg-moment-slot").toEqual([]);
    console.log(`[5] moment cells checked: ${momentCells.length} (cricket ${cricketMomentCells.length})`);
    expect(momentCells.length, "anti-vacuity: no moment cell").toBeGreaterThan(0);
    expect(cricketMomentCells.length, "anti-vacuity: no cricket moment cell").toBeGreaterThan(0);
    // Cricket draws its moment ONCE, on its own stage (`.cx-event`), carrying its id (`data-moment` = `<seq>:<kind>`, the
    // kind the cell's sample names: the last word of its id) — and no slab beside it. The root's
    // `data-onair` is the core's on-air id for the moment: a moment drawn with nothing on air is a fixture's drawing.
    const cricketMisplaced = cricketMomentCells
      .filter((c) => {
        const kind = c.moment.split("-").at(-1)!;
        return c.cricketMoments !== 1 || c.cricketStages !== 1 || c.slabs !== 0 || c.cricketMomentKind !== kind || !new RegExp(`^\\d+:${kind}$`).test(c.cricketMomentId) || c.onair === "";
      })
      .map((c) => `${c.key}: ${c.cricketMoments} cricket-moment(s) on ${c.cricketStages} stage(s), id "${c.cricketMomentId}" kind "${c.cricketMomentKind}", on air "${c.onair}", ${c.slabs} legacy slab(s)`);
    console.log(`[5] cricket moment cells checked: ${cricketMomentCells.length}, once on the cricket stage carrying its id: ${cricketMomentCells.length - cricketMisplaced.length}`);
    expect.soft(cricketMisplaced, "cricket moment cells whose moment is not drawn once on cricket's own stage carrying its id").toEqual([]);
  });

  // 9 — R4 S7. Measured off the SLOT (placed by the declaration, never transformed) and the card's own layout box, not
  // the card's painted box: a carousel card that rotates mid-probe is sliding in, and its transform would read as a
  // card out of its slot for 250 ms. The slot clips (`overflow: hidden`), so nothing of the card paints outside it.
  test("check 9 (sponsor slots): every sport × slot its design declares and the scene carousel — the declared slot, clear of the scorebug and the match card, the floors held, the 43-character name whole or cleanly cut, the longest name cut inside its card", async ({ page }) => {
    test.setTimeout(240_000);
    await signInStaff(page);
    await openGallery(page);
    await page.evaluate(() => document.fonts.ready);
    const slotOwed = await page.locator('[data-gallery-cell]:not([data-sponsor-slot=""])').count();
    const carouselOwed = await page.locator('[data-gallery-cell][data-sponsor-carousel="1"]').count();
    expect(slotOwed, "anti-vacuity: the page declares sponsor slot cells").toBeGreaterThan(0);
    expect(carouselOwed, "anti-vacuity: the page declares carousel cells").toBeGreaterThan(0);
    // The carousel starts its first showing in an effect, after the markup.
    await expect
      .poll(() => page.locator('[data-gallery-cell][data-sponsor-carousel="1"] [data-testid="ovl-sponsor-card"]').count(), { timeout: 30_000 })
      .toBe(carouselOwed);
    await page.waitForTimeout(500);

    const probes = await page.evaluate(
      ({ canvasW, cricketSports, oneLineSports, fitFloor }) =>
        [...document.querySelectorAll<HTMLElement>("[data-gallery-cell]")]
          .filter((cell) => (cell.dataset.sponsorSlot ?? "") !== "" || cell.dataset.sponsorCarousel === "1")
          .map((cell) => {
            const root = cell.querySelector<HTMLElement>('[data-testid="ovl-root"]')!;
            const canvas = root.getBoundingClientRect();
            const scale = canvas.width / canvasW;
            const toCanvas = (r: DOMRect) => ({
              x: (r.left - canvas.left) / scale,
              y: (r.top - canvas.top) / scale,
              width: r.width / scale,
              height: r.height / scale,
            });
            const carousel = cell.dataset.sponsorCarousel === "1";
            const sport = cell.dataset.sport ?? "";
            const cricket = cricketSports.includes(sport);
            // The clock-and-goal and set designs draw every sponsor name on ONE line (`white-space: nowrap`, no clamp: `.cg-bslot` /
            // `.st-bslot` and their carousel slot), the banner's included: only the legacy bug's banner is the two-line clamp.
            const oneLine = oneLineSports.includes(sport);
            const slotName = carousel ? "banner" : (cell.dataset.sponsorSlot ?? "");
            const cards = [...root.querySelectorAll<HTMLElement>('[data-testid="ovl-sponsor-card"]')];
            const card = cards[0];
            const slot = card?.closest<HTMLElement>('[data-testid="ovl-sponsor-slot"]') ?? null;
            // The scene's match card: the other design's plate, cricket's scene plate, the clock-and-goal / set designs' plate.
            const match = root.querySelector<HTMLElement>('[data-testid="ot-sc-card"], [data-testid="cricket-scene-card"], [data-testid="gs-scene-card"]');
            const plate = root.querySelector<HTMLElement>('[data-testid="cricket-plate"]');
            // R14: the core's one Seazn mark (the bottom-right badge before T1 Step 9b).
            const brand = root.querySelector<HTMLElement>('[data-testid="ovl-watermark"]');
            const base = {
              key: cell.dataset.galleryCell ?? "",
              design: cell.dataset.design ?? "",
              sport,
              cricket,
              face: cell.dataset.sponsorFace ?? "",
              logo: root.querySelector('[data-testid="ovl-sponsor-card"] .ovl-sponsor-logo') !== null,
              mono: root.querySelector('[data-testid="ovl-sponsor-card"] .ovl-sponsor-mono') !== null,
              slot: slotName,
              carousel,
              declared: (JSON.parse(cell.dataset.sponsorSlots ?? "{}") as Record<string, { x: number; y: number; width: number; height: number }>)[slotName] ?? null,
              safeArea: JSON.parse(cell.dataset.safeArea ?? "null") as { x: number; y: number; width: number; height: number },
              cards: cards.length,
              slotData: slot?.dataset.slot ?? null,
              matchBox: match ? toCanvas(match.getBoundingClientRect()) : null,
              plateBox: plate ? toCanvas(plate.getBoundingClientRect()) : null,
              brandBox: brand ? toCanvas(brand.getBoundingClientRect()) : null,
            };
            if (!card || !slot) {
              return { ...base, slotBox: null, fills: false, overflow: [] as string[], nameCut: false, nameCutOk: true, nameFit: null as number | null, link: null as string | null };
            }
            const slotBox = toCanvas(slot.getBoundingClientRect());
            // The card's own layout box (offset*, transform-free) fills the slot's.
            const fills = Math.abs(card.offsetWidth - slot.clientWidth) <= 1 && Math.abs(card.offsetHeight - slot.clientHeight) <= 1;
            // Nothing escapes the card: the name chain's `min-width: 0` holds, or the text column widens the row.
            const overflow: string[] = [];
            if (card.scrollWidth > card.clientWidth + 1) overflow.push(`card content ${card.scrollWidth}px in ${card.clientWidth}px`);
            if (card.scrollHeight > card.clientHeight + 1) overflow.push(`card content ${card.scrollHeight}px tall in ${card.clientHeight}px`);
            // The bug's and the core carousel's name, or cricket's look name (`.cx-sp-name-*`, a FIT box).
            const name = card.querySelector<HTMLElement>(".ovl-sponsor-name, [class*='cx-sp-name-']")!;
            const nameRect = name.getBoundingClientRect();
            const cardRect = card.getBoundingClientRect();
            if (nameRect.left < cardRect.left - 1 || nameRect.right > cardRect.right + 1) overflow.push("name paints past the card");
            const cs = getComputedStyle(name);
            const cutX = name.scrollWidth > name.clientWidth + 1;
            const cutY = name.scrollHeight > name.clientHeight + 1;
            const clamp = cs.getPropertyValue("-webkit-line-clamp").trim();
            // Cricket's names are ONE line, FIT then ellipsis (mock v5 §5, plan "long-name rule"): a cut is horizontal, and
            // `nowrap` is what keeps it so — a 2 px glyph-box overhang under a 1.1 line-height is not a cut.
            const isFit = name.classList.contains("cx-fit");
            const fitNow = parseFloat(cs.getPropertyValue("--cx-fit"));
            const nameFit = isFit ? (Number.isFinite(fitNow) ? fitNow : 1) : null;
            // A one-line name's cut is horizontal, like cricket's: `nowrap` keeps it so, and a glyph-box overhang under the line-height is not a cut.
            const nameCut = cricket || oneLine ? cutX : cutX || cutY;
            // A cut name must say so. The legacy bug: an ellipsis on the lower third's (and the chip's) one line, the two-line clamp
            // on the banner. Cricket: one line with an ellipsis, and — for a FIT name — only AFTER it shrank to FIT_FLOOR; the
            // core's carousel card (no FIT of its own) keeps the ellipsis alone. The clock-and-goal and set designs: one line with an
            // ellipsis on EVERY slot, the banner too — it has no clamp to read.
            const nameCutOk = cricket
              ? !nameCut || (cs.whiteSpace === "nowrap" && cs.textOverflow === "ellipsis" && (!isFit || Math.abs((nameFit ?? 1) - fitFloor) < 0.001))
              : oneLine
                ? !nameCut || (cs.whiteSpace === "nowrap" && cs.textOverflow === "ellipsis" && clamp === "none")
                : !nameCut || (slotName === "banner" ? clamp === "2" : cs.textOverflow === "ellipsis" && !cutY);
            const link = card.querySelector('[data-testid="ovl-sponsor-link"]')?.textContent ?? null;
            return { ...base, slotBox, fills, overflow, nameCut, nameCutOk, nameFit, link };
          }),
      { canvasW: CANVAS_W, cricketSports: CRICKET_SPORTS, oneLineSports: [...CLOCK_GOAL_SPORTS, ...SET_SPORTS], fitFloor: FIT_FLOOR },
    );
    // The text floor on every sponsor card (the card's descendants, hidden or not: nothing here is conditionally drawn).
    const floorReads = await page.evaluate(probeTextFloor, {
      scope: '[data-testid="ovl-sponsor-card"]',
      visibleOnly: false,
      floor: TEXT_FLOOR_PX,
      fitFloor: FIT_FLOOR,
      exempt: CRICKET_TEXT_EXEMPTIONS,
      cricketSports: CRICKET_SPORTS,
      exception: null, // a sponsor card has no PRESENTED BY label: the exemption is not borrowed here
    });
    const floorByKey = new Map(floorReads.map((f) => [f.key, f]));

    const slotCells = probes.filter((p) => !p.carousel);
    const carouselCells = probes.filter((p) => p.carousel);
    console.log(`[9] sponsor slot cells: ${slotCells.length} of ${slotOwed}, carousel cells: ${carouselCells.length} of ${carouselOwed}`);
    expect(slotCells.length).toBe(slotOwed);
    expect(carouselCells.length).toBe(carouselOwed);
    // Every SPORT the gallery draws shows a slot for every look (`SPONSOR_STYLES`, the one list; T4 adds the partner chip).
    // Per sport, not per `data-design`: every design's id is "default", so grouping on it folded cricket into the bug.
    const designs = [...new Set(slotCells.map((p) => p.sport))].sort();
    for (const sport of designs) {
      expect(new Set(slotCells.filter((p) => p.sport === sport).map((p) => p.slot)), sport).toEqual(new Set(SPONSOR_STYLES));
    }
    expect(designs.length, "anti-vacuity: sports with sponsor cells").toBeGreaterThan(0);
    const cricketSlotCells = slotCells.filter((p) => p.cricket);
    const cricketCarousel = carouselCells.filter((p) => p.cricket);
    const nonCricketSlotCells = slotCells.filter((p) => !p.cricket);
    expect(cricketSlotCells.length, "anti-vacuity: cricket-design sponsor slot cells").toBeGreaterThan(0);
    expect(cricketCarousel.length, "anti-vacuity: cricket-design carousel cells").toBeGreaterThan(0);
    expect(nonCricketSlotCells.length, "anti-vacuity: non-cricket sponsor slot cells").toBeGreaterThan(0);
    expect(
      CRICKET_SPORTS.filter((k) => !designs.includes(k)),
      "every cricket-design sport draws sponsor cells",
    ).toEqual([]);

    const cardless = probes.filter((p) => p.cards !== 1 || p.slotBox === null).map((p) => `${p.key}: ${p.cards} cards`);
    const wrongSlot = probes.filter((p) => p.slotBox !== null && p.slotData !== p.slot).map((p) => `${p.key}: drawn in ${p.slotData}`);
    // The slot IS its declared box (inside it, and it inside the slot) — except cricket's gold banner, which R23 sizes by its
    // content AND caps at the declared banner box: inside the box, anchored at its left edge and its floor edge.
    const goldBanner = (p: (typeof probes)[number]) => p.cricket && !p.carousel && p.slot === "banner";
    const undeclared = probes
      .filter((p) => {
        if (p.slotBox === null) return false;
        if (p.declared === null || !inside(p.slotBox, p.declared)) return true;
        if (!goldBanner(p)) return !inside(p.declared, p.slotBox);
        return Math.abs(p.slotBox.x - p.declared.x) > TOL || Math.abs(p.slotBox.y + p.slotBox.height - (p.declared.y + p.declared.height)) > TOL;
      })
      .map((p) => `${p.key}: slot ${fmt(p.slotBox)} vs declared ${fmt(p.declared)}`);
    const notFilling = probes.filter((p) => p.slotBox !== null && !p.fills).map((p) => p.key);
    const overScorebug = probes
      .filter((p) => p.slotBox !== null && (intersects(p.slotBox, p.safeArea) || (p.plateBox !== null && intersects(p.slotBox, p.plateBox))))
      .map((p) => `${p.key}: ${fmt(p.slotBox)} meets ${fmt(p.safeArea)}${p.plateBox === null ? "" : ` or the plate ${fmt(p.plateBox)}`}`);
    const lift = (p: (typeof probes)[number]) => 1080 - (p.slotBox!.y + p.slotBox!.height);
    const low = probes.filter((p) => p.slotBox !== null && lift(p) < BAR_BOTTOM_MIN_PX - TOL).map((p) => `${p.key}: ${lift(p).toFixed(1)}px off the floor`);
    const textChecked = floorReads.reduce((n, f) => n + f.checked, 0);
    const cricketTextChecked = floorReads.filter((f) => CRICKET_SPORTS.includes(f.sport)).reduce((n, f) => n + f.checked, 0);
    const below = floorReads.flatMap((f) => f.violators.map((b) => `${f.key}: ${b}`));
    expect(
      probes.filter((p) => p.slotBox !== null && (floorByKey.get(p.key)?.checked ?? 0) === 0).map((p) => p.key),
      "a sponsor card with no text read",
    ).toEqual([]);
    const overflowing = probes.flatMap((p) => p.overflow.map((o) => `${p.key}: ${o}`));
    const badCut = probes.filter((p) => !p.nameCutOk).map((p) => p.key);
    const lowerCut = slotCells.filter((p) => p.slot === "lower_third" && p.nameCut).length;
    const lowerThirds = slotCells.filter((p) => p.slot === "lower_third").length;
    // The face each cell pins (`data-sponsor-face`): full = a logo and `<host>/s/<code>` (R7; the host is `sponsorLinkHost()`,
    // the app's public base url - re-review N2); plain = the
    // monogram and nothing link-like (fix round 1, m3); witness = a full face whose name is the longest a sponsor can
    // have (80 characters) — too wide for any slot by the font's own metrics (sponsor-card.test.tsx), so it is the
    // ellipsis's and the clamp's witness (fix round 2). The 43-character name FITS every slot whole (758 px in an
    // 816 px lower-third column; two lines in the banner), so on its own it witnesses neither.
    const fullFaces = slotCells.filter((p) => p.face === "full");
    const plainFaces = slotCells.filter((p) => p.face === "plain");
    const witnessFaces = slotCells.filter((p) => p.face === "witness");
    const linked = [...fullFaces, ...witnessFaces];
    const shortLink = new RegExp(`^${sponsorLinkHost().replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}/s/[A-Z0-9]+$`);
    const linkless = linked.filter((p) => !shortLink.test(p.link ?? "") || !p.logo || p.mono).map((p) => `${p.key}: ${p.link}`);
    const plainWrong = plainFaces.filter((p) => p.link !== null || p.logo || !p.mono).map((p) => `${p.key}: link ${p.link}, logo ${p.logo}`);
    expect(fullFaces.length + plainFaces.length + witnessFaces.length, "every sponsor-slot cell names its face").toBe(slotCells.length);
    expect(plainFaces.length, "anti-vacuity: the plain face is drawn").toBeGreaterThan(0);
    // The witness is drawn on the gallery's face sports' every slot (`GALLERY_SPONSOR_FACE_SPORTS`: cricket and badminton, the
    // two the Result variants are drawn for — every other sport's slot cells pin only the title card), and it is cut on each
    // one (cleanly: `badCut` below). This asserted "every sport" while it keyed on `data-design`, which is `default` for all
    // of them, so it read one string and proved nothing per sport (T6b step 5 keys it by sport, and reads the declared set).
    expect(GALLERY_SPONSOR_FACE_SPORTS, "premise: cricket is a face sport — its own design's witness is read").toContain("cricket");
    const witnessSlots = new Set(witnessFaces.map((p) => `${p.sport}|${p.slot}`));
    const everySlot = new Set(GALLERY_SPONSOR_FACE_SPORTS.flatMap((d) => SPONSOR_STYLES.map((slot) => `${d}|${slot}`)));
    expect([...witnessSlots].sort(), "the witness reaches every face sport's every slot").toEqual([...everySlot].sort());
    const witnessWhole = witnessFaces.filter((p) => !p.nameCut).map((p) => p.key);
    // The scene's match card and its brand mark, where the scene draws them (Starting soon always does).
    const besideMatch = carouselCells.filter((p) => p.slotBox !== null && p.matchBox !== null);
    const overMatch = carouselCells
      .filter(
        (p) =>
          p.slotBox !== null &&
          ((p.matchBox !== null && intersects(p.slotBox, p.matchBox)) || (p.brandBox !== null && intersects(p.slotBox, p.brandBox))),
      )
      .map((p) => `${p.key}: carousel ${fmt(p.slotBox)} vs match card ${fmt(p.matchBox)}, brand ${fmt(p.brandBox)}`);
    console.log(
      `[9] cards checked: ${probes.length - cardless.length}, text elements: ${textChecked}, below ${TEXT_FLOOR_PX}px: ${below.length}, ` +
        `lowest lift: ${Math.min(...probes.filter((p) => p.slotBox).map(lift)).toFixed(1)}px, lower-third names cut: ${lowerCut} of ${lowerThirds}, ` +
        `faces: ${fullFaces.length} full, ${plainFaces.length} plain, ${witnessFaces.length} witness (cut: ${witnessFaces.length - witnessWhole.length}), ` +
        `carousel cards measured against a match card: ${besideMatch.length} of ${carouselCells.length}, over it: ${overMatch.length}`,
    );
    // Cricket's rows, counted apart: its looks are one-line FIT names (shrunk to FIT_FLOOR, then an ellipsis), its gold banner is
    // content-sized under the declared cap, and its carousel card is the core's, restyled into the cricket banner slot.
    const cricketBeside = besideMatch.filter((p) => p.cricket).length;
    const cricketShrunk = cricketSlotCells.filter((p) => p.nameFit !== null && p.nameFit < 1).length;
    const cricketCut = cricketSlotCells.filter((p) => p.nameCut).length;
    const cricketLowerCut = cricketSlotCells.filter((p) => p.slot === "lower_third" && p.nameCut).length;
    const cricketBanners = cricketSlotCells.filter(goldBanner);
    const cricketCapped = cricketBanners.filter((p) => p.slotBox !== null && p.declared !== null && Math.abs(p.slotBox.width - p.declared.width) <= TOL).length;
    console.log(
      `[9] cricket: slot cells ${cricketSlotCells.length}, carousel cells ${cricketCarousel.length} (against a match card: ${cricketBeside}), text elements ${cricketTextChecked}, ` +
        `names FIT-shrunk ${cricketShrunk}, names cut (only at FIT_FLOOR ${FIT_FLOOR}, one line, ellipsis) ${cricketCut}, lower-third cuts ${cricketLowerCut}, gold banners at the declared cap ${cricketCapped} of ${cricketBanners.length}`,
    );
    expect(besideMatch.length, "anti-vacuity: a carousel shares the canvas with a match card (Starting soon)").toBeGreaterThan(0);
    expect(cricketBeside, "anti-vacuity: a cricket carousel shares the canvas with cricket's scene card").toBeGreaterThan(0);
    expect(textChecked, "anti-vacuity: no sponsor text read").toBeGreaterThan(0);
    expect(cricketTextChecked, "anti-vacuity: no cricket sponsor text read").toBeGreaterThan(0);
    expect(cricketShrunk, "anti-vacuity: no cricket look name was FIT-shrunk").toBeGreaterThan(0);
    expect(cricketCut, "anti-vacuity: no cricket look name was cut (the witness)").toBeGreaterThan(0);
    expect(cricketLowerCut, "anti-vacuity: no cricket lower-third name was cut (the witness)").toBeGreaterThan(0);
    expect(cricketCapped, "anti-vacuity: no cricket gold banner grew to the declared cap (R23)").toBeGreaterThan(0);
    expect(lowerCut, "anti-vacuity: a name is cut on at least one lower third (the witness)").toBeGreaterThan(0);
    expect(witnessWhole, "anti-vacuity: the longest name allowed is cut on every slot (lower third, banner, chip)").toEqual([]);
    expect.soft(cardless, "a sponsor cell without exactly one card").toEqual([]);
    expect.soft(wrongSlot, "a card drawn in another look's slot").toEqual([]);
    expect.soft(undeclared, "a slot off its declared box").toEqual([]);
    expect.soft(notFilling, "a card that does not fill its slot").toEqual([]);
    expect.soft(overScorebug, "a sponsor slot over the design's declared box").toEqual([]);
    expect.soft(low, `a sponsor card under ${BAR_BOTTOM_MIN_PX} canvas px off the floor`).toEqual([]);
    expect.soft(below, `sponsor text below the ${TEXT_FLOOR_PX}px floor (cricket: and not FIT-shrunk from a base over it, nor a named mark at its pinned size)`).toEqual([]);
    expect.soft(overflowing, "sponsor content escaping its card").toEqual([]);
    expect.soft(badCut, "a cut name with no ellipsis or clamp (cricket: before FIT_FLOOR, or on more than one line)").toEqual([]);
    expect.soft(linkless, "R7: the full face's logo and short link").toEqual([]);
    expect.soft(plainWrong, "the plain face: the monogram, no logo, nothing link-like").toEqual([]);
    expect.soft(overMatch, "a carousel card over the scene's match card").toEqual([]);
  });

  // 8 — review a (PR #974): at the 30 px floor a crease line ran out of band and its ellipsis landed on the BOWLER'S
  // FIGURES ("0.3-0-…") while the name stayed whole. A number is the fact a broadcast graphic exists to carry: a name may
  // yield, a figure never does. Read at all three frames (the canvas is laid out at 1920 and scaled, so a frame changes
  // nothing — which is exactly the claim this check holds). Three halves: every crease figure, ball glyph and striker
  // mark is whole, inside its own entry and inside every box that clips it; no ellipsised box in a detail entry holds a
  // numeral (the old one-label shape, or any future one, fails here even with no figure box to read); and the striker's
  // mark LEADS its NAME — in the name's box, at its start edge, the name between it and the figures. After the name it
  // drifted toward the figures ("Fuji… * 31" reads as the not-out "31*") and could never hug an ellipsis (confirm pass).
  test("check 8: a figure is never cut — every crease figure and ball glyph whole, at Full HD, 844 and 390", async ({ page }) => {
    test.setTimeout(300_000);
    await signInStaff(page);
    for (const query of ["", "?frame=844", "?frame=390"]) {
      const declared = await openGallery(page, query);
      const read = await page.evaluate(probeCreaseFigures, { hostile: null, fitFloor: FIT_FLOOR, cricketSports: CRICKET_SPORTS, fullOver: BALLS_PER_OVER });
      console.log(
        `[8] frame ${query || "full"}: cells ${declared} (cricket ${read.cells}), figures + chips checked: ${read.figures} (on the strip: ${read.stripFigures}), striker marks checked: ${read.marks}, cut boxes read: ${read.ellipsised}, figures cut: ${read.cut.length}`,
      );
      expect(read.cells, `anti-vacuity: no cricket cell was read at ${query || "full"}`).toBeGreaterThan(0);
      expect(read.figures, `anti-vacuity: no crease figure or ball chip was read at ${query || "full"}`).toBeGreaterThan(0);
      // The strip's own figures, apart — the aggregate would hide a strip that drew nothing.
      expect(read.stripFigures, `anti-vacuity: no figure was read inside the cricket strip at ${query || "full"}`).toBeGreaterThan(0);
      expect(read.marks, `anti-vacuity: no striker mark was read at ${query || "full"}`).toBeGreaterThan(0);
      // The chip rows were topped up to a whole over before the read (m4): at least one row was, and a row short of it grew.
      expect(read.overs, `anti-vacuity: no chip row was read at ${query || "full"}`).toBeGreaterThan(0);
      expect(read.chipsFilled, `anti-vacuity: no chip row was topped up to the over's ${BALLS_PER_OVER} balls at ${query || "full"}`).toBeGreaterThan(0);
      console.log(`[8] frame ${query || "full"}: chip rows ${read.overs}, chips added to reach a ${BALLS_PER_OVER}-ball over: ${read.chipsFilled}`);
      expect.soft(read.cut, `figures cut at ${query || "full"}`).toEqual([]);
    }
  });

  // 8b — confirm pass, PR #974: check 8 reads the gallery's own names, and those never squeeze an entry down to its
  // figures — so the floor that holds them (`.ovl-detail-entry--figures { min-width: auto }`) went unread, and that rule
  // set to 0 passed check 8. Cricket only, with no sweep: the crease is the only detail line that carries figures.
  // T6b step 5: cricket now draws its own strip, so the hostile name is every batter and bowler name on it (400 characters,
  // no digits): each must shrink to FIT_FLOOR and then ellipse inside its own box while the figures stay whole.
  // (The bar's crease band, whose first name was squeezed here as well, with a "reached a floor" witness of its own, went
  // with the bar — per-sport overlay T1; the corner bug's striker line went with the switch.) Read at all three frames, as check 8
  // is (the brief's acceptance: "check 8 and 8b at 1920, 844 and 390"); a frame scales the one 1920 layout, so all three
  // must agree.
  test("check 8b: a hostile batter or bowler name ellipses on the cricket strip, and every figure still sits whole inside its own entry", async ({ page }) => {
    test.setTimeout(300_000);
    await signInStaff(page);
    let frames = 0;
    for (const query of ["", "?frame=844", "?frame=390"]) {
      const at = query || "full";
      const declared = await openGallery(page, query);
      const read = await page.evaluate(probeCreaseFigures, { hostile: HOSTILE_NAME, fitFloor: FIT_FLOOR, cricketSports: CRICKET_SPORTS, fullOver: null });
      console.log(
        `[8b] frame ${at}: cells ${declared} (cricket ${read.cells}), names squeezed: ${read.namesSqueezed} (batters ${read.batterNames}, bowlers ${read.bowlerNames}; shrunk to FIT_FLOOR ${FIT_FLOOR}: ${read.namesAtFloor}, ellipsised: ${read.namesEllipsised}), figures + chips + marks checked: ${read.figures + read.marks} (strip figures: ${read.stripFigures}), figures cut: ${read.cut.length}`,
      );
      expect(read.figures, `anti-vacuity: no figure was read at ${at}`).toBeGreaterThan(0);
      // The name YIELDS — it shrinks to FIT_FLOOR, then ellipses inside its own box — and the figures stay whole (the `cut` read below).
      expect(read.batterNames, `anti-vacuity: no batter name was squeezed at ${at}`).toBeGreaterThan(0);
      expect(read.bowlerNames, `anti-vacuity: no bowler name was squeezed at ${at}`).toBeGreaterThan(0);
      expect(read.namesEllipsised, `every squeezed name ellipses at ${at}`).toBe(read.namesSqueezed);
      expect(read.namesAtFloor, `every squeezed name shrinks to FIT_FLOOR first at ${at}`).toBe(read.namesSqueezed);
      expect(read.stripFigures, `anti-vacuity: no strip figure was read under the squeeze at ${at}`).toBeGreaterThan(0);
      expect.soft(read.cut, `figures cut under the squeeze at ${at}`).toEqual([]);
      frames++;
    }
    expect(frames, "frames checked").toBe(3);
  });

  // Owner ruling (1), 2026-10-19 (relayed by the coordinator): the Result card's headline is a MEASURED ladder — the full
  // result sentence, the same sentence with the winner's short code, that short sentence at the compact size, then the
  // highlights give way; each rung only when the one before does not fit on ONE line. (Round 1, item 2 before it: the
  // two-line clamp is the "A vs B" headline's alone, and a Result headline is never clamped.)
  //
  // Every Result card runs through the REAL producer and the REAL ladder: the gallery's stress mode
  // (`gallery-stress.ts`) makes every winner-bearing decided template one `fixture.decidedBy.*` sentence and gives each
  // side its own 43-character name, and the page is loaded in each locale. Sentences and locales come from the dictionaries on disk;
  // the cells from the page. Per card: nothing hidden (the card's own overflow, any text box cut — headline AND
  // highlights), no clamp, a rung-0..2 headline on ONE line, each rung taken only when the one before does not fit
  // (measured by a clone of the previous rung in the same card), and the highlights gone exactly at the last rung.
  test("check 4c: every Result card fits by the headline ladder — every locale × every decided sentence, a 43-character winner, the real producer", async ({
    page,
    baseURL,
  }) => {
    const dictRoot = fileURLToPath(new URL("../src/dictionaries/", import.meta.url));
    const locales = readdirSync(dictRoot, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);
    expect(locales.length, "anti-vacuity: the locales read").toBeGreaterThanOrEqual(4);
    const uiOf = (locale: string) => JSON.parse(readFileSync(`${dictRoot}${locale}/ui.json`, "utf8")) as Record<string, string>;
    const keysOf = (locale: string) => Object.keys(uiOf(locale)).filter((k) => k.startsWith("fixture.decidedBy."));
    // The timeout is the SUM of what the test does (`helpers/overlay-gallery-budget.ts`): one page load per (locale, sentence), each locale's
    // gs short-name pass and the one reach load, at the declared per-load allowance. Never a literal (class 20); e2e-ci-wiring holds it.
    const keysPerLocale = locales.map((l) => keysOf(l).length);
    test.setTimeout(resultLadderBudgetMs(keysPerLocale));
    await signInStaff(page);
    const WINNER = "Haruto Fujimoto and Kenji Watanabe-Yamamoto";
    expect(WINNER.length).toBe(43);
    // The away side its OWN long name (the gallery's own club name), so the capture is a real fixture, the winner is
    // 43 characters whoever wins, and the short rung must name the winning side by THAT side's code.
    const AWAY = "Northbridge Athletic Football & Social Club";
    expect(AWAY.length).toBe(43);
    expect(AWAY[0], "two different first letters, so two different codes").not.toBe(WINNER[0]);
    // The clock-and-goal and set designs' rung 1 (the sentence AND its method on one line) is only reachable with names this short: a
    // 43-character winner always falls to rung 3 (the box labels). Their gs pass runs once per locale with these.
    const SHORT_NAMES = ["Hawks", "Kestrels"] as const;

    // The sweep reads the designs' Result cards from the same loads and keeps their counts APART: cricket's own (`cricket-scene[data-scene-card="result"]`,
    // T6b: the `useResultRung` ladder, one authority, `result-ladder.ts`), the clock-and-goal and set designs' (`gs`) and the "other" design's
    // (`ot-sc[data-scene-card="result"]`, group 3 H11: chess, carrom, generic). A design whose Result cards reach zero fails on its own count.
    interface ResultRead {
      cells: number;
      hidden: string[];
      rungs: Record<string, number>;
      forced: number;
      winnerBearing: number;
      unforced: string[];
      /** Cricket only: text boxes that are ONE line (nowrap, holding no more than the font's own line), passed on that proof. */
      oneLine: number;
    }
    const newTotal = () => ({ loads: 0, cases: 0, hidden: [] as string[], rungs: { full: 0, short: 0, compact: 0, yield: 0 } as Record<string, number>, forced: 0, winnerBearing: 0, unforced: [] as string[], oneLine: 0, perLoad: new Set<number>() });
    const totals = { cricket: newTotal() };
    // G6/G7 carry-over: the clock-and-goal and set designs' Result cards (`gs-scene`, `shared/scene-card.tsx`) climb the SAME measured ladder
    // (`result-lines.ts`: rung 1 the sentence with its method on one line, 2 the method on a second line, 3 the box labels) and are counted APART,
    // rung by rung, like the slate's and cricket's. Their sentence is the design's own (`WIN 2 – 1 AFTER EXTRA TIME`), not the stress mode's
    // `fixture.decidedBy.*` template, so the forced-sentence check is not theirs; nothing hidden, the rung, and "taken only when the rung before
    // does not fit" are.
    //
    // Their sentence does not depend on the stress mode's `decided` key, so they are read ONCE per locale (never 17 times over the same cards), in two
    // passes counted apart: the 43-character names (every rung-3 card; the deepest rung the long names reach) and `SHORT_NAMES` (the only way rung 1 is
    // reached). A card that names no winner (a draw, an abandoned or cancelled match, a decision owed) draws a plain headline with NO rung
    // (`scene-card.tsx`'s `ResultCard`): that is the one card allowed off the ladder, and only where the cell's own `data-result-winner` says so.
    const newGs = () => ({ loads: 0, cases: 0, winnerBearing: 0, hidden: [] as string[], rungs: {} as Record<string, number>, perLoad: new Set<number>() });
    const gsLong = newGs();
    const gsShort = newGs();
    // The "other" design's Result cards (`readOther`): read at EVERY decided sentence's load (a credited result draws the model's own sentence, which is the key's), with the
    // 43-character names (rung 2 reached) and once per locale with `SHORT_NAMES` (rung 1 reached), counted apart like the gs designs'.
    const otherLong = newGs();
    const otherShort = newGs();
    type GsRead = { cells: number; winnerBearing: number; hidden: string[]; rungs: Record<string, number> };
    const addGs = (total: ReturnType<typeof newGs>, gs: GsRead, where: string) => {
      total.loads++;
      total.cases += gs.cells;
      total.winnerBearing += gs.winnerBearing;
      total.perLoad.add(gs.cells);
      total.hidden.push(...gs.hidden.map((h) => `${where} ${h}`));
      for (const [rung, n] of Object.entries(gs.rungs)) total.rungs[rung] = (total.rungs[rung] ?? 0) + n;
    };
    // Every page this test loads is counted HERE, so the budget's own load count (`resultLadderLoads`) is held to what the test really did.
    let pagesLoaded = 0;
    type Reader = "other" | "cricket" | "gs";
    // The sports each reader reads, off the registry (never listed here). A load of the WHOLE gallery hydrates every cell (557 of them: ~9.5 s on CI, run 47705654742's
    // heavy leg, and 69 loads of it took 694 s to a first verdict); a sport-filtered load (`?sport=a,b`) hydrates only those sports' cells (~1 s for one). A pass asks for
    // exactly the sports its readers read: the long-name sentences' other + cricket (the cards the forced sentence reaches), the gs designs' only once per locale.
    const SPORTS_READ_BY: Record<Reader, readonly string[]> = { other: OTHER_SPORTS, cricket: CRICKET_SPORTS, gs: [...CLOCK_GOAL_SPORTS, ...SET_SPORTS] };
    /** Cells the page held, per pass: what the filter bought, reported and held below. */
    const cellsPerPage: number[] = [];
    const sweep = async (
      locale: string,
      key: string,
      template: string,
      opts: { read: readonly Reader[]; names?: readonly [string, string]; extra?: Record<string, string> },
    ) => {
      pagesLoaded++;
      const names = opts.names ?? ([WINNER, AWAY] as const);
      await page.context().addCookies([{ name: "seazn_locale", value: locale, url: baseURL! }]);
      const sports = [...new Set(opts.read.flatMap((r) => SPORTS_READ_BY[r]))];
      expect(sports.length, `anti-vacuity: ${locale} ${key}: the readers of this pass read at least one sport`).toBeGreaterThan(0);
      const q = new URLSearchParams({ sport: sports.join(","), decided: key, name: names[0], away: names[1], ...opts.extra });
      cellsPerPage.push(await openGallery(page, `?${q.toString()}`));
      // The filter is real: the page holds the sports this pass reads and no other (a filter the page ignored would hold all eleven, and every pass would pay the whole page).
      const present = await page.evaluate(() => [...new Set([...document.querySelectorAll<HTMLElement>("[data-gallery-cell]")].map((c) => c.dataset.sport ?? ""))].sort());
      expect(present, `${locale} ${key}: the page holds exactly the sports this pass reads`).toEqual([...sports].sort());
      await page.evaluate(() => document.fonts.ready);
      await expect
        .poll(
          () =>
            page
              .locator(
                '[data-testid="ot-sc-headline"][data-result-rung]:not([data-result-ladder-settled="true"]), [data-testid="ot-sc-sentence-box"][data-result-rung]:not([data-result-ladder-settled="true"]), [data-testid="cricket-scene-headline"][data-result-rung]:not([data-result-ladder-settled="true"]), [data-testid="gs-scene-headline"][data-result-rung]:not([data-result-ladder-settled="true"])',
              )
              .count(),
          { message: `${locale} ${key}: every Result headline measured` },
        )
        .toBe(0);
      await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
      return page.evaluate(
        ({ template, names, score, fitFloor, read }) => {
          const linesOf = (el: HTMLElement) => Math.round(el.offsetHeight / parseFloat(getComputedStyle(el).lineHeight));
          // One reader per design with the four-rung ladder (cricket): where its cells, headline, card, side codes, ladder probes and highlights are, and what
          // a clone of the previous rung must look like to be measured in the same card.
          const designs = {
            cricket: {
              hasCard: (c: HTMLElement) => c.querySelector('[data-testid="cricket-scene"][data-scene-card="result"]') !== null,
              headline: '[data-testid="cricket-scene-headline"]',
              card: '[data-testid="cricket-scene-card"]',
              code: (w: string) => `[data-testid="cricket-scene-score-box"][data-side="${w}"] [data-testid="cricket-scene-code"]`,
              probe: '[data-testid="cricket-scene-probe"]',
              highlights: '[data-testid="cricket-scene-highlights"]',
              cloneTag: "p",
              cloneClass: (compact: boolean) => `cx-sn-head${compact ? " cx-sn-head--compact" : ""}`,
              cricket: true,
            },
          };
          const readDesign = (d: (typeof designs)[keyof typeof designs]): ResultRead => {
            const out: ResultRead = { cells: 0, hidden: [], rungs: {}, forced: 0, winnerBearing: 0, unforced: [], oneLine: 0 };
            const cells = [...document.querySelectorAll<HTMLElement>("[data-gallery-cell]")].filter(d.hasCard);
            for (const cell of cells) {
              const h = cell.querySelector<HTMLElement>(d.headline);
              const card = cell.querySelector<HTMLElement>(d.card);
              const where = cell.dataset.galleryCell ?? "?";
              if (!h || !card) {
                out.hidden.push(`${where}: no headline or card`);
                continue;
              }
              out.cells++;
              const rung = h.getAttribute("data-result-rung") ?? "none";
              out.rungs[rung] = (out.rungs[rung] ?? 0) + 1;
              // The side the cell's OUTCOME credits (`data-result-winner`, read off the snapshot, never the model), and that
              // side's own name and code: never the first tile's, which named the home side whoever won.
              const w = cell.dataset.resultWinner;
              if (w === "0" || w === "1") {
                out.winnerBearing++;
                const code = cell.querySelector(d.code(w))?.textContent ?? "";
                const full = template.replaceAll("{score}", score).replaceAll("{winner}", names[Number(w)]!);
                const short = template.replaceAll("{score}", score).replaceAll("{winner}", code);
                if (h.textContent === full || h.textContent === short) out.forced++;
                else out.unforced.push(`${where} [${rung}]: "${(h.textContent ?? "").slice(0, 48)}" is not the forced sentence naming side ${w} (${code})`);
              }
              // 1. Nothing hidden: the card's own overflow, then every text box in it (the headline AND the highlights).
              if (card.scrollHeight > card.clientHeight + 1) out.hidden.push(`${where} [${rung}]: the card hides ${card.scrollHeight - card.clientHeight}px`);
              for (const el of card.querySelectorAll<HTMLElement>("*")) {
                const own = [...el.childNodes].some((n) => n.nodeType === Node.TEXT_NODE && (n.textContent ?? "").trim() !== "");
                if (!own) continue;
                const cs = getComputedStyle(el) as CSSStyleDeclaration & { webkitLineClamp?: string };
                if (el === h && cs.webkitLineClamp !== undefined && cs.webkitLineClamp !== "" && cs.webkitLineClamp !== "none") {
                  out.hidden.push(`${where} [${rung}]: the Result headline is line-clamped (${cs.webkitLineClamp})`);
                }
                // Cricket's names, context line and the code in its tile are ONE-LINE boxes — `nowrap`, `overflow: hidden`, a
                // line-height of 1 to 1.1: the glyph box of the font overhangs the line box by a few pixels, which is not a cut
                // (the ink of capitals sits inside it). Their cut is horizontal and by design (an ellipsis after FIT_FLOOR); what
                // must never be cut is a total, read as `cricket-scene-figure`'s own width. A box passes on THIS proof, not on
                // its class: it must be `nowrap`, and hold no more than ONE line of its own font — measured with the browser's
                // own `line-height: normal` on a probe of the same face, so a second line (a box that wrapped and was cut) fails.
                let oneLine = false;
                if (d.cricket && cs.whiteSpace === "nowrap") {
                  const probe = document.createElement("span");
                  probe.textContent = "Hg";
                  probe.style.cssText = "position:absolute;visibility:hidden;white-space:nowrap;line-height:normal;" +
                    `font:${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily};letter-spacing:${cs.letterSpacing};`;
                  el.parentElement!.append(probe);
                  // Layout px (`offsetHeight`), as `scrollHeight` is: the gallery scales each preview, which a client rect would carry.
                  const oneLineHeight = probe.offsetHeight;
                  probe.remove();
                  oneLine = el.scrollHeight <= Math.ceil(oneLineHeight) + 1;
                  if (oneLine) out.oneLine++;
                }
                if (!oneLine && el.scrollHeight > el.clientHeight + 1 && cs.overflowY !== "visible") {
                  out.hidden.push(`${where} [${rung}]: "${(el.textContent ?? "").slice(0, 28)}" cut to ${el.clientHeight}px of ${el.scrollHeight}px`);
                }
              }
              if (d.cricket) {
                for (const fig of card.querySelectorAll<HTMLElement>('[data-testid="cricket-scene-figure"]')) {
                  if (fig.scrollWidth > fig.clientWidth + 1) out.hidden.push(`${where} [${rung}]: the total "${(fig.textContent ?? "").slice(0, 16)}" is cut (${fig.scrollWidth} in ${fig.clientWidth})`);
                }
              }
              // 2. A headline rung is ONE line; the last rung alone may wrap, and it alone drops the highlights.
              if (rung !== "yield" && linesOf(h) !== 1) out.hidden.push(`${where} [${rung}]: the headline runs ${linesOf(h)} lines`);
              const hasHighlights = cell.querySelector(d.highlights) !== null;
              if (rung === "yield" && hasHighlights) out.hidden.push(`${where} [yield]: the highlights did not give way`);
              // 3. Taken only when the rung before does not fit on one line: the previous rung, cloned into this card.
              //    short ← the full sentence at the headline size (the first probe's text); compact ← the short sentence at the
              //    headline size; yield ← the short sentence at the compact size (both the text on air).
              const previous: Record<string, { text: string; compact: boolean }> = {
                short: { text: cell.querySelector(d.probe)?.textContent ?? "", compact: false },
                compact: { text: h.textContent ?? "", compact: false },
                yield: { text: h.textContent ?? "", compact: true },
              };
              const prev = previous[rung];
              if (prev) {
                const probe = document.createElement(d.cloneTag);
                probe.className = d.cloneClass(prev.compact);
                probe.textContent = prev.text;
                h.after(probe);
                const lines = linesOf(probe);
                probe.remove();
                if (lines <= 1) out.hidden.push(`${where} [${rung}]: taken though the rung before fits on one line ("${(probe.textContent ?? "").slice(0, 40)}")`);
              }
            }
            return out;
          };
          // The set and clock-and-goal designs' Result cards: the shared scene card's headline box (`gs-scene-headline`, `data-result-rung` 1..3),
          // its sentence line and its hidden probe INSIDE the box (the ladder's own measuring element).
          const gsHasCard = (c: HTMLElement) => c.querySelector('[data-testid="gs-scene"][data-scene-card="result"]') !== null;
          const readGs = () => {
            const out = { cells: 0, winnerBearing: 0, hidden: [] as string[], rungs: {} as Record<string, number> };
            const cells = [...document.querySelectorAll<HTMLElement>("[data-gallery-cell]")].filter(gsHasCard);
            for (const cell of cells) {
              const where = cell.dataset.galleryCell ?? "?";
              const h = cell.querySelector<HTMLElement>('[data-testid="gs-scene-headline"]');
              const card = cell.querySelector<HTMLElement>('[data-testid="gs-scene-card"]');
              const sentence = cell.querySelector<HTMLElement>('[data-testid="gs-scene-sentence"]');
              if (!h || !card || !sentence) {
                out.hidden.push(`${where}: no headline, sentence or card`);
                continue;
              }
              out.cells++;
              const rung = h.getAttribute("data-result-rung") ?? "none";
              out.rungs[rung] = (out.rungs[rung] ?? 0) + 1;
              // The ladder is the sentence naming a winner (`ResultHeadline`, rung 1..3). A card whose cell names no winner (`data-result-winner`: a draw,
              // an abandoned or cancelled match, a decision owed) draws the plain headline and no rung; one that DOES name a winner must be on the ladder.
              const named = cell.dataset.resultWinner === "0" || cell.dataset.resultWinner === "1";
              if (named) out.winnerBearing++;
              if (rung === "none") {
                if (named) out.hidden.push(`${where}: names a winner (side ${cell.dataset.resultWinner}) but its headline is not on the ladder`);
              } else if (!["1", "2", "3"].includes(rung)) out.hidden.push(`${where}: rung "${rung}" is not on the ladder`);
              // Nothing hidden: the card's own overflow, then every text box in it that clips (`overflow` is not `visible`) and is TALLER than it shows.
              if (card.scrollHeight > card.clientHeight + 1) out.hidden.push(`${where} [${rung}]: the card hides ${card.scrollHeight - card.clientHeight}px`);
              for (const el of card.querySelectorAll<HTMLElement>("*")) {
                const own = [...el.childNodes].some((n) => n.nodeType === Node.TEXT_NODE && (n.textContent ?? "").trim() !== "");
                if (!own || el.classList.contains("gs-head-probe")) continue;
                const cs = getComputedStyle(el);
                if (cs.whiteSpace !== "nowrap" && el.scrollHeight > el.clientHeight + 1 && cs.overflowY !== "visible") {
                  out.hidden.push(`${where} [${rung}]: "${(el.textContent ?? "").slice(0, 28)}" cut to ${el.clientHeight}px of ${el.scrollHeight}px`);
                }
              }
              // A rung is taken only when the one before does not fit at the FIT floor — the previous rung's text measured in the headline's own
              // probe face, against the box: rung 2 ← the sentence and its method on one line; rung 3 ← the named sentence (the probe's last text).
              const methodLine = cell.querySelector('[data-testid="gs-scene-method"]')?.textContent ?? "";
              const previousText =
                rung === "2" ? `${sentence.textContent ?? ""} ${methodLine}`.trim() : rung === "3" ? (h.querySelector(".gs-head-probe")?.textContent ?? "") : null;
              if (previousText !== null && previousText !== "") {
                const probe = document.createElement("span");
                probe.className = "gs-head gs-head-probe";
                probe.textContent = previousText;
                h.append(probe);
                const taken = probe.getBoundingClientRect().width * fitFloor <= h.getBoundingClientRect().width;
                probe.remove();
                if (taken) out.hidden.push(`${where} [${rung}]: taken though the rung before fits on one line ("${previousText.slice(0, 40)}")`);
              }
            }
            return out;
          };
          // The "other" design's Result cards (chess, carrom, generic: `ot-sc`, `designs/other/scenes.tsx`): a headline box (`ot-sc-headline`, `data-result-rung` 1 or 2) holding the
          // scoreline or the model's sentence as ONE Fit line, and the hidden probe (`ot-sc-probe`) INSIDE it that the layout effect measures with. Rung 2 (each side as the box
          // labels it) is taken only when rung 1 (the names) does not fit one line at the FIT floor; the headline is never cut. A card that names no winner (a draw, an abandoned or
          // cancelled match) draws the plain headline with NO rung: the one card allowed off the ladder, and only where the cell's own `data-result-winner` says so.
          const otherHasCard = (c: HTMLElement) => c.querySelector('[data-testid="ot-sc"][data-scene-card="result"]') !== null;
          const readOther = () => {
            const out = { cells: 0, winnerBearing: 0, hidden: [] as string[], rungs: {} as Record<string, number> };
            const cells = [...document.querySelectorAll<HTMLElement>("[data-gallery-cell]")].filter(otherHasCard);
            for (const cell of cells) {
              const where = cell.dataset.galleryCell ?? "?";
              const h = cell.querySelector<HTMLElement>('[data-testid="ot-sc-headline"]');
              const card = cell.querySelector<HTMLElement>('[data-testid="ot-sc-card"]');
              if (!h || !card) {
                out.hidden.push(`${where}: no headline or card`);
                continue;
              }
              out.cells++;
              const rung = h.getAttribute("data-result-rung") ?? "none";
              out.rungs[rung] = (out.rungs[rung] ?? 0) + 1;
              const named = cell.dataset.resultWinner === "0" || cell.dataset.resultWinner === "1";
              if (named) out.winnerBearing++;
              if (rung === "none") {
                if (named) out.hidden.push(`${where}: names a winner (side ${cell.dataset.resultWinner}) but its headline is not on the ladder`);
              } else if (!["1", "2"].includes(rung)) out.hidden.push(`${where}: rung "${rung}" is not on the ladder`);
              // Nothing hidden: the card's own overflow, then every wrapping text box in it that clips and is TALLER than it shows.
              if (card.scrollHeight > card.clientHeight + 1) out.hidden.push(`${where} [${rung}]: the card hides ${card.scrollHeight - card.clientHeight}px`);
              for (const el of card.querySelectorAll<HTMLElement>("*")) {
                const own = [...el.childNodes].some((n) => n.nodeType === Node.TEXT_NODE && (n.textContent ?? "").trim() !== "");
                if (!own || el.matches('[data-testid="ot-sc-probe"], [data-testid="ot-sc-sentence-probe"]')) continue;
                const cs = getComputedStyle(el);
                if (cs.whiteSpace !== "nowrap" && el.scrollHeight > el.clientHeight + 1 && cs.overflowY !== "visible") {
                  out.hidden.push(`${where} [${rung}]: "${(el.textContent ?? "").slice(0, 28)}" cut to ${el.clientHeight}px of ${el.scrollHeight}px`);
                }
              }
              // The headline lines (the scoreline, the tie-break sentence, a plain word) are never ellipsised: a Result that names its winner in a cut line is not a result.
              for (const sel of ['[data-testid="ot-sc-title"]', '[data-testid="ot-sc-sentence"]', '[data-testid="ot-sc-plain"]']) {
                for (const el of card.querySelectorAll<HTMLElement>(sel)) {
                  if (el.scrollWidth > el.clientWidth + 1) out.hidden.push(`${where} [${rung}]: "${(el.textContent ?? "").slice(0, 28)}" is cut (${el.scrollWidth} in ${el.clientWidth})`);
                }
              }
              // A rung is taken only when the one before does not fit: the probe holds the LAST text the ladder measured (rung 1's), its width at the floor against the box.
              const probe = h.querySelector<HTMLElement>('[data-testid="ot-sc-probe"]');
              if (rung !== "none" && probe && (probe.textContent ?? "") !== "") {
                const fitsFirst = probe.getBoundingClientRect().width * fitFloor <= h.getBoundingClientRect().width;
                if (rung === "2" && fitsFirst) out.hidden.push(`${where} [2]: taken though the rung before fits on one line ("${(probe.textContent ?? "").slice(0, 40)}")`);
                if (rung === "1" && !fitsFirst) out.hidden.push(`${where} [1]: drawn though it does not fit one line at the floor ("${(probe.textContent ?? "").slice(0, 40)}")`);
              }
              // Rung 2 names each side as the box does (R49 / R51): the headline's own two names are the cell's box labels, and they differ (unless the load gives both sides ONE code, the widest-code load's `?code=`: then the labels are equal and so are the names).
              const labels = [0, 1].map((i) => (cell.querySelector(`[data-testid="ot-label-${i}"]`)?.textContent ?? "").trim());
              const title = cell.querySelector<HTMLElement>('[data-testid="ot-sc-title"]');
              if (rung === "2" && title && title.querySelector("b") !== null) {
                const m = /^(.+?) (?:\d+(?:[.,]\d+)?½?|½) – (?:\d+(?:[.,]\d+)?½?|½) (.+)$/.exec((title.textContent ?? "").trim());
                if (m === null) out.hidden.push(`${where} [2]: the scoreline "${(title.textContent ?? "").slice(0, 40)}" has no two names`);
                else if (labels[0] !== "" && (m[1] !== labels[0] || m[2] !== labels[1] || (m[1] === m[2] && labels[0] !== labels[1]))) out.hidden.push(`${where} [2]: the scoreline names ${m[1]} / ${m[2]}, the box labels are ${labels[0]} / ${labels[1]}`);
              }
            }
            return out;
          };
          // The reads below clone a rung, measure it and remove it, and every measure forces a layout of the WHOLE page: 480 previews. Each pass
          // reads only the cards of the designs it asks for (a long-name key sweep: the other design's and cricket's of the 480), so every other
          // cell is taken out of the layout first. A hidden cell is never read, and a read cell's size does not depend on its neighbours (a
          // preview is a fixed-width frame), so what is measured is what it was; the page is reloaded for the next pass.
          const owedBy: Record<string, (c: HTMLElement) => boolean> = { other: otherHasCard, cricket: designs.cricket.hasCard, gs: gsHasCard };
          const wanted = read.map((r) => owedBy[r]!);
          for (const cell of document.querySelectorAll<HTMLElement>("[data-gallery-cell]")) {
            if (!wanted.some((has) => has(cell))) cell.style.display = "none";
          }
          return {
            other: read.includes("other") ? readOther() : null,
            cricket: read.includes("cricket") ? readDesign(designs.cricket) : null,
            gs: read.includes("gs") ? readGs() : null,
          };
        },
        { template, names: [names[0], names[1]], score: "4–3", fitFloor: FIT_FLOOR, read: [...opts.read] },
      );
    };

    for (const locale of locales) {
      const ui = uiOf(locale);
      const keys = keysOf(locale);
      expect(keys.length, `anti-vacuity: ${locale}'s decided sentences`).toBeGreaterThanOrEqual(10);
      for (const [i, key] of keys.entries()) {
        // The first sentence's load also carries the gs designs' long-name read (their cards do not depend on the key: one read per locale).
        // The "other" design is a happy-path SAMPLE (owner 2026-12-06: /admin, no sweeps): its Result cards are read on each locale's first sentence's load (with the gs designs')
        // and on the short-name and widest-code loads below, not on all 16 sentences; cricket, the design whose ladder the sentence reaches, is read on every one.
        const read = await sweep(locale, key, ui[key]!, { read: i === 0 ? ["other", "cricket", "gs"] : ["cricket"] });
        if (read.gs !== null) addGs(gsLong, read.gs, `${locale} ${key}`);
        if (read.other !== null) addGs(otherLong, read.other, `${locale} ${key}`);
        for (const design of ["cricket"] as const) {
          const t = totals[design];
          const r = read[design]!;
          t.loads++;
          t.cases += r.cells;
          t.perLoad.add(r.cells);
          t.forced += r.forced;
          t.oneLine += r.oneLine;
          t.winnerBearing += r.winnerBearing;
          t.unforced.push(...r.unforced.map((u) => `${locale} ${key} ${u}`));
          t.hidden.push(...r.hidden.map((h) => `${locale} ${key} ${h}`));
          for (const [rung, n] of Object.entries(r.rungs)) t.rungs[rung] = (t.rungs[rung] ?? 0) + n;
        }
      }
      // The gs designs again with short names: rung 1 (the sentence with its method on one line) is reachable only here.
      const short = await sweep(locale, keys[0]!, ui[keys[0]!]!, { read: ["gs", "other"], names: SHORT_NAMES });
      addGs(gsShort, short.gs!, `${locale} (short names)`);
      addGs(otherShort, short.other!, `${locale} (short names)`);
    }
    // The "other" design's Result cards per load, from the MATRIX the page is built from, never a number typed here: a plain `ended` cell of every sport the registry maps to the
    // design is owed one (a LOWER bound: a credited / void variant cell draws a Result card too, so the page may hold more). No state, variant or sponsor sample is declared for it.
    const plainCell = (c: GalleryCell) =>
      c.momentSampleId === null && c.resultStatus === null && c.sponsorSlot === null && c.sponsorCard === null && !c.carousel && c.cardSampleId === null && !c.lockup &&
      c.stateSampleId === null && c.sideVariant === null && c.sponsorTier === null && c.sponsorBreakKind === null;
    expect(OTHER_SPORTS.length, "anti-vacuity: the registry maps sports to the other design").toBeGreaterThan(0);
    const owedOtherResultCells = galleryCells(designFor, []).filter((c) => plainCell(c) && c.snapshot === "ended" && OTHER_SPORTS.includes(c.sportKey)).length;
    for (const design of ["cricket"] as const) {
      const total = totals[design];
      console.log(
        `[4c] ${design}: locales ${locales.length} (${locales.join(", ")}), loads ${total.loads}, Result cards checked ${total.cases}, naming a winner ${total.winnerBearing}, showing the forced sentence ${total.forced}, rungs ${JSON.stringify(total.rungs)}, hidden ${total.hidden.length}`,
      );
      expect([...total.perLoad], `${design}: every load draws the same Result cells`).toHaveLength(1);
      expect(total.cases, `anti-vacuity: ${design}: every Result card of every load`).toBe(total.loads * [...total.perLoad][0]!);
      // A design that reaches no Result card is not checked at all: its rows are the zero that fails, never the other's.
      expect([...total.perLoad][0], `anti-vacuity: ${design} draws Result cards in every load`).toBeGreaterThan(0);
      // The verdict before the rung counts, so a ladder that stops early reds as the content it hides.
      expect(total.hidden.slice(0, 25), `${design}: Result cards hiding content or off the ladder (${total.hidden.length})`).toEqual([]);
      expect(total.winnerBearing, `anti-vacuity: ${design}: Result cards whose outcome names a winner`).toBeGreaterThan(0);
      // EVERY card that names a winner shows the forced sentence, naming the credited side by its own name or code — not
      // merely some card somewhere (a short rung naming the other side, or a stale code, drops a card out of this count).
      expect(total.unforced.slice(0, 25), `${design}: Result cards naming a winner without the forced sentence (${total.unforced.length})`).toEqual([]);
      expect(total.forced, `${design}: the forced sentence reached every card that names a winner`).toBe(total.winnerBearing);
      for (const r of ["full", "short", "compact"]) expect(total.rungs[r] ?? 0, `anti-vacuity: ${design}: rung ${r} reached`).toBeGreaterThan(0);
    }
    for (const [label, other, passes] of [["43-character names", otherLong, locales.length], ["short names", otherShort, locales.length]] as const) {
      console.log(`[4c] other (chess, carrom, generic), ${label}: loads ${other.loads}, Result cards checked ${other.cases}, naming a winner ${other.winnerBearing}, rungs ${JSON.stringify(other.rungs)}, hidden ${other.hidden.length}`);
      expect(other.loads, `other (${label}): one read per load (one sampled pass per locale, with 43-character names and with short names)`).toBe(passes);
      expect([...other.perLoad], `other (${label}): every load draws the same Result cells`).toHaveLength(1);
      expect([...other.perLoad][0], `anti-vacuity: other (${label}): the design draws Result cards in every load`).toBeGreaterThan(0);
      expect([...other.perLoad][0], `other (${label}): at least the plain ended cells the matrix owes`).toBeGreaterThanOrEqual(owedOtherResultCells);
      expect(other.cases, `anti-vacuity: other (${label}): every Result card of every load`).toBe(other.loads * [...other.perLoad][0]!);
      expect(other.hidden.slice(0, 25), `other (${label}): Result cards hiding content or off the ladder (${other.hidden.length})`).toEqual([]);
      expect(other.winnerBearing, `anti-vacuity: other (${label}): Result cards whose outcome names a winner`).toBeGreaterThan(0);
    }
    expect([...otherLong.perLoad][0], "the long-name and short-name reads draw the same Result cells").toBe([...otherShort.perLoad][0]);
    expect(otherLong.rungs["2"] ?? 0, "anti-vacuity: other: rung 2 (each side as the box labels it) reached by the 43-character names").toBeGreaterThan(0);
    expect(otherShort.rungs["1"] ?? 0, "anti-vacuity: other: rung 1 (the names) reached by short names").toBeGreaterThan(0);
    for (const [label, gs] of [["43-character names", gsLong], ["short names", gsShort]] as const) {
      console.log(`[4c] gs (clock-and-goal and set), ${label}: passes ${gs.loads}, Result cards checked ${gs.cases}, naming a winner ${gs.winnerBearing}, rungs ${JSON.stringify(gs.rungs)}, hidden ${gs.hidden.length}`);
      expect(gs.loads, `gs (${label}): one pass per locale`).toBe(locales.length);
      expect([...gs.perLoad], `gs (${label}): every pass draws the same Result cells`).toHaveLength(1);
      expect([...gs.perLoad][0], `anti-vacuity: gs (${label}): the clock-and-goal and set designs draw Result cards in every pass`).toBeGreaterThan(0);
      expect(gs.cases, `anti-vacuity: gs (${label}): every Result card of every pass`).toBe(gs.loads * [...gs.perLoad][0]!);
      expect(gs.hidden.slice(0, 25), `gs (${label}): Result cards hiding content or off the ladder (${gs.hidden.length})`).toEqual([]);
      expect(gs.winnerBearing, `anti-vacuity: gs (${label}): Result cards whose outcome names a winner`).toBeGreaterThan(0);
    }
    expect([...gsLong.perLoad][0], "the long-name and short-name passes draw the same Result cells").toBe([...gsShort.perLoad][0]);
    // The deepest rung the 43-character names reach, and the shallowest only short names can.
    expect(gsLong.rungs["3"] ?? 0, "anti-vacuity: gs: rung 3 (the box labels) reached by the 43-character names").toBeGreaterThan(0);
    expect(gsShort.rungs["1"] ?? 0, "anti-vacuity: gs: rung 1 (the sentence and its method on one line) reached by short names").toBeGreaterThan(0);
    // Cricket's one-line boxes were passed on the one-line proof (and only those): the proof ran.
    console.log(`[4c] cricket one-line text boxes passed on the one-line proof: ${totals.cricket.oneLine}`);
    expect(totals.cricket.oneLine, "anti-vacuity: no cricket text box was read as one line").toBeGreaterThan(0);
    expect(owedOtherResultCells, "anti-vacuity: the matrix owes the other design Result cards").toBeGreaterThan(0);

    // The last rung: the widest code the badge bound allows (`?code=`, the model's own `short` — cut to BADGE_MAX_CHARS,
    // four, since #987's confirm pass, so a longer one would air as its first four) runs even the compact short sentence
    // past one line in cricket's narrowest card — the highlights give way, and the card still hides nothing. ÆÆÆÆ is the
    // face's widest four capitals (check 4d's `WIDE_CODE_PAIRS`). The other design's ladder has two rungs and no highlights: the same load must
    // draw its Result cards whole too.
    const reach = await sweep("fr", "fixture.decidedBy.settled.organiser", uiOf("fr")["fixture.decidedBy.settled.organiser"]!, { read: ["other", "cricket"], extra: { code: "ÆÆÆÆ" } });
    expect(reach.other!.cells, "anti-vacuity: other: the widest-code load drew Result cards").toBeGreaterThan(0);
    expect(reach.other!.hidden.slice(0, 25), "other: the widest-code load's Result cards hide nothing").toEqual([]);
    // The deepest rung cricket's card can reach is READ OFF THE LOADS, never typed: the deepest rung any of its ordinary
    // loads (every locale x every decided sentence, above) reached, by the ladder's own declared order (`RESULT_RUNG_NAMES`). The
    // widest-code load must reach AT LEAST that deep, so it is never a weaker probe than the sweep it sits beside; and the sweep itself
    // must have reached `compact` (the floor, named from the same declaration), so a ladder that stopped early reds in both places.
    //
    // Why not a typed `yield`: this check used to type it, and CI measured the widest-code load stopping at `compact` with no `yield` card.
    // Cricket's plate is strip-wide and stops at `compact` the same way (measured: 6 compact, 0 yield). The ladder's fourth step is held by
    // `result-ladder.test.ts` (`pickResultRung`), and the yield-only checks in the reader (the highlights give way, the clone of the
    // compact rung) run wherever a load does reach it, counted on the line below.
    const depthOf = (rungs: Record<string, number>) => RESULT_RUNG_NAMES.reduce((deepest, name, i) => ((rungs[name] ?? 0) > 0 ? i : deepest), -1);
    const compactDepth = RESULT_RUNG_NAMES.indexOf("compact");
    for (const design of ["cricket"] as const) {
      const r = reach[design]!;
      const sweepDepth = depthOf(totals[design].rungs);
      const reachDepth = depthOf(r.rungs);
      console.log(
        `[4c] ${design} last rung (fr, organiser, the widest four-character code): cards ${r.cells}, rungs ${JSON.stringify(r.rungs)}, hidden ${r.hidden.length}; ` +
          `deepest rung the sweep reached: ${RESULT_RUNG_NAMES[sweepDepth] ?? "none"}, the widest-code load: ${RESULT_RUNG_NAMES[reachDepth] ?? "none"}, yield cards in the sweep: ${totals[design].rungs.yield ?? 0}`,
      );
      expect(r.cells, `anti-vacuity: ${design}: the widest-code load drew Result cards`).toBeGreaterThan(0);
      expect(sweepDepth, `anti-vacuity: ${design}: the sweep reached the ${RESULT_RUNG_NAMES[compactDepth]} rung at least`).toBeGreaterThanOrEqual(compactDepth);
      expect(
        reachDepth,
        `anti-vacuity: ${design}: the widest-code load reached the deepest rung the sweep did (${RESULT_RUNG_NAMES[sweepDepth]}), reached ${RESULT_RUNG_NAMES[reachDepth] ?? "none"}`,
      ).toBeGreaterThanOrEqual(sweepDepth);
      expect(r.hidden.slice(0, 25)).toEqual([]);
    }
    // The budget the timeout was derived from is the work the test did: the sentences of every locale, each locale's gs short pass, the reach load.
    console.log(`[4c] pages loaded ${pagesLoaded}, budgeted ${resultLadderLoads(keysPerLocale)}`);
    // What the sport filter bought, reported: the cells hydrated over every pass against the whole page's, and the passes that loaded fewer. A pass that reads fewer sports than the
    // widest (the per-sentence loads against each locale's first, which also reads the gs designs) must have loaded fewer cells, or the filter is inert.
    const widest = Math.max(...cellsPerPage);
    const narrower = cellsPerPage.filter((n) => n < widest).length;
    console.log(`[4c] cells hydrated: ${cellsPerPage.reduce((n, c) => n + c, 0)} over ${cellsPerPage.length} pages (the widest page ${widest}, ${narrower} pages narrower, the narrowest ${Math.min(...cellsPerPage)})`);
    expect(cellsPerPage.length, "every page this test loaded reported its cells").toBe(pagesLoaded);
    expect(narrower, "anti-vacuity: the sport filter narrowed the per-sentence passes below the widest page").toBeGreaterThan(0);
    expect(pagesLoaded, "the pages check 4c loaded are the ones its timeout was derived for (helpers/overlay-gallery-budget.ts)").toBe(resultLadderLoads(keysPerLocale));
  });

  // R51 (G2b): Harlow v Harrow are six-letter names, so they now air as LABELS (HARLOW / HARROW) and no longer collide at all;
  // the collision the verdicts below were written for is driven by the other two pairs (`COLLISION_PAIRS`): two equal labels
  // (C16's fallback to codes) and two long names sharing a three-letter prefix (the code ladder's widening).
  // fix/overlay-team-code-disambiguation (owner ruling 2026-10-19): the overlay's side codes are the public site's
  // `disambiguatedShorts` pair. Three letters per name aired Harlow and Harrow as HAR / HAR — on the bug, at the bar's
  // tightest rung, on the tiles, and in the Result card's short rung ("HAR won 4–3 on penalties"), which named nobody.
  // Every cell of every sport's design, read off the RENDERED page: the two sides' codes differ wherever both are
  // drawn, each side has ONE code across every design, and every short Result rung names the credited side (the cell's
  // own `data-result-winner`, read off the snapshot) by that side's code. Per-sport overlay T1: the bar and its name
  // ladder are gone, so the surfaces are the bug and the tiles, and the "≥ 2 templates" premise became one design per
  // sport, counted against the engine's own sport registry. T6b step 5: cricket's surfaces are its own — the scene cards'
  // side totals (`cricket-scene-score-box`, the tiles' counterpart: both codes at once) and the strip's plate (one hero
  // code, which must be one of the pair) — read apart from the bug's, and its Result card's short rung the same way.
  for (const { names: NAMES, kind, why } of COLLISION_PAIRS) test(`check 4d: ${why} (${NAMES.join(" v ")}) read two different ${kind === "labels" ? "labels" : "codes"} on every sport's design — bug, tiles, short Result rung`, async ({
    page,
    baseURL,
  }) => {
    test.setTimeout(300_000);
    await signInStaff(page);
    // The premise per pair, off the real rules (never the verdict): which of the three things the pair IS.
    const fitsLabel = NAMES.map((n) => Array.from(n).length <= BOX_NAME_MAX_CHARS);
    // Owner 2026-12-04 (the compact scorebug): the clock-and-goal bug and the set box draw a name WHOLE up to `NAME_MAX_CHARS`, while the tiles
    // and the Result card read the label (`BOX_NAME_MAX_CHARS`) — so a name in the band between the two is read two ways ON PURPOSE, and
    // "one code everywhere" is the wrong claim for it. No pair here may sit in that band.
    expect(
      NAMES.filter((n) => Array.from(n).length > BOX_NAME_MAX_CHARS && Array.from(n).length <= NAME_MAX_CHARS),
      "premise: no name sits between the label bound and the compact bug's whole-name bound",
    ).toEqual([]);
    if (kind === "labels") {
      expect(fitsLabel, "premise: both names fit the label bound, so they air as labels").toEqual([true, true]);
      expect(NAMES[0].toUpperCase(), "premise: the two labels differ, so no fallback is owed").not.toBe(NAMES[1].toUpperCase());
    } else if (kind === "tie") {
      expect(fitsLabel, "premise: both names fit the label bound").toEqual([true, true]);
      expect(NAMES[0].toUpperCase(), "premise: the two labels are EQUAL, so both sides must fall back to codes (C16)").toBe(NAMES[1].toUpperCase());
    } else {
      expect(fitsLabel, "premise: both names exceed the label bound, so they air as codes").toEqual([false, false]);
      expect(teamShortOf(NAMES[0]), "premise: the naive three-letter team code collides").toBe(teamShortOf(NAMES[1]));
    }
    const key = "fixture.decidedBy.shootout";
    const ui = JSON.parse(readFileSync(fileURLToPath(new URL("../src/dictionaries/en/ui.json", import.meta.url)), "utf8")) as Record<string, string>;
    const template = ui[key]!;
    expect(template, "the forced sentence names its winner").toContain("{winner}");
    await page.context().addCookies([{ name: "seazn_locale", value: "en", url: baseURL! }]);
    await openGallery(page, `?${new URLSearchParams({ decided: key, name: NAMES[0], away: NAMES[1] }).toString()}`);
    await page.evaluate(() => document.fonts.ready);
    await expect
      .poll(
        () =>
          page
            .locator(
              '[data-testid="ot-sc-headline"][data-result-rung]:not([data-result-ladder-settled="true"]), [data-testid="ot-sc-sentence-box"][data-result-rung]:not([data-result-ladder-settled="true"]), [data-testid="cricket-scene-headline"][data-result-rung]:not([data-result-ladder-settled="true"]), [data-testid="gs-scene-headline"][data-result-rung]:not([data-result-ladder-settled="true"])',
            )
            .count(),
        { message: "every Result headline measured" },
      )
      .toBe(0);
    const read = await page.evaluate(
      ({ template, score }) => {
        const text = (el: Element | null | undefined) => (el?.textContent ?? "").trim();
        const out = {
          cells: 0,
          perSport: {} as Record<string, { designs: string[]; cells: number; pairs: number }>,
          pairs: { bug: 0, tiles: 0, scene: 0 } as Record<string, number>,
          same: [] as string[],
          codes: [[], []] as string[][],
          // G7's side-variant cells draw sides of their own (long names, an 8-code-point label, masked youths, a pair): they are not
          // Harlow and Harrow, so they are counted here and read by check 11, never folded into "one code per side".
          variantCells: 0,
          // Cricket's strip carries ONE code, the hero's: each must be one of the pair, never a third.
          heroCodes: [] as string[],
          wrongShort: [] as string[],
          cricketWinnerBearing: 0,
          cricketShortRungs: 0,
        };
        for (const cell of document.querySelectorAll<HTMLElement>("[data-gallery-cell]")) {
          const where = cell.dataset.galleryCell ?? "?";
          const sport = cell.dataset.sport ?? "?";
          const design = cell.dataset.design ?? "?";
          out.cells++;
          const per = (out.perSport[sport] ??= { designs: [], cells: 0, pairs: 0 });
          if (!per.designs.includes(design)) per.designs.push(design);
          per.cells++;
          if ((cell.dataset.sideVariant ?? "") !== "") {
            out.variantCells++;
            continue;
          }
          const pair = (surface: string, home: string, away: string) => {
            out.pairs[surface] = (out.pairs[surface] ?? 0) + 1;
            per.pairs++;
            out.codes[0]!.push(home);
            out.codes[1]!.push(away);
            if (home === "" || away === "" || home === away) out.same.push(`${where} ${surface}: "${home}" / "${away}"`);
          };
          // The scorebug's code column — both rows, where both are drawn (cricket's bug carries one hero row).
          // The clock-and-goal bug's code column (`cg-code-0` / `cg-code-1`) is the same surface for football, hockey and ice hockey.
          // The set design's box labels (`.st-nm`, `OverlaySide.short`: the same side token the bug's code cell holds) are the same surface for
          // tennis, badminton, table tennis and volleyball (groups 1-2 G5b).
          // The other design's box labels (`ot-label-0` / `ot-label-1`, `bugLabelsOf`: the whole name up to 12 characters, else its code) are the same surface for chess, carrom and generic.
          const bug = [...cell.querySelectorAll('.cg-code, .st-nm, [data-testid^="ot-label-"]')].map(text);
          if (bug.length === 2) pair("bug", bug[0]!, bug[1]!);
          // The other design's Starting soon tiles (each side's box label over its name).
          const tile = (i: number) => cell.querySelector(`[data-testid="ot-sc-team"][data-side="${i}"] [data-testid="ot-sc-code"]`);
          if (tile(0) && tile(1)) pair("tiles", text(tile(0)), text(tile(1)));
          // Cricket: the scene cards' side codes (both at once, the tiles' counterpart) and the strip's hero code.
          const sceneCodes = [...cell.querySelectorAll('[data-testid="cricket-scene-code"]')].map(text);
          if (sceneCodes.length === 2) pair("scene", sceneCodes[0]!, sceneCodes[1]!);
          else if (sceneCodes.length !== 0) out.same.push(`${where} scene: ${sceneCodes.length} side codes drawn, not two`);
          const hero = cell.querySelector('[data-testid="cricket-team"]');
          if (hero) out.heroCodes.push(text(hero));
          // Cricket's Result card's short rung (the ladder's second probe): the credited side, by its own code. (The other design's Result rung 2 names each side as its box
          // labels it - check 4c's reader holds it to the cell's own `ot-label-*`.)
          const w = cell.dataset.resultWinner;
          // Cricket's Result card: the same ladder's second probe, the credited side's code off its own score box.
          const cricketProbes = [...cell.querySelectorAll('[data-testid="cricket-scene-probe"]')];
          const box = (i: number) => cell.querySelector(`[data-testid="cricket-scene-score-box"][data-side="${i}"] [data-testid="cricket-scene-code"]`);
          if ((w === "0" || w === "1") && cricketProbes.length >= 2 && box(0) && box(1)) {
            out.cricketWinnerBearing++;
            const codes = [text(box(0)), text(box(1))];
            const want = template.replaceAll("{score}", score).replaceAll("{winner}", codes[Number(w)]!);
            const other = template.replaceAll("{score}", score).replaceAll("{winner}", codes[1 - Number(w)]!);
            const got = text(cricketProbes[1]);
            if (got === want && got !== other) out.cricketShortRungs++;
            else out.wrongShort.push(`${where}: cricket short rung "${got}", want "${want}"`);
          }
        }
        return out;
      },
      { template, score: "4–3" },
    );
    const unique = (xs: string[]) => [...new Set(xs)];
    // The cells set aside are exactly the matrix's side-variant cells (`galleryCells`' own count, as check 11 reads it) — not a filter that
    // quietly drops whatever disagrees.
    const owedVariantCells = galleryCells(designFor, []).filter((c) => c.sideVariant !== null).length;
    expect(owedVariantCells, "anti-vacuity: the matrix owes side-variant cells").toBeGreaterThan(0);
    expect(read.variantCells, "the side-variant cells set aside are the ones the matrix owes").toBe(owedVariantCells);
    console.log(
      `[4d] cells ${read.cells} (side-variant set aside: ${read.variantCells}), pairs ${JSON.stringify(read.pairs)}, per sport ${JSON.stringify(read.perSport)}, codes ${JSON.stringify(read.codes.map(unique))}, cricket short Result rungs ${read.cricketShortRungs}/${read.cricketWinnerBearing}, cricket strip hero codes ${JSON.stringify(unique(read.heroCodes))} (${read.heroCodes.length})`,
    );
    // Anti-vacuity, counted against the SPORTS — the engine's own registry, never a list typed here: every engine sport
    // is drawn, by exactly one design (per-sport overlay T1), and drew both sides' codes; and every surface was read.
    const engineSports = builtinModules.map((m) => m.key).sort();
    const drawnSports = Object.keys(read.perSport).sort();
    console.log(`[4d] sports checked: ${drawnSports.length} of the engine's ${engineSports.length}`);
    expect(engineSports.length, "anti-vacuity: the engine's sports").toBeGreaterThan(0);
    expect(drawnSports, "the gallery draws every engine sport, and nothing else").toEqual(engineSports);
    for (const sport of drawnSports) {
      expect(read.perSport[sport]!.designs, `${sport}: drawn by exactly one design`).toHaveLength(1);
      expect(read.perSport[sport]!.pairs, `anti-vacuity: ${sport} drew both sides' codes`).toBeGreaterThan(0);
    }
    // `scene` is cricket's: the scene cards' two side codes. Cricket's sport row above reaches its `pairs` through it.
    for (const surface of ["bug", "tiles", "scene"]) expect(read.pairs[surface] ?? 0, `anti-vacuity: ${surface} pairs read`).toBeGreaterThan(0);
    expect(read.heroCodes.length, "anti-vacuity: cricket's strip drew a hero code").toBeGreaterThan(0);
    // The verdicts: never one code for both sides, and ONE code per side on every design and surface.
    expect(read.same.slice(0, 25), `sides drawn with the same code (${read.same.length})`).toEqual([]);
    expect(unique(read.codes[0]!), "Harlow reads one code everywhere").toHaveLength(1);
    expect(unique(read.codes[1]!), "Harrow reads one code everywhere").toHaveLength(1);
    expect(unique(read.codes[0]!)[0]).not.toBe(unique(read.codes[1]!)[0]);
    // The strip's hero code is one of the pair — the same ONE code the scene cards and the bug give that side.
    expect(
      unique(read.heroCodes).filter((c) => c !== unique(read.codes[0]!)[0] && c !== unique(read.codes[1]!)[0]),
      "cricket's strip draws a code that belongs to neither side",
    ).toEqual([]);
    // Every cricket short Result rung names the credited side by its own code.
    expect(read.wrongShort.slice(0, 25), `short Result rungs naming the wrong side or an ambiguous code (${read.wrongShort.length})`).toEqual([]);
    expect(read.cricketWinnerBearing, "anti-vacuity: cricket Result cards whose outcome names a winner").toBeGreaterThan(0);
    expect(read.cricketShortRungs, "every cricket short Result rung names the credited side by its own code").toBe(read.cricketWinnerBearing);

  });

  // The fit (#987 confirm pass N2 / M6), its own test since R51: the sweep reads six-plus pairs at three frames and has nothing
  // to do with which pair the collision tests above drive.
  test("check 4d (fit): the widest codes and the 8-code-point labels fit the bug and the tiles at 1920, 844 and 390", async ({ page, baseURL }) => {
    test.setTimeout(900_000);
    await signInStaff(page);
    await page.context().addCookies([{ name: "seazn_locale", value: "en", url: baseURL! }]);
    // The fit (#987 confirm pass N2 / M6): the widest four-letter codes the ladder mints, at all three frames, on the
    // bug and the tiles. Harlow / Harrow alone measured HARL / HARR (86.8 / 89.0 px), which fit a column that WOME
    // (100.4) and TOWN (99.1) overflow — one lucky sample, so the sweep carries the widest.
    for (const frame of FIT_FRAMES) {
      for (const { name, away, codes } of WIDE_CODE_PAIRS) {
        const params = new URLSearchParams({ name, away });
        if (frame !== "") params.set("frame", frame);
        await openGallery(page, `?${params.toString()}`);
        await page.evaluate(() => document.fonts.ready);
        const fit = await page.evaluate(probeCodeFit, CANVAS_W);
        const at = `${frame || "1920"} ${codes.join("/")}`;
        // Groups 1-2 G4b: football, hockey and ice hockey draw the clock-and-goal bug, which has NO widening machinery to prove
        // (`.cg-code` is a content-sized box with a floor, not a declared column). The equivalent claim, read off the page: the widest
        // codes the ladder mints cannot push the bug out of the box its design declares (`sceneCardSafeArea`, on the cell).
        const clockGoalBugs = await page.evaluate((canvasW) => {
          const out: { where: string; codes: string[]; right: number; areaRight: number }[] = [];
          for (const cell of document.querySelectorAll<HTMLElement>("[data-gallery-cell]")) {
            const root = cell.querySelector<HTMLElement>('[data-testid="ovl-root"]');
            const bug = cell.querySelector<HTMLElement>('[data-testid="ovl-design-clock-goal"] [data-testid="cg-bug"]');
            if (!root || !bug) continue;
            const rootBox = root.getBoundingClientRect();
            const scale = rootBox.width / canvasW;
            const area = JSON.parse(cell.dataset.safeArea ?? "null") as { x: number; width: number } | null;
            out.push({
              where: cell.dataset.galleryCell ?? "?",
              codes: [...bug.querySelectorAll<HTMLElement>(".cg-code")].map((el) => (el.textContent ?? "").trim()),
              right: (bug.getBoundingClientRect().right - rootBox.left) / scale,
              areaRight: area === null ? Number.NaN : area.x + area.width,
            });
          }
          return out;
        }, CANVAS_W);
        expect(clockGoalBugs.length, `anti-vacuity: clock-and-goal bugs measured at ${at}`).toBeGreaterThan(0);
        expect(clockGoalBugs.filter((b) => !(b.areaRight > 0) || b.codes.length !== 2 || b.codes.some((c) => c === "")).map((b) => b.where), `premise: every clock-and-goal bug read its declared box and both codes at ${at}`).toEqual([]);
        expect.soft(
          clockGoalBugs.filter((b) => b.right > b.areaRight + TOL).map((b) => `${b.where}: "${b.codes.join("/")}" bug ends at ${b.right.toFixed(1)}px, declared box ends at ${b.areaRight}px`),
          `clock-and-goal bugs pushed out of their declared box by the widest codes at ${at}`,
        ).toEqual([]);
        // Groups 1-2 G5b: tennis, badminton, table tennis and volleyball draw the set box, whose side label (`.st-nm`, `OverlaySide.short`) is
        // a one-line box that ellipsises, with no widening machinery to prove either. The equivalent claims, read off the page: the widest
        // codes the ladder mints are never cut (a clipped label is the floor bought at the name's expense), and cannot push the box out of
        // the box its design declares (`sceneCardSafeArea`, on the cell).
        const setBoxes = await page.evaluate((canvasW) => {
          const out: { where: string; labels: string[]; cut: string[]; right: number; areaRight: number }[] = [];
          for (const cell of document.querySelectorAll<HTMLElement>("[data-gallery-cell]")) {
            const root = cell.querySelector<HTMLElement>('[data-testid="ovl-root"]');
            const box = cell.querySelector<HTMLElement>('[data-testid="ovl-design-set"] [data-testid="st-box"]');
            if (!root || !box) continue;
            const rootBox = root.getBoundingClientRect();
            const scale = rootBox.width / canvasW;
            const area = JSON.parse(cell.dataset.safeArea ?? "null") as { x: number; width: number } | null;
            const labels = [...box.querySelectorAll<HTMLElement>(".st-nm")];
            out.push({
              where: cell.dataset.galleryCell ?? "?",
              labels: labels.map((el) => (el.textContent ?? "").trim()),
              cut: labels.filter((el) => el.scrollWidth > el.clientWidth + 1).map((el) => `"${(el.textContent ?? "").trim()}" ${el.scrollWidth} in ${el.clientWidth}`),
              right: (box.getBoundingClientRect().right - rootBox.left) / scale,
              areaRight: area === null ? Number.NaN : area.x + area.width,
            });
          }
          return out;
        }, CANVAS_W);
        expect(setBoxes.length, `anti-vacuity: set boxes measured at ${at}`).toBeGreaterThan(0);
        expect(setBoxes.filter((b) => !(b.areaRight > 0) || b.labels.length !== 2 || b.labels.some((l) => l === "")).map((b) => b.where), `premise: every set box read its declared box and both labels at ${at}`).toEqual([]);
        expect.soft(
          setBoxes.filter((b) => b.cut.length > 0).map((b) => `${b.where}: ${b.cut.join(", ")}`),
          `set-box labels cut by the widest codes at ${at}`,
        ).toEqual([]);
        expect.soft(
          setBoxes.filter((b) => b.right > b.areaRight + TOL).map((b) => `${b.where}: "${b.labels.join("/")}" box ends at ${b.right.toFixed(1)}px, declared box ends at ${b.areaRight}px`),
          `set boxes pushed out of their declared box by the widest codes at ${at}`,
        ).toEqual([]);
        const widest = (xs: CodeFit[]) => xs.reduce((m, x) => (x.ink > m.ink ? x : m), { ink: 0, room: 0, code: "", where: "" });
        const surfaces = ["tiles", "scene", "strip"] as const;
        const summary = surfaces.map((s) => {
          const w = widest(fit[s]);
          return `${s} ${fit[s].length} (widest "${w.code}" ${w.ink.toFixed(1)} in ${w.room.toFixed(1)})`;
        });
        console.log(`[4d fit] frame ${at}: ${summary.join(", ")}`);
        for (const surface of surfaces) {
          expect(fit[surface].length, `anti-vacuity: ${surface} codes measured at ${at}`).toBeGreaterThan(0);
          // The premise: this load drew the codes it is here for, on this surface. The strip draws ONE side's code (the hero's):
          // it owes one of the pair, every other surface both.
          const drawn = new Set(fit[surface].map((f) => f.code));
          if (surface === "strip") expect(codes.some((code) => drawn.has(code)), `premise: strip drew one of ${codes.join("/")} at ${at} (drew ${[...drawn].join(", ")})`).toBe(true);
          else {
            // The tiles are the other design's: each side's box label is its WHOLE name up to `NAME_MAX_CHARS` (the owner's 12, R49), else its code - so "St Ives Town" (12) airs whole
            // beside "ST. IVES", where cricket's scene tiles (the 8-character rule) draw the pair's `codes`. Derived from the constant and the pair, never typed.
            const owed = surface === "tiles" ? [name, away].map((n, i) => (Array.from(n).length <= NAME_MAX_CHARS ? n.toUpperCase() : codes[i]!)) : codes;
            for (const code of owed) expect(drawn.has(code), `premise: ${surface} drew "${code}" at ${at} (drew ${[...drawn].join(", ")})`).toBe(true);
          }
          const misfit = fit[surface]
            .filter((f) => f.ink > f.room + 0.5 || f.inCard === false)
            .map((f) => `${f.where}: "${f.code}" ${f.ink.toFixed(1)}px in ${f.room.toFixed(1)}px${f.inCard === false ? ", tile out of its card" : ""}`);
          expect.soft(misfit.slice(0, 25), `${surface} codes that do not fit at ${at} (${misfit.length})`).toEqual([]);
        }
      }
    }
  });

  // 10 — per-sport overlay T8. The gallery's card and lockup cells, read off the rendered page. Every card cell draws EXACTLY
  // its own card — the cricket design's `cricket-<kind>-card` plate — and none of the other three; the cell COUNTS are the
  // matrix's own (a sample's cell exists iff its design `draws` the kind), so a card the design draws but the page
  // fails to render reds here as a missing plate, never as a quiet absence. Every lockup cell draws the title sponsor's
  // `ovl-lockup-slot` once, inside the design's declared `lockupBox`.
  test("check 10 (T8): every card cell draws exactly its own card, and every lockup cell draws the title lockup inside the design's lockupBox", async ({ page }) => {
    test.setTimeout(240_000);
    await signInStaff(page);
    await openGallery(page);
    // A card kind may be drawn by more than one design's own plate (the toss: cricket's and, since G7, the set design's tennis toss).
    const PLATE: Record<GalleryCardKind, string[]> = {
      "over-card": ["cricket-over-card"],
      "batter-card": ["cricket-batter-card"],
      "innings-card": ["cricket-innings-card"],
      toss: ["cricket-toss-card", "ovl-toss-card"],
      // The clock-and-goal design's break card (groups 1-2 G4b): football, hockey and ice hockey cell kinds, raised by `breakCardMoment`.
      "break-card": ["ovl-break-card"],
    };
    // G7: a break card is one cell per break kind the design cards.
    const expectedCards = GALLERY_CARD_SAMPLES.filter(
      (s) => designFor(s.sportKey).draws.includes(s.kind) && (s.breakKind === undefined || designFor(s.sportKey).breakCards.includes(s.breakKind)),
    );
    const lockupBoxes = Object.fromEntries(ENGINE_SPORTS.map((k) => [k, designFor(k).lockupBox]));
    const probe = await page.evaluate(
      ({ plates, boxes, canvasW }) => {
        const cardCells = [...document.querySelectorAll<HTMLElement>("[data-gallery-cell]")].filter((c) => (c.dataset.galleryCard ?? "") !== "");
        const wrong: string[] = [];
        for (const cell of cardCells) {
          const kind = cell.dataset.galleryCard ?? "";
          for (const [k, alternatives] of Object.entries(plates)) {
            const n = alternatives.reduce((sum, plate) => sum + cell.querySelectorAll(`[data-testid="${plate}"]`).length, 0);
            if (n !== (k === kind ? 1 : 0)) wrong.push(`${cell.dataset.galleryCell}: ${n} × ${alternatives.join("|")} (this cell is the ${kind})`);
          }
        }
        const lockupCells = [...document.querySelectorAll<HTMLElement>('[data-gallery-cell][data-lockup="1"]')];
        const sports = new Set<string>();
        for (const cell of lockupCells) {
          const sport = cell.dataset.sport ?? "";
          sports.add(sport);
          const slots = cell.querySelectorAll<HTMLElement>('[data-testid="ovl-lockup-slot"]');
          if (slots.length !== 1) {
            wrong.push(`${cell.dataset.galleryCell}: ${slots.length} lockup slots`);
            continue;
          }
          const preview = cell.querySelector('[data-testid="ovl-preview"]')!.getBoundingClientRect();
          const scale = canvasW / preview.width;
          const r = slots[0]!.getBoundingClientRect();
          const box = boxes[sport]!;
          const x = (r.left - preview.left) * scale;
          const y = (r.top - preview.top) * scale;
          const tol = 1.5;
          if (x < box.x - tol || x + r.width * scale > box.x + box.width + tol || y < box.y - tol || y + r.height * scale > box.y + box.height + tol) {
            wrong.push(`${cell.dataset.galleryCell}: lockup at ${x.toFixed(0)},${y.toFixed(0)} ${(r.width * scale).toFixed(0)}×${(r.height * scale).toFixed(0)} is outside ${JSON.stringify(box)}`);
          }
        }
        return { cards: cardCells.map((c) => c.dataset.galleryCard ?? ""), lockups: lockupCells.length, sports: [...sports].sort(), wrong };
      },
      { plates: PLATE, boxes: lockupBoxes, canvasW: CANVAS_W },
    );
    console.log(`[10] card cells: ${probe.cards.length} (${probe.cards.join(", ")}), lockup cells: ${probe.lockups}, wrong: ${probe.wrong.length}`);
    expect(expectedCards.length, "anti-vacuity: the cricket design draws cards").toBeGreaterThan(0);
    expect(expectedCards.filter((s) => s.kind === "break-card").length, "anti-vacuity: the clock-and-goal design's break-card cells are expected").toBeGreaterThan(0);
    expect(probe.cards.slice().sort(), "exactly the cards the design draws").toEqual(expectedCards.map((s) => s.kind).sort());
    expect(probe.lockups, "one lockup cell per sport").toBe(ENGINE_SPORTS.length);
    expect(probe.sports, "every sport has its lockup cell").toEqual([...ENGINE_SPORTS].sort());
    expect(probe.wrong).toEqual([]);
  });

  // Groups 1-2 G7: the new cell families. Their text floors, safe areas and slab placement ride checks 1-5 (every `[data-gallery-cell]`); this check holds
  // what is theirs alone — one root and ONE watermark per cell, each tier's sponsor in its look's declared slot (the title banner's caption exactly at the
  // engine's MAJOR breaks), the shoot-out tracker on the shoot-out states, and the side labels whole and as the label rule (R51) writes them.
  test("check 11 (G7): state, side-variant, sponsor-at-break and break-kind cells — one root and one watermark, the tier's declared slot, the title caption at major breaks only, the tracker, the labels whole", async ({
    page,
  }) => {
    test.setTimeout(300_000);
    await signInStaff(page);
    await openGallery(page);
    await page.evaluate(() => document.fonts.ready);
    const owed = galleryCells(designFor, []);
    const owedState = owed.filter((c) => c.stateSampleId !== null).length;
    const owedSides = owed.filter((c) => c.sideVariant !== null).length;
    const owedSponsor = owed.filter((c) => c.sponsorTier !== null).length;
    const owedBreakCards = owed.filter((c) => c.cardSampleId !== null && c.cardSampleId.includes("-break-card-")).length;
    // Group 3 H12: the "other" design's own states read in the DOM below - the kinds that name something a cell can be asked, each counted.
    const GROUP3_READ = ["black-home", "extra-board", "method-decisive", "method-drawn", "method-none", "tally", "tiebreak-decided"];
    const owedGroup3 = owed.filter((c) => c.stateSampleId !== null && GROUP3_READ.includes(GALLERY_STATE_SAMPLES.find((s) => s.id === c.stateSampleId)!.kind)).length;
    expect(owedGroup3, "anti-vacuity: the matrix owes group 3's read states").toBeGreaterThan(0);
    const words = { extraBoard: (JSON.parse(readFileSync(new URL("../src/dictionaries/en/public.json", import.meta.url), "utf8")) as Record<string, string>)["overlay.header.extraBoard"]! };
    for (const [what, n] of [["state", owedState], ["side-variant", owedSides], ["sponsor-at-break", owedSponsor], ["break-card", owedBreakCards]] as const) {
      expect(n, `anti-vacuity: the matrix owes ${what} cells`).toBeGreaterThan(0);
    }
    await expect(page.locator('[data-gallery-cell]:not([data-state=""])')).toHaveCount(owedState);
    await expect(page.locator('[data-gallery-cell]:not([data-side-variant=""])')).toHaveCount(owedSides);
    await expect(page.locator('[data-gallery-cell]:not([data-sponsor-tier=""])')).toHaveCount(owedSponsor);
    // The engine's own size for each break kind (`naturalBreaks`), by sport and kind.
    const sizes: Record<string, string> = {};
    for (const m of builtinModules) for (const k of m.naturalBreaks?.kinds ?? []) sizes[`${m.key}|${k.kind}`] = k.size;
    const styleOfTier = Object.fromEntries(SPONSOR_TIERS.map((t) => [t, SPONSOR_STYLE_BY_TIER[t]]));
    const labels = Object.fromEntries(GALLERY_SIDE_VARIANTS.map((v) => [v.id, v.sides.map((side) => side.short ?? null)]));
    const probe = await page.evaluate(
      ({ canvasW, canvasH, sizes, styleOfTier, labels, words }) => {
        const text = (el: Element | null | undefined) => (el?.textContent ?? "").trim();
        const wrong: string[] = [];
        const seen = { cells: 0, sponsor: 0, captioned: 0, trackers: 0, noTracker: 0, labelled: 0, tallies: 0, group3: 0 };
        const cells = [...document.querySelectorAll<HTMLElement>("[data-gallery-cell]")].filter(
          (c) => (c.dataset.state ?? "") !== "" || (c.dataset.sideVariant ?? "") !== "" || (c.dataset.sponsorTier ?? "") !== "" || (c.dataset.galleryCard === "break-card"),
        );
        for (const cell of cells) {
          const where = cell.dataset.galleryCell ?? "?";
          seen.cells++;
          const roots = cell.querySelectorAll('[data-testid="ovl-root"]').length;
          const marks = cell.querySelectorAll('[data-testid="ovl-watermark"]').length;
          if (roots !== 1 || marks !== 1) wrong.push(`${where}: ${roots} roots, ${marks} watermarks (one each owed)`);
          const root = cell.querySelector<HTMLElement>('[data-testid="ovl-root"]');
          if (root === null) continue;
          const canvas = root.getBoundingClientRect();
          const scale = canvas.width / canvasW;
          const toCanvas = (r: DOMRect) => ({ x: (r.left - canvas.left) / scale, y: (r.top - canvas.top) / scale, width: r.width / scale, height: r.height / scale });
          const tier = cell.dataset.sponsorTier ?? "";
          if (tier !== "") {
            seen.sponsor++;
            const look = styleOfTier[tier]!;
            const slots = [...root.querySelectorAll<HTMLElement>('[data-testid="ovl-sponsor-slot"]')];
            if (slots.length !== 1) {
              wrong.push(`${where}: ${slots.length} sponsor slots (one owed)`);
              continue;
            }
            const slot = slots[0]!;
            if (slot.dataset.slot !== look) wrong.push(`${where}: the ${tier} tier drew the ${slot.dataset.slot} slot, its look is ${look}`);
            const major = sizes[`${cell.dataset.sport}|${cell.dataset.breakKind}`] === "major";
            const captions = cell.querySelectorAll('[data-testid="ovl-sponsor-caption"]').length;
            const owedCaption = tier === "title" && major ? 1 : 0;
            if (captions !== owedCaption) wrong.push(`${where}: ${captions} title captions at a ${major ? "major" : "minor"} break for the ${tier} tier (${owedCaption} owed)`);
            seen.captioned += captions;
            const box = toCanvas(slot.getBoundingClientRect());
            if (captions === 0) {
              // A generic slot sits inside the design's declared box for its look.
              const declared = (JSON.parse(cell.dataset.sponsorSlots ?? "{}") as Record<string, { x: number; y: number; width: number; height: number }>)[look];
              const tol = 2;
              if (declared === undefined) wrong.push(`${where}: the design declares no ${look} slot`);
              else if (box.x < declared.x - tol || box.y < declared.y - tol || box.x + box.width > declared.x + declared.width + tol || box.y + box.height > declared.y + declared.height + tol) {
                wrong.push(`${where}: the ${look} slot ${JSON.stringify(box)} is outside the declared ${JSON.stringify(declared)}`);
              }
            } else if (box.x < -2 || box.y < -2 || box.x + box.width > canvasW + 2 || box.y + box.height > canvasH + 2) {
              // The title banner is the design's plate for the major break: it stays on the canvas.
              wrong.push(`${where}: the title banner ${JSON.stringify(box)} leaves the canvas`);
            }
          }
          const state = cell.dataset.state ?? "";
          // Group 3 H12: the generic TALLY state draws the recorded presses as figures (both rows), never the "—" an unplayed box shows.
          if (state === "tally") {
            const figures = [0, 1].map((i) => text(cell.querySelector(`[data-testid="ot-cell-${i}-0"]`)));
            if (figures.some((f) => !/^\d+$/.test(f))) wrong.push(`${where}: the tally reads "${figures.join(" / ")}", two figures owed`);
            else {
              seen.tallies++;
              seen.group3++;
            }
          }
          // Group 3 H12: the chess pairing's colour (Black at home swaps the colour tiles), carrom's extra board (the strip says so, in the dictionary's word) and the method
          // cell of a chess Result card - one with a method recorded, none without.
          if (state === "black-home") {
            const colours = [0, 1].map((i) => cell.querySelector(`[data-testid="ot-mark-${i}"]`)?.getAttribute("data-mark") ?? "");
            if (colours.join("/") !== "black/white") wrong.push(`${where}: the colour tiles read ${colours.join("/")}, black/white owed`);
            else seen.group3++;
          }
          if (state === "extra-board") {
            const strip = text(cell.querySelector('[data-testid="ot-head-label"]'));
            if (!strip.toUpperCase().includes(words.extraBoard.toUpperCase())) wrong.push(`${where}: the strip reads "${strip}", "${words.extraBoard}" owed`);
            else seen.group3++;
          }
          // A chess game level on the board and decided by the tie-break says so in a sentence on the Result card, WHOLE: the gallery's long club name makes it the widest line on the screen, so a
          // line that fits only to the rounded pixel (`scrollWidth`) is ellipsised by the browser's fractional compare ("...RAPID TIE-BRE..."). The painted text range against its own box, fractionally.
          if (state === "tiebreak-decided") {
            const line = cell.querySelector<HTMLElement>('[data-testid="ot-sc-sentence"]');
            if (line === null) wrong.push(`${where}: no tie-break sentence on the Result card`);
            else {
              const range = document.createRange();
              range.selectNodeContents(line);
              const ink = range.getBoundingClientRect().width;
              const room = line.getBoundingClientRect().width;
              if (ink > room + 0.01) wrong.push(`${where}: the tie-break sentence "${text(line)}" is cut (${ink.toFixed(2)} in ${room.toFixed(2)})`);
              else seen.group3++;
            }
          }
          if (state === "method-decisive" || state === "method-drawn" || state === "method-none") {
            const methods = cell.querySelectorAll('[data-testid="ot-sc-cell"][data-cell="method"]').length;
            const owedMethods = state === "method-none" ? 0 : 1;
            if (methods !== owedMethods) wrong.push(`${where}: ${methods} method cells (${owedMethods} owed)`);
            else seen.group3++;
          }
          // The shoot-out tracker is state under the lockup (`.cg-under`), and the clock-goal design skips that stack while a card is on
          // air (clock-goal-design.tsx, G4b). A running shoot-out has none on air: one tracker owed. A decided one is an ENDED snapshot,
          // whose scene names its Result card: none owed, and none drawn.
          if (state === "shootout-running" || state === "shootout-sudden-death") {
            const trackers = cell.querySelectorAll<HTMLElement>('[data-testid="ovl-tracker"]');
            if (trackers.length !== 1) wrong.push(`${where}: ${trackers.length} shoot-out trackers (one owed on ${state})`);
            else {
              seen.trackers++;
              if (state === "shootout-sudden-death" && trackers[0]!.dataset.sudden !== "true") wrong.push(`${where}: sudden death is not marked`);
              if (state === "shootout-running" && trackers[0]!.dataset.sudden !== "false") wrong.push(`${where}: a running shoot-out is marked sudden death`);
            }
          } else if (state === "shootout-decided" || state === "match-won-shootout") {
            const trackers = cell.querySelectorAll<HTMLElement>('[data-testid="ovl-tracker"]');
            if (trackers.length !== 0) wrong.push(`${where}: ${trackers.length} shoot-out trackers (none owed on ${state}: its card is on air)`);
            else seen.noTracker++;
          }
          const variant = cell.dataset.sideVariant ?? "";
          if (variant !== "" && variant !== "long-names") {
            // The other design's box labels (group 3 H12: `ot-label-0` / `ot-label-1`) are the same surface as the clock-and-goal code and the set box's name.
            const label = [...cell.querySelectorAll<HTMLElement>('.cg-code, .st-nm, [data-testid^="ot-label-"]')];
            const want = labels[variant] ?? [];
            if (label.length !== 2) wrong.push(`${where}: ${label.length} side labels drawn, two owed`);
            else {
              seen.labelled++;
              label.forEach((el, i) => {
                if (text(el) !== want[i]) wrong.push(`${where}: label ${i} reads "${text(el)}", the label rule gives "${want[i]}"`);
                if (el.scrollWidth > el.clientWidth + 1) wrong.push(`${where}: label "${text(el)}" is cut (${el.scrollWidth} in ${el.clientWidth})`);
              });
            }
          }
        }
        return { seen, wrong };
      },
      { canvasW: CANVAS_W, canvasH: CANVAS_H, sizes, styleOfTier, labels, words },
    );
    console.log(`[11] cells ${probe.seen.cells}, sponsor ${probe.seen.sponsor}, titled captions ${probe.seen.captioned}, trackers ${probe.seen.trackers}, decided without ${probe.seen.noTracker}, labelled ${probe.seen.labelled}, tallies ${probe.seen.tallies}, wrong ${probe.wrong.length}`);
    expect(probe.seen.cells, "anti-vacuity").toBe(owedState + owedSides + owedSponsor + owedBreakCards);
    expect(probe.seen.sponsor, "anti-vacuity").toBe(owedSponsor);
    expect(probe.seen.captioned, "anti-vacuity: some title cell is at a major break").toBeGreaterThan(0);
    expect(probe.seen.trackers, "anti-vacuity: the running shoot-out states draw the tracker").toBeGreaterThan(0);
    expect(probe.seen.noTracker, "anti-vacuity: the decided shoot-out states were read for their (absent) tracker").toBeGreaterThan(0);
    expect(probe.seen.labelled, "anti-vacuity: the label variants were read").toBeGreaterThan(0);
    expect(probe.seen.tallies, "anti-vacuity: the generic tally state was read").toBe(owed.filter((c) => c.stateSampleId === "generic-tally").length);
    expect(probe.seen.tallies).toBeGreaterThan(0);
    expect(probe.seen.group3, "anti-vacuity: every group 3 state the check reads was read").toBe(owedGroup3);
    expect(probe.wrong.slice(0, 25)).toEqual([]);
  });

  test("check 6: no preview fetches or subscribes — nothing leaves the page for 16 s (longer than POLL_MS)", async ({ page }) => {
    test.setTimeout(180_000);
    await signInStaff(page);
    const fetches: string[] = [];
    const sockets: string[] = [];
    page.on("request", (req) => {
      if (req.url().includes("/api/v1/public/fixtures/")) fetches.push(req.url());
    });
    page.on("websocket", (ws) => sockets.push(ws.url()));
    const declared = await openGallery(page);
    await page.waitForTimeout(16_000);
    console.log(`[6] cells: ${declared}, fixture fetches: ${fetches.length}, websockets: ${sockets.length}`);
    expect(fetches, "a preview polled the fixture endpoint").toEqual([]);
    expect(sockets, "a preview opened a socket").toEqual([]);
  });

  // S2-5 ruling 110: football's overlay clock reads match time with added time, and its widest reading is `120+15:00`
  // (15 minutes past the end of extra time). `?clock=ET_H2.1800` holds football's live sample there; every clock cell
  // that draws it — the bug's (the bar's `.ovl-clock-cell` went with the bar, per-sport overlay T1) — shows it whole, at
  // every frame, inside every box that clips it.
  test("check 9: football's widest clock reading, 120+15:00, fits every clock cell at every frame", async ({ page }) => {
    test.setTimeout(240_000);
    await signInStaff(page);
    for (const frame of ["full", "844", "390"]) {
      await openGallery(page, `?sport=football&clock=ET_H2.1800&frame=${frame}`);
      const probe = await page.evaluate(() => {
        // Football draws the clock-and-goal design since groups 1-2 G4b: its reading is `cg-clock-reading`, inside the cell
        // (`ovl-clock`) at the bug's right end. Both boxes are held: the reading inside its cell, the cell inside the bug.
        // The reading box draws three things (`clock-cell.tsx`'s `data-cell`): the live clock ("reading" — the stressed match time), a decided
        // shoot-out's tally ("pens", `3 – 0`, beneath the sport's PENS word) and the page's start label before the match starts ("scheduled").
        // Each is read under its own kind; the stressed time is claimed only of the first.
        const cells = [...document.querySelectorAll<HTMLElement>('[data-gallery-cell] [data-testid="cg-clock-reading"]')];
        const misfit: string[] = [];
        const textsByCell: Record<string, string[]> = {};
        const counts: Record<string, number> = {};
        for (const el of cells) {
          const key = el.closest<HTMLElement>("[data-gallery-cell]")?.dataset.galleryCell ?? "?";
          const text = (el.textContent ?? "").trim();
          const kind = el.closest<HTMLElement>('[data-testid="ovl-clock"]')?.dataset.cell ?? "none";
          counts[kind] = (counts[kind] ?? 0) + 1;
          const seen = (textsByCell[kind] ??= []);
          if (!seen.includes(text)) seen.push(text);
          if (el.scrollWidth > el.clientWidth + 1) misfit.push(`${key}: "${text}" overflows its own box`);
          const r = el.getBoundingClientRect();
          // The reading is a flow box inside its cell: a reading wider than the cell reds here whether or not a clip catches it.
          const cell = el.closest<HTMLElement>('[data-testid="ovl-clock"]');
          if (cell === null) misfit.push(`${key}: "${text}" is not inside the clock cell`);
          else {
            const c = cell.getBoundingClientRect();
            if (r.left < c.left - 1 || r.right > c.right + 1) misfit.push(`${key}: "${text}" sticks out of the clock cell`);
            const bug = cell.closest<HTMLElement>('[data-testid="cg-bug"]')?.getBoundingClientRect();
            if (bug === undefined || c.left < bug.left - 1 || c.right > bug.right + 1) misfit.push(`${key}: the clock cell sticks out of the bug`);
          }
          // Every ancestor that clips, up to the overlay root, must hold the whole cell.
          for (let a = el.parentElement; a !== null; a = a.parentElement) {
            const style = getComputedStyle(a);
            if (style.overflowX !== "visible" || style.overflowY !== "visible") {
              const box = a.getBoundingClientRect();
              if (r.left < box.left - 1 || r.right > box.right + 1 || r.top < box.top - 1 || r.bottom > box.bottom + 1) {
                misfit.push(`${key}: "${text}" sits outside ${a.className || a.tagName}`);
              }
            }
            if (a.dataset.testid === "ovl-root") break;
          }
        }
        return { count: cells.length, counts, textsByCell, misfit };
      });
      console.log(`[9] frame ${frame}: clock cells ${probe.count} by kind ${JSON.stringify(probe.counts)}, readings ${JSON.stringify(probe.textsByCell)}, misfit ${probe.misfit.length}`);
      expect(probe.count, `anti-vacuity: frame ${frame} draws football's clock`).toBeGreaterThan(0);
      // Only the three kinds the cell can draw a reading in: a fourth is a new clock state this check does not yet read.
      expect(Object.keys(probe.counts).filter((k) => !["reading", "pens", "scheduled"].includes(k)), `frame ${frame}: a reading in a clock-cell state this check does not read`).toEqual([]);
      expect(probe.counts.reading ?? 0, `anti-vacuity: frame ${frame} draws football's live clock reading`).toBeGreaterThan(0);
      expect(probe.textsByCell.reading, "every live clock cell reads the stressed match time").toEqual(["120+15:00"]);
      // The decided shoot-out states (`shootout-decided`, `match-won-shootout`) draw the tally in the same box, and it has to fit it too.
      expect(probe.counts.pens ?? 0, `anti-vacuity: frame ${frame} draws a decided shoot-out's tally in the clock box`).toBeGreaterThan(0);
      expect((probe.textsByCell.pens ?? []).filter((t) => !/^\d+ – \d+$/.test(t)), "every decided shoot-out clock cell reads its tally as `n – n`").toEqual([]);
      expect(probe.misfit, `frame ${frame}`).toEqual([]);
    }
  });

  test("check 4e (R25): the match timer sits whole in the set box's header beside the longest period label — every locale × every set-design sport", async ({
    page,
    baseURL,
  }) => {
    test.setTimeout(600_000);
    await signInStaff(page);
    const dictRoot = fileURLToPath(new URL("../src/dictionaries/", import.meta.url));
    const locales = readdirSync(dictRoot, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);
    expect(locales.length, "anti-vacuity: the locales read").toBeGreaterThanOrEqual(4);
    // The widest form the timer has, `h:mm:ss`, through the real timer: ten minutes short of its own cap.
    const elapsed = MATCH_ELAPSED_CAP_MS / 1000 - 600;
    let setCases = 0;
    let setStressed = 0;
    let otherCases = 0;
    let otherStressed = 0;
    const otherMisfit: string[] = [];
    const misfit: string[] = [];
    for (const locale of locales) {
      const pub = JSON.parse(readFileSync(new URL(`../src/dictionaries/${locale}/public.json`, import.meta.url), "utf8")) as Record<string, string>;
      // The period labels this locale's producer writes (`overlay-model.ts` `sportPeriodLine`: the set or game number),
      // every one-digit number — the browser measures them and keeps the widest. Never a string typed here.
      expect(pub["overlay.header.notStarted"], `${locale}: overlay.header.notStarted`).toBeTruthy();
      const candidates = ["overlay.header.set", "overlay.header.game"].flatMap((k) => {
        const template = pub[k];
        expect(template, `${locale}: ${k}`).toBeTruthy();
        return Array.from({ length: 9 }, (_, i) => template!.replaceAll("{n}", String(i + 1)));
      });
      await page.context().addCookies([{ name: "seazn_locale", value: locale, url: baseURL! }]);
      await openGallery(page, `?elapsed=${elapsed}`);
      await page.evaluate(() => document.fonts.ready);
      // Groups 1-2 G5b, compact build (owner 2026-12-04): tennis, badminton, table tennis and volleyball draw the set box, whose orange cell at the
      // right end has NO header strip any more — it holds the unit (the period line, `st-head`) over the match timer (`st-head-2`), each on its own
      // nowrap row that clips (never ellipsises) at 30 px, the track `fit-content` up to `HEAD_MAX`. Only an in-play cell with a timer owes this
      // claim (`?elapsed=`): a cell before the start says its scheduled time over NOT STARTED (the locale's own word, counted apart), a one-line
      // cell (`st-head--tall`) has no timer, a result sentence has no period. With the widest period label this locale writes and the widest
      // timer reading, neither row is cut, both sit inside the box, and the box stays inside the design's declared safe area.
      const setRead = await page.evaluate(
        ({ sports, candidates, notStarted, canvasW, tol }) => {
          const out = { perSport: {} as Record<string, number>, misfit: [] as string[], stressed: 0, notStarted: 0, single: 0, other: 0 };
          const cells = [...document.querySelectorAll<HTMLElement>("[data-gallery-cell]")].filter((c) => sports.includes(c.dataset.sport ?? ""));
          // A line's INK width, by a range over its text: independent of the track, which grows with the text up to HEAD_MAX.
          const inkOf = (el: HTMLElement, text: string) => {
            el.textContent = text;
            const range = document.createRange();
            range.selectNodeContents(el);
            return range.getBoundingClientRect().width;
          };
          for (const cell of cells) {
            const root = cell.querySelector<HTMLElement>('[data-testid="ovl-root"]');
            const box = cell.querySelector<HTMLElement>('[data-testid="ovl-design-set"] [data-testid="st-box"]');
            const head = box?.querySelector<HTMLElement>('[data-testid="st-head"]');
            const head2 = box?.querySelector<HTMLElement>('[data-testid="st-head-2"]');
            if (!root || !box || !head) continue;
            if (!head2) {
              out.single++;
              continue;
            }
            const reading = (head2.textContent ?? "").trim();
            if (reading === notStarted) {
              out.notStarted++;
              continue;
            }
            if (!/^\d+:\d\d:\d\d$/.test(reading)) {
              out.other++;
              continue;
            }
            const key = cell.dataset.galleryCell ?? "?";
            out.perSport[cell.dataset.sport!] = (out.perSport[cell.dataset.sport!] ?? 0) + 1;
            // The longest label by MEASURED width (a glyph's width, not a character count), left in place.
            let widest = { text: head.textContent ?? "", width: inkOf(head, head.textContent ?? "") };
            for (const candidate of candidates) {
              const width = inkOf(head, candidate);
              if (width > widest.width) widest = { text: candidate, width };
            }
            head.textContent = widest.text;
            out.stressed++;
            const b = box.getBoundingClientRect();
            const rootBox = root.getBoundingClientRect();
            const scale = rootBox.width / canvasW;
            const area = JSON.parse(cell.dataset.safeArea ?? "null") as { x: number; width: number } | null;
            for (const line of [head, head2]) {
              const text = (line.textContent ?? "").trim();
              if (line.scrollWidth > line.clientWidth + 1) out.misfit.push(`${key}: the cell's line "${text}" is cut (${line.scrollWidth} > ${line.clientWidth})`);
              const t = line.getBoundingClientRect();
              if (t.left < b.left - 1 || t.right > b.right + 1) out.misfit.push(`${key}: the line "${text}" sits outside its box`);
              const right = (t.right - rootBox.left) / scale;
              if (area === null || right > area.x + area.width + tol) out.misfit.push(`${key}: the line "${text}" ends at ${right.toFixed(1)}px, past the declared box's ${area === null ? "?" : area.x + area.width}px`);
            }
          }
          return out;
        },
        { sports: SET_SPORTS, candidates, notStarted: pub["overlay.header.notStarted"]!, canvasW: CANVAS_W, tol: TOL },
      );
      // Group 3 H12: the "other" design's header strip (carrom, generic) - `ot-head` holds the label (`ot-head-label`) and, in play with a page timer, the match timer
      // (`ot-head-timer`), and chess draws NO timer at all (R41, R59e: an elapsed time reads as a chess clock). The same claim: with the widest label this locale writes
      // (carrom's GAME n . BOARD n OF m / EXTRA BOARD, generic's LIVE) and the widest timer reading, neither is cut, both sit inside the box, and the box stays inside the
      // design's declared safe area.
      const headWords = ["overlay.header.game", "overlay.header.board", "overlay.header.extraBoard", "overlay.header.live"] as const;
      for (const k of headWords) expect(pub[k], `${locale}: ${k}`).toBeTruthy();
      const otherCandidates = {
        carrom: [
          ...Array.from({ length: 9 }, (_, g) => Array.from({ length: 9 }, (_, b) => `${pub["overlay.header.game"]!.replaceAll("{n}", String(g + 1))} · ${pub["overlay.header.board"]!.replaceAll("{n}", String(b + 1)).replaceAll("{of}", "9")}`)).flat(),
          ...Array.from({ length: 9 }, (_, g) => `${pub["overlay.header.game"]!.replaceAll("{n}", String(g + 1))} · ${pub["overlay.header.extraBoard"]!}`),
        ],
        generic: [pub["overlay.header.live"]!],
      } as Record<string, string[]>;
      const otherRead = await page.evaluate(
        ({ timed, untimed, candidates, canvasW, tol }) => {
          const out = { perSport: {} as Record<string, number>, misfit: [] as string[], stressed: 0, untimedCells: 0, otherTimed: 0 };
          const inkOf = (el: HTMLElement, text: string) => {
            el.textContent = text;
            const range = document.createRange();
            range.selectNodeContents(el);
            return range.getBoundingClientRect().width;
          };
          for (const cell of document.querySelectorAll<HTMLElement>("[data-gallery-cell]")) {
            const sport = cell.dataset.sport ?? "";
            const key = cell.dataset.galleryCell ?? "?";
            const box = cell.querySelector<HTMLElement>('[data-testid="ovl-design-other"] [data-testid="ot-box"]');
            if (!box) continue;
            const timer = box.querySelector<HTMLElement>('[data-testid="ot-head-timer"]');
            if (untimed.includes(sport)) {
              out.untimedCells++;
              if (timer !== null) out.misfit.push(`${key}: draws a match timer (${(timer.textContent ?? "").trim()}) - chess has none (R41)`);
              continue;
            }
            if (!timed.includes(sport) || timer === null || !/^\d+:\d\d:\d\d$/.test((timer.textContent ?? "").trim())) continue;
            const head = box.querySelector<HTMLElement>('[data-testid="ot-head-label"]');
            const root = cell.querySelector<HTMLElement>('[data-testid="ovl-root"]');
            if (!head || !root) continue;
            out.perSport[sport] = (out.perSport[sport] ?? 0) + 1;
            let widest = { text: head.textContent ?? "", width: inkOf(head, head.textContent ?? "") };
            for (const candidate of candidates[sport] ?? []) {
              const width = inkOf(head, candidate);
              if (width > widest.width) widest = { text: candidate, width };
            }
            head.textContent = widest.text;
            out.stressed++;
            const b = box.getBoundingClientRect();
            const rootBox = root.getBoundingClientRect();
            const scale = rootBox.width / canvasW;
            const area = JSON.parse(cell.dataset.safeArea ?? "null") as { x: number; width: number } | null;
            for (const line of [head, timer]) {
              const text = (line.textContent ?? "").trim();
              if (line.scrollWidth > line.clientWidth + 1) out.misfit.push(`${key}: the strip's line "${text}" is cut (${line.scrollWidth} > ${line.clientWidth})`);
              const t = line.getBoundingClientRect();
              if (t.left < b.left - 1 || t.right > b.right + 1) out.misfit.push(`${key}: the line "${text}" sits outside its box`);
              const right = (t.right - rootBox.left) / scale;
              if (area === null || right > area.x + area.width + tol) out.misfit.push(`${key}: the line "${text}" ends at ${right.toFixed(1)}px, past the declared box's ${area === null ? "?" : area.x + area.width}px`);
            }
          }
          return out;
        },
        { timed: TIMED_OTHER_SPORTS, untimed: UNTIMED_OTHER_SPORTS, candidates: otherCandidates, canvasW: CANVAS_W, tol: TOL },
      );
      console.log(`[4e other] ${locale}: timer cells ${JSON.stringify(otherRead.perSport)}, label-stressed ${otherRead.stressed}, chess cells without a timer ${otherRead.untimedCells}, misfit ${otherRead.misfit.length}`);
      for (const sport of TIMED_OTHER_SPORTS) {
        expect.soft(otherRead.perSport[sport] ?? 0, `${locale} ${sport}: the gallery draws the timer in the other design's header`).toBeGreaterThan(0);
        if ((otherRead.perSport[sport] ?? 0) > 0) otherCases++;
      }
      expect.soft(otherRead.untimedCells, `${locale}: the gallery draws chess's box (no timer to find)`).toBeGreaterThan(0);
      otherStressed += otherRead.stressed;
      otherMisfit.push(...otherRead.misfit.map((m) => `${locale} ${m}`));
      console.log(`[4e set] ${locale}: timer cells ${JSON.stringify(setRead.perSport)}, period-stressed ${setRead.stressed}, before the start ${setRead.notStarted}, one-line ${setRead.single}, other ${setRead.other}, misfit ${setRead.misfit.length}`);
      for (const sport of SET_SPORTS) {
        expect.soft(setRead.perSport[sport] ?? 0, `${locale} ${sport}: the gallery draws the timer in the set box's header`).toBeGreaterThan(0);
        if ((setRead.perSport[sport] ?? 0) > 0) setCases++;
      }
      setStressed += setRead.stressed;
      misfit.push(...setRead.misfit.map((m) => `${locale} ${m}`));
    }
    console.log(`[4e] misfit ${misfit.length}`);
    console.log(`[4e set] cases ${setCases} (locales ${locales.length} × set sports ${SET_SPORTS.length}), period-stressed cells ${setStressed}`);
    expect(SET_SPORTS.length, "anti-vacuity: the registry maps sports to the set design").toBeGreaterThan(0);
    expect(setCases, "anti-vacuity: every locale × set sport checked").toBe(locales.length * SET_SPORTS.length);
    expect(setStressed, "anti-vacuity: some set header carried a period label to stress").toBeGreaterThan(0);
    expect(misfit.slice(0, 25), `timer / header misfits (${misfit.length})`).toEqual([]);
    console.log(`[4e other] cases ${otherCases} (locales ${locales.length} × timed other sports ${TIMED_OTHER_SPORTS.length}), label-stressed cells ${otherStressed}, misfit ${otherMisfit.length}`);
    expect(TIMED_OTHER_SPORTS.length, "anti-vacuity: the registry maps timed sports (carrom, generic) to the other design").toBeGreaterThan(0);
    expect(otherCases, "anti-vacuity: every locale × timed other sport checked").toBe(locales.length * TIMED_OTHER_SPORTS.length);
    expect(otherStressed, "anti-vacuity: some other-design header carried a label to stress").toBeGreaterThan(0);
    expect(otherMisfit.slice(0, 25), `other design timer / header misfits (${otherMisfit.length})`).toEqual([]);
  });

  test("check 7: ?frame=844 and ?frame=390 render each preview at that width", async ({ page }) => {
    test.setTimeout(240_000);
    await signInStaff(page);
    for (const frame of [844, 390]) {
      const declared = await openGallery(page, `?frame=${frame}`);
      const widths = await page
        .locator('[data-testid="ovl-preview"]')
        .evaluateAll((els) => els.map((el) => el.getBoundingClientRect().width));
      const off = widths.filter((w) => Math.abs(w - frame) > 1);
      console.log(`[7] frame ${frame}: previews checked: ${widths.length} of ${declared} cells, off-width: ${off.length}`);
      expect(widths.length, "anti-vacuity").toBe(declared);
      expect(off, `previews not ${frame} px wide`).toEqual([]);
    }
  });
});
