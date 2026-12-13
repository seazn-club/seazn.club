export const dynamic = "force-dynamic";
// Screens (hall TV court screens, plan Task 9; spec docs/superpowers/specs/2026-12-06-hall-tv-court-screens-and-slideshow-design.md §5.3):
// the organiser's panel of TV links for one competition, a screen per court, one wall and one slideshow (Task 7: the competition's
// channel, with a tick for each division it shows). A page of its own, not a tab: the competition
// page has no tabs, and its Open menu and the phone's tools fold take links only, so "Screens" is a link in both (competition `page.tsx`).
//
// Who: an owner or admin (`canEdit`), the people the link routes admit (`requireManager`). A viewer gets the 404 every console page
// gives a stranger: a screen's code is its address, so the page must not paint one for a reader who may not hold it. The read is
// the usecase's own (`listTvScreens`), in the organisation's tenant; the panel then keeps its own copy and writes the server's answers.
import { notFound } from "next/navigation";
import Link from "@/components/ui/console-link";
import { ShowOnTvPanel } from "@/components/tv/organiser/show-on-tv-panel";
import { getDictionary, t } from "@/lib/i18n";
import { resolveLocale } from "@/lib/resolve-locale";
import { routes } from "@/lib/routes";
import { requireCompetitionPage } from "@/server/page-auth";
import { PUBLICLY_READABLE_VISIBILITIES } from "@/lib/competition-listing";
import { getCompetition } from "@/server/usecases/competitions";
import { listTvScreens } from "@/server/tv/screens";
import { tvScreensWire } from "@/server/tv/screens-wire";

export default async function ScreensPage({ params }: { params: Promise<{ orgSlug: string; compSlug: string }> }) {
  const { orgSlug, compSlug } = await params;
  const page = await requireCompetitionPage(orgSlug, compSlug, { tail: "/screens" });
  if (!page.canEdit) notFound();
  const locale = await resolveLocale();
  const [dict, screens, competition] = await Promise.all([
    getDictionary(locale, "ui"),
    listTvScreens(page.auth, page.competition.id),
    getCompetition(page.auth, page.competition.id),
  ]);
  // The slideshow card warns that its link shows a PRIVATE competition anyway. `unlisted` is read by anyone with the address (it withholds
  // discoverability and nothing else: `usecases/entitlement-freeze.ts`), so only a competition outside that set is private here.
  const isPrivate = !(PUBLICLY_READABLE_VISIBILITIES as readonly string[]).includes(competition.visibility);
  const slug = page.competition.slug;
  return (
    <main className="mx-auto max-w-4xl px-4 py-6 md:py-8">
      <p className="mb-2">
        <Link href={routes.competition(orgSlug, slug)} className="text-sm font-medium text-purple-700 hover:underline">
          ← {t(dict, "matchDay.backToCompetition", { competition: page.competition.name })}
        </Link>
      </p>
      <h1 className="page-title mb-4">{t(dict, "tvScreens.title")}</h1>
      <ShowOnTvPanel
        competitionId={page.competition.id}
        initial={tvScreensWire(screens)}
        scheduleHref={routes.competitionSchedule(orgSlug, slug)}
        competitionPrivate={isPrivate}
      />
    </main>
  );
}
