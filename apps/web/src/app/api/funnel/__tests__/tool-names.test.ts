// A free tool's names survive the emailed claim (PR #1428 review): the visitor types a list on /tools/*, /start posts it
// with the draft, and the claim link is opened in another tab — so the list lives on the draft, not in the browser. The
// claim still writes NO entrant (owner 2026-11-14): the event it built offers the names, and only that event.
//
// Driven through the real POST /api/funnel/start, the real claim (consume + createFromDraft) and the real names route with
// the real role check; only the network transport, the limiter, `next/headers`, analytics and the signed-in identity are
// stood in. Expected values: the names are the ones this test typed; the caps are the tools' own (TOOL_LIMITS).
// Real Postgres required — skipped without DATABASE_URL.
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";

vi.mock("@/lib/rate-limit", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/rate-limit")>()),
  rateLimit: vi.fn(async () => {}),
}));
vi.mock("next/headers", () => ({
  headers: async () => new Headers({ "x-forwarded-for": "203.0.113.58" }),
  cookies: async () => ({ get: () => undefined, set: () => {}, delete: () => {} }),
}));
const transport = vi.hoisted(() => ({ deliver: vi.fn() }));
vi.mock("@/server/email-outbox/transport", () => ({ deliver: transport.deliver }));
vi.mock("@/lib/posthog-server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/posthog-server")>()),
  captureServer: vi.fn(async () => {}),
}));
const session = vi.hoisted(() => ({ userId: "" }));
vi.mock("@/lib/auth", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/auth")>()),
  requireUser: vi.fn(async () => ({ id: session.userId })),
}));

import { sql } from "@/lib/db";
import { consumeFunnelDraft, createFromDraft } from "@/lib/funnel";
import { TOOL_LIMITS } from "@/lib/marketing/tool-pages";
import { stubOutboxEnv } from "@/server/usecases/__tests__/_invite-mail";
import { POST as start } from "../start/route";
import { DELETE as forget, GET as offered } from "../names/route";

const HAS_DB = !!process.env.DATABASE_URL;
const RUN = `ftn-${randomUUID().slice(0, 8)}`;
const ORIGIN = "https://funnel.test";

const address = (): string => `${RUN}-${randomUUID().slice(0, 8)}@example.com`;

async function seedUser(email: string): Promise<string> {
  const [u] = await sql<{ id: string }[]>`
    insert into users (email, display_name, email_verified) values (${email}, 'Tool Claimant', true) returning id`;
  return u!.id;
}

async function post(body: Record<string, unknown>): Promise<number> {
  const res = await start(
    new Request(`${ORIGIN}/api/funnel/start`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
  );
  await res.text();
  return res.status;
}

const body = (email: string, extra: Record<string, unknown> = {}) => ({
  email,
  name: "Tool Cup",
  sport: "Badminton",
  entrants: 8,
  format: "knockout",
  ...extra,
});

/** Start, then claim the emailed link as a brand-new visitor would. */
async function claimed(names: string[]): Promise<{ userId: string; divisionId: string; orgId: string; email: string }> {
  const email = address();
  expect(await post(body(email, { names }))).toBe(200);
  const [row] = await sql<{ token: string }[]>`select token from funnel_drafts where email = ${email}`;
  const draft = await consumeFunnelDraft(row!.token);
  const userId = await seedUser(email);
  const built = await createFromDraft(userId, draft!);
  const [division] = await sql<{ id: string }[]>`
    select d.id from divisions d
      join funnel_drafts f on f.competition_id = d.competition_id
     where f.email = ${email}`;
  return { userId, divisionId: division!.id, orgId: built.orgId, email };
}

const namesCall = async (route: (req: Request) => Promise<Response>, divisionId: string, method: "GET" | "DELETE") => {
  const res = await route(new Request(`${ORIGIN}/api/funnel/names?division=${divisionId}`, { method }));
  const json = (await res.json()) as { data?: { names?: string[] } };
  return { status: res.status, names: json.data?.names };
};

beforeEach(() => {
  transport.deliver.mockReset().mockImplementation(async () => ({ ok: true, providerId: `re_${RUN}_${randomUUID()}` }));
  stubOutboxEnv();
});
afterEach(() => vi.unstubAllEnvs());
afterAll(async () => {
  if (!HAS_DB) return;
  const like = `${RUN}-%`;
  await sql`delete from email_outbox where kind = 'funnel_claim' and lower(recipient) like ${like}`;
  await sql`delete from funnel_drafts where email like ${like}`;
  const ids = (await sql<{ id: string }[]>`select id from users where email like ${like}`).map((u) => u.id);
  await sql`delete from organizations where created_by = any(${ids}::uuid[])`;
  await sql`delete from subscriptions where owner_user_id = any(${ids}::uuid[])`;
  await sql`delete from users where id = any(${ids}::uuid[])`;
});

describe.skipIf(!HAS_DB)("free-tool names carried by the funnel draft", () => {
  it("the claimed event offers them, writes no entrant, keeps them from every other event, and forgets them on request", async () => {
    const event = await claimed(["  Ann Lee ", "Ben Ortiz", "Cat Wu"]);
    session.userId = event.userId;

    const [{ n: entrantRows }] = await sql<{ n: number }[]>`
      select count(*)::int as n from entrants where division_id = ${event.divisionId}`;
    expect(entrantRows, "the claim writes no entrant").toBe(0);
    expect(await namesCall(offered, event.divisionId, "GET")).toEqual({ status: 200, names: ["Ann Lee", "Ben Ortiz", "Cat Wu"] });

    // Another event of the same organisation, not built from that draft: nothing on offer.
    // Cloned by SQL: a second ACTIVE competition is over the free plan's quota.
    const [other] = await sql<{ id: string }[]>`
      with c as (
        insert into competitions (org_id, name, slug, visibility)
        values (${event.orgId}, 'Other', ${`${RUN}-other`}, 'private') returning id)
      insert into divisions
      select (jsonb_populate_record(d, jsonb_build_object('id', gen_random_uuid(), 'competition_id', c.id))).*
        from c, divisions d where d.id = ${event.divisionId}
      returning id`;
    expect(await namesCall(offered, other!.id, "GET")).toEqual({ status: 200, names: [] });

    // Someone outside the organisation may neither read nor forget them (a non-member is an AuthError: 401).
    session.userId = await seedUser(address());
    expect(await namesCall(offered, event.divisionId, "GET")).toEqual({ status: 401, names: undefined });
    expect((await namesCall(forget, event.divisionId, "DELETE")).status).toBe(401);

    session.userId = event.userId;
    expect((await namesCall(forget, event.divisionId, "DELETE")).status).toBe(200);
    expect((await namesCall(offered, event.divisionId, "GET")).names).toEqual([]);
    const [{ kept }] = await sql<{ kept: boolean }[]>`
      select payload ? 'names' as kept from funnel_drafts where email = ${event.email}`;
    expect(kept, "the names are gone from the draft too").toBe(false);
  });

  it("refuses a list over the tools' caps before any draft is written", async () => {
    const tooMany = Array.from({ length: TOOL_LIMITS.maxEntrants + 1 }, (_, i) => `P${i}`);
    const tooLong = ["x".repeat(TOOL_LIMITS.maxNameLength + 1)];
    let checked = 0;
    for (const names of [tooMany, tooLong, ["   "]]) {
      const email = address();
      expect(await post(body(email, { names }))).toBe(400);
      const [{ n }] = await sql<{ n: number }[]>`select count(*)::int as n from funnel_drafts where email = ${email}`;
      expect(n).toBe(0);
      checked++;
    }
    expect(checked, "anti-vacuity: every over-cap shape was driven").toBe(3);
  });
});
