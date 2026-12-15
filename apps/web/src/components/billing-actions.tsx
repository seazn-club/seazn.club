"use client";

import { useState } from "react";
import { EmbeddedCheckoutProvider, EmbeddedCheckout } from "@stripe/react-stripe-js";
import { track, EVENTS } from "@/lib/analytics";
import { fetchCheckoutClientSecret } from "@/lib/billing-checkout-client";
import { billingErrorKey, billingFetch, readBillingRefusal } from "@/lib/billing-error";
import { stripePromise } from "@/lib/stripe-browser";
import { orgScopeHeaders } from "@/lib/org-scope";
import { useConfirm } from "@/components/ui/confirm-provider";
import { useMsg } from "@/components/i18n/dict-provider";
import { Modal } from "@/components/modal";
import type { PurchasablePlanKey } from "@/lib/types";

/** In-page upgrade via Stripe Embedded Checkout — reveals the checkout inline
 *  (no redirect out) and only returns to the billing page on completion. We
 *  resolve the client_secret UP FRONT and only mount <EmbeddedCheckout> once we
 *  have it; if the checkout call fails, we show the error instead of leaving the
 *  embedded spinner loading forever. */
export function UpgradeButton({
  interval,
  label,
  ariaLabel,
  ghost = false,
  lime = false,
  plan = "pro",
}: {
  interval: "monthly" | "annual";
  label: string;
  /** The accessible name, when the visible `label` alone does not tell this button from its neighbours (the Pro card's two tiles and the
   *  summary's action all read "Start free trial"). It must open with the visible text (WCAG 2.5.3). Not used while the button says Loading. */
  ariaLabel?: string;
  /** Secondary styling when the button is the non-default interval. */
  ghost?: boolean;
  /** The brand lime button (lime background, night text, as the nav's "Sign in"): the billing summary's one action for a Community
   *  organisation. Wins over `ghost`. */
  lime?: boolean;
  /** Which paid plan to check out into — defaults to Pro. `pro_plus` is
   *  retired (entitlements v18); the only purchasable plan left is Pro. */
  plan?: PurchasablePlanKey;
}) {
  const msg = useMsg();
  const [clientSecret, setClientSecret] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function start() {
    setError(null);
    setLoading(true);
    track(EVENTS.CHECKOUT_STARTED, { plan_key: plan, interval });
    const result = await fetchCheckoutClientSecret(plan, interval);
    setLoading(false);
    if (result.ok) {
      setClientSecret(result.clientSecret);
    } else {
      // The route's own sentence is English and, on an unexpected 500, a raw error message: it is logged, and the buyer reads the
      // dictionary's "unavailable, try again" (the Event Pass checkout's own fallback) unless the status or code says more.
      const refusal = readBillingRefusal("/api/billing/checkout", result, result);
      setError(msg(billingErrorKey(refusal, "upgrade.buyError.generic")));
    }
  }

  if (clientSecret) {
    return (
      <Modal title="Complete your upgrade" size="lg" bleed onClose={() => setClientSecret(null)}>
        {/* Stripe's iframe measures and resizes itself, so this container must
            not impose a height — Modal already caps the sheet at 85vh and
            scrolls. The provider is mounted only once we hold a secret;
            remounting it would restart the checkout session. */}
        <EmbeddedCheckoutProvider stripe={stripePromise} options={{ clientSecret }}>
          <EmbeddedCheckout />
        </EmbeddedCheckoutProvider>
      </Modal>
    );
  }

  return (
    <div>
      <button
        onClick={start}
        disabled={loading}
        aria-label={loading ? undefined : ariaLabel}
        className={`btn ${lime ? "bg-lime-400 font-semibold text-night hover:bg-lime-300" : ghost ? "btn-ghost" : "btn-primary"} disabled:opacity-60`}
      >
        {loading ? "Loading checkout…" : label}
      </button>
      {error && <p className="mt-1 text-xs text-red-500">{error}</p>}
    </div>
  );
}

export function DowngradeButton() {
  const msg = useMsg();
  const confirm = useConfirm();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function go() {
    const ok = await confirm({
      title: msg("confirm.downgrade.title"),
      body: msg("confirm.downgrade.body"),
      confirmLabel: msg("confirm.downgrade.label"),
      tone: "danger",
    });
    if (!ok) return;
    setLoading(true);
    setError(null);
    const { res, body: data } = await billingFetch("/api/billing/downgrade", {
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
      body: "{}",
    });
    if ((data as { ok?: unknown }).ok) {
      window.location.reload();
    } else {
      setError(msg(billingErrorKey(readBillingRefusal("/api/billing/downgrade", res, data), "billing.downgrade.genericError")));
      setLoading(false);
    }
  }

  return (
    <div>
      <button onClick={go} disabled={loading} className="btn btn-ghost disabled:opacity-60">
        {loading ? msg("billing.downgrade.loading") : msg("billing.downgrade.button")}
      </button>
      {error && <p className="mt-1 text-xs text-red-500">{error}</p>}
    </div>
  );
}

// ManageBillingButton (Stripe Customer Portal redirect) died in v3/11 — card,
// plan and invoice management live in-app now (components/billing-manage.tsx).
