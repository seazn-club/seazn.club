"use client";

// The Players tab's search box and filters. The address holds the state (lib/players-list.ts); this bar only asks for a new one.
import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Check, LoaderCircle, Search } from "lucide-react";
import { useLocaleOrDefault, useMsg, useMsgPlural } from "@/components/i18n/dict-provider";
import { navTargetOf } from "@/components/nav-progress";
import { PLAYERS_SEARCH_MAX, playersHref, playersQueryOf, type PlayersFilters, type PlayersQuery } from "@/lib/players-list";

/** How long the typing has to stop before the search is asked for. */
const TYPING_PAUSE_MS = 300;

/** Only the filters: a draft that carried the applied page along would keep the list on page 3 of a new search. */
const filtersOf = ({ q, club, added }: PlayersFilters): PlayersFilters => ({ q, club, added });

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

/** The list an address shows, as `playersHref` writes it. The navigation's Directory link leaves the tab out, for one. */
const listAt = (orgSlug: string, url: { search: string }) =>
  playersHref(orgSlug, playersQueryOf(Object.fromEntries(new URLSearchParams(url.search))));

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
function usePlayersFilters(orgSlug: string, applied: PlayersQuery) {
  const router = useRouter();
  const [loading, startLoading] = useTransition();
  const [draft, setDraft] = useState(filtersOf(applied));
  /** Typed since the last ask. */
  const [unsent, setUnsent] = useState(false);
  const [asked, setAsked] = useState<string[]>([]);
  /** The page size a search keeps: the one on screen, or the one a link has just asked for. */
  const [per, setPer] = useState(applied.per);

  // An address without its page and page size is the filters' identity.
  const hrefOf = (filters: PlayersFilters) => playersHref(orgSlug, filtersOf(filters));
  const [answered, setAnswered] = useState(applied);
  if (answered !== applied) {
    setAnswered(applied);
    setPer(applied.per);
    const mine = asked.lastIndexOf(hrefOf(applied));
    if (mine >= 0) {
      // Whatever was asked for before it was overtaken, and is never answered.
      setAsked(asked.slice(mine + 1));
    } else if (asked.length > 0 || playersHref(orgSlug, answered) !== playersHref(orgSlug, applied)) {
      setAsked([]);
      setDraft({ ...filtersOf(applied), ...(unsent ? { q: draft.q } : {}) });
    }
  }

  const pause = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  /** The history entry this bar's typing made: the addresses it has held, and the list behind it. More typing replaces it, so one search
   *  is one Back. Null once anything else has moved the window. */
  const typedEntry = useRef<{ held: string[]; behind: string } | null>(null);
  /** The next `popstate` is this bar's own step back. */
  const steppingBack = useRef(false);

  function ask(next: PlayersFilters, how: "typed" | "picked") {
    clearTimeout(pause.current);
    setUnsent(false);
    setDraft(next);
    // Where the list already is, or is already on its way to.
    if (hrefOf(next) === (asked.at(-1) ?? hrefOf(applied))) return;
    setAsked([...asked, hrefOf(next)]);
    const href = playersHref(orgSlug, { ...next, per });
    const here = window.location.pathname + window.location.search;
    const own = how === "typed" && typedEntry.current?.held.includes(here) ? typedEntry.current : null;
    if (own?.behind === href) {
      // Typed, then cleared. Replacing the entry would leave two of the same list in a row, and a Back press that does nothing.
      typedEntry.current = null;
      steppingBack.current = true;
      router.back();
      return;
    }
    if (how === "picked") typedEntry.current = null;
    else if (own) own.held.push(href);
    else typedEntry.current = { held: [href], behind: listAt(orgSlug, window.location) };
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
      typedEntry.current = null;
      setUnsent(false);
      setAsked([]);
      setDraft(filtersOf(applied));
    };
    const onPopState = () => {
      if (steppingBack.current) steppingBack.current = false;
      else drop();
    };
    const onClick = (e: MouseEvent) => {
      const to = linkTaken(e);
      if (!to) return;
      drop();
      if ((to.pathname + to.search).startsWith(playersHref(orgSlug, {}))) {
        setPer(playersQueryOf(Object.fromEntries(to.searchParams)).per);
      }
    };
    window.addEventListener("popstate", onPopState);
    // Capture: a Link has prevented the click's default by the time it bubbles up here.
    window.addEventListener("click", onClick, true);
    return () => {
      window.removeEventListener("popstate", onPopState);
      window.removeEventListener("click", onClick, true);
    };
  }, [orgSlug, applied]);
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
    pick: (part: Partial<Pick<PlayersFilters, "club" | "added">>) => ask({ ...draft, ...part }, "picked"),
  };
}

export function PlayersFilterBar({
  orgSlug,
  query,
  total,
  clubs,
}: {
  orgSlug: string;
  query: PlayersQuery;
  total: number;
  clubs: { id: string; name: string }[];
}) {
  const msg = useMsg();
  const plural = useMsgPlural();
  const locale = useLocaleOrDefault();
  const { draft, loading, type, searchNow, pick } = usePlayersFilters(orgSlug, query);
  const Mark = loading ? LoaderCircle : Search;
  return (
    <div className="space-y-2">
      <form
        role="search"
        aria-busy={loading}
        data-testid="players-filters"
        className="flex flex-wrap items-center gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          searchNow();
        }}
      >
        <div className="relative min-w-0 basis-full sm:basis-64 sm:grow">
          <Mark
            aria-hidden="true"
            className={`pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500 ${loading ? "animate-spin motion-reduce:animate-none" : ""}`}
          />
          <input
            type="search"
            value={draft.q}
            onChange={(e) => type(e.target.value)}
            maxLength={PLAYERS_SEARCH_MAX}
            autoComplete="off"
            enterKeyHint="search"
            aria-label={msg("persons.search")}
            placeholder={msg("persons.search")}
            className="input h-11 pl-9"
          />
        </div>
        {clubs.length > 0 && (
          <select
            aria-label={msg("persons.filter.club")}
            data-testid="players-club"
            value={draft.club}
            onChange={(e) => pick({ club: e.target.value })}
            className="select h-11 min-w-0 basis-full truncate sm:w-48 sm:basis-auto"
          >
            <option value="">{msg("persons.filter.anyClub")}</option>
            {clubs.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        )}
        <button
          type="button"
          aria-pressed={draft.added}
          onClick={() => pick({ added: !draft.added })}
          className={`inline-flex h-11 items-center gap-2 rounded-lg border px-3 text-sm transition ${
            draft.added
              ? "border-purple-300 bg-purple-50 font-medium text-purple-700"
              : "border-purple-200 bg-white text-slate-700 hover:bg-purple-50"
          }`}
        >
          <span
            aria-hidden="true"
            className={`grid h-4 w-4 shrink-0 place-items-center rounded border-[1.5px] ${
              draft.added ? "border-purple-600 bg-purple-600 text-white" : "border-slate-300 bg-white text-transparent"
            }`}
          >
            <Check className="h-3 w-3" strokeWidth={3} />
          </span>
          {msg("persons.filter.added")}
        </button>
      </form>
      <p role="status" data-testid="players-count" className="text-sm tabular-nums text-slate-600">
        {plural("persons.count", total, { count: total.toLocaleString(locale) })}
      </p>
    </div>
  );
}
