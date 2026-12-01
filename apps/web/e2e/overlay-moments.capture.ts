// The moment slab's visual gate (stream overlay W2 Task 5).
//
// A CAPTURE HARNESS, not a spec: `.capture.ts` falls outside every other
// project's `testMatch`, and the `GALLERY_DIR` guard below makes it a no-op
// without one. Run it deliberately:
//
//   GALLERY_DIR=/tmp/slab PLAYWRIGHT_BASE=http://localhost:PORT E2E_PROD_TARGET=1 \
//     pnpm exec playwright test --project=gallery e2e/overlay-moments.capture.ts
//
// WHY IT IS COMMITTED. W1's overlay contact sheet was produced ad hoc and left
// no way to reproduce it, so W2 re-derived the whole rig. This file is the
// answer to that: the scenes are named, the ledger that produces each one is
// written down, and the next wave re-shoots rather than re-invents.
//
// THE GATE HAS ITS OWN VACUOUS MODE (AGENTS.md class 10): a harness that errors
// before the first screenshot, or that captures the same picture twice, will
// collect a sign-off on nothing. So every scene asserts the DOM state it is
// photographing in the same step, and the final check asserts the files exist,
// are non-empty, and DIFFER from one another byte-for-byte.
//
// Per-sport overlay T1: every sport draws ONE design (the corner bug, for now), and the overlay page reads no
// `?style=`/`?template=`, so every scene below opens the plain URL. The bar's scenes are shot on the bug, and the bar's
// own name-ladder scene went with the bar.
//
// T6b step 5: cricket is the exception — it draws its OWN design (`designs/cricket/`), so its two scenes below read
// `cricket-moment` (its stage, one per moment, carrying `data-kind` and `data-moment`) and not the bug's
// `overlay-moment` slab, and are named `cricket-design-*`. The other sports' scenes are unchanged.
import { test, expect, type Page } from "@playwright/test";
import { mkdirSync, readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { createHash } from "node:crypto";
import {
  seedCricketOverlayFixture,
  seedFootballOverlayFixture,
  seedHockeyGoalOverlayFixture,
  seedOverlayFixture,
  sendEvent,
} from "./overlay-kit";
import { OVERLAY_MOMENT_FOLD_MS, OVERLAY_MOMENT_HOLD_MS } from "../src/components/overlay/moment-timing";

const DIR = process.env.GALLERY_DIR ?? "";
test.skip(!DIR, "set GALLERY_DIR to capture");
test.describe.configure({ mode: "serial" });

const shots: string[] = [];

/** Waits for the slab to be SETTLED, never merely present.
 *
 *  `data-phase="hold"` flips when the state machine says so — which is when the
 *  CSS transition STARTS, not when it ends. Every screenshot taken on the
 *  attribute alone was a motion frame, and a slab halfway out from behind the
 *  scorebug photographs exactly like one whose text overflows. That cost an
 *  hour and a wrong bug report. */
async function settled(page: Page): Promise<void> {
  const slab = page.locator('[data-testid="overlay-moment"]');
  await expect(slab).toHaveAttribute("data-phase", "hold", { timeout: 40_000 });
  await page.waitForFunction(
    () => {
      const el = document.querySelector('[data-testid="overlay-moment"]');
      if (!el) return false;
      const t = getComputedStyle(el).transform;
      return t === "none" || t === "matrix(1, 0, 0, 1, 0, 0)";
    },
    undefined,
    { timeout: OVERLAY_MOMENT_FOLD_MS + 10_000 },
  );
}

/** Cricket's moment settled for a photograph (T6b step 5). Its design's moment is a CSS timeline (`cx-slam*`, `cx-outIn`:
 *  the word slams in, the out panel slides in, the effect plays), started when the stage mounts and running past the
 *  slab's 2 s hold — so "the hold class is on" is not "the word is at rest", and waiting on the clock races the fold
 *  out. Instead the page's own animations are READ and SEEKED: the word's and the out panel's last keyframe before
 *  their rest (`getKeyframes`, never a typed number), plus a margin, with every animation of the moment paused there —
 *  one deterministic frame, taken from the hold. Returns the seek time so the scene can assert it was a real one. */
async function settledCricket(page: Page): Promise<number> {
  const moment = page.locator('[data-testid="cricket-moment"]');
  await expect(moment, "the moment is on air, in its hold").toHaveClass(/\bcx-phase-hold\b/, { timeout: 40_000 });
  const seekedTo = await page.evaluate((margin) => {
    const stage = document.querySelector('[data-testid="cricket-moment"]');
    if (stage === null) return -1;
    const rests: number[] = [];
    for (const el of stage.querySelectorAll('[data-testid="cricket-moment-word"], .cx-out')) {
      for (const a of el.getAnimations()) {
        const t = a.effect?.getComputedTiming().duration;
        const frames = (a.effect as KeyframeEffect | null)?.getKeyframes() ?? [];
        // The offset of the keyframe BEFORE the last: from there to the end the element holds still.
        const before = frames.length >= 2 ? frames[frames.length - 2]!.offset : null;
        if (typeof t === "number" && before !== null && before !== undefined) rests.push(before * t);
      }
    }
    if (rests.length === 0) return -2;
    const at = Math.max(...rests) + margin;
    for (const a of stage.getAnimations({ subtree: true })) {
      a.pause();
      a.currentTime = at;
    }
    return at;
  }, 50);
  expect(seekedTo, "the word's and out panel's animations were read and seeked").toBeGreaterThan(0);
  // Taken from the hold: its fold in (250 ms) plus its hold (2000 ms) is all the seek may stand for.
  expect(seekedTo, "the seek stays inside the slab's showing").toBeLessThan(OVERLAY_MOMENT_FOLD_MS + OVERLAY_MOMENT_HOLD_MS);
  return seekedTo;
}

async function shoot(page: Page, name: string): Promise<void> {
  mkdirSync(DIR, { recursive: true });
  const path = join(DIR, `${name}.png`);
  await page.screenshot({ path });
  shots.push(path);
}

test("cricket — six and out, on cricket's own design", async ({ page, browser }) => {
  test.setTimeout(300_000);
  const rig = await seedCricketOverlayFixture(page);
  const ctx = await browser.newContext({
    storageState: { cookies: [], origins: [] },
    viewport: { width: 1920, height: 1080 },
  });
  const view = await ctx.newPage();
  await view.goto(`/overlay/fixtures/${rig.fixtureId}`);
  // Cricket draws its own design, not the bug's slab (T6b step 5): the stage is `cricket-moment`.
  await expect(view.getByTestId("cricket-design"), "cricket's own design is drawn").toHaveCount(1);
  const moment = view.locator('[data-testid="cricket-moment"]');
  await expect(moment, "nothing replays on mount").toHaveCount(0);
  await expect(view.locator('[data-testid="overlay-moment"]'), "and the bug's slab is never drawn for cricket").toHaveCount(0);

  const ball = (ballInOver: number, extra: Record<string, unknown>) =>
    sendEvent(page.request, rig.fixtureId, "cricket.ball", {
      over: 0,
      ballInOver,
      striker: rig.offenderIds[1],
      nonStriker: rig.offenderIds[0],
      bowler: rig.offenderIds[2],
      ...extra,
    });

  await ball(4, { runs: { bat: 6 }, boundary: 6 });
  const sixAt = await settledCricket(view);
  await expect(moment).toHaveAttribute("data-kind", "six");
  await expect(view.getByTestId("cricket-moment-word"), "the SIX's word is on the stage").toHaveText(/\S/);
  await shoot(view, "cricket-design-six");
  await expect(moment, "photographed from the hold, not after it").toHaveClass(/\bcx-phase-hold\b/);
  await expect(moment).toHaveCount(0, { timeout: 40_000 });

  await ball(5, {
    runs: { bat: 0 },
    wicket: { kind: "caught", out: rig.offenderIds[1], fielder: rig.offenderIds[2], bowlerCredited: true },
  });
  const outAt = await settledCricket(view);
  await expect(moment).toHaveAttribute("data-kind", "wicket");
  // The out panel in ONE frame with the strip: the dismissed batter, his figures "N (M)", how he went and the OUT tag —
  // the surfaces a reviewer actually needs to judge together.
  await expect(view.getByTestId("cricket-out-batter")).toHaveText(/\S/);
  await expect(view.getByTestId("cricket-out-figures")).toHaveText(/^\d+ \(\d+\)$/);
  await expect(view.getByTestId("cricket-out-how")).toHaveText(/\S/);
  await expect(view.getByTestId("cricket-out-tag")).toHaveText(/\S/);
  await shoot(view, "cricket-design-out");
  await expect(moment, "photographed from the hold, not after it").toHaveClass(/\bcx-phase-hold\b/);
  console.log(`cricket moments settled at ${sixAt} ms (six) and ${outAt} ms (out)`);
  await ctx.close();
});

test("hockey — goal and red card, on the bug", async ({ page, browser }) => {
  test.setTimeout(300_000);
  const rig = await seedOverlayFixture(page);
  const ctx = await browser.newContext({
    storageState: { cookies: [], origins: [] },
    viewport: { width: 1920, height: 1080 },
  });
  const view = await ctx.newPage();
  await view.goto(`/overlay/fixtures/${rig.fixtureId}`);
  const slab = view.locator('[data-testid="overlay-moment"]');

  await sendEvent(page.request, rig.fixtureId, "hockey.goal", { by: rig.homeEntrantId, kind: "fg" });
  await settled(view);
  await expect(slab).toHaveAttribute("data-tone", "led");
  await shoot(view, "hockey-bug-goal");
  await expect(slab).toHaveCount(0, { timeout: 40_000 });

  await sendEvent(page.request, rig.fixtureId, "hockey.suspension.start", {
    by: rig.awayEntrantId,
    class: "red",
  });
  await settled(view);
  await expect(slab).toHaveAttribute("data-tone", "dismissal");
  await shoot(view, "hockey-bug-red");
  await ctx.close();
});

test("football — a penalty goal names its taker AND says penalty", async ({
  page,
  browser,
}) => {
  test.setTimeout(300_000);
  // Owner ruling 28 (2026-09-11). Football reaches this slab through
  // `penalty: true`; ruling 31 the same day gave the period sports parity
  // through `kind`, so the hockey scene below is this one's twin and the two
  // must be judged together.
  const rig = await seedFootballOverlayFixture(page);
  const taker = rig.offenderIds[0];
  const ctx = await browser.newContext({
    storageState: { cookies: [], origins: [] },
    viewport: { width: 1920, height: 1080 },
  });
  const view = await ctx.newPage();
  await view.goto(`/overlay/fixtures/${rig.fixtureId}`);
  const slab = view.locator('[data-testid="overlay-moment"]');

  await sendEvent(page.request, rig.fixtureId, "football.goal", {
    by: rig.homeEntrantId,
    scorer: taker,
    penalty: true,
  });
  await settled(view);
  await expect(slab).toHaveAttribute("data-kind", "goal");
  await expect(slab).toHaveAttribute("data-tone", "led");

  // BOTH halves, asserted as a shape rather than as a literal. The defect this
  // scene exists for put the bare word on the line ALONE, which still "mentions
  // a penalty" — so the assertion has to see a name in front of it. The name
  // itself is whatever the public-site consent resolver returns (initialled, as
  // every other name on air is), so it is never hard-coded here.
  const line = view.locator('[data-testid="overlay-moment-line"]');
  await expect(line).toHaveText(/\S.*·\s*Penalty$/);

  await shoot(view, "football-bug-penalty");
  await ctx.close();
});

test("hockey — a penalty stroke names its taker AND says stroke", async ({
  page,
  browser,
}) => {
  test.setTimeout(300_000);
  // Ruling 31 (2026-09-11), the period sports' parity with ruling 28. Before
  // it, `PeriodGoal` had no `penalty` field and nothing read `kind`, so the one
  // goal in field hockey that most deserves a name reached air as a bare name
  // and was indistinguishable from one scored in open play.
  const rig = await seedHockeyGoalOverlayFixture(page);
  const taker = rig.offenderIds[0];
  const ctx = await browser.newContext({
    storageState: { cookies: [], origins: [] },
    viewport: { width: 1920, height: 1080 },
  });
  const view = await ctx.newPage();
  await view.goto(`/overlay/fixtures/${rig.fixtureId}`);
  const slab = view.locator('[data-testid="overlay-moment"]');
  const line = view.locator('[data-testid="overlay-moment-line"]');

  // OPEN PLAY FIRST, and photographed: without it "the line says stroke" would
  // be satisfied by a build that put a set piece on every goal.
  await sendEvent(page.request, rig.fixtureId, "hockey.goal", {
    by: rig.homeEntrantId,
    person: taker,
    kind: "fg", // W2d T18: a hockey goal carries its type; a field goal adds nothing to the line
  });
  await settled(view);
  await expect(slab).toHaveAttribute("data-kind", "goal");
  await expect(line, "an open-play goal must carry the name ALONE").not.toHaveText(/·/);
  await shoot(view, "hockey-bug-goal-openplay");
  await expect(slab).toHaveCount(0, { timeout: 40_000 });

  await sendEvent(page.request, rig.fixtureId, "hockey.goal", {
    by: rig.homeEntrantId,
    person: taker,
    kind: "stroke",
  });
  await settled(view);
  await expect(slab).toHaveAttribute("data-tone", "led");
  // Both halves, as a shape. The name is whatever the consent resolver returns
  // and is never hard-coded; the suffix is the English dictionary's own words
  // for `overlay.moment.goalKind.stroke`.
  await expect(line).toHaveText(/\S.*·\s*Penalty stroke$/);
  await shoot(view, "hockey-bug-penalty-stroke");
  await ctx.close();
});

// "§1's ladder" (W2-F45) was a scene here: the bar's `.ovl-team-name` stepping a too-long name down to its code. The
// bar is gone (per-sport overlay T1); the bug draws the code, and `overlay-gallery.spec.ts` check 4d measures its fit.

test("reduced motion — the slab still appears, it just does not slide", async ({ page, browser }) => {
  test.setTimeout(300_000);
  const rig = await seedOverlayFixture(page);
  const ctx = await browser.newContext({
    storageState: { cookies: [], origins: [] },
    viewport: { width: 1920, height: 1080 },
    reducedMotion: "reduce",
  });
  const view = await ctx.newPage();
  await view.goto(`/overlay/fixtures/${rig.fixtureId}`);
  await sendEvent(page.request, rig.fixtureId, "hockey.goal", { by: rig.homeEntrantId, kind: "fg" });
  await settled(view);
  await shoot(view, "hockey-bug-goal-reduced");
  await ctx.close();
});

test.afterAll(() => {
  if (!DIR) return;
  // The gate's own vacuous modes, both closed here: no file, an empty file, or
  // several identical pictures.
  // Eight scenes since the bar's name-ladder scene went (per-sport overlay T1): every one of them, or the gate fails.
  expect(shots.length, "no scene captured — the harness errored before shooting").toBeGreaterThanOrEqual(8);
  const digests = new Map<string, string>();
  for (const path of shots) {
    expect(existsSync(path), `${path} was never written`).toBe(true);
    const bytes = readFileSync(path);
    expect(bytes.byteLength, `${path} is empty`).toBeGreaterThan(1_000);
    digests.set(path, createHash("sha256").update(bytes).digest("hex"));
  }
  expect(
    new Set(digests.values()).size,
    `identical captures: ${[...digests].map(([p, d]) => `${p}=${d.slice(0, 8)}`).join(" ")}`,
  ).toBe(shots.length);
});
