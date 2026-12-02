// Per-sport overlay PR 2, T9 Step 5 - THE VISUAL CAPTURE of the cricket overlay, run by CI only (a desktop spec; the overlay is a 16:9
// canvas whatever the phone is). Nothing here is a pixel baseline: the pictures are ATTACHED to the Playwright report
// (`testInfo.attach`, and each file is written under the test's output dir, `test-results/<test>/...png`) for the owner's
// sign-off page, and what the spec ASSERTS is that the pictures exist, hold what they name, and differ.
//
// WHAT IS CAPTURED (the plan's Step 5; mock v4, mock v5's long-name frames and the match-screens mock are the owner's reference):
//   V1  host=phone (R53's primary host; see-through scenes), a cricket fixture, three canvas sizes at once (1920x1080, 1280x720,
//       640x360 - three pages on the same fixture, each at its own size, so ONE state on air is photographed at all three):
//       steady, the wicket slab on air, the END OF OVER card on air, the sponsor banner on air (a title-tier sponsor on Busy), the
//       Reconnecting scene (the bridge's channel cut); and, on a second, unstarted fixture, the Starting soon scene.
//   V2  host=compositor (the dormant path; solid scenes), the same three sizes: Starting soon, Reconnecting and Stream ended, by the
//       programme phase the compositor's loopback serves.
//   V3  the T7 Overlay preview card on the match panel's OBS tab and on the club Streaming page, at 1280, 768 and 320.
// Not captured: the browser host (`?key=`) - it draws the phone's see-through scenes by the same `sceneBackdropFor`, asserted on
// its own page by `cricket-overlay-seam.spec.ts` (P2).
//
// CLASS 10 (the visual gate's own vacuous mode): every picture is taken AFTER its state is on air on EVERY page it is taken from
// (`data-onair`/`data-onair-phase` or `data-scene`), the same attributes are read again after the shot (a state that left under the
// shutter is a failure by name), the file is read back, and the ledger refuses a run in which two states drew the same picture at
// one size, or in which fewer pictures exist than the spec declares.
import { createHash } from "node:crypto";
import { readFileSync, statSync, writeFileSync } from "node:fs";
import { test, expect, type BrowserContext, type Locator, type Page, type TestInfo } from "@playwright/test";
import { seedRosteredFixture, withDb, apiJson } from "./helpers";
import { OVERLAY_BRIDGE_BUILD } from "./realtime-propagation-kit";
import { signInAs } from "./overlay-kit";
import { consentedAnonymousState, expectNoCookieBanner } from "./scorepad-a11y-kit";
import { FAKE_CONNECT_MS, POOL_SLOT_WAIT_MS, cycleMs, holdsStreamSlot, releaseStreamSlot, takeWholePool } from "./helpers/stream-slot-pool";
import {
  composedSession,
  compositorPage,
  disposeStandInPhones,
  endStandInSessions,
  type StandInFixture,
  type StandInOrg,
  type StandInSessionRef,
} from "./helpers/sponsor-relay-standin";
import {
  MINOR_CARD_LIFE_MS,
  OVER_CARD_LIFE_MS,
  PUSH_CEILING_MS,
  QUEUE_AHEAD_MS,
  SEED_MS,
  SLAB_FIRST_BEAT_ID,
  WRITE_MS,
  bowlBall,
  hostLag,
  phoneKeyOf,
  phoneOverlayPath,
  seedSeamRig,
} from "./helpers/overlay-seam-kit";
import { E2E_BRIDGE_PATH } from "../src/components/overlay/live/e2e-bridge-transport";
import { STALE_AFTER_MS } from "../src/components/overlay/live/overlay-health";
import { KEEPALIVE_MS } from "../src/lib/realtime-events";
import { SPONSOR_STYLE_BY_TIER } from "../src/lib/sponsor-plan";
import { sceneFor } from "../src/components/overlay/overlay-scene";

const EMPTY_JAR = { cookies: [], origins: [] };
/** The canvas sizes of the plan's Step 5. */
const SIZES = [
  { w: 1920, h: 1080 },
  { w: 1280, h: 720 },
  { w: 640, h: 360 },
] as const;
/** The Overlay preview card's three widths (T7; the match panel and the club page). */
const CARD_WIDTHS = [1280, 768, 320] as const;
/** The smallest a real overlay frame PNG is: an empty canvas compresses to a few hundred bytes. */
const MIN_PNG_BYTES = 3_000;

interface Shot {
  state: string;
  size: string;
  path: string;
  bytes: number;
  sha1: string;
}

const ledger: Shot[] = [];

/** Write a picture under the test's output dir, attach it to the report, read it back (the file must exist and be a picture). */
async function keep(testInfo: TestInfo, state: string, size: string, png: Buffer): Promise<Shot> {
  const name = `${state}-${size}`;
  const path = testInfo.outputPath(`${name}.png`);
  writeFileSync(path, png);
  await testInfo.attach(name, { path, contentType: "image/png" });
  const bytes = statSync(path).size;
  expect(bytes, `${name}: the picture on disk is a picture (${bytes} bytes), not an empty canvas`).toBeGreaterThan(MIN_PNG_BYTES);
  const shot = { state, size, path, bytes, sha1: createHash("sha1").update(readFileSync(path)).digest("hex") };
  ledger.push(shot);
  return shot;
}

/** At the end of a test: how many pictures, where, and that no two STATES drew the same picture at one size (class 10). */
function settle(testInfo: TestInfo, expectedStates: readonly string[], sizes: readonly string[]): void {
  const mine = ledger.filter((s) => s.path.startsWith(testInfo.outputDir));
  expect(mine.length, `anti-vacuity: ${expectedStates.length} states x ${sizes.length} sizes were photographed (0 = fail)`).toBe(expectedStates.length * sizes.length);
  for (const size of sizes) {
    const here = mine.filter((s) => s.size === size);
    expect(here.map((s) => s.state).sort(), `${size}: a picture of every declared state`).toEqual([...expectedStates].sort());
    expect(new Set(here.map((s) => s.sha1)).size, `${size}: ${here.length} states drew ${new Set(here.map((s) => s.sha1)).size} distinct pictures - a state that drew another's picture is not captured`).toBe(here.length);
  }
  console.log(`VISUAL ${testInfo.title.split(" ")[0]}: ${mine.length} pictures\n  ${mine.map((s) => `${s.state} @ ${s.size}: ${s.path} (${s.bytes} B)`).join("\n  ")}`);
}

/** Three pages on `url`, each at its own canvas size, in ONE context. */
async function threePages(context: import("@playwright/test").BrowserContext, url: string, ready: (p: Page) => Locator): Promise<Page[]> {
  const pages: Page[] = [];
  for (const s of SIZES) {
    const p = await context.newPage();
    await p.setViewportSize({ width: s.w, height: s.h });
    await p.goto(url, { waitUntil: "domcontentloaded" });
    pages.push(p);
  }
  for (const [i, p] of pages.entries()) await expect(ready(p), `${SIZES[i]!.w}x${SIZES[i]!.h}: the page drew`).toHaveCount(1, { timeout: 45_000 });
  return pages;
}

const sizeName = (i: number): string => `${SIZES[i]!.w}x${SIZES[i]!.h}`;
const root = (p: Page): Locator => p.getByTestId("ovl-root");

/** Photograph `state` on every page once `on` says it is on air on EVERY one; read `on` again after the shots. */
async function shootAll(testInfo: TestInfo, pages: Page[], state: string, on: (p: Page) => Promise<void>, still: (p: Page) => Promise<boolean>): Promise<void> {
  await Promise.all(pages.map((p) => on(p)));
  // An overlay page owes no cookie prompt (it is a broadcast surface); a banner over a frame fails by name, not as a picture.
  await Promise.all(pages.map((p, i) => expectNoCookieBanner(p, `${state} @ ${sizeName(i)}`)));
  const pngs = await Promise.all(pages.map((p) => p.screenshot({ animations: "disabled" })));
  for (const [i, png] of pngs.entries()) await keep(testInfo, state, sizeName(i), png);
  for (const [i, p] of pages.entries()) expect(await still(p), `${state} @ ${sizeName(i)}: the state was still on air after the shot (a state that left under the shutter is not captured)`).toBe(true);
}

// ---------------------------------------------------------------------------------------------------------------------
test("V1 host=phone: cricket's steady strip, the wicket slab, the END OF OVER card, the sponsor banner, the Reconnecting scene and the Starting soon scene, at 1920x1080, 1280x720 and 640x360", async ({ browser }, testInfo) => {
  test.skip(!OVERLAY_BRIDGE_BUILD, "the states are pushed to the open pages: it needs a bridge build (CI's e2e jobs)");
  test.setTimeout(SEED_MS + 3 * WRITE_MS + QUEUE_AHEAD_MS + OVER_CARD_LIFE_MS + MINOR_CARD_LIFE_MS + STALE_AFTER_MS + KEEPALIVE_MS + 3_000 + PUSH_CEILING_MS + 240_000);
  const owner = await browser.newContext({ storageState: EMPTY_JAR });
  const ownerPage = await owner.newPage();
  const viewer = await browser.newContext({ storageState: EMPTY_JAR });
  const sceneViewer = await browser.newContext({ storageState: EMPTY_JAR });
  let cutChannel: string | null = null;
  try {
    const seed = await seedSeamRig(ownerPage, ["title"], "vis");
    const { rig, people } = seed;
    const key = await phoneKeyOf(rig.fixtureId);
    const pages = await threePages(viewer, phoneOverlayPath(rig.fixtureId, key), (p) => p.getByTestId("cricket-design"));
    const sizes = SIZES.map((_, i) => sizeName(i));
    const states = ["steady", "wicket-slab", "over-card", "sponsor-banner", "reconnecting", "starting-soon"] as const;

    // STEADY: ONE dot ball (the strip draws no score until an innings has a ball: found on CI, `cricket-score` absent on the
    // freshly started rig), the rig's toss opener has left (nothing on air), and the strip holds the match.
    await bowlBall(ownerPage.request, rig.fixtureId, { over: 0, ballInOver: 1, striker: people.striker, nonStriker: people.nonStriker, bowler: people.bowlerA }, { bat: 0 });
    await Promise.all(pages.map((p) => expect(root(p), "the toss opener has left the stage").toHaveAttribute("data-onair", "", { timeout: QUEUE_AHEAD_MS + 30_000 })));
    await shootAll(
      testInfo,
      pages,
      "steady",
      async (p) => expect(p.getByTestId("cricket-score"), "the strip holds a score").toHaveText(/^\d+-\d+$/, { timeout: PUSH_CEILING_MS + WRITE_MS }),
      async (p) => (await root(p).getAttribute("data-onair")) === "",
    );

    // THE WICKET SLAB, on air at all three sizes (ball 2).
    const wicket = { bat: 0, wicket: { out: people.striker, incoming: people.incoming } };
    await bowlBall(ownerPage.request, rig.fixtureId, { over: 0, ballInOver: 2, striker: people.striker, nonStriker: people.nonStriker, bowler: people.bowlerA }, wicket);
    let slabId = "";
    await shootAll(
      testInfo,
      pages,
      "wicket-slab",
      async (p) => {
        await expect(root(p), "the wicket slab holds").toHaveAttribute("data-onair", SLAB_FIRST_BEAT_ID, { timeout: PUSH_CEILING_MS + 5_000 });
        await expect(root(p)).toHaveAttribute("data-onair-phase", "hold", { timeout: 5_000 });
        slabId = (await root(p).getAttribute("data-onair")) ?? "";
      },
      async (p) => (await root(p).getAttribute("data-onair")) === slabId,
    );

    // THE OVER'S END: four more dots (the incoming batter on strike), then the card, then the title sponsor's banner.
    for (let ball = 3; ball <= 6; ball++) {
      await bowlBall(ownerPage.request, rig.fixtureId, { over: 0, ballInOver: ball, striker: people.incoming, nonStriker: people.nonStriker, bowler: people.bowlerA }, { bat: 0 });
    }
    let overId = "";
    await shootAll(
      testInfo,
      pages,
      "over-card",
      async (p) => {
        await expect(p.getByTestId("cricket-over-card"), "the END OF OVER card is on air").toHaveCount(1, { timeout: QUEUE_AHEAD_MS + PUSH_CEILING_MS + OVER_CARD_LIFE_MS });
        await expect(root(p)).toHaveAttribute("data-onair-phase", "hold", { timeout: 5_000 });
        overId = (await root(p).getAttribute("data-onair")) ?? "";
      },
      async (p) => (await root(p).getAttribute("data-onair")) === overId,
    );
    await shootAll(
      testInfo,
      pages,
      "sponsor-banner",
      async (p) => {
        await expect(p.getByTestId("ovl-sponsor-card"), "the sponsor's card is on air").toHaveAttribute("data-phase", "hold", { timeout: OVER_CARD_LIFE_MS + PUSH_CEILING_MS });
        await expect(p.getByTestId("ovl-sponsor-card"), "a title-tier sponsor draws its tier's look").toHaveAttribute("data-style", SPONSOR_STYLE_BY_TIER.title);
      },
      async (p) => (await p.getByTestId("ovl-sponsor-card").count()) === 1,
    );
    await Promise.all(pages.map((p) => expect(p.getByTestId("ovl-sponsor-card"), "the banner leaves").toHaveCount(0, { timeout: MINOR_CARD_LIFE_MS + 5_000 })));

    // THE RECONNECTING SCENE: the bridge's channel cut, and the health rule's stale. See-through on the phone (R20).
    cutChannel = `fixture:${rig.fixtureId}`;
    const cut = await ownerPage.request.fetch(`${E2E_BRIDGE_PATH}?channel=${encodeURIComponent(cutChannel)}`, { method: "DELETE" });
    expect(cut.status(), "the bridge's cut").toBe(200);
    await shootAll(
      testInfo,
      pages,
      "reconnecting",
      async (p) => {
        await expect(p.getByTestId("ovl-scene"), "the Reconnecting scene arrives").toHaveAttribute("data-scene", "reconnecting", { timeout: STALE_AFTER_MS + KEEPALIVE_MS + 3_000 });
        await expect(p.getByTestId("ovl-scene"), "see-through on the phone host (R20)").toHaveAttribute("data-backdrop", "see-through");
      },
      async (p) => (await p.getByTestId("ovl-scene").getAttribute("data-scene")) === "reconnecting",
    );
    const restore = await ownerPage.request.fetch(`${E2E_BRIDGE_PATH}?channel=${encodeURIComponent(cutChannel)}&restore=1`, { method: "POST" });
    expect(restore.status(), "the bridge's restore").toBe(200);
    cutChannel = null;

    // THE STARTING SOON SCENE: an unstarted fixture of the same org (its own match code), see-through on the phone.
    const tag = rig.fixtureId.slice(0, 6);
    const unstarted = await seedRosteredFixture(ownerPage.request, {
      label: `Vis unstarted ${tag}`,
      sportKey: "cricket",
      variantKey: "t20",
      home: [{ fullName: `Vis Home ${tag}` }],
      away: [{ fullName: `Vis Away ${tag}` }],
      entrantKind: "team",
      skipLineups: true,
      emitCoreStart: false,
    });
    const minted = await apiJson(ownerPage.request, `/api/v1/fixtures/${unstarted.fixtureId}/stream-code`, "POST");
    expect(minted.status, `the unstarted fixture's code: ${JSON.stringify(minted.error)}`).toBe(200);
    const sceneKey = await phoneKeyOf(unstarted.fixtureId);
    const scenePages = await threePages(sceneViewer, phoneOverlayPath(unstarted.fixtureId, sceneKey), (p) => p.getByTestId("cricket-scene-headline"));
    await shootAll(
      testInfo,
      scenePages,
      "starting-soon",
      async (p) => {
        await expect(p.getByTestId("ovl-scene"), "a scene stands behind the card").toHaveCount(1, { timeout: 15_000 });
        await expect(p.getByTestId("ovl-scene"), "see-through on the phone host (R20)").toHaveAttribute("data-backdrop", "see-through");
      },
      async (p) => (await p.getByTestId("cricket-scene-headline").count()) === 1,
    );
    settle(testInfo, states, sizes);
  } finally {
    if (cutChannel !== null) await ownerPage.request.fetch(`${E2E_BRIDGE_PATH}?channel=${encodeURIComponent(cutChannel)}&restore=1`, { method: "POST" }).catch(() => null);
    await viewer.close().catch(() => {});
    await sceneViewer.close().catch(() => {});
    await owner.close().catch(() => {});
  }
});

// ---------------------------------------------------------------------------------------------------------------------
const { delayMs: D, drainMs: DRAIN } = hostLag("compositor");
const SCENE_WAIT_MS = D + DRAIN + PUSH_CEILING_MS + 3_000;
const POOL_HOLD = { file: "cricket-overlay-visual.spec.ts", holdMs: cycleMs(FAKE_CONNECT_MS) + 3 * (SCENE_WAIT_MS + 2_000) + 20_000 } as const;
const sessions: StandInSessionRef[] = [];
/** The organiser's context OUTLIVES the test body: a composed session ends through that context's request (its final beat and
 *  stop), so it is closed in `afterEach`, AFTER the sessions end (CI: "the final beat: apiRequestContext.post: Target page,
 *  context or browser has been closed"). */
const owners: BrowserContext[] = [];

test.describe("V2 host=compositor (the dormant path): solid scenes", () => {
  test.afterEach(async () => {
    try {
      await disposeStandInPhones();
    } finally {
      try {
        await endStandInSessions(sessions);
      } finally {
        try {
          for (const o of owners.splice(0)) await o.close().catch(() => {});
        } finally {
          await releaseStreamSlot();
        }
      }
    }
  });

  test("V2 the compositor's Starting soon, Reconnecting and Stream ended scenes are SOLID, at 1920x1080, 1280x720 and 640x360", async ({ browser }, testInfo) => {
    test.setTimeout(SEED_MS + POOL_SLOT_WAIT_MS + POOL_HOLD.holdMs + 120_000);
    const owner = await browser.newContext({ storageState: EMPTY_JAR, viewport: { width: 1280, height: 900 } });
    owners.push(owner);
    const ownerPage = await owner.newPage();
    {
      const seed = await seedSeamRig(ownerPage, [], "visc");
      const { rig } = seed;
      const [no] = await withDb((sql) => sql<{ no: number }[]>`select fixture_no as no from fixtures where id = ${rig.fixtureId}`);
      expect(no, "premise: the rig's fixture has a run-sheet number").toBeTruthy();
      const org: StandInOrg = { ctx: owner, page: ownerPage, orgId: rig.orgId, orgSlug: rig.orgSlug, orgName: rig.orgSlug, userId: seed.ownerUserId, email: rig.ownerEmail };
      const fx: StandInFixture = {
        competitionId: rig.competitionId,
        compSlug: rig.compSlug,
        divisionId: rig.divisionId,
        divSlug: rig.divSlug,
        fixtureId: rig.fixtureId,
        fixturePath: `/o/${rig.orgSlug}/c/${rig.compSlug}/d/${rig.divSlug}/f/${no!.no}`,
      };
      const s = await composedSession(
        org,
        fx,
        async () => {
          if (!holdsStreamSlot()) await takeWholePool(POOL_HOLD, { creditsKeyWaitMs: 1 });
        },
        sessions,
      );
      expect(s.overlayUrl.searchParams.get("host"), "premise: the page is the compositor's").toBe("compositor");
      const cef = await compositorPage(browser, s, "waiting");
      try {
        const phases = [
          { state: "starting-soon", phase: "waiting" },
          { state: "reconnecting", phase: "reconnecting" },
          { state: "stream-ended", phase: "final" },
        ] as const;
        // The scene each phase puts on air is the scene table's own answer (`sceneFor`), never typed here. The page presents a
        // phase D late on a fixed tick, so the shot waits for THAT scene by name: waiting for "a scene" photographs the last one
        // (found on CI: the Reconnecting shot was the Starting soon scene still on air).
        const scenes = phases.map((ph) => sceneFor(ph.phase, "live").scene);
        expect(scenes.every((sc) => sc !== null), "premise: each phase puts a scene on air").toBe(true);
        expect(new Set(scenes).size, `premise: the three phases are three scenes (${scenes.join(", ")})`).toBe(phases.length);
        for (const [pi, ph] of phases.entries()) {
          const want = scenes[pi]!;
          cef.serve(ph.phase);
          for (const [i, sz] of SIZES.entries()) {
            const at = `${ph.state} @ ${sizeName(i)}`;
            await cef.page.setViewportSize({ width: sz.w, height: sz.h });
            const scene = cef.page.getByTestId("ovl-scene");
            await expect(scene, `${at}: the compositor draws the ${want} scene`).toHaveAttribute("data-scene", want, { timeout: SCENE_WAIT_MS });
            await expect(scene, `${at}: the compositor's scene is SOLID (R20)`).toHaveAttribute("data-backdrop", "solid");
            await expectNoCookieBanner(cef.page, at);
            await keep(testInfo, ph.state, sizeName(i), await cef.page.screenshot({ animations: "disabled" }));
            await expect(scene, `${at}: still on air after the shot`).toHaveAttribute("data-scene", want);
          }
        }
        settle(testInfo, phases.map((p) => p.state), SIZES.map((_, i) => sizeName(i)));
      } finally {
        await cef.context.close().catch(() => {});
      }
    }
  });
});

// ---------------------------------------------------------------------------------------------------------------------
test("V3 the Overlay preview card (T7) on the match panel's OBS tab and on the club Streaming page, at 1280, 768 and 320", async ({ browser }, testInfo) => {
  test.setTimeout(SEED_MS + 240_000);
  const owner = await browser.newContext({ storageState: EMPTY_JAR });
  const ownerPage = await owner.newPage();
  // The staff page is photographed on the app's own surfaces, so its jar owes the cookie prompt: ANSWERED before the first byte
  // (the consent keys in localStorage, as `auth.setup.ts` bakes them into the authed state), never clicked mid-test. An empty jar
  // left the banner over the bottom-left of the club card's frame (run 46870926445, club-card @ 768).
  const staff = await browser.newContext({ storageState: await consentedAnonymousState() });
  try {
    const seed = await seedSeamRig(ownerPage, ["title"], "card");
    const { rig } = seed;
    const page = await staff.newPage();
    await signInAs(page, rig.ownerEmail);
    await page.setViewportSize({ width: 1280, height: 900 });
    const settled = async (card: Locator, what: string): Promise<void> => {
      const frame = card.getByTestId("overlay-preview-frame");
      await expect
        .poll(
          async () => {
            const f = await frame.boundingBox();
            const c = await frame.getByTestId("ovl-preview-canvas").boundingBox();
            return f !== null && c !== null && f.width > 0 && Math.abs(c.width - f.width) <= 1.5;
          },
          { message: `${what}: the canvas settles to the frame's width`, timeout: 15_000, intervals: [250] },
        )
        .toBe(true);
    };

    // The match panel's OBS tab.
    const fx = await apiJson<{ fixture_no: number | null }>(page.request, `/api/v1/fixtures/${rig.fixtureId}`);
    expect(fx.data?.fixture_no ?? 0, "the rig's fixture has a run-sheet number").toBeGreaterThan(0);
    await page.goto(`/o/${rig.orgSlug}/c/${rig.compSlug}/d/${rig.divSlug}/f/${fx.data!.fixture_no}`);
    const control = page.locator('[data-role="fixture-stream"]:visible, [data-role="fixture-stream-phone"]:visible');
    await expect(control, "the fixture page offers Stream").toHaveCount(1, { timeout: 30_000 });
    await control.click();
    await page.locator('[data-testid="stream-tab-obs"]').click();
    const panelCard = page.getByTestId("overlay-preview-card");
    await expect(panelCard, "one card on the OBS tab").toHaveCount(1);
    for (const w of CARD_WIDTHS) {
      await page.setViewportSize({ width: w, height: 900 });
      await panelCard.scrollIntoViewIfNeeded();
      await settled(panelCard, `OBS tab @ ${w}`);
      await expectNoCookieBanner(page, `OBS tab @ ${w}`);
      await keep(testInfo, "obs-tab-card", String(w), await panelCard.screenshot({ animations: "disabled" }));
    }

    // The club Streaming page.
    for (const w of CARD_WIDTHS) {
      await page.setViewportSize({ width: w, height: 900 });
      await page.goto(`/o/${rig.orgSlug}/streaming`);
      const club = page.getByTestId("club-score");
      await expect(club, `the Streaming page's club section @ ${w}`).toBeVisible({ timeout: 30_000 });
      const clubCard = club.getByTestId("overlay-preview-card");
      await expect(clubCard, "one card in the section").toHaveCount(1);
      await clubCard.scrollIntoViewIfNeeded();
      await settled(clubCard, `Streaming page @ ${w}`);
      await expectNoCookieBanner(page, `Streaming page @ ${w}`);
      await keep(testInfo, "club-card", String(w), await clubCard.screenshot({ animations: "disabled" }));
    }
    const mine = ledger.filter((s) => s.path.startsWith(testInfo.outputDir));
    expect(mine.length, "anti-vacuity: 2 surfaces x 3 widths were photographed (0 = fail)").toBe(2 * CARD_WIDTHS.length);
    for (const w of CARD_WIDTHS) {
      const at = mine.filter((s) => s.size === String(w));
      expect(at.map((s) => s.state).sort(), `${w}: both surfaces`).toEqual(["club-card", "obs-tab-card"]);
    }
    console.log(`VISUAL V3: ${mine.length} pictures\n  ${mine.map((s) => `${s.state} @ ${s.size}: ${s.path} (${s.bytes} B)`).join("\n  ")}`);
  } finally {
    await staff.close().catch(() => {});
    await owner.close().catch(() => {});
  }
});
