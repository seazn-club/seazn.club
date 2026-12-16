"use client";
// #239: the "find your team" box on the competition hub's Matches tab. Behaviour and look are the division schedule's
// (`paged-schedule.tsx`): suggestions while typing, Enter or a tap picks one, X clears, and typing over a pick lets it go.
// The pick itself belongs to the tab, which also holds it in `?team=`; only the text being typed lives here.
import { useState } from "react";
import { Search, X } from "lucide-react";
import type { Dict as PublicDict } from "@/lib/i18n-constants";
import { t } from "@/lib/i18n-runtime";
import { teamSuggestions } from "@/lib/team-suggestions";
import { FIND_ENTRANT_KEYS, SEARCH_NONE_KEYS, type EntrantNoun } from "@/lib/standings-display";
import type { TeamOption } from "@/lib/hub-team-filter";

export function TeamSearch({
  options,
  selected,
  onSelect,
  dict,
  noun = "team",
}: {
  options: readonly TeamOption[];
  selected: TeamOption | null;
  /** An entrant id picked from the list; null when the pick is let go. */
  onSelect: (entrantId: string | null) => void;
  dict: PublicDict;
  /** Who is competing (`entrantNounOf` over the hub's entrants): the box asks for a player, a pair or an entrant as the tab above it does. */
  noun?: EntrantNoun;
}) {
  const [query, setQuery] = useState("");
  const value = selected ? selected.label : query;
  const suggestions = selected === null ? teamSuggestions(Object.fromEntries(options.map((o) => [o.entrantId, o.label])), query) : [];
  const pick = (entrantId: string) => {
    setQuery("");
    onSelect(entrantId);
  };
  const clear = () => {
    setQuery("");
    onSelect(null);
  };
  return (
    <div className="relative min-w-0 sm:max-w-sm">
      <label className="sr-only" htmlFor="mh-team-search">
        {t(dict, FIND_ENTRANT_KEYS[noun])}
      </label>
      {/* The icon and the clear button sit on the input's 44px row, not on the list below it. */}
      <div className="relative min-w-0">
        <Search aria-hidden className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-muted" />
        <input
          id="mh-team-search"
          data-testid="mh-team-search"
          type="search"
          autoComplete="off"
          placeholder={t(dict, FIND_ENTRANT_KEYS[noun])}
          value={value}
          onChange={(e) => {
            setQuery(e.target.value);
            if (selected !== null) onSelect(null);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter" && suggestions[0]) {
              e.preventDefault();
              pick(suggestions[0].id);
            }
          }}
          className="min-h-11 w-full min-w-0 rounded-lg border border-zinc-300 bg-surface py-2 pl-9 pr-10 text-sm text-ink outline-none transition focus:border-accent focus:ring-2 focus:ring-accent-line [&::-webkit-search-cancel-button]:appearance-none"
        />
        {value !== "" ? (
          <button
            type="button"
            data-testid="mh-team-clear"
            onClick={clear}
            aria-label={t(dict, "paging.search.clear")}
            className="absolute right-0 top-0 flex h-11 w-11 items-center justify-center text-ink-muted hover:text-ink"
          >
            <X aria-hidden className="h-4 w-4" />
          </button>
        ) : null}
      </div>
      {selected === null && query.trim() !== "" ? (
        suggestions.length > 0 ? (
          <ul data-testid="mh-team-suggestions" className="mt-1 divide-y divide-zinc-100 overflow-hidden rounded-lg border border-zinc-200 bg-surface shadow-sm">
            {suggestions.map((s) => (
              <li key={s.id}>
                <button type="button" onClick={() => pick(s.id)} className="flex min-h-11 w-full min-w-0 items-center px-3 text-left text-sm text-ink hover:bg-accent-soft/60">
                  <span className="min-w-0 truncate">{s.name}</span>
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p data-testid="mh-team-none" className="mt-1 text-sm text-ink-muted">
            {t(dict, SEARCH_NONE_KEYS[noun], { query: query.trim() })}
          </p>
        )
      ) : null}
    </div>
  );
}
