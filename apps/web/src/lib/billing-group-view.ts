// What the billing-group panel DECIDES, separated from what it draws.
//
// The panel is a client component whose data arrives in an effect, and this
// repo's vitest environment is `node` with no jsdom — so a render test would
// mount it, run no effect, and assert against the `null` it returns before its
// data lands. That test would pass whatever this logic did.
//
// The logic is worth more than the markup anyway. It decides which of two
// confirm bodies a payer reads immediately before an irreversible act, and one
// of those pairs has already been wrong once: the transfer dialog promised
// "nothing changes until they add a card, and you can withdraw at any time" for
// a group with no live subscription, where the handover is immediate and there
// is nothing to withdraw. That was caught by looking at a screenshot, which is
// not a control that runs on every change. These functions are.
//
// The key functions return MessageKey rather than string, so a typo fails the
// build instead of rendering a raw dotted key into a confirm dialog.
import type { MessageKey } from "@/lib/messages";
// The SAME predicate the create-org picker's "buy another slot" link is gated
// on, deliberately not a second `["pro", "pro_plus"]` written into this file:
// two copies of "which plans sell a rider" drift, and the drift is invisible
// because each side is individually correct. Client-safe (it reads the shared
// stripe-plans.json seed), unlike `lib/org-addons.ts` which imports server-only.
import { planSellsExtraOrg } from "@/lib/org-addon-plans";
// Client-safe (a membership test on the declared plan list): the one definition of "a plan the product knows".
import { knownPlanKey } from "@/lib/plan-keys";

/** One owner member of an organisation: who can receive the bill. */
export interface ViewGroupOwner {
  id: string;
  name: string | null;
}

export interface ViewGroupOrg {
  id: string;
  name: string;
  slug: string;
  status: string;
  /** The OLDEST owner member (the one `detachOrgFromGroup` makes heir). Null when the org has lost its owner member — it still bills and
   *  still shows, it just cannot receive the group. NOT the list of people the bill can be handed to: that is `owners`. */
  owner_user_id: string | null;
  owner_name: string | null;
  /** EVERY owner member of the organisation, oldest first (empty when it has lost them all). An organisation can have several: the Team
   *  tab's role select makes an Owner as well as Transfer ownership does, and each of them is someone the bill can be handed to. */
  owners: ViewGroupOwner[];
}

export interface ViewGroup {
  id: string;
  plan_key: string;
  status: string;
  quantity_paid: number;
  max_orgs: number | null;
  has_live_subscription: boolean;
  /** The server's `groupAcceptsOrgs`: false for a paid
   *  plan with no live subscription — a ride-out or a staff comp — which
   *  attachOrgToGroup refuses with a 409. */
  accepts_orgs: boolean;
  /** The server's `rideOutAvailable`: may an organisation leaving this bill
   *  keep its plan to the period end? False on a bill that is not paying and
   *  while organisations stand on PAID extra-organisation places — a ride_out
   *  there lands on Community now, so the remove dialog offers no choice. */
  ride_out_available: boolean;
  /** The server's `nextAttachOnPaidPlace`: the next organisation to join would
   *  stand on a PAID extra-organisation place that is bought and unused, so the
   *  attach charges nothing. */
  next_attach_on_paid_place: boolean;
  /** The listing's `cap_reduced` (`listPayerGroups`): the resolver admits fewer organisations than the bill bought (dunning past its grace,
   *  a never-paid first invoice, an expired trial, a suspended organisation), so `max_orgs` is a degraded figure, not what the plan covers.
   *  The panel leads with a notice then, and quotes no room and no "this plan covers N" sentence built on that figure. Optional: a fixture
   *  that does not say reads as a healthy bill. */
  cap_reduced?: boolean;
  /** The subscription's trial end (ISO), as the listing sends it. Read only for the remove dialog's trial wording (`detachModeCopy`); it stays
   *  on the row after a trial converts, so it never says "on a trial" by itself: `status` does. Optional: a fixture that does not say reads as
   *  no date. */
  trial_end?: string | null;
  orgs: ViewGroupOrg[];
}

/**
 * The message a bill's add-organisation area reads when it takes no more. `closed` is a plain message; the other two are PLURAL bases
 * (`.one` / `.other`, chosen by the cap with the house `plural` helper), because the sentence quotes the cap and "covers 1 organisations"
 * is wrong for a plan whose cap is one (Community's).
 */
export type AtCapKey = "billing.group.closed" | "billing.group.atCap" | "billing.group.atCapAddOn";

export interface ViewOffer {
  setup_intent_id: string;
  subscription_id: string;
  client_secret: string | null;
  to_user_id: string | null;
  expires_at: number | null;
  direction: "made_by_me" | "made_to_me";
}

export interface Recipient {
  id: string;
  name: string | null;
  /** The organisation that makes them eligible, shown so the payer can tell two
   *  people of the same name apart. */
  via: string;
}

/**
 * The organisation numbers the billing page prints in three places: the summary card ("3 of 5 organisations"), the line under the group
 * panel ("2 places left. Need more than 5? Contact us") and the panel's own count. `orgFacts` is the one function that fills it, so the
 * three cannot disagree.
 */
export interface OrgFacts {
  /** Organisations on the bill. */
  onBill: number;
  /** The most the plan covers; null when it has no cap, and null for a CLOSED bill (one that takes no organisations: its listed "cap" is only
   *  the count it already holds, which would read as a plan limit). */
  max: number | null;
  /** Places still free under `max`; null when there is no cap or the bill is closed. */
  placesLeft: number | null;
  /** True when the bill has no cap on organisations. */
  unlimited: boolean;
  /** Whether the "need more places? Contact us" line applies. */
  needMoreLine: "none" | "needMore";
}

/**
 * The organisation numbers of one bill, from the group listing's row (`/api/billing/groups`, `listPayerGroups`).
 *
 * - A finite cap above one: who is on the bill, the cap, the places left (never below 0) and the need-more line.
 * - A CLOSED bill (`accepts_orgs` false: no live subscription, a lapsed or never-paid one): who is on it and nothing else. The listing's
 *   `max_orgs` for such a bill is the count it already holds, never a plan limit, so quoting it would print "3 of 3 organisations" and
 *   "0 places left. Need more than 3?" for a bill that cannot take an organisation at all, whatever the plan.
 * - No cap on organisations: `unlimited`, no places figure and no need-more line.
 * - A solo organisation, no listing row for it, or Community's cap of one: one organisation on the bill, and the need-more line only on a
 *   paid plan (a Community bill is told to upgrade, not to contact us).
 *
 * `onBill` is the row's own organisation count, so the panel (which counts the same row) and the summary agree to the unit. `planKey`
 * is the bill's raw plan; a key the product does not know is Community here, as it is everywhere.
 */
export function orgFacts(group: ViewGroup | null, planKey: string): OrgFacts {
  const paid = knownPlanKey(planKey) !== "community";
  if (!group) {
    return { onBill: 1, max: null, placesLeft: null, unlimited: false, needMoreLine: paid ? "needMore" : "none" };
  }
  const onBill = group.orgs.length;
  if (!group.accepts_orgs) {
    return { onBill, max: null, placesLeft: null, unlimited: false, needMoreLine: "none" };
  }
  const max = group.max_orgs;
  if (max === null) {
    return { onBill, max: null, placesLeft: null, unlimited: true, needMoreLine: "none" };
  }
  return {
    onBill,
    max,
    placesLeft: Math.max(0, max - onBill),
    unlimited: false,
    needMoreLine: max > 1 || paid ? "needMore" : "none",
  };
}

export interface GroupView {
  /** Organisations currently on the bill. */
  onBill: number;
  /** Seats already paid for. NOT the same number as `onBill`, and never merged
   *  with it: a slot that has been paid for and freed stays yours until
   *  renewal, so "4 of 5" would price a free re-add as a purchase. */
  seatsPaid: number;
  /** Paid-for slots with no organisation in them. The only case where adding an
   *  organisation genuinely costs nothing. */
  freeSlots: number;
  atCap: boolean;
  /**
   * Which sentence a FULL bill reads — and the remedy it names is not the same
   * one for everybody (v17 gap #293).
   *
   * "Upgrade to cover more" was true before the extra-organisation rider
   * shipped. On Pro it is wrong: the remedy is an extra organisation place,
   * which our team adds to the bill (staff-only: the customer cannot buy one), and sending a paying customer to
   * change their plan when they need a place is a worse dead end than saying
   * nothing. Community genuinely must upgrade first — it holds no places — so
   * this SPLITS rather than trying to be one sentence that is right for nobody
   * in particular.
   *
   * Gated on `has_live_subscription` too, mirroring the create-org picker's
   * link: a recurring rider needs an existing subscription to ride, so a comped
   * or never-paid group on a Pro plan would be pointed at places it cannot
   * hold.
   *
   * Neither string states a RATE. The plan's per-organisation tier and the
   * rider SKU agree monthly and diverge annually (~37%), so any figure here
   * would be wrong for annual groups; the staff screen that sets a bill's
   * places, which knows the currency and reads the SKU, is the one place that
   * quotes it. The add-on sentence points at the "Contact us" link the billing
   * page draws directly under the list (BillingOrgsLine), never at another page.
   */
  atCapKey: AtCapKey;
  hasLive: boolean;
  /** Organisations in the payer's OTHER groups that can actually move onto this
   *  bill. Carries the group each came from. */
  candidates: (ViewGroupOrg & { from: ViewGroup })[];
  /** Organisations the payer owns that CANNOT move yet, because they still pay
   *  for a live subscription of their own. Listed rather than hidden — see
   *  `groupView`. */
  blocked: (ViewGroupOrg & { from: ViewGroup })[];
  /** Who this bill could be handed to. */
  recipients: Recipient[];
  /** Live offers this payer has made on THIS group. */
  outgoing: ViewOffer[];
  /** Offers made TO the current user (any group) — a bill someone wants to
   *  hand them. Shown wherever this panel renders so it is never missed. */
  incoming: ViewOffer[];
  /** True when the panel has no story to tell and should not render. */
  hidden: boolean;
}

/**
 * Everything the panel needs, derived from the two payloads it fetches.
 *
 * Returns `null` only when the named group is absent from the listing — the
 * caller renders nothing, because a payer looking at a bill that is not theirs
 * is a routing accident, not a state to explain.
 */
export function groupView(args: {
  groups: ViewGroup[];
  offers: ViewOffer[];
  subscriptionId: string;
  currentUserId: string;
}): GroupView | null {
  const { groups, offers, subscriptionId, currentUserId } = args;
  const group = groups.find((g) => g.id === subscriptionId);
  if (!group) return null;

  // Organisations sitting in this payer's OTHER groups. An org in a group
  // somebody else pays for is not listed and could not be attached anyway —
  // attach requires the actor to own both sides.
  const elsewhere = groups
    .filter((g) => g.id !== subscriptionId)
    .flatMap((g) => g.orgs.map((o) => ({ ...o, from: g })));

  // An organisation that still pays for a LIVE subscription of its own cannot
  // join: attachOrgToGroup refuses it with a 409, because Stripe cannot move
  // credit between customers and refunding an annual plan mid-term could be
  // $130+. It must cancel its own subscription first.
  //
  // Offering it anyway was worse than a dead button: the payer clicked it, read
  // a confirm dialog promising "your bill goes up by half your plan's rate —
  // charged now", agreed to that, and only then got an error. The refusal is a
  // rule, not a failure, so it belongs on the screen before the click.
  //
  // Listed rather than filtered away, because silence reads as a bug — the
  // payer knows they own the organisation and would go looking for why it is
  // missing. The sentence beside it is the one thing that would have saved the
  // trip.
  const candidates = elsewhere.filter((o) => !o.from.has_live_subscription);
  const blocked = elsewhere.filter((o) => o.from.has_live_subscription);

  // The organisation numbers come from `orgFacts`, the same function the summary card and the line under the panel read, so the three
  // cannot disagree about how many organisations are on the bill or whether it is full.
  const facts = orgFacts(group, group.plan_key);
  const onBill = facts.onBill;
  const seatsPaid = group.quantity_paid;
  // A bill closed to attach (a ride-out, a staff comp) offers no move, whatever
  // its cap reads: every attach into it is a 409. Keyed
  // on the server's flag, not on `max_orgs` happening to equal the org count.
  const closed = !group.accepts_orgs;
  // Seats paid ahead on a closed bill are not free slots: the freed-slot line
  // says moving an organisation in "costs nothing", and nothing can move in.
  const freeSlots = closed ? 0 : Math.max(0, seatsPaid - onBill);
  const atCap = closed || facts.placesLeft === 0;

  // The owners of the organisations already on the bill, minus the payer
  // themselves (a self-transfer 400s) and minus organisations whose owner
  // members are gone. EVERY owner member counts, not only the oldest: the
  // payer who made the club is usually its oldest owner, and a teammate they
  // later made an Owner (Team tab or Transfer ownership alike) is the person
  // they are looking for. Deduped: one person owning three clubs in the group
  // is one candidate, not three.
  //
  // Someone OUTSIDE the group is reachable in two steps rather than not at all:
  // invite them into one of these organisations and hand them that
  // organisation's ownership, which is separate from billing and needs the
  // current org owner to act. Both sides have then consented before money moves.
  //
  // FIRST org wins the `via` label. Deduping through `new Map(entries)` gives
  // last-wins, so a person owning three clubs was labelled with whichever
  // happened to sort last while the list directly above showed the first — the
  // label exists to disambiguate two people, and one that disagrees with the
  // list on screen does the opposite.
  const byOwner = new Map<string, Recipient>();
  for (const o of group.orgs) {
    for (const owner of o.owners) {
      if (owner.id === currentUserId) continue;
      if (byOwner.has(owner.id)) continue;
      byOwner.set(owner.id, { id: owner.id, name: owner.name, via: o.name });
    }
  }
  const recipients = [...byOwner.values()];

  const outgoing = offers.filter(
    (o) => o.direction === "made_by_me" && o.subscription_id === subscriptionId,
  );
  // Offers made TO this user, for ANY group — "someone wants to hand you their
  // bill". Not scoped to subscriptionId: the recipient does not own the group
  // being offered, so it would never match theirs.
  const incoming = offers.filter((o) => o.direction === "made_to_me");

  // A solo organisation with nothing to add and nothing paid ahead has no
  // grouping story, and a panel saying "On this bill: 1" on every Community
  // account is noise. It appears the moment any of these becomes true, which is
  // also the moment it starts being useful. An outstanding offer counts: it is a
  // live claim on the subscription and must stay withdrawable even on a group
  // of one.
  // `blocked` counts here too: an organisation the payer owns but cannot move
  // yet is precisely the case that needs explaining, and hiding the panel would
  // leave them with no way to find out why.
  const hidden =
    onBill <= 1 &&
    candidates.length === 0 &&
    blocked.length === 0 &&
    freeSlots === 0 &&
    outgoing.length === 0 &&
    incoming.length === 0;

  return {
    onBill,
    seatsPaid,
    freeSlots,
    atCap,
    // A closed bill is told why in its own terms. The plan sentence would say
    // "covers {max} organisations … Upgrade", false twice over for a Pro
    // ride-out holding one.
    atCapKey: closed
      ? "billing.group.closed"
      : planSellsExtraOrg(group.plan_key) && group.has_live_subscription
        ? "billing.group.atCapAddOn"
        : "billing.group.atCap",
    hasLive: group.has_live_subscription,
    candidates,
    blocked,
    recipients,
    outgoing,
    incoming,
    hidden,
  };
}

/**
 * Which confirm body an ATTACH shows. The price is stated before the click,
 * always — a control that spends money without saying so is the one thing this
 * panel must not be.
 *
 * THREE bodies, not two (v17 gap #299 round 4). `freeSlots` alone cannot tell
 * the trial case from the charged one, and it fails CLOSED-WRONG:
 * `syncGroupQuantity` deliberately freezes `quantity_paid` while trialing, so
 * `freeSlots = max(0, quantity_paid - onBill)` is **0** during a trial and the
 * two-way version handed a trialing payer the CHARGED body. On that path
 * `raising` is false (`&& !trialing`), `proration_behavior` is `"none"` and
 * `previewAttachCharge` returns null at `:123` — nothing is prorated at all, so
 * "added to your next invoice" was as false as the "charged now" it replaced.
 * `groups.md` said the opposite two sections away, which is how it surfaced:
 * two surfaces of one product contradicting each other on the first thing a new
 * group does.
 *
 * `trialing` is therefore checked FIRST and independently of `freeSlots`.
 * Ordering matters: a trialing group with a freed slot is still on the trial
 * path, and the trial is the more specific truth.
 *
 * `trialing` is REQUIRED, deliberately. A default of `false` puts a caller who
 * forgets it back on the CHARGED body — the most expensive of the three, and
 * the exact bug this parameter exists to fix — silently and at runtime. Required
 * means that caller fails to compile instead.
 */
export function attachConfirmKey(freeSlots: number, trialing: boolean): MessageKey {
  if (trialing) return "billing.group.attach.confirmTrial";
  return freeSlots > 0
    ? "billing.group.attach.confirmFree"
    : "billing.group.attach.confirmCharge";
}

/** `previewAttachCharge`'s figure, and when it is paid: at the click on a
 *  yearly bill, on the next invoice on a monthly one. */
export interface AttachPreview {
  amount_minor: number;
  currency: string;
  timing: "now" | "next_invoice";
  /** The moment it was priced at (unix seconds); the attach echoes it so the
   *  charge is this figure. */
  proration_date?: number;
}

/** What the price preview came back with: a figure, the server's "nothing to
 *  pay" (`preview: null`), or a request that failed. */
export type AttachPreviewRead = { ok: true; preview: AttachPreview | null } | { ok: false };

/**
 * The attach refusals whose machine `code` the payer reads in their own
 * language, and the sentence each one gets. The billing panel's dialog and the
 * create-org form both read it, so the two never disagree. The codes are the
 * server's: `CARD_DECLINED` and `AUTHENTICATION_REQUIRED` (lib/subscription-items) and `PREVIEW_EXPIRED`,
 * `CHARGED_NOT_ADDED`, `BILLED_NOT_ADDED` (server/usecases/billing-groups),
 * pinned equal in billing-group-view.test.ts.
 */
const ATTACH_REFUSAL_KEYS: Readonly<Record<string, MessageKey>> = {
  card_declined: "billing.cardDeclined",
  authentication_required: "billing.authenticationRequired",
  preview_expired: "billing.group.attach.previewExpired",
  charged_not_added: "billing.group.attach.chargedNotAdded",
  billed_not_added: "billing.group.attach.billedNotAdded",
};

/** The sentence for an attach refusal's `code`, or null for any other code
 *  (the caller then shows the server's own reason). */
export function attachRefusalKey(code: string | undefined): MessageKey | null {
  if (!code || !Object.hasOwn(ATTACH_REFUSAL_KEYS, code)) return null;
  return ATTACH_REFUSAL_KEYS[code] ?? null;
}

/** Can this attach charge anything, and so is a price worth asking for? A bill
 *  with no live subscription, a trial and a paid extra place all charge
 *  nothing, whatever a preview would say. */
export function attachNeedsPreview(args: {
  hasLive: boolean;
  trialing: boolean;
  onPaidPlace: boolean;
}): boolean {
  return args.hasLive && !args.trialing && !args.onPaidPlace;
}

/**
 * The attach dialog's body, and the figure it states — what the attach will
 * cost, and when it is paid, in every case.
 *
 * In order, each the more specific truth than the next:
 *  - no live subscription: the server never reaches Stripe, so NO charge
 *    wording at all (`confirmNoBill`);
 *  - a trial: rides the trial (`confirmTrial`, via `attachConfirmKey`);
 *  - onto a PAID extra place bought and unused: billed by the rider the payer
 *    already pays for, "no extra charge" (`confirmPaidPlace`) — the promise
 *    the remove dialog made when it freed the place;
 *  - a previewed figure: charged to the card now on a yearly bill
 *    (`confirmChargeAmountNow`), added to the next invoice on a monthly one
 *    (`confirmChargeAmount`), as `timing` says;
 *  - the server's "nothing to pay" (a freed paid slot): `confirmFree`;
 *  - no answer (the preview failed, or was not asked for): the rate-based
 *    fallback, `attachConfirmKey`, whose charged body names both timings
 *    because the cadence is not known here.
 */
export function attachConfirmBody(args: {
  hasLive: boolean;
  trialing: boolean;
  onPaidPlace: boolean;
  freeSlots: number;
  preview: AttachPreviewRead | null;
}): { key: MessageKey; amount: AttachPreview | null } {
  const { hasLive, trialing, onPaidPlace, freeSlots, preview } = args;
  if (!hasLive) return { key: "billing.group.attach.confirmNoBill", amount: null };
  if (trialing) return { key: attachConfirmKey(freeSlots, trialing), amount: null };
  if (onPaidPlace) return { key: "billing.group.attach.confirmPaidPlace", amount: null };
  if (preview?.ok) {
    const figure = preview.preview;
    if (!figure) return { key: "billing.group.attach.confirmFree", amount: null };
    return {
      key:
        figure.timing === "now"
          ? "billing.group.attach.confirmChargeAmountNow"
          : "billing.group.attach.confirmChargeAmount",
      amount: figure,
    };
  }
  return { key: attachConfirmKey(freeSlots, trialing), amount: null };
}

/**
 * Which confirm body a TRANSFER shows — two different promises, because two
 * different things happen.
 *
 * With a live subscription the recipient must confirm a card first and the
 * payer can withdraw until they do. With nothing to bill there is no invoice to
 * fail, so the handover happens on the spot; telling that payer "nothing
 * changes until they add a card" would be a plain lie, and it is the copy they
 * read immediately before losing the group.
 */
export function transferConfirmKey(hasLive: boolean): MessageKey {
  return hasLive
    ? "billing.group.transfer.confirmBody"
    : "billing.group.transfer.confirmBodyImmediate";
}

/** The explainer above the recipient picker, matched to the same two cases. */
export function transferExplainerKey(hasLive: boolean): MessageKey {
  return hasLive
    ? "billing.group.transfer.explainer"
    : "billing.group.transfer.explainerImmediate";
}

/**
 * The two sentences under the remove dialog's choice (keep its plan to the period end, or free the seat now).
 *
 * On a bill that is PAYING they speak of "the period you have already paid for" and "the paid seat". On a TRIAL nothing has been paid, so those
 * sentences were false there (naive walk N5): the ride-out runs to the trial's end (the server comps to the period end, which a trial's is) and
 * the release leaves the trial running for the rest of the bill. `status` decides, never the date's presence (a converted subscription keeps
 * its old `trial_end`). A trialing row with no date (a state Stripe cannot produce, since a trialing subscription always has a trial end) is
 * still a trial, so its ride-out says the trial without a date (`bodyTrialNoDate`) rather than falling back to "already paid" or printing a
 * blank date.
 *
 * `trialEnd` is the ISO date the ride-out sentence's `{date}` is formatted from, or null when the wording names no date.
 */
export function detachModeCopy(group: Pick<ViewGroup, "status" | "trial_end">): {
  rideOut: MessageKey;
  release: MessageKey;
  trialEnd: string | null;
} {
  if (group.status === "trialing") {
    return {
      rideOut: group.trial_end ? "billing.group.detach.mode.rideOut.bodyTrial" : "billing.group.detach.mode.rideOut.bodyTrialNoDate",
      release: "billing.group.detach.mode.release.bodyTrial",
      trialEnd: group.trial_end ?? null,
    };
  }
  return {
    rideOut: "billing.group.detach.mode.rideOut.body",
    release: "billing.group.detach.mode.release.body",
    trialEnd: null,
  };
}
