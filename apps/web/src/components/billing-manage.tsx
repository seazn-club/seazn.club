"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import {
  AddressElement,
  Elements,
  PaymentElement,
  useElements,
  useStripe,
} from "@stripe/react-stripe-js";
import { stripeAppearance, stripePromise } from "@/lib/stripe-browser";
import { useConfirm } from "@/components/ui/confirm-provider";
import { useLocaleOrDefault, useMsg } from "@/components/i18n/dict-provider";
import { asCurrency, formatMinor } from "@/lib/currency";
import { planLabel } from "@/lib/plan-label";
import { orgScopeHeaders } from "@/lib/org-scope";
import { billingDate } from "@/lib/billing-date";
import { billingErrorKey, readBillingRefusal, type BillingRefusal } from "@/lib/billing-error";
import {
  TAX_ID_TYPES,
  type IntervalPreview,
  type PaymentMethodRow,
  type TaxIdRow,
} from "@/lib/billing-manage";

/**
 * In-app billing management (v3/11) — the client half of the portal
 * replacement. Card entry stays inside Stripe's PaymentElement iframe (SAQ A);
 * everything else is our UI hitting the /api/billing/* manage routes, then
 * router.refresh() so the server components re-read Stripe.
 */

/** What `post` hands back: the answered body, or, for any refusal, only what a screen needs to CHOOSE a sentence (`billingErrorKey`).
 *  The server's own sentence is not on a refusal: it is logged (`readBillingRefusal`) and never rendered (Task 15). */
type PostResult =
  | { ok: true; status: number | null; data?: { client_secret?: string; requires_action?: boolean } }
  | ({ ok: false } & BillingRefusal);

async function post(path: string, body?: unknown): Promise<PostResult> {
  const res = await fetch(path, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      // WHICH organisation this write is for, from the console URL on
      // screen rather than the `seazn_org` cookie the route would otherwise
      // read — that cookie lags a navigation by one client effect, so a save
      // made inside the window landed on the PREVIOUS billing group (v17 gap
      // #334).
      ...orgScopeHeaders(),
    },
    body: JSON.stringify(body ?? {}),
  });
  // A body that is not JSON (a gateway's 502 page) is a refusal like any other, not a throw out of the click handler.
  const json = await res.json().catch(() => ({}));
  if (json?.ok === true) return { ...json, status: typeof res.status === "number" ? res.status : null };
  return { ok: false, ...readBillingRefusal(path, res, json) };
}

function fmtDate(iso: string | null, locale: string) {
  return iso ? billingDate(iso, locale) : null;
}

const BRAND_LABEL: Record<string, string> = {
  visa: "Visa",
  mastercard: "Mastercard",
  amex: "American Express",
  discover: "Discover",
};

// ---------------------------------------------------------------------------
// Payment methods
// ---------------------------------------------------------------------------

export function PaymentMethodsManager({
  methods,
  autoOpen = false,
}: {
  methods: PaymentMethodRow[];
  autoOpen?: boolean;
}) {
  const msg = useMsg();
  const router = useRouter();
  const [adding, setAdding] = useState(autoOpen && methods.length === 0);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function act(path: string, body: unknown, id: string) {
    setBusy(id);
    setError(null);
    const data = await post(path, body);
    if (!data.ok) setError(msg(billingErrorKey(data, "billing.error.generic")));
    setBusy(null);
    router.refresh();
  }

  return (
    <div>
      {methods.length === 0 && !adding && (
        <p className="text-sm text-slate-500">
          No card on file yet — invoices can’t be paid automatically.
        </p>
      )}

      <ul className="space-y-2">
        {methods.map((pm) => (
          <li
            key={pm.id}
            data-testid="card-row"
            data-default={pm.isDefault ? "true" : "false"}
            className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 px-4 py-3"
          >
            <div className="text-sm">
              <span className="font-medium text-slate-800 capitalize">
                {BRAND_LABEL[pm.brand] ?? pm.brand}
              </span>{" "}
              <span className="text-slate-600">•••• {pm.last4}</span>
              <span className="ml-2 text-xs text-slate-500">
                expires {String(pm.expMonth).padStart(2, "0")}/{pm.expYear}
              </span>
              {pm.isDefault && (
                <span className="badge ml-2 bg-purple-100 text-purple-700">default</span>
              )}
            </div>
            {!pm.isDefault && (
              <div className="flex gap-2">
                <button
                  className="btn btn-ghost text-xs"
                  disabled={busy !== null}
                  onClick={() =>
                    act("/api/billing/default-payment-method", { payment_method_id: pm.id }, pm.id)
                  }
                >
                  {busy === pm.id ? "Saving…" : "Make default"}
                </button>
                <button
                  className="btn btn-ghost text-xs text-red-600"
                  disabled={busy !== null}
                  onClick={() =>
                    act("/api/billing/remove-payment-method", { payment_method_id: pm.id }, pm.id)
                  }
                >
                  Remove
                </button>
              </div>
            )}
          </li>
        ))}
      </ul>

      {error && <p className="mt-2 text-xs text-red-500">{error}</p>}

      {adding ? (
        <AddCardForm onClose={() => setAdding(false)} />
      ) : (
        <button className="btn btn-primary mt-3" onClick={() => setAdding(true)}>
          {methods.length === 0 ? "Add card" : "Add another card"}
        </button>
      )}
    </div>
  );
}

/** What the card section shows when the live read of the saved cards failed: the cards are unknown, which is not "no card on file", so
 *  there is no list and no Add button, only the reason and a way to read them again (the page re-renders on the server). */
export function CardsUnavailableNotice() {
  const msg = useMsg();
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  return (
    <div
      data-testid="cards-unavailable"
      role="alert"
      className="flex flex-wrap items-center gap-3 rounded-xl bg-amber-50 px-4 py-3"
    >
      <p className="min-w-0 grow basis-48 text-sm text-amber-800 [overflow-wrap:anywhere]">{msg("billing.cardsUnavailable")}</p>
      <button
        type="button"
        className="btn btn-ghost text-sm"
        data-testid="cards-unavailable-retry"
        disabled={pending}
        onClick={() => startTransition(() => router.refresh())}
      >
        {msg("billing.cardsRetry")}
      </button>
    </div>
  );
}

/** Fetches a SetupIntent, then mounts PaymentElement with its client_secret. */
function AddCardForm({ onClose }: { onClose: () => void }) {
  const msg = useMsg();
  const [clientSecret, setClientSecret] = useState<string | null>(null);
  // What went wrong, not the sentence: the effect runs once, and the sentence is chosen at render from the live dictionary.
  const [failure, setFailure] = useState<BillingRefusal | null>(null);

  useEffect(() => {
    let alive = true;
    post("/api/billing/setup-intent").then((data) => {
      if (!alive) return;
      if (data.ok && data.data?.client_secret) setClientSecret(data.data.client_secret);
      else setFailure(data);
    });
    return () => {
      alive = false;
    };
  }, []);

  if (failure) return <p className="mt-3 text-xs text-red-500">{msg(billingErrorKey(failure, "billing.error.cardSetup"))}</p>;
  if (!clientSecret) return <p className="mt-3 text-sm text-slate-500">Loading secure card form…</p>;

  return (
    <div className="mt-4 rounded-xl border border-purple-200 bg-purple-50/40 p-4">
      <Elements stripe={stripePromise} options={{ clientSecret, appearance: stripeAppearance }}>
        <AddCardInner onClose={onClose} />
      </Elements>
    </div>
  );
}

function AddCardInner({ onClose }: { onClose: () => void }) {
  const msg = useMsg();
  const stripe = useStripe();
  const elements = useElements();
  const router = useRouter();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save() {
    if (!stripe || !elements) return;
    setSaving(true);
    setError(null);
    // Cards only, so no redirect methods; 3DS opens Stripe.js's in-page modal.
    const result = await stripe.confirmSetup({
      elements,
      confirmParams: { return_url: window.location.href },
      redirect: "if_required",
    });
    if (result.error) {
      setError(result.error.message ?? "Card could not be saved");
      setSaving(false);
      return;
    }
    const data = await post("/api/billing/default-payment-method", {
      setup_intent_id: result.setupIntent.id,
    });
    if (!data.ok) {
      setError(msg(billingErrorKey(data, "billing.error.cardDefault")));
      setSaving(false);
      return;
    }
    onClose();
    router.refresh();
  }

  return (
    <div>
      <PaymentElement options={{ terms: { card: "never" } }} />
      <div className="mt-3 flex items-center gap-3">
        <button className="btn btn-primary" onClick={save} disabled={saving || !stripe}>
          {saving ? "Saving card…" : "Save card"}
        </button>
        <button className="btn btn-ghost" onClick={onClose} disabled={saving}>
          Cancel
        </button>
      </div>
      {error && <p className="mt-2 text-xs text-red-500">{error}</p>}
      {/* The consent: the server marks the card saved for later purchases (allow_redisplay: always) only on this form. */}
      <p className="mt-2 text-xs text-slate-500" data-testid="add-card-consent">
        {msg("billing.cards.saveConsent")}
      </p>
      <p className="mt-1 text-xs text-slate-500">
        Card details go directly to Stripe — they never touch our servers.
      </p>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Proration breakdown — shared by the interval switch and the plan switch
// ---------------------------------------------------------------------------

/** The steady-state renewal, e.g. "£125/yr", or null when Stripe couldn't
 *  quote it (that line is then hidden rather than guessed). The per-period suffix is the dictionary's (`billing.perYr` / `billing.perMo`),
 *  never a literal, so a Spanish reader is told "/año". */
function renewalLabel(preview: IntervalPreview, msg: ReturnType<typeof useMsg>, locale: string): string | null {
  if (preview.renewalAmountMinor === null) return null;
  const per = msg(preview.interval === "annual" ? "billing.perYr" : "billing.perMo");
  return `${formatMinor(preview.renewalAmountMinor, asCurrency(preview.currency), locale)}${per}`;
}

/**
 * The proration for a plan or interval change, itemized the way Stripe will
 * invoice it — the new billing period charged in full, minus credit for the
 * unused time on the current plan, plus tax — so the number charged today is
 * shown, not just asserted. Works in either direction: an upgrade charges
 * today, a downgrade lands as account credit. `actions` are the confirm/keep
 * buttons the caller owns.
 */
export function ProrationSummary({
  preview,
  heading,
  actions,
  error,
}: {
  preview: IntervalPreview;
  heading: string;
  actions: React.ReactNode;
  error: string | null;
}) {
  const msg = useMsg();
  const locale = useLocaleOrDefault();
  const cur = asCurrency(preview.currency);
  const money = (minor: number) => formatMinor(minor, cur, locale);
  const renewal = renewalLabel(preview, msg, locale);
  const renewDate = fmtDate(preview.newPeriodEnd, locale);
  const charged = preview.dueTodayMinor > 0;
  const hasTax = preview.taxMinor > 0;
  // Stripe's preview carries the account's discount: say it is inside the figure above, so a smaller number than the list price does not
  // look like a mistake. "First-payment" only for a discount that covers one payment, the rule the billing page's discount line follows.
  const discountLine =
    preview.discountPercent === null ? null : (
      <p data-testid="proration-discount" className="mt-2 text-sm text-emerald-700">
        {msg(preview.discountFirstPaymentOnly ? "billing.proration.includesDiscountFirst" : "billing.proration.includesDiscount", {
          percent: preview.discountPercent,
        })}
      </p>
    );

  // The trial line has no proration to itemize; pick the sentence that fits the
  // pieces Stripe could quote (amount and/or trial-end date may be absent).
  const trialText =
    renewal && renewDate
      ? msg("billing.proration.trial", { amount: renewal, date: renewDate })
      : renewal
        ? msg("billing.proration.trialNoDate", { amount: renewal })
        : renewDate
          ? msg("billing.proration.trialNoAmount", { date: renewDate })
          : msg("billing.proration.trialNoAmountNoDate");

  return (
    <div className="mt-2 rounded-xl border border-purple-200 bg-purple-50/40 p-4 text-sm">
      <p className="font-semibold text-slate-800">{heading}</p>

      {preview.trialing ? (
        <>
          <p className="mt-2 text-slate-700">{trialText}</p>
          {discountLine}
        </>
      ) : (
        <>
          <table className="mt-3 w-full text-slate-700">
            <tbody>
              <tr>
                <td className="py-1 pr-3">{msg("billing.proration.newPeriod")}</td>
                <td className="py-1 text-right tabular-nums">{money(preview.newPeriodMinor)}</td>
              </tr>
              {preview.unusedCreditMinor > 0 && (
                <tr>
                  <td className="py-1 pr-3">{msg("billing.proration.unusedCredit")}</td>
                  <td className="py-1 text-right tabular-nums text-slate-600">
                    −{money(preview.unusedCreditMinor)}
                  </td>
                </tr>
              )}
              {charged && hasTax && (
                <>
                  <tr className="border-t border-purple-200/70">
                    <td className="py-1 pr-3 pt-1.5">{msg("billing.proration.subtotal")}</td>
                    <td className="py-1 pt-1.5 text-right tabular-nums">
                      {money(preview.subtotalMinor)}
                    </td>
                  </tr>
                  <tr>
                    <td className="py-1 pr-3">{msg("billing.proration.tax")}</td>
                    <td className="py-1 text-right tabular-nums">{money(preview.taxMinor)}</td>
                  </tr>
                </>
              )}
            </tbody>
            <tfoot>
              <tr className="border-t border-purple-300">
                <td className="pt-2 pr-3 font-semibold text-slate-800">
                  {charged
                    ? msg("billing.proration.chargedToday")
                    : msg("billing.proration.creditToBalance")}
                </td>
                <td className="pt-2 text-right font-semibold tabular-nums text-slate-900">
                  {charged ? money(preview.dueTodayMinor) : money(preview.creditMinor)}
                </td>
              </tr>
            </tfoot>
          </table>

          {charged && discountLine}
          {!charged && preview.creditMinor > 0 && (
            <p className="mt-2 text-xs text-slate-600">{msg("billing.proration.creditNote")}</p>
          )}
          {renewal && (
            <p className="mt-2 text-slate-700">
              {renewDate
                ? msg("billing.proration.renews", { amount: renewal, date: renewDate })
                : msg("billing.proration.renewsNoDate", { amount: renewal })}
            </p>
          )}
        </>
      )}

      <div className="mt-3 flex items-center gap-3">{actions}</div>
      {error && <p className="mt-2 text-xs text-red-500">{error}</p>}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Interval switch with proration preview
// ---------------------------------------------------------------------------

export function PlanIntervalSwitcher({ current }: { current: "monthly" | "annual" }) {
  const msg = useMsg();
  const router = useRouter();
  const target = current === "monthly" ? "annual" : "monthly";
  const toKey = target === "annual" ? "billing.intervalChange.toYearly" : "billing.intervalChange.toMonthly";
  const [preview, setPreview] = useState<IntervalPreview | null>(null);
  const [phase, setPhase] = useState<"idle" | "previewing" | "confirming">("idle");
  const [error, setError] = useState<string | null>(null);

  async function loadPreview() {
    setPhase("previewing");
    setError(null);
    const path = `/api/billing/interval/preview?interval=${target}`;
    const res = await fetch(path);
    const data = await res.json().catch(() => ({}));
    if (data.ok) setPreview(data.data);
    else setError(msg(billingErrorKey(readBillingRefusal(path, res, data), "billing.error.preview")));
    setPhase("idle");
  }

  async function confirm() {
    if (!preview) return;
    setPhase("confirming");
    setError(null);
    const data = await post("/api/billing/interval", {
      interval: preview.interval,
      proration_date: preview.prorationDate,
    });
    if (!data.ok) {
      setError(msg(billingErrorKey(data, "billing.error.change")));
      setPhase("idle");
      setPreview(null);
      return;
    }
    if (data.data?.requires_action && data.data.client_secret) {
      const stripe = await stripePromise;
      const sca = await stripe?.confirmCardPayment(data.data.client_secret);
      if (sca?.error) {
        setError(sca.error.message ?? msg("billing.error.bank"));
        setPhase("idle");
        return;
      }
    }
    setPreview(null);
    setPhase("idle");
    router.refresh();
  }

  if (!preview) {
    return (
      <div>
        <button className="btn btn-ghost" onClick={loadPreview} disabled={phase !== "idle"}>
          {phase === "previewing" ? msg("billing.change.checking") : msg(toKey)}
        </button>
        {error && <p className="mt-1 text-xs text-red-500">{error}</p>}
      </div>
    );
  }

  return (
    <ProrationSummary
      preview={preview}
      heading={msg(
        preview.interval === "annual"
          ? "billing.intervalChange.toYearly"
          : "billing.intervalChange.toMonthly",
      )}
      error={error}
      actions={
        <>
          <button className="btn btn-primary" onClick={confirm} disabled={phase === "confirming"}>
            {phase === "confirming"
              ? msg("billing.change.applying")
              : msg("billing.intervalChange.confirm")}
          </button>
          <button
            className="btn btn-ghost"
            onClick={() => setPreview(null)}
            disabled={phase === "confirming"}
          >
            {msg("billing.intervalChange.keep")}
          </button>
        </>
      }
    />
  );
}

// The Pro <-> Pro Plus PLAN SWITCHER that lived here is DELETED (entitlements
// v18, V393). It targeted `plan_key=pro_plus` — a plan the migration removed
// from `plans` — so for a Pro subscriber it rendered "Upgrade to Pro Plus" and
// POSTed a key no endpoint could honour. The billing page had already stopped
// rendering it (settings/billing/page.tsx), which left the component orphaned
// rather than harmless: its `billing.planChange.toPlus` string was still
// shipped in four dictionaries. Pro is the ceiling of self-serve; above-Pro is
// the Contact-us conversation, owned by W3.
//
// The endpoint it POSTed to, `/api/billing/plan` + its `preview` sibling, has
// since been deleted too. The interval switcher above is the only live price
// change on this page.

// ---------------------------------------------------------------------------
// Cancel / resume + dunning retry
// ---------------------------------------------------------------------------

const CANCEL_REASONS = [
  "Season finished",
  "Too expensive",
  "Missing a feature",
  "Switching tools",
  "Other",
] as const;

export function CancelSubscriptionButton({
  periodEnd,
  planKey,
}: {
  periodEnd: string | null;
  /** Say the plan the org actually holds — a Pro Plus subscriber was being
   *  asked to cancel "Pro". */
  planKey: string;
}) {
  const msg = useMsg();
  const confirm = useConfirm();
  const router = useRouter();
  const locale = useLocaleOrDefault();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const reasonRef = useRef<string>("");
  const plan = planLabel(planKey);

  async function go() {
    reasonRef.current = "";
    const ok = await confirm({
      title: `Cancel your ${plan} subscription?`,
      body: (
        <div className="space-y-3">
          <p>
            {plan} stays active until{" "}
            <span className="font-semibold">{fmtDate(periodEnd, locale) ?? "the end of the period"}</span>,
            then the club moves to Community. Nothing is deleted.
          </p>
          <label className="block text-xs font-medium text-slate-600">
            What made you cancel? (optional)
            <select
              data-testid="cancel-reason"
              className="select mt-1"
              defaultValue=""
              onChange={(e) => (reasonRef.current = e.target.value)}
            >
              <option value="">Choose a reason…</option>
              {CANCEL_REASONS.map((r) => (
                <option key={r} value={r}>
                  {r}
                </option>
              ))}
            </select>
          </label>
        </div>
      ),
      confirmLabel: "Cancel at period end",
      tone: "danger",
    });
    if (!ok) return;
    setLoading(true);
    setError(null);
    const data = await post("/api/billing/cancel", {
      reason: reasonRef.current || undefined,
    });
    if (!data.ok) setError(msg(billingErrorKey(data, "billing.error.generic")));
    setLoading(false);
    router.refresh();
  }

  return (
    <div>
      <button
        data-testid="cancel-subscription"
        className="btn btn-ghost text-red-600"
        onClick={go}
        disabled={loading}
      >
        {loading ? "Cancelling…" : "Cancel subscription"}
      </button>
      {error && <p className="mt-1 text-xs text-red-500">{error}</p>}
    </div>
  );
}

export function ResumeSubscriptionButton({ planKey }: { planKey: string }) {
  const msg = useMsg();
  const router = useRouter();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function go() {
    setLoading(true);
    setError(null);
    const data = await post("/api/billing/cancel", { resume: true });
    if (!data.ok) setError(msg(billingErrorKey(data, "billing.error.generic")));
    setLoading(false);
    router.refresh();
  }

  return (
    <div>
      {/* Resume un-cancels the subscription the org HOLDS. Labelled "Keep Pro"
          for everyone, it promised Pro to a Pro Plus subscriber and then
          restored Pro Plus — the button lied about its own effect. */}
      <button className="btn btn-primary" onClick={go} disabled={loading}>
        {loading ? "Resuming…" : `Keep ${planLabel(planKey)}`}
      </button>
      {error && <p className="mt-1 text-xs text-red-500">{error}</p>}
    </div>
  );
}

/** Dunning recovery: pay the open invoice with the fixed card, in-page SCA if
 *  the bank asks for it. */
export function RetryPaymentButton() {
  const msg = useMsg();
  const router = useRouter();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function go() {
    setLoading(true);
    setError(null);
    const data = await post("/api/billing/retry-invoice");
    if (!data.ok) {
      setError(msg(billingErrorKey(data, "billing.error.payment")));
      setLoading(false);
      return;
    }
    if (data.data?.requires_action && data.data.client_secret) {
      const stripe = await stripePromise;
      const sca = await stripe?.confirmCardPayment(data.data.client_secret);
      if (sca?.error) {
        setError(sca.error.message ?? "Your bank declined the confirmation");
        setLoading(false);
        return;
      }
    }
    setLoading(false);
    router.refresh();
  }

  return (
    <div>
      <button className="btn btn-primary" onClick={go} disabled={loading}>
        {loading ? "Paying…" : "Retry payment"}
      </button>
      {error && <p className="mt-1 text-xs text-red-500">{error}</p>}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Billing details: address + tax IDs (drive automatic_tax) — v3/11 follow-up
// ---------------------------------------------------------------------------

const TAX_ID_LABEL: Record<string, string> = {
  eu_vat: "EU VAT",
  gb_vat: "UK VAT",
  in_gst: "India GST",
  au_abn: "Australia ABN",
  nz_gst: "NZ GST",
  us_ein: "US EIN",
};

export function BillingDetailsCard({
  name,
  address,
  taxIds,
}: {
  name: string | null;
  address: {
    line1?: string | null;
    line2?: string | null;
    city?: string | null;
    state?: string | null;
    postal_code?: string | null;
    country?: string | null;
  } | null;
  taxIds: TaxIdRow[];
}) {
  const router = useRouter();
  const [editing, setEditing] = useState(false);

  const summary = address?.line1
    ? [address.line1, address.line2, address.city, address.postal_code, address.country]
        .filter(Boolean)
        .join(", ")
    : null;

  return (
    <div className="space-y-5">
      <div>
        <p className="mb-1 text-sm font-medium text-slate-700">Billing address</p>
        {!editing && (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm text-slate-600">
              {summary ?? "No billing address yet — tax is estimated until one is set."}
            </p>
            <button className="btn btn-ghost text-xs" onClick={() => setEditing(true)}>
              {summary ? "Edit address" : "Add address"}
            </button>
          </div>
        )}
        {editing && (
          <div className="mt-2 rounded-xl border border-purple-200 bg-purple-50/40 p-4">
            <Elements stripe={stripePromise} options={{ appearance: stripeAppearance }}>
              <AddressForm
                defaultName={name}
                defaultAddress={address}
                onDone={() => {
                  setEditing(false);
                  router.refresh();
                }}
                onCancel={() => setEditing(false)}
              />
            </Elements>
            <p className="mt-2 text-xs text-slate-500">
              VAT/GST is recalculated from this address on your next invoice.
            </p>
          </div>
        )}
      </div>

      <TaxIdManager taxIds={taxIds} />
    </div>
  );
}

function AddressForm({
  defaultName,
  defaultAddress,
  onDone,
  onCancel,
}: {
  defaultName: string | null;
  defaultAddress: Record<string, string | null | undefined> | null;
  onDone: () => void;
  onCancel: () => void;
}) {
  const msg = useMsg();
  const elements = useElements();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save() {
    const el = elements?.getElement(AddressElement);
    if (!el) return;
    setSaving(true);
    setError(null);
    const { complete, value } = await el.getValue();
    if (!complete) {
      setError("Complete the address first.");
      setSaving(false);
      return;
    }
    const data = await post("/api/billing/address", {
      name: value.name || undefined,
      address: {
        line1: value.address.line1,
        line2: value.address.line2 || undefined,
        city: value.address.city,
        state: value.address.state || undefined,
        postal_code: value.address.postal_code,
        country: value.address.country,
      },
    });
    if (!data.ok) {
      setError(msg(billingErrorKey(data, "billing.error.address")));
      setSaving(false);
      return;
    }
    onDone();
  }

  return (
    <div>
      <AddressElement
        options={{
          mode: "billing",
          display: { name: "organization" },
          defaultValues: {
            name: defaultName ?? undefined,
            address: defaultAddress?.line1
              ? {
                  line1: defaultAddress.line1 ?? undefined,
                  line2: defaultAddress.line2 ?? undefined,
                  city: defaultAddress.city ?? undefined,
                  state: defaultAddress.state ?? undefined,
                  postal_code: defaultAddress.postal_code ?? undefined,
                  country: defaultAddress.country ?? "GB",
                }
              : undefined,
          },
        }}
      />
      <div className="mt-3 flex items-center gap-3">
        <button className="btn btn-primary" onClick={save} disabled={saving}>
          {saving ? "Saving…" : "Save address"}
        </button>
        <button className="btn btn-ghost" onClick={onCancel} disabled={saving}>
          Cancel
        </button>
      </div>
      {error && <p className="mt-2 text-xs text-red-500">{error}</p>}
    </div>
  );
}

function TaxIdManager({ taxIds }: { taxIds: TaxIdRow[] }) {
  const msg = useMsg();
  const router = useRouter();
  const [type, setType] = useState<string>("gb_vat");
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function add() {
    if (!value.trim()) return;
    setBusy(true);
    setError(null);
    const data = await post("/api/billing/tax-id", { type, value });
    if (!data.ok) {
      setError(msg(billingErrorKey(data, "billing.error.taxAdd")));
      setBusy(false);
      return;
    }
    setValue("");
    setBusy(false);
    router.refresh();
  }

  async function remove(id: string) {
    setBusy(true);
    setError(null);
    const data = await post("/api/billing/tax-id/remove", { tax_id: id });
    if (!data.ok) setError(msg(billingErrorKey(data, "billing.error.taxRemove")));
    setBusy(false);
    router.refresh();
  }

  return (
    <div>
      <p className="mb-1 text-sm font-medium text-slate-700">VAT / GST ID</p>
      {taxIds.length > 0 && (
        <ul className="mb-2 space-y-1">
          {taxIds.map((t) => (
            <li key={t.id} className="flex flex-wrap items-center gap-2 text-sm text-slate-700">
              <span className="font-medium">{TAX_ID_LABEL[t.type] ?? t.type}</span>
              <span>{t.value}</span>
              <span
                className={`badge ${
                  t.status === "verified"
                    ? "bg-green-100 text-green-700"
                    : t.status === "pending"
                      ? "bg-amber-100 text-amber-700"
                      : "bg-slate-100 text-slate-500"
                }`}
              >
                {t.status}
              </span>
              <button
                className="text-xs text-red-600 hover:underline"
                disabled={busy}
                onClick={() => remove(t.id)}
              >
                Remove
              </button>
            </li>
          ))}
        </ul>
      )}
      {taxIds.length === 0 && (
        <div className="flex flex-wrap items-center gap-2">
          <select
            className="select w-auto"
            value={type}
            onChange={(e) => setType(e.target.value)}
            aria-label="Tax ID type"
          >
            {TAX_ID_TYPES.map((t) => (
              <option key={t} value={t}>
                {TAX_ID_LABEL[t] ?? t}
              </option>
            ))}
          </select>
          <input
            className="input w-52"
            placeholder="e.g. GB123456789"
            value={value}
            onChange={(e) => setValue(e.target.value)}
            aria-label="Tax ID value"
          />
          <button className="btn btn-ghost" onClick={add} disabled={busy || !value.trim()}>
            {busy ? "Adding…" : "Add"}
          </button>
        </div>
      )}
      {taxIds.length === 0 && (
        <p className="mt-1 text-xs text-slate-500">
          Shown on every invoice; EU business IDs switch invoices to reverse charge.
        </p>
      )}
      {error && <p className="mt-2 text-xs text-red-500">{error}</p>}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Promotion code on the live subscription
// ---------------------------------------------------------------------------

/**
 * The promo code, as a quiet text link at the foot of Your plan that opens the code field in place. It carries no discount display and no
 * Remove button: an applied discount is told by the page's discount line (`BillingDiscountLine`), and the link is drawn only while there is
 * no unspent discount to tell.
 *
 * Both shapes (the collapsed link and the open field) carry `data-testid="promo-box"`, so a test asking whether the promo affordance
 * reached the page at all does not have to know which one it is in, nor anchor on copy.
 */
export function PromoCodeLink() {
  const msg = useMsg();
  const router = useRouter();
  const [code, setCode] = useState("");
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function apply() {
    setBusy(true);
    setError(null);
    const data = await post("/api/billing/promo", { code });
    if (!data.ok) {
      setError(msg(billingErrorKey(data, "billing.promo.error")));
      setBusy(false);
      return;
    }
    setCode("");
    setOpen(false);
    setBusy(false);
    router.refresh();
  }

  if (!open) {
    return (
      <button
        data-testid="promo-box"
        className="inline-flex min-h-8 items-center text-sm text-purple-600 underline-offset-2 hover:underline"
        onClick={() => setOpen(true)}
      >
        {msg("billing.promo.link")}
      </button>
    );
  }

  return (
    <div data-testid="promo-box" className="flex min-w-0 flex-wrap items-center gap-2">
      <input
        className="input w-44 max-w-full"
        placeholder={msg("billing.promo.placeholder")}
        value={code}
        onChange={(e) => setCode(e.target.value.toUpperCase())}
        aria-label={msg("billing.promo.placeholder")}
      />
      <button className="btn btn-ghost" onClick={apply} disabled={busy || !code.trim()}>
        {busy ? msg("billing.promo.applying") : msg("billing.promo.apply")}
      </button>
      <button className="btn btn-ghost text-xs" onClick={() => setOpen(false)} disabled={busy}>
        {msg("billing.promo.cancel")}
      </button>
      {error && <p className="w-full text-xs text-red-500">{error}</p>}
    </div>
  );
}
