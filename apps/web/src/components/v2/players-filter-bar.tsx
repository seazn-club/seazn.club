"use client";

// The Players tab's search box and filters. The address holds the state (lib/players-list.ts); this bar only asks for a new one.
import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Check, LoaderCircle, Search } from "lucide-react";
import { useLocaleOrDefault, useMsg, useMsgPlural } from "@/components/i18n/dict-provider";
import { PLAYERS_SEARCH_MAX, playersHref, type PlayersFilters, type PlayersQuery } from "@/lib/players-list";

/** How long the typing has to stop before the search is asked for. */
const TYPING_PAUSE_MS = 300;

/** Only the filters: a draft that carried the applied page along would keep the list on page 3 of a new search. */
const filtersOf = ({ q, club, added }: PlayersFilters): PlayersFilters => ({ q, club, added });

/**
 * The filters as the organiser has them, which runs ahead of the filters the list on screen was made with.
 *
 * Two things can change the applied filters: an answer to something asked here, and somebody else (Back, a Clear search link, a page
 * turned while a search was on its way). The first must NOT touch the box, because the organiser may have typed on in the meantime;
 * the second must. `asked` is how they are told apart: the addresses asked for here that have not been answered.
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

  // An address without its page and page size is the filters' identity.
  const hrefOf = (filters: PlayersFilters) => playersHref(orgSlug, filtersOf(filters));
  const [answered, setAnswered] = useState(applied);
  if (answered !== applied) {
    setAnswered(applied);
    const mine = asked.lastIndexOf(hrefOf(applied));
    if (mine >= 0) {
      // Whatever was asked for before it was overtaken, and is never answered.
      setAsked(asked.slice(mine + 1));
    } else if (playersHref(orgSlug, answered) !== playersHref(orgSlug, applied)) {
      setAsked([]);
      setDraft({ ...filtersOf(applied), ...(unsent ? { q: draft.q } : {}) });
    }
  }

  const pause = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  /** The history entry this bar's typing made. While the window is still on it, more typing replaces it: one search is one Back. */
  const typedEntry = useRef<string | null>(null);

  function ask(next: PlayersFilters, how: "typed" | "picked") {
    clearTimeout(pause.current);
    setUnsent(false);
    setDraft(next);
    // Where the list already is, or is already on its way to.
    if (hrefOf(next) === (asked.at(-1) ?? hrefOf(applied))) return;
    const href = playersHref(orgSlug, { ...next, per: applied.per });
    const replace = how === "typed" && window.location.pathname + window.location.search === typedEntry.current;
    typedEntry.current = how === "typed" ? href : null;
    setAsked([...asked, hrefOf(next)]);
    startLoading(() => {
      if (replace) router.replace(href, { scroll: false });
      else router.push(href, { scroll: false });
    });
  }

  const searchNow = () => ask(draft, "typed");
  const latestSearch = useRef(searchNow);
  useEffect(() => {
    latestSearch.current = searchNow;
  });

  // Back or Forward drops a search that had not gone out yet, so it cannot fire over the page it lands on.
  useEffect(() => {
    const drop = () => {
      clearTimeout(pause.current);
      setUnsent(false);
      setAsked([]);
      setDraft(filtersOf(applied));
    };
    window.addEventListener("popstate", drop);
    return () => window.removeEventListener("popstate", drop);
  }, [applied]);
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
