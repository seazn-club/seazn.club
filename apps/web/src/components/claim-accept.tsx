"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { api } from "@/lib/client";
import { routes } from "@/lib/routes";
import { ClaimDobStep } from "@/components/claim-dob-step";

/** Accept a claim the current (logged-in) user is viewing (PROMPT-53). One tap claims; a player's record with no date of birth then asks
 *  for it once, here, before going on (ClaimDobStep). */
export function ClaimAccept({ token, personName }: { token: string; personName: string }) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [askDob, setAskDob] = useState(false);

  function goOn() {
    router.push(`${routes.me()}?claimed=1`);
    router.refresh();
  }

  async function accept() {
    setError(null);
    setBusy(true);
    try {
      const out = await api<{ ask_dob?: boolean }>(`/api/claims/${token}/accept`, { method: "POST" });
      if (out.ask_dob) setAskDob(true);
      else goOn();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to claim");
      setBusy(false);
    }
  }

  if (askDob) return <ClaimDobStep token={token} onDone={goOn} />;

  return (
    <div className="space-y-3">
      <button onClick={accept} disabled={busy} className="btn btn-primary min-h-11 w-full py-2.5">
        {busy ? "Claiming…" : `This is me — claim ${personName}`}
      </button>
      {error && (
        <p className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-600">{error}</p>
      )}
    </div>
  );
}
