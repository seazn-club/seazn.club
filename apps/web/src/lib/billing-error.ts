// What a billing screen says when a billing API call is refused (plan & billing redesign, Task 15).
//
// The server's own sentence is hardcoded English and, on an unexpected failure, a raw `err.message` (lib/http.ts): the promo box once
// showed Stripe's "No such coupon: 'x'" to a payer reading Spanish (local-walk finding F6). So a billing screen never renders it. It
// renders a sentence CHOSEN from the status and the machine `code`, in the reader's language (`billingErrorKey`), and the server's
// sentence goes to the console only (`readBillingRefusal`). The server's `handler` is unchanged: it serves the whole API, and the raw
// text stays in the log and Sentry that already receive it.
//
// A request that never got an answer (offline, a dropped connection) is a refusal with status null, not a throw out of a click
// handler that leaves its button stuck busy: `billingFetch` and `postBilling` never reject, so every site that goes through them
// shows its own fallback and resets.
//
// Client-safe on purpose (no React, no server imports besides the pure view module): the billing islands, the usecases that name a
// code, and the node tests all read it. Modelled on `passCheckoutErrorKey` (lib/pass-ladder.ts), which does the same for the Event
// Pass checkout.
import { attachRefusalKey } from "@/lib/billing-group-view";
import type { MessageKey } from "@/lib/messages";
import { orgScopeHeaders } from "@/lib/org-scope";

/** The promo route's refusal for a code Stripe does not know or that is spent (server/usecases/billing-manage.ts `applyPromoCode`). */
export const PROMO_INVALID = "promo_invalid";

/** The interval switch's refusal when the pinned proration moment no longer fits the period (`applyIntervalChange`). Not the attach
 *  flow's `preview_expired`: that one tells the payer about adding an organisation, which this is not. */
export const INTERVAL_PREVIEW_EXPIRED = "interval_preview_expired";

/** Refusal codes that name one billing sentence of their own. (The attach refusals live in `attachRefusalKey`.) */
const CODE_KEYS: Readonly<Record<string, MessageKey>> = {
  [PROMO_INVALID]: "billing.promo.invalid",
  [INTERVAL_PREVIEW_EXPIRED]: "billing.error.previewExpired",
};

/** What a screen needs to choose a sentence for a refused request. `status` is null when no response was read at all. */
export interface BillingRefusal {
  status: number | null;
  /** The route's machine-readable refusal code when it sent one (`lib/http.ts` forwards an `HttpError`'s); absent otherwise. */
  code?: string | null;
}

/**
 * The sentence for a refused billing request. In order, each the more specific truth than the next:
 *  - 409 `not_on_sale`, ONLY when the caller opts in with `notOnSaleKey`: the sentence is about one sellable ("The Event Pass is not
 *    on sale"), so a surface that sells something else (an AI credit pack) must not borrow it and gets its fallback instead. Keyed on
 *    the CODE because a 409 alone means other things on other routes;
 *  - a code that names its own sentence: an invalid promo code, an expired interval preview, a declined card
 *    (`billing.cardDeclined`) and the other refusals the attach dialog already maps (`attachRefusalKey`, one table, so the two
 *    never disagree);
 *  - 401: signed out. 403: not the person who pays for this bill;
 *  - anything else (a 400 the route worded itself, a 402 from Stripe, a 502, a request that got no answer): the CALLER's own
 *    `fallback`, the localised "Could not <the thing this control does>" sentence. Nothing is known beyond "it did not work", so that
 *    is all it says.
 */
export function billingErrorKey(res: BillingRefusal, fallback: MessageKey, notOnSaleKey?: MessageKey): MessageKey {
  if (notOnSaleKey && res.status === 409 && res.code === "not_on_sale") return notOnSaleKey;
  const code = res.code ?? undefined;
  if (code && Object.hasOwn(CODE_KEYS, code)) return CODE_KEYS[code] ?? fallback;
  const coded = attachRefusalKey(code);
  if (coded) return coded;
  if (res.status === 401) return "billing.error.signedOut";
  if (res.status === 403) return "billing.error.forbidden";
  return fallback;
}

/**
 * Read what a refused billing request said, for `billingErrorKey`, and send the server's own sentence to the console. Returns the
 * status and the code only: the sentence is deliberately NOT on the result, so a site cannot render it by accident.
 *
 * `res` is the fetch Response, `null` when the request got no answer, or, in a test, a hand-rolled double whose `status` may be absent:
 * both read as a null status, never `undefined`, so a known status is never confused with an unknown one. `body` is the parsed JSON,
 * or whatever it was when it would not parse.
 */
export function readBillingRefusal(
  path: string,
  res: { status?: unknown } | null,
  body: unknown,
): { status: number | null; code?: string } {
  const status = typeof res?.status === "number" ? res.status : null;
  const fields = (body && typeof body === "object" ? body : {}) as { code?: unknown; error?: unknown };
  const code = typeof fields.code === "string" && fields.code ? fields.code : undefined;
  console.warn("billing request refused", { path, status, code, serverMessage: fields.error });
  return { status, ...(code ? { code } : {}) };
}

/** A billing request and its parsed body, with no way to reject: `res` is null when the request never got an answer (offline), and
 *  `body` is `{}` when the answer was not JSON (a gateway's 502 page). */
export async function billingFetch(
  path: string,
  init?: RequestInit,
  fetchFn: typeof fetch = fetch,
): Promise<{ res: Response | null; body: unknown }> {
  try {
    const res = await fetchFn(path, init);
    const body: unknown = (await res.json().catch(() => ({}))) ?? {};
    return { res, body };
  } catch (err) {
    return { res: null, body: { error: err instanceof Error ? err.message : String(err) } };
  }
}

/** What `postBilling` hands back: the answered body, or, for any refusal, only what a screen needs to CHOOSE a sentence
 *  (`billingErrorKey`). The server's own sentence is not on a refusal: it is logged and never rendered. */
export type PostResult =
  | { ok: true; status: number | null; data?: { client_secret?: string; requires_action?: boolean } }
  | ({ ok: false } & BillingRefusal);

/** POST JSON to a billing manage route, stamped with the organisation the page is for. Never rejects: a request that got no answer,
 *  or one that is not `{ ok: true }`, is `{ ok: false, status, code? }`. */
export async function postBilling(path: string, body?: unknown, fetchFn: typeof fetch = fetch): Promise<PostResult> {
  const { res, body: json } = await billingFetch(
    path,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        // WHICH organisation this write is for, from the console URL on screen rather than the `seazn_org` cookie the route would
        // otherwise read — that cookie lags a navigation by one client effect, so a save made inside the window landed on the
        // PREVIOUS billing group (v17 gap #334).
        ...orgScopeHeaders(),
      },
      body: JSON.stringify(body ?? {}),
    },
    fetchFn,
  );
  if (res && (json as { ok?: unknown } | null)?.ok === true) {
    return { ...(json as object), ok: true, status: typeof res.status === "number" ? res.status : null };
  }
  return { ok: false, ...readBillingRefusal(path, res, json) };
}
