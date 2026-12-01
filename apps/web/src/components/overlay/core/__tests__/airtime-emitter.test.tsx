// Sponsor airtime, overlay plan T4b (R61) — THE EMITTER'S OWN OUTPUT, through the real airing route, the one writer and the
// credited view (AGENTS.md class 1: a seam is proven only by driving it through its REAL producer and consumer; a fixture on
// both ends proves the fixture).
//
//   the producer    the REAL phone page: `PhoneOverlayStage` for a break card (cricket), the REAL `SponsorCarousel` over the
//                   page's own reporter, title channel and `phoneSink` for the scene carousel (generic) — `_airtime-rig.tsx`,
//                   the same rig `airtime-emitter-phone.test.tsx` reads. What it POSTED is recorded off its `fetch`.
//   the consumer    those recorded requests, byte for byte, replayed through `POST /api/v1/public/fixtures/{id}/overlay/airings`
//                   (the phone key from the REAL key constructor over the code the REAL `ensureStreamCode` minted and the
//                   REAL beat paired), the REAL adapter and writer, into `sponsor_airings`; the credited figure is read from
//                   `sponsor_airings_credited` as app_user and, after the phone's proofs (the REAL proof route, keyed on the
//                   moment id the page WROTE INTO ITS TITLE), through `sponsorOverview`.
//
// Expected values (TEST-STRATEGY rule 2): the rows' ids, times and cut-short flags are the PAGE'S items, parsed by the
// route's own schemas, never typed here; a showing's credited time is T3's rule table (min(span, proof) for a phone row
// inside the live window) worked from the page's own `at`s; the title ids are the contract's words read off the page's
// title writes. The hand-typed numbers are the proofs' in-video times, chosen against the spans so that the minimum falls
// on both sides (one proof shorter than its span, one of zero).
//
// ANOTHER SPORT (rule 3): generic airs on the carousel (a scene id, source scene, no break kind), cricket on a declared break
// (a break card's id, its kind read off the engine's `naturalBreaks`): the only two shapes a phone airing can carry (plan D16).
// The pairs: the same requests with no session, an ended session, another code's key, and a second delivery of the same
// batches (a reconnect resends what it could not confirm).
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { randomBytes } from "node:crypto";
import { cricket } from "@seazn/engine/sports/cricket";
import { sql, withTenant } from "@/lib/db";
import { __setRateLimitCounterForTests } from "@/lib/rate-limit";
import { OVERLAY_TITLE_PREFIX } from "@/lib/overlay-title";
import { SCENE_CAROUSEL_MS, SPONSOR_HOLD_MS_BY_SIZE, type SponsorCard } from "@/lib/sponsor-plan";
import { OverlayAiringBatch, OverlayAiringsRecorded } from "@/server/api-v1/schemas";
import { phoneOverlayKeyFor } from "@/server/overlay/phone-overlay-key";
import { rigTarget, rigUser } from "@/server/relay/__tests__/_session-rig";
import { captureRig, phoneId } from "@/server/usecases/__tests__/_capture-rig";
import { sponsorOverview } from "@/server/sponsors/report";
import { POST as AIRINGS } from "@/app/api/v1/public/fixtures/[id]/overlay/airings/route";
import { POST as PROOFS } from "@/app/api/v1/capture/codes/[code]/sponsor-proofs/route";
import { SPONSOR_CAROUSEL_SCENES } from "../../overlay-scenes";
import { OVERLAY_MOMENT_FOLD_MS } from "../../moment-timing";
import { carouselRig, phoneRig, planAt, quiet, snap, type Request as PageRequest } from "../../__tests__/_airtime-rig";

const HAS_DB = !!process.env.DATABASE_URL;

const ENV_KEYS = ["RELAY_KEK", "AUTH_SECRET", "RELAY_DRIVERS"] as const;
const saved = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]));
const KEK = randomBytes(32).toString("hex");
function baseEnv() {
  for (const k of ENV_KEYS) delete process.env[k];
  process.env.RELAY_KEK = KEK;
  process.env.AUTH_SECRET = "airtime-emitter-test-secret";
}
beforeAll(baseEnv);
beforeEach(() => {
  baseEnv();
  // Redis at the limiter's seam: every bucket counts, none is ever spent past its limit here.
  __setRateLimitCounterForTests(async () => ({ count: 1, ttlMs: 60_000 }));
});
afterEach(() => {
  __setRateLimitCounterForTests(null);
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
afterAll(() => { for (const k of ENV_KEYS) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; } });
afterAll(async () => {
  if (!HAS_DB) return;
  const g = globalThis as { _sql?: { end(): Promise<void> } };
  const c = g._sql;
  g._sql = undefined;
  await c?.end();
});

const SEC = 1000;
const MIN = 60 * SEC;
/** The page ran this long ago: every item it reports is in the past, inside the session's live window, and inside the
 *  writer's clock window (`AIRING_CLOCK_SKEW_MS`, 10 minutes — a first run at 20 minutes was refused `clock_skew`, which
 *  is the writer's rule one, not a defect). The longest page below runs about two minutes. */
const PAGE_AGO = 6 * MIN;
const LIVE_AGO = 30 * MIN;

const MINOR = cricket.naturalBreaks!.kinds.find((k) => k.size === "minor")!;
const SCENE = SPONSOR_CAROUSEL_SCENES[0]!;

// ---------------------------------------------------------------------------------------------------------------------
// The DB rig: a fixture, its code paired, the phone's key, optionally a live session of that pairing, one sponsor.
// ---------------------------------------------------------------------------------------------------------------------
async function dbRig(sport: "generic" | "cricket", session: "live" | "ended" | "none") {
  const r = await captureRig({ sport, credits: 1, connectAfterMs: 3_600_000 });
  const { codeId, pairingId } = await r.pair(phoneId(`emit-${sport}`));
  const key = phoneOverlayKeyFor({ kind: "code", streamCodeId: codeId });
  if (key === null) throw new Error("premise: AUTH_SECRET is set");
  const now = Date.now();
  let sessionId: string | null = null;
  if (session !== "none") {
    const [s] = await sql<{ id: string }[]>`
      insert into fixture_stream_sessions (fixture_id, org_id, mode, state, target_id, created_by, sport_key, competition_id, division_id,
                                           entitlement_via_override, pairing_id, live_at, ended_at)
      select f.id, ${r.auth.orgId}, 'passthrough', ${session === "live" ? "live" : "completed"}, ${await rigTarget(r.auth.orgId)}, ${await rigUser()}, d.sport_key,
             d.competition_id, f.division_id, true, ${pairingId}, ${new Date(now - LIVE_AGO)}, ${session === "ended" ? new Date(now - 2 * 60 * MIN) : null}
        from fixtures f join divisions d on d.id = f.division_id where f.id = ${r.fixtureId}
      returning id`;
    sessionId = s!.id;
  }
  const [sp] = await sql<{ id: string }[]>`insert into sponsors (org_id, name, tier, on_stream) values (${r.auth.orgId}, 'Harbourside Timber', 'silver', true) returning id`;
  const card: SponsorCard = { id: sp!.id, sponsorId: sp!.id, name: "Harbourside Timber", logoUrl: null, tier: "silver", onStream: true };
  return { r, key, sessionId, sponsorId: sp!.id, card };
}
type DbRig = Awaited<ReturnType<typeof dbRig>>;

// ---------------------------------------------------------------------------------------------------------------------
// The producers: what each page POSTED and wrote into its title, recorded at the page's own `fetch` and title writer.
// ---------------------------------------------------------------------------------------------------------------------
interface Recorded {
  requests: PageRequest[];
  /** The ids of every `card-on` the page wrote into its title, in order. */
  cardOnIds: string[];
  items: Record<string, unknown>[];
}
const cardOnPrefix = `${OVERLAY_TITLE_PREFIX}card-on:`;
const idsOn = (titles: readonly { title: string }[]) => titles.filter((t) => t.title.startsWith(cardOnPrefix)).map((t) => t.title.slice(cardOnPrefix.length));

/** Cricket: break A shown in full, then break B pulled (the closing ball undone) two seconds in. */
async function recordCricketPage(d: DbRig): Promise<Recorded> {
  vi.useFakeTimers({ now: Date.now() - PAGE_AGO });
  const t0 = Date.now();
  const rig = phoneRig({ host: "phone", key: d.key, fixtureId: d.r.fixtureId, sportKey: "cricket" });
  await rig.advance(0);
  await rig.join();
  rig.serve(snap({ lastSeq: 7, recent: [quiet(7, t0)], sponsorPlan: planAt(7, MINOR, [d.card], Date.now()) }));
  await rig.changed(SPONSOR_HOLD_MS_BY_SIZE[MINOR.size] + 4 * OVERLAY_MOMENT_FOLD_MS);
  await rig.advance(MIN);
  rig.serve(snap({ lastSeq: 9, recent: [quiet(7, t0), quiet(9, t0)], sponsorPlan: planAt(9, MINOR, [d.card], Date.now()) }));
  await rig.changed(OVERLAY_MOMENT_FOLD_MS + 2 * SEC);
  rig.serve(snap({ lastSeq: 10, recent: [], sponsorPlan: null }));
  await rig.changed(4 * OVERLAY_MOMENT_FOLD_MS);
  await rig.advance(5 * SEC);
  const out = { requests: [...rig.requests], cardOnIds: idsOn(rig.titles), items: rig.items() };
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  return out;
}

/** Generic: the starting-soon carousel for 25 s (two whole showings and a third), then the scene leaves. */
async function recordCarouselPage(d: DbRig): Promise<Recorded> {
  vi.useFakeTimers({ now: Date.now() - PAGE_AGO });
  const rig = carouselRig({ key: d.key, fixtureId: d.r.fixtureId, cards: [d.card], scene: SCENE });
  await rig.advance(2.5 * SCENE_CAROUSEL_MS);
  rig.leave();
  await rig.advance(5 * SEC);
  const out = { requests: [...rig.requests], cardOnIds: idsOn(rig.titles), items: rig.items() };
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  return out;
}

// ---------------------------------------------------------------------------------------------------------------------
// The consumers.
// ---------------------------------------------------------------------------------------------------------------------
/** Each recorded request, as the page sent it (its url, its Authorization, its body bytes), through the real route. */
async function replay(d: DbRig, requests: readonly PageRequest[], header?: Record<string, string>) {
  const out: { status: number; body: unknown; sent: number }[] = [];
  for (const q of requests) {
    const res = await AIRINGS(
      new Request(`http://app.test${q.url}`, { method: "POST", headers: { ...q.headers, ...header }, body: q.text }),
      { params: Promise.resolve({ id: d.r.fixtureId }) },
    );
    out.push({ status: res.status, body: await res.json(), sent: q.body.items.length });
  }
  return out;
}
type Row = { moment_id: string; writer: string; source: string; break_kind: string | null; sponsor_id: string | null; started_at: Date; ended_at: Date | null; cut_short: boolean };
const rowsOf = (sessionId: string) => sql<Row[]>`
  select moment_id, writer, source, break_kind, sponsor_id, started_at, ended_at, cut_short
    from sponsor_airings where session_id = ${sessionId} order by started_at, moment_id`;
const rowCount = async (fixtureId: string) => (await sql<{ n: number }[]>`select count(*)::int as n from sponsor_airings where fixture_id = ${fixtureId}`)[0]!.n;
/** The ONE credited figure, read as the app reads it (app_user, the org's tenant). */
const creditOf = (orgId: string, sessionId: string, momentId: string) =>
  withTenant(orgId, async (tx) => (await tx<{ credited_ms: number; counts_as_shown: boolean }[]>`
    select credited_ms, counts_as_shown from sponsor_airings_credited where session_id = ${sessionId} and moment_id = ${momentId}`)[0]);

/** The page's showings, from the items it posted: start paired with its end, by moment id (the page's own `at`s). */
function showingsOf(items: readonly Record<string, unknown>[]) {
  const out: { momentId: string; startAt: string; endAt: string; cutShort: boolean; spanMs: number; source: unknown; breakKind: unknown; cardId: unknown }[] = [];
  for (const s of items.filter((i) => i.kind === "start")) {
    const e = items.find((i) => i.kind === "end" && i.momentId === s.momentId);
    if (e === undefined) throw new Error(`premise: the page ended ${String(s.momentId)}`);
    out.push({
      momentId: String(s.momentId), startAt: String(s.at), endAt: String(e.at), cutShort: e.cutShort === true,
      spanMs: Date.parse(String(e.at)) - Date.parse(String(s.at)), source: s.source, breakKind: s.breakKind, cardId: s.cardId,
    });
  }
  return out;
}

/** The phone's proof for one showing, through the REAL proof route with the code's own tok; keyed on the id the page wrote. */
async function proof(d: DbRig, momentId: string, inVideoMs: number, onAirMs: number) {
  const res = await PROOFS(
    new Request(`https://test.local/api/v1/capture/codes/${d.r.code}/sponsor-proofs`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${d.r.tok}`, "x-forwarded-for": "203.0.113.9" },
      body: JSON.stringify({ sid: d.sessionId, momentId, capturedAt: new Date().toISOString(), inVideoAtCapture: inVideoMs > 0, onAirMs, inVideoMs, image: null }),
    }),
    { params: Promise.resolve({ code: d.r.code }) },
  );
  expect([res.status, await res.json()], `proof for ${momentId}`).toEqual([201, { result: "stored" }]);
}

describe.skipIf(!HAS_DB)("the emitter's own output, through the real airing route, the writer and the credited view", () => {
  it("cricket, a break card: its recorded requests write ONE closed row per card (the pulled one cut short), the title's ids join the rows and the proofs, and the credited figures follow T3's table", async () => {
    const d = await dbRig("cricket", "live");
    const page = await recordCricketPage(d);
    const showings = showingsOf(page.items);
    expect(showings.length, "premise: the page aired two break cards").toBe(2);
    expect(showings.map((s) => s.cutShort), "premise: the second was pulled").toEqual([false, true]);

    // THE ROUTE: every request the page made, as sent. Each is the route's own batch and is answered 200, every item written.
    let batches = 0;
    for (const q of page.requests) {
      expect(OverlayAiringBatch.safeParse(q.body).success, "the page's body is the route's batch").toBe(true);
      batches++;
    }
    expect(batches, "anti-vacuity: requests were replayed").toBeGreaterThan(0);
    const answers = await replay(d, page.requests);
    for (const a of answers) {
      expect(a.status, JSON.stringify(a.body)).toBe(200);
      expect(OverlayAiringsRecorded.parse(a.body)).toEqual({ written: a.sent, refused: 0, why: [] });
    }

    // THE WRITER: one row per card, the page's own times and flags, the phone writer, the sponsor of the card id.
    const rows = await rowsOf(d.sessionId!);
    expect(rows.map((x) => x.moment_id), "one row per card, in air order").toEqual(showings.map((s) => s.momentId));
    expect(rows.map((x) => x.moment_id), "the ids the page wrote into its TITLE are the rows' ids").toEqual(page.cardOnIds);
    expect(rows.map((x) => [x.writer, x.source, x.break_kind, x.sponsor_id, x.started_at.toISOString(), x.ended_at?.toISOString(), x.cut_short])).toEqual(
      showings.map((s) => ["phone", s.source, s.breakKind, d.sponsorId, s.startAt, s.endAt, s.cutShort]),
    );
    expect(showings.map((s) => s.breakKind), "a break card names its declared kind").toEqual([MINOR.kind, MINOR.kind]);
    expect(showings[1]!.spanMs, "the pull ended it early").toBeLessThan(SPONSOR_HOLD_MS_BY_SIZE[MINOR.size]);
    expect(showings[0]!.spanMs, "the first aired its whole hold").toBeGreaterThanOrEqual(SPONSOR_HOLD_MS_BY_SIZE[MINOR.size]);

    // THE CREDITED VIEW, before any proof: a phone row inside its live window credits its span — the pulled card's SHORT span.
    for (const s of showings) {
      expect(await creditOf(d.r.auth.orgId, d.sessionId!, s.momentId), s.momentId).toEqual({ credited_ms: s.spanMs, counts_as_shown: true });
    }
    // After the phone's proofs, keyed on the TITLE's ids: A shows 6 s in the video (less than its span), B none at all.
    const [a, b] = showings as [(typeof showings)[number], (typeof showings)[number]];
    expect(6 * SEC, "premise: the proof is shorter than A's span").toBeLessThan(a.spanMs);
    await proof(d, page.cardOnIds[0]!, 6 * SEC, a.spanMs);
    await proof(d, page.cardOnIds[1]!, 0, b.spanMs);
    expect(await creditOf(d.r.auth.orgId, d.sessionId!, a.momentId)).toEqual({ credited_ms: 6 * SEC, counts_as_shown: true });
    expect(await creditOf(d.r.auth.orgId, d.sessionId!, b.momentId), "not in the video: credited 0, not counted").toEqual({ credited_ms: 0, counts_as_shown: false });
    const overview = await sponsorOverview(d.r.auth, d.r.auth.orgId, { kind: "last_30_days" }, new Date());
    expect(overview.find((o) => o.sponsorId === d.sponsorId)).toMatchObject({ timesShown: 1, onScreenMs: 6 * SEC });
  });

  it("generic, the scene carousel: three showings (the third cut short by the scene leaving), the carousel's own ids, source scene and no break kind, through the same route", async () => {
    const d = await dbRig("generic", "live");
    const page = await recordCarouselPage(d);
    const showings = showingsOf(page.items);
    expect(showings.map((s) => s.cutShort), "premise: two whole showings and one cut short").toEqual([false, false, true]);
    const answers = await replay(d, page.requests);
    expect(answers.length, "anti-vacuity").toBeGreaterThan(0);
    for (const a of answers) expect(OverlayAiringsRecorded.parse(a.body), JSON.stringify(a.body)).toEqual({ written: a.sent, refused: 0, why: [] });
    const rows = await rowsOf(d.sessionId!);
    expect(rows.map((x) => x.moment_id)).toEqual(showings.map((s) => s.momentId));
    expect(rows.map((x) => x.moment_id), "the title's ids are the rows' ids").toEqual(page.cardOnIds);
    expect(rows.map((x) => [x.writer, x.source, x.break_kind, x.cut_short, x.started_at.toISOString(), x.ended_at?.toISOString()])).toEqual(
      showings.map((s) => ["phone", "scene", null, s.cutShort, s.startAt, s.endAt]),
    );
    expect(showings.map((s) => s.spanMs), "two whole showings, then half of one").toEqual([SCENE_CAROUSEL_MS, SCENE_CAROUSEL_MS, SCENE_CAROUSEL_MS / 2]);
    for (const s of showings) {
      expect(await creditOf(d.r.auth.orgId, d.sessionId!, s.momentId), s.momentId).toEqual({ credited_ms: s.spanMs, counts_as_shown: true });
    }
  });

  it("a SECOND delivery of the same batches (a reconnect resends what it could not confirm) changes nothing", async () => {
    const d = await dbRig("cricket", "live");
    const page = await recordCricketPage(d);
    await replay(d, page.requests);
    const before = await rowsOf(d.sessionId!);
    expect(before.length, "premise: rows written").toBe(2);
    const again = await replay(d, page.requests);
    expect(again.length, "anti-vacuity: the batches were sent again").toBe(page.requests.length);
    for (const a of again) {
      // A repeat is the same airing (the writer's rule 4, `undo-proof-of-play.test.ts` "finished"): neither written nor refused.
      expect([a.status, OverlayAiringsRecorded.parse(a.body)], JSON.stringify(a.body)).toEqual([200, { written: 0, refused: 0, why: [] }]);
    }
    expect(await rowsOf(d.sessionId!), "the same rows, the same times").toEqual(before);
    expect(await rowCount(d.r.fixtureId)).toBe(2);
  });

  it("PAIRS: the same requests with no session of the code, with an ended session, and with another code's key write NOTHING", async () => {
    // Recorded against a live rig (the key and fixture are in the requests), replayed against rigs with no live session.
    const live = await dbRig("cricket", "live");
    const page = await recordCricketPage(live);
    expect(page.requests.length, "premise: the page sent requests").toBeGreaterThan(0);
    const other = await dbRig("cricket", "live");

    const none = await dbRig("cricket", "none");
    const asNone = await replayAs(none, live, page.requests);
    for (const a of asNone) expect([a.status, JSON.stringify(a.body)], "no session: 404").toEqual([404, expect.stringContaining("no_session")]);
    expect(await rowCount(none.r.fixtureId)).toBe(0);

    const ended = await dbRig("cricket", "ended");
    const asEnded = await replayAs(ended, live, page.requests);
    for (const a of asEnded) expect([a.status, JSON.stringify(a.body)], "an ended session, past the clock window: 404").toEqual([404, expect.stringContaining("no_session")]);
    expect(await rowCount(ended.r.fixtureId)).toBe(0);

    // Another code's key at THIS fixture reads nothing of it.
    const wrongKey = await replay(live, page.requests, { authorization: `Bearer ${other.key}` });
    for (const a of wrongKey) expect([a.status, JSON.stringify(a.body)], "another key: 401").toEqual([401, expect.stringContaining("unauthorized")]);
    expect(await rowCount(live.r.fixtureId), "nothing written under a wrong key").toBe(0);

    // The positive pair: the same requests under the right key and a live session DO write (so each refusal above is the guard's).
    await replay(live, page.requests);
    expect(await rowCount(live.r.fixtureId)).toBe(2);
  });
});

/** The recorded requests of `from`'s page, replayed at `to`'s fixture with `to`'s own key: only the SESSION differs. */
async function replayAs(to: DbRig, from: DbRig, requests: readonly PageRequest[]) {
  const out: { status: number; body: unknown }[] = [];
  for (const q of requests) {
    const res = await AIRINGS(
      new Request(`http://app.test${q.url.replace(from.r.fixtureId, to.r.fixtureId)}`, {
        method: "POST", headers: { ...q.headers, authorization: `Bearer ${to.key}` }, body: q.text,
      }),
      { params: Promise.resolve({ id: to.r.fixtureId }) },
    );
    out.push({ status: res.status, body: await res.json() });
  }
  return out;
}
