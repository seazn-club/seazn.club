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
import { renderIsland, textOf } from "./_hook-harness";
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

// The panel refreshes the PAGE after every action (the summary card's "N of M" and the places-left line are server-rendered from the same
// listing), so the router is a seam: `useRouter()` throws outside the app router, and `nav.refresh` is what the tests below read.
const nav = vi.hoisted(() => ({ refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: nav.refresh }) }));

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
      owners: [{ id: ME, name: "Me" }],
    },
    {
      id: "o2",
      name: "Northside FC",
      slug: "northside",
      status: "active",
      owner_user_id: ME,
      owner_name: "Me",
      owners: [{ id: ME, name: "Me" }],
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
async function panelText(groups: ViewGroup[], extra: { planKey?: string } = {}): Promise<string> {
  stubFetch(groups);
  const island = renderIsland(BillingGroupPanel, {
    subscriptionId: "grp-1",
    currentUserId: ME,
    communityFeeBps: 500,
    ...extra,
  });
  await vi.waitFor(() => expect(island.text()).toContain("Who's on this bill"));
  return island.text();
}

afterEach(() => vi.unstubAllGlobals());

/** The island's rendered elements, for the tests below that read classes and props rather than words. */
async function panelTree(groups: ViewGroup[], extra: { planKey?: string } = {}) {
  stubFetch(groups);
  const island = renderIsland(BillingGroupPanel, { subscriptionId: "grp-1", currentUserId: ME, communityFeeBps: 500, ...extra });
  await vi.waitFor(() => expect(island.text()).toContain("Who's on this bill"));
  return island;
}
const classes = (el: { props: unknown }) => String((el.props as { className?: string }).className ?? "").split(/\s+/);

describe("what a payer reads at the head of the panel, on each row and in its tips", () => {
  it("states the organisations on the bill and the room, in plain words, and prints no seat figure", async () => {
    // Seats lag the organisations here (1 paid, 3 on the bill): the old line read "On this bill: 3 · Seats paid for: 1 · Room for 5".
    const three = ["o1", "o2", "o3"].map((id, i) => ({ ...group().orgs[0]!, id, name: `Club ${i + 1}` }));
    const text = await panelText([group({ quantity_paid: 1, max_orgs: 5, orgs: three })]);
    // The line sits under the "Who's on this bill" heading, so it does not repeat "on this bill".
    expect(text).toMatch(/3 organisations\s+·\s+room for 5/);
    expect(text).not.toMatch(/seat/i);
    // The noun follows the count, and a bill that takes no organisation quotes no room (its listed cap is only the count it holds).
    expect(await panelText([group({ max_orgs: 5, orgs: three.slice(0, 1) })])).toMatch(/1 organisation\s+·\s+room for 5/);
    const closed = await panelText([group({ accepts_orgs: false, has_live_subscription: false, max_orgs: 2 })]);
    expect(closed).toContain("2 organisations");
    expect(closed).not.toContain("room for");
  });

  it("gives a long organisation name the whole row while the list is narrow, with the action under it, and keeps min-w-0 on the chain", async () => {
    // 43 characters: the realistic worst case. Beside the button a phone left "Full ..." of it.
    const NAME = "Northside Featherstonehaugh Athletic Junior";
    expect(NAME.length).toBe(43);
    const island = await panelTree([group({ orgs: [{ ...group().orgs[0]!, name: NAME }, group().orgs[1]!] })]);
    const li = island.tree().find((el) => el.type === "li" && textOf(el).includes(NAME));
    expect(li, "the long name's row").toBeDefined();
    expect(classes(li!), "stacked while the list is under 24rem, one line from there").toEqual(expect.arrayContaining(["flex-col", "@sm:flex-row", "min-w-0"]));
    const list = island.tree().find((el) => el.type === "ul" && textOf(el).includes(NAME));
    expect(list, "the list the rows sit in").toBeDefined();
    expect(classes(list!), "the list is the container the rows' @sm: classes read").toContain("@container");
    const name = island.tree().find((el) => el.type === "span" && classes(el).includes("break-words"));
    expect(name, "the name's own span").toBeDefined();
    expect(textOf(name!), "carries the whole name, not a cut one").toBe(NAME);
    expect(classes(name!), "wraps while narrow, truncates from 24rem, and can shrink").toEqual(expect.arrayContaining(["min-w-0", "break-words", "@sm:truncate"]));
    expect(classes(name!), "never truncates on a phone").not.toContain("truncate");
    const remove = island.tree().find((el) => el.type === "button" && textOf(el).includes("Remove from this bill"));
    expect(classes(remove!), "a phone-sized tap target").toContain("max-md:min-h-11");
  });

  it("keeps the tip about going past the limit beside the heading where Contact us is offered, and not on Community", async () => {
    const tipIds = async (g: ViewGroup) =>
      (await panelTree([g])).tree().filter((el) => typeof el.type === "function" && (el.props as { id?: string }).id?.startsWith("billing.")).map((el) => (el.props as { id: string }).id);
    const pro = await tipIds(group({ plan_key: "pro", max_orgs: 5 }));
    expect(pro).toContain("billing.groups");
    expect(pro).toContain("billing.addons.extra-org");
    const community = await tipIds(group({ plan_key: "community", max_orgs: 1, has_live_subscription: false, orgs: group().orgs.slice(0, 1) }));
    expect(community, "the premise: the heading's own tip rendered").toContain("billing.groups");
    expect(community).not.toContain("billing.addons.extra-org");
  });
});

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
    // One organisation reads in the singular ("covers 1 organisations" is what this said before).
    expect(text).toContain("This plan covers 1 organisation, and it is in use.");
    expect(text).not.toContain("1 organisations");
    expect(text).toContain("Upgrade to cover more");
    expect(text).not.toContain("Contact us below");
  });

  it("reads the singular on a Pro bill of one too, with the add-on remedy", async () => {
    // Two organisations on a cap of one: the panel has the bill to draw (a solo bill with nothing to add hides itself), and no room left.
    const text = await panelText([group({ plan_key: "pro", max_orgs: 1 })]);
    expect(text).toContain("This plan covers 1 organisation, and it is in use.");
    expect(text).toContain("Our team can add extra organisations to this bill: use Contact us below");
    expect(text).not.toContain("1 organisations");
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

// Adding is paused (the listing's `cap_reduced`: dunning past its grace and the like): the resolver admits fewer organisations than the bill
// bought, so `max_orgs` is a degraded figure. The section leads with the notice, and quotes no room and no "this plan covers N" sentence from
// that figure (the page draws no places-left line either).
describe("a bill whose adding is paused", () => {
  const three = ["o1", "o2", "o3"].map((id, i) => ({ ...group().orgs[0]!, id, name: `Club ${i + 1}` }));
  const paused = (over: Partial<ViewGroup> = {}) => group({ plan_key: "pro", max_orgs: 1, quantity_paid: 3, orgs: three, cap_reduced: true, ...over });

  it("leads with the notice, before the head line, and states no room and no cap sentence", async () => {
    const text = await panelText([paused()]);
    const notice = text.indexOf("Adding organisations is paused right now");
    const head = text.search(/3 organisations/);
    expect(notice, "the notice is drawn").toBeGreaterThan(-1);
    expect(head, "the head line is drawn").toBeGreaterThan(-1);
    expect(notice, "the notice leads the head line").toBeLessThan(head);
    expect(text, "no room quoted from the degraded cap").not.toContain("room for");
    expect(text).not.toContain("This plan covers");
    expect(text).not.toContain("they are all in use");
    expect(text).not.toContain("Contact us below");
    expect(text).not.toContain("1 organisations");
    expect(text, "the count is still the plain fact").toMatch(/3 organisations/);
  });

  it("is the same bill, healthy, that quotes the room and the sentence", async () => {
    // The positive pair: the same three-organisation bill without the flag reads its room (so the absence above is the flag's doing).
    const text = await panelText([paused({ cap_reduced: false, max_orgs: 3 })]);
    expect(text).toMatch(/3 organisations\s+·\s+room for 3/);
    expect(text).toContain("This plan covers 3 organisations, and they are all in use.");
    expect(text).not.toContain("Adding organisations is paused right now");
  });

  it("hangs no empty 'Add an organisation' heading over the notice", async () => {
    expect(await panelText([paused()]), "paused and full: the heading goes with its content").not.toContain("Add an organisation");
    // The positive pair: the same full bill, healthy, keeps its heading (and the sentence under it).
    expect(await panelText([paused({ cap_reduced: false, max_orgs: 3 })])).toMatch(/Add an organisation/i);
  });

  it("keeps the head line's testid for the e2e specs", async () => {
    const island = await panelTree([paused()]);
    const head = island.tree().find((el) => (el.props as { "data-testid"?: string })["data-testid"] === "billing-group-head");
    expect(head, "the head line carries billing-group-head").toBeDefined();
    expect(textOf(head!)).toBe("3 organisations");
  });
});

// The tip beside the heading and the Contact line the page draws under the list are both decided from the page's plan key, not the listing's.
describe("the tip beside the heading follows the page's plan key", () => {
  const tipIds = async (g: ViewGroup, planKey?: string) =>
    (await panelTree([g], { planKey })).tree().filter((el) => typeof el.type === "function" && (el.props as { id?: string }).id?.startsWith("billing.")).map((el) => (el.props as { id: string }).id);
  const one = group({ max_orgs: 1, orgs: group().orgs.slice(0, 1) });

  it("a single organisation asks for more only on a paid plan, by the page's key", async () => {
    expect(await tipIds({ ...one, plan_key: "community" }, "pro"), "page says Pro").toContain("billing.addons.extra-org");
    expect(await tipIds({ ...one, plan_key: "pro" }, "community"), "page says Community").not.toContain("billing.addons.extra-org");
  });

  it("no tip while adding is paused: the Contact line it explains is not drawn", async () => {
    expect(await tipIds({ ...one, max_orgs: 5, plan_key: "pro" }, "pro"), "the premise: the same bill, healthy, shows it").toContain("billing.addons.extra-org");
    expect(await tipIds({ ...one, max_orgs: 5, plan_key: "pro", cap_reduced: true }, "pro")).not.toContain("billing.addons.extra-org");
  });
});

// A ride-out or comped bill (a paid plan with no Stripe
// subscription) takes no new organisation; the server 409s every attach into
// it. The panel must offer none, and must not tell a Pro ride-out holding one
// organisation that "this plan covers 1 organisation ... Upgrade".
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
    await vi.waitFor(() => expect(island.text()).toContain("Who's on this bill"));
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
    await vi.waitFor(() => expect(island.text()).toContain("Who's on this bill"));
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
