// Sponsor airtime T5 review m4: the proof route takes a phone's proof only for a session whose PHONE draws the overlay
// (`scoreSourceOf(mode) === "phone"`), exactly as the airing route takes its showings (phone-airings.ts). It used to refuse
// only `"server"` (the compositor's), so a third score source would have been admitted here and refused there.
//
// A third source cannot be written today (the session's `mode` column is checked to passthrough | composed), so it is
// reached the only way it can be: `scoreSourceOf` answers a word it does not know yet, for this test's calls only. Everything
// else is real: the code and tok from the REAL `ensureStreamCode`, the pairing from the REAL beat, the REAL route handler.
// The positive pair runs first: the same proof, with the real `scoreSourceOf`, is stored.
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { randomBytes } from "node:crypto";

const flip = vi.hoisted(() => ({ futureSource: false }));
vi.mock("@/lib/stream-settings", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/stream-settings")>();
  return {
    ...actual,
    scoreSourceOf: (...a: Parameters<typeof actual.scoreSourceOf>) => (flip.futureSource ? ("relay" as never) : actual.scoreSourceOf(...a)),
  };
});

import { sql } from "@/lib/db";
import { __setRateLimitCounterForTests } from "@/lib/rate-limit";
import { sponsorMomentId } from "@/lib/sponsor-plan";
import { log } from "@/server/logger";
import { rigTarget, rigUser } from "@/server/relay/__tests__/_session-rig";
import { captureRig, phoneId } from "@/server/usecases/__tests__/_capture-rig";
import { POST as PROOF } from "@/app/api/v1/capture/codes/[code]/sponsor-proofs/route";

const HAS_DB = !!process.env.DATABASE_URL;
const ENV_KEYS = ["RELAY_KEK", "AUTH_SECRET", "RELAY_DRIVERS"] as const;
const saved = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]));
const KEK = randomBytes(32).toString("hex");
function baseEnv() {
  for (const k of ENV_KEYS) delete process.env[k];
  process.env.RELAY_KEK = KEK;
  process.env.AUTH_SECRET = "phone-proofs-future-source-secret";
}
beforeAll(baseEnv);
beforeEach(() => {
  baseEnv();
  flip.futureSource = false;
  __setRateLimitCounterForTests(async () => ({ count: 1, ttlMs: 60_000 }));
});
afterAll(() => {
  __setRateLimitCounterForTests(null);
  for (const k of ENV_KEYS) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }
});
afterAll(async () => {
  if (!HAS_DB) return;
  const g = globalThis as { _sql?: { end(): Promise<void> } };
  const c = g._sql;
  g._sql = undefined;
  await c?.end();
});

const MIN = 60_000;

describe.skipIf(!HAS_DB)("the proof route admits only a session whose phone draws the overlay (T5 review m4)", () => {
  it("a passthrough session's proof is stored; the same session read as a score source the route does not know is 404 no_session, logged, and stores nothing", async () => {
    const r = await captureRig({ credits: 1, connectAfterMs: 3_600_000, sport: "generic" });
    const { pairingId } = await r.pair(phoneId("future-source"));
    const [s] = await sql<{ id: string }[]>`
      insert into fixture_stream_sessions (fixture_id, org_id, mode, state, target_id, created_by, sport_key, competition_id, division_id,
                                           entitlement_via_override, pairing_id, live_at)
      select f.id, ${r.auth.orgId}, 'passthrough', 'live', ${await rigTarget(r.auth.orgId)}, ${await rigUser()}, d.sport_key, d.competition_id,
             f.division_id, true, ${pairingId}, ${new Date(Date.now() - 30 * MIN)}
        from fixtures f join divisions d on d.id = f.division_id where f.id = ${r.fixtureId}
      returning id`;
    const sid = s!.id;
    const post = (momentId: string) =>
      PROOF(
        new Request(`https://test.local/api/v1/capture/codes/${r.code}/sponsor-proofs`, {
          method: "POST",
          headers: { "content-type": "application/json", authorization: `Bearer ${r.tok}`, "x-forwarded-for": "203.0.113.9" },
          body: JSON.stringify({ sid, momentId, capturedAt: new Date().toISOString(), inVideoAtCapture: true, onAirMs: 8000, inVideoMs: 6000, image: null }),
        }),
        { params: Promise.resolve({ code: r.code }) },
      );
    const frames = async () => (await sql<{ n: number }[]>`select count(*)::int as n from sponsor_airing_frames where session_id = ${sid}`)[0]!.n;

    // The positive pair: the real score source (passthrough draws on the phone) — stored.
    const stored = await post(sponsorMomentId(1, "over_end"));
    expect([stored.status, await stored.json()]).toEqual([201, { result: "stored" }]);
    expect(await frames()).toBe(1);

    // A source the route does not know: refused as no session, never stored as a phone's.
    flip.futureSource = true;
    const infos: unknown[] = [];
    const spy = vi.spyOn(log, "info").mockImplementation(((...a: unknown[]) => { infos.push(a); }) as never);
    let refused: Response;
    try {
      refused = await post(sponsorMomentId(2, "over_end"));
    } finally {
      spy.mockRestore();
    }
    expect([refused.status, ((await refused.json()) as { code: string }).code]).toEqual([404, "no_session"]);
    expect(await frames(), "nothing stored for the second").toBe(1);
    expect(JSON.stringify(infos), "the refusal is logged with the source it met").toContain('"scoreSource":"relay"');
  });
});
