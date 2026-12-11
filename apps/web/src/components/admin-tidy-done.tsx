"use client";

// "Mark done" for a PARKED hand-over tidy-up on /admin/billing-events: staff finished it by hand in Stripe, so the row leaves the list.
import { useState } from "react";
import { useRouter } from "next/navigation";
import { api } from "@/lib/client";

export function MarkTidyDoneButton({ id }: { id: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function run() {
    setBusy(true);
    setError(null);
    try {
      // The ledger id has a colon in it: sent percent-encoded.
      await api(`/api/admin/billing-events/${encodeURIComponent(id)}/done`, { method: "POST" });
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed");
      setBusy(false);
    }
  }

  return (
    <span className="inline-flex items-center gap-2">
      <button
        type="button"
        disabled={busy}
        onClick={run}
        className="rounded-md border border-emerald-500/60 px-2.5 py-1 text-xs font-medium text-emerald-300 transition hover:bg-emerald-500/10 disabled:opacity-50"
      >
        {busy ? "Marking…" : "Mark done"}
      </button>
      {error && <span className="text-xs text-red-400">{error}</span>}
    </span>
  );
}
