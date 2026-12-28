// Hall TV court screens, plan Task 10: the guest's "Show on a TV" doors over HTTP, `/q/<token>/tv` (POST), `/q/<token>/tv/<linkId>` (PATCH, DELETE)
// and `.../regenerate` (POST), driven through their REAL handlers, the real usecase and real Postgres rows. The usecase's own suite
// (server/usecases/__tests__/quick-match-tv.test.ts) proves the rules; this file proves the ROUTES: the wire shape (the Screens panel's own,
// snake_case, `{ ok, data }`), the status codes, that every answer is private/no-store, that the home token is the ONLY credential (a dead one
// is the same 404 and writes nothing), that a request from another site is refused before anything happens, the body check, the rate limit,
// the IDOR on `<linkId>`, and that no code or token ever reaches a log line or an analytics event.
// Expected values are the spec's and the brief's: ON for the scoring QR on the first tap, read back from the row; a regenerate gives a new
// code and keeps the switch; a revoked link is a 404 for the switch; a code is 8 base32 characters. Real Postgres required (CI runs them).
import { randomUUID } from "node:crypto";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => undefined, set: () => {}, delete: () => {} }),
  headers: async () => new Headers(),
}));
// Every log line and analytics event the doors cause, recorded: a screen's code and the home token must reach neither (one test below).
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
const limiter = vi.hoisted(() => ({ refuse: false }));
vi.mock("@/lib/rate-limit", async (orig) => {
  const actual = await orig<typeof import("@/lib/rate-limit")>();
  const { HttpError } = await import("@/lib/errors");
  return {
    ...actual,
    rateLimit: async (key: string, cfg: Parameters<typeof actual.rateLimit>[1]) => {
      if (limiter.refuse && key.startsWith("qm-tv:")) throw new HttpError(429, "Too many requests", "RATE_LIMITED");
      return actual.rateLimit(key, cfg);
    },
  };
});
// How many times a door reached the usecase. A dead token and a cross-site request must be refused BEFORE it (0), the positive pair moves it.
const reached = vi.hoisted(() => ({ calls: 0 }));
vi.mock("@/server/usecases/quick-match-tv", async (orig) => {
  const real = await orig<typeof import("@/server/usecases/quick-match-tv")>();
  return {
    ...real,
    ensureQuickMatchTv: (...a: Parameters<typeof real.ensureQuickMatchTv>) => (reached.calls++, real.ensureQuickMatchTv(...a)),
    setQuickMatchTvScoringQr: (...a: Parameters<typeof real.setQuickMatchTvScoringQr>) => (reached.calls++, real.setQuickMatchTvScoringQr(...a)),
    regenerateQuickMatchTv: (...a: Parameters<typeof real.regenerateQuickMatchTv>) => (reached.calls++, real.regenerateQuickMatchTv(...a)),
    revokeQuickMatchTv: (...a: Parameters<typeof real.revokeQuickMatchTv>) => (reached.calls++, real.revokeQuickMatchTv(...a)),
  };
});

import { sql } from "@/lib/db";
import { TvLink } from "@/server/api-v1/schemas";
import { createTvLink, resolveTvCode } from "@/server/tv/links";
import { HAS_DB, makeQuickMatchWithToken, registerCourtViewRig, seedDay } from "@/server/tv/__tests__/_court-view-rig";
import { place } from "@/server/usecases/__tests__/_match-day-seed";
import { routes } from "@/lib/routes";
import { POST as ensurePost } from "../route";
import { DELETE as revokeDelete, PATCH as switchPatch } from "../[linkId]/route";
import { POST as regeneratePost } from "../[linkId]/regenerate/route";

registerCourtViewRig();

const NO_STORE = "private, no-store";
const ctx = (token: string): { params: Promise<{ token: string }> } => ({ params: Promise.resolve({ token }) });
const ctxOf = (token: string, linkId: string): { params: Promise<{ token: string; linkId: string }> } => ({ params: Promise.resolve({ token, linkId }) });
const req = (token: string, method: string, opts: { body?: unknown; site?: string; raw?: string } = {}): Request => {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (opts.site !== undefined) headers["sec-fetch-site"] = opts.site;
  return new Request(`https://test.local${routes.quickMatch(token)}/tv`, {
    method,
    headers,
    ...(opts.raw !== undefined ? { body: opts.raw } : opts.body === undefined ? {} : { body: JSON.stringify(opts.body) }),
  });
};
async function dataOf(res: Response): Promise<TvLink> {
  const body = (await res.json()) as { ok: boolean; data: unknown };
  expect(body.ok).toBe(true);
  return TvLink.parse(body.data);
}
const rowsOf = (quickMatchId: string) =>
  sql<{ id: string; code: string; scoring_qr: boolean; revoked: boolean }[]>`
    select id, code, scoring_qr, (revoked_at is not null) as revoked from tv_links where quick_match_id = ${quickMatchId} order by created_at, id`;

describe.skipIf(!HAS_DB)("guest tv doors", () => {
  it("the whole sequence: tap (ON), second tap (same), untick, tick, regenerate (new code, switch kept), revoke twice, then the dead link is a clean 404 and a new tap starts again", async () => {
    const { qm, token } = await makeQuickMatchWithToken();
    expect(await rowsOf(qm.id), "premise: nothing until the tap").toHaveLength(0);

    const tap = await ensurePost(req(token, "POST"), ctx(token));
    expect(tap.status).toBe(200);
    expect(tap.headers.get("cache-control"), "an answer carrying a screen's code is private").toBe(NO_STORE);
    expect(tap.headers.get("pragma"), "the legacy header the sibling doors send too").toBe("no-cache");
    const link = await dataOf(tap);
    expect(link).toMatchObject({ kind: "court", court_id: null, scoring_qr: true });
    expect((await rowsOf(qm.id))[0], "the row says ON too (read back, not echoed)").toMatchObject({ id: link.id, code: link.code, scoring_qr: true });

    const again = await dataOf(await ensurePost(req(token, "POST"), ctx(token)));
    expect(again, "a second tap is the same link").toEqual(link);

    const off = await switchPatch(req(token, "PATCH", { body: { scoring_qr: false } }), ctxOf(token, link.id));
    expect(off.status).toBe(200);
    expect(off.headers.get("cache-control")).toBe(NO_STORE);
    expect(await dataOf(off)).toEqual({ ...link, scoring_qr: false });
    expect((await rowsOf(qm.id))[0]!.scoring_qr, "the row, not the echo").toBe(false);
    expect((await dataOf(await ensurePost(req(token, "POST"), ctx(token)))).scoring_qr, "a tap after the untick shows what the guest left").toBe(false);
    expect((await dataOf(await switchPatch(req(token, "PATCH", { body: { scoring_qr: true } }), ctxOf(token, link.id)))).scoring_qr).toBe(true);

    const regen = await regeneratePost(req(token, "POST"), ctxOf(token, link.id));
    expect(regen.status).toBe(201);
    expect(regen.headers.get("cache-control")).toBe(NO_STORE);
    const fresh = await dataOf(regen);
    expect(fresh.code).not.toBe(link.code);
    expect(fresh).toMatchObject({ kind: "court", court_id: null, scoring_qr: true });
    expect(await resolveTvCode(link.code), "the old code answers nothing").toBeNull();
    expect((await regeneratePost(req(token, "POST"), ctxOf(token, link.id))).status, "a retired link is not regenerated again").toBe(404);

    const revoked = await revokeDelete(req(token, "DELETE"), ctxOf(token, fresh.id));
    expect(revoked.status).toBe(204);
    expect(revoked.headers.get("cache-control")).toBe(NO_STORE);
    expect(await revoked.text(), "no body").toBe("");
    expect((await revokeDelete(req(token, "DELETE"), ctxOf(token, fresh.id))).status, "a second revoke is a no-op").toBe(204);
    expect(await resolveTvCode(fresh.code)).toBeNull();
    expect((await switchPatch(req(token, "PATCH", { body: { scoring_qr: false } }), ctxOf(token, fresh.id))).status, "a revoked link takes no switch").toBe(404);

    const next = await dataOf(await ensurePost(req(token, "POST"), ctx(token)));
    expect(new Set([link.code, fresh.code, next.code]).size, "three distinct codes in one quick match's life").toBe(3);
    expect(next.scoring_qr, "a new link is ON").toBe(true);
    expect((await rowsOf(qm.id)).map((r) => r.revoked)).toEqual([true, true, false]);
  });

  it("the home token is the only credential: an unknown, malformed or expired token is the same 404 on every door, nothing is written and the usecase is never reached; a token with stray spaces still works (the home trims it)", async () => {
    const { qm, token } = await makeQuickMatchWithToken();
    const link = await dataOf(await ensurePost(req(token, "POST"), ctx(token)));
    reached.calls = 0;

    const unknown = `qm_${"A".repeat(43)}`;
    const expired = await makeQuickMatchWithToken();
    await sql`update quick_matches set expires_at = now() - interval '1 hour' where id = ${expired.qm.id}`;
    let refusals = 0;
    for (const dead of [unknown, "nonsense", "qm_short", expired.token]) {
      for (const [door, call] of [
        ["tap", () => ensurePost(req(dead, "POST"), ctx(dead))],
        ["switch", () => switchPatch(req(dead, "PATCH", { body: { scoring_qr: false } }), ctxOf(dead, link.id))],
        ["regenerate", () => regeneratePost(req(dead, "POST"), ctxOf(dead, link.id))],
        ["revoke", () => revokeDelete(req(dead, "DELETE"), ctxOf(dead, link.id))],
      ] as const) {
        const res = await call();
        expect(res.status, `${door} with ${dead.slice(0, 9)}`).toBe(404);
        expect(res.headers.get("cache-control"), "a refusal is kept by no cache either").toBe(NO_STORE);
        refusals += 1;
      }
    }
    expect(refusals, "anti-vacuity: four dead tokens x four doors").toBe(16);
    expect(reached.calls, "a dead token never reaches the usecase").toBe(0);
    expect(await rowsOf(expired.qm.id), "an expired quick match gets no link from a tap").toHaveLength(0);
    expect(await rowsOf(qm.id), "the live quick match's link did not move").toEqual([{ id: link.id, code: link.code, scoring_qr: true, revoked: false }]);

    // Positive pair: the live token works, with stray spaces too.
    expect((await ensurePost(req(token, "POST"), ctx(`  ${token}  `))).status).toBe(200);
    expect(reached.calls, "and it did reach the usecase").toBeGreaterThan(0);
  });

  it("a request the browser says is from another site is a 403 on every door before anything is read or made; same-origin and a client that sends no such header pass", async () => {
    const { qm, token } = await makeQuickMatchWithToken();
    const link = await dataOf(await ensurePost(req(token, "POST"), ctx(token)));
    const other = await makeQuickMatchWithToken();
    reached.calls = 0;
    let refusals = 0;
    for (const site of ["cross-site", "same-site", "none", "nonsense"]) {
      for (const [door, call] of [
        ["tap", () => ensurePost(req(other.token, "POST", { site }), ctx(other.token))],
        ["switch", () => switchPatch(req(token, "PATCH", { site, body: { scoring_qr: false } }), ctxOf(token, link.id))],
        ["regenerate", () => regeneratePost(req(token, "POST", { site }), ctxOf(token, link.id))],
        ["revoke", () => revokeDelete(req(token, "DELETE", { site }), ctxOf(token, link.id))],
      ] as const) {
        const res = await call();
        expect(res.status, `${door} from ${site}`).toBe(403);
        expect(res.headers.get("cache-control")).toBe(NO_STORE);
        refusals += 1;
      }
    }
    expect(refusals, "anti-vacuity: four origins x four doors").toBe(16);
    expect(reached.calls, "refused before the usecase").toBe(0);
    expect(await rowsOf(other.qm.id), "no link was made from another site").toHaveLength(0);
    expect(await rowsOf(qm.id), "and the link did not move").toEqual([{ id: link.id, code: link.code, scoring_qr: true, revoked: false }]);

    expect((await ensurePost(req(other.token, "POST", { site: "same-origin" }), ctx(other.token))).status, "same-origin passes").toBe(200);
    expect((await switchPatch(req(token, "PATCH", { body: { scoring_qr: false } }), ctxOf(token, link.id))).status, "no header passes").toBe(200);
  });

  it("the body of the switch: exactly { scoring_qr: boolean }; anything else is a 400 and the link is left as it was", async () => {
    const { qm, token } = await makeQuickMatchWithToken();
    const link = await dataOf(await ensurePost(req(token, "POST"), ctx(token)));
    let refusals = 0;
    for (const bad of [{ scoring_qr: "yes" }, {}, { scoring_qr: true, extra: 1 }, { scoring_qr: null }, [true]]) {
      const res = await switchPatch(req(token, "PATCH", { body: bad }), ctxOf(token, link.id));
      expect(res.status, JSON.stringify(bad)).toBe(400);
      expect(res.headers.get("cache-control")).toBe(NO_STORE);
      refusals += 1;
    }
    for (const raw of ["not json", ""]) {
      expect((await switchPatch(req(token, "PATCH", { raw }), ctxOf(token, link.id))).status, JSON.stringify(raw)).toBe(400);
      refusals += 1;
    }
    expect(refusals).toBe(7);
    expect((await rowsOf(qm.id))[0]!.scoring_qr, "unchanged").toBe(true);
    expect((await switchPatch(req(token, "PATCH", { body: { scoring_qr: false } }), ctxOf(token, link.id))).status, "positive pair").toBe(200);
  });

  it("the tap and Regenerate are rate limited per quick match (429, the link untouched); the switch and Revoke are not", async () => {
    const { qm, token } = await makeQuickMatchWithToken();
    const link = await dataOf(await ensurePost(req(token, "POST"), ctx(token)));
    limiter.refuse = true;
    try {
      const refused = await ensurePost(req(token, "POST"), ctx(token));
      expect([refused.status, refused.headers.get("cache-control")]).toEqual([429, NO_STORE]);
      expect((await regeneratePost(req(token, "POST"), ctxOf(token, link.id))).status).toBe(429);
      expect(await rowsOf(qm.id), "nothing was made or retired").toEqual([{ id: link.id, code: link.code, scoring_qr: true, revoked: false }]);
      expect((await switchPatch(req(token, "PATCH", { body: { scoring_qr: false } }), ctxOf(token, link.id))).status, "the switch is not a mint").toBe(200);
      expect((await revokeDelete(req(token, "DELETE"), ctxOf(token, link.id))).status, "a guest can always turn the screen off").toBe(204);
    } finally {
      limiter.refuse = false;
    }
    expect((await ensurePost(req(token, "POST"), ctx(token))).status, "positive pair: with room the tap makes a new link").toBe(200);
  });

  it("a guest reaches only their own link: another quick match's and an organiser's are 404 on the switch, Regenerate and Revoke through the wrong URL, and are left as they were", async () => {
    const [mine, theirs] = [await makeQuickMatchWithToken(), await makeQuickMatchWithToken()];
    const victim = await dataOf(await ensurePost(req(theirs.token, "POST"), ctx(theirs.token)));
    const day = await seedDay();
    await place(day, day.comp.fixtures[0]!.id, 0, day.courts.c1);
    const organiser = await createTvLink(day.auth, { kind: "court", competitionId: day.comp.id, courtId: day.courts.c1, scoringQr: true });
    const snapshot = async () => JSON.stringify(await sql`select id, code, scoring_qr, revoked_at from tv_links where id in (${victim.id}, ${organiser.id}) order by id`);
    const before = await snapshot();
    let refusals = 0;
    for (const target of [victim.id, organiser.id, randomUUID(), "not-a-uuid"]) {
      for (const res of [
        await switchPatch(req(mine.token, "PATCH", { body: { scoring_qr: false } }), ctxOf(mine.token, target)),
        await regeneratePost(req(mine.token, "POST"), ctxOf(mine.token, target)),
        await revokeDelete(req(mine.token, "DELETE"), ctxOf(mine.token, target)),
      ]) {
        expect(res.status, `${target} through someone else's token`).toBeGreaterThanOrEqual(400);
        expect(res.status).toBeLessThan(500);
        refusals += 1;
      }
    }
    expect(refusals, "anti-vacuity: four ids x three doors").toBe(12);
    expect(await snapshot(), "neither link moved").toBe(before);
    expect((await resolveTvCode(victim.code))?.id).toBe(victim.id);
    expect((await resolveTvCode(organiser.code))?.id).toBe(organiser.id);
    // Positive pair: the owner of the link drives it through the same route.
    expect((await switchPatch(req(theirs.token, "PATCH", { body: { scoring_qr: false } }), ctxOf(theirs.token, victim.id))).status).toBe(200);
  });

  it("no screen code and no home token ever reaches a log line or an analytics event, through the tap, the switch, regenerate and revoke", async () => {
    sink.logged.length = 0;
    sink.captured.length = 0;
    const { token } = await makeQuickMatchWithToken();
    const first = await dataOf(await ensurePost(req(token, "POST"), ctx(token)));
    await switchPatch(req(token, "PATCH", { body: { scoring_qr: false } }), ctxOf(token, first.id));
    await switchPatch(req(token, "PATCH", { body: { scoring_qr: true } }), ctxOf(token, first.id));
    const second = await dataOf(await regeneratePost(req(token, "POST"), ctxOf(token, first.id)));
    await revokeDelete(req(token, "DELETE"), ctxOf(token, second.id));
    const third = await dataOf(await ensurePost(req(token, "POST"), ctx(token)));
    // A refusal logs too, and must not carry what was asked either.
    await switchPatch(req(token, "PATCH", { body: { scoring_qr: true } }), ctxOf(token, first.id));

    const seen = JSON.stringify([sink.logged, sink.captured]);
    const events = sink.logged.map((a) => a.find((x) => typeof x === "string")).filter((x): x is string => typeof x === "string");
    expect(events, "anti-vacuity: the service logged its own events").toEqual(expect.arrayContaining(["tv_link_ready", "tv_link_regenerated", "tv_link_revoked"]));
    let checked = 0;
    for (const secret of [first.code, second.code, third.code, token]) {
      expect(seen.includes(secret), `a secret reached a log line or an event`).toBe(false);
      checked += 1;
    }
    expect(new Set([first.code, second.code, third.code]).size, "three distinct codes").toBe(3);
    expect(checked).toBe(4);
  });
});
