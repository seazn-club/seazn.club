"use client";

// The organisations on one bill (spec 2026-07-21 billing-groups §Operations).
//
// The information design is the feature here. A group has TWO counts —
// organisations on the bill, and seats already paid for — and they can differ,
// because a slot that has been paid for and freed stays yours until renewal.
// Showing one number ("4 of 5") would make a free re-add look like a purchase,
// which is the opposite of what the customer was promised. So the head line
// says only what a payer can check at a glance (how many organisations are on
// the bill, and the room it has), and the paid-for seat is said where it
// matters: a freed slot gets a line of its own when it exists. (The head line
// used to print "Seats paid for: 1" beside "On this bill: 5", two numbers that
// read as a contradiction whenever the seats lag the organisations.)
//
// Payer-only: it is mounted from the billing page behind `isPayer`, and every
// route it calls re-checks that server-side. Nothing here is a permission gate.
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { Building2, Plus, X } from "lucide-react";
import { Tip } from "@/components/ui/tip";
import { useConfirm } from "@/components/ui/confirm-provider";
import { useLocaleOrDefault, useMsg, useMsgPlural } from "@/components/i18n/dict-provider";
import { asCurrency, formatMinor } from "@/lib/currency";
import { feeNumber } from "@/lib/fee-rate";
import { billingErrorKey, billingFetch, readBillingRefusal } from "@/lib/billing-error";
import { billingDate } from "@/lib/billing-date";
// The decisions live in a pure module so they can be tested — see
// lib/billing-group-view.ts, which owns the WHY.
//
// This comment used to go on to say a render test was impossible here ("would
// assert against the null returned before the fetch lands"). That was true when
// it was written and is not any more: `components/__tests__/_hook-harness.tsx`
// supplies React's hook dispatcher, so the island can be driven with its state,
// its mount effect and a stubbed fetch, and
// `components/__tests__/billing-group-at-cap.test.tsx` does exactly that. Both
// layers are worth having and they answer different questions — the pure module
// pins WHICH message key each state chooses, the render test pins the
// interpolated sentence a payer actually reads — so keep writing both.
import {
  attachConfirmBody,
  attachNeedsPreview,
  detachModeCopy,
  groupView,
  orgFacts,
  transferConfirmKey,
  transferExplainerKey,
  type AttachPreview,
  type AttachPreviewRead,
  type ViewGroup as Group,
  type ViewGroupOrg as GroupOrg,
  type ViewOffer as Offer,
} from "@/lib/billing-group-view";

/** The "what this also does" list under a confirm dialog's headline sentence.
 *  Kept small and quiet — it informs the decision, it is not the decision. */
function EffectsList({ items }: { items: string[] }) {
  return (
    <ul className="mt-1 list-disc space-y-1 pl-5 text-xs text-slate-500">
      {items.map((t) => (
        <li key={t}>{t}</li>
      ))}
    </ul>
  );
}

type DetachMode = "ride_out" | "release";

/**
 * Which remove dialog a bill gets. Pure, so the
 * decision is tested on its own (`__tests__/billing-group-detach-dialog.test.tsx`).
 *
 * Whether a ride-out is on offer at all is the SERVER's answer,
 * `ride_out_available` (`rideOutAvailable` in lib/billing-group.ts, the rule
 * `detachOrgFromGroup` applies). It is read here, never re-derived: offering
 * "Keep its plan" where the server lands the org on Community now is a promise
 * the server then breaks.
 *
 *  - `immediate`: no live subscription, so nothing is being charged and there
 *    is no paid period to ride out — Community now, nothing to choose.
 *  - `choice`: the server allows a ride-out. Ride-out and release are both real
 *    outcomes.
 *  - otherwise Community now, and `status` only picks the sentence that says
 *    why: `pastDue` for a live bill that is not paying (past_due, or a
 *    never-paid `incomplete` first invoice), `riderInUse` for a paying bill
 *    whose organisations stand on paid extra-organisation places.
 */
export function detachDialogKind(
  status: string | null,
  hasLive: boolean,
  rideOutAvailable: boolean,
): "choice" | "pastDue" | "riderInUse" | "immediate" {
  if (!hasLive) return "immediate";
  if (rideOutAvailable) return "choice";
  return status === "active" || status === "trialing" ? "riderInUse" : "pastDue";
}

/**
 * The two ways to take an org off a live bill, offered as a choice because they
 * trade opposite things and you can never have both from one seat (that combo is
 * the farm): ride_out keeps the org's plan to the period end but the seat leaves
 * with it, release drops the org to Community now but the payer keeps the freed
 * seat to reuse. Owns its own selection and reports it up — the confirm dialog
 * renders OUTSIDE the DictProvider, so its copy is resolved by the caller and
 * passed in as plain strings.
 */
function DetachModeChoice({
  rideOut,
  release,
  onChange,
}: {
  rideOut: { label: string; body: string };
  release: { label: string; body: string };
  onChange: (mode: DetachMode) => void;
}) {
  const [mode, setMode] = useState<DetachMode>("ride_out");
  const pick = (m: DetachMode) => {
    setMode(m);
    onChange(m);
  };
  const options: [DetachMode, { label: string; body: string }][] = [
    ["ride_out", rideOut],
    ["release", release],
  ];
  return (
    <div className="mt-2 flex flex-col gap-2">
      {options.map(([m, o]) => (
        <label
          key={m}
          className={`flex cursor-pointer items-start gap-3 rounded-xl border p-3 transition ${
            mode === m ? "border-purple-400 bg-purple-50" : "border-slate-200 hover:border-slate-300"
          }`}
        >
          <input
            type="radio"
            name="detach-mode"
            checked={mode === m}
            onChange={() => pick(m)}
            className="mt-1 accent-purple-600"
          />
          <span className="min-w-0">
            <span className="block text-sm font-medium text-slate-800">{o.label}</span>
            <span className="mt-0.5 block text-xs text-slate-500">{o.body}</span>
          </span>
        </label>
      ))}
    </div>
  );
}

/** A POST to a billing-group route. The server's own sentence is not on the result: it is logged (`readBillingRefusal`), and the screen
 *  shows the dictionary's sentence chosen from the status and code (`billingErrorKey`). */
async function api(
  path: string,
  body: unknown,
): Promise<{ ok: boolean; status: number | null; code?: string }> {
  // A request that got no answer (offline) is a refusal with no status: the caller shows its fallback and resets `busy`.
  const { res, body: json } = await billingFetch(path, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const ok = res !== null && res.ok && (json as { ok?: boolean }).ok !== false;
  if (ok) return { ok, status: typeof res.status === "number" ? res.status : null };
  return { ok, ...readBillingRefusal(path, res, json) };
}

/** The panel's two reads, as data — no state. */
async function fetchGroupsAndOffers(): Promise<{ groups: Group[]; offers: Offer[] }> {
  const [gRes, oRes] = await Promise.all([
    fetch("/api/billing/groups"),
    fetch("/api/billing/group/transfer"),
  ]);
  const gJson = (await gRes.json().catch(() => ({}))) as { ok?: boolean; data?: Group[] };
  const oJson = (await oRes.json().catch(() => ({}))) as { ok?: boolean; data?: Offer[] };
  return {
    groups: gJson.ok ? (gJson.data ?? []) : [],
    // Offers are a Stripe round trip and can fail on their own; a broken offer
    // list must not blank the organisation list, which is the panel's main job.
    offers: oJson.ok ? (oJson.data ?? []) : [],
  };
}

export function BillingGroupPanel({
  subscriptionId,
  currentUserId,
  communityFeeBps,
  planKey,
  footer,
}: {
  subscriptionId: string;
  currentUserId: string;
  /** Community's live card fee rate in basis points (`registration.fee_bps`, 500 = 5%), read by the host page from
   *  plan_entitlements (`planFeeBps("community")`). Quoted as a percent by the past-due
   *  remove dialog; never typed here, so a re-cut rate moves the sentence. Null when the row cannot be read: the dialog then
   *  says what happens without the rate (the `…NoFee` copy) and the panel, which hosts payment recovery, still renders. */
  communityFeeBps: number | null;
  /** The bill's plan as the host page reads it (`knownPlanKey(sub.plan_key)`): the one plan key behind the page's organisation facts, so the
   *  tip beside the heading and the Contact line in `footer` are decided from the same plan. Falls back to the listing's own `plan_key`. */
  planKey?: string;
  /** Server-rendered content the host page draws at the foot of the add-an-organisation block: the places-left line with its Contact link
   *  (`BillingOrgsLine`, built from the same `orgFacts` the summary card reads). It sits in the panel, not beside it, so it appears and
   *  disappears with the panel (a solo organisation with nothing to add draws neither) and the full-bill sentence's "use Contact us
   *  below" points at a link that is directly below it. */
  footer?: ReactNode;
}) {
  const msg = useMsg();
  const msgPlural = useMsgPlural();
  const locale = useLocaleOrDefault();
  const confirm = useConfirm();
  const router = useRouter();
  const [groups, setGroups] = useState<Group[] | null>(null);
  const [offers, setOffers] = useState<Offer[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function apply(loaded: { groups: Group[]; offers: Offer[] }) {
    setGroups(loaded.groups);
    setOffers(loaded.offers);
  }

  /** Re-read after an action (an event, so awaiting in place is fine). Then the PAGE is refreshed too: the summary card's "3 of 5" and the
   *  places-left line under this list (the `footer`) are server-rendered from the same listing, so re-reading only this island's own state
   *  left "4 organisations on this bill" above "2 places left" until the next navigation, and at the cap boundary a line that
   *  contradicted the full-bill sentence. `refresh()` keeps this component's state and the scroll position, so the panel does not blink.
   *  Done after every action's read, a refusal included: some refusals (a raise charged but the organisation not added) change what the
   *  server holds. */
  async function load() {
    apply(await fetchGroupsAndOffers());
    router.refresh();
  }

  // The first read: set from the request's own callback (never synchronously
  // in the effect). It carries no stale-response guard on purpose: the panel
  // renders nothing until this read lands (`groups === null` below), and every
  // action — the only thing that starts a second read, `load()` — is a control
  // inside that rendered panel, so a later read can never be overtaken by this
  // one; and a set after unmount is ignored by React. A guard here would be
  // protection for a race the UI cannot produce.
  useEffect(() => {
    void fetchGroupsAndOffers().then(apply);
  }, []);

  // The address `/settings/billing#billing-group` (the old Add-ons tab's, a 308 lands here) names the section this panel fills. At document
  // load that root is an EMPTY zero-height box (the panel draws nothing until the read above lands), so the browser's one fragment scroll
  // aims at a point the page then moves away from, and a visitor was left at the top. Once the first read has landed (the root now holds the
  // panel, or nothing when this viewer's panel is hidden, and either way it is where the section is), scroll it to the top of the view.
  // ONCE per mount, guarded by a ref: every later re-read (`load()` after an action, then `router.refresh()`) must not yank the payer back.
  const scrolledToHash = useRef(false);
  useEffect(() => {
    if (groups === null || scrolledToHash.current) return;
    scrolledToHash.current = true;
    // `typeof window`: effects never run on a server, but the repo's node-env island harness runs them with no DOM (every panel test but the
    // hash-scroll one stubs none), and a throw there is an unhandled rejection that fails the whole vitest run after the tests have passed.
    if (typeof window !== "undefined" && window.location.hash === "#billing-group") {
      document.getElementById("billing-group")?.scrollIntoView({ block: "start" });
    }
  }, [groups]);

  if (groups === null) return null;

  const view = groupView({ groups, offers, subscriptionId, currentUserId });
  if (!view || view.hidden) return null;

  const group = groups.find((g) => g.id === subscriptionId)!;
  // The same organisation facts the summary card and the line under this list read (lib/billing-group-view.ts `orgFacts`), from the same
  // plan key the page gives them.
  const facts = orgFacts(group, planKey ?? group.plan_key);
  // Adding organisations is paused (dunning past its grace and the like): `max_orgs` is then the resolver's degraded admission cap, which is
  // not what the plan covers, so the panel leads with the notice and states no room and no "this plan covers N" sentence from it.
  const reduced = group.cap_reduced === true;
  // During a trial nothing is billed and quantity_paid is frozen at its baseline
  // (see syncGroupQuantity), so `freeSlots` is 0 and the "paid slots free" line
  // never fires — but the truth a payer needs is different, not absent: adding an
  // organisation is free because it rides the trial, not because a seat was paid
  // for and freed. Drive the copy off the group's own status.
  //
  // Only on a bill that TAKES organisations: a staff
  // trial grant is trialing with no Stripe subscription, so it is closed — the
  // server 409s every attach, and "adding an organisation is free" would be
  // false directly above the closed line. Same gate as `freeSlots` in groupView.
  const trialing = group.status === "trialing" && group.accepts_orgs;
  const {
    onBill,
    freeSlots,
    atCap,
    atCapKey,
    hasLive,
    candidates,
    blocked,
    recipients,
    outgoing,
  } = view;

  async function offer(to: { id: string; name: string | null }) {
    const ok = await confirm({
      title: msg("billing.group.transfer.confirmTitle", { person: to.name ?? "" }),
      // Two DIFFERENT promises, because two different things happen — see
      // transferConfirmKey, which is where that choice is tested.
      body: msg(transferConfirmKey(hasLive), { person: to.name ?? "" }),
      confirmLabel: msg("billing.group.transfer.confirmAction"),
      // Type-to-confirm on every org-level billing act: handing a bill to
      // someone else is irreversible from the payer's side, so a click is too
      // cheap for it.
      typedName: "CONFIRM",
    });
    if (!ok) return;
    setBusy(true);
    setError(null);
    const res = await api("/api/billing/group/transfer", {
      subscription_id: subscriptionId,
      new_owner_user_id: to.id,
    });
    if (!res.ok) setError(msg(billingErrorKey(res, "billing.group.error")));
    await load();
    setBusy(false);
  }

  async function revoke(setupIntentId: string) {
    setBusy(true);
    setError(null);
    const res = await api("/api/billing/group/transfer/revoke", {
      setup_intent_id: setupIntentId,
    });
    if (!res.ok) setError(msg(billingErrorKey(res, "billing.group.error")));
    await load();
    setBusy(false);
  }

  async function attach(org: GroupOrg & { from: Group }) {
    // What the attach costs and WHEN it is paid, stated before the click: which body is decided by attachConfirmBody, where every
    // case is tested. The EXACT figure is previewed only where a charge is
    // possible; best-effort, so a failed preview falls back to the rate copy
    // and never blocks the attach.
    //
    // `trialing` is passed EXPLICITLY. `freeSlots` cannot stand in for it —
    // quantity_paid is frozen during a trial, so freeSlots is 0 and a trialing
    // payer was reading the CHARGED body while nothing was being prorated at
    // all (v17 gap #299 round 4).
    const onPaidPlace = group.next_attach_on_paid_place;
    let preview: AttachPreviewRead | null = null;
    if (attachNeedsPreview({ hasLive, trialing, onPaidPlace })) {
      try {
        const res = await fetch("/api/billing/group/attach/preview", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ subscription_id: subscriptionId }),
        });
        const json = (await res.json().catch(() => ({}))) as {
          ok?: boolean;
          data?: { preview?: AttachPreview | null };
        };
        preview =
          res.ok && json.ok !== false ? { ok: true, preview: json.data?.preview ?? null } : { ok: false };
      } catch {
        preview = { ok: false };
      }
    }
    const body = attachConfirmBody({ hasLive, trialing, onPaidPlace, freeSlots, preview });
    const priceLine = msg(body.key, {
      org: org.name,
      ...(body.amount
        ? { amount: formatMinor(body.amount.amount_minor, asCurrency(body.amount.currency)) }
        : {}),
    });
    const ok = await confirm({
      title: msg("billing.group.attach.confirmTitle", { org: org.name }),
      // The price comes FIRST, then the short list of what else moving an
      // organisation onto the bill changes — the fee-rate and Connect
      // consequences a payer would otherwise meet by surprise.
      body: (
        <>
          <p>{priceLine}</p>
          <EffectsList
            items={[
              msg("billing.group.attach.effects.plan"),
              msg("billing.group.attach.effects.feeLock"),
              msg("billing.group.attach.effects.connect"),
            ]}
          />
        </>
      ),
      confirmLabel: msg("billing.group.attach.confirmAction"),
      // Attaching charges money and moves an org's plan; type to confirm.
      typedName: "CONFIRM",
    });
    if (!ok) return;
    setBusy(true);
    setError(null);
    const res = await api("/api/billing/group/attach", {
      org_id: org.id,
      subscription_id: subscriptionId,
      // The moment the stated figure was priced at, so the charge is it. Each
      // open of this dialog re-prices, so a retry after a decline is a new
      // request at Stripe, not a replay of the declined one.
      ...(body.amount?.proration_date ? { proration_date: body.amount.proration_date } : {}),
    });
    // A refusal with a code the payer reads in their own language (a declined
    // yearly charge; a raise taken with the organisation not added; a price
    // that expired) gets that sentence; any other gets the panel's own "that
    // did not work" (`billingErrorKey` reads the same code table).
    if (!res.ok) setError(msg(billingErrorKey(res, "billing.group.error")));
    await load();
    setBusy(false);
  }

  async function detach(org: GroupOrg) {
    // Captured by the choice widget's onChange (a plain closure var, read after
    // the dialog resolves). Only offered when the server allows a ride-out —
    // see detachDialogKind: with no live subscription, on a live bill that is
    // not paying (past_due), or while organisations stand on paid
    // extra-organisation places, the server lands the org on Community now
    // whatever mode is sent, so there is nothing to choose.
    let mode: DetachMode = "ride_out";
    const kind = detachDialogKind(group.status, hasLive, group.ride_out_available);
    // On a trial nothing has been paid, so the two choices are worded for the trial and its end date (see detachModeCopy).
    const modeCopy = detachModeCopy(group);
    const effects = (
      <EffectsList
        items={[
          msg("billing.group.detach.effects.feeLock"),
          msg("billing.group.detach.effects.connect"),
        ]}
      />
    );
    const ok = await confirm({
      title: msg("billing.group.detach.confirmTitle", { org: org.name }),
      body:
        kind === "pastDue" || kind === "riderInUse" ? (
          <>
            {/* The one outcome, and the fee it brings, stated before the click.
                The rate is the host page's plan_entitlements read. */}
            <p>
              {msg(
                kind === "pastDue"
                  ? communityFeeBps === null
                    ? "billing.group.detach.confirmBodyPastDueNoFee"
                    : "billing.group.detach.confirmBodyPastDue"
                  : communityFeeBps === null
                    ? "billing.group.detach.confirmBodyRiderInUseNoFee"
                    : "billing.group.detach.confirmBodyRiderInUse",
                { org: org.name, fee: communityFeeBps === null ? "" : feeNumber(communityFeeBps, locale) },
              )}
            </p>
            {effects}
          </>
        ) : kind === "choice" ? (
          <>
            <p>{msg("billing.group.detach.mode.question", { org: org.name })}</p>
            <DetachModeChoice
              rideOut={{
                label: msg("billing.group.detach.mode.rideOut.label", { org: org.name }),
                body: msg(modeCopy.rideOut, { org: org.name, date: modeCopy.trialEnd ? billingDate(modeCopy.trialEnd, locale) : "" }),
              }}
              release={{
                label: msg("billing.group.detach.mode.release.label", { org: org.name }),
                body: msg(modeCopy.release, { org: org.name }),
              }}
              onChange={(m) => {
                mode = m;
              }}
            />
            {/* The fee-lock and Connect consequences hold for either mode; the
                plan/seat outcome is stated in the choice itself. */}
            {effects}
          </>
        ) : (
          <>
            <p>{msg("billing.group.detach.confirmBodyImmediate", { org: org.name })}</p>
            {effects}
          </>
        ),
      confirmLabel: msg("billing.group.detach.confirmAction"),
      tone: "danger",
      // Removing an org is destructive and irreversible from the payer's side;
      // the slowest, most deliberate of the three, so type to confirm here too.
      typedName: "CONFIRM",
    });
    if (!ok) return;
    setBusy(true);
    setError(null);
    // Only a bill the server allows a ride-out on had a choice. Every other
    // dialog described Community now, so send release and the intent matches
    // the copy the payer just read (the server degrades such a ride_out to
    // release anyway; this keeps the request honest rather than relying on it).
    const res = await api("/api/billing/group/detach", {
      org_id: org.id,
      mode: kind === "choice" ? mode : "release",
    });
    if (!res.ok) setError(msg(billingErrorKey(res, "billing.group.error")));
    await load();
    setBusy(false);
  }

  return (
    // Test id rather than the heading text: e2e scopes every assertion in
    // billing-groups.spec.ts to this container, and this panel's whole job is
    // wording that is expected to be revised.
    <section data-testid="billing-group-panel" className="card min-w-0 p-5">
      <h2 className="mb-1 text-xs font-semibold uppercase tracking-wide text-purple-600">
        {msg("billing.group.title")}
        <Tip id="billing.groups" className="ml-1 align-middle" small />
        {/* The tip the Add-ons tab carried ("Going past your plan's organisation limit"), kept with the list it is about now that the
            tab is gone. Only where the Contact line under the list asks for more: on a Community bill it would send a payer to our team
            for a place that plan cannot hold. */}
        {facts.needMoreLine === "needMore" && !reduced && <Tip id="billing.addons.extra-org" className="ml-1 align-middle" small />}
      </h2>

      {/* The dunning notice leads, before any number: while adding is paused the figures below are the degraded ones, and the notice says
          why (the Add-ons tab carried it as `capReduced`). */}
      {reduced && (
        <p data-testid="billing-cap-reduced" className="mb-3 mt-2 min-w-0 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
          {msg("billing.group.capReduced")}
        </p>
      )}

      {/* How many organisations are on the bill (the heading above already says "on this bill") and the room it has, in plain words. A closed
          bill (one that takes no organisation) has no room to quote: its listed cap is only the count it holds, and a bill whose adding is
          paused quotes none either: its cap is the degraded one. The paid-for seat is not printed here: see the header comment. */}
      <p data-testid="billing-group-head" className="mb-4 text-sm text-slate-500 tabular-nums">
        {msgPlural("billing.summary.orgs", onBill)}
        {group.accepts_orgs && !reduced && group.max_orgs !== null && (
          <> · {msg("billing.group.capacity", { max: String(group.max_orgs) })}</>
        )}
      </p>

      {trialing ? (
        <p className="mb-4 rounded-xl bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
          {msg("billing.group.trialFree")}
        </p>
      ) : (
        freeSlots > 0 && (
          <p className="mb-4 rounded-xl bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
            {msg("billing.group.freedSlot", { count: String(freeSlots) })}
            <Tip id="billing.freed-slot" className="ml-1 align-middle" />
          </p>
        )
      )}

      <ul className="@container divide-y divide-slate-100 border-y border-slate-100">
        {group.orgs.map((o) => (
          // While the list is narrower than 24rem (a phone, and the half-width column the page has from `md` up to about 1280) the name takes
          // the whole row and the action sits under it: beside the button the name was left 4 characters wide ("Full ..."), or one, so you
          // could not tell which organisation you were about to remove. The name wraps there (`break-words`) instead of truncating, and every
          // box on the chain is `min-w-0` so a 43-character name cannot push the page sideways. From 24rem the row is the single line it always
          // was, the name truncating. A container query, not a viewport one: the list's own width is what decides, and it is not the screen's.
          <li key={o.id} className="flex min-w-0 flex-col items-start gap-1 py-3 @sm:flex-row @sm:items-center @sm:justify-between @sm:gap-3">
            <span className="flex min-w-0 max-w-full items-start gap-2 @sm:items-center">
              <Building2 className="mt-0.5 h-4 w-4 shrink-0 text-slate-400 @sm:mt-0" aria-hidden />
              <span className="min-w-0 break-words text-sm text-slate-800 @sm:truncate">{o.name}</span>
              {o.status === "suspended" && (
                // Suspension is moderation, not billing: the slot is still paid
                // for. Saying so here stops "why am I being charged for it".
                <span className="badge bg-amber-100 text-amber-700">
                  {msg("billing.group.suspended")}
                </span>
              )}
            </span>
            {/* Deliberately quiet. Bordered buttons on every row made the
                remove action the loudest thing in a panel whose job is to tell
                you what you are paying for — three outlined boxes stacked down
                the card, competing with the counts above them. The action is
                secondary and slightly destructive; it should be findable, not
                offered. */}
            <button
              type="button"
              onClick={() => void detach(o)}
              disabled={busy}
              className="inline-flex shrink-0 items-center gap-1 rounded-lg px-2 py-1 text-sm text-slate-500 transition max-md:min-h-11 hover:bg-slate-100 hover:text-slate-700 focus-visible:ring-2 focus-visible:ring-purple-300 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <X className="h-4 w-4" aria-hidden />
              {msg("billing.group.remove")}
            </button>
          </li>
        ))}
      </ul>

      {/* While adding is paused and the bill is full, nothing sits under this heading (the notice above speaks, the cap sentence and the
          places-left line are not drawn), so the heading goes with them rather than hang over an empty block. */}
      {!(reduced && atCap && blocked.length === 0 && !footer) && (
        <div className="mt-4">
          <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">
            {msg("billing.group.add")}
            <Tip id="billing.extra-org" className="ml-1 align-middle" small />
          </p>

          {atCap ? (
            // While adding is paused the cap quoted here is the degraded one ("covers 1 organisation" on a Pro bill of three), so the notice
            // above speaks instead and this sentence is not drawn.
            reduced ? null : (
              <p className="text-sm text-slate-500">
                {/* The remedy differs by plan (v17 gap #293): Pro asks our team for
                    an extra place (the Contact link the page draws under this list),
                    Community must upgrade first. Which sentence that is, is decided
                    in billing-group-view.ts, where it can be tested. The cap-quoting ones are plural bases: "covers 1 organisation" reads
                    right for a plan whose cap is one. */}
                {atCapKey === "billing.group.closed"
                  ? msg(atCapKey)
                  : msgPlural(atCapKey, group.max_orgs ?? 0, { max: String(group.max_orgs) })}
              </p>
            )
          ) : candidates.length === 0 && blocked.length === 0 ? (
            // Not an error and not a dead control: there is simply nothing of
            // theirs to move, and the sentence says what would make one appear.
            <p className="text-sm text-slate-500">{msg("billing.group.noCandidates")}</p>
          ) : (
            <ul className="flex flex-wrap gap-2">
              {candidates.map((o) => (
                <li key={o.id}>
                  <button
                    type="button"
                    onClick={() => void attach(o)}
                    disabled={busy}
                    className="btn btn-secondary text-sm"
                  >
                    <Plus className="mr-1 h-4 w-4" aria-hidden />
                    {o.name}
                  </button>
                </li>
              ))}
            </ul>
          )}

          {/* Organisations that cannot move yet. Stated, not silently dropped:
              the payer knows they own it and would go looking for why it is
              missing, and the server's 409 would otherwise arrive only after
              they had agreed to a charge. */}
          {blocked.length > 0 && (
            <ul className="mt-3 flex flex-col gap-2">
              {blocked.map((o) => (
                <li
                  key={o.id}
                  className="rounded-xl bg-slate-50 px-4 py-3 text-sm text-slate-600"
                >
                  {msg("billing.group.blocked", { org: o.name })}
                </li>
              ))}
            </ul>
          )}

          {footer && <div className="mt-3 min-w-0">{footer}</div>}
        </div>
      )}

      {/* An incoming offer — a bill someone wants to hand to YOU — is surfaced
          by <IncomingTransferOffers> on the billing page instead, mounted
          unconditionally so a non-payer RECIPIENT sees it (this panel is
          payer-only). Kept out of here so a payer never reads it twice. */}

      {/* Hand the whole bill to someone else. Separated by a rule because it is
          a different kind of act from moving one organisation: it changes who
          pays for all of them, and it is the only control here that leaves the
          payer with nothing. */}
      <div className="mt-5 border-t border-slate-100 pt-4">
        <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">
          {msg("billing.group.transfer.title")}
        </p>

        {outgoing.length > 0 ? (
          // An outstanding offer is a live claim on this subscription, so it is
          // shown and withdrawable rather than left invisible until it lapses.
          <ul className="flex flex-col gap-2">
            {outgoing.map((o) => (
              <li
                key={o.setup_intent_id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-amber-50 px-4 py-3 text-sm text-amber-900"
              >
                <span>
                  {msg("billing.group.transfer.pending", {
                    person:
                      recipients.find((r) => r.id === o.to_user_id)?.name ??
                      msg("billing.group.transfer.someone"),
                  })}
                </span>
                <button
                  type="button"
                  onClick={() => void revoke(o.setup_intent_id)}
                  disabled={busy}
                  className="rounded-lg px-2 py-1 text-sm font-medium text-amber-900 underline underline-offset-2 transition hover:bg-amber-100 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {msg("billing.group.transfer.withdraw")}
                </button>
              </li>
            ))}
          </ul>
        ) : recipients.length === 0 ? (
          <p className="text-sm text-slate-500">{msg("billing.group.transfer.noRecipients")}</p>
        ) : (
          <>
            <p className="mb-2 text-sm text-slate-500">
              {msg(transferExplainerKey(hasLive))}
            </p>
            <ul className="flex flex-wrap gap-2">
              {recipients.map((r) => (
                <li key={r.id}>
                  <button
                    type="button"
                    onClick={() => void offer(r)}
                    disabled={busy}
                    className="btn btn-ghost text-sm"
                  >
                    {r.name}
                    <span className="ml-1 text-slate-400">· {r.via}</span>
                  </button>
                </li>
              ))}
            </ul>
          </>
        )}
      </div>

      {error && (
        <p role="alert" className="mt-4 rounded-xl bg-red-50 px-4 py-3 text-sm text-red-700">
          {error}
        </p>
      )}
    </section>
  );
}
