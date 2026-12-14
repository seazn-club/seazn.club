// `loadStreamPanelContext` — THE authority for the stream panel's per-page context (spec 2026-09-30 §2 "Shared context
// loader"). The context-level cases MOVED here from the division page's own test (stream-checkout-return.test.tsx, Task
// 14 G1/M4/P1/I2/N1/RT), re-targeted at the loader directly: the page no longer owns the reads, so the page test keeps
// only the case proving it CALLS the loader. Every assertion keeps its strength — reconcile before the balance read, the
// balance and currency read concurrently (M4), no credits read without a running relay (that read GRANTS), one signed
// overlay key per listed fixture, and none when the overlay is switched off.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/i18n", () => ({
  getDictionary: vi.fn(async () => ({ "overlay.vs": "vs", "stream.title": "not overlay", "forfeit.sentence.walkover": "{loser} w/o" })),
  t: (_dict: unknown, key: string) => key,
}));
vi.mock("@/lib/entitlements", () => ({
  hasFeature: vi.fn(async () => true),
}));

const relay = vi.hoisted(() => ({
  reconcile: vi.fn<(orgId: string, sessionId: string) => Promise<boolean>>(async () => true),
  balance: vi.fn<(auth: unknown, orgId: string) => Promise<number>>(async () => 0),
  // `relayCredits` answers the balance split by bucket + the plan's monthly allowance. Its double is COMPOSED over
  // `balance` above, so every G1/M4 case keeps witnessing the same read; `split` shapes the rest.
  split: vi.fn<(total: number) => { monthly: number; pass: number; pack: number; monthlyAllowance: number }>((total) => ({ monthly: 0, pass: 0, pack: total, monthlyAllowance: 1 })),
}));
vi.mock("@/server/usecases/stream-credits-checkout", () => ({
  reconcileStreamCreditsCheckout: (orgId: string, sessionId: string) => relay.reconcile(orgId, sessionId),
}));
// P1: the currency the relay-checkout route charges — the loader resolves the SAME function for the same org.
const money = vi.hoisted(() => ({ preferredCurrency: vi.fn<(orgId: string | null, req?: Request) => Promise<string>>(async () => "gbp") }));
vi.mock("@/lib/currency-server", () => ({ preferredCurrency: (orgId: string | null, req?: Request) => money.preferredCurrency(orgId, req) }));
// Discount switch Task 3b: the sale on the Seazn credit packs. The loader reads it through the REAL `streamPackSalePercent`, over the setting
// read doubled here (the decode, the cache and the failure modes of the setting are proven in lib/__tests__/discount-settings.test.ts).
const sale = vi.hoisted(() => ({
  active: vi.fn<() => Promise<Record<"stream_credit_packs" | "pro" | "event_pass", { percent: number; couponId: string } | null>>>(),
}));
vi.mock("@/lib/discount-read", () => ({ activeDiscounts: () => sale.active() }));
const NO_SALE = { stream_credit_packs: null, pro: null, event_pass: null };
// Capture QR v2 (carry 2, owner 2026-10-04): the PostHog flag that offers the phone-camera option. Doubled at the
// helper the loader calls, so a test reads WHAT it asked (flag, distinct id, org group, fallback) and decides the answer.
const flags = vi.hoisted(() => ({
  isServerFeatureEnabled: vi.fn<(flag: string, distinctId: string, opts?: { orgId?: string; fallback?: boolean }) => Promise<boolean>>(async () => false),
}));
vi.mock("@/lib/posthog-server", () => ({
  isServerFeatureEnabled: (flag: string, distinctId: string, opts?: { orgId?: string; fallback?: boolean }) =>
    flags.isServerFeatureEnabled(flag, distinctId, opts),
}));
vi.mock("@/server/usecases/stream-sessions", () => ({
  relayCredits: async (auth: unknown, orgId: string) => {
    const total = await relay.balance(auth, orgId);
    return { ...relay.split(total), total };
  },
}));

// R2006: the fixture's stored score preferences — ONE read for every listed fixture, doubled at the usecase the loader
// calls so a test reads what it asked (org, fixture ids) and decides the answer.
const prefs = vi.hoisted(() => ({
  streamPrefsOf: vi.fn<(orgId: string, fixtureIds: readonly string[]) => Promise<Record<string, unknown>>>(async () => ({})),
}));
vi.mock("@/server/usecases/stream-codes", () => ({
  streamPrefsOf: (orgId: string, fixtureIds: readonly string[]) => prefs.streamPrefsOf(orgId, fixtureIds),
}));

// Per-sport overlay T7 (R26, I5-6): the Overlay preview card's Break draws the org's REAL on-stream sponsors — ONE read through the
// stream's own card source, doubled at that module so a test reads which org and competition it asked for and decides the answer.
const sponsors = vi.hoisted(() => ({
  cardsFor: vi.fn<(orgId: string, fixture: { competitionId: string | null }) => Promise<unknown[]>>(async () => []),
}));
vi.mock("@/server/sponsors/card-source", () => ({
  sponsorsTableCardSource: { cardsFor: (orgId: string, fixture: { competitionId: string | null }) => sponsors.cardsFor(orgId, fixture) },
}));

// A preview that cannot be built is reported, never thrown (`previewStatesOf`): the one external call, doubled to be read.
const sentry = vi.hoisted(() => ({ captureError: vi.fn() }));
vi.mock("@/lib/sentry", () => ({ captureError: (...a: unknown[]) => sentry.captureError(...a) }));

// I3 (PR #987 review): the preview's sides come from the overlay page's OWN loader — doubled at that module, so a test
// reads which fixtures it asked for and decides what the page would air.
const pageFacts = vi.hoisted(() => ({
  relayOverlayPageFacts: vi.fn<(fixtureId: string) => Promise<{ org: { id: string }; sides: unknown } | null>>(async () => null),
}));
vi.mock("@/server/overlay/page-facts", () => ({
  relayOverlayPageFacts: (fixtureId: string) => pageFacts.relayOverlayPageFacts(fixtureId),
}));

import { CAPTURE_FLAG_TTL_MS, forgetCaptureFlagCache, loadStreamPanelContext, streamingPageOffer, streamingPageOffered } from "../stream-panel-context";
import { getDictionary } from "@/lib/i18n";
import { hasFeature } from "@/lib/entitlements";
import { disabledRelayDrivers, relayDrivers, setRelayDriversForTest } from "@/server/relay/drivers";
import { verifyOverlayKey } from "@/server/overlay/overlay-key";
import { SUPPORTED_CURRENCIES } from "@/lib/currency";
import { AUTO_STOP_AFTER_RESULT_SECONDS, PHONE_LOST_LIVE_MINUTES } from "@/server/relay/config";
import { OVERLAY_SPORT_KEYS } from "@/components/overlay/overlay-tokens";
import type { AuthCtx } from "@/server/api-v1/auth";

const AUTH = { orgId: "org-1", userId: "user-1", role: "owner", via: "session", keyId: null } as unknown as AuthCtx;
const args = {
  auth: AUTH,
  competitionId: "comp-1",
  orgSlug: "acme",
  sportKey: "generic",
  fixtureIds: ["fx-1"] as readonly string[],
  locale: "en" as const,
  offered: true,
};
type Checkout = { status?: string; sessionId?: string };
const load = (checkout?: Checkout, over: Partial<typeof args> = {}) => loadStreamPanelContext({ ...args, ...over, checkout });

beforeEach(() => {
  relay.reconcile.mockReset().mockResolvedValue(true);
  relay.balance.mockReset().mockResolvedValue(0);
  relay.split.mockReset().mockImplementation((total) => ({ monthly: 0, pass: 0, pack: total, monthlyAllowance: 1 }));
  money.preferredCurrency.mockReset().mockResolvedValue("gbp");
  sale.active.mockReset().mockResolvedValue(NO_SALE);
  vi.mocked(hasFeature).mockReset().mockImplementation(async () => true);
  vi.mocked(getDictionary).mockClear();
  flags.isServerFeatureEnabled.mockReset().mockResolvedValue(false);
  prefs.streamPrefsOf.mockReset().mockResolvedValue({});
  sponsors.cardsFor.mockReset().mockResolvedValue([]);
  sentry.captureError.mockReset();
  pageFacts.relayOverlayPageFacts.mockReset().mockResolvedValue(null);
  vi.stubEnv("CAPTURE_QR_V2_ALWAYS", undefined);
  vi.stubEnv("RELAY_IMAGE", undefined);
  forgetCaptureFlagCache();
});
afterEach(() => {
  vi.unstubAllEnvs();
});

describe("the gate: offered:false reads NOTHING (review #11 — the scorer's and spectator's refresh stays free)", () => {
  it("offered:false reads NOTHING — no entitlement query, no reconcile, no credits, no currency, no dictionary (a read-only viewer or a frozen page)", async () => {
    const got = await load({ status: "success", sessionId: "cs_1" }, { offered: false });
    expect(got).toBeUndefined();
    const deps = [hasFeature, relay.reconcile, relay.balance, money.preferredCurrency, getDictionary, flags.isServerFeatureEnabled, prefs.streamPrefsOf, pageFacts.relayOverlayPageFacts, sponsors.cardsFor, sale.active] as const;
    let checked = 0;
    for (const dep of deps) {
      expect(dep).not.toHaveBeenCalled();
      checked++;
    }
    expect(checked).toBe(10);
  });

  it("the loader's reads: offered:true calls each dependency AT MOST once per render (hasFeature exactly three times, all competition-scoped) — the count cannot grow unnoticed", async () => {
    relay.balance.mockResolvedValue(3);
    const got = await load({ status: "success", sessionId: "cs_reads" });
    expect(got, "the positive pair: offered reads and returns a context").toBeDefined();
    expect(hasFeature).toHaveBeenCalledTimes(3);
    // An Event Pass grants for the competition it was bought for, so an org-wide resolve would deny the pass holder. The third read
    // (PR 4 D3) is what the picker's cost lines are built from: `streaming.own_channel_free`, once, never per destination.
    expect(vi.mocked(hasFeature).mock.calls.map((c) => [c[1], c[2]])).toEqual([
      ["streaming.overlay", "comp-1"],
      ["streaming.relay", "comp-1"],
      ["streaming.own_channel_free", "comp-1"],
    ]);
    // The overlay page's loader runs once per LISTED fixture (one here, the fixture page's).
    const once = [relay.reconcile, relay.balance, money.preferredCurrency, getDictionary, flags.isServerFeatureEnabled, prefs.streamPrefsOf, pageFacts.relayOverlayPageFacts, sponsors.cardsFor] as const;
    let checked = 0;
    for (const dep of once) {
      expect(dep).toHaveBeenCalledTimes(1);
      checked++;
    }
    expect(checked).toBe(8);
  });
});

describe("the checkout return reconciles the session BEFORE the Phone tab's balance is read (G1)", () => {
  it("?checkout=success&session_id=… reconciles THAT session for THIS page's org, then reads the balance — and hands the tab the post-reconcile number", async () => {
    // The balance double answers 0 until the reconcile has run and the purchase's credits after — so the number the tab
    // receives can only be the fresh one if the ORDER is right (an order-blind test would pass on either).
    let reconciled = false;
    relay.reconcile.mockImplementation(async () => { reconciled = true; return true; });
    relay.balance.mockImplementation(async () => (reconciled ? 5 : 0));
    const balance = (await load({ status: "success", sessionId: "cs_test_return_1" }))?.streamBalance;
    expect(relay.reconcile).toHaveBeenCalledTimes(1);
    expect(relay.reconcile).toHaveBeenCalledWith(AUTH.orgId, "cs_test_return_1");
    expect(relay.reconcile.mock.invocationCallOrder[0]!).toBeLessThan(relay.balance.mock.invocationCallOrder[0]!);
    expect(balance, "the tab was handed the pre-reconcile balance").toBe(5);
  });

  it("an ordinary visit — no checkout, a cancelled checkout, a success without its session id — makes NO Stripe reconcile", async () => {
    relay.balance.mockResolvedValue(2);
    let checked = 0;
    for (const checkout of [undefined, { status: "cancel", sessionId: "cs_test_x" }, { status: "success" }] as (Checkout | undefined)[]) {
      // The positive half of the pair: the loader still hands the tab the balance it read (G4's seam, witnessed here).
      expect((await load(checkout))?.streamBalance, JSON.stringify(checkout)).toBe(2);
      checked++;
    }
    expect(checked).toBe(3);
    expect(relay.reconcile).not.toHaveBeenCalled();
  });
});

// Task 14b (R3b/R4): the balance is read through `relayCredits` — which grants this month's free credits first — and the
// Phone tab gets the chip's total, the split behind it and the plan's monthly allowance, from that ONE read.
describe("Task 14b: the Phone tab is handed the split and the monthly allowance from the loader's one credits read", () => {
  it("passes the total as the chip, the split behind it and the allowance — each a value no default could produce", async () => {
    relay.balance.mockResolvedValue(7);
    relay.split.mockReturnValue({ monthly: 2, pass: 1, pack: 4, monthlyAllowance: 20 });
    const stream = await load();
    expect(relay.balance).toHaveBeenCalledTimes(1);
    expect(relay.balance.mock.calls[0]![1]).toBe(AUTH.orgId);
    expect(stream?.streamBalance).toBe(7);
    expect(stream?.streamSplit).toEqual({ monthly: 2, pass: 1, pack: 4, total: 7 });
    expect(stream?.monthlyAllowance).toBe(20);
  });

  it("I2: a deployment with NO relay (R5's disabled drivers) tells the tab so, and reads no credits — that read GRANTS; the relay back on reads them again", async () => {
    relay.balance.mockResolvedValue(3);
    relay.split.mockReturnValue({ monthly: 1, pass: 0, pack: 2, monthlyAllowance: 1 });
    setRelayDriversForTest(disabledRelayDrivers());
    try {
      const off = await load();
      expect(off).toMatchObject({ relayEntitled: true, relayDisabled: true, streamBalance: 0, streamSplit: null });
      expect(relay.balance, "no grant-and-read on a relay-less deployment").not.toHaveBeenCalled();
    } finally {
      setRelayDriversForTest(null);
    }
    // The positive pair: the default (fake) drivers — the tab is live and the credits are read.
    expect(await load()).toMatchObject({ relayEntitled: true, relayDisabled: false, streamBalance: 3 });
    expect(relay.balance).toHaveBeenCalledTimes(1);
  });

  it("N1 + m1: a LIVE deployment missing a Cloudflare secret tells the Phone tab the relay is unavailable — no credits read; with both secrets it is live", async () => {
    // N1: the page asks "can this deployment stream?" on every render; answered by constructing the drivers, a live
    // deploy without CLOUDFLARE_* threw here for every org. m1: answered "yes" there, the tab offered Go live and buy
    // tiles on a deployment where every start fails.
    relay.balance.mockResolvedValue(4);
    try {
      vi.stubEnv("RELAY_DRIVERS", "live");
      vi.stubEnv("ENV_NAME", "prod");
      vi.stubEnv("CLOUDFLARE_ACCOUNT_ID", "");
      vi.stubEnv("CLOUDFLARE_STREAM_TOKEN", "tok");
      setRelayDriversForTest(null);
      expect(() => relayDrivers(), "premise: constructing the drivers here throws").toThrow(/CLOUDFLARE_ACCOUNT_ID/);
      setRelayDriversForTest(null);
      expect(await load()).toMatchObject({ relayEntitled: true, relayDisabled: true, streamBalance: 0 });
      expect(relay.balance, "no grant-and-read on a deployment that cannot stream").not.toHaveBeenCalled();
      // The positive pair: the missing secret supplied — the tab is live and the credits are read.
      vi.stubEnv("CLOUDFLARE_ACCOUNT_ID", "acct");
      setRelayDriversForTest(null);
      expect(await load()).toMatchObject({ relayEntitled: true, relayDisabled: false, streamBalance: 4 });
      expect(relay.balance).toHaveBeenCalledTimes(1);
    } finally {
      vi.unstubAllEnvs();
      setRelayDriversForTest(null);
    }
  });

  it("without the relay: no credits read, and the tab gets no split and no allowance — the empty case", async () => {
    vi.mocked(hasFeature).mockImplementation(async (_org, key) => key !== "streaming.relay");
    const stream = await load();
    expect(relay.balance).not.toHaveBeenCalled();
    expect(stream).toMatchObject({ streamBalance: 0, streamSplit: null, monthlyAllowance: 0 });
  });
});

// PR 4 D3: the Phone tab's picker shows what each destination costs. The loader reads `streaming.own_channel_free` ONCE for the
// competition and hands the tab the table `streamCostTable` builds from it, so the cost is decided in one place and the panel
// reads a cell. The expected cells are the design's (§6): the organiser's own channels are free with a live Event Pass, Seazn is
// one credit on every plan, and without a pass every destination is one credit.
describe("PR 4 D3: the Phone tab is handed what each destination costs", () => {
  const OWN = ["youtube", "facebook", "twitch", "kick", "custom_rtmp"] as const;
  const passHeld = () => vi.mocked(hasFeature).mockImplementation(async () => true);
  const noPass = () => vi.mocked(hasFeature).mockImplementation(async (_org, key) => key !== "streaming.own_channel_free");

  it("a live pass: the five own channels are free (reason event_pass), Seazn is one credit - in the camera mode every start streams with", async () => {
    passHeld();
    const costs = (await load())?.streamCosts;
    expect(costs, "premise: a table was handed over").not.toBeNull();
    let free = 0;
    for (const kind of OWN) {
      expect(costs!.passthrough[kind], kind).toEqual({ credits: 0, reason: "event_pass" });
      free++;
    }
    expect(free, "anti-vacuity: five own channels checked").toBe(5);
    expect(costs!.passthrough.seazn).toEqual({ credits: 1, reason: "per_match" });
  });

  it("no pass: every destination is one credit - the empty case of the free set", async () => {
    noPass();
    const costs = (await load())?.streamCosts;
    let paid = 0;
    for (const kind of [...OWN, "seazn"] as const) {
      expect(costs!.passthrough[kind], kind).toEqual({ credits: 1, reason: "per_match" });
      paid++;
    }
    expect(paid).toBe(6);
  });

  it("read ONCE, for THIS competition, however many destinations the org has; a second render reads it again (no stale answer)", async () => {
    passHeld();
    await load();
    const own = () => vi.mocked(hasFeature).mock.calls.filter((c) => c[1] === "streaming.own_channel_free").map((c) => [c[0], c[2]]);
    expect(own()).toEqual([["org-1", "comp-1"]]);
    noPass();
    const second = await load();
    expect(own(), "the second render asked again").toEqual([["org-1", "comp-1"], ["org-1", "comp-1"]]);
    expect(second?.streamCosts?.passthrough.youtube.credits, "and the pass is gone from the second answer").toBe(1);
  });

  it("without the relay (no Phone tab) nothing is read and no table is handed over", async () => {
    vi.mocked(hasFeature).mockImplementation(async (_org, key) => key !== "streaming.relay");
    const got = await load();
    expect(got?.relayEntitled, "premise: relay off").toBe(false);
    expect(got?.streamCosts).toBeNull();
    expect(vi.mocked(hasFeature).mock.calls.map((c) => c[1])).not.toContain("streaming.own_channel_free");
  });

  it("a deployment with no relay at all hands none either - the tab shows its unavailable state, which prices nothing", async () => {
    setRelayDriversForTest(disabledRelayDrivers());
    try {
      const off = await load();
      expect(off).toMatchObject({ relayEntitled: true, relayDisabled: true, streamCosts: null });
    } finally {
      setRelayDriversForTest(null);
    }
    expect((await load())?.streamCosts, "the positive pair: relay back, table back").not.toBeNull();
  });
});

// P1 (Task 14 fix round 2): the tiles quoted GBP while `/api/billing/relay-checkout` charged `preferredCurrency(orgId,
// req)`. The loader resolves the same function for the same org and hands the Phone tab the result.
describe("P1: the Phone tab is handed the currency the checkout will charge", () => {
  beforeEach(() => {
    relay.balance.mockReset().mockResolvedValue(3);
  });

  it("resolves preferredCurrency for THIS org and passes it through — every non-GBP currency, not just one", async () => {
    // m10: the house list, not a typed copy — a currency added to SUPPORTED_CURRENCIES is swept here without an edit.
    // GBP is left out because it is the tiles' old default: a GBP case passes whether or not the loader passes anything.
    const nonGbp = SUPPORTED_CURRENCIES.filter((c) => c !== "gbp");
    expect(nonGbp.length, "premise: the house sells in more than GBP").toBeGreaterThan(0);
    let checked = 0;
    for (const currency of nonGbp) {
      money.preferredCurrency.mockClear().mockResolvedValue(currency);
      expect((await load())?.currency, currency).toBe(currency);
      expect(money.preferredCurrency).toHaveBeenCalledTimes(1);
      expect(money.preferredCurrency.mock.calls[0]![0]).toBe(AUTH.orgId);
      checked++;
    }
    expect(checked).toBe(nonGbp.length);
  });

  // M4 (fix round 4): the balance and the currency are independent reads, so neither may wait for the other.
  it("M4: the balance and the currency are read CONCURRENTLY — the second is asked before the first has answered", async () => {
    let checked = 0;
    for (const slow of ["balance", "currency"] as const) {
      let release: () => void = () => {};
      const gate = new Promise<void>((r) => { release = r; });
      relay.balance.mockReset().mockImplementation(async () => { if (slow === "balance") await gate; return 4; });
      money.preferredCurrency.mockReset().mockImplementation(async () => { if (slow === "currency") await gate; return "usd"; });
      const pending = load();
      await vi.waitFor(() => expect(slow === "balance" ? relay.balance : money.preferredCurrency).toHaveBeenCalledTimes(1));
      // The slow one is still pending: the other must already have been asked.
      expect(slow === "balance" ? money.preferredCurrency : relay.balance, `${slow} held the other back`).toHaveBeenCalledTimes(1);
      release();
      const stream = await pending;
      expect(stream?.streamBalance, slow).toBe(4);
      expect(stream?.currency, slow).toBe("usd");
      checked++;
    }
    expect(checked).toBe(2);
  });

  it("M4: without the relay neither is read — the tab gets 0 and gbp, and the page keeps its query budget", async () => {
    vi.mocked(hasFeature).mockImplementation(async (_org, key) => key !== "streaming.relay");
    money.preferredCurrency.mockReset().mockResolvedValue("usd");
    const stream = await load();
    expect(stream?.relayEntitled, "premise: overlay yes, relay no").toBe(false);
    expect(stream?.streamBalance).toBe(0);
    expect(stream?.currency).toBe("gbp");
    expect(relay.balance).not.toHaveBeenCalled();
    expect(money.preferredCurrency).not.toHaveBeenCalled();
  });
});

// Discount switch Task 3b: the credit tiles show the sale, so the panel is handed the percent the SERVER read - the seam from the setting to
// the Phone tab's tiles and the flag-off credits section. A percent the tiles are never handed would compile, render and show the list
// price on every screen, so the loader's own answer is pinned here, through the real `streamPackSalePercent`.
describe("Task 3b: the panel is handed the Seazn credit pack sale", () => {
  it("the stored percent while the switch is on, and null while it is off - every percent the band holds, off again after on", async () => {
    let checked = 0;
    for (const percent of [5, 30, 50, 90]) {
      sale.active.mockResolvedValue({ ...NO_SALE, stream_credit_packs: { percent, couponId: "co_fake" } });
      expect((await load())?.discountPercent, `percent ${percent}`).toBe(percent);
      checked++;
    }
    sale.active.mockResolvedValue(NO_SALE);
    expect((await load())?.discountPercent, "off again after on").toBeNull();
    checked++;
    expect(checked).toBe(5);
  });

  it("answers for the packs alone: a sale on Pro or the Event Pass is not a pack sale", async () => {
    sale.active.mockResolvedValue({ stream_credit_packs: null, pro: { percent: 30, couponId: "co_a" }, event_pass: { percent: 20, couponId: "co_b" } });
    expect((await load())?.discountPercent).toBeNull();
  });

  it("is read ONCE per render, and only when there are tiles to draw: no relay (no Phone tab, no credits section) reads nothing", async () => {
    sale.active.mockResolvedValue({ ...NO_SALE, stream_credit_packs: { percent: 50, couponId: "co_fake" } });
    expect((await load())?.discountPercent, "premise: the relay is on").toBe(50);
    expect(sale.active).toHaveBeenCalledTimes(1);
    // No relay entitlement: the panel draws no tile, so no read (the page keeps its query budget) and nothing to hand over.
    sale.active.mockClear();
    vi.mocked(hasFeature).mockImplementation(async (_org, key) => key !== "streaming.relay");
    const noRelay = await load();
    expect(noRelay?.relayEntitled, "premise: overlay yes, relay no").toBe(false);
    expect(noRelay?.discountPercent).toBeNull();
    expect(sale.active).not.toHaveBeenCalled();
    // ...and a deployment with no relay at all.
    vi.mocked(hasFeature).mockImplementation(async () => true);
    setRelayDriversForTest(disabledRelayDrivers());
    try {
      const off = await load();
      expect(off?.relayDisabled, "premise: the deployment has no relay").toBe(true);
      expect(off?.discountPercent).toBeNull();
      expect(sale.active).not.toHaveBeenCalled();
    } finally {
      setRelayDriversForTest(null);
    }
  });

  it("a setting that cannot be read is no sale, and the rest of the context still loads (a display read never takes the page down)", async () => {
    sale.active.mockRejectedValue(new Error("settings store unavailable"));
    relay.balance.mockResolvedValue(4);
    const stream = await load();
    expect(stream?.discountPercent).toBeNull();
    expect(stream?.streamBalance, "the credits are still read").toBe(4);
    expect(stream?.currency).toBe("gbp");
  });
});

// RT (lane-close fix, ruled 2026-09-29): the loader mints each listed fixture's signed overlay key for the OBS URL its
// panel copies. Folded through the REAL key module on both ends: what the loader hands the panel must be what the
// route's `verifyOverlayKey` accepts, for THAT fixture only.
describe("RT: the loader hands the panel one signed overlay key per listed fixture — and only with the panel", () => {
  const IDS = ["0b6c3a55-0000-4000-8000-000000000001", "0b6c3a55-0000-4000-8000-000000000002", "0b6c3a55-0000-4000-8000-000000000003"];
  const keysOf = async () => (await load(undefined, { fixtureIds: IDS }))?.overlayKeys;
  beforeEach(() => {
    relay.balance.mockReset().mockResolvedValue(1);
    vi.stubEnv("AUTH_SECRET", "rt-page-unit-secret-0123456789abcdef");
  });
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("every listed fixture gets a key the route verifies for IT and for no other listed fixture", async () => {
    const keys = await keysOf();
    expect(Object.keys(keys ?? {}).sort(), "one key per fixture, none missing").toEqual([...IDS].sort());
    let own = 0;
    let crossed = 0;
    for (const a of IDS) {
      for (const b of IDS) {
        expect(verifyOverlayKey(b, keys![a]), `${a}'s key on ${b}`).toBe(a === b);
        if (a === b) own++; else crossed++;
      }
    }
    expect(own).toBe(IDS.length);
    expect(crossed).toBe(IDS.length * (IDS.length - 1));
  });

  it("no panel (overlay switched off) → no keys and no overlay dictionary on the flight; no signing secret → no keys, and the context still loads", async () => {
    vi.mocked(hasFeature).mockImplementation(async (_org, key) => key !== "streaming.overlay");
    const off = await load(undefined, { fixtureIds: IDS });
    expect(off?.entitled, "premise: switched off").toBe(false);
    expect(off?.overlayKeys, "switched off").toEqual({});
    expect(off?.overlayDict, "switched off: not a byte of the public dictionary").toEqual({});
    expect(getDictionary, "switched off: the public dictionary is not even loaded").not.toHaveBeenCalled();
    vi.mocked(hasFeature).mockImplementation(async () => true);
    vi.stubEnv("AUTH_SECRET", "");
    expect(await keysOf(), "no AUTH_SECRET").toEqual({});
    // The positive pair, the secret back: the keys are back — and the dictionary is sliced to `overlay.*` plus the
    // forfeit copy's keys (W2b T13 re-review N-1: the preview's stage words a credited result from them).
    vi.stubEnv("AUTH_SECRET", "rt-page-unit-secret-0123456789abcdef");
    const on = await load(undefined, { fixtureIds: IDS });
    expect(Object.keys(on?.overlayKeys ?? {})).toHaveLength(IDS.length);
    expect(on?.overlayDict).toEqual({ "overlay.vs": "vs", "forfeit.sentence.walkover": "{loser} w/o" });
  });
});

// Capture QR v2 (carry 2, owner 2026-10-04): `capture-qr-v2` offers the phone-camera option, UI-only. Evaluated on the
// server with `fallback: false` (PostHog unconfigured or down → hidden), against the `organization` group keyed by the
// org; `CAPTURE_QR_V2_ALWAYS=1` forces it on (CI, e2e). Not NODE_ENV. Routes are not gated (routes.test.ts's).
describe("capture-qr-v2: the phone-camera option follows the flag, and CAPTURE_QR_V2_ALWAYS=1 forces it", () => {
  it("flag OFF → hidden; flag ON → shown — and the flag is asked for THIS user, in THIS org's group, falling back to off", async () => {
    let checked = 0;
    for (const on of [false, true]) {
      flags.isServerFeatureEnabled.mockReset().mockResolvedValue(on);
      forgetCaptureFlagCache();   // a fresh evaluation per case, never the last case's cached answer (m-2)
      expect((await load())?.phoneCapture, `flag ${on}`).toBe(on);
      expect(flags.isServerFeatureEnabled.mock.calls).toEqual([["capture-qr-v2", "user-1", { orgId: "org-1", fallback: false }]]);
      checked++;
    }
    expect(checked).toBe(2);
  });

  it("the override: CAPTURE_QR_V2_ALWAYS=1 with the flag OFF → shown (the flag is not even asked); any other value → follows the flag", async () => {
    vi.stubEnv("CAPTURE_QR_V2_ALWAYS", "1");
    expect((await load())?.phoneCapture).toBe(true);
    expect(flags.isServerFeatureEnabled).not.toHaveBeenCalled();
    let checked = 0;
    for (const value of [undefined, "", "0", "true", "yes", " 1"]) {
      vi.stubEnv("CAPTURE_QR_V2_ALWAYS", value);
      for (const on of [false, true]) {
        flags.isServerFeatureEnabled.mockReset().mockResolvedValue(on);
        forgetCaptureFlagCache();
        expect((await load())?.phoneCapture, `override ${JSON.stringify(value)}, flag ${on}`).toBe(on);
        expect(flags.isServerFeatureEnabled).toHaveBeenCalledTimes(1);
        checked++;
      }
    }
    expect(checked).toBe(12);
  });

  it("not NODE_ENV: a development or test build with the flag off and no override is still hidden", async () => {
    let checked = 0;
    for (const env of ["development", "test", "production"]) {
      vi.stubEnv("NODE_ENV", env);
      expect((await load())?.phoneCapture, env).toBe(false);
      checked++;
    }
    expect(checked).toBe(3);
  });

  it("the flag outranks nothing else: off with the relay on still reads the credits (the OBS tab and the stop probe need none, but the loader's other reads are unchanged)", async () => {
    relay.balance.mockResolvedValue(2);
    const got = await load();
    expect(got).toMatchObject({ phoneCapture: false, relayEntitled: true, streamBalance: 2 });
  });

  it("no panel (overlay off) asks no flag — the switched-off org costs one entitlement query, as before", async () => {
    vi.mocked(hasFeature).mockImplementation(async () => false);
    vi.stubEnv("CAPTURE_QR_V2_ALWAYS", undefined);
    expect((await load())?.phoneCapture).toBe(false);
    expect(flags.isServerFeatureEnabled).not.toHaveBeenCalled();
  });

  it("an API-key caller (no user) is asked by its org — the flag is org-targeted", async () => {
    flags.isServerFeatureEnabled.mockResolvedValue(true);
    const keyAuth = { ...AUTH, userId: null, via: "api_key" } as unknown as AuthCtx;
    expect((await load(undefined, { auth: keyAuth }))?.phoneCapture).toBe(true);
    expect(flags.isServerFeatureEnabled.mock.calls[0]).toEqual(["capture-qr-v2", "org-1", { orgId: "org-1", fallback: false }]);
  });
});

// B8 review m-2: the flag is a remote call on every fixture-page render. One answer per org for CAPTURE_FLAG_TTL_MS.
describe("capture-qr-v2: the flag is asked once per org per minute, not once per render", () => {
  it("two loads inside the TTL make ONE call and agree; at the TTL a second call; another org asks for itself", async () => {
    vi.useFakeTimers();
    try {
      flags.isServerFeatureEnabled.mockResolvedValue(true);
      expect((await load())?.phoneCapture).toBe(true);
      // PostHog flips the flag off: renders inside the minute keep the kept answer…
      flags.isServerFeatureEnabled.mockResolvedValue(false);
      vi.advanceTimersByTime(CAPTURE_FLAG_TTL_MS - 1);
      expect((await load())?.phoneCapture, "inside the TTL: the kept answer").toBe(true);
      expect(flags.isServerFeatureEnabled).toHaveBeenCalledTimes(1);
      // …and the first render at the TTL asks again.
      vi.advanceTimersByTime(1);
      expect((await load())?.phoneCapture, "at the TTL: asked again").toBe(false);
      expect(flags.isServerFeatureEnabled).toHaveBeenCalledTimes(2);
      // Keyed by org: another club inside the same minute is asked for itself.
      const other = { ...AUTH, orgId: "org-2" } as unknown as AuthCtx;
      await load(undefined, { auth: other });
      expect(flags.isServerFeatureEnabled).toHaveBeenCalledTimes(3);
      expect(flags.isServerFeatureEnabled.mock.calls[2]![2]).toEqual({ orgId: "org-2", fallback: false });
    } finally {
      vi.useRealTimers();
    }
  });

  // B8 re-review n-3: the flag is asked for a (distinct id, org group) PAIR, so an answer is kept per pair — never one
  // user's answer served to their whole org, nor one org's to the same user in another. Correct today only because the
  // live flag is org-aggregated; this holds it if the flag is ever re-targeted by person.
  it("kept per (org, user): two users in one org, and one user in two orgs, never share an answer inside the TTL", async () => {
    flags.isServerFeatureEnabled.mockImplementation(async (_f, distinctId, opts) => distinctId === "user-1" && opts?.orgId === "org-1");
    const as = (orgId: string, userId: string | null) => ({ ...AUTH, orgId, userId }) as unknown as AuthCtx;
    const PAIRS: [AuthCtx, boolean][] = [
      [as("org-1", "user-1"), true],
      [as("org-1", "user-2"), false],   // another user, the same org
      [as("org-2", "user-1"), false],   // the same user, another org
      [as("org-1", null), false],       // an API-key caller in org-1: asked as the org
    ];
    let checked = 0;
    for (const round of [1, 2]) {
      for (const [auth, want] of PAIRS) {
        expect((await load(undefined, { auth }))?.phoneCapture, `round ${round}: ${auth.orgId}/${auth.userId}`).toBe(want);
        checked++;
      }
      // Round 1 asks once per pair; round 2 (inside the TTL) is served from the cache, each pair its OWN answer.
      expect(flags.isServerFeatureEnabled, `after round ${round}`).toHaveBeenCalledTimes(PAIRS.length);
    }
    expect(flags.isServerFeatureEnabled.mock.calls.map(([, d, o]) => `${o?.orgId}/${d}`).sort()).toEqual(
      ["org-1/user-1", "org-1/user-2", "org-2/user-1", "org-1/org-1"].sort(),
    );
    expect(checked).toBe(2 * PAIRS.length);
  });

  it("concurrent renders before the first answer share ONE call", async () => {
    let release!: (v: boolean) => void;
    flags.isServerFeatureEnabled.mockImplementation(() => new Promise<boolean>((r) => { release = r; }));
    const both = Promise.all([load(), load()]);
    await vi.waitFor(() => expect(flags.isServerFeatureEnabled).toHaveBeenCalledTimes(1));
    release(true);
    expect((await both).map((c) => c?.phoneCapture)).toEqual([true, true]);
    expect(flags.isServerFeatureEnabled).toHaveBeenCalledTimes(1);
  });

  it("the override still answers without the cache or the flag", async () => {
    vi.stubEnv("CAPTURE_QR_V2_ALWAYS", "1");
    expect((await load())?.phoneCapture).toBe(true);
    expect((await load())?.phoneCapture).toBe(true);
    expect(flags.isServerFeatureEnabled).not.toHaveBeenCalled();
  });
});

// W19 (§6.8.5): the ended chip names the window the tick ends a lost phone by. The loader hands the panel that window as
// the server reads it — config.ts's declaration through `tunable`, the expression the tick judges with — so an override
// the tick honours (the e2e's 1 minute) is the number the organiser reads, and one it ignores (prod) is not.
describe("W19: the panel is handed the phone-lost window the tick judges by", () => {
  it("the declared default; a ci/local override; never an override on a named deployment — and whether or not the relay runs", async () => {
    expect(PHONE_LOST_LIVE_MINUTES, "premise: the override below differs from the default").not.toBe(7);
    expect((await load())?.phoneLostMinutes, "no override: the declaration").toBe(PHONE_LOST_LIVE_MINUTES);
    let checked = 0;
    for (const envName of ["ci", "local"]) {
      vi.stubEnv("ENV_NAME", envName);
      vi.stubEnv("PHONE_LOST_LIVE_MINUTES", "7");
      expect((await load())?.phoneLostMinutes, `ENV_NAME=${envName} honours the override`).toBe(7);
      checked++;
    }
    for (const envName of ["stg", "prod"]) {
      vi.stubEnv("ENV_NAME", envName);
      expect((await load())?.phoneLostMinutes, `ENV_NAME=${envName} ignores it`).toBe(PHONE_LOST_LIVE_MINUTES);
      checked++;
    }
    // The relay off (a switched-off org): still the window — a stream left over from before can still end phone_lost.
    vi.stubEnv("ENV_NAME", "ci");
    vi.mocked(hasFeature).mockImplementation(async (_org, key) => key !== "streaming.relay");
    const off = await load();
    expect(off?.relayEntitled, "premise: the relay is off").toBe(false);
    expect(off?.phoneLostMinutes).toBe(7);
    checked++;
    expect(checked).toBe(5);
  });
});

// Task 34: the stream code's paste field and Copy follow the server's STREAM_PASTE_CODE (config.ts `streamPasteCodeShown`), read
// here once per render and handed down; the panel never reads env. Each case names a value the other cases cannot produce.
describe("Task 34: the panel is handed the server's paste-code flag (STREAM_PASTE_CODE)", () => {
  it("explicit false and true are carried as set; unset is shown under vitest (not production) and hidden on a production server with the live driver; with the relay off too", async () => {
    let checked = 0;
    vi.stubEnv("STREAM_PASTE_CODE", undefined);
    expect((await load())?.pasteCodeShown, "unset, NODE_ENV test: shown").toBe(true);
    checked++;
    vi.stubEnv("STREAM_PASTE_CODE", "false");
    expect((await load())?.pasteCodeShown, "explicit false: hidden").toBe(false);
    checked++;
    vi.stubEnv("STREAM_PASTE_CODE", "true");
    expect((await load())?.pasteCodeShown, "explicit true: shown").toBe(true);
    checked++;
    // stg/prod's shape: production, the live driver, the variable unset.
    vi.stubEnv("STREAM_PASTE_CODE", undefined);
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("RELAY_DRIVERS", "live");
    vi.stubEnv("ENV_NAME", "prod");
    try {
      setRelayDriversForTest(null);
      expect((await load())?.pasteCodeShown, "unset on prod: hidden").toBe(false);
      checked++;
    } finally {
      vi.stubEnv("NODE_ENV", "test");
      vi.stubEnv("RELAY_DRIVERS", undefined);
      vi.stubEnv("ENV_NAME", undefined);
      setRelayDriversForTest(null);
    }
    // The relay off (a switched-off org) changes nothing: the flag is the deployment's, not the org's.
    vi.stubEnv("STREAM_PASTE_CODE", "false");
    vi.mocked(hasFeature).mockImplementation(async (_org, key) => key !== "streaming.relay");
    const off = await load();
    expect(off?.relayEntitled, "premise: the relay is off").toBe(false);
    expect(off?.pasteCodeShown).toBe(false);
    checked++;
    expect(checked).toBe(5);
  });
});

// PR-2 T10 (§7.1): the switch's caption and Live's read-only line say "stops about 3 minutes after the result". The figure is
// the auto stop's own delay — config.ts's AUTO_STOP_AFTER_RESULT_SECONDS through `tunable`, the expression the tick judges
// with — in whole minutes, never a `3` typed into the panel. An override the tick honours (the walkthrough's seconds) is the
// figure shown, rounded, and never below 1: "about 0 minutes" is not a sentence.
describe("§7.1: the panel is handed the auto stop's delay the tick judges by, in whole minutes", () => {
  it("the declared default; ci/local overrides rounded (never below 1); never an override on a named deployment; with the relay off too", async () => {
    expect(AUTO_STOP_AFTER_RESULT_SECONDS % 60, "premise: the declaration is a whole number of minutes").toBe(0);
    expect((await load())?.autoStopMinutes, "no override: the declaration in minutes").toBe(AUTO_STOP_AFTER_RESULT_SECONDS / 60);
    // [override seconds, the figure]: whole minutes; a part-minute rounds; seconds under a half-minute still say "about 1".
    const rows: [string, number][] = [["300", 5], ["150", 3], ["20", 1], ["1", 1]];
    let checked = 0;
    for (const envName of ["ci", "local"]) {
      for (const [raw, want] of rows) {
        vi.stubEnv("ENV_NAME", envName);
        vi.stubEnv("AUTO_STOP_AFTER_RESULT_SECONDS", raw);
        expect((await load())?.autoStopMinutes, `ENV_NAME=${envName} AUTO_STOP_AFTER_RESULT_SECONDS=${raw}`).toBe(want);
        checked++;
      }
    }
    for (const envName of ["stg", "prod"]) {
      vi.stubEnv("ENV_NAME", envName);
      vi.stubEnv("AUTO_STOP_AFTER_RESULT_SECONDS", "300");
      expect((await load())?.autoStopMinutes, `ENV_NAME=${envName} ignores it`).toBe(AUTO_STOP_AFTER_RESULT_SECONDS / 60);
      checked++;
    }
    vi.stubEnv("ENV_NAME", "ci");
    vi.stubEnv("AUTO_STOP_AFTER_RESULT_SECONDS", "300");
    vi.mocked(hasFeature).mockImplementation(async (_org, key) => key !== "streaming.relay");
    const off = await load();
    expect(off?.relayEntitled, "premise: the relay is off").toBe(false);
    expect(off?.autoStopMinutes).toBe(5);
    checked++;
    expect(checked).toBe(2 * rows.length + 3);
  });
});

// R2006 (owner ruling 2026-10-19, "Option C"): the panel opens on the fixture's STORED score preferences and offers the
// score only where this deployment can run it. `composedAvailable` is drivers.ts `composedUnavailable()` — R2001's one
// predicate, the same the start's refusal reads — never a second copy; the expected values below are its declared
// inputs (the relay, and RELAY_IMAGE), set here, not read back from the loader.
describe("R2006: the score preferences and whether the score can stream", () => {
  it("composedAvailable: the relay entitled AND running AND a compositor image — each conjunct falsified alone answers false", async () => {
    const cases: [string, () => void, boolean][] = [
      ["relay on, image set", () => { vi.stubEnv("RELAY_IMAGE", "registry.fly.io/seazn-relay:ctx-test"); }, true],
      ["relay on, NO image", () => { vi.stubEnv("RELAY_IMAGE", undefined); }, false],
      ["relay NOT entitled, image set", () => {
        vi.stubEnv("RELAY_IMAGE", "registry.fly.io/seazn-relay:ctx-test");
        vi.mocked(hasFeature).mockImplementation(async (_org, key) => key !== "streaming.relay");
      }, false],
      ["relay entitled but this deployment has none (R5), image set", () => {
        vi.stubEnv("RELAY_IMAGE", "registry.fly.io/seazn-relay:ctx-test");
        setRelayDriversForTest(disabledRelayDrivers());
      }, false],
    ];
    let checked = 0;
    try {
      for (const [label, arrange, want] of cases) {
        vi.mocked(hasFeature).mockReset().mockImplementation(async () => true);
        setRelayDriversForTest(null);
        arrange();
        expect((await load())?.composedAvailable, label).toBe(want);
        checked++;
      }
    } finally {
      setRelayDriversForTest(null);
    }
    console.log(`composed availability cases checked: ${checked}`);
    expect(checked).toBe(cases.length);
  });

  it("the stored preferences are read ONCE for every listed fixture, for THIS org, and handed over keyed by fixture; a fixture with no row is at the defaults", async () => {
    prefs.streamPrefsOf.mockResolvedValue({ "fx-1": { streamMode: "passthrough", revision: 1_792_000_000_000_000 } });
    const got = await load(undefined, { fixtureIds: ["fx-1", "fx-2"] });
    expect(prefs.streamPrefsOf).toHaveBeenCalledTimes(1);
    expect(prefs.streamPrefsOf.mock.calls[0]).toEqual([AUTH.orgId, ["fx-1", "fx-2"]]);
    expect(got?.streamPrefs).toEqual({
      "fx-1": { streamMode: "passthrough", revision: 1_792_000_000_000_000 },
      // No row: the defaults, at no revision — older than any write (PR #989 confirm N1).
      "fx-2": { streamMode: null, revision: null },
    });
  });

  // Per-sport overlay T7 (R26, I5-6): what the Overlay preview card is drawn from. The states are the engine's own folds of THIS match's
  // sport (no read); the sponsors are the org's REAL on-stream cards through the stream's own source, read once, for this org and
  // this competition; the slug is the Sponsors link's. The club's default style and the delay defaults are gone from the context.
  it("the card's inputs: the match's sport in the gallery's three states, the org's on-stream sponsors (read once, THIS org and competition, in the source's order) and the org's slug", async () => {
    const cards = [
      { id: "c-title", sponsorId: "s1", name: "Northfield Motors", logoUrl: null, tier: "title", onStream: true },
      { id: "c-gold", sponsorId: "s2", name: "Kestrel Tyres", logoUrl: null, tier: "gold", onStream: true },
    ];
    sponsors.cardsFor.mockResolvedValue(cards);
    const got = await load(undefined, { sportKey: "cricket" });
    expect(sponsors.cardsFor).toHaveBeenCalledTimes(1);
    expect(sponsors.cardsFor.mock.calls[0]).toEqual([AUTH.orgId, { competitionId: "comp-1" }]);
    expect(got?.overlaySponsors, "the source's order").toEqual(cards);
    expect(got?.orgSlug).toBe("acme");
    expect(Object.keys(got!.overlayStates!).sort()).toEqual(["abandoned", "break", "ended", "live", "warming"]);
    expect(got!.overlayStates!.live.status).toBe("in_play");
    // Cricket's live state carries the closed over the Break chip's over card is built from; a football one has none.
    expect(got!.overlayStates!.live.lastClosedOver, "cricket: an over closed").toBeDefined();
    expect((await load(undefined, { sportKey: "football" }))?.overlayStates?.live.lastClosedOver, "football: none").toBeUndefined();
  });

  it("sweep › every overlay sport yields its five states through the loader; a sport the overlay cannot draw yields the scheduled card in all five and is reported, not thrown", async () => {
    let checked = 0;
    for (const sportKey of OVERLAY_SPORT_KEYS) {
      const states = (await load(undefined, { sportKey }))?.overlayStates;
      expect(states?.live.status, sportKey).toBe("in_play");
      expect(states?.warming.status, sportKey).toBe("scheduled");
      expect(states?.ended.status, sportKey).toBe("decided");
      expect(states?.abandoned.status, sportKey).toBe("abandoned");
      checked++;
    }
    console.log(`sports checked: ${checked}`);
    expect(checked, "anti-vacuity").toBe(OVERLAY_SPORT_KEYS.length);
    expect(checked).toBeGreaterThan(0);
    expect(sentry.captureError, "no real sport is reported").not.toHaveBeenCalled();
    const unknown = (await load(undefined, { sportKey: "zz_not_an_overlay_sport" }))?.overlayStates;
    expect(Object.values(unknown!).map((s) => s.status)).toEqual(["scheduled", "scheduled", "scheduled", "scheduled", "scheduled"]);
    expect(sentry.captureError).toHaveBeenCalledTimes(1);
  });

  it("no panel (overlay switched off) reads no sponsors and draws no states: null and none, the card never mounts", async () => {
    vi.mocked(hasFeature).mockImplementation(async () => false);
    const got = await load();
    expect(sponsors.cardsFor, "no panel, no read").not.toHaveBeenCalled();
    expect(got?.overlayStates).toBeNull();
    expect(got?.overlaySponsors).toEqual([]);
  });

  it("no panel (overlay switched off) reads no preferences — the switched-off org still costs one entitlement query", async () => {
    vi.mocked(hasFeature).mockImplementation(async () => false);
    const got = await load();
    expect(prefs.streamPrefsOf).not.toHaveBeenCalled();
    expect(got).toMatchObject({ entitled: false, composedAvailable: false, streamPrefs: {} });
  });
});

describe("I3 (PR #987 review): the preview's sides are the overlay page's own — per listed fixture, the org's only", () => {
  const SIDES = [{ id: "e1", name: "Lee Chong Wei", short: "WEI" }, { id: "e2", name: "Viktor Axelsen", short: "AXE" }];
  it("each listed fixture's AIRED sides, as the loader answers them; another org's fixture and an unknown one are left out", async () => {
    pageFacts.relayOverlayPageFacts.mockImplementation(async (id) =>
      id === "fx-1" ? { org: { id: "org-1" }, sides: SIDES } : id === "fx-2" ? { org: { id: "org-OTHER" }, sides: SIDES } : null);
    const got = await load(undefined, { fixtureIds: ["fx-1", "fx-2", "fx-3"] });
    expect(pageFacts.relayOverlayPageFacts.mock.calls.map((c) => c[0])).toEqual(["fx-1", "fx-2", "fx-3"]);
    expect(got!.overlaySides).toEqual({ "fx-1": SIDES });
  });

  it("the overlay switched off: no panel, so the loader is never asked", async () => {
    vi.mocked(hasFeature).mockImplementation(async () => false);
    pageFacts.relayOverlayPageFacts.mockResolvedValue({ org: { id: "org-1" }, sides: SIDES });
    const got = await load();
    expect(pageFacts.relayOverlayPageFacts).not.toHaveBeenCalled();
    expect(got!.overlaySides).toEqual({});
  });
});

// T9 review (Minor 4): the Streaming page, its nav item and the connect start used to ask two different questions (the start read
// `relayOffer` fields itself). One function now answers all three; the start needs the REASON (a landing code per refusal), the page
// and nav only the yes/no, so the yes/no is DERIVED from the reason.
describe("streamingPageOffer — the ONE decision behind the Streaming page, its nav item and the connect start", () => {
  const offerCases: [string, () => void, "offered" | "not_entitled" | "not_configured"][] = [
    ["entitled to the panel and the relay, on a deployment that can stream", () => {}, "offered"],
    ["the relay switched off, the panel left on", () => { vi.mocked(hasFeature).mockImplementation(async (_o, key) => key !== "streaming.relay"); }, "not_entitled"],
    ["the panel switched off (the relay alone is not enough)", () => { vi.mocked(hasFeature).mockImplementation(async (_o, key) => key !== "streaming.overlay"); }, "not_entitled"],
    ["both switched off", () => { vi.mocked(hasFeature).mockImplementation(async () => false); }, "not_entitled"],
    ["entitled, on a deployment with no relay", () => { setRelayDriversForTest(disabledRelayDrivers()); }, "not_configured"],
  ];

  it("names WHY it is not offered, and the yes/no every other asker reads is true for exactly the 'offered' reason (five cases, both answers present)", async () => {
    let checked = 0;
    const seen = new Set<string>();
    for (const [why, setUp, expected] of offerCases) {
      try {
        setUp();
        expect(await streamingPageOffer("org-1"), why).toBe(expected);
        expect(await streamingPageOffered("org-1"), `${why}: the yes/no follows the reason`).toBe(expected === "offered");
        seen.add(expected);
        checked++;
      } finally {
        setRelayDriversForTest(null);
        vi.mocked(hasFeature).mockReset().mockImplementation(async () => true);
      }
    }
    expect(checked, "anti-vacuity: every case ran").toBe(offerCases.length);
    expect([...seen].sort(), "all three reasons are reached").toEqual(["not_configured", "not_entitled", "offered"]);
  });

  it("asks for the org (no competition) and reads the entitlement at most twice - the cost the page already paid", async () => {
    await streamingPageOffer("org-9");
    expect(vi.mocked(hasFeature).mock.calls.map((c) => [c[0], c[1], c[2]])).toEqual([
      ["org-9", "streaming.overlay", undefined],
      ["org-9", "streaming.relay", undefined],
    ]);
  });
});
