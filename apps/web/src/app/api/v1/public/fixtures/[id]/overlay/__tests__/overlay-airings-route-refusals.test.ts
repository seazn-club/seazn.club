// Sponsor airtime T4: the airing route's mapping of the ADAPTER's answers to the wire, for the answers a real database cannot
// reach on demand — the session gone between the key's read and the write's lock (a race), an unexpected failure, and the
// start budget's 429 thrown from inside the write. The adapter is replaced at its module seam (its error class kept real);
// everything else is the real handler: `captureRoute`, the body cap, the envelope, the limiter. Every other status is
// driven against real Postgres in overlay-airings-route.test.ts. No sport: the route reads none.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/server/sponsors/phone-airings", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/sponsors/phone-airings")>();
  return { ...actual, phoneAiringSession: vi.fn(), recordPhoneAirings: vi.fn() };
});

import { HttpError } from "@/lib/errors";
import { __setRateLimitCounterForTests } from "@/lib/rate-limit";
import { OverlayAiringRefusal } from "@/server/api-v1/schemas";
import { PhoneAiringSessionGone, phoneAiringSession, recordPhoneAirings } from "@/server/sponsors/phone-airings";
import { POST } from "../airings/route";

const FIXTURE = "6f1c2a52-6b0e-4d55-9b8e-0b1d6a2f9c11";
const SESSION = { sessionId: "8a3f0c3e-1d2b-4c5d-8e9f-0a1b2c3d4e5f", orgId: "1b2c3d4e-5f60-4718-9a0b-c1d2e3f40516", fixtureId: FIXTURE };

const post = () => POST(
  new Request(`http://app.test/api/v1/public/fixtures/${FIXTURE}/overlay/airings`, {
    method: "POST", headers: { authorization: "Bearer some-key", "content-type": "application/json" }, body: JSON.stringify({ items: [{}] }),
  }),
  { params: Promise.resolve({ id: FIXTURE }) },
);

beforeEach(() => {
  // One fixed window that never fills: the per-key bucket admits, so only the adapter's answer decides.
  __setRateLimitCounterForTests(async () => ({ count: 1, ttlMs: 1000 }));
  vi.mocked(phoneAiringSession).mockResolvedValue(SESSION);
});
afterEach(() => {
  __setRateLimitCounterForTests(null);
  vi.mocked(phoneAiringSession).mockReset();
  vi.mocked(recordPhoneAirings).mockReset();
});

describe("POST …/overlay/airings — the adapter's answers on the wire", () => {
  it("the adapter's words: `unauthorized` is 401 and `no_session` is 404 (2, counted)", async () => {
    let checked = 0;
    for (const [word, status] of [["unauthorized", 401], ["no_session", 404]] as const) {
      vi.mocked(phoneAiringSession).mockResolvedValueOnce(word);
      const res = await post();
      expect(res.status, word).toBe(status);
      expect(OverlayAiringRefusal.parse(await res.json()), word).toMatchObject({ code: word });
      expect(res.headers.get("cache-control"), word).toBe("private, no-store");
      checked++;
    }
    expect(checked).toBe(2);
    expect(recordPhoneAirings, "neither reaches the write").not.toHaveBeenCalled();
  });

  it("the session gone at the write's lock (PhoneAiringSessionGone) is 404 no_session, exactly as a session never found", async () => {
    vi.mocked(recordPhoneAirings).mockRejectedValueOnce(new PhoneAiringSessionGone(SESSION.sessionId));
    const res = await post();
    expect(res.status).toBe(404);
    expect(OverlayAiringRefusal.parse(await res.json())).toMatchObject({ code: "no_session" });
    expect(res.headers.get("cache-control")).toBe("private, no-store");
  });

  it("the start budget's 429 from inside the write is 429 rate_limited with its Retry-After", async () => {
    vi.mocked(recordPhoneAirings).mockRejectedValueOnce(new HttpError(429, "slow down", undefined, undefined, { "Retry-After": "42" }));
    const res = await post();
    expect(res.status).toBe(429);
    expect(OverlayAiringRefusal.parse(await res.json())).toMatchObject({ code: "rate_limited" });
    expect(res.headers.get("retry-after")).toBe("42");
  });

  it("anything else is 503 unavailable with the fixed message — the error's own text never reaches the caller", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    vi.mocked(recordPhoneAirings).mockRejectedValueOnce(new Error("relation sponsor_airings does not exist (internal detail)"));
    const res = await post();
    expect(res.status).toBe(503);
    const body = OverlayAiringRefusal.parse(await res.json());
    expect(body.code).toBe("unavailable");
    expect(body.message).not.toContain("internal detail");
    expect(res.headers.get("cache-control")).toBe("private, no-store");
  });

  it("the positive pair: a written batch is 200 with the bare {written, refused, why}, startsWritten dropped", async () => {
    vi.mocked(recordPhoneAirings).mockResolvedValueOnce({ written: 2, refused: 1, why: ["invalid_item"], startsWritten: 1 });
    const res = await post();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ written: 2, refused: 1, why: ["invalid_item"] });
  });
});
