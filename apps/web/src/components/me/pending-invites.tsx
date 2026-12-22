"use client";

// "Pending invites" (v11.1), above /me's tabs: one row per open officiating invite, each accepted independently by id — no
// token in this URL, the session's verified login email is what proves it. An official belongs to several clubs, so an
// invite can be waiting on somebody who officiates already and on somebody with no official record at all; both see it here,
// and nowhere else on the page.
import { useState } from "react";
import { useRouter } from "next/navigation";
import { apiV1 } from "@/lib/client-v1";
import { useMsg } from "@/components/i18n/dict-provider";
import type { PendingOfficiatingClaim } from "@/server/usecases/me-officiating";

export function PendingInvites({ claims }: { claims: PendingOfficiatingClaim[] }) {
  const msg = useMsg();
  const router = useRouter();
  const [items, setItems] = useState(claims);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function accept(id: string) {
    setBusyId(id);
    setError(null);
    try {
      await apiV1(`/api/v1/me/officiating-claims/${id}/accept`, { method: "POST" });
      setItems((prev) => prev.filter((c) => c.id !== id));
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : msg("me.off.failed"));
    } finally {
      setBusyId(null);
    }
  }

  if (items.length === 0) return null;

  return (
    <section className="mb-8 space-y-2" aria-label={msg("me.off.pendingInvites")}>
      <p className="text-xs font-medium uppercase tracking-wide text-slate-400">
        {msg("me.off.pendingInvites")}
      </p>
      <ul className="space-y-2">
        {items.map((c) => (
          <li
            key={c.id}
            className="card flex flex-wrap items-center justify-between gap-3 border-l-4 border-l-purple-400 p-4"
          >
            <p className="min-w-0 text-sm text-slate-700">
              {msg("me.off.pendingInvite", { org: c.org_name, name: c.official_name })}
            </p>
            <button
              type="button"
              className="btn btn-primary py-1.5 text-sm"
              disabled={busyId === c.id}
              onClick={() => void accept(c.id)}
            >
              {msg("me.off.accept")}
            </button>
          </li>
        ))}
      </ul>
      {error && <p className="text-xs text-red-500">{error}</p>}
    </section>
  );
}
