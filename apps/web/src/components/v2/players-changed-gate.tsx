"use client";
// W7a app PR B, fix round 4 (item 7): what a scoring screen (the scan page's pad, the organiser's console) does when its match gets other players while it
// is open. The screen asks for a reload here - on a refused write, or on a re-read that names other entrants - the page reads itself again, and the screen
// under this gate is mounted afresh on the new names, so no state of the old match (a toss half answered, a score half typed) is left for the new one.
//
// The notice lives HERE, outside what is mounted afresh, and stays until the scorer has read it: taps of an offline queue are refused one by one after the
// new screen is up, and each must still be said.
import { createContext, Fragment, useCallback, useContext, useEffect, useMemo, useRef, useState, useTransition, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { useMsg } from "@/components/i18n/dict-provider";
import { NoticeOverPad, OVER_PAD } from "@/components/v2/scorepad/v3/phone/cover-page";
import { oweRefresh } from "@/components/v2/scorepad/v3/phone/held-refresh";
import { padIsOpen } from "@/components/v2/scorepad/v3/phone/use-pad-place";
import { sidesMoved, type RefusedEntry, type ShownSides } from "@/lib/players-changed";

type Report = (
  what: RefusedEntry & {
    /** The match itself is no longer there. What has replaced it, if anything, is only known once the page has read itself again. */
    gone?: boolean;
    /** The two entrants the refused entry was made for. When the page already shows others there is nothing to load. */
    madeFor?: ShownSides;
    /** Owner ruling 2026-12-22: Start match started the division first, and that start moved this match (a root knockout reconciles
     *  its first round in place), so the match itself was not started. The notice says so. */
    byDivisionStart?: boolean;
  },
) => void;
const ReportContext = createContext<Report>(() => {});
/** Tell the gate that this screen's players no longer play the match. A no-op outside a gate. */
export const useReportPlayersChanged = (): Report => useContext(ReportContext);

const ReloadContext = createContext<() => void>(() => {});
/** Load the page again, for a change to what it was built from that no event carries (a lineup saved on another screen).
 *  The screen under the gate stays mounted and no notice shows. Every call asks: a reload already under way may have read
 *  before this change, so it is not folded into that one. A no-op outside a gate. */
export const useReloadMatch = (): (() => void) => useContext(ReloadContext);

/** Whose draft it is. The notice names them when they no longer play the match. */
type DraftOf = { id: string; name: string };
/** What an organiser had typed on a screen under the gate and not saved. It outlives the fresh mount, and nothing else: a screen mounted again on the same
 *  players (a confirmed Discard, a saved format) starts from what is saved. */
interface Drafts {
  read: <T>(name: string) => T | null;
  /** `null`: nothing unsaved (any more). */
  keep: (name: string, draft: unknown, of?: DraftOf) => void;
}
const DraftsContext = createContext<Drafts>({ read: () => null, keep: () => {} });
export const useKeptDrafts = (): Drafts => useContext(DraftsContext);

function draftStore() {
  const held = new Map<string, { at: string; draft: unknown; of?: DraftOf }>();
  const gone = (home: string | null, away: string | null) => [...held].filter(([, d]) => d.of !== undefined && d.of.id !== home && d.of.id !== away);
  return {
    /** The drafts as the screens mounted on the players `at` see them. */
    for: (at: string): Drafts => ({
      read: <T,>(name: string) => {
        const d = held.get(name);
        return d === undefined || d.at === at ? null : (d.draft as T);
      },
      keep: (name, draft, of) => void (draft === null ? held.delete(name) : held.set(name, { at, draft, of })),
    }),
    namesGone: (home: string | null, away: string | null) => gone(home, away).map(([, d]) => d.of!.name),
    forgetGone: (home: string | null, away: string | null) => gone(home, away).forEach(([name]) => held.delete(name)),
  };
}

/** What the notice says, mildest first. A milder word never takes the place of a stronger one the scorer has not dismissed. */
const WORDS = ["pad.playersChanged", "pad.playersChangedByStart", "pad.playersChangedUnsaved", "pad.playersChangedLost"] as const;
type Word = (typeof WORDS)[number];
/** The words a page that mounts the gate outside its dictionary passes in: all but the division-start one, which only the
 *  organiser's match page raises, and that page mounts the gate inside its dictionary. */
type PassedWord = Exclude<Word, "pad.playersChangedByStart">;
const stronger = (a: Word | null, b: Word | null): Word | null => (a === null || (b !== null && WORDS.indexOf(b) > WORDS.indexOf(a)) ? b : a);

/** Does this page's own address say there is no match (any more)? Asked before the page is loaded again, because a page with no match is the plain 404 it has
 *  always been: what happened to a match somebody had open is said here, to them, and to nobody who only types the address. */
const addressIsEmpty = async (): Promise<boolean> => (await fetch(window.location.href, { method: "HEAD" })).status === 404;

export function PlayersChangedGate({ fixtureId, home, away, words, children }: {
  fixtureId: string;
  /** The entrants the page loaded; null for a seat not filled yet. */
  home: string | null;
  away: string | null;
  /** The notice in the viewer's language, for a page that mounts the gate outside its dictionary. Left out: from the dictionary around the gate. */
  words?: Record<PassedWord | "pad.rulesChangedDismiss", string>;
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
  /** The match is gone and nothing has taken its place. */
  const [empty, setEmpty] = useState(false);
  // Adjusted during render ("adjusting state when a prop changes"), so no frame shows the new names without the notice. A seat that was empty and is now
  // filled (or emptied) is no change of players: the names simply load.
  const [drafts] = useState(draftStore);
  /** The sides whose unsaved lineup went with them. */
  const [dropped, setDropped] = useState<string[]>([]);
  if (shown.key !== key) {
    const names = drafts.namesGone(home, away);
    setShown({ key, known });
    setNotice(stronger(stronger(notice, held), (shown.known && known) || names.length > 0 ? "pad.playersChanged" : null));
    setHeld(null);
    setEmpty(false);
    setDropped([...dropped, ...names]);
  }
  useEffect(() => drafts.forgetGone(home, away), [drafts, home, away]);
  const kept = useMemo(() => drafts.for(key), [drafts, key]);
  const dismiss = () => {
    setNotice(null);
    setDropped([]);
  };
  // New names cannot wait for the phone pad to be closed. Under its address the page is owed one more, for when it is back (`held-refresh.ts`).
  const refresh = useCallback(() => {
    if (padIsOpen()) oweRefresh(fixtureId);
    router.refresh();
  }, [fixtureId, router]);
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
    ({ lost, unsaved, gone, madeFor, byDivisionStart }) => {
      // A pad that has left the page still tells what it could not send. The names that replaced its own are up already.
      const replaced = onScreen.current !== key || (madeFor !== undefined && sidesMoved(madeFor, { home, away }));
      const word: Word | null = lost
        ? "pad.playersChangedLost"
        : unsaved
          ? "pad.playersChangedUnsaved"
          : byDivisionStart
            ? "pad.playersChangedByStart"
            : null;
      (gone && !replaced ? setHeld : setNotice)((w) => stronger(w, word));
      if (replaced || asked.current) return;
      asked.current = true;
      const load = () => startLoading(refresh);
      if (!gone) return load();
      void addressIsEmpty()
        .catch(() => false)
        .then((nothingThere) => (nothingThere ? setEmpty(true) : load()));
    },
    [refresh, key, home, away],
  );
  return (
    <ReportContext.Provider value={report}>
      <ReloadContext.Provider value={refresh}>
        {notice !== null && (
          <div
            {...{ [OVER_PAD]: "" }}
            data-testid="players-changed"
            data-lost={notice === "pad.playersChangedLost"}
            role="alert"
            // Over the full-screen phone pad when there is one: a scorer in there has to read it too. Under its 48px bar, so the way
            // out and the bar's other buttons stay free, and fixed, because the page this stands on may be scrolled.
            className="sticky top-2 z-20 [:root:has([data-role=phone-pad])_&]:fixed [:root:has([data-role=phone-pad])_&]:inset-x-2 [:root:has([data-role=phone-pad])_&]:top-[calc(env(safe-area-inset-top)+3.5rem)] [:root:has([data-role=phone-pad])_&]:z-60 mb-3 flex min-w-0 items-start gap-3 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900 shadow-md"
          >
            <div className="min-w-0 flex-1 space-y-1 break-words">
              <p>{(notice === "pad.playersChangedByStart" ? undefined : words?.[notice]) ?? msg(notice)}</p>
              {dropped.map((name) => (
                <p key={name}>{msg("pad.playersChangedLineup", { name })}</p>
              ))}
            </div>
            <button
              type="button"
              onClick={dismiss}
              className="min-h-9 max-md:min-h-11 shrink-0 rounded-md border border-amber-300 bg-white px-3 text-xs font-semibold text-amber-900 hover:bg-amber-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-700"
            >
              {words?.["pad.rulesChangedDismiss"] ?? msg("pad.rulesChangedDismiss")}
            </button>
          </div>
        )}
        <NoticeOverPad.Provider value={notice !== null}>
          <DraftsContext.Provider value={kept}>
            {empty ? (
              <section data-testid="match-gone" role="alert" className="card border-dashed p-5 max-md:p-3">
                <h1 className="text-lg font-semibold tracking-tight text-slate-700 max-md:text-base">{msg("pad.matchGone.title")}</h1>
                <p className="mt-1 text-sm text-slate-600">{msg("pad.matchGone.body")}</p>
              </section>
            ) : (
              <Fragment key={key}>{children}</Fragment>
            )}
          </DraftsContext.Provider>
        </NoticeOverPad.Provider>
      </ReloadContext.Provider>
    </ReportContext.Provider>
  );
}
