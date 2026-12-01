// The sponsor roster nudge (per-sport overlay T2 Step 5a, R29): every roster write tells each overlay its org could have
// open — a fixture in play, or one with an active stream session — to read once, on its own `sponsors_changed` event.
// Real DB. `broadcast` is a pass-through spy (it still runs, so the e2e bus tap still sees what it sends); publishing
// is OFF for the whole file, so nothing leaves the process for a real Realtime service.
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import type Stripe from "stripe";

vi.mock("@/lib/realtime", async (io) => {
  const m = await io<typeof import("@/lib/realtime")>();
  return { ...m, broadcast: vi.fn(m.broadcast) };
});
vi.mock("@/lib/sentry", async (io) => {
  const m = await io<typeof import("@/lib/sentry")>();
  return { ...m, captureError: vi.fn() };
});
const refundCreate = vi.hoisted(() => vi.fn(async () => ({ id: "re_nudge" })));
vi.mock("@/lib/stripe", () => ({ getStripe: () => ({ refunds: { create: refundCreate } }) }));
const deliverMock = vi.hoisted(() => vi.fn(async () => ({ ok: true, providerId: "re_nudge_mail" })));
vi.mock("@/server/email-outbox/transport", () => ({ deliver: deliverMock }));

import { sql } from "@/lib/db";
import { flushDeferred } from "@/lib/deferred";
import { invalidateOrgEntitlements } from "@/lib/entitlements";
import { broadcast, realtimePublishEnabled, type RealtimeMessage } from "@/lib/realtime";
import { FIXTURE_CHANGED_EVENT, SPONSORS_CHANGED_EVENT } from "@/lib/realtime-events";
import { captureError } from "@/lib/sentry";
import { subscribeE2eBus } from "@/lib/e2e-realtime-bus";
import { SPONSOR_FREQUENCIES } from "@/lib/sponsor-frequencies";
import { setOrgPlan } from "@/lib/__tests__/_billing-group";
import type { AuthCtx } from "@/server/api-v1/auth";
import { rigTarget, rigUser } from "@/server/relay/__tests__/_session-rig";
import { ACTIVE_STATES, TERMINAL_STATES } from "@/server/relay/domain/session";
import { divisionRig } from "@/server/usecases/__tests__/_rig";
import { seedSponsorOrder } from "@/server/usecases/__tests__/_money-fixtures";
import { stubOutboxEnv } from "@/server/usecases/__tests__/_invite-mail";
import { scoreEvent } from "@/server/usecases/scoring";
import {
  archiveSponsor,
  createSponsor,
  deleteSponsor,
  handleSponsorChargeRefunded,
  handleSponsorDispute,
  handleSponsorPaymentSucceeded,
  patchSponsor,
  refundSponsorOrder,
  reorderSponsors,
  unarchiveSponsor,
} from "@/server/usecases/sponsors";
import { endDealNow, sweepSponsorDeals } from "@/server/usecases/sponsor-deals";
import { putStreamSettings } from "../stream-settings";
import { nudgeSponsorOverlays } from "../overlay-nudge";

const HAS_DB = !!process.env.DATABASE_URL;
const uniq = () => randomUUID().slice(0, 10);
const disputeIds: string[] = [];

beforeEach(() => {
  vi.stubEnv("REALTIME_PUBLISH", "off");
  stubOutboxEnv();
  vi.mocked(broadcast).mockClear();
  vi.mocked(captureError).mockClear();
});

afterAll(async () => {
  vi.unstubAllEnvs();
  if (!HAS_DB) return;
  if (disputeIds.length) await sql`delete from email_outbox where ref_type = 'dispute' and ref_id = any(${disputeIds}::text[])`;
  await sql.end();
});

/** Every message the spy saw (every broadcast() call, flattened). */
const sent = (): RealtimeMessage[] => vi.mocked(broadcast).mock.calls.flatMap(([m]) => [...m]);
/** The broadcast calls the nudge made: the seed's own schedule pushes land on the spy too (late, from fire-and-forget
 *  tails), so a call is the nudge's when it carries nothing but sponsors messages — or nothing at all. */
const nudgeCalls = () =>
  vi.mocked(broadcast).mock.calls.filter(([m]) => m.length === 0 || m.every((x) => x.event === SPONSORS_CHANGED_EVENT));
/** The sponsors messages the spy saw for one fixture. */
const sponsorNudges = (fixtureId: string) =>
  sent().filter((m) => m.topic === `fixture:${fixtureId}` && m.event === SPONSORS_CHANGED_EVENT);

type Org = { auth: AuthCtx; orgId: string; orderId: string; sponsorId: string; intent: string };

/** An org (pro, so every tier writes) with a paid live deal on its sponsor, seeded the way the money tests seed it. */
async function sponsorOrg(status: "paid" | "pending" = "paid"): Promise<Org> {
  const o = await seedSponsorOrder({ status, prefix: "nudge" });
  await setOrgPlan(o.orgId, "pro");
  await invalidateOrgEntitlements(o.orgId);
  const auth: AuthCtx = { orgId: o.orgId, via: "session", userId: o.ownerId, role: "owner", keyId: null };
  return { auth, orgId: o.orgId, orderId: o.orderId, sponsorId: o.sponsorId, intent: o.intent };
}

/** `n` fixtures of a generic division in the org, all `scheduled` after the start. */
async function fixtures(auth: AuthCtx, n: number): Promise<string[]> {
  const entrants = n === 1 ? 2 : 4; // round robin: 2 → 1 fixture, 4 → 6
  const { fixtureIds } = await divisionRig(auth, { entrants });
  expect(fixtureIds.length, "rig: enough fixtures").toBeGreaterThanOrEqual(n);
  return fixtureIds.slice(0, n);
}

const setStatus = (fixtureId: string, status: string) =>
  sql`update fixtures set status = ${status} where id = ${fixtureId}`;

async function sessionOn(orgId: string, fixtureId: string, state: string): Promise<void> {
  const targetId = await rigTarget(orgId);
  const createdBy = await rigUser();
  await sql`
    insert into fixture_stream_sessions (fixture_id, org_id, mode, state, target_id, created_by,
                                         sport_key, competition_id, division_id, entitlement_via_override)
    select f.id, ${orgId}, 'passthrough', ${state}, ${targetId}, ${createdBy}, d.sport_key, d.competition_id, f.division_id, true
      from fixtures f join divisions d on d.id = f.division_id
     where f.id = ${fixtureId}`;
}

/** Org A's four fixtures: in play; scheduled and streaming; scheduled with no session; decided, its session ended. */
async function seededOrg(): Promise<Org & { inPlay: string; streaming: string; quiet: string; ended: string }> {
  const o = await sponsorOrg();
  const [inPlay, streaming, quiet, ended] = await fixtures(o.auth, 4);
  await setStatus(inPlay!, "in_play");
  await sessionOn(o.orgId, streaming!, ACTIVE_STATES[ACTIVE_STATES.length - 1]!);
  await setStatus(ended!, "decided");
  await sessionOn(o.orgId, ended!, TERMINAL_STATES[0]!);
  return { ...o, inPlay: inPlay!, streaming: streaming!, quiet: quiet!, ended: ended! };
}

/** One in-play fixture for a call-site row. */
async function liveOrg(status: "paid" | "pending" = "paid"): Promise<Org & { fixtureId: string }> {
  const o = await sponsorOrg(status);
  const [fixtureId] = await fixtures(o.auth, 1);
  await setStatus(fixtureId!, "in_play");
  return { ...o, fixtureId: fixtureId! };
}

describe.skipIf(!HAS_DB)("nudgeSponsorOverlays (R29)", () => {
  it("an org with no fixture in play and no active session sends no broadcast and returns 0", async () => {
    const o = await sponsorOrg();
    await fixtures(o.auth, 1); // scheduled, no session
    expect(await nudgeSponsorOverlays(o.orgId)).toBe(0);
    expect(nudgeCalls(), "no broadcast from the nudge").toHaveLength(0);
  });

  it("a write to org A nudges A's in-play fixture and A's streaming fixture, and NONE of org B's", async () => {
    const a = await seededOrg();
    const b = await seededOrg(); // both kinds too, so the B half cannot pass vacuously
    expect(await nudgeSponsorOverlays(a.orgId)).toBe(2);
    const nudged = sent().filter((m) => m.event === SPONSORS_CHANGED_EVENT).map((m) => m.topic).sort();
    expect(nudged, "A's two, counted").toEqual([`fixture:${a.inPlay}`, `fixture:${a.streaming}`].sort());
    expect(sponsorNudges(b.inPlay).length + sponsorNudges(b.streaming).length, "none of B's").toBe(0);
    expect(nudgeCalls(), "one broadcast for the org").toHaveLength(1);
  });

  it("a scheduled fixture with no session and a decided fixture whose session ended are not nudged", async () => {
    const a = await seededOrg();
    expect(await nudgeSponsorOverlays(a.orgId)).toBe(2);
    expect(sponsorNudges(a.inPlay), "the positive pair: in play").toHaveLength(1);
    expect(sponsorNudges(a.quiet), "scheduled, no session").toHaveLength(0);
    expect(sponsorNudges(a.ended), "decided, its session ended").toHaveLength(0);
  });

  it("the fixtures query throws → resolves 0, captureError once, no broadcast", async () => {
    // Not a uuid: postgres refuses the parameter — a real throw from the real query.
    await expect(nudgeSponsorOverlays("not-a-uuid")).resolves.toBe(0);
    expect(captureError).toHaveBeenCalledTimes(1);
    expect(nudgeCalls(), "no broadcast from the nudge").toHaveLength(0);
  });

  it("publishing off, bus active → the bus receives sponsors_changed for A's fixture", async () => {
    vi.stubEnv("E2E_REALTIME_BRIDGE", "1");
    vi.stubEnv("FLY_APP_NAME", "");
    expect(realtimePublishEnabled(), "premise: publishing is off").toBe(false);
    const a = await liveOrg();
    const heard: string[] = [];
    const off = subscribeE2eBus(`fixture:${a.fixtureId}`, (m) => heard.push(m.event), () => {});
    try {
      await putStreamSettings(a.auth, a.orgId, { competitionId: null, enabled: false, frequency: SPONSOR_FREQUENCIES[0]! });
      await flushDeferred();
      expect(heard.filter((e) => e === SPONSORS_CHANGED_EVENT), "one write, one sponsors_changed").toHaveLength(1);
    } finally {
      off();
      vi.stubEnv("E2E_REALTIME_BRIDGE", "");
    }
  });

  it("each message is sponsorsMessage: topic fixture:<id>, event SPONSORS_CHANGED_EVENT, private", async () => {
    const a = await liveOrg();
    await nudgeSponsorOverlays(a.orgId);
    const [m] = sponsorNudges(a.fixtureId);
    expect(m).toMatchObject({ topic: `fixture:${a.fixtureId}`, event: SPONSORS_CHANGED_EVENT, private: true });
  });

  it("R40: an undo sends no sponsors nudge; a roster write after it still nudges once", async () => {
    vi.stubEnv("E2E_REALTIME_BRIDGE", "1");
    vi.stubEnv("FLY_APP_NAME", "");
    const a = await sponsorOrg();
    const [fixtureId] = await fixtures(a.auth, 1);
    const heard: string[] = [];
    // The bus, not the spy: the undo's push leaves through `broadcastWithMatchDay` or `publishFixtureUpdate`, and the
    // tap in `broadcast()` hears every path.
    const off = subscribeE2eBus(`fixture:${fixtureId!}`, (m) => heard.push(m.event), () => {});
    const write = async (type: string, payload: Record<string, unknown>) => {
      const [{ s }] = await sql<{ s: number }[]>`select coalesce(max(seq), 0)::int as s from score_events where fixture_id = ${fixtureId!}`;
      return scoreEvent(a.auth, fixtureId!, { expected_seq: s, type, payload } as never);
    };
    try {
      await write("core.start", {});
      const decided = await write("generic.result", { p1Score: 3, p2Score: 1 });
      await vi.waitFor(() => expect(heard.filter((e) => e === FIXTURE_CHANGED_EVENT).length).toBeGreaterThanOrEqual(2));
      heard.length = 0;
      await write("core.void", { event_id: (decided as { event_id: string }).event_id });
      await vi.waitFor(() => expect(heard, "the positive: the undo's own push").toContain(FIXTURE_CHANGED_EVENT));
      await flushDeferred();
      let checked = 0;
      expect(heard.filter((e) => e === SPONSORS_CHANGED_EVENT), "the undo sends no sponsors nudge").toHaveLength(0);
      checked++;
      const [{ status }] = await sql<{ status: string }[]>`select status from fixtures where id = ${fixtureId!}`;
      expect(status, "premise: the undo reopened the fixture").toBe("in_play");
      await createSponsor(a.auth, { name: `After undo ${uniq()}`, tier: "partner", status: "active" });
      await flushDeferred();
      expect(heard.filter((e) => e === SPONSORS_CHANGED_EVENT), "a roster write after it nudges once").toHaveLength(1);
      checked++;
      expect(checked).toBe(2);
    } finally {
      off();
      vi.stubEnv("E2E_REALTIME_BRIDGE", "");
    }
  });

  // Each roster-write path, after its commit. Exactly once, except the organiser refund (m6-3): `refundSponsorOrder`
  // runs `handleSponsorChargeRefunded` (whose tail nudges) and then `expirePublicSponsors` — two reads per open overlay
  // for one console refund, harmless, named in the PR body and not deduplicated.
  type Row = [name: string, want: number, act: (o: Org & { fixtureId: string }) => Promise<unknown>, status: "paid" | "pending"];
  const ROWS: Row[] = [
    ["create", 1, (o) => createSponsor(o.auth, { name: `Quay ${uniq()}`, tier: "partner", status: "active" }), "paid"],
    ["patch (tier)", 1, async (o) => {
      // A sponsor with no deal: a live deal owns its sponsor's tier (sponsor deals F1 refuses the patch).
      const s = await createSponsor(o.auth, { name: `Tiered ${uniq()}`, tier: "partner", status: "active" });
      await flushDeferred();
      vi.mocked(broadcast).mockClear();
      return patchSponsor(o.auth, s.id, { tier: "gold" });
    }, "paid"],
    ["delete", 1, async (o) => {
      const s = await createSponsor(o.auth, { name: `Gone ${uniq()}`, tier: "partner", status: "active" });
      await flushDeferred();
      vi.mocked(broadcast).mockClear();
      return deleteSponsor(o.auth, s.id);
    }, "paid"],
    ["archive", 1, async (o) => {
      const s = await createSponsor(o.auth, { name: `Shelved ${uniq()}`, tier: "partner", status: "active" });
      await flushDeferred();
      vi.mocked(broadcast).mockClear();
      return archiveSponsor(o.auth, s.id);
    }, "paid"],
    ["unarchive", 1, async (o) => {
      const s = await createSponsor(o.auth, { name: `Back ${uniq()}`, tier: "partner", status: "active" });
      await archiveSponsor(o.auth, s.id);
      await flushDeferred();
      vi.mocked(broadcast).mockClear();
      return unarchiveSponsor(o.auth, s.id);
    }, "paid"],
    ["reorder", 1, (o) => reorderSponsors(o.auth, { ids: [o.sponsorId] }), "paid"],
    ["the organiser refund", 2, (o) => refundSponsorOrder(o.auth, o.orderId), "paid"],
    ["a console deal end", 1, (o) => endDealNow(o.auth, o.orderId), "paid"],
    ["the sweep ending a due deal", 1, async (o) => {
      await sql`update sponsor_orders set ends_at = now() - interval '2 days' where id = ${o.orderId}`;
      const r = await sweepSponsorDeals(new Date(), { orgIds: [o.orgId] });
      expect(r.expired, "premise: the sweep ended the deal").toBe(1);
    }, "paid"],
    ["the paid webhook", 1, (o) => handleSponsorPaymentSucceeded({
      id: `pi_nudge_${uniq()}`, metadata: { kind: "sponsor", order_id: o.orderId, org_id: o.orgId },
    } as unknown as Stripe.PaymentIntent), "pending"],
    ["the refunded webhook", 1, (o) => handleSponsorChargeRefunded({ payment_intent: o.intent, refunded: true } as Stripe.Charge), "paid"],
    ["a dispute", 1, (o) => {
      const id = `dp_nudge_${uniq()}`;
      disputeIds.push(id);
      return handleSponsorDispute(
        { id, payment_intent: o.intent, amount: 25000, status: "needs_response", charge: "ch_x" } as unknown as Stripe.Dispute,
        "created",
      );
    }, "paid"],
    ["the rotation switched off", 1, (o) =>
      putStreamSettings(o.auth, o.orgId, { competitionId: null, enabled: false, frequency: SPONSOR_FREQUENCIES[0]! }), "paid"],
  ];

  it("call-site sweep: every roster write nudges the org's in-play fixture after its commit", async () => {
    let checked = 0;
    for (const [name, want, act, status] of ROWS) {
      const o = await liveOrg(status);
      await flushDeferred();
      vi.mocked(broadcast).mockClear();
      await act(o);
      await flushDeferred();
      // Soft: one broken call site reports every row it breaks (the refund's 2 → 1 included), not just the first.
      expect.soft(sponsorNudges(o.fixtureId), `${name}: sponsorsMessage on the spy`).toHaveLength(want);
      checked++;
    }
    expect(checked, "rows checked").toBe(13);
    expect(checked).toBeGreaterThan(0);
  });
});
