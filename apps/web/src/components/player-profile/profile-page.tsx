// A player's public profile as a visitor sees it (spec 2026-12-22 player home and public profile, Part 3; approved layout php01, option
// B "night player card"): the card, the recent results under it, and one line that says where the results come from. A server
// component with no script of its own: the rest of the sports open in a <details>.
//
// Everything here is already filtered (usecases/player-profile-career.ts). A null opponent or partner is a person whose name may not be
// shown, and is called just that.
import Link from "next/link";
import type { CSSProperties, ReactNode } from "react";
import { longestUnbreakableRun } from "@/components/quick-match/name-fit";
import { initials } from "@/components/ui/entity-logo";
import { fmtPublicDate } from "@/lib/format";
import type { Dict, Locale } from "@/lib/i18n-constants";
import { plural, t } from "@/lib/i18n-runtime";
import { routes } from "@/lib/routes";
import type { PublicPlayerProfile } from "@/server/usecases/player-profile";
import type { ProfileResult, ProfileSport } from "@/server/usecases/player-profile-career";
import { headlineWords, LEADING_SPORTS, playedLine } from "./profile-words";

const WIDTH = "mx-auto w-full max-w-[1040px] px-4 md:px-6";
const RULE = "border-[#3b2a6e]";
const QUIET = "text-[#c9c0e6]";

/** The night page under the brand's bar, for a profile and for the page that says there is none. */
export function ProfileStage({ signIn, children }: { signIn: string | null; children: ReactNode }) {
  return (
    <div className="app-night-stage flex min-h-dvh flex-col text-cream">
      <header className="app-gantry">
        <div className={`${WIDTH} flex h-14 items-center justify-between gap-3`}>
          <Link href="/" prefetch={false} className="inline-flex min-h-11 items-center rounded-md">
            {/* eslint-disable-next-line @next/next/no-img-element -- the static wordmark, as /me's bar paints it */}
            <img src="/logo-wide-night.png" alt="Seazn Sports" width={82} height={28} className="h-7 w-auto" />
          </Link>
          {signIn !== null && (
            <Link href="/login" prefetch={false} className="inline-flex min-h-11 items-center rounded-md px-1 text-sm text-cream/80 hover:text-cream">
              {signIn}
            </Link>
          )}
        </div>
      </header>
      <main className={`${WIDTH} flex min-w-0 flex-1 flex-col gap-6 py-5 md:gap-8 md:py-10`}>{children}</main>
    </div>
  );
}

export function PlayerProfileView({ profile, ui, pub, locale }: { profile: PublicPlayerProfile; ui: Dict; pub: Dict; locale: Locale }) {
  const labels = new Map(profile.sports.map((s) => [s.key, s.label]));
  return (
    <>
      <ProfileCard profile={profile} ui={ui} locale={locale} />
      {profile.results.length > 0 ? (
        <section aria-labelledby="player-profile-results">
          <h2 id="player-profile-results" className="mb-3 text-sm font-semibold">{t(ui, "me.results.title")}</h2>
          <ul data-testid="player-profile-results" className="divide-y divide-slate-100 rounded-xl bg-white text-slate-800">
            {profile.results.map((r, i) => (
              <ResultRow key={i} result={r} sport={labels.get(r.sport_key) ?? null} ui={ui} pub={pub} locale={locale} />
            ))}
          </ul>
        </section>
      ) : (
        <p data-testid="player-profile-empty" className={`text-center text-sm ${QUIET}`}>{t(ui, "playerProfile.noResults")}</p>
      )}
      <Foot ui={ui} />
    </>
  );
}

/** What the type-size rules read: a line no smaller than it has to be to hold `run` characters it cannot break inside. */
const fit = (run: number) => ({ "--pp-run": run }) as CSSProperties;

function ProfileCard({ profile, ui, locale }: { profile: PublicPlayerProfile; ui: Dict; locale: Locale }) {
  const leading = profile.sports.slice(0, LEADING_SPORTS);
  const others = profile.sports.slice(LEADING_SPORTS);
  const played = playedLine(profile, ui, locale);
  const tile = "h-20 w-20 shrink-0 rounded-2xl md:h-24 md:w-24";
  return (
    <section
      data-testid="player-profile-card"
      aria-labelledby="player-profile-name"
      className={`overflow-hidden rounded-[20px] border border-b-4 border-[#4a3788] border-b-[color:var(--mk-lime)] bg-[radial-gradient(420px_260px_at_100%_0,rgba(124,58,237,0.42),transparent_65%),linear-gradient(170deg,#241452,var(--mk-night)_70%)] ${
        leading.length > 0 ? "md:grid md:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]" : ""
      }`}
    >
      <div className={`flex items-end gap-4 p-5 ${leading.length > 0 ? "md:flex-col md:items-start md:justify-end md:p-8" : "md:p-8"}`}>
        {profile.photo !== null ? (
          // eslint-disable-next-line @next/next/no-img-element -- storage URL
          <img src={profile.photo} alt="" className={`${tile} object-cover`} />
        ) : (
          <span aria-hidden className={`${tile} app-display flex items-center justify-center bg-[#33206f] text-4xl font-bold text-[color:var(--mk-lime)]`}>
            {initials(profile.name)}
          </span>
        )}
        <div className={`@container w-full min-w-0 flex-1 ${leading.length > 0 ? "md:flex-none" : ""}`}>
          {/* Sized to its longest word, so a long name on a small phone wraps between words. */}
          <h1
            id="player-profile-name"
            style={fit(longestUnbreakableRun(profile.name))}
            className="app-display text-[length:clamp(1.25rem,calc(100cqi/var(--pp-run)/0.6),2.375rem)] font-bold uppercase leading-[1.1] tracking-[0.03em] [overflow-wrap:anywhere]"
          >
            {profile.name}
          </h1>
          {played !== null && <p className={`mt-1.5 text-sm ${QUIET}`}>{played}</p>}
        </div>
      </div>

      {leading.length > 0 && (
        <ul data-testid="player-profile-sports" className={`-mb-px grid grid-cols-2 border-t md:border-l md:border-t-0 ${RULE}`}>
          {leading.map((s) => (
            // One or three sports leave the last without a neighbour, and it takes the row.
            <li key={s.key} className={`min-w-0 border-b px-5 py-3 odd:border-r last:odd:col-span-2 last:odd:border-r-0 md:content-center md:px-7 md:py-5 ${RULE}`}>
              <Figure sport={s} ui={ui} locale={locale} large />
            </li>
          ))}
        </ul>
      )}
      {others.length > 0 && (
        <details data-testid="player-profile-more" className={`group border-t md:col-span-2 ${RULE}`}>
          <summary
            className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-3 px-5 text-sm font-medium text-[color:var(--mk-lime)] focus-visible:outline-2 focus-visible:-outline-offset-4 focus-visible:outline-[color:var(--mk-lime)] md:px-8 [&::-webkit-details-marker]:hidden"
          >
            <span className="group-open:hidden">{plural(ui, "playerProfile.moreSports", others.length, locale)}</span>
            <span className="hidden group-open:inline">{t(ui, "playerProfile.fewerSports")}</span>
            <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="shrink-0 group-open:rotate-180 motion-safe:transition-transform">
              <path d="m6 9 6 6 6-6" />
            </svg>
          </summary>
          <ul className={`-mb-px grid border-t md:grid-cols-2 ${RULE}`}>
            {others.map((s) => (
              <li key={s.key} className={`min-w-0 border-b px-5 py-2.5 md:px-8 ${RULE}`}>
                <Figure sport={s} ui={ui} locale={locale} />
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}

function Figure({ sport, ui, locale, large = false }: { sport: ProfileSport; ui: Dict; locale: Locale; large?: boolean }) {
  const { value, caption } = headlineWords(sport.headline, ui, locale);
  const name = <span className="block text-sm font-semibold [overflow-wrap:anywhere]">{sport.label}</span>;
  const says = <span className={`block text-xs ${QUIET}`}>{caption}</span>;
  if (large) {
    return (
      <p className="@container">
        {name}
        <span
          style={fit(value.length)}
          className="app-display block whitespace-nowrap text-[length:clamp(0.875rem,calc(100cqi/var(--pp-run)/0.53),2.875rem)] font-bold leading-[1.15] tabular-nums"
        >
          {value}
        </span>
        {says}
      </p>
    );
  }
  return (
    <p className="flex items-center justify-between gap-3">
      <span className="min-w-0">{name}{says}</span>
      <span className="app-display shrink-0 text-2xl font-bold tabular-nums">{value}</span>
    </p>
  );
}

const CHIP = { won: "bg-emerald-50 text-emerald-800", lost: "bg-slate-100 text-slate-600", drawn: "bg-amber-50 text-amber-900" } as const;

function ResultRow({ result: r, sport, ui, pub, locale }: { result: ProfileResult; sport: string | null; ui: Dict; pub: Dict; locale: Locale }) {
  const { side } = r;
  const beside =
    side.kind === "pair" ? t(ui, "playerProfile.with", { name: side.partner ?? t(ui, "playerProfile.partner") })
    : side.kind === "team" ? t(ui, "playerProfile.for", { name: side.name })
    : null;
  const played = r.played_at === null ? null : fmtPublicDate(locale, r.tz, r.played_at, { day: "numeric", month: "short", year: "numeric" });
  return (
    <li className="flex min-h-14 items-center gap-3 px-3.5 py-2.5">
      {r.result !== null ? (
        <span role="img" aria-label={t(pub, `player.result.${r.result}`)} title={t(pub, `player.result.${r.result}`)}
          className={`grid h-7 w-7 shrink-0 place-items-center rounded-lg text-sm font-bold ${CHIP[r.result]}`}>
          {t(pub, `table.abbr.${r.result}`)}
        </span>
      ) : (
        <span aria-hidden className="h-7 w-7 shrink-0" />
      )}
      <div className="min-w-0 flex-1 [overflow-wrap:anywhere]">
        <p className="text-sm font-medium">{t(ui, "playerProfile.vs", { name: r.opponent ?? t(ui, "playerProfile.opponent") })}</p>
        {beside !== null && <p className="text-xs text-slate-600">{beside}</p>}
        <p className="text-xs text-slate-500">{[sport, r.competition].filter(Boolean).join(", ")}</p>
      </div>
      <div className="max-w-[45%] shrink-0 text-right">
        <p className="[overflow-wrap:anywhere]">
          {r.score !== null && <span className="app-display text-xl font-bold leading-tight tabular-nums">{r.score}</span>}{" "}
          {r.tag !== null && <abbr title={r.tag.full} className="text-xs text-slate-500 no-underline">{r.tag.word}</abbr>}
        </p>
        {played !== null && <p className="text-xs text-slate-500">{played}</p>}
      </div>
    </li>
  );
}

/** The one way into Seazn from here. */
function Foot({ ui }: { ui: Dict }) {
  const [before, after] = t(ui, "playerProfile.foot").split("{brand}");
  return (
    <p className={`text-center text-sm ${QUIET}`}>
      {before}
      <Link href="/" prefetch={false} className="inline-flex min-h-11 items-center font-semibold text-cream underline-offset-4 hover:underline">
        Seazn Sports
      </Link>
      {after}
    </p>
  );
}

/** Where the page's chat image is: in the language the page was read in, which is the language of its title beside it. */
export function profileImageHref(slug: string, locale: Locale): string {
  return `${routes.playerProfile(slug)}/card.png?lang=${locale}`;
}
