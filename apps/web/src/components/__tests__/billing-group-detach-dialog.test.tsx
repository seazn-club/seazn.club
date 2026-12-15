// The remove-organisation dialog tells the truth on a past_due bill.
//
// The server decides what a detach hands out, and it hands out NOTHING from a
// bill that is not paying: `detachOrgFromGroup` (server/usecases/
// billing-groups.ts) computes `paying = status === "active" || "trialing"`, and
// a `ride_out` from any other status lands the organisation on Community now.
// The dialog used to offer "Keep its plan until the period ends" on every live
// bill, past_due included — a promise the server then broke. So the dialog's
// three shapes are pinned here at both ends of the seam:
//
//  - WHICH shape a bill gets (`detachDialogKind`, pure), swept over every live
//    status so a status added to LIVE_SUBSCRIPTION_STATUSES later has to be
//    decided rather than falling into "choice" by default;
//  - the SENTENCE a payer reads in it (the real island, its state, its effect,
//    the English catalog, the dialog body as the confirm receives it);
//  - the MODE it submits (R7: the client half — the smoke suite
//    billingGroupsAttach pins the server half, a past_due ride_out → Community).
//
// The server also refuses a ride-out while
// organisations stand on PAID extra-organisation places, and publishes the
// answer as `ride_out_available` on GET /api/billing/groups. The dialog reads
// that flag; the fixtures below carry the value the server sends (false for a
// past_due bill — pinned by the route's own test).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Fragment, createElement, isValidElement, type ReactElement, type ReactNode } from "react";
import { renderIsland, textOf, walk } from "./_hook-harness";
import type { ViewGroup } from "@/lib/billing-group-view";
import type { ConfirmOptions } from "@/components/ui/confirm-provider";
import { getDictionary, plural, t } from "@/lib/i18n";
import { LIVE_SUBSCRIPTION_STATUSES } from "@/lib/subscription-status";

// The confirm dialog is the seam: the panel hands it a title and a body, and
// waits for the payer's answer. Every call is recorded, and the answer is set
// per test. `onOpen` lets a test act INSIDE the open dialog (pick a radio)
// before it resolves, which is the order a browser runs them in.
const dialog = vi.hoisted(() => ({
  answer: false,
  opened: [] as unknown[],
  onOpen: null as null | ((opts: unknown) => void),
}));
vi.mock("@/components/ui/confirm-provider", () => ({
  useConfirm: () => async (opts: unknown) => {
    dialog.opened.push(opts);
    dialog.onOpen?.(opts);
    return dialog.answer;
  },
}));

// The viewer's language, as <DictProvider> hands it down (this island harness has no provider tree). English unless a test sets
// `lang.locale`; one message function per locale so the panel's hook dependencies stay stable.
const lang = vi.hoisted(() => ({ locale: "en" as "en" | "es" | "fr" | "nl" }));
vi.mock("@/components/i18n/dict-provider", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/components/i18n/dict-provider")>();
  const { readFileSync } = await import("node:fs");
  const { resolve } = await import("node:path");
  const { t: tr, plural: pl } = await import("@/lib/i18n-runtime");
  const cache: Record<string, (key: string, vars?: Record<string, string | number>) => string> = {};
  const pluralCache: Record<string, (key: string, count: number, vars?: Record<string, string | number>) => string> = {};
  const dictOf = (locale: string) =>
    JSON.parse(readFileSync(resolve(import.meta.dirname, "../../dictionaries", locale, "ui.json"), "utf8")) as Record<string, string>;
  const msgFor = (locale: string) => {
    if (!cache[locale]) {
      const dict = dictOf(locale);
      cache[locale] = (key, vars) => tr(dict, key, vars);
    }
    return cache[locale]!;
  };
  // The head line ("2 organisations · room for 5") picks its noun by count, per locale.
  const pluralFor = (locale: string) => {
    if (!pluralCache[locale]) {
      const dict = dictOf(locale);
      pluralCache[locale] = (key, count, vars) => pl(dict, key, count, locale as "en", vars);
    }
    return pluralCache[locale]!;
  };
  return {
    ...actual,
    useMsg: () => msgFor(lang.locale),
    useMsgPlural: () => pluralFor(lang.locale),
    useLocaleOrDefault: () => lang.locale,
  };
});

// The panel refreshes the PAGE after every action (the summary card's "N of M" and the places-left line are server-rendered from the same
// listing), so the router is a seam: `useRouter()` throws outside the app router, and `nav.refresh` is what the test below reads.
const nav = vi.hoisted(() => ({ refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: nav.refresh }) }));

const { BillingGroupPanel, detachDialogKind } = await import("../billing-group-panel");

const en = await getDictionary("en", "ui");
const ME = "user-me";

// Deliberately OFF the plan ladder: no `registration.fee_bps` row holds 750, so a
// panel that typed the live Community rate (500 today) instead of reading its prop
// cannot pass. The prop is BASIS POINTS and the dialog prints the percent: 750 reads
// "7.5%", never "750%" and never "7%". The live value itself is read from
// plan_entitlements by the host page (planFeeBps, DB-tested in
// server/usecases/__tests__/plan-fee-bps.test.ts) and by the e2e.
const FEE_BPS = 750;
/** 750 bps / 100, worked by hand: the number the dictionary's own "%" follows. */
const FEE = "7.5";

const group = (over: Partial<ViewGroup> = {}): ViewGroup => ({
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

type Posted = { url: string; body: Record<string, unknown> };

/** The panel's two mount reads, plus every POST it makes (recorded). */
function stubFetch(groups: ViewGroup[]): Posted[] {
  const posted: Posted[] = [];
  const json = (body: unknown) => Promise.resolve({ ok: true, json: () => Promise.resolve(body) });
  vi.stubGlobal(
    "fetch",
    vi.fn((url: string, init?: { method?: string; body?: string }) => {
      if (init?.method === "POST") {
        posted.push({ url, body: JSON.parse(init.body ?? "{}") as Record<string, unknown> });
        return json({ ok: true, data: {} });
      }
      return url.includes("/transfer") ? json({ ok: true, data: [] }) : json({ ok: true, data: groups });
    }),
  );
  return posted;
}

/**
 * Every string the dialog body renders, child components included. The body
 * holds components (`DetachModeChoice`, which keeps its selection in state, and
 * `EffectsList`), and their sentences live in PROPS, so a children-only walk
 * would read the radio labels as absent whatever the panel did. Each one is
 * rendered through the hook harness and its OUTPUT walked.
 */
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

/** Every element in the body, child components rendered — for the radios. */
function bodyElements(node: ReactNode): ReactElement[] {
  const out: ReactElement[] = [];
  const visit = (n: ReactNode): void => {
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
    out.push(n);
    visit((n.props as { children?: ReactNode }).children);
  };
  visit(node);
  return out;
}

/** Mount the panel on `g`, press Remove on Northside FC, and hand back the
 *  dialog the panel opened plus everything it POSTed. */
async function removeNorthside(g: ViewGroup, feeBps: number | null = FEE_BPS): Promise<{ opts: ConfirmOptions; posted: Posted[] }> {
  const posted = stubFetch([g]);
  const island = renderIsland(BillingGroupPanel, {
    subscriptionId: "grp-1",
    currentUserId: ME,
    communityFeeBps: feeBps,
  });
  // The panel is read in the locale under test (English unless a test sets `lang.locale`): its counts line and its Remove buttons
  // are that locale's own words.
  const ui = lang.locale === "en" ? en : await getDictionary(lang.locale, "ui");
  const counts = plural(ui, "billing.summary.orgs", g.orgs.length, lang.locale);
  await vi.waitFor(() => expect(island.text()).toContain(counts));
  const removes = island
    .tree()
    .filter((el) => el.type === "button" && textOf(el).includes(t(ui, "billing.group.remove")));
  // One per organisation on the bill, in list order.
  expect(removes).toHaveLength(2);
  (removes[1]!.props as { onClick: () => void }).onClick();
  await vi.waitFor(() => expect(dialog.opened).toHaveLength(1));
  if (dialog.answer) await vi.waitFor(() => expect(posted.some((p) => p.url.includes("/detach"))).toBe(true));
  return { opts: dialog.opened[0] as ConfirmOptions, posted };
}

const ORG = "Northside FC";
const pastDueSentence = () =>
  t(en, "billing.group.detach.confirmBodyPastDue", { org: ORG, fee: FEE });
const rideOutLabel = () => t(en, "billing.group.detach.mode.rideOut.label", { org: ORG });
const releaseLabel = () => t(en, "billing.group.detach.mode.release.label", { org: ORG });
const immediateSentence = () => t(en, "billing.group.detach.confirmBodyImmediate", { org: ORG });
const riderSentence = () =>
  t(en, "billing.group.detach.confirmBodyRiderInUse", { org: ORG, fee: FEE });

beforeEach(() => {
  lang.locale = "en";
  dialog.answer = false;
  dialog.opened = [];
  dialog.onOpen = null;
  nav.refresh.mockClear();
});
afterEach(() => vi.unstubAllGlobals());

describe("detachDialogKind: which dialog each bill gets", () => {
  // Expected values from the SERVER's rule (detachOrgFromGroup's `paying`), not
  // from this function: only active and trialing hand on a paid-through period.
  const LIVE: Record<string, "choice" | "pastDue"> = {
    active: "choice",
    trialing: "choice",
    past_due: "pastDue",
    // A never-paid first invoice: not paying either, so a ride_out from it is
    // Community now too, and it does have an unpaid invoice.
    incomplete: "pastDue",
  };

  // The flag the server publishes for a bill with no paid extra-organisation
  // place in use: rideOutAvailable is `paying` there.
  const serverFlag = (status: string) => status === "active" || status === "trialing";

  it("the brief's four cases", () => {
    expect(detachDialogKind("past_due", true, false)).toBe("pastDue");
    expect(detachDialogKind("active", true, true)).toBe("choice");
    expect(detachDialogKind("trialing", true, true)).toBe("choice");
    expect(detachDialogKind("active", false, true)).toBe("immediate");
  });

  it("every live status is decided, and only a paying one offers the choice", () => {
    let checked = 0;
    for (const status of LIVE_SUBSCRIPTION_STATUSES) {
      expect(LIVE, `live status "${status}" has no decided dialog`).toHaveProperty(status);
      expect(detachDialogKind(status, true, serverFlag(status)), status).toBe(LIVE[status]);
      checked++;
    }
    // Anti-vacuity: the sweep read the real list, and the table holds nothing
    // the list does not (a stale row would pass silently otherwise).
    expect(checked).toBe(LIVE_SUBSCRIPTION_STATUSES.length);
    expect(checked).toBeGreaterThanOrEqual(4);
    expect(Object.keys(LIVE).sort()).toEqual([...LIVE_SUBSCRIPTION_STATUSES].sort());
  });

  it("no live subscription is the immediate dialog, whatever the status reads", () => {
    for (const status of ["active", "trialing", "past_due", "canceled", null]) {
      expect(detachDialogKind(status, false, true), String(status)).toBe("immediate");
      expect(detachDialogKind(status, false, false), String(status)).toBe("immediate");
    }
  });

  it("the server's flag decides the choice: a paying bill it refuses gets Community now", () => {
    // Paid extra-organisation places in use: the bill is paying, the
    // server refuses the ride-out, and the dialog follows the flag, not the
    // status. Swept over the paying statuses.
    let checked = 0;
    for (const status of LIVE_SUBSCRIPTION_STATUSES.filter(serverFlag)) {
      expect(detachDialogKind(status, true, false), status).toBe("riderInUse");
      expect(detachDialogKind(status, true, true), status).toBe("choice");
      checked++;
    }
    expect(checked).toBe(2);
  });
});

describe("the dialog a payer reads", () => {
  it("past_due: Community now, with Community's fee — and no ride-out on offer", async () => {
    const { opts } = await removeNorthside(group({ status: "past_due", ride_out_available: false }));
    const text = bodyText(opts.body);
    expect(text).toContain(pastDueSentence());
    // The fee is the prop's, interpolated — not a typed rate.
    expect(text).toContain(`${FEE}%`);
    expect(text).not.toContain(rideOutLabel());
    // Nothing to choose: neither option, and no radio at all.
    expect(text).not.toContain(releaseLabel());
    expect(bodyElements(opts.body).filter((el) => el.type === "input")).toHaveLength(0);
    // Not the non-live body either: a past_due bill IS charging, so "nothing is
    // being charged … nothing to refund" would be the next false sentence.
    expect(text).not.toContain(immediateSentence());
  });

  it("paid extra-organisation places in use: Community now, why, the fee — and no ride-out", async () => {
    const { opts } = await removeNorthside(group({ status: "active", ride_out_available: false }));
    const text = bodyText(opts.body);
    expect(text).toContain(riderSentence());
    expect(text).toContain(`${FEE}%`);
    expect(text).not.toContain(rideOutLabel());
    expect(text).not.toContain(releaseLabel());
    expect(bodyElements(opts.body).filter((el) => el.type === "input")).toHaveLength(0);
    // Not the past-due sentence: this bill has no unpaid invoice.
    expect(text).not.toContain(pastDueSentence());
  });

  it("active (the positive pair): the same panel DOES offer the ride-out", async () => {
    const { opts } = await removeNorthside(group({ status: "active" }));
    const text = bodyText(opts.body);
    expect(text).toContain(rideOutLabel());
    expect(text).toContain(releaseLabel());
    expect(bodyElements(opts.body).filter((el) => el.type === "input")).toHaveLength(2);
    expect(text).not.toContain(pastDueSentence());
  });

  it("trialing is paying too: the ride-out stays on offer", async () => {
    const { opts } = await removeNorthside(group({ status: "trialing" }));
    expect(bodyText(opts.body)).toContain(rideOutLabel());
  });

  it("no live subscription: the immediate body, unchanged", async () => {
    const { opts } = await removeNorthside(group({ status: "active", has_live_subscription: false }));
    const text = bodyText(opts.body);
    expect(text).toContain(immediateSentence());
    expect(text).not.toContain(rideOutLabel());
    expect(text).not.toContain(pastDueSentence());
  });
});

// Naive walk N5: removing an organisation DURING A TRIAL said "the period you have already paid for" and "the paid seat", when nothing has been
// paid. A trialing bill's ride-out ends with the trial (the server comps to the period end, which a trial's is), so the dialog says the trial and
// its end date, in every language, and the paid-period wording stays for a bill that is actually paying.
describe("the dialog on a trial: nothing has been paid (naive walk N5)", () => {
  const TRIAL_END = "2026-12-29T12:00:00.000Z";

  it("trialing: the ride-out names the trial and its end date, the release says the trial carries on, and neither says anything is paid", async () => {
    const { opts } = await removeNorthside(group({ status: "trialing", trial_end: TRIAL_END }));
    const text = bodyText(opts.body);
    // 29 December 2026, worked by hand as the English short date the billing page prints (billing-date.ts).
    expect(text).toContain("Dec 29, 2026");
    expect(text).toContain(t(en, "billing.group.detach.mode.rideOut.bodyTrial", { org: ORG, date: "Dec 29, 2026" }));
    expect(text).toContain(t(en, "billing.group.detach.mode.release.bodyTrial", { org: ORG }));
    // The paid-period sentences are gone, and so is every word of them that claims a payment.
    expect(text).not.toContain(t(en, "billing.group.detach.mode.rideOut.body", { org: ORG }));
    expect(text).not.toContain(t(en, "billing.group.detach.mode.release.body", { org: ORG }));
    expect(text).not.toMatch(/already paid|paid seat|paid for|you have paid/);
    // The choice itself is unchanged: both labels, two radios.
    expect(text).toContain(rideOutLabel());
    expect(text).toContain(releaseLabel());
    expect(bodyElements(opts.body).filter((el) => el.type === "input")).toHaveLength(2);
  });

  it("active (the positive pair): the paid-period wording stays and the trial wording is absent", async () => {
    const { opts } = await removeNorthside(group({ status: "active", trial_end: TRIAL_END }));
    const text = bodyText(opts.body);
    expect(text).toContain(t(en, "billing.group.detach.mode.rideOut.body", { org: ORG }));
    expect(text).toContain(t(en, "billing.group.detach.mode.release.body", { org: ORG }));
    // A converted subscription keeps its old trial_end on the row: it is the STATUS that says "on a trial", never the date's presence.
    expect(text).not.toContain(t(en, "billing.group.detach.mode.rideOut.bodyTrial", { org: ORG, date: "Dec 29, 2026" }));
  });

  // Review minor 4: a trialing row with no trial_end (Stripe cannot produce one) fell back to "the period you have already paid for". It is still
  // a trial, so the ride-out says the trial, without a date it does not have.
  it("trialing with no end date: the trial wording without a date, never 'already paid'", async () => {
    const { opts } = await removeNorthside(group({ status: "trialing", trial_end: null }));
    const text = bodyText(opts.body);
    expect(text).toContain(t(en, "billing.group.detach.mode.rideOut.bodyTrialNoDate", { org: ORG }));
    expect(text).toContain(t(en, "billing.group.detach.mode.release.bodyTrial", { org: ORG }));
    expect(text).not.toContain(t(en, "billing.group.detach.mode.rideOut.body", { org: ORG }));
    expect(text).not.toMatch(/already paid|paid seat|paid for|you have paid|\{date\}|undefined/);
  });

  it("every language says the trial's end date in its own words", async () => {
    let checked = 0;
    for (const locale of ["en", "es", "fr", "nl"] as const) {
      lang.locale = locale;
      dialog.opened = [];
      const dict = (await getDictionary(locale, "ui")) as Record<string, string>;
      // The date as that language writes it, formatted here with Intl directly (UTC, day + short month + year, as every billing date is).
      const date = new Date(TRIAL_END).toLocaleDateString(locale, { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
      const { opts } = await removeNorthside(group({ status: "trialing", trial_end: TRIAL_END }));
      const text = bodyText(opts.body);
      expect(text, `${locale}: ride-out`).toContain(t(dict, "billing.group.detach.mode.rideOut.bodyTrial", { org: ORG, date }));
      expect(text, `${locale}: release`).toContain(t(dict, "billing.group.detach.mode.release.bodyTrial", { org: ORG }));
      expect(text, `${locale}: no paid-period sentence`).not.toContain(t(dict, "billing.group.detach.mode.rideOut.body", { org: ORG }));
      expect(text, `${locale}: no placeholder leaks`).not.toMatch(/\{date\}|\{org\}|undefined|NaN/);
      checked++;
    }
    expect(checked, "anti-vacuity: four languages").toBe(4);
  });
});

describe("what the dialog submits (R7: the client half of the seam)", () => {
  const detachBody = (posted: Posted[]) => {
    const calls = posted.filter((p) => p.url === "/api/billing/group/detach");
    expect(calls).toHaveLength(1);
    return calls[0]!.body;
  };

  it("after a removal the page is refreshed, so the summary card and the places-left line (server-rendered) follow the panel; a declined dialog changes nothing", async () => {
    // Without the refresh the panel read "1 organisation" above a line that still said "3 places left".
    dialog.answer = false;
    const declined = await removeNorthside(group({ status: "active" }));
    await Promise.resolve();
    expect(declined.posted.some((p) => p.url.includes("/detach")), "declined: nothing is sent").toBe(false);
    expect(nav.refresh, "declined: nothing changed, so nothing is refreshed").not.toHaveBeenCalled();

    dialog.answer = true;
    dialog.opened = [];
    const removed = await removeNorthside(group({ status: "active" }));
    await vi.waitFor(() => expect(removed.posted.some((p) => p.url.includes("/detach"))).toBe(true));
    await vi.waitFor(() => expect(nav.refresh).toHaveBeenCalledTimes(1));
  });

  it("past_due submits release — the mode the copy describes", async () => {
    dialog.answer = true;
    const { posted } = await removeNorthside(group({ status: "past_due", ride_out_available: false }));
    expect(detachBody(posted)).toEqual({ org_id: "o2", mode: "release" });
  });

  it("ride_out_available false on a paying bill submits release", async () => {
    dialog.answer = true;
    const { posted } = await removeNorthside(group({ status: "active", ride_out_available: false }));
    expect(detachBody(posted)).toEqual({ org_id: "o2", mode: "release" });
  });

  it("active, untouched: the default ride_out (the positive pair)", async () => {
    dialog.answer = true;
    const { posted } = await removeNorthside(group({ status: "active" }));
    expect(detachBody(posted)).toEqual({ org_id: "o2", mode: "ride_out" });
  });

  it("active, release picked in the dialog: release (the choice is still wired)", async () => {
    dialog.answer = true;
    dialog.onOpen = (opts) => {
      // The choice widget the panel put in the body, rendered, and its SECOND
      // radio pressed — the order the options are offered in.
      const choice = walk((opts as ConfirmOptions).body).find(
        (el) => typeof el.type === "function" && "rideOut" in (el.props as object),
      );
      expect(choice).toBeDefined();
      const widget = renderIsland(choice!.type as (p: unknown) => ReactNode, choice!.props);
      const radios = widget.tree().filter((el) => el.type === "input");
      expect(radios).toHaveLength(2);
      (radios[1]!.props as { onChange: () => void }).onChange();
    };
    const { posted } = await removeNorthside(group({ status: "active" }));
    expect(detachBody(posted)).toEqual({ org_id: "o2", mode: "release" });
  });

  it("no live subscription submits release, as before", async () => {
    dialog.answer = true;
    const { posted } = await removeNorthside(group({ has_live_subscription: false }));
    expect(detachBody(posted)).toEqual({ org_id: "o2", mode: "release" });
  });
});

describe("the dialog's quoted rate: another language, and no rate to quote (A2b fix round 1, M1/M3)", () => {
  // 750 bps / 100 = 7.5, worked by hand. French, Spanish and Dutch write the decimal with a comma, so a panel that dropped the
  // locale from the formatter would print the English point in a French sentence.
  it("prints the rate in the viewer's own decimal mark, inside that locale's own sentence", async () => {
    let checked = 0;
    for (const locale of ["fr", "es", "nl"] as const) {
      lang.locale = locale;
      dialog.opened = [];
      const dict = (await getDictionary(locale, "ui")) as Record<string, string>;
      const { opts } = await removeNorthside(group({ status: "past_due", ride_out_available: false }));
      const text = bodyText(opts.body);
      expect(text, `${locale}: past-due sentence with the comma`).toContain(
        t(dict, "billing.group.detach.confirmBodyPastDue", { org: ORG, fee: "7,5" }),
      );
      expect(text, `${locale}: no English point`).not.toContain("7.5");
      dialog.opened = [];
      const rider = await removeNorthside(group({ status: "active", ride_out_available: false }));
      expect(bodyText(rider.opts.body), `${locale}: rider-in-use sentence with the comma`).toContain(
        t(dict, "billing.group.detach.confirmBodyRiderInUse", { org: ORG, fee: "7,5" }),
      );
      checked += 2;
    }
    expect(checked, "anti-vacuity: two dialogs in three locales").toBe(6);
  });

  it("with no rate to quote the dialog says what happens WITHOUT the fee sentence, in every locale", async () => {
    let checked = 0;
    for (const locale of ["en", "es", "fr", "nl"] as const) {
      lang.locale = locale;
      const dict = (await getDictionary(locale, "ui")) as Record<string, string>;
      dialog.opened = [];
      const pastDue = await removeNorthside(group({ status: "past_due", ride_out_available: false }), null);
      const pastDueText = bodyText(pastDue.opts.body);
      expect(pastDueText, `${locale}: past-due`).toContain(t(dict, "billing.group.detach.confirmBodyPastDueNoFee", { org: ORG }));
      expect(pastDueText, `${locale}: still says the org moves to Community`).toContain("Community");
      dialog.opened = [];
      const rider = await removeNorthside(group({ status: "active", ride_out_available: false }), null);
      const riderText = bodyText(rider.opts.body);
      expect(riderText, `${locale}: rider-in-use`).toContain(t(dict, "billing.group.detach.confirmBodyRiderInUseNoFee", { org: ORG }));
      for (const text of [pastDueText, riderText]) {
        expect(text, `${locale}: no placeholder, NaN or null leaks`).not.toMatch(/\{fee\}|NaN|null|undefined/);
        // The no-rate sentence is the with-rate one MINUS its last clause, so it is a prefix of it: containing it proves nothing about
        // the clause being gone. No percent sign anywhere is what does.
        expect(text, `${locale}: no percent sign at all (the fee clause is gone, not blanked)`).not.toContain("%");
      }
      checked += 2;
    }
    expect(checked, "anti-vacuity: two dialogs in four locales").toBe(8);
  });
});
