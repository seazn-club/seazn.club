"use client";

// The Players list's search box and filters. The address holds the state (lib/players-list.ts); this bar only asks for a new one.
import { Check, LoaderCircle, Search } from "lucide-react";
import { useLocaleOrDefault, useMsg, useMsgPlural } from "@/components/i18n/dict-provider";
import { useListFilters, type ListAddress } from "@/components/v2/use-list-filters";
import { LIST_SEARCH_MAX } from "@/lib/paged-list";
import { playersHref, playersQueryOf, type PlayersFilters, type PlayersQuery } from "@/lib/players-list";

const PLAYERS_LIST: ListAddress<PlayersFilters> = {
  filtersOf: ({ q, club, added }) => ({ q, club, added }),
  href: playersHref,
  queryOf: playersQueryOf,
};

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
  const { draft, loading, type, searchNow, pick } = useListFilters(PLAYERS_LIST, orgSlug, query);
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
            maxLength={LIST_SEARCH_MAX}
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
