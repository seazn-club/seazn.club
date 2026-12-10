// A stateful fake of the slice of Stripe that the saved-card code talks to: customers, subscriptions and payment methods.
//
// It models what Stripe was MEASURED to do in the sandbox on 2026-12-07, so a test asks "which card is charged now?" of the fake's own
// rule rather than reading the call list of the code under test:
//   - a subscription's own `default_payment_method` wins over the customer's `invoice_settings.default_payment_method`;
//   - updating the subscription with "" clears its own default (and a card id sets it);
//   - detaching a payment method does NOT clear a subscription default that names it (it keeps reading as that id) but that card is no
//     longer charged: the charge falls back to the customer default;
//   - `paymentMethods.update` merges billing_details field by field (the other fields stay);
//   - an update of a canceled subscription is refused;
//   - detaching a payment method that is no longer attached is refused with a 400 and NO code (measured 2026-12-10: "The payment method
//     you provided is not attached to a customer so detachment is impossible."), where an id Stripe never held is a 404 `resource_missing`.
import type Stripe from "stripe";

export interface FakePm {
  id: string;
  fingerprint: string | null;
  created?: number;
  allow_redisplay?: "always" | "limited" | "unspecified";
  billing_details?: { name?: string | null; email?: string | null; address?: { country?: string | null } | null };
  type?: string;
  /** Present on the customer; null once detached. */
  attached?: boolean;
}

export interface FakeInit {
  customerId?: string;
  customer?: { name?: string | null; email?: string | null; address?: { line1?: string | null; country?: string | null } | null; deleted?: boolean };
  customerDefault?: string | null;
  subscriptionId?: string | null;
  subscriptionDefault?: string | null;
  subscriptionStatus?: string;
  pms: FakePm[];
}

export function fakeStripeCards(init: FakeInit) {
  const customerId = init.customerId ?? "cus_fake";
  const state = {
    customer: { name: init.customer?.name ?? null, email: init.customer?.email ?? null, address: init.customer?.address ?? null, defaultPm: init.customerDefault ?? null },
    sub: init.subscriptionId === null ? null : { id: init.subscriptionId ?? "sub_fake", status: init.subscriptionStatus ?? "active", defaultPm: init.subscriptionDefault ?? null },
    pms: new Map(init.pms.map((p) => [p.id, { ...p, attached: p.attached ?? true, type: p.type ?? "card", created: p.created ?? 1_000, allow_redisplay: p.allow_redisplay ?? "unspecified" }])),
  };
  /** Every call that changes something, in order, for the guards that care about writes (never about which card is charged). */
  const writes: string[] = [];
  /** Every subscription read, for the guards that promise NOT to look. */
  const reads: string[] = [];
  const failOn = new Set<string>();
  /** `failOnCall("subscriptions.update", 2)`: only the 2nd call of that method fails (1-based, a failed call counts), once. */
  const failNth = new Map<string, Set<number>>();
  const callCount = new Map<string, number>();
  /** Called after every write that changed something, so a test can look at "which card is charged" between two writes. */
  const afterWrite: Array<(what: string) => void> = [];
  const wrote = (what: string) => {
    writes.push(what);
    for (const f of afterWrite) f(what);
  };
  const attachedTo = (id: string | null) => (id && state.pms.get(id)?.attached ? id : null);

  /** The card Stripe charges next: the subscription's own default while that card is still attached, else the customer's. */
  const charged = (): string | null => attachedTo(state.sub?.defaultPm ?? null) ?? attachedTo(state.customer.defaultPm);

  const asPm = (p: ReturnType<typeof state.pms.get> & object) =>
    ({
      id: p.id,
      object: "payment_method",
      type: p.type,
      created: p.created,
      customer: p.attached ? customerId : null,
      allow_redisplay: p.allow_redisplay,
      billing_details: { name: null, email: null, address: null, ...(p.billing_details ?? {}) },
      card: p.type === "card" ? { brand: "visa", last4: p.id.slice(-4).padStart(4, "0"), exp_month: 12, exp_year: 2030, fingerprint: p.fingerprint } : undefined,
    }) as unknown as Stripe.PaymentMethod;

  /** A call that fails the way a Stripe outage does: a typed SDK error with no `resource_missing` code. */
  const guard = (name: string) => {
    const n = (callCount.get(name) ?? 0) + 1;
    callCount.set(name, n);
    if (failNth.get(name)?.has(n)) throw Object.assign(new Error(`fake stripe: ${name} call ${n} failed`), { type: "StripeAPIError", statusCode: 500 });
    if (failOn.has(name)) throw Object.assign(new Error(`fake stripe: ${name} failed`), { type: "StripeAPIError", statusCode: 500 });
  };
  /** The answer for an id Stripe does not hold: a 404 `resource_missing`. */
  const missing = (what: string, id: string) =>
    Object.assign(new Error(`No such ${what}: '${id}'`), { type: "StripeInvalidRequestError", code: "resource_missing", statusCode: 404 });

  const stripe = {
    customers: {
      retrieve: async (id: string) => {
        guard("customers.retrieve");
        if (id !== customerId) throw missing("customer", id);
        if (init.customer?.deleted) return { id, object: "customer", deleted: true } as unknown as Stripe.DeletedCustomer;
        return {
          id,
          object: "customer",
          name: state.customer.name,
          email: state.customer.email,
          address: state.customer.address,
          invoice_settings: { default_payment_method: state.customer.defaultPm },
        } as unknown as Stripe.Customer;
      },
      update: async (id: string, params: Stripe.CustomerUpdateParams) => {
        guard("customers.update");
        if (id !== customerId) throw new Error(`fake stripe: no customer ${id}`);
        const next = params.invoice_settings?.default_payment_method;
        if (next !== undefined) state.customer.defaultPm = next || null;
        if (params.name !== undefined) state.customer.name = params.name || null;
        if (params.email !== undefined) state.customer.email = params.email || null;
        wrote(`customers.update:${JSON.stringify(params)}`);
        return {} as Stripe.Customer;
      },
      // Stripe's default page is 10; a caller that does not ask for more never sees the 11th card.
      listPaymentMethods: async (_id: string, params?: { type?: string; limit?: number }) => {
        guard("customers.listPaymentMethods");
        return {
          data: [...state.pms.values()]
            .filter((p) => p.attached && (!params?.type || p.type === params.type))
            .slice(0, params?.limit ?? 10)
            .map(asPm),
        };
      },
    },
    paymentMethods: {
      retrieve: async (id: string) => {
        guard("paymentMethods.retrieve");
        const p = state.pms.get(id);
        if (!p) throw missing("PaymentMethod", id);
        return asPm(p);
      },
      update: async (id: string, params: Stripe.PaymentMethodUpdateParams) => {
        guard("paymentMethods.update");
        const p = state.pms.get(id);
        if (!p) throw new Error(`fake stripe: no payment method ${id}`);
        if (params.allow_redisplay) p.allow_redisplay = params.allow_redisplay;
        if (params.billing_details) p.billing_details = { ...(p.billing_details ?? {}), ...Object.fromEntries(Object.entries(params.billing_details).filter(([, v]) => v !== undefined)) };
        wrote(`paymentMethods.update:${id}:${JSON.stringify(params)}`);
        return asPm(p);
      },
      detach: async (id: string) => {
        guard("paymentMethods.detach");
        const p = state.pms.get(id);
        if (!p) throw missing("PaymentMethod", id);
        if (!p.attached)
          throw Object.assign(new Error("The payment method you provided is not attached to a customer so detachment is impossible."), {
            type: "StripeInvalidRequestError",
            statusCode: 400,
          });
        p.attached = false;
        if (state.customer.defaultPm === id) state.customer.defaultPm = null;
        wrote(`paymentMethods.detach:${id}`);
        return asPm(p);
      },
    },
    subscriptions: {
      retrieve: async (id: string) => {
        reads.push(`subscriptions.retrieve:${id}`);
        guard("subscriptions.retrieve");
        if (!state.sub || id !== state.sub.id) throw new Error(`fake stripe: no subscription ${id}`);
        return { id, object: "subscription", status: state.sub.status, customer: customerId, default_payment_method: state.sub.defaultPm } as unknown as Stripe.Subscription;
      },
      update: async (id: string, params: Stripe.SubscriptionUpdateParams) => {
        guard("subscriptions.update");
        if (!state.sub || id !== state.sub.id) throw new Error(`fake stripe: no subscription ${id}`);
        if (state.sub.status === "canceled") throw new Error("fake stripe: a canceled subscription cannot be updated");
        // Stripe refuses a default that is not one of the customer's attached methods (`""` clears it).
        if (params.default_payment_method && !attachedTo(params.default_payment_method as string))
          throw Object.assign(new Error(`The customer does not have a payment method with the ID ${params.default_payment_method}.`), { type: "StripeInvalidRequestError", statusCode: 400 });
        if (params.default_payment_method !== undefined) state.sub.defaultPm = (params.default_payment_method as string) || null;
        wrote(`subscriptions.update:${JSON.stringify(params)}`);
        return {} as Stripe.Subscription;
      },
    },
  };
  /**
   * The cards a Checkout Session would offer back to this customer, under the session's `allow_redisplay_filters`. Measured in the sandbox
   * on 2026-12-07 (a hosted page opened for each saved-card shape): a card is offered only when its allow_redisplay is in the filter AND it
   * carries a billing name, an email and a country (name only, email only, or no address: not offered; `limited` only when the filter
   * names it; `unspecified` only when the filter names it).
   */
  const offeredAtCheckout = (filters: readonly string[]): string[] =>
    [...state.pms.values()]
      .filter((p) => p.attached && p.type === "card")
      .filter((p) => filters.includes(p.allow_redisplay ?? "unspecified"))
      .filter((p) => !!p.billing_details?.name?.trim() && !!p.billing_details?.email?.trim() && !!p.billing_details?.address?.country)
      .map((p) => p.id);

  const failOnCall = (name: string, nth: number) => {
    failNth.set(name, new Set([...(failNth.get(name) ?? []), nth]));
  };

  return { stripe: stripe as unknown as Stripe, state, customerId, writes, reads, charged, failOn, failOnCall, afterWrite, offeredAtCheckout };
}
