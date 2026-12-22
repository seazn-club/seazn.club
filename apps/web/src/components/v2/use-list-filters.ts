"use client";

// The state behind a list's search box and filters. The list's address holds what is applied (lib/paged-list.ts); this only asks for a new
// one.
import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { navTargetOf } from "@/components/nav-progress";
import type { ListPaging, SearchParams } from "@/lib/paged-list";

/** How long the typing has to stop before the search is asked for. */
const TYPING_PAUSE_MS = 300;

/** One list's filters and its address: how a state is written, how an address is read back. A constant of the list's bar. */
export interface ListAddress<F extends { q: string }> {
  /** Only the filters: a draft that carried the applied page along would keep the list on page 3 of a new search. */
  filtersOf: (state: F) => F;
  href: (orgSlug: string, state: F & Partial<ListPaging>) => string;
  queryOf: (sp: SearchParams) => F & ListPaging;
}

/**
 * The address a click takes this window to, or null: not a link, or one that opens somewhere else. A link to the page already on screen
 * counts, because the router goes there too, and drops a search that was on its way.
 */
function linkTaken(e: MouseEvent): URL | null {
  const a = (e.target as Element | null)?.closest?.("a[href]") as HTMLAnchorElement | null | undefined;
  if (!a || e.defaultPrevented) return null;
  const anchor = {
    href: a.href,
    target: a.getAttribute("target"),
    download: a.getAttribute("download"),
    navBar: a.getAttribute("data-nav-bar"),
  };
  // `navTargetOf` answers null for the page the window is on, so it is asked from an address nothing links to.
  return navTargetOf(anchor, `${window.location.origin}/?elsewhere`, e) === null ? null : new URL(a.href);
}

/**
 * The filters as the organiser has them, which runs ahead of the filters the list on screen was made with.
 *
 * Two things can change the applied filters: an answer to something asked here, and anything else (Back, a link, a club deleted since).
 * The first must NOT touch the box, because the organiser may have typed on while it was on its way; the second must. `asked` is how
 * they are told apart: the addresses asked for here that have not been answered.
 *
 * The router keeps only the newest navigation. So a search must not go out over a link that was clicked after the typing, and one
 * already on its way when a link is clicked is never answered: a click drops both (`drop`).
 *
 * `applied` is a new object with every answer from the server, and only then.
 */
export function useListFilters<F extends { q: string }>(list: ListAddress<F>, orgSlug: string, applied: F & ListPaging) {
  const { filtersOf } = list;
  const router = useRouter();
  const [loading, startLoading] = useTransition();
  const [draft, setDraft] = useState(filtersOf(applied));
  /** Typed since the last ask. */
  const [unsent, setUnsent] = useState(false);
  const [asked, setAsked] = useState<string[]>([]);
  /** The page size a search keeps: the one on screen, or the one a link has just asked for. */
  const [per, setPer] = useState(applied.per);

  // An address without its page and page size is the filters' identity.
  const hrefOf = (filters: F) => list.href(orgSlug, filtersOf(filters));
  const [answered, setAnswered] = useState(applied);
  if (answered !== applied) {
    setAnswered(applied);
    setPer(applied.per);
    const mine = asked.lastIndexOf(hrefOf(applied));
    if (mine >= 0) {
      // Whatever was asked for before it was overtaken, and is never answered.
      setAsked(asked.slice(mine + 1));
    } else if (asked.length > 0 || list.href(orgSlug, answered) !== list.href(orgSlug, applied)) {
      setAsked([]);
      setDraft({ ...filtersOf(applied), ...(unsent ? { q: draft.q } : {}) });
    }
  }

  const pause = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  /** The addresses held by the history entry this bar's typing added. While the window is on one of them, more typing replaces that entry,
   *  so one search is one Back. Empty when the entry on show is the organiser's own: that one is never replaced. */
  const typedEntry = useRef<string[]>([]);

  function ask(next: F, how: "typed" | "picked") {
    clearTimeout(pause.current);
    setUnsent(false);
    setDraft(next);
    // Where the list already is, or is already on its way to.
    if (hrefOf(next) === (asked.at(-1) ?? hrefOf(applied))) return;
    setAsked([...asked, hrefOf(next)]);
    const href = list.href(orgSlug, { ...next, per });
    const here = window.location.pathname + window.location.search;
    const own = how === "typed" && typedEntry.current.includes(here);
    // The router adds no entry for the address already on show, as when a search is cleared before its answer came.
    if (how === "picked" || (!own && href === here)) typedEntry.current = [];
    else typedEntry.current = own ? [...typedEntry.current, href] : [href];
    startLoading(() => {
      if (own) router.replace(href, { scroll: false });
      else router.push(href, { scroll: false });
    });
  }

  const searchNow = () => ask(draft, "typed");
  const latestSearch = useRef(searchNow);
  useEffect(() => {
    latestSearch.current = searchNow;
  });

  useEffect(() => {
    const drop = () => {
      clearTimeout(pause.current);
      typedEntry.current = [];
      setUnsent(false);
      setAsked([]);
      setDraft(filtersOf(applied));
    };
    const onClick = (e: MouseEvent) => {
      const to = linkTaken(e);
      if (!to) return;
      drop();
      // Exactly the list's address: a row's own page is below it, and says nothing about the page size.
      if (to.pathname === list.href(orgSlug, filtersOf(applied)).split("?")[0]) {
        setPer(list.queryOf(Object.fromEntries(to.searchParams)).per);
      }
    };
    window.addEventListener("popstate", drop);
    // Capture: a Link has prevented the click's default by the time it bubbles up here.
    window.addEventListener("click", onClick, true);
    return () => {
      window.removeEventListener("popstate", drop);
      window.removeEventListener("click", onClick, true);
    };
  }, [list, filtersOf, orgSlug, applied]);
  useEffect(() => () => clearTimeout(pause.current), []);

  return {
    draft,
    loading,
    type: (q: string) => {
      setDraft({ ...draft, q });
      setUnsent(true);
      clearTimeout(pause.current);
      pause.current = setTimeout(() => latestSearch.current(), TYPING_PAUSE_MS);
    },
    searchNow,
    pick: (part: Partial<Omit<F, "q">>) => ask({ ...draft, ...part }, "picked"),
  };
}
