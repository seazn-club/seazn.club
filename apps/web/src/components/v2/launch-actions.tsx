"use client";

// The division's launch action (doc 12 §1, PROMPT-17): Start division — quick-start: generate → sequence-slot → active.
// It is the ONE Start of a division (owner, 2026-12-15): the header's, on the division page and on the schedule tab alike.
// The old second action, a Schedule button opening the plan-first board, is the Schedule tab now (`division-chrome.tsx`).
// The POST and its refusals are `use-start-division.tsx`'s, shared with Start match on a match page (owner ruling 2026-12-22).
import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import type { ViewerPlan } from "@/lib/viewer-plan";
import { routes } from "@/lib/routes";
import { useLocaleOrDefault, useMsg } from "@/components/i18n/dict-provider";
import { StartConfirmDialog } from "@/components/v2/start-confirm-dialog";
import { startDivisionGateDialog, startDivisionRefusalLines, useStartDivision } from "@/components/v2/use-start-division";
import { startEntrantsLine, type EntryStage } from "@/lib/open-entry-stages";
import { formatMaxGateText } from "@/lib/division-builder/format-choice";
import { startPromotesCompetition } from "@/lib/start-promotes-competition";
import { publishWouldList } from "@/lib/competition-listing";
import { divisionScoringClosed } from "@/lib/division-phase";
import { startShownInHeader } from "@/lib/division-start";
import { formatMaxGate } from "@/lib/format-max-entrants";
import type { BoardFixture } from "@/components/v2/board/types";

interface Props {
  divisionId: string;
  orgSlug: string;
  compSlug: string;
  divSlug: string;
  status: string;
  canEdit: boolean;
  /** This division's fixtures and entrant names, only so the gate dialog can
   *  name the matches it is refusing. The page already holds both, so the sheet
   *  costs no extra read; `feedLabels` is NOT loaded for it — a knockout
   *  placeholder reads "TBD vs TBD" rather than "Winner of QF1", which is not
   *  worth a second query on every division page load. */
  fixtures: BoardFixture[];
  /** W5 follow-ups B1 (perf P1): whether the division has any fixture - the confirmation's one question about them. The page
   *  sends `fixtures` only while Start is offered (status setup|scheduled), so this cannot be read off the list's length. */
  fixturesExist: boolean;
  entrantNames: Record<string, string>;
  /** Every stage in this division (kind, progression, config) — the
   *  confirmation has to know whether starting really closes the entrant list
   *  before it says so. `enrollEntrants` exempts the WHOLE division when ANY
   *  stage is an open format or a root Swiss (`isRootSwissStage`, which reads
   *  progression and config), so this cannot be answered from one stage.
   *  The page already holds the stages, so it costs no extra read. */
  stages: readonly EntryStage[];
  /** The PARENT competition's status, raw. `startDivision` promotes it
   *  published → live from `published` ONLY, so the confirmation cannot say
   *  the promotion happens without knowing which status the competition is in.
   *  The page already reads the competition (COLS carries `status`), so it
   *  costs no extra query — and the derivation lives here, beside
   *  `startEntrantsLine`, so a unit test can drive all five statuses
   *  through it. */
  competitionStatus: string;
  /** The PARENT competition's visibility, raw — with its status, whether it is
   *  a public draft the confirmation should say is listed once published (owner
   *  decision 2026-09-27; words P1 g2 #37). Already in the page's COLS, like `status`. */
  competitionVisibility: string;
  viewerPlan: ViewerPlan;
  /** W5 B4 (stress F8): the division's FIELD (entrants not departed: the set the generator draws), so Start can say before the
   *  click that the format cannot start it (`formatMaxGate`, the server's own rule). The page already holds it. */
  activeEntrants: number;
}

export function LaunchActions({
  divisionId,
  orgSlug,
  compSlug,
  divSlug,
  status,
  canEdit,
  fixtures,
  fixturesExist,
  entrantNames,
  stages,
  competitionStatus,
  competitionVisibility,
  viewerPlan,
  activeEntrants,
}: Props) {
  const msg = useMsg();
  const locale = useLocaleOrDefault();
  // W5 B4 (stress F8; owner 2026-11-21): a field past its format's max entrants cannot start - Start is disabled and says why,
  // in the server's own sentence (the create and Start doors refuse the same field by the same name).
  const ordered = useMemo(() => [...stages].sort((a, b) => (a.seq ?? 0) - (b.seq ?? 0)), [stages]);
  const tooMany = useMemo(
    () => formatMaxGate(ordered, activeEntrants),
    [ordered, activeEntrants],
  );
  // Whether Start shows at all: `startShownInHeader`, the rule the schedule board reads to hide its own.
  const startShown = startShownInHeader({ canEdit, status, fixturesExist, stages });
  const router = useRouter();
  // The POST and every refusal it can answer with (`use-start-division.tsx`, shared with Start match on a match page).
  const run = useStartDivision({
    divisionId,
    onStarted: (out) => {
      if (out.generated > 0) {
        // The Fixtures tab by its own address: this is drawn on two routes (the division page and its schedule tab), and a bare
        // `?tab=fixtures` would stay on whichever one Start is pressed from.
        router.push(routes.division(orgSlug, compSlug, divSlug, "fixtures"));
      }
      router.refresh();
    },
  });
  // THE always-on confirmation (design 2026-09-20). Start publishes the
  // timetable to players and moves the division to `active`, and status is
  // forward-only — so nothing here may POST until this is true. It is a
  // separate piece of state from the run's `gate` on purpose: `gate` is the
  // REACTIVE refusal and still opens, unchanged, when the server turns a
  // confirmed start down.
  const [confirming, setConfirming] = useState(false);

  return (
    <div className="flex flex-wrap items-center gap-2">
      {startShown && (
        <button
          type="button"
          data-testid="launch-start-division"
          disabled={run.busy || run.redrawing || tooMany !== null}
          aria-describedby={tooMany !== null ? "launch-start-too-many" : undefined}
          // Opens the confirmation. It does NOT start: the POST lives on the
          // dialog's own confirm, below.
          onClick={() => {
            run.clearError();
            setConfirming(true);
          }}
          // Same height and text size as the header's Open and Registration (`btn btn-ghost max-md:min-h-11`, desk-open-menu.tsx):
          // `.btn-primary` has no border and `.btn-ghost` has one, so the primary carries a transparent one to stand as tall.
          className="btn btn-primary border border-transparent max-md:min-h-11"
          title={msg("launch.startTitle")}
        >
          {run.busy ? msg("launch.starting") : msg("launch.start")}
        </button>
      )}
      {canEdit && divisionScoringClosed(status) && tooMany !== null && (
        <span id="launch-start-too-many" data-testid="launch-start-too-many" className="text-xs text-amber-800">
          {/* App PR B Task 10 (Task 7 m-6; RB7-E14): an americano or mexicano past 32 players says the cap's guidance - split the field
              into two sessions - here too, as the builder's card does (`formatMaxGateText`, one sentence for both doors). */}
          {formatMaxGateText(ordered[0]?.kind, tooMany, msg, locale)}
        </span>
      )}
      {startDivisionRefusalLines(run, { viewerPlan, onRedrawn: () => router.refresh() })}
      {/* Closed BEFORE the POST, not after it: a confirmed start that the
          server then refuses has to land in the gate dialog below, and two
          sheets open at once is not a state this surface has. */}
      <StartConfirmDialog
        open={confirming}
        entrantsLine={startEntrantsLine(stages)}
        competitionPromotes={startPromotesCompetition(competitionStatus)}
        // The page already holds this division's fixtures, so this costs no extra
        // read — see `fixturesExist` above.
        fixturesExist={fixturesExist}
        unlistedDraft={publishWouldList({ visibility: competitionVisibility, status: competitionStatus })}
        settingsHref={routes.competitionSettings(orgSlug, compSlug)}
        busy={run.busy}
        onConfirm={() => {
          setConfirming(false);
          void run.start();
        }}
        onCancel={() => setConfirming(false)}
      />
      {/* The way through the gate — and, for a blocking board, the honest report
          that there is none. Same dialog the board's start button opens, so the
          two paths to the same endpoint refuse identically. */}
      {startDivisionGateDialog(run, { board: fixtures, entrantNames })}
    </div>
  );
}
