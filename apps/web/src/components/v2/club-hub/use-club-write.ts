"use client";

// One write at a time from the clubs list, a club's page or a team's page, and what came of it when it was refused.
import { useState } from "react";
import { useMsg } from "@/components/i18n/dict-provider";
import { ApiV1Error } from "@/lib/client-v1";

/** `error`: the reason in words. `paywall`: the feature a bigger plan has more of. At most one of the two is set. */
export function useClubWrite() {
  const msg = useMsg();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [paywall, setPaywall] = useState<string | null>(null);

  /** Takes the last refusal away. */
  function clear() {
    setError(null);
    setPaywall(null);
  }

  /** True when it worked, so that a caller that moves on afterwards can stay where the refusal is shown. */
  async function run(work: () => Promise<unknown>): Promise<boolean> {
    setBusy(true);
    clear();
    try {
      await work();
      return true;
    } catch (err) {
      if (err instanceof ApiV1Error && err.code === "PAYMENT_REQUIRED") setPaywall(String(err.extra.feature_key ?? ""));
      else setError(err instanceof Error ? err.message : msg("clubs.overview.saveFailed"));
      return false;
    } finally {
      setBusy(false);
    }
  }
  return { busy, error, paywall, run, clear };
}
