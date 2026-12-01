// components/sponsors/showings-panel.tsx - sponsor airtime, web plan T7: the organiser's Showings panel, inside the Sponsors
// hub's Overview tab (owner pick R69 A: a "Showings" link on each Overview row opens it at `?tab=overview&showings=<row key>`,
// for the period on screen; the island lays out Back and the period picker above it). A SERVER component: the page reads
// `sponsorShowings` and hands the read in; this file only draws it.
//
// It reuses the sponsor report's showing card (`SponsorShowingsList`, components/sponsors/report-view.tsx): the same cards,
// verdict lines and "latest N of M" line, so the organiser sees exactly what the sponsor's report shows. Its words are the
// ORGANISER's (the T7 mock's build notes): its own empty line and picture alt text, never the report's "your card".
//
// OWNER RULING R66 (privacy pick (b)): a DELETED sponsor's showings are label and time only - the server signs no frame of it,
// and this panel draws no picture and no picture box (`pictures="withheld"`), with one line saying why so the organiser does not
// read it as a fault. A key that names nothing of the org's is one quiet line, never the list.
//
// OWNER RULING R71 (2026-12-02): proof pictures go only to members who can MANAGE sponsors. The loader decides (`pictures` on
// the read: it signs nothing for anyone else), and this panel draws the loader's word - a reader who cannot manage sponsors
// sees every showing's label, time and verdict, with a neutral box where the picture would be.
//
// Layout (house console theme; the T7 mock is layout only): the sponsor's tile and name (truncating, the full name in a title,
// `min-w-0` on its chain) beside its two figures - the Overview row's own. The name's block asks for 15rem before it shrinks
// (`flex-[1_1_15rem]`), so on a phone the figures WRAP under it instead of squeezing the name to one letter (a `flex-1` block
// with `min-w-0` shrinks to nothing and never wraps); then the cards.
import type { Dict, Locale } from "@/lib/i18n-constants";
import { t } from "@/lib/i18n-runtime";
import { fmtNumber } from "@/lib/format";
import { fmtOnScreen, type SponsorShowings } from "@/lib/sponsor-report";
import { SponsorShowingsList, sponsorInitials } from "@/components/sponsors/report-view";

export function SponsorShowingsPanel({ data, ui, locale }: { data: SponsorShowings | null; ui: Dict; locale: Locale }) {
  if (data === null) {
    return (
      <p
        data-testid="sponsor-showings-not-found"
        className="max-w-prose rounded-xl border border-dashed border-purple-200 p-4 text-sm text-slate-600 sm:p-5"
      >
        {t(ui, "sponsors.showings.notFound")}
      </p>
    );
  }
  const headingId = "sponsor-showings-name";
  return (
    <section data-testid="sponsor-showings" aria-labelledby={headingId} className="grid min-w-0 gap-4">
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-6 gap-y-3">
        <div className="flex min-w-0 flex-[1_1_15rem] items-center gap-3">
          <span
            aria-hidden="true"
            className="grid size-10 shrink-0 place-items-center rounded-lg border border-purple-100 bg-purple-50 text-sm font-bold text-purple-700"
          >
            {sponsorInitials(data.name)}
          </span>
          <div className="flex min-w-0 items-center gap-2">
            <h3 id={headingId} className="min-w-0 truncate text-base font-semibold text-slate-800" title={data.name}>
              {data.name}
            </h3>
            {data.deleted && (
              <span className="shrink-0 rounded-full bg-slate-100 px-2 py-0.5 text-xs text-slate-500">{t(ui, "sponsors.overview.deleted")}</span>
            )}
          </div>
        </div>
        <dl className="flex shrink-0 gap-6 text-sm">
          <div className="grid gap-0.5">
            <dt className="text-xs text-slate-500">{t(ui, "sponsors.overview.col.timesShown")}</dt>
            <dd data-testid="sponsor-showings-times" className="font-semibold tabular-nums text-slate-800">{fmtNumber(locale, data.timesShown)}</dd>
          </div>
          <div className="grid gap-0.5">
            <dt className="text-xs text-slate-500">{t(ui, "sponsors.overview.col.onScreen")}</dt>
            <dd data-testid="sponsor-showings-onscreen" className="font-semibold tabular-nums text-purple-700">{fmtOnScreen(locale, data.onScreenMs)}</dd>
          </div>
        </dl>
      </div>
      {data.deleted && (
        <p data-testid="sponsor-showings-withheld" className="max-w-prose text-xs text-slate-500">
          {t(ui, "sponsors.showings.deletedNote")}
        </p>
      )}
      <div className="min-w-0 border-t border-slate-100 pt-4">
        <SponsorShowingsList
          heading={<h4 className="text-sm font-semibold text-slate-700">{t(ui, "sponsorReport.showings.title")}</h4>}
          showings={data.showings}
          showingsTotal={data.showingsTotal}
          emptyText={t(ui, "sponsors.showings.empty")}
          frameAlt={(match, kind) =>
            t(ui, kind === "broadcast" ? "sponsors.showings.frameAlt" : "sponsors.showings.frameAltScore", { sponsor: data.name, match })
          }
          pictures={data.pictures}
          ui={ui}
          locale={locale}
        />
      </div>
    </section>
  );
}
