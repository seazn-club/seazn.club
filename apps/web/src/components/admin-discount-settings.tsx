"use client";

// The sale switches (discount switch spec 2026-12-13, Task 6): one card per product on /admin/settings, under the fee card.
// Writes PUT /api/admin/settings `{ discount: { product, on, percent?, months? } }` (months: Pro's sale length, billing redesign
// PR 6 Task 2), superadmin-only server-side; `canWrite` is the form
// expressing that same split (see admin-platform-settings.tsx), because the page is only gated on requireStaff().
//
// Switching ON, or applying a new % while ON, asks first (house modal, never window.confirm): it starts a sale on every new
// checkout. Switching OFF asks nothing: it only ever stops one. The route answers in the `{ ok, data }` envelope, so the stored
// setting is read from `data.discounts[product]`, and the card shows what the server reports, never what the click hoped for. After a
// write the page is refreshed so the "recent changes" list (read server-side from the staff log) and the "by <email>" line follow.
import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useConfirm } from "@/components/ui/confirm-provider";
import {
  DISCOUNT_MONTHS_DEFAULT,
  DISCOUNT_MONTHS_MAX,
  DISCOUNT_MONTHS_MIN,
  DISCOUNT_PERCENT_MAX,
  DISCOUNT_PERCENT_MIN,
  DISCOUNT_PRODUCTS,
  DISCOUNT_PRODUCT_LABEL,
  isDiscountMonths,
  isDiscountPercent,
  type DiscountProduct,
} from "@/lib/discount-products";

/** One row of a card's "recent changes": the staff-log row `setDiscount` wrote (when, who, and the detail it recorded). */
export interface DiscountChange {
  at: string;
  actorEmail: string;
  detail: unknown;
}

/**
 * What a card shows for one product. `percent` and `changedAt` are null only for a product that was never switched on.
 * `months` is Pro's sale length: null for the packs and the pass (they have none) and for a Pro that was never switched on.
 */
export interface DiscountCardState {
  on: boolean;
  percent: number | null;
  months: number | null;
  /** True while the sale is ON but Stripe no longer has its coupon (deleted in the dashboard): buyers see no sale, so staff must switch it off and on. */
  couponMissing: boolean;
  changedAt: string | null;
  actorEmail: string | null;
  history: DiscountChange[];
}

export type DiscountCards = Record<DiscountProduct, DiscountCardState>;

type Note = { kind: "applied" | "error"; text: string };

const draftsOf = (cards: DiscountCards): Record<DiscountProduct, string> =>
  Object.fromEntries(DISCOUNT_PRODUCTS.map((p) => [p, cards[p].percent === null ? "" : String(cards[p].percent)])) as Record<
    DiscountProduct,
    string
  >;

/** Deterministic on server and client (a locale or time-zone format would differ between the two and mismatch on hydration). */
const when = (iso: string) => `${iso.slice(0, 16).replace("T", " ")} UTC`;

/** The one line a staff-log row reads as. The detail is the jsonb `setDiscount` wrote; anything else reads as a plain "Changed". */
function describeChange(detail: unknown): string {
  const d = typeof detail === "object" && detail !== null ? (detail as Record<string, unknown>) : {};
  if (d.on === false) return "Switched off";
  if (d.on === true && typeof d.newPercent === "number") {
    // Pro's rows also carry the sale length; a row for the packs or the pass has none.
    const length = typeof d.newMonths === "number" ? ` for ${d.newMonths} ${d.newMonths === 1 ? "month" : "months"}` : "";
    if (d.oldOn === true && typeof d.oldPercent === "number" && d.oldPercent !== d.newPercent) {
      return `Changed ${d.oldPercent}% to ${d.newPercent}%${length}`;
    }
    if (d.oldOn === true && typeof d.oldMonths === "number" && typeof d.newMonths === "number" && d.oldMonths !== d.newMonths) {
      return `Changed ${d.oldMonths} to ${d.newMonths} months at ${d.newPercent}%`;
    }
    return `Switched on at ${d.newPercent}%${length}`;
  }
  return "Changed";
}

/** How long a Pro sale lasts, in staff words: one month is the first payment, a longer sale is named by its months. */
const monthsPhrase = (months: number): string => (months === 1 ? "their first payment" : `for the first ${months} months`);

/** What a longer sale means for a buyer who pays yearly: the coupon covers the first twelve months, so the one yearly invoice is discounted whole. */
const ANNUAL_NOTE = "annual buyers get their whole first year at the sale price";

/**
 * What a monthly subscriber who moves to yearly keeps while a Pro sale is running. The switch is an immediate invoice, the Pro coupon
 * rides the subscription, so the whole yearly payment is discounted. Owner ruling 2026-12-15 (option A): allowed by design, so staff are
 * told here; the buyer copy and the billing behaviour are unchanged.
 */
const SWITCH_NOTE = "A monthly subscriber who switches to yearly while the sale is running gets the sale discount on the whole yearly payment.";

/**
 * What a sale does, in the confirm's words. Pro is NOT "every checkout": its coupon is applied for the first `months` months only,
 * and only for a billing group that has never had Pro (owner decision, 2026-12-13; months: owner 12-14); the packs and the pass
 * take it off every new checkout.
 */
function saleSentence(product: DiscountProduct, percent: number, months: number): string {
  return product === "pro"
    ? `New Pro subscribers (groups that never had Pro) get ${percent}% off ${monthsPhrase(months)}${
        months === 1 ? "" : ` (${ANNUAL_NOTE})`
      }, until you switch it off. ${SWITCH_NOTE}`
    : `Every new checkout for ${DISCOUNT_PRODUCT_LABEL[product]} gets ${percent}% off until you switch it off.`;
}

/** The "On: ..." label of a card. Pro's names its months; the others stay as they were. */
function onLabel(product: DiscountProduct, percent: number | null, months: number | null): string {
  if (product !== "pro") return `On: ${percent}% off`;
  const m = months ?? DISCOUNT_MONTHS_DEFAULT;
  return m === 1 ? `On: ${percent}% off the first payment` : `On: ${percent}% off for the first ${m} months (annual: the whole first year)`;
}

/**
 * The part of the route's answer the card reads back; anything that is not exactly this is ignored and the refresh decides.
 * `months` is absent for the packs and the pass, and for a Pro row stored before months existed (the card reads that as one).
 */
function storedOf(x: unknown): { on: boolean; percent: number; changedAt: string; months: number | null } | null {
  if (typeof x !== "object" || x === null) return null;
  const v = x as Record<string, unknown>;
  if (typeof v.on !== "boolean" || !isDiscountPercent(v.percent) || typeof v.changedAt !== "string") return null;
  return { on: v.on, percent: v.percent, changedAt: v.changedAt, months: isDiscountMonths(v.months) ? v.months : null };
}

export function AdminDiscountSettings({ initial, canWrite }: { initial: DiscountCards; canWrite: boolean }) {
  const router = useRouter();
  const confirm = useConfirm();
  const [cards, setCards] = useState(initial);
  const [seen, setSeen] = useState(initial);
  const [drafts, setDrafts] = useState(() => draftsOf(initial));
  // Pro's sale length, as typed. Only Pro has one, so it is one string rather than one per product.
  const [monthsDraft, setMonthsDraft] = useState(() => String(initial.pro.months ?? DISCOUNT_MONTHS_DEFAULT));
  const [busy, setBusy] = useState<DiscountProduct | null>(null);
  const [notes, setNotes] = useState<Partial<Record<DiscountProduct, Note>>>({});
  // One write at a time across the section. State is read through the closure a second click can beat; the ref is not.
  const inFlight = useRef(false);

  // The page was refreshed after a write (or by anything else): the server's rows are the truth, so the cards follow them.
  // The drafts stay: a half-typed percent on another card is not the server's to wipe.
  if (initial !== seen) {
    setSeen(initial);
    setCards(initial);
  }

  async function send(product: DiscountProduct, change: { on: boolean; percent?: number; months?: number }) {
    const res = await fetch("/api/admin/settings", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ discount: { product, ...change } }),
    });
    const body = (await res.json().catch(() => null)) as {
      error?: string;
      data?: { discounts?: Record<string, unknown> };
    } | null;
    if (!res.ok) throw new Error(body?.error ?? `Save failed (${res.status})`);
    const stored = storedOf(body?.data?.discounts?.[product]);
    if (stored) {
      setCards((prev) => ({
        ...prev,
        [product]: {
          ...prev[product],
          on: stored.on,
          percent: stored.percent,
          months: product === "pro" ? (stored.months ?? DISCOUNT_MONTHS_DEFAULT) : null,
          // Whatever was written, a write mints a new coupon or turns the sale off: neither leaves a deleted coupon to report.
          couponMissing: false,
          changedAt: stored.changedAt,
          actorEmail: null,
        },
      }));
      setDrafts((prev) => ({ ...prev, [product]: String(stored.percent) }));
      if (product === "pro") setMonthsDraft(String(stored.months ?? DISCOUNT_MONTHS_DEFAULT));
    }
    setNotes((prev) => ({ ...prev, [product]: { kind: "applied", text: stored?.on ? "Sale is on." : "Sale is off." } }));
    router.refresh();
  }

  /** Run one write: the guard, the busy flag, the inline error. `ask` (the on / apply paths) may refuse by resolving false. */
  async function run(product: DiscountProduct, change: { on: boolean; percent?: number; months?: number }, ask?: () => Promise<boolean>) {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(product);
    setNotes((prev) => ({ ...prev, [product]: undefined }));
    try {
      if (ask && !(await ask())) return;
      await send(product, change);
    } catch (err) {
      setNotes((prev) => ({ ...prev, [product]: { kind: "error", text: err instanceof Error ? err.message : "Save failed" } }));
      // The card keeps what it showed, but what it showed may be stale (a 409 because someone else switched it off, or an answer
      // that never arrived for a write that did land): re-read the server's rows so the card resyncs.
      router.refresh();
    } finally {
      inFlight.current = false;
      setBusy(null);
    }
  }

  function startSale(product: DiscountProduct) {
    const percent = Number(drafts[product].trim());
    if (!isDiscountPercent(percent)) return Promise.resolve();
    // Months go with a Pro sale only; a packs or pass card sends none (the route would refuse it).
    const months = product === "pro" ? Number(monthsDraft.trim()) : undefined;
    if (product === "pro" && !isDiscountMonths(months)) return Promise.resolve();
    const label = DISCOUNT_PRODUCT_LABEL[product];
    const changing = cards[product].on;
    // Only the months changed on a Pro sale that is already on: the percent is the one it has, so the title names the months instead.
    const onlyMonthsChanged =
      product === "pro" && changing && cards.pro.percent === percent && (cards.pro.months ?? DISCOUNT_MONTHS_DEFAULT) !== months;
    return run(product, { on: true, percent, ...(months === undefined ? {} : { months }) }, () =>
      confirm({
        title: onlyMonthsChanged
          ? `Change the ${label} sale to ${months} ${months === 1 ? "month" : "months"}?`
          : changing
            ? `Change the ${label} sale to ${percent}%?`
            : `Put ${label} on sale at ${percent}%?`,
        body: saleSentence(product, percent, months ?? DISCOUNT_MONTHS_DEFAULT),
        confirmLabel: changing ? "Apply" : "Switch on",
      }),
    );
  }

  const toggle = (product: DiscountProduct) => (cards[product].on ? run(product, { on: false }) : startSale(product));

  return (
    <section className="space-y-3" data-testid="admin-discounts">
      <div>
        <h2 className="text-base font-semibold text-white">Discounts</h2>
        <p className="mt-1 text-xs text-slate-400">
          Put a product on sale at checkout, from {DISCOUNT_PERCENT_MIN}% to {DISCOUNT_PERCENT_MAX}% off. The list price
          never changes; the discount is applied at checkout and shown beside the struck-through price. Pro&rsquo;s sale
          is for new subscribers only; its length is set in months ({DISCOUNT_MONTHS_MIN} to {DISCOUNT_MONTHS_MAX}, counted from
          the start of the trial), and one month is their first payment.
        </p>
        {!canWrite && (
          <p className="mt-1 text-xs text-slate-400">Read-only: changing a sale needs the superadmin role.</p>
        )}
      </div>
      {DISCOUNT_PRODUCTS.map((product) => {
        const card = cards[product];
        const label = DISCOUNT_PRODUCT_LABEL[product];
        const draft = drafts[product];
        const parsed = Number(draft.trim());
        const hasMonths = product === "pro";
        const monthsParsed = Number(monthsDraft.trim());
        const monthsValid = !hasMonths || isDiscountMonths(monthsParsed);
        // A sale can be sent only when every field it carries is valid; the percent message below names the percent alone.
        const percentValid = isDiscountPercent(parsed);
        const valid = percentValid && monthsValid;
        const note = notes[product];
        const working = busy !== null;
        return (
          <div key={product} className="rounded-lg bg-slate-800 p-4 space-y-3 max-w-xl" data-testid={`admin-discount-${product}`}>
            <div className="flex items-center justify-between gap-3">
              <h3 className="text-sm font-semibold text-white">{label}</h3>
              <div className="flex items-center gap-2">
                <span className={card.on ? "text-xs font-medium text-emerald-400" : "text-xs text-slate-400"}>
                  {card.on ? onLabel(product, card.percent, card.months) : "Off"}
                </span>
                <button
                  type="button"
                  role="switch"
                  aria-checked={card.on}
                  aria-label={`Discount on: ${label}`}
                  disabled={!canWrite || working || (!card.on && !valid)}
                  onClick={() => toggle(product)}
                  className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors disabled:opacity-50 ${
                    card.on ? "bg-emerald-600" : "bg-slate-600"
                  }`}
                >
                  <span
                    className={`inline-block h-5 w-5 rounded-full bg-white transition-transform ${
                      card.on ? "translate-x-5" : "translate-x-0.5"
                    }`}
                  />
                </button>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <input
                type="number"
                min={DISCOUNT_PERCENT_MIN}
                max={DISCOUNT_PERCENT_MAX}
                step={1}
                value={draft}
                onChange={(e) => {
                  setDrafts((prev) => ({ ...prev, [product]: e.target.value }));
                  setNotes((prev) => ({ ...prev, [product]: undefined }));
                }}
                aria-label={`Discount percent: ${label}`}
                disabled={!canWrite || working}
                className="w-24 rounded bg-slate-900 border border-slate-700 px-2 py-1.5 text-sm text-white disabled:opacity-50"
              />
              <span className="text-sm text-slate-400">% off</span>
              {hasMonths && (
                <>
                  <input
                    type="number"
                    min={DISCOUNT_MONTHS_MIN}
                    max={DISCOUNT_MONTHS_MAX}
                    step={1}
                    value={monthsDraft}
                    onChange={(e) => {
                      setMonthsDraft(e.target.value);
                      setNotes((prev) => ({ ...prev, [product]: undefined }));
                    }}
                    aria-label={`Discount months: ${label}`}
                    disabled={!canWrite || working}
                    className="w-20 rounded bg-slate-900 border border-slate-700 px-2 py-1.5 text-sm text-white disabled:opacity-50"
                  />
                  <span className="text-sm text-slate-400">months</span>
                </>
              )}
              {canWrite && card.on && (
                <button
                  type="button"
                  disabled={working || !valid || (parsed === card.percent && (!hasMonths || monthsParsed === (card.months ?? DISCOUNT_MONTHS_DEFAULT)))}
                  onClick={() => startSale(product)}
                  className="rounded bg-purple-700 px-3 py-1.5 text-sm font-medium text-white hover:bg-purple-600 disabled:opacity-50"
                >
                  {busy === product ? "Working…" : "Apply"}
                </button>
              )}
              {note?.kind === "applied" && <span className="text-xs text-emerald-400">{note.text}</span>}
              {note?.kind === "error" && <span className="text-xs text-red-400">{note.text}</span>}
              {!percentValid && (
                <span className="text-xs text-amber-400">
                  A whole number from {DISCOUNT_PERCENT_MIN} to {DISCOUNT_PERCENT_MAX}
                </span>
              )}
              {!monthsValid && (
                <span className="text-xs text-amber-400">
                  Months: a whole number from {DISCOUNT_MONTHS_MIN} to {DISCOUNT_MONTHS_MAX}
                </span>
              )}
            </div>
            {card.couponMissing && (
              <p className="text-xs font-medium text-red-400">Coupon missing in Stripe: switch the sale off and on to mint a new one</p>
            )}
            <p className="text-xs text-slate-400">
              {card.changedAt === null
                ? "Never switched on."
                : `${card.on ? "On" : "Off"} since ${when(card.changedAt)}${card.actorEmail ? ` by ${card.actorEmail}` : ""}`}
            </p>
            <div>
              <h4 className="text-xs font-semibold text-slate-300">Recent changes</h4>
              {card.history.length === 0 ? (
                <p className="mt-1 text-xs text-slate-500">No changes yet.</p>
              ) : (
                <ul className="mt-1 space-y-0.5">
                  {card.history.map((h, i) => (
                    <li key={`${h.at}-${i}`} className="text-xs text-slate-400">
                      {when(h.at)}: {describeChange(h.detail)} ({h.actorEmail})
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        );
      })}
    </section>
  );
}
