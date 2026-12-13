// Hall TV court screens, plan Task 9: the organiser's screen-link doors over HTTP (GET list, POST create, PATCH switch, DELETE revoke,
// POST regenerate), driven through their real handlers over a real session. The link service's own suite (server/tv/__tests__/
// links.test.ts, screens.test.ts) proves the rules; this file proves the ROUTES: the wire shape (snake_case, v1 envelope), the status
// codes, that every answer that carries a code is private/no-store, who may call (403 from EACH route for a non-manager, one test per
// route, with the manager's positive pair), and the IDOR on `[linkId]` against `[id]` (another competition's or organisation's link
// must not work through this competition's URL, and the link is left as it was).
// Expected values are the brief's: the switch is OFF by default, a regenerate gives a new code and keeps the switch, a revoked link is
// gone from the list, a wall never takes the switch. Real Postgres required (skipped without DATABASE_URL; CI runs them).
import { describe, expect, it, vi } from "vitest";

const authState = vi.hoisted(() => ({ userId: "" }));

vi.mock("@/lib/auth", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/auth")>();
  return {
    ...actual,
    requireUser: async () => ({ id: authState.userId }),
    getCurrentUser: async () => ({ id: authState.userId }),
    getActiveOrgId: async () => null,
  };
});
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => undefined, set: () => {}, delete: () => {} }),
  headers: async () => new Headers(),
}));
// Every log line and analytics event the routes cause, recorded: a screen's code is its address and must reach neither (one test below).
const sink = vi.hoisted(() => ({ logged: [] as unknown[][], captured: [] as unknown[][] }));
vi.mock("@/server/logger", () => {
  const rec = (...a: unknown[]) => void sink.logged.push(a);
  const quiet: Record<string, unknown> = { info: rec, warn: rec, error: rec, debug: rec, trace: rec, fatal: rec };
  quiet.child = () => quiet;
  return { log: quiet };
});
vi.mock("@/lib/posthog-server", async (orig) => ({
  ...(await orig<typeof import("@/lib/posthog-server")>()),
  captureServer: (...a: unknown[]) => void sink.captured.push(a),
}));
// The per-IP mint bucket: every key and config the routes ask of the limiter, and a switch to make it refuse (the 429).
const limiter = vi.hoisted(() => ({ asked: [] as [string, unknown][], refuse: false }));
vi.mock("@/lib/rate-limit", async (orig) => {
  const actual = await orig<typeof import("@/lib/rate-limit")>();
  const { HttpError } = await import("@/lib/errors");
  return {
    ...actual,
    rateLimit: async (key: string, cfg: unknown) => {
      limiter.asked.push([key, cfg]);
      if (limiter.refuse) throw new HttpError(429, "Too many requests", "RATE_LIMITED");
    },
  };
});
// How many times a route reached the link SERVICE. The service refuses a non-manager too (`requireManager`), so a 403 alone cannot tell
// the route's own door (`requireResourceAuth`) from the service behind it: two guards covering for each other, each untested. A
// refused request must be refused BEFORE the service is called, so the 403 tests assert this stays 0 (and the manager's pair, that it moves).
const reached = vi.hoisted(() => ({ calls: 0 }));
vi.mock("@/server/tv/screens", async (orig) => {
  const real = await orig<typeof import("@/server/tv/screens")>();
  return {
    ...real,
    listTvScreens: (...a: Parameters<typeof real.listTvScreens>) => (reached.calls++, real.listTvScreens(...a)),
    tvLinkOfCompetition: (...a: Parameters<typeof real.tvLinkOfCompetition>) => (reached.calls++, real.tvLinkOfCompetition(...a)),
  };
});
vi.mock("@/server/tv/links", async (orig) => {
  const real = await orig<typeof import("@/server/tv/links")>();
  return {
    ...real,
    ensureTvLink: (...a: Parameters<typeof real.ensureTvLink>) => (reached.calls++, real.ensureTvLink(...a)),
    setScoringQr: (...a: Parameters<typeof real.setScoringQr>) => (reached.calls++, real.setScoringQr(...a)),
    setSlideshowDivisions: (...a: Parameters<typeof real.setSlideshowDivisions>) => (reached.calls++, real.setSlideshowDivisions(...a)),
    revokeTvLink: (...a: Parameters<typeof real.revokeTvLink>) => (reached.calls++, real.revokeTvLink(...a)),
    regenerateTvLink: (...a: Parameters<typeof real.regenerateTvLink>) => (reached.calls++, real.regenerateTvLink(...a)),
  };
});

import { sql } from "@/lib/db";
import { DEVICE_LINK_MINT_LIMIT } from "@/lib/rate-limit";
import { buildOpenApiDocument } from "@/server/api-v1/openapi";
import { NEVER_KEY_ROUTES, matchKeyRoute } from "@/server/api-v1/key-scopes";
import { TvLink, TvScreens, TvSlideshow } from "@/server/api-v1/schemas";
import { isTvCodeShape } from "@/server/tv/links";
import { createTvLink } from "@/server/tv/links";
import { makeUser } from "@/server/usecases/__tests__/_seed";
import { place } from "@/server/usecases/__tests__/_match-day-seed";
import { HAS_DB, registerCourtViewRig, seedCompetition, seedDay } from "@/server/tv/__tests__/_court-view-rig";
import { GET as listGet, POST as createPost } from "../route";
import { DELETE as revokeDelete, PATCH as togglePatch } from "../[linkId]/route";
import { POST as regeneratePost } from "../[linkId]/regenerate/route";

registerCourtViewRig();

interface Envelope<T> { ok: boolean; data?: T; error?: { code: string; message: string } }
/** The route context Next hands a handler: `{ id }` for the list and create routes, `{ id, linkId }` for the three link routes. */
function ctx(id: string): { params: Promise<{ id: string }> };
function ctx(id: string, linkId: string): { params: Promise<{ id: string; linkId: string }> };
function ctx(id: string, linkId?: string) {
  return { params: Promise.resolve(linkId === undefined ? { id } : { id, linkId }) };
}
const json = (method: string, body?: unknown): Request =>
  new Request("https://test.local/api/v1/competitions/x/tv-links", {
    method, headers: { "content-type": "application/json" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
const NO_STORE = "private, no-store";

/** The seeded competition's one live division, as the wire names it. */
const doubles = (day: { comp: { divisionId: string } }) => [{ id: day.comp.divisionId, name: "Doubles" }];

async function dataOf<T>(res: Response): Promise<T> {
  return ((await res.json()) as Envelope<T>).data as T;
}
async function viewerOf(orgId: string): Promise<string> {
  const viewer = await makeUser("viewer");
  await sql`insert into org_members (org_id, user_id, role) values (${orgId}, ${viewer.id}, 'viewer')`;
  return viewer.id;
}

describe.skipIf(!HAS_DB)("tv-links routes", () => {
  it("the whole sequence for a manager: empty list, create (off), idempotent second create, switch on and READ BACK, regenerate (new code, switch kept), revoke twice, then the dead link is a clean 404", async () => {
    const day = await seedDay();
    authState.userId = day.auth.userId!;
    await place(day, day.comp.fixtures[0]!.id, 0, day.courts.c1);
    const listed = async () => TvScreens.parse(await dataOf(await listGet(json("GET"), ctx(day.comp.id))));
    const courtRow = async () => (await listed()).courts.find((c) => c.court_id === day.courts.c1)!;

    // EMPTY / initial: the court is listed (it holds a match), with no screen and no wall.
    const first = await listGet(json("GET"), ctx(day.comp.id));
    expect(first.status).toBe(200);
    expect(first.headers.get("cache-control")).toBe(NO_STORE);
    expect(TvScreens.parse(await dataOf(first))).toEqual({
      courts: [{ court_id: day.courts.c1, court_name: "Court 1", venue_name: "Hall A", link: null }],
      wall: null,
      slideshow: null,
      divisions: doubles(day),
    });

    const created = await createPost(json("POST", { kind: "court", court_id: day.courts.c1 }), ctx(day.comp.id));
    expect(created.status).toBe(201);
    expect(created.headers.get("cache-control")).toBe(NO_STORE);
    const link = TvLink.parse(await dataOf(created));
    expect(link).toMatchObject({ kind: "court", court_id: day.courts.c1, scoring_qr: false });
    expect(isTvCodeShape(link.code), "an 8-character base32 code").toBe(true);
    expect((await courtRow()).link).toEqual(link);

    // A second create (a second tap, a second tab) answers the SAME link, as 200: it minted nothing (review m2).
    const again = await createPost(json("POST", { kind: "court", court_id: day.courts.c1 }), ctx(day.comp.id));
    expect(again.status, "a re-shown link is 200, not 201").toBe(200);
    expect(again.headers.get("cache-control")).toBe(NO_STORE);
    expect(TvLink.parse(await dataOf(again))).toEqual(link);

    const on = await togglePatch(json("PATCH", { scoring_qr: true }), ctx(day.comp.id, link.id));
    expect(on.status).toBe(200);
    expect(on.headers.get("cache-control")).toBe(NO_STORE);
    expect(TvLink.parse(await dataOf(on))).toEqual({ ...link, scoring_qr: true });
    expect((await courtRow()).link!.scoring_qr, "the list reads the switch back from the link").toBe(true);

    const regen = await regeneratePost(json("POST"), ctx(day.comp.id, link.id));
    expect(regen.status).toBe(201);
    expect(regen.headers.get("cache-control")).toBe(NO_STORE);
    const fresh = TvLink.parse(await dataOf(regen));
    expect(fresh.id).not.toBe(link.id);
    expect(fresh.code, "the old code dies").not.toBe(link.code);
    expect(fresh).toMatchObject({ kind: "court", court_id: day.courts.c1, scoring_qr: true });
    expect((await courtRow()).link).toEqual(fresh);
    expect(JSON.stringify(await listed())).not.toContain(link.code);

    const gone = await revokeDelete(json("DELETE"), ctx(day.comp.id, fresh.id));
    expect(gone.status).toBe(204);
    expect((await revokeDelete(json("DELETE"), ctx(day.comp.id, fresh.id))).status, "Revoke twice").toBe(204);
    expect((await courtRow()).link).toBeNull();
    // Revoke then toggle / regenerate: refused cleanly, nothing moves.
    expect((await togglePatch(json("PATCH", { scoring_qr: false }), ctx(day.comp.id, fresh.id))).status).toBe(404);
    expect((await regeneratePost(json("POST"), ctx(day.comp.id, fresh.id))).status).toBe(404);
    expect((await courtRow()).link).toBeNull();
  });

  it("no screen code ever reaches a log line or an analytics event, through create, switch, regenerate and revoke of a court and the wall", async () => {
    const day = await seedDay();
    authState.userId = day.auth.userId!;
    await place(day, day.comp.fixtures[0]!.id, 0, day.courts.c1);
    sink.logged.length = 0;
    sink.captured.length = 0;
    const codes: string[] = [];
    const court = TvLink.parse(await dataOf(await createPost(json("POST", { kind: "court", court_id: day.courts.c1 }), ctx(day.comp.id))));
    codes.push(court.code);
    expect((await togglePatch(json("PATCH", { scoring_qr: true }), ctx(day.comp.id, court.id))).status).toBe(200);
    const fresh = TvLink.parse(await dataOf(await regeneratePost(json("POST"), ctx(day.comp.id, court.id))));
    codes.push(fresh.code);
    const wall = TvLink.parse(await dataOf(await createPost(json("POST", { kind: "wall" }), ctx(day.comp.id))));
    codes.push(wall.code);
    expect((await revokeDelete(json("DELETE"), ctx(day.comp.id, fresh.id))).status).toBe(204);
    expect((await revokeDelete(json("DELETE"), ctx(day.comp.id, wall.id))).status).toBe(204);
    // Anti-vacuity: the service did log its events (ready, ready, regenerated, revoked x2 = at least four), and three distinct codes were made.
    expect(new Set(codes).size, "three different codes were minted").toBe(3);
    const events = sink.logged.map((a) => a[1]);
    expect(events, "the service's own log lines were recorded").toEqual(expect.arrayContaining(["tv_link_ready", "tv_link_regenerated", "tv_link_revoked"]));
    expect(sink.logged.length).toBeGreaterThanOrEqual(5);
    const everything = JSON.stringify([sink.logged, sink.captured]);
    for (const code of codes) expect(everything, `code ${code} must not appear in any log line or analytics event`).not.toContain(code);
  });

  // Review m1: Regenerate mints a code, so it spends the same per-IP bound as a device link's mint (10 a minute), asked BEFORE anything
  // is read; a refused request changes nothing. Review m2: the first create is 201, a re-shown wall or court is 200.
  it("regenerate spends the per-IP mint bucket before it reads anything, and a refused one is 429 with the link untouched; the wall's first create is 201, its second 200", async () => {
    expect(DEVICE_LINK_MINT_LIMIT, "typed from the device-link mint bound the review named").toEqual({ max: 10, windowSeconds: 60 });
    const day = await seedDay();
    authState.userId = day.auth.userId!;
    const IP = "203.0.113.9";
    const asRequest = () =>
      new Request("https://test.local/api/v1/competitions/x/tv-links", { method: "POST", headers: { "x-forwarded-for": `${IP}, 10.0.0.1` } });
    const firstWall = await createPost(json("POST", { kind: "wall" }), ctx(day.comp.id));
    expect(firstWall.status, "a new wall is minted: 201").toBe(201);
    const wall = TvLink.parse(await dataOf(firstWall));
    expect((await createPost(json("POST", { kind: "wall" }), ctx(day.comp.id))).status, "the same wall re-shown: 200").toBe(200);

    limiter.asked.length = 0;
    const ok = await regeneratePost(asRequest(), ctx(day.comp.id, wall.id));
    expect(ok.status).toBe(201);
    const fresh = TvLink.parse(await dataOf(ok));
    expect(limiter.asked, "one ask, on the mint bucket, keyed on the client").toEqual([[`tvlink:${IP}`, DEVICE_LINK_MINT_LIMIT]]);

    // The pair that makes the order observable: an UNKNOWN link is a 404 when the bucket has room, and a 429 when it does not: only a
    // limiter that runs BEFORE the lookup can answer 429 for a link that does not exist (an existing link answers 429 either way).
    const UNKNOWN = "00000000-0000-4000-8000-00000000dead";
    expect((await regeneratePost(asRequest(), ctx(day.comp.id, UNKNOWN))).status, "room in the bucket: the unknown link is a 404").toBe(404);
    limiter.refuse = true;
    try {
      const calls = reached.calls;
      const unknown = await regeneratePost(asRequest(), ctx(day.comp.id, UNKNOWN));
      expect(unknown.status, "bucket spent: an unknown link is still 429, never the 404 the lookup would give").toBe(429);
      expect(reached.calls, "the unknown link was refused before anything was reached").toBe(calls);
      const refused = await regeneratePost(asRequest(), ctx(day.comp.id, fresh.id));
      expect(refused.status).toBe(429);
      expect(reached.calls, "refused before the door and the service were reached").toBe(calls);
    } finally {
      limiter.refuse = false;
    }
    expect(TvScreens.parse(await dataOf(await listGet(json("GET"), ctx(day.comp.id)))).wall, "the wall is still the one it was").toEqual(fresh);
    // The other doors are not on the bucket: create and revoke do not spend it.
    limiter.asked.length = 0;
    await revokeDelete(json("DELETE"), ctx(day.comp.id, fresh.id));
    await createPost(json("POST", { kind: "wall" }), ctx(day.comp.id));
    expect(limiter.asked, "only Regenerate mints on a tap").toEqual([]);
  });

  // Review m5 through the route: an archived court is a 404 and nothing is written; the court un-archived is a 201 (the pair).
  it("create for an archived court is 404 (nothing written); for the same court un-archived it is 201", async () => {
    const day = await seedDay();
    authState.userId = day.auth.userId!;
    await sql`update courts set archived_at = now() where id = ${day.courts.c1}`;
    const refused = await createPost(json("POST", { kind: "court", court_id: day.courts.c1 }), ctx(day.comp.id));
    expect(refused.status).toBe(404);
    expect(await sql`select 1 from tv_links where court_id = ${day.courts.c1}`, "nothing written").toHaveLength(0);
    await sql`update courts set archived_at = null where id = ${day.courts.c1}`;
    expect((await createPost(json("POST", { kind: "court", court_id: day.courts.c1 }), ctx(day.comp.id))).status).toBe(201);
  });

  it("the wall: create answers the wall link; it never takes the switch (422, left off); it regenerates and revokes like a court", async () => {
    const day = await seedDay();
    authState.userId = day.auth.userId!;
    const wall = TvLink.parse(await dataOf(await createPost(json("POST", { kind: "wall" }), ctx(day.comp.id))));
    expect(wall).toMatchObject({ kind: "wall", court_id: null, scoring_qr: false });
    expect(TvScreens.parse(await dataOf(await listGet(json("GET"), ctx(day.comp.id)))).wall).toEqual(wall);

    const refused = await togglePatch(json("PATCH", { scoring_qr: true }), ctx(day.comp.id, wall.id));
    expect(refused.status).toBe(422);
    expect(TvScreens.parse(await dataOf(await listGet(json("GET"), ctx(day.comp.id)))).wall!.scoring_qr).toBe(false);

    const fresh = TvLink.parse(await dataOf(await regeneratePost(json("POST"), ctx(day.comp.id, wall.id))));
    expect(fresh).toMatchObject({ kind: "wall", scoring_qr: false });
    expect(fresh.code).not.toBe(wall.code);
    expect((await revokeDelete(json("DELETE"), ctx(day.comp.id, fresh.id))).status).toBe(204);
    expect(TvScreens.parse(await dataOf(await listGet(json("GET"), ctx(day.comp.id)))).wall).toBeNull();
  });

  it("the slideshow: create answers its link (201, then 200); PATCH {division_ids} answers 200 and GET reads it back; a full list reads back as all; it never takes the scoring switch", async () => {
    const day = await seedDay();
    authState.userId = day.auth.userId!;
    const sibling = await seedCompetition(day.auth, "Football", [], { courts: [day.courts.c1], teams: ["Fb A", "Fb B"], competitionId: day.comp.id });
    const listed = async () => TvScreens.parse(await dataOf(await listGet(json("GET"), ctx(day.comp.id))));
    const created = await createPost(json("POST", { kind: "slideshow" }), ctx(day.comp.id));
    expect(created.status).toBe(201);
    const link = TvLink.parse(await dataOf(created));
    expect(link).toMatchObject({ kind: "slideshow", court_id: null, scoring_qr: false });
    expect((await createPost(json("POST", { kind: "slideshow" }), ctx(day.comp.id))).status, "re-shown: 200").toBe(200);
    expect((await listed()).slideshow).toEqual({ link, division_ids: null });
    expect((await listed()).divisions).toEqual([...doubles(day), { id: sibling.divisionId, name: "Teams" }]);

    const ticked = await togglePatch(json("PATCH", { division_ids: [sibling.divisionId] }), ctx(day.comp.id, link.id));
    expect(ticked.status).toBe(200);
    expect(ticked.headers.get("cache-control")).toBe(NO_STORE);
    expect(TvSlideshow.parse(await dataOf(ticked))).toEqual({ link, division_ids: [sibling.divisionId] });
    expect((await listed()).slideshow).toEqual({ link, division_ids: [sibling.divisionId] });

    // Every division ticked is stored as all, and the answer says so.
    const every = await togglePatch(json("PATCH", { division_ids: [day.comp.divisionId, sibling.divisionId] }), ctx(day.comp.id, link.id));
    expect(TvSlideshow.parse(await dataOf(every))).toEqual({ link, division_ids: null });
    expect((await listed()).slideshow!.division_ids).toBeNull();

    await togglePatch(json("PATCH", { division_ids: [day.comp.divisionId] }), ctx(day.comp.id, link.id));
    const back = await togglePatch(json("PATCH", { division_ids: null }), ctx(day.comp.id, link.id));
    expect(back.status).toBe(200);
    expect((await listed()).slideshow!.division_ids).toBeNull();

    // Refusals leave the ticks as they were: the schema's 400s (both keys at once, neither, an empty list, not an id) and the
    // service's 422s (a division that is not this competition's; the scoring switch on a slideshow).
    await togglePatch(json("PATCH", { division_ids: [sibling.divisionId] }), ctx(day.comp.id, link.id));
    const refused: [unknown, number][] = [
      [{ scoring_qr: false, division_ids: null }, 400],
      [{}, 400],
      [{ division_ids: [] }, 400],
      [{ division_ids: ["not-a-uuid"] }, 400],
      [{ division_ids: [(await seedDay()).comp.divisionId] }, 422],
      [{ scoring_qr: true }, 422],
    ];
    let checked = 0;
    for (const [body, status] of refused) {
      expect((await togglePatch(json("PATCH", body), ctx(day.comp.id, link.id))).status, JSON.stringify(body)).toBe(status);
      checked++;
    }
    expect(checked).toBe(6);
    expect((await listed()).slideshow).toEqual({ link, division_ids: [sibling.divisionId] });
  });

  it("answers a malformed body 400 (a court without a court, a wall with one, an extra field, a switch that is not a boolean) and another organisation's court 404", async () => {
    const day = await seedDay();
    const other = await seedDay();
    authState.userId = day.auth.userId!;
    const link = TvLink.parse(await dataOf(await createPost(json("POST", { kind: "court", court_id: day.courts.c1 }), ctx(day.comp.id))));
    const bad = [
      json("POST", { kind: "court" }),
      json("POST", { kind: "wall", court_id: day.courts.c1 }),
      json("POST", { kind: "court", court_id: day.courts.c1, scoring_qr: true }),
      json("POST", { kind: "poster" }),
      json("POST", { kind: "slideshow", court_id: day.courts.c1 }),
      json("POST", { kind: "court", court_id: "not-a-uuid" }),
    ];
    for (const req of bad) expect((await createPost(req, ctx(day.comp.id))).status).toBe(400);
    for (const body of [{ scoring_qr: "yes" }, {}, { scoring_qr: true, extra: 1 }]) {
      expect((await togglePatch(json("PATCH", body), ctx(day.comp.id, link.id))).status, JSON.stringify(body)).toBe(400);
    }
    expect(bad.length + 3, "nine malformed bodies checked").toBe(9);
    expect((await createPost(json("POST", { kind: "court", court_id: other.courts.c1 }), ctx(day.comp.id))).status).toBe(404);
    // Nothing was written by any of them: the one court link is still the only live link, and still off.
    const [{ n }] = await sql<{ n: number }[]>`select count(*)::int as n from tv_links where competition_id = ${day.comp.id}`;
    expect(n).toBe(1);
    expect((await sql<{ scoring_qr: boolean }[]>`select scoring_qr from tv_links where id = ${link.id}`)[0]!.scoring_qr).toBe(false);
  });

  // The 403 test of each route: one test per route (the brief), each with its manager's positive pair so a door that refuses everyone
  // cannot pass.
  describe("a non-manager gets 403", () => {
    async function rig() {
      const day = await seedDay();
      authState.userId = day.auth.userId!;
      const link = TvLink.parse(await dataOf(await createPost(json("POST", { kind: "court", court_id: day.courts.c1 }), ctx(day.comp.id))));
      return { day, link, viewer: await viewerOf(day.orgId) };
    }

    // Refused at the door: the service was never reached (see `reached`); the manager's pair reaches it.
    const refusedAtTheDoor = async (call: () => Promise<Response>): Promise<void> => {
      reached.calls = 0;
      expect((await call()).status).toBe(403);
      expect(reached.calls, "the route's own door refused it before the link service").toBe(0);
    };
    const reachesTheService = async (call: () => Promise<Response>, status: number): Promise<void> => {
      reached.calls = 0;
      expect((await call()).status).toBe(status);
      expect(reached.calls, "the manager's pair does reach the service").toBeGreaterThan(0);
    };

    it("GET list", async () => {
      const { day, viewer } = await rig();
      authState.userId = viewer;
      await refusedAtTheDoor(() => listGet(json("GET"), ctx(day.comp.id)));
      authState.userId = day.auth.userId!;
      await reachesTheService(() => listGet(json("GET"), ctx(day.comp.id)), 200);
    });

    it("POST create", async () => {
      const { day, viewer } = await rig();
      authState.userId = viewer;
      await refusedAtTheDoor(() => createPost(json("POST", { kind: "court", court_id: day.courts.c2 }), ctx(day.comp.id)));
      expect((await sql<{ n: number }[]>`select count(*)::int as n from tv_links where court_id = ${day.courts.c2}`)[0]!.n, "nothing written").toBe(0);
      authState.userId = day.auth.userId!;
      await reachesTheService(() => createPost(json("POST", { kind: "court", court_id: day.courts.c2 }), ctx(day.comp.id)), 201);
    });

    it("PATCH switch", async () => {
      const { day, link, viewer } = await rig();
      authState.userId = viewer;
      await refusedAtTheDoor(() => togglePatch(json("PATCH", { scoring_qr: true }), ctx(day.comp.id, link.id)));
      expect((await sql<{ scoring_qr: boolean }[]>`select scoring_qr from tv_links where id = ${link.id}`)[0]!.scoring_qr, "still off").toBe(false);
      authState.userId = day.auth.userId!;
      await reachesTheService(() => togglePatch(json("PATCH", { scoring_qr: true }), ctx(day.comp.id, link.id)), 200);
    });

    it("PATCH division ticks", async () => {
      const { day, viewer } = await rig();
      authState.userId = day.auth.userId!;
      const show = TvLink.parse(await dataOf(await createPost(json("POST", { kind: "slideshow" }), ctx(day.comp.id))));
      const patch = () => togglePatch(json("PATCH", { division_ids: [day.comp.divisionId] }), ctx(day.comp.id, show.id));
      authState.userId = viewer;
      await refusedAtTheDoor(patch);
      authState.userId = day.auth.userId!;
      await reachesTheService(patch, 200);
    });

    it("DELETE revoke", async () => {
      const { day, link, viewer } = await rig();
      authState.userId = viewer;
      await refusedAtTheDoor(() => revokeDelete(json("DELETE"), ctx(day.comp.id, link.id)));
      expect((await sql<{ revoked_at: Date | null }[]>`select revoked_at from tv_links where id = ${link.id}`)[0]!.revoked_at, "still live").toBeNull();
      authState.userId = day.auth.userId!;
      await reachesTheService(() => revokeDelete(json("DELETE"), ctx(day.comp.id, link.id)), 204);
    });

    it("POST regenerate", async () => {
      const { day, link, viewer } = await rig();
      authState.userId = viewer;
      await refusedAtTheDoor(() => regeneratePost(json("POST"), ctx(day.comp.id, link.id)));
      expect((await sql<{ n: number }[]>`select count(*)::int as n from tv_links where competition_id = ${day.comp.id}`)[0]!.n, "no replacement minted").toBe(1);
      authState.userId = day.auth.userId!;
      await reachesTheService(() => regeneratePost(json("POST"), ctx(day.comp.id, link.id)), 201);
    });
  });

  // IDOR: the link service takes a link id alone, so the route's `[id]` must bind it.
  describe("a link is only ever driven through ITS OWN competition", () => {
    it("another competition of the same organisation: PATCH, DELETE and regenerate through the wrong URL are 404 and the link is left exactly as it was; its own URL works", async () => {
      const day = await seedDay();
      authState.userId = day.auth.userId!;
      const sibling = await seedCompetition(day.auth, "Sibling", [], { courts: [day.courts.c1], teams: ["Sib A", "Sib B"] });
      const mine = TvLink.parse(await dataOf(await createPost(json("POST", { kind: "court", court_id: day.courts.c1 }), ctx(day.comp.id))));
      const before = (await sql<{ id: string; scoring_qr: boolean; revoked_at: Date | null }[]>`select id, scoring_qr, revoked_at from tv_links where competition_id = ${day.comp.id}`);

      expect((await togglePatch(json("PATCH", { scoring_qr: true }), ctx(sibling.id, mine.id))).status).toBe(404);
      expect((await togglePatch(json("PATCH", { division_ids: null }), ctx(sibling.id, mine.id))).status).toBe(404);
      expect((await revokeDelete(json("DELETE"), ctx(sibling.id, mine.id))).status).toBe(404);
      expect((await regeneratePost(json("POST"), ctx(sibling.id, mine.id))).status).toBe(404);
      const after = (await sql<{ id: string; scoring_qr: boolean; revoked_at: Date | null }[]>`select id, scoring_qr, revoked_at from tv_links where competition_id = ${day.comp.id}`);
      expect(after).toEqual(before);
      expect(after.length, "one row, neither revoked nor replaced").toBe(1);
      expect((await sql<{ n: number }[]>`select count(*)::int as n from tv_links where competition_id = ${sibling.id}`)[0]!.n).toBe(0);

      // Positive pair: through its own competition's URL the same three calls work.
      expect((await togglePatch(json("PATCH", { scoring_qr: true }), ctx(day.comp.id, mine.id))).status).toBe(200);
      expect((await regeneratePost(json("POST"), ctx(day.comp.id, mine.id))).status).toBe(201);
    });

    it("another organisation: its owner cannot drive my link through their own competition or mine; mine is untouched", async () => {
      const day = await seedDay();
      const stranger = await seedDay();
      authState.userId = day.auth.userId!;
      const mine = TvLink.parse(await dataOf(await createPost(json("POST", { kind: "wall" }), ctx(day.comp.id))));

      authState.userId = stranger.auth.userId!;
      // Through THEIR competition (they are its owner): my link is nothing to them.
      expect((await revokeDelete(json("DELETE"), ctx(stranger.comp.id, mine.id))).status).toBe(404);
      expect((await regeneratePost(json("POST"), ctx(stranger.comp.id, mine.id))).status).toBe(404);
      // Through MY competition: they are not a member.
      for (const status of [
        (await togglePatch(json("PATCH", { scoring_qr: false }), ctx(day.comp.id, mine.id))).status,
        (await revokeDelete(json("DELETE"), ctx(day.comp.id, mine.id))).status,
        (await regeneratePost(json("POST"), ctx(day.comp.id, mine.id))).status,
        (await listGet(json("GET"), ctx(day.comp.id))).status,
      ]) expect([401, 403, 404]).toContain(status);
      expect((await sql<{ revoked_at: Date | null }[]>`select revoked_at from tv_links where id = ${mine.id}`)[0]!.revoked_at).toBeNull();
      expect((await sql<{ n: number }[]>`select count(*)::int as n from tv_links where competition_id = ${day.comp.id}`)[0]!.n).toBe(1);
    });

    it("a quick match's screen link is not a competition screen: its id through any competition's URL is a 404", async () => {
      const { makeQuickMatch } = await import("@/server/tv/__tests__/_court-view-rig");
      const { createQuickMatchTvLink } = await import("@/server/tv/links");
      const day = await seedDay();
      authState.userId = day.auth.userId!;
      const qmLink = await createQuickMatchTvLink(await makeQuickMatch());
      expect((await togglePatch(json("PATCH", { scoring_qr: false }), ctx(day.comp.id, qmLink.id))).status).toBe(404);
      expect((await revokeDelete(json("DELETE"), ctx(day.comp.id, qmLink.id))).status).toBe(404);
      expect((await regeneratePost(json("POST"), ctx(day.comp.id, qmLink.id))).status).toBe(404);
      expect((await sql<{ revoked_at: Date | null }[]>`select revoked_at from tv_links where id = ${qmLink.id}`)[0]!.revoked_at).toBeNull();
    });
  });

  it("a quick match link and a link of a second competition never appear on this competition's list", async () => {
    const day = await seedDay();
    authState.userId = day.auth.userId!;
    const sibling = await seedCompetition(day.auth, "Sibling", [], { courts: [day.courts.c1], teams: ["Sib A", "Sib B"] });
    await createTvLink(day.auth, { kind: "wall", competitionId: sibling.id });
    expect(TvScreens.parse(await dataOf(await listGet(json("GET"), ctx(day.comp.id))))).toEqual({ courts: [], wall: null, slideshow: null, divisions: doubles(day) });
  });
});

/** The five operations, as key-scopes names them (typed from the plan's Task 9 route list, never read from the route files). */
const OPERATIONS = [
  "GET /competitions/:id/tv-links",
  "POST /competitions/:id/tv-links",
  "PATCH /competitions/:id/tv-links/:linkId",
  "DELETE /competitions/:id/tv-links/:linkId",
  "POST /competitions/:id/tv-links/:linkId/regenerate",
];

describe("the screen-link routes are documented and never key-reachable (no DB)", () => {
  it("every operation is in the OpenAPI document with its request and its answer", () => {
    const doc = buildOpenApiDocument() as unknown as {
      paths: Record<string, Record<string, { requestBody?: unknown; responses: Record<string, unknown> }>>;
    };
    let checked = 0;
    for (const op of OPERATIONS) {
      const [method, path] = op.split(" ");
      const openapiPath = `/api/v1${path!.replace(/:(\w+)/g, "{$1}")}`;
      const operation = doc.paths[openapiPath]?.[method!.toLowerCase()];
      expect(operation, op).toBeDefined();
      checked++;
    }
    expect(checked).toBe(5);
    const create = doc.paths["/api/v1/competitions/{id}/tv-links"]!.post!;
    expect(create.requestBody, "create documents its body").toBeDefined();
    // Review m2/m3: a new link is 201 and a re-shown one 200; a malformed body is a documented 400, a non-manager 403, an unknown
    // competition or court 404 (the route really answers each: tests above).
    expect(Object.keys(create.responses)).toEqual(expect.arrayContaining(["200", "201", "400", "403", "404"]));
    // Regenerate mints a code and is rate-limited (m1): its 429 is documented.
    const regenerate = doc.paths["/api/v1/competitions/{id}/tv-links/{linkId}/regenerate"]!.post!;
    expect(Object.keys(regenerate.responses)).toEqual(expect.arrayContaining(["201", "403", "404", "429"]));
    expect(Object.keys(doc.paths["/api/v1/competitions/{id}/tv-links/{linkId}"]!.delete!.responses)).toContain("204");
    // PATCH takes the switch or the ticks, and says so; a body that is neither is its documented 400, a refused choice its 422.
    const patch = doc.paths["/api/v1/competitions/{id}/tv-links/{linkId}"]!.patch!;
    expect(JSON.stringify(patch.requestBody)).toContain("scoring_qr");
    expect(JSON.stringify(patch.requestBody)).toContain("division_ids");
    expect(JSON.stringify(patch.responses["200"])).toContain("division_ids");
    expect(Object.keys(patch.responses)).toEqual(expect.arrayContaining(["200", "400", "403", "404", "422"]));
  });

  it("all five are NEVER_KEY_ROUTES, and a key is refused at the matcher (a screen link is the organiser's session decision)", () => {
    for (const op of OPERATIONS) {
      expect(NEVER_KEY_ROUTES, op).toContain(op);
      const [method, path] = op.split(" ");
      expect(matchKeyRoute(method!, `/api/v1${path!.replace(/:id/, "11111111-1111-4111-8111-111111111111").replace(/:linkId/, "22222222-2222-4222-8222-222222222222")}`), op).toBeNull();
    }
  });
});
