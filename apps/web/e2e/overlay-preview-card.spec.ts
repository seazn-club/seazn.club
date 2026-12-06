// The Overlay preview card, in a real browser (per-sport overlay plan T7; spec 2026-11-29 R26, R27; mock
// 2026-11-29_stream-menu-overlay-preview). ONE card on exactly two surfaces: the match panel's OBS overlay tab and the org's
// Streaming page. It replaced the score-style picker and Score timing; a sport has one design, so the card has nothing to save.
//
// What a browser sees that the vitest suites cannot (`apps/web` vitest is `environment: "node"`): the SIX chips' pictures are
// SIX different pictures (a chip that painted the last chip's stage would pass every unit test), a chip's frame holds what the
// chip names, the sponsors line differs by surface, and a viewer without edit rights reads the same card. Desktop only (1280);
// the narrowing (1280 -> 768 -> 320: the frame inside its card, the chips wrapped and tappable) is `stream-overlay.spec.ts`'s
// "the OBS tab's Overlay preview card", and `e2e/mobile/setup-fixture.spec.ts` sweeps `/streaming` at the seven widths.
//
// SERIAL: one rig (a hockey fixture in a Pro org, the overlay kit's), a second division of another sport in the same org (so the
// club page has a sport switch), two sponsors ticked onto the stream (so the panel's Break has a sponsor to draw).
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { test, expect, type Locator, type Page } from "@playwright/test";
import { apiJson, expectNoHorizontalScroll, seedRosteredFixture, withDb } from "./helpers";
import { seedOverlayFixture, signInAs, type OverlayRig } from "./overlay-kit";
import { designFor } from "../src/components/overlay/designs";
import { CRICKET_DESIGN } from "../src/components/overlay/designs/cricket/cricket-design";
import { CLOCK_GOAL_FOOTBALL, CLOCK_GOAL_HOCKEY, CLOCK_GOAL_ICEHOCKEY } from "../src/components/overlay/designs/clock-goal/clock-goal-design";
import { SET_BADMINTON, SET_TABLETENNIS, SET_TENNIS, SET_VOLLEYBALL } from "../src/components/overlay/designs/set/set-design";
import { OTHER_CARROM, OTHER_CHESS, OTHER_GENERIC } from "../src/components/overlay/designs/other/other-design";

test.describe.configure({ mode: "serial" });

/** The design a sport's frame DRAWS, from the engine's own table: cricket's own, the clock-and-goal design (football, hockey, ice hockey
 *  since groups 1-2 G4b), the set design (tennis, badminton, table tennis, volleyball since G5b), or the "other" design (carrom, generic, chess since group 3 H6-H8). Not `data-design`: every design's id reads "default" (the registry is keyed by sport), so
 *  that attribute cannot tell them apart (overlay-gallery.spec.ts, same note). */
type DrawnDesign = "other" | "cricket" | "clock-goal" | "set";
const SET_DESIGNS: readonly unknown[] = [SET_TENNIS, SET_BADMINTON, SET_TABLETENNIS, SET_VOLLEYBALL];
const CLOCK_GOAL_DESIGNS: readonly unknown[] = [CLOCK_GOAL_FOOTBALL, CLOCK_GOAL_HOCKEY, CLOCK_GOAL_ICEHOCKEY];
const OTHER_DESIGNS: readonly unknown[] = [OTHER_CARROM, OTHER_GENERIC, OTHER_CHESS];
/** Every design is named by identity, and one added later falls to a REFUSAL, not to a wrong root, so its owner must name it here. */
const drawnDesignOf = (sport: string): DrawnDesign => {
  const design = designFor(sport);
  if (design === CRICKET_DESIGN) return "cricket";
  if (OTHER_DESIGNS.includes(design)) return "other";
  if (SET_DESIGNS.includes(design)) return "set";
  if (CLOCK_GOAL_DESIGNS.includes(design)) return "clock-goal";
  throw new Error(`overlay-preview-card.spec: ${sport}'s design is not one this spec names`);
};
/** Each design's own root, by testid. */
const ROOT_OF: Readonly<Record<DrawnDesign, string>> = { other: "ovl-design-other", cricket: "cricket-design", "clock-goal": "ovl-design-clock-goal", set: "ovl-design-set" };

const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), "utf8");
const EN_UI = JSON.parse(read("../src/dictionaries/en/ui.json")) as Record<string, string>;
const EN_PUBLIC = JSON.parse(read("../src/dictionaries/en/public.json")) as Record<string, string>;
const dict = (table: Record<string, string>, key: string, vars: Record<string, string> = {}): string => {
  const raw = table[key];
  if (raw === undefined) throw new Error(`the dictionary has no ${key}`);
  return raw.replace(/\{(\w+)\}/g, (_, v: string) => vars[v] ?? `{${v}}`);
};
const en = (key: string, vars?: Record<string, string>) => dict(EN_UI, key, vars);

/** R26's six chips, in the rulebook's order: Live, Break, Starting soon, Reconnecting, Result, Stream ended. */
const CHIPS = [
  { id: "live", label: "stream.scene.live" },
  { id: "break", label: "stream.scene.break" },
  { id: "starting", label: "stream.scene.starting" },
  { id: "reconnecting", label: "stream.scene.reconnecting" },
  { id: "result", label: "stream.scene.result" },
  { id: "ended", label: "stream.scene.ended" },
] as const;

/** The club page's SAMPLE sponsors, read from where they are declared (a `server-only` module, so its text, not its export):
 *  `{ name: "...", logoUrl: null, tier: "..." }` entries, in tier order. R26: the Break draws the first one that is not the title. */
const SAMPLE_SPONSORS = [...read("../src/server/stream-club-score.ts").matchAll(/name: "([^"]+)", logoUrl: null, tier: "(\w+)"/g)].map((m) => ({
  name: m[1]!,
  tier: m[2]!,
}));

let rig: OverlayRig;
let goldName = "";

test.beforeAll(async ({ browser }) => {
  test.setTimeout(240_000);
  // Empty storage: a bare context would inherit the shared Pro session and its requests would 401 (stream-overlay.spec.ts).
  const owner = await browser.newContext({ storageState: { cookies: [], origins: [] } });
  const ownerPage = await owner.newPage();
  try {
    rig = await seedOverlayFixture(ownerPage);
    const tag = rig.fixtureId.slice(0, 6);
    // Two sponsors on the stream: the title (its lockup rides every chip) and a gold (the Break's own).
    goldName = `Card Gold ${tag}`;
    for (const s of [
      { name: `Card Title ${tag}`, tier: "title", url: "https://card-title.example/" },
      { name: goldName, tier: "gold", url: "https://card-gold.example/" },
    ]) {
      const made = await apiJson<{ id: string }>(ownerPage.request, `/api/v1/orgs/${rig.orgId}/sponsors`, "POST", s);
      expect(made.status, `create ${s.name}: ${JSON.stringify(made.error)}`).toBe(201);
      const ticked = await apiJson<{ on_stream: boolean }>(ownerPage.request, `/api/v1/orgs/${rig.orgId}/sponsors/${made.data!.id}`, "PATCH", { on_stream: true });
      expect(ticked.data?.on_stream, `tick ${s.name}`).toBe(true);
    }
    // A second division, of cricket (the one sport with a design of its own), so the club page offers a switch.
    await seedRosteredFixture(ownerPage.request, {
      label: `Card Cricket ${tag}`,
      sportKey: "cricket",
      variantKey: "t20",
      home: [{ fullName: `Card Home ${tag}` }],
      away: [{ fullName: `Card Away ${tag}` }],
      entrantKind: "team",
      skipLineups: true,
    });
  } finally {
    await owner.close();
  }
});

async function openFixture(page: Page, r: OverlayRig): Promise<void> {
  const fx = await apiJson<{ fixture_no: number | null }>(page.request, `/api/v1/fixtures/${r.fixtureId}`);
  expect(fx.data?.fixture_no ?? 0, "the rig's fixture has a run-sheet number").toBeGreaterThan(0);
  await page.goto(`/o/${r.orgSlug}/c/${r.compSlug}/d/${r.divSlug}/f/${fx.data!.fixture_no}`);
  await expect(page.locator('[data-role="console-scoring"], [data-role="console-panel-bar"]').first(), "the fixture console rendered").toBeAttached({ timeout: 30_000 });
}

const streamControl = (page: Page): Locator => page.locator('[data-role="fixture-stream"]:visible, [data-role="fixture-stream-phone"]:visible');

/** A fresh browser signed in as `email` (empty storage: the project's Pro session must not leak into it). */
async function signedIn(browser: import("@playwright/test").Browser, email: string): Promise<{ page: Page; close: () => Promise<void> }> {
  const context = await browser.newContext({ storageState: { cookies: [], origins: [] } });
  const page = await context.newPage();
  await signInAs(page, email);
  await page.setViewportSize({ width: 1280, height: 900 });
  return { page, close: () => context.close() };
}

/** Walk the six chips and photograph the frame at each: the chip's own state is on the frame (`data-chip`, the aria-label) and
 *  the pictures are returned by chip id. The frame's canvas is first waited out to its box's own width — it is scaled from
 *  a measured width and paints at a fallback one until the first measurement. */
async function pictures(page: Page): Promise<Map<string, string>> {
  const card = page.getByTestId("overlay-preview-card");
  const frame = card.getByTestId("overlay-preview-frame");
  const out = new Map<string, string>();
  for (const chip of CHIPS) {
    await card.getByTestId(`overlay-preview-chip-${chip.id}`).click();
    await expect(card.getByTestId(`overlay-preview-chip-${chip.id}`)).toHaveAttribute("aria-checked", "true");
    await expect(frame, `the frame holds the ${chip.id} chip`).toHaveAttribute("data-chip", chip.id);
    await expect(frame, "the frame names its scene").toHaveAttribute("aria-label", en("stream.overlayPreview.frame", { scene: en(chip.label) }));
    if (chip.id === "break") {
      // The Break steps through its items one at a time: photograph it with one ON the frame (the sponsor's card, or cricket's over
      // card), never in the instant before the first is drawn — that frame would be Live's picture.
      await expect(frame, "the Break has an item to draw").not.toHaveAttribute("data-step", "");
      await expect(frame.locator('[data-testid="ovl-sponsor-card"], [data-testid="cricket-over-card"]').first(), "the Break's item is on the frame").toBeVisible({ timeout: 30_000 });
    }
    if (chip.id === "ended") {
      // Stream ended draws the match that ended WITHOUT a result (WBR I2), not the Result card again: on a decided match the final scene
      // IS the Result card, and on these see-through hosts that is the Result chip's picture to the pixel (found on hockey in CI, 5
      // pictures of 6). The compositor's undecided "Stream ended" card is never reached by a phone or a browser source, so it is not drawn.
      await expect(frame.getByText(dict(EN_PUBLIC, "overlay.status.abandoned"), { exact: false }).first(), "the abandoned status word is on the frame").toBeVisible();
    }
    await expect
      .poll(async () => {
        const f = await frame.boundingBox();
        const c = await frame.getByTestId("ovl-preview-canvas").boundingBox();
        return f !== null && c !== null && f.width > 0 && Math.abs(c.width - f.width) <= 1.5;
      }, { message: `${chip.id}: the canvas settles to the frame's width`, timeout: 15_000, intervals: [250] })
      .toBe(true);
    const png = await frame.screenshot({ animations: "disabled" });
    out.set(chip.id, createHash("sha1").update(png).digest("hex"));
  }
  return out;
}

/** What every surface owes: six chips in R26's order with their English labels, and six pictures that differ. */
async function expectSixDistinctChips(page: Page, surface: string): Promise<void> {
  const card = page.getByTestId("overlay-preview-card");
  const chips = card.getByTestId("overlay-preview-chips").getByRole("radio");
  await expect(chips, `${surface}: six chips, in R26's order, with their labels`).toHaveText(CHIPS.map((c) => en(c.label)));
  await expect(card.getByTestId("overlay-preview-chips")).toHaveAttribute("aria-label", en("stream.overlayPreview.scenes"));
  await expect(card.getByTestId("overlay-preview-chip-live"), `${surface}: it opens on Live`).toHaveAttribute("aria-checked", "true");
  const shots = await pictures(page);
  console.log(`${surface}: pictures taken ${shots.size}`);
  expect(shots.size, `${surface}: a picture of every chip (anti-vacuity)`).toBe(CHIPS.length);
  expect(new Set(shots.values()).size, `${surface}: ${CHIPS.length} chips, ${new Set(shots.values()).size} distinct pictures — a chip that draws another chip's stage is a dead chip`).toBe(CHIPS.length);
}

test.describe("the Overlay preview card", () => {
  test("the match panel: no card on the Phone tab; the OBS tab's six chips draw six different pictures; Break draws the org's sponsor; the sponsors hint, not the sample note", async ({ browser }) => {
    test.setTimeout(180_000);
    const { page, close } = await signedIn(browser, rig.ownerEmail);
    try {
      await openFixture(page, rig);
      await expect(streamControl(page), "the rig's org holds streaming.overlay, so the fixture page offers Stream").toHaveCount(1);
      await streamControl(page).click();
      // The Phone tab first: it is the tab the panel opens on, and it carries no card (the OBS tab's link is its OBS-only positive pair).
      await expect(page.getByTestId("stream-tab-phone")).toHaveAttribute("aria-selected", "true");
      await expect(page.getByTestId("overlay-preview-card"), "the Phone tab has no card").toHaveCount(0);
      await expect(page.getByTestId("stream-link"), "the OBS link is not on the Phone tab").toHaveCount(0);

      await page.getByTestId("stream-tab-obs").click();
      await expect(page.getByTestId("stream-link"), "the OBS tab is open").toHaveCount(1);
      const card = page.getByTestId("overlay-preview-card");
      await expect(card, "one card on the OBS tab").toHaveCount(1);
      await expect(card.getByTestId("overlay-preview-frame"), "the OBS tab draws the browser host").toHaveAttribute("data-host", "browser");
      await expect(card.getByText(en("stream.overlayPreview.title"), { exact: true }), "the card is titled").toBeVisible();

      await expectSixDistinctChips(page, "panel");

      // Reconnecting on this host (a browser source: the video is live, the SCORE is stale - R28 as G10 settled it, owner 2026-12-03) is the core's
      // small stale marker (`ovl-stale`, role=status) carrying the score line in the overlay dictionary's words - and no centred card over the picture.
      // The marker is G10 F2's (`core/stale-marker.tsx`, on this branch): this card is red on a tree without it.
      await card.getByTestId("overlay-preview-chip-reconnecting").click();
      const marker = card.getByTestId("overlay-preview-frame").getByTestId("ovl-stale");
      await expect(marker, "Reconnecting draws the stale marker").toHaveCount(1);
      await expect(marker).toHaveAttribute("data-stale", "score");
      await expect(marker).toHaveAttribute("role", "status");
      await expect(marker, "Reconnecting shows the score line").toHaveText(dict(EN_PUBLIC, "overlay.scene.reconnecting.scoreLine"));
      await expect(card.getByTestId("overlay-preview-frame").locator('[data-testid="gs-scene-card"], [data-testid="ovl-slate-card"], [data-testid="cricket-scene-card"]'), "no centred card over the live picture").toHaveCount(0);
      // Break draws the org's own sponsor — the first on-stream card that is not the title — in its tier's card.
      await card.getByTestId("overlay-preview-chip-break").click();
      await expect(card.getByTestId("overlay-preview-frame").getByTestId("ovl-sponsor-card").filter({ hasText: goldName }), "Break draws the gold sponsor, not the title").toBeVisible({ timeout: 30_000 });
      // The footer: the panel's own line, with the link to Sponsors; the club page's sample note is not here.
      const hint = card.getByTestId("overlay-preview-sponsors");
      await expect(hint).toHaveAttribute("data-has-sponsors", "yes");
      await expect(hint.getByTestId("overlay-preview-sponsors-link")).toHaveText(en("stream.overlayPreview.sponsorsLink"));
      await expect(hint.getByTestId("overlay-preview-sponsors-link")).toHaveAttribute("href", `/o/${rig.orgSlug}/sponsors`);
      await expect(card.getByTestId("overlay-preview-sample"), "the sample note is the club page's").toHaveCount(0);
      await expectNoHorizontalScroll(page);
    } finally {
      await close();
    }
  });

  test("the Streaming page: the same card on a sample match with sample sponsors; the sample note, not the hint; the sport switch moves the frame's sport; a viewer sees the same card", async ({ browser }) => {
    test.setTimeout(240_000);
    const { page, close } = await signedIn(browser, rig.ownerEmail);
    try {
      await page.goto(`/o/${rig.orgSlug}/streaming`);
      const club = page.getByTestId("club-score");
      await expect(club).toBeVisible({ timeout: 30_000 });
      await expect(club.locator("h2")).toHaveText(en("streaming.club.heading"));
      const card = club.getByTestId("overlay-preview-card");
      await expect(card, "one card in the section").toHaveCount(1);
      await expect(card.getByTestId("overlay-preview-frame"), "the club page draws the phone host").toHaveAttribute("data-host", "phone");
      await expectSixDistinctChips(page, "club page");

      // The footer is the sample note; the panel's hint is not here.
      await expect(card.getByTestId("overlay-preview-sample")).toHaveText(en("streaming.club.preview.sample"));
      await expect(card.getByTestId("overlay-preview-sponsors"), "the hint is the match panel's").toHaveCount(0);

      // Break draws a SAMPLE sponsor — the first that is not the title — never one of the org's own.
      expect(SAMPLE_SPONSORS.length, "anti-vacuity: the sample sponsors were read from their declaration").toBeGreaterThanOrEqual(2);
      const sample = SAMPLE_SPONSORS.find((s) => s.tier !== "title");
      expect(sample, "the declaration holds a non-title sponsor").toBeTruthy();
      await card.getByTestId("overlay-preview-chip-break").click();
      await expect(card.getByTestId("overlay-preview-frame").getByTestId("ovl-sponsor-card").filter({ hasText: sample!.name }), "Break draws a sample sponsor").toBeVisible({ timeout: 45_000 });
      await expect(card.getByTestId("overlay-preview-frame").getByText(goldName), "the org's own sponsor is not on the club page's frame").toHaveCount(0);

      // The switch: the org has two sports; each chip is a radio and the frame follows. Every sport is walked, so one that
      // fails to draw is a red here rather than a blank card in front of an organiser.
      const sports = club.getByTestId("club-score-sports").getByRole("radio");
      const count = await sports.count();
      expect(count, "the org has two sports, so the switch is offered").toBeGreaterThanOrEqual(2);
      const designs = new Set<string>();
      let walked = 0;
      // Every walk step must be a real SWITCH: the card is keyed by the previewed sport, so choosing the sport the page already
      // previews (the first) is no switch — the same card stays, on the chip the organiser left it on (Break, above). So the walk
      // starts at the second sport and ends back on the first, and the card is moved off Live before each step: "opens on Live"
      // then cannot pass on a card that never remounted. (This loop first ran on CI after the panel test stopped failing ahead
      // of it — serial mode had hidden it — and its first step was that no-op click.)
      const order = [...Array(count).keys()].slice(1).concat(0);
      expect(order.length, "every sport is in the walk, once").toBe(count);
      for (const i of order) {
        const sport = sports.nth(i);
        await club.getByTestId("overlay-preview-chip-result").click();
        await expect(club.getByTestId("overlay-preview-chip-live"), "premise: the card is off Live before the switch").toHaveAttribute("aria-checked", "false");
        await expect(sport, "premise: this sport is not the one previewed, so the click is a switch").toHaveAttribute("aria-checked", "false");
        await sport.click();
        await expect(sport).toHaveAttribute("aria-checked", "true");
        await expect(club.getByTestId("overlay-preview-card"), "a new card per sport").toHaveCount(1);
        await expect(club.getByTestId("overlay-preview-chip-live"), "the new card opens on Live").toHaveAttribute("aria-checked", "true");
        const frame = club.getByTestId("overlay-preview-frame");
        await expect(frame.getByTestId("ovl-preview")).toHaveCount(1);
        // The design that is DRAWN, by its own DOM (each design's own root), against what the engine's
        // table says this sport draws — never `data-design`, which reads "default" for every design.
        const sportKey = (await sport.getAttribute("data-testid"))!.replace("club-score-sport-", "");
        const expected = drawnDesignOf(sportKey);
        await expect(frame.getByTestId(ROOT_OF[expected]), `${sportKey}: draws ${expected}'s own design`).toHaveCount(1);
        for (const other of (Object.keys(ROOT_OF) as DrawnDesign[]).filter((d) => d !== expected)) {
          await expect(frame.getByTestId(ROOT_OF[other]), `${sportKey}: and not ${other}'s`).toHaveCount(0);
        }
        designs.add(expected);
        walked++;
      }
      expect(walked, "every sport walked").toBe(count);
      expect(designs.size, `${count} sports, ${designs.size} designs: cricket draws its own, hockey the clock-and-goal one`).toBeGreaterThanOrEqual(2);
      await expectNoHorizontalScroll(page);
    } finally {
      await close();
    }

    // A member who cannot edit sees the same card: it has no control a viewer must not press.
    const viewerEmail = `delivered+card-viewer-${rig.fixtureId.slice(0, 8)}@resend.dev`;
    await withDb(async (sql) => {
      const [{ id }] = await sql<{ id: string }[]>`
        insert into users (email, display_name, email_verified) values (${viewerEmail}, ${"Card Viewer " + rig.fixtureId.slice(0, 6)}, true) returning id`;
      await sql`insert into org_members (org_id, user_id, role) values (${rig.orgId}, ${id}, 'viewer')`;
    });
    const viewer = await signedIn(browser, viewerEmail);
    try {
      await viewer.page.goto(`/o/${rig.orgSlug}/streaming`);
      const club = viewer.page.getByTestId("club-score");
      await expect(club).toBeVisible({ timeout: 30_000 });
      await expect(club.getByTestId("overlay-preview-card"), "a viewer sees the card").toHaveCount(1);
      await expect(club.getByTestId("overlay-preview-chips").getByRole("radio"), "the same six chips").toHaveText(CHIPS.map((c) => en(c.label)));
      await expect(club.getByTestId("overlay-preview-sample")).toHaveText(en("streaming.club.preview.sample"));
      await viewer.page.getByTestId("overlay-preview-chip-ended").click();
      await expect(viewer.page.getByTestId("overlay-preview-frame"), "a viewer can move the chips").toHaveAttribute("data-chip", "ended");
    } finally {
      await viewer.close();
    }
  });
});
