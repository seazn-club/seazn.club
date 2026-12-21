"use client";
// Task 22 (#278): a long standings table (more than `LIST_PAGE_SIZE` rows) gets a search box and "Show more".
//
// The table is still rendered by the SERVER, every row of it, and that is the whole of the no-JavaScript and SEO story: before
// this island hydrates (and for a reader or a crawler with no script) it draws every row, no search box, nothing to press. Once
// it has mounted it trims the list to a page and offers the box and the button. The rows are the server's elements, handed in as
// `items`: a row keeps its real place, its tie mark, its cut line and its late or withdrawn label because it is the same node
// the table has always drawn, only drawn or not. Which rows are drawn is `visibleRows` - the search reads the WHOLE list first,
// then the page cut is taken - so a name low in the table is found though its row is not on the first page.
//
// The search text and the page size live here, in client state, so a refresh of the page's data (a live update re-sends the rows)
// replaces the rows and leaves the open page, the typed query and the focus where they were.
//
// One island serves every long standings table: the organiser's, the public division page's, the embed's and the competition page's
// Table tab (`standings-table-view.tsx`), so the four cannot page, search or print differently.
import { createContext, useContext, useEffect, useId, useMemo, useState, useSyncExternalStore, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { Search, X } from "lucide-react";
import { LIST_PAGE_SIZE, nextPageSize, visibleRows } from "@/lib/visible-rows";

/** The words of one table's search, resolved by the server in the page's language (a client component holds no dictionary). `none`
 *  carries `{query}`; `more` carries `{count}`; `showing` carries `{shown}` and `{total}`; `matches` carries `{total}`. */
export interface PagingCopy {
  label: string;
  placeholder: string;
  clear: string;
  clearSearch: string;
  none: string;
  more: string;
  showing: string;
  matches: string;
}

/** A row of the table, by the name a search reads, in the table's order. */
export interface PagingEntry {
  id: string;
  name: string;
}

const fill = (template: string, vars: Record<string, string | number>): string =>
  template.replace(/\{(\w+)\}/g, (whole, key: string) => (key in vars ? String(vars[key]) : whole));

interface PagingState {
  engaged: boolean;
  query: string;
  setQuery: (query: string) => void;
  clearQuery: () => void;
  shownIds: ReadonlySet<string>;
  shown: number;
  total: number;
  all: number;
  more: number;
  showMore: () => void;
  copy: PagingCopy;
  /** The ids of the search box and of the footer, for a handler that moves focus to one of them (a ref held in the context value cannot be read in render). */
  inputId: string;
  footerId: string;
}

const subscribeNothing = () => () => {};

/** The space the box and its count line take, held from the server pass (the room) and by the controls themselves: the box (44px), a
 *  4px gap and one text-sm line (20px) = 68px, at EVERY width - the count sits under the box rather than beside it, because beside
 *  it wrapped or not by the width of the card it was in (a half-width table on the hub, a side column), not by the viewport. */
const CONTROLS_ROOM = "mb-3 min-h-[4.25rem] print:hidden";

/** True while the browser is printing: the page's rows are all drawn then (a printed standings table is the whole table), and the
 *  search box and the button are not printed. `beforeprint` redraws synchronously (the browser prints the DOM as it stands when the
 *  event returns); the print media query covers a browser that fires no such event. */
function usePrinting(): boolean {
  const [printing, setPrinting] = useState(false);
  useEffect(() => {
    const on = () => flushSync(() => setPrinting(true));
    const off = () => setPrinting(false);
    const media = window.matchMedia("print");
    const onMedia = (e: MediaQueryListEvent) => (e.matches ? on() : off());
    window.addEventListener("beforeprint", on);
    window.addEventListener("afterprint", off);
    media.addEventListener("change", onMedia);
    return () => {
      window.removeEventListener("beforeprint", on);
      window.removeEventListener("afterprint", off);
      media.removeEventListener("change", onMedia);
    };
  }, []);
  return printing;
}

const PagingContext = createContext<PagingState | null>(null);
const usePaging = (): PagingState => {
  const state = useContext(PagingContext);
  if (state === null) throw new Error("standings paging: used outside <PagedStandings>");
  return state;
};

export function PagedStandings({ entries, copy, children }: { entries: readonly PagingEntry[]; copy: PagingCopy; children: ReactNode }) {
  // Hydration-safe: the server pass and the first client pass draw every row (`false`); the trim starts once this has mounted.
  const mounted = useSyncExternalStore(subscribeNothing, () => true, () => false);
  const printing = usePrinting();
  // While printing the island steps back: every row is drawn, in the table's order, whatever is typed or paged.
  const engaged = mounted && !printing;
  const [query, setQueryState] = useState("");
  const [limit, setLimit] = useState(LIST_PAGE_SIZE);
  const inputId = useId();
  const footerId = useId();
  const found = useMemo(
    () => (engaged ? visibleRows(entries, { query, nameOf: (e) => e.name, limit }) : { rows: [...entries], total: entries.length }),
    [engaged, entries, query, limit],
  );
  const state: PagingState = {
    engaged,
    query,
    setQuery: (next) => {
      setQueryState(next);
      setLimit(LIST_PAGE_SIZE);
    },
    clearQuery: () => {
      setQueryState("");
      setLimit(LIST_PAGE_SIZE);
      document.getElementById(inputId)?.focus();
    },
    shownIds: new Set(found.rows.map((e) => e.id)),
    shown: found.rows.length,
    total: found.total,
    all: entries.length,
    more: found.total - found.rows.length,
    showMore: () => {
      // The press that reveals the last page removes the button; focus goes to the (always mounted) footer, not to <body>.
      if (found.total - found.rows.length <= LIST_PAGE_SIZE) document.getElementById(footerId)?.focus();
      setLimit((l) => l + LIST_PAGE_SIZE);
    },
    copy,
    inputId,
    footerId,
  };
  return <PagingContext.Provider value={state}>{children}</PagingContext.Provider>;
}

/** The search box and the count line, above the table. Before the island is mounted it holds the controls' room and nothing else. */
export function PagingControls() {
  const p = usePaging();
  if (!p.engaged) return <div aria-hidden="true" data-testid="standings-paging-room" className={CONTROLS_ROOM} />;
  const searching = p.query.trim() !== "";
  return (
    <div className={`${CONTROLS_ROOM} flex flex-col gap-1`} data-testid="standings-paging">
      <div className="relative w-full min-w-0 sm:max-w-sm">
        <Search aria-hidden className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-muted" />
        <input
          id={p.inputId}
          type="search"
          data-testid="standings-search"
          autoComplete="off"
          aria-label={p.copy.label}
          placeholder={p.copy.placeholder}
          value={p.query}
          onChange={(e) => p.setQuery(e.target.value)}
          className="min-h-11 w-full min-w-0 rounded-lg border border-zinc-300 bg-surface py-2 pl-9 pr-11 text-base text-ink outline-none transition focus:border-accent focus:ring-2 focus:ring-accent-line sm:text-sm [&::-webkit-search-cancel-button]:appearance-none"
        />
        {p.query !== "" ? (
          <button
            type="button"
            data-testid="standings-search-clear"
            onClick={p.clearQuery}
            aria-label={p.copy.clear}
            className="absolute right-0 top-0 flex h-11 w-11 items-center justify-center text-ink-muted hover:text-ink"
          >
            <X aria-hidden className="h-4 w-4" />
          </button>
        ) : null}
      </div>
      {/* Announced as it changes: how many rows the search found, or how many of the whole list are drawn. */}
      <p role="status" data-testid="standings-count" className="min-h-5 min-w-0 text-sm text-ink-muted">
        {searching ? fill(p.copy.matches, { total: p.total }) : fill(p.copy.showing, { shown: p.shown, total: p.total })}
      </p>
    </div>
  );
}

/** The table's body: the server's rows, those the search and the page leave drawn. `colSpan`: the whole width of the table. */
export function PagedRows({ items, colSpan }: { items: readonly { id: string; nodes: ReactNode[] }[]; colSpan: number }) {
  const p = usePaging();
  return (
    <tbody>
      {items.flatMap((item) => (p.shownIds.has(item.id) ? item.nodes : []))}
      {p.engaged && p.total === 0 ? (
        <tr>
          <td colSpan={colSpan} data-testid="standings-search-none" className="px-4 py-6 text-center text-sm text-ink-muted">
            {/* The cell spans a table that may be wider than its box: the words stay in the width a reader sees (sticky, the box's width). */}
            <div className="sticky left-0 w-[calc(100vw-2.5rem)] max-w-full">
              <span className="block min-w-0 break-words">{fill(p.copy.none, { query: p.query.trim() })}</span>
              <button type="button" onClick={p.clearQuery} className="mt-2 inline-flex min-h-11 items-center px-3 font-semibold text-accent-strong underline">
                {p.copy.clearSearch}
              </button>
            </div>
          </td>
        </tr>
      ) : null}
    </tbody>
  );
}

/** "Show 20 more" (the real number: "Show 6 more" at the end), under the table; the footer itself is always mounted so a press that
 *  removes the button keeps focus on the page. Not printed. */
export function PagingMore() {
  const p = usePaging();
  const next = nextPageSize(p.total, p.shown);
  return (
    <div id={p.footerId} tabIndex={-1} className="outline-none">
      {p.engaged && next > 0 ? (
        <button
          type="button"
          data-testid="standings-show-more"
          onClick={p.showMore}
          className="mt-3 inline-flex min-h-11 w-full items-center justify-center rounded-lg border border-zinc-300 bg-surface px-4 text-sm font-semibold text-ink hover:bg-accent-soft/60 print:hidden sm:w-auto"
        >
          {fill(p.copy.more, { count: next })}
        </button>
      ) : null}
    </div>
  );
}
