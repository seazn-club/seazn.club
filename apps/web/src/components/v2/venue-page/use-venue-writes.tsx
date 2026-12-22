"use client";

// One write at a time from a venue screen, and what came of it.
import { useState } from "react";
import { useRouter } from "next/navigation";
import { useMsg } from "@/components/i18n/dict-provider";
import { venueActionError } from "@/components/v2/shared/court-actions";

/** Sends a write, says `done` when it worked and why when it did not, and reads the page again. True when it worked. */
export type RunWrite = (write: () => Promise<unknown>, done?: string) => Promise<boolean>;

export function useVenueWrites() {
  const msg = useMsg();
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const run: RunWrite = async (write, done) => {
    setBusy(true);
    setNotice(null);
    setError(null);
    try {
      await write();
      if (done) setNotice(done);
      return true;
    } catch (err) {
      setError(venueActionError(err, msg));
      return false;
    } finally {
      setBusy(false);
      // After a refusal too: it often means that somebody else changed the venue meanwhile.
      router.refresh();
    }
  };
  return { busy, notice, error, run };
}

export function WriteNotice({ notice, error }: { notice: string | null; error: string | null }) {
  return (
    <>
      <div role="status">
        {notice && <p className="rounded-md bg-emerald-50 px-3 py-2 text-sm text-emerald-700">{notice}</p>}
      </div>
      <div role="alert">{error && <p className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-600">{error}</p>}</div>
    </>
  );
}
