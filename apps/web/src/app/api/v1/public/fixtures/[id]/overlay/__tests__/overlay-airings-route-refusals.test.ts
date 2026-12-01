// Sponsor airtime T4: the airing route's mapping of the ADAPTER's answers to the wire, for the answers a real database cannot
// reach on demand — the session gone between the key's read and the write's lock (a race), an unexpected failure, and the
// start budget's 429 thrown from inside the write. The adapter is replaced at its module seam (its error class kept real);
// everything else is the real handler: `captureRoute`, the body cap, the envelope, the limiter. Every other status is
// driven against real Postgres in overlay-airings-route.test.ts. No sport: the route reads none.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@sentry/nextjs", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@sentry/nextjs")>();
  return { ...actual, captureException: vi.fn() };
});
vi.mock("@/server/sponsors/phone-airings", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/sponsors/phone-airings")>();
  return { ...actual, phoneAiringSession: vi.fn(), recordPhoneAirings: vi.fn() };
});

import * as Sentry from "@sentry/nextjs";
import type { Event } from "@sentry/nextjs";
import { HttpError } from "@/lib/errors";
import { scrubSentryEvent } from "@/lib/scrub-score-url";
import { log } from "@/server/logger";
import { phoneOverlayKeyFor } from "@/server/overlay/phone-overlay-key";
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

  // The Bearer is read by the capture routes' shared reader (`captureBearer`, which the route-tree sweep detects as the door), whose
  // own default word is `code_ended`. This route must keep its contract's word on the wire, and refuse before it reads the body or
  // looks the key up.
  it("no usable Bearer is 401 `unauthorized` (this contract's word, never the capture routes' `code_ended`), before the key is looked up or the write (5, counted)", async () => {
    let checked = 0;
    for (const auth of [undefined, "", "Bearer", "Basic dXNlcjpwYXNz", "Bearer a b"]) {
      const res = await POST(
        new Request(`http://app.test/api/v1/public/fixtures/${FIXTURE}/overlay/airings`, {
          method: "POST", headers: { ...(auth === undefined ? {} : { authorization: auth }), "content-type": "application/json" }, body: JSON.stringify({ items: [{}] }),
        }),
        { params: Promise.resolve({ id: FIXTURE }) },
      );
      expect([auth, res.status]).toEqual([auth, 401]);
      expect([auth, OverlayAiringRefusal.parse(await res.json()).code]).toEqual([auth, "unauthorized"]);
      checked++;
    }
    expect(checked).toBe(5);
    expect(phoneAiringSession, "the key is never looked up without a Bearer").not.toHaveBeenCalled();
    expect(recordPhoneAirings).not.toHaveBeenCalled();
    // The positive pair: the same request WITH a Bearer reaches the key's lookup.
    await post();
    expect(phoneAiringSession).toHaveBeenCalledTimes(1);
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

  // T4 review I1 + m5: the 503 path is the one where both the logger and Sentry fire (captureRoute's catch), with the
  // phone's REAL key as the Bearer. No log line and no captureException argument carries it, and the event Sentry builds
  // from this very request (its URL and headers, as the SDK's request data attaches them) leaves the scrub without it.
  it("the 503 path with the phone's real key: no log line and no Sentry capture carries the key, and the event from this request is scrubbed to `Bearer [tok]` (lines counted)", async () => {
    vi.stubEnv("AUTH_SECRET", "t4-review-m5-secret");
    const key = phoneOverlayKeyFor({ kind: "code", streamCodeId: "9e8d7c6b-5a49-4838-8271-605f4e3d2c1b" })!;
    expect(key, "premise: the producer mints a key").toMatch(/^[A-Za-z0-9_-]{22}$/);
    vi.mocked(Sentry.captureException).mockClear();
    const lines: string[] = [];
    const spies: { mockRestore(): void }[] = [];
    for (const level of ["info", "warn", "error", "debug"] as const) {
      spies.push(vi.spyOn(log, level).mockImplementation(((...args: unknown[]) => { lines.push(JSON.stringify(args, (_k, v: unknown) => (v instanceof Error ? { message: v.message, stack: v.stack } : v))); }) as never));
    }
    vi.mocked(recordPhoneAirings).mockRejectedValueOnce(new Error("deadlock detected"));
    const req = new Request(`http://app.test/api/v1/public/fixtures/${FIXTURE}/overlay/airings`, {
      method: "POST", headers: { authorization: `Bearer ${key}`, "content-type": "application/json" }, body: JSON.stringify({ items: [{}] }),
    });
    const res = await POST(req, { params: Promise.resolve({ id: FIXTURE }) });
    expect(res.status).toBe(503);
    expect(lines.length, "anti-vacuity: the 503 path logged").toBeGreaterThanOrEqual(1);
    for (const line of lines) expect(line).not.toContain(key);
    expect(vi.mocked(Sentry.captureException), "reported once").toHaveBeenCalledTimes(1);
    expect(JSON.stringify(vi.mocked(Sentry.captureException).mock.calls[0], (_k, v: unknown) => (v instanceof Error ? { message: v.message, stack: v.stack } : v))).not.toContain(key);
    const event: Event = {
      exception: { values: [{ type: "Error", value: "deadlock detected" }] },
      request: { method: req.method, url: req.url, headers: Object.fromEntries(req.headers) },
    };
    expect(JSON.stringify(event), "premise: the request's event carries the key").toContain(key);
    const out = scrubSentryEvent(event);
    expect(out.request?.headers?.authorization).toBe("Bearer [tok]");
    expect(JSON.stringify(out)).not.toContain(key);
    for (const spy of spies) spy.mockRestore();
    vi.unstubAllEnvs();
  });

  it("the positive pair: a written batch is 200 with the bare {written, refused, why}, startsWritten dropped", async () => {
    vi.mocked(recordPhoneAirings).mockResolvedValueOnce({ written: 2, refused: 1, why: ["invalid_item"], startsWritten: 1 });
    const res = await post();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ written: 2, refused: 1, why: ["invalid_item"] });
  });
});
