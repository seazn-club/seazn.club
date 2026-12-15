// The old Add-ons address (`/settings/add-ons`, a 308) lands on `/settings/billing#billing-group`. The section's root (`#billing-group`) is an
// EMPTY zero-height box at load, because the panel inside it is a client island that draws nothing until its first read lands; the browser's
// one fragment scroll at document load therefore aims at a point the page then moves away from (the content above and below it settles as the
// panel fills in), and CI's mobile-320 run left a Community owner at the TOP of the page. The same race the division page met with its
// Suspense skeleton (`ScrollToHash`, CI run 49410381723). The panel now scrolls its own root into view once, after its first read has landed.
//
// No DOM here (`environment: "node"`): `window` and `document` are stubbed over the hook harness, which runs the panel's effects.
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ReactElement } from "react";
import { renderIsland, textOf } from "./_hook-harness";
import type { ViewGroup } from "@/lib/billing-group-view";

vi.mock("@/components/ui/confirm-provider", () => ({ useConfirm: () => async () => true }));
const nav = vi.hoisted(() => ({ refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: nav.refresh }) }));

const { BillingGroupPanel } = await import("../billing-group-panel");

const ME = "user-me";
const org = (id: string, name: string) => ({ id, name, slug: id, status: "active", owner_user_id: ME, owner_name: "Me", owners: [{ id: ME, name: "Me" }] });

/** A Pro bill with two organisations: the panel draws, and each organisation has a Remove button (a way to cause a second read). */
const proGroup: ViewGroup = {
  id: "grp-1",
  plan_key: "pro",
  status: "active",
  quantity_paid: 5,
  max_orgs: 5,
  has_live_subscription: true,
  accepts_orgs: true,
  ride_out_available: true,
  next_attach_on_paid_place: false,
  orgs: [org("o1", "Riverside FC"), org("o2", "Northside FC")],
};

/** A solo Community bill with nothing to add: `groupView` hides the panel, so it draws nothing at all. */
const soloGroup: ViewGroup = {
  id: "grp-1",
  plan_key: "community",
  status: "active",
  quantity_paid: 1,
  max_orgs: 1,
  has_live_subscription: false,
  accepts_orgs: false,
  ride_out_available: false,
  next_attach_on_paid_place: false,
  orgs: [org("o1", "Riverside FC")],
};

/** The panel's two mount reads (and any POST), answered at once; `reads()` counts the listings fetched so far. */
function stubNetwork(group: ViewGroup) {
  const json = (body: unknown) => Promise.resolve({ ok: true, json: () => Promise.resolve(body) });
  let listings = 0;
  vi.stubGlobal(
    "fetch",
    vi.fn((url: string, init?: { method?: string }) => {
      if (init?.method === "POST") return json({ ok: true, data: {} });
      if (url.includes("/transfer")) return json({ ok: true, data: [] });
      listings += 1;
      return json({ ok: true, data: [group] });
    }),
  );
  return { reads: () => listings };
}

/** `window.location.hash` and a document whose `#billing-group` records every `scrollIntoView`. Returns the recorded calls. */
function stubPage(hash: string): unknown[] {
  const scrolled: unknown[] = [];
  vi.stubGlobal("window", { location: { hash } });
  vi.stubGlobal("document", {
    getElementById: (id: string) => (id === "billing-group" ? { scrollIntoView: (opts?: unknown) => scrolled.push(opts ?? "default") } : null),
  });
  return scrolled;
}

const mount = () => renderIsland(BillingGroupPanel, { subscriptionId: "grp-1", currentUserId: ME, communityFeeBps: 500 });

afterEach(() => vi.unstubAllGlobals());

describe("the panel brings #billing-group into view once its first read has landed", () => {
  it("scrolls the section to the top of the view after the panel has drawn, and not before", async () => {
    const net = stubNetwork(proGroup);
    const scrolled = stubPage("#billing-group");
    const island = mount();
    // In flight the root is still the empty box the browser aimed at: nothing to scroll to yet.
    expect(island.text(), "premise: nothing is drawn while the first read is in flight").toBe("");
    expect(scrolled, "no scroll before the panel has drawn").toEqual([]);

    await vi.waitFor(() => expect(island.text()).toContain("Who's on this bill"));
    expect(net.reads(), "the first read was a listing").toBe(1);
    expect(scrolled, "one scroll, to the top of the section").toEqual([{ block: "start" }]);
  });

  it("scrolls once even when the panel draws nothing for this viewer (the root still exists)", async () => {
    stubNetwork(soloGroup);
    const scrolled = stubPage("#billing-group");
    const island = mount();
    await vi.waitFor(() => expect(scrolled).toHaveLength(1));
    expect(island.text(), "premise: this viewer's panel is hidden, so it draws nothing").toBe("");
    expect(scrolled).toEqual([{ block: "start" }]);
  });

  it("does not scroll again when an action re-reads the listing (the payer is not yanked back)", async () => {
    const net = stubNetwork(proGroup);
    const scrolled = stubPage("#billing-group");
    const island = mount();
    await vi.waitFor(() => expect(island.text()).toContain("Who's on this bill"));
    expect(scrolled).toHaveLength(1);

    const remove = island.tree().find((el: ReactElement) => el.type === "button" && textOf(el).includes("Remove"));
    expect(remove, "premise: the panel offers Remove on an organisation").toBeDefined();
    (remove!.props as { onClick: () => void }).onClick();
    await vi.waitFor(() => expect(net.reads(), "the action re-read the listing").toBe(2));
    // Let the state set after the re-read commit and its effects run.
    await new Promise((r) => setTimeout(r, 0));
    expect(scrolled, "still the one scroll from the first read").toHaveLength(1);
  });

  it("moves nothing when the address names no section, or another one", async () => {
    for (const hash of ["", "#", "#upgrade"]) {
      stubNetwork(proGroup);
      const scrolled = stubPage(hash);
      const island = mount();
      await vi.waitFor(() => expect(island.text()).toContain("Who's on this bill"));
      expect(scrolled, `no scroll for "${hash}"`).toEqual([]);
      vi.unstubAllGlobals();
    }
  });
});
