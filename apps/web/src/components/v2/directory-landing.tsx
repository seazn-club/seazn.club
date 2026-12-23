// The Directory's landing page: one search over everything in it, how much of each thing there is, and what waits for somebody. Drawn on
// the server; only the search box runs in the browser.
import type { ReactNode } from "react";
import { ChevronRight } from "lucide-react";
import Link from "@/components/ui/console-link";
import { DirectorySearch } from "@/components/v2/directory-search";
import { clubsHref } from "@/lib/clubs-list";
import { WAITING } from "@/lib/directory-attention";
import { plural, t } from "@/lib/i18n";
import type { Dict, Locale } from "@/lib/i18n-constants";
import { officialsHref } from "@/lib/officials-list";
import { listQueryString, type ListSearch } from "@/lib/paged-list";
import { playersHref } from "@/lib/players-list";
import { DIRECTORY_SECTIONS, routes } from "@/lib/routes";
import type { DirectoryAttention, DirectoryCounts, DirectoryMatches } from "@/server/usecases/directory-summary";

/** What is searched, one entry for each list a search can end in: what it is called, how many of it in words, the list of the words
 *  searched for, and the page of one thing in it. */
const LISTS: Record<
  DirectoryMatches["section"],
  { title: string; count: string; list: (org: string, q: string) => string; page: (org: string, id: string) => string }
> = {
  players: { title: "directory.tab.players", count: "persons.count", list: (org, q) => playersHref(org, { q }), page: routes.directoryPlayer },
  clubs: { title: "clubs.list.show.clubs", count: "clubs.list.count.clubs", list: (org, q) => clubsHref(org, { q }), page: (org, id) => routes.directoryClub(org, id) },
  teams: { title: "clubs.list.show.teams", count: "clubs.list.count.teams", list: (org, q) => clubsHref(org, { q, show: "teams" }), page: (org, id) => routes.directoryTeam(org, id) },
  officials: { title: "directory.tab.officials", count: "officials.list.count", list: (org, q) => officialsHref(org, { q }), page: (org, id) => routes.directoryOfficial(org, id) },
  venues: {
    title: "directory.tab.venues",
    count: "directory.home.venues",
    list: (org, q) => routes.orgDirectory(org, "venues") + listQueryString({ q }, {}),
    page: (org, id) => routes.directoryVenue(org, id),
  },
};

interface Shared {
  ui: Dict;
  locale: Locale;
  orgSlug: string;
}

/** `found` is null when nothing is searched for, and `counts` when something is. `children`: what waits for somebody. */
export function DirectoryLanding({
  query,
  found,
  counts,
  children,
  ...shared
}: Shared & { query: ListSearch; found: DirectoryMatches[] | null; counts: DirectoryCounts | null; children: ReactNode }) {
  const { ui, locale, orgSlug } = shared;
  const total = (found ?? []).reduce((n, group) => n + group.total, 0);
  return (
    <div className="flex flex-col gap-6">
      <div className="space-y-2">
        <DirectorySearch orgSlug={orgSlug} query={query} />
        {/* Always there, so that a screen reader hears it change. */}
        <p role="status" data-testid="directory-found" className="text-sm text-slate-600 [overflow-wrap:anywhere]">
          {found &&
            (total > 0
              ? plural(ui, "directory.home.found", total, locale, { count: total.toLocaleString(locale), q: query.q })
              : t(ui, "directory.home.none", { q: query.q }))}
        </p>
        {found && total === 0 && (
          <Link href={routes.orgDirectory(orgSlug)} scroll={false} className="btn btn-ghost min-h-11">
            {t(ui, "persons.clearSearch")}
          </Link>
        )}
      </div>
      {found && total > 0 && (
        <div className="grid items-start gap-4 lg:grid-cols-2">
          {found.filter((group) => group.total > 0).map((group) => (
            <Group key={group.section} group={group} q={query.q} {...shared} />
          ))}
        </div>
      )}
      {counts && <Counts counts={counts} {...shared} />}
      {children}
    </div>
  );
}

function Group({ group: { section, items, total }, q, ui, locale, orgSlug }: Shared & { group: DirectoryMatches; q: string }) {
  const { title, count, list, page } = LISTS[section];
  const inWords = plural(ui, count, total, locale, { count: total.toLocaleString(locale) });
  return (
    <section data-testid={`directory-group-${section}`} aria-labelledby={`directory-group-${section}`} className="card">
      <h2 id={`directory-group-${section}`} className="border-b border-slate-100 font-semibold text-slate-900">
        <Link href={list(orgSlug, q)} className="flex min-h-11 items-center gap-2 px-4 hover:text-purple-700">
          {t(ui, title)} <span className="text-sm font-normal tabular-nums text-slate-600">{total.toLocaleString(locale)}</span>
        </Link>
      </h2>
      <ul className="divide-y divide-slate-100">
        {items.map(({ id, name }) => (
          <li key={id} className="last:rounded-b-2xl hover:bg-purple-50">
            <Link href={page(orgSlug, id)} className="flex min-h-11 items-center px-4 py-2 text-sm font-medium text-slate-900 [overflow-wrap:anywhere]">
              {name}
            </Link>
          </li>
        ))}
      </ul>
      {total > items.length && (
        <Link
          href={list(orgSlug, q)}
          className="flex min-h-11 items-center border-t border-slate-100 px-4 text-sm font-medium text-purple-700 underline underline-offset-2 hover:text-purple-900"
        >
          {t(ui, "directory.home.all", { what: inWords })}
        </Link>
      )}
    </section>
  );
}

/** The four sections: rows of one card on a phone, tiles from `md`. */
function Counts({ counts, ui, locale, orgSlug }: Shared & { counts: DirectoryCounts }) {
  return (
    <ul
      data-testid="directory-counts"
      className="max-md:order-last max-md:divide-y max-md:divide-slate-100 max-md:rounded-2xl max-md:border max-md:border-purple-100 max-md:bg-white max-md:shadow-sm md:grid md:grid-cols-2 md:gap-3 lg:grid-cols-4"
    >
      {DIRECTORY_SECTIONS.map((section) => (
        <li
          key={section}
          className="hover:bg-purple-50 max-md:first:rounded-t-2xl max-md:last:rounded-b-2xl md:rounded-2xl md:border md:border-purple-100 md:bg-white md:shadow-sm md:hover:border-purple-200 md:hover:bg-purple-50"
        >
          <Link
            href={routes.orgDirectory(orgSlug, section)}
            className="flex min-h-14 items-center gap-3 px-4 py-2 md:h-full md:flex-col md:items-start md:gap-1 md:rounded-2xl md:p-4"
          >
            <span className="min-w-0 flex-1 font-medium text-slate-900 md:flex-none md:text-sm md:text-slate-700">{t(ui, `directory.tab.${section}`)}</span>
            <span className="flex flex-wrap items-baseline gap-x-3 max-md:justify-end">
              {section === "clubs" ? (
                <>
                  <Counted phrase="clubs.list.count.clubs" n={counts.clubs} ui={ui} locale={locale} />{" "}
                  <Counted phrase="clubs.list.count.teams" n={counts.teams} ui={ui} locale={locale} />
                </>
              ) : (
                <span className={FIGURE}>{counts[section].toLocaleString(locale)}</span>
              )}
            </span>
            <ChevronRight aria-hidden="true" className="h-4 w-4 shrink-0 text-slate-400 md:hidden" />
          </Link>
        </li>
      ))}
    </ul>
  );
}

const FIGURE = "font-semibold tabular-nums text-slate-900 md:text-3xl";

/** "38 clubs" with the number drawn larger than the word, wherever the language puts it. */
function Counted({ phrase, n, ui, locale }: { phrase: string; n: number; ui: Dict; locale: Locale }) {
  const [before, after] = plural(ui, phrase, n, locale, { count: "\0" }).split("\0");
  return (
    <span className="text-sm text-slate-600">
      {before}
      <span className={FIGURE}>{n.toLocaleString(locale)}</span>
      {after}
    </span>
  );
}

/** What each kind of thing that waits says, and what its link says. Setting hours is an editor's to do; the other two lead to a page that
 *  everybody may read. */
const LINES: Record<keyof DirectoryAttention, { title: string; why: string; action: string; editorOnly?: true }> = {
  duplicates: { title: "persons.dupes.notice", why: "directory.home.duplicates.why", action: "persons.dupes.review" },
  courtsWithoutHours: { title: "directory.home.courts", why: "directory.home.courts.why", action: "directory.home.courts.open", editorOnly: true },
  invitesPending: { title: "directory.home.invites", why: "directory.home.invites.why", action: "directory.home.invites.open" },
};

/** One line for each kind of thing that waits, and nothing at all when none does. */
export function DirectoryWaiting({ waiting, canEdit, ui, locale, orgSlug }: Shared & { waiting: DirectoryAttention; canEdit: boolean }) {
  const kinds = (Object.keys(LINES) as (keyof DirectoryAttention)[]).filter((kind) => waiting[kind] > 0);
  if (kinds.length === 0) return null;
  return (
    <section data-testid="directory-attention" aria-labelledby="directory-attention" className="rounded-2xl border border-amber-200 bg-amber-50 text-sm text-amber-900">
      <h2 id="directory-attention" className="px-4 pb-1 pt-3 text-base font-semibold">{t(ui, "directory.home.attention")}</h2>
      <ul className="divide-y divide-amber-200">
        {kinds.map((kind) => {
          const { title, why, action, editorOnly } = LINES[kind];
          return (
            // On a phone the link has a line of its own: beside a long one, as in Dutch, the words have no room.
            <li key={kind} className="flex items-center justify-between gap-3 px-4 py-3 max-sm:flex-col max-sm:items-start">
              <div className="min-w-0">
                <p className="font-semibold">{plural(ui, title, waiting[kind], locale, { count: waiting[kind].toLocaleString(locale) })}</p>{" "}
                <p>{t(ui, why)}</p>
              </div>
              {(canEdit || !editorOnly) && (
                <Link href={WAITING[kind].href(orgSlug)} className="btn btn-ghost min-h-11 shrink-0">
                  {t(ui, action)}
                </Link>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
