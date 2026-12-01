// Per-sport overlay T6b — the cricket design's BROWSER rows. Every row below is an "add a browser row" ask of the T6a review
// (`.superpowers/sdd/per-sport-overlay/T6a-review.md` §3: I3, I4, I5, I6, I7 and m1).
//
// WHY A HARNESS. `apps/web` vitest is `environment: "node"` — it has no layout, so it cannot see a box overflow, a font
// shrink to its floor, a clip-path, or the computed transform an animation freezes at (TEST-STRATEGY class 2). The overlay
// PAGE needs a production Next build with a local switch (the design is not yet routed to cricket until T6b's switch), so
// these rows do not use it: `e2e/harness/cricket-design/` serves the REAL `CRICKET_DESIGN.Component` and the real
// `cricket.css` from an in-process vite dev server onto a bare 1920 x 1080 canvas (no app server, no database — it runs in
// any Playwright project without the globalSetup's server). The core's `.ovl-lockup*` rules are read out of `globals.css`
// and injected, so they are the product's own; the font is the repo's committed Barlow Condensed 600/700 — the two faces
// the overlay route mounts, plus the app's own 400 -> 600 / 800 -> 700 fallback.
//
// FRAMES are built NODE-side by the loader's own steps (`designs/cricket/__tests__/_cricket-frame.ts`: a real
// `CricketLedger` through the fold, the cricket bundle, the recent window, the moment rules, the wire and the model), then
// handed to the page as JSON; the page rebuilds `msg` from the locale's public dictionary as the core does. A few rows
// hand-edit a frame's WIRE fields (a score, a batter's figures, `OverlaySide.short`) where a real ledger cannot reach the
// number cheaply — each says so.
//
// EXPECTED VALUES come from the design's own declarations (`FIT_FLOOR`, the `cricket.css` rule) or the DOM's own boxes.
// The only typed sizes are the mock's, named where they appear. Every row prints how many things it checked and fails on
// zero (anti-vacuity). Rows are written to FAIL against the T6a tree for the review's reason; a row that passes there is a
// control, and says so.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import type { OverlayFrame } from "../src/components/overlay/designs/types";
import type { OverlayCricketLive } from "../src/lib/overlay-cricket";
import { WEB_ROOT, startHarness, type Harness } from "./harness/cricket-design/serve";
import type { FrameJson, HarnessApi, RenderOpts } from "./harness/cricket-design/main";

type Frames = typeof import("../src/components/overlay/designs/cricket/__tests__/_cricket-frame");
type Fit = typeof import("../src/components/overlay/designs/cricket/fit");
type Gallery = typeof import("../src/components/overlay/gallery-matrix");
type Ledgers = typeof import("../src/lib/__tests__/_cricket-ledger");

const SRC = "/src/components/overlay";
let harness: Harness;
let F: Frames;
let FIT: Fit;
let GALLERY: Gallery;
let LEDGER: Ledgers;
let LOCKUP_CSS: string;

test.use({
  viewport: { width: 1920, height: 1080 },
  // The parallel project's signed-in state is for the app; this page has no auth.
  storageState: { cookies: [], origins: [] },
});

test.beforeAll(async () => {
  harness = await startHarness();
  F = await harness.load<Frames>(`${SRC}/designs/cricket/__tests__/_cricket-frame.ts`);
  FIT = await harness.load<Fit>(`${SRC}/designs/cricket/fit.tsx`);
  GALLERY = await harness.load<Gallery>(`${SRC}/gallery-matrix.ts`);
  LEDGER = await harness.load<Ledgers>("/src/lib/__tests__/_cricket-ledger.ts");
  LOCKUP_CSS = lockupRules();
});
test.afterAll(async () => {
  await harness.close();
});

/** The core's `.ovl-lockup*` rules, verbatim out of `app/globals.css` (a design draws inside the core's CSS, and the lockup
 *  is the core's component — `sponsor-card.tsx`). Refuses by name if the file stops declaring any of them, so a refactor
 *  cannot leave the rows running against an unstyled lockup. */
function lockupRules(): string {
  const css = readFileSync(join(WEB_ROOT, "src/app/globals.css"), "utf8");
  const rules = [...css.matchAll(/(?:^|\n)([^{}]*\.ovl-lockup[^{}]*)\{[^{}]*\}/g)].map((m) => m[0]);
  const joined = rules.join("\n");
  for (const sel of [".ovl-lockup-slot {", ".ovl-lockup {", ".ovl-lockup::before {", ".ovl-lockup-label {", ".ovl-lockup-name {", ".ovl-lockup-logo", ".ovl-lockup-mono"]) {
    if (!joined.includes(sel)) throw new Error(`harness: globals.css declares no \`${sel}\` rule — the lockup rows would run unstyled`);
  }
  return joined;
}

// ---------------------------------------------------------------------------------------------------------------------
// Frames (node side)

/** `_cricket-frame`'s builders log one `[i18n] missing key` line per decided-outcome template the public dictionary does not
 *  carry (the model's, which this design never draws). Dropped here so a row's own output stays readable. */
function quiet<T>(build: () => T): T {
  const warn = console.warn;
  console.warn = (...args: unknown[]) => {
    if (typeof args[0] === "string" && args[0].startsWith("[i18n] missing key")) return;
    warn(...args);
  };
  try {
    return build();
  } finally {
    console.warn = warn;
  }
}

type Ledger = InstanceType<Frames["CricketLedger"]>;
const frameOf = (l: Ledger, opts: Parameters<Frames["cricketFrame"]>[1] = {}): OverlayFrame => quiet(() => F.cricketFrame(l, opts));
const wire = (f: OverlayFrame): FrameJson => {
  const rest: Partial<OverlayFrame> = { ...f };
  delete rest.msg;
  return rest as FrameJson;
};

/** A first innings in progress (the strip suite's own): a single, a wide, a FOUR, a dot. */
function firstInnings(opts: Parameters<Frames["cricketFrame"]>[1] = {}): { l: Ledger; frame: OverlayFrame; four: number } {
  const l = new F.CricketLedger(F.T4);
  l.ball({ bat: 1 });
  l.ball({ wide: true });
  const four = l.ball({ bat: 4, boundary: 4 });
  l.ball();
  return { l, four, frame: frameOf(l, opts) };
}

/** A 20-over chase with THREE-digit numbers in the note: the first innings is nineteen sixes and dots to the quota, so the
 *  chase needs > 100 from > 100 balls after its first two deliveries. (Inputs only — the note's numbers are the engine's.) */
function bigChase(): Ledger {
  const l = new F.CricketLedger({ ballsPerInnings: 120 });
  for (let i = 0; i < 19; i++) l.ball({ bat: 6, boundary: 6 });
  l.closeInnings();
  l.ball({ bat: 1 });
  l.ball({ bat: 1 });
  return l;
}

/** The loader leaves `detail.targetSource` to the engine's DLS/manual revision; these rows only need the note's marker, so
 *  the source is injected on the summary exactly as the strip suite does (`cricket-strip.test.tsx`). */
function withTargetSource(f: OverlayFrame, source: string | null): OverlayFrame {
  const summary = f.live.summary as unknown as { detail: Record<string, unknown> };
  const next = { ...summary, detail: { ...summary.detail, targetSource: source } };
  return { ...f, live: { ...f.live, summary: next as never } };
}

function withCrease(f: OverlayFrame, edit: (c: OverlayCricketLive) => OverlayCricketLive): OverlayFrame {
  const face = f.faces.cricket;
  const crease = face?.cricketLive;
  if (face === null || face === undefined || crease === null || crease === undefined) throw new Error("premise: the frame carries a crease");
  return { ...f, faces: { ...f.faces, cricket: { ...face, cricketLive: edit(crease) } } };
}
/** Every batter's figures set to `runs (balls)` — a WIRE edit: a ledger would need an 87-ball innings to reach 104 (87). */
const withFigures = (f: OverlayFrame, runs: number, balls: number): OverlayFrame =>
  withCrease(f, (c) => ({ ...c, batters: c.batters.map((b) => ({ ...b, runs, balls })) }));

const heroOf = (f: OverlayFrame): 0 | 1 => {
  const hero = f.model.focus?.hero;
  if (hero === undefined) throw new Error("premise: the frame has a hero (an open innings)");
  return hero;
};

/** The review's batter: R22 draws "Bilal Abdurrahman-Kowalczykson" as "B. Abdurrahman-Kowalczykson". */
const LONG_NAME = "Bilal Abdurrahman-Kowalczykson";

// ---------------------------------------------------------------------------------------------------------------------
// Page side

async function open(page: Page): Promise<void> {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(harness.url);
  await page.waitForFunction(() => (window as unknown as Partial<HarnessApi>).__ready === true);
  await page.addStyleTag({ content: LOCKUP_CSS });
  // The root is `pointer-events: none` (it draws only); the visibility probe needs to hit what it measures.
  await page.addStyleTag({ content: "* { pointer-events: auto !important; }" });
  expect(errors, "the harness page threw").toEqual([]);
}

async function draw(page: Page, frame: OverlayFrame, locale: string, opts: RenderOpts = {}): Promise<void> {
  const dict = quiet(() => F.dictOf(locale));
  await page.evaluate(([f, d, o]) => (window as unknown as HarnessApi).__render(f, d, o), [wire(frame), dict, opts] as const);
}

interface FitBox {
  id: string;
  text: string;
  /** The span's computed `--cx-fit` (1 when FIT left it alone). */
  fit: number;
  scroll: number;
  client: number;
}
/** Every `.cx-fit` box on the page (every Fit the design draws), as FIT measures it: the span itself, or its `target`. */
const readFits = (page: Page): Promise<FitBox[]> =>
  page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>(".cx-fit")].map((el) => {
      const target = el.getAttribute("data-fit-target");
      const box = (target === null ? null : el.querySelector<HTMLElement>(target)) ?? el;
      const raw = getComputedStyle(el).getPropertyValue("--cx-fit").trim();
      return {
        id: el.getAttribute("data-testid") ?? target ?? el.className.replace(/^cx-fit\s+/, ""),
        text: (box.textContent ?? "").trim(),
        fit: raw === "" ? 1 : Number.parseFloat(raw),
        scroll: box.scrollWidth,
        client: box.clientWidth,
      };
    }),
  );

const OVERFLOW_PX = 0.5;
const FLOOR_TOL = 0.005;
const overflows = (b: FitBox): boolean => b.scroll > b.client + OVERFLOW_PX;
const fmt = (b: FitBox): string => `${b.id} "${b.text}": scroll ${b.scroll} / client ${b.client}, --cx-fit ${b.fit.toFixed(3)}`;

/** Batch 3's rule (`fit.tsx`): a text that overflows has first been shrunk to the floor. Returns the breaches. */
function breaches(label: string, boxes: readonly FitBox[]): string[] {
  return boxes.filter((b) => overflows(b) && Math.abs(b.fit - FIT.FIT_FLOOR) > FLOOR_TOL).map((b) => `${label}: ${fmt(b)} — overflows above the ${FIT.FIT_FLOOR} floor`);
}

const report = (row: string, line: string): void => console.log(`[${row}] ${line}`);

// =====================================================================================================================
// I3 — FIT shrinks to its floor before it ellipsises
test("I3 — a fitted text that overflows has first been shrunk to FIT_FLOOR (chase note ×4 locales, long names, lockup)", async ({ page }) => {
  await open(page);
  const bad: string[] = [];
  let boxes = 0;
  let states = 0;
  const check = async (label: string, frame: OverlayFrame, locale: string): Promise<FitBox[]> => {
    await draw(page, frame, locale, { fresh: true });
    const fits = await readFits(page);
    boxes += fits.length;
    states++;
    for (const b of fits) report("I3", `${label}: ${fmt(b)}${overflows(b) ? "  OVERFLOWS" : ""}`);
    bad.push(...breaches(label, fits));
    return fits;
  };

  // 1. the chase note with three-digit numbers and a Revised (manual) target, in every locale the product ships.
  const chase = withTargetSource(frameOf(bigChase()), "manual");
  const live = chase.faces.cricket!.cricketLive!;
  expect(live.needRuns, "premise: a three-digit need").toBeGreaterThanOrEqual(100);
  expect(live.ballsLeft, "premise: a three-digit balls-left").toBeGreaterThanOrEqual(100);
  let notes = 0;
  for (const locale of ["es", "en", "fr", "nl"]) {
    const fits = await check(`chase note · manual · ${locale}`, chase, locale);
    const note = fits.find((b) => b.id === "cx-note-text");
    expect(note, `${locale}: the note's Fit is on the page`).toBeDefined();
    notes++;
    if (locale === "es") {
      // The owner ruling of 2026-09-10: a revised chase must say so. The marker is the LAST thing in the line, so it is the
      // first thing an early ellipsis cuts.
      const word = F.dictOf("es")["overlay.chase.revised"];
      expect(word, "premise: the es dictionary carries the Revised marker").toBeTruthy();
      const seen = await page.evaluate((w) => {
        const note = document.querySelector<HTMLElement>('[data-testid="cricket-note"] .cx-fit')!;
        const walker = document.createTreeWalker(note, NodeFilter.SHOW_TEXT);
        for (let n = walker.nextNode(); n !== null; n = walker.nextNode()) {
          const at = (n.textContent ?? "").indexOf(w);
          if (at < 0) continue;
          const range = document.createRange();
          range.setStart(n, at);
          range.setEnd(n, at + w.length);
          const r = range.getBoundingClientRect();
          const box = note.getBoundingClientRect();
          return { found: true, left: r.left, right: r.right, boxLeft: box.left, boxRight: box.right };
        }
        return { found: false, left: 0, right: 0, boxLeft: 0, boxRight: 0 };
      }, word!);
      report("I3", `es Revised marker "${word}": ${seen.left.toFixed(1)}..${seen.right.toFixed(1)} in the note box ${seen.boxLeft.toFixed(1)}..${seen.boxRight.toFixed(1)}`);
      expect(seen.found, "the es note draws the Revised marker").toBe(true);
      if (seen.right > seen.boxRight + OVERFLOW_PX || seen.left < seen.boxLeft - OVERFLOW_PX) {
        bad.push(`es note: the Revised marker "${word}" is cut — it ends at ${seen.right.toFixed(1)} against the note box's ${seen.boxRight.toFixed(1)}`);
      }
    }
  }
  expect(notes, "anti-vacuity: four locales' notes").toBe(4);

  // 2. a long R22 batter name (both batters at the crease), fresh mount, with the figures of a long innings.
  const { frame: base } = firstInnings({ names: { ...F.NAMES, "H-1": "Chidubem Montgomery-Featherstonehaugh", "H-2": LONG_NAME } });
  await check("long batter names · 104 (87)", withFigures(base, 104, 87), "en");

  // 3. the plan's stress names on the batters and the bowler, with the same figures.
  const stress = firstInnings({ names: F.STRESS_NAMES }).frame;
  await check("stress names (batters + bowler) · 104 (87)", withFigures(stress, 104, 87), "en");

  // 4. the title lockup: the realistic 43-character sponsor and the gallery's 80-character witness.
  for (const card of GALLERY.GALLERY_SPONSOR_CARDS) {
    await check(`title lockup · ${card.name.length} chars`, { ...base, titleSponsor: card }, "en");
  }

  report("I3", `checked ${boxes} Fit boxes in ${states} states; ${bad.length} breach(es)`);
  expect(boxes, "anti-vacuity: Fit boxes measured").toBeGreaterThan(0);
  expect(bad, "every overflowing Fit sits at its floor (Batch 3: shrink to 75 %, THEN ellipsis)").toEqual([]);
});

// =====================================================================================================================
// I4 — FIT re-measures when its box shrinks under unchanged text
test("I4 — the long-name batter obeys the floor rule after its figures grow under the SAME root", async ({ page }) => {
  await open(page);
  const names = { ...F.NAMES, "H-2": LONG_NAME };
  const { frame } = firstInnings({ names });
  const before = withFigures(frame, 0, 0);
  const after = withFigures(frame, 104, 87);
  const nameBoxes = (all: FitBox[]): FitBox[] => all.filter((b) => b.id === "cricket-batter-name");

  // A fresh mount at the grown figures is what FIT does correctly today; it is also the proof the grown row PRESSES the name.
  await draw(page, after, "en", { fresh: true });
  const fresh = nameBoxes(await readFits(page));
  for (const b of fresh) report("I4", `fresh mount at 104 (87): ${fmt(b)}`);
  expect(fresh.length, "premise: both batters' names are Fit boxes").toBe(2);
  expect(
    fresh.some((b) => b.fit < 1),
    "premise: at 104 (87) the long name is under FIT pressure on a fresh mount",
  ).toBe(true);

  // The sequence under test: mount at 0 (0), then re-render the same frame with the figures grown.
  await draw(page, before, "en", { fresh: true });
  const first = nameBoxes(await readFits(page));
  for (const b of first) report("I4", `mount at 0 (0): ${fmt(b)}`);
  expect(
    first.every((b) => !overflows(b)),
    "premise: at 0 (0) the long name fits whole",
  ).toBe(true);
  await draw(page, after, "en");
  await page.evaluate(() => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))));
  const grown = nameBoxes(await readFits(page));
  for (const b of grown) report("I4", `re-render at 104 (87): ${fmt(b)}`);
  report("I4", `checked ${grown.length} name boxes after the re-render`);
  expect(grown.length, "anti-vacuity").toBeGreaterThan(0);
  expect(breaches("re-render", grown), "the shrunken box was re-measured").toEqual([]);
});

// =====================================================================================================================
// I5 — the newest ball chip is always whole
interface ChipProbe {
  chips: number;
  last: { left: number; right: number; top: number; bottom: number };
  panel: { left: number; right: number; top: number; bottom: number };
  clips: { who: string; left: number; right: number; top: number; bottom: number }[];
  hit: boolean;
  text: string;
}
const probeLastChip = (page: Page): Promise<ChipProbe> =>
  page.evaluate(() => {
    const chips = [...document.querySelectorAll<HTMLElement>('[data-testid="cricket-chip"]')];
    const last = chips.at(-1)!;
    const rect = (e: Element) => {
      const r = e.getBoundingClientRect();
      return { left: r.left, right: r.right, top: r.top, bottom: r.bottom };
    };
    const clips: ChipProbe["clips"] = [];
    for (let a = last.parentElement; a !== null && a !== document.body; a = a.parentElement) {
      const cs = getComputedStyle(a);
      if (cs.overflowX !== "visible" || cs.overflowY !== "visible") clips.push({ who: a.getAttribute("data-testid") || a.id || a.className, ...rect(a) });
    }
    const r = last.getBoundingClientRect();
    const hit = document.elementFromPoint((r.left + r.right) / 2, (r.top + r.bottom) / 2);
    return {
      chips: chips.length,
      last: rect(last),
      panel: rect(document.querySelector('[data-testid="cricket-bowler"]')!),
      clips,
      hit: hit !== null && last.contains(hit),
      text: (last.textContent ?? "").trim(),
    };
  });

/** A wide the batters ran `extra` more off (`wd+<extra>`): the engine refuses bat runs off a wide (they would be a no-ball's),
 *  so the runs ride on the extra itself — `extras.runs = 1 + extra`, which is what `ballGlyphText` reads back as `wd+<extra>`.
 *  The ledger's own `deliveryFor` writes the people and the over position; only the extra's runs are changed. */
function wide(l: Ledger, extra: number): void {
  const d = LEDGER.deliveryFor(l.state(), l.lineups, { wide: true });
  const payload = d.payload as { runs: { extras: { runs: number } } };
  payload.runs.extras.runs = 1 + extra;
  l.push(d.type, payload);
}

/** An over's deliveries: `wides` wides (each `wd+<extra>`), then `legal` legal single runs. */
function overOf(cfg: Record<string, unknown>, wides: number, extra: number, legal: number): OverlayFrame {
  const l = new F.CricketLedger({ ...F.T4, ...cfg });
  for (let i = 0; i < wides; i++) wide(l, extra);
  for (let i = 0; i < legal; i++) l.ball({ bat: 1 });
  return frameOf(l);
}

test("I5 — the last (newest) chip lies whole inside the bowler panel and every clipping ancestor, and can be hit", async ({ page }) => {
  await open(page);
  // The engine empties `thisOver` on the over's last legal ball, so the reachable worst case is extras + (balls per over - 1).
  const cases: [string, () => OverlayFrame][] = [
    ["8 wides + 5 legal, 6-ball over (13 chips)", () => overOf({}, 8, 0, 5)],
    ["5 × wd+4 + 6 legal, 8-ball over (11 chips)", () => overOf({ ballsPerInnings: 48, ballsPerOver: 8 }, 5, 4, 6)],
    ["5 wides + 7 legal, 8-ball over (12 chips) — control", () => overOf({ ballsPerInnings: 48, ballsPerOver: 8 }, 5, 0, 7)],
  ];
  const bad: string[] = [];
  let checked = 0;
  for (const [label, build] of cases) {
    const frame = build();
    const wantChips = frame.faces.cricket!.cricketLive!.thisOver.length;
    await draw(page, frame, "en", { fresh: true });
    const p = await probeLastChip(page);
    expect(p.chips, `${label}: every delivery of the over is a chip`).toBe(wantChips);
    expect(p.clips.length, `${label}: premise — the chip row sits in a clipping ancestor (else this proves nothing)`).toBeGreaterThan(0);
    report("I5", `${label}: ${p.chips} chips; last "${p.text}" ${p.last.left.toFixed(1)}..${p.last.right.toFixed(1)}; panel right ${p.panel.right.toFixed(1)}; clips ${p.clips.map((c) => `${c.who} ${c.left.toFixed(1)}..${c.right.toFixed(1)}`).join(", ")}; hit ${p.hit}`);
    const inside = (outer: { left: number; right: number; top: number; bottom: number }): boolean =>
      p.last.left >= outer.left - OVERFLOW_PX && p.last.right <= outer.right + OVERFLOW_PX && p.last.top >= outer.top - OVERFLOW_PX && p.last.bottom <= outer.bottom + OVERFLOW_PX;
    if (!inside(p.panel)) bad.push(`${label}: the newest chip "${p.text}" ends at ${p.last.right.toFixed(1)}, past the bowler panel's ${p.panel.right.toFixed(1)}`);
    for (const c of p.clips) if (!inside(c)) bad.push(`${label}: the newest chip "${p.text}" ends at ${p.last.right.toFixed(1)}, clipped by ${c.who} (${c.right.toFixed(1)})`);
    if (!p.hit) bad.push(`${label}: the newest chip "${p.text}" is not what is painted at its centre`);
    checked++;
  }
  report("I5", `checked ${checked} overs`);
  expect(checked, "anti-vacuity").toBe(cases.length);
  expect(bad).toEqual([]);

  // The mock's alignment, kept by the fix: an over that fits starts at the row's LEFT edge, oldest first, and an over that
  // overflows still reads oldest to newest left to right (only its oldest balls leave on the left).
  for (const [label, frame, fits] of [
    ["a wide and three legal balls (fits)", overOf({}, 1, 0, 3), true],
    ["8 wides + 5 legal (overflows)", overOf({}, 8, 0, 5), false],
  ] as const) {
    await draw(page, frame, "en", { fresh: true });
    const row = await page.evaluate(() => ({
      rowLeft: document.querySelector('[data-testid="cricket-chips"]')!.getBoundingClientRect().left,
      lefts: [...document.querySelectorAll('[data-testid="cricket-chip"]')].map((c) => c.getBoundingClientRect().left),
    }));
    report("I5", `${label}: row left ${row.rowLeft.toFixed(1)}, chip lefts ${row.lefts.map((x) => x.toFixed(1)).join(" ")}`);
    expect(row.lefts.length, `${label}: anti-vacuity`).toBeGreaterThan(1);
    expect(row.lefts, `${label}: oldest to newest, left to right`).toEqual([...row.lefts].sort((a, b) => a - b));
    if (fits) expect(Math.abs(row.lefts[0]! - row.rowLeft), `${label}: starts at the row's left edge`).toBeLessThanOrEqual(OVERFLOW_PX);
    else expect(row.lefts[0]!, `${label}: the oldest leave on the left`).toBeLessThan(row.rowLeft);
  }
});

// =====================================================================================================================
// I6 — the plate's total row stays inside the plate
interface PlateProbe {
  plate: { left: number; top: number; right: number; bottom: number };
  polygon: [number, number][];
  parts: { id: string; text: string; left: number; top: number; right: number; bottom: number }[];
}
const probePlate = (page: Page): Promise<PlateProbe> =>
  page.evaluate(() => {
    const plate = document.querySelector<HTMLElement>('[data-testid="cricket-plate"]')!;
    const pr = plate.getBoundingClientRect();
    const clip = getComputedStyle(plate).clipPath;
    const m = /^polygon\((.*)\)$/.exec(clip);
    if (m === null) throw new Error(`the plate's computed clip-path is not a polygon: ${clip}`);
    // Resolve one `<n>%`, `<n>px`, `0` or `calc(<a> ± <b>)` against the plate's border box (clip-path's reference box).
    const resolve = (expr: string, span: number): number => {
      let sum = 0;
      for (const t of expr.replace(/^calc\(/, "").replace(/\)$/, "").matchAll(/([+-])?\s*([\d.]+)(%|px)?/g)) {
        const v = Number.parseFloat(t[2]!) * (t[3] === "%" ? span / 100 : 1);
        sum += t[1] === "-" ? -v : v;
      }
      return sum;
    };
    // Split the vertex list on top-level commas, each vertex on its top-level space.
    const split = (s: string, sep: string): string[] => {
      const out: string[] = [];
      let depth = 0;
      let cur = "";
      for (const ch of s) {
        if (ch === "(") depth++;
        if (ch === ")") depth--;
        if (ch === sep && depth === 0) {
          out.push(cur.trim());
          cur = "";
        } else cur += ch;
      }
      out.push(cur.trim());
      return out.filter((x) => x !== "");
    };
    const polygon = split(m[1]!, ",").map((v): [number, number] => {
      const [x, y] = split(v, " ");
      return [pr.left + resolve(x!, pr.width), pr.top + resolve(y!, pr.height)];
    });
    const parts = ["cricket-team", "cricket-score", "cricket-overs"].map((id) => {
      const el = document.querySelector<HTMLElement>(`[data-testid="${id}"]`)!;
      const r = el.getBoundingClientRect();
      return { id, text: (el.textContent ?? "").trim(), left: r.left, top: r.top, right: r.right, bottom: r.bottom };
    });
    return { plate: { left: pr.left, top: pr.top, right: pr.right, bottom: pr.bottom }, polygon, parts };
  });

/** A convex polygon's inside test, `tol` px forgiving (a box that merely touches the slant is inside). */
function insidePolygon(p: [number, number], poly: readonly [number, number][], tol: number): boolean {
  let area = 0;
  for (let i = 0; i < poly.length; i++) {
    const [x1, y1] = poly[i]!;
    const [x2, y2] = poly[(i + 1) % poly.length]!;
    area += x1 * y2 - x2 * y1;
  }
  const sign = area >= 0 ? 1 : -1;
  return poly.every(([x1, y1], i) => {
    const [x2, y2] = poly[(i + 1) % poly.length]!;
    const len = Math.hypot(x2 - x1, y2 - y1);
    return (sign * ((x2 - x1) * (p[1] - y1) - (y2 - y1) * (p[0] - x1))) / len >= -tol;
  });
}

test("I6 — the plate's team chip, score and overs stay inside the plate's slanted clip (R51's 8-character short, 246-9, 49.5)", async ({ page }) => {
  await open(page);
  const { frame } = firstInnings();
  const hero = heroOf(frame);
  /** A WIRE edit: `OverlaySide.short` (R51's name), the side's overs line and the open innings' score — a 49.5-over score is
   *  not reachable from a 4-over ledger. The same fields the strip reads. */
  const edit = (short: string, sub: string, runs: number, wickets: number): OverlayFrame => {
    const sides = frame.model.sides.map((s, i) => (i === hero ? { ...s, short, sub } : s)) as unknown as OverlayFrame["model"]["sides"];
    const innings = frame.live.cricket!.innings;
    const last = { ...innings.at(-1)!, runs, wickets };
    return { ...frame, model: { ...frame.model, sides }, live: { ...frame.live, cricket: { ...frame.live.cricket!, innings: [...innings.slice(0, -1), last] } } };
  };
  const cases: [string, OverlayFrame][] = [
    ["STROLLER 246-9 (49.5)", edit("STROLLER", "(49.5)", 246, 9)],
    ["STROLLER 246-10 (49.5)", edit("STROLLER", "(49.5)", 246, 10)],
    ["HAW 146-4 (16.2) — control", edit("HAW", "(16.2)", 146, 4)],
  ];
  const bad: string[] = [];
  let corners = 0;
  for (const [label, f] of cases) {
    await draw(page, f, "en", { fresh: true });
    const p = await probePlate(page);
    expect(p.polygon.length, `${label}: premise — the plate is clipped to a polygon`).toBeGreaterThanOrEqual(3);
    expect(p.parts.map((x) => x.text).join(" "), `${label}: the drawn words`).toContain(label.split(" ")[0]!);
    for (const part of p.parts) {
      report("I6", `${label}: ${part.id} "${part.text}" ${part.left.toFixed(1)}..${part.right.toFixed(1)} (plate ${p.plate.left.toFixed(1)}..${p.plate.right.toFixed(1)})`);
      for (const [name, pt] of [["top-left", [part.left, part.top]], ["top-right", [part.right, part.top]], ["bottom-left", [part.left, part.bottom]], ["bottom-right", [part.right, part.bottom]]] as const) {
        corners++;
        if (!insidePolygon([pt[0], pt[1]], p.polygon, OVERFLOW_PX)) bad.push(`${label}: ${part.id}'s ${name} corner (${pt[0].toFixed(1)}, ${pt[1].toFixed(1)}) is outside the plate's clip`);
      }
    }
  }
  report("I6", `checked ${corners} corners over ${cases.length} plates`);
  expect(corners, "anti-vacuity: 3 parts × 4 corners × every plate").toBe(3 * 4 * cases.length);
  expect(bad).toEqual([]);
});

// =====================================================================================================================
// I7 — reduced motion freezes at the END (hold) state, not at rest
interface Animated {
  path: string;
  label: string;
  transform: number[];
  opacity: number;
}
/** Every element a FINITE CSS animation targets, read at that animation's END (paused and seeked there). */
const animatedAtEnd = (page: Page): Promise<Animated[]> =>
  page.evaluate(() => {
    const stage = document.getElementById("stage")!;
    const pathOf = (el: Element): string => {
      const parts: number[] = [];
      for (let n: Element | null = el; n !== null && n !== stage; n = n.parentElement) parts.unshift([...n.parentElement!.children].indexOf(n));
      return parts.join("/");
    };
    const matrix = (s: string): number[] => {
      if (s === "none") return [1, 0, 0, 1, 0, 0];
      const v = s.slice(s.indexOf("(") + 1, -1).split(",").map(Number);
      return v.length === 16 ? [v[0]!, v[1]!, v[4]!, v[5]!, v[12]!, v[13]!] : v;
    };
    const targets = new Map<Element, string>();
    for (const a of document.getAnimations()) {
      const end = a.effect?.getComputedTiming().endTime;
      const target = (a.effect as KeyframeEffect | null)?.target;
      if (typeof end !== "number" || !Number.isFinite(end) || target === null || target === undefined) continue;
      a.pause();
      a.currentTime = end;
      targets.set(target, (a as CSSAnimation).animationName);
    }
    // The EFFECTIVE opacity: a box inside a hidden container is as hidden as the container (`.cx-rise` sits in `.cx-flight`).
    const effective = (el: Element): number => {
      let o = 1;
      for (let n: Element | null = el; n !== null; n = n.parentElement) o *= Number.parseFloat(getComputedStyle(n).opacity);
      return o;
    };
    return [...targets].map(([el, name]) => ({ path: pathOf(el), label: `${el.className} (${name})`, transform: matrix(getComputedStyle(el).transform), opacity: effective(el) }));
  });
const stateAt = (page: Page, paths: string[]): Promise<{ path: string; transform: number[]; opacity: number }[]> =>
  page.evaluate((ps) => {
    const stage = document.getElementById("stage")!;
    const at = (path: string): Element => path.split("/").reduce<Element>((el, i) => el.children[Number(i)]!, stage);
    const matrix = (s: string): number[] => {
      if (s === "none") return [1, 0, 0, 1, 0, 0];
      const v = s.slice(s.indexOf("(") + 1, -1).split(",").map(Number);
      return v.length === 16 ? [v[0]!, v[1]!, v[4]!, v[5]!, v[12]!, v[13]!] : v;
    };
    const effective = (el: Element): number => {
      let o = 1;
      for (let n: Element | null = el; n !== null; n = n.parentElement) o *= Number.parseFloat(getComputedStyle(n).opacity);
      return o;
    };
    return ps.map((path) => ({ path, transform: matrix(getComputedStyle(at(path)).transform), opacity: effective(at(path)) }));
  }, paths);

const MATRIX_TOL = 0.05;
const IDENTITY = [1, 0, 0, 1, 0, 0];
const sameMatrix = (a: number[], b: number[]): boolean => a.length === b.length && a.every((x, i) => Math.abs(x - b[i]!) <= MATRIX_TOL);

/** Mounts `onAir` as a moment twice — with motion (read at every animation's end) and reduced (read as it stands) — and
 *  returns the elements whose reduced state differs from the end state they should have frozen at. */
async function frozenAtEnd(page: Page, base: OverlayFrame, momentSeq: number): Promise<{ animated: Animated[]; bad: string[]; reduced: Map<string, { transform: number[]; opacity: number }> }> {
  const moment = quiet(() => F.momentsAt(base, momentSeq))[0];
  expect(moment, `premise: the real rules raise a moment for seq ${momentSeq}`).toBeDefined();
  const onAir = { kind: "moment", moment } as OverlayFrame["onAir"];
  await draw(page, { ...base, onAir, phase: "hold", reducedMotion: false }, "en", { fresh: true });
  const animated = await animatedAtEnd(page);
  expect(animated.length, "premise: the moving render has finite animations to read").toBeGreaterThan(0);
  await draw(page, { ...base, onAir, phase: "hold", reducedMotion: true }, "en", { fresh: true });
  const reducedRows = await stateAt(page, animated.map((a) => a.path));
  const reduced = new Map(reducedRows.map((r) => [r.path, r]));
  const bad: string[] = [];
  for (const a of animated) {
    const r = reduced.get(a.path)!;
    if (Math.abs(r.opacity - a.opacity) > 0.02) bad.push(`${a.label}: reduced opacity ${r.opacity}, the animation ends at ${a.opacity}`);
    // A box that ends invisible has no transform worth freezing.
    else if (a.opacity > 0.01 && !sameMatrix(r.transform, a.transform)) bad.push(`${a.label}: reduced transform matrix(${r.transform.join(", ")}), the animation ends at matrix(${a.transform.join(", ")})`);
  }
  return { animated, bad, reduced };
}

test("I7 — reduced motion on a WICKET freezes the stumps and bails at the knocked (end) state; the bowled ball stays hidden", async ({ page }) => {
  await open(page);
  const { l } = firstInnings();
  const wicket = l.ball({ out: true });
  const base = frameOf(l);
  const { animated, bad, reduced } = await frozenAtEnd(page, base, wicket);
  const knocked = animated.filter((a) => /cx-(stump|bail)/.test(a.label));
  report("I7", `${animated.length} animated elements read at their end; ${knocked.length} stump/bail`);
  expect(knocked.length, "anti-vacuity: three stumps and two bails").toBe(5);
  for (const k of knocked) {
    const r = reduced.get(k.path)!;
    report("I7", `${k.label}: end matrix(${k.transform.join(", ")}) · reduced matrix(${r.transform.join(", ")})`);
    expect(sameMatrix(k.transform, IDENTITY), `premise: ${k.label} ends knocked, not at rest`).toBe(false);
  }
  const ball = animated.find((a) => a.label.includes("cx-bowled"));
  expect(ball, "premise: the wicket's bowled ball is animated").toBeDefined();
  expect(reduced.get(ball!.path)!.opacity, "the travelling ball stays hidden under reduced motion").toBe(0);
  expect(bad, "every animated element is frozen at the state its animation ends in").toEqual([]);
});

test("I7 (control) — reduced motion on FOUR and SIX: the banner, word and hidden balls already freeze at the end state", async ({ page }) => {
  await open(page);
  const { l, four } = firstInnings();
  const six = l.ball({ bat: 6, boundary: 6 });
  const base = frameOf(l);
  let checked = 0;
  for (const [label, seq] of [["FOUR", four], ["SIX", six]] as const) {
    const { animated, bad } = await frozenAtEnd(page, base, seq);
    report("I7", `${label}: ${animated.length} animated elements compared`);
    checked += animated.length;
    expect(bad, label).toEqual([]);
  }
  expect(checked, "anti-vacuity").toBeGreaterThan(0);
});

// =====================================================================================================================
// m1 — the lockup label never shrinks
test("m1 — the title lockup's PRESENTED BY label keeps its declared size while the sponsor's name shrinks", async ({ page }) => {
  await open(page);
  // The declared size, read off the design's own rule: its first px value (`21.6px`, or the base inside a `calc(...)`).
  const css = readFileSync(join(WEB_ROOT, "src/components/overlay/designs/cricket/cricket.css"), "utf8");
  const rule = /\.cx-lockup \.ovl-lockup-label\s*\{([^}]*)\}/.exec(css);
  expect(rule, "the design declares a rule for the lockup label").not.toBeNull();
  const declared = Number.parseFloat(/font-size:[^;]*?([\d.]+)px/.exec(rule![1]!)?.[1] ?? "NaN");
  expect(declared, "the rule declares a px size").toBeGreaterThan(0);
  const MOCK_LABEL_PX = 21.6; // mock v4 `.pres` label (18 × 1.2), the size T6b's D9 exemption pins
  expect(declared, "the declared size is the mock's").toBeCloseTo(MOCK_LABEL_PX, 2);

  const { frame } = firstInnings();
  // Every gallery sponsor, plus a made-up short one as the control: even the gallery's 29-character gold name needs FIT here.
  const control = { ...GALLERY.GALLERY_SPONSOR_CARDS[0]!, name: "Acme Tools" };
  const sponsors = [...GALLERY.GALLERY_SPONSOR_CARDS.map((card) => ({ card, pressed: true })), { card: control, pressed: false }];
  expect(GALLERY.GALLERY_SPONSOR_CARDS.some((c) => c.name.length >= 43), "premise: the gallery has the long-name stress sponsors").toBe(true);
  const bad: string[] = [];
  let checked = 0;
  for (const { card, pressed } of sponsors) {
    await draw(page, { ...frame, titleSponsor: card }, "en", { fresh: true });
    const m = await page.evaluate(() => {
      const label = document.querySelector<HTMLElement>(".ovl-lockup-label")!;
      const fit = document.querySelector<HTMLElement>(".cx-lockup")!;
      const raw = getComputedStyle(fit).getPropertyValue("--cx-fit").trim();
      return { size: Number.parseFloat(getComputedStyle(label).fontSize), fit: raw === "" ? 1 : Number.parseFloat(raw), text: (label.textContent ?? "").trim() };
    });
    report("m1", `"${card.name}" (${card.name.length} chars): label "${m.text}" ${m.size.toFixed(2)}px, name --cx-fit ${m.fit.toFixed(3)}`);
    if (pressed) expect(m.fit, `premise: "${card.name}" puts the lockup name under FIT pressure`).toBeLessThan(1);
    else expect(m.fit, "control: a short sponsor leaves FIT alone").toBe(1);
    if (Math.abs(m.size - declared) > 0.05) bad.push(`"${card.name}": the label is drawn at ${m.size.toFixed(2)}px, declared ${declared}px (name --cx-fit ${m.fit.toFixed(3)})`);
    checked++;
  }
  report("m1", `checked ${checked} sponsors`);
  expect(checked, "anti-vacuity").toBeGreaterThan(1);
  expect(bad).toEqual([]);
});

// =====================================================================================================================
// m3 + m4 — the mock's type on the strip
test("m3/m4 — the bowler's name is the mock's 600 #cfc7ea, and the plate's note is all caps in every case", async ({ page }) => {
  await open(page);
  const read = () =>
    page.evaluate(() => {
      const style = (id: string) => {
        const el = document.querySelector<HTMLElement>(`[data-testid="${id}"]`);
        if (el === null) return null;
        const cs = getComputedStyle(el);
        return { weight: cs.fontWeight, color: cs.color, text: el.innerText, raw: el.textContent ?? "" };
      };
      return { bowler: style("cricket-bowler-name"), note: style("cricket-note") };
    });
  // The mock's `.bowl .nm` (v4.html): weight 600, colour #cfc7ea — the off-strike batter's, not the striker's 700 cream.
  const l = new LEDGER.CricketLedger(F.T4);
  l.ball({ bat: 1 });
  await draw(page, quiet(() => F.cricketFrame(l)), "en", { fresh: true });
  const first = await read();
  report("m3", `bowler ${JSON.stringify(first.bowler)}`);
  expect(first.bowler, "premise: a bowler is named").not.toBeNull();
  expect([first.bowler!.weight, first.bowler!.color]).toEqual(["600", "rgb(207, 199, 234)"]);
  // m4: the note's mixed-case template words ("Need", "Revised") are drawn upper case, as the rest of the note is.
  const chase = new LEDGER.CricketLedger(F.T4);
  for (let i = 0; i < 3; i++) chase.ball({ bat: 6, boundary: 6 });
  chase.closeInnings();
  chase.ball({ bat: 2 });
  const base = quiet(() => F.cricketFrame(chase));
  const face = base.faces.cricket!;
  const detail = (base.live.summary as { detail: Record<string, unknown> }).detail;
  const cases: [string, OverlayFrame][] = [
    ["need without balls", { ...base, faces: { ...base.faces, cricket: { ...face, cricketLive: { ...face.cricketLive!, ballsLeft: null } } } }],
    ["revised", { ...base, live: { ...base.live, summary: { ...(base.live.summary as object), detail: { ...detail, targetSource: "manual" } } as never } }],
  ];
  let checked = 0;
  for (const [label, frame] of cases) {
    await draw(page, frame, "en", { fresh: true });
    const note = (await read()).note;
    report("m4", `${label}: ${JSON.stringify(note?.text)}`);
    expect(note, `${label}: premise — a note`).not.toBeNull();
    expect(note!.raw, `${label}: premise — the template itself has lower case`).toMatch(/[a-z]/);
    expect(note!.text, `${label}: drawn all caps`).toBe(note!.text.toUpperCase());
    checked++;
  }
  expect(checked).toBe(cases.length);
});
