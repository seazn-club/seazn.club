"use client";

// One write at a time from a venue screen, and what came of it.
import { useState } from "react";
import { useRouter } from "next/navigation";
import { useMsg, useMsgPlural } from "@/components/i18n/dict-provider";
import { venueActionError } from "@/components/v2/shared/court-actions";

/** Sends a write, says `done` when it worked and why when it did not, and reads the page again. True when it worked. A write that
 *  answers `false` did nothing, and its caller says so. */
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
      if ((await write()) === false) return false;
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

/** What a save of hours or dates answers with: the matches outside the hours, on the courts it was for. */
export interface SavedCourts {
  strandedFixtureCount: number;
  newlyStrandedFixtureCount: number;
}

/** How many matches a save left outside the hours. The ones it caused come first and louder: the total also counts matches that an
 *  earlier save, or a division's own session times, had left out. */
export function OutsideHours({ saved }: { saved: SavedCourts | null }) {
  const plural = useMsgPlural();
  return (
    <div role="status" className="space-y-2">
      {saved && saved.newlyStrandedFixtureCount > 0 && (
        <p className="rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-800">{plural("venues.outside.new", saved.newlyStrandedFixtureCount)}</p>
      )}
      {saved && saved.strandedFixtureCount > saved.newlyStrandedFixtureCount && (
        <p className="rounded-md bg-slate-100 px-3 py-2 text-sm text-slate-700">{plural("venues.outside.total", saved.strandedFixtureCount)}</p>
      )}
    </div>
  );
}
