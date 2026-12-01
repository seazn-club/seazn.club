// Sponsor airtime, plan T4b (R61) — WHAT THE PAGE WRITES, through the real `PhoneOverlayStage` (no database; the same rig's
// requests are replayed through the real airing route in `core/__tests__/airtime-emitter.test.tsx`).
//
// The emitter's two outputs per break card, observed where the phone and the server observe them:
//   - the card words in `document.title` (`card-on:<momentId>` at the card's `hold`, `card-off:<momentId>` when it leaves);
//   - the airing report, `POST /api/v1/public/fixtures/{id}/overlay/airings`: a `start` and an `end` item, Bearer = the page's key.
//
// Where each expected value comes from (TEST-STRATEGY rule 2): the words from the contract's own module (`lib/overlay-title.ts`:
// prefix and vocabulary, parsed by `CaptureOverlayTitle`); the break's kind and size from the engine's `naturalBreaks`
// declaration; the hold from `SPONSOR_HOLD_MS_BY_SIZE`, the fold from `OVERLAY_MOMENT_FOLD_MS`; the look from
// `SPONSOR_STYLE_BY_TIER`; every request body parsed by the route's own schemas (`OverlayAiringBatch`, `RelayAiring`).
// The health words are never typed: they are what Stage A's own `nextHealth` writes (the fixture's first title is ready).
//
// THE SEQUENCE (TEST-STRATEGY rule 1): no sponsors (the empty case) first; one break; a second break; a pull (an undo) and
// its redo; a read that FALLS BACK under the card; a page that goes stale with a card on air and recovers; and the other
// host (the compositor) says its lines and none of the phone's.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cricket } from "@seazn/engine/sports/cricket";
import { CaptureOverlayTitle, OVERLAY_TITLE_HOLD_MS, OVERLAY_TITLE_PREFIX, OVERLAY_TITLE_WORDS } from "@/lib/overlay-title";
import { SCENE_CAROUSEL_MS, SPONSOR_HOLD_MS_BY_SIZE, SPONSOR_STYLE_BY_TIER, type SponsorCard } from "@/lib/sponsor-plan";
import { sceneMomentId, sponsorMomentId } from "@/lib/sponsor-moment-id";
import { CAROUSEL_STYLE } from "../sponsor-card";
import { SPONSOR_CAROUSEL_SCENES } from "../overlay-scenes";
import { OverlayAiringBatch } from "@/server/api-v1/schemas/overlay-airing";
import { RelayAiring } from "@/server/api-v1/schemas";
import { OVERLAY_MOMENT_FOLD_MS } from "../moment-timing";
import { ALIVE_EVERY_MS, STALE_AFTER_MS, initialHealth, nextHealth } from "../live/overlay-health";
import { AIRING_REPORT_BACKOFF_MS } from "../live/overlay-airing-report";
import { fellBackSnapshot } from "./_reads";
import { READY_WORD, carouselRig, cardsOnly, planAt, quiet, snap, phoneRig, type PhoneRig } from "./_airtime-rig";

const NOW = Date.parse("2026-12-01T10:00:00.000Z");
const FIXTURE = "11111111-2222-3333-4444-555555555555";
const KEY = "PHONE-KEY.sig";
const AIRINGS_URL = `/api/v1/public/fixtures/${FIXTURE}/overlay/airings`;

/** The engine's own declaration of cricket's breaks (R58): one minor, one major. */
const KINDS = cricket.naturalBreaks!.kinds;
const MINOR = KINDS.find((k) => k.size === "minor")!;
const MAJOR = KINDS.find((k) => k.size === "major")!;
const CARD_ON = OVERLAY_TITLE_WORDS.filter((w) => w.startsWith("card-"))[0]!;
const CARD_OFF = OVERLAY_TITLE_WORDS.filter((w) => w.startsWith("card-"))[1]!;
const on = (id: string) => `${OVERLAY_TITLE_PREFIX}${CARD_ON}:${id}`;
const off = (id: string) => `${OVERLAY_TITLE_PREFIX}${CARD_OFF}:${id}`;
const isCardWord = (t: string) => t.startsWith(`${OVERLAY_TITLE_PREFIX}card-`);

/** Stage A's first word: what `nextHealth` returns for the first draw. */
const READY = nextHealth(initialHealth(0), { kind: "drawn" }).title!;

const SILVER: SponsorCard = { id: "card-silver", sponsorId: "s-silver", name: "Silver Co", logoUrl: null, tier: "silver", onStream: true };
const GOLD: SponsorCard = { id: "card-gold", sponsorId: "s-gold", name: "Gold Co", logoUrl: null, tier: "gold", onStream: true };

beforeEach(() => vi.useFakeTimers({ now: NOW }));
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const words = (rig: PhoneRig) => rig.titles.map((t) => t.title);
const cardWords = (rig: PhoneRig) => words(rig).filter(isCardWord);
const starts = (rig: { items: () => Record<string, unknown>[] }) => rig.items().filter((i) => i.kind === "start");
const ends = (rig: { items: () => Record<string, unknown>[] }) => rig.items().filter((i) => i.kind === "end");

/** The page up and healthy: mounted, joined, its first score drawn (so `ready` is written). */
async function healthy(over: Partial<Parameters<typeof phoneRig>[0]> = {}) {
  const rig = phoneRig({ host: "phone", key: KEY, fixtureId: FIXTURE, ...over });
  await rig.advance(0);
  await rig.join();
  expect(words(rig), "premise: ready is written at the first draw").toContain(READY);
  return rig;
}

describe("the emitter, per break card (host=phone)", () => {
  it("the empty case: a match with no sponsors writes no card word and sends no report, however long it runs", async () => {
    const rig = await healthy();
    rig.serve(snap({ lastSeq: 7, recent: [quiet(7, NOW)], sponsorPlan: null }));
    await rig.changed();
    await rig.advance(60_000);
    expect(cardWords(rig)).toEqual([]);
    expect(rig.requests, "no request at all").toEqual([]);
    expect(words(rig).length, "premise: health words were written").toBeGreaterThan(1);
    // The carousel's cards alone (no break in the window) air nothing on a live page either.
    rig.serve(snap({ lastSeq: 8, recent: [quiet(8, NOW)], sponsorPlan: cardsOnly([SILVER], NOW) }));
    await rig.changed();
    await rig.advance(60_000);
    expect(cardWords(rig)).toEqual([]);
    expect(rig.requests).toEqual([]);
  });

  it("one break: card-on at the card's hold, card-off when it leaves; a start and an end, keyed on the shown id, Bearer the page's key", async () => {
    const rig = await healthy();
    const id = sponsorMomentId(7, MINOR.kind);
    rig.serve(snap({ lastSeq: 7, recent: [quiet(7, NOW)], sponsorPlan: planAt(7, MINOR, [SILVER], NOW) }));
    const readAt = Date.now();
    await rig.changed(OVERLAY_MOMENT_FOLD_MS);
    // Hold: the start is out, with the on word beside it.
    expect(cardWords(rig), "on at hold, not before").toEqual([on(id)]);
    expect(rig.requests, "the start went out as it happened").toHaveLength(1);
    const first = rig.requests[0]!;
    expect(first.url, "the route, with no key in the query").toBe(AIRINGS_URL);
    expect(first.headers.authorization).toBe(`Bearer ${KEY}`);
    expect(first.keepalive, "keepalive: a request in flight survives the page closing").toBe(true);
    expect(OverlayAiringBatch.safeParse(first.body).success, "the body is the route's batch").toBe(true);
    expect(first.body.items).toEqual([
      {
        kind: "start",
        momentId: id,
        cardId: SILVER.id,
        style: SPONSOR_STYLE_BY_TIER[SILVER.tier],
        source: "rotation",
        breakKind: MINOR.kind,
        at: new Date(readAt + OVERLAY_MOMENT_FOLD_MS).toISOString(),
      },
    ]);
    await rig.advance(SPONSOR_HOLD_MS_BY_SIZE[MINOR.size] + 2 * OVERLAY_MOMENT_FOLD_MS + 1_000);
    expect(cardWords(rig), "on, then off, both for the shown id").toEqual([on(id), off(id)]);
    expect(rig.requests, "the end is its own request").toHaveLength(2);
    const end = ends(rig)[0]!;
    expect(end).toMatchObject({ kind: "end", momentId: id, cutShort: false });
    expect(Object.keys(end), "an end carries exactly these keys").toEqual(["kind", "momentId", "at", "cutShort"]);
    const gap = Date.parse(String(end.at)) - Date.parse(String(starts(rig)[0]!.at));
    expect(gap, "on screen for its hold").toBeGreaterThanOrEqual(SPONSOR_HOLD_MS_BY_SIZE[MINOR.size]);
    // Every item of every request is the heartbeat's strict item: the route would write it.
    let parsed = 0;
    for (const item of rig.items()) {
      expect(RelayAiring.safeParse(item).success, JSON.stringify(item)).toBe(true);
      parsed++;
    }
    expect(parsed).toBe(2);
    // Every word is a branch of the contract; a later read re-sending the same plan adds nothing.
    for (const w of words(rig)) expect(CaptureOverlayTitle.safeParse(w).success, w).toBe(true);
    await rig.changed(5_000);
    expect(cardWords(rig)).toEqual([on(id), off(id)]);
    expect(rig.requests).toHaveLength(2);
  });

  it("a health word coming due just after a card word is written waits at most one hold for it — never behind the card's later words", async () => {
    const rig = await healthy();
    const id = sponsorMomentId(7, MINOR.kind);
    // The break's read lands so that the card's `card-on` is written a few ms before the first alive beat is due.
    const beatDue = ALIVE_EVERY_MS;
    await rig.advance(beatDue - OVERLAY_MOMENT_FOLD_MS - 50 - (Date.now() - NOW));
    rig.serve(snap({ lastSeq: 7, recent: [quiet(7, NOW)], sponsorPlan: planAt(7, MINOR, [SILVER], Date.now()) }));
    await rig.changed(OVERLAY_MOMENT_FOLD_MS);
    const cardOnAt = rig.titles.find((t) => t.title === on(id))?.at;
    expect(cardOnAt, "premise: the card word was written").toBeDefined();
    await rig.advance(OVERLAY_TITLE_HOLD_MS * 2);
    const beat = rig.titles.find((t) => t.title.startsWith(`${OVERLAY_TITLE_PREFIX}alive:`));
    expect(beat, "premise: the alive beat was written").toBeDefined();
    expect(beat!.at, "after the card word it had to wait for").toBeGreaterThanOrEqual(cardOnAt! + OVERLAY_TITLE_HOLD_MS);
    expect(beat!.at - (NOW + beatDue), "late by at most one hold").toBeLessThanOrEqual(OVERLAY_TITLE_HOLD_MS);
    // And it was written BEFORE the card's off word, which came due far later.
    await rig.advance(SPONSOR_HOLD_MS_BY_SIZE[MINOR.size] + 2 * OVERLAY_MOMENT_FOLD_MS);
    const order = words(rig).filter((w) => w === on(id) || w === off(id) || w.startsWith(`${OVERLAY_TITLE_PREFIX}alive:`));
    expect(order[0]).toBe(on(id));
    expect(order[1]).toBe(beat!.title);
    expect(order).toContain(off(id));
  });

  it("a second break after the first fully ended: its own pair, its own id", async () => {
    const rig = await healthy();
    const a = sponsorMomentId(7, MINOR.kind);
    const b = sponsorMomentId(19, MINOR.kind);
    rig.serve(snap({ lastSeq: 7, recent: [quiet(7, NOW)], sponsorPlan: planAt(7, MINOR, [SILVER], NOW) }));
    await rig.changed(SPONSOR_HOLD_MS_BY_SIZE[MINOR.size] + 4 * OVERLAY_MOMENT_FOLD_MS);
    await rig.advance(10 * 60_000);
    rig.serve(snap({ lastSeq: 19, recent: [quiet(7, NOW), quiet(19, NOW)], sponsorPlan: planAt(19, MINOR, [GOLD], Date.now()) }));
    await rig.changed(SPONSOR_HOLD_MS_BY_SIZE[MINOR.size] + 4 * OVERLAY_MOMENT_FOLD_MS);
    expect(cardWords(rig)).toEqual([on(a), off(a), on(b), off(b)]);
    expect(starts(rig).map((i) => i.momentId)).toEqual([a, b]);
    expect(ends(rig).map((i) => i.momentId)).toEqual([a, b]);
    expect(starts(rig).map((i) => i.cardId), "each break's own card").toEqual([SILVER.id, GOLD.id]);
  });

  it("a PULL (an undo) strikes the card on air: card-off and an end with cutShort true; the redo's card is its own pair", async () => {
    const rig = await healthy();
    const a = sponsorMomentId(7, MINOR.kind);
    const b = sponsorMomentId(9, MINOR.kind);
    rig.serve(snap({ lastSeq: 7, recent: [quiet(7, NOW)], sponsorPlan: planAt(7, MINOR, [SILVER], NOW) }));
    await rig.changed(OVERLAY_MOMENT_FOLD_MS);
    expect(cardWords(rig), "premise: on air").toEqual([on(a)]);
    // The undo is a NEW ledger event (a void): its read carries a higher lastSeq, and the break is gone.
    rig.serve(snap({ lastSeq: 8, recent: [], sponsorPlan: null }));
    await rig.changed(2 * OVERLAY_MOMENT_FOLD_MS + OVERLAY_TITLE_HOLD_MS);
    expect(cardWords(rig)).toEqual([on(a), off(a)]);
    expect(ends(rig)).toHaveLength(1);
    expect(ends(rig)[0]).toMatchObject({ momentId: a, cutShort: true });
    // The redo: the break comes back at a later seq. A second airing, a second pair — and the pulled one is not reopened.
    rig.serve(snap({ lastSeq: 9, recent: [quiet(9, NOW)], sponsorPlan: planAt(9, MINOR, [SILVER], Date.now()) }));
    await rig.changed(SPONSOR_HOLD_MS_BY_SIZE[MINOR.size] + 4 * OVERLAY_MOMENT_FOLD_MS);
    expect(cardWords(rig)).toEqual([on(a), off(a), on(b), off(b)]);
    expect(ends(rig).map((i) => i.cutShort)).toEqual([true, false]);
  });

  it("a read that FALLS BACK under the card (the plan's source fell back): no card-off, no end; the natural end is one pair", async () => {
    const rig = await healthy();
    const a = sponsorMomentId(7, MINOR.kind);
    const base = snap({ lastSeq: 7, recent: [quiet(7, NOW)], sponsorPlan: planAt(7, MINOR, [SILVER], NOW) });
    rig.serve(base);
    await rig.changed(OVERLAY_MOMENT_FOLD_MS);
    expect(cardWords(rig), "premise: on air").toEqual([on(a)]);
    // The card is still on screen (kept from the last good plan): the fallback is not a hide.
    rig.serve(fellBackSnapshot({ ...base, lastSeq: 8 }, ["plan"]));
    await rig.changed(2_000);
    expect(cardWords(rig), "a fallback sends no card-off").toEqual([on(a)]);
    expect(ends(rig), "and no end").toEqual([]);
    await rig.advance(SPONSOR_HOLD_MS_BY_SIZE[MINOR.size] + 2 * OVERLAY_MOMENT_FOLD_MS);
    expect(cardWords(rig)).toEqual([on(a), off(a)]);
    expect(ends(rig)).toHaveLength(1);
    expect(ends(rig)[0]).toMatchObject({ momentId: a, cutShort: false });
    expect(starts(rig), "one row's worth: one start").toHaveLength(1);
  });

  it("STALE with a card on air: the match card takes the stage (the card ends cut short), the report says so at once, and NO card word is written while stale; on fresh, its card-off and nothing else", async () => {
    const rig = await healthy();
    const a = sponsorMomentId(7, MAJOR.kind);
    // The page heard nothing since mount: the join below reads the score (a join is not proof of life) and the break arrives
    // WITH that read, so the card is on air when the mount's silence runs out at STALE_AFTER_MS.
    const joinAt = STALE_AFTER_MS - SPONSOR_HOLD_MS_BY_SIZE[MAJOR.size] / 2;
    await rig.advance(joinAt - (Date.now() - NOW));
    rig.serve(snap({ lastSeq: 7, recent: [quiet(7, NOW)], sponsorPlan: planAt(7, MAJOR, [GOLD], Date.now()) }));
    await rig.join();
    await rig.advance(OVERLAY_MOMENT_FOLD_MS);
    expect(cardWords(rig), "premise: the card is on air before the page goes stale").toEqual([on(a)]);
    expect(rig.titles.some((t) => t.title.includes("stale")), "premise: not yet stale").toBe(false);
    // The silence runs out mid-card.
    await rig.advance(STALE_AFTER_MS - (Date.now() - NOW) + 1_000);
    expect(words(rig).some((w) => w.includes("stale")), "the page went stale").toBe(true);
    expect(cardWords(rig), "no card word while stale — not the off the card's end would write").toEqual([on(a)]);
    expect(starts(rig)).toHaveLength(1);
    expect(ends(rig), "the airing report is unaffected by stale: the end went out").toHaveLength(1);
    expect(ends(rig)[0]).toMatchObject({ momentId: a, cutShort: true });
    await rig.advance(30_000);
    expect(cardWords(rig), "still none, for as long as it stays stale").toEqual([on(a)]);
    // A heartbeat while joined proves life: the recovery read draws, and `fresh` is written.
    await rig.heard();
    await rig.advance(OVERLAY_TITLE_HOLD_MS * 3);
    const afterStale = words(rig).slice(words(rig).findIndex((w) => w.includes("stale")));
    const fresh = afterStale.findIndex((w) => w.includes("fresh"));
    expect(fresh, "fresh was written").toBeGreaterThan(0);
    expect(afterStale.slice(fresh), "on fresh: the card-off of the card that ended while stale, and nothing else").toEqual([afterStale[fresh], off(a)]);
    expect(ends(rig), "still ONE end: the resync is a title, not a second report").toHaveLength(1);
  });
});

describe("the airing report queue's clock (M3)", () => {
  // The backoff is `now + wait` compared with `now` at the timer. On a wall clock that steps back, the timer fires, finds the
  // retry still "an hour away" and re-arms for the step: the retry never comes. The page's reporter runs on `performance.now()`.
  it("M3: a retry after a failed report is sent when its backoff runs out, even if the wall clock was stepped back an hour meanwhile", async () => {
    let calls = 0;
    const rig = await healthy({ answer: () => (++calls === 1 ? { status: 503 } : { status: 200, body: { written: 1, refused: 0, why: [] } }) });
    rig.serve(snap({ lastSeq: 7, recent: [quiet(7, NOW)], sponsorPlan: planAt(7, MINOR, [SILVER], NOW) }));
    await rig.changed(OVERLAY_MOMENT_FOLD_MS);
    expect(rig.requests, "premise: the start went out and was answered 503").toHaveLength(1);
    vi.setSystemTime(Date.now() - 3_600_000);
    await rig.advance(AIRING_REPORT_BACKOFF_MS[0]!);
    expect(rig.requests, "the retry went out when the ladder's first step was out").toHaveLength(2);
    expect(rig.requests[1]!.text, "the SAME batch").toBe(rig.requests[0]!.text);
  });
});

describe("the two hosts do not trade sinks", () => {
  // One page per test: a second mounted page would keep running under the same fake clock and write into the first's stubs.
  const drive = async (host: "phone" | "compositor") => {
    const rig = phoneRig({ host, key: KEY, fixtureId: FIXTURE });
    await rig.advance(0);
    await rig.join();
    rig.serve(snap({ lastSeq: 7, recent: [quiet(7, NOW)], sponsorPlan: planAt(7, MINOR, [SILVER], Date.now()) }));
    await rig.changed(SPONSOR_HOLD_MS_BY_SIZE[MINOR.size] + 4 * OVERLAY_MOMENT_FOLD_MS);
    return rig;
  };
  const lines = (rig: PhoneRig) => rig.consoleLines.filter((l) => l.startsWith("seazn:sponsor:"));

  it("the compositor's page says its console lines, writes no card word and makes no request", async () => {
    const compositor = await drive("compositor");
    expect(lines(compositor), "the compositor's console: one start, one end").toHaveLength(2);
    expect(lines(compositor).map((l) => l.split(" ")[0])).toEqual(["seazn:sponsor:start", "seazn:sponsor:end"]);
    // The compositor's own local phase beacon is polled (a request of its own kind); the airing route is never called.
    expect(compositor.requests.filter((r) => r.url.includes("/overlay/airings")), "the compositor reports through the heartbeat, never this route").toEqual([]);
    expect(compositor.items(), "and carries no airing item anywhere").toEqual([]);
    expect(cardWords(compositor), "and writes no card word").toEqual([]);
  });

  it("the phone's page, on the same break, prints no proof-of-play line and does the reverse", async () => {
    const id = sponsorMomentId(7, MINOR.kind);
    const phone = await drive("phone");
    expect(lines(phone), "the phone prints no proof-of-play line").toEqual([]);
    expect(phone.requests.length, "the phone reports").toBeGreaterThan(0);
    expect(cardWords(phone)).toEqual([on(id), off(id)]);
  });

  // M1 (T4b review): the sink's guard is ONE test now (the stage owns the phone's title channel AND the page holds the key). An OBS
  // page carries a key in its url too (the organiser's), and a break card on it must say nothing: no report, no card word.
  it("a browser source (OBS), key in its url and a break card on air, reports nothing and writes no card word", async () => {
    const rig = phoneRig({ host: "browser", key: KEY, fixtureId: FIXTURE });
    await rig.advance(0);
    await rig.join();
    rig.serve(snap({ lastSeq: 7, recent: [quiet(7, NOW)], sponsorPlan: planAt(7, MINOR, [SILVER], Date.now()) }));
    await rig.changed(SPONSOR_HOLD_MS_BY_SIZE[MINOR.size] + 4 * OVERLAY_MOMENT_FOLD_MS);
    expect(rig.requests.filter((r) => r.url.includes("/overlay/airings")), "no airing report from an OBS page").toEqual([]);
    expect(cardWords(rig)).toEqual([]);
    expect(rig.consoleLines.filter((l) => l.startsWith("seazn:sponsor:")), "and no console line either (that is the compositor's)").toEqual([]);
    expect(words(rig).length, "premise: the page ran and wrote its health words").toBeGreaterThan(0);
  });

  it("a phone page with no key has no door to report through, and writes no card word either", async () => {
    const rig = phoneRig({ host: "phone", key: "", fixtureId: FIXTURE });
    await rig.advance(0);
    await rig.join();
    rig.serve(snap({ lastSeq: 7, recent: [quiet(7, NOW)], sponsorPlan: planAt(7, MINOR, [SILVER], Date.now()) }));
    await rig.changed(SPONSOR_HOLD_MS_BY_SIZE[MINOR.size] + 4 * OVERLAY_MOMENT_FOLD_MS);
    expect(rig.requests).toEqual([]);
    expect(cardWords(rig)).toEqual([]);
  });
});

describe("only the phone queues its health words", () => {
  // Stale is written when the mount's silence runs out; a heartbeat right behind it recovers the page, so `fresh` is due a
  // few ms after `stale`. One page per test (a second would keep running under the same fake clock).
  const staleThenFresh = async (host: "phone" | "compositor") => {
    const rig = phoneRig({ host, key: KEY, fixtureId: FIXTURE });
    await rig.advance(0);
    await rig.join();
    await rig.advance(STALE_AFTER_MS - (Date.now() - NOW));
    // Step until the stale word is written (the phone's queue may hold it a hold behind an `alive`), 10 ms at a time, so the
    // heartbeat below lands within a few ms of it.
    const staleOf = () => rig.titles.find((t) => t.title.includes("stale"));
    for (let i = 0; i < 200 && staleOf() === undefined; i++) await rig.advance(10);
    const stale = staleOf();
    expect(stale, `premise: the page went stale (${JSON.stringify(words(rig))})`).toBeDefined();
    await rig.heard();
    return { rig, stale: stale! };
  };
  const freshOf = (rig: PhoneRig) => rig.titles.find((t) => t.title.includes("fresh"));

  it("the compositor's page (no card words) writes fresh straight behind stale, inside the phone's hold", async () => {
    const { rig, stale } = await staleThenFresh("compositor");
    await rig.advance(0);
    const fresh = freshOf(rig);
    expect(fresh, "fresh is written").toBeDefined();
    expect(fresh!.at - stale.at, "no hold between them").toBeLessThan(OVERLAY_TITLE_HOLD_MS);
  });

  it("the phone's page holds fresh until stale's hold has run out", async () => {
    const { rig, stale } = await staleThenFresh("phone");
    await rig.advance(stale.at + OVERLAY_TITLE_HOLD_MS - 1 - Date.now());
    expect(freshOf(rig), "still held one ms before the hold ends").toBeUndefined();
    await rig.advance(1);
    const fresh = freshOf(rig);
    expect(fresh, "fresh is written when the hold ends").toBeDefined();
    expect(fresh!.at - stale.at).toBe(OVERLAY_TITLE_HOLD_MS);
  });
});

describe("the scene carousel on the phone's page (the other shape of airing, plan D16)", () => {
  const SCENE = SPONSOR_CAROUSEL_SCENES[0]!;
  const idAt = (ms: number) => sceneMomentId(SCENE, Math.floor(ms / SCENE_CAROUSEL_MS));

  it("a showing's card-on and start at its start, its card-off and end one showing later (the next showing's start with it); leaving mid-showing is a cut-short end", async () => {
    const rig = carouselRig({ key: KEY, fixtureId: FIXTURE, cards: [SILVER], scene: SCENE });
    await rig.advance(0);
    const first = idAt(NOW);
    expect(rig.titles.map((t) => t.title), "the page was ready before the scene came up: ready, then the first showing is on").toEqual([READY_WORD, on(first)]);
    expect(rig.items()).toEqual([
      // The rig's ready hold ran out before the scene mounted: the showing starts one hold after NOW, in the same bucket.
      { kind: "start", momentId: first, cardId: SILVER.id, style: CAROUSEL_STYLE, source: "scene", breakKind: null, at: new Date(NOW + OVERLAY_TITLE_HOLD_MS).toISOString() },
    ]);
    await rig.advance(SCENE_CAROUSEL_MS);
    const second = idAt(NOW + SCENE_CAROUSEL_MS);
    expect(rig.titles.map((t) => t.title), "at the boundary: the first is off, the second's on is held back one hold").toEqual([READY_WORD, on(first), off(first)]);
    await rig.advance(OVERLAY_TITLE_HOLD_MS);
    expect(second, "premise: the next showing is its own id").not.toBe(first);
    // The first showing's off, then (a hold later, the queue's one-slot rule) the second's on.
    expect(rig.titles.map((t) => t.title)).toEqual([READY_WORD, on(first), off(first), on(second)]);
    expect(ends(rig)[0]).toMatchObject({ momentId: first, cutShort: false });
    expect(starts(rig).map((i) => i.momentId)).toEqual([first, second]);
    // Leaving mid-showing: the second ran short.
    await rig.advance(3_000);
    rig.leave();
    await rig.advance(0);
    expect(rig.titles.map((t) => t.title)).toEqual([READY_WORD, on(first), off(first), on(second), off(second)]);
    expect(ends(rig).map((i) => [i.momentId, i.cutShort])).toEqual([[first, false], [second, true]]);
    let parsed = 0;
    for (const item of rig.items()) {
      expect(RelayAiring.safeParse(item).success, JSON.stringify(item)).toBe(true);
      parsed++;
    }
    expect(parsed).toBe(4);
  });

  it("no cards: no showing, no card word (ready alone), no request", async () => {
    const rig = carouselRig({ key: KEY, fixtureId: FIXTURE, cards: [], scene: SCENE });
    await rig.advance(3 * SCENE_CAROUSEL_MS);
    rig.leave();
    await rig.advance(0);
    expect(rig.titles.map((t) => t.title)).toEqual([READY_WORD]);
    expect(rig.requests).toEqual([]);
  });

  // I1 (T4b review): the page as it LOADS. The Starting-soon carousel renders from the server, so the first showing starts
  // before the first read has landed — and Next rewrites `document.title` with the route's metadata while it hydrates, which
  // took the first card word 15-56 ms into its hold in 8 loads of 8. No card word is written until `ready` has been written
  // and held; the showing's REPORT is unaffected (it is not the title's).
  it("I1: a showing that starts before the page is ready reports at once and writes its card-on one full hold BEHIND ready, never before", async () => {
    const rig = carouselRig({ key: KEY, fixtureId: FIXTURE, cards: [SILVER], scene: SCENE, ready: "later" });
    await rig.advance(0);
    const first = idAt(NOW);
    expect(starts(rig).map((i) => i.momentId), "the report does not wait for ready").toEqual([first]);
    await rig.advance(2_000); // the first read has not landed: the page's title is the page's own, untouched
    expect(rig.titles, "no word at all before ready").toEqual([]);
    rig.ready();
    const readyAt = Date.now();
    expect(rig.titles.map((t) => [t.title, t.at])).toEqual([[READY_WORD, readyAt]]);
    await rig.advance(OVERLAY_TITLE_HOLD_MS - 1);
    expect(rig.titles.map((t) => t.title), "ready holds its whole hold alone").toEqual([READY_WORD]);
    await rig.advance(1);
    expect(rig.titles.map((t) => [t.title, t.at])).toEqual([[READY_WORD, readyAt], [on(first), readyAt + OVERLAY_TITLE_HOLD_MS]]);
    // From here the page behaves as before: the showing's off at its end.
    await rig.advance(SCENE_CAROUSEL_MS);
    expect(rig.titles.map((t) => t.title).slice(0, 3)).toEqual([READY_WORD, on(first), off(first)]);
  });

  it("I1: a showing that began AND ended before the page was ready writes no card word at all (the phone was never told of it), but its end is reported", async () => {
    const rig = carouselRig({ key: KEY, fixtureId: FIXTURE, cards: [SILVER], scene: SCENE, ready: "later" });
    await rig.advance(0);
    const first = idAt(NOW);
    await rig.advance(SCENE_CAROUSEL_MS + 500); // a slow load: the whole first showing has gone by, the second is on
    const second = idAt(NOW + SCENE_CAROUSEL_MS);
    expect(second, "premise: a second showing is on").not.toBe(first);
    expect(ends(rig).map((i) => i.momentId), "the first showing's end was reported").toEqual([first]);
    rig.ready();
    await rig.advance(OVERLAY_TITLE_HOLD_MS);
    expect(rig.titles.map((t) => t.title), "ready, then only the card on air NOW; the first showing never had a word").toEqual([READY_WORD, on(second)]);
  });

  // M5 (T4b review, unverified there): React runs a parent's passive cleanups before its children's when a tree unmounts, so
  // the stage's `reporter.stop()` runs BEFORE the carousel's cleanup emits the cut-short `end` — which a stopped reporter
  // dropped. The server's end-of-session close would then have estimated the missing end.
  it("M5: the whole page unmounting mid-showing still reports the showing's cut-short end", async () => {
    const rig = carouselRig({ key: KEY, fixtureId: FIXTURE, cards: [SILVER], scene: SCENE });
    await rig.advance(3_000);
    const first = idAt(NOW);
    expect(starts(rig).map((i) => i.momentId), "premise: the showing is on air").toEqual([first]);
    expect(ends(rig), "premise: it has not ended").toEqual([]);
    rig.unmountPage();
    await rig.advance(0);
    expect(ends(rig).map((i) => [i.momentId, i.cutShort])).toEqual([[first, true]]);
    expect(RelayAiring.safeParse(ends(rig)[0]).success).toBe(true);
    await rig.advance(10 * 60_000);
    expect(rig.requests, "one start request, one end request: nothing retried after the page was gone").toHaveLength(2);
  });
});
