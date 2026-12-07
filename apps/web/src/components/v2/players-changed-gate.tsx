"use client";
// W7a app PR B, fix round 4 (item 7): what a scoring screen (the scan page's pad, the organiser's console) does when its match gets other players while it
// is open. The screen asks for a reload here - on a refused write, or on a re-read that names other entrants - the page reads itself again, and the screen
// under this gate is mounted afresh on the new names, so no state of the old match (a toss half answered, a score half typed) is left for the new one.
//
// The notice lives HERE, outside what is mounted afresh, and stays until the scorer has read it: taps of an offline queue are refused one by one after the
// new screen is up, and each must still be said.
import { createContext, Fragment, useCallback, useContext, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { useMsg } from "@/components/i18n/dict-provider";

/** `lost`: something the scorer entered was refused for it, so it has to be entered again. */
type Report = (what: { lost: boolean }) => void;
const ReportContext = createContext<Report>(() => {});
/** Tell the gate that this screen's players no longer play the match. A no-op outside a gate. */
export const useReportPlayersChanged = (): Report => useContext(ReportContext);

export function PlayersChangedGate({ fixtureId, home, away, children }: {
  fixtureId: string;
  /** The entrants the page loaded; null for a seat not filled yet. */
  home: string | null;
  away: string | null;
  children: ReactNode;
}) {
  const msg = useMsg();
  const router = useRouter();
  const key = `${fixtureId}:${home ?? ""}:${away ?? ""}`;
  const known = home !== null && away !== null;
  const [shown, setShown] = useState({ key, known });
  const [notice, setNotice] = useState<{ lost: boolean } | null>(null);
  // Adjusted during render ("adjusting state when a prop changes"), so no frame shows the new names without the notice. A seat that was empty and is now
  // filled (or emptied) is no change of players: the names simply load.
  if (shown.key !== key) {
    setShown({ key, known });
    if (shown.known && known) setNotice((n) => n ?? { lost: false });
  }
  const report = useCallback<Report>(
    ({ lost }) => {
      if (lost) setNotice({ lost: true });
      router.refresh();
    },
    [router],
  );
  return (
    <ReportContext.Provider value={report}>
      {notice !== null && (
        <div
          data-testid="players-changed"
          data-lost={notice.lost}
          role="alert"
          className="sticky top-2 z-20 mb-3 flex min-w-0 items-start gap-3 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900 shadow-md"
        >
          <p className="min-w-0 flex-1 break-words">{msg(notice.lost ? "pad.playersChangedLost" : "pad.playersChanged")}</p>
          <button
            type="button"
            onClick={() => setNotice(null)}
            className="min-h-9 shrink-0 rounded-md border border-amber-300 bg-white px-3 text-xs font-semibold text-amber-900 hover:bg-amber-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-700"
          >
            {msg("pad.rulesChangedDismiss")}
          </button>
        </div>
      )}
      <Fragment key={key}>{children}</Fragment>
    </ReportContext.Provider>
  );
}
