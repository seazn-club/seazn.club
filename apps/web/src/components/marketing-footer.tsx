import Image from "next/image";
import Link from "next/link";
import { CookieSettingsButton } from "@/components/cookie-settings-button";
import { LocaleSwitcher } from "@/components/i18n/locale-switcher";
import { PlayBadge } from "@/components/marketing/play-badge";
import { PoweredByStripe } from "@/components/powered-by-stripe";
import { getDictionary, t } from "@/lib/i18n";
import { toLocale } from "@/lib/i18n-constants";
import { alternativePath } from "@/lib/alternatives";
import { COMPANY } from "@/lib/company";
import { revshareEnabled } from "@/lib/revshare-shared";
import { CONTACT_PATH } from "@/lib/contact";
import { INSTAGRAM_GLYPH_SRC, INSTAGRAM_URL } from "@/lib/social-links";

type FooterLink = { key: string; href: string; requiresRevshare?: boolean };
const COLS: Array<{ headKey: string; links: FooterLink[] }> = [
  {
    headKey: "footer.col.product",
    links: [
      { key: "nav.product.streaming", href: "/product/streaming" },
      { key: "nav.product.remoteScoring", href: "/product/remote-scoring" },
      { key: "nav.formats", href: "/product/format" },
      { key: "nav.scheduling", href: "/product/scheduling" },
      { key: "nav.product.matchDay", href: "/product/match-day" },
      { key: "nav.product.sponsoring", href: "/product/sponsoring" },
    ],
  },
  {
    // Where to go next that is not a feature page: Help centre & Blog live in the top nav menu already,
    // so Explore stays at <= 8 (9 with affiliates).
    headKey: "footer.col.explore",
    links: [
      { key: "nav.sports", href: "/sports" },
      { key: "footer.link.useCases", href: "/for" },
      { key: "nav.pricing", href: "/pricing" },
      { key: "footer.link.liveNow", href: "/live" },
      { key: "footer.link.games", href: "/games" },
      { key: "footer.link.tools", href: "/tools" },
      { key: "pilot.index.eyebrow", href: "/pilot" },
      // One comparison page stands for them all: /alternative itself has no index page.
      { key: "alternative.challonge.eyebrow", href: alternativePath("challonge") },
      // Only while the Revshare program is live (NEXT_PUBLIC_REVSHARE_ENABLED=1) —
      // see footerCols(); the /affiliates page 404s otherwise.
      { key: "footer.link.affiliates", href: "/affiliates", requiresRevshare: true },
    ],
  },
  // No Developers column (owner, 2026-11-16): the developer docs are switched on per organisation and are not found
  // for everyone else (lib/developer-docs.ts), so a public footer must not link to them. Help moved to Explore.
  {
    headKey: "footer.col.legal",
    links: [
      { key: "footer.link.privacy", href: "/legal/privacy" },
      { key: "footer.link.terms", href: "/legal/terms" },
      { key: "footer.link.cookiePolicy", href: "/legal/cookie-policy" },
      { key: "footer.link.dpa", href: "/legal/dpa" },
      { key: "footer.link.subProcessors", href: "/legal/sub-processors" },
      // The contact page, no topic chosen: last, the column's sixth link.
      { key: "footer.link.contact", href: CONTACT_PATH },
    ],
  },
];

/** The footer columns, minus any link whose feature is switched off. */
export function footerCols(revshareOn: boolean) {
  return COLS.map((c) => ({ ...c, links: c.links.filter((l) => !l.requiresRevshare || revshareOn) }));
}

/** Night footer (design/v3/12 §4.9) — closes the matchday arc. */
export async function MarketingFooter({ lang = "en" }: { lang?: string }) {
  const d = await getDictionary(toLocale(lang), "marketing");
  return (
    <footer className="bg-[var(--mk-night)]">
      <div className="mx-auto max-w-6xl px-4 py-12">
        <div className="grid gap-8 text-center sm:grid-cols-3 sm:text-left">
          {footerCols(revshareEnabled()).map((col) => (
            <div key={col.headKey}>
              <p className="mk-display mb-3 text-xs font-semibold uppercase tracking-[0.16em] text-[var(--mk-cream)]">
                {t(d, col.headKey)}
              </p>
              <ul className="space-y-2 text-sm">
                {col.links.map((l) => (
                  <li key={l.href}>
                    <Link href={l.href} className="text-[#8d7fc0] hover:text-[var(--mk-lime)]">
                      {t(d, l.key)}
                    </Link>
                  </li>
                ))}
                {col.headKey === "footer.col.legal" ? (
                  <li>
                    <CookieSettingsButton className="text-[#8d7fc0] hover:text-[var(--mk-lime)]">
                      {t(d, "footer.cookieSettings")}
                    </CookieSettingsButton>
                  </li>
                ) : null}
              </ul>
            </div>
          ))}
        </div>
        {/* The Android app, centred above the bottom bar at every width, with Google's trademark line under its badge. */}
        <div className="mt-6 flex flex-col items-center text-center">
          {/* Called, not mounted: the footer's tests render `await MarketingFooter()` to static markup, which cannot
              resolve a second async component inside it. */}
          {await PlayBadge({ lang, size: "sm" })}
          <p className="text-balance text-[11px] leading-4 text-[#8d7fc0]">{t(d, "app.playBadge.trademark")}</p>
        </div>
        {/* PeerPush directory badge. Their check looks for this link on the home page on launch day, and it must stay
            a followed link to their own image. */}
        <div className="mt-6 flex justify-center">
          <a href="https://peerpush.com/p/seazn-sports" target="_blank" rel="noopener noreferrer" data-testid="footer-peerpush">
            {/* eslint-disable-next-line @next/next/no-img-element -- remote badge, served by PeerPush */}
            <img src="https://peerpush.com/p/seazn-sports/badge.png" alt="Seazn Sports on PeerPush" width={230} height={65} loading="lazy" className="h-auto w-[230px]" />
          </a>
        </div>
        <div className="mt-10 flex flex-col items-center justify-between gap-3 border-t border-[#2b1d5c] pt-6 text-xs text-[#8d7fc0] sm:flex-row">
          <span>{t(d, "footer.rights", { year: new Date().getFullYear() })}</span>
          {/* Language picker sits alongside the official "Powered by Stripe"
              lockup (white variant for the night slab, language-neutral image)
              — trust line and locale share one row. */}
          <div className="flex items-center gap-4 max-sm:gap-2">
            {/* Meta's own glyph, white, unmodified (public/social). */}
            <a
              href={INSTAGRAM_URL}
              target="_blank"
              rel="noopener noreferrer"
              data-testid="footer-instagram"
              aria-label={t(d, "footer.social.instagram")}
              className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-lg opacity-80 transition hover:opacity-100 focus-visible:outline-2 focus-visible:outline-[var(--mk-lime)]"
            >
              <Image src={INSTAGRAM_GLYPH_SRC} alt={t(d, "footer.social.instagram")} width={24} height={24} unoptimized />
            </a>
            <LocaleSwitcher />
            <PoweredByStripe
              variant="white"
              width={104}
              className="inline-block opacity-80 transition hover:opacity-100"
            />
          </div>
          <span className="mk-display tracking-[0.2em]">{t(d, "footer.tagline")}</span>
        </div>
        <p data-testid="footer-company" className="mt-6 text-balance text-center text-[11px] leading-4 text-[#8d7fc0]">
          {t(d, "footer.company", COMPANY)}
        </p>
      </div>
    </footer>
  );
}
