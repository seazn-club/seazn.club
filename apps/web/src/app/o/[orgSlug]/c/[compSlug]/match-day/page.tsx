export const dynamic = "force-dynamic";
// Match Day (spec docs/superpowers/specs/2026-10-31-match-day-design.md §6, task A3): the organiser's surface for running a
// competition's day court by court. The view is read here for the first paint and polled by the shell after that.
//
// Who (owner ruling Q1b, task B4 — supersedes §10's "edit permission only"): any member of the organisation who may view the
// competition opens it. An organiser with edit rights runs the day; anyone else (a viewer) gets the same page READ-ONLY — no
// Call, no Undo, no scorer QR (showing it mints a link), no Needs-you list (the competition page does not show them one either).
// The write doors refuse a viewer on their own (`requireResourceAuth(…, "write")`; read-only-staff.test.ts); hiding them here
// is the page being honest, never the guard. A non-member gets the 404 `requireOrgPage` gives every console page.
//
// A BILLING-frozen competition (over the organisation's `competitions.max_active`; task F1) offers no Call and no Undo call: the
// server refuses both with a 402. The fact is the one the competition page reads (`getCompetition(…).frozen`).
//
// `?court=<id>` opens that court (B4: Needs you's "Find a court" names the free court whose candidates it means).
// `?board=<fixture id>` and `?round=<stage id>:<round no>` open an online chess board or round the same way (Match Day online, the
// Arbiter page's replacement): a value that names a listed row opens it, any other value is ignored.
// `?venue=<id>,<id>` (or `all`) is the venue filter's choice (E2 item 5); absent, the venues with a match today.
import { requireCompetitionPage } from "@/server/page-auth";
import { routes, searchOf } from "@/lib/routes";
import { getMatchDay } from "@/server/usecases/match-day";
import { getCompetition, listFrozenCompetitions } from "@/server/usecases/competitions";
import { orgPlanKey } from "@/lib/entitlements";
import { viewerPlanFrom } from "@/lib/viewer-plan";
import { preferredCurrency } from "@/lib/currency-server";
import { streamPackSalePercent } from "@/lib/stream-pack-sale";
import { listDivisions } from "@/server/usecases/divisions";
import { resolveLocale } from "@/lib/resolve-locale";
import { getDictionary } from "@/lib/i18n";
import { pickDictPrefixes } from "@/lib/i18n-subset";
import { TIEBREAK_WON_KEY } from "@/lib/extra-games";
import { MatchDayShell } from "@/components/v2/match-day/match-day-shell";
import type { DivisionStartIn } from "@/components/v2/fixture-console";
import { divisionStartOffer } from "@/server/division-start-offer";
import { streamCostsFor } from "@/server/stream-costs";
import { matchDayForReader } from "@/lib/match-day/view";
import { matchDayScoreDict } from "@/lib/match-day/score-dict";
import { frozenNamesFor, NO_FROZEN_NAMES } from "@/lib/match-day/frozen-names";
import { StartCompetitionBanner } from "@/components/v2/start-competition";
import { unstartedDivisionsOffered } from "@/lib/start-competition";

export default async function MatchDayPage({
  params,
  searchParams,
}: {
  params: Promise<{ orgSlug: string; compSlug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { orgSlug, compSlug } = await params;
  const query = await searchParams;
  const court = query.court;
  const board = query.board;
  const round = query.round;
  const venue = query.venue;
  const page = await requireCompetitionPage(orgSlug, compSlug, { tail: "/match-day", search: searchOf(query) });
  const id = page.competition.id;
  const locale = await resolveLocale();
  const [ui, pub, view, divisions, planKey, competition] = await Promise.all([
    getDictionary(locale, "ui"),
    getDictionary(locale, "public"),
    getMatchDay(page.auth, id, new Date(), { locale }),
    listDivisions(page.auth, id),
    orgPlanKey(page.auth.orgId),
    getCompetition(page.auth, id),
  ]);
  // Task G5: a viewer's first paint carries no Needs-you rows. The shell draws none for a view-only reader, but the `initial` prop
  // is serialised into the response, so the rows would still reach a browser that never shows them. The competition page strips
  // them the same way (`desk && canEdit ? needsYouItems(…) : []`). The poll that follows strips with the same helper (PB2 item 3).
  const initial = matchDayForReader(view, page.canEdit);
  // PB3 item 7: the banner names the org's frozen competitions. It is the organiser's banner (`frozen && !readOnly`), so only an
  // organiser on a frozen competition pays the read; everyone else costs nothing. The names are an addition to the banner: a read
  // that fails leaves the banner as it was rather than failing the page.
  // Online Chess credits: the currency the pay-and-open receipt's credits chooser charges in. Only an organiser can open a round, so only an
  // organiser pays the read; a viewer's page carries none (the receipt is never drawn for them).
  // Discount switch Task 3b: the sale on the Seazn credit packs rides with it, for the same chooser's tiles (a cached setting read that fails soft).
  const [currency, discountPercent] = page.canEdit
    ? await Promise.all([preferredCurrency(page.auth.orgId), streamPackSalePercent()])
    : [undefined, undefined];
  // PR 4 D3 (m9): what a stream costs here, for the court sheet's radios - read once, for the organiser who can link a court, never for a viewer.
  // A read that fails leaves the radios without a cost line (never a broken page), as the frozen-names read below does.
  const streamCosts = page.canEdit ? await streamCostsFor(page.auth.orgId, id).catch(() => undefined) : undefined;
  // Owner rulings 2026-12-22: a called court's Start match in a division nobody has started, with none of its matches under way,
  // asks the division's own Start confirmation first, over Match Day - read here as the match page reads it (`divisionStartOffer`),
  // only for an organiser who can start a division, and only a division whose status says unstarted pays the read.
  const settingsHref = routes.competitionSettings(orgSlug, page.competition.slug);
  const divisionStarts: Record<string, DivisionStartIn> =
    page.canEdit && competition.frozen !== true
      ? Object.fromEntries(
          (
            await Promise.all(
              divisions.map((division) =>
                divisionStartOffer(page.auth, { division, competition, canStartDivision: true, settingsHref }),
              ),
            )
          ).flatMap((offer) => (offer === undefined ? [] : [[offer.divisionId, offer] as const])),
        )
      : {};
  const frozenNames =
    competition.frozen === true && page.canEdit
      ? frozenNamesFor(await listFrozenCompetitions(page.auth).catch(() => []), id)
      : NO_FROZEN_NAMES;
  // Start competition (owner-approved 2026-12-22): a slim banner above the day while any division has not started, for the
  // organiser who may start them (`unstartedDivisionsOffered`), off the divisions read above. Match Day only (owner, 2026-12-22).
  // None on a billing-frozen competition, as `divisionStarts` above.
  const unstarted = unstartedDivisionsOffered({
    canEdit: page.canEdit,
    competitionStatus: competition.status,
    frozen: competition.frozen === true,
    divisionStatuses: divisions.map((d) => d.status),
  });
  return (
    <main className="mx-auto max-w-6xl px-4 py-6 md:py-8">
      {unstarted > 0 && (
        <StartCompetitionBanner className="mb-4" competitionId={id} orgSlug={orgSlug} compSlug={page.competition.slug} unstarted={unstarted} />
      )}
      <MatchDayShell
        competitionId={id}
        competitionName={page.competition.name}
        orgSlug={orgSlug}
        compSlug={page.competition.slug}
        orgId={page.auth.orgId}
        currency={currency}
        discountPercent={discountPercent}
        streamCosts={streamCosts}
        locale={locale}
        divisions={divisions.map((d) => ({ id: d.id, name: d.name }))}
        divisionStarts={divisionStarts}
        initial={initial}
        // Only the keys the island renders cross to the client, never the whole dictionary: its own, the Needs-you list's title
        // (`NeedsYou`, reused; its rows arrive translated), the scorer QR's heading (the console's own "Remote scoring") and the
        // preview's "Live on YouTube" (the fixture page's words for the same stream), and who won a drawn online knockout match.
        dict={pickDictPrefixes(ui, ["matchDay.", "desk.needsYou.title", "dlink.title", "stream.youtube.link.live", "stream.auto.refus", ...Object.values(TIEBREAK_WON_KEY)])}
        // The public dictionary's slice the score and the preview read: the score's words, and the Seazn island's labels (`matchDayScoreDict`).
        scoreDict={matchDayScoreDict(pub)}
        viewerPlan={viewerPlanFrom(planKey)}
        readOnly={!page.canEdit}
        frozen={competition.frozen === true}
        frozenNames={frozenNames}
        focusCourtId={typeof court === "string" ? court : null}
        focusBoardId={typeof board === "string" ? board : null}
        focusRoundKey={typeof round === "string" ? round : null}
        venueParam={venue ?? null}
      />
    </main>
  );
}
