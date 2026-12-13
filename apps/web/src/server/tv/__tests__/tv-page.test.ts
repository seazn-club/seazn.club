// Hall TV court screens, plan Task 7: what `/tv/{code}` is handed when it renders (`server/tv/tv-page.ts`): the court's first paint, or
// why there is none. The page is the door a TV types into, so the rules under test come from the dispatch and the spec, never from the
// code:
//  (a) a court's code opens the court's view and, ONLY while its switch is on and the screen offers a match to score, the scoring PATH
//      of that match, next to the clock of the server (a TV's own clock is often wrong); the screen's locale is the org's, or `?lang=`;
//  (b) a code that opens nothing (unknown, malformed, lowercase, revoked, regenerated, a deleted or archived competition or court) is
//      the same answer whichever it is, and carries none of the org's data;
//  (c) a wall opens as a wall: its own view, the server's clock and its locale, NO scoring path, and the same view the poll answers;
//  (d) the page is limited per address and per address and code, in buckets of its OWN (a hall rebooting its screens must not spend
//      what its screens' polls need, nor the other way round), fail-open; and a limited visit reads NOTHING: no lookup, no mint;
//  (e) it is the SAME door as the poll: for any code the page's view and scoring are what `/api/tv/{code}/view` answers.
//
// Real Postgres required (skipped without DATABASE_URL; CI runs them).
import { randomBytes } from "node:crypto";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { sql } from "@/lib/db";
import { __setRateLimitCounterForTests } from "@/lib/rate-limit";
import { between, place, seedDay, setStatus, type Day } from "@/server/usecases/__tests__/_match-day-seed";
import { unavailableCourtView, unavailableWallView } from "../court-view";
import { createTvLink, generateTvCode, regenerateTvLink, revokeTvLink, setScoringQr, type TvLink } from "../links";
import { tvViewAnswer } from "../view-endpoint";
import { TV_PAGE_CODE_LIMIT, TV_PAGE_IP_LIMIT, tvPage } from "../tv-page";

vi.stubEnv("DEVICE_LINK_KEK", randomBytes(32).toString("hex")); // a screen's scoring link is sealed; a throwaway key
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
// The two doors the page reads through, counted: a limited visit must not reach either.
const reads = vi.hoisted(() => ({ lookups: 0, mints: 0, wallReads: 0 }));
vi.mock("@/server/tv/links", async (orig) => {
  const real = await orig<typeof import("@/server/tv/links")>();
  return {
    ...real,
    resolveTvCode: async (...a: Parameters<typeof real.resolveTvCode>) => {
      reads.lookups += 1;
      return real.resolveTvCode(...a);
    },
  };
});
vi.mock("@/server/tv/court-view", async (orig) => {
  const real = await orig<typeof import("@/server/tv/court-view")>();
  return {
    ...real,
    getWallView: async (...a: Parameters<typeof real.getWallView>) => {
      reads.wallReads += 1;
      return real.getWallView(...a);
    },
  };
});
vi.mock("@/server/tv/scoring-qr", async (orig) => {
  const real = await orig<typeof import("@/server/tv/scoring-qr")>();
  return {
    ...real,
    getScoringQrUrl: async (...a: Parameters<typeof real.getScoringQrUrl>) => {
      reads.mints += 1;
      return real.getScoringQrUrl(...a);
    },
  };
});
// The answer the page reads, replaceable for the one test that proves its guard (a court link must answer a COURT's view): null means
// the real reader, which is what every other test uses.
const answerOverride = vi.hoisted(() => ({ value: null as null | { answer: unknown; link: unknown } }));
vi.mock("@/server/tv/view-endpoint", async (orig) => {
  const real = await orig<typeof import("@/server/tv/view-endpoint")>();
  return { ...real, readTvAnswer: async (...a: Parameters<typeof real.readTvAnswer>) => (answerOverride.value ?? real.readTvAnswer(...a)) as ReturnType<typeof real.readTvAnswer> };
});
// Redis "configured" for the one test that takes the counter away (an outage): everywhere else the in-memory counter below answers.
const cache = vi.hoisted(() => ({ configured: false }));
vi.mock("@/lib/cache", async (orig) => ({ ...(await orig<typeof import("@/lib/cache")>()), cacheEnabled: () => cache.configured }));

const HAS_DB = !!process.env.DATABASE_URL;
const SCORE_PATH = /^\/score\/dl_[A-Za-z0-9_-]{43}$/;

const buckets = new Map<string, number>();
const countInMemory = async (key: string) => {
  const count = (buckets.get(key) ?? 0) + 1;
  buckets.set(key, count);
  return { count, ttlMs: 41_000 };
};
beforeEach(() => {
  cache.configured = false;
  reads.lookups = 0;
  reads.mints = 0;
  reads.wallReads = 0;
  answerOverride.value = null;
  buckets.clear();
  logged.calls.length = 0;
  __setRateLimitCounterForTests(countInMemory);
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

let ipSeq = 0;
/** A client of its own per test, so one test's visits never spend another's bucket. */
const freshIp = (): string => `203.0.113.${++ipSeq}`;
const headersOf = (ip: string): Headers => new Headers({ "x-forwarded-for": ip });
const visit = (code: string, ip: string = freshIp(), opts: { lang?: string } = {}) => tvPage(headersOf(ip), code, opts);
const publish = (competitionId: string) => sql`update divisions set status = 'scheduled' where competition_id = ${competitionId} and status = 'setup'`;

interface Rig {
  day: Day;
  fixtureId: string;
  link: TvLink;
}
/** Court 1 with one match in play, and a court link on it. */
async function rig(opts: { scoringQr?: boolean } = {}): Promise<Rig> {
  const day = await seedDay();
  await publish(day.comp.id);
  const [p1, p2] = day.comp.pairs;
  const f1 = between(day.comp, p1!, p2!);
  await place(day, f1.id, 0, day.courts.c1);
  await setStatus(f1.id, "in_play");
  const link = await createTvLink(day.auth, { kind: "court", competitionId: day.comp.id, courtId: day.courts.c1, scoringQr: opts.scoringQr ?? false });
  return { day, fixtureId: f1.id, link };
}
/** The court page of a visit that must have opened a court. */
function courtOf(page: Awaited<ReturnType<typeof visit>>) {
  if (page.kind !== "court") throw new Error(`expected a court page, got ${page.kind}`);
  return page;
}

function wallOf(page: Awaited<ReturnType<typeof visit>>) {
  if (page.kind !== "wall") throw new Error(`expected a wall page, got ${page.kind}`);
  return page;
}

describe.skipIf(!HAS_DB)("tvPage: a court's first paint (a)", () => {
  it("a court code opens the court's view with the server's clock; the switch off carries no scoring path, on carries the path of the match in play (the pair)", async () => {
    const off = await rig({ scoringQr: false });
    const before = Date.now();
    const page = courtOf(await visit(off.link.code));
    expect(page.view).toMatchObject({ state: "live", courtName: "Court 1", match: { fixtureId: off.fixtureId, status: "in_play" } });
    expect(page.scoring, "the switch is off").toBeNull();
    expect(Math.abs(Date.parse(page.serverTime) - before), "the server's own clock, now").toBeLessThan(60_000);
    expect(reads.mints, "a screen with its switch off never asks the mint").toBe(0);

    const on = await rig({ scoringQr: true });
    const live = courtOf(await visit(on.link.code));
    expect(live.scoring).toEqual({ fixtureId: on.fixtureId, path: expect.stringMatching(SCORE_PATH) });
    expect(reads.mints, "asked once, for the one match that was offered").toBe(1);
  });

  it("the screen's locale is the organisation's default; `?lang=` wins over it; a lang nobody ships falls back to the organisation's", async () => {
    const { day, link } = await rig();
    let checked = 0;
    for (const [orgLocale, lang, want] of [
      ["en", undefined, "en"],
      ["es", undefined, "es"],
      ["fr", undefined, "fr"],
      ["nl", undefined, "nl"],
      ["es", "nl", "nl"],
      ["en", "fr", "fr"],
      ["es", "pseudo", "es"],
      ["es", "en-XA", "es"],
      ["fr", "", "fr"],
    ] as const) {
      await sql`update organizations set default_locale = ${orgLocale} where id = ${day.orgId}`;
      const page = courtOf(await visit(link.code, freshIp(), lang === undefined ? {} : { lang }));
      expect(page.locale, `org ${orgLocale}, ?lang=${String(lang)}`).toBe(want);
      checked++;
    }
    expect(checked, "anti-vacuity: nine cases").toBe(9);
  });

  it("a second visit re-shows the same scoring path and mints no second link (a second call)", async () => {
    const { link, fixtureId } = await rig({ scoringQr: true });
    const first = courtOf(await visit(link.code));
    const second = courtOf(await visit(link.code));
    expect(second.scoring, "a re-show").toEqual(first.scoring);
    expect(first.scoring?.fixtureId).toBe(fixtureId);
    const [{ n }] = await sql<{ n: number }[]>`select count(*)::int as n from device_links where tv_link_id = ${link.id}`;
    expect(n, "one scoring link, however many visits").toBe(1);
  });

  it("is the SAME door as the poll: with the switch on, the page's view and scoring equal the endpoint's (e)", async () => {
    const { link } = await rig({ scoringQr: true });
    const req = new Request("http://localhost:3000/x", { headers: { "x-forwarded-for": freshIp() } });
    const poll = await tvViewAnswer(req, link.code);
    const page = courtOf(await visit(link.code));
    expect(page.view).toEqual(poll.view);
    expect(page.scoring).toEqual(poll.scoring);
    expect(poll.scoring, "premise: the switch is on, so there is a path to compare").not.toBeNull();
  });
});

describe.skipIf(!HAS_DB)("tvPage: a code that opens nothing (b) and a wall (c)", () => {
  const UNAVAILABLE = { kind: "unavailable" };

  it("unknown, malformed, lowercase, empty and over-long codes are ONE answer, with nothing in it", async () => {
    const { link } = await rig({ scoringQr: true });
    const cases = [generateTvCode(), "", "ABC", "ABCDEFGHI", link.code.toLowerCase(), `${link.code} `, "ABCDEFG1", "../../etc"];
    expect(new Set(cases).size, "anti-vacuity: eight different inputs").toBe(8);
    for (const code of cases) expect(await visit(code), JSON.stringify(code)).toEqual(UNAVAILABLE);
    expect(reads.mints, "none of them reached the mint").toBe(0);
  });

  it("a revoked code and a regenerated one (the OLD code) open nothing, while the new code opens the court (positive pair)", async () => {
    const r = await rig({ scoringQr: true });
    expect((await visit(r.link.code)).kind, "premise: it opens before").toBe("court");
    const next = await regenerateTvLink(r.day.auth, r.link.id);
    expect(next.code, "premise: a new code").not.toBe(r.link.code);
    expect(await visit(r.link.code), "the old code").toEqual(UNAVAILABLE);
    expect((await visit(next.code)).kind, "the new code").toBe("court");
    await revokeTvLink(r.day.auth, next.id);
    expect(await visit(next.code), "revoked").toEqual(UNAVAILABLE);
  });

  it("a code whose competition or court was archived opens nothing: no org data, no 500 (review focus 2)", async () => {
    const a = await rig();
    await sql`update courts set archived_at = now() where id = ${a.day.courts.c1}`;
    expect(await visit(a.link.code), "an archived court").toEqual(UNAVAILABLE);
    const b = await rig();
    await sql`update competitions set status = 'archived' where id = ${b.day.comp.id}`;
    expect(await visit(b.link.code), "an archived competition").toEqual(UNAVAILABLE);
  });

  it("a wall code opens as a wall that carries its OWN view (the courts, the competition), the server's clock and its locale, and no scoring path; the court link beside it carries a path (the pair)", async () => {
    const { day, link, fixtureId } = await rig({ scoringQr: true });
    const wall = await createTvLink(day.auth, { kind: "wall", competitionId: day.comp.id });
    const before = Date.now();
    const page = wallOf(await visit(wall.code));
    expect(page.view).toMatchObject({ state: "ready", competitionId: day.comp.id, courts: [{ courtName: "Court 1", state: "live", match: { fixtureId } }] });
    expect(page.view.courts.length, "anti-vacuity: a court was drawn from").toBeGreaterThan(0);
    expect(Math.abs(Date.parse(page.serverTime) - before), "the server's own clock, now").toBeLessThan(60_000);
    expect(page.locale).toBe("en");
    expect("scoring" in page, "a wall carries no scoring path at all").toBe(false);
    expect(reads.mints, "a wall never mints").toBe(0);
    expect(courtOf(await visit(link.code)).scoring, "the court link beside it does").not.toBeNull();
  });

  it("a wall is read ONCE per visit (the door answers it; the page does not read the wall and throw it away)", async () => {
    const { day } = await rig();
    const wall = await createTvLink(day.auth, { kind: "wall", competitionId: day.comp.id });
    const before = reads.wallReads;
    await visit(wall.code);
    expect(reads.wallReads - before, "one wall read for one visit").toBe(1);
  });

  it("a wall's locale is the organisation's default and `?lang=` wins over it, as a court's does", async () => {
    const { day } = await rig();
    const wall = await createTvLink(day.auth, { kind: "wall", competitionId: day.comp.id });
    let checked = 0;
    for (const [orgLocale, lang, want] of [
      ["es", undefined, "es"],
      ["fr", undefined, "fr"],
      ["es", "nl", "nl"],
      ["es", "pseudo", "es"],
    ] as const) {
      await sql`update organizations set default_locale = ${orgLocale} where id = ${day.orgId}`;
      expect(wallOf(await visit(wall.code, freshIp(), lang === undefined ? {} : { lang })).locale, `org ${orgLocale}, ?lang=${String(lang)}`).toBe(want);
      checked++;
    }
    expect(checked, "anti-vacuity: four cases").toBe(4);
  });

  it("is the SAME door as the poll: the page's wall view equals the endpoint's, and a wall with no court placed is a READY wall with none (not unavailable)", async () => {
    const { day } = await rig();
    const wall = await createTvLink(day.auth, { kind: "wall", competitionId: day.comp.id });
    const req = new Request("http://localhost:3000/x", { headers: { "x-forwarded-for": freshIp() } });
    const poll = await tvViewAnswer(req, wall.code);
    expect(wallOf(await visit(wall.code)).view).toEqual(poll.view);
    // The empty case: a competition whose matches are on no court.
    await sql`update fixtures set court_id = null where division_id in (select id from divisions where competition_id = ${day.comp.id})`;
    const empty = wallOf(await visit(wall.code));
    expect(empty.view.state).toBe("ready");
    expect(empty.view.courts, "no court holds a match").toEqual([]);
  });

  it("a revoked wall, and one of an archived competition, open nothing: the one neutral answer (after a change)", async () => {
    const a = await rig();
    const wallA = await createTvLink(a.day.auth, { kind: "wall", competitionId: a.day.comp.id });
    expect((await visit(wallA.code)).kind, "premise: it opens before").toBe("wall");
    await revokeTvLink(a.day.auth, wallA.id);
    expect(await visit(wallA.code), "revoked").toEqual(UNAVAILABLE);
    const b = await rig();
    const wallB = await createTvLink(b.day.auth, { kind: "wall", competitionId: b.day.comp.id });
    await sql`update competitions set status = 'archived' where id = ${b.day.comp.id}`;
    expect(await visit(wallB.code), "an archived competition's wall").toEqual(UNAVAILABLE);
  });

  it("the switch turned off after the page was first drawn takes the path away on the next visit (a second call, after a change)", async () => {
    const { day, link, fixtureId } = await rig({ scoringQr: true });
    expect(courtOf(await visit(link.code)).scoring?.fixtureId).toBe(fixtureId);
    await setScoringQr(day.auth, link.id, false);
    expect(courtOf(await visit(link.code)).scoring).toBeNull();
  });
});

describe.skipIf(!HAS_DB)("tvPage: a court link must answer a court's view (the guard that replaced a cast)", () => {
  const WALL_VIEW = {
    state: "ready",
    courts: [],
    competitionId: "c",
    competitionName: "n",
    realtime: false,
    divisionIds: [],
    nextRefreshAt: null,
    sponsor: null,
  };
  const NEUTRAL_VIEW = { ...unavailableCourtView(), ...unavailableWallView(), state: "unavailable" };
  // A slideshow's channel, written out: the third kind of view a link can answer, which neither a court's nor a wall's page may draw.
  const CHANNEL_VIEW = {
    state: "on_air",
    locale: "en",
    competitionId: "c",
    competitionName: "n",
    crestUrl: null,
    themeStyle: null,
    sponsors: [],
    divisions: [],
    live: [],
    generatedAt: "2026-12-08T10:00:00.000Z",
    nextRefreshAt: null,
  };

  it("a court link whose answer is a wall's view, the neutral view, an unavailable court's or a slideshow's is REFUSED loudly, never drawn as a court; a real court's view passes (the pair)", async () => {
    const { link, day } = await rig();
    const courtLink = { ...link, orgId: day.orgId };
    let refused = 0;
    for (const [name, view] of [
      ["a wall's", WALL_VIEW],
      ["the neutral", NEUTRAL_VIEW],
      ["an unavailable court's", unavailableCourtView()],
      ["a slideshow's", CHANNEL_VIEW],
    ] as const) {
      answerOverride.value = { answer: { view, scoring: null, serverTime: new Date().toISOString() }, link: courtLink };
      await expect(visit(link.code), name).rejects.toThrow(/not a court's view/);
      refused++;
    }
    expect(refused, "anti-vacuity: four wrong views, each refused").toBe(4);
    // The pair: the real reader's answer for the same link is a court, and the page draws it.
    answerOverride.value = null;
    expect(courtOf(await visit(link.code)).view).toMatchObject({ state: "live", courtName: "Court 1" });
  });

  it("the refusal names the link's row, never its code or a scoring path", async () => {
    const { link, day } = await rig();
    answerOverride.value = { answer: { view: WALL_VIEW, scoring: null, serverTime: new Date().toISOString() }, link: { ...link, orgId: day.orgId } };
    const err = await visit(link.code).then(() => null, (e: unknown) => e as Error);
    expect(err, "premise: it refused").not.toBeNull();
    expect(err!.message).toContain(link.id);
    expect(err!.message).not.toContain(link.code);
  });

  it("and a WALL link whose answer is a court's view, the neutral view, an unavailable wall or a slideshow's is refused the same way, naming the row and not the code; a real wall passes (the pair)", async () => {
    const { day } = await rig();
    const wall = await createTvLink(day.auth, { kind: "wall", competitionId: day.comp.id });
    const wallLink = { ...wall, orgId: day.orgId };
    const court = await rig();
    const courtView = (await tvViewAnswer(new Request("http://localhost:3000/x", { headers: { "x-forwarded-for": freshIp() } }), court.link.code)).view;
    let refused = 0;
    for (const [name, view] of [
      ["a court's", courtView],
      ["the neutral", NEUTRAL_VIEW],
      ["an unavailable wall's", { ...WALL_VIEW, state: "unavailable" }],
      ["a slideshow's", CHANNEL_VIEW],
    ] as const) {
      answerOverride.value = { answer: { view, scoring: null, serverTime: new Date().toISOString() }, link: wallLink };
      const err = await visit(wall.code).then(
        () => null,
        (e: unknown) => e as Error,
      );
      expect(err, name).not.toBeNull();
      expect(err!.message, name).toMatch(/not a wall's view/);
      expect(err!.message, name).toContain(wall.id);
      expect(err!.message, name).not.toContain(wall.code);
      refused++;
    }
    expect(refused, "anti-vacuity: four wrong views, each refused").toBe(4);
    answerOverride.value = null;
    expect(wallOf(await visit(wall.code)).view).toMatchObject({ state: "ready", courts: [{ courtName: "Court 1" }] });
  });

  it("and a SLIDESHOW link whose answer is a court's view, a wall's, the neutral view or an unavailable channel is refused the same way, naming the row and not the code; so is a slideshow row with no competition; a real channel passes (the pair)", async () => {
    const { day } = await rig();
    const show = await createTvLink(day.auth, { kind: "slideshow", competitionId: day.comp.id });
    const showLink = { ...show, orgId: day.orgId };
    const court = await rig();
    const courtView = (await tvViewAnswer(new Request("http://localhost:3000/x", { headers: { "x-forwarded-for": freshIp() } }), court.link.code)).view;
    let refused = 0;
    for (const [name, view, link] of [
      ["a court's", courtView, showLink],
      ["a wall's", WALL_VIEW, showLink],
      ["the neutral", NEUTRAL_VIEW, showLink],
      ["an unavailable channel's", { ...CHANNEL_VIEW, state: "unavailable" }, showLink],
      // The row itself is broken: a slideshow always belongs to a competition.
      ["a channel's, for a row with no competition", CHANNEL_VIEW, { ...showLink, competitionId: null }],
    ] as const) {
      answerOverride.value = { answer: { view, scoring: null, serverTime: new Date().toISOString() }, link };
      const err = await visit(show.code).then(
        () => null,
        (e: unknown) => e as Error,
      );
      expect(err, name).not.toBeNull();
      expect(err!.message, name).toMatch(/not a channel's view/);
      expect(err!.message, name).toContain(show.id);
      expect(err!.message, name).not.toContain(show.code);
      refused++;
    }
    expect(refused, "anti-vacuity: five wrong answers, each refused").toBe(5);
    answerOverride.value = null;
    expect((await visit(show.code)).kind, "the real reader's answer for the same link is the channel").toBe("slideshow");
  });
});

describe.skipIf(!HAS_DB)("tvPage: the limits (d)", () => {
  it("answers `throttled` once an address has spent its budget for a code, and reads NOTHING when it does: no lookup, no scoring mint; another address is served", async () => {
    const { link } = await rig({ scoringQr: true });
    const ip = freshIp();
    for (let i = 0; i < TV_PAGE_CODE_LIMIT.max; i++) expect((await visit(link.code, ip)).kind, `visit ${i + 1}`).toBe("court");
    const [lookups, mints] = [reads.lookups, reads.mints];
    expect(lookups, "premise: every allowed visit looked the code up (the view read looks it up again, so at least one each)").toBeGreaterThanOrEqual(TV_PAGE_CODE_LIMIT.max);
    expect((await visit(link.code, ip)).kind).toBe("throttled");
    expect([reads.lookups, reads.mints], "the refused visit touched neither the link table nor the mint").toEqual([lookups, mints]);
    expect((await visit(link.code, freshIp())).kind, "a different address is served").toBe("court");
  });

  it("the per-code bucket is per address AND code: one address spending one code's budget can still open another code", async () => {
    const a = await rig();
    const b = await rig();
    const ip = freshIp();
    for (let i = 0; i < TV_PAGE_CODE_LIMIT.max; i++) await visit(a.link.code, ip);
    expect((await visit(a.link.code, ip)).kind).toBe("throttled");
    expect((await visit(b.link.code, ip)).kind, "the other code, the same address").toBe("court");
  });

  it("the address ceiling spans every code: a loop over made-up codes stops at it, a malformed one spends only the ceiling", async () => {
    const { link } = await rig();
    const ip = freshIp();
    for (let i = 0; i < TV_PAGE_IP_LIMIT.max; i++) await visit(i % 2 === 0 ? generateTvCode() : "junk", ip);
    expect((await visit(link.code, ip)).kind, "the ceiling is spent: even the one live code waits").toBe("throttled");
    expect(buckets.get(`rl:tvpage:code:${ip}:junk`), "a malformed string spent no per-code bucket").toBeUndefined();
    expect(TV_PAGE_IP_LIMIT.max, "the ceiling is above one code's budget").toBeGreaterThan(TV_PAGE_CODE_LIMIT.max);
  });

  it("the page's buckets are its OWN: page loads do not spend the polls' budget, and a poll does not spend the page's", async () => {
    const { link } = await rig();
    const ip = freshIp();
    const req = new Request("http://localhost:3000/x", { headers: { "x-forwarded-for": ip } });
    for (let i = 0; i < 5; i++) await visit(link.code, ip);
    await tvViewAnswer(req, link.code);
    expect(buckets.get(`rl:tvview:code:${ip}:${link.code}`), "five page loads spent none of the poll's per-code bucket").toBe(1);
    expect(buckets.get(`rl:tvpage:code:${ip}:${link.code}`), "and the poll none of the page's").toBe(5);
  });

  it("keys on the deployment's client (the one reader, `clientIp`): Fly's peer, never an X-Forwarded-For hop the visitor wrote, so a fresh hop is not a fresh bucket", async () => {
    const { link } = await rig();
    const peer = freshIp();
    for (let i = 0; i < TV_PAGE_CODE_LIMIT.max; i++) {
      await tvPage(new Headers({ "fly-client-ip": peer, "x-forwarded-for": `10.9.8.${i}` }), link.code);
    }
    const forged = await tvPage(new Headers({ "fly-client-ip": peer, "x-forwarded-for": "10.9.8.250" }), link.code);
    expect(forged.kind, "a new hop in X-Forwarded-For is the same client").toBe("throttled");
    expect(buckets.get(`rl:tvpage:code:${peer}:${link.code}`), "the bucket is the peer's").toBe(TV_PAGE_CODE_LIMIT.max + 1);
    expect([...buckets.keys()].some((k) => k.includes("10.9.8.")), "no bucket was made of a forged hop").toBe(false);
  });

  it("a throttled answer carries none of the org's data: its kind, the locale the visitor asked for (English by default), and a clock", async () => {
    const { link } = await rig();
    const ip = freshIp();
    for (let i = 0; i < TV_PAGE_CODE_LIMIT.max; i++) await visit(link.code, ip);
    const asked = await visit(link.code, ip, { lang: "fr" });
    const bare = await visit(link.code, ip);
    for (const refused of [asked, bare]) expect(Object.keys(refused).sort()).toEqual(["kind", "locale", "serverTime"]);
    expect([asked, bare].map((r) => (r.kind === "throttled" ? r.locale : r.kind))).toEqual(["fr", "en"]);
  });

  it("fails OPEN: Redis configured but not counting still serves the page (a blip must not blank a hall), and the counter coming back limits again", async () => {
    const { link } = await rig();
    cache.configured = true;
    __setRateLimitCounterForTests(async () => null);
    const ip = freshIp();
    for (let i = 0; i < 3; i++) expect((await visit(link.code, ip)).kind, `outage visit ${i + 1}`).toBe("court");
    expect((await visit("junk", ip)).kind, "and a made-up code still opens nothing").toBe("unavailable");
    cache.configured = false;
    __setRateLimitCounterForTests(async (key) => ({ count: (await countInMemory(key)).count + 10_000, ttlMs: 41_000 }));
    expect((await visit(link.code, ip)).kind, "the counter is back and the bucket is over").toBe("throttled");
  });

  it("nothing secret reaches a log: not the code, not the scoring path, whatever the page did", async () => {
    const { link } = await rig({ scoringQr: true });
    const page = courtOf(await visit(link.code));
    await visit("junk");
    expect(page.scoring!.path.length, "premise: there was a path to look for").toBeGreaterThan(40);
    const text = JSON.stringify(
      logged.calls.map((c) => c.args),
      (_k, v) => (v instanceof Error ? v.message : v),
    );
    expect(text).not.toContain(link.code);
    expect(text).not.toContain(page.scoring!.path);
  });
});
