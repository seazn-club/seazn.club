"use client";

// "Delete quick match" on a row of /admin/quick-matches: staff take a bad stream down. It asks first, in the page (the house dialog, as
// "Remove card" and "Downgrade org" do), because nothing brings the match back. English only: /admin owes no dictionary keys.
import { useState } from "react";
import { useRouter } from "next/navigation";
import { useConfirm } from "@/components/ui/confirm-provider";

export function DeleteQuickMatchButton({ id, sides, live }: { id: string; sides: string[]; live: boolean }) {
  const router = useRouter();
  const confirm = useConfirm();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [leftRunning, setLeftRunning] = useState(false);

  async function remove() {
    const ok = await confirm({
      title: "Delete this quick match?",
      body: `${sides.join(", ")}. ${live ? "Its stream stops now. " : ""}The match, its scores and any replay are gone for everyone, and its link stops working. This cannot be undone.`,
      confirmLabel: "Delete quick match",
      cancelLabel: "Cancel",
      tone: "danger",
    });
    if (!ok) return;
    setBusy(true);
    setError("");
    try {
      const res = await fetch(`/api/admin/quick-matches/${id}`, { method: "DELETE" });
      const d = (await res.json().catch(() => ({}))) as { error?: string; data?: { streamLeftRunning: boolean } };
      if (!res.ok) throw new Error(d.error ?? `Failed (${res.status})`);
      // Not refreshed when the stream runs on: that would take the row away, and these words with it.
      if (d.data?.streamLeftRunning) setLeftRunning(true);
      else router.refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Error");
    } finally {
      setBusy(false);
    }
  }

  if (leftRunning) {
    return (
      <p role="alert" data-testid="qm-delete-left-running" className="text-xs text-amber-400">
        This quick match is deleted. Its stream could not be stopped. It will end by itself at its time limit.
      </p>
    );
  }
  return (
    <>
      <button
        type="button"
        data-testid="qm-delete"
        onClick={remove}
        disabled={busy}
        className="whitespace-nowrap rounded bg-slate-700 px-3 py-1 text-xs text-white hover:bg-slate-600 disabled:opacity-40"
      >
        {busy ? "Deleting…" : "Delete quick match"}
      </button>
      {error && <p role="alert" data-testid="qm-delete-error" className="mt-1 text-xs text-red-400">{error}</p>}
    </>
  );
}
