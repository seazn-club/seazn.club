// The quick match home's way to the organiser's /start wizard (owner 2026-12-22): always on the page, last in its actions.
//
// Two looks, one question: is a match left to score? While one is, a quiet row that keeps out of Score's way. Once none is
// (every match played or Not played, `QuickMatchHome.finished`), the page has nothing else to ask of the guest, so it is
// the page's lime button. The dead link's lime button is "Start a new quick match", so there it is the quiet row.
//
// Its address names no quick match: the sport, for the wizard to open on, and which screen it was pressed on.
//
// A plain function, not a component, for the same reason as home.tsx's parts: the page's element tree holds what it draws.
import Link from "@/components/ui/console-link";
import type { Locale } from "@/lib/i18n-constants";
import type { MessageKey } from "@/lib/messages";
import { startHrefForSport } from "./register-season-link";

export interface EventInvite {
  state: "playing" | "finished";
  href: string;
}

export function eventInviteFor(locale: Locale, sportKey: string | null, finished: boolean): EventInvite {
  return finished
    ? { state: "finished", href: startHrefForSport(locale, sportKey, "home-finished") }
    : { state: "playing", href: startHrefForSport(locale, sportKey, "home-playing") };
}

/** The dead link's: the quiet row, and no sport, since the match it named is gone. */
export function goneInviteFor(locale: Locale): EventInvite {
  return { state: "playing", href: startHrefForSport(locale, null, "home-gone") };
}

const FOCUS = "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cream";

export function eventInvite(invite: EventInvite, t: (key: MessageKey) => string) {
  if (invite.state === "playing") {
    return (
      // The words ask for 10rem and take the rest of the row; where the link does not fit beside them, it drops under them.
      <div
        data-testid="qm-invite"
        data-state={invite.state}
        className="mt-1 flex min-h-16 w-full min-w-0 flex-wrap items-center justify-between gap-x-4 border-y border-[#4a3885] py-2.5"
      >
        <div className="min-w-0 flex-1 basis-40">
          <p className="text-sm font-semibold leading-snug text-cream">{t("quickMatch.invite.title")}</p>
          <p className="mt-0.5 text-[13px] leading-snug text-[#b7aede]">{t("quickMatch.invite.short")}</p>
        </div>
        <Link
          href={invite.href}
          data-testid="qm-invite-start"
          className={`inline-flex min-h-11 min-w-0 max-w-full items-center text-sm font-semibold text-[color:var(--mk-lime)] underline underline-offset-4 hover:text-cream ${FOCUS}`}
        >
          {t("quickMatch.invite.start")}
        </Link>
      </div>
    );
  }
  return (
    <section
      data-testid="qm-invite"
      data-state={invite.state}
      aria-labelledby="qm-invite-title"
      className="mt-1 flex w-full min-w-0 flex-col gap-3 border-t border-[#4a3885] pt-4"
    >
      <h2 id="qm-invite-title" className="app-display text-balance text-[1.4rem] font-bold leading-[1.1] text-cream [overflow-wrap:anywhere]">
        {t("quickMatch.invite.title")}
      </h2>
      <p className="max-w-[44ch] text-sm leading-relaxed text-[#b7aede]">{t("quickMatch.invite.body")}</p>
      <Link
        href={invite.href}
        data-testid="qm-invite-start"
        className={`app-display inline-flex min-h-12 w-full items-center justify-center rounded-xl bg-[color:var(--mk-lime)] px-5 py-2.5 text-center text-base font-bold leading-tight text-night ${FOCUS}`}
      >
        {t("quickMatch.invite.start")}
      </Link>
    </section>
  );
}
