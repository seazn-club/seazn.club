"use client";

// Which of the three lists of Clubs & Teams is on screen, and its search box. The address holds the state (lib/clubs-list.ts); this bar only
// asks for a new one.
import { LoaderCircle, Search } from "lucide-react";
import { useLocaleOrDefault, useMsg, useMsgPlural } from "@/components/i18n/dict-provider";
import Link from "@/components/ui/console-link";
import { useListFilters, type ListAddress } from "@/components/v2/use-list-filters";
import { CLUBS_LISTS, clubsHref, clubsQueryOf, type ClubsFilters, type ClubsQuery } from "@/lib/clubs-list";
import { LIST_SEARCH_MAX } from "@/lib/paged-list";

const CLUBS_LIST: ListAddress<ClubsFilters> = {
  filtersOf: ({ q, show }) => ({ q, show }),
  href: clubsHref,
  queryOf: clubsQueryOf,
};

export function ClubsFilterBar({ orgSlug, query, total }: { orgSlug: string; query: ClubsQuery; total: number }) {
  const msg = useMsg();
  const plural = useMsgPlural();
  const locale = useLocaleOrDefault();
  const { draft, loading, type, searchNow, pick } = useListFilters(CLUBS_LIST, orgSlug, query);
  const Mark = loading ? LoaderCircle : Search;
  return (
    <div className="space-y-2">
      <nav aria-label={msg("clubs.list.show.label")} className="flex flex-wrap gap-1">
        {CLUBS_LISTS.map((show) => {
          const current = show === draft.show;
          return (
            <Link
              key={show}
              href={clubsHref(orgSlug, { ...draft, show, per: query.per })}
              scroll={false}
              aria-current={current ? "page" : undefined}
              // Another list is asked for the way a filter is, so words typed a moment ago go along. The one on screen is an ordinary link
              // to its first page.
              {...(current
                ? {}
                : {
                    "data-nav-bar": "off",
                    onNavigate: (e: { preventDefault: () => void }) => {
                      e.preventDefault();
                      pick({ show });
                    },
                  })}
              className={`inline-flex min-h-11 items-center rounded-lg px-3 text-sm transition ${
                current
                  ? "bg-purple-50 font-medium text-purple-700 ring-1 ring-inset ring-purple-200"
                  : "text-slate-700 hover:bg-purple-50 hover:text-purple-700"
              }`}
            >
              {msg(`clubs.list.show.${show}`)}
            </Link>
          );
        })}
      </nav>
      <form
        role="search"
        aria-busy={loading}
        data-testid="clubs-filters"
        onSubmit={(e) => {
          e.preventDefault();
          searchNow();
        }}
      >
        <div className="relative">
          <Mark
            aria-hidden="true"
            className={`pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500 ${loading ? "animate-spin motion-reduce:animate-none" : ""}`}
          />
          <input
            type="search"
            value={draft.q}
            onChange={(e) => type(e.target.value)}
            maxLength={LIST_SEARCH_MAX}
            autoComplete="off"
            enterKeyHint="search"
            aria-label={msg("clubs.list.search")}
            placeholder={msg("clubs.list.search")}
            className="input h-11 pl-9"
          />
        </div>
      </form>
      <p role="status" data-testid="clubs-count" className="text-sm tabular-nums text-slate-600">
        {plural(`clubs.list.count.${query.show === "clubs" ? "clubs" : "teams"}`, total, { count: total.toLocaleString(locale) })}
      </p>
    </div>
  );
}
