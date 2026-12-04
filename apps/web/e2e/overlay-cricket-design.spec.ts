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
type Cards = typeof import("../src/components/overlay/designs/cricket/__tests__/_card-frames");
type Sponsors = typeof import("../src/components/overlay/designs/cricket/__tests__/_sponsor-frames");

const SRC = "/src/components/overlay";
let harness: Harness;
let F: Frames;
let FIT: Fit;
let GALLERY: Gallery;
let LEDGER: Ledgers;
let C: Cards;
let SP: Sponsors;
let LOCKUP_CSS: string;
let SPONSOR_CSS: string;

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
  C = await harness.load<Cards>(`${SRC}/designs/cricket/__tests__/_card-frames.ts`);
  SP = await harness.load<Sponsors>(`${SRC}/designs/cricket/__tests__/_sponsor-frames.ts`);
  LOCKUP_CSS = lockupRules();
  SPONSOR_CSS = sponsorRules();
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

/** The core's bare `.ovl-sponsor-logo`, `.ovl-sponsor-mono` and `.ovl-sponsor-link` rules, verbatim out of `app/globals.css`
 *  (T6b slice 3): the sponsor looks keep those class names for the e2e hooks, so in the product those rules sit UNDER the
 *  design's own and the rows must run with them there — a design rule that only wins in an unstyled page is no proof. The
 *  card, slot and text rules are not injected: the looks carry no `ovl-sponsor-card`, `-slot` or `-text` class. */
function sponsorRules(): string {
  const css = readFileSync(join(WEB_ROOT, "src/app/globals.css"), "utf8");
  const rules = ["logo", "mono", "link"].map((part) => {
    const head = `.ovl-sponsor-${part} {`;
    const at = css.indexOf(`\n${head}`);
    if (at < 0) throw new Error(`harness: globals.css declares no bare \`${head}\` rule — the sponsor rows would run without the core's cascade`);
    const from = at + 1;
    return css.slice(from, css.indexOf("}", from) + 1);
  });
  return rules.join("\n");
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
  await page.addStyleTag({ content: SPONSOR_CSS });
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
  // The declared size, read off the design's own rule: its first px value (`20px`, or the base inside a `calc(...)`).
  const css = readFileSync(join(WEB_ROOT, "src/components/overlay/designs/cricket/cricket.css"), "utf8");
  const rule = /\.cx-lockup \.ovl-lockup-label\s*\{([^}]*)\}/.exec(css);
  expect(rule, "the design declares a rule for the lockup label").not.toBeNull();
  const declared = Number.parseFloat(/font-size:[^;]*?([\d.]+)px/.exec(rule![1]!)?.[1] ?? "NaN");
  expect(declared, "the rule declares a px size").toBeGreaterThan(0);
  const LABEL_PX = 20; // owner ruling 2026-12-04: the PRESENTED BY label is 20 px in every sport (the one exemption from the 30 px floor; it was the mock's 21.6)
  expect(declared, "the declared size is the owner's 20").toBeCloseTo(LABEL_PX, 2);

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

// =====================================================================================================================
// T6b slice 1 — the cards and the match tag, at 1920 with the stress data (plan Task 6b Step 1, browser rows).
//
// Each row draws the card the REAL producer raises on a real ledger (`_card-frames.ts`), with the plan's stress names and
// sides, in every locale the product ships, and reads what Chromium laid out. D9: every text is 30 px or more — the cards
// claim NO named exemption — or a FIT box shrunk to at most its floor (75 % of a base that is itself 30 px or more).
// "Nothing overflows" is two reads: no element of the card lies outside the card's own box, and every FIT box that overflows
// has first been shrunk to its floor (`breaches`, the I3 rule). The box is where the design says: left 48, bottom 192.
//
// The frames are drawn with `reducedMotion` so every animation sits at its END state (`.cx-frozen`): a measured box is the
// settled one, never a card mid-entry.

/** D9 (owner, 2026-11-29): the smallest a text may be drawn at 1920 x 1080. */
const D9_MIN_PX = 30;
/** The plan's canvas pins (Batch 3): every break card left 48, bottom 192; the match tag top-left 48 / 36. */
const CANVAS_H = 1080;
const CARD_LEFT = 48;
const CARD_BOTTOM_GAP = 192;
const TAG_TOP = 36;
const LOCALES = ["en", "es", "fr", "nl"] as const;
/** The gallery's declared slate (`server/overlay/gallery-snapshots.ts`): the longest competition + stage the tag meets. */
const LONG_SLATE = { competition: "Ashgrove & District Midweek Twenty20 Championship", stage: "Quarter-finals" };

interface TextProbe {
  text: string;
  size: number;
  fitted: boolean;
  fit: number;
}
interface CardProbe {
  count: number;
  box: { left: number; top: number; right: number; bottom: number; width: number };
  texts: TextProbe[];
  fits: FitBox[];
  /** Each FIT box that was shrunk: its drawn font size and the size the same box draws at `--cx-fit: 1` (measured by setting
   *  it, then restoring it) — FIT must move the FONT, not just the variable. */
  scaling: { id: string; fit: number; size: number; sizeAtOne: number }[];
  /** Elements outside any FIT box whose rect leaves the card's own. */
  escapes: string[];
}
const probeCard = (page: Page, testId: string, clipped = ""): Promise<CardProbe> =>
  page.evaluate(([id, clip]) => {
    const all = document.querySelectorAll<HTMLElement>(`[data-testid="${id}"]`);
    const card = all[0];
    const empty = { count: all.length, box: { left: 0, top: 0, right: 0, bottom: 0, width: 0 }, texts: [], fits: [], scaling: [], escapes: [] };
    if (card === undefined) return empty;
    const r = card.getBoundingClientRect();
    const scale = (el: HTMLElement | null): number => {
      if (el === null) return 1;
      const raw = getComputedStyle(el).getPropertyValue("--cx-fit").trim();
      return raw === "" ? 1 : Number.parseFloat(raw);
    };
    const texts: TextProbe[] = [];
    const walker = document.createTreeWalker(card, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n !== null; n = walker.nextNode()) {
      const text = (n.textContent ?? "").trim();
      if (text === "") continue;
      const el = n.parentElement!;
      const box = el.closest<HTMLElement>(".cx-fit");
      texts.push({ text, size: Number.parseFloat(getComputedStyle(el).fontSize), fitted: box !== null, fit: scale(box) });
    }
    const fits = [...card.querySelectorAll<HTMLElement>(".cx-fit")].map((el) => ({
      id: el.getAttribute("data-testid") ?? el.className.replace(/^cx-fit\s+/, ""),
      text: (el.textContent ?? "").trim(),
      fit: scale(el),
      scroll: el.scrollWidth,
      client: el.clientWidth,
    }));
    const scaling: { id: string; fit: number; size: number; sizeAtOne: number }[] = [];
    for (const el of card.querySelectorAll<HTMLElement>(".cx-fit")) {
      const fit = scale(el);
      if (fit >= 1) continue;
      const kept = el.style.getPropertyValue("--cx-fit");
      const size = Number.parseFloat(getComputedStyle(el).fontSize);
      el.style.setProperty("--cx-fit", "1");
      const sizeAtOne = Number.parseFloat(getComputedStyle(el).fontSize);
      el.style.setProperty("--cx-fit", kept);
      scaling.push({ id: el.getAttribute("data-testid") ?? el.className, fit, size, sizeAtOne });
    }
    const escapes: string[] = [];
    for (const el of card.querySelectorAll<HTMLElement>("*")) {
      if (el.closest(".cx-fit") !== null && !el.classList.contains("cx-fit")) continue;
      // A clipping window's own children (the countdown's digit columns, ten digits tall in a one-digit window) are not paint.
      if (clip !== "" && el.parentElement?.closest(clip) != null) continue;
      const b = el.getBoundingClientRect();
      if (b.width === 0 && b.height === 0) continue;
      if (b.left < r.left - 0.5 || b.right > r.right + 0.5 || b.top < r.top - 0.5 || b.bottom > r.bottom + 0.5) {
        escapes.push(`${el.tagName.toLowerCase()}.${el.className} "${(el.textContent ?? "").trim().slice(0, 30)}" ${b.left.toFixed(1)}..${b.right.toFixed(1)} x ${b.top.toFixed(1)}..${b.bottom.toFixed(1)}`);
      }
    }
    return { count: all.length, box: { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width }, texts, fits, scaling, escapes };
  }, [testId, clipped] as const);

/** D9: a text is 30 px or more; a FIT box's text has a base of 30 px or more and is at most shrunk to the floor. */
function undersized(label: string, texts: readonly TextProbe[]): string[] {
  const TOL = 0.05;
  return texts
    .filter((t) => (t.fitted ? !(t.size / t.fit >= D9_MIN_PX - TOL && t.fit >= FIT.FIT_FLOOR - FLOOR_TOL) : t.size < D9_MIN_PX - TOL))
    .map((t) => `${label}: "${t.text}" is ${t.size.toFixed(2)}px${t.fitted ? ` (FIT ${t.fit.toFixed(3)}, base ${(t.size / t.fit).toFixed(2)}px)` : ""}`);
}

/** One drawn state's reads, all of them counted. */
async function checkCard(
  page: Page,
  row: string,
  label: string,
  frame: OverlayFrame,
  locale: string,
  testId: string,
  at: { width?: number; left: number; bottom?: number; top?: number },
  tally: { states: number; texts: number; fits: number; shrunk: number; bad: string[] },
): Promise<CardProbe> {
  await draw(page, { ...frame, reducedMotion: true }, locale, { fresh: true });
  const p = await probeCard(page, testId);
  expect(p.count, `${label}: exactly one ${testId} on the page`).toBe(1);
  tally.states++;
  tally.texts += p.texts.length;
  tally.fits += p.fits.length;
  for (const t of p.texts) report(row, `${label}: "${t.text}" ${t.size.toFixed(2)}px${t.fitted ? ` fit ${t.fit.toFixed(3)}` : ""}`);
  tally.bad.push(...undersized(label, p.texts));
  tally.bad.push(...breaches(label, p.fits));
  for (const sc of p.scaling) {
    tally.shrunk++;
    if (Math.abs(sc.size - sc.sizeAtOne * sc.fit) > 0.1) {
      tally.bad.push(`${label}: ${sc.id} has --cx-fit ${sc.fit.toFixed(3)} but is drawn at ${sc.size.toFixed(2)}px (${sc.sizeAtOne.toFixed(2)}px x ${sc.fit.toFixed(3)} = ${(sc.sizeAtOne * sc.fit).toFixed(2)}px): FIT moved the variable, not the font`);
    }
  }
  tally.bad.push(...p.escapes.map((e) => `${label}: outside its card: ${e}`));
  const tol = 0.5;
  if (Math.abs(p.box.left - at.left) > tol) tally.bad.push(`${label}: left ${p.box.left.toFixed(1)}, declared ${at.left}`);
  if (at.bottom !== undefined && Math.abs(p.box.bottom - (CANVAS_H - at.bottom)) > tol) {
    tally.bad.push(`${label}: bottom edge ${p.box.bottom.toFixed(1)}, declared ${CANVAS_H - at.bottom} (${at.bottom} up from the floor)`);
  }
  if (at.top !== undefined && Math.abs(p.box.top - at.top) > tol) tally.bad.push(`${label}: top ${p.box.top.toFixed(1)}, declared ${at.top}`);
  if (at.width !== undefined && Math.abs(p.box.width - at.width) > tol) tally.bad.push(`${label}: width ${p.box.width.toFixed(1)}, declared ${at.width}`);
  if (p.box.top < 0) tally.bad.push(`${label}: the card's top ${p.box.top.toFixed(1)} is above the canvas`);
  return p;
}
const newTally = () => ({ states: 0, texts: 0, fits: 0, shrunk: 0, bad: [] as string[] });
const finish = (row: string, t: ReturnType<typeof newTally>, opts: { noFit?: boolean } = {}): void => {
  report(row, `checked ${t.states} states, ${t.texts} texts, ${t.fits} FIT boxes (${t.shrunk} shrunk); ${t.bad.length} breach(es)`);
  expect(t.states, "anti-vacuity: states drawn").toBeGreaterThan(0);
  expect(t.texts, "anti-vacuity: texts measured").toBeGreaterThan(0);
  // A card with no FIT line (the toss's headline wraps) says so, and the row proves it drew none rather than skipping the read.
  if (opts.noFit === true) expect(t.fits, "this card draws no FIT box").toBe(0);
  else {
    expect(t.fits, "anti-vacuity: FIT boxes measured").toBeGreaterThan(0);
    expect(t.shrunk, "anti-vacuity: the stress data pressed at least one FIT box under 1").toBeGreaterThan(0);
  }
  expect(t.bad, "D9, no overflow, and the pinned box").toEqual([]);
};

const stressOf = (locale: string) => ({ names: F.STRESS_NAMES, sides: F.STRESS_SIDES, slateMeta: LONG_SLATE, msg: F.msgOf(locale) });
const tagged = (f: OverlayFrame): OverlayFrame => ({ ...f, matchTag: { text: "", visible: true } });

test("T6b-1 over card — 1920: left 48 / bottom 192 / 1008 wide, every text >= 30 px (or FIT >= 75 %), nothing overflows; stress names, four locales, and a 12-chip over", async ({ page }) => {
  await open(page);
  const t = newTally();
  const at = { left: CARD_LEFT, bottom: CARD_BOTTOM_GAP, width: 1008 };
  for (const locale of LOCALES) {
    // The chase is the AWAY side's (its 43-character name is the SCORE cell's team); batting first is the home side's.
    for (const [label, ledger, team] of [["chase", C.chaseOver(), F.STRESS_SIDES[1].name], ["batting first", C.firstOver(), F.STRESS_SIDES[0].name]] as const) {
      const frame = quiet(() => C.overOn(ledger, stressOf(locale)));
      const p = await checkCard(page, "T6b-1", `${label} · ${locale}`, tagged(frame), locale, "cricket-over-card", at, t);
      const cells = await page.locator('[data-testid="cricket-over-card"] [data-testid="cricket-card-cell"]').count();
      expect(cells, `${label} · ${locale}: all four cells`).toBe(4);
      expect(p.texts.some((x) => x.text === team), `${label} · ${locale}: the team is drawn whole`).toBe(true);
      expect(F.STRESS_SIDES[0].name.length, "premise: a 43-character name").toBeGreaterThanOrEqual(43);
    }
  }
  // Every person long-named: the bowler's name and the partnership's two names press their FIT boxes.
  const everyone = Object.fromEntries(Object.keys(F.NAMES).map((id) => [id, "Maximilian Montgomery-Featherstonehaugh-Smythe"]));
  for (const locale of LOCALES) {
    const frame = quiet(() => C.overOn(C.chaseOver(), { ...stressOf(locale), names: everyone }));
    const p = await checkCard(page, "T6b-1", `everyone long-named · ${locale}`, tagged(frame), locale, "cricket-over-card", at, t);
    expect(p.scaling.some((x) => x.id === "cricket-cell-value"), `${locale}: premise — the bowler's name presses a cell value's FIT box`).toBe(true);
    expect(p.scaling.some((x) => x.id === "cricket-cell-sub"), `${locale}: premise — the partnership's names press a sub-line's FIT box`).toBe(true);
  }
  // An over of many deliveries: six wides, then six legal balls — 12 chips, which wrap rather than push the card wider.
  const many = new F.CricketLedger(F.T4);
  for (let i = 0; i < 6; i++) many.ball({ wide: true });
  for (const bat of [1, 0, 4, 0, 6, 1]) many.ball({ bat, ...(bat === 4 ? { boundary: 4 as const } : bat === 6 ? { boundary: 6 as const } : {}) });
  const wide = quiet(() => C.overOn(many, stressOf("en")));
  await checkCard(page, "T6b-1", "12 chips", wide, "en", "cricket-over-card", at, t);
  const chips = await page.locator('[data-testid="cricket-over-chip"]').count();
  expect(chips, "premise: the over's twelve chips are drawn").toBe(12);
  finish("T6b-1", t);
});

test("T6b-2 batter card — 1920: left 48 / bottom 192 / 912 wide, every text >= 30 px (or FIT >= 75 %), nothing overflows; stress name and three-digit figures, four locales", async ({ page }) => {
  await open(page);
  const t = newTally();
  for (const locale of LOCALES) {
    const l = C.arrival().l;
    l.ball({ bat: 4, boundary: 4 });
    const base = quiet(() => C.batterOn(l, { ...stressOf(locale), names: { ...F.STRESS_NAMES, "H-3": "Alexandra Kowalczyk-Fitzgerald" } }));
    const order = base.onAir && "moment" in base.onAir ? base.onAir.moment.batterOrder : undefined;
    expect(order, "premise: the card names its batter by order").toBeDefined();
    // A WIRE edit: a ledger would need an 87-ball innings to reach 104 (87) and a 131-ball stand of 187.
    const frame = withCrease(base, (c) => ({
      ...c,
      partnership: { runs: 187, balls: 131 },
      batters: c.batters.map((b) => (b.order === order ? { ...b, runs: 104, balls: 87, fours: 12, sixes: 5, strikeRate: 119.5 } : b)),
    }));
    const p = await checkCard(page, "T6b-2", `arrival · ${locale}`, frame, locale, "cricket-batter-card", { left: CARD_LEFT, bottom: CARD_BOTTOM_GAP, width: 912 }, t);
    const cells = await page.locator('[data-testid="cricket-batter-card"] [data-testid="cricket-card-cell"]').count();
    expect(cells, `${locale}: FOURS, SIXES, STRIKE RATE and P'SHIP`).toBe(4);
    expect(p.texts.map((x) => x.text), `${locale}: the three-digit figures are drawn`).toEqual(expect.arrayContaining(["104", "(87)", "187 (131)"]));
  }
  finish("T6b-2", t);
});

test("T6b-3 innings card — 1920: left 48 / bottom 192 / 912 wide, every text >= 30 px (or FIT >= 75 %), nothing overflows; stress side, 246-9 and a target, four locales", async ({ page }) => {
  await open(page);
  const t = newTally();
  for (const locale of LOCALES) {
    const base = quiet(() => C.inningsOn(C.breakLedger(), stressOf(locale)));
    const face = base.faces.cricket!;
    const brk = face.cricketInningsBreak!;
    // A WIRE edit: the closed innings' total and the target it sets (a ledger would need a 246-run innings).
    const innings = face.cricket!.innings.map((inn, i) => (i === brk.inningsIndex ? { ...inn, runs: 246, wickets: 9 } : inn));
    const frame: OverlayFrame = {
      ...base,
      faces: { ...base.faces, cricket: { ...face, cricket: { ...face.cricket!, innings }, cricketInningsBreak: { ...brk, target: 247 } } },
    };
    const p = await checkCard(page, "T6b-3", `break · ${locale}`, tagged(frame), locale, "cricket-innings-card", { left: CARD_LEFT, bottom: CARD_BOTTOM_GAP, width: 912 }, t);
    expect(p.texts.some((x) => x.text === "246-9"), `${locale}: the score`).toBe(true);
    expect(p.texts.some((x) => x.text.includes("247")), `${locale}: the target`).toBe(true);
    expect(p.texts.some((x) => x.text.includes(F.STRESS_SIDES[0].name)), `${locale}: the 43-character team is drawn whole`).toBe(true);
  }
  finish("T6b-3", t);
});

test("T6b-4 toss card — 1920: left 48 / bottom 192 / 1080 wide, every text >= 30 px, nothing overflows; the 43-character winner's headline wraps, four locales", async ({ page }) => {
  await open(page);
  const t = newTally();
  for (const locale of LOCALES) {
    const frame = quiet(() => C.tossOn(new F.CricketLedger(F.T4), stressOf(locale)));
    const p = await checkCard(page, "T6b-4", `toss · ${locale}`, frame, locale, "cricket-toss-card", { left: CARD_LEFT, bottom: CARD_BOTTOM_GAP, width: 1080 }, t);
    expect(p.texts.some((x) => x.text === F.STRESS_SIDES[0].name[0]!.toUpperCase()), `${locale}: the coin carries the winner's initial`).toBe(true);
    expect(p.texts.some((x) => x.text.includes(F.STRESS_SIDES[0].name)), `${locale}: the headline names the winner whole`).toBe(true);
  }
  finish("T6b-4", t, { noFit: true });
});

test("T6b-5 match tag — 1920: top-left 48 / 36, <= 1320 wide, >= 30 px (or FIT >= 75 %), nothing overflows; the longest slate and the stress sides", async ({ page }) => {
  await open(page);
  const t = newTally();
  for (const locale of LOCALES) {
    const frame = tagged(quiet(() => C.overOn(C.chaseOver(), stressOf(locale))));
    const p = await checkCard(page, "T6b-5", `tag · ${locale}`, frame, locale, "cricket-match-tag", { left: CARD_LEFT, top: TAG_TOP }, t);
    expect(p.box.width, `${locale}: no wider than the mock's 1100 x 1.2`).toBeLessThanOrEqual(1320 + 0.5);
    const line = p.texts.map((x) => x.text).join(" ");
    expect(line, `${locale}: both full team names, upper case`).toContain(F.STRESS_SIDES[0].name.toUpperCase());
    expect(line).toContain(F.STRESS_SIDES[1].name.toUpperCase());
  }
  finish("T6b-5", t);
});

// =====================================================================================================================
// T6b slice 2 — the four scene cards at 1920 (plan Task 6b Step 2, browser rows).
//
// The frames are the page's own (`_scene-frames.ts`: the real `sceneFor` + `buildFrame` over a real ledger), drawn in the card
// region the core would hand the card — `cardRegionFor(CRICKET_DESIGN.sceneCardSafeArea)` with no sponsor carousel, and
// `cardRegionBeside(region, banner)` with one — written by the harness as `--ovl-card-x/y/w/h` exactly as `overlay-core.tsx`
// writes them. The clock is FIXED (`page.clock.setFixedTime`), so the countdown reads the same `Date.now()` at every mount.
type Scenes = typeof import("../src/components/overlay/designs/cricket/__tests__/_scene-frames");
type Geometry = typeof import("../src/components/overlay/canvas-geometry");
type Design = typeof import("../src/components/overlay/designs/cricket/cricket-design");
interface Region {
  x: number;
  y: number;
  width: number;
  height: number;
}
let loadedScenes: Promise<{ SC: Scenes; GEO: Geometry; DESIGN: Design }> | null = null;
const scenesKit = (): Promise<{ SC: Scenes; GEO: Geometry; DESIGN: Design }> =>
  (loadedScenes ??= (async () => ({
    SC: await harness.load<Scenes>(`${SRC}/designs/cricket/__tests__/_scene-frames.ts`),
    GEO: await harness.load<Geometry>(`${SRC}/canvas-geometry.ts`),
    DESIGN: await harness.load<Design>(`${SRC}/designs/cricket/cricket-design.tsx`),
  }))());

/** The mount instant every scene row's page reads. */
const T0 = Date.UTC(2026, 11, 1, 18, 0, 0);
const openAtT0 = async (page: Page): Promise<void> => {
  await page.clock.setFixedTime(T0);
  await open(page);
};

/** The two regions the core can hand a scene card: with no carousel, and beside the banner when there is one. */
async function sceneRegions(): Promise<{ name: string; box: Region }[]> {
  const { GEO, DESIGN } = await scenesKit();
  const full = GEO.cardRegionFor(DESIGN.CRICKET_DESIGN.sceneCardSafeArea);
  if (full === null) throw new Error("premise: the design leaves the scene card a region");
  const beside = GEO.cardRegionBeside(full, DESIGN.CRICKET_DESIGN.sponsorSlots.banner);
  if (beside === null) throw new Error("premise: the banner leaves the scene card a region");
  return [
    { name: "no carousel", box: { x: full.x, y: full.y, width: full.width, height: full.height } },
    { name: "carousel", box: { x: beside.x, y: beside.y, width: beside.width, height: beside.height } },
  ];
}

const SCHEDULED_IN_MS = (3 * 3600 + 25 * 60 + 40) * 1000;
/** The scene cards `sceneFrames` lists, typed once as the anti-vacuity pin (a card dropped from the list reds every count below):
 *  upcoming x2 (counting, no start), result x2 (decided, abandoned), ended, reconnecting. */
const SCENE_CARDS = 6;
/** Every scene card the design draws, from the page's own frames; `stress` puts the plan's long names on every side. */
async function sceneFrames(locale: string, stress: boolean): Promise<[string, OverlayFrame][]> {
  const { SC } = await scenesKit();
  const o = {
    locale,
    slateMeta: LONG_SLATE,
    ...(stress ? { names: F.STRESS_NAMES, sides: F.STRESS_SIDES } : {}),
  };
  const label = stress ? "Wednesday 30 December 2026 · 19:30 GMT+01:00" : "Sun 19:30";
  return quiet(() => [
    ["upcoming, counting", SC.startingFrame(T0 + SCHEDULED_IN_MS, { ...o, startLabel: label })],
    ["upcoming, no start", SC.startingFrame(null, o)],
    ["result", SC.resultFrame(o)],
    ["result, abandoned", SC.voidFrame("abandoned", { kind: "no_result" }, o)],
    ["ended", SC.endedFrame(o)],
    // The compositor's card (the stream dropped). A phone or browser whose score is stale draws no card (the core's marker rides
    // beside the strip instead, proven in `overlay-preview-card.spec.ts` and the group-12 walkthrough), so there is one row, not two.
    ["reconnecting", SC.reconnectingFrame(o)],
  ]);
}

interface SceneBoxes {
  region: Region;
  wrapper: { left: number; top: number; right: number; bottom: number; width: number; height: number };
  card: { left: number; top: number; right: number; bottom: number; width: number; height: number };
  /** The strip's own plate (`[data-testid="cricket-plate"]`), the real element the floor is measured from. */
  stripPlate: { top: number } | null;
  /** The match tag's own box, where the frame draws one (T6b review nit: the plate met it by ~4 px). */
  tag: { left: number; right: number; bottom: number } | null;
}
const readSceneBoxes = (page: Page, region: Region): Promise<SceneBoxes> =>
  page.evaluate((region) => {
    const box = (el: Element | null) => {
      if (el === null) return null;
      const r = el.getBoundingClientRect();
      return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height };
    };
    const wrapper = box(document.querySelector('[data-testid="cricket-scene"]'));
    const card = box(document.querySelector('[data-testid="cricket-scene-card"]'));
    if (wrapper === null || card === null) throw new Error("no scene card on the page");
    const strip = document.querySelector('[data-testid="cricket-plate"]')?.getBoundingClientRect();
    const tag = document.querySelector('[data-testid="cricket-match-tag"]')?.getBoundingClientRect();
    return { region, wrapper, card, stripPlate: strip === undefined ? null : { top: strip.top }, tag: tag === undefined ? null : { left: tag.left, right: tag.right, bottom: tag.bottom } };
  }, region);

/** The clearance the core keeps between a card and anything below it (`canvas-geometry.ts`), read, never typed. */
const clearance = async (): Promise<number> => (await scenesKit()).GEO.CARD_CLEARANCE_PX;

// ---------------------------------------------------------------------------------------------------------------------
test("T6b-6 scene cards — 1920: every text >= 30 px (or FIT >= 75 %), nothing overflows, centred in the core's region and ending above the strip plate; stress names, four locales, both regions", async ({ page }) => {
  await openAtT0(page);
  const gap = await clearance();
  const { DESIGN } = await scenesKit();
  const t = newTally();
  let boxes = 0;
  let tagsRead = 0;
  for (const region of await sceneRegions()) {
    for (const locale of LOCALES) {
      for (const [kind, frame] of await sceneFrames(locale, true)) {
        const label = `${kind} · ${locale} · ${region.name}`;
        // The match tag shows over every scene (the board's starting-soon draws it), so the scene is drawn WITH it.
        await draw(page, { ...tagged(frame), reducedMotion: true }, locale, { fresh: true, region: region.box });
        const p = await probeCard(page, "cricket-scene-card", ".cx-reel");
        expect(p.count, `${label}: exactly one plate`).toBe(1);
        t.states++;
        t.texts += p.texts.length;
        t.fits += p.fits.length;
        t.bad.push(...undersized(label, p.texts));
        t.bad.push(...breaches(label, p.fits));
        for (const sc of p.scaling) {
          t.shrunk++;
          if (Math.abs(sc.size - sc.sizeAtOne * sc.fit) > 0.1) t.bad.push(`${label}: ${sc.id} has --cx-fit ${sc.fit.toFixed(3)} but is drawn at ${sc.size.toFixed(2)}px: FIT moved the variable, not the font`);
        }
        t.bad.push(...p.escapes.map((e) => `${label}: outside its plate: ${e}`));
        const b = await readSceneBoxes(page, region.box);
        boxes++;
        if (b.stripPlate === null) throw new Error(`${label}: the strip's plate is on the page`);
        const floor = b.stripPlate.top - gap;
        const tol = 0.5;
        if (b.card.bottom > floor + tol) t.bad.push(`${label}: the plate ends at ${b.card.bottom.toFixed(1)}, below the floor ${floor.toFixed(1)} (strip plate top ${b.stripPlate.top.toFixed(1)} - ${gap})`);
        if (b.card.top < region.box.y - tol) t.bad.push(`${label}: the plate starts at ${b.card.top.toFixed(1)}, above its region's top ${region.box.y}`);
        // The plate stays out from under the tag: measured on the drawn tag (never its declared bottom), where the two overlap across.
        if (b.tag === null) t.bad.push(`${label}: the frame draws no match tag, so nothing was checked against it`);
        else {
          tagsRead++;
          const across = Math.min(b.tag.right, b.card.right) > Math.max(b.tag.left, b.card.left);
          if (across && b.card.top < b.tag.bottom - tol) t.bad.push(`${label}: the plate starts at ${b.card.top.toFixed(1)}, under the match tag (its bottom ${b.tag.bottom.toFixed(1)})`);
          if (Math.abs(b.tag.bottom - DESIGN.TAG_BOTTOM_PX) > tol) t.bad.push(`${label}: the tag's bottom is ${b.tag.bottom.toFixed(1)}, the design declares ${DESIGN.TAG_BOTTOM_PX}`);
        }
        if (b.card.left < region.box.x - tol || b.card.right > region.box.x + region.box.width + tol) {
          t.bad.push(`${label}: the plate ${b.card.left.toFixed(1)}..${b.card.right.toFixed(1)} leaves its region ${region.box.x}..${region.box.x + region.box.width}`);
        }
        const centre = (b.card.left + b.card.right) / 2 - (region.box.x + region.box.width / 2);
        if (Math.abs(centre) > tol) t.bad.push(`${label}: the plate is ${centre.toFixed(1)}px off its region's centre`);
      }
    }
  }
  report("T6b-6", `${boxes} plates placed, ${tagsRead} match tags read`);
  expect(boxes, `anti-vacuity: 2 regions x 4 locales x ${SCENE_CARDS} cards`).toBe(2 * 4 * SCENE_CARDS);
  expect(tagsRead, "anti-vacuity: a tag was read beside every plate").toBe(boxes);
  finish("T6b-6", t);
});

// ---------------------------------------------------------------------------------------------------------------------
/** R77 (owner, 2026-12-01): a gap a viewer can see between the match tag and the scene plate's lime lip, at every size. Typed here on
 *  purpose — it is the ruling's number, so a design that shrank its own `SCENE_TAG_GAP_PX` to nothing could not move this with it. */
const MIN_VISIBLE_TAG_GAP_PX = 16;
/** T6b-7's third region: shorter than any scene card, so every plate has to fill its box. */
const SQUEEZED_REGION_HEIGHT_PX = 300;

test("T6b-7 scene floor — the card's box is the core's region trimmed to the match tag's bottom above and the strip plate's top less the clearance below (measured on the real elements), in both regions and a squeezed one, for every card; R77: the plate's lip keeps a gap below the tag at every size", async ({ page }) => {
  await openAtT0(page);
  const gap = await clearance();
  const { DESIGN } = await scenesKit();
  let checked = 0;
  let trimmed = 0;
  let startedBelowRegion = 0;
  let gapsRead = 0;
  let plateFilledItsBox = 0;
  const bad: string[] = [];
  // R77: the plate keeps a gap below the match tag at EVERY size. The two real regions leave a tall plate room (the tightest keeps ~17 px of
  // its own), so a third, SQUEEZED region hands every card less room than it needs: the plate must then fill its box, which is exactly
  // where it used to abut the tag. The gap is measured on the drawn tag, never on the declared constant.
  const regions = await sceneRegions();
  const carousel = regions[1]!;
  regions.push({ name: "squeezed", box: { ...carousel.box, height: SQUEEZED_REGION_HEIGHT_PX } });
  for (const region of regions) {
    for (const [kind, frame] of await sceneFrames("en", false)) {
      await draw(page, { ...tagged(frame), reducedMotion: true }, "en", { fresh: true, region: region.box });
      const b = await readSceneBoxes(page, region.box);
      if (b.tag === null) throw new Error(`premise: ${kind} · ${region.name}: the frame draws a match tag to measure the gap from`);
      const gapBelowTag = b.card.top - b.tag.bottom;
      gapsRead++;
      if (gapBelowTag < DESIGN.SCENE_TAG_GAP_PX - 0.5) bad.push(`${kind} · ${region.name}: the plate's lip is ${gapBelowTag.toFixed(1)} px below the match tag, under the design's ${DESIGN.SCENE_TAG_GAP_PX}`);
      if (gapBelowTag < MIN_VISIBLE_TAG_GAP_PX) bad.push(`${kind} · ${region.name}: the plate's lip is ${gapBelowTag.toFixed(1)} px below the match tag, under the ${MIN_VISIBLE_TAG_GAP_PX} px a viewer can see`);
      // The plate fills its box when it ends where the box ends (its max-height binds): the case where the gap is all that stands between them.
      if (Math.abs(b.card.bottom - b.wrapper.bottom) < 0.5) plateFilledItsBox++;
      if (b.stripPlate === null) throw new Error("premise: the strip's plate is on the page");
      const floor = b.stripPlate.top - gap;
      // The box starts at the region's top or the match tag's bottom, whichever is lower, and ends at the region's bottom or the floor.
      const top = Math.max(region.box.y, DESIGN.TAG_BOTTOM_PX);
      if (top > region.box.y) startedBelowRegion++;
      const expected = Math.min(region.box.y + region.box.height, floor) - top;
      if (region.box.y + region.box.height > floor) trimmed++;
      const label = `${kind} · ${region.name}`;
      report("T6b-7", `${label}: region ${region.box.y}..${region.box.y + region.box.height}, floor ${floor.toFixed(1)}, wrapper ${b.wrapper.top.toFixed(1)}..${b.wrapper.bottom.toFixed(1)} (${b.wrapper.height.toFixed(1)} tall, expected ${expected.toFixed(1)} from ${top.toFixed(1)}), plate bottom ${b.card.bottom.toFixed(1)}`);
      if (Math.abs(b.wrapper.height - expected) > 0.5) bad.push(`${label}: the box is ${b.wrapper.height.toFixed(1)} tall, expected ${expected.toFixed(1)}`);
      if (Math.abs(b.wrapper.top - top) > 0.5 || Math.abs(b.wrapper.left - region.box.x) > 0.5 || Math.abs(b.wrapper.width - region.box.width) > 0.5) {
        bad.push(`${label}: the box starts at ${b.wrapper.top.toFixed(1)} (expected ${top.toFixed(1)}: the region's ${region.box.y} or the tag's ${DESIGN.TAG_BOTTOM_PX}, the lower) or does not sit in its region`);
      }
      if (b.wrapper.bottom > floor + 0.5) bad.push(`${label}: the box ends at ${b.wrapper.bottom.toFixed(1)}, below the floor ${floor.toFixed(1)}`);
      checked++;
    }
  }
  report("T6b-7", `checked ${checked} placements; the trim was binding in ${trimmed}; the box started below its region's top in ${startedBelowRegion}; ${gapsRead} tag gaps read, the plate filled its box in ${plateFilledItsBox}`);
  expect(checked, `anti-vacuity: 3 regions x ${SCENE_CARDS} cards`).toBe(3 * SCENE_CARDS);
  expect(gapsRead, "anti-vacuity: a gap below the drawn tag was read for every placement").toBe(checked);
  expect(startedBelowRegion, "the tag's floor is exercised: the tag reaches below all three regions' tops, for every placement").toBe(3 * SCENE_CARDS);
  expect(trimmed, "the trim is exercised: the no-carousel region reaches below the floor, for every card").toBe(SCENE_CARDS);
  expect(plateFilledItsBox, "R77 is exercised where it bites: in the squeezed region every card is taller than its box, so every plate fills it").toBe(SCENE_CARDS);
  expect(bad).toEqual([]);
});

// ---------------------------------------------------------------------------------------------------------------------
/** What the countdown shows `t` ms after mount, read from the DOM with every animation set to that instant (the browser's own
 *  CSS animation clock is not Playwright's, so the row seeks it). */
interface CountFace {
  reels: string[];
  countingShown: boolean;
  shortlyShown: boolean;
  state: string | null;
  shortlyText: string;
}
const readCountAt = (page: Page, t: number): Promise<CountFace> =>
  page.evaluate((t) => {
    const root = document.querySelector('[data-testid="cricket-scene-countdown"]');
    if (root === null) throw new Error("no countdown on the page");
    for (const a of root.getAnimations({ subtree: true })) {
      a.pause();
      a.currentTime = t;
    }
    const shown = (el: Element | null): boolean => el !== null && getComputedStyle(el).visibility !== "hidden";
    const digits = root.querySelector(".cx-count-digits");
    const shortly = root.querySelector('[data-testid="cricket-scene-shortly"]');
    const reels = [...root.querySelectorAll('[data-testid="cricket-scene-reel"]')].map((reel) => {
      const box = reel.getBoundingClientRect();
      return [...reel.querySelectorAll(".cx-reel-strip > span")]
        .filter((d) => {
          const r = d.getBoundingClientRect();
          const mid = (r.top + r.bottom) / 2;
          return mid > box.top && mid < box.bottom;
        })
        .map((d) => d.textContent ?? "")
        .join("");
    });
    return { reels, countingShown: shown(digits), shortlyShown: shown(shortly), state: root.getAttribute("data-count-state"), shortlyText: (shortly?.textContent ?? "").trim() };
  }, t);

/** The plain reading, written from the spec of the face and nothing else: whole seconds left, rounded up, never below zero. */
const secondsLeft = (remainingMs: number, t: number): number => Math.max(0, Math.ceil((remainingMs - t) / 1000));
const hhmmss = (n: number): string[] => {
  const h = Math.floor(n / 3600);
  const m = Math.floor((n % 3600) / 60);
  const s = n % 60;
  return [h, m, s].flatMap((x) => String(x).padStart(2, "0").split(""));
};

/** The instants worth reading for a start `remainingMs` away: each side of the ticks that carry a digit over, the first ticks,
 *  the last, the start itself, and either side of STARTING SHORTLY's swap. A tick's own millisecond is never read: Chromium
 *  computes a `steps()` boundary in floating point (`floor(progress x m)`), so an instant ON the boundary can land either side
 *  of it (observed: 56 at 10 500 ms of a 65 500 ms start) — an error of far under a millisecond that no frame can show. */
function instantsFor(remainingMs: number): number[] {
  const n0 = Math.ceil(remainingMs / 1000);
  const at = new Set<number>([0, 1, 2, 250, 499, 501, 998, 999, 1002]);
  for (const j of [n0 - 1, n0 - 2, n0 - 11, 3600, 3599, 600, 599, 60, 59, 10, 9, 1, 0]) {
    if (j < 0 || j >= n0) continue;
    const tick = remainingMs - 1000 * j;
    at.add(tick - 1);
    at.add(tick + 1);
  }
  for (const d of [-1, 1, 500, 998, 1002, 2500]) at.add(remainingMs + d);
  return [...at].filter((t) => t >= 0 && (remainingMs - t) % 1000 !== 0).sort((a, b) => a - b);
}

async function countdownRow(page: Page, reducedMotion: boolean, row: string): Promise<void> {
  await openAtT0(page);
  const { SC } = await scenesKit();
  const region = (await sceneRegions())[0]!.box;
  let reads = 0;
  let digitsReads = 0;
  let shortlyReads = 0;
  const bad: string[] = [];
  // 1:05.5 (a start part-way into a second), 1:02:03 exactly (a whole second), 0:00:03 (the last ticks), and the 99:59:59 ceiling.
  for (const remaining of [65_500, 3_723_000, 3_000, 359_999_000]) {
    const frame = quiet(() => SC.startingFrame(T0 + remaining, { slateMeta: LONG_SLATE }));
    expect(frame.live.scheduledAtMs, "premise: the wire carries the raw start").toBe(T0 + remaining);
    await draw(page, { ...frame, reducedMotion }, "en", { fresh: true, region });
    for (const t of instantsFor(remaining)) {
      const face = await readCountAt(page, t);
      reads++;
      const left = secondsLeft(remaining, t);
      const swapped = t >= remaining + 1000 + 1;
      const label = `${remaining} ms away, ${t} ms in (${left} s left)`;
      if (face.state !== "counting") bad.push(`${label}: state ${face.state}`);
      if (swapped) {
        shortlyReads++;
        if (!face.shortlyShown) bad.push(`${label}: STARTING SHORTLY is not on the screen after the start`);
        if (face.countingShown) bad.push(`${label}: the numbers are still shown after STARTING SHORTLY`);
      } else {
        digitsReads++;
        if (face.shortlyShown) bad.push(`${label}: STARTING SHORTLY is on the screen before the start's second is up`);
        if (!face.countingShown) bad.push(`${label}: the numbers are hidden before the start's second is up`);
        const want = hhmmss(left);
        if (face.reels.join("") !== want.join("")) bad.push(`${label}: the face reads ${face.reels.join("")}, expected ${want.join("")}`);
      }
    }
  }
  report(row, `${reads} instants read (${digitsReads} on the numbers, ${shortlyReads} on STARTING SHORTLY); ${bad.length} breach(es)`);
  expect(digitsReads, "anti-vacuity: the numbers were read").toBeGreaterThan(60);
  expect(shortlyReads, "anti-vacuity: STARTING SHORTLY was read after each start").toBeGreaterThanOrEqual(4);
  expect(bad.slice(0, 20)).toEqual([]);
}

test("T6b-8 countdown — under a fixed clock the six columns read the plain HH:MM:SS at every instant (whole seconds left, rounded up, never negative), and STARTING SHORTLY takes over one second after the start", async ({ page }) => {
  await countdownRow(page, false, "T6b-8");
});

test("T6b-9 countdown (reduced motion) — the same frames with `reducedMotion` still count: the digits are a number, not a flourish", async ({ page }) => {
  await countdownRow(page, true, "T6b-9");
});

test("T6b-10 countdown — a start already past, exactly now, and a start more than 99:59:59 away draw no numbers; a moved start restarts from the new one under the SAME root", async ({ page }) => {
  await openAtT0(page);
  const { SC } = await scenesKit();
  const region = (await sceneRegions())[0]!.box;
  const dict = F.dictOf("en");
  const frameAt = (remaining: number): OverlayFrame => quiet(() => SC.startingFrame(T0 + remaining, { slateMeta: LONG_SLATE }));
  let checked = 0;
  for (const remaining of [-5_000, 0]) {
    await draw(page, frameAt(remaining), "en", { fresh: true, region });
    const face = await readCountAt(page, 0);
    expect(face.state, `${remaining}: due`).toBe("due");
    expect(face.shortlyShown, `${remaining}: STARTING SHORTLY at once`).toBe(true);
    expect(face.shortlyText).toBe(dict["overlay.scene.startingShortly"]);
    expect(face.reels, `${remaining}: no columns`).toEqual([]);
    checked++;
  }
  await draw(page, frameAt((99 * 3600 + 59 * 60 + 59) * 1000 + 1), "en", { fresh: true, region });
  const far = await readCountAt(page, 0);
  expect(far.state, "far").toBe("far");
  expect(far.reels, "far: no columns").toEqual([]);
  expect(far.shortlyText, "far: the page names no number it cannot show").toBe(dict["overlay.scene.startingSoon"]);
  checked++;
  // A re-render with a new start, on the root already mounted: the face restarts from the NEW start, never the old one's.
  await draw(page, frameAt(3_723_000), "en", { fresh: true, region });
  const first = await readCountAt(page, 0);
  expect(first.reels.join(""), "the first start").toBe(hhmmss(3723).join(""));
  await draw(page, frameAt(65_500), "en", { region });
  const moved = await readCountAt(page, 0);
  expect(moved.reels.join(""), "the moved start").toBe(hhmmss(66).join(""));
  checked += 2;
  report("T6b-10", `${checked} states read`);
  expect(checked).toBe(5);
});

// ---------------------------------------------------------------------------------------------------------------------
test("T6b-11 scene cards paint on their own plate only — the video shows through everywhere else in the region (pixels outside the plate match the same frame with no card)", async ({ page }) => {
  await openAtT0(page);
  const margin = 72;
  let kinds = 0;
  let bands = 0;
  const bad: string[] = [];
  const region = (await sceneRegions())[0]!.box;
  for (const [kind, frame] of await sceneFrames("en", false)) {
    const withCard: OverlayFrame = { ...frame, reducedMotion: true };
    const noCard: OverlayFrame = { ...withCard, scene: { ...frame.scene, card: null } };
    await draw(page, withCard, "en", { fresh: true, region });
    const b = await readSceneBoxes(page, region);
    // Nothing the wrapper itself paints: no fill, image, shadow, border, outline or filter.
    const paint = await page.evaluate(() => {
      const w = document.querySelector('[data-testid="cricket-scene"]')!;
      const cs = getComputedStyle(w);
      return [cs.backgroundColor, cs.backgroundImage, cs.boxShadow, cs.filter, cs.backdropFilter, cs.outlineStyle, cs.borderTopStyle, getComputedStyle(w, "::before").content, getComputedStyle(w, "::after").content];
    });
    expect(paint, `${kind}: the wrapper paints nothing`).toEqual(["rgba(0, 0, 0, 0)", "none", "none", "none", "none", "none", "none", "none", "none"]);
    // The bands of the region the plate does not cover (a margin clear of the plate's own drop shadow): left, right, above, below.
    const rect = (x0: number, y0: number, x1: number, y1: number) => ({ x: Math.round(x0), y: Math.round(y0), width: Math.floor(x1 - x0), height: Math.floor(y1 - y0) });
    const clips = [
      rect(b.wrapper.left, b.wrapper.top, b.card.left - margin, b.wrapper.bottom),
      rect(b.card.right + margin, b.wrapper.top, b.wrapper.right, b.wrapper.bottom),
      rect(b.card.left, b.wrapper.top, b.card.right, b.card.top - margin),
      rect(b.card.left, b.card.bottom + margin, b.card.right, b.wrapper.bottom),
    ].filter((c) => c.width >= 8 && c.height >= 8);
    const plate = rect(b.card.left + 8, b.card.top + 8, b.card.right - 8, b.card.bottom - 8);
    const shotsWith = await Promise.all(clips.map((clip) => page.screenshot({ clip })));
    const plateWith = await page.screenshot({ clip: plate });
    await draw(page, noCard, "en", { fresh: true, region });
    const shotsWithout = await Promise.all(clips.map((clip) => page.screenshot({ clip })));
    const plateWithout = await page.screenshot({ clip: plate });
    expect(plateWith.equals(plateWithout), `${kind}: control — the plate itself paints (the screenshot can see a card)`).toBe(false);
    clips.forEach((clip, i) => {
      bands++;
      if (!shotsWith[i]!.equals(shotsWithout[i]!)) bad.push(`${kind}: the band ${clip.x},${clip.y} ${clip.width}x${clip.height} outside the plate is painted`);
    });
    expect(clips.length, `${kind}: anti-vacuity — bands outside the plate were compared`).toBeGreaterThanOrEqual(2);
    kinds++;
  }
  report("T6b-11", `${kinds} cards, ${bands} bands compared; ${bad.length} painted`);
  expect(kinds, "anti-vacuity: every card").toBe(SCENE_CARDS);
  expect(bad).toEqual([]);
});

// =====================================================================================================================
// T6b slice 3 — the sponsor looks (R10, §6.5; R23; D9). Every frame is the planner's own airing through the moments' mapper
// and the core's `onAirOf` (`_sponsor-frames.ts`), drawn by the real design with the real `cricket.css` and the core's own
// bare `.ovl-sponsor-logo/-mono/-link` rules under it (so the design's rules are proven against the cascade the product has).
//
// EXPECTED BOXES. Gold, silver and partner sit at the design's DECLARED sponsor slots (`sponsorSlots`: banner 1008 x 142, lower
// third 648 x 101, chip 516 x 77, all left 48 / bottom 192); the title banner is the plan's pinned placement (the approved
// mock, plan "Pinned placements": full width, bottom 185, 180 tall) — the one box typed here, named where it appears.
type SponsorCardT = ReturnType<Sponsors["fullCard"]>;
type Tier = "title" | "gold" | "silver" | "partner";
const TITLE_BANNER = { left: 0, width: 1920, bottom: 185, height: 180 };
/** The tier of the card and the break's size, and the look §6.5 and R76 say it draws: a title card at a MINOR break takes the gold
 *  banner's size and slot WITH the TITLE SPONSOR kicker (R76, owner "A" 2026-12-01), so the second row is the title tier drawn in
 *  the gold box. The kicker follows the TIER: both title rows carry it, no other row does. */
const LOOK_AT: readonly { look: Tier; tier: Tier; size: "major" | "minor" }[] = [
  { look: "title", tier: "title", size: "major" },
  { look: "gold", tier: "title", size: "minor" },
  { look: "gold", tier: "gold", size: "minor" },
  { look: "silver", tier: "silver", size: "minor" },
  { look: "partner", tier: "partner", size: "minor" },
];
const sponsorFrame = (card: SponsorCardT, size: "major" | "minor", locale: string): OverlayFrame =>
  quiet(() => SP.sponsorOn(SP.sponsorLedger(), card, { msg: F.msgOf(locale), breakKind: SP.cricketBreakOf(size) }));
const sponsorSlotsOf = async () => (await scenesKit()).DESIGN.CRICKET_DESIGN.sponsorSlots;

interface LookProbe {
  slot: { left: number; top: number; right: number; bottom: number; width: number; height: number };
  card: { left: number; top: number; right: number; bottom: number };
  /** `content` / `box`: the text's own width and its box's, both FRACTIONAL (`scrollWidth` and `clientWidth` are rounded
   *  integers, so a line a fraction of a pixel over still reads as fitting — and the ellipsis then cuts its last letters). */
  name: FitBox & { textOverflow: string; overflowX: string; whiteSpace: string; content: number; box: number };
  kicker: { text: string; size: number; clipped: boolean } | null;
  link: { text: string; size: number; clipped: boolean } | null;
  logo: boolean;
  mono: string | null;
  look: string | null;
  pageScroll: number;
}
const readLook = (page: Page): Promise<LookProbe> =>
  page.evaluate(() => {
    const one = (id: string): HTMLElement => {
      const all = document.querySelectorAll<HTMLElement>(`[data-testid="${id}"]`);
      if (all.length !== 1) throw new Error(`expected one ${id}, found ${all.length}`);
      return all[0]!;
    };
    const rect = (el: HTMLElement) => {
      const b = el.getBoundingClientRect();
      return { left: b.left, top: b.top, right: b.right, bottom: b.bottom, width: b.width, height: b.height };
    };
    const slot = one("ovl-sponsor-slot");
    const card = one("ovl-sponsor-card");
    const name = one("cricket-sponsor-name");
    const cs = getComputedStyle(name);
    const raw = getComputedStyle(name).getPropertyValue("--cx-fit").trim();
    const range = document.createRange();
    range.selectNodeContents(name);
    const side = (id: string) => {
      const el = document.querySelector<HTMLElement>(`[data-testid="${id}"]`);
      return el === null ? null : { text: (el.textContent ?? "").trim(), size: Number.parseFloat(getComputedStyle(el).fontSize), clipped: el.scrollWidth > el.clientWidth + 0.5 };
    };
    return {
      slot: rect(slot),
      card: rect(card),
      name: {
        id: "cricket-sponsor-name",
        text: (name.textContent ?? "").trim(),
        fit: raw === "" ? 1 : Number.parseFloat(raw),
        scroll: name.scrollWidth,
        client: name.clientWidth,
        textOverflow: cs.textOverflow,
        overflowX: cs.overflowX,
        whiteSpace: cs.whiteSpace,
        content: range.getBoundingClientRect().width,
        box: name.getBoundingClientRect().width,
      },
      kicker: side("cricket-sponsor-kicker"),
      link: side("ovl-sponsor-link"),
      logo: card.querySelector("img.ovl-sponsor-logo") !== null,
      mono: card.querySelector(".ovl-sponsor-mono")?.textContent ?? null,
      look: card.getAttribute("data-look"),
      pageScroll: Math.max(document.documentElement.scrollWidth, document.getElementById("stage")!.scrollWidth),
    };
  });

test("T6b-12 sponsor looks — 1920: each look in its measured box (title banner 1920 x 180 at bottom 185; gold at 48 / 192 <= 1008; silver 648 x 101; chip 516 x 77), every text >= 30 px (or FIT >= 75 %), nothing overflows; logo and logo-less cards, the stress name, four locales", async ({ page }) => {
  await open(page);
  const slots = await sponsorSlotsOf();
  const t = newTally();
  const full = (tier: Tier): SponsorCardT => SP.fullCard(tier);
  const plain = (tier: Tier): SponsorCardT => SP.plainCard(tier, { name: SP.fullCard(tier).name });
  let looks = 0;
  let kickers = 0;
  let logos = 0;
  let monos = 0;
  let links = 0;
  const bad: string[] = [];
  for (const { look, tier, size } of LOOK_AT) {
    for (const locale of LOCALES) {
      const cards: [string, SponsorCardT][] = [
        ["gallery card", full(tier)],
        ["no logo, no link", plain(tier)],
        ["stress name", SP.fullCard(tier, { name: SP.KESTREL })],
        ["80 characters", SP.fullCard(tier, { name: SP.WITNESS_NAME })],
      ];
      for (const [what, card] of cards) {
        const label = `${tier} card at a ${size} break (${look} look) · ${what} · ${locale}`;
        const at =
          look === "title" ? { left: TITLE_BANNER.left, bottom: TITLE_BANNER.bottom, width: TITLE_BANNER.width } : look === "gold" ? { left: slots.banner.x, bottom: CANVAS_H - (slots.banner.y + slots.banner.height) } : look === "silver" ? { left: slots.lower_third.x, bottom: CANVAS_H - (slots.lower_third.y + slots.lower_third.height), width: slots.lower_third.width } : { left: slots.chip.x, bottom: CANVAS_H - (slots.chip.y + slots.chip.height), width: slots.chip.width };
        await checkCard(page, "T6b-12", label, sponsorFrame(card, size, locale), locale, "ovl-sponsor-slot", at, t);
        const p = await readLook(page);
        looks++;
        // The look the card drew, and its height: the title banner's 180, the fixed boxes' declared height, the gold banner's
        // content (the declared slot's 142, to a pixel — the plate, the padding and the rail add up to it).
        if (p.look !== look) bad.push(`${label}: drawn as the ${p.look} look`);
        const wantH = look === "title" ? TITLE_BANNER.height : look === "gold" ? slots.banner.height : look === "silver" ? slots.lower_third.height : slots.chip.height;
        const tolH = look === "gold" ? 1 : 0.5;
        if (Math.abs(p.slot.height - wantH) > tolH) bad.push(`${label}: height ${p.slot.height.toFixed(2)}, declared ${wantH}`);
        if (look === "gold" && p.slot.width > slots.banner.width + 0.5) bad.push(`${label}: wider than the declared banner slot: ${p.slot.width.toFixed(1)} > ${slots.banner.width}`);
        // The card fills its slot (no gap the video would show through, nothing the slot clips).
        for (const edge of ["left", "right", "top", "bottom"] as const) {
          if (Math.abs(p.card[edge] - p.slot[edge]) > 0.5) bad.push(`${label}: the card's ${edge} ${p.card[edge].toFixed(1)} is not its slot's ${p.slot[edge].toFixed(1)}`);
        }
        bad.push(...cutAboveFloor(label, p.name));
        if (p.pageScroll > 1920 + 0.5) bad.push(`${label}: the page scrolls horizontally (${p.pageScroll}px)`);
        // The kicker is the title TIER's alone (R76: the title banner at a major break, the gold box at a minor one), in the
        // locale's own words, whole. A title card in the gold box still measures the gold banner's 142 above: the kicker rides
        // the line under the name rather than growing the box.
        if (tier === "title") {
          const word = F.dictOf(locale)["overlay.sponsor.titleSponsor"];
          if (p.kicker === null || p.kicker.text !== word) bad.push(`${label}: kicker ${JSON.stringify(p.kicker?.text)}, wanted ${JSON.stringify(word)}`);
          else if (p.kicker.clipped) bad.push(`${label}: the kicker is clipped`);
          if (p.kicker !== null && p.kicker.size < D9_MIN_PX - 0.05) bad.push(`${label}: the kicker is ${p.kicker.size}px`);
          kickers++;
        } else if (p.kicker !== null) bad.push(`${label}: a ${tier} card drew a kicker`);
        // The face: a logo or the first letter, and the short link where there is a code.
        if (card.logoUrl) {
          if (!p.logo || p.mono !== null) bad.push(`${label}: wanted the logo alone (logo ${p.logo}, letter ${p.mono})`);
          logos++;
        } else {
          if (p.logo || p.mono === null || p.mono === "") bad.push(`${label}: wanted the first letter alone (logo ${p.logo}, letter ${JSON.stringify(p.mono)})`);
          monos++;
        }
        if (card.shortCode) {
          if (p.link === null || p.link.clipped) bad.push(`${label}: the short link is ${p.link === null ? "missing" : "clipped"}`);
          links++;
        } else if (p.link !== null) bad.push(`${label}: a link with no code`);
      }
    }
  }
  report("T6b-12", `${looks} looks measured; ${kickers} kickers, ${logos} logos, ${monos} first letters, ${links} links`);
  expect(looks, "anti-vacuity: five tier/break rows x four locales x four cards").toBe(LOOK_AT.length * LOCALES.length * 4);
  expect(kickers, "the title tier's kicker (both of its rows: the banner at a major break, the gold box at a minor one), in every locale and card").toBe(LOCALES.length * 4 * LOOK_AT.filter((r) => r.tier === "title").length);
  expect(logos + monos, "every look drew a face").toBe(looks);
  expect(links, "links where there was a code").toBeGreaterThan(0);
  t.bad.push(...bad);
  finish("T6b-12", t);
});

interface Growth {
  name: string;
  width: number;
  probe: LookProbe;
}
async function growthOf(page: Page, look: Tier, names: readonly string[], size: "major" | "minor"): Promise<Growth[]> {
  const out: Growth[] = [];
  for (const name of names) {
    await draw(page, { ...sponsorFrame(SP.fullCard(look, { name }), size, "en"), reducedMotion: true }, "en", { fresh: true });
    const probe = await readLook(page);
    out.push({ name, width: probe.slot.width, probe });
    report("T6b-13", `${look} · ${name.length} chars: slot ${probe.slot.width.toFixed(1)}px, name fit ${probe.name.fit.toFixed(3)}, scroll ${probe.name.scroll} / client ${probe.name.client}`);
  }
  return out;
}
/** What a name did in its box: drawn whole, shrunk by FIT, or shrunk to the floor and still cut (ellipsised). The cut is read
 *  off the FRACTIONAL widths (the browser ellipsises a line the rounded integers call fitting). */
type NameState = "whole" | "shrunk" | "ellipsised";
const SUBPIXEL = 0.02;
const isCut = (n: LookProbe["name"]): boolean => n.content > n.box + SUBPIXEL;
const stateOf = (n: LookProbe["name"]): NameState => (isCut(n) ? "ellipsised" : n.fit < 1 - FLOOR_TOL ? "shrunk" : "whole");
/** A name the browser ellipsises while FIT has room left to shrink it (above the floor): the line is cut for a fraction of a pixel. */
const cutAboveFloor = (label: string, n: LookProbe["name"]): string[] =>
  isCut(n) && n.fit > FIT.FIT_FLOOR + FLOOR_TOL ? [`${label}: ellipsised at FIT ${n.fit.toFixed(3)}, above the ${FIT.FIT_FLOOR} floor — text ${n.content.toFixed(2)}px in a ${n.box.toFixed(2)}px box`] : [];
const STATE_ORDER: readonly NameState[] = ["whole", "shrunk", "ellipsised"];
/** Names of growing length: the same sponsor, each a longer name (the gallery's own two stress names among them). The
 *  62-character name sits between KESTREL (33 characters) and the 80-character witness so that TWO names reach the cap on
 *  any platform's fonts: on CI's Linux fonts KESTREL stops short of 1008 (run 46640994563). */
const GROWING_NAMES = () => [
  "Acme", "Harbourside Supplies", "Harbourside Building Supplies", "Kestrel Tyres & Auto Services", SP.KESTREL,
  "Harbourside Building Supplies and Timber Company of Winchester", SP.WITNESS_NAME,
];

test("T6b-13 R23 — the gold banner grows with its name up to 1008 and no further, the name then shrinks (FIT, to 75 %), and only then is it ellipsised; the title banner (full width), silver and chip (fixed boxes) the same order", async ({ page }) => {
  await open(page);
  const slots = await sponsorSlotsOf();
  const cap = slots.banner.width;
  expect(FIT.FIT_FLOOR, "the ruling's floor (R23, Batch 3): 75 %").toBe(0.75);
  const bad: string[] = [];
  const names = GROWING_NAMES();
  expect(names.map((n) => n.length), "premise: the names grow").toEqual([...names.map((n) => n.length)].sort((a, b) => a - b));

  // Gold: sized by its content up to the cap.
  const gold = await growthOf(page, "gold", names, "minor");
  const uncapped = gold.filter((g) => g.width < cap - 1);
  const capped = gold.filter((g) => g.width >= cap - 1);
  expect(uncapped.length, "premise: some names are short enough for the banner to grow with them").toBeGreaterThanOrEqual(2);
  expect(capped.length, "premise: some names are long enough to reach the cap").toBeGreaterThanOrEqual(2);
  for (let i = 1; i < gold.length; i++) {
    if (gold[i]!.width < gold[i - 1]!.width - 0.5) bad.push(`gold: ${gold[i]!.name.length} chars is narrower (${gold[i]!.width.toFixed(1)}) than ${gold[i - 1]!.name.length} chars (${gold[i - 1]!.width.toFixed(1)})`);
  }
  for (let i = 1; i < uncapped.length; i++) {
    if (!(uncapped[i]!.width > uncapped[i - 1]!.width + 1)) bad.push(`gold: the banner did not grow from ${uncapped[i - 1]!.name.length} to ${uncapped[i]!.name.length} chars (${uncapped[i - 1]!.width.toFixed(1)} -> ${uncapped[i]!.width.toFixed(1)})`);
  }
  for (const g of gold) {
    if (g.width > cap + 0.5) bad.push(`gold: ${g.name.length} chars is ${g.width.toFixed(1)}px wide, past the ${cap}px cap`);
  }
  // Grown, not shrunk: a name that fits the cap is drawn at full size (the box grew instead of the font shrinking).
  for (const g of uncapped) {
    if (g.probe.name.fit < 1 - FLOOR_TOL) bad.push(`gold: ${g.name.length} chars shrank (--cx-fit ${g.probe.name.fit.toFixed(3)}) at ${g.width.toFixed(1)}px, below the ${cap}px cap — the banner should have grown first`);
    if (isCut(g.probe.name)) bad.push(`gold: ${g.name.length} chars is cut at ${g.width.toFixed(1)}px, below the cap`);
  }
  // At the cap the font shrinks (never past the floor), and only the 80-character name is cut.
  const stress = gold.find((g) => g.name === SP.KESTREL)!;
  report("T6b-13", `gold stress name: slot ${stress.width.toFixed(1)}px, fit ${stress.probe.name.fit.toFixed(3)}`);
  if (!(stress.width >= cap - 1)) bad.push(`gold: the stress name did not reach the cap (${stress.width.toFixed(1)})`);
  if (!(stress.probe.name.fit < 1 - FLOOR_TOL && stress.probe.name.fit >= FIT.FIT_FLOOR - FLOOR_TOL)) bad.push(`gold: the stress name's FIT ${stress.probe.name.fit.toFixed(3)} is not in [floor, 1)`);
  if (isCut(stress.probe.name)) bad.push(`gold: the stress name is ellipsised at FIT ${stress.probe.name.fit.toFixed(3)}, above the floor`);
  if (stateOf(stress.probe.name) !== "shrunk") bad.push(`gold: the stress name should be shrunk, not ${stateOf(stress.probe.name)}`);

  // Every look: whole, then shrunk, then ellipsised — in that order as the name grows; the 80-character name is cut at the floor.
  const lookStates = new Map<Tier, NameState[]>();
  lookStates.set("gold", gold.map((g) => stateOf(g.probe.name)));
  for (const g of gold) bad.push(...cutAboveFloor(`gold · ${g.name.length} chars`, g.probe.name));
  for (const [look, size] of [["title", "major"], ["silver", "minor"], ["partner", "minor"]] as const) {
    const g = await growthOf(page, look, names, size);
    lookStates.set(look, g.map((x) => stateOf(x.probe.name)));
    const witness = g[g.length - 1]!.probe.name;
    if (look === "title" && g.some((x) => Math.abs(x.width - TITLE_BANNER.width) > 0.5)) bad.push(`title: the banner is not the full width: ${g.map((x) => x.width.toFixed(1)).join(", ")}`);
    if (look !== "title" && g.some((x) => Math.abs(x.width - (look === "silver" ? slots.lower_third.width : slots.chip.width)) > 0.5)) bad.push(`${look}: not a fixed box: ${g.map((x) => x.width.toFixed(1)).join(", ")}`);
    for (const x of g) bad.push(...breaches(`${look} · ${x.name.length} chars`, [x.probe.name]), ...cutAboveFloor(`${look} · ${x.name.length} chars`, x.probe.name));
    if (Math.abs(witness.fit - FIT.FIT_FLOOR) > FLOOR_TOL) bad.push(`${look}: the 80-character name is at FIT ${witness.fit.toFixed(3)}, not the floor`);
  }
  let ellipsised = 0;
  let orders = 0;
  for (const [look, states] of lookStates) {
    const ranks = states.map((s) => STATE_ORDER.indexOf(s));
    if (ranks.some((r, i) => i > 0 && r < ranks[i - 1]!)) bad.push(`${look}: a longer name was drawn less cut than a shorter one: ${states.join(" > ")}`);
    if (states[states.length - 1] !== "ellipsised") bad.push(`${look}: the 80-character name is ${states[states.length - 1]}, not ellipsised`);
    else ellipsised++;
    if (states[0] !== "whole") bad.push(`${look}: the 4-character name is ${states[0]}, not whole`);
    orders++;
  }
  // The cut is an ellipsis on a single line (what `.cx-fit` declares), read off the DOM of the witness, not assumed.
  await draw(page, { ...sponsorFrame(SP.fullCard("gold", { name: SP.WITNESS_NAME }), "minor", "en"), reducedMotion: true }, "en", { fresh: true });
  const w = await readLook(page);
  if (w.name.textOverflow !== "ellipsis" || w.name.overflowX !== "hidden" || w.name.whiteSpace !== "nowrap") bad.push(`the witness is cut by ${w.name.textOverflow} / ${w.name.overflowX} / ${w.name.whiteSpace}, not an ellipsis on one line`);
  report("T6b-13", `${orders} looks ordered whole > shrunk > ellipsised; ${ellipsised} ellipsise the 80-character name; ${bad.length} breach(es)`);
  expect(orders, "anti-vacuity: four looks").toBe(4);
  expect(ellipsised, "anti-vacuity: the 80-character name is cut in every look").toBe(4);
  expect(bad).toEqual([]);
});

// =====================================================================================================================
// T6b-14 — T6b review nit: "a red remnant on the out panel". The wicket band waits for the stumps' effect (the first beat's);
// the `.bis` beat plays no effect, so the band must not wait on it. Read off the DOM: every animation is seeked, 25 ms at a time,
// and the band's painted width is read — the first instant it has any is when the red starts to show.
test("T6b-14 wicket band — the second beat's band wipes in at once under its word and out panel; the first beat's still waits for the stumps' effect", async ({ page }) => {
  await open(page);
  const { l } = firstInnings();
  const wicket = l.ball({ out: true });
  const base = frameOf(l);
  const moments = quiet(() => F.momentsAt(base, wicket));
  expect(moments.map((m) => m.kind), "premise: a wicket airs as two beats").toEqual(["wicket", "wicket.bis"]);
  const STEP_MS = 25;
  const read = async (moment: (typeof moments)[number]) => {
    await draw(page, { ...base, onAir: { kind: "moment", moment } as OverlayFrame["onAir"], phase: "hold", reducedMotion: false }, "en", { fresh: true });
    return page.evaluate((step) => {
      const band = document.querySelector<HTMLElement>(".cx-ev-band")!;
      const word = document.querySelector<HTMLElement>(".cx-ev-word")!;
      const out = document.querySelector<HTMLElement>(".cx-out")!;
      let firstShown: number | null = null;
      let fullAt: number | null = null;
      let wordAtZero = -1;
      let outAtZero = -1;
      const stageW = document.getElementById("stage")!.getBoundingClientRect().width;
      for (let t = 0; t <= 1500; t += step) {
        for (const a of document.getAnimations()) {
          a.pause();
          a.currentTime = t;
        }
        const w = band.getBoundingClientRect().width;
        if (t === 0) {
          wordAtZero = Number.parseFloat(getComputedStyle(word).opacity);
          outAtZero = Number.parseFloat(getComputedStyle(out).opacity);
        }
        if (firstShown === null && w > 0.5) firstShown = t;
        if (fullAt === null && Math.abs(w - stageW) < 0.5) fullAt = t;
      }
      return { firstShown, fullAt, wordAtZero, outAtZero, stageW };
    }, STEP_MS);
  };
  const beat1 = await read(moments[0]!);
  const beat2 = await read(moments[1]!);
  report("T6b-14", `beat 1: band first shown at ${beat1.firstShown} ms, full at ${beat1.fullAt} ms (word ${beat1.wordAtZero} at 0); beat 2: first shown ${beat2.firstShown} ms, full ${beat2.fullAt} ms (word ${beat2.wordAtZero}, out panel ${beat2.outAtZero} at 0)`);
  // Premises, so a zero is a failure: both bands were measured, over a stage of the canvas's width.
  expect(beat1.stageW, "premise: the stage is the canvas").toBe(1920);
  expect(beat1.firstShown, "premise: beat 1's band shows within the window").not.toBeNull();
  expect(beat1.fullAt, "premise: beat 1's band fills the stage within the window").not.toBeNull();
  expect(beat2.fullAt, "beat 2's band fills the stage within the window").not.toBeNull();
  // The word and the out panel are up at once on beat 2 (the rule the band now follows) ...
  expect(beat2.wordAtZero, "beat 2: the word is up at once").toBe(1);
  expect(beat2.outAtZero, "beat 2: the out panel is up at once").toBe(1);
  // ... so its band must be showing within the first step, not after the 450 ms the first beat waits for the effect.
  expect(beat2.firstShown!, "beat 2: the band starts to wipe in at once, under the word").toBeLessThanOrEqual(STEP_MS);
  // The pair: the first beat's band does still wait (else the check above reads a band that never waited).
  expect(beat1.firstShown!, "beat 1: the band waits for the stumps' effect").toBeGreaterThanOrEqual(400);
  expect(beat2.fullAt!, "beat 2: the band is whole well before the first beat's").toBeLessThan(beat1.fullAt!);
});

// =====================================================================================================================
// T6b-15 — the pre-live Starting soon carousel never paints an EMPTY PLATE (phone tester, stg 2026-12-01 ~22:30Z, host=phone:
// "a dark, empty rounded bar in the lower left, about a quarter of the frame wide, no text and no monogram", on three logo-less
// partner sponsors, when the carousel should show each sponsor's initial and name).
//
// The carousel's card is the CORE's (`SponsorCardView`, style `banner`) in the banner slot this design declares, restyled by
// `cricket.css`. The core folds it in from under the slot's left edge (`ovl-sponsor-in`, translateX(-100%) -> 0), so its RIGHT
// end leads, and the restyled card keeps its initial and name at its LEFT: every instant of that fold before the card's left
// end arrived painted a dark, rounded bar with nothing on it. A unit test has no layout and no clock, so this row holds the
// fold-in at each of its instants (`Animation.pause` + `currentTime`) and reads the painted boxes.
//
// THE CONTRACT, read off the DOM and never typed: at every instant at which the card's plate paints (its visible share of its
// own box, times its opacity, reaches PAINTED), the sponsor's initial or its name is at least half inside the slot. The slot is
// the clip; the fold-in's own length is the animation's (`getComputedTiming().endTime`).
const PAINTED = 0.05;
const SHOWN = 0.5;
const FOLD_SAMPLES = 24;
const LONG_SPONSOR = "The Harbourside Fish & Chip Company Limited";

/** The core's sponsor slot, card, logo, monogram, text, name and link rules and its fold keyframes, verbatim out of
 *  `app/globals.css`, with the three root tokens they read — what the harness page lacks. Refuses by name if the file stops
 *  declaring them, so a refactor cannot leave the row running against an unstyled card. */
function coreCarouselCss(): string {
  const css = readFileSync(join(WEB_ROOT, "src/app/globals.css"), "utf8");
  const from = css.indexOf("\n.ovl-sponsor-slot {");
  const out = css.indexOf("\n.ovl-sponsor-card--out {");
  const media = out < 0 ? -1 : css.indexOf("@media (prefers-reduced-motion: reduce) {", out);
  const end = media < 0 ? -1 : css.indexOf("\n}\n", media);
  if (from < 0 || out < 0 || media < 0 || end < 0) throw new Error("harness: globals.css no longer declares the core's sponsor slot, card and fold rules in the order this row reads them");
  const rules = css.slice(from + 1, end + 2);
  for (const sel of [".ovl-sponsor-slot {", ".ovl-sponsor-card {", ".ovl-sponsor-mono {", ".ovl-sponsor-name {", "@keyframes ovl-sponsor-in", ".ovl-sponsor-card--in {"]) {
    if (!rules.includes(sel)) throw new Error(`harness: globals.css declares no \`${sel}\` rule — the carousel row would run unstyled`);
  }
  const token = (name: string): string => {
    const m = new RegExp(`${name}:\\s*(#[0-9a-fA-F]{3,8})\\s*;`).exec(css);
    if (m === null) throw new Error(`harness: globals.css declares no ${name} colour`);
    return m[1]!;
  };
  // `:root { --sport-board: var(--mk-night); --sport-ink: var(--mk-cream); --sport-led: var(--color-lime-400, #9ae600) }`.
  return `:root { --sport-board: ${token("--mk-night")}; --sport-ink: ${token("--mk-cream")}; --sport-led: #9ae600; }\n${rules}`;
}

interface FoldSample {
  /** The animation clock, ms. */
  at: number;
  /** The plate's visible share of its own box, times its opacity. */
  painted: number;
  /** The larger of the monogram's and the name text's share inside the slot (0 when neither is). */
  shown: number;
}
interface FoldRead {
  animations: number;
  samples: FoldSample[];
  initial: string;
  name: string;
  logos: number;
  endOpacity: number;
  endShown: number;
}

/** Hold the carousel card's entry at `FOLD_SAMPLES + 1` instants across its own length and read the painted boxes at each.
 *  `slideOut` (the CONTROL) cancels the entry and parks the card that share of its width out from under the slot's left edge
 *  instead. */
const readFold = (page: Page, slideOut: number | null): Promise<FoldRead> =>
  page.evaluate(
    ({ steps, slideOut }) => {
      const card = document.querySelector<HTMLElement>('[data-testid="ovl-sponsor-card"]')!;
      const slot = card.closest<HTMLElement>('[data-testid="ovl-sponsor-slot"]')!;
      const mono = card.querySelector<HTMLElement>(".ovl-sponsor-mono");
      const name = card.querySelector<HTMLElement>(".ovl-sponsor-name")!;
      const overlap = (a: DOMRect, b: DOMRect): number => Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left)) * Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));
      const share = (r: DOMRect): number => (r.width * r.height === 0 ? 0 : overlap(r, slot.getBoundingClientRect()) / (r.width * r.height));
      // The name's TEXT, not its (flex-stretched) box: the glyphs are what a viewer reads.
      const nameText = (): DOMRect => {
        const range = document.createRange();
        range.selectNodeContents(name);
        return range.getBoundingClientRect();
      };
      const read = (at: number): FoldSample => {
        const r = card.getBoundingClientRect();
        const own = card.offsetWidth * card.offsetHeight;
        const opacity = Number.parseFloat(getComputedStyle(card).opacity);
        return {
          at,
          painted: own === 0 ? 0 : (overlap(r, slot.getBoundingClientRect()) / own) * opacity,
          shown: Math.max(mono === null ? 0 : share(mono.getBoundingClientRect()), share(nameText())),
        };
      };
      const anims = card.getAnimations();
      const samples: FoldSample[] = [];
      if (slideOut !== null) {
        for (const a of anims) a.cancel();
        card.style.transform = `translateX(-${slideOut * 100}%)`;
        samples.push(read(0));
      } else if (anims.length === 0) {
        samples.push(read(0));
      } else {
        const end = Math.max(...anims.map((a) => Number(a.effect!.getComputedTiming().endTime)));
        for (const a of anims) a.pause();
        for (let i = 0; i <= steps; i++) {
          const t = (end * i) / steps;
          for (const a of anims) a.currentTime = t;
          samples.push(read(t));
        }
      }
      const last = samples.at(-1)!;
      return {
        animations: anims.length,
        samples,
        initial: mono?.textContent?.trim() ?? "",
        name: name.textContent?.trim() ?? "",
        logos: card.querySelectorAll("img").length,
        endOpacity: Number.parseFloat(getComputedStyle(card).opacity),
        endShown: last.shown,
      };
    },
    { steps: FOLD_SAMPLES, slideOut },
  );

/** The instants at which the plate paints with neither the initial nor the name inside the slot: the empty plate. */
const emptyPlates = (r: FoldRead): FoldSample[] => r.samples.filter((s) => s.painted >= PAINTED && s.shown < SHOWN);

test("T6b-15 the Starting soon carousel's card never paints an empty plate: at every held instant of its fold-in, wherever the plate shows the sponsor's initial or name is inside the slot with it — logo-less partner sponsors, a short name and a 43-character one, motion and reduced motion; the control (the card slid out from under the slot) reads as an empty plate", async ({ page }) => {
  await openAtT0(page);
  await page.addStyleTag({ content: coreCarouselCss() });
  const { SC } = await scenesKit();
  const carousel = (await sceneRegions()).find((r) => r.name === "carousel");
  if (carousel === undefined) throw new Error("premise: a scene card region is drawn beside the carousel");
  const frame = quiet(() => SC.startingFrame(T0 + SCHEDULED_IN_MS, {}));
  const cardOf = (name: string) => ({ id: `card-${name.length}`, sponsorId: `sponsor-${name.length}`, name, logoUrl: null, tier: "partner" as const, onStream: true });
  let instants = 0;
  let paintedInstants = 0;
  let rows = 0;
  const bad: string[] = [];
  for (const reduced of [false, true]) {
    await page.emulateMedia({ reducedMotion: reduced ? "reduce" : "no-preference" });
    for (const name of ["Harbourside Print", LONG_SPONSOR]) {
      const label = `${name.length}-char name, ${reduced ? "reduced motion" : "motion"}`;
      await draw(page, frame, "en", { fresh: true, region: carousel.box, carousel: cardOf(name) });
      const r = await readFold(page, null);
      rows++;
      instants += r.samples.length;
      paintedInstants += r.samples.filter((s) => s.painted >= PAINTED).length;
      // Premises: the card is the logo-less one (its initial and its name are what stands in), and the entry is what was held.
      expect(r.logos, `${label}: the sponsor has no logo, so no image`).toBe(0);
      expect(r.initial, `${label}: the monogram is the name's first letter`).toBe(name.charAt(0).toUpperCase());
      expect(r.name, `${label}: the card prints the sponsor's name`).toBe(name);
      if (reduced) expect(r.animations, `${label}: reduced motion draws the card at once`).toBe(0);
      else expect(r.animations, `${label}: the card has an entry to hold`).toBeGreaterThan(0);
      bad.push(...emptyPlates(r).map((s) => `${label}: at ${s.at.toFixed(0)} ms the plate paints ${(s.painted * 100).toFixed(0)}% and the initial/name are ${(s.shown * 100).toFixed(0)}% in the slot`));
      // The settled card: whole, opaque, its content in the slot.
      expect(r.endOpacity, `${label}: the settled card is opaque`).toBe(1);
      expect(r.endShown, `${label}: the settled card shows its initial and name`).toBeGreaterThanOrEqual(SHOWN);
    }
  }
  report("T6b-15", `${rows} rows, ${instants} held instants, ${paintedInstants} with the plate painted, ${bad.length} empty plates`);
  // Anti-vacuity: the rows held a fold-in and saw the plate paint; a row that never painted proves nothing.
  expect(rows).toBe(4);
  expect(paintedInstants, "anti-vacuity: the plate painted at some held instants").toBeGreaterThan(rows);
  expect(bad, "instants at which the plate painted with neither the initial nor the name in the slot").toEqual([]);

  // The control: the same reader on the card slid out from under the slot's left edge — the core's fold-in, caught at the
  // place the phone tester caught it — must read as an empty plate. A reader that cannot fail proves nothing above.
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await draw(page, frame, "en", { fresh: true, region: carousel.box, carousel: cardOf("Harbourside Print") });
  const slid = await readFold(page, 0.6);
  report("T6b-15", `control: the card 60% out from under the slot paints ${(slid.samples[0]!.painted * 100).toFixed(0)}% with the initial/name ${(slid.samples[0]!.shown * 100).toFixed(0)}% in the slot`);
  expect(emptyPlates(slid), "control: a card slid out from under the slot's left edge is an empty plate to this reader").toHaveLength(1);
});
