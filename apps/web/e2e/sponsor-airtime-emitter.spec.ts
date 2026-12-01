// Sponsor airtime, overlay plan T4b (R61) — THE REAL PHONE OVERLAY PAGE EMITS, in a real browser. Run by CI only (e2e.yml;
// a spec outside e2e/mobile/ runs desktop-only).
//
// `sponsor-airtime.spec.ts` posts the page's showings itself (its own `sponsorLine` builder, a fixture on the producer's
// end). This spec opens the page and posts nothing: it is the producer. Three things are read off a served page:
//   - its TITLE: every `document.title` the page held, with the time it took it, recorded in the page by a MutationObserver
//     (a sampler would blur a 250 ms hold by its own period, and a title rewritten within a tick would hide): the card words
//     the phone reads, `card-on:<momentId>` at a showing's start and `card-off:<momentId>` at its end. THE FIRST SHOWING's
//     word must be held its whole 250 ms (T4b review I1: Next rewrote `document.title` with the route's metadata 15-56 ms
//     after the first word, so the phone never read it — 8 loads of 8);
//   - its REQUESTS: the page's own `POST …/overlay/airings`, answered by the real route;
//   - the DATABASE: `sponsor_airings` rows the real adapter and writer wrote from them, and the phone's proof for a card
//     keyed on the id the TITLE carried, through the real proof route.
//
// What is real: a fresh Pro org's fixture, its stream code from the organiser's own mint, the phone's claim through the real
// beat route, the page's key read off the descriptor's `overlayUrl`, the sponsor and the dial through the organiser's API,
// the page served by the production build. What is seeded by SQL, and why: the SESSION (a passthrough session going live needs
// a phone publishing to the fake ingest's pool; its rules are proved in vitest — `sponsor-airtime.spec.ts` does the same).
//
// ONE SHAPE, on purpose: a fixture that has not started draws the "Starting soon" scene, whose carousel airs the sponsor —
// the scene-id shape. The break-card shape (a declared kind's id, the pull on an undo) is driven through the same stage in
// `components/overlay/__tests__/airtime-emitter-phone.test.tsx` and through the real route in
// `components/overlay/core/__tests__/airtime-emitter.test.tsx`; this file proves the served page and the browser, which read
// no sport. The clock is the wall clock: a showing is 10 s (`SCENE_CAROUSEL_MS`), and the budget is derived from it.
import { expect, test } from "@playwright/test";
import { apiJson, withDb } from "./helpers";
import { seedOrgWithFixture } from "./helpers/airtime-rig";
import { fakeCapturePhone, newPhoneRequest, QR_KEYS, type CaptureQr } from "./helpers/fake-capture-phone";
import { CaptureOverlayTitle, OVERLAY_TITLE_HOLD_MS, OVERLAY_TITLE_PREFIX } from "../src/lib/overlay-title";
import { OVERLAY_KEY_PARAM } from "../src/lib/realtime-purpose";
import { sceneOfMomentId } from "../src/lib/sponsor-moment-id";
import { SCENE_CAROUSEL_MS } from "../src/lib/sponsor-plan";
import { ALIVE_EVERY_MS } from "../src/components/overlay/live/overlay-health";
import { SPONSOR_CAROUSEL_SCENES } from "../src/components/overlay/overlay-scenes";

const EMPTY_JAR = { cookies: [], origins: [] };
const MIN = 60_000;
/** The page loads, joins and mounts its carousel; then one whole showing; then the report queue's flush and a margin. */
const LOAD_MS = 45_000;
const SHOWING_BUDGET_MS = LOAD_MS + SCENE_CAROUSEL_MS + 30_000;

/** A title the page held, and when it took it (`performance.now()` in the page). */
type TitleAt = { t: number; title: string };
/** A timer may fire a hair before the page's own clock reads the hold out; nothing near the 15-56 ms of the defect. */
const HOLD_SLACK_MS = 10;
/** The steady-state floor: card words the title must have held and moved on from (the first showing's `card-on` and its end). */
const MIN_HELD_WORDS = 2;
/** A word's hold is only readable once a later word replaced it, and the page writes one at least every `ALIVE_EVERY_MS`. */
const END_WORD_MS = 15_000 + ALIVE_EVERY_MS;
/** The words of the contract a later word replaced, from `from` on: the ones whose hold can be measured. */
const heldWordsFrom = (seen: readonly TitleAt[], from: number): number => {
  let n = 0;
  for (let i = from; i + 1 < seen.length; i++) if (CaptureOverlayTitle.safeParse(seen[i]!.title).success) n++;
  return n;
};

type Airing = { moment_id: string; writer: string; source: string; break_kind: string | null; sponsor_id: string | null; ended_at: Date | null; cut_short: boolean };

test("the phone's overlay page, served, writes card-on and card-off into its title and reports its showings: the rows the writer made carry the ids the title carried, and a proof keyed on a title's id is accepted", async ({ page, browser }) => {
  test.setTimeout(SHOWING_BUDGET_MS + 120_000);
  const rig = await seedOrgWithFixture(page);
  const origin = new URL(page.url()).origin;

  // THE MINT, THE CLAIM, THE KEY: as `sponsor-airtime.spec.ts` (the organiser's QR, the phone's real beat, the descriptor's url).
  const minted = await apiJson<{ qr: CaptureQr }>(page.request, `/api/v1/fixtures/${rig.fixtureId}/stream-code`, "POST");
  expect(minted.status, JSON.stringify(minted.error)).toBe(200);
  const q = minted.data!.qr;
  const phoneRequest = await newPhoneRequest(origin);
  const phone = await fakeCapturePhone(page, phoneRequest, { qrText: JSON.stringify(Object.fromEntries(QR_KEYS.map((k) => [k, q[k]]))) });
  let sid: string | null = null;
  const pageCtx = await browser.newContext({ storageState: EMPTY_JAR, viewport: { width: 1280, height: 720 } });
  try {
    const claimed = await phone.claim("new");
    expect(claimed.status, `the claim beat: ${JSON.stringify(claimed.refusal)}`).toBe(200);
    const descriptor = await phone.get();
    expect(descriptor.status, JSON.stringify(descriptor.refusal)).toBe(200);
    expect(descriptor.ok!.scoreSource, "premise: a phone session's phone draws the overlay").toBe("phone");
    const overlayUrl = new URL(descriptor.ok!.overlayUrl!);
    expect(overlayUrl.searchParams.get("host")).toBe("phone");
    const key = overlayUrl.searchParams.get(OVERLAY_KEY_PARAM);
    expect(key, "the page's key rides its url").toBeTruthy();

    // THE SESSION (SQL): passthrough, live for half an hour, through this code's pairing.
    const [db] = await withDb((sql) => sql<{ now: Date }[]>`select now() as now`);
    sid = await withDb(async (sql) => {
      const [pairing] = await sql<{ id: string }[]>`
        select p.id from fixture_stream_pairings p join fixture_stream_codes c on c.id = p.code_id
         where c.code = ${q.code} and p.phone = ${phone.id} order by p.claimed_at desc limit 1`;
      expect(pairing, "premise: the claim wrote the pairing").toBeTruthy();
      const [target] = await sql<{ id: string }[]>`
        insert into org_stream_targets (org_id, kind, label, rtmp_enc)
        values (${rig.orgId}, 'youtube', ${"Emitter " + rig.tag}, ${Buffer.from("not-a-real-envelope")}) returning id`;
      const [s] = await sql<{ id: string }[]>`
        insert into fixture_stream_sessions (fixture_id, org_id, mode, state, target_id, created_by, sport_key, competition_id,
                                             division_id, entitlement_via_override, pairing_id, live_at)
        select f.id, ${rig.orgId}, 'passthrough', 'live', ${target!.id}, ${rig.userId}, d.sport_key, d.competition_id, f.division_id,
               true, ${pairing!.id}, ${new Date(db!.now.getTime() - 30 * MIN)}
          from fixtures f join divisions d on d.id = f.division_id where f.id = ${rig.fixtureId}
        returning id`;
      return s!.id;
    });

    // THE SPONSOR and THE DIAL, through the organiser's API: one ticked sponsor, the sponsor dial on.
    const sponsorsUrl = `/api/v1/orgs/${rig.orgId}/sponsors`;
    const made = await apiJson<{ id: string }>(page.request, sponsorsUrl, "POST", { name: "Harbourside Timber", tier: "gold", url: "https://harbourside.example/" });
    expect(made.status, JSON.stringify(made.error)).toBe(201);
    const sponsorId = made.data!.id;
    const ticked = await apiJson<{ on_stream: boolean }>(page.request, `${sponsorsUrl}/${sponsorId}`, "PATCH", { on_stream: true });
    expect(ticked.data?.on_stream, "the sponsor is ticked for the stream").toBe(true);
    const dial = await apiJson(page.request, `/api/v1/orgs/${rig.orgId}/sponsor-stream-settings`, "PUT", { competitionId: null, enabled: true, frequency: "busy" });
    expect(dial.status, "the dial on").toBe(200);

    // THE PAGE: the phone's overlay url, opened cookie-less as the phone's WebView would. Its titles are recorded in the page
    // (every change, with its time); its airing requests are watched at the browser's network.
    const overlay = await pageCtx.newPage();
    await overlay.addInitScript(() => {
      const seen: { t: number; title: string }[] = [];
      (window as unknown as { __titles: { t: number; title: string }[] }).__titles = seen;
      const note = () => {
        const title = document.title;
        if (title !== "" && seen[seen.length - 1]?.title !== title) seen.push({ t: performance.now(), title });
      };
      // The document, subtree: the <title> element is created, replaced and re-texted by Next as well as by the page's writer.
      new MutationObserver(note).observe(document, { subtree: true, childList: true, characterData: true });
      note();
    });
    const airingPosts: { status: number; body: unknown; auth: string | undefined }[] = [];
    overlay.on("response", async (res) => {
      if (res.request().method() !== "POST" || !res.url().includes(`/api/v1/public/fixtures/${rig.fixtureId}/overlay/airings`)) return;
      airingPosts.push({
        status: res.status(),
        body: await res.json().catch(() => null),
        auth: res.request().headers()["authorization"],
      });
    });
    const opened = await overlay.goto(`/overlay/fixtures/${rig.fixtureId}?host=phone&${OVERLAY_KEY_PARAM}=${encodeURIComponent(key!)}`, { waitUntil: "domcontentloaded", timeout: LOAD_MS });
    expect(opened?.status(), "the phone door opens the page").toBe(200);
    await expect(overlay.getByTestId("ovl-root"), "the phone's page drew").toHaveCount(1, { timeout: LOAD_MS });
    const timeline = (): Promise<TitleAt[]> => overlay.evaluate(() => (window as unknown as { __titles: { t: number; title: string }[] }).__titles.slice());
    const titles = async () => (await timeline()).map((x) => x.title);

    // THE WRITER: the page's first showing closes (one whole showing later) and its row is in the database, written by the phone.
    const closed = async (): Promise<Airing[]> =>
      withDb((sql) => sql<Airing[]>`
        select moment_id, writer, source, break_kind, sponsor_id, ended_at, cut_short
          from sponsor_airings where session_id = ${sid} and ended_at is not null order by started_at, moment_id`);
    try {
      await expect.poll(async () => (await closed()).length, { message: "the page reported a whole showing: its row is closed", timeout: SHOWING_BUDGET_MS, intervals: [1_000] }).toBeGreaterThanOrEqual(1);
    } catch (err) {
      // What the page said and what the route answered, so a red names the broken half (the title, the POST, the writer).
      const rows = await withDb((sql) => sql`select moment_id, ended_at, writer from sponsor_airings where session_id = ${sid}`);
      throw new Error(`${(err as Error).message}\n  titles: ${JSON.stringify(await titles())}\n  posts: ${JSON.stringify(airingPosts)}\n  rows: ${JSON.stringify(rows)}`);
    }
    const first = (await closed())[0]!;
    expect(first, "the row the page's own report wrote").toMatchObject({ writer: "phone", source: "scene", break_kind: null, sponsor_id: sponsorId, cut_short: false });
    expect(SPONSOR_CAROUSEL_SCENES, "the id is a carousel scene's").toContain(sceneOfMomentId(first.moment_id));

    // THE TITLE: the words the phone reads carry the SAME id: the showing's `card-on`, then its end. The end the phone reads is the
    // showing's own `card-off` OR, when the next showing follows at once, that showing's `card-on`: the carousel rolls straight into its next card and
    // the first showing's end lands on the page's 10 s `alive` tick, whose word holds the title 250 ms, so the queue's one pending
    // card slot takes the next `card-on` over the unsent `card-off` ("a card-on closes whatever card is still open on the phone, so a
    // replaced card-off costs nothing", `overlay-title-queue.ts`, capture spec §6.3). Measured 2026-12-01: 2 of 5 loads. So the end
    // is whichever of the two comes first after the card-on.
    const on = `${OVERLAY_TITLE_PREFIX}card-on:${first.moment_id}`;
    const off = `${OVERLAY_TITLE_PREFIX}card-off:${first.moment_id}`;
    const ends = (ws: readonly string[], from: number): number => ws.findIndex((t, i) => i > from && (t === off || (t.startsWith(`${OVERLAY_TITLE_PREFIX}card-on:`) && t !== on)));
    // The wait is for EXACTLY what the assertions below read: the end after the card-on, AND `MIN_HELD_WORDS` words a later word
    // has replaced (the end word itself counts only once a successor exists, so waiting for the end alone raced the floor: the
    // end was the last title and `held` read 1, 2026-12-01, flaky on the first attempt of the head's specs run).
    const endedOnPhone = async (): Promise<boolean> => {
      const seen = await timeline();
      const ws = seen.map((x) => x.title);
      const at = ws.indexOf(on);
      return at >= 0 && ends(ws, at) > at && heldWordsFrom(seen, at) >= MIN_HELD_WORDS;
    };
    try {
      await expect.poll(endedOnPhone, { message: "the closed showing's end reached the title (its card-off, or the next card-on) and a later word replaced it", timeout: END_WORD_MS }).toBe(true);
    } catch (err) {
      // The title the page held and when, so a red names the broken half (a card word never written, or written and overwritten).
      throw new Error(`${(err as Error).message}\n  wanted: ${on}, then ${off} or a later card-on\n  timeline: ${JSON.stringify(await timeline())}\n  first row: ${JSON.stringify(first)}`);
    }
    const seen = await timeline();
    const words = seen.map((x) => x.title);
    expect(words.length, "anti-vacuity: the recorder saw the page's words").toBeGreaterThan(1);
    const onAt = words.indexOf(on);
    expect(onAt, `the FIRST showing's card-on is in the title: ${JSON.stringify(words)}`).toBeGreaterThanOrEqual(0);
    expect(ends(words, onAt), "the showing's end comes after its card-on").toBeGreaterThan(onAt);
    // I1: the first showing's word held its WHOLE hold — what the phone's read cadence is promised. The next title is the one that
    // replaced it, so the difference of their times is how long the phone could read it.
    const heldMs = seen[onAt + 1]!.t - seen[onAt]!.t;
    expect(heldMs, `the first card-on was held ${heldMs.toFixed(0)} ms of ${OVERLAY_TITLE_HOLD_MS}: ${JSON.stringify(seen)}`).toBeGreaterThanOrEqual(OVERLAY_TITLE_HOLD_MS - HOLD_SLACK_MS);
    // Once the page has written its first card word, nothing foreign follows: no metadata rewrite after it. Before it there is the
    // page's own title (Next's, `seen[0]`) and the health words, which Next's rewrite may still overwrite (the phone re-reads those).
    const afterFirstCard = words.slice(words.findIndex((t) => t.startsWith(`${OVERLAY_TITLE_PREFIX}card-`)));
    expect(afterFirstCard.length, "anti-vacuity: card words were written").toBeGreaterThanOrEqual(2);
    expect(
      afterFirstCard.every((t) => CaptureOverlayTitle.safeParse(t).success),
      `from the first card word on, every title the page held is the contract's: ${JSON.stringify(words)}`,
    ).toBe(true);
    expect(afterFirstCard.indexOf(on), "the first card word written is the first showing's card-on").toBe(0);
    // Every card word of the steady state was held its hold too (a word the page replaced early would be a word the phone misses).
    let held = 0;
    for (let i = onAt; i + 1 < seen.length; i++) {
      if (!CaptureOverlayTitle.safeParse(seen[i]!.title).success) continue;
      expect(seen[i + 1]!.t - seen[i]!.t, `${seen[i]!.title} held`).toBeGreaterThanOrEqual(OVERLAY_TITLE_HOLD_MS - HOLD_SLACK_MS);
      held++;
    }
    expect(held, "anti-vacuity: held words checked").toBeGreaterThanOrEqual(MIN_HELD_WORDS);

    // THE REQUESTS: answered 200 with the page's key as Bearer, and nothing refused.
    expect(airingPosts.length, "anti-vacuity: the page POSTed").toBeGreaterThanOrEqual(2);
    for (const p of airingPosts) {
      expect(p.status, JSON.stringify(p.body)).toBe(200);
      expect(p.auth, "the key rides the Authorization header").toBe(`Bearer ${key}`);
      expect(p.body, "every item written or a repeat, none refused").toMatchObject({ refused: 0, why: [] });
    }

    // THE PROOF JOIN: a proof keyed on the id the TITLE carried is the one the proof route accepts for this session.
    const card = first.moment_id;
    const proof = await phoneRequest.post(`/api/v1/capture/codes/${q.code}/sponsor-proofs`, {
      headers: { Authorization: `Bearer ${q.tok}` },
      data: { sid, momentId: card, capturedAt: new Date().toISOString(), inVideoAtCapture: true, onAirMs: SCENE_CAROUSEL_MS, inVideoMs: 4_000, image: null },
    });
    expect([proof.status(), await proof.json()], "the title's id joins the row").toEqual([201, { result: "stored" }]);
    expect(
      await withDb((sql) => sql`select kind, in_video_ms from sponsor_airing_frames where session_id = ${sid} and moment_id = ${card}`),
      "the proof's frame row, on the page's own id",
    ).toEqual([{ kind: "phone", in_video_ms: 4_000 }]);
  } finally {
    await pageCtx.close();
    // The broadcast ends: a shared server must not keep a live session.
    if (sid !== null) await withDb((sql) => sql`update fixture_stream_sessions set state = 'completed', end_reason = 'stopped', ended_at = now() where id = ${sid}`);
  }
});
