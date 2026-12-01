// Sponsor airtime, web plan T6 Step 6 (D19, P15) — THE PHONE'S SHOWINGS AND PROOFS, through the served routes, on the
// sponsor's report in a real browser. Run by CI only (e2e.yml; a spec outside e2e/mobile/ runs desktop-only).
//
// What is real: a fresh Pro org's fixture, its stream code from the organiser's own mint (`POST …/stream-code`), the phone's
// claim through the REAL beat route (the pairing), the phone overlay page's key read off the REAL descriptor's `overlayUrl`
// (`server/usecases/capture-phone.ts` `overlayOf`, the one producer of that key), the REAL airing route
// (`POST /api/v1/public/fixtures/{id}/overlay/airings`, the page's own `sponsorLine` lines), the REAL proof route
// (`POST /api/v1/capture/codes/{code}/sponsor-proofs`, the code's tok), a report link from the REAL organiser API, and the
// page `/r/sponsor/[token]` opened with no login.
//
// What is seeded by SQL, and why: the SESSION. A passthrough session going live needs a phone publishing to a stream slot
// of the fake ingest's shared pool (stream-slot-pool.ts) and the relay's own Machine; the row is the producer's output, and
// the session's rules are proved in vitest. It is ended as soon as the writes are in (a shared server must not keep it live).
//
// Three cards, each 8 s on air, two minutes apart, all inside the broadcast and in the past:
//   A  proof with no picture, 6 s in the video   -> 201; counts 6 s and reads "Not proven"
//   B  proof with no picture, 0 in the video     -> 201; listed, reads "Not in the video — not counted", counts nothing
//   C  proof WITH a picture, 5 s in the video    -> 201 where storage exists (then "Proven…" with its picture). On CI's
//      stub storage it answers 503 `unavailable`: then NO frame row exists for C (F5, end to end), the case is annotated
//      `not driven`, and C's phone frame row is seeded by SQL with a path and 5 s in the video so the "Proven…" LABEL is
//      asserted — never the picture (sponsors-journey.spec.ts's `frameStored` pattern).
// Expected figures are T3's rule table worked by hand: timesShown 2 (A and C), on screen 6 + 5 = 11 s, three cards listed.
// Web plan T7: then the signed-in ORGANISER opens the same showings in the hub (the Overview row's Showings link), sees the
// same verdict labels, picks another period inside the panel (it stays open) and goes Back (the period kept).
// Owner ruling R71: a VIEWER of the org opens the same panel and sees every showing, with the neutral managers-only box in
// place of each picture (no picture, no "No picture" claim).
// T7 review m4: the sponsor is then DELETED while its panel is open; the next read says the link opens nothing, and the
// Overview's deleted row opens owner ruling R66's state (the same labels, the deleted note, no picture and no picture box).
// Copy is read from the dictionary the page renders from, never retyped.
//
// ONE SPORT, on purpose: the two airing shapes a phone can carry (a carousel scene id; a declared break's id) are swept per
// sport through the same routes in vitest (server/sponsors/__tests__/report-phone-seam.test.ts); this file proves the
// served routes and the browser, which read no sport. Generic airs its sponsors on the carousel, so its card is a scene id.
import { readFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { fileURLToPath } from "node:url";
import { expect, test, type Page } from "@playwright/test";
import sharp from "sharp";
import { TAG, addEntrantsViaApi, apiJson, createStageAndGenerate, expectNoHorizontalScroll, withDb } from "./helpers";
import { fakeCapturePhone, newPhoneRequest, QR_KEYS, type CaptureQr } from "./helpers/fake-capture-phone";
import { signInAs } from "./overlay-kit";
import { SIGNAL_SPONSOR_END, SIGNAL_SPONSOR_START, sponsorLine } from "../src/lib/overlay-compositor";
import { OVERLAY_KEY_PARAM } from "../src/lib/realtime-purpose";
import { sceneMomentId } from "../src/lib/sponsor-moment-id";
import { fmtOnScreen, isoDay, overviewRowKey, reportLinkPath } from "../src/lib/sponsor-report";
import { CAROUSEL_STYLE } from "../src/components/overlay/sponsor-card";
import { SPONSOR_CAROUSEL_SCENES } from "../src/components/overlay/overlay-scenes";

const UI: Record<string, string> = JSON.parse(readFileSync(fileURLToPath(new URL("../src/dictionaries/en/ui.json", import.meta.url)), "utf8"));
const ui = (key: string, vars: Record<string, string | number> = {}): string => {
  const v = UI[key];
  if (v === undefined) throw new Error(`en/ui.json has no ${key}`);
  return v.replace(/\{(\w+)\}/g, (_, k: string) => String(vars[k] ?? `{${k}}`));
};

const SEC = 1000;
const MIN = 60 * SEC;
const DAY = 86_400_000;
const ON_AIR_MS = 8 * SEC;
const EMPTY_JAR = { cookies: [], origins: [] };

/** A fresh Pro org (parallel-safe: the shared Pro org is never touched), signed in on `page`, with one generic fixture. */
async function seedOrgWithFixture(page: Page): Promise<{ orgId: string; userId: string; fixtureId: string; tag: string }> {
  const tag = `${TAG}-${randomBytes(4).toString("hex")}`;
  const email = `delivered+airtime-${tag}@resend.dev`;
  const { orgId, userId } = await withDb(async (sql) => {
    const [{ id: uid }] = await sql<{ id: string }[]>`
      insert into users (email, display_name, email_verified) values (${email}, ${"Airtime Owner " + tag}, true) returning id`;
    const [{ id: oid }] = await sql<{ id: string }[]>`
      insert into organizations (name, slug, status, created_by) values (${"Airtime " + tag}, ${`airtime-${tag}`}, 'active', ${uid}) returning id`;
    await sql`insert into org_members (org_id, user_id, role) values (${oid}, ${uid}, 'owner')`;
    const [{ id: subId }] = await sql<{ id: string }[]>`
      insert into subscriptions (owner_user_id, plan_key, status) values (${uid}, 'pro', 'active') returning id`;
    await sql`update organizations set subscription_id = ${subId} where id = ${oid}`;
    return { orgId: oid, userId: uid };
  });
  await signInAs(page, email);
  const comp = await apiJson<{ id: string }>(page.request, "/api/v1/competitions", "POST", {
    ends_on: "2030-12-31", name: `Airtime ${tag}`, visibility: "private",
  });
  expect(comp.status, JSON.stringify(comp.error)).toBeLessThan(300);
  const div = await apiJson<{ id: string }>(page.request, `/api/v1/competitions/${comp.data!.id}/divisions`, "POST", {
    name: "Open", sport_key: "generic", variant_key: "score", config: { points: { w: 3, d: 1, l: 0 }, progressScore: false },
  });
  expect(div.status, JSON.stringify(div.error)).toBeLessThan(300);
  expect((await addEntrantsViaApi(page.request, div.data!.id, [`Asha ${tag}`, `Bala ${tag}`])).ids).toHaveLength(2);
  const { fixtureIds } = await createStageAndGenerate(page.request, div.data!.id);
  expect(fixtureIds.length, "premise: two entrants seat one fixture").toBe(1);
  return { orgId, userId, fixtureId: fixtureIds[0]!, tag };
}

/** The card's start or end as the page's own line builder writes it, as the JSON object the report queue posts. */
function wire(line: string): Record<string, unknown> {
  const space = line.indexOf(" ");
  const signal = line.slice(0, space);
  expect([SIGNAL_SPONSOR_START, SIGNAL_SPONSOR_END], "premise: a sponsor line").toContain(signal);
  return { kind: signal === SIGNAL_SPONSOR_START ? "start" : "end", ...(JSON.parse(line.slice(space + 1)) as object) };
}

test("a phone's three showings and their proofs reach the sponsor's report: proven, not proven, not in the video (listed, never counted)", async ({ page, browser }) => {
  test.setTimeout(180_000);
  const rig = await seedOrgWithFixture(page);
  const origin = new URL(page.url()).origin;

  // THE MINT: the organiser's own stream code (the QR the panel paints).
  const minted = await apiJson<{ qr: CaptureQr }>(page.request, `/api/v1/fixtures/${rig.fixtureId}/stream-code`, "POST");
  expect(minted.status, JSON.stringify(minted.error)).toBe(200);
  const q = minted.data!.qr;
  const qrText = JSON.stringify(Object.fromEntries(QR_KEYS.map((k) => [k, q[k]])));

  // THE PHONE: cookie-less, Bearer tok only; it claims the slot through the REAL beat route (the pairing), never keeps beating.
  const phoneRequest = await newPhoneRequest(origin);
  const phone = await fakeCapturePhone(page, phoneRequest, { qrText });
  let sid: string | null = null;
  try {
    const claimed = await phone.claim("new");
    expect(claimed.status, `the claim beat: ${JSON.stringify(claimed.refusal)}`).toBe(200);
    // The overlay page's key, read off the descriptor's overlayUrl — the one producer of that key.
    const descriptor = await phone.get();
    expect(descriptor.status, JSON.stringify(descriptor.refusal)).toBe(200);
    expect(descriptor.ok!.scoreSource, "premise: a phone session's phone draws the overlay").toBe("phone");
    expect(descriptor.ok!.overlayUrl, "premise: the descriptor names the phone's overlay page").toBeTruthy();
    const overlayUrl = new URL(descriptor.ok!.overlayUrl!);
    expect(overlayUrl.pathname).toBe(`/overlay/fixtures/${rig.fixtureId}`);
    expect(overlayUrl.searchParams.get("host")).toBe("phone");
    const key = overlayUrl.searchParams.get(OVERLAY_KEY_PARAM);
    expect(key, "the page's key rides its url").toBeTruthy();

    // THE SESSION (SQL, see the header): passthrough, live for half an hour, through this code's pairing.
    const [db] = await withDb((sql) => sql<{ now: Date }[]>`select now() as now`);
    const now = db!.now.getTime();
    sid = await withDb(async (sql) => {
      const [pairing] = await sql<{ id: string }[]>`
        select p.id from fixture_stream_pairings p join fixture_stream_codes c on c.id = p.code_id
         where c.code = ${q.code} and p.phone = ${phone.id} order by p.claimed_at desc limit 1`;
      expect(pairing, "premise: the claim wrote the pairing").toBeTruthy();
      const [target] = await sql<{ id: string }[]>`
        insert into org_stream_targets (org_id, kind, label, rtmp_enc)
        values (${rig.orgId}, 'youtube', ${"Airtime " + rig.tag}, ${Buffer.from("not-a-real-envelope")}) returning id`;
      const [s] = await sql<{ id: string }[]>`
        insert into fixture_stream_sessions (fixture_id, org_id, mode, state, target_id, created_by, sport_key, competition_id,
                                             division_id, entitlement_via_override, pairing_id, live_at)
        select f.id, ${rig.orgId}, 'passthrough', 'live', ${target!.id}, ${rig.userId}, d.sport_key, d.competition_id, f.division_id,
               true, ${pairing!.id}, ${new Date(now - 30 * MIN)}
          from fixtures f join divisions d on d.id = f.division_id where f.id = ${rig.fixtureId}
        returning id`;
      return s!.id;
    });

    // THE SPONSOR, through the organiser's API.
    const made = await apiJson<{ id: string }>(page.request, `/api/v1/orgs/${rig.orgId}/sponsors`, "POST", {
      name: "Harbourside Timber", tier: "gold", url: "https://harbourside.example/",
    });
    expect(made.status, JSON.stringify(made.error)).toBe(201);
    const sponsorId = made.data!.id;

    // THE PAGE'S REPORT: three carousel cards, each a start and an end, through the REAL airing route with the page's key.
    const scene = SPONSOR_CAROUSEL_SCENES[0]!;
    const cards = [0, 1, 2].map((n) => ({ momentId: sceneMomentId(scene, 7_000 + n), start: new Date(now - (6 - 2 * n) * MIN) }));
    const items = cards.flatMap((c) => [
      wire(sponsorLine("start", { momentId: c.momentId, cardId: sponsorId, style: CAROUSEL_STYLE, source: "scene", breakKind: null, at: c.start.toISOString() })),
      wire(sponsorLine("end", { momentId: c.momentId, at: new Date(c.start.getTime() + ON_AIR_MS).toISOString(), cutShort: false })),
    ]);
    const aired = await phoneRequest.post(`/api/v1/public/fixtures/${rig.fixtureId}/overlay/airings`, {
      headers: { Authorization: `Bearer ${key}` }, data: { items },
    });
    expect(aired.status(), await aired.text()).toBe(200);
    expect(await aired.json(), "every start and end written").toEqual({ written: 6, refused: 0, why: [] });

    // THE PHONE'S PROOFS, one per card, through the REAL proof route with the code's tok.
    const proof = (i: number, p: { inVideoMs: number; image: string | null }) =>
      phoneRequest.post(`/api/v1/capture/codes/${q.code}/sponsor-proofs`, {
        headers: { Authorization: `Bearer ${q.tok}` },
        data: { sid, momentId: cards[i]!.momentId, capturedAt: new Date().toISOString(), inVideoAtCapture: p.inVideoMs > 0, onAirMs: ON_AIR_MS, ...p },
      });
    for (const [i, p] of [{ inVideoMs: 6 * SEC, image: null }, { inVideoMs: 0, image: null }].entries()) {
      const res = await proof(i, p);
      expect([res.status(), await res.json()], `card ${"AB"[i]}'s proof`).toEqual([201, { result: "stored" }]);
    }
    const jpeg = await sharp({ create: { width: 320, height: 180, channels: 3, background: { r: 20, g: 40, b: 120 } } }).jpeg({ quality: 70 }).toBuffer();
    const c = await proof(2, { inVideoMs: 5 * SEC, image: jpeg.toString("base64") });
    const framesOfC = () => withDb((sql) => sql<{ kind: string; in_video_ms: number }[]>`
      select kind, in_video_ms from sponsor_airing_frames where session_id = ${sid} and moment_id = ${cards[2]!.momentId}`);
    let pictureStored = false;
    if (c.status() === 201) {
      expect(await c.json()).toEqual({ result: "stored" });
      expect(await framesOfC(), "C's proof row").toEqual([{ kind: "phone", in_video_ms: 5 * SEC }]);
      pictureStored = true;
    } else {
      // NOT DRIVEN on CI: picture storage is a stub there (e2e.yml NEXT_PUBLIC_SUPABASE_URL=https://stub.supabase.co).
      expect(c.status(), `a proof refused for any reason but storage is a defect: ${await c.text()}`).toBe(503);
      expect(((await c.json()) as { code?: string }).code).toBe("unavailable");
      expect(await framesOfC(), "F5: a picture that could not be stored leaves no row behind").toEqual([]);
      const note = "proof picture storage (stub on CI): 503 unavailable, no row; C's phone frame row seeded by SQL, its LABEL asserted, never the picture";
      console.log(`sponsor-airtime: not driven: ${note}`);
      test.info().annotations.push({ type: "not driven", description: note });
      await withDb((sql) => sql`
        insert into sponsor_airing_frames (session_id, moment_id, org_id, path, kind, captured_at, in_video_at_capture, on_air_ms, in_video_ms)
        values (${sid}, ${cards[2]!.momentId}, ${rig.orgId}, ${`${rig.orgId}/${sid}/${Buffer.from(cards[2]!.momentId).toString("base64url")}.jpg`},
                'phone', now(), true, ${ON_AIR_MS}, ${5 * SEC})`);
    }

    // The broadcast ends (a shared server must not keep a live session); every showing is already inside its window.
    await withDb((sql) => sql`update fixture_stream_sessions set state = 'completed', end_reason = 'stopped', ended_at = now() where id = ${sid}`);

    // THE SPONSOR'S REPORT, behind a real link over the days around today, opened with no login.
    const link = await apiJson<{ url: string }>(page.request, `/api/v1/orgs/${rig.orgId}/sponsors/${sponsorId}/report-links`, "POST", {
      competitionId: null, from: isoDay(new Date(now - DAY)), to: isoDay(new Date(now + DAY)),
    });
    expect(link.status, JSON.stringify(link.error)).toBe(201);
    const token = link.data!.url.split("/").at(-1)!;
    // Each card's verdict, newest first (C, B, A): the report's and, below, the organiser's panel's.
    const want = [
      ["proven", "sponsorReport.showing.verdict.proven"],
      ["not_in_video", "sponsorReport.showing.verdict.notInVideo"],
      ["unproven", "sponsorReport.showing.verdict.unproven"],
    ] as const;
    const ctx = await browser.newContext({ storageState: EMPTY_JAR, viewport: { width: 1280, height: 900 } });
    try {
      const anon = await ctx.newPage();
      const res = await anon.goto(reportLinkPath(token));
      expect(res?.status()).toBe(200);
      await expect(anon.getByTestId("sponsor-report")).toBeVisible();

      // The figures: A and C count (6 + 5 s); B is listed and adds nothing.
      await expect(anon.getByTestId("report-on-screen")).toHaveText(fmtOnScreen("en", 11 * SEC));
      await expect(anon.getByText(ui("sponsorReport.stat.onScreen.other", { count: 2 }), { exact: true })).toBeVisible();
      const showings = anon.getByTestId("report-showing");
      await expect(showings).toHaveCount(3);

      // Each card's verdict line, newest first (C, B, A), in the dictionary's words.
      let checked = 0;
      for (const [i, [verdict, msg]] of want.entries()) {
        const line = showings.nth(i).getByTestId("report-verdict");
        await expect(line, `card ${i + 1}`).toHaveAttribute("data-verdict", verdict);
        await expect(line, `card ${i + 1}`).toHaveText(ui(msg));
        await expect(line).toBeVisible();
        checked++;
      }
      expect(checked).toBe(3);
      await expect(anon.getByTestId("report-verdict")).toHaveCount(3);
      // The picture only where storage held it; A and B never had one.
      await expect(anon.getByTestId("report-frame-missing")).toHaveCount(pictureStored ? 2 : 3);
      await expectNoHorizontalScroll(anon);
      expect(await anon.locator("body").innerText(), "the token is not printed on the page").not.toContain(token);
    } finally {
      await ctx.close();
    }

    // WEB PLAN T7 (owner pick R69 A): THE ORGANISER sees the same showings in the hub - the Overview row's Showings link opens
    // the panel inside the Overview tab, for the period on screen. The same cards and verdict LABELS as the sponsor's report
    // (D19: labels only - CI's stub storage holds no picture, so the picture is never asserted here).
    const hub = `/o/airtime-${rig.tag}/sponsors`;
    await page.goto(`${hub}?tab=overview&period=last_30_days`);
    const open = page.getByTestId("sponsor-overview-showings").and(page.locator(`[data-row="${sponsorId}"]`));
    await expect(open).toHaveText(ui("sponsors.overview.showings"));
    await open.click();
    await page.waitForURL((u) => u.searchParams.get("showings") === sponsorId);
    expect(new URL(page.url()).searchParams.get("period"), "the link kept the period on screen").toBe("last_30_days");
    const panel = page.getByTestId("sponsor-showings");
    await expect(panel).toBeVisible();
    await expect(page.getByTestId("sponsor-overview-list"), "the panel stands in for the list").toHaveCount(0);
    await expect(page.getByTestId("sponsor-showings-onscreen")).toHaveText(fmtOnScreen("en", 11 * SEC));
    const cardsOf = () => panel.getByTestId("report-showing");
    const sameLabels = async (where: string) => {
      await expect(cardsOf(), where).toHaveCount(3);
      let n = 0;
      for (const [i, [verdict, msg]] of want.entries()) {
        const line = cardsOf().nth(i).getByTestId("report-verdict");
        await expect(line, `${where}: card ${i + 1}`).toHaveAttribute("data-verdict", verdict);
        await expect(line, `${where}: card ${i + 1}`).toHaveText(ui(msg));
        n++;
      }
      expect(n, where).toBe(3);
    };
    await sameLabels("the panel");
    await expectNoHorizontalScroll(page);
    // The owner manages sponsors (R71): their cards hold the pictures (or, on CI's stub storage, the report's placeholder),
    // never the managers-only box.
    await expect(panel.getByTestId("report-frame-managers"), "R71: an owner's panel has no managers-only box").toHaveCount(0);

    // OWNER RULING R71: A VIEWER of the org opens the same panel - every showing with its label, time and verdict - and in
    // place of each picture the neutral managers-only box: the loader signed nothing for them (the DB half, counted:
    // server/sponsors/__tests__/report-showings.test.ts "R71"). No picture and no "No picture" claim.
    const viewerEmail = `delivered+airtime-viewer-${rig.tag}@resend.dev`;
    await withDb(async (sql) => {
      const [{ id }] = await sql<{ id: string }[]>`
        insert into users (email, display_name, email_verified) values (${viewerEmail}, ${"Airtime Viewer " + rig.tag}, true) returning id`;
      await sql`insert into org_members (org_id, user_id, role) values (${rig.orgId}, ${id}, 'viewer')`;
    });
    const viewerCtx = await browser.newContext({ storageState: EMPTY_JAR, viewport: { width: 1280, height: 900 } });
    try {
      const viewer = await viewerCtx.newPage();
      await signInAs(viewer, viewerEmail);
      await viewer.goto(`${hub}?tab=overview&period=last_30_days&showings=${sponsorId}`);
      const viewerPanel = viewer.getByTestId("sponsor-showings");
      await expect(viewerPanel, "R19: a viewer opens the panel").toBeVisible();
      await expect(viewer.getByTestId("sponsor-showings-onscreen"), "the figures are every member's").toHaveText(fmtOnScreen("en", 11 * SEC));
      const viewerCards = viewerPanel.getByTestId("report-showing");
      await expect(viewerCards).toHaveCount(3);
      let seen = 0;
      for (const [i, [verdict, msg]] of want.entries()) {
        const line = viewerCards.nth(i).getByTestId("report-verdict");
        await expect(line, `the viewer's card ${i + 1}`).toHaveAttribute("data-verdict", verdict);
        await expect(line, `the viewer's card ${i + 1}`).toHaveText(ui(msg));
        await expect(viewerCards.nth(i).getByTestId("report-frame-managers"), `the viewer's card ${i + 1}`).toHaveText(ui("sponsors.showings.managersOnly"));
        seen++;
      }
      expect(seen).toBe(3);
      await expect(viewerPanel.locator("img"), "R71: no picture for a viewer").toHaveCount(0);
      await expect(viewerPanel.getByTestId("report-frame-missing"), "R71: never the no-picture claim").toHaveCount(0);
      await expect(viewerPanel.getByTestId("report-frame-managers")).toHaveCount(3);
      await expectNoHorizontalScroll(viewer);
    } finally {
      await viewerCtx.close();
    }

    // A period picked INSIDE the panel keeps the sponsor.
    await page.getByTestId("sponsor-overview-period").selectOption("this_year");
    await page.waitForURL((u) => u.searchParams.get("period") === null && u.searchParams.get("showings") === sponsorId);
    await sameLabels("the panel, This year");

    // Back returns to the Overview with the period kept (This year: the bare tab), the list in place of the panel.
    await page.getByTestId("sponsor-showings-back").click();
    await page.waitForURL((u) => u.pathname === hub && u.searchParams.get("showings") === null);
    await expect(page.getByTestId("sponsor-overview-period")).toHaveValue("this_year");
    await expect(page.getByTestId("sponsor-overview-list")).toBeVisible();
    await expect(page.getByTestId("sponsor-showings")).toHaveCount(0);

    // T7 review m4: THE SPONSOR IS DELETED WHILE ITS PANEL IS OPEN. The open page keeps what it drew; the next read (a reload)
    // finds the id names nothing and says so, with Back still there. The Overview then lists the deleted sponsor under the
    // name its airings kept, and its panel is owner ruling R66's state: the same showings and verdict labels, the deleted
    // note, and no picture and no picture box on any card.
    await open.click();
    await page.waitForURL((u) => u.searchParams.get("showings") === sponsorId);
    await expect(panel).toBeVisible();
    const gone = await apiJson(page.request, `/api/v1/orgs/${rig.orgId}/sponsors/${sponsorId}`, "DELETE");
    expect(gone.status, JSON.stringify(gone.error)).toBe(200);
    await page.reload();
    await expect(page.getByTestId("sponsor-showings-not-found"), "the next read: the id names nothing now").toHaveText(ui("sponsors.showings.notFound"));
    await expect(panel).toHaveCount(0);
    await page.getByTestId("sponsor-showings-back").click();
    await page.waitForURL((u) => u.pathname === hub && u.searchParams.get("showings") === null);
    const goneKey = overviewRowKey({ sponsorId: null, name: "Harbourside Timber" });
    const goneRow = page.getByTestId(`sponsor-overview-row-${goneKey}`);
    await expect(goneRow, "the Overview lists the deleted sponsor under its airings' name").toBeVisible();
    await expect(goneRow).toContainText(ui("sponsors.overview.deleted"));
    await goneRow.getByTestId("sponsor-overview-showings").click();
    await page.waitForURL((u) => u.searchParams.get("showings") === goneKey);
    await expect(page.getByTestId("sponsor-showings-withheld")).toHaveText(ui("sponsors.showings.deletedNote"));
    await sameLabels("the deleted sponsor's panel");
    await expect(panel.locator("img"), "R66: no picture").toHaveCount(0);
    await expect(panel.getByTestId("report-frame-missing"), "R66: no picture box either").toHaveCount(0);
    await expect(page.getByTestId("sponsor-showings-onscreen"), "its figures are kept").toHaveText(fmtOnScreen("en", 11 * SEC));
    await expectNoHorizontalScroll(page);
  } finally {
    await phone.dispose();
    if (sid !== null) {
      await withDb((sql) => sql`
        update fixture_stream_sessions set state = 'completed', end_reason = 'stopped', ended_at = now()
         where id = ${sid} and state not in ('completed', 'failed')`);
    }
  }
});
