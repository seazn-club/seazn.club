// The FULL-bill sentence, read off the rendered panel (v17 gap #293, review
// round 1).
//
// `lib/__tests__/billing-group-view.test.ts` pins which KEY `groupView` picks,
// and a source scan pins that the panel passes it through. Neither reads the
// sentence a payer actually sees. So this drives the real island: state,
// effect, fetch, English catalog, output tree.
//
// What that adds over the two pins: the interpolated `{max}` (a key that
// renders "covers {max} organisations" passes both of them), and the fact that
// the sentence appears at all in the branch the payer reaches — the panel could
// choose the right key and render it inside a branch nobody hits.
import { afterEach, describe, expect, it, vi } from "vitest";
import { renderIsland } from "./_hook-harness";
import type { ViewGroup } from "@/lib/billing-group-view";

// `useConfirm` THROWS outside its provider by design ("useConfirm needs
// <ConfirmProvider> in the tree"), and the harness's useContext returns the
// context default — which is that null. Replacing just this one export is the
// seam; everything else in the panel runs for real. (`useMsg` needs no such
// help: it falls back to the English catalog outside a DictProvider, which is
// the production path and the reason the sentences below are the shipped ones.)
vi.mock("@/components/ui/confirm-provider", () => ({
  useConfirm: () => vi.fn(async () => false),
}));

const { BillingGroupPanel } = await import("../billing-group-panel");

const ME = "user-me";

const group = (over: Partial<ViewGroup> = {}): ViewGroup => ({
  id: "grp-1",
  plan_key: "pro",
  status: "active",
  quantity_paid: 2,
  max_orgs: 2,
  has_live_subscription: true,
  accepts_orgs: true,
  ride_out_available: true,
  next_attach_on_paid_place: false,
  orgs: [
    {
      id: "o1",
      name: "Riverside FC",
      slug: "riverside",
      status: "active",
      owner_user_id: ME,
      owner_name: "Me",
    },
    {
      id: "o2",
      name: "Northside FC",
      slug: "northside",
      status: "active",
      owner_user_id: ME,
      owner_name: "Me",
    },
  ],
  ...over,
});

/** Both endpoints the panel fetches on mount, in whatever order it asks. */
function stubFetch(groups: ViewGroup[]) {
  const json = (body: unknown) => Promise.resolve({ json: () => Promise.resolve(body) });
  vi.stubGlobal(
    "fetch",
    vi.fn((url: string) =>
      url.includes("/transfer")
        ? json({ ok: true, data: [] })
        : json({ ok: true, data: groups }),
    ),
  );
}

/** Render and wait for the mount effect's fetch to land — the panel returns
 *  `null` until then, so an assertion taken synchronously would be vacuous. */
async function panelText(groups: ViewGroup[]): Promise<string> {
  stubFetch(groups);
  const island = renderIsland(BillingGroupPanel, {
    subscriptionId: "grp-1",
    currentUserId: ME,
    communityFeeBps: 500,
  });
  await vi.waitFor(() => expect(island.text()).toContain("On this bill"));
  return island.text();
}

afterEach(() => vi.unstubAllGlobals());

describe("the sentence a payer reads when the bill is full", () => {
  it("sends a Pro payer to the Contact link below, with the cap interpolated", async () => {
    const text = await panelText([group({ plan_key: "pro" })]);
    expect(text).toContain("This plan covers 2 organisations, and they are all in use.");
    // Extra organisation places are arranged by our team: the sentence names who adds them and points at the Contact link the billing page
    // draws directly under the list (it lives on Plan & Billing itself, so it names no other page), and sells nothing.
    expect(text).toContain("Our team can add extra organisations to this bill: use Contact us below");
    expect(text).not.toMatch(/\bbuy\b/i);
    // The cadence claim is the only money claim either sentence makes. It names
    // the plan's own cycle, because the extra place bills monthly on a monthly
    // bill and yearly on a yearly one.
    expect(text).toContain("charged on the same billing cycle as your plan");
    expect(text).not.toContain("billed monthly");
    // Not the old remedy, which for this payer is a wrong turn: changing plan
    // when what they need is a $9 rider.
    expect(text).not.toContain("Upgrade to cover more");
  });

  it("still tells a Community payer to upgrade", async () => {
    // The discriminator. Without it, a panel that rendered the add-on sentence
    // unconditionally would pass the test above — and Community would be sold a
    // rider it cannot buy.
    const text = await panelText([
      group({ plan_key: "community", max_orgs: 1, has_live_subscription: false }),
    ]);
    expect(text).toContain("This plan covers 1 organisations, and they are all in use.");
    expect(text).toContain("Upgrade to cover more");
    expect(text).not.toContain("Contact us below");
  });

  it("says neither sentence while the bill still has room", async () => {
    // The third state, and the reason `atCap` and `atCapKey` stay separate: the
    // key is always computed, so a panel that rendered it unconditionally would
    // tell a payer with a spare slot that they had none.
    const text = await panelText([group({ max_orgs: 5 })]);
    expect(text).not.toContain("they are all in use");
    // ...and it offers the real control instead of an explanation.
    expect(text).toContain("Add an organisation");
  });
});

// A ride-out or comped bill (a paid plan with no Stripe
// subscription) takes no new organisation; the server 409s every attach into
// it. The panel must offer none, and must not tell a Pro ride-out holding one
// organisation that "this plan covers 1 organisations ... Upgrade".
describe("a bill closed to attach", () => {
  // The ride-out as GET /api/billing/groups reports it: one org, max_orgs = its
  // own count, accepts_orgs false. A second group of the payer's holds an org
  // that WOULD be offered as a move onto an open bill.
  const rideOut = group({
    has_live_subscription: false,
    accepts_orgs: false,
    max_orgs: 1,
    quantity_paid: 1,
    orgs: [group().orgs[0]],
  });
  const loose = group({
    id: "grp-2",
    plan_key: "community",
    has_live_subscription: false,
    max_orgs: 1,
    quantity_paid: 1,
    orgs: [{ ...group().orgs[1], id: "o-loose", name: "Loose Club" }],
  });

  it("offers no move and says why in the bill's own terms", async () => {
    const stubbed = [rideOut, loose];
    stubFetch(stubbed);
    const island = renderIsland(BillingGroupPanel, { subscriptionId: "grp-1", currentUserId: ME, communityFeeBps: 500 });
    await vi.waitFor(() => expect(island.text()).toContain("On this bill"));
    const text = island.text();
    expect(text).toContain("This bill has no card subscription, so it can't take another organisation.");
    expect(text).not.toContain("Upgrade to cover more");
    // No attach control for the loose org: no button carries its name.
    const buttons = island
      .tree()
      .filter((el) => el.type === "button")
      .map((el) => JSON.stringify((el.props as { children?: unknown }).children ?? ""));
    expect(buttons.length).toBeGreaterThan(0); // the panel's own controls rendered
    expect(buttons.some((b) => b.includes("Loose Club"))).toBe(false);
  });

  it("the same pair with the bill OPEN offers the loose org as a move", async () => {
    // The positive discriminator: identical fixture, flag flipped, room on the
    // bill — so the absence above is the flag's doing.
    stubFetch([{ ...rideOut, accepts_orgs: true, has_live_subscription: true, max_orgs: 5 }, loose]);
    const island = renderIsland(BillingGroupPanel, { subscriptionId: "grp-1", currentUserId: ME, communityFeeBps: 500 });
    await vi.waitFor(() => expect(island.text()).toContain("On this bill"));
    const buttons = island
      .tree()
      .filter((el) => el.type === "button")
      .map((el) => JSON.stringify((el.props as { children?: unknown }).children ?? ""));
    expect(buttons.some((b) => b.includes("Loose Club"))).toBe(true);
  });

  // The staff trial grant (admin-plan.ts, the non-live arm of the trial
  // extension): Pro, TRIALING, no Stripe. Closed like the ride-out, so the trial
  // line's promise — "adding an organisation is free until it ends" — is false
  // on it: the server 409s every attach. Two orgs, the shape the e2e
  // "a trialing group still shows its organisations" seeds.
  const TRIAL_FREE = "adding an organisation is free";
  const trialGrant = group({
    status: "trialing",
    has_live_subscription: false,
    accepts_orgs: false,
    max_orgs: 2,
  });

  it("a CLOSED trial grant does not promise a free organisation", async () => {
    const text = await panelText([trialGrant]);
    // Premise: the panel did render the closed bill's own sentence, so the
    // absence below is not an empty render.
    expect(text).toContain("This bill has no card subscription, so it can't take another organisation.");
    expect(text).not.toContain(TRIAL_FREE);
  });

  it("the same trial OPEN still says adding an organisation is free", async () => {
    // The positive discriminator: identical fixture, only the flag flipped.
    const text = await panelText([{ ...trialGrant, accepts_orgs: true, has_live_subscription: true }]);
    expect(text).toContain(TRIAL_FREE);
  });
});
