"use client";

// The search box on the Directory's landing page. The address holds the words, as it does for the lists: this only asks for a new one.
import { LoaderCircle, Search } from "lucide-react";
import { useMsg } from "@/components/i18n/dict-provider";
import { useListFilters, type ListAddress } from "@/components/v2/use-list-filters";
import { LIST_SEARCH_MAX, listQueryString, listSearchOf, type ListSearch } from "@/lib/paged-list";
import { routes } from "@/lib/routes";

const DIRECTORY: ListAddress<{ q: string }> = {
  filtersOf: ({ q }) => ({ q }),
  // One page: there is no page number or page size to keep.
  href: (orgSlug, { q }) => routes.orgDirectory(orgSlug) + listQueryString({ q }, {}),
  queryOf: listSearchOf,
};

export function DirectorySearch({ orgSlug, query }: { orgSlug: string; query: ListSearch }) {
  const msg = useMsg();
  const { draft, loading, type, searchNow } = useListFilters(DIRECTORY, orgSlug, query);
  const Mark = loading ? LoaderCircle : Search;
  return (
    <form
      role="search"
      aria-busy={loading}
      data-testid="directory-search"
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
          aria-label={msg("directory.home.search")}
          placeholder={msg("directory.home.search")}
          className="input h-11 pl-9"
        />
      </div>
    </form>
  );
}
