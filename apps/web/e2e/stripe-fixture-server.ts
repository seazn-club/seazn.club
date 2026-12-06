// A local stand-in for the Stripe REST API, so e2e can drive the LIVE-group
// money paths — a charged attach, a card handover, a proration preview —
// without touching a real Stripe account. The app's Stripe client is pointed
// here by STRIPE_MOCK_HOST/PORT (see lib/stripe.ts), the same trick
// ai-fixture-server.ts uses for the model endpoint.
//
// It is deliberately a HAND-WRITTEN fixture, not stripe-mock: the e2e assertions
// need to pin exact outcomes (was a proration raised? what amount? which payment
// method became default?), which means the responses have to be under this
// file's control, not a generic spec dump.
//
// What it does NOT prove: Stripe's real graduated-tier arithmetic. The amounts
// here are the ones this file returns. Only a real test-mode account settles
// whether Stripe bills a second seat at half rate — see the walkthrough's gaps.
import { createServer, type Server, type IncomingMessage } from "node:http";

export const STRIPE_FIXTURE_PORT = 12111;

interface SubItem {
  id: string;
  quantity: number;
  price: {
    id: string;
    billing_scheme: "tiered" | "per_unit";
    unit_amount: number | null;
    /** The price's billing cycle (`price.recurring.interval`). Every real
     *  subscription item carries it, and the app reads it to choose how a
     *  raise is billed (lib/subscription-items `itemCadence`). */
    interval: "month" | "year";
  };
}
interface SubState {
  id: string;
  customer: string;
  status: string;
  currency: string;
  items: SubItem[];
}

export interface StripeFixtureCall {
  method: string;
  path: string;
  body: Record<string, unknown>;
  /** The HTTP status this fixture answered with; undefined for a call it
   *  hung up on (`refuseUpdates({ hangup: true })`). */
  status?: number;
  /** The `Idempotency-Key` header the SDK sent, if any. */
  idempotencyKey?: string;
  /** Answered from the idempotency store: Stripe's FIRST answer to this key,
   *  replayed, and nothing applied. */
  replayed?: boolean;
}

/** How the fixture prices a proration, so a preview and the charge it
 *  previews can be compared: a seat costs `seatMinor` for the whole period
 *  `periodStart`..`periodEnd` (unix seconds), prorated linearly from the
 *  proration moment, with `taxBps` of tax on top (2000 = 20%). */
export interface ProrationPricing {
  seatMinor: number;
  taxBps: number;
  periodStart: number;
  periodEnd: number;
}

/** An invoice an `always_invoice` raise issued and charged. */
export interface FixtureInvoice {
  subscription: string;
  subtotal: number;
  tax: number;
  total: number;
  /** The moment it was prorated at: the update's `proration_date`, or the
   *  fixture's clock when none was sent. */
  prorationDate: number;
}

/** How the fixture refuses a subscription update, as Stripe would. */
export type UpdateRefusal =
  | {
      /** HTTP status. 402 is what Stripe sends for a payment it could not
       *  collect under `payment_behavior: "error_if_incomplete"`; the SDK
       *  turns it into a `StripeCardError`. */
      status: number;
      type: string;
      code?: string;
      message?: string;
      payment_intent?: { id: string; status: string };
      /** How many updates to refuse before answering normally again. */
      times?: number;
    }
  | {
      /** Drop the connection without answering: the SDK raises a
       *  `StripeConnectionError`, and the caller cannot know whether Stripe
       *  applied the update. */
      hangup: true;
      /** Apply the update first, then hang up — Stripe charged, and the
       *  caller never heard back. */
      applied?: boolean;
      /** The first send is still RUNNING at Stripe when the SDK re-sends it
       *  (same idempotency key): the re-send is answered with this status
       *  (409 `idempotency_error`, or a 429), and is not kept; the first send
       *  then completes, applied, and ITS answer is what the key keeps. Needs
       *  `applied: true` and an idempotency key on the request. */
      resend?: { status: number; type: string; code?: string };
      /** With `resend`: the first send has NOT run yet when the re-send is
       *  answered (the real order), and nothing is applied until the test
       *  calls `landInFlight()` — so whatever the caller reads in between
       *  still shows the old quantity. */
      late?: boolean;
      times?: number;
    };

export interface StripeFixtureServer {
  url: string;
  host: string;
  port: number;
  calls: StripeFixtureCall[];
  /** Register a live subscription the app will retrieve/update. */
  seedSubscription(sub: {
    id: string;
    customer: string;
    itemId?: string;
    quantity?: number;
    priceId?: string;
    scheme?: "tiered" | "per_unit";
    unitAmount?: number;
    currency?: string;
    status?: string;
    /** The plan price's cycle. Defaults to "month". */
    interval?: "month" | "year";
  }): void;
  /** Refuse the next subscription update(s) the way Stripe would. The item
   *  quantity is NOT changed by a refused update (Stripe applied nothing),
   *  unless a hang-up says otherwise. */
  refuseUpdates(refusal: UpdateRefusal): void;
  /** A `late` first send finishes at Stripe now: applied, and its answer kept
   *  under its key. Throws when no such send is running. */
  landInFlight(): void;
  /** Run `fn` (awaited) when a subscription update arrives, before it is
   *  applied or answered — the moment the app is waiting on Stripe. */
  onUpdate(fn: (() => Promise<void> | void) | null): void;
  /** The proration total (minor units) the NEXT invoice preview returns. */
  setUpcomingProration(amountMinor: number, currency?: string): void;
  /** The shape of the previewed change's OWN lines: `proration` (default) lists one proration line, `unflagged` lists one line carrying no
   *  proration flag a reader recognises, `none` lists no line of its own. What earlier changes left pending is listed either way. */
  setUpcomingOwnLines(shape: "proration" | "unflagged" | "none"): void;
  /** A proration an EARLIER change left pending on the subscription's next
   *  invoice: listed by `GET /v1/invoiceitems?pending=true` for its customer,
   *  and carried by every later preview of that subscription beside the
   *  previewed change's own lines, as Stripe's previews carry them. */
  addPendingProration(subscriptionId: string, amountMinor: number): void;
  /** Price prorations from a seat price and a tax rate instead of a fixed
   *  figure: previews and `always_invoice` raises are then computed from the
   *  proration moment (see ProrationPricing). */
  setProrationPricing(p: ProrationPricing | null): void;
  /** The fixture's "now" (unix seconds) for a proration sent with no
   *  `proration_date`; null = the real clock. */
  setClock(unixSeconds: number | null): void;
  /** Every invoice an `always_invoice` raise issued, in order. */
  invoices: FixtureInvoice[];
  /** The plan item's quantity Stripe holds now, or undefined if unseeded. */
  itemQuantity(subscriptionId: string): number | undefined;
  /** The customer a confirmed SetupIntent reports — handOverGroup checks it
   *  against the group's stripe_customer_id, so a test sets it to match. */
  setSetupIntentCustomer(customerId: string): void;
  reset(): void;
  close(): Promise<void>;
}

// The ACCOUNTS V2 API is JSON, not form-encoded — the SDK switches content
// type on the `/v2/` path prefix (RequestSender: `apiMode == 'v2' ?
// 'application/json' : …`). A v2 body run through parseForm below would land
// in `calls` as one giant key with no value, so the recorded call would look
// present and assert nothing. Branch on what the SDK actually sent.
function parseBody(contentType: string | undefined, raw: string): Record<string, unknown> {
  if (!raw) return {};
  if ((contentType ?? "").includes("application/json")) {
    try {
      const parsed: unknown = JSON.parse(raw);
      return parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : {};
    } catch {
      return {};
    }
  }
  return parseForm(raw);
}

// x-www-form-urlencoded is how the Stripe SDK sends V1 bodies; flatten the
// common shapes the app posts (items[0][quantity], proration_behavior, …).
function parseForm(raw: string): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const pair of raw.split("&")) {
    if (!pair) continue;
    const [k, v] = pair.split("=").map((s) => decodeURIComponent(s.replace(/\+/g, " ")));
    out[k] = v;
  }
  return out;
}

async function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve) => {
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => resolve(raw));
  });
}

function subJson(s: SubState) {
  return {
    id: s.id,
    object: "subscription",
    status: s.status,
    customer: s.customer,
    currency: s.currency,
    items: {
      object: "list",
      data: s.items.map((it) => ({
        id: it.id,
        object: "subscription_item",
        quantity: it.quantity,
        price: {
          id: it.price.id,
          object: "price",
          billing_scheme: it.price.billing_scheme,
          unit_amount: it.price.unit_amount,
          currency: s.currency,
          type: "recurring",
          recurring: { interval: it.price.interval, interval_count: 1 },
        },
      })),
    },
  };
}

export async function startStripeFixtureServer(
  // 0 (the default) binds an OS-assigned ephemeral port — the real bound port
  // is read back off the listening socket below. This is what lets several
  // suites run their own fixture server in the same parallel vitest run
  // without agreeing on a shared literal port up front (#313): three
  // billing-group suites used to all hard-code 12118 and collided with
  // EADDRINUSE the moment they ran together. An explicit port is still
  // honoured, for the handful of callers that intentionally pin one.
  port = 0,
): Promise<StripeFixtureServer> {
  const subs = new Map<string, SubState>();
  const calls: StripeFixtureCall[] = [];
  let upcoming = { amount: 0, currency: "usd" };
  let ownLines: "proration" | "unflagged" | "none" = "proration";
  let siCustomer = "cus_fixture";
  let refusal: (UpdateRefusal & { left: number }) | null = null;
  // A first send still running at Stripe (`refusal.resend`): its key, what the
  // re-send is answered with, and the answer the first send completes with.
  let inFlight: {
    key: string;
    status: number;
    type: string;
    code?: string;
    raw: string;
    body: unknown;
    /** A `late` first send: runs it and keeps its answer. */
    land?: () => void;
  } | null = null;
  let onUpdate: (() => Promise<void> | void) | null = null;
  let pricing: ProrationPricing | null = null;
  let clock: number | null = null;
  const pending: { id: string; subscription: string; amount: number }[] = [];
  const invoices: FixtureInvoice[] = [];
  // Stripe's idempotency layer: the first answer to a key, and the raw body it
  // was sent with. A repeat with the same body is answered from here and
  // applies nothing; a repeat with a DIFFERENT body is refused, as Stripe does.
  const idem = new Map<string, { raw: string; status: number; body: unknown }>();
  const nowS = () => clock ?? Math.floor(Date.now() / 1000);
  /** An invoice line as the pinned API version (2026-06-24.dahlia) sends it:
   *  the proration flag lives on the line's PARENT, and there is no top-level
   *  `proration` field (measured against the sandbox, 2026-11-23). Every
   *  proration line names its invoice item, a previewed one included. */
  const prorationLine = (amount: number, currency: string, sub: SubState | undefined, invoiceItem: string) => ({
    object: "line_item",
    amount,
    currency,
    parent: {
      type: "subscription_item_details",
      subscription_item_details: {
        proration: true,
        invoice_item: invoiceItem,
        subscription: sub?.id ?? null,
        subscription_item: sub?.items[0]?.id ?? null,
      },
    },
  });
  /** The previewed change's own line, in the shape `setUpcomingOwnLines` asks for. */
  const previewOwnLines = (amount: number, currency: string, sub: SubState | undefined) => {
    if (ownLines === "none") return [];
    const line = prorationLine(amount, currency, sub, previewItemId());
    if (ownLines === "proration") return [line];
    const unflagged: Record<string, unknown> = { ...line.parent.subscription_item_details };
    delete unflagged.proration;
    return [{ ...line, parent: { ...line.parent, subscription_item_details: unflagged } }];
  };
  const pendingLines = (sub: SubState | undefined, currency: string) =>
    pending.filter((p) => p.subscription === sub?.id).map((p) => prorationLine(p.amount, currency, sub, p.id));
  const pendingSum = (sub: SubState | undefined) =>
    pending.filter((p) => p.subscription === sub?.id).reduce((n, p) => n + p.amount, 0);
  const previewItemId = () => "ii_fixprev_" + Math.random().toString(36).slice(2, 10);
  const prorate = (seats: number, at: number) => {
    if (!pricing || seats <= 0) return { subtotal: 0, tax: 0, total: 0 };
    const { seatMinor, taxBps, periodStart, periodEnd } = pricing;
    const left = Math.min(Math.max(periodEnd - at, 0), periodEnd - periodStart);
    const subtotal = Math.round((seatMinor * seats * left) / (periodEnd - periodStart));
    const tax = Math.round((subtotal * taxBps) / 10000);
    return { subtotal, tax, total: subtotal + tax };
  };

  const server: Server = createServer((req, res) => {
    void (async () => {
      const raw = await readBody(req);
      const body = parseBody(req.headers["content-type"], raw);
      const method = req.method ?? "GET";
      const path = (req.url ?? "").split("?")[0];
      const query = new URLSearchParams((req.url ?? "").split("?")[1] ?? "");
      const call: StripeFixtureCall = { method, path, body };
      const key = req.headers["idempotency-key"];
      if (typeof key === "string") call.idempotencyKey = key;
      calls.push(call);
      const send = (obj: unknown, code = 200) => {
        call.status = code;
        res.writeHead(code, { "content-type": "application/json" }).end(JSON.stringify(obj));
      };
      /** Answer, and keep the answer for this request's idempotency key. */
      const sendKept = (obj: unknown, code = 200) => {
        if (call.idempotencyKey) idem.set(call.idempotencyKey, { raw, status: code, body: obj });
        send(obj, code);
      };

      // POST /v2/core/accounts — Connect onboarding's account create. The
      // response is the V2 Account shape (`object: "v2.core.account"`); only
      // `id` is read by the app, but the object tag is what a v2-vs-v1
      // assertion can key on.
      if (path === "/v2/core/accounts" && method === "POST") {
        return send({
          id: "acct_fixv2_" + Math.random().toString(36).slice(2, 10),
          object: "v2.core.account",
          dashboard: body.dashboard ?? null,
          metadata: body.metadata ?? {},
        });
      }

      // POST /v1/account_links — still V1 on purpose: the endpoint accepts a
      // V2 account id, so onboarding links did not move with the create call.
      if (path === "/v1/account_links" && method === "POST") {
        return send({
          object: "account_link",
          url: "https://connect.stripe.test/fixture-onboarding",
          expires_at: Math.floor(Date.now() / 1000) + 300,
        });
      }

      // GET/POST /v1/subscriptions/{id}
      const subMatch = /^\/v1\/subscriptions\/(sub_[A-Za-z0-9_]+)$/.exec(path);
      if (subMatch) {
        const s = subs.get(subMatch[1]);
        if (!s) return send({ error: { message: "no such subscription" } }, 404);
        if (method === "POST") {
          if (onUpdate) await onUpdate();
          if (inFlight?.land && call.idempotencyKey === inFlight.key) {
            // A `late` first send is still running: every re-send is answered
            // 409/429 and nothing is kept, until the test lands it.
            return send(
              { error: { type: inFlight.type, code: inFlight.code, message: "A request with this key is in progress." } },
              inFlight.status,
            );
          }
          if (inFlight && call.idempotencyKey === inFlight.key) {
            // The re-send meets the first send still running: Stripe answers it
            // 409/429 and keeps nothing for it. The first send then finishes.
            const first = inFlight;
            inFlight = null;
            send({ error: { type: first.type, code: first.code, message: "A request with this key is in progress." } }, first.status);
            idem.set(first.key, { raw: first.raw, status: 200, body: first.body });
            return;
          }
          const kept = call.idempotencyKey ? idem.get(call.idempotencyKey) : undefined;
          // items[0][id]=si_x&items[0][quantity]=2&proration_behavior=create_prorations
          const q = body["items[0][quantity]"];
          const apply = () => {
            if (q === undefined || !s.items[0]) return;
            const before = s.items[0].quantity;
            s.items[0].quantity = Number(q);
            // An always_invoice raise issues and charges an invoice for the
            // prorated seats, at the update's proration moment.
            if (body["proration_behavior"] === "always_invoice" && Number(q) > before) {
              const at = body["proration_date"] !== undefined ? Number(body["proration_date"]) : nowS();
              invoices.push({ subscription: s.id, ...prorate(Number(q) - before, at), prorationDate: at });
            }
          };
          const refused = refusal;
          if (refused) {
            refused.left -= 1;
            if (refused.left <= 0) refusal = null;
            if ("hangup" in refused) {
              // Stripe ran the request and kept its answer; the network lost it.
              if (refused.applied && !kept && refused.late && refused.resend && call.idempotencyKey) {
                const key = call.idempotencyKey;
                inFlight = {
                  key,
                  ...refused.resend,
                  raw,
                  body: null,
                  land: () => {
                    apply();
                    idem.set(key, { raw, status: 200, body: subJson(s) });
                  },
                };
              } else if (refused.applied && !kept) {
                apply();
                if (refused.resend && call.idempotencyKey)
                  inFlight = { key: call.idempotencyKey, ...refused.resend, raw, body: subJson(s) };
                else if (call.idempotencyKey)
                  idem.set(call.idempotencyKey, { raw, status: 200, body: subJson(s) });
              }
              res.socket?.destroy();
              return;
            }
          }
          if (kept) {
            if (kept.raw !== raw)
              return send(
                {
                  error: {
                    type: "idempotency_error",
                    message:
                      "Keys for idempotent requests can only be used with the same parameters they were first used with.",
                  },
                },
                400,
              );
            call.replayed = true;
            return send(kept.body, kept.status);
          }
          if (refused && !("hangup" in refused)) {
            return sendKept(
              {
                error: {
                  type: refused.type,
                  code: refused.code,
                  message: refused.message ?? "Your card was declined.",
                  payment_intent: refused.payment_intent,
                },
              },
              refused.status,
            );
          }
          apply();
          return sendKept(subJson(s));
        }
        return send(subJson(s));
      }

      // POST /v1/invoices (createPreview) or GET upcoming — the proration preview.
      if (path === "/v1/invoices/create_preview" || path.startsWith("/v1/invoices/upcoming")) {
        const sub = subs.get(String(body["subscription"] ?? ""));
        if (pricing) {
          const raised = Number(body["subscription_details[items][0][quantity]"] ?? 0);
          const at =
            body["subscription_details[proration_date]"] !== undefined
              ? Number(body["subscription_details[proration_date]"])
              : nowS();
          const p = prorate(raised - (sub?.items[0]?.quantity ?? 0), at);
          const currency = sub?.currency ?? "usd";
          const earlier = pendingSum(sub);
          return send({
            object: "invoice",
            customer: sub?.customer ?? null,
            currency,
            subtotal: p.subtotal + earlier,
            total: p.total + earlier,
            amount_due: p.total + earlier,
            lines: {
              object: "list",
              // Line amounts are tax-exclusive, as Stripe's are. The change's
              // own line first, then what earlier changes left pending.
              data: [...previewOwnLines(p.subtotal, currency, sub), ...pendingLines(sub, currency)],
            },
          });
        }
        const earlier = pendingSum(sub);
        return send({
          object: "invoice",
          customer: sub?.customer ?? null,
          currency: upcoming.currency,
          amount_due: upcoming.amount + earlier,
          total: upcoming.amount + earlier,
          lines: {
            object: "list",
            data: [
              ...previewOwnLines(upcoming.amount, upcoming.currency, sub),
              ...pendingLines(sub, upcoming.currency),
            ],
          },
        });
      }

      // GET /v1/invoiceitems?customer=&pending=true — what earlier changes left
      // on the customer's next invoice (`addPendingProration`).
      if (path === "/v1/invoiceitems" && method === "GET") {
        const customer = query.get("customer");
        const data =
          query.get("pending") === "true"
            ? pending
                .filter((p) => subs.get(p.subscription)?.customer === customer)
                .map((p) => ({
                  id: p.id,
                  object: "invoiceitem",
                  amount: p.amount,
                  customer,
                  currency: subs.get(p.subscription)?.currency ?? "usd",
                  invoice: null,
                  proration: true,
                  parent: { type: "subscription_details", subscription_details: { subscription: p.subscription } },
                }))
            : [];
        return send({ object: "list", data, has_more: false, url: "/v1/invoiceitems" });
      }

      // POST /v1/setup_intents — the card-handover offer.
      if (path === "/v1/setup_intents" && method === "POST") {
        const id = "seti_fix_" + Math.random().toString(36).slice(2, 10);
        return send({
          id,
          object: "setup_intent",
          status: "requires_payment_method",
          client_secret: id + "_secret_fix",
          customer: body.customer ?? null,
        });
      }
      const seti = /^\/v1\/setup_intents\/(seti_[A-Za-z0-9_]+)$/.exec(path);
      if (seti) {
        return send({
          id: seti[1],
          object: "setup_intent",
          status: "succeeded",
          payment_method: "pm_fix_confirmed",
          customer: siCustomer,
        });
      }

      // Customer payment methods + default (handover sweep + accept).
      const pm = /^\/v1\/customers\/(cus_[A-Za-z0-9_]+)\/payment_methods$/.exec(path);
      if (pm) {
        return send({
          object: "list",
          data: [{ id: "pm_fix_confirmed", object: "payment_method", type: "card", customer: pm[1] }],
        });
      }
      if (/^\/v1\/customers\/cus_[A-Za-z0-9_]+$/.exec(path) && method === "POST") {
        return send({ id: path.split("/").pop(), object: "customer" });
      }
      if (/^\/v1\/payment_methods\/pm_[A-Za-z0-9_]+\/attach$/.exec(path)) {
        return send({ id: "pm_fix_confirmed", object: "payment_method" });
      }

      // Everything else: an empty-but-valid object, so an unexpected call fails
      // an assertion loudly rather than crashing the SDK.
      return send({ object: "unknown", id: "fix_unhandled" });
    })();
  });

  await new Promise<void>((resolve) => server.listen(port, "127.0.0.1", resolve));
  // With port 0 the OS picks a free ephemeral port; server.address() is the
  // only place that real number is knowable. A fixed `port` argument still
  // round-trips through here unchanged.
  const address = server.address();
  const boundPort = typeof address === "object" && address !== null ? address.port : port;
  return {
    url: `http://127.0.0.1:${boundPort}`,
    host: "127.0.0.1",
    port: boundPort,
    calls,
    seedSubscription(sub) {
      subs.set(sub.id, {
        id: sub.id,
        customer: sub.customer,
        status: sub.status ?? "active",
        currency: sub.currency ?? "usd",
        items: [
          {
            id: sub.itemId ?? "si_fix_" + sub.id.slice(4, 10),
            quantity: sub.quantity ?? 1,
            price: {
              id: sub.priceId ?? "price_fix_pro",
              billing_scheme: sub.scheme ?? "tiered",
              unit_amount: sub.unitAmount ?? null,
              interval: sub.interval ?? "month",
            },
          },
        ],
      });
    },
    setUpcomingProration(amountMinor, currency = "usd") {
      upcoming = { amount: amountMinor, currency };
    },
    setUpcomingOwnLines(shape) {
      ownLines = shape;
    },
    addPendingProration(subscriptionId, amountMinor) {
      pending.push({ id: "ii_fixpend_" + Math.random().toString(36).slice(2, 10), subscription: subscriptionId, amount: amountMinor });
    },
    setProrationPricing(p) {
      pricing = p;
    },
    setClock(unixSeconds) {
      clock = unixSeconds;
    },
    invoices,
    itemQuantity(subscriptionId) {
      return subs.get(subscriptionId)?.items[0]?.quantity;
    },
    setSetupIntentCustomer(customerId) {
      siCustomer = customerId;
    },
    refuseUpdates(r) {
      refusal = { ...r, left: r.times ?? 1 };
    },
    landInFlight() {
      const running = inFlight;
      if (!running?.land) throw new Error("no late send is running");
      inFlight = null;
      running.land();
    },
    onUpdate(fn) {
      onUpdate = fn;
    },
    reset() {
      subs.clear();
      calls.length = 0;
      upcoming = { amount: 0, currency: "usd" };
      ownLines = "proration";
      refusal = null;
      inFlight = null;
      onUpdate = null;
      pricing = null;
      clock = null;
      pending.length = 0;
      invoices.length = 0;
      idem.clear();
    },
    close() {
      return new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}
