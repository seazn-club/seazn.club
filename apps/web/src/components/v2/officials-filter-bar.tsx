"use client";

// The Officials list's search box and filters. The address holds the state (lib/officials-list.ts); this bar only asks for a new one.
import { useState } from "react";
import { Check, LoaderCircle, Search } from "lucide-react";
import { useLocaleOrDefault, useMsg, useMsgPlural } from "@/components/i18n/dict-provider";
import { useListFilters, type ListAddress } from "@/components/v2/use-list-filters";
import { officialRoleLabel } from "@/lib/official-roles";
import { dayOf, officialsHref, officialsQueryOf, type OfficialsFilters, type OfficialsQuery } from "@/lib/officials-list";
import { LIST_SEARCH_MAX } from "@/lib/paged-list";

const OFFICIALS_LIST: ListAddress<OfficialsFilters> = {
  filtersOf: ({ q, role, notInvited, free }) => ({ q, role, notInvited, free }),
  href: officialsHref,
  queryOf: officialsQueryOf,
};

export function OfficialsFilterBar({
  orgSlug,
  query,
  total,
  roles,
}: {
  orgSlug: string;
  query: OfficialsQuery;
  total: number;
  /** The roles at least one official has. */
  roles: string[];
}) {
  const msg = useMsg();
  const plural = useMsgPlural();
  const locale = useLocaleOrDefault();
  const { draft, loading, type, searchNow, pick } = useListFilters(OFFICIALS_LIST, orgSlug, query);
  // What the date box holds. It runs ahead of the filter while a year is typed: "2027" goes through 0002, 0020 and 0202.
  const [day, setDay] = useState(draft.free);
  const [dayAsked, setDayAsked] = useState(draft.free);
  if (dayAsked !== draft.free) {
    setDayAsked(draft.free);
    setDay(draft.free);
  }
  const Mark = loading ? LoaderCircle : Search;
  return (
    <div className="space-y-2">
      <form
        role="search"
        aria-busy={loading}
        data-testid="officials-filters"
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
            aria-label={msg("officials.list.search")}
            placeholder={msg("officials.list.search")}
            className="input h-11 pl-9"
          />
        </div>
        <select
          aria-label={msg("officials.list.filter.role")}
          data-testid="officials-role"
          value={draft.role}
          onChange={(e) => pick({ role: e.target.value })}
          className="select h-11 min-w-0 basis-full truncate sm:w-44 sm:basis-auto"
        >
          <option value="">{msg("officials.list.filter.anyRole")}</option>
          {[...new Set(draft.role ? [...roles, draft.role] : roles)].map((role) => (
            <option key={role} value={role}>
              {officialRoleLabel(role)}
            </option>
          ))}
        </select>
        <label className="flex h-11 min-w-0 items-center gap-2 text-sm text-slate-700 max-sm:basis-full">
          <span className="shrink-0">{msg("officials.list.filter.free")}</span>
          <input
            type="date"
            data-testid="officials-free"
            value={day}
            onChange={(e) => {
              const value = e.target.value;
              setDay(value);
              if (value !== draft.free && value === dayOf(value)) pick({ free: value });
            }}
            className="input h-11 min-w-0 flex-1"
          />
        </label>
        <button
          type="button"
          aria-pressed={draft.notInvited}
          onClick={() => pick({ notInvited: !draft.notInvited })}
          className={`inline-flex h-11 items-center gap-2 rounded-lg border px-3 text-sm transition ${
            draft.notInvited
              ? "border-purple-300 bg-purple-50 font-medium text-purple-700"
              : "border-purple-200 bg-white text-slate-700 hover:bg-purple-50"
          }`}
        >
          <span
            aria-hidden="true"
            className={`grid h-4 w-4 shrink-0 place-items-center rounded border-[1.5px] ${
              draft.notInvited ? "border-purple-600 bg-purple-600 text-white" : "border-slate-300 bg-white text-transparent"
            }`}
          >
            <Check className="h-3 w-3" strokeWidth={3} />
          </span>
          {msg("officials.list.filter.notInvited")}
        </button>
      </form>
      <p role="status" data-testid="officials-count" className="text-sm tabular-nums text-slate-600">
        {plural("officials.list.count", total, { count: total.toLocaleString(locale) })}
      </p>
    </div>
  );
}
