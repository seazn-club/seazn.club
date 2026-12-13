// Hall TV court screens, plan Task 6a (docs/superpowers/plans/2026-12-06-hall-tv-court-screens.md; spec
// docs/superpowers/specs/2026-12-06-hall-tv-court-screens-and-slideshow-design.md §5.4, §5.6, §6b, §6c rulings 1 and 2):
// `GET /api/tv/{code}/view`, the PUBLIC, no-login poll behind every hall TV. A screen on `/tv/{code}` re-reads it on a nudge (push
// orgs) or on its poll (no push: 5 s while live, else 10 s) and once at its venue's local midnight, so it is a door anyone can call with a code.
//
// The rules under test, from the dispatch and the spec (never from the code):
//  (a) it answers the court's view, or the wall's, for the code, and for a COURT link also the scoring PATH of the match the screen
//      is showing, next to the fixture id it was minted for: `{ view, scoring: { fixtureId, path } | null, serverTime }`;
//  (b) the scoring path is there only while the link's switch is on AND the screen offers a match to score, is the CURRENT match's
//      (a new one after the match ends, a dead one never re-shown), and never for a wall;
//  (c) a code that opens nothing (unknown, malformed, revoked, regenerated, deleted/archived) answers ONE neutral JSON with a 200,
//      so a poller cannot tell a revoked code from one that never existed;
//  (d) every answer, the 429 included, is `Cache-Control: no-store`: a screen must never be handed an older answer by a cache;
//  (e) rate limited per IP and code (one screen's poll plus a reconnect burst passes; a script does not) and by a looser ceiling per
//      IP over every code, so a hall of screens behind one NAT keeps working and a loop over made-up codes stops;
//  (f) the secret, the scoring path and the screen code never reach a log line, only ids;
//  (g) a SLIDESHOW code answers the channel (hall TV slideshow, Task 7) with no scoring path, in the language `?lang=` asks for (else the
//      organisation's), and a slideshow link that was revoked, replaced or archived answers the neutral JSON like any other.
// A match IN PLAY shows whatever its day, so the scenarios here run on matches in play: the route reads the wall clock and the rig
// is dated (the day gate has its own tests, `server/tv/__tests__/court-view.test.ts`).
//
// Real Postgres required (skipped without DATABASE_URL; CI runs them).
import { randomBytes } from "node:crypto";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { sql } from "@/lib/db";
import { HttpError } from "@/lib/errors";
import { __setRateLimitCounterForTests } from "@/lib/rate-limit";
import { msgFor } from "@/lib/messages-i18n";
import { resolveDeviceLinkToken } from "@/server/usecases/device-links";
import { createSponsor } from "@/server/usecases/sponsors";
import { between, place, seedDay, setStatus, type Day, type Fx } from "@/server/usecases/__tests__/_match-day-seed";
import { MIN_READ_GAP_MS, SAFETY_READ_MS } from "@/components/tv/channel/channel-clock";
import { TV_VIEW_CODE_LIMIT, TV_VIEW_IP_LIMIT } from "@/server/tv/view-endpoint";
import { createTvLink, generateTvCode, regenerateTvLink, revokeTvLink, setScoringQr, type TvLink } from "@/server/tv/links";
import { GET } from "../route";

const KEK = randomBytes(32).toString("hex");
vi.stubEnv("DEVICE_LINK_KEK", KEK); // a screen's scoring link is sealed; a throwaway key
const logged = vi.hoisted(() => ({ calls: [] as { level: string; args: unknown[] }[] }));
vi.mock("@/server/logger", () => {
  const rec = (level: string) => (...args: unknown[]) => {
    logged.calls.push({ level, args });
  };
  const log: Record<string, unknown> = { info: rec("info"), warn: rec("warn"), error: rec("error"), debug: rec("debug"), trace: rec("trace"), fatal: rec("fatal") };
  log.child = () => log;
  return { log };
});
vi.mock("@/lib/posthog-server", async (orig) => ({ ...(await orig<typeof import("@/lib/posthog-server")>()), captureServer: vi.fn() }));
// A slideshow's decks go through `unstable_cache`, which needs a request's storages; here a passthrough (the cache is
// `server/tv/__tests__/channel-view.test.ts`'s, over Next's real one).
vi.mock("next/cache", async (orig) => ({ ...(await orig<typeof import("next/cache")>()), unstable_cache: ((cb: unknown) => cb) as never }));
// The scoring mint passes through to the real one; a test can make it fail the way a database or a bug would.
const fault = vi.hoisted(() => ({ next: null as Error | null, calls: 0 }));
vi.mock("@/server/tv/scoring-qr", async (orig) => {
  const real = await orig<typeof import("@/server/tv/scoring-qr")>();
  return {
    ...real,
    getScoringQrUrl: async (...args: Parameters<typeof real.getScoringQrUrl>) => {
      fault.calls += 1;
      if (fault.next !== null) throw fault.next;
      return real.getScoringQrUrl(...args);
    },
  };
});

// Redis "configured" for the one test that takes the counter away (an outage): everywhere else the in-memory counter below answers.
const cache = vi.hoisted(() => ({ configured: false }));
vi.mock("@/lib/cache", async (orig) => ({ ...(await orig<typeof import("@/lib/cache")>()), cacheEnabled: () => cache.configured }));

const HAS_DB = !!process.env.DATABASE_URL;
const SCORE_PATH = /^\/score\/dl_[A-Za-z0-9_-]{43}$/;

/** What every link that opens nothing answers, typed here: one JSON that both a court's screen and a wall's accept. */
const NEUTRAL = {
  state: "unavailable",
  sportKey: "generic",
  courtName: "",
  match: null,
  realtime: false,
  palette: { sportKey: "generic" },
  scoringQr: { enabled: false, fixtureId: null },
  competitionId: "",
  divisionIds: [],
  nextRefreshAt: null,
  nextAt: null,
  timeZone: null,
  standings: null,
  sponsor: null,
  courts: [],
  competitionName: "",
  // The slideshow channel's own fields of the same neutral JSON: English, none of an organisation's data, and no clock (the epoch).
  locale: "en",
  crestUrl: null,
  themeStyle: null,
  sponsors: [],
  divisions: [],
  live: [],
  generatedAt: "1970-01-01T00:00:00.000Z",
};

// ── the limiter, counted in memory (the repo's seam): `count > max` refuses, clearing the map is the window passing ──────────
const buckets = new Map<string, number>();
beforeEach(() => {
  cache.configured = false;
  fault.next = null;
  fault.calls = 0;
  buckets.clear();
  logged.calls.length = 0;
  __setRateLimitCounterForTests(async (key) => {
    const count = (buckets.get(key) ?? 0) + 1;
    buckets.set(key, count);
    return { count, ttlMs: 41_000 };
  });
});
afterAll(async () => {
  __setRateLimitCounterForTests(null);
  vi.unstubAllEnvs();
  if (!HAS_DB) return;
  const g = globalThis as { _sql?: { end(): Promise<void> } };
  const client = g._sql;
  g._sql = undefined;
  await client?.end();
});

// ── rig ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────
let ipSeq = 0;
/** A client of its own per test, so one test's polls never spend another's bucket. */
const freshIp = (): string => `198.51.100.${++ipSeq}`;
type Answer = { ok: boolean; data: { view: Record<string, unknown>; scoring: { fixtureId: string; path: string } | null; serverTime: string }; requestId: string };
const call = (code: string, ip: string, query = ""): Promise<Response> =>
  GET(new Request(`http://localhost:3000/api/tv/${encodeURIComponent(code)}/view${query}`, { headers: { "x-forwarded-for": ip } }), {
    params: Promise.resolve({ code }),
  });
async function poll(code: string, ip = freshIp(), query = ""): Promise<{ res: Response; body: Answer }> {
  const res = await call(code, ip, query);
  return { res, body: (await res.json()) as Answer };
}
const publish = (competitionId: string) => sql`update divisions set status = 'scheduled' where competition_id = ${competitionId} and status = 'setup'`;

interface Rig {
  day: Day;
  /** Court 1 at minute 0, in play. */
  f1: Fx;
  /** Court 1 at minute 30, queued, both seats held. */
  f2: Fx;
  link: TvLink;
}
async function rig(opts: { scoringQr?: boolean } = {}): Promise<Rig> {
  const day = await seedDay();
  await publish(day.comp.id);
  const [p1, p2, p3, p4] = day.comp.pairs;
  const f1 = between(day.comp, p1!, p2!);
  const f2 = between(day.comp, p3!, p4!);
  await place(day, f1.id, 0, day.courts.c1);
  await place(day, f2.id, 30, day.courts.c1);
  await setStatus(f1.id, "in_play");
  const link = await createTvLink(day.auth, { kind: "court", competitionId: day.comp.id, courtId: day.courts.c1, scoringQr: opts.scoringQr ?? false });
  return { day, f1, f2, link };
}
const tokenOf = (path: string): string => path.slice("/score/".length);
/** What the scoring door says to a token: LIVE, or the refusal code the pad's dead-link screen keys on. */
async function doorSays(path: string): Promise<string> {
  try {
    await resolveDeviceLinkToken(tokenOf(path));
    return "LIVE";
  } catch (e) {
    if (e instanceof HttpError) return e.code ?? `HTTP ${e.status}`;
    throw e;
  }
}

describe.skipIf(!HAS_DB)("GET /api/tv/{code}/view: a court screen's poll (a)", () => {
  it("answers the court's view with the envelope, the server's clock and no-store; with the switch off there is no scoring path (positive pair below)", async () => {
    const { f1, link } = await rig({ scoringQr: false });
    const before = Date.now();
    const { res, body } = await poll(link.code);

    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(body.ok).toBe(true);
    expect(body.data.view).toMatchObject({ state: "live", courtName: "Court 1", match: { fixtureId: f1.id, status: "in_play" }, scoringQr: { enabled: false, fixtureId: null } });
    expect(body.data.scoring, "the switch is off: no path").toBeNull();
    // The clock the screen measures its midnight against (a TV's own clock is often wrong): the server's, now.
    expect(Math.abs(Date.parse(body.data.serverTime) - before)).toBeLessThan(60_000);
    // The organiser's court names the instant its day rolls (a view of the court read model, checked in full there).
    expect(typeof body.data.view.nextRefreshAt).toBe("string");
    expect(Date.parse(body.data.view.nextRefreshAt as string)).toBeGreaterThan(Date.parse(body.data.serverTime));
  });

  it("with the switch on, the scoring path rides next to the fixture it was minted for: the one on the screen, re-shown on the next poll, never a second mint", async () => {
    const { f1, link } = await rig({ scoringQr: true });
    const first = await poll(link.code);
    const path = first.body.data.scoring?.path;
    expect(first.body.data.scoring).toEqual({ fixtureId: f1.id, path: expect.stringMatching(SCORE_PATH) });
    expect(first.body.data.view).toMatchObject({ match: { fixtureId: f1.id }, scoringQr: { enabled: true, fixtureId: f1.id } });
    // The seam through its REAL consumer: the path is a live scoring door for that match, and only that match's.
    expect(await doorSays(path!)).toBe("LIVE");
    const resolved = await resolveDeviceLinkToken(tokenOf(path!));
    expect(resolved.fixture_id).toBe(f1.id);

    const second = await poll(link.code);
    expect(second.body.data.scoring, "a re-show").toEqual(first.body.data.scoring);
    const [{ n }] = await sql<{ n: number }[]>`select count(*)::int as n from device_links where tv_link_id = ${link.id}`;
    expect(n, "one scoring link, however many polls").toBe(1);
  });

  it("the QR follows the court's current match: it ends with the match, the next match in play gets a different path for its own fixture, the switch off takes it away, on again mints anew (b, review focus 4)", async () => {
    const { day, f1, f2, link } = await rig({ scoringQr: true });
    const seen: { fixtureId: string; path: string }[] = [];
    const take = async (why: string): Promise<Answer["data"]> => {
      const { body } = await poll(link.code);
      expect(body.ok, why).toBe(true);
      return body.data;
    };

    const live1 = await take("f1 in play");
    expect(live1.scoring!.fixtureId).toBe(f1.id);
    expect(live1.view.scoringQr).toEqual({ enabled: true, fixtureId: f1.id });
    seen.push(live1.scoring!);

    await setStatus(f1.id, "decided");
    const between1 = await take("f1 decided: the court holds nothing in play and f2 is not today's on the wall clock");
    expect(between1.scoring, "the ended match's path is not re-shown").toBeNull();
    expect(between1.view.scoringQr).toEqual({ enabled: true, fixtureId: null });
    expect(await doorSays(seen[0]!.path), "and it is dead at the door").not.toBe("LIVE");

    await setStatus(f2.id, "in_play");
    const live2 = await take("f2 in play");
    expect(live2.scoring!.fixtureId, "the NEXT match's own fixture").toBe(f2.id);
    expect(live2.scoring!.path, "a fresh path").not.toBe(seen[0]!.path);
    expect(live2.scoring!.fixtureId).toBe((live2.view.match as { fixtureId: string }).fixtureId);
    expect(await doorSays(live2.scoring!.path)).toBe("LIVE");
    seen.push(live2.scoring!);

    await setScoringQr(day.auth, link.id, false);
    const off = await take("switch off");
    expect(off.scoring, "off: no path, and the screen carries no offer").toBeNull();
    expect(off.view.scoringQr).toEqual({ enabled: false, fixtureId: null });
    expect(await doorSays(seen[1]!.path), "the one on the wall is dead at once").not.toBe("LIVE");

    await setScoringQr(day.auth, link.id, true);
    const again = await take("switch on again");
    expect(again.scoring!.fixtureId).toBe(f2.id);
    expect(again.scoring!.path, "minted anew, not the dead one").not.toBe(seen[1]!.path);
    expect(await doorSays(again.scoring!.path)).toBe("LIVE");
    expect(new Set([...seen.map((s) => s.path), again.scoring!.path]).size, "three distinct paths over the sequence").toBe(3);
  });

  it("a server that cannot seal a scoring link still serves the court: the view, no path, one log line with ids and neither the code nor a path", async () => {
    const { f1, link } = await rig({ scoringQr: true });
    vi.stubEnv("DEVICE_LINK_KEK", "");
    try {
      const { res, body } = await poll(link.code);
      expect(res.status, "the screen must not go dark for a missing key").toBe(200);
      expect(body.data.view).toMatchObject({ state: "live", match: { fixtureId: f1.id } });
      expect(body.data.scoring).toBeNull();
    } finally {
      vi.stubEnv("DEVICE_LINK_KEK", KEK);
    }
    const errors = logged.calls.filter((c) => c.level === "error");
    expect(errors, "the failure is reported once, by id").toHaveLength(1);
    expect(JSON.stringify(errors[0]!.args)).toContain(link.id);
    expect(JSON.stringify(logged.calls)).not.toContain(link.code);
  });
});

describe.skipIf(!HAS_DB)("GET /api/tv/{code}/view: the scoring mint is asked only when the screen offers a match to score (b)", () => {
  it("nothing offered (the match is over, the switch is off, a wall): the mint is not asked at all, not even to be refused; offered: asked once per poll", async () => {
    const { day, f1, link } = await rig({ scoringQr: true });
    await poll(link.code);
    expect(fault.calls, "offered: one ask").toBe(1);
    await poll(link.code);
    expect(fault.calls, "and one per poll").toBe(2);

    await setStatus(f1.id, "decided");
    await poll(link.code);
    expect(fault.calls, "the match is over: nothing offered, nothing asked").toBe(2);

    await setStatus(f1.id, "in_play");
    await setScoringQr(day.auth, link.id, false);
    await poll(link.code);
    expect(fault.calls, "the switch is off: nothing asked").toBe(2);

    const wall = await createTvLink(day.auth, { kind: "wall", competitionId: day.comp.id });
    await poll(wall.code);
    expect(fault.calls, "a wall never asks").toBe(2);
  });
});

describe.skipIf(!HAS_DB)("GET /api/tv/{code}/view: only a server that cannot seal is forgiven (a)", () => {
  it("any OTHER failure of the scoring mint is a failure of the poll, not a QR-less screen: a 500 that is reported, never a 200 that hides it", async () => {
    const { link } = await rig({ scoringQr: true });
    fault.next = new Error("connection terminated");
    const { res, body } = await poll(link.code);
    expect(res.status).toBe(500);
    expect(body.ok).toBe(false);
    expect(res.headers.get("cache-control"), "an error is never cached either").toBe("no-store");
    fault.next = new HttpError(409, "not now", "SOME_OTHER_REFUSAL");
    expect((await poll(link.code)).res.status, "an HttpError of another code keeps its own status").toBe(409);
    fault.next = null;
    expect((await poll(link.code)).res.status, "positive pair: the same screen, healthy again").toBe(200);
  });
});

describe.skipIf(!HAS_DB)("GET /api/tv/{code}/view: a wall's poll never carries a scoring path (b)", () => {
  it("a wall answers its courts and competition and no scoring path, even when its row was raw-flagged scoring_qr (the schema allows it); the court link beside it has one (positive pair)", async () => {
    const { day, f1, link } = await rig({ scoringQr: true });
    const wall = await createTvLink(day.auth, { kind: "wall", competitionId: day.comp.id });
    await sql`update tv_links set scoring_qr = true, scoring_qr_by = ${day.auth.userId} where id = ${wall.id}`;

    const { res, body } = await poll(wall.code);
    expect(res.status).toBe(200);
    expect(body.data.view).toMatchObject({ state: "ready", competitionId: day.comp.id, courts: [{ courtName: "Court 1", state: "live", match: { fixtureId: f1.id } }] });
    expect(body.data.scoring).toBeNull();
    const cells = body.data.view.courts as { scoringQr: { enabled: boolean; fixtureId: string | null } }[];
    expect(cells.length).toBeGreaterThan(0);
    for (const cell of cells) expect(cell.scoringQr).toEqual({ enabled: false, fixtureId: null });
    const [{ n }] = await sql<{ n: number }[]>`select count(*)::int as n from device_links where tv_link_id = ${wall.id}`;
    expect(n, "no scoring link was minted for a wall").toBe(0);
    expect((await poll(link.code)).body.data.scoring, "positive pair: the court link beside it").not.toBeNull();
  });
});

describe.skipIf(!HAS_DB)("GET /api/tv/{code}/view: the sponsor lockup rides the view (Task 8)", () => {
  it("a court's poll and a wall's carry the competition's presenting sponsor as the view's `sponsor`, a wall's cells carry none, and with no sponsor the field is null (positive pair first, then the sequence)", async () => {
    const { day, link } = await rig();
    const wall = await createTvLink(day.auth, { kind: "wall", competitionId: day.comp.id });
    expect((await poll(link.code)).body.data.view.sponsor, "no sponsor yet: null, present as a key").toBeNull();
    expect(Object.keys((await poll(link.code)).body.data.view), "the key is always there").toContain("sponsor");
    await createSponsor(day.auth, { name: "Northfield Sports", tier: "title", status: "active", logo_path: "https://cdn.example.test/n.png" });
    const expected = { name: "Northfield Sports", logoUrl: "https://cdn.example.test/n.png", colour: null };
    expect((await poll(link.code)).body.data.view.sponsor, "the court's poll").toEqual(expected);
    const wallView = (await poll(wall.code)).body.data.view as { sponsor: unknown; courts: { sponsor: unknown }[] };
    expect(wallView.sponsor, "the wall's poll").toEqual(expected);
    expect(wallView.courts.length).toBeGreaterThan(0);
    for (const cell of wallView.courts) expect(cell.sponsor, "a cell carries none").toBeNull();
    // A revoked link answers the neutral view, which has none whatever the org has.
    await revokeTvLink(day.auth, link.id);
    expect((await poll(link.code)).body.data.view.sponsor).toBeNull();
  });
});

describe.skipIf(!HAS_DB)("GET /api/tv/{code}/view: a code that opens nothing answers one neutral JSON (c)", () => {
  it("unknown, malformed, revoked, regenerated, a revoked wall and an archived competition's court and wall: the same 200 body each time, none of the org's data", async () => {
    const { day, f1, link } = await rig({ scoringQr: true });
    const second = await createTvLink(day.auth, { kind: "court", competitionId: day.comp.id, courtId: day.courts.c2 });
    const wall = await createTvLink(day.auth, { kind: "wall", competitionId: day.comp.id });
    // premise: while it lives, the wall and the court open real screens
    expect((await poll(wall.code)).body.data.view).toMatchObject({ state: "ready" });
    expect((await poll(link.code)).body.data.view).toMatchObject({ state: "live" });
    await revokeTvLink(day.auth, wall.id);
    const regenerated = await regenerateTvLink(day.auth, second.id);
    expect(regenerated.code).not.toBe(second.code);
    expect((await poll(regenerated.code)).body.data.view, "positive pair: the NEW code opens the court").toMatchObject({ state: "upnext", courtName: "Court 2" });
    await revokeTvLink(day.auth, link.id);
    const revokedCode = link.code;

    // A second competition's court + wall, then archived.
    const archived = await rig({ scoringQr: true });
    const archivedWall = await createTvLink(archived.day.auth, { kind: "wall", competitionId: archived.day.comp.id });
    const archivedShow = await createTvLink(archived.day.auth, { kind: "slideshow", competitionId: archived.day.comp.id });
    expect((await poll(archived.link.code)).body.data.view, "premise: it opens before").toMatchObject({ state: "live" });
    expect((await poll(archivedShow.code)).body.data.view, "premise: a slideshow opens before").toMatchObject({ state: "on_air" });
    await sql`update competitions set status = 'archived' where id = ${archived.day.comp.id}`;
    // A slideshow of this competition, revoked, and one regenerated.
    const goneShow = await createTvLink(day.auth, { kind: "slideshow", competitionId: day.comp.id });
    expect((await poll(goneShow.code)).body.data.view, "premise: it opens before").toMatchObject({ state: "on_air" });
    const replacedShow = await regenerateTvLink(day.auth, goneShow.id);
    expect((await poll(replacedShow.code)).body.data.view, "positive pair: the NEW code opens the channel").toMatchObject({ state: "on_air" });
    await revokeTvLink(day.auth, replacedShow.id);

    const unknownButWellFormed = generateTvCode();
    const cases: Record<string, string> = {
      unknown: unknownButWellFormed,
      "lower case": revokedCode.toLowerCase(),
      "too short": "ABC",
      "too long": `${revokedCode}${revokedCode}`,
      "not base32": "0O1I0O1I",
      empty: " ",
      revoked: revokedCode,
      "revoked wall": wall.code,
      regenerated: second.code,
      "archived competition's court": archived.link.code,
      "archived competition's wall": archivedWall.code,
      "replaced slideshow": goneShow.code,
      "revoked slideshow": replacedShow.code,
      "archived competition's slideshow": archivedShow.code,
    };
    let checked = 0;
    // Each, with no language and with one asked for: the neutral JSON never speaks it (nothing says whose language it would be).
    for (const [why, code] of Object.entries(cases)) {
      for (const query of ["", "?lang=es"]) {
        const { res, body } = await poll(code, freshIp(), query);
        expect(res.status, `${why} ${query}`).toBe(200);
        expect(res.headers.get("cache-control"), why).toBe("no-store");
        expect(body.data.view, `${why} ${query}`).toEqual(NEUTRAL);
        expect(body.data.scoring, why).toBeNull();
        expect(JSON.stringify(body), why).not.toContain(f1.id);
        checked++;
      }
    }
    expect(checked).toBe(Object.keys(cases).length * 2);
    expect(Object.keys(cases).length).toBeGreaterThanOrEqual(13);
    // A revoked screen's scoring path died with it (the T3 hook), so a poller learns nothing by trying the door either.
  });
});

describe.skipIf(!HAS_DB)("GET /api/tv/{code}/view: a slideshow's poll (g)", () => {
  /** A competition with one match planned for now on court 1, and a slideshow link: its division has an Up next, whose title is a word. */
  async function show(): Promise<{ day: Day; link: TvLink }> {
    const day = await seedDay();
    await publish(day.comp.id);
    const [p1, p2] = day.comp.pairs;
    const f = between(day.comp, p1!, p2!);
    await place(day, f.id, 0, day.courts.c1);
    await sql`update fixtures set scheduled_at = now() where id = ${f.id}`;
    return { day, link: await createTvLink(day.auth, { kind: "slideshow", competitionId: day.comp.id }) };
  }
  const titles = (view: Record<string, unknown>): string[] =>
    (view.divisions as { slides: { kind: string; title?: string }[] }[]).flatMap((d) => d.slides.flatMap((s) => (s.kind === "fixtures" ? [s.title!] : [])));

  it("answers the channel with the envelope, the server's clock, no-store and no scoring path, from the real route", async () => {
    const { day, link } = await show();
    const { res, body } = await poll(link.code);
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(body.data.scoring, "a slideshow has no scoring link to mint").toBeNull();
    expect(Number.isNaN(Date.parse(body.data.serverTime))).toBe(false);
    expect(body.data.view).toMatchObject({ state: "on_air", competitionId: day.comp.id, locale: "en" });
    expect((body.data.view.divisions as unknown[]).length, "the seeded competition's one division").toBe(1);
    expect(JSON.stringify(body), "no scoring path of any kind").not.toMatch(/\/score\//);
  });

  it("?lang= is read off the address: the words are in that language; none, or one the product does not ship, is the organisation's own", async () => {
    const { day, link } = await show();
    await sql`update organizations set default_locale = 'nl' where id = ${day.orgId}`;
    const word = (locale: "en" | "es" | "nl") => msgFor(locale, "slideshow.slide.comingUp");
    expect(new Set([word("en"), word("es"), word("nl")]).size, "premise: three languages, three words").toBe(3);
    let checked = 0;
    for (const [query, locale] of [["?lang=es", "es"], ["?lang=en", "en"], ["", "nl"], ["?lang=xx", "nl"], ["?lang=es&lang=en", "es"]] as const) {
      const { body } = await poll(link.code, freshIp(), query);
      expect([body.data.view.locale, titles(body.data.view)], query).toEqual([locale, [word(locale)]]);
      checked++;
    }
    expect(checked).toBe(5);
  });
});

// The limits are numbers: what they must carry comes from the channel's own pace (`channel-clock.ts`), never from the limit under test.
describe("GET /api/tv/{code}/view: the per-code limit carries the channel's own pace", () => {
  /** A joined channel screen reads at most once every `MIN_READ_GAP_MS` (a nudge on every change), plus a safety read a minute. */
  const FASTEST_A_MINUTE = 60_000 / MIN_READ_GAP_MS + 60_000 / SAFETY_READ_MS;
  const BURST = 20;
  const SCREENS_OF_ONE_CODE = 4;

  it("four channel screens of ONE code behind one address, at the channel's fastest pace plus a reconnect burst, fit under the limit; the number is 300", () => {
    expect(FASTEST_A_MINUTE, "premise: the pace is read from the channel's constants").toBe(31);
    const needed = SCREENS_OF_ONE_CODE * FASTEST_A_MINUTE + BURST;
    expect(TV_VIEW_CODE_LIMIT.max).toBeGreaterThanOrEqual(needed);
    expect(TV_VIEW_CODE_LIMIT.max, "the limit is a number a hall can be told").toBe(300);
    expect(TV_VIEW_CODE_LIMIT.failClosed, "and the door stays open when the limiter cannot count").toBe(false);
  });
});

describe.skipIf(!HAS_DB)("GET /api/tv/{code}/view: rate limiting (e)", () => {
  /** The reads a screen makes in a minute, beyond its poll: reconnect bursts (a join read, a nudge read, a visibility resume) and the
   *  midnight re-read. A match in play is polled every 5 s: 12 polls a minute plus 20 of those is what the limit must carry for ONE screen. */
  const POLLS_A_MINUTE = 12;
  const BURST = 20;

  it("one screen's poll plus a reconnect burst passes; a script hammering one code is refused with a 429, Retry-After and no-store, and a window later it is served again", async () => {
    const { link } = await rig();
    const ip = freshIp();
    for (let i = 0; i < POLLS_A_MINUTE + BURST; i++) expect((await call(link.code, ip)).status, `read ${i + 1} of a busy minute`).toBe(200);

    let refusedAt = -1;
    for (let i = POLLS_A_MINUTE + BURST; i < 400; i++) {
      const res = await call(link.code, ip);
      if (res.status === 429) {
        refusedAt = i + 1;
        expect(res.headers.get("retry-after"), "an integer number of seconds, never 0").toMatch(/^[1-9][0-9]*$/);
        expect(res.headers.get("cache-control"), "an error is no-store too").toBe("no-store");
        break;
      }
      expect(res.status).toBe(200);
    }
    expect(refusedAt, "a loop of 400 reads in a minute on one code must be refused somewhere").toBeGreaterThan(POLLS_A_MINUTE + BURST);
    expect(refusedAt).toBeLessThan(400);
    expect((await call(link.code, ip)).status, "still refused inside the window").toBe(429);
    expect((await call(link.code, freshIp())).status, "another client of the same code is untouched").toBe(200);

    buckets.clear(); // the window passed
    expect((await call(link.code, ip)).status, "recovered").toBe(200);
  });

  it("eight TVs of ONE code behind one address, each polling a live match every 5 s, plus a reconnect burst, are all served", async () => {
    const { link } = await rig();
    const ip = freshIp();
    let served = 0;
    for (let i = 0; i < 8 * POLLS_A_MINUTE + BURST; i++) {
      expect((await call(link.code, ip)).status, `read ${i + 1}`).toBe(200);
      served++;
    }
    expect(served).toBe(116);
  });

  it("four channel screens of ONE code behind one address, each reading every 2 s at its fastest, plus a reconnect burst, are all served", async () => {
    const { link } = await rig();
    const ip = freshIp();
    const READS = 4 * (60_000 / MIN_READ_GAP_MS + 60_000 / SAFETY_READ_MS) + BURST;
    for (let i = 0; i < READS; i++) expect((await call(link.code, ip)).status, `read ${i + 1} of ${READS}`).toBe(200);
  });

  it("a hall of screens behind one address keeps working: nine screens, each polling twelve times in a minute (108 reads), none is refused", async () => {
    const day = await seedDay();
    await publish(day.comp.id);
    const codes: string[] = [];
    for (const court of [day.courts.c1, day.courts.c2, day.courts.c3]) codes.push((await createTvLink(day.auth, { kind: "court", competitionId: day.comp.id, courtId: court })).code);
    codes.push((await createTvLink(day.auth, { kind: "wall", competitionId: day.comp.id })).code);
    while (codes.length < 9) codes.push(generateTvCode()); // screens whose links have since gone: they poll too
    const ip = freshIp();
    let served = 0;
    for (let round = 0; round < POLLS_A_MINUTE; round++) {
      for (const code of codes) {
        expect((await call(code, ip)).status, `${code.slice(0, 2)}… round ${round + 1}`).toBe(200);
        served++;
      }
    }
    expect(served).toBe(108);
  });

  it("the per-IP ceiling stops a walk over many codes (and over garbage) that no single code's bucket would: a hall's worth passes, a flood of made-up codes does not", async () => {
    const ip = freshIp();
    const HALL = 150; // 12 screens polling a live match every 5 s is 144 a minute, plus their bursts
    for (let i = 0; i < HALL; i++) expect((await call(generateTvCode(), ip)).status, `code ${i + 1}`).toBe(200);
    let refusedAt = -1;
    for (let i = HALL; i < 5000; i++) {
      const res = await call(i % 2 === 0 ? generateTvCode() : `junk-${i}`, ip);
      if (res.status === 429) {
        refusedAt = i + 1;
        break;
      }
    }
    expect(refusedAt, "5000 reads in a minute from one address are refused somewhere").toBeGreaterThan(HALL);
    expect(refusedAt).toBeLessThan(5000);
    expect((await call(generateTvCode(), freshIp())).status, "another address is untouched").toBe(200);
  });

  it("a malformed code spends only the per-IP ceiling: no bucket is ever made for a string a client invented (the keys cannot grow with what it sends)", async () => {
    const ip = freshIp();
    for (const junk of ["x", "ab/cd", "A".repeat(300), "%00", "lower123"]) expect((await call(junk, ip)).status).toBe(200);
    expect(buckets.size, "one bucket, the address's").toBe(1);
    expect([...buckets.keys()].some((k) => k.includes("junk") || k.includes("lower123") || k.includes("ab/cd"))).toBe(false);
    // positive pair: a well-formed code does spend a bucket of its own
    await call(generateTvCode(), ip);
    expect(buckets.size).toBe(2);
  });
});

describe.skipIf(!HAS_DB)("GET /api/tv/{code}/view: a limiter that cannot count never blanks a hall (e)", () => {
  it("Redis configured but unreachable (no count): a court, a wall, an unknown code and garbage all still answer 200; a counter that works again limits again", async () => {
    const { day, link } = await rig();
    const wall = await createTvLink(day.auth, { kind: "wall", competitionId: day.comp.id });
    cache.configured = true; // an OUTAGE is only an outage where Redis is configured (rate-limit.ts)
    __setRateLimitCounterForTests(async () => null);
    const ip = freshIp();
    let answered = 0;
    for (const code of [link.code, wall.code, generateTvCode(), "not a code", ""]) {
      for (let i = 0; i < 3; i++) {
        expect((await call(code, ip)).status, `${JSON.stringify(code)} #${i + 1}`).toBe(200);
        answered++;
      }
    }
    expect(answered, "premise: the sweep reached every kind of code").toBe(15);
    // Positive pair: the same address, the counter back, the bucket spent: refused.
    __setRateLimitCounterForTests(async () => ({ count: TV_VIEW_IP_LIMIT.max + 1, ttlMs: 41_000 }));
    expect((await call(link.code, ip)).status).toBe(429);
  });
});

describe.skipIf(!HAS_DB)("GET /api/tv/{code}/view: nothing secret reaches a log line (f)", () => {
  it("a poll that MINTS a scoring link logs only ids: not the screen's code, not the path, not the token (positive pair: the mint was logged)", async () => {
    const { f1, link } = await rig({ scoringQr: true });
    const { body } = await poll(link.code);
    const path = body.data.scoring!.path;
    expect(path).toMatch(SCORE_PATH);
    const minted = logged.calls.filter((c) => JSON.stringify(c.args).includes("tv_scoring_link_minted"));
    expect(minted, "premise: the mint is logged, by id").toHaveLength(1);
    expect(JSON.stringify(minted[0]!.args)).toContain(f1.id);
    const everything = JSON.stringify(logged.calls);
    expect(everything).not.toContain(link.code);
    expect(everything).not.toContain(path);
    expect(everything).not.toContain(tokenOf(path));
    expect(everything).not.toContain("/score/");
    // and a re-show logs nothing at all
    logged.calls.length = 0;
    await poll(link.code);
    expect(logged.calls).toEqual([]);
  });
});
