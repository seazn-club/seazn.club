// R57 (per-sport overlay T4, Step 8; owner 2026-11-30), on the PHONE's page (R53: the phone is the primary host, and
// every proof runs on `host=phone` first): the overlay downloads every on-stream sponsor's logo when the stream starts,
// and again when `sponsors_changed` adds one — so no logo downloads mid-stream and no card airs with a blank logo.
// The code under test is `components/overlay/core/use-sponsor-logo-preload.ts`, called by the core with `faces.plan`.
//
// THE PAGE runs under a THROTTLED profile (Chromium's CDP `Network.emulateNetworkConditions`, `THROTTLE` below, printed
// at the start): a slow download rate and a high latency, so a logo fetched when its card mounts could not be complete
// when the card reaches its hold — asserted as a premise against the declared fold, then measured on the page.
//
// THE LOGOS are files the app itself serves from `public/` (cacheable, no third party in the loop), each under a query
// string unique to the run and the tier so no two sponsors share a URL. NO `page.route` on this page, on purpose:
// Playwright's routing DISABLES the browser's HTTP cache, and the logos' cacheability is the premise the preload relies
// on. That is also why the channel is read off the page's own `data-transport` here rather than through
// `watchFixtureRealtime` (realtime-propagation-kit.ts), whose token-door watch is a `page.route`.
//
// WHAT IS RECORDED IS RECORDED IN THE PAGE, on one clock (`performance.now()`), by an init script that runs before any
// app code: every logo FETCH (Resource Timing — one entry per fetch; an image the document already holds is reused
// without one), every overlay READ (the stage's `fetch`, with the ticked cards its plan carried), and every sponsor
// card — when it mounted, and at the instant it entered `hold` (a MutationObserver callback, a microtask after the
// commit: nothing can load in between) whether its `<img>` was `complete` with a `naturalWidth`.
//
// THE CRICKET MINOR'S COOLDOWN: an over's end is a MINOR break (the engine module's own `naturalBreaks`), and the planner
// thins minors inside `SPONSOR_COOLDOWN_MS` of the last break that had a card, judged on the events' SERVER time
// (`sponsor-plan.ts`; `recordedAt`). Two over ends bowled back to back air ONE sponsor card — stream-overlay.spec.ts
// asserts exactly that — so each over after the first is bowled past the cooldown, in real time. The second sponsor is
// the rotation's next position; the added sponsor's card is made certain by leaving it the ONLY ticked card (an untick
// applies only to breaks not yet assigned), never by predicting the rotation's cycle.
//
// Desktop only (a spec outside e2e/mobile/ runs in the desktop project): the overlay is a 16:9 canvas, never a phone
// layout, and the throttle is Chromium's.
import { createHmac } from "node:crypto";
import { statSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { test, expect, type BrowserContext, type Page } from "@playwright/test";
import { builtinModules } from "@seazn/engine/sports";
import { apiJson, withDb } from "./helpers";
import { PUSH_STEP_MS, seedCricketOverlayFreshOver, sendEvent } from "./overlay-kit";
import { OVERLAY_BRIDGE_BUILD } from "./realtime-propagation-kit";
import { OVERLAY_MOMENT_FOLD_MS, OVERLAY_TOSS_HOLD_MS } from "../src/components/overlay/moment-timing";
import { END_OF_OVER_HOLD_MS } from "../src/lib/overlay-end-of-over";
import { OVERLAY_KEY_PARAM } from "../src/lib/realtime-purpose";
import { SPONSOR_COOLDOWN_MS, SPONSOR_HOLD_MS_BY_SIZE } from "../src/lib/sponsor-plan";
import { SPONSOR_TIERS, type SponsorTier } from "../src/lib/sponsor-tiers";

/** The phone's network, declared ONCE (printed at the start). Bytes per second, as CDP takes them: ~768 kbps down,
 *  ~384 kbps up, and 400 ms on every request — more than the card's fold in (`OVERLAY_MOMENT_FOLD_MS`), so a logo first
 *  asked for when its card mounts cannot have arrived by the card's hold (asserted below). */
const THROTTLE = { latencyMs: 400, downloadBytesPerSec: 96 * 1024, uploadBytesPerSec: 48 * 1024 } as const;

/** One logo per tier, every tier (`SPONSOR_TIERS`): a public file each, so the URLs are the app's own static path. A new
 *  tier without a file here is a type error, never a silently skipped tier. */
const LOGO_FILES = {
  title: "brand/seazn-logo-print-4k.png",
  gold: "brand/seazn-logo-print-cream-4k.png",
  silver: "brand/seazn-logo-print-mono-4k.png",
  partner: "logo-square.png",
} as const satisfies Record<SponsorTier, string>;
/** The sponsor added mid-stream (the `sponsors_changed` half), with a logo no seeded sponsor has. */
const ADDED = { tier: "partner" as SponsorTier, file: "icons/icon-512.png" } as const;
const publicBytes = (file: string): number => statSync(fileURLToPath(new URL(`../public/${file}`, import.meta.url))).size;

// --- Budgets: every wait is a declaration's sum (AGENTS.md class 20), so moving a constant moves its budget. ---------
/** A rig's seed and the browser before the first ball (stream-overlay.spec.ts's sponsor describe's own allowance). */
const SEED_MS = 180_000;
/** One organiser write through the API (a sponsor's create or tick, the dial, the code mint). */
const WRITE_MS = 5_000;
/** One ball through `sendEvent`: the state read and the append, unthrottled (the organiser's context). */
const BALL_MS = 2_000;
/** What the overlay route may weigh on the throttled wire (HTML and every chunk), and the round trips it may take. A page
 *  heavier than this is a goto timeout that names it, never a hang. */
const PAGE_BYTES_ALLOWANCE = 4 * 1024 * 1024;
const PAGE_ROUND_TRIPS = 20;
const LOAD_MS =
  Math.ceil((PAGE_BYTES_ALLOWANCE / THROTTLE.downloadBytesPerSec) * 1_000) + PAGE_ROUND_TRIPS * THROTTLE.latencyMs + 15_000;
/** A pushed change's read, on the throttled wire: the push itself, then the request and its answer. */
const READ_MS = PUSH_STEP_MS + 2 * THROTTLE.latencyMs + 5_000;
/** The end-of-over card double-beats at its own hold (stream-overlay.spec.ts's EOO describe). */
const EOO_CYCLE_MS = (OVERLAY_MOMENT_FOLD_MS * 2 + END_OF_OVER_HOLD_MS) * 2;
/** The rig's toss opener is the queue's first moment: at most one whole showing ahead of the first over's cards. */
const TOSS_CYCLE_MS = OVERLAY_MOMENT_FOLD_MS * 2 + OVERLAY_TOSS_HOLD_MS;
/** An over, from its first ball to its sponsor card's hold: six balls, the read its push brings, the end-of-over card's
 *  two beats, and the sponsor card's fold in. */
const OVER_TO_HOLD_MS = 6 * BALL_MS + READ_MS + EOO_CYCLE_MS + OVERLAY_MOMENT_FOLD_MS + 5_000;
/** Past the cooldown by a margin, so the next over's end is past it on the SERVER's clock too. */
const COOLDOWN_MARGIN_MS = 2_000;

/** The size the sport's engine module DECLARES for a break kind (stream-overlay.spec.ts's `sizeOf`, copied: that spec is
 *  edited in parallel and is no module to import from). */
function sizeOf(sport: string, kind: string): "minor" | "major" {
  const declared = builtinModules.find((m) => m.key === sport)?.naturalBreaks?.kinds.find((k) => k.kind === kind);
  if (declared === undefined) throw new Error(`${sport} declares no "${kind}" break`);
  return declared.size;
}

/** What the init script keeps in the page, on the page's own clock. */
type PageRecord = {
  /** One entry per logo FETCH (Resource Timing), by path + query. */
  fetches: { url: string; start: number; end: number }[];
  /** One entry per overlay read: when it was asked, when it answered, and the ticked cards its plan carried. */
  reads: { start: number; end: number | null; ticked: { id: string; tier: string; logoUrl: string | null }[] | null }[];
  /** One entry per sponsor card element: when it mounted (and its logo then), and its `hold` entry's reading. */
  cards: {
    seenAt: number;
    seenSrc: string | null;
    tier: string | null;
    holdAt: number | null;
    src: string | null;
    complete: boolean | null;
    naturalWidth: number | null;
  }[];
};

/** The in-page recorder. Serialised by `addInitScript`: self-contained, runs before any of the app's code. */
function installRecorder(arg: { logoKeys: string[]; readPath: string }): void {
  const rec: PageRecord = { fetches: [], reads: [], cards: [] };
  (window as unknown as { __r57: PageRecord }).__r57 = rec;
  const keyOf = (href: string): string => {
    try {
      const u = new URL(href, location.href);
      return u.pathname + u.search;
    } catch {
      return href;
    }
  };
  const logos = new Set(arg.logoKeys);

  // Logo fetches. The buffer is widened so a long page never stops reporting.
  performance.setResourceTimingBufferSize(100_000);
  new PerformanceObserver((list) => {
    for (const e of list.getEntries() as PerformanceResourceTiming[]) {
      const url = keyOf(e.name);
      if (logos.has(url)) rec.fetches.push({ url, start: e.startTime, end: e.responseEnd });
    }
  }).observe({ type: "resource", buffered: true });

  // Overlay reads: the stage's own `fetch`, wrapped before it is first called. The app's response is returned as is; a
  // clone is read for the plan.
  const real = window.fetch.bind(window);
  window.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
    const href = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const pending = real(input, init);
    // `keyOf` never throws, so the recorder can never break the app's own request.
    if (keyOf(href).split("?")[0] !== arg.readPath) return pending;
    const read: PageRecord["reads"][number] = { start: performance.now(), end: null, ticked: null };
    rec.reads.push(read);
    return pending.then((res) => {
      read.end = performance.now();
      res
        .clone()
        .json()
        .then((body: { data?: { sponsorPlan?: { cards?: { id: string; tier: string; logoUrl: string | null; onStream: boolean }[] } | null } }) => {
          read.ticked = (body.data?.sponsorPlan?.cards ?? [])
            .filter((c) => c.onStream === true)
            .map((c) => ({ id: c.id, tier: c.tier, logoUrl: c.logoUrl === null ? null : keyOf(c.logoUrl) }));
        })
        .catch(() => {});
      return res;
    });
  };

  // Sponsor cards: mount, and the instant of the hold.
  const seen = new WeakMap<Element, PageRecord["cards"][number]>();
  const scan = () => {
    const now = performance.now();
    document.querySelectorAll('[data-testid="ovl-sponsor-card"]').forEach((el) => {
      const img = el.querySelector<HTMLImageElement>("img.ovl-sponsor-logo");
      let card = seen.get(el);
      if (card === undefined) {
        card = {
          seenAt: now,
          seenSrc: img === null ? null : keyOf(img.getAttribute("src") ?? ""),
          tier: el.getAttribute("data-tier"),
          holdAt: null,
          src: null,
          complete: null,
          naturalWidth: null,
        };
        seen.set(el, card);
        rec.cards.push(card);
      }
      if (card.holdAt === null && el.getAttribute("data-phase") === "hold") {
        card.holdAt = now;
        card.src = img === null ? null : keyOf(img.getAttribute("src") ?? "");
        card.complete = img === null ? null : img.complete;
        card.naturalWidth = img === null ? null : img.naturalWidth;
      }
    });
  };
  new MutationObserver(scan).observe(document, { subtree: true, childList: true, attributes: true, attributeFilter: ["data-phase"] });
}

const pull = (page: Page): Promise<PageRecord> => page.evaluate(() => (window as unknown as { __r57: PageRecord }).__r57);
const holdsOf = (r: PageRecord) => r.cards.filter((c) => c.holdAt !== null);
const fetchesOf = (r: PageRecord, url: string) => r.fetches.filter((f) => f.url === url);

/** The phone's overlay key for the fixture's ACTIVE match code — sponsors-edge-cases.spec.ts's `phoneOverlayPage`
 *  recipe, copied (the server's `phoneOverlayKeyFor`, server/overlay/phone-overlay-key.ts, is `server-only`):
 *  HMAC-SHA256(AUTH_SECRET, `overlay-phone:code:<code id>`), its first 16 bytes as base64url. A derivation that drifted
 *  from the server's is a refused page (no `ovl-root`), never a pass. */
async function phoneKeyOf(fixtureId: string): Promise<string> {
  const secret = process.env.AUTH_SECRET;
  if (!secret) throw new Error("AUTH_SECRET must be set for the phone's overlay key (the server and this runner share it)");
  const [code] = await withDb((sql) => sql<{ id: string }[]>`select id from fixture_stream_codes where fixture_id = ${fixtureId} and ended_at is null`);
  expect(code, "premise: the fixture holds an active match code").toBeTruthy();
  return createHmac("sha256", secret).update(`overlay-phone:code:${code!.id}`).digest().subarray(0, 16).toString("base64url");
}

test.describe("R57: the phone's sponsor logos download at the stream's start, never mid-stream", () => {
  test("cricket, every tier ticked, Busy, a throttled host=phone page: each logo is fetched once before the first card, every card holds a loaded logo, and a sponsor added mid-stream is fetched at the nudge's read before its first card", async ({
    browser,
    browserName,
  }) => {
    expect(browserName, "premise: the throttle is Chromium's CDP (Network.emulateNetworkConditions)").toBe("chromium");
    const seededFiles = SPONSOR_TIERS.map((tier) => ({ tier, file: LOGO_FILES[tier], bytes: publicBytes(LOGO_FILES[tier]) }));
    const addedBytes = publicBytes(ADDED.file);
    const allBytes = seededFiles.reduce((s, l) => s + l.bytes, 0) + addedBytes;
    /** Every logo on the throttled wire at once, with a request's latency each. */
    const LOGOS_MS = Math.ceil((allBytes / THROTTLE.downloadBytesPerSec) * 1_000) + (seededFiles.length + 1) * THROTTLE.latencyMs + 10_000;
    const WRITES = 2 * (SPONSOR_TIERS.length + 1) + 2 + SPONSOR_TIERS.length;
    // The seed; the writes; the page and its logos; the first over (behind the toss opener); two cooldowns, each followed
    // by an over to its card's hold; the added sponsor's read; and a minute's slack.
    test.setTimeout(
      SEED_MS + WRITES * WRITE_MS + LOAD_MS + LOGOS_MS + TOSS_CYCLE_MS + 3 * OVER_TO_HOLD_MS +
        2 * (SPONSOR_COOLDOWN_MS + COOLDOWN_MARGIN_MS) + READ_MS + LOGOS_MS + 60_000,
    );
    const throttleLine =
      `latency ${THROTTLE.latencyMs} ms, down ${THROTTLE.downloadBytesPerSec} B/s, up ${THROTTLE.uploadBytesPerSec} B/s` +
      ` (logos ${seededFiles.map((l) => `${l.tier} ${l.bytes} B`).join(", ")}, added ${addedBytes} B)`;
    console.log(`R57 throttle: ${throttleLine}`);
    test.info().annotations.push({ type: "throttle", description: throttleLine });

    // Premises, from declarations: the break is the engine's minor, and the throttle is slow enough that a logo first
    // asked for at a card's mount cannot have arrived by its hold (a request's latency alone outlasts the fold in).
    const size = sizeOf("cricket", "over_end");
    expect(size, "premise: an over's end is a MINOR break (so the cooldown applies)").toBe("minor");
    const holdMs = SPONSOR_HOLD_MS_BY_SIZE[size];
    expect(THROTTLE.latencyMs, "premise: one request's latency outlasts the card's fold in").toBeGreaterThan(OVERLAY_MOMENT_FOLD_MS);

    const owner = await browser.newContext({ storageState: { cookies: [], origins: [] } });
    const ownerPage = await owner.newPage();
    let phone: BrowserContext | null = null;
    try {
      const { rig, striker, nonStriker, bowler } = await seedCricketOverlayFreshOver(ownerPage);
      // Law 17.6: a bowler never bowls two overs running — the second over's is another of the fielding side.
      const [other] = await withDb((sql) => sql<{ person_id: string }[]>`
        select person_id from entrant_members where entrant_id = ${rig.awayEntrantId} and person_id <> ${bowler} order by person_id limit 1`);
      expect(other, "premise: the fielding side has a second bowler").toBeTruthy();
      // The roster nudge reaches an `in_play` fixture (or one with a live session): server/sponsors/overlay-nudge.ts.
      const [fx] = await withDb((sql) => sql<{ status: string }[]>`select status from fixtures where id = ${rig.fixtureId}`);
      expect(fx?.status, "premise: the started fixture is in_play, so a roster write nudges its overlay").toBe("in_play");

      const tag = rig.fixtureId.slice(0, 8);
      const logoKey = (file: string, who: string) => `/${file}?r57=${tag}-${who}`;
      const seeded = seededFiles.map((l) => ({ ...l, name: `R57 ${l.tier} ${tag}`, logo: logoKey(l.file, l.tier), id: "" }));
      const added = { ...ADDED, name: `R57 added ${tag}`, logo: logoKey(ADDED.file, "added"), id: "" };
      const seededLogos = seeded.map((s) => s.logo);
      expect(new Set(seededLogos).size, "anti-vacuity: at least two seeded logo URLs, all distinct").toBe(seeded.length);
      expect(seeded.length, "anti-vacuity: at least two seeded logo URLs").toBeGreaterThanOrEqual(2);
      expect(seededLogos, "the added sponsor's logo is one no seeded sponsor has").not.toContain(added.logo);
      // The logos are the app's own and cacheable: served 200 as images, never `no-store`.
      for (const logo of [...seededLogos, added.logo]) {
        const res = await ownerPage.request.get(logo);
        const cacheControl = res.headers()["cache-control"] ?? "(none)";
        console.log(`R57 logo ${logo}: ${res.status()} ${res.headers()["content-type"]} cache-control ${cacheControl}`);
        expect(res.status(), `${logo} is served`).toBe(200);
        expect(res.headers()["content-type"] ?? "", `${logo} is an image`).toMatch(/^image\//);
        expect(cacheControl, `${logo} is cacheable`).not.toMatch(/no-store/);
        await res.dispose();
      }

      // The organiser's writes (stream-overlay.spec.ts's `sponsorsOn`, copied: each sponsor created OFF the stream, then
      // ticked; then the dial to Busy) — every tier, each with its logo.
      const sponsorsUrl = `/api/v1/orgs/${rig.orgId}/sponsors`;
      const create = async (s: { name: string; tier: SponsorTier; logo: string }): Promise<string> => {
        const made = await apiJson<{ id: string; on_stream: boolean }>(ownerPage.request, sponsorsUrl, "POST", {
          name: s.name,
          tier: s.tier,
          logo_path: s.logo,
        });
        expect(made.status, `create ${s.name}: ${JSON.stringify(made.error)}`).toBe(201);
        expect(made.data!.on_stream, "a created sponsor starts off the stream").toBe(false);
        return made.data!.id;
      };
      const tick = async (id: string, onStream: boolean) => {
        const res = await apiJson<{ on_stream: boolean }>(ownerPage.request, `${sponsorsUrl}/${id}`, "PATCH", { on_stream: onStream });
        expect(res.data?.on_stream, `tick ${id} ${onStream}`).toBe(onStream);
      };
      for (const s of seeded) {
        s.id = await create(s);
        await tick(s.id, true);
      }
      const dial = await apiJson(ownerPage.request, `/api/v1/orgs/${rig.orgId}/sponsor-stream-settings`, "PUT", {
        competitionId: null,
        enabled: true,
        frequency: "busy",
      });
      expect(dial.status, "the dial to Busy").toBe(200);
      // The phone's door: the fixture's match code (the Phone tab's mint), then its key.
      const minted = await apiJson(ownerPage.request, `/api/v1/fixtures/${rig.fixtureId}/stream-code`, "POST");
      expect(minted.status, `the match code is minted: ${JSON.stringify(minted.error)}`).toBe(200);
      const key = await phoneKeyOf(rig.fixtureId);

      // --- The phone's page, throttled, opened before any scoring.
      phone = await browser.newContext({ viewport: { width: 1920, height: 1080 }, storageState: { cookies: [], origins: [] } });
      const page = await phone.newPage();
      const cdp = await phone.newCDPSession(page);
      await cdp.send("Network.enable");
      await cdp.send("Network.emulateNetworkConditions", {
        offline: false,
        latency: THROTTLE.latencyMs,
        downloadThroughput: THROTTLE.downloadBytesPerSec,
        uploadThroughput: THROTTLE.uploadBytesPerSec,
      });
      const readPath = `/api/v1/public/fixtures/${rig.fixtureId}/overlay`;
      await page.addInitScript(installRecorder, { logoKeys: [...seededLogos, added.logo], readPath });
      const opened = await page.goto(`/overlay/fixtures/${rig.fixtureId}?host=phone&${OVERLAY_KEY_PARAM}=${encodeURIComponent(key)}`, {
        waitUntil: "domcontentloaded",
        timeout: LOAD_MS,
      });
      expect(opened?.status(), "the phone door opens the page").toBe(200);
      const root = page.getByTestId("ovl-root");
      await expect(root, "the phone's page drew").toHaveCount(1, { timeout: LOAD_MS });
      // The cards this test records are cricket's own design's (T6b step 5: `designs/cricket/sponsor-looks.tsx`, the same
      // `ovl-sponsor-card` / `data-phase` / `img.ovl-sponsor-logo` contract as the legacy card, which is why the recorder
      // above reads both). Without this the test would pass on whichever design drew — the seam proven by a fixture.
      await expect(page.getByTestId("cricket-design"), "the page under test draws cricket's own design").toHaveCount(1, { timeout: LOAD_MS });
      // The channel, read off the page itself (no `page.route` here — see the header). No poll since T2: without a
      // channel nothing reaches the page after its first read. Required on a bridge build; otherwise declared.
      const joinUntil = Date.now() + LOAD_MS;
      let transport: string | null = null;
      while (Date.now() < joinUntil) {
        transport = await root.getAttribute("data-transport");
        if (transport === "realtime" || transport === "bridge") break;
        await page.waitForTimeout(250);
      }
      if (transport !== "realtime" && transport !== "bridge") {
        expect(OVERLAY_BRIDGE_BUILD, `the phone's page never joined a channel (data-transport ${transport}); a bridge build must`).toBe(false);
        test.info().annotations.push({ type: "realtime-unavailable", description: `data-transport ${transport}` });
        test.skip(true, "no realtime channel on the phone's page (declared above): a roster write or a ball could never reach it");
      }

      // --- The stream's start: every seeded logo's preload has answered.
      await expect
        .poll(async () => {
          const r = await pull(page);
          return seeded.filter((s) => fetchesOf(r, s.logo).some((f) => f.end > 0)).length;
        }, { message: "every seeded logo's preload response finished", timeout: LOGOS_MS })
        .toBe(seeded.length);
      const atStart = await pull(page);
      for (const s of seeded) {
        const [f] = fetchesOf(atStart, s.logo);
        console.log(`R57 preload ${s.tier}: start ${f!.start.toFixed(0)} ms, ${(f!.end - f!.start).toFixed(0)} ms on the wire`);
        // The throttle took: a fetch that answered inside the fold could also have answered inside a card's fold in.
        expect(f!.end - f!.start, `the throttle holds ${s.tier}'s logo longer than a card's fold in`).toBeGreaterThan(OVERLAY_MOMENT_FOLD_MS);
      }
      // The preload set is the seeded on-stream set: the page's first read carried every tier, each with its logo.
      const firstRead = atStart.reads.find((r) => r.ticked !== null);
      expect(firstRead, "anti-vacuity: the page's read was recorded").toBeTruthy();
      expect(new Set(firstRead!.ticked!.map((c) => c.tier)), "every tier is ticked on the served plan").toEqual(new Set(SPONSOR_TIERS));
      expect(new Set(firstRead!.ticked!.map((c) => c.logoUrl)), "each with its seeded logo").toEqual(new Set(seededLogos));

      const over = async (n: number, pair: [string, string], by: string): Promise<number> => {
        for (let ballInOver = 1; ballInOver <= 6; ballInOver += 1) {
          await sendEvent(ownerPage.request, rig.fixtureId, "cricket.ball", {
            over: n, ballInOver, striker: pair[0], nonStriker: pair[1], bowler: by, runs: { bat: 0 },
          });
        }
        return Date.now();
      };
      const waitPast = async (deadline: number) => {
        const ms = deadline - Date.now();
        if (ms > 0) await page.waitForTimeout(ms);
      };
      const holdCount = async () => holdsOf(await pull(page)).length;

      // --- Over 1: its end-of-over card, then a sponsor card (behind the toss opener at most).
      const firstOverAt = await over(0, [striker, nonStriker], bowler);
      await expect
        .poll(holdCount, { message: "over 1's sponsor card reaches its hold", timeout: TOSS_CYCLE_MS + OVER_TO_HOLD_MS })
        .toBeGreaterThanOrEqual(1);
      // --- Over 2, past the cooldown (the batters changed ends, Law 17.1; another bowler, Law 17.6).
      await waitPast(firstOverAt + SPONSOR_COOLDOWN_MS + COOLDOWN_MARGIN_MS);
      const secondOverAt = await over(1, [nonStriker, striker], other!.person_id);
      expect(secondOverAt - firstOverAt, "premise: the second over's end is past the cooldown").toBeGreaterThanOrEqual(SPONSOR_COOLDOWN_MS);
      await expect.poll(holdCount, { message: "over 2's sponsor card reaches its hold", timeout: OVER_TO_HOLD_MS }).toBeGreaterThanOrEqual(2);
      // Its whole showing, so the card is gone before the roster changes under it.
      await page.waitForTimeout(holdMs + 2 * OVERLAY_MOMENT_FOLD_MS);

      const afterTwo = await pull(page);
      const holds = holdsOf(afterTwo);
      const firstHoldAt = Math.min(...holds.map((c) => c.holdAt!));
      expect(new Set(holds.map((c) => c.src)).size, "two DISTINCT sponsors' cards aired (by their logos)").toBeGreaterThanOrEqual(2);
      for (const s of seeded) {
        const fetched = fetchesOf(afterTwo, s.logo);
        expect(fetched, `${s.tier}'s logo was fetched exactly once`).toHaveLength(1);
        expect(fetched[0]!.start, `${s.tier}'s logo: ZERO fetches after the first card's hold`).toBeLessThan(firstHoldAt);
      }

      // --- `sponsors_changed`: a sponsor with a new logo is created and ticked mid-stream.
      added.id = await create(added);
      const tickedAt = await page.evaluate(() => performance.now());
      await tick(added.id, true);
      await expect
        .poll(async () => fetchesOf(await pull(page), added.logo).filter((f) => f.end > 0).length, {
          message: "the added sponsor's logo is fetched once the nudge's read brings its card",
          timeout: READ_MS + LOGOS_MS,
        })
        .toBeGreaterThanOrEqual(1);
      const afterAdd = await pull(page);
      const [addedFetch, ...addedExtra] = fetchesOf(afterAdd, added.logo);
      expect(addedExtra, "the added logo was fetched exactly once").toHaveLength(0);
      const carrying = afterAdd.reads
        .filter((r) => r.end !== null && r.ticked?.some((c) => c.id === added.id))
        .sort((a, b) => a.end! - b.end!)[0];
      // The page has no poll (T2): every read after the load is a push's, and none could carry the card before the tick
      // committed — so the first read that carries it is the nudge's. (Not "asked after `tickedAt`": the create's own
      // nudge read may be asked just before the tick and answered just after its commit, carrying the card legitimately.)
      expect(carrying, "a read carried the added sponsor's card").toBeTruthy();
      expect(addedFetch!.start, "the added logo was not fetched before the tick").toBeGreaterThan(tickedAt);
      expect(addedFetch!.start, "the added logo was fetched after the read that first carried its card answered").toBeGreaterThanOrEqual(carrying!.end!);
      expect(
        afterAdd.reads.filter((r) => r.end !== null && r.end > carrying!.end! && r.end < addedFetch!.start),
        "and no later read answered before the fetch began: it is that read's",
      ).toHaveLength(0);

      // The added sponsor is left the ONLY ticked card, so the next eligible break can only be its (no cycle predicted).
      for (const s of seeded) await tick(s.id, false);
      await expect
        .poll(async () => {
          const reads = (await pull(page)).reads.filter((r) => r.ticked !== null);
          return reads.at(-1)?.ticked?.map((c) => c.id) ?? null;
        }, { message: "the page read the roster with the added sponsor alone ticked", timeout: SPONSOR_TIERS.length * WRITE_MS + READ_MS })
        .toEqual([added.id]);

      // --- Over 3, past the cooldown from over 2 (ends changed again; the first bowler may bowl again, Law 17.6).
      await waitPast(secondOverAt + SPONSOR_COOLDOWN_MS + COOLDOWN_MARGIN_MS);
      const thirdOverAt = await over(2, [striker, nonStriker], bowler);
      expect(thirdOverAt - secondOverAt, "premise: the third over's end is past the cooldown").toBeGreaterThanOrEqual(SPONSOR_COOLDOWN_MS);
      await expect
        .poll(async () => holdsOf(await pull(page)).filter((c) => c.src === added.logo).length, {
          message: "the added sponsor's card reaches its hold",
          timeout: OVER_TO_HOLD_MS,
        })
        .toBeGreaterThanOrEqual(1);

      // --- The whole stream, read once.
      const end = await pull(page);
      const allHolds = holdsOf(end);
      const addedCard = end.cards.filter((c) => c.seenSrc === added.logo).sort((a, b) => a.seenAt - b.seenAt)[0];
      expect(addedCard, "the added sponsor's card mounted").toBeTruthy();
      expect(addedFetch!.start, "the added logo was fetched BEFORE its sponsor's first card mounted").toBeLessThan(addedCard!.seenAt);
      expect(fetchesOf(end, added.logo), "and still exactly once, after its card aired").toHaveLength(1);
      for (const s of seeded) {
        const fetched = fetchesOf(end, s.logo);
        expect(fetched, `${s.tier}'s logo: still exactly one fetch at the stream's end`).toHaveLength(1);
        expect(fetched[0]!.start, `${s.tier}'s logo: ZERO fetches after the first card's hold`).toBeLessThan(firstHoldAt);
      }
      const known = new Set([...seededLogos, added.logo]);
      for (const [i, c] of allHolds.entries()) {
        const what = `card ${i + 1} (${c.tier}, ${c.src})`;
        expect(known.has(c.src ?? ""), `${what} draws a seeded or added logo, never the letter plate`).toBe(true);
        expect(c.complete, `${what}: its <img> is complete at its hold`).toBe(true);
        expect(c.naturalWidth ?? 0, `${what}: and decoded (naturalWidth > 0), never a blank logo`).toBeGreaterThan(0);
      }

      const counts = `seeded logos ${seeded.length}, cards held ${allHolds.length}, logo fetches ${end.fetches.length}, reads ${end.reads.length}`;
      console.log(`R57 checked: ${counts}`);
      test.info().annotations.push({ type: "checked", description: counts });
      expect(seeded.length, "anti-vacuity: seeded logo URLs").toBeGreaterThanOrEqual(2);
      expect(allHolds.length, "anti-vacuity: cards observed (two seeded sponsors' and the added one's)").toBeGreaterThanOrEqual(3);
      expect(end.fetches.length, "anti-vacuity: logo fetches recorded").toBeGreaterThan(0);
      expect(end.reads.length, "anti-vacuity: overlay reads recorded").toBeGreaterThan(0);
    } finally {
      await phone?.close();
      await owner.close();
    }
  });
});
