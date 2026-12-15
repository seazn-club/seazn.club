// What a billing screen says when a billing API call is refused (plan & billing redesign, Task 15).
//
// The server's own sentence is hardcoded English and, on an unexpected failure, a raw `err.message` (lib/http.ts): the promo box once
// showed Stripe's "No such coupon: 'x'" to a payer reading Spanish (local-walk finding F6). So a billing screen never renders it. It
// renders a sentence CHOSEN from the status and the machine `code`, in the reader's language (`billingErrorKey`), and the server's
// sentence goes to the console only (`readBillingRefusal`), where it is still there for whoever is debugging. The server's `handler` is
// unchanged: it serves the whole API, and the raw text stays in the log and Sentry that already receive it.
//
// Client-safe on purpose (no React, no server imports): the billing islands and the node tests both read it. Modelled on
// `passCheckoutErrorKey` (lib/pass-ladder.ts), which does the same for the Event Pass checkout.
import { attachRefusalKey } from "@/lib/billing-group-view";
import type { MessageKey } from "@/lib/messages";

/** What a screen needs to choose a sentence for a refused request. `status` is null when no response was read at all. */
export interface BillingRefusal {
  status: number | null;
  /** The route's machine-readable refusal code when it sent one (`lib/http.ts` forwards an `HttpError`'s); absent otherwise. */
  code?: string | null;
}

/**
 * The sentence for a refused billing request. In order, each the more specific truth than the next:
 *  - 409 `not_on_sale`: the thing is switched off (the same sentence the Event Pass door uses). Keyed on the CODE because a 409 alone
 *    means other things on other routes;
 *  - a code the payer reads in their own language: a declined card (`billing.cardDeclined`) and the other refusals the attach
 *    dialog already maps (`attachRefusalKey`, one table, so the two never disagree);
 *  - 401: signed out. 403: not the person who pays for this bill;
 *  - anything else (a 400 the route worded itself, a 402 from Stripe, a 502, a rejected fetch): the CALLER's own `fallback`, the
 *    localised "Could not <the thing this control does>" sentence. Nothing is known beyond "it did not work", so that is all it says.
 */
export function billingErrorKey(res: BillingRefusal, fallback: MessageKey): MessageKey {
  if (res.status === 409 && res.code === "not_on_sale") return "upgrade.buyError.notOnSale";
  const coded = attachRefusalKey(res.code ?? undefined);
  if (coded) return coded;
  if (res.status === 401) return "billing.error.signedOut";
  if (res.status === 403) return "billing.error.forbidden";
  return fallback;
}

/**
 * Read what a refused billing request said, for `billingErrorKey`, and send the server's own sentence to the console. Returns the
 * status and the code only: the sentence is deliberately NOT on the result, so a site cannot render it by accident.
 *
 * `res` is the fetch Response (or, in a test, a hand-rolled double whose `status` may be absent: that reads as null, never
 * `undefined`, so a known status is never confused with an unknown one). `body` is the parsed JSON, or whatever it was when it
 * would not parse.
 */
export function readBillingRefusal(path: string, res: { status?: unknown }, body: unknown): { status: number | null; code?: string } {
  const status = typeof res.status === "number" ? res.status : null;
  const fields = (body && typeof body === "object" ? body : {}) as { code?: unknown; error?: unknown };
  const code = typeof fields.code === "string" && fields.code ? fields.code : undefined;
  console.warn("billing request refused", { path, status, code, serverMessage: fields.error });
  return { status, ...(code ? { code } : {}) };
}
