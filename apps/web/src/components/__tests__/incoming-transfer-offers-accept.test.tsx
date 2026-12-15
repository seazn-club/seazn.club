// Naive walk N15: after the recipient confirmed their card and took the bill over, the page still said "Paid by <the old payer>" with no word
// of success until a reload. The accept finishes server-side at once; what was missing was the page re-reading it and the card saying so.
//
// The island is driven for real (state, effect, the two reads), with the Stripe card form replaced by its one seam: `onDone`, which the real
// form calls once `/api/billing/group/transfer/accept` answered ok (the form itself needs Stripe.js, which this node env does not have).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderIsland, textOf, walk } from "./_hook-harness";
import { getDictionary, t } from "@/lib/i18n";

// The router is a seam: `useRouter()` throws outside the app router, and `nav.refresh` is what the page re-read goes through.
const nav = vi.hoisted(() => ({ refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: nav.refresh }) }));

function TransferOfferAcceptStub(): null {
  return null;
}
vi.mock("@/components/transfer-offer-accept", () => ({ TransferOfferAccept: TransferOfferAcceptStub }));

const { IncomingTransferOffers } = await import("../incoming-transfer-offers");

const en = await getDictionary("en", "ui");

const OFFER = {
  setup_intent_id: "seti_1",
  client_secret: "seti_1_secret",
  direction: "made_to_me" as const,
  summary: null,
};

/** The offers list the mount read sees, then the (now empty) one the re-read after the accept sees. With `rereadNeverReturns`, the re-read is
 *  still in flight (a slow or dropped connection), so `incoming` keeps the accepted offer in it for as long as the test looks. */
function stubOffers(rereadNeverReturns = false): void {
  let reads = 0;
  vi.stubGlobal(
    "fetch",
    vi.fn(() => {
      reads += 1;
      if (reads > 1 && rereadNeverReturns) return new Promise(() => undefined);
      return Promise.resolve({ ok: true, json: () => Promise.resolve({ ok: true, data: reads === 1 ? [OFFER] : [] }) });
    }),
  );
}

beforeEach(() => nav.refresh.mockClear());
afterEach(() => vi.unstubAllGlobals());

describe("taking a bill over", () => {
  it("re-reads the page and says so once the card is confirmed and the accept went through", async () => {
    stubOffers();
    const island = renderIsland(IncomingTransferOffers, {});
    await vi.waitFor(() => expect(island.text()).toContain(t(en, "billing.group.transfer.incomingTitle")));

    // Open the card form: the offer's own button.
    const take = island
      .tree()
      .find((el) => el.type === "button" && textOf(el).includes(t(en, "billing.group.transfer.incomingAccept")));
    expect(take, "the offer carries its Take over button").toBeDefined();
    (take!.props as { onClick: () => void }).onClick();

    const form = walk(island.tree()).find((el) => el.type === TransferOfferAcceptStub);
    expect(form, "the card form is open").toBeDefined();
    expect(nav.refresh, "nothing re-read before the card is confirmed").not.toHaveBeenCalled();

    // The real form calls this when the accept route answered ok.
    (form!.props as { onDone: () => void }).onDone();

    // The server tree (the "Paid by" line, the payer panel) is re-read ...
    await vi.waitFor(() => expect(nav.refresh).toHaveBeenCalledTimes(1));
    // ... and the card that held the offer is replaced by the success line, not left empty.
    const done = t(en, "billing.group.transfer.acceptedDone");
    await vi.waitFor(() => expect(island.text()).toContain(done));
    expect(island.text()).not.toContain(t(en, "billing.group.transfer.incomingAccept"));
  });

  // Review minor 1: the success line hung on the re-read coming back empty, so the accepted offer's Take over button showed again until the
  // re-read returned, and for good if it failed. The accept has happened server-side either way; the card says so off the accept alone.
  it("says so from the accept alone: the accepted offer's Take over button never comes back, even while the re-read has not returned", async () => {
    stubOffers(true);
    const island = renderIsland(IncomingTransferOffers, {});
    await vi.waitFor(() => expect(island.text()).toContain(t(en, "billing.group.transfer.incomingTitle")));
    const take = island
      .tree()
      .find((el) => el.type === "button" && textOf(el).includes(t(en, "billing.group.transfer.incomingAccept")));
    (take!.props as { onClick: () => void }).onClick();
    const form = walk(island.tree()).find((el) => el.type === TransferOfferAcceptStub);
    (form!.props as { onDone: () => void }).onDone();

    const done = t(en, "billing.group.transfer.acceptedDone");
    await vi.waitFor(() => expect(island.text()).toContain(done));
    // The re-read is still in flight, so `incoming` still holds the offer. Look again: still the success line, still no Take over.
    await vi.waitFor(() => expect(nav.refresh).toHaveBeenCalledTimes(1));
    await Promise.resolve();
    expect(island.text()).toContain(done);
    expect(island.text()).not.toContain(t(en, "billing.group.transfer.incomingAccept"));
  });
});
