// The attach dialog tells the truth about the money, in every case.
//
// What an attach costs, and WHEN it is paid, is decided by the server:
//  - a bill with no live subscription (Community, or a closed ride-out) bills
//    nothing, so `syncGroupQuantity` never reaches Stripe;
//  - a trial bills nothing until it converts (`raising` is `&& !trialing`);
//  - an organisation on a PAID extra place is billed by the rider the payer
//    already pays for, so the plan item does not move (`billablePlanQuantity`);
//  - otherwise the raise is billed by the bill's cadence (`raiseParams`):
//    charged to the card at the click on a yearly bill, added to the next
//    invoice on a monthly one — and `previewAttachCharge` says which.
//
// The dialog used to say "your bill goes up by … added to your next invoice"
// on every one of those, including a bill that bills nothing and a yearly bill
// that charges at once. Pinned here at both ends of the seam: WHICH body
// (`attachConfirmBody`, pure, a table over every case) and the SENTENCE a payer
// reads (the real island, its fetches, the English catalog, the dialog body as
// the confirm receives it).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Fragment, createElement, isValidElement, type ReactNode } from "react";
import { renderIsland, textOf } from "./_hook-harness";
import {
  attachConfirmBody,
  attachNeedsPreview,
  type AttachPreviewRead,
  type ViewGroup,
} from "@/lib/billing-group-view";
import type { ConfirmOptions } from "@/components/ui/confirm-provider";
import { getDictionary, t } from "@/lib/i18n";
import { CARD_DECLINED } from "@/lib/subscription-items";

const dialog = vi.hoisted(() => ({ answer: false, opened: [] as unknown[] }));
vi.mock("@/components/ui/confirm-provider", () => ({
  useConfirm: () => async (opts: unknown) => {
    dialog.opened.push(opts);
    return dialog.answer;
  },
}));

// The panel refreshes the PAGE after every action (the summary card's "N of M" and the places-left line are server-rendered from the same
// listing), so the router is a seam: `useRouter()` throws outside the app router, and `nav.refresh` is what the tests below read.
const nav = vi.hoisted(() => ({ refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: nav.refresh }) }));

const { BillingGroupPanel } = await import("../billing-group-panel");

const en = await getDictionary("en", "ui");
const ME = "user-me";
const JOINER = "Lakeside Tennis";

const target = (over: Partial<ViewGroup> = {}): ViewGroup => ({
  id: "grp-1",
  plan_key: "pro",
  status: "active",
  quantity_paid: 2,
  max_orgs: 5,
  has_live_subscription: true,
  accepts_orgs: true,
  ride_out_available: true,
  next_attach_on_paid_place: false,
  orgs: [
    { id: "o1", name: "Riverside FC", slug: "riverside", status: "active", owner_user_id: ME, owner_name: "Me", owners: [{ id: ME, name: "Me" }] },
    { id: "o2", name: "Northside FC", slug: "northside", status: "active", owner_user_id: ME, owner_name: "Me", owners: [{ id: ME, name: "Me" }] },
  ],
  ...over,
});
/** The joiner's own Community bill: a candidate, since it pays for nothing. */
const joinerGroup: ViewGroup = {
  id: "grp-2",
  plan_key: "community",
  status: "active",
  quantity_paid: 0,
  max_orgs: 1,
  has_live_subscription: false,
  accepts_orgs: true,
  ride_out_available: false,
  next_attach_on_paid_place: false,
  orgs: [{ id: "o9", name: JOINER, slug: "lakeside", status: "active", owner_user_id: ME, owner_name: "Me", owners: [{ id: ME, name: "Me" }] }],
};

type Reply = { status?: number; body: unknown };
type Posted = { url: string; body: Record<string, unknown> };

/** The panel's mount reads, the preview, and the attach — each answer chosen
 *  per test. Every POST is recorded. */
function stubFetch(g: ViewGroup, replies: { preview?: Reply | "throw"; attach?: Reply } = {}): Posted[] {
  const posted: Posted[] = [];
  const reply = (r: Reply) =>
    Promise.resolve({ ok: (r.status ?? 200) < 400, json: () => Promise.resolve(r.body) });
  vi.stubGlobal(
    "fetch",
    vi.fn((url: string, init?: { method?: string; body?: string }) => {
      if (init?.method === "POST") {
        posted.push({ url, body: JSON.parse(init.body ?? "{}") as Record<string, unknown> });
        if (url.includes("/attach/preview")) {
          if (replies.preview === "throw") return Promise.reject(new Error("offline"));
          return reply(replies.preview ?? { body: { ok: true, data: { preview: null } } });
        }
        if (url.includes("/attach")) return reply(replies.attach ?? { body: { ok: true, data: {} } });
        return reply({ body: { ok: true, data: {} } });
      }
      return url.includes("/transfer")
        ? reply({ body: { ok: true, data: [] } })
        : reply({ body: { ok: true, data: [g, joinerGroup] } });
    }),
  );
  return posted;
}

/** Every string the dialog body renders, child components included. */
function bodyText(node: ReactNode): string {
  const out: string[] = [];
  const visit = (n: ReactNode): void => {
    if (n === null || n === undefined || typeof n === "boolean") return;
    if (typeof n === "string" || typeof n === "number") {
      out.push(String(n));
      return;
    }
    if (Array.isArray(n)) {
      for (const child of n) visit(child as ReactNode);
      return;
    }
    if (!isValidElement(n)) return;
    if (typeof n.type === "function") {
      const island = renderIsland(n.type as (p: unknown) => ReactNode, n.props, (rendered) => [
        createElement(Fragment, null, rendered),
      ]);
      visit(island.tree()[0]);
      return;
    }
    visit((n.props as { children?: ReactNode }).children);
  };
  visit(node);
  return out.join(" ");
}

/** Mount the panel on `g`, press the joiner's move button, and hand back the
 *  dialog's body text, the island, and every POST. */
async function moveJoiner(g: ViewGroup, replies?: Parameters<typeof stubFetch>[1]) {
  const posted = stubFetch(g, replies);
  const island = renderIsland(BillingGroupPanel, {
    subscriptionId: "grp-1",
    currentUserId: ME,
    communityFeeBps: 500,
  });
  await vi.waitFor(() => expect(island.text()).toContain("Who's on this bill"));
  const move = island.tree().find((el) => el.type === "button" && textOf(el).includes(JOINER));
  expect(move, "the joiner's move button").toBeDefined();
  (move!.props as { onClick: () => void }).onClick();
  await vi.waitFor(() => expect(dialog.opened).toHaveLength(1));
  const opts = dialog.opened[0] as ConfirmOptions;
  return { text: bodyText(opts.body), island, posted };
}

const sentence = (key: Parameters<typeof t>[1], vars: Record<string, string> = {}) =>
  t(en, key, { org: JOINER, ...vars });
/** The charge wording a bill that bills nothing must never show. */
const CHARGE_WORDS = /goes up by|invoice|charged|card/i;

beforeEach(() => {
  dialog.answer = false;
  dialog.opened = [];
  nav.refresh.mockClear();
});
afterEach(() => vi.unstubAllGlobals());

describe("attachConfirmBody: which body each case gets", () => {
  const ok = (preview: { amount_minor: number; currency: string; timing: "now" | "next_invoice" } | null): AttachPreviewRead => ({ ok: true, preview });
  const yearly = { amount_minor: 6399, currency: "gbp", timing: "now" as const };
  const monthly = { amount_minor: 699, currency: "gbp", timing: "next_invoice" as const };
  const base = { hasLive: true, trialing: false, onPaidPlace: false, freeSlots: 0 };
  // Expected keys from the server's rules in the header, one per case.
  const rows: { name: string; args: Parameters<typeof attachConfirmBody>[0]; key: string; amount: boolean }[] = [
    { name: "no live subscription: no charge wording", args: { ...base, hasLive: false, preview: null }, key: "billing.group.attach.confirmNoBill", amount: false },
    { name: "a trial", args: { ...base, trialing: true, preview: null }, key: "billing.group.attach.confirmTrial", amount: false },
    { name: "onto an unused PAID extra place", args: { ...base, onPaidPlace: true, preview: null }, key: "billing.group.attach.confirmPaidPlace", amount: false },
    { name: "yearly: charged now", args: { ...base, preview: ok(yearly) }, key: "billing.group.attach.confirmChargeAmountNow", amount: true },
    { name: "monthly: next invoice", args: { ...base, preview: ok(monthly) }, key: "billing.group.attach.confirmChargeAmount", amount: true },
    { name: "the server says free (a freed paid slot)", args: { ...base, preview: ok(null) }, key: "billing.group.attach.confirmFree", amount: false },
    { name: "the preview failed, no freed slot: the rate, timing by cadence", args: { ...base, preview: { ok: false } }, key: "billing.group.attach.confirmCharge", amount: false },
    { name: "the preview failed, a freed slot", args: { ...base, freeSlots: 1, preview: { ok: false } }, key: "billing.group.attach.confirmFree", amount: false },
    // A trial or a free bill outranks a stale preview: the server bills nothing there.
    { name: "a trial with a preview figure still reads the trial", args: { ...base, trialing: true, preview: ok(yearly) }, key: "billing.group.attach.confirmTrial", amount: false },
    { name: "a paid place with a preview figure still reads no extra charge", args: { ...base, onPaidPlace: true, preview: ok(monthly) }, key: "billing.group.attach.confirmPaidPlace", amount: false },
  ];
  let checked = 0;
  it.each(rows)("$name", (r) => {
    const body = attachConfirmBody(r.args);
    expect(body.key).toBe(r.key);
    expect(body.amount !== null).toBe(r.amount);
    checked++;
  });
  it("checked every row, and every body the dialog can show is reached", () => {
    expect(checked).toBe(rows.length);
    expect(new Set(rows.map((r) => r.key)).size).toBe(7);
  });
  it("asks the server for a price only where one can be charged", () => {
    expect(attachNeedsPreview({ hasLive: true, trialing: false, onPaidPlace: false })).toBe(true);
    expect(attachNeedsPreview({ hasLive: false, trialing: false, onPaidPlace: false })).toBe(false);
    expect(attachNeedsPreview({ hasLive: true, trialing: true, onPaidPlace: false })).toBe(false);
    expect(attachNeedsPreview({ hasLive: true, trialing: false, onPaidPlace: true })).toBe(false);
  });
});

describe("the dialog a payer reads", () => {
  it("a bill that bills nothing says no charge at all", async () => {
    const { text, posted } = await moveJoiner(target({ plan_key: "community", has_live_subscription: false, quantity_paid: 0 }));
    expect(text).toContain(sentence("billing.group.attach.confirmNoBill"));
    // Positive pair first (the body IS the sentence above), then the negative.
    expect(text).not.toMatch(CHARGE_WORDS);
    expect(posted.some((p) => p.url.includes("/attach/preview"))).toBe(false);
  });

  it("onto an unused paid extra place: no extra charge, and no price asked for", async () => {
    const { text, posted } = await moveJoiner(target({ next_attach_on_paid_place: true }), {
      // A figure the server would never send here; it must not be shown.
      preview: { body: { ok: true, data: { preview: { amount_minor: 699, currency: "gbp", timing: "next_invoice" } } } },
    });
    expect(text).toContain(sentence("billing.group.attach.confirmPaidPlace"));
    expect(text).toMatch(/no extra charge/);
    expect(text).not.toMatch(/goes up by|charged to your card/i);
    expect(posted.some((p) => p.url.includes("/attach/preview"))).toBe(false);
  });

  it("the remove dialog's promise and the attach dialog agree: both say no extra charge", () => {
    const remove = t(en, "billing.group.detach.confirmBodyRiderInUse", { org: "X", fee: "5" });
    const attach = t(en, "billing.group.attach.confirmPaidPlace", { org: "X" });
    expect(remove).toMatch(/at no extra charge/);
    expect(attach).toMatch(/at no extra charge/);
  });

  it("yearly: the figure is charged to the card now", async () => {
    const { text } = await moveJoiner(target(), {
      preview: { body: { ok: true, data: { preview: { amount_minor: 6399, currency: "gbp", timing: "now" } } } },
    });
    expect(text).toContain(sentence("billing.group.attach.confirmChargeAmountNow", { amount: "£63.99" }));
    expect(text).not.toMatch(/next invoice/);
  });

  it("monthly: the figure is added to the next invoice", async () => {
    const { text } = await moveJoiner(target(), {
      preview: { body: { ok: true, data: { preview: { amount_minor: 699, currency: "gbp", timing: "next_invoice" } } } },
    });
    expect(text).toContain(sentence("billing.group.attach.confirmChargeAmount", { amount: "£6.99" }));
    expect(text).not.toMatch(/charged to your card now/);
  });

  it("a trial: rides the trial, nothing charged", async () => {
    const { text, posted } = await moveJoiner(target({ status: "trialing" }));
    expect(text).toContain(sentence("billing.group.attach.confirmTrial"));
    expect(posted.some((p) => p.url.includes("/attach/preview"))).toBe(false);
  });

  it("the server says free: the freed-slot body", async () => {
    const { text, posted } = await moveJoiner(target());
    expect(posted.some((p) => p.url.includes("/attach/preview"))).toBe(true);
    expect(text).toContain(sentence("billing.group.attach.confirmFree"));
  });

  it("a failed preview (an error response, then a network throw) falls back to the rate, naming both timings", async () => {
    let checked = 0;
    for (const preview of [{ status: 502, body: { ok: false, error: "x" } }, "throw"] as const) {
      dialog.opened = [];
      const { text } = await moveJoiner(target(), { preview });
      expect(text).toContain(sentence("billing.group.attach.confirmCharge"));
      expect(text).toMatch(/charged to your card now on a yearly plan/);
      expect(text).toMatch(/added to your next invoice on a monthly one/);
      checked++;
    }
    expect(checked).toBe(2);
  });

  it("a declined card reads the translated decline sentence, not the server's English", async () => {
    dialog.answer = true;
    const { island, posted } = await moveJoiner(target(), {
      preview: { body: { ok: true, data: { preview: { amount_minor: 6399, currency: "gbp", timing: "now" } } } },
      attach: { status: 409, body: { ok: false, error: "SERVER ENGLISH", code: CARD_DECLINED } },
    });
    await vi.waitFor(() => expect(posted.some((p) => p.url.endsWith("/attach"))).toBe(true));
    await vi.waitFor(() => expect(island.text()).toContain(t(en, "billing.cardDeclined")));
    expect(island.text()).not.toContain("SERVER ENGLISH");
  });

  it("after an attach the page is refreshed, so the summary card and the places-left line (server-rendered) follow the panel; a declined dialog changes nothing", async () => {
    // Without the refresh the panel read "3 organisations" above a line that still said "3 places left".
    dialog.answer = false;
    const declined = await moveJoiner(target());
    await Promise.resolve();
    expect(declined.posted.some((p) => p.url.endsWith("/attach")), "declined: nothing is sent").toBe(false);
    expect(nav.refresh, "declined: nothing changed, so nothing is refreshed").not.toHaveBeenCalled();

    dialog.answer = true;
    dialog.opened = [];
    const moved = await moveJoiner(target());
    await vi.waitFor(() => expect(moved.posted.some((p) => p.url.endsWith("/attach"))).toBe(true));
    await vi.waitFor(() => expect(nav.refresh).toHaveBeenCalledTimes(1));
  });

  it("the attach sends the moment the stated figure was priced at; with no figure, none", async () => {
    dialog.answer = true;
    const pinned = 1_790_000_321;
    const priced = await moveJoiner(target(), {
      preview: {
        body: { ok: true, data: { preview: { amount_minor: 6399, currency: "gbp", timing: "now", proration_date: pinned } } },
      },
    });
    await vi.waitFor(() => expect(priced.posted.some((p) => p.url.endsWith("/attach"))).toBe(true));
    expect(priced.posted.find((p) => p.url.endsWith("/attach"))!.body).toMatchObject({
      org_id: "o9",
      subscription_id: "grp-1",
      proration_date: pinned,
    });

    // The positive pair: a failed preview states no figure, so no moment is sent
    // and the server prices at the click.
    dialog.opened = [];
    const unpriced = await moveJoiner(target(), { preview: { status: 502, body: { ok: false, error: "x" } } });
    await vi.waitFor(() => expect(unpriced.posted.some((p) => p.url.endsWith("/attach"))).toBe(true));
    expect(unpriced.posted.find((p) => p.url.endsWith("/attach"))!.body).not.toHaveProperty("proration_date");
  });

  it("a charged-not-added, billed-not-added or expired-price refusal reads its translated sentence, never the server's English", async () => {
    const rows = [
      { code: "charged_not_added", key: "billing.group.attach.chargedNotAdded" },
      { code: "billed_not_added", key: "billing.group.attach.billedNotAdded" },
      { code: "preview_expired", key: "billing.group.attach.previewExpired" },
    ] as const;
    let checked = 0;
    for (const r of rows) {
      dialog.answer = true;
      dialog.opened = [];
      const { island, posted } = await moveJoiner(target(), {
        preview: { body: { ok: true, data: { preview: { amount_minor: 6399, currency: "gbp", timing: "now" } } } },
        attach: { status: r.code === "preview_expired" ? 409 : 502, body: { ok: false, error: "SERVER ENGLISH", code: r.code } },
      });
      await vi.waitFor(() => expect(posted.some((p) => p.url.endsWith("/attach"))).toBe(true));
      await vi.waitFor(() => expect(island.text(), r.code).toContain(t(en, r.key)));
      expect(island.text()).not.toContain("SERVER ENGLISH");
      checked++;
    }
    expect(checked).toBe(3);
    expect(t(en, "billing.group.attach.chargedNotAdded")).toBe(
      "Your card was charged, but the organisation was not added. Add it again: there is no further charge.",
    );
  });

  it("a refusal with no code the panel knows reads the panel's own localised sentence, never the server's English (F6)", async () => {
    dialog.answer = true;
    // The server's sentence goes to the console, which is where this test also reads it from.
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    try {
      const { island } = await moveJoiner(target(), {
        attach: { status: 409, body: { ok: false, error: "This billing group has an unpaid invoice." } },
      });
      await vi.waitFor(() => expect(island.text()).toContain(t(en, "billing.group.error")));
      expect(island.text()).not.toContain("This billing group has an unpaid invoice.");
      expect(JSON.stringify(warn.mock.calls)).toContain("This billing group has an unpaid invoice.");
    } finally {
      warn.mockRestore();
    }
  });
});
