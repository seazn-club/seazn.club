"use client";

// The Officials list's search box and filters. The address holds the state (lib/officials-list.ts); this bar only asks for a new one.
import { useRef, useState } from "react";
import { Check, LoaderCircle, Search, X } from "lucide-react";
import { useLocaleOrDefault, useMsg } from "@/components/i18n/dict-provider";
import { useListFilters, type ListAddress } from "@/components/v2/use-list-filters";
import { officialRoleKeyWords } from "@/lib/official-roles";
import { dayOf, officialsHref, officialsQueryOf, type OfficialsFilters, type OfficialsQuery } from "@/lib/officials-list";
import { LIST_SEARCH_MAX } from "@/lib/paged-list";

const OFFICIALS_LIST: ListAddress<OfficialsFilters> = {
  filtersOf: ({ q, role, invited, free }) => ({ q, role, invited, free }),
  href: officialsHref,
  queryOf: officialsQueryOf,
};

export function OfficialsFilterBar({
  orgSlug,
  query,
  notInvited,
  roles,
}: {
  orgSlug: string;
  query: OfficialsQuery;
  /** How many officials that filter finds on its own. */
  notInvited: number;
  /** The roles at least one official has. */
  roles: string[];
}) {
  const msg = useMsg();
  const locale = useLocaleOrDefault();
  const { draft, loading, type, searchNow, pick } = useListFilters(OFFICIALS_LIST, orgSlug, query);
  // What the date box holds. It runs ahead of the filter while a year is typed: "2027" goes through 0002, 0020 and 0202.
  const [day, setDay] = useState(draft.free);
  const [dayAsked, setDayAsked] = useState(draft.free);
  if (dayAsked !== draft.free) {
    setDayAsked(draft.free);
    setDay(draft.free);
  }
  const none = useRef<HTMLButtonElement>(null);
  const uninvited = draft.invited === "no";
  const Mark = loading ? LoaderCircle : Search;
  return (
    // One line from `md`. On a phone: the search, then the role beside "Not invited", then the day. The filter for open invites has no control
    // of its own here: the Directory's landing page and menu link to it, and while it is on there is a button to take it off.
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
      <div className="relative min-w-0 basis-full md:basis-40 md:grow">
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
        className="select h-11 w-auto min-w-0 basis-28 truncate max-md:grow md:basis-36"
      >
        <option value="">{msg("officials.list.filter.anyRole")}</option>
        {[...new Set(draft.role ? [...roles, draft.role] : roles)].map((role) => (
          <option key={role} value={role}>
            {officialRoleKeyWords(role)}
          </option>
        ))}
      </select>
      <label className="flex h-11 min-w-0 items-center gap-2 text-sm text-slate-700 max-md:order-last max-md:basis-full">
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
          className="input h-11 min-w-0 max-md:flex-1 md:w-40"
        />
      </label>
      <button
        ref={none}
        type="button"
        data-testid="officials-not-invited"
        aria-pressed={uninvited}
        onClick={() => pick({ invited: uninvited ? "" : "no" })}
        className={`inline-flex h-11 items-center gap-2 rounded-lg border px-3 text-sm transition ${
          uninvited
            ? "border-purple-300 bg-purple-50 font-medium text-purple-700"
            : "border-purple-200 bg-white text-slate-700 hover:bg-purple-50"
        }`}
      >
        <span
          aria-hidden="true"
          className={`grid h-4 w-4 shrink-0 place-items-center rounded border-[1.5px] ${
            uninvited ? "border-purple-600 bg-purple-600 text-white" : "border-slate-300 bg-white text-transparent"
          }`}
        >
          <Check className="h-3 w-3" strokeWidth={3} />
        </span>
        {msg("officials.list.filter.notInvited")}
        {notInvited > 0 && (
          <span className="rounded-full bg-amber-100 px-1.5 text-xs font-semibold tabular-nums text-amber-900">{notInvited.toLocaleString(locale)}</span>
        )}
      </button>
      {draft.invited === "open" && (
        <button
          type="button"
          data-testid="officials-invite-open"
          aria-pressed={true}
          onClick={() => {
            pick({ invited: "" });
            // The button goes, and the keyboard's place in the bar with it.
            none.current?.focus();
          }}
          className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-purple-300 bg-purple-50 px-3 text-sm font-medium text-purple-700 transition hover:bg-purple-100"
        >
          {msg("officials.list.filter.inviteOpen")}
          <X aria-hidden="true" className="h-4 w-4" />
        </button>
      )}
    </form>
  );
}
