// Three claims the status page makes about money, each of which must match what the system will really do:
//   1. the cancel dialog says only what is true about a refund (nothing paid / paid the organiser / past the date / no date),
//   2. the pool-deadline line promises an automatic refund only where a CARD payment exists (the sweep refunds nothing else,
//      sweep.ts pass 5), and
//   3. an ended entry whose cash is still with the organiser is told to ask them.
// Expected values come from those rules, never from the dictionary or the function under test. Sport: N/A, registration money is
// sport-agnostic.
import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import uiEn from "@/dictionaries/en/ui.json";
import uiEs from "@/dictionaries/es/ui.json";
import uiFr from "@/dictionaries/fr/ui.json";
import uiNl from "@/dictionaries/nl/ui.json";
import type { Dict, Locale } from "@/lib/i18n-constants";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => {} }) }));
vi.mock("@/components/ui/confirm-provider", () => ({ useConfirm: () => async () => false }));

import { propsOf, walk } from "@/components/__tests__/_hook-harness";
import { EntryCard, type EntryCardProps } from "../entry-card";
import { CancelEntry } from "../cancel-entry";
import { cancelRefundCase, poolDeadlineCase, asksOrganiserForRefund } from "../view-model";

type Entry = EntryCardProps["entry"];

const DEADLINE = "2027-03-15T00:00:00.000Z";

function entry(over: Partial<Entry> = {}): Entry {
  return {
    id: "reg-1",
    division_id: "div-1",
    division_name: "Open",
    display_name: "Sam Solo",
    entrant_kind: "individual",
    status: "confirmed",
    amount_cents: 1000,
    free_agent: true,
    assigned_team_name: null,
    pool_place_by_at: DEADLINE,
    join_code: null,
    allows_new_joiner: false,
    promotion_expires_at: null,
    payment_method: "offline",
    approval: "auto",
    approved: false,
    fee_if_promoted_cents: null,
    waitlist_position: null,
    promotion_skipped_at: null,
    division_youth: false,
    division_player_name_display: null,
    players: [],
    refund_policy: { refundable: false, deadline: "2027-03-01T00:00:00.000Z", amount_cents: 1000, reason: null },
    refunded_cents: 0,
    entry_ref: null,
    paid_by: null,
    ...over,
  };
}

function props(e: Entry, locale: Locale = "en", ui: Dict = uiEn as Dict): EntryCardProps {
  return {
    entry: e,
    cart: { expires_at: null, charges_enabled: true, instructionsHtml: null, currency: "gbp", timezone: "UTC", cart_size: 1 },
    orgSlug: "org",
    competitionSlug: "comp",
    token: "tok",
    locale,
    ui,
  };
}

const render = (e: Entry) => renderToStaticMarkup(<EntryCard {...props(e)} />);
/** The one line under "Waiting for a team" that states what happens at the place-by date, or null. */
const poolLine = (html: string) => html.match(/<p data-testid="reg-status-pool-deadline"[^>]*>([\s\S]*?)<\/p>/)?.[1] ?? null;
const askLine = (html: string) => html.match(/<p data-testid="reg-status-ask-organiser"[^>]*>([\s\S]*?)<\/p>/)?.[1] ?? null;

const policy = (over: Partial<Entry["refund_policy"]> = {}): Entry["refund_policy"] => ({
  refundable: false,
  deadline: "2027-03-01T00:00:00.000Z",
  amount_cents: 1000,
  reason: null,
  ...over,
});

describe("cancelRefundCase: what the cancel dialog may say about a refund", () => {
  const table: [string, Pick<Entry, "paid_by" | "refund_policy">, string][] = [
    // Nothing paid: no refund wording, whatever the deadline says (the three states the bug was seen in).
    ["unpaid, deadline still ahead", { paid_by: null, refund_policy: policy() }, "nothingPaid"],
    ["unpaid, no deadline at all", { paid_by: null, refund_policy: policy({ deadline: null, reason: "no_deadline" }) }, "nothingPaid"],
    // Paid the organiser directly: neither "automatic" nor "the window has passed".
    ["cash, deadline still ahead", { paid_by: "offline", refund_policy: policy() }, "paidOffline"],
    ["cash, no deadline at all", { paid_by: "offline", refund_policy: policy({ deadline: null, reason: "no_deadline" }) }, "paidOffline"],
    // Card.
    ["card, inside the window", { paid_by: "card", refund_policy: policy({ refundable: true }) }, "refundable"],
    ["card, past the deadline", { paid_by: "card", refund_policy: policy() }, "pastDeadline"],
    ["card, no deadline to be past", { paid_by: "card", refund_policy: policy({ deadline: null, reason: "no_deadline" }) }, "noDeadline"],
    ["card, payment lost to a dispute", { paid_by: "card", refund_policy: policy({ reason: "payment_lost" }) }, "paymentLost"],
  ];

  it.each(table)("%s -> %s", (_name, e, expected) => {
    expect(cancelRefundCase(e)).toBe(expected);
  });

  it("the table reaches all six cases (anti-vacuity)", () => {
    expect(new Set(table.map(([, , c]) => c))).toEqual(
      new Set(["nothingPaid", "paidOffline", "refundable", "pastDeadline", "noDeadline", "paymentLost"]),
    );
  });

  it("the card hands the dialog that case, not a bare 'not refundable'", () => {
    let checked = 0;
    for (const [name, e, expected] of table) {
      const tree = walk(EntryCard(props(entry(e))));
      const dialog = tree.find((el) => el.type === CancelEntry);
      expect(dialog, name).toBeDefined();
      expect(propsOf(dialog!).refundCase, name).toBe(expected);
      checked++;
    }
    expect(checked).toBe(table.length);
  });
});

describe("poolDeadlineCase: what the place-by date does to an unplaced solo sign-up", () => {
  type Row = [string, Partial<Entry>, string | null];
  const table: Row[] = [
    ["card paid, confirmed", { status: "confirmed", paid_by: "card", payment_method: "stripe" }, "cardRefund"],
    ["card paid, awaiting approval", { status: "paid", paid_by: "card", payment_method: "stripe" }, "cardRefund"],
    ["cash paid", { status: "confirmed", paid_by: "offline", payment_method: "offline" }, "askOrganiser"],
    ["cash paid on a card division (Mark paid)", { status: "paid", paid_by: "offline", payment_method: "stripe" }, "askOrganiser"],
    ["card division, not paid yet", { status: "pending", paid_by: null, payment_method: "stripe" }, "cardRefundIfPaid"],
    ["offline division, not paid yet", { status: "pending", paid_by: null, payment_method: "offline" }, "withdrawOnly"],
    ["free entry on a card division", { status: "pending", paid_by: null, payment_method: "stripe", amount_cents: 0 }, "withdrawOnly"],
    ["free or waived entry, confirmed", { status: "confirmed", paid_by: null, payment_method: "stripe" }, "withdrawOnly"],
    // The card already says no refund can be made; the deadline line stays silent as before.
    ["card payment lost", { paid_by: "card", refund_policy: policy({ reason: "payment_lost" }) }, null],
    // The sweep only takes entries holding a place (pending/paid/confirmed).
    ["waitlisted: the sweep never touches it", { status: "waitlisted", amount_cents: 0 }, null],
    ["withdrawn", { status: "withdrawn", paid_by: "offline" }, null],
    ["rejected", { status: "rejected" }, null],
    ["expired", { status: "expired" }, null],
  ];

  it.each(table)("%s -> %s", (_name, over, expected) => {
    expect(poolDeadlineCase(entry(over))).toBe(expected);
  });

  it("only a card payment, held or still to be made, is ever promised an automatic refund, on the card itself", () => {
    let checked = 0;
    for (const [name, over, expected] of table) {
      const line = poolLine(render(entry(over)));
      if (expected === null) {
        expect(line, name).toBeNull();
      } else {
        expect(line, name).not.toBeNull();
        const promises = /automatically refunded/.test(line!);
        expect(promises, name).toBe(expected === "cardRefund" || expected === "cardRefundIfPaid");
        // Every other variant says the entry goes.
        if (!promises) expect(line, name).toContain("your entry will be withdrawn");
        expect(/ask them for your money back/.test(line!), name).toBe(expected === "askOrganiser");
        expect(/^If you pay/.test(line!), name).toBe(expected === "cardRefundIfPaid");
      }
      checked++;
    }
    expect(checked).toBe(table.length);
  });
});

describe("an ended entry whose cash the organiser still holds", () => {
  it.each(["withdrawn", "rejected", "expired"] as const)("%s and paid in cash: the card says to ask the organiser", (status) => {
    const e = entry({ status, paid_by: "offline" });
    expect(asksOrganiserForRefund(e)).toBe(true);
    expect(askLine(render(e))).toContain("You paid the organiser directly");
  });

  it.each([
    ["card paid", { status: "withdrawn", paid_by: "card" }],
    ["nothing paid", { status: "withdrawn", paid_by: null }],
    ["still live", { status: "confirmed", paid_by: "offline" }],
  ] as const)("%s: no such line", (_name, over) => {
    const e = entry(over);
    expect(asksOrganiserForRefund(e)).toBe(false);
    expect(askLine(render(e))).toBeNull();
  });
});

describe("the no-deadline note under the Cancel link", () => {
  const noDeadline = policy({ deadline: null, reason: "no_deadline" });
  const NOTE = "The organiser handles refunds";

  it("shows for money that was paid, card or cash", () => {
    expect(render(entry({ paid_by: "card", refund_policy: noDeadline }))).toContain(NOTE);
    expect(render(entry({ paid_by: "offline", refund_policy: noDeadline }))).toContain(NOTE);
  });

  it("does not show when nothing was paid: there is no refund to handle", () => {
    const html = render(entry({ paid_by: null, refund_policy: noDeadline }));
    expect(html, "premise: the Cancel control rendered").toContain("Cancel this entry");
    expect(html).not.toContain(NOTE);
  });
});

describe("the new lines are translated, not left as keys", () => {
  it.each([
    ["es", uiEs],
    ["fr", uiFr],
    ["nl", uiNl],
  ] as const)("%s", (locale, ui) => {
    let checked = 0;
    const variants: Partial<Entry>[] = [
      { paid_by: "offline" },
      { status: "pending", payment_method: "stripe" },
      { status: "pending", payment_method: "offline" },
      { status: "withdrawn", paid_by: "offline" },
    ];
    for (const over of variants) {
      const html = renderToStaticMarkup(<EntryCard {...props(entry(over), locale, ui as Dict)} />);
      const line = poolLine(html) ?? askLine(html);
      expect(line, JSON.stringify(over)).toBeTruthy();
      expect(line).not.toContain("register.status.");
      expect(line).not.toMatch(/your entry will be withdrawn|You paid the organiser|If you pay/);
      checked++;
    }
    expect(checked).toBe(4);
  });
});
