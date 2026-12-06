"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { ApiError, api } from "@/lib/client";
import { useMsg, useMsgPlural } from "@/components/i18n/dict-provider";
import { asCurrency, formatMinor } from "@/lib/currency";
import { attachNeedsPreview, attachRefusalKey } from "@/lib/billing-group-view";
import { planSellsExtraOrg } from "@/lib/org-addon-plans";
import { planLabel } from "@/lib/plan-label";
import { contactHref } from "@/lib/contact";
import type { MessageKey } from "@/lib/messages";

/** A billing group the creator pays for, as returned by GET /api/billing/groups
 *  (payer-gated). Only the fields this form reads are modelled here. */
export interface CreateOrgGroup {
  id: string;
  plan_key: string;
  status: string;
  cancel_at_period_end: boolean;
  has_live_subscription: boolean;
  /** The server's `groupAcceptsOrgs`. False for a paid
   *  plan with no live subscription — a ride-out or a staff comp — which the
   *  server refuses to add any organisation to. The form reads this; it never
   *  re-derives the rule. */
  accepts_orgs: boolean;
  /** The server's `nextAttachOnPaidPlace`: the next organisation lands on a
   *  paid extra-organisation place that is bought and unused, so attaching it
   *  costs nothing more. */
  next_attach_on_paid_place: boolean;
  max_orgs: number | null;
  orgs: { id: string; name?: string | null; slug?: string | null }[];
}

/**
 * The bills this form may offer at all. A bill closed to attach is not shown,
 * not even disabled: unlike a full or overdue bill, nothing the payer can do to
 * it opens it again, so a dimmed row would only advertise a dead end.
 */
function offerableGroups(groups: CreateOrgGroup[]): CreateOrgGroup[] {
  return groups.filter((g) => g.accepts_orgs);
}

type BillChoice = "separate" | "add";
/** `previewAttachCharge`'s answer: the amount, WHEN it is paid — at the click
 *  on a yearly bill, on the next invoice on a monthly one — and the moment it was priced at, which the create echoes so the
 *  charge is this figure. */
type PreviewAmount = {
  amount_minor: number;
  currency: string;
  timing: "now" | "next_invoice";
  proration_date?: number;
};

/**
 * What the form knows about the price of adding to the picked bill.
 *
 *  - `no_charge`: the attach cannot charge, whatever a preview would say — no
 *    live subscription, a trial, or a paid extra place bought and unused —
 *    so no price is asked for (`attachNeedsPreview`).
 *  - `loading` / `failed`: a price IS owed and is not known. The payer is
 *    never shown the free wording for either, and cannot submit: on a yearly
 *    bill the click charges the card, and they have not been told how much.
 *  - `priced`: the server's answer — a figure, or null for a freed paid slot.
 */
export type AttachPriceRead =
  | { kind: "no_charge"; reason: "no_bill" | "trial" | "paid_place" }
  | { kind: "loading" }
  | { kind: "failed" }
  | { kind: "priced"; preview: PreviewAmount | null };

/** A price that is owed and not known: submit waits for it. */
export function priceBlocksSubmit(price: AttachPriceRead | null): boolean {
  return price?.kind === "loading" || price?.kind === "failed";
}
type Msg = (key: MessageKey, vars?: Record<string, string | number>) => string;
/** Plural selection in the reader's locale (`useMsgPlural`): Intl.PluralRules picks `key.one` / `key.other` by `count`. */
export type MsgPlural = (key: string, count: number, vars?: Record<string, string | number>) => string;

/** "Need more than N organisations? Contact us", the noun in the form N takes in the reader's language ("more than 1 organisation"
 *  in English and French alike — fr's `one` covers 0 and 1). One sentence, shared by the picker row and the shut-picker offer. */
export function contactCta(msgPlural: MsgPlural, n: number): string {
  return msgPlural("orgNew.bill.contactCta", n);
}

/**
 * Whether a group can take one more organisation right now — a client mirror of
 * the server's `attachOrgToGroup` gates. An ineligible group is still shown (the
 * payer owns it and would go looking for why it is missing), just disabled with
 * the reason the server would give. A community group has `max_orgs === 1` and
 * one org, so it always reads `Full` and never offers itself. A group CLOSED to
 * attach (`accepts_orgs: false`) never reaches this: `offerableGroups` drops it
 * on load, because no reason on it is one the payer could act on.
 */
export function eligibility(
  g: CreateOrgGroup,
  msg: Msg,
): { eligible: boolean; reason?: string; contactHref?: string } {
  if (g.status === "past_due")
    return { eligible: false, reason: msg("orgNew.bill.reasonPastDue") };
  if (g.cancel_at_period_end)
    return { eligible: false, reason: msg("orgNew.bill.reasonCancelling") };
  if (g.status !== "active" && g.status !== "trialing")
    return { eligible: false, reason: msg("orgNew.bill.reasonInactive") };
  if (g.max_orgs !== null && g.orgs.length >= g.max_orgs)
    return {
      eligible: false,
      reason: msg("orgNew.bill.reasonFull"),
      // Only the FULL refusal offers a way forward, and only on a plan that
      // holds extra organisation places: those are arranged by our team,
      // so the way is the
      // contact page. A public page, so no membership decides whether the link
      // can be followed. The three refusals above are ordered first on
      // purpose: a declining card or a bill winding down is not fixed by more
      // places on it. A Community bill (`max_orgs: 1`, always full) gets no
      // link: the way past it is an upgrade.
      contactHref: planSellsExtraOrg(g.plan_key) ? contactHref("more-orgs") : undefined,
    };
  return { eligible: true };
}

/**
 * The submit button's label — the one place the exact money moving is stated.
 * Separate → the plain create label; adding to a paid bill → the previewed
 * charge with its timing ("Create & add — $63.99 charged now" on a yearly bill,
 * "Create & add — $6.99 on your next invoice" on a monthly one); onto a paid
 * extra place → "no extra charge"; a free move (a freed paid slot, a trial, a
 * bill with no live subscription yet) → the price-less variant. A price still
 * loading, or one that could not be read, never reads as free.
 */
export function submitLabel(args: {
  choice: BillChoice;
  price: AttachPriceRead | null;
  msg: Msg;
}): string {
  const { choice, price, msg } = args;
  if (choice === "separate") return msg("orgNew.create");
  if (price?.kind === "loading") return msg("orgNew.createAndAddChecking");
  if (price?.kind === "failed") return msg("orgNew.createAndAddPriceUnknown");
  if (price?.kind === "no_charge" && price.reason === "paid_place") return msg("orgNew.createAndAddPaidPlace");
  const figure = price?.kind === "priced" ? price.preview : null;
  if (figure)
    return msg(figure.timing === "now" ? "orgNew.createAndAddNow" : "orgNew.createAndAddNextInvoice", {
      amount: formatMinor(figure.amount_minor, asCurrency(figure.currency)),
    });
  return msg("orgNew.createAndAddFree");
}

/**
 * A recognisable name for a bill in the picker: the FIRST organisation on it
 * plus a count of the rest — never the whole join.
 *
 * Joining every name is unbounded in a place that has to fit. The archetypal
 * customer for this entire feature is a 5/5 Pro bill, and five real names join
 * to ~119 characters — three wrapped lines at 375px once the offer interpolates
 * the label into a sentence. The picker ROW has always capped with `truncate`;
 * the offer's sentence cannot, so the cap belongs in the label itself and both
 * surfaces get it.
 *
 * Falls back to the plan when every organisation has lost its name.
 */
function groupLabel(g: CreateOrgGroup, msg: Msg): string {
  const names = g.orgs.map((o) => o.name).filter((n): n is string => Boolean(n));
  if (names.length === 0) return g.plan_key;
  const rest = names.length - 1;
  if (rest === 0) return names[0];
  // Not `usePlural`: it throws outside a `DictProvider`, and this island is
  // rendered without one. That is safe here rather than a shortcut — `rest` is
  // never 0 on this branch, and all four shipped locales (en/es/fr/nl) put the
  // one/other boundary at exactly 1, so the ternary IS the plural rule for
  // every locale this product has. A locale with a dual/paucal form would need
  // the real `Intl.PluralRules` path.
  return msg(rest === 1 ? "orgNew.bill.andMore.one" : "orgNew.bill.andMore.other", {
    name: names[0],
    count: rest,
  });
}

/**
 * The way forward for the state where the picker itself is unreachable (v17 gap
 * #293 review): the contact page, once per distinct cap among the FULL bills
 * whose plan holds extra organisation places.
 *
 * The picker's rows only render under `choice === "add"`, and the toggle that
 * sets it is disabled while no bill has an open slot. So the payer this is for —
 * ONE Pro bill at 5/5 — could never open the list the link lives in, and met
 * "No eligible bills" with no way forward. When nothing is eligible the link is
 * therefore offered next to that sentence instead.
 *
 * One entry per CAP, not per bill: every link goes to the same page, so two
 * bills full at the same cap would otherwise put the same sentence on screen
 * twice. Empty whenever at least one bill IS eligible: the rows are reachable
 * then and carry their own links.
 */
export function fullBillOffers(groups: CreateOrgGroup[], msg: Msg): { n: number; href: string }[] {
  if (groups.some((g) => eligibility(g, msg).eligible)) return [];
  const offers: { n: number; href: string }[] = [];
  for (const g of groups) {
    const { contactHref: href } = eligibility(g, msg);
    // A full bill has a finite cap (`eligibility`'s FULL branch needs one).
    if (!href || g.max_orgs === null) continue;
    if (!offers.some((o) => o.n === g.max_orgs)) offers.push({ n: g.max_orgs, href });
  }
  return offers;
}

/**
 * One bill in the picker: the selectable card, plus — when the bill is full and
 * its plan holds extra organisation places — a link to the contact page.
 *
 * Hookless and exported so the RENDERED branch is testable. The form itself
 * only draws this list after an effect fetches the groups, which the node-env
 * test environment never runs; without this seam the link's condition would be
 * pinned by nothing, and rendering it unconditionally (on a Community bill, on
 * an overdue one) would pass every suite.
 *
 * The link sits OUTSIDE the row button, not next to the reason pill inside it,
 * for two reasons that both make it dead on arrival otherwise: an anchor inside
 * a button is not valid HTML, and a `disabled` button — which every row
 * carrying this link is — swallows pointer events for its whole subtree.
 */
export function BillRow({
  g,
  msg,
  msgPlural,
  selectedId,
  onPick,
}: {
  g: CreateOrgGroup;
  msg: Msg;
  /** Passed in rather than read with a hook, so the row stays hookless (the island tests expand it as a plain function). */
  msgPlural: MsgPlural;
  selectedId: string;
  onPick: (id: string) => void;
}) {
  const { eligible, reason, contactHref: contact } = eligibility(g, msg);
  const on = eligible && selectedId === g.id;
  return (
    <li className="space-y-0.5">
      <button
        type="button"
        onClick={() => onPick(g.id)}
        disabled={!eligible}
        aria-pressed={on}
        className={`flex w-full items-center gap-3 rounded-2xl border p-3.5 text-left transition disabled:cursor-not-allowed ${
          on
            ? "border-purple-300 bg-purple-50/70 ring-1 ring-purple-200"
            : eligible
              ? "border-slate-200 hover:border-purple-200"
              : "border-slate-200 opacity-60"
        }`}
      >
        <span
          className={`grid h-4 w-4 flex-none place-items-center rounded-full border ${
            on ? "border-purple-600" : "border-slate-300"
          }`}
        >
          {on && <span className="h-2 w-2 rounded-full bg-purple-600" />}
        </span>
        <span className="min-w-0 flex-1">
          <span
            id={`bill-name-${g.id}`}
            className="block truncate text-sm font-medium text-slate-900"
          >
            {groupLabel(g, msg)}
          </span>
          <span className="block text-xs text-slate-500">
            {planLabel(g.plan_key)} · {g.orgs.length}/{g.max_orgs ?? "∞"}
          </span>
        </span>
        {!eligible && (
          <span className="flex-none rounded-full bg-slate-100 px-2 py-0.5 text-xs font-semibold text-slate-500">
            {reason}
          </span>
        )}
      </button>
      {/* Indented to the row's text column so it reads as this bill's way out,
          and at full opacity — the card is dimmed because it cannot be picked,
          but this is the one live action on it. */}
      {/* A plain anchor, not the console Link: the contact page is a marketing
          page outside the console, so a full navigation is the right one. */}
      {contact && g.max_orgs !== null && (
        <a
          href={contact}
          // Several full bills would otherwise put several identically-named
          // links on one page. The bill's own name describes each without a
          // second sentence to translate.
          aria-describedby={`bill-name-${g.id}`}
          className="inline-flex rounded-sm py-1.5 pl-[2.625rem] text-xs font-semibold text-purple-700 underline decoration-purple-300 underline-offset-2 hover:text-purple-800 hover:decoration-purple-500"
        >
          {contactCta(msgPlural, g.max_orgs)}
        </a>
      )}
    </li>
  );
}

/** Create an organization; the creator becomes its owner. Slug is automatic. */
/** Where a successful create lands when the visitor asked for nowhere in
 *  particular. Named so the "no destination" default is one value, not three
 *  string literals that can drift apart. */
const DEFAULT_DESTINATION = "/dashboard";

export function CreateOrgForm({
  next = null,
}: {
  /** Where the org-less bounce was originally headed, ALREADY VALIDATED by
   *  `safeNextPath` on the server (`newOrgDestination`, page-auth.ts). It is
   *  validated there and only there on purpose: this is a client island and
   *  `safeNextPath` lives in `@/lib/auth`, a server module whose import would
   *  break the build — and a second, client-side copy of an origin check is
   *  exactly the "two answers to one question" W1.5's open redirect came out
   *  of. `null` (the default) means today's behaviour: the board. */
  next?: string | null;
}) {
  const msg = useMsg();
  const msgPlural = useMsgPlural();
  const router = useRouter();
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // Terminal success-with-caveat: the org was created but couldn't join the
  // chosen bill. It is on its own bill, so a second submit would only create a
  // duplicate — we withhold the create button and offer navigation instead.
  const [done, setDone] = useState(false);

  // Billing choice state. `groups === null` = not yet loaded; the fieldset is
  // withheld until we know whether the creator owns any bill at all.
  const [groups, setGroups] = useState<CreateOrgGroup[] | null>(null);
  const [choice, setChoice] = useState<BillChoice>("separate");
  const [selectedId, setSelectedId] = useState<string>("");
  const [price, setPrice] = useState<AttachPriceRead | null>(null);
  // Which price read is current. A pick bumps it, so an answer for a bill the
  // payer has since moved off (or a slower, older answer for the same bill)
  // lands on nothing.
  const priceRead = useRef(0);

  useEffect(() => {
    let live = true;
    void (async () => {
      try {
        const res = await fetch("/api/billing/groups");
        const json = (await res.json().catch(() => ({}))) as {
          ok?: boolean;
          data?: CreateOrgGroup[];
        };
        if (live) setGroups(json.ok ? offerableGroups(json.data ?? []) : []);
      } catch {
        if (live) setGroups([]);
      }
    })();
    return () => {
      live = false;
    };
  }, []);

  const eligibleGroups = (groups ?? []).filter((g) => eligibility(g, msg).eligible);
  const offers = fullBillOffers(groups ?? [], msg);
  const selectedGroup = (groups ?? []).find((g) => g.id === selectedId) ?? null;
  const attaching = choice === "add" && !!selectedGroup;

  /** Read the price of adding to `group`. A bill whose attach cannot charge
   *  skips the round trip; otherwise the previous answer is cleared at once,
   *  so the button never shows another bill's figure while this one loads. */
  async function loadPreview(group: CreateOrgGroup) {
    const read = ++priceRead.current;
    const hasLive = group.has_live_subscription;
    const trialing = group.status === "trialing";
    const onPaidPlace = group.next_attach_on_paid_place;
    if (!attachNeedsPreview({ hasLive, trialing, onPaidPlace })) {
      setPrice({
        kind: "no_charge",
        reason: !hasLive ? "no_bill" : trialing ? "trial" : "paid_place",
      });
      return;
    }
    setPrice({ kind: "loading" });
    let next: AttachPriceRead;
    try {
      const res = await fetch("/api/billing/group/attach/preview", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ subscription_id: group.id }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        data?: { preview?: PreviewAmount | null };
      };
      next =
        res.ok && json.ok !== false
          ? { kind: "priced", preview: json.data?.preview ?? null }
          : { kind: "failed" };
    } catch {
      next = { kind: "failed" };
    }
    if (read === priceRead.current) setPrice(next);
  }

  function chooseAdd() {
    setChoice("add");
    const first = eligibleGroups[0];
    if (first) {
      setSelectedId(first.id);
      void loadPreview(first);
    }
  }

  function chooseSeparate() {
    setChoice("separate");
    priceRead.current++;
    setPrice(null);
  }

  function pickGroup(id: string) {
    setSelectedId(id);
    const g = (groups ?? []).find((x) => x.id === id);
    if (g) void loadPreview(g);
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    // The org is created on the FIRST submit; once created (busy or done), a
    // resubmit — including Enter in the name field while the button is hidden —
    // must not POST again and create a duplicate.
    if (busy || done) return;
    if (attaching && priceBlocksSubmit(price)) return;
    setError(null);
    setNotice(null);
    setBusy(true);
    try {
      const data = await api<{ attach?: { ok: boolean; reason?: string; code?: string } }>(
        "/api/orgs",
        {
          method: "POST",
          json: {
            name,
            attachToGroupId: attaching ? selectedGroup!.id : undefined,
            // The moment the stated figure was priced at, so the charge is it.
            attachProrationDate:
              attaching && price?.kind === "priced" ? price.preview?.proration_date : undefined,
          },
        },
      );
      if (data.attach?.ok === false) {
        // The org was still created — attaching it to the bill is the part that
        // failed. Say so plainly and stay on the page so the message is read,
        // rather than routing away and losing it.
        // A refusal with a code (a declined yearly charge; a raise taken with
        // the organisation not added) is read in the payer's own language, not
        // the server's.
        const key = attachRefusalKey(data.attach.code);
        const reason = key ? msg(key) : (data.attach.reason ?? "");
        setNotice(msg("orgNew.attachFailed", { reason }));
        // The org exists on its own bill; block any re-submit that would
        // duplicate it. The page now offers navigation, not another create.
        setDone(true);
        setBusy(false);
        return;
      }
      // The one place the destination contract pays off: an org-less visitor
      // who was on their way to `/settings?tab=account&email_change=success`
      // now finishes onboarding and lands back on the outcome they came for,
      // instead of a board that never mentions it.
      router.push(next ?? DEFAULT_DESTINATION);
      router.refresh();
    } catch (err) {
      // The priced moment expired while the form was open: the server refused
      // BEFORE creating anything, so the payer reads why, the price is checked
      // again, and the same button sends again at the new figure.
      if (err instanceof ApiError && err.code === "preview_expired" && attaching && selectedGroup) {
        setError(msg("billing.group.attach.previewExpired"));
        setBusy(false);
        void loadPreview(selectedGroup);
        return;
      }
      setError(err instanceof Error ? err.message : msg("orgNew.failed"));
      setBusy(false);
    }
  }

  const showBilling = (groups?.length ?? 0) > 0;

  return (
    <form onSubmit={submit} className="card space-y-6 p-6">
      <label className="block">
        <span className="label">{msg("orgNew.nameLabel")}</span>
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder={msg("orgNew.namePlaceholder")}
          className="input"
          autoFocus
        />
        <span className="mt-1 block text-xs text-slate-400">
          {msg("orgNew.renameHint")}
        </span>
      </label>

      {showBilling && (
        <fieldset className="space-y-3">
          <legend className="mb-2 text-xs font-semibold uppercase tracking-wide text-purple-600">
            {msg("orgNew.bill.legend")}
          </legend>

          {/* Segmented choice: its own bill (default) vs join one the creator
              already pays for. The "add" side is disabled when no bill of the
              creator's can take another organisation. */}
          <div className="grid grid-cols-2 gap-1 rounded-xl bg-slate-100 p-1">
            <button
              type="button"
              onClick={chooseSeparate}
              aria-pressed={choice === "separate"}
              className={`rounded-lg px-3 py-2 text-sm font-medium transition ${
                choice === "separate"
                  ? "bg-white text-purple-700 shadow-sm"
                  : "text-slate-600 hover:text-slate-800"
              }`}
            >
              {msg("orgNew.bill.separate")}
            </button>
            <button
              type="button"
              onClick={chooseAdd}
              disabled={eligibleGroups.length === 0}
              aria-pressed={choice === "add"}
              className={`rounded-lg px-3 py-2 text-sm font-medium transition disabled:cursor-not-allowed disabled:opacity-50 ${
                choice === "add"
                  ? "bg-white text-purple-700 shadow-sm"
                  : "text-slate-600 hover:text-slate-800"
              }`}
            >
              {msg("orgNew.bill.addToExisting")}
            </button>
          </div>

          {choice === "separate" && (
            <p className="px-1 text-xs text-slate-500">
              {msg("orgNew.bill.separateHint")}
            </p>
          )}

          {eligibleGroups.length === 0 && (
            <div className="space-y-1.5">
              <p className="px-1 text-xs text-slate-400">
                {msg("orgNew.bill.noneEligible")}
              </p>
              {/* The picker below cannot be opened in this state, so this is the
                  only place the way forward can be offered. A plain anchor: the
                  contact page is outside the console. */}
              {offers.length > 0 && (
                <ul className="space-y-0.5">
                  {offers.map(({ n, href }) => (
                    <li key={n}>
                      <a
                        href={href}
                        className="inline-block rounded-sm px-1 py-1.5 text-xs font-semibold text-purple-700 underline decoration-purple-300 underline-offset-2 hover:text-purple-800 hover:decoration-purple-500"
                      >
                        {contactCta(msgPlural, n)}
                      </a>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}

          {choice === "add" && (
            <div className="space-y-2">
              <p className="px-1 text-xs text-emerald-700">
                {msg("orgNew.bill.addToExistingHint")}
              </p>
              <ul className="space-y-2">
                {(groups ?? []).map((g) => (
                  <BillRow
                    key={g.id}
                    g={g}
                    msg={msg}
                    msgPlural={msgPlural}
                    selectedId={selectedId}
                    onPick={pickGroup}
                  />
                ))}
              </ul>

              {attaching && price?.kind === "failed" && (
                <p className="px-1 text-sm text-amber-800">
                  {msg("orgNew.bill.previewFailed")}{" "}
                  <button
                    type="button"
                    onClick={() => void loadPreview(selectedGroup!)}
                    className="rounded-sm font-semibold text-purple-700 underline decoration-purple-300 underline-offset-2 hover:text-purple-800"
                  >
                    {msg("orgNew.bill.previewRetry")}
                  </button>
                </p>
              )}

              {attaching && price?.kind === "priced" && price.preview && (
                <p className="px-1 text-sm font-medium text-emerald-700">
                  {msg(price.preview.timing === "now" ? "orgNew.bill.chargeNow" : "orgNew.bill.chargeNextInvoice", {
                    amount: formatMinor(
                      price.preview.amount_minor,
                      asCurrency(price.preview.currency),
                    ),
                  })}
                  <span className="ml-1 font-normal text-slate-500">
                    · {msg("orgNew.bill.thenPerExtra")}
                  </span>
                </p>
              )}
            </div>
          )}
        </fieldset>
      )}

      {notice && (
        <p className="rounded-xl bg-amber-50 px-4 py-3 text-sm text-amber-800">
          {notice}
        </p>
      )}

      {error && (
        <p className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-600">
          {error}
        </p>
      )}

      {done ? (
        <button
          type="button"
          onClick={() => {
            // Stays on the board even when a `next` was carried, and that is
            // deliberate: this button only appears in the attach-FAILED state,
            // its label is `orgNew.continueToBoard` — copy that names the
            // board — and sending it somewhere else would make the label lie.
            // Re-pointing it would also need a new string in all four locale
            // dictionaries plus a `gen-keys` regen, which is not this task's
            // scope. The success path above is the one that honours `next`.
            router.push(DEFAULT_DESTINATION);
            router.refresh();
          }}
          className="btn btn-primary w-full py-2.5"
        >
          {msg("orgNew.continueToBoard")}
        </button>
      ) : (
        <button
          disabled={busy || name.trim().length < 1 || (attaching && priceBlocksSubmit(price))}
          className="btn btn-primary w-full py-2.5"
        >
          {busy
            ? msg("orgNew.creating")
            : submitLabel({ choice, price: attaching ? price : null, msg })}
        </button>
      )}
    </form>
  );
}
