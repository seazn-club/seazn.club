"use client";

// The division's launch action (doc 12 §1, PROMPT-17): Start tournament — quick-start: generate → sequence-slot → active.
// It is the ONE Start of a division (owner, 2026-12-15): the header's, on the division page and on the schedule tab alike.
// The old second action, a Schedule button opening the plan-first board, is the Schedule tab now (`division-chrome.tsx`).
import { ThirdPlaceUseShared, tooFewOfferFrom } from "@/components/v2/third-place-use-shared";
import { UpdateDrawAction, updateDrawOfferFrom } from "@/components/v2/update-draw-action";
import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { apiV1, ApiV1Error } from "@/lib/client-v1";
import { UpgradeGate } from "@/components/upgrade-gate";
import type { ViewerPlan } from "@/lib/viewer-plan";
import { routes } from "@/lib/routes";
import { PUBLISH_BLOCKED, PUBLISH_UNACKNOWLEDGED } from "@/lib/schedule-board";
import { useLocaleOrDefault, useMsg, useMsgPlural } from "@/components/i18n/dict-provider";
import { isSwissRefusalCode } from "@/lib/swiss-refusals";
import { swissRefusalText } from "@/lib/swiss-refusal-text";
import { isKnockoutRefusalCode, knockoutRefusalText } from "@/lib/knockout-refusals";
import { isDoubleElimRefusalCode, doubleElimRefusalText } from "@/lib/double-elim-refusals";
import { americanoErrorText } from "@/lib/americano-error";
import { isRoundRobinRefusalCode } from "@/lib/roundrobin-refusals";
import { undoRefusalText } from "@/lib/undo-refusals";
import { ScheduleGateDialog } from "@/components/v2/board/schedule-gate-dialog";
import { StartConfirmDialog } from "@/components/v2/start-confirm-dialog";
import { startEntrantsLine, type EntryStage } from "@/lib/open-entry-stages";
import { formatMaxGateText } from "@/lib/division-builder/format-choice";
import { startPromotesCompetition } from "@/lib/start-promotes-competition";
import { publishWouldList } from "@/lib/competition-listing";
import { divisionScoringClosed } from "@/lib/division-phase";
import { startShownInHeader } from "@/lib/division-start";
import { formatMaxGate } from "@/lib/format-max-entrants";
import type { BoardConflict, BoardFixture } from "@/components/v2/board/types";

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
  const msgPlural = useMsgPlural();
  // Whether Start shows at all: `startShownInHeader`, the rule the schedule board reads to hide its own.
  const startShown = startShownInHeader({ canEdit, status, fixturesExist, stages });
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [tooFew, setTooFew] = useState<{ stageId: string; entrants: number } | null>(null);
  // W6 T14d (sign-off 4a): Start refused because the bracket must be drawn again - the stage whose Update draw is the remedy, shown BESIDE
  // the sentence (it sat a screen below, and at 320 inside the Stage tools sheet). `notice` is the green line after it landed.
  const [updateDraw, setUpdateDraw] = useState<{ stageId: string } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  // Fix round 1 (M3): the inline Update draw is in flight - Start waits (two writes to one division at once would see a half-moved draw).
  const [redrawing, setRedrawing] = useState(false);
  const [paywall, setPaywall] = useState<string | null>(null);
  // Starting PUBLISHES the schedule, so it is refused the two ways publish is
  // (#230 item 2 follow-up), and this is the button the pro and community
  // journeys actually press. Without this the 422 was flattened into
  // `err.message` in a red span, `extra.conflicts` was dropped, and there was
  // no control that could send `acknowledge_warnings` — the same dead end the
  // BOARD's start button had, left behind when that one was fixed.
  const [gate, setGate] = useState<{ kind: "blocking" | "warnings"; conflicts: BoardConflict[] } | null>(
    null,
  );
  // THE always-on confirmation (design 2026-09-20). Start publishes the
  // timetable to players and moves the division to `active`, and status is
  // forward-only — so nothing here may POST until this is true. It is a
  // separate piece of state from `gate` on purpose: `gate` is the REACTIVE
  // refusal and still opens, unchanged, when the server turns a confirmed
  // start down.
  const [confirming, setConfirming] = useState(false);

  async function start(acknowledgeWarnings = false) {
    setBusy(true);
    setError(null);
    setTooFew(null);
    setUpdateDraw(null);
    setNotice(null);
    try {
      const out = await apiV1<{ generated: number }>(`/api/v1/divisions/${divisionId}/start`, {
        method: "POST",
        // No body unless the organiser is acknowledging: /start parses an absent
        // one as `{}` and every existing key client POSTs it with none, so the
        // console must not start requiring one.
        json: acknowledgeWarnings ? { acknowledge_warnings: true } : undefined,
      });
      setGate(null);
      if (out.generated > 0) {
        // The Fixtures tab by its own address: this is drawn on two routes (the division page and its schedule tab), and a bare
        // `?tab=fixtures` would stay on whichever one Start is pressed from.
        router.push(routes.division(orgSlug, compSlug, divSlug, "fixtures"));
      }
      router.refresh();
    } catch (err) {
      if (err instanceof ApiV1Error && err.code === "PAYMENT_REQUIRED") {
        setPaywall(String(err.extra.feature_key ?? ""));
      } else if (
        err instanceof ApiV1Error &&
        (err.code === PUBLISH_BLOCKED || err.code === PUBLISH_UNACKNOWLEDGED)
      ) {
        // Re-opened rather than closed on a second refusal: an organiser who
        // acknowledges warnings while somebody else drags a card into a court
        // clash must be told THAT, not dropped back believing it started. `kind`
        // is read off the CODE, never recomputed from the rows — the server's
        // blocking test and the rows' own `blocking` flags disagree by design.
        setGate({
          kind: err.code === PUBLISH_BLOCKED ? "blocking" : "warnings",
          conflicts: (err.extra.conflicts as BoardConflict[] | undefined) ?? [],
        });
      } else if (err instanceof ApiV1Error && isSwissRefusalCode(err.code)) {
        // W3 T11 (X-SW-16): a Swiss with more rounds than its field can pair — the refusal and the field's guidance in
        // the reader's language, never the server's English sentence.
        setError(swissRefusalText(err.code, err.extra, msg, msgPlural));
      } else if (tooFewOfferFrom(err) !== null) {
        // B4 fix round 1 (I-2; pick 7A): a play-off stage that fell under four entrants - the count, and the button that
        // saves Shared on the stage the refusal names and starts again.
        const offer = tooFewOfferFrom(err)!;
        setError(msg("thirdPlace.tooFewCount", { count: offer.entrants }));
        setTooFew(offer);
      } else if (err instanceof ApiV1Error && isKnockoutRefusalCode(err.code)) {
        // W4 B2 fix round 1 (G1): Start reconciles a root knockout drawn before its roster moved, and refuses by name when
        // that would redraw over organiser setup — the knockout table's sentence, in the reader's language.
        setError(knockoutRefusalText(err.code, err.extra, msg));
        // W6 T14d: "press Update draw first" carries the button (the stage the refusal names; none for the frozen variant, whose remedy is Unfreeze).
        setUpdateDraw(updateDrawOfferFrom(err));
      } else if (err instanceof ApiV1Error && isDoubleElimRefusalCode(err.code)) {
        // W6 T11 (RB6-E1, RB6-E2): Start draws the first stage, so a double elimination of 0 or 1 entrants is refused here, by name.
        setError(doubleElimRefusalText(err.code, err.extra, msg));
      } else if (err instanceof ApiV1Error && isRoundRobinRefusalCode(err.code)) {
        // W5 stress fix F7: a round-robin refusal (a stored group stage of more pools than A-Z holds, RR_TOO_MANY_POOLS, or a
        // redraw Start would make over setup) - the table's sentence in the reader's language, never the server's English.
        setError(undoRefusalText(err.code, err.extra, msg, locale));
      } else if (err instanceof ApiV1Error && americanoErrorText(err, msg) !== null) {
        // W7a T10 fix round 1 (I1; RB7-E2, E3, R4): Start draws the first stage, so an americano or mexicano under 4 players, with no
        // court, holding a team entrant or a pair format the division cannot play is refused here - in the reader's language, off its code.
        setError(americanoErrorText(err, msg));
      } else {
        setError(err instanceof Error ? err.message : msg("launch.failedStart"));
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-wrap items-center gap-2">
      {startShown && (
        <button
          type="button"
          data-testid="launch-start-division"
          disabled={busy || redrawing || tooMany !== null}
          aria-describedby={tooMany !== null ? "launch-start-too-many" : undefined}
          // Opens the confirmation. It does NOT start: the POST lives on the
          // dialog's own confirm, below.
          onClick={() => {
            setError(null);
            setConfirming(true);
          }}
          // Same height and text size as the header's Open and Registration (`btn btn-ghost max-md:min-h-11`, desk-open-menu.tsx):
          // `.btn-primary` has no border and `.btn-ghost` has one, so the primary carries a transparent one to stand as tall.
          className="btn btn-primary border border-transparent max-md:min-h-11"
          title={msg("launch.startTitle")}
        >
          {busy ? msg("launch.starting") : msg("launch.start")}
        </button>
      )}
      {canEdit && divisionScoringClosed(status) && tooMany !== null && (
        <span id="launch-start-too-many" data-testid="launch-start-too-many" className="text-xs text-amber-800">
          {/* App PR B Task 10 (Task 7 m-6; RB7-E14): an americano or mexicano past 32 players says the cap's guidance - split the field
              into two sessions - here too, as the builder's card does (`formatMaxGateText`, one sentence for both doors). */}
          {formatMaxGateText(ordered[0]?.kind, tooMany, msg, locale)}
        </span>
      )}
      {paywall && <UpgradeGate feature={paywall} compact viewerPlan={viewerPlan} />}
      {error && <span className="text-xs text-red-600">{error}</span>}
      {error && updateDraw && (
        <UpdateDrawAction
          stageId={updateDraw.stageId}
          disabled={busy}
          onBusyChange={setRedrawing}
          onDone={(redrawNotice) => {
            // The same Generate the stage card's Update draw runs landed: the refusal is answered, the card's own notice says what the redraw did
            // (I1), and Start is pressed again by the organiser.
            setError(null);
            setUpdateDraw(null);
            setNotice(`${redrawNotice} ${msg("launch.updateDrawDone")}`);
            router.refresh();
          }}
        />
      )}
      {notice && !error && (
        <span role="status" data-testid="launch-update-draw-done" className="text-xs text-emerald-700">
          {notice}
        </span>
      )}
      {error && tooFew && <ThirdPlaceUseShared stageId={tooFew.stageId} onDone={() => start()} disabled={busy} />}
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
        busy={busy}
        onConfirm={() => {
          setConfirming(false);
          void start();
        }}
        onCancel={() => setConfirming(false)}
      />
      {/* The way through the gate — and, for a blocking board, the honest report
          that there is none. Same dialog the board's start button opens, so the
          two paths to the same endpoint refuse identically. */}
      <ScheduleGateDialog
        gate={gate ? { ...gate, action: "start" } : null}
        board={fixtures}
        entrantNames={entrantNames}
        feedLabels={{}}
        busy={busy}
        onConfirm={() => void start(true)}
        onDismiss={() => setGate(null)}
      />
    </div>
  );
}
