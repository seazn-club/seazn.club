export const dynamic = "force-dynamic";
// Competition-wide multi-division schedule board (doc 12 §2 / doc 06 §4.3):
// every division's fixtures on one grid, division-coloured cards. Pro only
// (doc 12 §5 — scheduling.multi_division).
import Link from "@/components/ui/console-link";
import { requireCompetitionPage } from "@/server/page-auth";
import { resolveVenueTz } from "@/lib/tz";
import { routes } from "@/lib/routes";
import { getCompetition } from "@/server/usecases/competitions";
import { listDivisions } from "@/server/usecases/divisions";
import { listStages } from "@/server/usecases/stages";
import { listDivisionFixturesForBoard } from "@/server/usecases/fixtures";
import { listEntrants } from "@/server/usecases/entrants";
import { getScheduleSettings } from "@/server/usecases/schedule";
// P9 review wave 3, finding #4: the joint board never fetched venues at all,
// so ScheduleBoard's courtNamesById was empty EVERYWHERE on this page (column
// headers, the swap button, MovePanel's court select, the settings card's
// picker). Same call the division board makes — see its own comment.
import { listVenues } from "@/server/usecases/venues";
import { omit } from "@/lib/omit";
import { hasFeature, orgPlanKey } from "@/lib/entitlements";
import { deskChrome } from "@/lib/competition-desk-chrome";
import { viewerPlanFrom } from "@/lib/viewer-plan";
import { preferredCurrency } from "@/lib/currency-server";
import { withTenant } from "@/lib/db";
import { ScheduleBoard } from "@/components/v2/schedule-board";
import { RungConfigProvider } from "@/components/v2/board/rung-config-provider";
import { resolveRungConfig } from "@/lib/ai-rung";
import { feedLabels, type FeedRow } from "@/lib/schedule-board";
import { UpgradeGate } from "@/components/upgrade-gate";
import { listSheetCourts, listSheetDays } from "@/server/usecases/scorer-sheets";
import { defaultSheetDay, localDateOf } from "@/lib/scorer-sheets";
import { resolveLocale } from "@/lib/resolve-locale";
import { getDictionary, t } from "@/lib/i18n";
import { OrgTimeZoneNote } from "@/components/org-time-zone-note";
import { timeZoneNoteFor } from "@/server/usecases/org-time-zone-note";

export default async function CompetitionSchedulePage({
  params,
}: {
  params: Promise<{ orgSlug: string; compSlug: string }>;
}) {
  const { orgSlug, compSlug } = await params;
  const page = await requireCompetitionPage(orgSlug, compSlug, { tail: "/schedule" });
  const { auth, canEdit } = page;
  // The ONE zone (#448): the organisation's, else UTC. Every day, time and typed date/time on this board is read in it - a division
  // has no zone of its own, so the divisions of one competition never disagree about what a time means on the shared grid.
  const orgTz = resolveVenueTz(page.org.timezone);
  // The same note as the organisation's landing page and the division's Schedule tab, while no time zone is set: every time on this
  // board is read in UTC until then. Same loader, same permission (an editor of the organisation).
  const zoneNote = await timeZoneNoteFor(auth, page.org, canEdit);
  const id = page.competition.id;
  const [competition, planKey] = await Promise.all([
    getCompetition(auth, id),
    orgPlanKey(auth.orgId),
  ]);
  const viewerPlan = viewerPlanFrom(planKey);
  const locale = await resolveLocale();
  const dict = await getDictionary(locale, "ui");

  // Competition-scoped since V353 (#382): `scheduling.multi_division` is now
  // lifted by an Event Pass, and a pass covers ONE competition. Asking org-wide
  // would deny the competition-wide board to the very organiser who paid to
  // unlock this competition — the fault `pass-scoping-guard` exists to catch.
  const multiAllowed = await hasFeature(auth.orgId, "scheduling.multi_division", id);
  if (!multiAllowed) {
    return (
      <>
        <main className="mx-auto max-w-3xl px-4 py-8">
          <h1 className="page-title mb-4">
            {t(dict, "comp.schedule.title", { name: competition.name })}
          </h1>
          <UpgradeGate feature="scheduling.multi_division" viewerPlan={viewerPlan} />
        </main>
      </>
    );
  }

  const divisions = await listDivisions(auth, id);
  // No divisions → nothing to schedule. Bail before the settings lookup, which
  // would otherwise be fed the competition id and 404 ("division not found").
  if (divisions.length === 0) {
    return (
      <>
        <main className="mx-auto max-w-3xl px-4 py-8">
          <h1 className="page-title mt-1 mb-4">
            {t(dict, "comp.schedule.title", { name: competition.name })}
          </h1>
          <div className="card p-6 text-sm text-slate-500">
            {t(dict, "comp.schedule.empty")}{" "}
            {/* The one rule the competition header and /d/new read: a completed or archived competition takes no division (409). */}
            {deskChrome({ phaseKind: null, status: competition.status, canEdit, frozen: competition.frozen ?? false }).addDivision !== "none" && (
              <Link
                href={routes.divisionNew(orgSlug, compSlug)}
                className="font-medium text-purple-600 hover:text-purple-700"
              >
                {t(dict, "card.empty.divisions.cta")}
              </Link>
            )}
          </div>
        </main>
      </>
    );
  }

  const [boardEditable, constraints, aiAllowed, currency, venues] = await Promise.all([
    hasFeature(auth.orgId, "scheduling.board"),
    hasFeature(auth.orgId, "scheduling.constraints"),
    hasFeature(auth.orgId, "scheduling.ai"),
    preferredCurrency(auth.orgId),
    // P9 review wave 3, finding #4 — archived INCLUDED deliberately, matching
    // the division board: a fixture placed before its court was archived
    // must still render that court's NAME, not fall back to a bare uuid.
    listVenues(auth, { includeArchived: true }),
  ]);
  // Same RSC-payload trim the division board applies (board-v3.spec.ts:287) —
  // the board never reads a court's weekly hours/dated exceptions, and a
  // joint board can span more divisions than a single-division one.
  const boardVenues = venues.map((v) => ({
    ...v,
    courts: v.courts.map((court) => omit(court, "hours", "exceptions")),
  }));
  const perDivision = await Promise.all(
    divisions.map(async (d) => ({
      division: d,
      stages: await listStages(auth, d.id),
      // F1 follow-up (payload budget "gap 15"): the board's own projection —
      // ext_key (page-playoff rows only), is_final, lane, third_place and
      // conditional each only where set — they drive the bracket round codes
      // (see the function's comment).
      fixtures: await listDivisionFixturesForBoard(auth, d.id),
      entrants: await listEntrants(auth, d.id),
    })),
  );
  // `stage_id` lets feedLabels() mark a CROSS-stage edge with its source
  // stage, so the board's round codes resolve a feeder in the right stage.
  const feedRows = await withTenant(auth.orgId, (tx) =>
    tx<FeedRow[]>`
      select f.id, f.stage_id, f.round_no, f.seq_in_round, f.winner_to_fixture, f.winner_to_slot,
             f.loser_to_fixture, f.loser_to_slot
      from fixtures f join divisions d on d.id = f.division_id
      where d.competition_id = ${id}`,
  );

  // Grid config: first division's settings, courts unioned across divisions.
  //
  // The per-division pass is loaded ONCE and kept: the union feeds the grid's
  // columns, and the joint AI console (#350) needs each division's own courts,
  // timezone and `crossPersonClash` rule — courts because cross-division court
  // identity is a name match and nothing else, the zone because the board
  // renders in the reader's (ruling R8), and the clash rule because it decides
  // whether the joint apply REFUSES a person clash the plan only warned about.
  const perDivisionSettings = await Promise.all(
    divisions.map(async (d) => [d.id, await getScheduleSettings(auth, d.id)] as const),
  );
  const settings = await getScheduleSettings(auth, divisions[0]?.id ?? id);
  const allCourts = [...new Set(perDivisionSettings.flatMap(([, s]) => s.config.courts))];
  const divisionSettings = Object.fromEntries(
    perDivisionSettings.map(([divisionId, s]) => [
      divisionId,
      {
        courts: s.config.courts,
        tz: s.tz,
        crossPersonClash: s.config.constraints?.crossPersonClash,
        // Auto-schedule's confirmation says which start and match length THIS division will use; `settings` above is the
        // first division's.
        startAt: s.config.startAt ?? null,
        matchMinutes: s.config.matchMinutes,
        // A stage with a match length of its own: the board draws its cards at that length.
        stageMatchMinutes: s.config.stageMatchMinutes ?? null,
      },
    ]),
  );

  // `billingFrozen`, never `frozen`: this repo has THREE unrelated freezes and
  // two of them meet on this page. This one is the org's BILLING freeze
  // (`assertCompetitionNotFrozen`, competitions.ts:320) — an over-quota org is
  // read-only. It is NOT `divisions.schedule_locked`, the schedule freeze that
  // stops a board being edited, which is passed separately as `scheduleLocked`.
  // Gating a schedule control on this one silently never fires.
  const billingFrozen = competition.frozen ?? false;

  // Scorer sheets §4.4. Printing MINTS scoring links, so it is an editor's
  // action on a competition that is not billing-frozen (D8) — the day list is
  // not even read for anyone else. Free on every plan: no entitlement is asked.
  // "Today" is on the ORG clock, the clock the sheet's own day is on
  // (usecases/scorer-sheets.ts) — never this server's or the viewer's device.
  // The upgrade-gated branch above shows no board and gets no print control.
  const printable = canEdit && !billingFrozen;
  const [sheetDayList, sheetCourts] = printable
    ? await Promise.all([listSheetDays(auth, id), listSheetCourts(auth, id)])
    : [[] as string[], []];
  const defaultDay = defaultSheetDay(sheetDayList, localDateOf(new Date().toISOString(), orgTz));

  return (
    <>
      <main className="mx-auto max-w-7xl px-4 py-8">
        <h1 className="page-title mt-1 mb-4 min-w-0 max-w-full">
          {t(dict, "comp.schedule.title", { name: competition.name })}
        </h1>

        {zoneNote && <OrgTimeZoneNote orgId={zoneNote.orgId} example={zoneNote.example} />}

        {/* #385: the AI rung weights and token budgets, resolved HERE — this is
            a server component, and `resolveRungConfig` reads AI_RUNG_* through a
            computed `process.env` key that Next never substitutes into a client
            bundle. Without this the confirm card prices on the built-in
            defaults while the server charges on the overrides. */}
        <RungConfigProvider value={resolveRungConfig()}>
        <ScheduleBoard
          divisions={perDivision.map(({ division }) => ({
            id: division.id,
            name: division.name,
            slug: division.slug,
            status: division.status,
            seq: Number(division.seq),
            schedule_locked: division.schedule_locked,
          }))}
          stages={perDivision.flatMap(({ division, stages }) =>
            stages.map((s) => ({
              id: s.id,
              division_id: division.id,
              seq: s.seq,
              kind: s.kind,
              name: s.name,
              status: s.status,
            })),
          )}
          fixtures={perDivision.flatMap(({ fixtures }) => fixtures)}
          entrantNames={Object.fromEntries(
            perDivision.flatMap(({ entrants }) => entrants.map((e) => [e.id, e.display_name])),
          )}
          // What an AI run is PRICED on — the same filter the server applies
          // when it sizes the pack (usecases/schedule-ai/). Kept separate from
          // entrantNames, which must keep naming withdrawn entrants so their
          // existing fixtures still render a matchup.
          activeEntrantCounts={Object.fromEntries(
            perDivision.map(({ division, entrants }) => [
              division.id,
              entrants.filter((e) => e.status !== "withdrawn" && e.status !== "disqualified").length,
            ]),
          )}
          feedLabels={feedLabels(feedRows)}
          settings={{
            division_id: divisions[0]?.id ?? id,
            config: { ...settings.config, courts: allCourts.length > 0 ? allCourts : settings.config.courts },
            tz: settings.tz,
            orgTz,
          }}
          canEdit={canEdit && !billingFrozen && boardEditable}
          constraintsAllowed={constraints}
          canManage={canEdit && !billingFrozen}
          // P9 review wave 3, finding #4.
          venues={boardVenues}
          aiAllowed={aiAllowed}
          currency={currency}
          // What un-gates the JOINT AI console (#350). One prop, so the id
          // cannot arrive without the per-division settings the console prices
          // and warns from. This page is the only caller that passes it, and it
          // already sits behind `scheduling.multi_division` above — so the
          // entitlement gate is structural here, and re-checked server-side on
          // all three joint endpoints.
          competition={{ id, divisionSettings }}
          competitionStart={competition.starts_on}
          competitionEnd={competition.ends_on}
          competitionVisibility={competition.visibility}
          realtimeCompetitionId={id}
          // Same call the division board already made (../d/[divSlug]/schedule
          // /page.tsx:313, "moved off the board where they crowded the grid"):
          // the inline settings toggle is dropped here too. On this page it was
          // worse than crowding — `settings.division_id` above is always
          // `divisions[0]`, so on any competition with more than one division
          // the toggle silently opened the FIRST division's settings no matter
          // which stage or division the board was actually pointed at, with
          // nothing on the button saying so. Each division already has its own
          // Settings tab, reachable from Directory.
          showSettings={false}
          viewerPlan={viewerPlan}
          // The print button's data: it sits in the board's button row (Lock, Publish, QR sheets), the division page's way. Its
          // choices (day, division, court) live in the pop-up it opens, and the division choice is offered here.
          printSheets={
            printable
              ? {
                  action: `/api/v1/competitions/${id}/exports/scorer-sheets`,
                  days: sheetDayList,
                  defaultDay,
                  divisions: divisions.map((d) => ({ id: d.id, name: d.name })),
                  courts: sheetCourts,
                }
              : undefined
          }
        />
        </RungConfigProvider>
      </main>
    </>
  );
}
