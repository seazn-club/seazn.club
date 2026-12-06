"use client";

// Staff-set extra organisation places. The payer no longer buys places
// themselves; staff set the number here after a conversation, with a reason that lands in the audit row and the Adjustments log. The
// server decides what is charged (only places above what this period already paid for) and tells the payer by email.
//
// /admin is staff-only and English-only: no dictionary keys are owed (AdminPlanPanel's rule).
import { useState } from "react";
import { useRouter } from "next/navigation";
import { postJson } from "@/lib/api-post";
import { formatMoneyExact } from "@/lib/format-money-exact";

export type ExtraOrgPlaces = {
  places: number;
  paidThisPeriod: number;
  interval: "month" | "year";
  priceMinor: number;
  currency: string;
};

type Saved = { previous: number; extraOrgs: number; charged: boolean; timing: "now" | "next_invoice" | "none" };

const inputCls =
  "rounded border border-slate-600 bg-slate-700 px-2 py-1 text-sm text-white placeholder:text-slate-500";

const TIMING: Record<Saved["timing"], string> = {
  now: "charged now",
  next_invoice: "charged on the next invoice",
  none: "no charge this period",
};

export function AdminExtraOrgPlaces({
  orgId,
  places,
  max,
}: {
  orgId: string;
  /** null: the org's group has no live paid subscription, or its plan sells no place. "unavailable": Stripe could not be read. */
  places: ExtraOrgPlaces | null | "unavailable";
  /** The largest count the route accepts (MAX_EXTRA_ORGS). */
  max: number;
}) {
  const router = useRouter();
  const current = places && places !== "unavailable" ? places.places : 0;
  const [count, setCount] = useState(String(current));
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState<Saved | null>(null);

  if (places === null || places === "unavailable") {
    return (
      <div className="rounded-lg bg-slate-800 p-4" data-testid="extra-org-places">
        <h2 className="text-xs font-semibold uppercase tracking-wide text-slate-400">Extra organisation places</h2>
        <p className="mt-2 text-xs text-slate-500" data-testid="extra-org-places-none">
          {places === null
            ? "This organisation's bill has no live paid subscription that sells extra organisation places."
            : "Could not read the subscription from Stripe."}
        </p>
      </div>
    );
  }

  const parsed = Number(count);
  const countValid = count.trim() !== "" && Number.isInteger(parsed) && parsed >= 0 && parsed <= max;

  async function save() {
    if (!reason.trim() || !countValid || busy) return;
    setBusy(true);
    setError("");
    setSaved(null);
    const res = await postJson<Saved>(`/api/admin/orgs/${orgId}/extra-org-places`, { count: parsed, reason: reason.trim() });
    setBusy(false);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    setSaved(res.data);
    setReason("");
    router.refresh();
  }

  return (
    <div className="rounded-lg bg-slate-800 p-4 space-y-3" data-testid="extra-org-places">
      <h2 className="text-xs font-semibold uppercase tracking-wide text-slate-400">Extra organisation places</h2>
      <div className="flex flex-wrap items-center gap-3 text-sm text-slate-300">
        <span data-testid="extra-org-places-count">Extra organisation places: {places.places}</span>
        <span className="text-xs text-slate-400" data-testid="extra-org-places-paid">
          paid this period: {places.paidThisPeriod}
        </span>
        <span className="text-xs text-slate-400" data-testid="extra-org-places-price">
          {formatMoneyExact(places.priceMinor, places.currency)} per place per {places.interval}
        </span>
      </div>
      <p className="text-xs text-slate-500">
        Places up to what this period already paid for are free; places above it are charged at once on a yearly bill and on the next
        invoice on a monthly one. Lowering refunds nothing. The payer is emailed.
      </p>
      {error && (
        <p className="rounded bg-red-950/60 px-3 py-2 text-xs text-red-300" data-testid="extra-org-places-error">
          {error}
        </p>
      )}
      {saved && (
        <p className="rounded bg-emerald-950/50 px-3 py-2 text-xs text-emerald-200" data-testid="extra-org-places-saved">
          {saved.previous === saved.extraOrgs
            ? `No change: already ${saved.extraOrgs}.`
            : `Saved: ${saved.previous} → ${saved.extraOrgs}, ${TIMING[saved.timing]}.`}
        </p>
      )}
      <div className="flex flex-wrap items-end gap-2">
        <label className="text-xs text-slate-400">
          Places
          <input
            type="number"
            min={0}
            max={max}
            step={1}
            value={count}
            onChange={(e) => setCount(e.target.value)}
            className={`${inputCls} ml-2 w-20`}
            data-testid="extra-org-places-input"
          />
        </label>
        <input
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          placeholder="Reason (required)"
          maxLength={500}
          className={`${inputCls} min-w-64 flex-1`}
          data-testid="extra-org-places-reason"
        />
        <button
          type="button"
          onClick={save}
          disabled={!reason.trim() || !countValid || busy}
          className="rounded bg-purple-700 px-3 py-1 text-sm font-medium text-white hover:bg-purple-600 disabled:opacity-50"
          data-testid="extra-org-places-save"
        >
          {busy ? "…" : "Save places"}
        </button>
      </div>
    </div>
  );
}
