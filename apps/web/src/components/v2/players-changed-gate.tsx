"use client";
// W7a app PR B, fix round 4 (item 7): what a scoring screen (the scan page's pad, the organiser's console) does when its match gets other players while it
// is open. The screen asks for a reload here - on a refused write, or on a re-read that names other entrants - the page reads itself again, and the screen
// under this gate is mounted afresh on the new names, so no state of the old match (a toss half answered, a score half typed) is left for the new one.
//
// The notice lives HERE, outside what is mounted afresh, and stays until the scorer has read it: taps of an offline queue are refused one by one after the
// new screen is up, and each must still be said.
import { createContext, Fragment, useCallback, useContext, useEffect, useRef, useState, useTransition, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { useMsg } from "@/components/i18n/dict-provider";
import { sidesMoved, type RefusedEntry, type ShownSides } from "@/lib/players-changed";

type Report = (
  what: RefusedEntry & {
    /** The match itself is no longer there. What has replaced it, if anything, is only known once the page has read itself again. */
    gone?: boolean;
    /** The two entrants the refused entry was made for. When the page already shows others there is nothing to load. */
    madeFor?: ShownSides;
  },
) => void;
const ReportContext = createContext<Report>(() => {});
/** Tell the gate that this screen's players no longer play the match. A no-op outside a gate. */
export const useReportPlayersChanged = (): Report => useContext(ReportContext);

/** What the notice says, mildest first. A milder word never takes the place of a stronger one the scorer has not dismissed. */
const WORDS = ["pad.playersChanged", "pad.playersChangedUnsaved", "pad.playersChangedLost"] as const;
type Word = (typeof WORDS)[number];
const stronger = (a: Word | null, b: Word | null): Word | null => (a === null || (b !== null && WORDS.indexOf(b) > WORDS.indexOf(a)) ? b : a);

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
  const [notice, setNotice] = useState<Word | null>(null);
  /** What was refused on a match that is gone: said with the new match, never of one that nothing has replaced. */
  const [held, setHeld] = useState<Word | null>(null);
  // Adjusted during render ("adjusting state when a prop changes"), so no frame shows the new names without the notice. A seat that was empty and is now
  // filled (or emptied) is no change of players: the names simply load.
  if (shown.key !== key) {
    setShown({ key, known });
    setNotice(stronger(stronger(notice, held), shown.known && known ? "pad.playersChanged" : null));
    setHeld(null);
  }
  // One reload at a time: every tap of a queue is refused on its own, and the reload under way brings the names for all of them.
  const [loading, startLoading] = useTransition();
  const asked = useRef(false);
  useEffect(() => {
    if (!loading) asked.current = false;
  }, [loading]);
  const onScreen = useRef(key);
  useEffect(() => {
    onScreen.current = key;
  }, [key]);
  const report = useCallback<Report>(
    ({ lost, unsaved, gone, madeFor }) => {
      // A pad that has left the page still tells what it could not send. The names that replaced its own are up already.
      const replaced = onScreen.current !== key || (madeFor !== undefined && sidesMoved(madeFor, { home, away }));
      const word: Word | null = lost ? "pad.playersChangedLost" : unsaved ? "pad.playersChangedUnsaved" : null;
      (gone && !replaced ? setHeld : setNotice)((w) => stronger(w, word));
      if (replaced || asked.current) return;
      asked.current = true;
      startLoading(() => router.refresh());
    },
    [router, key, home, away],
  );
  return (
    <ReportContext.Provider value={report}>
      {notice !== null && (
        <div
          data-testid="players-changed"
          data-lost={notice === "pad.playersChangedLost"}
          role="alert"
          className="sticky top-2 z-20 mb-3 flex min-w-0 items-start gap-3 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900 shadow-md"
        >
          <p className="min-w-0 flex-1 break-words">{msg(notice)}</p>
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
