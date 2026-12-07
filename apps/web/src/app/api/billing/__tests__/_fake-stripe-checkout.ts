// The slice of Stripe the five checkouts talk to, as a stateful fake at the SDK boundary: the customer a checkout reuses, and Checkout
// Sessions with Stripe's idempotency rule. Measured in the sandbox on 2026-12-07: a key sent again with the SAME parameters answers the
// first session; a key sent again with DIFFERENT parameters is refused with a `StripeIdempotencyError`; a new key opens a new session.
import { canonicalJson } from "@/lib/canonical-json";
import type Stripe from "stripe";
import { STREAM_CREDIT_PACKS, streamPackPriceAmounts } from "@/lib/stream-credit-packs";
import { retrieveInSyncPassPrice } from "@/lib/__tests__/_pass-price-fixture";

export interface FakeCustomer {
  name?: string | null;
  email?: string | null;
  address?: { line1?: string | null; country?: string | null } | null;
}

export interface OpenedSession {
  id: string;
  params: Stripe.Checkout.SessionCreateParams;
  key: string | undefined;
}

export function fakeCheckoutStripe() {
  const state = {
    /** What `customers.retrieve` answers, or a thrown error while `customerReadFails` is set. */
    customer: {} as FakeCustomer,
    customerReadFails: false,
    /** Every session actually opened (a replayed key opens none). */
    opened: [] as OpenedSession[],
    /** Every create request, replays and refusals included. */
    requests: 0,
    byKey: new Map<string, { json: string; session: OpenedSession }>(),
  };
  /** The live price for a lookup key: a Seazn pack carries the table's own amounts (its drift guard compares them), the rest an id. */
  const prices = {
    list: async (q: { lookup_keys: string[] }) => {
      const key = q.lookup_keys[0]!;
      const pack = STREAM_CREDIT_PACKS.find((p) => p.lookupKey === key);
      if (pack) {
        const want = streamPackPriceAmounts(pack);
        return { data: [{ id: `price_${key}`, currency: want.currency, unit_amount: want.unit_amount, currency_options: want.currency_options }] };
      }
      return { data: [{ id: `price_${key}` }] };
    },
    /** The Event Pass drift guard reads the live price it is about to charge. */
    retrieve: retrieveInSyncPassPrice,
  };
  const stripe = {
    customers: {
      retrieve: async (id: string) => {
        if (state.customerReadFails) throw Object.assign(new Error("fake stripe: connection reset"), { type: "StripeConnectionError" });
        return { id, object: "customer", ...state.customer };
      },
      listPaymentMethods: async () => ({ data: [] }),
    },
    paymentMethods: { update: async () => ({}) },
    prices,
    checkout: {
      sessions: {
        create: async (params: Stripe.Checkout.SessionCreateParams, opts?: { idempotencyKey?: string }) => {
          state.requests++;
          const key = opts?.idempotencyKey;
          const json = canonicalJson(params);
          if (key) {
            const kept = state.byKey.get(key);
            if (kept) {
              if (kept.json !== json) {
                throw Object.assign(
                  new Error("Keys for idempotent requests can only be used with the same parameters they were first used with."),
                  { type: "StripeIdempotencyError", statusCode: 400 },
                );
              }
              return { id: kept.session.id, client_secret: `secret_${kept.session.id}` };
            }
          }
          const session: OpenedSession = { id: `cs_fake_${state.opened.length + 1}`, params, key };
          state.opened.push(session);
          if (key) state.byKey.set(key, { json, session });
          return { id: session.id, client_secret: `secret_${session.id}` };
        },
      },
    },
  };
  return { stripe, state };
}
