"use client";

// The sale switches (discount switch spec 2026-12-13, Task 6): one card per product on /admin/settings, under the fee card.
// Writes PUT /api/admin/settings `{ discount: { product, on, percent? } }`, superadmin-only server-side; `canWrite` is the form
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
  DISCOUNT_PERCENT_MAX,
  DISCOUNT_PERCENT_MIN,
  DISCOUNT_PRODUCTS,
  DISCOUNT_PRODUCT_LABEL,
  isDiscountPercent,
  type DiscountProduct,
} from "@/lib/discount-products";

/** One row of a card's "recent changes": the staff-log row `setDiscount` wrote (when, who, and the detail it recorded). */
export interface DiscountChange {
  at: string;
  actorEmail: string;
  detail: unknown;
}

/** What a card shows for one product. `percent` and `changedAt` are null only for a product that was never switched on. */
export interface DiscountCardState {
  on: boolean;
  percent: number | null;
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
    return d.oldOn === true && typeof d.oldPercent === "number" && d.oldPercent !== d.newPercent
      ? `Changed ${d.oldPercent}% to ${d.newPercent}%`
      : `Switched on at ${d.newPercent}%`;
  }
  return "Changed";
}

/**
 * What a sale does, in the confirm's words. Pro is NOT "every checkout": its coupon is applied to the FIRST payment only, and only
 * for a billing group that has never had Pro (owner decision, 2026-12-13); the packs and the pass take it off every new checkout.
 */
function saleSentence(product: DiscountProduct, percent: number): string {
  return product === "pro"
    ? `New Pro subscribers (groups that never had Pro) get ${percent}% off their first payment, until you switch it off.`
    : `Every new checkout for ${DISCOUNT_PRODUCT_LABEL[product]} gets ${percent}% off until you switch it off.`;
}

/** The part of the route's answer the card reads back; anything that is not exactly this is ignored and the refresh decides. */
function storedOf(x: unknown): { on: boolean; percent: number; changedAt: string } | null {
  if (typeof x !== "object" || x === null) return null;
  const v = x as Record<string, unknown>;
  if (typeof v.on !== "boolean" || !isDiscountPercent(v.percent) || typeof v.changedAt !== "string") return null;
  return { on: v.on, percent: v.percent, changedAt: v.changedAt };
}

export function AdminDiscountSettings({ initial, canWrite }: { initial: DiscountCards; canWrite: boolean }) {
  const router = useRouter();
  const confirm = useConfirm();
  const [cards, setCards] = useState(initial);
  const [seen, setSeen] = useState(initial);
  const [drafts, setDrafts] = useState(() => draftsOf(initial));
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

  async function send(product: DiscountProduct, change: { on: boolean; percent?: number }) {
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
        [product]: { ...prev[product], on: stored.on, percent: stored.percent, changedAt: stored.changedAt, actorEmail: null },
      }));
      setDrafts((prev) => ({ ...prev, [product]: String(stored.percent) }));
    }
    setNotes((prev) => ({ ...prev, [product]: { kind: "applied", text: stored?.on ? "Sale is on." : "Sale is off." } }));
    router.refresh();
  }

  /** Run one write: the guard, the busy flag, the inline error. `ask` (the on / apply paths) may refuse by resolving false. */
  async function run(product: DiscountProduct, change: { on: boolean; percent?: number }, ask?: () => Promise<boolean>) {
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
    const label = DISCOUNT_PRODUCT_LABEL[product];
    const changing = cards[product].on;
    return run(product, { on: true, percent }, () =>
      confirm({
        title: changing ? `Change the ${label} sale to ${percent}%?` : `Put ${label} on sale at ${percent}%?`,
        body: saleSentence(product, percent),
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
          is for new subscribers only and takes the percent off their first payment.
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
        const valid = isDiscountPercent(parsed);
        const note = notes[product];
        const working = busy !== null;
        return (
          <div key={product} className="rounded-lg bg-slate-800 p-4 space-y-3 max-w-xl" data-testid={`admin-discount-${product}`}>
            <div className="flex items-center justify-between gap-3">
              <h3 className="text-sm font-semibold text-white">{label}</h3>
              <div className="flex items-center gap-2">
                <span className={card.on ? "text-xs font-medium text-emerald-400" : "text-xs text-slate-400"}>
                  {card.on ? `On: ${card.percent}% off` : "Off"}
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
              {canWrite && card.on && (
                <button
                  type="button"
                  disabled={working || !valid || parsed === card.percent}
                  onClick={() => startSale(product)}
                  className="rounded bg-purple-700 px-3 py-1.5 text-sm font-medium text-white hover:bg-purple-600 disabled:opacity-50"
                >
                  {busy === product ? "Working…" : "Apply"}
                </button>
              )}
              {note?.kind === "applied" && <span className="text-xs text-emerald-400">{note.text}</span>}
              {note?.kind === "error" && <span className="text-xs text-red-400">{note.text}</span>}
              {!valid && (
                <span className="text-xs text-amber-400">
                  A whole number from {DISCOUNT_PERCENT_MIN} to {DISCOUNT_PERCENT_MAX}
                </span>
              )}
            </div>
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
