// Stripe's new event-destinations UI splits "Your account" and "Connected
// accounts" into two destinations, each with its own signing secret — see
// go-live runbook. STRIPE_WEBHOOK_SECRET must accept both, comma-separated,
// or the Connect destination's account.updated events 400 forever.
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import Stripe from "stripe";
import { log } from "@/server/logger";
import { runEvent, screenEvent } from "@/server/usecases/billing-events";
// The REAL error class (not the mocked barrel): the route matches it by name, so the test pins the name the producer actually sets.
import { BillingGroupNotLinkedError } from "@/server/usecases/billing-events/lifecycle-mail";
import { CardFeeNotReadyError } from "@/server/usecases/registrations/card-fee";

vi.mock("@/server/usecases/billing-events", () => ({
  runEvent: vi.fn(async () => true),
  screenEvent: vi.fn(async () => null),
}));

const SECRET_ACCOUNT = "whsec_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const SECRET_CONNECT = "whsec_bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";

function sign(payload: string, secret: string): string {
  return Stripe.webhooks.generateTestHeaderString({ payload, secret });
}

function request(payload: string, sig: string): Request {
  return new Request("http://localhost/api/webhooks/stripe", {
    method: "POST",
    headers: { "stripe-signature": sig },
    body: payload,
  });
}

describe("stripe webhook route — multiple signing secrets", () => {
  beforeEach(() => {
    process.env.STRIPE_SECRET_KEY = "sk_test_dummy";
    process.env.STRIPE_WEBHOOK_SECRET = `${SECRET_ACCOUNT},${SECRET_CONNECT}`;
  });

  it("accepts an event signed with the 'Your account' destination secret", async () => {
    const { POST } = await import("../route");
    const payload = JSON.stringify({
      id: "evt_account_1",
      type: "checkout.session.completed",
      data: { object: {} },
    });
    const res = await POST(request(payload, sign(payload, SECRET_ACCOUNT)));
    expect(res.status).toBe(200);
  });

  it("accepts an event signed with the 'Connected accounts' destination secret", async () => {
    const { POST } = await import("../route");
    const payload = JSON.stringify({
      id: "evt_connect_1",
      type: "account.updated",
      data: { object: {} },
    });
    const res = await POST(request(payload, sign(payload, SECRET_CONNECT)));
    expect(res.status).toBe(200);
  });

  it("rejects a signature that matches neither configured secret", async () => {
    const { POST } = await import("../route");
    const payload = JSON.stringify({
      id: "evt_bad_1",
      type: "checkout.session.completed",
      data: { object: {} },
    });
    const res = await POST(
      request(payload, sign(payload, "whsec_wrongwrongwrongwrongwrongwrong")),
    );
    expect(res.status).toBe(400);
  });
});

describe("stripe webhook route — a processing failure (review round 2 m-d)", () => {
  beforeEach(() => {
    process.env.STRIPE_SECRET_KEY = "sk_test_dummy";
    process.env.STRIPE_WEBHOOK_SECRET = SECRET_ACCOUNT;
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.mocked(runEvent).mockReset().mockImplementation(async () => true);
  });

  const deliver = async () => {
    const { POST } = await import("../route");
    const payload = JSON.stringify({ id: "evt_fail_1", type: "invoice.payment_succeeded", data: { object: {} } });
    return POST(request(payload, sign(payload, SECRET_ACCOUNT)));
  };

  it("an invoice waiting for its group's link is an expected wait: a WARNING (no Sentry error), still a 500 so Stripe retries", async () => {
    const warn = vi.spyOn(log, "warn").mockImplementation(() => undefined);
    const error = vi.spyOn(log, "error").mockImplementation(() => undefined);
    const err = new BillingGroupNotLinkedError("in_wait_1", "00000000-0000-4000-8000-000000000001", "sub_wait_1");
    vi.mocked(runEvent).mockRejectedValueOnce(err);
    const res = await deliver();
    expect(res.status).toBe(500);
    expect(error).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0]![0]).toMatchObject({ err });
  });

  it("an entry whose card fee Stripe has not written yet is an expected wait too: a WARNING, still a 500 so Stripe retries", async () => {
    const warn = vi.spyOn(log, "warn").mockImplementation(() => undefined);
    const error = vi.spyOn(log, "error").mockImplementation(() => undefined);
    const err = new CardFeeNotReadyError("pi_wait_1", "balance transaction");
    vi.mocked(runEvent).mockRejectedValueOnce(err);
    const res = await deliver();
    expect(res.status).toBe(500);
    expect(error).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0]![0]).toMatchObject({ err });
  });

  it("any other failure is still an ERROR (positive pair), and a 500", async () => {
    const warn = vi.spyOn(log, "warn").mockImplementation(() => undefined);
    const error = vi.spyOn(log, "error").mockImplementation(() => undefined);
    const err = new Error("boom");
    vi.mocked(runEvent).mockRejectedValueOnce(err);
    const res = await deliver();
    expect(res.status).toBe(500);
    expect(warn).not.toHaveBeenCalled();
    expect(error).toHaveBeenCalledTimes(1);
    expect(error.mock.calls[0]![0]).toMatchObject({ err });
  });
});

// stg 2026-11-30: the shared Stripe test account delivers every environment's events to every endpoint. The screen
// (billing-events/foreign-event.ts, pure-tested beside it, end to end in env-guard.test.ts) decides; this pins what the
// ROUTE does with its answer.
describe("stripe webhook route — the foreign-event screen", () => {
  beforeEach(() => {
    process.env.STRIPE_SECRET_KEY = "sk_test_dummy";
    process.env.STRIPE_WEBHOOK_SECRET = SECRET_ACCOUNT;
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.mocked(runEvent).mockReset().mockImplementation(async () => true);
    vi.mocked(screenEvent).mockReset().mockImplementation(async () => null);
  });

  const deliver = async (id: string) => {
    const { POST } = await import("../route");
    // A payload carrying more than the warn line may name: none of it may reach the log.
    const payload = JSON.stringify({
      id,
      type: "checkout.session.completed",
      data: { object: { id: "cs_secretish", customer_email: "buyer@example.com", metadata: { seazn_env: "local", org_id: "o" } } },
    });
    return POST(request(payload, sign(payload, SECRET_ACCOUNT)));
  };

  it("another environment's event: 200, never processed, ONE warning with the event id, its type and both environments", async () => {
    const warn = vi.spyOn(log, "warn").mockImplementation(() => undefined);
    const error = vi.spyOn(log, "error").mockImplementation(() => undefined);
    vi.mocked(screenEvent).mockResolvedValueOnce({ kind: "other_env", eventEnv: "local", here: "stg" });
    const res = await deliver("evt_other_env_1");
    expect(res.status).toBe(200);
    expect(runEvent).not.toHaveBeenCalled();
    expect(error).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0]![0]).toEqual({
      eventId: "evt_other_env_1",
      eventType: "checkout.session.completed",
      eventEnv: "local",
      here: "stg",
    });
    expect(JSON.stringify(warn.mock.calls[0])).not.toMatch(/buyer@example\.com|cs_secretish/);
  });

  it("an unknown org: 200, never processed, one warning naming the org", async () => {
    const warn = vi.spyOn(log, "warn").mockImplementation(() => undefined);
    vi.mocked(screenEvent).mockResolvedValueOnce({ kind: "unknown_org", orgId: "22222222-2222-4222-8222-222222222222" });
    const res = await deliver("evt_unknown_org_1");
    expect(res.status).toBe(200);
    expect(runEvent).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0]![0]).toEqual({
      eventId: "evt_unknown_org_1",
      eventType: "checkout.session.completed",
      orgId: "22222222-2222-4222-8222-222222222222",
    });
  });

  it("an event the screen passes is processed (positive pair)", async () => {
    const res = await deliver("evt_own_1");
    expect(res.status).toBe(200);
    expect(runEvent).toHaveBeenCalledTimes(1);
  });

  it("a screen that cannot answer (the org lookup failed) is a 500, so Stripe retries", async () => {
    vi.spyOn(log, "error").mockImplementation(() => undefined);
    vi.mocked(screenEvent).mockRejectedValueOnce(new Error("connection terminated unexpectedly"));
    const res = await deliver("evt_screen_down_1");
    expect(res.status).toBe(500);
    expect(runEvent).not.toHaveBeenCalled();
  });

  it("a different database error while processing is still a 500 and an ERROR, never acknowledged", async () => {
    const warn = vi.spyOn(log, "warn").mockImplementation(() => undefined);
    const error = vi.spyOn(log, "error").mockImplementation(() => undefined);
    // A foreign key on another table: only the screen's own lookup decides "unknown org", never an error's code.
    const err = Object.assign(new Error('insert violates foreign key constraint "org_stream_credits_fixture_id_fkey"'), {
      code: "23503",
      constraint_name: "org_stream_credits_fixture_id_fkey",
    });
    vi.mocked(runEvent).mockRejectedValueOnce(err);
    const res = await deliver("evt_db_err_1");
    expect(res.status).toBe(500);
    expect(warn).not.toHaveBeenCalled();
    expect(error).toHaveBeenCalledTimes(1);
  });
});
