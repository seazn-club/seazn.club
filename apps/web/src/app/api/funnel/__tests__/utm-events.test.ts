// The visitor's campaign tags on the two funnel events: POST /api/funnel/start puts them on `funnel_draft_created`, the claim
// reads them off the draft for `funnel_claimed`, a bad tag never refuses a start, and nothing else the routes send out (the
// email, the answers) carries them.
//
// Both REAL routes, over an in-memory draft table that keeps the payload as JSON text and reads it back through the real payload
// schema, so this runs without a database; the real table is wizard-body-claim.test.ts's (the same tags, stored and replaced).
// Also stood in: the limiter, `next/headers`, the session, the outbox and PostHog's capture. Sport: not applicable to a tag.
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  drafts: new Map<string, { email: string; payload: string }>(),
  mail: [] as unknown[],
  events: [] as { event: string; distinctId: string; properties?: Record<string, unknown> }[],
}));
vi.mock("@/lib/rate-limit", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/rate-limit")>()),
  rateLimit: async () => {},
}));
vi.mock("next/headers", () => ({ headers: async () => new Headers({ "x-forwarded-for": "203.0.113.61" }), cookies: async () => ({ get: () => undefined }) }));
vi.mock("@/lib/db", () => {
  // The claim's own query: the account of the draft's address. The start only opens a transaction.
  const sql = async () => [{ id: "user-1" }];
  return { sql: Object.assign(sql, { begin: (run: (tx: typeof sql) => unknown) => run(sql) }) };
});
vi.mock("@/lib/auth", () => ({ createSession: async () => {}, setActiveOrgId: async () => {} }));
vi.mock("@/server/usecases/quick-match-save", () => ({ saveQuickMatchesForVerifiedUser: async () => {} }));
vi.mock("@/server/email-outbox", () => ({
  enqueueEmail: async (_tx: unknown, row: unknown) => h.mail.push(row),
  dispatchNow: async () => {},
  expiryWithin: (at: Date) => at,
  recipientLocale: async () => "en",
}));
vi.mock("@/lib/posthog-server", () => ({ captureServer: async (e: (typeof h.events)[number]) => void h.events.push(e) }));
vi.mock("@/lib/funnel", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/funnel")>();
  return {
    ...actual,
    createFunnelDraft: async (email: string, payload: unknown) => {
      const token = `token-of-draft-${h.drafts.size + 1}`;
      h.drafts.set(token, { email, payload: JSON.stringify(payload) });
      return { id: token, token, expiresAt: new Date(), reference: "SZ-4K7Q2M", replaceKey: "k".repeat(43) };
    },
    consumeFunnelDraft: async (token: string) => {
      const row = h.drafts.get(token)!;
      return { id: token, email: row.email, payload: actual.funnelPayloadSchema.parse(JSON.parse(row.payload)), locale: null };
    },
    createFromDraft: async () => ({ redirect: "/o/x/c/y/d/z?tab=entrants", orgId: "org-1" }),
  };
});

import { POST as start } from "../start/route";
import { POST as claim } from "../claim/route";

const SPRING = { utm_source: "newsletter", utm_medium: "email", utm_campaign: "spring-cup", utm_content: "hero", utm_term: "badminton" };
const setup = { email: "sam@harbourvale.org", name: "Harbour Vale Open", sport: "Table Tennis", entrants: 12 };
const post = async (route: (req: Request) => Promise<Response>, body: unknown) => {
  const res = await route(new Request("https://funnel.test/api/funnel", { method: "POST", body: JSON.stringify(body) }));
  return { status: res.status, text: await res.text() };
};
/** Start with `extra`, then open the emailed link: what each route answered and the events both sent. */
async function startAndClaim(extra: Record<string, unknown>) {
  const started = await post(start, { ...setup, ...extra });
  const claimed = await post(claim, { token: [...h.drafts.keys()].at(-1) });
  return { statuses: [started.status, claimed.status], text: started.text + claimed.text, events: h.events.map((e) => [e.event, e.properties]) };
}

beforeEach(() => {
  h.drafts.clear();
  h.mail.length = 0;
  h.events.length = 0;
});

describe("the campaign tags on the funnel's server events", () => {
  it("both events carry the start's tags; the email and the answers do not", async () => {
    const got = await startAndClaim({ utm: SPRING });
    expect(got.statuses).toEqual([200, 200]);
    expect(got.events).toEqual([
      ["funnel_draft_created", { sport: "Table Tennis", entrants: 12, ...SPRING }],
      ["funnel_claimed", { sport: "Table Tennis", entrants: 12, ...SPRING }],
    ]);
    expect(h.events.map((e) => e.distinctId), "the ids are as they were").toEqual(["funnel:token-of-draft-1", "user-1"]);
    expect(h.mail, "premise: the claim email was queued").toHaveLength(1);
    expect(JSON.stringify(h.mail) + got.text).not.toMatch(/newsletter|spring-cup|utm_(?:term|content)/);
  });

  it("no tags, or bad ones: the setup goes through and the events are what they always were", async () => {
    const bad: Record<string, unknown>[] = [
      {},
      { utm: null },
      { utm: "utm_source=a" },
      { utm: { utm_source: 7, utm_medium: ["x"] } },
      { utm: { utm_source: "sam@harbourvale.org", gclid: "abc" } },
    ];
    for (const extra of bad) {
      h.events.length = 0;
      const got = await startAndClaim(extra);
      expect(got.statuses, JSON.stringify(extra)).toEqual([200, 200]);
      expect(got.events, JSON.stringify(extra)).toEqual([
        ["funnel_draft_created", { sport: "Table Tennis", entrants: 12 }],
        ["funnel_claimed", { sport: "Table Tennis", entrants: 12 }],
      ]);
    }
    expect(h.drafts.size, "anti-vacuity: each one was stored").toBe(bad.length);
  });
});
