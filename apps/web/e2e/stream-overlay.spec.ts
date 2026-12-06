// The stream overlay route, in a real browser (stream overlay W1, Task 8).
//
// T1'S HANDED-FORWARD OBLIGATION (the 1-px `--sport-ink` hairline on the legacy bug's live dot and card chips, which closed two
// WCAG 1.4.11 findings) belonged to the LEGACY bug's header and footer. Hockey, ice hockey and football draw the clock-and-goal design
// since groups 1-2 G4b, which has neither a live dot nor a card-chip footer, so that obligation has NO analogue on this file's hockey
// rig: the first describe below proves what the new design owes instead (the sport's ink reaching the canvas; one colour-coded timer
// pill per suspension). `apps/web` vitest is `environment: "node"`: no unit test in this repo can see a rendered border, so the
// pill's painted colour is asserted here, in a browser, against the property the design itself declares.
//
// SERIAL, on purpose. The rig switches the overlay OFF by an org-wide override
// and back on halfway through its own life (the 404 is proved on the SAME
// fixture before the override comes off — since V426 every plan grants
// `streaming.overlay`, so an override is the only negative left), so the tests
// are ordered rather than independent. AGENTS.md class 21 applies
// to reading a red run from this file: the first failure aborts the rest, so a
// red COUNT here is a floor, never a total — re-run after each fix until a
// full pass completes.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { test, expect, type Browser, type Locator, type Page } from "@playwright/test";
import { builtinModules } from "@seazn/engine/sports";
import {
  apiJson,
  expectNoHorizontalScroll,
  invalidateOrgEntitlements,
  setBoolEntitlementOverrideSql,
  withDb,
} from "./helpers";
import {
  OVERLAY_MOMENT_FOLD_MS,
  OVERLAY_MOMENT_HOLD_MS,
  OVERLAY_TOSS_HOLD_MS,
} from "../src/components/overlay/moment-timing";
import { BREAK_CARD_HOLD_MS } from "../src/lib/overlay-break-card";
import { END_OF_OVER_HOLD_MS } from "../src/lib/overlay-end-of-over";
import { SPONSOR_COOLDOWN_MS, SPONSOR_HOLD_MS_BY_SIZE, SPONSOR_STYLE_BY_TIER } from "../src/lib/sponsor-plan";
import { SPONSOR_TIER_WEIGHTS } from "../src/lib/sponsor-tiers";
import { sponsorShortLinkText } from "../src/lib/sponsor-clicks";
import { OVERLAY_REALTIME_PURPOSE, realtimeTokenPath } from "../src/components/public-site/live-score-data";
import { OVERLAY_KEY_PARAM } from "../src/lib/realtime-purpose";
import { OVERLAY_BRIDGE_BUILD, realtimeJoined, watchFixtureRealtime } from "./realtime-propagation-kit";
import { endPairedSession, pairedPhoneSession, phoneOverlayPath } from "./helpers/overlay-seam-kit";
import {
  HOCKEY_CARD_TONES,
  PUSH_STEP_MS,
  STREAM_URL,
  clearStreamingOverride,
  denyOverlay,
  grantRigPackCredits,
  seedCricketOverlayFixture,
  seedCricketOverlayFreshOver,
  seedOverlayFixture,
  seedUndoOverlayFixture,
  sendEvent,
  setRigPlan,
  signInAs,
  type OverlayRig,
} from "./overlay-kit";

test.describe.configure({ mode: "serial" });

/** OBS, and every other viewer of this route, is anonymous. The project's
 *  `use.storageState` is the shared Pro org's session and a bare
 *  `browser.newContext()` INHERITS it, so every context here names its state. */
async function anonPage(browser: Browser): Promise<Page> {
  const context = await browser.newContext({ storageState: { cookies: [], origins: [] } });
  return context.newPage();
}

/** Resolve `--sport-ink` the way the browser does, through the cascade, at the
 *  position the element under test actually sits in. Never a hex literal: the
 *  sheet's palette is per-sport (`sport-theme.ts`'s `SPORT_PALETTES`), so a
 *  hard-coded value would pass for hockey and rot for the other ten sports the
 *  same CSS rule serves. */
async function resolveInk(page: Page, within: string): Promise<string> {
  return page.evaluate((sel) => {
    const host = document.querySelector<HTMLElement>(sel);
    if (!host) throw new Error(`resolveInk: ${sel} is not in the DOM`);
    const probe = document.createElement("span");
    probe.style.color = "var(--sport-ink)";
    probe.style.position = "absolute";
    probe.style.visibility = "hidden";
    host.appendChild(probe);
    const value = getComputedStyle(probe).color;
    probe.remove();
    return value;
  }, within);
}

/** The fixture's organiser page — where the stream panel lives (spec 2026-09-30 §2). The overlay rig carries no
 *  fixture NUMBER, so it is read over the API, from the same row the page resolves. */
async function openFixture(page: Page, r: OverlayRig): Promise<void> {
  const fx = await apiJson<{ fixture_no: number | null }>(page.request, `/api/v1/fixtures/${r.fixtureId}`);
  expect(fx.data?.fixture_no ?? 0, "the rig's fixture has a run-sheet number").toBeGreaterThan(0);
  await page.goto(`/o/${r.orgSlug}/c/${r.compSlug}/d/${r.divSlug}/f/${fx.data!.fixture_no}`);
  await expect(
    page.locator('[data-role="console-scoring"], [data-role="console-panel-bar"]').first(),
    "the fixture console rendered",
  ).toBeAttached({ timeout: 30_000 });
}

/** The width's own Stream control — the desktop button at ≥768, the strip icon below. Exactly one is visible. */
const streamControl = (page: Page): Locator =>
  page.locator('[data-role="fixture-stream"]:visible, [data-role="fixture-stream-phone"]:visible');

let rig: OverlayRig;
/** The route's status for this exact fixture while an override switched
 *  `streaming.overlay` OFF. Captured in `beforeAll` rather than asserted there,
 *  so the gate has a named test of its own and its expectation is a real
 *  differential: one fixture, one URL, one variable (the override row). */
let statusWhileDenied = 0;

test.beforeAll(async ({ browser }) => {
  test.setTimeout(180_000);
  // Empty storage on purpose. A bare `browser.newContext()` inherits the
  // project's Pro `storageState`; after `signInAs` the page can show the rig
  // owner while `page.request` still rides the Pro cookie jar — persons POST
  // then 401s (seen 2026-09-13). Same empty shape as `anonPage` below.
  const owner = await browser.newContext({ storageState: { cookies: [], origins: [] } });
  const ownerPage = await owner.newPage();
  try {
    rig = await seedOverlayFixture(ownerPage);
    // A PAUSED clock one minute into the first quarter. The clock-and-goal design (hockey, since groups 1-2 G4b) draws its clock cell
    // and its timer pills only from a clock reading, and the seed starts the match without one; a paused clock reads the same on every
    // render, so the tests below stay deterministic. Written before anything reads the page.
    await sendEvent(ownerPage.request, rig.fixtureId, "hockey.clock", { running: false, at: { period: "Q1", elapsed: 60 } });

    // V426: the rig's plan grants the overlay, so the only 404 left is an
    // override. The seed's own API calls may already have resolved this org's
    // entitlements, so the override drops that cache before the fetch reads it.
    await denyOverlay(rig.orgId);
    await invalidateOrgEntitlements(ownerPage.request, rig.orgId);
    const anon = await anonPage(browser);
    try {
      const res = await anon.goto(`/overlay/fixtures/${rig.fixtureId}`);
      statusWhileDenied = res?.status() ?? 0;
    } finally {
      await anon.context().close();
    }

    // The override comes OFF (not flipped to true): what serves the route from
    // here on is the plan's own V426 row, which is the thing every later test
    // in this file now rides. The 404 above RESOLVED `streaming.overlay` for
    // this org, so the removal has to drop whatever that resolution cached — a
    // no-op where there is no Redis, required against a cached target.
    await clearStreamingOverride(rig.orgId, "streaming.overlay");
    await invalidateOrgEntitlements(ownerPage.request, rig.orgId);
  } finally {
    await owner.close();
  }
});

// ===========================================================================
// THE CLOCK-AND-GOAL BUG ON A SPORT-THEMED CANVAS. The legacy bug's live-dot and card-chip hairlines (T1) have no analogue here —
// this design draws neither — so the equivalent proofs are: the sport's ink reaches the canvas the design is drawn on, and every
// suspension on the ledger is a timer pill painting its own class's colour (the engine's classKey chose the pill's modifier class,
// which sets the property the border reads). The footer's "cap bites" is gone with the footer: the stack lists every suspension
// still running.
// ===========================================================================

test.describe("the clock-and-goal bug (hockey)", () => {
  test("the canvas resolves the SPORT's ink, and the clock cell is on air", async ({ browser }) => {
    const page = await anonPage(browser);
    try {
      await page.setViewportSize({ width: 1920, height: 1080 });
      await page.goto(`/overlay/fixtures/${rig.fixtureId}`);
      await expect(page.locator('[data-testid="ovl-design-clock-goal"]'), "hockey draws the clock-and-goal design").toHaveCount(1);
      // The anti-vacuity guard: `getComputedStyle` of nothing throws, but a spec that only compared inks would pass on a page that
      // drew no clock cell at all. The paused clock the rig carries reads in the cell.
      await expect(page.locator('[data-testid="ovl-clock"]'), "the paused clock reads in the cell").toHaveCount(1, { timeout: 30_000 });
      const ink = await resolveInk(page, '[data-testid="ovl-design-clock-goal"]');
      const rootInk = await resolveInk(page, "body");
      expect(
        ink,
        "the canvas must resolve the SPORT's ink, not the root default — sportThemeStyle did not apply",
      ).not.toBe(rootInk);
    } finally {
      await page.context().close();
    }
  });

  test("every seeded suspension is a timer pill: its own class, its own colour, none capped away", async ({ browser }) => {
    const page = await anonPage(browser);
    try {
      await page.setViewportSize({ width: 1920, height: 1080 });
      await page.goto(`/overlay/fixtures/${rig.fixtureId}`);
      const pills = page.locator('[data-testid="ovl-timer"]');
      // The seed's three cards, all still running at the rig's paused reading: there is no footer cap in this design, so ALL THREE draw.
      await expect(pills, `one pill per seeded suspension (${HOCKEY_CARD_TONES.length})`).toHaveCount(HOCKEY_CARD_TONES.length, { timeout: 30_000 });
      // In ledger order, each carrying the engine's own class key — a renderer that painted the newest card three times, or sorted
      // them, would fail here and satisfy every colour assertion below.
      expect(
        await pills.evaluateAll((els) => els.map((el) => el.getAttribute("data-class"))),
        "the pills carry the ledger's classes, oldest first",
      ).toEqual(HOCKEY_CARD_TONES.map((c) => c.classKey));

      // The colour MAPPING, end to end: the class chose the pill's modifier class, which declares `--cg-tm-c`, and the pill's left
      // border paints it. Read through the cascade (a probe resolving the property), never a hex literal.
      const painted = await pills.evaluateAll((els) =>
        els.map((el) => {
          const probe = document.createElement("span");
          probe.style.color = "var(--cg-tm-c)";
          probe.style.position = "absolute";
          probe.style.visibility = "hidden";
          el.appendChild(probe);
          const declared = getComputedStyle(probe).color;
          probe.remove();
          const cs = getComputedStyle(el);
          return { declared, colour: cs.borderLeftColor, width: cs.borderLeftWidth, style: cs.borderLeftStyle };
        }),
      );
      for (const [i, { classKey }] of HOCKEY_CARD_TONES.entries()) {
        const b = painted[i]!;
        expect(b.style, `${classKey} pill: a solid left border`).toBe("solid");
        expect(b.width, `${classKey} pill: the border has a width`).not.toBe("0px");
        expect(b.colour, `${classKey} pill: the border paints the colour its class declares (${b.declared})`).toBe(b.declared);
      }
      // A tone mapping that collapsed all three classes onto one colour would still draw three bordered pills.
      expect(
        new Set(painted.map((b) => b.colour)).size,
        `every class is its own colour, not one repeated (${painted.map((b) => b.colour).join(", ")})`,
      ).toBe(HOCKEY_CARD_TONES.length);
    } finally {
      await page.context().close();
    }
  });
});

// ===========================================================================
// The route's own behaviour
// ===========================================================================

test.describe("the overlay route", () => {
  test("an override switches overlay off → 404", async ({ browser }) => {
    expect(
      statusWhileDenied,
      "the same fixture, the same URL, an override-false row — the overlay must be indistinguishable from a missing fixture",
    ).toBe(404);
    const page = await anonPage(browser);
    try {
      const res = await page.goto(`/overlay/fixtures/${rig.fixtureId}`);
      expect(res?.status(), "and 200 once the override is gone: the rig's plan grants it on its own (V426)").toBe(200);
      await expect(page.locator('[data-testid="ovl-root"]')).toHaveCount(1);
    } finally {
      await page.context().close();
    }
  });

  test("?lang= picks the broadcast's language, not the org's", async ({ browser }) => {
    // The design's own copy beside the clock reading: the period word (`overlay.period.Q`, quarter 1 — the rig's paused clock is in
    // Q1). Read from the dictionaries, never retyped: a reworded key moves this test with it.
    const periodWord = (locale: string): string => {
      const dict = JSON.parse(readFileSync(fileURLToPath(new URL(`../src/dictionaries/${locale}/public.json`, import.meta.url)), "utf8")) as Record<string, string>;
      const template = dict["overlay.period.Q"];
      if (template === undefined) throw new Error(`premise: ${locale} public.json has no overlay.period.Q`);
      return template.replace("{n}", "1");
    };
    expect(periodWord("fr"), "premise: the two dictionaries word the period differently").not.toBe(periodWord("en"));
    const page = await anonPage(browser);
    try {
      await page.goto(`/overlay/fixtures/${rig.fixtureId}?lang=en`);
      await expect(page.locator('[data-testid="cg-clock-period"]'), "en: the period beside the clock").toHaveText(periodWord("en"), { timeout: 30_000 });
      const english = await page.locator('[data-testid="ovl-root"]').innerText();
      await page.goto(`/overlay/fixtures/${rig.fixtureId}?lang=fr`);
      await expect(page.locator('[data-testid="cg-clock-period"]'), "fr: the period beside the clock").toHaveText(periodWord("fr"), { timeout: 30_000 });
      const french = await page.locator('[data-testid="ovl-root"]').innerText();
      // Both halves, because a page that rendered neither would satisfy either alone.
      expect(english, "en: the English period word").toContain(periodWord("en"));
      expect(french, "fr must not fall back to the English dictionary").not.toContain(periodWord("en"));
    } finally {
      await page.context().close();
    }
  });

  test("the canvas is scaled to the viewport rather than scrolled", async ({ browser }) => {
    const page = await anonPage(browser);
    try {
      // `scrollWidth === clientWidth` is VACUOUS here: `globals.css:66-71` sets
      // `html, body { overflow-x: clip }` app-wide, so a 1920 px canvas in a
      // 320 px window reports no overflow whatever it does. The SCALE is the
      // measurable thing (`overlay-stage.tsx`: `min(vw/1920, vh/1080)`).
      for (const [w, h] of [
        [1920, 1080],
        [1280, 800],
        [768, 1024],
        [320, 568],
      ] as const) {
        await page.setViewportSize({ width: w, height: h });
        await page.goto(`/overlay/fixtures/${rig.fixtureId}`);
        await expect(page.locator('[data-testid="ovl-root"]')).toHaveCount(1);
        const scale = await page.evaluate(() => {
          const el = document.querySelector<HTMLElement>('[data-testid="ovl-root"]');
          const m = new DOMMatrixReadOnly(getComputedStyle(el!).transform);
          return { a: m.a, d: m.d, width: el!.getBoundingClientRect().width };
        });
        const expected = Math.min(w / 1920, h / 1080);
        expect(scale.a, `x scale at ${w}x${h}`).toBeCloseTo(expected, 3);
        expect(scale.d, `y scale at ${w}x${h}`).toBeCloseTo(expected, 3);
        // The transform is not merely declared — it is what the box measures.
        expect(scale.width, `painted canvas width at ${w}x${h}`).toBeCloseTo(1920 * expected, 0);
      }
    } finally {
      await page.context().close();
    }
  });

  test("the segment paints no consent banner and sets no cookies", async ({ browser }) => {
    const context = await browser.newContext({ storageState: { cookies: [], origins: [] } });
    const page = await context.newPage();
    try {
      await page.goto(`/overlay/fixtures/${rig.fixtureId}`);
      await expect(page.locator('[data-testid="ovl-root"]')).toHaveCount(1);
      await expect(
        page.locator('[data-testid="cookie-consent"]'),
        "a consent banner on this route is burned into the club's broadcast",
      ).toHaveCount(0);
      expect(
        await context.cookies(),
        "the overlay segment sets no cookies — the claim cookie-consent.tsx makes about this spec",
      ).toEqual([]);

      // The positive half, in the SAME context: the banner is absent because
      // the segment suppresses it, not because this browser had already
      // dismissed it or because the testid moved.
      await page.goto(`/live/${rig.orgSlug}/${rig.compSlug}/${rig.divSlug}`);
      await expect(
        page.locator('[data-testid="cookie-consent"]'),
        "the same fresh context must still be offered the banner off the overlay segment",
      ).toHaveCount(1);
    } finally {
      await context.close();
    }
  });
});

// ===========================================================================
// THE TIMER STACK FITS THE CANVAS — the browser half of what the legacy footer's clip and locale tests proved (§4: "a corner bug is
// not a log", the footer ellipsed at a non-English locale). The clock-and-goal design has no footer; its stack of timer pills hangs
// under the bug, and what only a browser can say is that every pill lies inside the canvas, below the bug, clips none of its own
// text, and still does at a locale whose words differ. The pills' own words are not retyped: the locale differential reads them off
// the page in both languages.
// ===========================================================================

interface TimerStackProbe {
  canvas: { l: number; t: number; r: number; b: number };
  bugBottom: number;
  pills: { l: number; t: number; r: number; b: number; overhang: number; vclip: number; label: string }[];
}

async function readTimerStack(page: Page, fixtureId: string, lang: string): Promise<TimerStackProbe> {
  await page.goto(`/overlay/fixtures/${fixtureId}?lang=${lang}`);
  await expect(page.locator('[data-testid="ovl-timer"]'), `${lang}: the seeded suspensions draw their pills`).toHaveCount(HOCKEY_CARD_TONES.length, { timeout: 30_000 });
  return page.evaluate(() => {
    const box = (el: Element) => {
      const r = el.getBoundingClientRect();
      return { l: r.left, t: r.top, r: r.right, b: r.bottom };
    };
    const canvas = document.querySelector('[data-testid="ovl-root"]');
    const bug = document.querySelector('[data-testid="cg-bug"]');
    if (!canvas || !bug) throw new Error("no canvas or no bug on the page");
    return {
      canvas: box(canvas),
      bugBottom: box(bug).b,
      pills: [...document.querySelectorAll<HTMLElement>('[data-testid="ovl-timer"]')].map((el) => ({
        ...box(el),
        overhang: el.scrollWidth - el.clientWidth,
        vclip: el.scrollHeight - el.clientHeight,
        label: el.querySelector('[data-testid="ovl-timer-label"]')?.textContent ?? "",
      })),
    };
  });
}

function expectStackFits(probe: TimerStackProbe, label: string): void {
  expect(probe.pills.length, `${label}: premise — pills to measure`).toBe(HOCKEY_CARD_TONES.length);
  for (const [i, p] of probe.pills.entries()) {
    expect(p.l, `${label}: pill ${i} starts inside the canvas`).toBeGreaterThanOrEqual(probe.canvas.l - 1);
    expect(p.r, `${label}: pill ${i} ends inside the canvas (${p.r} vs ${probe.canvas.r})`).toBeLessThanOrEqual(probe.canvas.r + 1);
    expect(p.b, `${label}: pill ${i} ends inside the canvas`).toBeLessThanOrEqual(probe.canvas.b + 1);
    expect(p.t, `${label}: pill ${i} hangs below the bug`).toBeGreaterThanOrEqual(probe.bugBottom - 1);
    expect(p.overhang, `${label}: pill ${i} overhangs its own box by ${p.overhang}px`).toBeLessThanOrEqual(1);
    expect(p.vclip, `${label}: pill ${i} clips ${p.vclip}px of its own text vertically`).toBeLessThanOrEqual(1);
    if (i > 0) expect(probe.pills[i - 1]!.b, `${label}: pill ${i} stacks below the pill before it`).toBeLessThanOrEqual(p.t + 1);
  }
}

test.describe("the clock-and-goal bug's timer stack", () => {
  test("the stack lies inside the canvas, under the bug, and clips nothing", async ({ browser }) => {
    const page = await anonPage(browser);
    try {
      await page.setViewportSize({ width: 1920, height: 1080 });
      expectStackFits(await readTimerStack(page, rig.fixtureId, "en"), "en");
    } finally {
      await page.context().close();
    }
  });

  test("at a non-English locale the pills carry the locale's words and still fit, and es really is a different text from en", async ({ browser }) => {
    const page = await anonPage(browser);
    try {
      await page.setViewportSize({ width: 1920, height: 1080 });
      const es = await readTimerStack(page, rig.fixtureId, "es");
      const en = await readTimerStack(page, rig.fixtureId, "en");
      // PREMISE first, or everything below is satisfied by an empty stack.
      expect(es.pills.length).toBe(HOCKEY_CARD_TONES.length);
      expect(en.pills.length).toBe(HOCKEY_CARD_TONES.length);
      expect(
        es.pills.map((p) => p.label),
        "es must not fall back to the English dictionary — that is the blindness this test exists for",
      ).not.toEqual(en.pills.map((p) => p.label));
      expectStackFits(es, "es");
    } finally {
      await page.context().close();
    }
  });
});

// ===========================================================================
// THE SCORE — the one thing this feature exists to put on air, and until now
// no browser and no HTTP test ever read one off this route. Every assertion in
// this file was satisfied by ANY score, a blank one included (AGENTS.md 19 at
// feature scale): `overlay-stage.tsx` has a hold branch that deliberately
// paints an empty canvas, and `use-live-fixture`'s `data` can hold a value the
// consumer must not paint.
//
// 2–1 rather than 1–0: a wrong answer that happened to be a constant, or a
// renderer that painted the home value into both rows, passes 1–0 and 0–0 far
// too easily. The baseline is read BEFORE the goals so the expectation is a
// real differential — one fixture, one URL, three events.
// ===========================================================================

test.describe("the overlay puts the right score on air", () => {
  // One pass since the per-sport overlay plan T1: the sport's ONE design draws the score (the bar pass went with the bar).
  test("the big numbers follow the ledger", async ({ browser }) => {
    test.setTimeout(120_000);
    const owner = await browser.newContext();
    const ownerPage = await owner.newPage();
    const page = await anonPage(browser);
    try {
      await signInAs(ownerPage, rig.ownerEmail);

      const scoreOn = async () => {
        await page.goto(`/overlay/fixtures/${rig.fixtureId}`);
        await expect(page.locator('[data-testid="ovl-root"]')).toHaveCount(1);
        return {
          // The clock-and-goal design's own score nodes (hockey draws it since groups 1-2 G4b; the legacy bug's `ovl-big-*` are gone
          // from this page): side 0 is the home row, side 1 the away row, each inside its `ovl-side-*` anchor.
          home: await page.locator('[data-testid="ovl-side-home"] [data-testid="cg-score-0"]').innerText(),
          away: await page.locator('[data-testid="ovl-side-away"] [data-testid="cg-score-1"]').innerText(),
        };
      };

      expect(await scoreOn(), "a goalless fixture is the baseline, not the answer").toEqual({
        home: "0",
        away: "0",
      });

      await sendEvent(ownerPage.request, rig.fixtureId, "hockey.goal", { by: rig.homeEntrantId, kind: "fg" });
      await sendEvent(ownerPage.request, rig.fixtureId, "hockey.goal", { by: rig.awayEntrantId, kind: "fg" });
      await sendEvent(ownerPage.request, rig.fixtureId, "hockey.goal", { by: rig.homeEntrantId, kind: "fg" });

      // A poll with a reload, not a bare assertion: the public row this route
      // reads is `unstable_cache`-wrapped, so the first load after a write can
      // legitimately still be serving the old snapshot.
      await expect
        .poll(async () => JSON.stringify(await scoreOn()), {
          message: "the overlay must show 2-1 once the ledger does",
          timeout: 60_000,
          intervals: [2_000],
        })
        .toBe(JSON.stringify({ home: "2", away: "1" }));
    } finally {
      await owner.close();
      await page.context().close();
    }
  });
});

// ===========================================================================
// OWNER BUG 2026-10-15 — the end card stayed on air after an UNDO.
//
// Live proof of concept: the match was decided, the overlay put up its
// Result card, the scorer undid the deciding point — and the card stayed.
// The server had reopened the fixture (status back to in_play); the page had
// stopped listening the moment a poll brought `decided` (`useLiveFixture`'s
// `live` predicate), so it never heard about the undo.
//
// NO RELOAD anywhere in this test, and that is the whole point: OBS keeps one
// browser source open for the broadcast, and a reload would hide the defect
// by refetching. The sequence is the test — decide → undo → re-decide → undo
// — in two sports whose deciding writes differ in shape (a badminton rally,
// a cricket innings summary).
//
// Per-sport overlay T2 (I-3): there is no poll on any host any more. The page
// reads once when its channel joins and once per pushed change, and the live
// module never stops listening at `decided` — so EVERY step arrives by push,
// card up and card down alike (there is no settled tier without a poll), and
// each is held to the one push budget, PUSH_STEP_MS (= KEEPALIVE_MS: a change
// slower than one keepalive period is no faster than proof of life). The page
// must JOIN its channel first: on CI's bridge build a page that never joins
// FAILS (`requireRealtime`); elsewhere nothing could ever take the card down,
// so the case is skipped as a declared degradation, never passed. Each step
// RECORDS the transport that carried it, and it must be the joined one for the
// WHOLE step (`data-transport` before === after: "realtime", or "bridge" on CI).
// ===========================================================================

/** The transports a JOINED page reports (`data-transport`): the realtime channel, or CI's e2e bridge in its place. */
const JOINED_TRANSPORTS = ["realtime", "bridge"] as const;
type JoinedTransport = (typeof JOINED_TRANSPORTS)[number];

/**
 * The decided-match card each sport's design draws, and how a test knows it is UP. The clock-and-goal and set designs (badminton since groups 1-2 G5b) draw the signed Result
 * card since G6 (`gs-scene`, `data-scene-card="result"`, `designs/shared/scene-card.tsx`); cricket's, since T6b step 5, is its own Result scene (`cricket-scene`,
 * `data-scene-card="result"`, `designs/cricket/result-card.tsx`) — a decided cricket match draws no slate at all, so a
 * test that waits on the slate waits for a card this design never raises. DOWN is the same for both: no such element.
 */
const END_CARD = {
  group: {
    locate: (page: Page) => page.getByTestId("gs-scene"),
    expectUp: (card: Locator, timeout: number) => expect(card).toHaveAttribute("data-scene-card", "result", { timeout }),
  },
  cricket: {
    locate: (page: Page) => page.getByTestId("cricket-scene"),
    expectUp: (card: Locator, timeout: number) => expect(card).toHaveAttribute("data-scene-card", "result", { timeout }),
  },
  // The "other" design (carrom, generic, chess = `boardgame`, group 3 H11): the match screen `ot-sc` (`designs/other/scenes.tsx`), its Result card
  // `data-scene-card="result"`. A decided match draws it; an in-play one draws no screen at all.
  other: {
    locate: (page: Page) => page.getByTestId("ot-sc"),
    expectUp: (card: Locator, timeout: number) => expect(card).toHaveAttribute("data-scene-card", "result", { timeout }),
  },
} as const;

/**
 * The overlay hosts a case runs on. `browser` is the keyless page `/overlay/fixtures/<id>` the rows below have always opened; `phone` is the PHONE's
 * door (`?host=phone&key=<the fixture's key>`, R53: since Stage A the phone draws every stream), on a paired passthrough session seeded live. Group 3's
 * rows run the phone FIRST, then the browser.
 */
type UndoHost = "phone" | "browser";

const UNDO_CASES = [
  {
    // `short`: to 11, best of three — 21 unanswered rallies leave home one rally from the match.
    sportKey: "badminton",
    hosts: ["browser"] as readonly UndoHost[],
    endCard: END_CARD.group,
    variantKey: "short",
    entrantKind: "individual" as const,
    approach: async (request: Page["request"], r: OverlayRig) => {
      for (let i = 0; i < 21; i++) await sendEvent(request, r.fixtureId, "badminton.rally", { wonBy: r.homeEntrantId });
    },
    decide: (request: Page["request"], r: OverlayRig) =>
      sendEvent(request, r.fixtureId, "badminton.rally", { wonBy: r.homeEntrantId }),
  },
  {
    // A T20 whose chase falls short in its full quota: the second innings' summary decides it.
    sportKey: "cricket",
    hosts: ["browser"] as readonly UndoHost[],
    endCard: END_CARD.cricket,
    variantKey: "t20",
    entrantKind: "team" as const,
    approach: async (request: Page["request"], r: OverlayRig) => {
      await sendEvent(request, r.fixtureId, "cricket.innings.summary", { runs: 150, wickets: 5, legalBalls: 120 });
    },
    decide: (request: Page["request"], r: OverlayRig) =>
      sendEvent(request, r.fixtureId, "cricket.innings.summary", { runs: 100, wickets: 6, legalBalls: 120 }),
  },
  // GROUP 3 (H13, R40 (e)): the deciding write of each "other" sport, the phone's door first, then the browser's.
  {
    // Carrom, ICF: best of three games to 25 - home wins game 1 (three boards of 9 = 27) and the first two boards of game 2 (18); the third board of game 2 decides.
    sportKey: "carrom",
    hosts: ["phone", "browser"] as readonly UndoHost[],
    endCard: END_CARD.other,
    variantKey: "icf",
    entrantKind: "individual" as const,
    approach: async (request: Page["request"], r: OverlayRig) => {
      for (let board = 0; board < 5; board++) await sendEvent(request, r.fixtureId, "carrom.board.summary", { winner: r.homeEntrantId, opponentCoinsLeft: 9 });
    },
    decide: (request: Page["request"], r: OverlayRig) =>
      sendEvent(request, r.fixtureId, "carrom.board.summary", { winner: r.homeEntrantId, opponentCoinsLeft: 9 }),
  },
  {
    // Generic, score mode: the match is decided by its result event.
    sportKey: "generic",
    hosts: ["phone", "browser"] as readonly UndoHost[],
    endCard: END_CARD.other,
    variantKey: "score",
    entrantKind: "team" as const,
    approach: async () => {},
    decide: (request: Page["request"], r: OverlayRig) => sendEvent(request, r.fixtureId, "generic.result", { p1Score: 3, p2Score: 1 }),
  },
  {
    // Chess (the engine's `boardgame`), rapid: the game's result decides the match.
    sportKey: "boardgame",
    hosts: ["phone", "browser"] as readonly UndoHost[],
    endCard: END_CARD.other,
    variantKey: "rapid",
    entrantKind: "individual" as const,
    approach: async () => {},
    decide: (request: Page["request"], r: OverlayRig) => sendEvent(request, r.fixtureId, "boardgame.result", { winner: r.homeEntrantId, method: "checkmate" }),
  },
];

test.describe("an undo of the deciding write takes the end card down on the OPEN page", () => {
  for (const c of UNDO_CASES) {
    for (const host of c.hosts) {
    // The two rows that ran before group 3 keep their names (browser host only); a case on both hosts names the host.
    const title = c.hosts.length === 1 ? c.sportKey : `${c.sportKey} (${host} host)`;
    test(`${title}: decide → card up → undo → down → re-decide → up → undo → down, never reloaded`, async ({
      browser,
    }) => {
      test.setTimeout(120_000 + 4 * PUSH_STEP_MS);
      const owner = await browser.newContext({ storageState: { cookies: [], origins: [] } });
      const ownerPage = await owner.newPage();
      const page = await anonPage(browser);
      let pairedSid: string | null = null;
      try {
        const r = await seedUndoOverlayFixture(ownerPage, {
          sportKey: c.sportKey,
          variantKey: c.variantKey,
          entrantKind: c.entrantKind,
          prefix: `ovlu${c.sportKey.slice(0, 2)}`,
        });
        await c.approach(ownerPage.request, r);
        // The page's url: the keyless overlay page, or the phone's door (a paired passthrough session seeded live; its key rides the url).
        let overlayPath = `/overlay/fixtures/${r.fixtureId}`;
        if (host === "phone") {
          const [member] = await withDb((sql) => sql<{ user_id: string }[]>`select user_id from org_members where org_id = ${r.orgId} and role = 'owner' limit 1`);
          expect(member, "premise: the rig's org has an owner").toBeTruthy();
          const session = await pairedPhoneSession(ownerPage, { rig: r, ownerUserId: member!.user_id });
          pairedSid = session.sid;
          overlayPath = phoneOverlayPath(r.fixtureId, session.key);
        }

        // Armed BEFORE the navigation: the token request fires from a mount effect.
        const watch = await watchFixtureRealtime(page, r.fixtureId, { requireRealtime: OVERLAY_BRIDGE_BUILD });
        await page.goto(overlayPath);
        const root = page.getByTestId("ovl-root");
        await expect(root).toHaveCount(1);
        const card = c.endCard.locate(page);
        await expect(card, "empty case first: an in-play match carries no end card").toHaveCount(0);
        let reloads = 0;
        page.on("framenavigated", (frame) => {
          if (frame === page.mainFrame()) reloads++;
        });
        // The channel joins before the first write, so no step is sent mid-handshake. No channel: on a bridge build that
        // is the failure (`realtimeJoined` fails it); elsewhere the page holds its one read and nothing can take a card
        // down, so the case cannot run — declared, never passed.
        test.skip(!(await realtimeJoined(watch, `${c.sportKey} undo`)), "no realtime channel joined (declared above): no step can arrive without a poll");
        // And the PAGE says so (its `joined` read is the hook's, a step behind the stream's headers). `waitForFunction(fn,
        // arg, options)`: options is the THIRD argument.
        await page.waitForFunction(
          (joinedOnes) => joinedOnes.includes(document.querySelector('[data-testid="ovl-root"]')?.getAttribute("data-transport") ?? ""),
          [...JOINED_TRANSPORTS] as string[],
          { timeout: 15_000 },
        );
        const transport = async (): Promise<JoinedTransport> => {
          const t = await root.getAttribute("data-transport");
          expect(JOINED_TRANSPORTS, `data-transport is a joined channel (no poll since T2), got ${t}`).toContain(t);
          return t as JoinedTransport;
        };
        const paths: string[] = [];

        const cardIs = async (up: boolean, step: string) => {
          const before = await transport();
          const t0 = Date.now();
          const delivered = up
            ? c.endCard.expectUp(card, PUSH_STEP_MS)
            : expect(card).toHaveCount(0, { timeout: PUSH_STEP_MS });
          await delivered.catch(async (e: unknown) => {
            throw new Error(
              `${c.sportKey} ${step}: the push did not deliver within ${PUSH_STEP_MS}ms (PUSH_STEP_MS; there is no poll ` +
                `behind it) — the page was on "${before}" when the write was sent and on "${await transport()}" after; ` +
                `the end card should be ${up ? "UP" : "DOWN"}.\n${String(e)}`,
            );
          });
          const elapsed = Date.now() - t0;
          const after = await transport();
          expect(after, `${c.sportKey} ${step}: the step ran on ONE joined transport, start to end`).toBe(before);
          paths.push(after);
          test.info().annotations.push({ type: "step", description: `${c.sportKey} ${step}: ${after} ${elapsed}ms (budget ${PUSH_STEP_MS}ms)` });
          expect(elapsed, `${c.sportKey} ${step}: delivered over ${after} in ${elapsed}ms, over the ${PUSH_STEP_MS}ms push budget`).toBeLessThanOrEqual(PUSH_STEP_MS);
        };
        const undo = (eventId: string) => sendEvent(ownerPage.request, r.fixtureId, "core.void", { event_id: eventId });

        const first = await c.decide(ownerPage.request, r);
        await cardIs(true, "after the deciding write");
        await undo(first);
        await cardIs(false, "after the undo");
        const second = await c.decide(ownerPage.request, r);
        await cardIs(true, "after re-deciding");
        await undo(second);
        await cardIs(false, "after the second undo");

        expect(reloads, "the OBS page was never reloaded — every change arrived over its own transport").toBe(0);
        // Anti-vacuity: four steps, each with its path recorded.
        expect(paths, "every step recorded the transport that carried it").toHaveLength(4);
        test.info().annotations.push({ type: "transport", description: `${c.sportKey} (${host} host): ${paths.join(", ")}` });
      } finally {
        await endPairedSession(pairedSid);
        await owner.close();
        await page.context().close();
      }
    });
    }
  }
});

// ===========================================================================
// The OBS tab's Overlay preview card (per-sport overlay T7, R26; it replaces R2006's score style grid, which T1 left with one
// template and nothing to pick). What only a browser can see, and so what these two tests own:
//  - PAINT: the frame is the real `<OverlayPreview>`, its 1920x1080 canvas scaled to its OWN measured box at 1280, 768 and 320 —
//    a constant scale satisfies one width only. The frame sits inside the card's content box and the page does not scroll sideways.
//  - TAP: every chip is a real 44px target (36 from 768) where the finger lands (elementFromPoint), and the chips WRAP onto a
//    second row on a phone instead of scrolling.
//  - CHIPS: each moves the frame (`data-chip`) and makes no write — the card holds no request.
//  - KEYBOARD: the chip group is ONE tab stop; the arrows and Home/End move AND select, wrapping; Tab leaves it.
// Which six pictures differ, and what each one draws, is `e2e/overlay-preview-card.spec.ts`'s. The design the card names is the
// overlay page's own (`data-design`), read from the page for the same fixture — never typed here.
//
// The panel is opened ONCE, at 1280, and the viewport is then narrowed: the Stream control is a desktop button that
// becomes a strip icon below 768 (spec 2026-09-30 §2), and clicking that is a different test's problem
// (stream-relay.spec.ts opens it at every width). React state survives a resize.
// ===========================================================================

/** The six chips, in R26's order (the rulebook's: Live, Break, Starting soon, Reconnecting, Result, Stream ended). */
const PREVIEW_CHIP_IDS = ["live", "break", "starting", "reconnecting", "result", "ended"] as const;

test.describe("the OBS tab's Overlay preview card", () => {
  test("the frame fits its card at every width, the chips are real targets and wrap on a phone, and a chip moves the frame without a request", async ({ browser }) => {
    test.setTimeout(150_000);
    const owner = await browser.newContext();
    const page = await owner.newPage();
    const obs = await anonPage(browser);
    try {
      // The overlay page renders for this fixture (the positive pair), and names the design the card must agree with.
      await obs.goto(`/overlay/fixtures/${rig.fixtureId}`);
      const root = obs.locator('[data-testid="ovl-root"]');
      await expect(root).toHaveCount(1, { timeout: 30_000 });
      const pageDesign = await root.getAttribute("data-design");
      expect(pageDesign, "the page names the sport's design").toBeTruthy();

      await signInAs(page, rig.ownerEmail);
      await page.setViewportSize({ width: 1280, height: 900 });
      await openFixture(page, rig);
      const control = streamControl(page);
      await expect(control, "the rig's org holds streaming.overlay, so the fixture page offers Stream").toHaveCount(1);
      await control.click();
      await expect(page.locator('[data-testid="stream-tab-phone"]'), "the panel opens on its Phone tab").toHaveAttribute("aria-selected", "true");
      await page.locator('[data-testid="stream-tab-obs"]').click();
      await expect(page.locator('[data-testid="stream-tab-obs"]')).toHaveAttribute("aria-selected", "true");
      const card = page.getByTestId("overlay-preview-card");
      await expect(card, "one card on the OBS tab").toHaveCount(1);
      await expect(card, "the card draws the design the overlay page draws for this fixture").toHaveAttribute("data-design", pageDesign!);
      const chips = card.getByTestId("overlay-preview-chips").getByRole("radio");
      await expect(chips, "anti-vacuity: six chips").toHaveCount(PREVIEW_CHIP_IDS.length);
      const frame = card.getByTestId("overlay-preview-frame");

      // No write from the card, whatever is tapped: every request the page makes while the chips are tapped is a read.
      const writes: string[] = [];
      page.on("request", (r) => {
        if (r.method() !== "GET" && r.method() !== "HEAD" && r.url().includes("/api/")) writes.push(`${r.method()} ${r.url()}`);
      });

      const measure = () =>
        page.evaluate(() => {
          const c = document.querySelector<HTMLElement>('[data-testid="overlay-preview-card"]')!;
          const f = c.querySelector<HTMLElement>('[data-testid="overlay-preview-frame"]')!;
          // Below md the Stream panel opens BELOW the pad (chrome down, 2026-09-02): measure the frame scrolled into view.
          f.scrollIntoView({ block: "center" });
          const canvas = f.querySelector<HTMLElement>('[data-testid="ovl-preview-canvas"]')!;
          const cs = getComputedStyle(c);
          const cr = c.getBoundingClientRect();
          const fr = f.getBoundingClientRect();
          const cv = canvas.getBoundingClientRect();
          return {
            cardLeft: cr.left + parseFloat(cs.paddingLeft) + parseFloat(cs.borderLeftWidth),
            cardRight: cr.right - parseFloat(cs.paddingRight) - parseFloat(cs.borderRightWidth),
            frameLeft: fr.left,
            frameRight: fr.right,
            frameW: fr.width,
            frameH: fr.height,
            canvasW: cv.width,
            canvasH: cv.height,
          };
        });
      let checked = 0;
      const frameW: Record<number, number> = {};
      for (const w of [1280, 768, 320]) {
        await page.setViewportSize({ width: w, height: 900 });
        await expect
          .poll(async () => {
            const b = await measure();
            return b.frameW > 0 && Math.abs(b.canvasW - b.frameW) <= 1.5;
          }, { message: `at ${w}: the canvas must settle to the frame's own width`, timeout: 15_000, intervals: [250] })
          .toBe(true);
        const b = await measure();
        expect(Math.abs(b.canvasW - b.frameW), `${w}: a ${b.canvasW}px canvas in a ${b.frameW}px frame`).toBeLessThanOrEqual(1.5);
        expect(Math.abs(b.canvasH - b.frameH), `${w}: a ${b.canvasH}px canvas in a ${b.frameH}px frame, vertically`).toBeLessThanOrEqual(1.5);
        expect(b.frameLeft, `${w}: the frame starts inside the card`).toBeGreaterThanOrEqual(b.cardLeft - 0.5);
        expect(b.frameRight, `${w}: the frame ends inside the card`).toBeLessThanOrEqual(b.cardRight + 0.5);
        frameW[w] = b.frameW;

        const tops = new Set<number>();
        for (const id of PREVIEW_CHIP_IDS) {
          const chip = page.getByTestId(`overlay-preview-chip-${id}`);
          const box = (await chip.boundingBox())!;
          expect(box.height, `${w} ${id}: ${w < 768 ? 44 : 36}px chip`).toBeGreaterThanOrEqual(w < 768 ? 44 : 36);
          expect(box.x + box.width, `${w} ${id}: the chip stays inside the card (wraps, never a sideways rail)`).toBeLessThanOrEqual(b.cardRight + 0.5);
          const hitOwn = await chip.evaluate((el) => {
            const r = el.getBoundingClientRect();
            const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
            return hit !== null && el.contains(hit);
          });
          expect(hitOwn, `${w} ${id}: a tap on the chip lands on it`).toBe(true);
          tops.add(Math.round(box.y));
          checked++;
        }
        if (w < 768) expect(tops.size, `${w}: the chips wrap onto a second row`).toBeGreaterThanOrEqual(2);
        await expectNoHorizontalScroll(page);
      }
      console.log(`chips checked: ${checked}`);
      expect(checked, "anti-vacuity: every chip at every width").toBe(PREVIEW_CHIP_IDS.length * 3);
      // The differential: a constant scale would paint the same width everywhere.
      expect(frameW[320], `the frame is ${frameW[320]}px at 320 and ${frameW[1280]}px at 1280 — each width measures its own box`).not.toBe(frameW[1280]);

      // CHIPS: each moves the frame; the first declared chip is where it opens.
      await page.setViewportSize({ width: 1280, height: 900 });
      await expect(frame, "opens on the first chip").toHaveAttribute("data-chip", PREVIEW_CHIP_IDS[0]);
      let moved = 0;
      for (const id of [...PREVIEW_CHIP_IDS].reverse()) {
        await page.getByTestId(`overlay-preview-chip-${id}`).click();
        await expect(page.getByTestId(`overlay-preview-chip-${id}`)).toHaveAttribute("aria-checked", "true");
        await expect(frame, `chip ${id} on the frame`).toHaveAttribute("data-chip", id);
        moved++;
      }
      console.log(`chips moved: ${moved}`);
      expect(moved).toBe(PREVIEW_CHIP_IDS.length);
      expect(writes, "no chip made a write").toEqual([]);
    } finally {
      await obs.context().close();
      await owner.close();
    }
  });

  // PR #989 review m6: the WAI-ARIA radio group pattern, in a real browser — focus is what a keyboard user has, and only
  // a browser moves it. The group is ONE tab stop (the checked chip); the arrows move AND select, wrapping; Tab leaves.
  test("the keyboard: the chip group is one tab stop and its arrows and Home/End move focus and the chip, wrapping", async ({ browser }) => {
    test.setTimeout(90_000);
    const owner = await browser.newContext();
    const page = await owner.newPage();
    try {
      await signInAs(page, rig.ownerEmail);
      await page.setViewportSize({ width: 1280, height: 900 });
      await openFixture(page, rig);
      await streamControl(page).click();
      await page.locator('[data-testid="stream-tab-obs"]').click();
      await expect(page.getByTestId("overlay-preview-card")).toHaveCount(1);
      const focused = () => page.evaluate(() => (document.activeElement as HTMLElement | null)?.getAttribute("data-testid") ?? null);
      const tabStops = page.locator('[data-testid="overlay-preview-chips"] [role="radio"][tabindex="0"]');
      const ids = PREVIEW_CHIP_IDS.map((x) => `overlay-preview-chip-${x}`);
      await expect(tabStops, "the chip group: one tab stop").toHaveCount(1);

      // From the checked chip, ArrowRight moves the chip and focus; ArrowLeft wraps back; Tab leaves the group.
      await page.getByTestId(ids[0]!).focus();
      await page.keyboard.press("ArrowRight");
      await expect(page.getByTestId(ids[1]!)).toHaveAttribute("aria-checked", "true");
      expect(await focused(), "focus follows the chip").toBe(ids[1]);
      await expect(tabStops, "still one tab stop — now the new chip").toHaveCount(1);
      await expect(tabStops).toHaveAttribute("data-testid", ids[1]!);
      await page.keyboard.press("ArrowLeft");
      await expect(page.getByTestId(ids[0]!)).toHaveAttribute("aria-checked", "true");
      await page.keyboard.press("ArrowLeft");
      await expect(page.getByTestId(ids[ids.length - 1]!)).toHaveAttribute("aria-checked", "true");
      expect(await focused(), "ArrowLeft from the first chip wraps to the last").toBe(ids[ids.length - 1]);
      await page.keyboard.press("ArrowRight");
      await expect(page.getByTestId(ids[0]!)).toHaveAttribute("aria-checked", "true");
      expect(await focused(), "ArrowRight from the last chip wraps to the first").toBe(ids[0]);
      await page.keyboard.press("End");
      await expect(page.getByTestId(ids[ids.length - 1]!)).toHaveAttribute("aria-checked", "true");
      await page.keyboard.press("Home");
      await expect(page.getByTestId(ids[0]!)).toHaveAttribute("aria-checked", "true");
      await page.keyboard.press("End");
      await expect(page.getByTestId("overlay-preview-frame"), "the frame follows the keyboard").toHaveAttribute("data-chip", PREVIEW_CHIP_IDS[PREVIEW_CHIP_IDS.length - 1]);
      // Tab leaves the group: the next stop is not a chip; Shift+Tab comes back to the checked one.
      await page.keyboard.press("Tab");
      expect(ids, "Tab leaves the chip group").not.toContain(await focused());
      await page.keyboard.press("Shift+Tab");
      expect(await focused(), "Shift+Tab returns to the checked chip").toBe(ids[ids.length - 1]);
    } finally {
      await owner.close();
    }
  });
});

// ===========================================================================
// V426 (Task 14b): the Phone tab on the plan with the LEAST — community.
// ===========================================================================

/** The English copy the card must read, from the dictionary itself — never
 *  typed here, so a copy edit moves the expectation with it. */
const EN_UI = JSON.parse(
  readFileSync(fileURLToPath(new URL("../src/dictionaries/en/ui.json", import.meta.url)), "utf8"),
) as Record<string, string>;
const en = (key: string, vars: Record<string, number> = {}): string => {
  const raw = EN_UI[key];
  if (raw === undefined) throw new Error(`en/ui.json has no ${key}`);
  return raw.replace(/\{(\w+)\}/g, (_, v: string) => String(vars[v]));
};

test.describe("the Phone tab on a community org (V426)", () => {
  // Single-sport (hockey) by design: the plan gate, the monthly grant and the credit lines are org-level and read no
  // sport; the overlay kit's seed is a rostered hockey fixture, and nothing on this path branches on it.
  // A rig of its own: this block moves its org's PLAN and writes an org-wide
  // `streaming.relay` override, neither of which may reach `rig` above.
  let community: OverlayRig;
  let rate = 0;

  test.beforeAll(async ({ browser }) => {
    test.setTimeout(180_000);
    const owner = await browser.newContext({ storageState: { cookies: [], origins: [] } });
    const ownerPage = await owner.newPage();
    try {
      community = await seedOverlayFixture(ownerPage);
      // Seeded on pro (the kit's recipe needs a paid plan's limits to build a
      // rostered hockey fixture), then moved to community BEFORE any page read
      // grants this period's credits — so the grant the page makes is the
      // community rate, read from V426's row.
      ({ monthlyMatchCredits: rate } = await setRigPlan(community.orgId, "community"));
      await invalidateOrgEntitlements(ownerPage.request, community.orgId);
    } finally {
      await owner.close();
    }
  });

  /** The fixture page's stream panel, open — on its default Phone tab (spec §3.1, T9b). */
  async function openPanel(page: Page): Promise<void> {
    await openFixture(page, community);
    const control = streamControl(page);
    await expect(control, "community holds streaming.overlay (V426), so the fixture page offers Stream").toHaveCount(1);
    await control.click();
    await expect(page.locator('[data-testid="stream-tab-phone"]'), "the panel opens on its Phone tab").toHaveAttribute("aria-selected", "true");
  }

  /** …then the OBS overlay tab, the second — one tap away. */
  async function openObsTab(page: Page): Promise<void> {
    await openPanel(page);
    await page.locator('[data-testid="stream-tab-obs"]').click();
    await expect(page.locator('[data-testid="stream-tab-obs"]')).toHaveAttribute("aria-selected", "true");
  }

  async function openPhoneTab(page: Page): Promise<void> {
    await openPanel(page);
    await page.locator('[data-testid="stream-tab-phone"]').click();
  }

  test("opens with no upgrade gate, grants the plan's free match credits on the read, and says so on the card", async ({
    browser,
  }) => {
    test.setTimeout(120_000);
    expect(rate, "V426 declares a community rate of at least one match").toBeGreaterThanOrEqual(1);
    // The project's storageState, as the live-preview test above: it carries the pre-dismissed cookie banner, which
    // an empty context paints over the run sheet's first row — over the stream toggle itself.
    const owner = await browser.newContext();
    const page = await owner.newPage();
    try {
      await signInAs(page, community.ownerEmail);
      await page.setViewportSize({ width: 1280, height: 900 });
      await openPhoneTab(page);

      const gate = page.locator('[data-testid="stream-phone-gate"]');
      await expect(gate.locator("[data-phone-body]"), "the Phone tab body, not the relay's UpgradeGate").toHaveCount(1, {
        timeout: 30_000,
      });
      await expect(gate.locator(":scope > a"), "no UpgradeGate pill in the tab").toHaveCount(0);

      // The org owned NO credits before this render: the balance is the grant
      // the page's own read made (R3b), at the community rate.
      await expect(page.locator('[data-testid="stream-balance"]')).toHaveText(
        rate === 1 ? en("stream.phone.credits.one") : en("stream.phone.credits.other", { n: rate }),
      );
      // No bought credits yet, so there is nothing to SPLIT: the line is hidden (review M2 — "1 free this month · 0
      // bought" read as a nudge, not information), and the chip alone says it.
      await expect(page.locator('[data-testid="stream-credits-split"]')).toHaveCount(0);

      // The positive half: with credits in BOTH buckets the same line appears, summing to the chip.
      const bought = 2;
      expect(await grantRigPackCredits(community.orgId, bought), "the org total after the bought credits").toBe(rate + bought);
      await openPhoneTab(page);
      await expect(page.locator('[data-testid="stream-balance"]')).toHaveText(
        en("stream.phone.credits.other", { n: rate + bought }),
        { timeout: 30_000 },
      );
      await expect(page.locator('[data-testid="stream-credits-split"]')).toHaveText(
        en("stream.credits.split", { m: rate, p: bought }),
      );

      await page.locator('[data-testid="stream-buy-more"]').click();
      await expect(page.locator('[data-testid="stream-credits-monthly"]')).toHaveText(
        rate === 1 ? en("stream.credits.monthlyNote.one") : en("stream.credits.monthlyNote.other", { n: rate }),
      );

      // The card is open with both new lines on it: nothing in the PANEL may reach past the viewport at any width.
      // Scoped to the panel, not the page: at 320 the division page already overflows by ~56 px from the "Now
      // playing" chip (stages-panel.tsx — two 9rem names side by side), with this panel closed, on main as well.
      // That is not this card's to fix, and a page-level check here would stay red for a reason it cannot move.
      let widths = 0;
      for (const width of [1280, 768, 320]) {
        await page.setViewportSize({ width, height: 900 });
        await expect(page.locator('[data-testid="stream-credits-monthly"]')).toBeVisible();
        const seen = await page.evaluate(() => {
          const vw = document.documentElement.clientWidth;
          const panel = document.querySelector<HTMLElement>('[data-testid="stream-panel"]');
          if (!panel) return { checked: 0, past: ["stream-panel is not in the DOM"] };
          const boxes = [panel, ...Array.from(panel.querySelectorAll<HTMLElement>("*"))];
          const past = boxes
            .filter((el) => el.getBoundingClientRect().width > 0 && el.getBoundingClientRect().right > vw + 1)
            .map((el) => `${el.tagName.toLowerCase()}[${el.dataset.testid ?? ""}] right=${Math.round(el.getBoundingClientRect().right)}`);
          return { checked: boxes.length, past };
        });
        expect(seen.checked, `${width}: no panel box was measured`).toBeGreaterThan(10);
        expect(seen.past, `${width}: a panel box reaches past the ${width}px viewport`).toEqual([]);
        widths++;
      }
      expect(widths).toBe(3);
    } finally {
      await owner.close();
    }
  });

  // RT (lane-close fix, ruled 2026-09-29; supersedes addendum RT's session-based bypass): community orgs get REAL-TIME
  // overlays through the SIGNED KEY the organiser's panel puts in the OBS URL it copies. The plan-wide `realtime` stays
  // off — a spectator keeps the poll. Driven on the PRODUCT path, end to end: the organiser copies the OBS URL from the
  // panel, OBS (an anonymous browser) opens exactly that URL, and what is asserted is the overlay's own token request and
  // the subscription it leads to. Nothing is seeded — no session is needed any more, and none exists here. The route's
  // unit table (realtime-token/__tests__/route.test.ts) owns every other combination.
  test("RT: the OBS URL copied from the panel earns the overlay a realtime subscription — the same URL with its key tampered does not", async ({
    browser,
  }) => {
    test.setTimeout(150_000);
    // The project's storageState (the pre-dismissed cookie banner), as the Phone-tab test above.
    const owner = await browser.newContext();
    const page = await owner.newPage();
    const obs = await anonPage(browser);
    const tamperedObs = await anonPage(browser);
    try {
      await signInAs(page, community.ownerEmail);
      await page.setViewportSize({ width: 1280, height: 900 });
      await openObsTab(page);

      // Copy, as the organiser does — the button, not just the value it would copy.
      const origin = new URL(page.url()).origin;
      await page.context().grantPermissions(["clipboard-read", "clipboard-write"], { origin });
      const field = page.locator('[data-testid="stream-link"]');
      // Anchored on the ORIGIN too: the panel fills it in after hydration, and a copy taken before that is a path OBS
      // cannot open.
      const escaped = origin.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      await expect(field).toHaveValue(new RegExp(`^${escaped}/overlay/fixtures/${community.fixtureId}\\?`), { timeout: 30_000 });
      await page.locator('[data-testid="stream-copy"]').click();
      await expect(page.locator('[data-testid="stream-copy"]')).toContainText(en("stream.copied"));
      const copied = await page.evaluate(() => navigator.clipboard.readText());
      expect(copied, "Copy writes the field's own URL").toBe(await field.inputValue());
      const url = new URL(copied);
      expect(url.origin, "a URL OBS can open: this deployment's own origin").toBe(origin);
      expect(url.pathname).toBe(`/overlay/fixtures/${community.fixtureId}`);
      const key = url.searchParams.get(OVERLAY_KEY_PARAM);
      expect(key, "the copied OBS URL carries the fixture's signed key").toMatch(/^[A-Za-z0-9_-]{22}$/);

      // Premise, and the spectator path unchanged: community has no `realtime`, and the declared purpose alone is refused.
      expect((await obs.request.get(realtimeTokenPath(community.fixtureId))).status(), "a spectator is refused").toBe(403);
      expect(
        (await obs.request.get(realtimeTokenPath(community.fixtureId, OVERLAY_REALTIME_PURPOSE))).status(),
        "the declared purpose without its key never mints",
      ).toBe(403);

      // OBS opens the copied URL. The watch is armed BEFORE the navigation: the token request fires from a mount effect.
      // On CI's bridge build the overlay MUST join (per-sport overlay T2): there is no poll to fall back on.
      const watch = await watchFixtureRealtime(obs, community.fixtureId, { requireRealtime: OVERLAY_BRIDGE_BUILD });
      await obs.setViewportSize({ width: 1920, height: 1080 });
      await obs.goto(copied);
      const ovl = obs.locator('[data-testid="ovl-root"]');
      await expect(ovl).toHaveCount(1, { timeout: 30_000 });
      await expect
        .poll(() => watch.tokenStatuses.length, { message: "the overlay never asked the realtime-token door", timeout: 30_000 })
        .toBeGreaterThan(0);
      expect(watch.tokenStatuses[0], "the overlay's own keyed request is minted a token").toBe(200);

      // The subscription: a realtime channel, or — on CI's e2e build, whose stub Supabase host has no Realtime — the e2e
      // bridge in its place (per-sport overlay T2, Step 0b; the real mint and token route, only the socket replaced). The
      // DOM's word is checked against the join the watch saw from outside. No subscription fails where realtime is
      // required (the bridge build, or E2E_REQUIRE_REALTIME=1); elsewhere the page holds its one read (no poll since T2).
      const subscribed = await obs
        .waitForFunction(
          () => ["realtime", "bridge"].includes(document.querySelector('[data-testid="ovl-root"]')?.getAttribute("data-transport") ?? ""),
          undefined,
          { timeout: 15_000 },
        )
        .then(() => true)
        .catch(() => false);
      if (subscribed) {
        const t = await ovl.getAttribute("data-transport");
        expect(watch.joinedBy(), `the DOM says ${t}, and a join for THIS fixture's channel confirmed it from outside`).toBe(
          t === "bridge" ? "bridge" : "websocket",
        );
      } else {
        expect(watch.joined(), "a join for this fixture was seen from outside, but the page never said it joined").toBe(false);
        expect(
          watch.requireRealtime,
          "realtime is required in this run (a bridge build, or E2E_REQUIRE_REALTIME=1), and the keyed overlay never subscribed",
        ).toBe(false);
        await expect(ovl, "no subscription: the page holds its one read (no poll since T2), anything else is a crash").toHaveAttribute("data-transport", "none");
        test.info().annotations.push({ type: "realtime-unavailable", description: "RT: minted 200, but no channel joined (stub host, no bridge)" });
      }

      // The pair: the SAME URL with one character of its key changed. Asked, refused, and on no channel.
      const bad = new URL(copied);
      bad.searchParams.set(OVERLAY_KEY_PARAM, (key![0] === "A" ? "B" : "A") + key!.slice(1));
      const badWatch = await watchFixtureRealtime(tamperedObs, community.fixtureId);
      await tamperedObs.goto(bad.toString());
      await expect(tamperedObs.locator('[data-testid="ovl-root"]')).toHaveCount(1, { timeout: 30_000 });
      await expect
        .poll(() => badWatch.tokenStatuses.length, { message: "the tampered overlay never asked", timeout: 30_000 })
        .toBeGreaterThan(0);
      expect(badWatch.tokenStatuses[0], "a tampered key takes the normal path: refused").toBe(403);
      await expect(tamperedObs.locator('[data-testid="ovl-root"]'), "refused: no channel, the page holds its one read").toHaveAttribute("data-transport", "none");
      expect(badWatch.joined(), "no channel join on a refused token — neither a socket nor a bridge stream").toBe(false);
    } finally {
      await owner.close();
      await obs.context().close();
      await tamperedObs.context().close();
    }
  });

  test("the sibling negative: an override switches streaming.relay off, and the same tab says streaming is SWITCHED OFF — never a price", async ({
    browser,
  }) => {
    test.setTimeout(120_000);
    await setBoolEntitlementOverrideSql(community.orgId, "streaming.relay", false);
    // The project's storageState, as the live-preview test above: it carries the pre-dismissed cookie banner, which
    // an empty context paints over the run sheet's first row — over the stream toggle itself.
    const owner = await browser.newContext();
    const page = await owner.newPage();
    try {
      await invalidateOrgEntitlements(page.request, community.orgId);
      await signInAs(page, community.ownerEmail);
      await page.setViewportSize({ width: 1280, height: 900 });
      await openPhoneTab(page);
      const gate = page.locator('[data-testid="stream-phone-gate"]');
      // Review I4: every plan streams (V426), so the only way here is a staff override — an org that no plan can
      // buy its way out of. The tab says so and names who to contact; it never shows a plan, a price or an upgrade.
      await expect(gate.locator('[data-testid="stream-switched-off"]'), "the switched-off state").toHaveCount(1, {
        timeout: 30_000,
      });
      await expect(gate.locator('[data-testid="stream-switched-off"]')).toContainText(en("stream.phone.switchedOff"));
      await expect(gate.locator("[data-phone-body]"), "no Phone tab body behind the override").toHaveCount(0);
      await expect(gate.locator(":scope > a"), "no UpgradeGate pill").toHaveCount(0);
      await expect(gate.locator('a[href*="/billing"], a[href*="upgrade"]'), "no billing or upgrade link").toHaveCount(0);
    } finally {
      await owner.close();
    }
  });
});

// ===========================================================================
// Private Realtime → overlay scorebug (JWT mint + Realtime Authorization)
// Must stay BEFORE the stream-link describe: that one decides the fixture.
// ===========================================================================

test.describe("private realtime push to the overlay", () => {
  test("subscribes private and paints a goal by push within KEEPALIVE_MS", async ({ browser }) => {
    test.setTimeout(120_000);
    const owner = await browser.newContext({ storageState: { cookies: [], origins: [] } });
    const ownerPage = await owner.newPage();
    const anon = await anonPage(browser);
    try {
      await signInAs(ownerPage, rig.ownerEmail);
      await anon.setViewportSize({ width: 1920, height: 1080 });

      // Mint from the test process — same route the overlay client hits.
      // Waiting on the page's own fetch raced a hung stub websocket (local)
      // and is unnecessary for the ES256 assert.
      const tokenRes = await anon.request.get(
        `/api/v1/public/fixtures/${rig.fixtureId}/realtime-token`,
      );
      expect(tokenRes.status(), "Pro org must mint a spectator realtime token").toBe(200);
      const tokenBody = (await tokenRes.json()) as { data?: { token?: string }; token?: string };
      const jwt = tokenBody.data?.token ?? tokenBody.token;
      expect(jwt, "token body").toBeTruthy();
      const headerJson = Buffer.from(String(jwt).split(".")[0]!, "base64url").toString("utf8");
      const header = JSON.parse(headerJson) as { alg?: string; kid?: string };
      expect(header.alg, "mint must be ES256 after JWKS key import").toBe("ES256");
      expect(header.kid, "mint must carry the imported signing kid").toBeTruthy();

      // A KEYLESS page on a Pro org: the org's `realtime` mints it (200 above), so it JOINS — a realtime channel, or on
      // CI's bridge build (stub.supabase.co has no Realtime) the e2e bridge in its place. Armed before the navigation.
      const watch = await watchFixtureRealtime(anon, rig.fixtureId, { requireRealtime: OVERLAY_BRIDGE_BUILD });
      await anon.goto(`/overlay/fixtures/${rig.fixtureId}`);
      const ovl = anon.locator('[data-testid="ovl-root"]');
      await expect(ovl).toHaveCount(1, { timeout: 30_000 });

      // `waitForFunction(fn, arg, options)` — options is the THIRD argument. Passing `{ timeout }` as arg (as #783 did)
      // leaves the default timeout, which is this test's 120s budget (run 34844721555).
      const subscribed = await anon
        .waitForFunction(
          () => ["realtime", "bridge"].includes(document.querySelector('[data-testid="ovl-root"]')?.getAttribute("data-transport") ?? ""),
          undefined,
          { timeout: 15_000 },
        )
        .then(() => true)
        .catch(() => false);
      if (!subscribed) {
        // A Pro keyless page MUST join where realtime is required (the bridge build): there is no poll since T2. A join
        // seen from outside that the page never reported is a defect, not an absent environment.
        expect(watch.joined(), "a join for this fixture was seen from outside, but the page never said it joined").toBe(false);
        await realtimeJoined(watch, "private realtime: a Pro keyless overlay", 0);
        await expect(
          ovl,
          "no channel: the page holds its one read (no poll since T2), anything else is a mint/client crash",
        ).toHaveAttribute("data-transport", "none");
        return;
      }
      const t = await ovl.getAttribute("data-transport");
      expect(watch.joinedBy(), `the DOM says ${t}, and a join for THIS fixture's channel confirmed it from outside`).toBe(
        t === "bridge" ? "bridge" : "websocket",
      );

      // Hockey draws the clock-and-goal design (groups 1-2 G4b): its home row's score node, not the legacy bug's `ovl-big-home`.
      const home = anon.locator('[data-testid="ovl-side-home"] [data-testid="cg-score-0"]');
      const before = ((await home.textContent()) ?? "").trim();
      expect(before.length, "home score must be painted before the push").toBeGreaterThan(0);

      const t0 = Date.now();
      await sendEvent(ownerPage.request, rig.fixtureId, "hockey.goal", {
        by: rig.homeEntrantId,
        kind: "fg", // W2d T18: a hockey goal carries its type
      });

      await expect
        .poll(
          async () => ((await home.textContent()) ?? "").trim(),
          {
            message: `home score must move off "${before}" by push within PUSH_STEP_MS (${PUSH_STEP_MS}ms; there is no poll behind it)`,
            timeout: PUSH_STEP_MS,
            intervals: [200, 400, 800],
          },
        )
        .not.toBe(before);

      // CI's proof that a push paints fast: within one keepalive period, or it is no faster than proof of life.
      const elapsed = Date.now() - t0;
      expect(
        elapsed,
        `push took ${elapsed}ms — at or above PUSH_STEP_MS (${PUSH_STEP_MS}, KEEPALIVE_MS) it is no faster than proof of life`,
      ).toBeLessThan(PUSH_STEP_MS);
    } finally {
      await owner.close();
      await anon.context().close();
    }
  });
});

// ===========================================================================
// The public match page's link to the club's broadcast (Task 7)
// ===========================================================================

test.describe("the public match page's stream link", () => {
  // LAST in the file, and it must stay last: it plays the seeded fixture out
  // to full time, and every assertion above needs it LIVE.
  test("says Watch live while the match is on, and Replay only after a reload", async ({
    browser,
  }) => {
    test.setTimeout(180_000);
    const owner = await browser.newContext();
    const ownerPage = await owner.newPage();
    const anon = await anonPage(browser);
    try {
      await signInAs(ownerPage, rig.ownerEmail);
      const path = `/live/${rig.orgSlug}/${rig.compSlug}/${rig.divSlug}/fixtures/${rig.fixtureId}`;
      await anon.goto(path);
      const link = anon.locator('[data-testid="public-stream-link"]');
      await expect(link).toHaveCount(1);
      await expect(link).toHaveAttribute("href", STREAM_URL);
      // `rel="noopener"` per design §3.9 and `data.ts`'s own comment; the W1
      // plan's snippet said `noopener noreferrer`. Either form passes.
      expect(await link.getAttribute("rel")).toMatch(/noopener/);
      await expect(link).toHaveText(/Watch live/i);

      await decideFixture(ownerPage, rig.fixtureId);

      // A SECOND page proves the SERVER has flipped before anything is claimed
      // about the first one. `getPublicFixture` is cached for 30 s, so a
      // straight reload here would still be serving the in_play row and
      // "the open page still says Watch live" would pass for the wrong reason
      // — the cache, not the transport.
      const witness = await anonPage(browser);
      try {
        await expect
          .poll(
            async () => {
              await witness.goto(path);
              return (
                (await witness.locator('[data-testid="public-stream-link"]').textContent()) ?? ""
              );
            },
            {
              message: "a freshly-loaded page must say Replay once the fixture is decided",
              timeout: 60_000,
              intervals: [2_000],
            },
          )
          .toMatch(/Replay/i);
      } finally {
        await witness.context().close();
      }

      // Only NOW is the stale label attributable to the transport: the live
      // -> Replay flip needs a RELOAD, because the client payload carries
      // `status` but not `stream_url`, so the open page cannot re-derive the
      // label (Task 7's handed-forward finding). Both directions, because
      // "it says Replay after a reload" alone would also pass on a page that
      // had flipped live.
      await expect(link, "the page that was open when the match ended keeps its label").toHaveText(
        /Watch live/i,
      );
      await anon.reload();
      await expect(
        anon.locator('[data-testid="public-stream-link"]'),
        "and picks up Replay on the next load",
      ).toHaveText(/Replay/i);
    } finally {
      await owner.close();
      await anon.context().close();
    }
  });
});

/** Full time on the seeded hockey fixture, through the real reducer.
 *
 *  The phase ladder is READ OFF THE ENGINE (`summary.detail.nextAdvance`)
 *  rather than typed here as `Q2, Q3, Q4, FT`: FIH's quarter labels are a
 *  variant's business, and a table in a test asserts yesterday's numbers the
 *  day a preset moves. One goal first — a level score sends hockey to a
 *  shoot-out instead of deciding. */
async function decideFixture(page: Page, fixtureId: string): Promise<void> {
  await sendEvent(page.request, fixtureId, "hockey.goal", { by: rig.homeEntrantId, kind: "fg" });
  for (let guard = 0; guard < 10; guard++) {
    const state = await apiJson<{
      status: string;
      summary: { detail?: { nextAdvance?: string | null } } | null;
    }>(page.request, `/api/v1/fixtures/${fixtureId}/state`);
    if (state.status !== 200 || !state.data) {
      throw new Error(`decideFixture: GET state -> ${state.status}`);
    }
    if (state.data.status === "decided" || state.data.status === "finalized") return;
    const next = state.data.summary?.detail?.nextAdvance;
    if (!next) {
      throw new Error(
        `decideFixture: status ${state.data.status} and no nextAdvance — the ladder ran out`,
      );
    }
    await sendEvent(page.request, fixtureId, "hockey.period.advance", { to: next });
  }
  throw new Error("decideFixture: ten advances and the fixture is still not decided");
}

/**
 * W2 — THE MOMENT SLAB, in a browser.
 *
 * The only place this half of the wave can be proven. `apps/web` vitest is
 * `environment: "node"`: the reducer is unit-tested one deadline at a time, but
 * nothing in this repo can see the slab mount, carry its tone, fold, or leave —
 * and "the queue is green" says nothing about whether the stage ever hands it a
 * moment. That gap is the inert seam this file exists to close.
 *
 * SERIAL, like the rest of the file, and it appends events to the SAME hockey
 * rig. A red count here is a floor, never a total (AGENTS.md class 21).
 */
test.describe("moments (W2)", () => {
  /**
   * ITS OWN RIG, not the file's.
   *
   * This file is serial and shares one hockey fixture, and a test above DECIDES
   * it — so by the time these run, appending anything answers
   * `422 ALREADY_DECIDED`. Reordering would fix it today and break the next
   * time somebody adds a test; an independent rig cannot be broken by
   * neighbours at all. AGENTS.md class 21 is about exactly this coupling.
   */
  let moments: OverlayRig;

  test.beforeAll(async ({ browser }) => {
    test.setTimeout(180_000);
    const owner = await browser.newContext();
    const ownerPage = await owner.newPage();
    try {
      moments = await seedOverlayFixture(ownerPage);
    } finally {
      await owner.close();
    }
  });

  /** The budget is DERIVED from the slab's own constants, never typed. Moving
   *  the hold moves this with it — a flat timeout beside a derived cost is the
   *  latent red of AGENTS.md class 20. */
  const CYCLE_MS = OVERLAY_MOMENT_FOLD_MS * 2 + OVERLAY_MOMENT_HOLD_MS;

  test("a goal scored while the overlay is open raises a slab, holds, and folds away", async ({
    browser,
  }) => {
    // Three extra cycles over the sibling test: the replay watch below samples
    // for exactly that long. Derived from the same constant, never typed.
    test.setTimeout(CYCLE_MS * 9 + 60_000);
    // The overlay VIEW is anonymous; the event SENDS are not. `sendEvent` posts
    // to `/api/v1/fixtures/{id}/events`, which 401s without the rig owner's
    // session — the anon context has none, and the project's shared storageState
    // belongs to a different org. Two contexts, deliberately.
    const owner = await browser.newContext();
    const ownerPage = await owner.newPage();
    await signInAs(ownerPage, moments.ownerEmail);
    const anon = await anonPage(browser);
    try {
      await anon.goto(`/overlay/fixtures/${moments.fixtureId}`);
      const slab = anon.locator('[data-testid="overlay-moment"]');

      // NOTHING ON MOUNT. The window already carries three suspensions from the
      // seed, and an overlay opened mid-broadcast must not replay them.
      //
      // SAMPLED, not asserted once. A bare `toHaveCount(0)` straight after
      // `goto` resolves before hydration can mount anything, so it passed with
      // `momentBaseline` (overlay-stage.tsx) deleted — a reachability check
      // where a behaviour was wanted. Three replayed suspensions would occupy
      // 3 x CYCLE_MS and then be GONE, so a single late assertion passes too.
      // Polling every 250 ms across that whole span is what actually kills the
      // mutant: a 4.5 s slab cannot hide between two samples.
      // `ovl-side-home` is the plan's C11 anchor: the legacy bug carries it, and so does the clock-and-goal design (G4a), so
      // this read holds on whichever design the fixture's sport draws.
      await expect(anon.locator('[data-testid="ovl-side-home"]')).toBeVisible();
      const watchUntil = Date.now() + CYCLE_MS * 3;
      while (Date.now() < watchUntil) {
        expect(await slab.count(), "the seeded history must not replay on mount").toBe(0);
        await anon.waitForTimeout(250);
      }

      await sendEvent(ownerPage.request, moments.fixtureId, "hockey.goal", { by: moments.homeEntrantId, kind: "fg" });

      // It arrives, carrying the engine's own kind and the sheet's tone.
      await expect(slab).toHaveAttribute("data-kind", "goal", { timeout: 30_000 });
      await expect(slab).toHaveAttribute("data-tone", "led");
      await expect(slab).toBeVisible();

      // …reaches `hold`, which is the phase that is actually ON SCREEN…
      await expect(slab).toHaveAttribute("data-phase", "hold", { timeout: CYCLE_MS });
      // …and then leaves entirely, rather than sitting on the broadcast.
      await expect(slab, "the slab must not stay on air").toHaveCount(0, {
        timeout: CYCLE_MS * 2,
      });
    } finally {
      await anon.context().close();
      await owner.close();
    }
  });

  test("a dismissal takes the dismissal tone, and its ink is the one its colour family declares", async ({
    browser,
  }) => {
    test.setTimeout(CYCLE_MS * 6 + 60_000);
    // The overlay VIEW is anonymous; the event SENDS are not. `sendEvent` posts
    // to `/api/v1/fixtures/{id}/events`, which 401s without the rig owner's
    // session — the anon context has none, and the project's shared storageState
    // belongs to a different org. Two contexts, deliberately.
    const owner = await browser.newContext();
    const ownerPage = await owner.newPage();
    await signInAs(ownerPage, moments.ownerEmail);
    const anon = await anonPage(browser);
    try {
      await anon.goto(`/overlay/fixtures/${moments.fixtureId}`);
      const slab = anon.locator('[data-testid="overlay-moment"]');
      await sendEvent(ownerPage.request, moments.fixtureId, "hockey.suspension.start", {
        by: moments.awayEntrantId,
        class: "red",
      });
      await expect(slab).toHaveAttribute("data-tone", "dismissal", { timeout: 30_000 });

      // The legacy theme inked a dismissal slab with the sport's BOARD colour (_THEMES.md §5, owner pick 5C). The clock-and-goal design has
      // no such rule: a card moment takes the colour FAMILY of the card in the referee's hand (`cg-slab--red` for a red), and the family
      // declares its own ink (`--cg-ink`) that the slab's word paints. The ink is read through the cascade at the slab, never typed.
      await expect(slab, "a red card is the red family").toHaveClass(/\bcg-slab--red\b/);
      const expected = await slab.evaluate((el) => {
        const probe = document.createElement("span");
        probe.style.color = "var(--cg-ink)";
        el.appendChild(probe);
        const value = getComputedStyle(probe).color;
        probe.remove();
        return value;
      });
      await expect(slab.locator('[data-testid="overlay-moment-word"]'), "the word paints the family's ink").toHaveCSS("color", expected);
    } finally {
      await anon.context().close();
      await owner.close();
    }
  });

  test("two moments QUEUE: the second waits for the first to leave, and neither is lost", async ({
    browser,
  }) => {
    test.setTimeout(CYCLE_MS * 8 + 60_000);
    // The overlay VIEW is anonymous; the event SENDS are not. `sendEvent` posts
    // to `/api/v1/fixtures/{id}/events`, which 401s without the rig owner's
    // session — the anon context has none, and the project's shared storageState
    // belongs to a different org. Two contexts, deliberately.
    const owner = await browser.newContext();
    const ownerPage = await owner.newPage();
    await signInAs(ownerPage, moments.ownerEmail);
    const anon = await anonPage(browser);
    try {
      await anon.goto(`/overlay/fixtures/${moments.fixtureId}`);
      const slab = anon.locator('[data-testid="overlay-moment"]');
      await sendEvent(ownerPage.request, moments.fixtureId, "hockey.goal", { by: moments.homeEntrantId, kind: "fg" });
      await sendEvent(ownerPage.request, moments.fixtureId, "hockey.suspension.start", {
        by: moments.awayEntrantId,
        class: "yellow",
      });

      // Exactly ONE slab at a time, ever — the second is queued, not stacked.
      await expect(slab).toHaveCount(1, { timeout: 30_000 });
      const first = await slab.getAttribute("data-kind");
      expect(first, "the goal is older, so it goes first").toBe("goal");

      // The card follows on its own turn rather than being dropped.
      await expect(slab).toHaveAttribute("data-kind", "card.yellow", {
        timeout: CYCLE_MS * 3,
      });
      await expect(slab).toHaveAttribute("data-tone", "caution");
    } finally {
      await anon.context().close();
      await owner.close();
    }
  });
});

/**
 * 2026-09-13 — pad Pause / Correct publish `*.clock`; the OBS clock must hold
 * when `running: false`. Own rig: the shared hockey fixture is decided earlier.
 */
test.describe("overlay clock holds when paused (*.clock)", () => {
  let clockRig: OverlayRig;

  test.beforeAll(async ({ browser }) => {
    test.setTimeout(180_000);
    const owner = await browser.newContext({ storageState: { cookies: [], origins: [] } });
    const ownerPage = await owner.newPage();
    try {
      clockRig = await seedOverlayFixture(ownerPage);
    } finally {
      await owner.close();
    }
  });

  test("a paused stamp freezes the bug's clock reading; resume lets it advance again", async ({ browser }) => {
    test.setTimeout(120_000);
    const owner = await browser.newContext({ storageState: { cookies: [], origins: [] } });
    const ownerPage = await owner.newPage();
    await signInAs(ownerPage, clockRig.ownerEmail);
    const anon = await anonPage(browser);
    // The hockey rig draws the clock-and-goal design since groups 1-2 G4b: the reading is `cg-clock-reading` (the cell, `ovl-clock`, also
    // carries the period word beside it).
    const clockCell = anon.locator('[data-testid="cg-clock-reading"]');

    const parseFace = (text: string): number => {
      const m = /^(\d+):(\d{2})$/.exec(text.trim());
      if (!m) throw new Error(`not MM:SS: "${text}"`);
      return Number(m[1]) * 60 + Number(m[2]);
    };

    try {
      await sendEvent(ownerPage.request, clockRig.fixtureId, "hockey.clock", {
        at: { period: "Q1", elapsed: 90 },
        running: true,
      });

      await anon.goto(`/overlay/fixtures/${clockRig.fixtureId}`);
      await expect
        .poll(async () => ((await clockCell.count()) > 0 ? (await clockCell.innerText()).trim() : ""), {
          timeout: 60_000,
          intervals: [2_000],
          message: "bug clock must appear once asOf is stamped",
        })
        .toMatch(/^\d+:\d{2}$/);

      await sendEvent(ownerPage.request, clockRig.fixtureId, "hockey.clock", {
        at: { period: "Q1", elapsed: 90 },
        running: false,
      });

      // Overlay paints via formatClock → zero-padded MM:SS (`01:30`, not `1:30`).
      let held = "";
      await expect
        .poll(
          async () => {
            await anon.reload();
            held = (await clockCell.innerText()).trim();
            return held;
          },
          { timeout: 60_000, intervals: [2_000], message: "paused stamp must paint 01:30" },
        )
        .toBe("01:30");

      await anon.waitForTimeout(2_500);
      await anon.reload();
      await expect(clockCell, "paused clock must not advance on wall time alone").toHaveText("01:30", {
        timeout: 30_000,
      });
      expect(parseFace(held)).toBe(90);

      await sendEvent(ownerPage.request, clockRig.fixtureId, "hockey.clock", {
        at: { period: "Q1", elapsed: 90 },
        running: true,
      });

      await expect
        .poll(
          async () => {
            await anon.reload();
            const face = (await clockCell.innerText()).trim();
            if (!/^\d+:\d{2}$/.test(face)) return 0;
            return parseFace(face);
          },
          { timeout: 60_000, intervals: [1_000], message: "resume must let the bug clock tick past 01:30" },
        )
        .toBeGreaterThan(90);
    } finally {
      await anon.context().close();
      await owner.close();
    }
  });
});

/**
 * The cricket design's cards carry their phase as the shell's class (`CardShell`: `cx-phase-in|hold|out`), not `data-phase`
 * (T6b step 5). `cardPhaseOf` answers the phase of the card a locator names — null when no such card is on air.
 */
const IN_HOLD = /\bcx-phase-hold\b/;
const cardPhaseOf = async (l: Locator): Promise<string | null> =>
  (await l.count()) === 0 ? null : ((await l.getAttribute("class")) ?? "").match(/\bcx-phase-(\w+)\b/)?.[1] ?? null;

/**
 * W2 TASK 3 — the cricket bar's SECOND BAND, in a browser and in CI. Since the per-sport overlay plan T1 the bar is
 * gone; T1 left cricket the corner bug, whose footer carried the crease's STRIKER alone (R2005 change 12,
 * `overlay-bug.tsx`). T6b step 5 gave cricket its OWN design: the crease is now the strip's batters, plate and bowler
 * (`designs/cricket/strip.tsx`), so this reads the strip — the striker, his figures, the bowler's analysis.
 *
 * Its own describe and its own rig, for the reason the moments describe states:
 * this file is serial and a test above decides the shared hockey fixture.
 *
 * WHY IT EXISTS. Before this, `cricketLive` had no automated gate anywhere that
 * runs: there was no cricket case in this file, `scripts/smoke.ts` checks only
 * `recent[]` against the hockey rig, and the sole end-to-end proof was
 * `overlay-moments.capture.ts` — which is `test.skip` without `GALLERY_DIR`, and
 * whose `gallery` project no workflow invokes. A whole wave task rested on a
 * harness CI never runs. Found by the W2 final review.
 */
test.describe("cricket crease band (W2 Task 3)", () => {
  let cricket: OverlayRig;

  test.beforeAll(async ({ browser }) => {
    test.setTimeout(180_000);
    const owner = await browser.newContext();
    const ownerPage = await owner.newPage();
    try {
      cricket = await seedCricketOverlayFixture(ownerPage);
    } finally {
      await owner.close();
    }
  });

  test("the strip names the striker, with figures, through the consent resolver", async ({
    browser,
  }) => {
    test.setTimeout(120_000);
    const anon = await anonPage(browser);
    try {
      await anon.goto(`/overlay/fixtures/${cricket.fixtureId}`);
      const strip = anon.getByTestId("cricket-strip");
      await expect(strip).toBeVisible({ timeout: 30_000 });

      // The seed's over is a single, a four, a wide, then a bowled — so by the time this reads, one batter is out and the
      // incoming one is at the crease, on strike: exactly one batter row carries the strike. FIGURES, not just a name: "N (M)"
      // is what the row is FOR, and a test that only saw a name would pass on a row that lost its arithmetic.
      const striker = strip.locator('[data-testid="cricket-batter"][data-on-strike="1"]');
      await expect(striker, "exactly one batter is on strike").toHaveCount(1);
      await expect(striker.getByTestId("cricket-runs")).toHaveText(/^\d+$/);
      await expect(striker.getByTestId("cricket-balls")).toHaveText(/^\(\d+\)$/);
      // The bowler's analysis: the bar drew it, the bug never did (R2005 change 12), the strip does — wickets-runs (overs).
      await expect(strip.getByTestId("cricket-figures"), "the bowler's figures").toHaveText(/^\d+-\d+ \(\d+(\.\d+)?\)$/);

      // A NAME REACHED AIR. Deliberately NOT "the name is masked": this rig's division sets no youth flag and no display
      // policy, so the consent resolver's correct answer here IS the full name, and a test asserting a mask would assert a
      // policy this fixture does not have. The design draws it initial + surname (R22, `designs/shared/names.ts`): the
      // seed's "Bat 3 <tag>" reads "B. 3 <tag>". What the strip owes is that people appear at all — the resolver being the
      // route is pinned by `recent.test.ts`, which drives it against the real one.
      await expect(striker.getByTestId("cricket-batter-name")).toHaveText(/^B\. \d+ /);
      await expect(strip.getByTestId("cricket-batters")).toContainText(/B\. \d+ /);
    } finally {
      await anon.context().close();
    }
  });

});

/**
 * End-of-over card (design 2026-09-12 Feature B) — browser gate.
 * Unit tests cover builders; this proves the card raises after an over
 * completes while the overlay is open, and does not replay on mount.
 */
test.describe("cricket end-of-over card (EOO)", () => {
  const CYCLE_MS = OVERLAY_MOMENT_FOLD_MS * 2 + OVERLAY_MOMENT_HOLD_MS;
  // The EOO card doubleBeats (2026-09-14, same mechanism as SIX/FOUR/OUT/
  // GOAL) at its own longer hold, not the slab default — deriving the
  // per-beat cost from END_OF_OVER_HOLD_MS rather than reusing CYCLE_MS
  // (which is keyed to OVERLAY_MOMENT_HOLD_MS) so a future change to either
  // constant moves this budget with it, not past it (AGENTS.md rule 20).
  const EOO_BEAT_MS = OVERLAY_MOMENT_FOLD_MS * 2 + END_OF_OVER_HOLD_MS;
  const EOO_CYCLE_MS = EOO_BEAT_MS * 2;

  test("completing an over while open raises the end-of-over card (cricket-over-card); remount does not replay it", async ({
    browser,
  }) => {
    test.setTimeout(EOO_CYCLE_MS * 5 + 180_000);
    // Empty storage on purpose (review 2026-09-14, M9 — same fix as the
    // beforeAll above and `anonPage`, "seen 2026-09-13"). A bare
    // `browser.newContext()` inherits the project's Pro `storageState`;
    // `seedCricketOverlayFreshOver` calls `signInAs`, and afterwards
    // `ownerPage.request` (used below for every `sendEvent` ball) still rides
    // the inherited Pro cookie jar and 401s.
    const owner = await browser.newContext({ storageState: { cookies: [], origins: [] } });
    const ownerPage = await owner.newPage();
    const { rig, striker, nonStriker, bowler } = await seedCricketOverlayFreshOver(ownerPage);

    // ONE page since the per-sport overlay plan T1: the second (`?style=bug`) page proved the card raised on the bug as
    // well as the bar, and with one design per sport both pages drew the same thing. T6b step 5: cricket's card is the
    // design's own (`cricket-over-card`, `designs/cricket/over-card.tsx`), its phase the shell's class `cx-phase-<phase>`.
    const anon = await anonPage(browser);
    try {
      await anon.goto(`/overlay/fixtures/${rig.fixtureId}`);
      await expect(anon.getByTestId("cricket-strip")).toBeVisible({ timeout: 30_000 });
      const eoo = anon.getByTestId("cricket-over-card");

      const watchUntil = Date.now() + CYCLE_MS * 2;
      while (Date.now() < watchUntil) {
        expect(await eoo.count(), "pre-over mount must not show end-of-over").toBe(0);
        await anon.waitForTimeout(250);
      }

      for (let ballInOver = 1; ballInOver <= 6; ballInOver += 1) {
        await sendEvent(ownerPage.request, rig.fixtureId, "cricket.ball", {
          over: 0,
          ballInOver,
          striker,
          nonStriker,
          bowler,
          runs: { bat: 0 },
        });
      }

      await expect(eoo).toHaveClass(IN_HOLD, { timeout: 30_000 });
      // The legacy card's `data-variant="full"` (the split card, not compact) is the design's cells now: the engine states
      // the bowler who finished the over and the score after it, so both cells are BUILT (a figure it did not state is a
      // cell that is not built, never a dash). The over's own runs are the sent balls' bat runs: all dots, so "0".
      await expect(eoo.locator('[data-testid="cricket-card-cell"][data-cell="bowler"]'), "fine scoring must paint the bowler's cell").toHaveCount(1);
      await expect(eoo.locator('[data-testid="cricket-card-cell"][data-cell="score"]'), "and the score's").toHaveCount(1);
      await expect(eoo.getByTestId("cricket-over-runs-n")).toHaveText("0");
      await expect(eoo.getByTestId("cricket-over-chip"), "one chip per ball of the over").toHaveCount(6);
      await expect(eoo, "end-of-over must leave the air").toHaveCount(0, {
        timeout: EOO_CYCLE_MS + CYCLE_MS,
      });

      await anon.goto(`/overlay/fixtures/${rig.fixtureId}`);
      await expect(anon.getByTestId("cricket-strip")).toBeVisible({ timeout: 30_000 });
      const remountUntil = Date.now() + CYCLE_MS * 3;
      while (Date.now() < remountUntil) {
        expect(await eoo.count(), "OBS remount must not replay a closed over").toBe(0);
        await anon.waitForTimeout(250);
      }
    } finally {
      await anon.context().close();
      await owner.close();
    }
  });
});

/**
 * R4 sponsors on stream, S15 — the break card on OBS (no `host`: F4, the overlay every OBS user adds), driven by the
 * real ledger and the real served plan. Expectations are DECLARATIONS: the break's size is the engine module's own
 * `naturalBreaks`, its hold `SPONSOR_HOLD_MS_BY_SIZE[size]` and its look the card's tier's (`SPONSOR_STYLE_BY_TIER`,
 * per-sport overlay T4), the first card the heavier tier by
 * `SPONSOR_TIER_WEIGHTS` (P7), the cooldown `SPONSOR_COOLDOWN_MS`.
 *
 * TIME: OBS reads by push since per-sport overlay T2 (one read per pushed change, no poll; each change within
 * `PUSH_STEP_MS`), and the cooldown is judged on the EVENTS' server time (`sponsor-plan.ts`, the planner compares the
 * breaks' `at`), so `page.clock` cannot move it — the page's clock is not the planner's. The second over is bowled at
 * once, so it lands inside the cooldown by construction (asserted, not assumed); the positive pair (a break past the
 * cooldown gets a card) is the planner's unit tests', where the clock is the test's.
 *
 * "A score cuts the card" runs on the PAGE's clock (`page.clock`, installed before the page loads, paused once it has):
 * every queue timer is fake, so the test steps time and nothing moves between steps. A score sent during the hold
 * reaches the page by its push, which brings ONE read and needs no page time at all; with the clock paused the only way
 * the card can leave `hold` is that read's data. The hold cannot run out on its own. The seam drives the same cut
 * through the real reducer (`server/sponsors/__tests__/seam.test.ts`).
 */
test.describe("R4 sponsors: the break card on OBS", () => {
  const CYCLE_MS = OVERLAY_MOMENT_FOLD_MS * 2 + OVERLAY_MOMENT_HOLD_MS;
  // The end-of-over card double-beats at its own hold (the EOO describe above).
  const EOO_CYCLE_MS = (OVERLAY_MOMENT_FOLD_MS * 2 + END_OF_OVER_HOLD_MS) * 2;
  /** A card's whole showing: fold in, its hold, fold out. */
  const cardCycle = (holdMs: number) => OVERLAY_MOMENT_FOLD_MS * 2 + holdMs;
  /** What a rig's seed and one browser cost before the first ball (the EOO describe's own allowance). */
  const SEED_MS = 180_000;
  /** Review Focus 5's realistic sponsor name: 43 characters. */
  const LONG_NAME = "Harbourside Building Supplies and Timber Co";

  /** The size the sport's engine module DECLARES for a break kind. */
  function sizeOf(sport: string, kind: string): "minor" | "major" {
    const declared = builtinModules.find((m) => m.key === sport)?.naturalBreaks?.kinds.find((k) => k.kind === kind);
    if (declared === undefined) throw new Error(`${sport} declares no "${kind}" break`);
    return declared.size;
  }

  type ServedPlan = {
    cards: { id: string; tier: string; shortCode: string | null }[];
    airings: { momentId: string; cardId: string; style: string; breakKind: string }[];
  };
  /** The plan the overlay route serves (S5): the page's own source. */
  async function servedPlan(page: Page, fixtureId: string): Promise<ServedPlan> {
    const res = await apiJson<{ sponsorPlan: ServedPlan | null }>(page.request, `/api/v1/public/fixtures/${fixtureId}/overlay`);
    expect(res.status, "the overlay route answers").toBe(200);
    expect(res.data?.sponsorPlan, "the overlay serves a sponsor plan").toBeTruthy();
    return res.data!.sponsorPlan!;
  }

  /** The organiser's writes (S12, S11): each sponsor created OFF the stream, then ticked; then the dial. */
  async function sponsorsOn(page: Page, orgId: string, sponsors: { name: string; tier: string; url: string }[]): Promise<string[]> {
    const ids: string[] = [];
    for (const s of sponsors) {
      const made = await apiJson<{ id: string; on_stream: boolean }>(page.request, `/api/v1/orgs/${orgId}/sponsors`, "POST", s);
      expect(made.status, `create ${s.name}: ${JSON.stringify(made.error)}`).toBe(201);
      expect(made.data!.on_stream, "a created sponsor starts off the stream").toBe(false);
      const ticked = await apiJson<{ on_stream: boolean }>(page.request, `/api/v1/orgs/${orgId}/sponsors/${made.data!.id}`, "PATCH", { on_stream: true });
      expect(ticked.data?.on_stream, `tick ${s.name}`).toBe(true);
      ids.push(made.data!.id);
    }
    const dial = await apiJson(page.request, `/api/v1/orgs/${orgId}/sponsor-stream-settings`, "PUT", { competitionId: null, enabled: true, frequency: "busy" });
    expect(dial.status, "the dial to Busy").toBe(200);
    return ids;
  }

  test("cricket, Busy: the over's break airs the heavier tier in its tier's look AFTER the end-of-over card; a second over inside the cooldown airs its end-of-over card and no sponsor card", async ({
    browser,
  }) => {
    // The heavier tier takes the rotation's first turn (P7); T4: the look is its tier's, the hold the over's end's size's.
    const heavierTier = SPONSOR_TIER_WEIGHTS.title > SPONSOR_TIER_WEIGHTS.gold ? "title" : "gold";
    const look = { style: SPONSOR_STYLE_BY_TIER[heavierTier], holdMs: SPONSOR_HOLD_MS_BY_SIZE[sizeOf("cricket", "over_end")] };
    // Two overs, each: a push to reach the page, the end-of-over card's two beats, and a card's showing.
    const OVER_MS = PUSH_STEP_MS + EOO_CYCLE_MS + cardCycle(look.holdMs);
    test.setTimeout(SEED_MS + 2 * OVER_MS + 60_000);
    // Empty storage: see the EOO describe (a bare context inherits the shared Pro session and its requests 401).
    const owner = await browser.newContext({ storageState: { cookies: [], origins: [] } });
    const ownerPage = await owner.newPage();
    const { rig, striker, nonStriker, bowler } = await seedCricketOverlayFreshOver(ownerPage);
    // Law 17.6: a bowler never bowls two overs running — the second over's is another of the fielding side.
    const [other] = await withDb((sql) => sql<{ person_id: string }[]>`
      select person_id from entrant_members where entrant_id = ${rig.awayEntrantId} and person_id <> ${bowler} order by person_id limit 1`);
    expect(other, "premise: the fielding side has a second bowler").toBeTruthy();
    await sponsorsOn(ownerPage, rig.orgId, [
      { name: LONG_NAME, tier: "title", url: "https://harbourside.example/" },
      { name: `Ridge Gold ${rig.fixtureId.slice(0, 6)}`, tier: "gold", url: "https://ridge-gold.example/" },
    ]);
    expect(SPONSOR_TIER_WEIGHTS.title, "premise (D9): the tiers are not tied").not.toBe(SPONSOR_TIER_WEIGHTS.gold);
    const heavier = heavierTier;

    const anon = await anonPage(browser);
    try {
      await anon.goto(`/overlay/fixtures/${rig.fixtureId}`);
      await expect(anon.getByTestId("cricket-strip")).toBeVisible({ timeout: 30_000 });
      const card = anon.getByTestId("ovl-sponsor-card");
      // Cricket's own over card (T6b step 5), the phase on its shell's class.
      const eoo = anon.getByTestId("cricket-over-card");
      expect(await card.count(), "no card before the first break").toBe(0);

      const over = async (n: number, pair: [string, string], by: string) => {
        for (let ballInOver = 1; ballInOver <= 6; ballInOver += 1) {
          await sendEvent(ownerPage.request, rig.fixtureId, "cricket.ball", {
            over: n, ballInOver, striker: pair[0], nonStriker: pair[1], bowler: by, runs: { bat: 0 },
          });
        }
        return Date.now();
      };

      // --- Over 1: the end-of-over card, then the sponsor's.
      const firstBreakAt = await over(0, [striker, nonStriker], bowler);
      await expect(eoo, "the end-of-over card goes first (spec §3.4)").toHaveClass(IN_HOLD, { timeout: PUSH_STEP_MS + 15_000 });
      expect(await card.count(), "never beside it").toBe(0);
      await expect(card, "the break card follows it").toHaveAttribute("data-phase", "hold", {
        timeout: EOO_CYCLE_MS + OVERLAY_MOMENT_FOLD_MS + 5_000,
      });
      await expect(eoo, "and the end-of-over card is gone by then").toHaveCount(0);
      await expect(card, "in its tier's look (T4)").toHaveAttribute("data-style", look.style);
      await expect(anon.getByTestId("ovl-sponsor-slot")).toHaveAttribute("data-slot", look.style);
      await expect(card, "the heavier tier airs first (D9 weights)").toHaveAttribute("data-tier", heavier);
      const plan = await servedPlan(anon, rig.fixtureId);
      const aired = plan.cards.find((c) => c.tier === heavier);
      expect(plan.airings, "the served plan airs that break with that card").toEqual([
        { momentId: expect.stringMatching(/:sponsor\.over_end$/), seq: expect.any(Number), cardId: aired?.id, style: look.style, holdMs: look.holdMs, breakKind: "over_end" },
      ]);
      await expect(anon.getByTestId("ovl-sponsor-link"), "the card prints its short link").toHaveText(sponsorShortLinkText(aired?.shortCode)!);
      await expect(card, "it leaves after its hold").toHaveCount(0, { timeout: cardCycle(look.holdMs) + 5_000 });

      // --- Over 2, at once: the batters changed ends (Law 17.1), another bowler. Inside the cooldown.
      const secondBreakAt = await over(1, [nonStriker, striker], other!.person_id);
      expect(secondBreakAt - firstBreakAt, "premise: the second break is inside the cooldown").toBeLessThan(SPONSOR_COOLDOWN_MS);
      await expect(eoo, "premise: the page DID see the second over").toHaveClass(IN_HOLD, { timeout: PUSH_STEP_MS + 15_000 });
      // Watch both of its beats and the slot a card would take after them.
      const watchUntil = Date.now() + EOO_CYCLE_MS + cardCycle(look.holdMs);
      let watched = 0;
      while (Date.now() < watchUntil) {
        expect(await card.count(), "the cooldown: no card for the second over").toBe(0);
        watched += 1;
        await anon.waitForTimeout(250);
      }
      console.log(`cooldown watch: ${watched} checks`);
      expect(watched, "anti-vacuity: the watch ran").toBeGreaterThan(0);
      expect((await servedPlan(anon, rig.fixtureId)).airings.map((a) => a.momentId), "and the served plan still airs only the first").toEqual(
        plan.airings.map((a) => a.momentId),
      );
    } finally {
      await anon.context().close();
      await owner.close();
    }
  });

  test("cricket, page clock: a six during the card's hold cuts it — the card folds out on the read the six's push brings, with no time passing", async ({
    browser,
  }) => {
    // The one ticked card is the title (T4: its look, the banner); the hold the over's end's size's.
    const look = { style: SPONSOR_STYLE_BY_TIER.title, holdMs: SPONSOR_HOLD_MS_BY_SIZE[sizeOf("cricket", "over_end")] };
    // One step is a FIFTH of the fold, the shortest phase, so every queue timer is re-armed (React's effect, real
    // time) before its own deadline comes up: no phase is skipped and no deadline drifts.
    const STEP_MS = OVERLAY_MOMENT_FOLD_MS / 5;
    // The card holds from the read that brought the over + the end-of-over card's two beats + its own fold in. The
    // six's push needs no page time (per-sport overlay T2: one read per pushed change, no poll), so it lands inside that
    // hold by construction — the premise is asserted below on the card's phase at the moment the six is sent.
    const holdFrom = EOO_CYCLE_MS + OVERLAY_MOMENT_FOLD_MS;
    // The rig's toss opener ("… won the toss and elected to bat") is on air when the clock stops: it is the queue's
    // first moment, and the end-of-over card waits behind it. Its hold is fake time, so it is stepped out like every
    // other phase (T2 review I1: with no step the end-of-over card never mounted). At most one whole toss card.
    const tossCycle = cardCycle(OVERLAY_TOSS_HOLD_MS);
    // Real time is the seed and the steps' round trips (fake time costs nothing): the steps through the toss card, the
    // end-of-over beats to the card's hold, and through its fold out, each one CDP round trip, plus the waits for the
    // reads to render.
    const MAX_STEPS = Math.ceil((tossCycle + holdFrom + OVERLAY_MOMENT_FOLD_MS) / STEP_MS) + 20;
    test.setTimeout(SEED_MS + MAX_STEPS * 250 + 2 * PUSH_STEP_MS + 60_000);
    const owner = await browser.newContext({ storageState: { cookies: [], origins: [] } });
    const ownerPage = await owner.newPage();
    const { rig, striker, nonStriker, bowler } = await seedCricketOverlayFreshOver(ownerPage);
    const [other] = await withDb((sql) => sql<{ person_id: string }[]>`
      select person_id from entrant_members where entrant_id = ${rig.awayEntrantId} and person_id <> ${bowler} order by person_id limit 1`);
    expect(other, "premise: the fielding side has a second bowler").toBeTruthy();
    await sponsorsOn(ownerPage, rig.orgId, [{ name: LONG_NAME, tier: "title", url: "https://harbourside.example/" }]);

    const anon = await anonPage(browser);
    try {
      // Counts the stage's overlay READS in the page — one per join and one per pushed change since T2, never a timed
      // one. `window.fetch` is wrapped before any app code runs. The count is read in the page, never off a network
      // event that could arrive late.
      const readPath = `/api/v1/public/fixtures/${rig.fixtureId}/overlay`;
      await anon.addInitScript((path: string) => {
        const w = window as unknown as { __ovlReads: number; fetch: typeof fetch };
        w.__ovlReads = 0;
        const real = w.fetch.bind(window);
        w.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
          const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
          if (new URL(url, location.href).pathname === path) w.__ovlReads += 1;
          return real(input, init);
        };
      }, readPath);
      const reads = () => anon.evaluate(() => (window as unknown as { __ovlReads: number }).__ovlReads);
      const fakeNow = () => anon.evaluate(() => Date.now());
      // The page must have a channel: without one nothing reaches it after its first read (no poll since T2).
      const watch = await watchFixtureRealtime(anon, rig.fixtureId, { requireRealtime: OVERLAY_BRIDGE_BUILD });
      await anon.clock.install();
      await anon.goto(`/overlay/fixtures/${rig.fixtureId}`);
      await expect(anon.getByTestId("cricket-strip")).toBeVisible({ timeout: 30_000 });
      test.skip(!(await realtimeJoined(watch, "page clock")), "no realtime channel joined (declared above): the six could never reach the page");
      // The join's own read lands before anything is counted, so the counts below are the pushes' alone.
      await expect(anon.getByTestId("ovl-root"), "the page reports its channel joined").toHaveAttribute("data-transport", /^(realtime|bridge)$/, { timeout: 15_000 });
      await expect.poll(reads, { message: "the join read", timeout: PUSH_STEP_MS }).toBeGreaterThanOrEqual(1);
      await anon.clock.pauseAt((await fakeNow()) + 1_000);
      const card = anon.getByTestId("ovl-sponsor-card");
      // Cricket's own over card (T6b step 5): its phase is the shell's class, the sponsor card's is `data-phase`.
      const eoo = anon.getByTestId("cricket-over-card");
      const phaseOf = async (l: Locator) => ((await l.count()) === 0 ? null : l.getAttribute("data-phase"));
      let steps = 0;
      const step = async () => {
        expect(++steps, "the step budget").toBeLessThanOrEqual(MAX_STEPS);
        await anon.clock.runFor(STEP_MS);
      };

      // --- The over, bowled with the page's clock stopped; its pushes bring its reads with no page time (zero steps).
      const beforeOver = await reads();
      for (let ballInOver = 1; ballInOver <= 6; ballInOver += 1) {
        await sendEvent(ownerPage.request, rig.fixtureId, "cricket.ball", {
          over: 0, ballInOver, striker, nonStriker, bowler, runs: { bat: 0 },
        });
      }
      await expect.poll(reads, { message: "the over's pushes bring reads, with the clock stopped", timeout: PUSH_STEP_MS }).toBeGreaterThan(beforeOver);
      expect(steps, "a push needs no page time: no step was taken to read the over").toBe(0);
      // The READ needed no page time; the end-of-over card's ENTRY does — it queues behind the toss opener, whose hold
      // is page time (T2 review I1). Stepped until it is in, within the step budget.
      while ((await cardPhaseOf(eoo)) !== "in") await step();
      await expect(eoo, "the over's end-of-over card folds in").toHaveClass(/\bcx-phase-in\b/);
      expect(await card.count(), "no card beside the end-of-over card").toBe(0);

      // --- Step through the end-of-over card's beats to the sponsor card's hold.
      while ((await phaseOf(card)) !== "hold") await step();
      const holdSeenAt = await fakeNow();
      await expect(card, "the card on air is the over's (its declared style)").toHaveAttribute("data-style", look.style);

      // --- A six off the next over's first ball (Law 17.1: the batters changed ends; Law 17.6: another bowler).
      // Premise, replacing the poll era's "held steps": the card IS holding when the six is sent, and the read count is
      // taken before it, because the push may land before `sendEvent` even returns. `sendEvent` throws on anything but a
      // 201 with an event id.
      expect(await phaseOf(card), "premise: the card is holding when the six is sent").toBe("hold");
      const beforeSix = await reads();
      const stepsBeforeSix = steps;
      await sendEvent(ownerPage.request, rig.fixtureId, "cricket.ball", {
        over: 1, ballInOver: 1, striker: nonStriker, nonStriker: striker, bowler: other!.person_id, runs: { bat: 6 }, boundary: 6,
      });
      await expect.poll(reads, { message: "the six's push brings a read, with the clock stopped", timeout: PUSH_STEP_MS }).toBeGreaterThan(beforeSix);
      expect(steps, "a push needs no page time: no step was taken to read the six").toBe(stepsBeforeSix);
      const cutAt = await fakeNow();
      expect(cutAt - holdSeenAt, "the read landed inside the card's declared hold").toBeLessThan(look.holdMs - STEP_MS);

      // --- With the clock stopped, the read's data alone folds the card out. No timer can.
      await expect(card, "the score cuts the card: it folds out on the read's data").toHaveAttribute("data-phase", "out", { timeout: 15_000 });
      expect(await fakeNow(), "and no page time passed: the fold is the data's doing, not the hold running out").toBe(cutAt);
      expect(await reads(), "the six's push brought exactly ONE read").toBe(beforeSix + 1);
      // Final review S15 m2: the fold out is STEPPED like every phase above (one jump of a whole fold could pass the
      // fold's deadline before React re-armed its timer), until the card is gone: never before its fold, and within a
      // fold plus two steps (the step the deadline lands in, and one for the render to land). Re-review N3: the loop is
      // capped at that many steps, so a card that never leaves fails HERE, on its own count, not on the step budget.
      const FOLD_STEPS_MAX = Math.ceil(OVERLAY_MOMENT_FOLD_MS / STEP_MS) + 2;
      let folding = 0;
      while (folding < FOLD_STEPS_MAX && (await card.count()) > 0) {
        folding += 1;
        await step();
      }
      await expect(card, `gone within ${FOLD_STEPS_MAX} steps of the cut`).toHaveCount(0, { timeout: 2_000 });
      expect(folding, "anti-vacuity: the fold took steps").toBeGreaterThan(0);
      const goneAfter = (await fakeNow()) - cutAt;
      expect(goneAfter, "the card stayed for its whole fold").toBeGreaterThanOrEqual(OVERLAY_MOMENT_FOLD_MS);
      expect(goneAfter, "and was gone one fold later").toBeLessThanOrEqual(OVERLAY_MOMENT_FOLD_MS + 2 * STEP_MS);
      // No timed read on any host (T2): the page time the fold took fired every queue timer, and none of them read.
      expect(await reads(), "page time passing brought no read: still the six's one").toBe(beforeSix + 1);
    } finally {
      await anon.context().close();
      await owner.close();
    }
  });

  test("volleyball, Busy: a set's end airs a banner", async ({ browser }) => {
    // The one ticked card is a gold (no title card, so the rotation's turn; T4: gold's look, the banner); a set end's hold.
    const look = { style: SPONSOR_STYLE_BY_TIER.gold, holdMs: SPONSOR_HOLD_MS_BY_SIZE[sizeOf("volleyball", "set_end")] };
    // A push to reach the page; the set's own score moments (a double beat at most each) ahead of the card; the set design's own break card
    // (groups 1-2 G5b: R11 puts it before the break's sponsor, held BREAK_CARD_HOLD_MS); the sponsor's card.
    test.setTimeout(SEED_MS + PUSH_STEP_MS + 4 * CYCLE_MS + cardCycle(BREAK_CARD_HOLD_MS) + cardCycle(look.holdMs) + 60_000);
    const owner = await browser.newContext({ storageState: { cookies: [], origins: [] } });
    const ownerPage = await owner.newPage();
    const rig = await seedUndoOverlayFixture(ownerPage, { sportKey: "volleyball", variantKey: "indoor", entrantKind: "team", prefix: "ovlspvb" });
    const [goldId] = await sponsorsOn(ownerPage, rig.orgId, [{ name: `Net Gold ${rig.fixtureId.slice(0, 6)}`, tier: "gold", url: "https://net-gold.example/" }]);
    const anon = await anonPage(browser);
    try {
      await anon.goto(`/overlay/fixtures/${rig.fixtureId}`);
      await expect(anon.locator('[data-testid="ovl-side-home"]')).toBeVisible({ timeout: 30_000 });
      const card = anon.getByTestId("ovl-sponsor-card");
      expect(await card.count(), "no card before the set ends").toBe(0);
      // Indoor set 1 is to 25 (setbased/volleyball.ts): one summary closes it, and the closed set opens set_end.
      await sendEvent(ownerPage.request, rig.fixtureId, "volleyball.set.summary", { home: 25, away: 20 });
      // The set design airs the break's own card FIRST (R11: a card and that break's sponsor are never on air together), then the sponsor.
      const breakCard = anon.getByTestId("ovl-break-card");
      await expect(breakCard, "the set's end airs its break card first").toHaveAttribute("data-kind", "set_end", {
        timeout: PUSH_STEP_MS + 4 * CYCLE_MS + OVERLAY_MOMENT_FOLD_MS + 5_000,
      });
      expect(await card.count(), "the sponsor waits for the break card").toBe(0);
      await expect(card, "the set's end airs the card").toHaveAttribute("data-phase", "hold", {
        timeout: cardCycle(BREAK_CARD_HOLD_MS) + OVERLAY_MOMENT_FOLD_MS + 5_000,
      });
      await expect(breakCard, "the break card has left by then").toHaveCount(0);
      await expect(card, "the gold card's tier look").toHaveAttribute("data-style", look.style);
      await expect(anon.getByTestId("ovl-sponsor-slot")).toHaveAttribute("data-slot", look.style);
      const plan = await servedPlan(anon, rig.fixtureId);
      expect(plan.airings.map((a) => [a.breakKind, a.cardId, a.style])).toEqual([["set_end", goldId, look.style]]);
    } finally {
      await anon.context().close();
      await owner.close();
    }
  });
});

// "§1's name ladder on the bar (W2-F45)" lived here: two tests on `.ovl-team-name` and its probes, the bar's full-name
// cell. The bar is gone (per-sport overlay T1) and with it the only surface that drew a full team name; the bug draws
// the entrant's code, whose fit `overlay-gallery.spec.ts` measures in every cell.
