"use client";

// The Players list's pager: links, so each page has an address to share and Back returns to it.
import type { ReactNode } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import Link from "@/components/ui/console-link";
import { useLocaleOrDefault, useMsg } from "@/components/i18n/dict-provider";
import { pagerItems, PLAYERS_PER_PAGE, playersHref, type PlayersQuery } from "@/lib/players-list";

const CELL = "inline-flex h-11 min-w-11 shrink-0 items-center justify-center rounded-lg px-1 tabular-nums";
const IDLE = "text-slate-700 transition hover:bg-purple-50 hover:text-purple-700";

export function PlayersPager({
  orgSlug,
  query,
  total,
  pages,
  onPaged,
}: {
  orgSlug: string;
  /** `page` is the page on screen, already inside 1..`pages`. */
  query: PlayersQuery;
  total: number;
  pages: number;
  /** A link here is turning the page to this address, in this window (not in a new tab). */
  onPaged: (href: string) => void;
}) {
  const msg = useMsg();
  const locale = useLocaleOrDefault();
  if (total <= PLAYERS_PER_PAGE[0]) return null;

  const num = (n: number) => n.toLocaleString(locale);
  const to = (part: Partial<PlayersQuery>) => {
    const next = { ...query, ...part };
    const href = playersHref(orgSlug, next);
    return {
      href,
      // The panel moves the window to the top of the list itself; the router's own jump goes to the top of the page, above the add form.
      scroll: false,
      onNavigate: () => {
        if (next.page !== query.page || next.per !== query.per) onPaged(href);
      },
    };
  };
  /** Previous or Next. At that end it is switched off, not taken away: whoever pressed Next into the last page still has the focus on it,
   *  and the other buttons stay put. */
  const step = (page: number, rel: "prev" | "next", icon: ReactNode) => {
    const label = msg(`persons.pager.${rel}`);
    return page < 1 || page > pages ? (
      <Link
        href={playersHref(orgSlug, query)}
        onNavigate={(e) => e.preventDefault()}
        data-nav-bar="off"
        aria-disabled="true"
        aria-label={label}
        className={`${CELL} cursor-default text-slate-300`}
      >
        {icon}
      </Link>
    ) : (
      <Link {...to({ page })} rel={rel} aria-label={label} className={`${CELL} ${IDLE}`}>
        {icon}
      </Link>
    );
  };

  const from = (query.page - 1) * query.per + 1;
  return (
    <nav
      aria-label={msg("persons.pager.label")}
      data-testid="players-pager"
      className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-t border-purple-100 px-3 py-2 text-sm text-slate-600 sm:px-4"
    >
      <p role="status" data-testid="players-range" className="tabular-nums">
        {msg("persons.pager.range", { from: num(from), to: num(Math.min(total, query.page * query.per)), total: num(total) })}
      </p>
      <div className="flex items-center gap-1">
        {step(query.page - 1, "prev", <ChevronLeft className="h-5 w-5" />)}
        <div className="hidden items-center gap-1 sm:flex">
          {pagerItems(query.page, pages).map((item, i) =>
            item === "gap" ? (
              <span key={`gap-${i}`} aria-hidden="true" className={`${CELL} min-w-6 text-slate-500`}>
                …
              </span>
            ) : (
              <Link
                key={item}
                {...to({ page: item })}
                aria-label={msg("persons.pager.page", { page: num(item) })}
                aria-current={item === query.page ? "page" : undefined}
                className={`${CELL} ${item === query.page ? "bg-purple-600 font-medium text-white" : IDLE}`}
              >
                {num(item)}
              </Link>
            ),
          )}
        </div>
        {step(query.page + 1, "next", <ChevronRight className="h-5 w-5" />)}
      </div>
      <div role="group" aria-label={msg("persons.pager.per")} className="flex items-center gap-1">
        <span aria-hidden="true" className="mr-1">
          {msg("persons.pager.per")}
        </span>
        {PLAYERS_PER_PAGE.map((size) => (
          <Link
            key={size}
            {...to({ per: size, page: 1 })}
            aria-label={msg("persons.pager.perSize", { count: size })}
            aria-current={size === query.per ? "true" : undefined}
            className={`${CELL} ${size === query.per ? "bg-purple-50 font-medium text-purple-700 ring-1 ring-inset ring-purple-200" : IDLE}`}
          >
            {size}
          </Link>
        ))}
      </div>
    </nav>
  );
}
