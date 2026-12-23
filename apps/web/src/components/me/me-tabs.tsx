"use client";
// The player home's tab strip and its panels (spec 2026-12-22 player home, Part 1).
//
// Every panel is in the page from the start and a tap only shows another one: the page reads all of it at once anyway, and
// what somebody has just set in one tab (an answer, a consent switch, an open rename) must still be there when they come back.
// Loading a tab from the server instead would restore the OLD answer on Back, from the router's cache.
//
// A <nav> of links with `aria-current`, not role="tablist", as the division's and the registration hub's strips are: each tab
// is an address with its own history entry, so it opens in a new window, works before the script arrives, and Back works. The
// address is written with `history.pushState`, which `useSearchParams` follows (Next guide, "Native History API").
//
// `/me#quick-matches` is the saved quick match's own link here. A fragment never reaches the server, so for an account whose
// first tab is Officiating the section is hidden when the page arrives: the strip reads the fragment, opens Matches and
// scrolls to it. Where Matches opens anyway the browser has already made that jump.
import { useEffect, useSyncExternalStore, type MouseEvent, type ReactNode } from "react";
import { useSearchParams } from "next/navigation";
import Link from "@/components/ui/console-link";
import { ScrollActiveTabIntoView } from "@/components/ui/scroll-active-tab-into-view";
import { QUICK_MATCH_ACCOUNT_SECTION_ID } from "@/lib/quick-match-constants";
import { meTabHref, pickMeTab, type MeTab } from "./me-tabs-model";

function subscribeToHash(onChange: () => void): () => void {
  window.addEventListener("hashchange", onChange);
  window.addEventListener("popstate", onChange);
  return () => {
    window.removeEventListener("hashchange", onChange);
    window.removeEventListener("popstate", onChange);
  };
}
const readHash = () => window.location.hash;
const serverHash = () => "";

export function MeTabs({
  label,
  tabs,
  fallback,
}: {
  /** The strip's accessible name. */
  label: string;
  /** The tabs this account has, in order, each with its panel. */
  tabs: readonly { key: MeTab; label: string; panel: ReactNode }[];
  /** The tab that opens when the address names none (`defaultMeTab`). */
  fallback: MeTab;
}) {
  const params = useSearchParams();
  const hash = useSyncExternalStore(subscribeToHash, readHash, serverHash);
  const at = { tab: params.get("tab"), lichess: params.get("lichess"), available: tabs.map((tab) => tab.key), fallback };
  const active = pickMeTab({ ...at, hash });
  const openedByHash = active !== pickMeTab({ ...at, hash: "" });

  useEffect(() => {
    if (openedByHash) document.getElementById(QUICK_MATCH_ACCOUNT_SECTION_ID)?.scrollIntoView();
  }, [openedByHash]);

  function open(e: MouseEvent, key: MeTab) {
    // A click for a new tab or window is the browser's.
    if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    if (key !== active) window.history.pushState(null, "", meTabHref(key));
  }

  return (
    <>
      <nav aria-label={label} data-testid="me-tabs" className="scroll-x-fade mb-6 border-b border-slate-200">
        {/* `pr-6` is the edge fade's own width: scrolled to its end, the strip shows the last tab clear of it. */}
        <ScrollActiveTabIntoView className="scroll-x flex whitespace-nowrap pr-6">
          {tabs.map((tab) => (
            <Link
              key={tab.key}
              href={meTabHref(tab.key)}
              data-testid={`me-tab-${tab.key}`}
              aria-current={tab.key === active ? "page" : undefined}
              onClick={(e) => open(e, tab.key)}
              // Opened in place: a tap on the open tab moves no address, so nothing would end the top loading bar.
              data-nav-bar="off"
              className={`inline-flex min-h-11 shrink-0 items-center border-b-2 px-2 text-sm font-medium transition-colors focus-visible:-outline-offset-2 sm:px-4 ${
                tab.key === active
                  ? "border-purple-600 text-purple-700"
                  : "border-transparent text-slate-500 hover:text-slate-800"
              }`}
            >
              {tab.label}
            </Link>
          ))}
        </ScrollActiveTabIntoView>
      </nav>
      {tabs.map((tab) => (
        <div key={tab.key} id={`me-panel-${tab.key}`} data-testid={`me-panel-${tab.key}`} hidden={tab.key !== active}>
          {tab.panel}
        </div>
      ))}
    </>
  );
}
