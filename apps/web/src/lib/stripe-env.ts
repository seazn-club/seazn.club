import type Stripe from "stripe";
import { envNameOf, LOCAL_ENV_NAME } from "@/server/relay/config";

// The environment tag on every Stripe object the web creates (stg 2026-11-30).
//
// Staging and local dev share ONE Stripe test account, and Stripe delivers every event in an account to every endpoint
// registered on it. A test purchase made on a developer's machine therefore also reached staging, whose database had
// no such org: the webhook answered 500 (23503 on org_stream_credits_org_id_fkey) and Stripe retried for three days.
// The tag lets a webhook tell its own deployment's objects from another's; billing-events/foreign-event.ts reads it.
// Production runs on live keys, a different account, so there the tag only ever names production.

/** The metadata key. Snake case like every other key the web stamps (`org_id`, `kind`). */
export const SEAZN_ENV_KEY = "seazn_env";

/** This deployment's name: ENV_NAME ("stg", "prod", "ci"), the identity relay/config.ts reads, or "local" when unset —
 *  a developer's machine. */
export function seaznEnvName(env: Record<string, string | undefined> = process.env): string {
  return envNameOf(env) ?? LOCAL_ENV_NAME;
}

function tagged(metadata: Stripe.MetadataParam | undefined, name: string): Stripe.MetadataParam {
  return { ...metadata, [SEAZN_ENV_KEY]: name };
}

/**
 * A Checkout Session's create params with the tag on the session AND on the object it makes — the PaymentIntent
 * (payment), the Subscription (subscription, which Stripe copies onto each invoice's parent details) or the SetupIntent
 * (setup) — since the webhook sees those objects' events, not the session's. Returns a copy; the caller's params are
 * untouched (relay-checkout and credit-packs hash them into an idempotency key).
 */
export function withSeaznEnv(
  params: Stripe.Checkout.SessionCreateParams,
  name: string = seaznEnvName(),
): Stripe.Checkout.SessionCreateParams {
  const out: Stripe.Checkout.SessionCreateParams = { ...params, metadata: tagged(params.metadata, name) };
  if (params.mode === "payment") {
    out.payment_intent_data = { ...params.payment_intent_data, metadata: tagged(params.payment_intent_data?.metadata, name) };
  } else if (params.mode === "subscription") {
    out.subscription_data = { ...params.subscription_data, metadata: tagged(params.subscription_data?.metadata, name) };
  } else if (params.mode === "setup") {
    out.setup_intent_data = { ...params.setup_intent_data, metadata: tagged(params.setup_intent_data?.metadata, name) };
  }
  return out;
}
