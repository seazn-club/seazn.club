"use client";

import { EVENTS, track } from "@/lib/analytics";

/** The home hero's promotion (lib/home-promo.ts): a lime tag, when there is one, and one line. The whole pill is one link. */
export function HomePromoPill({ tag, message, href }: { tag: string; message: string; href: string }) {
  return (
    <a
      href={href}
      data-testid="home-promo"
      onClick={() => track(EVENTS.HOME_PROMO_CLICKED, { link: href })}
      className={`${tag ? "pl-[5px]" : "pl-4"} inline-flex min-h-11 max-w-full items-center gap-2.5 rounded-[22px] border border-[var(--mk-lime)]/60 py-[5px] pr-4 text-sm leading-snug text-[var(--mk-cream)] transition-colors hover:border-[var(--mk-lime)] hover:bg-[var(--mk-lime)]/10 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--mk-lime)]`}
    >
      {tag && (
        <span className="mk-display inline-flex h-8 shrink-0 items-center rounded-full bg-[var(--mk-lime)] px-3 text-base font-bold leading-none text-[var(--mk-night)]">
          {tag}
        </span>
      )}
      <span className="min-w-0 [overflow-wrap:anywhere]">
        {message}
        <span aria-hidden>{"\u00a0→"}</span>
      </span>
    </a>
  );
}
