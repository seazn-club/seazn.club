// POST /api/contact (owner 2026-11-22), driven through the REAL route, the REAL limiter (its counter
// replaced by a deterministic per-key one, the seam `__setRateLimitCounterForTests`), the REAL usecase and the REAL outbox down to
// the transport, which is the one thing replaced (it is the network). Rows are read back from Postgres.
//
// The order the brief fixes: the IP limit, then the bot check, then the schema, then the per-SENDER limit (3 an hour, keyed on the
// sha256 of the lower-cased address), then who is signed in (from the session, never the body), then the write.
//
// Expected values come from the brief: EMAIL_LIMIT's 5 per IP, CONTACT_SENDER_LIMIT's 3 per hour per sender, the two kinds per
// request, the inbox address. Never read back from the route.
//
// Sport: not applicable. Real Postgres required; skipped without DATABASE_URL.
import { createHash, randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const deliverMock = vi.hoisted(() => vi.fn(async () => ({ ok: true as const, providerId: `re_${Math.random().toString(36).slice(2)}` })));
vi.mock("@/server/email-outbox/transport", () => ({ deliver: deliverMock }));
const net = vi.hoisted(() => ({ ip: "203.0.113.10" }));
vi.mock("next/headers", () => ({
  headers: async () => new Headers({ "x-forwarded-for": net.ip }),
  cookies: async () => ({ get: () => undefined, set: () => {}, delete: () => {} }),
}));
// The bot check, recorded: its own behaviour is turnstile-gate.test.ts's; here only WHEN it runs matters.
const bot = vi.hoisted(() => ({ calls: [] as string[] }));
vi.mock("@/server/turnstile", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/turnstile")>()),
  requireTurnstile: async (_req: Request, action: string) => void bot.calls.push(action),
}));
// The session the route reads (signed out unless a test signs in).
const session = vi.hoisted(() => ({
  user: null as null | { id: string; email: string; display_name: string },
  orgs: [] as { id: string; slug: string; name: string; role: string }[],
  activeOrgId: null as string | null,
}));
vi.mock("@/lib/auth", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/auth")>()),
  getCurrentUser: async () => session.user,
  getUserOrgs: async () => session.orgs,
  getActiveOrgId: async () => session.activeOrgId,
}));

import { sql } from "@/lib/db";
import { __setRateLimitCounterForTests } from "@/lib/rate-limit";
import { POST } from "../route";
import { seedOrg } from "@/server/usecases/__tests__/_registration-fixtures";

const HAS_DB = !!process.env.DATABASE_URL;
const RUN = `ctr-${randomUUID().slice(0, 8)}`;

/** A per-key fixed-window counter: what the real Redis script answers, minus the clock. Keys arrive as the limiter writes them
 *  to Redis: `rl:` + the route's key. */
const counts = new Map<string, number>();
const keysSeen: string[] = [];
function useCounter() {
  counts.clear();
  keysSeen.length = 0;
  __setRateLimitCounterForTests(async (key) => {
    keysSeen.push(key);
    const n = (counts.get(key) ?? 0) + 1;
    counts.set(key, n);
    return { count: n, ttlMs: 30_000 };
  });
}

const addr = (tag = randomUUID().slice(0, 8)) => `${RUN}-${tag}@example.test`;
const body = (email: string, extra: Record<string, unknown> = {}) => ({
  topic: "billing",
  name: "Maria Okafor",
  email,
  message: `We were charged twice. ${RUN}`,
  locale: "en",
  ...extra,
});
const post = (b: unknown) =>
  POST(new Request("http://localhost/api/contact", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(b) }));

const rowsFor = (email: string) =>
  sql<{ id: string; user_id: string | null; org_id: string | null }[]>`
    select id, user_id, org_id from contact_requests where lower(email) = lower(${email}) order by created_at, id`;
const outboxFor = (ids: string[]) =>
  ids.length === 0
    ? Promise.resolve([] as { kind: string; reply_to: string | null }[])
    : sql<{ kind: string; reply_to: string | null }[]>`
        select kind, reply_to from email_outbox where ref_type = 'contact_request' and ref_id in ${sql(ids)}
           and kind in ('contact_request', 'contact_request_ack')`;

beforeEach(() => {
  vi.stubEnv("EMAIL_OUTBOX_KEK", "cd".repeat(32));
  vi.stubEnv("RESEND_API_KEY", "re_test_contact_route");
  vi.stubEnv("STAFF_ALERT_EMAIL", "");
  net.ip = `203.0.113.${10 + Math.floor(Math.random() * 200)}`;
  bot.calls.length = 0;
  session.user = null;
  session.orgs = [];
  session.activeOrgId = null;
  deliverMock.mockClear();
  useCounter();
});
afterEach(() => {
  __setRateLimitCounterForTests(null);
  vi.unstubAllEnvs();
});
afterAll(async () => {
  if (!HAS_DB) return;
  await sql`delete from email_outbox where ref_type = 'contact_request'
              and ref_id in (select id::text from contact_requests where email ilike ${`${RUN}-%`})`;
  await sql`delete from contact_requests where email ilike ${`${RUN}-%`}`;
  await sql.end({ timeout: 2 }).catch(() => undefined);
});

describe.skipIf(!HAS_DB)("POST /api/contact (real route, real Postgres)", () => {
  it("valid body -> 200 { ok: true } and one row, signed out (user_id and org_id null), its two mails sent after commit", async () => {
    const email = addr();
    const res = await post(body(email));
    expect(res.status).toBe(200);
    // The house envelope (lib/http.ts `handler`): `{ ok: true, data }`, and the route answers no data: nothing about the mails.
    expect(await res.json()).toEqual({ ok: true, data: null });
    const rows = await rowsFor(email);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ user_id: null, org_id: null });
    const mails = await outboxFor(rows.map((r) => r.id));
    expect(mails.map((m) => [m.kind, m.reply_to]).sort()).toEqual([
      ["contact_request", email],
      ["contact_request_ack", null],
    ]);
    // The route makes the first attempt (dispatchNow): both rows reached the transport, the inbox one with its Reply-To.
    const sent = deliverMock.mock.calls.map((c) => (c as unknown[])[0] as { to: string; replyTo?: string });
    expect(sent.map((m) => [m.to, m.replyTo ?? null]).sort()).toEqual([
      [email, null],
      ["support@seaznsports.com", email],
    ]);
    expect(bot.calls).toEqual(["contact"]);
  });

  it("signed in: user_id and org_id come from the SESSION (the active org via pickActiveOrg)", async () => {
    const { orgId, orgSlug, ownerId } = await seedOrg("community");
    session.user = { id: ownerId, email: "ignored@example.test", display_name: "Owner" };
    session.orgs = [{ id: orgId, slug: orgSlug, name: "Reg Org", role: "owner" }];
    session.activeOrgId = orgId;
    const email = addr();
    expect((await post(body(email))).status).toBe(200);
    expect(await rowsFor(email)).toMatchObject([{ user_id: ownerId, org_id: orgId }]);
  });

  it("a cookie naming an org the user is NOT a member of is not trusted: the first membership wins (pickActiveOrg)", async () => {
    const { orgId, orgSlug, ownerId } = await seedOrg("community");
    const stranger = await seedOrg("community");
    session.user = { id: ownerId, email: "ignored@example.test", display_name: "Owner" };
    session.orgs = [{ id: orgId, slug: orgSlug, name: "Reg Org", role: "owner" }];
    session.activeOrgId = stranger.orgId;
    const email = addr();
    expect((await post(body(email))).status).toBe(200);
    expect(await rowsFor(email)).toMatchObject([{ user_id: ownerId, org_id: orgId }]);
  });

  it("a body user_id / org_id is refused (.strict, 400) and never stored", async () => {
    const { orgId, ownerId } = await seedOrg("community");
    let checked = 0;
    for (const extra of [{ user_id: ownerId }, { org_id: orgId }]) {
      const email = addr();
      const res = await post(body(email, extra));
      expect(res.status, Object.keys(extra)[0]).toBe(400);
      expect(await rowsFor(email)).toHaveLength(0);
      checked++;
    }
    expect(checked).toBe(2);
  });

  it("the IP limit refuses BEFORE the bot check and before any row (429, zero rows, verify not called)", async () => {
    const ipKey = `rl:contact:${net.ip}`;
    counts.set(ipKey, 5); // EMAIL_LIMIT: 5 per window per IP, already spent
    const email = addr();
    const res = await post(body(email));
    expect(res.status).toBe(429);
    expect(bot.calls).toEqual([]);
    expect(await rowsFor(email)).toHaveLength(0);
    expect(keysSeen, "only the IP bucket was asked").toEqual([ipKey]);
  });

  it("the positive pair: the 5th request from one IP still passes the IP limit (EMAIL_LIMIT is 5, not 4)", async () => {
    counts.set(`rl:contact:${net.ip}`, 4);
    const email = addr();
    expect((await post(body(email))).status).toBe(200);
    expect(await rowsFor(email)).toHaveLength(1);
  });

  it("sequence: a second and third submit from one sender inside the window succeed; the fourth is 429 with no fourth row", async () => {
    const email = addr();
    const statuses: number[] = [];
    for (let i = 0; i < 4; i++) {
      net.ip = `198.51.100.${i + 1}`; // a fresh IP each time: only the SENDER bucket can refuse
      statuses.push((await post(body(email, { message: `Message ${i + 1}. ${RUN}` }))).status);
    }
    expect(statuses).toEqual([200, 200, 200, 429]);
    const rows = await rowsFor(email);
    expect(rows).toHaveLength(3);
    expect(await outboxFor(rows.map((r) => r.id))).toHaveLength(6);
  });

  it("the sender limit keys on the lower-cased address's sha256 (A@x and a@x share one bucket), never the address", async () => {
    const tag = randomUUID().slice(0, 8);
    const lower = addr(tag);
    const upper = lower.toUpperCase();
    expect(upper).not.toBe(lower);
    net.ip = "198.51.100.50";
    expect((await post(body(upper))).status).toBe(200);
    net.ip = "198.51.100.51";
    expect((await post(body(lower))).status).toBe(200);
    const bucket = `rl:contact-sender:${createHash("sha256").update(lower).digest("hex")}`;
    expect(counts.get(bucket)).toBe(2);
    expect(keysSeen.some((k) => k.includes("@")), "no bucket carries the address").toBe(false);
    // Spend the bucket to 3 and the next one, in either case, is refused.
    net.ip = "198.51.100.52";
    expect((await post(body(lower))).status).toBe(200);
    net.ip = "198.51.100.53";
    expect((await post(body(upper))).status).toBe(429);
  });

  it("a bad body (empty message, bad email) is 400 with no row and no sender bucket taken", async () => {
    let checked = 0;
    for (const bad of [{ message: "   " }, { email: "not-an-email" }]) {
      const email = addr();
      const res = await post(body(email, bad));
      expect(res.status, JSON.stringify(bad)).toBe(400);
      expect(await rowsFor(email)).toHaveLength(0);
      checked++;
    }
    expect(checked).toBe(2);
    expect(keysSeen.filter((k) => k.startsWith("rl:contact-sender:"))).toEqual([]);
    // The positive pair: the IP bucket WAS asked, so the filter above looks at real keys.
    expect(keysSeen.filter((k) => k.startsWith("rl:contact:")).length).toBe(2);
  });

  // Postgres cannot store a NUL in text, so without the schema's refusal this body was an insert
  // that threw. A 400 from the schema, never a 500, and no row; the email's format refuses one too.
  it("a NUL or another control character in the name, organisation, message or email is 400 with no row (never a 500)", async () => {
    let checked = 0;
    for (const bad of [
      { name: "Mar\u0000ia" },
      { name: "Maria\u001b[31m" },
      { orgName: "Harbour\u0007 Vale" },
      { message: `We were charged\u0000 twice. ${RUN}` },
      { message: `We were charged\u0085 twice. ${RUN}` },
      { email: `${RUN}-nul\u0000@example.test` },
    ]) {
      net.ip = `198.51.100.${20 + checked}`; // one IP per body: six from one IP would meet the IP limit (5) before the schema
      const email = addr();
      const res = await post(body(email, bad));
      expect(res.status, JSON.stringify(bad)).toBe(400);
      expect(await rowsFor(email), JSON.stringify(bad)).toHaveLength(0);
      checked++;
    }
    expect(checked).toBe(6);
  });

  it("the positive pair: a message's tab and line breaks are text, stored as typed (200, one row)", async () => {
    const email = addr();
    const message = `Line one\r\nLine two\n\tindented ${RUN}`;
    const res = await post(body(email, { message }));
    expect(res.status).toBe(200);
    const [row] = await sql<{ message: string }[]>`select message from contact_requests where lower(email) = lower(${email})`;
    expect(row?.message).toBe(message);
  });

  it("mails that cannot be queued still answer 200 (the row is saved; staff are told instead)", async () => {
    vi.stubEnv("EMAIL_OUTBOX_KEK", ""); // the outbox cannot seal a body
    vi.stubEnv("RESEND_API_KEY", "re_test_contact_route");
    const email = addr();
    const res = await post(body(email));
    expect(res.status).toBe(200);
    const rows = await rowsFor(email);
    expect(rows).toHaveLength(1);
    expect(await outboxFor(rows.map((r) => r.id))).toEqual([]);
    expect(deliverMock).not.toHaveBeenCalled();
  });
});
