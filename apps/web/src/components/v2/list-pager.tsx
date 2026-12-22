"use client";

// The pager of the Directory's lists: links, so each page has an address to share and Back returns to it.
import { useEffect, useRef, type ReactNode } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import Link from "@/components/ui/console-link";
import { useLocaleOrDefault, useMsg } from "@/components/i18n/dict-provider";
import { LIST_PER_PAGE, pagerItems, type ListPaging } from "@/lib/paged-list";

const CELL = "inline-flex h-11 min-w-11 shrink-0 items-center justify-center rounded-lg px-1 tabular-nums";
const IDLE = "text-slate-700 transition hover:bg-purple-50 hover:text-purple-700";

/**
 * A page turned from the pager starts at its first row. Only the pager does this: Back keeps the browser's own scroll position.
 *
 * `rows` is a new array with every answer from the server, so a turn that something newer overtook is forgotten with the answer to that.
 * `listTop` goes on the element to start from, `onPaged` to the pager.
 */
export function usePageTurn(rows: readonly unknown[], address: string) {
  const listTop = useRef<HTMLElement>(null);
  const turningTo = useRef<string | null>(null);
  useEffect(() => {
    const landed = turningTo.current === address;
    turningTo.current = null;
    if (landed) listTop.current?.scrollIntoView({ block: "start" });
  }, [rows, address]);
  return {
    listTop,
    onPaged: (href: string) => {
      turningTo.current = href;
    },
  };
}

export function ListPager({
  label,
  page,
  per,
  total,
  pages,
  hrefOf,
  onPaged,
}: {
  /** What a screen reader calls it: "Pages of players". */
  label: string;
  /** The page on screen, already inside 1..`pages`. */
  page: number;
  per: number;
  total: number;
  pages: number;
  /** The list's address on another page or at another size, with everything else of its state kept. */
  hrefOf: (page: number, per: number) => string;
  /** A link here is turning the page to this address, in this window (not in a new tab). */
  onPaged: (href: string) => void;
}) {
  const msg = useMsg();
  const locale = useLocaleOrDefault();
  if (total <= LIST_PER_PAGE[0]) return null;

  const num = (n: number) => n.toLocaleString(locale);
  const to = (part: Partial<ListPaging>) => {
    const next = { page, per, ...part };
    const href = hrefOf(next.page, next.per);
    return {
      href,
      // The panel moves the window to the top of the list itself; the router's own jump goes to the top of the page, above the add form.
      scroll: false,
      onNavigate: () => {
        if (next.page !== page || next.per !== per) onPaged(href);
      },
    };
  };
  /** Previous or Next. At that end it is switched off, not taken away: whoever pressed Next into the last page still has the focus on it,
   *  and the other buttons stay put. */
  const step = (target: number, rel: "prev" | "next", icon: ReactNode) => {
    const name = msg(`persons.pager.${rel}`);
    return target < 1 || target > pages ? (
      <Link
        href={hrefOf(page, per)}
        onNavigate={(e) => e.preventDefault()}
        data-nav-bar="off"
        aria-disabled="true"
        aria-label={name}
        className={`${CELL} cursor-default text-slate-300`}
      >
        {icon}
      </Link>
    ) : (
      <Link {...to({ page: target })} rel={rel} aria-label={name} className={`${CELL} ${IDLE}`}>
        {icon}
      </Link>
    );
  };

  const from = (page - 1) * per + 1;
  return (
    <nav
      aria-label={label}
      data-testid="list-pager"
      className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-t border-purple-100 px-3 py-2 text-sm text-slate-600 sm:px-4"
    >
      <p role="status" data-testid="list-range" className="tabular-nums">
        {msg("persons.pager.range", { from: num(from), to: num(Math.min(total, page * per)), total: num(total) })}
      </p>
      <div className="flex items-center gap-1">
        {step(page - 1, "prev", <ChevronLeft className="h-5 w-5" />)}
        <div className="hidden items-center gap-1 sm:flex">
          {pagerItems(page, pages).map((item, i) =>
            item === "gap" ? (
              <span key={`gap-${i}`} aria-hidden="true" className={`${CELL} min-w-6 text-slate-500`}>
                …
              </span>
            ) : (
              <Link
                key={item}
                {...to({ page: item })}
                aria-label={msg("persons.pager.page", { page: num(item) })}
                aria-current={item === page ? "page" : undefined}
                className={`${CELL} ${item === page ? "bg-purple-600 font-medium text-white" : IDLE}`}
              >
                {num(item)}
              </Link>
            ),
          )}
        </div>
        {step(page + 1, "next", <ChevronRight className="h-5 w-5" />)}
      </div>
      <div role="group" aria-label={msg("persons.pager.per")} className="flex items-center gap-1">
        <span aria-hidden="true" className="mr-1">
          {msg("persons.pager.per")}
        </span>
        {LIST_PER_PAGE.map((size) => (
          <Link
            key={size}
            {...to({ per: size, page: 1 })}
            aria-label={msg("persons.pager.perSize", { count: size })}
            aria-current={size === per ? "true" : undefined}
            className={`${CELL} ${size === per ? "bg-purple-50 font-medium text-purple-700 ring-1 ring-inset ring-purple-200" : IDLE}`}
          >
            {size}
          </Link>
        ))}
      </div>
    </nav>
  );
}
