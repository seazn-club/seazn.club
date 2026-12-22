// The header and tab strip of a division: ONE copy, drawn by both routes that show them (owner, 2026-12-15: the schedule is a tab of
// the division). The division page (`/d/<slug>?tab=`) and the division's schedule (`/d/<slug>/schedule`) call this with the same
// shape of props, so going from one tab to the next changes only what is under the strip: the title, the chips, Start, Open,
// Registration, the getting-started panel and the tabs stay where they are, at the same width.
//
// A plain function that returns elements, deliberately not a component: the division page's tests read the page's own element
// tree (the Open menu's items, Start's props, the tab dots) and a component element would hide them behind one node. Nothing here
// uses a hook; the interactive parts (`LaunchActions`, `DeskOpenMenu`, the strip's scroll) are the client islands inside it.
import type { ReactElement } from "react";
import Link from "@/components/ui/console-link";
import { UserPlus } from "lucide-react";
import { PlayModeTag } from "@/components/play-mode-tag";
import type { EntrantKind } from "@seazn/engine/sport";
import { StatusChip, divisionChipState } from "@/components/ui/status-chip";
import { ScrollActiveTabIntoView } from "@/components/ui/scroll-active-tab-into-view";
import { DeskOpenMenu, type DeskOpenItem } from "@/components/v2/desk/desk-open-menu";
import { GettingStartedPanel } from "@/components/v2/getting-started-panel";
import { LaunchActions } from "@/components/v2/launch-actions";
import type { BoardFixture } from "@/components/v2/board/types";
import { divisionScoringClosed } from "@/lib/division-phase";
import { stripTabs, type StripTab } from "@/lib/division-console-tabs";
import { plural, t } from "@/lib/i18n";
import type { Dict, Locale } from "@/lib/i18n-constants";
import type { EntryStage } from "@/lib/open-entry-stages";
import { PLAY_MODE_LABEL_KEY } from "@/lib/play-mode";
import { routes } from "@/lib/routes";
import { sportLabel } from "@/lib/scoring-vocab";
import type { ViewerPlan } from "@/lib/viewer-plan";
import type { AuthCtx } from "@/server/api-v1/auth";
import { playModeOf } from "@/server/external-play/play-mode";
import { variantLabel } from "@/server/public-site/variant-label";

export interface DivisionChromeProps {
  /** The tab the page is on. */
  current: StripTab;
  orgSlug: string;
  compSlug: string;
  divSlug: string;
  locale: Locale;
  dict: Dict;
  auth: AuthCtx;
  /** Role only: the organiser's tabs (Settings, Discipline). */
  canEdit: boolean;
  /** Role and not billing-frozen: Start, and the getting-started panel. */
  editable: boolean;
  billingFrozen: boolean;
  division: { id: string; name: string; status: string; sport_key: string; variant_key: string; config: unknown };
  competition: { id: string; name: string; slug: string; status: string; visibility: string; starts_on: string | null };
  stages: readonly EntryStage[];
  /** The division's fixtures, for the Start gate dialog to name the matches it refuses (sent on only while Start is offered). */
  fixtures: BoardFixture[];
  fixturesExist: boolean;
  entrantNames: Record<string, string>;
  /** Start's field (`launchFieldSize`). */
  activeEntrants: number;
  viewerPlan: ViewerPlan;
  courts: number;
  entrantKind: EntrantKind;
  disciplineAvailable: boolean;
  /** Bans awaiting the organiser: the dot on the Discipline tab. */
  bansToReview: number;
  /** Seed proposals awaiting the organiser: the dot on the Fixtures tab. */
  pendingSeedProposals: number;
}

export function divisionChrome(p: DivisionChromeProps): ReactElement {
  const { orgSlug, compSlug, divSlug, dict, locale, division, competition } = p;
  // Chess only: the tag under the title says online or over the board. Null for every other sport, whose header is just the title.
  const playMode = playModeOf(division);
  // Match Day C5b: the header's "Open" menu - the three tools that were buttons, with the labels, hrefs, new tabs, arrows and
  // accessible names they had, gated as they were (Slideshow always; the public page and the QR poster only on a non-private
  // competition; nothing on `canEdit`). The competition page builds the same menu from the competition's own routes.
  //   G9: View Public Page goes straight to this division's public view - the HUB with the division selected, not the standalone
  //   division page (owner ruling 2026-09-17; that page is slated for a 308 into the hub). Both spellings are the hub's own:
  //   "matches" is one of `deriveHubTabs`' ids (`lib/matches-hub.ts`), and `?division=` is what `readDivisionParam` reads and
  //   `competition-landing.tsx` seeds into the Matches tab. Its accessible name is the DIVISION's (`aria.viewPublic`).
  //   v3/10 #3: the QR is the division-scoped poster PDF for the venue wall.
  // No Match Day item: this header never linked Match Day (its "Find a court" link lives in the run sheet), and C5b adds none.
  const openItems: DeskOpenItem[] = [
    {
      id: "slideshow",
      label: t(dict, "action.slideshow"),
      ariaLabel: t(dict, "aria.slideshowNewTab"),
      href: routes.slideshowDivision(division.id),
      newTab: true,
      arrow: true,
    },
    ...(competition.visibility !== "private"
      ? [
          {
            id: "public" as const,
            label: t(dict, "action.viewPublic"),
            ariaLabel: t(dict, "aria.viewPublic"),
            href: `${routes.publicHub(orgSlug, competition.slug)}?tab=matches&division=${divSlug}`,
            newTab: true,
            arrow: true,
            plainAnchor: true,
          },
          {
            id: "qr" as const,
            label: t(dict, "action.qr"),
            ariaLabel: t(dict, "aria.qrPoster"),
            href: `${routes.publicPosterPdf(orgSlug, competition.slug)}?division=${divSlug}`,
            newTab: true,
            arrow: true,
            plainAnchor: true,
          },
        ]
      : []),
  ];

  return (
    <>
      <div className="mb-6">
        {/* With a tag under the title, the row lines up on its top from md: the chips and the buttons sit level with the title, not with
            the middle of the title and the tag together. Below md, and with no tag, the row is centred as before. */}
        <div className={`relative mt-1 flex flex-wrap items-center gap-3 ${playMode ? "md:items-start" : ""}`}>
          <div className="flex flex-col items-start gap-1.5">
            <h1 className="page-title">
              {division.name}
            </h1>
            {playMode && <PlayModeTag mode={playMode} label={t(dict, PLAY_MODE_LABEL_KEY[playMode])} />}
          </div>
          <div className={playMode ? "contents md:flex md:min-h-8 md:flex-wrap md:items-center md:gap-3" : "contents"}>
            {/* The sport and variant as WORDS in the viewer's locale. This chip printed the stored keys and `.chip`'s
                `capitalize` made "boardgame" read "Boardgame" (owner staging test 2026-10-19). The keys themselves
                stay the identity everywhere else; only what is shown changes. Online chess is named by its time control, as
                the public page names it. */}
            <span className="chip" data-testid="division-variant-chip">
              {`${sportLabel(division.sport_key, (k) => t(dict, k))} · ${variantLabel({ sportKey: division.sport_key, variantKey: division.variant_key, config: division.config }, (k) => t(dict, k))}`}
            </span>
            <StatusChip state={divisionChipState(division.status)} locale={locale} />
            {p.billingFrozen && <StatusChip state="frozen" locale={locale} />}
          </div>
          <div className="flex-1" />
          {/* The three buttons (Start division, Open, Registration) are one group from md (owner-approved board redesign mock,
              section 7): on the title's row, right-aligned, all as tall as each other. If a long division name leaves no room the
              whole group wraps to the row below, still right-aligned (`md:ms-auto md:justify-end`), never split. Below md the
              wrapper is `contents` (it makes no box, so `relative` there anchors nothing and the title row stays the phone sheet's
              anchor): Open and Registration stay on the title row and Start takes the row under it
              (`max-md:order-last max-md:basis-full`): the buttons do not fit beside a title at 320. One DOM, no second copy. */}
          <div className={`relative max-md:contents md:ms-auto md:flex md:min-w-0 md:flex-wrap md:items-center md:justify-end md:gap-3 ${playMode ? "md:-mt-0.5" : ""}`}>
            <div className="flex min-w-0 items-center max-md:order-last max-md:basis-full">
              <LaunchActions
                divisionId={division.id}
                orgSlug={orgSlug}
                compSlug={compSlug}
                divSlug={divSlug}
                status={division.status}
                canEdit={p.editable}
                // Starting publishes the schedule, so it can be refused on
                // conflicts; these two let the refusal sheet name the matches it
                // is about. Both are already loaded by the page.
                // W5 follow-ups B1 (perf P1): the list only while Start is offered
                // (`divisionScoringClosed`). Once started, the sheet cannot open, and
                // the whole list was ~5 MB of flight on every tab at the caps.
                fixtures={divisionScoringClosed(division.status) ? p.fixtures : []}
                fixturesExist={p.fixturesExist}
                entrantNames={p.entrantNames}
                // Whether starting really closes the entrant list — open-format
                // stages (ladder/americano) and a root Swiss keep it open, so the
                // confirmation must not claim otherwise.
                stages={p.stages}
                // Whether starting also moves the PARENT competition published
                // → live. `startDivision` guards that on the competition's
                // current status, so the confirmation needs it to know whether
                // the line is true.
                competitionStatus={competition.status}
                // With the status, whether it is a PUBLIC draft — unlisted until
                // published — so the confirmation can say so.
                competitionVisibility={competition.visibility}
                viewerPlan={p.viewerPlan}
                // W5 B4 (F8): the field, so Start can say before the click that the format cannot start it.
                // App PR B Task 7 (RB7-E14), T15 F8: an americano's field is its players, counted by the server.
                activeEntrants={p.activeEntrants}
              />
            </div>
            {/* Match Day C5b (owner approved 2026-11-01): Slideshow, View Public Page and the QR poster were three buttons
                here - icon-only under `sm` (v3/02 pattern 5), unlabelled tiles on a phone. They are ONE "Open" menu now, the
                competition page's own component, in the place Slideshow sat (see `openItems` above). Unlike the competition
                page this header has no phone fold, so it is NOT hidden below `md`: one menu at every width, each destination
                once. Below `md` the panel opens as a full-width sheet under this row (`max-md:static` here, the row is
                `relative`) rather than under the trigger, whose x depends on how the title and chips wrap. */}
            <DeskOpenMenu
              className="max-md:static"
              panelClassName="max-md:inset-x-0 max-md:w-auto max-md:max-w-none"
              label={t(dict, "desk.tools.open")}
              items={openItems}
            />
            {/* Division-level registration nav link removed (RS001
                demolition); RS004 built the competition-level Registration
                hub as its replacement but deliberately left this page's own
                link into it for later ("the filter lands with the real
                Registrants table" — design §5). RS005 R2 is that later:
                straight into the hub's Registrants tab, this division
                pre-filtered via `division_id` (routes.ts).
                Reuses the competition page's own "Registration" nav
                label/aria (action.registration/aria.registration) and icon
                (UserPlus) — same destination, same concept, one fewer
                dictionary key.
                NOT gated on competition.visibility, unlike View Public/QR
                in the Open menu above: this is an ORGANISER surface behind /o/, not the
                public register link the deleted surface used to gate — a
                private competition still has registrants to manage.
                requireDivisionPage already routes through
                requireCompetitionPage, which 404s a scorer and admits
                everyone else who can reach this page at all, so (matching
                the competition page's RegistrationHubNavEntry comment on
                why IT skips a canEdit gate) no further gate is owed here
                either. */}
            <Link
              href={routes.competitionRegistration(orgSlug, compSlug, "registrants", division.id)}
              aria-label={t(dict, "aria.registration")}
              className="btn btn-ghost gap-1.5 max-md:min-h-11"
            >
              <UserPlus className="h-4 w-4" strokeWidth={1.75} />
              <span className="hidden sm:inline">{t(dict, "action.registration")}</span>
            </Link>
          </div>
        </div>
      </div>

      {/* /start "Sent stepper" (owner-approved 2026-11-14, mock sss14a section 4): where the funnel claim lands, the organiser
          of a competition a /start draft built sees the five steps carried on from the Sent screen, until a match is scheduled.
          Organisers who can act only (`editable`: a viewer or a billing-frozen club has no step to take). The panel reads its own
          state and renders nothing outside those competitions. Courts: the club's live ones, for step 5's hint. */}
      {p.editable ? (
        <GettingStartedPanel
          auth={p.auth}
          competition={competition}
          orgSlug={orgSlug}
          compSlug={compSlug}
          divSlug={divSlug}
          courts={p.courts}
          entrantKind={p.entrantKind}
          dict={dict}
          locale={locale}
        />
      ) : null}

      {/* v3/02 §3.3: tabs scroll horizontally with an edge fade — never wrap. The current tab is brought into view
          (`ScrollActiveTabIntoView`, which reads `aria-current`): with Schedule between Fixtures and Standings the strip no
          longer fits at 320 in French or Spanish, and a current tab off the edge reads as no tab being current. It scrolls only as far as it
          takes (`nearest`), so the Fixtures dot (a seed proposal waiting) stays on screen from the tabs next to it. The FADE is on
          the nav, not on the scroller: its overlay is positioned against its box, and inside a scrolled box it rides along with
          the content and lands across the middle of the strip (over the current tab's underline). */}
      <nav className="scroll-x-fade mb-6 border-b border-slate-200">
        <ScrollActiveTabIntoView inline="nearest" className="scroll-x flex gap-1 whitespace-nowrap">
          {stripTabs({ canEdit: p.canEdit, disciplineAvailable: p.disciplineAvailable }).map((tabKey) => (
            <Link
              key={tabKey}
              href={
                tabKey === "schedule"
                  ? routes.divisionSchedule(orgSlug, compSlug, divSlug)
                  : routes.division(orgSlug, compSlug, divSlug, tabKey)
              }
              aria-current={p.current === tabKey ? "page" : undefined}
              className={`border-b-2 px-4 py-2 text-sm font-medium transition ${
                p.current === tabKey
                  ? "border-purple-600 text-purple-700"
                  : "border-transparent text-slate-500 hover:text-slate-800"
              }`}
            >
              {tabKey === "discipline" ? t(dict, "disc.tab") : t(dict, `div.detail.tab.${tabKey}`)}
              {/* F3 Task 5c (ruling 14): a seed proposal is waiting on the
                  organiser. The dot rides INSIDE the tab label so it adds no
                  layout width of its own — this strip is `.scroll-x` and its
                  active tab can already scroll out of view, so anything that
                  widens a tab makes that worse at 320px. Screen readers get
                  the count as words; sighted users get the dot plus the
                  title. */}
              {/* Discipline (3A): the same dot, the same reasons — inside the label, no width of its own. */}
              {tabKey === "discipline" && p.bansToReview > 0 && (
                <span
                  className="ml-1.5 inline-block h-2 w-2 rounded-full bg-amber-500 align-middle"
                  data-pending-suspensions={p.bansToReview}
                  title={t(dict, "disc.tab.pendingHint")}
                >
                  <span className="sr-only">{plural(dict, "disc.tab.pending", p.bansToReview, locale)}</span>
                </span>
              )}
              {tabKey === "fixtures" && p.pendingSeedProposals > 0 && (
                <span
                  className="ml-1.5 inline-block h-2 w-2 rounded-full bg-amber-500 align-middle"
                  data-pending-seed-proposals={p.pendingSeedProposals}
                  title={t(dict, "progression.pendingProposal.hint")}
                >
                  <span className="sr-only">
                    {t(dict, "progression.pendingProposal.badge")}
                  </span>
                </span>
              )}
            </Link>
          ))}
        </ScrollActiveTabIntoView>
      </nav>
    </>
  );
}
