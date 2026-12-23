"use client";

// Schedule board v3 (v3/04 §2, PROMPT-33): courts × time grid with day tabs,
// division hue bars + short-code chips, legend-as-filter with URL state,
// Board / Agenda / By-division density modes (per-user persist, Agenda is the
// mobile default), a conflicts side panel, a docked unscheduled tray with one
// pick-then-place mechanism for mouse, touch AND keyboard, and optimistic-
// concurrency on every write (v3/11 gap 10). Week view (cross-day drag) and
// the pin/undo affordances predate v3 and stay.
import { ThirdPlaceUseShared } from "@/components/v2/third-place-use-shared";
import { UpdateDrawAction } from "@/components/v2/update-draw-action";
import { useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { AutoIssueNote } from "@/components/v2/board/auto-issue-note";
import { useDirectoryHref } from "@/components/use-org-paths";
import { autoIssueText } from "@/lib/auto-schedule-issue";
import { matchLengths } from "@/lib/stage-match-length";
import { venueNounOf, venueWords } from "@/lib/venue";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { UpgradeGate } from "@/components/upgrade-gate";
import type { ViewerPlan } from "@/lib/viewer-plan";
import { Lock, Send } from "lucide-react";
import { ConfirmDialog } from "@/components/v2/confirm-dialog";
import { apiV1 } from "@/lib/client-v1";
import { StagePicker } from "./board/stage-picker";
import { settingsErrorText } from "@/lib/schedule-error";
import { track, EVENTS } from "@/lib/analytics";
import { useHydrated, useLocalStorageItem, useMediaQuery, writeLocalStorageItem } from "@/lib/use-client-snapshot";
import { useMsg, useLocale, usePlural } from "@/components/i18n/dict-provider";
import type { MessageKey } from "@/lib/messages";
import { boardDayBounds, boardDayEnd, dayKey, daySlots, type FeedLabelPair } from "@/lib/schedule-board";
import { addYmdDays, isoFromZonedParts, zonedTimeInput } from "@/lib/zoned-datetime";
import { openingDay, startDayOf, useToday } from "@/components/v2/board/opening-day";
import type { Currency } from "@/lib/currency";
import { dayLabel, dayWeekday, dayDateShort, timeLabel } from "@/lib/day-label";
import { BoardAgenda } from "./board/board-agenda";
import { BoardGrid } from "./board/board-grid";
import { RowSizeControl } from "./board/row-size-control";
import { snapToRow } from "./board/minute-layout";
import { useRowMinutes } from "./board/use-row-minutes";
import { BoardLanes } from "./board/board-lanes";
import { BoardLegend, BoardRoundLegend } from "./board/board-legend";
import { BoardTray } from "./board/board-tray";
import { boardRoundCodes, withRoundCodeRefs, type BoardRoundCode } from "./board/round-codes";
import { cardLook } from "./board/card-look";
import { CardNames, LiveMark } from "./board/fixture-block";
import { AiConsole, useAiSchedulingEnabled, type AiBriefContext } from "./board/ai-console";
import { AiCompetitionConsole, type JointDivision } from "./board/ai-competition-console";
import { AiRepairBanner } from "./board/ai-repair-banner";
import { useDisruptionSignals } from "./board/use-disruption-signals";
import type { AiScope } from "./board/ai-console-state";
import { computeAiDiff, ghostToneFor, type AiConsoleFixture } from "./board/ai-diff";
import { ConflictsBadge, ConflictsPanel } from "./board/conflicts-panel";
import { MovePanel } from "./board/move-panel";
import { AdvancedToolsPanel, AdvancedToolsToggle, useAdvancedToolsOpen } from "./board/advanced-tools-panel";
import { TOOLBAR_BUTTON_SIZE } from "./board/toolbar-button";
import { BoardFullscreenToggle, FULLSCREEN_ROOT_CLASS, useBoardFullscreen } from "./board/board-fullscreen";
import { ScheduleActionsHelp } from "./board/schedule-actions-help";
import { PrintScorerSheets, printOffered, type PrintSheetsProps } from "@/components/v2/print-scorer-sheets";
import { dayMoveCount, handTimedAtRisk } from "./board/advanced-tools";
import { ScheduleGateDialog, type GateAction } from "./board/schedule-gate-dialog";
import { ScheduleResultStrip } from "./board/result-strip";
import { SettingsPanel } from "./board/settings-panel";
import { courtGroups, resolveCourtNames } from "@/components/v2/shared/court-multi-picker";
import {
  AutoScheduleCourtChoice,
  AutoScheduleSummary,
  divisionTabHref,
  needsCourtChoice,
} from "./board/auto-schedule-summary";
// P9: BOARD-side Venue — identity and display, no calendar. See
// court-multi-picker.tsx for why the board must not carry hours/exceptions.
import type { Venue } from "@/components/v2/shared/court-multi-picker";
import {
  boardMovable,
  inBoardTray,
  cardSides,
  cardTitle,
  courtDisplayName,
  DENSITY_STORAGE_KEY,
  type BoardConfig,
  type BoardDivision,
  type BoardFixture,
  type BoardStage,
  type Density,
  type GhostBlock,
} from "./board/types";
import { matchRef, type SlotLabelLookup } from "@/lib/slot-label";
import { useBoardActions, type AutoScheduleMode, type GateRefusal } from "./board/use-board-actions";
import {
  UnreleasedBanner,
  partitionPublishOutcome,
  shouldShowUnreleasedBanner,
  unreleasedDivisions,
} from "./board/unreleased-banner";
import { PublishConfirmDialog, type PublishAsk } from "./board/publish-confirm-dialog";

export type { BoardConfig, BoardConflict, BoardDivision, BoardFixture, BoardStage } from "./board/types";

const MIN = 60_000;

/** Localized fixture status; unknown values fall back to the raw token. */
function fstatusLabel(msg: (k: MessageKey) => string, s: string): string {
  const key = `schedule.fstatus.${s}` as MessageKey;
  const label = msg(key);
  return label === key ? s.replace("_", " ") : label;
}

/**
 * The two AI-pricing inputs the board derives, isolated from the component so
 * they can be tested — `tsc` catches a MISSING prop on the console, never a
 * wrong VALUE, and these two numbers are what the confirm card turns into a
 * credit charge.
 *
 * Both must be read from `actions.board`, not from the `fixtures` prop:
 * `actions.board` carries the optimistic overrides a drag applies before the
 * RSC refresh lands, and the repair scope is derived from it too. Reading
 * different sources was harmless when this was a plain count; it stopped being
 * harmless once a scoped repair started narrowing on court and time, because a
 * fixture dragged into the scoped court would be quoted against a stale label —
 * and that under-quotes.
 */
export function aiPricingInputs(
  divisionFixtures: BoardFixture[],
  divisionId: string | null,
  activeEntrantCounts: Record<string, number>,
): Pick<AiBriefContext, "movableFixtures" | "activeEntrants"> {
  return {
    // The fixtures themselves, not a count: a scoped repair is quoted on the
    // fixtures actually in scope (`movableForRun`), and a count cannot be
    // narrowed after the fact.
    // `boardMovable`, not the status alone (review 4 of #857): a `held` card
    // is one no run moves, so it is not priced either — the server's counts
    // read the same predicate (`movableFixtureSql`).
    movableFixtures: divisionFixtures
      .filter(boardMovable)
      .map((f) => ({
        id: f.id,
        scheduled_at: f.scheduled_at ? new Date(f.scheduled_at).toISOString() : null,
        // P9 pass 4a: `court_id`, not the frozen `court_label` — `movableForRun`
        // narrows a repair scope on the real identity now.
        court_id: f.court_id,
      })),
    // SELECTS the count as well as returning it — deliberately. An earlier
    // version took the number as a parameter, which put the boundary BELOW the
    // expression that was wrong: restoring the original
    // `Object.keys(entrantNames).length` bug left the test green, because the
    // test was handed the answer. Choosing the count here is what makes it
    // observable. No division (or no entry) prices at 0 rather than guessing.
    activeEntrants: divisionId === null ? 0 : (activeEntrantCounts[divisionId] ?? 0),
  };
}

/**
 * The whole brief the AI console prices a SINGLE-division run from, derived from
 * the board's own props.
 *
 * Split out of the component — and taking `divisions` + the live fixture list
 * rather than a division id + a pre-filtered list — because the id was the part
 * that could be wrong. Every `aiPricingInputs` test hands the function an id, so
 * they prove it reads its argument and nothing about the board CHOOSING one:
 * replacing the call site's `single?.id ?? null` with a bare `null` priced every
 * run at 0 active entrants with the suite fully green. Deriving the division
 * here means the id and the fixtures it filters can no longer describe different
 * divisions, and "no division" is a case the tests assert on its own terms.
 */
export function buildAiBrief(input: {
  cfg: BoardConfig;
  /** The board's divisions. One → that division's brief; anything else has no
   *  single division to price and the joint console prices per division. */
  divisions: BoardDivision[];
  /** The LIVE board (`actions.board`), carrying the optimistic overrides a drag
   *  applies before the RSC refresh lands. Never the server-shaped prop. */
  boardFixtures: BoardFixture[];
  activeEntrantCounts: Record<string, number>;
  entrantNames: Record<string, string>;
}): AiBriefContext {
  const { cfg, divisions, boardFixtures, activeEntrantCounts } = input;
  const single = divisions.length === 1 ? (divisions[0] as BoardDivision) : null;
  const divFixtures = single
    ? boardFixtures.filter((f) => f.division_id === single.id)
    : boardFixtures;
  return {
    courts: cfg.courts,
    windows: cfg.sessionWindows.length,
    blackouts: cfg.blackouts.length,
    constraintsSet:
      cfg.perEntrantMinRest > 0 ||
      (cfg.roundMinutes ?? 0) > 0 ||
      Boolean((cfg as { constraints?: unknown }).constraints),
    ...aiPricingInputs(divFixtures, single?.id ?? null, activeEntrantCounts),
    pinned: divFixtures.filter((f) => f.schedule_locked).length,
    entrants: Object.entries(input.entrantNames)
      .map(([id, name]) => ({ id, name }))
      .sort((a, b) => a.name.localeCompare(b.name)),
  };
}

/**
 * The joint console's per-division inputs, derived from the board's own props.
 *
 * Two of these fields are money — each division's movable-fixture count and its
 * active-entrant count are what the receipt prices, one line each, summed into
 * one charge — so they go through the SAME `aiPricingInputs` the division
 * console's brief does, filtered per division inside the loop. Reading the whole
 * board for either would multiply the quote by the number of divisions.
 *
 * The other three are things the joint surface cannot infer and the division
 * surface never needs: courts (matched across divisions BY NAME), the division's
 * configured timezone, and `crossPersonClash` — which per #399 no longer
 * decides what Apply refuses (a person clash is unconditionally blocked) and
 * now only steers the AI solver's own placement choices.
 */
export function jointDivisionsFor(
  divisions: BoardDivision[],
  boardFixtures: BoardFixture[],
  activeEntrantCounts: Record<string, number>,
  divisionSettings: Record<
    string,
    { courts: string[]; crossPersonClash?: "warn" | "hard" }
  >,
): JointDivision[] {
  return divisions.map((d) => {
    const s = divisionSettings[d.id];
    const priced = aiPricingInputs(
      boardFixtures.filter((f) => f.division_id === d.id),
      d.id,
      activeEntrantCounts,
    );
    return {
      id: d.id,
      name: d.name,
      seq: d.seq,
      // Absent lock state reads as unfrozen — the server is the authority.
      scheduleLocked: d.schedule_locked ?? false,
      // A missing settings row means no courts, NOT another division's: a
      // borrowed list would price capacity this division does not have and make
      // the by-name divergence check agree where it should warn.
      courts: s?.courts ?? [],
      personClashBlocks: s?.crossPersonClash === "hard",
      movableFixtures: priced.movableFixtures.length,
      activeEntrants: priced.activeEntrants,
    };
  });
}

/** Which AI console a board offers, if any. `null` hides the launch button. */
export type AiEntryPoint = "division" | "competition" | null;

/**
 * The gate the launch button reads.
 *
 * It used to be `single !== null`, which is what kept multi-division boards
 * without an AI console at all (#350). A multi-division board now opens the
 * JOINT console — but only when it knows which competition it belongs to, which
 * only the competition schedule page passes, and that page is itself behind
 * `scheduling.multi_division` (it renders an UpgradeGate in place of the board
 * without it). The entitlement gate is therefore structural here and re-checked
 * server-side on all three joint endpoints; this is the second lock, not the
 * only one.
 */
export function aiEntryPoint(input: {
  /** Role + not frozen (`canManage ?? canEdit`), not the paid entitlement — a
   *  free org still reaches the in-dock paywall. */
  canManage: boolean;
  /** The PostHog "ai-scheduling" kill switch, fail-open. */
  aiFlagOn: boolean;
  divisions: BoardDivision[];
  competitionId: string | null;
}): AiEntryPoint {
  if (!input.canManage || !input.aiFlagOn) return null;
  if (input.divisions.length === 1) return "division";
  if (input.divisions.length > 1 && input.competitionId !== null) return "competition";
  return null;
}

/**
 * The board's fixtures in the shape the AI console and the ghost overlay read
 * (short code, matchup line, the JR/Final marker).
 *
 * "Final" is a heuristic — the sole fixture in the last round — and it has to be
 * computed PER DIVISION. Taken across a competition board it marks only the
 * longest division's last round, so every shorter division's final silently
 * loses its marker; and a competition where two divisions happen to share a max
 * round would mark neither, because the round then holds two matches.
 */
export function consoleFixtures(
  boardFixtures: BoardFixture[],
  entrantNames: Record<string, string>,
  feedLabels: Record<string, FeedLabelPair>,
  // Fix round 1, finding #4 — optional and undefined by default (NOT a
  // hardcoded `= msg`): passing `undefined` through to cardTitle() lets
  // ITS OWN default parameter apply, so every existing caller that omits
  // this (the demo-template capture/drift tests, which want canonical
  // English regardless of any org's locale) is unchanged. The real client
  // render site (below) passes the component's own useMsg()-bound `msg`.
  lookup?: SlotLabelLookup,
  // Schedule-board knockout round codes (2026-09-23): the board's one
  // `boardRoundCodes` map, so a knockout fixture's code reads "QF·3" — the
  // same ref a "Winner of QF·3" card title uses for it (the caller passes the
  // matching `withRoundCodeRefs` feed map). Optional and absent for every
  // non-board caller (the demo-template capture/drift tests), which keep
  // "R1·3" exactly as before.
  roundCodes?: ReadonlyMap<string, BoardRoundCode>,
): AiConsoleFixture[] {
  const maxRoundOf = new Map<string, number>();
  for (const f of boardFixtures) {
    maxRoundOf.set(f.division_id, Math.max(maxRoundOf.get(f.division_id) ?? 0, f.round_no));
  }
  const atMaxRound = new Map<string, number>();
  for (const f of boardFixtures) {
    if (f.round_no === maxRoundOf.get(f.division_id)) {
      atMaxRound.set(f.division_id, (atMaxRound.get(f.division_id) ?? 0) + 1);
    }
  }
  return boardFixtures.map((f) => {
    const maxRound = maxRoundOf.get(f.division_id) ?? 0;
    const roundCode = roundCodes?.get(f.id);
    return {
      id: f.id,
      stage_id: f.stage_id,
      // Carried for the JOINT review card, whose chip is the only thing naming
      // a row's division — including for fixtures the plan could not place,
      // which are absent from the proposal it used to be read from.
      division_id: f.division_id,
      scheduled_at: f.scheduled_at ? new Date(f.scheduled_at).toISOString() : null,
      // P9: the frozen label is no longer sent to the board, so this carries
      // whatever a non-board caller happened to include (usually nothing).
      // `court_id` below is the identity every consumer actually keys on.
      court_label: f.court_label ?? null,
      court_id: f.court_id,
      // P7/F1: was a hand-built `R${...}·${...}` template — now the SAME
      // matchRef() the feed label's {ext} substitution calls (slot-label.ts),
      // so this code chip and a "Winner of …" label naming this same fixture
      // can no longer drift onto two ref formats. `lookup` falls through to
      // matchRef()'s own client-safe English default when undefined (see the
      // param comment above), identically to how it already does for
      // cardTitle()'s `matchup` on the next line. A coded fixture numbers
      // itself by `refSeq`, exactly as `withRoundCodeRefs` numbers it in a
      // "Winner of …" seat: a page playoff's Eliminator is "E·1" in both.
      code: matchRef(f.round_no, roundCode?.refSeq ?? f.seq_in_round, lookup, roundCode?.code),
      matchup: cardTitle(f, entrantNames, feedLabels, lookup),
      isFinal: maxRound > 0 && f.round_no === maxRound && atMaxRound.get(f.division_id) === 1,
      isJunior: false,
      // Carried for the PHASE B quote: the officials pack holds the fixtures
      // that have a time and are not decided, priced on their distinct entrant
      // and court counts (officialsQuoteInput mirrors it).
      status: f.status,
      home_entrant_id: f.home_entrant_id,
      away_entrant_id: f.away_entrant_id,
    };
  });
}

/** What the ghost overlay reads out of a proposal — the two fields BOTH the
 *  per-division and the JOINT plan responses carry, so one derivation serves
 *  both. `division_id` is present only on a joint one. */
export interface GhostSource {
  proposal: {
    fixture_id: string;
    scheduled_at: string;
    court_label: string | null;
    division_id?: string;
  }[];
  blocking: { fixtureId: string }[];
}

/**
 * The proposal painted over the grid.
 *
 * Exported and pure because of the one thing it has to get right on a
 * competition board and cannot on a division board: attributing each proposed
 * placement to the division that owns it. The real cards carry that chip; a
 * proposal that dropped it would repaint a multi-division board as a wall of
 * anonymous blocks, and "did one age group get all the good slots?" is the
 * question a joint run exists to answer.
 */
export function ghostBlocks(
  plan: GhostSource,
  fixtures: AiConsoleFixture[],
  divisionNames: Record<string, string>,
  pulseIds: string[],
): GhostBlock[] {
  const meta = new Map(fixtures.map((f) => [f.id, f]));
  const diff = computeAiDiff(plan, fixtures);
  const blocking = new Set(plan.blocking.map((b) => b.fixtureId));
  const pulsing = new Set(pulseIds);
  return plan.proposal.map((p) => {
    const m = meta.get(p.fixture_id);
    return {
      id: p.fixture_id,
      code: m?.code ?? p.fixture_id.slice(0, 6),
      matchup: m?.matchup ?? "—",
      isFinal: m?.isFinal ?? false,
      isJunior: m?.isJunior ?? false,
      at: new Date(p.scheduled_at).getTime(),
      court: p.court_label ?? null,
      tone: ghostToneFor(p.fixture_id, diff, blocking),
      pulse: pulsing.has(p.fixture_id),
      // A single-division proposal sends no division_id, and labelling every
      // block with the one division would be noise rather than information.
      division: p.division_id
        ? { id: p.division_id, name: divisionNames[p.division_id] ?? p.division_id }
        : null,
    };
  });
}

/**
 * The board's court-COLUMN list for the day/week views: configured courts
 * first, then any court a scheduled fixture or an AI ghost carries that
 * isn't in it yet, so a legacy or proposed placement always gets a column.
 *
 * IDS ONLY (P9 pass 4c) — this used to merge in `f.court_label`, a
 * fixture's frozen legacy NAME, right alongside `cfg.courts`'s real ids.
 * `BoardGrid` matches a column against `f.court_id` (`sameCol`, pass 4a), so
 * a label entry could never match any fixture there, and a mixed list meant
 * one column could match a neighbour's fixture instead of its own. Keyed on
 * id throughout — including here — so two courts that happen to share a
 * NAME (different venues, the same case that exposed a real bug in
 * `groupByCourt` server-side) never collapse into one column; resolve the
 * display name at the render site (`courtNamesById`), never inside this list.
 */
export function boardCourtColumns(
  configuredCourts: string[],
  scheduled: Pick<BoardFixture, "court_id">[],
  ghosts: Pick<GhostBlock, "court">[] | null,
): string[] {
  const list = [...configuredCourts];
  for (const f of scheduled) {
    if (f.court_id && !list.includes(f.court_id)) list.push(f.court_id);
  }
  for (const g of ghosts ?? []) {
    if (g.court && !list.includes(g.court)) list.push(g.court);
  }
  return list;
}

interface Props {
  divisions: BoardDivision[];
  stages: BoardStage[];
  fixtures: BoardFixture[];
  entrantNames: Record<string, string>;
  /** Per division, the entrants an AI run is PRICED on — `status not in
   *  ('withdrawn','disqualified')`, mirroring usecases/schedule-ai/. Distinct from
   *  `entrantNames`, which is a competition-wide id→name map for card titles
   *  and must keep naming withdrawn entrants' existing fixtures. */
  activeEntrantCounts: Record<string, number>;
  feedLabels: Record<string, FeedLabelPair>;
  settings: {
    division_id: string;
    config: BoardConfig;
    /** DISPLAY zone (`ScheduleSettingsWire.tz`) — what times are rendered in. */
    tz: string;
    /** GOVERNING venue clock (`settings.orgTz`, #448) — what a time the
     *  organiser TYPES means. Distinct from `tz`, which a division may override
     *  for display only; the settings panel below reads and writes on this one. */
    orgTz: string;
  };
  canEdit: boolean;
  constraintsAllowed: boolean;
  /** Organiser can manage this division (role + not frozen), independent of the
   *  paid board-edit entitlement. Drives the AI console entry point so a free
   *  org still reaches the in-dock paywall (canEdit folds in scheduling.board,
   *  which a Community org lacks). Defaults to canEdit. */
  canManage?: boolean;
  /** Client-side entitlement read for the AI console (scheduling.ai). When
   *  false the docked console renders the paywall instead of the wizard. */
  aiAllowed?: boolean;
  /** The org's locked billing currency — prices the AI console's out-of-credits
   *  recovery block (A6) Buy-credits ladder. Defaults to USD for callers that
   *  don't host the AI console. */
  currency?: Currency;
  /** Competition run dates — drive the week view's day span. */
  competitionStart?: string | null;
  competitionEnd?: string | null;
  /** Sport-appropriate playing-area word, capitalised (e.g. "Pitch"). */
  venueCap?: string;
  /** Org venues with nested courts (`listVenues` shape, venues.ts) — feeds
   *  the inline SettingsPanel's court multi-picker (P9 scope item 5) and
   *  this board's own court-id -> display-name lookup (MovePanel's dropdown,
   *  see `courtNamesById` below). Optional/defaulted to `[]`: existing test
   *  call sites construct this board without it. */
  venues?: Venue[];
  /** Render the inline settings card. The division schedule page turns this
   *  off and hosts the settings on its constraints tab instead. */
  showSettings?: boolean;
  /**
   * The competition this board belongs to, and every division's own schedule
   * settings — ONE prop, deliberately, because the two are useless apart and
   * dangerous apart.
   *
   * The id is what turns a multi-division board's AI entry point on (#350);
   * only the competition schedule page passes it, and that page is behind
   * `scheduling.multi_division`. The settings are the joint console's quote
   * inputs (each division's OWN courts), the by-name court-divergence check,
   * the timezone spread (ruling R8), and each division's `crossPersonClash`
   * setting — steers the AI solver only; since #399 the joint apply
   * unconditionally REFUSES a person clash regardless of this setting.
   *
   * As two optional props, dropping the settings one typechecked and stayed
   * green while every division silently fell back to `courts: []` (a PRICING
   * input — fewer courts lowers the size score, so it under-quotes), `tz:
   * "UTC"`, and `personClashBlocks: false`, and the court-divergence banner
   * went quiet. Four safety surfaces failing open on one deleted line, the
   * money one toward under-quoting. Bundled, the id cannot arrive without them.
   */
  competition?: {
    id: string;
    divisionSettings: Record<
      string,
      {
        courts: string[];
        tz: string;
        crossPersonClash?: "warn" | "hard";
        /** The division's own start and match length: what Auto-schedule's confirmation says it will use. On this board
         *  `settings.config` is the FIRST division's (with every division's courts joined), which is the wrong answer
         *  for any other division the organiser aims the run at. */
        startAt: string | null;
        matchMinutes: number;
        /** The division's stage match lengths by stage id (`config.stageMatchMinutes`): a card of that stage is drawn at its length. */
        stageMatchMinutes?: Record<string, number> | null;
      }
    >;
  };
  viewerPlan: ViewerPlan;
  /** The division header shows its own "Start division" (`startShownInHeader`), so this board does not draw a second one (owner,
   *  2026-12-15: a division has one Start). The competition board never sets it and keeps its own. */
  startInHeader?: boolean;
  /** The print button's data. Omitted where printing is not offered (a viewer, a billing-frozen club) or on a board that does not
   *  carry it. The button sits in the lifecycle row beside Lock and Publish; on a phone it moves inside Advanced. */
  printSheets?: PrintSheetsProps;
  /** The competition's visibility (`private`, `unlisted` or `public`): what the publish dialog says about who sees the times.
   *  Omitted reads as shown to the public. */
  competitionVisibility?: string;
  /** The competition this board's divisions belong to — on EVERY board, division or competition. Its division door
   *  admits the board to its private `division:{id}` topics (realtime push nudges). Separate from `competition`,
   *  which only the competition schedule page passes and which turns the joint AI console on. */
  realtimeCompetitionId: string;
  /** The schedule's own tabs (Board, Times, Courts, More), from a division's Schedule tab. The board draws them at the start of its
   *  action row, the toolbar on the same line at its far end (owner, 2026-12-22), and leaves them out in full screen. The
   *  competition board passes none and keeps its toolbar on its own row. */
  tabs?: ReactNode;
  /** What that page puts under the tabs (the time-zone note, a plan's upgrade line): drawn right after the row, out of full screen. */
  belowTabs?: ReactNode;
}

/** Advance a YYYY-MM-DD key by n calendar days. Zone-free: a day key carries no zone, so a day is exactly one day here, whatever
 *  the browser or the organisation is on. */
const addDaysKey = addYmdDays;

export function ScheduleBoard({
  divisions,
  stages,
  // `fixtures` is DELIBERATELY NOT DESTRUCTURED — see `props.fixtures` at the
  // `useBoardActions` call (and the round-code memo just above it, which reads
  // identity fields only — see there). Everything downstream must read
  // `actions.board`, which layers the optimistic overrides a drag applies
  // before the RSC refresh lands, and that distinction now decides a credit
  // charge (the confirm card prices a scoped repair by narrowing on court and
  // time). Leaving the server-shaped list without a bare name means no
  // consumer can reach for the wrong one by habit.
  entrantNames,
  activeEntrantCounts,
  // Renamed on the way in: every reader below takes the ROUND-CODED map
  // (`feedLabels`, built next to `useBoardActions`), never this one.
  feedLabels: rawFeedLabels,
  settings,
  canEdit,
  constraintsAllowed,
  canManage,
  aiAllowed = false,
  currency = "usd",
  competitionStart,
  competitionEnd,
  venueCap = "Court",
  venues = [],
  showSettings = true,
  competition,
  viewerPlan,
  startInHeader = false,
  printSheets,
  tabs,
  belowTabs,
  ...props
}: Props) {
  const msg = useMsg();
  const plural = usePlural();
  const locale = useLocale();
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const single = divisions.length === 1 ? divisions[0] : null;
  const cfg = settings.config;
  // ONE zone for the whole board: the organisation's. Day tabs, grid rows, week view, "today" and every time shown read on it, so
  // the same match is on the same day and at the same time for whoever opens the board, wherever their browser is.
  const tz = settings.orgTz;
  const multi = divisions.length > 1;

  // AI schedule console. A one-division board opens the per-division wizard
  // (v4); a multi-division board on the COMPETITION page opens the joint console
  // (#350), which plans them together. The PostHog "ai-scheduling" kill switch
  // hides both entry points when flipped off; it is fail-open (see the hook).
  const aiFlagOn = useAiSchedulingEnabled();
  const [aiOpen, setAiOpen] = useState(false);
  // Set by the repair nudge (Task 16) just before it opens the console, so the
  // console mounts pre-armed in repair mode + this scope; null on a plain open.
  const [aiRepairScope, setAiRepairScope] = useState<AiScope | null>(null);
  // The verified proposal the console is showing (null = none) — drives the grid
  // ghost overlay. The console notifies us on each RUN_DONE and on close.
  const [aiProposal, setAiProposal] = useState<GhostSource | null>(null);
  // Fixtures the referee just flagged — pulse red on the grid for ~1.5s (§0.3).
  const [pulseIds, setPulseIds] = useState<string[]>([]);
  const pulseTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pulse = useCallback((ids: string[]) => {
    if (ids.length === 0) return;
    setPulseIds(ids);
    if (pulseTimer.current) clearTimeout(pulseTimer.current);
    pulseTimer.current = setTimeout(() => setPulseIds([]), 1500);
  }, []);
  // Entry point is role-gated (not entitlement-gated) so a free org reaches the
  // in-dock paywall; the plan check happens inside the console via aiAllowed.
  const aiEntry = aiEntryPoint({
    canManage: canManage ?? canEdit,
    aiFlagOn,
    divisions,
    competitionId: competition?.id ?? null,
  });
  const aiAvailable = aiEntry !== null;

  // ------------------------------------------------- division filter (?d=)
  const selectedSlugs = useMemo(() => {
    const raw = searchParams.get("d");
    if (!raw) return new Set<string>();
    const known = new Set(divisions.map((d) => d.slug));
    return new Set(raw.split(",").filter((s) => known.has(s)));
  }, [searchParams, divisions]);

  // The filter's synchronous source of truth. Two quick taps race BOTH the
  // useSearchParams snapshot and window.location (the router commits the URL
  // after its transition), so the second tap would otherwise derive from the
  // pre-first-tap state and drop a selection. The ref mutates immediately;
  // the URL follows. Re-syncing from the URL must ignore stale echoes: a
  // re-render carrying the PRE-tap search params would otherwise wipe the
  // tap that's still in flight — so while a push is pending, only the echo
  // that matches it re-opens URL→ref syncing (for back/forward nav).
  const filterRef = useRef(new Set(selectedSlugs));
  const pendingPush = useRef<string | null>(null);
  useEffect(() => {
    const fromUrl = [...selectedSlugs].sort().join(",");
    if (pendingPush.current !== null) {
      if (fromUrl !== pendingPush.current) return; // stale echo — ignore
      pendingPush.current = null; // our push landed; resume normal syncing
      return;
    }
    filterRef.current = new Set(selectedSlugs);
  }, [selectedSlugs]);

  const toggleFilter = useCallback(
    (slug: string | null) => {
      const cur = filterRef.current;
      if (slug === null) cur.clear();
      else if (cur.has(slug)) cur.delete(slug);
      else cur.add(slug);
      pendingPush.current = [...cur].sort().join(",");
      const qs = new URLSearchParams(window.location.search);
      if (cur.size === 0) qs.delete("d");
      else qs.set("d", pendingPush.current);
      router.replace(`${pathname}${qs.size > 0 ? `?${qs}` : ""}`, { scroll: false });
    },
    [pathname, router],
  );

  const visibleDivisions = useMemo(
    () =>
      selectedSlugs.size === 0
        ? divisions
        : divisions.filter((d) => selectedSlugs.has(d.slug)),
    [divisions, selectedSlugs],
  );
  const visibleIds = useMemo(() => new Set(visibleDivisions.map((d) => d.id)), [visibleDivisions]);
  const divisionNames = useMemo(
    () => Object.fromEntries(divisions.map((d) => [d.id, d.name])),
    [divisions],
  );

  // ------------------------------------------------------- round codes
  // Knockout round codes (2026-09-23, owner-approved): each bracket fixture's
  // short code ("QF", "WB2", "Q1", "E2") and round name, computed ONCE per
  // fixture list, plus the feed-label map with every bracket feeder's code
  // stamped on ("Winner of QF·3", "Winner of E·1"). Every card title on this
  // board — cards, move panel, conflicts, announcements, the AI console —
  // reads `feedLabels` below, so one map keeps them all saying the same thing.
  //
  // Read off `props.fixtures`, the second deliberate read of the raw list:
  // `useBoardActions` needs the coded map, so it cannot come from
  // `actions.board`, and it does not need to — a code depends only on
  // stage/round/lane/flags, which no optimistic move ever touches.
  const roundCodes = useMemo(
    () => boardRoundCodes(props.fixtures, stages, msg),
    [props.fixtures, stages, msg],
  );
  const feedLabels = useMemo(
    () => withRoundCodeRefs(props.fixtures, rawFeedLabels, roundCodes),
    [props.fixtures, rawFeedLabels, roundCodes],
  );

  // ------------------------------------------------------------- actions
  // The read of the raw server list that everything else is built on, spelled
  // out in full so it reads as a deliberate act rather than a convenient local.
  const actions = useBoardActions(divisions, props.fixtures, entrantNames, feedLabels, canEdit, props.realtimeCompetitionId, tz);

  // Whole-division freeze toggle (Jul3/03 §4) — same endpoint the History
  // panel uses, surfaced where organisers actually are when it matters.
  const toggleFreeze = useCallback(async () => {
    if (!single) return;
    try {
      await apiV1(`/api/v1/divisions/${single.id}/locks`, {
        method: "PATCH",
        json: { schedule_locked: !single.schedule_locked },
      });
      actions.setNotice(
        single.schedule_locked ? msg("board.freeze.unfrozen") : msg("board.freeze.frozen"),
      );
      router.refresh();
    } catch (err) {
      actions.setError(err instanceof Error ? err.message : msg("board.freeze.error"));
    }
  }, [single, actions, msg, router]);
  const board = useMemo(
    () => actions.board.filter((f) => visibleIds.has(f.division_id)),
    [actions.board, visibleIds],
  );

  // Competition-wide fixture id -> title, for a conflict badge's `details
  // .otherFixtureId` (C3, 2026-08-13 design amendment). Built from the FULL
  // board (`actions.board`, not the filtered `board` above): the other
  // fixture a conflict names can be on a day, or in a division, this render
  // has filtered out.
  const fixtureTitles = useMemo(
    () => Object.fromEntries(actions.board.map((f) => [f.id, cardTitle(f, entrantNames, feedLabels)])),
    [actions.board, entrantNames, feedLabels],
  );

  const scheduled = board.filter((f) => f.scheduled_at !== null);
  // `inBoardTray`: an untimed scheduled card, never a bye line (`bye_line` — a Swiss bye shell, W3 T3 X-SW-29; a
  // bracket's pre-award bye or a dead seat's tie, W4 X-SD-5): the server never places one (BYE_LINE_NOT_PLACEABLE).
  const unscheduled = board.filter(inBoardTray);

  // --------------------------------------------------- auto-schedule confirm
  // (#pins-ui, owner ruling 2026-08-12). BUILD moves any card not explicitly
  // protected, and a lock is the only thing an organiser has told it to
  // protect — so BUILD alone gets a confirm step when the STAGE it is about to
  // rebuild has a locked fixture. REFLOW and POLISH already honoured a lock
  // before #pins-in-build and nothing about their behaviour changed, so a
  // dialog on either would be pure friction over behaviour the organiser has
  // already seen.
  //
  // Scoped per STAGE, not per division: `buildAiBrief`'s `pinned` count (line
  // ~140) uses the SAME `f.schedule_locked` predicate but is division/whole-
  // board scoped, which is the wrong number on a competition board — this
  // run only ever touches ONE stage, so a count borrowed from a sibling
  // division would report locks this click cannot even reach.
  // ----------------------------------------------------------- action target
  // The toolbar used to render one Auto-schedule / Re-flow / Improve-times
  // triplet PER unfinished stage: a division with a league and a finals stage
  // put six solver buttons in the row, the two captions repeated verbatim under
  // each pair, and the row's length was a function of the format rather than of
  // anything the organiser had asked for. One action set now aims at one stage,
  // chosen here. Same filter the old `.map` used, so the selector offers exactly
  // the stages that used to get their own buttons.
  const runnableStages = useMemo(
    () => stages.filter((s) => s.status !== "complete" && visibleIds.has(s.division_id)),
    [stages, visibleIds],
  );
  // Comp board (several divisions on one board): a stage's NAME is not unique
  // across divisions ("League" exists in every division), so the pill row
  // used to disambiguate by baking the division into the label itself
  // ("Under 12s · League"). That made every pill as long as its division's
  // name, and a pill per stage per division pushed the solver buttons into a
  // ragged wrap. The comp board now shows ONE chip naming the target and a
  // menu behind it (StagePicker), grouped by division in the competition's
  // division order — same colour the legend already uses — so the stage
  // names stay bare and the disambiguation lives in a group header shown
  // once per division. Only the comp board consumes this; the division board
  // keeps its flat pill row.
  const stageGroups = useMemo(() => {
    const byDivision = new Map<string, typeof runnableStages>();
    for (const s of runnableStages) {
      const list = byDivision.get(s.division_id) ?? [];
      list.push(s);
      byDivision.set(s.division_id, list);
    }
    return divisions
      .filter((d) => byDivision.has(d.id))
      .map((d) => ({ divisionId: d.id, stages: byDivision.get(d.id)! }));
  }, [runnableStages, divisions]);
  const [pickedStageId, setPickedStageId] = useState<string | null>(null);
  // DERIVED, not synchronised by an effect. The division filter (URL-backed, so
  // it changes under a back button too) and a stage completing can each drop the
  // picked stage out of the list between renders; an effect that corrected the
  // state afterwards would leave one render — and any click inside it — aimed at
  // a stage this board can no longer run. Falling back to the first runnable
  // stage in the same expression that reads it means the aim is never stale by
  // even a frame, and `null` here means there is nothing to run at all.
  const activeStage =
    runnableStages.find((s) => s.id === pickedStageId) ?? runnableStages[0] ?? null;
  // ----------------------------------------------- always-confirm (2026-09-17)
  // Every solver action now confirms before it runs, naming what it will touch —
  // owner ask, superseding the #pins-ui "confirm only when a lock is at risk"
  // ruling above for these three buttons. One state covers all three: they
  // differ only in which fixtures a run counts as "moving".
  const [pendingAction, setPendingAction] = useState<
    | {
        kind: "build" | "reflow" | "polish";
        stageId: string;
        divisionId: string;
        locked: number;
        moving: number;
        /** Hand-timed matches of the stage that are not locked: the dialog says so when there are any. */
        handTimed: number;
      }
    // The whole-day shift confirms too (Advanced tools, 2026-12-06): `count` is what `bulkMove` will really move.
    | { kind: "shift"; day: string; minutes: -15 | 15; count: number }
    | null
  >(null);
  // The three solver actions share one dialog; the shift has its own, below it.
  const solverPending = pendingAction?.kind === "shift" ? null : pendingAction;
  // Auto-schedule's court choice (batch Task 12): the courts picked inside the confirmation while the division has none
  // and the organisation has several venues, and the state of saving them. Reset every time the confirmation opens.
  const [autoCourts, setAutoCourts] = useState<string[]>([]);
  // When the confirmation was opened: what "has the start passed" is measured against.
  const [autoOpenedAt, setAutoOpenedAt] = useState(0);
  const [autoSave, setAutoSave] = useState<{ saving: boolean; error: string | null }>({ saving: false, error: null });
  const shiftPending = pendingAction?.kind === "shift" ? pendingAction : null;
  const actionCounts = useCallback(
    (stageId: string, kind: "build" | "reflow" | "polish") => {
      const inStage = board.filter((f) => f.stage_id === stageId);
      const locked = inStage.filter((f) => f.schedule_locked).length;
      // BUILD/REFLOW can place or move any unlocked card, scheduled or not;
      // POLISH only tightens times on cards already on the board.
      const moving =
        kind === "polish"
          ? inStage.filter((f) => !f.schedule_locked && f.scheduled_at !== null).length
          : inStage.length - locked;
      return { locked, moving, handTimed: handTimedAtRisk(inStage, stageId) };
    },
    [board],
  );
  // The whole-day shift is the DIVISION board's only. `single` alone is not "the division board": a competition with
  // ONE division also has `single` set on its competition board. Only the competition page passes `competition`, so that
  // prop is what tells the two boards apart.
  const bulkDayTools = single !== null && !competition;
  // The id of "Whole day", which names the two shift buttons as one group.
  const wholeDayLabelId = useId();
  // Advanced's open state is the board's, not the toggle's: beside the schedule's tabs the toggle sits in the action bar and the body
  // on its own line under the whole row, two boxes apart. Held open while a failed run's note is up, so it is always seen (the note
  // sits inside, by the button).
  const [advancedOpen, toggleAdvanced] = useAdvancedToolsOpen(canEdit && activeStage !== null && Boolean(actions.autoIssue));
  const advancedBodyId = useId();
  /** The params of whichever run last populated `actions.lastRun`, so the
   *  infeasible escape hatch can repeat the SAME request with
   *  `ignore_locks: true` rather than silently switching solver. Reading it is
   *  always guarded behind `actions.lastRun` being non-null (the strip that
   *  renders the override button is itself gated on that), and every board
   *  write already clears `actions.lastRun` — so a pointer here that outlives
   *  its run is simply never read. */
  const [lastRunParams, setLastRunParams] = useState<{
    stageId: string;
    divisionId: string;
    onlyUnlocked: boolean;
    mode?: AutoScheduleMode;
  } | null>(null);
  const runAuto = useCallback(
    (
      stageId: string,
      divisionId: string,
      onlyUnlocked: boolean,
      mode?: AutoScheduleMode,
      ignoreLocks?: boolean,
    ) => {
      setLastRunParams({ stageId, divisionId, onlyUnlocked, mode });
      return actions.autoRun(stageId, divisionId, onlyUnlocked, mode, ignoreLocks);
    },
    [actions],
  );
  const [overridePending, setOverridePending] = useState(false);

  // ------------------------------------------------- why a run could not run
  // The auto run's own refusal is said beside its button; on a phone the bar
  // can sit below the fold, so it is brought into view when it appears.
  const courtsHref = useDirectoryHref("venues");
  const autoIssueRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (actions.autoIssue) autoIssueRef.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [actions.autoIssue]);

  // ------------------------------------------------------- AI proposal ghosts
  // The single division's current fixtures, enriched with the label bits a ghost
  // block and diff row show (§3). Built from the live board so the diff compares
  // against what is actually on screen. "Final" is a light heuristic (the sole
  // fixture in the last round); there is no junior signal in the board data.
  // THE division's live fixtures — one definition, deliberately.
  //
  // The AI console's brief (which prices the run), the repair scope it is
  // pre-armed with, and the ghost overlay must all describe the same board. They
  // used to be derived separately, and once a scoped repair started narrowing on
  // court and time, that divergence became a money bug: `aiBrief` read the
  // `fixtures` PROP while the repair scope read `actions.board`, which carries
  // the optimistic overrides a drag applies before the RSC refresh lands. A
  // fixture dragged into the scoped court was then quoted against a stale label
  // — and that under-quotes. Two consumers cannot disagree about one constant.
  const divBoardFixtures = useMemo(
    () => (single ? actions.board.filter((f) => f.division_id === single.id) : []),
    [single, actions.board],
  );

  // Live brief inputs for the AI console (pre-flight card + chip pickers +
  // the confirm card's price), derived from data the board already holds.
  const aiBrief = useMemo<AiBriefContext>(
    () =>
      buildAiBrief({
        cfg,
        divisions,
        boardFixtures: actions.board,
        activeEntrantCounts,
        entrantNames,
      }),
    [cfg, divisions, actions.board, entrantNames, activeEntrantCounts],
  );

  // The fixtures a proposal is diffed and ghosted against: THE division's on a
  // division board, and the WHOLE board's on a competition board — a joint
  // proposal spans every selected division, so narrowing to one would leave
  // most of its ghosts without a code or a matchup.
  const aiFixtures = useMemo<AiConsoleFixture[]>(
    // Fix round 1, finding #4: this file's own `msg` (line 441, useMsg()-
    // bound) — the same real, localized lookup schedule-board.tsx's own
    // card render already passes to cardTitle() at lines 839/852/1681.
    // consoleFixtures() previously left this 4th argument off entirely, so
    // cardTitle() fell through to ITS default (client-safe English),
    // regardless of the org/viewer's own locale — feeding five AI-console
    // surfaces (ai-competition-console, ai-diff-panel, ai-officials-review,
    // ai-review-panel) and the board ghost block English-only.
    () => consoleFixtures(single ? divBoardFixtures : actions.board, entrantNames, feedLabels, msg, roundCodes),
    [single, divBoardFixtures, actions.board, entrantNames, feedLabels, msg, roundCodes],
  );

  // The joint console's per-division inputs. Derived here (not in the console)
  // so the money numbers come from the same live board every other consumer
  // reads, and from the same `aiPricingInputs` the division brief uses.
  const jointDivisions = useMemo<JointDivision[]>(
    () =>
      jointDivisionsFor(
        divisions,
        actions.board,
        activeEntrantCounts,
        competition?.divisionSettings ?? {},
      ),
    [divisions, actions.board, activeEntrantCounts, competition?.divisionSettings],
  );

  // ------------------------------------------------------- repair nudge (T16)
  // Client-derived disruptions over the LIVE board + config — a blackout a slot
  // now sits in, a court removed from settings, a match outside the play windows,
  // a postponed match still holding a slot. Zero server calls; the amber banner
  // and the console's repair scope both read this.
  const disruptions = useDisruptionSignals(divBoardFixtures, cfg);
  // The repair nudge is a PER-DIVISION affordance: it opens the division console
  // pre-armed with a repair scope, and the joint console has no repair mode. It
  // is gated on the launch button's own gates (role + flag, via aiAvailable) and
  // the paid read, so the nudge never opens a console that is not usable — and
  // it stays off on a competition board by construction, because
  // `divBoardFixtures` is empty when there is no single division, so
  // `disruptions.fixtureIds` is too. It also hides while the console is open.
  const showRepairBanner =
    aiAvailable && aiAllowed && !aiOpen && disruptions.fixtureIds.length > 0;
  // "Shown" fires once per board load, the first time the organiser can SEE the
  // banner: it lives inside the Advanced panel (owner, 2026-12-15), whose body is
  // mounted only while open, so the banner calls this on mount. The ref lives on
  // the board (which persists across the panel and the console opening and
  // closing) so neither ever re-fires it.
  const repairShownRef = useRef(false);
  const onRepairShown = useCallback(() => {
    if (repairShownRef.current) return;
    repairShownRef.current = true;
    track(EVENTS.AI_REPAIR_NUDGE_SHOWN, {
      division_id: single?.id,
      count: disruptions.fixtureIds.length,
    });
  }, [single, disruptions.fixtureIds.length]);
  // The nudge's CTA: arm the scope, then open the console (batched → it mounts
  // already carrying prefillRepair). The click event fires inside the banner.
  const openRepair = useCallback(() => {
    setAiRepairScope(disruptions.scope);
    setAiOpen(true);
  }, [disruptions.scope]);

  // Ghost blocks for the whole proposal, positioned by the PROPOSED slot and
  // toned by diff bucket (blocking wins). Unscheduled (dropped) fixtures are not
  // in the proposal, so they simply leave the grid — they live in the diff list.
  const ghosts = useMemo<GhostBlock[] | null>(
    () => (aiProposal ? ghostBlocks(aiProposal, aiFixtures, divisionNames, pulseIds) : null),
    [aiProposal, aiFixtures, divisionNames, pulseIds],
  );

  // ------------------------------------------------------- density modes
  // Not copied out of storage by an effect any more (ESLint L3): the pick made
  // here, else the saved one, else the default — Agenda on a phone and for
  // ≥8 divisions (v3/04 §2), the Board otherwise. Storage and the viewport are
  // read through `useSyncExternalStore`, whose SERVER snapshots ("nothing
  // saved", "not narrow", not hydrated) make the server and hydration renders
  // agree on the Board; the saved / phone density lands on the render after
  // hydration.
  //
  // The DEFAULT is decided at those moments only — after hydration and when
  // the division count changes (the old effect's own triggers) — never live
  // on resize: a Board the organiser is looking at must not turn into an
  // Agenda because the window narrowed (schedule-datetime-ux.spec.ts resizes
  // 1280 → 375 and still expects the board table). And, as before, it only
  // ever moves TO Agenda; a count dropping below 8 keeps what is shown.
  const savedDensity = useLocalStorageItem(DENSITY_STORAGE_KEY);
  const narrow = useMediaQuery("(max-width: 640px)");
  // A phone is below Tailwind's `md`. `false` on the server and while hydrating, so the first render is the desktop one: Lock and
  // Print are in the row, hidden below md by CSS (`max-md:hidden`), and only after hydration on a phone do they move inside Advanced.
  const phone = useMediaQuery("(max-width: 767.98px)");
  const hydrated = useHydrated();
  const [pickedDensity, setPickedDensity] = useState<Density | null>(null);
  const [autoDensity, setAutoDensity] = useState<Density>("board");
  // The initial seed is the not-yet-hydrated one, so the server and hydration
  // renders never decide (they match it); the first decision is the render
  // after hydration, or the first render of a client-side mount.
  const densitySeed = `${hydrated}|${divisions.length}`;
  const [densitySeededFor, setDensitySeededFor] = useState(() => `false|${divisions.length}`);
  if (densitySeededFor !== densitySeed) {
    setDensitySeededFor(densitySeed);
    if (narrow || divisions.length >= 8) setAutoDensity("agenda");
  }
  const density: Density =
    pickedDensity ??
    (savedDensity === "board" || savedDensity === "agenda" || savedDensity === "lanes"
      ? savedDensity
      : autoDensity);
  const [view, setView] = useState<"day" | "week">("day");
  const pickDensity = useCallback((d: Density) => {
    setPickedDensity(d);
    // A density that cannot be REMEMBERED (Safari private mode) still switches.
    writeLocalStorageItem(DENSITY_STORAGE_KEY, d);
  }, []);
  // The grid's row size (5, 10, 15 or 30 minutes), remembered on this device.
  const [rowMinutes, pickRowMinutes] = useRowMinutes();

  // ------------------------------------------------------------ day tabs
  const competitionStartDay = useMemo(() => startDayOf(competitionStart, tz), [competitionStart, tz]);
  const days = useMemo(() => {
    const set = new Set(scheduled.map((f) => dayKey(f.scheduled_at as string, tz)));
    // A proposal may place fixtures on days the board has none yet.
    for (const g of ghosts ?? []) set.add(dayKey(new Date(g.at).toISOString(), tz));
    if (set.size === 0 && cfg.startAt) set.add(dayKey(cfg.startAt, tz));
    // An empty board opens on the competition's first day (`openingDay`), so that day has to be one of the board's own: a
    // tab that is not in the list is never re-derived when the list changes (below), and the board would keep showing an
    // empty day after Auto-schedule filled the others.
    if (set.size === 0 && competitionStartDay) set.add(competitionStartDay);
    if (set.size === 0) set.add(dayKey(new Date(), tz));
    return [...set].sort();
  }, [scheduled, ghosts, cfg.startAt, competitionStartDay, tz]);
  // The days that hold a match: `openingDay`'s first two steps. Ghosts are a proposal, not a match.
  const matchDays = useMemo(() => [...new Set(scheduled.map((f) => dayKey(f.scheduled_at as string, tz)))].sort(), [scheduled, tz]);
  /**
   * The selected day tab, and the day LIST it was selected against.
   *
   * `useState(days[0])` alone pinned the tab at whatever the board showed on
   * FIRST render, and `if (!day)` could never unpin it because the pinned value
   * is a non-empty string. On an empty board `days` is `[startAt]` (or today),
   * so an Auto-schedule that places the matches on any other day left `day`
   * pointing at a date the board no longer has: `dayFixtures` filters to
   * nothing and the organiser reads an EMPTY grid over a board that is in fact
   * fully scheduled. It never self-corrected, because nothing downstream of the
   * RSC refresh looks at the tab again.
   *
   * So the tab is a DEFAULT rather than a pin: it is re-derived when the day
   * list itself changes and the current tab has fallen out of it. The list is
   * compared BY VALUE — `days` is a fresh array on every render (`scheduled` is
   * a `filter` over `board`), so an identity check would re-derive constantly
   * and fight the ± day arrows below, which deliberately step onto empty days
   * that are NOT in `days`. Those stay untouched: paging to an empty day does
   * not change the list, so nothing snaps back. Render-time state adjustment,
   * the same "derive from props" pattern `useBoardActions` uses for overrides —
   * no effect cascade, and the corrected tab renders in this same pass.
   */
  const daysKey = days.join(",");
  const [seenDaysKey, setSeenDaysKey] = useState(daysKey);
  const [day, setDay] = useState<string>(days[0] as string);
  if (seenDaysKey !== daysKey) {
    setSeenDaysKey(daysKey);
    // Re-derive only a tab that FELL OUT of the list — it was showing a day the
    // board no longer has. A tab that was not in the PREVIOUS list either is
    // where the organiser deliberately navigated with the ± arrows, and an
    // unrelated change to the list (an AI proposal's ghosts arriving or
    // clearing, another organiser's card landing on a new date) is no reason to
    // yank them off it. Testing `!days.includes(day)` alone could not tell the
    // two apart: it is true of a scrubbed empty day before the list moved as
    // well as after.
    const wasListed = seenDaysKey.split(",").includes(day);
    if (wasListed && !days.includes(day)) setDay(days[0] as string);
  } else if (!day) {
    setDay(days[0] as string);
  }
  // The FIRST choice of day (batch Task 14, #94): today when today has a match. Today is not known while the server
  // renders and the page hydrates (`useToday`), so the board first opens on `days[0]` as it always did and moves once,
  // on the render after, and only if nobody has picked a day in between. Every later change of day is the rules above.
  const today = useToday(tz);
  const [openingChosen, setOpeningChosen] = useState(false);
  if (!openingChosen && today !== null) {
    setOpeningChosen(true);
    const opening = openingDay({
      matchDays,
      divisionStart: startDayOf(cfg.startAt, tz),
      competitionStart: competitionStartDay,
      today,
    });
    if (day === days[0] && opening !== day) setDay(opening);
  }

  // Week view spans the division's own schedule dates first, then the
  // competition dates, then the scheduled fixtures' range — min four days.
  const weekDays = useMemo(() => {
    const keys = scheduled.map((f) => dayKey(f.scheduled_at as string, tz)).sort();
    const start =
      (cfg.startAt && dayKey(cfg.startAt, tz)) ||
      competitionStartDay ||
      keys[0] ||
      dayKey(new Date(), tz);
    const candidatesEnd = [
      cfg.endAt ? dayKey(cfg.endAt, tz) : null,
      startDayOf(competitionEnd, tz),
      keys[keys.length - 1] ?? null,
    ].filter((k): k is string => k !== null && k >= start).sort();
    let end = candidatesEnd[candidatesEnd.length - 1] ?? start;
    const minEnd = addDaysKey(start, 3);
    if (end < minEnd) end = minEnd;
    const out: string[] = [];
    for (let d = start; d <= end && out.length < 90; d = addDaysKey(d, 1)) out.push(d);
    return out;
  }, [scheduled, competitionStartDay, competitionEnd, cfg.startAt, cfg.endAt, tz]);

  // Courts: configured list plus anything already used on the board or proposed
  // by a ghost, so a proposal's court always has a column. Pure/exported (see
  // `boardCourtColumns` above) so its id-only invariant is unit-tested directly.
  const courts = useMemo(
    () => boardCourtColumns(cfg.courts, scheduled, ghosts),
    [cfg.courts, scheduled, ghosts],
  );

  // P9 scope item 5: `courts` above is keyed by whatever `cfg.courts` holds
  // (real ids since P9 pass 1) — never safe to render RAW to an organiser.
  // This is the id -> name lookup MovePanel's dropdown resolves through;
  // built from `venues` (threaded down from the page, same as
  // SettingsPanel's own court picker below) rather than from any per-fixture
  // field, so it also names a configured-but-not-yet-scheduled court.
  //
  // P9 pass 4d: the owner hit a live board rendering THREE columns as
  // "TENNIS COURT 1", "TENNIS COURT 3", "TENNIS COURT 3" — two DIFFERENT
  // venues each named a court "Tennis Court 3" (legal: P8's uniqueness is
  // per-venue). The old body here (`map[c.id] = c.name`) never qualified a
  // colliding name, so two real columns silently rendered identical text.
  // `resolveCourtNames` reuses `buildCourtDirectory` — the SAME "Name
  // (Venue)" rule pass 3d already shipped for the AI pack — rather than a
  // second implementation of "is this name ambiguous".
  const courtNamesById = useMemo(() => resolveCourtNames(venues), [venues]);

  // ------------------------------------------- Auto-schedule's summary (Task 12)
  // What the confirmation says the run will use, read for the division being scheduled. On the competition board that is
  // NOT the board's `settings` (the first division's, with everyone's courts joined): each division's own row comes from
  // `competition.divisionSettings`. The division board has no `competition`, and its `settings` IS the division's.
  const venueCount = useMemo(() => courtGroups(venues).length, [venues]);
  const usableCourtIds = useMemo(() => new Set(courtGroups(venues).flatMap((g) => g.courts.map((c) => c.id))), [venues]);
  const autoCourtLimit = constraintsAllowed ? undefined : 1;
  const autoSummaryOf = (divisionId: string, stageId: string) => {
    const own = competition?.divisionSettings[divisionId];
    const stored = own?.courts ?? cfg.courts;
    // The server leaves an archived court (or venue) out of the run, so it is not listed as used.
    const usable = stored.filter((id) => usableCourtIds.has(id));
    const needsChoice = needsCourtChoice({ pickedCourtIds: usable, venueCount });
    const startAt = own ? (own.startAt ?? null) : (cfg.startAt ?? null);
    return {
      // Every stored court archived, and no choice to offer: name them rather than claim "all courts".
      courtNames: (usable.length > 0 ? usable : stored).map((id) => courtNamesById[id] ?? msg("courtPicker.unknownCourt")),
      // A start that has passed is not used: the server begins at the next free time from now (`autoStartFloor`).
      startAt: startAt !== null && Date.parse(startAt) < autoOpenedAt ? null : startAt,
      tz: own?.tz ?? settings.tz,
      // The run is of ONE stage: the length that stage plays at (its own, else the division's).
      matchMinutes: matchLengths({
        matchMinutes: own?.matchMinutes ?? cfg.matchMinutes,
        stageMatchMinutes: own ? own.stageMatchMinutes : cfg.stageMatchMinutes,
      }).of(stageId),
      needsChoice,
      noCourts: usableCourtIds.size === 0 && stored.length === 0,
      settingsHref: divisionTabHref(pathname, divisions.find((d) => d.id === divisionId)?.slug, "settings"),
      courtsHref: divisionTabHref(pathname, divisions.find((d) => d.id === divisionId)?.slug, "courts"),
    };
  };
  const autoSummary = solverPending?.kind === "build" ? autoSummaryOf(solverPending.divisionId, solverPending.stageId) : null;
  // Confirming a choice saves the courts, THEN runs. A save that fails runs nothing and says so inside the dialog, which
  // stays open. A run that fails after the save leaves the courts saved, and says that too, in front of the reason the
  // run gave: a cooldown or a stale board puts its reason in this same notice line.
  const saveCourtsThenRun = async (p: { stageId: string; divisionId: string }, courtIds: string[]) => {
    const venuesWord = venueWords(msg, venueNounOf(venueCap)).plural;
    setAutoSave({ saving: true, error: null });
    try {
      // The division's own config, read now: this board's `settings` can be another division's, and the PUT replaces the
      // whole config, so spreading the wrong one would overwrite that division's start and match length.
      const current = await apiV1<{ config: Record<string, unknown> }>(`/api/v1/divisions/${p.divisionId}/schedule-settings`);
      await apiV1(`/api/v1/divisions/${p.divisionId}/schedule-settings`, {
        method: "PUT",
        json: { config: { ...current.config, courts: courtIds } },
      });
    } catch (err) {
      const why = settingsErrorText(err, locale, "");
      setAutoSave({
        saving: false,
        error: `${msg("board.autoSummary.saveFailed", { venues: venuesWord })}${why === "" ? "" : ` ${why}`}`,
      });
      return;
    }
    setAutoSave({ saving: false, error: null });
    setPendingAction(null);
    const applied = await runAuto(p.stageId, p.divisionId, false);
    if (applied === false) {
      router.refresh();
      const saved = msg("board.autoSummary.savedNotRun", { venues: venuesWord });
      actions.setNotice((reason) => (reason === null ? saved : `${saved} ${reason}`));
    }
  };

  // ------------------------------------------- pick-then-place (gap 11)
  const [pickedId, setPickedId] = useState<string | null>(null);
  const [announce, setAnnounce] = useState("");
  const pickedFixture = pickedId !== null ? (board.find((f) => f.id === pickedId) ?? null) : null;
  // Filtered away / refreshed: drop the pick in the same render that notices
  // (React's "adjust state during render"), not one effect later.
  if (pickedId && !pickedFixture) setPickedId(null);

  const pick = useCallback(
    (fixtureId: string) => {
      setPickedId((cur) => {
        const next = cur === fixtureId ? null : fixtureId;
        const f = actions.board.find((x) => x.id === fixtureId);
        if (next && f) {
          setAnnounce(msg("board.announce.picked", { title: cardTitle(f, entrantNames, feedLabels, msg) }));
        } else {
          setAnnounce(msg("board.announce.cancelled"));
        }
        return next;
      });
    },
    [actions.board, entrantNames, feedLabels, msg],
  );

  const place = useCallback(
    async (atIso: string, court: string | null, lock = false) => {
      if (!pickedFixture) return;
      const title = cardTitle(pickedFixture, entrantNames, feedLabels, msg);
      const ok = await actions.moveCard(pickedFixture.id, atIso, court, lock ? { lock: true } : undefined);
      if (ok) {
        setPickedId(null);
        setAnnounce(
          court
            ? msg("board.announce.scheduledCourt", { title, time: timeLabel(atIso, tz), court })
            : msg("board.announce.scheduledNoCourt", { title, time: timeLabel(atIso, tz) }),
        );
      }
    },
    [actions, entrantNames, feedLabels, msg, pickedFixture, tz],
  );

  // Take the picked card off the board. Deliberately NOT `place(null, null)`:
  // `place` types its instant as a non-null string and announces a time, and
  // the MovePanel call site coerces a null `when` to `new Date()` — which is
  // exactly why the board could not unplace before this. `moveCard` has always
  // accepted nulls for both, and `PatchFixture` marks both `.nullable()`, so
  // nothing below the console needed changing. The guards this inherits are
  // `moveCard`'s own: `canEdit`, a fixture still at `scheduled` (so a decided
  // one refuses here exactly as it refuses a move), plus the freeze, the scope
  // lock and `expected_seq` on the server.
  const unplace = useCallback(async () => {
    if (!pickedFixture) return;
    const title = cardTitle(pickedFixture, entrantNames, feedLabels, msg);
    const ok = await actions.moveCard(pickedFixture.id, null, null);
    if (ok) {
      setPickedId(null);
      setAnnounce(msg("board.announce.removed", { title }));
    }
  }, [actions, entrantNames, feedLabels, msg, pickedFixture]);

  // Esc anywhere cancels the pick.
  useEffect(() => {
    if (!pickedId) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setPickedId(null);
        setAnnounce(msg("board.announce.cancelled"));
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // `msg` re-subscribes the listener on a copy-catalog change, so the
    // cancel is announced in the board's current language, not the old one.
  }, [pickedId, msg]);

  // ------------------------------------------------- conflicts panel
  const visibleConflicts = useMemo(
    () => actions.conflicts.filter((c) => board.some((f) => f.id === c.fixture_id)),
    [actions.conflicts, board],
  );
  const [panelOpen, setPanelOpen] = useState(false);

  // ------------------------------------------------- full screen (board/board-fullscreen.tsx)
  // The panels Escape closes that the page cannot see as dialogs, topmost first: the AI console (mounted after the conflicts panel, so
  // painted over it), then the conflicts panel. While one is open, Escape anywhere closes it and the board stays full screen. A picked
  // card is not here: it always has the Move panel open, a dialog, which closes itself first.
  // The AI console's close: the division console's own `onClose`. Closing the joint console with it also clears the repair scope, which
  // only the division console reads.
  const closeAi = () => {
    setAiOpen(false);
    setAiProposal(null);
    setAiRepairScope(null);
  };
  const {
    on: fullscreenOn,
    toggle: toggleFullscreen,
    rootRef: boardRootRef,
    toggleRef: fullscreenToggleRef,
  } = useBoardFullscreen([aiOpen ? closeAi : null, panelOpen ? () => setPanelOpen(false) : null]);

  // ------------------------------------------------- publish / start gate
  // Both buttons POST an action the server may refuse (#230 item 2 follow-up):
  // warnings are a question, blocking conflicts are a report. The refusal is
  // held here — path and copy included — so "Publish anyway" re-sends the SAME
  // action rather than assuming it was publish.
  //
  // TWO SCOPES, ONE DIALOG. `division` is the original: one division, one
  // endpoint, re-sent verbatim on "Publish anyway". `competition` is the
  // "Publish all" banner's — a single gate covering every division the
  // competition-wide publish could not release without an acknowledgement, so
  // it carries their NAMES instead of a path (the endpoint is the same one for
  // the whole set). Discriminated rather than overloading `path` with a
  // sentinel: the confirm handler has to branch on which call to re-send, and a
  // magic string would make that branch a string comparison nobody can typecheck.
  const [gate, setGate] = useState<
    | (GateRefusal & { scope: "division"; action: GateAction; path: string; done: string })
    | (GateRefusal & { scope: "competition"; action: "publish"; divisionNames: string[] })
    | null
  >(null);
  // The question before anything goes to players (#100): one dialog for the division's Publish and for "Publish all".
  const [publishAsk, setPublishAsk] = useState<PublishAsk | null>(null);
  const runGated = useCallback(
    async (action: GateAction, path: string, done: string, acknowledge = false) => {
      const refused = await actions.act(path, done, acknowledge);
      // Re-opened rather than closed on a second refusal: an organiser who
      // acknowledges warnings while another organiser drags a card into a court
      // clash must be told THAT, not silently dropped back onto the board.
      setGate(refused ? { ...refused, scope: "division", action, path, done } : null);
    },
    [actions],
  );

  // ------------------------------------------- competition-wide publish (all)
  // The answer itself lives in `useBoardActions` beside `notice`/`error`/
  // `lastRun` — it is the same kind of transient receipt, and every other
  // write on this board clears it, so a division cannot go on being reported
  // as blocked after the organiser has fixed the clash on the grid.
  const runPublishAll = useCallback(
    async (acknowledge = false) => {
      const competitionId = competition?.id;
      // `shouldShowUnreleasedBanner` already refuses to render the control
      // without one; this is the type narrowing, not a second policy.
      if (!competitionId) return;
      const out = await actions.publishAll(competitionId, acknowledge, props.competitionVisibility);
      if (!out) return;
      const { needsAck } = partitionPublishOutcome(out.results);
      // ONE gate for the whole set — never one dialog per division, which on a
      // nine-division board would be nine sheets to dismiss in a row.
      //
      // Not re-opened after an acknowledgement, unlike the single-division path
      // above. There the second refusal can be a DIFFERENT, blocking one that
      // the organiser has not seen; here every outcome — including a division
      // that somehow still wants acknowledging — is already written into the
      // banner's own report, so re-opening would be the identical dialog with
      // no new information in it, once per press, for ever.
      setGate(
        !acknowledge && needsAck.length > 0
          ? {
              scope: "competition",
              kind: "warnings",
              action: "publish",
              conflicts: needsAck.flatMap((r) => r.refusal?.conflicts ?? []),
              divisionNames: needsAck.map((r) => r.name),
            }
          : null,
      );
    },
    [actions, competition?.id, props.competitionVisibility],
  );

  const [highlightId, setHighlightId] = useState<string | null>(null);
  const highlightTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const jumpTo = useCallback(
    (fixtureId: string) => {
      const f = actions.board.find((x) => x.id === fixtureId);
      if (!f) return;
      if (f.scheduled_at !== null) setDay(dayKey(f.scheduled_at as string, tz));
      setPanelOpen(false);
      setHighlightId(fixtureId);
      if (highlightTimer.current) clearTimeout(highlightTimer.current);
      highlightTimer.current = setTimeout(() => setHighlightId(null), 2500);
      requestAnimationFrame(() => {
        document
          .querySelector(`[data-fixture-id="${fixtureId}"]`)
          ?.scrollIntoView({ block: "center", behavior: "smooth" });
      });
    },
    [actions.board, tz],
  );

  // ------------------------------------------------------------ grid math
  // THE ROW SIZE IS THE ORGANISER'S, NOT THE SOLVER'S (exact times, Task 6). Rows are `rowMinutes` long (5, 10, 15 or 30) and a match is
  // drawn at the minute it really starts for the minutes it really lasts, so a hand-set 09:07 sits 7 minutes into its row. This used to
  // be `gridStepMinutes(match, gap)`, the solver's own lattice, which drew one row per solver slot and filed a 09:07 start into the 09:00
  // row. The solver's step is still the solver's (`gridStepMinutes` is not read here).
  //
  // `cfg` is a stored JSONB blob, so a legacy row can be missing the length outright. The occupancy math below needs a real number: one
  // `NaN` there makes `gridTo` NaN, `daySlots` returns zero rows, and the organiser gets a blank grid over a fully scheduled board with
  // no error anywhere.
  const matchMinutes = Number.isFinite(cfg.matchMinutes) && cfg.matchMinutes > 0 ? cfg.matchMinutes : rowMinutes;
  // One match's length, by ITS division: on the competition board `settings`/`cfg` are the first division's, so reading `matchMinutes` for
  // every card drew a 40-minute division's matches at a 20-minute division's height. The division board has no `competition`, and there
  // `matchMinutes` already is the division's.
  // From every fixture, not the division-filtered `board`: a ghost for a filtered-out division still has its own length.
  // A stage can have a length of its own (`stageMatchMinutes`, the settings panel's "Different length for a stage"): this ONE seam draws
  // every card (cards, the drag's drop fit, the grid's span), so a stage's length is read here and nowhere else on the board.
  const fixtureById = new Map(actions.board.map((f) => [f.id, f]));
  const lengthOfFixture = (id: string): number => {
    const f = fixtureById.get(id);
    const own = competition?.divisionSettings[f?.division_id ?? ""];
    const division = own ? own.matchMinutes : matchMinutes;
    const base = Number.isFinite(division) && division > 0 ? division : matchMinutes;
    return matchLengths({ matchMinutes: base, stageMatchMinutes: own ? own.stageMatchMinutes : cfg.stageMatchMinutes }).of(f?.stage_id ?? "");
  };
  const dayFixtures = scheduled.filter((f) => dayKey(f.scheduled_at as string, tz) === day);
  // Ghosts on this day drive the grid layout while a proposal is on screen.
  const dayGhosts = ghosts ? ghosts.filter((g) => dayKey(new Date(g.at).toISOString(), tz) === day) : null;
  // The grid's default span is 08:00 to 22:00 on the organisation's wall clock, so a drop on the "09:00" row stores 09:00 there.
  const { from: dayStartDefault, to: dayEndDefault } = boardDayBounds(day, tz);
  const times = dayGhosts
    ? dayGhosts.map((g) => g.at)
    : dayFixtures.map((f) => new Date(f.scheduled_at as string).getTime());
  // The first row starts on a row line measured from 08:00, so rows read :00, :15, :30 whatever minute the earliest match starts on.
  const gridFrom = snapToRow(times.length > 0 ? Math.min(...times, dayStartDefault) : dayStartDefault, dayStartDefault, rowMinutes);
  // Never past the day's own end: a match that runs over midnight is drawn up to it and no further (it is not drawn again on the next day).
  const gridTo = Math.min(
    times.length > 0
      ? Math.max(
          ...(dayGhosts ? dayGhosts.map((g) => g.at + lengthOfFixture(g.id) * MIN) : dayFixtures.map((f) => new Date(f.scheduled_at as string).getTime() + lengthOfFixture(f.id) * MIN)),
          Math.min(dayEndDefault, gridFrom + 8 * 60 * MIN),
        )
      : dayEndDefault,
    boardDayEnd(day, tz),
  );
  const slots = daySlots(gridFrom, gridTo, rowMinutes);

  // What the whole-day shift will move on the day shown: `bulkMove` reads the full board, so this does too.
  const shiftCount = dayMoveCount(actions.board, day, tz);
  // Of the day the open dialog names, not the day shown behind it.
  const lockedOnDay = actions.board.filter(
    (f) => f.schedule_locked && f.scheduled_at !== null && dayKey(f.scheduled_at, tz) === shiftPending?.day && boardMovable(f),
  ).length;

  // Auto-schedule's button, first in the Advanced panel's joined group, whatever the stage holds.
  // #465: every action carries a stable id. Not tidiness — `board.autoSchedule`
  // is a translated label, and a text selector for it stops meaning the same
  // thing in any locale but English.
  const autoButton = activeStage ? (
    <button
      type="button"
      data-testid="schedule-auto"
      disabled={actions.busy}
      onClick={() => {
        // A fresh question every time: nothing carried over from the last time it was opened.
        setAutoCourts([]);
        setAutoOpenedAt(Date.now());
        setAutoSave({ saving: false, error: null });
        setPendingAction({
          kind: "build",
          stageId: activeStage.id,
          divisionId: activeStage.division_id,
          ...actionCounts(activeStage.id, "build"),
        });
      }}
      className="btn btn-primary relative min-h-11 rounded-r-none px-3 py-1.5 text-xs focus-visible:z-10 max-md:grow max-md:basis-0 max-md:max-w-max"
      title={msg("board.autoScheduleTitle")}
    >
      {msg("board.autoSchedule")}
    </button>
  ) : null;

  // Lock the whole schedule (Jul3/03 §4), surfaced on the board itself — single-division boards only; the competition board locks per
  // division on each division's own page. One function, so the lifecycle row and a phone's Advanced panel draw the SAME button, and
  // only one of them is ever in the page. `inRow` carries `max-md:hidden`: before hydration the row is what is drawn, and on a phone
  // it must not flash there. A LOCKED schedule keeps the button in the row at every width: it is the only mark that says why nothing
  // can be moved, so it may not hide inside a closed panel.
  // Words (owner, 2026-12-15, option A): in the row a lock icon and "Lock" ("Locked", amber, once locked); inside Advanced on a phone the
  // full name with the icon. The full name is always the tooltip and the accessible name; when locked it says the press unlocks.
  const locked = single?.schedule_locked ?? false;
  const lockControl = (inRow: boolean) => {
    if (!(canEdit && single)) return null;
    const fullName = locked ? msg("board.frozenAria") : msg("board.freezeBtn");
    return (
      <button
        type="button"
        data-testid="board-freeze"
        disabled={actions.busy}
        onClick={() => void toggleFreeze()}
        aria-label={fullName}
        title={fullName}
        className={`btn ${TOOLBAR_BUTTON_SIZE}${inRow && !locked ? " max-md:hidden" : ""} ${
          locked ? "border border-amber-300 bg-amber-50 text-amber-800" : "btn-ghost"
        }`}
      >
        <Lock aria-hidden className="h-4 w-4 shrink-0" />
        {locked ? msg("board.frozenBtn") : inRow ? msg("board.lockShort") : msg("board.freezeBtn")}
      </button>
    );
  };
  // Print scoring QR sheets: a button that opens the choices in a pop-up (`print-scorer-sheets.tsx`). Same placement rule as Lock; the
  // row's copy is the short one, a phone's Advanced copy keeps the full name.
  const printControl = (inRow: boolean) =>
    printSheets ? (
      <PrintScorerSheets
        {...printSheets}
        short={inRow}
        triggerClassName={`btn btn-ghost ${TOOLBAR_BUTTON_SIZE}${inRow ? " max-md:hidden" : ""}`}
      />
    ) : null;
  // The Publish button's own conditions, read by the button and by the help beside it, so the help never names a button that is not there.
  const publishShown = Boolean(
    canEdit && single && single.status !== "active" && single.status !== "completed",
  );
  // What Advanced holds on a phone besides the tools that move matches: Lock and Print, which move nothing.
  const phoneLock = phone && !locked && canEdit && Boolean(single);
  const phoneOnlyTools = phoneLock || (phone && printOffered(printSheets));
  // The tools the Advanced warning is true of.
  const movingTools = Boolean(
    (canEdit && activeStage) || aiAvailable || (canEdit && bulkDayTools && density === "board" && view === "day"),
  );

  // Full screen, grid of one day: the grid and tray take every pixel the controls above them leave, the grid scrolling inside
  // itself. The other views just scroll in the cover.
  const fill = fullscreenOn && density === "board" && view === "day";

  // Whether the board offers Advanced at all, and its body: drawn by the toggle in the bar off the tabs' row, and as the tabs' row's
  // last item beside them (`tabs`), so that opening it never widens the bar past the tabs' line.
  const advancedShown = movingTools || phoneOnlyTools;
  const advancedBody = advancedShown ? (
    <AdvancedToolsPanel
      id={advancedBodyId}
      open={advancedOpen}
      warning={msg("board.advanced.warning")}
      // A phone user who may only print still reaches Advanced, but is not warned about tools that are not there.
      warned={movingTools}
      plain={
        phoneOnlyTools ? (
          <>
            {phoneLock && lockControl(false)}
            {printControl(false)}
          </>
        ) : null
      }
    >
      {/* Repair nudge (Task 16): the amber line sits inside the panel, above the
          tools, so the toolbar stays calm; it neither opens the panel nor puts
          a count on its button (owner, 2026-12-15). Its CTA opens the console in
          repair mode pre-scoped to the disruptions. */}
      {showRepairBanner && single && (
        <div className="basis-full">
          <AiRepairBanner
            count={disruptions.fixtureIds.length}
            divisionId={single.id}
            onFix={openRepair}
            onShown={onRepairShown}
          />
        </div>
      )}
      {canEdit && activeStage && (
        /* The three solver actions, joined into one control and ordered by
           how much of the board each disturbs: rebuild everything, then
           fix only what clashes, then tighten the times already there.
           `min-h-11` on all three: `py-1.5 text-xs` alone renders a 28px
           control, well under the 44px touch target, and these are the
           primary actions of the surface, so the floor holds at every
           width (#349).

           The group says out loud which stage it is pointed at. The
           selector beside it carries the same fact visually; this is the
           one an organiser gets by hovering the thing they are about to
           click, and it is why the buttons themselves can stay short.

           Below md the group may WRAP: its longest words (Spanish:
           "automáticamente", "desbloqueados") sum wider than a 320
           column, and an unwrappable group ran 20px past the viewport
           (e2e run 36127251596). Each button grows from a zero basis, so
           a line breaks on min-content: one row whenever the words fit,
           two only when they cannot, never a word split. `max-w-max` caps
           each at its natural width, so a width where the row already fits
           lays out as before. md and up is untouched. */
        <div
          className="isolate inline-flex max-md:max-w-full max-md:flex-wrap"
          // Gated on the DIVISION's stage count, not on how many can still
          // run: the surface names its target whenever there is more than one
          // stage to confuse it with, which is the rule the old interpolated
          // label followed.
          title={stages.length > 1 ? msg("board.actionTarget", { name: activeStage.name }) : undefined}
        >
          {autoButton}
          <button
            type="button"
            data-testid="schedule-reflow"
            disabled={actions.busy}
            onClick={() =>
              setPendingAction({
                kind: "reflow",
                stageId: activeStage.id,
                divisionId: activeStage.division_id,
                ...actionCounts(activeStage.id, "reflow"),
              })
            }
            className="btn btn-ghost relative -ml-px min-h-11 rounded-none px-3 py-1.5 text-xs hover:z-10 focus-visible:z-10 max-md:grow max-md:basis-0 max-md:max-w-max"
            title={msg("board.reflowTitle")}
          >
            {msg("board.reflow")}
          </button>
          {/* POLISH — the tier solver over a board that is already legal.
              Beside its siblings rather than behind a menu: it is the same
              kind of action, and the three only differ by what they ask
              the solver for. The mode is passed EXPLICITLY because
              `only_unlocked` cannot express it — polish and re-flow both
              send `true` and run different solvers. */}
          <button
            type="button"
            data-testid="schedule-polish"
            disabled={actions.busy}
            onClick={() =>
              setPendingAction({
                kind: "polish",
                stageId: activeStage.id,
                divisionId: activeStage.division_id,
                ...actionCounts(activeStage.id, "polish"),
              })
            }
            className="btn btn-ghost relative -ml-px min-h-11 rounded-l-none px-3 py-1.5 text-xs hover:z-10 focus-visible:z-10 max-md:grow max-md:basis-0 max-md:max-w-max"
            title={msg("board.polishTitle")}
          >
            {msg("board.polish")}
          </button>
        </div>
      )}
      {/* AI schedule architect (v4) — the console dock's entry point. Free
          orgs still see it; the paywall lives inside the dock. `min-h-11`
          here and on freeze/publish/start below (#349 review): these four
          never carried the 44px floor their auto/reflow/polish siblings
          got, so they rendered a 28px control at every width, unlike the
          siblings' sm-only regression. */}
      {aiAvailable && (
        <button
          type="button"
          data-testid="board-ai-schedule"
          onClick={() => {
            setAiRepairScope(null);
            setAiOpen(true);
          }}
          title={msg("board.ai.buttonTitle")}
          aria-haspopup="dialog"
          aria-expanded={aiOpen}
          className="btn min-h-11 inline-flex items-center gap-1.5 border border-violet-200 bg-gradient-to-br from-violet-50 to-indigo-50 px-3 py-1.5 text-xs font-semibold text-violet-700 hover:from-violet-100 hover:to-indigo-100"
        >
          <span aria-hidden>✦</span>
          {msg("board.ai.button")}
          {!aiAllowed && (
            <svg aria-hidden viewBox="0 0 16 16" fill="currentColor" className="h-3 w-3 shrink-0 text-violet-500">
              <path d="M8 1a3.5 3.5 0 0 0-3.5 3.5V6H4a1.5 1.5 0 0 0-1.5 1.5v5A1.5 1.5 0 0 0 4 14h8a1.5 1.5 0 0 0 1.5-1.5v-5A1.5 1.5 0 0 0 12 6h-.5V4.5A3.5 3.5 0 0 0 8 1Zm2 5H6V4.5a2 2 0 1 1 4 0V6Z" />
            </svg>
          )}
        </button>
      )}
      {/* The reason an auto run could not happen, by the buttons that ran it. The panel is held open while it shows. */}
      {canEdit && activeStage && actions.autoIssue && (
        <AutoIssueNote
          said={autoIssueText(actions.autoIssue, msg, venueWords(msg, venueNounOf(venueCap)))}
          courtsHref={courtsHref}
          noteRef={autoIssueRef}
        />
      )}
      {/* Whole-day shift: the DIVISION board only (the competition board
          has no whole-day row at all). Day view, editors. */}
      {canEdit && bulkDayTools && density === "board" && view === "day" && (
        <div className="flex basis-full items-center gap-2 text-xs text-slate-600">
          <span id={wholeDayLabelId} className="font-medium">{msg("board.advanced.wholeDay")}</span>
          {/* The label names the two buttons as one group. Each asks first, saying how many matches move;
              a day with none disables both rather than opening an empty dialog. */}
          <div role="group" aria-labelledby={wholeDayLabelId} className="flex items-center gap-2">
            <button
              type="button"
              data-testid="board-shift-back"
              disabled={actions.busy || shiftCount === 0}
              onClick={() => setPendingAction({ kind: "shift", day, minutes: -15, count: shiftCount })}
              className="btn btn-ghost min-h-11 px-3 py-1.5 text-xs"
            >
              −15m
            </button>
            <button
              type="button"
              data-testid="board-shift-forward"
              disabled={actions.busy || shiftCount === 0}
              onClick={() => setPendingAction({ kind: "shift", day, minutes: 15, count: shiftCount })}
              className="btn btn-ghost min-h-11 px-3 py-1.5 text-xs"
            >
              +15m
            </button>
          </div>
        </div>
      )}
    </AdvancedToolsPanel>
  ) : null;

  const actionBar = (
    /* Action bar (toolbar redesign, 2026-08-25 — direction A "one desk, one
        target"). Three zones, left to right: which stage the actions aim at,
        the actions themselves, and the division's lifecycle. The zones are
        separated by hairlines rather than by the stretched `flex-1` spacer
        that used to sit here — that spacer stranded "Freeze schedule" alone
        on row 1 at tablet widths (#349 Verdict D) and told a reader nothing
        about why the two halves were apart. */
    /* Owner ruling (2026-08-26): the caption that used to sit here as a
        visible line was traded for a hover title on the action group,
        knowingly reintroducing the desktop-only gap the two comments below
        (and #652) had argued against — locked-card behaviour is no longer
        legible on touch without a tap-and-hold. */
    /* Beside the schedule's tabs (`tabs`) the bar is one item of their row: as wide as what it holds from md, so it sits at the
        row's far end and wraps as one piece; the full row below md, and in full screen, where the tabs are not drawn. */
    <div
      data-testid="schedule-action-bar"
      className={`flex flex-wrap items-center gap-x-3 gap-y-2${
        tabs ? ` min-w-0 ${fullscreenOn ? "basis-full" : "max-md:basis-full"}` : ""
      }`}
      title={canEdit && activeStage ? msg("board.ladderCaption") : undefined}
    >
      {canEdit && activeStage && (
        <>
          {/* A DIVISION WITH MORE THAN ONE STAGE ALWAYS NAMES THE ONE IT IS
              POINTED AT — as a chooser when there is something to choose
              between, and as a plain chip when there is not.

              The chip is not decoration. Before this toolbar existed the
              stage rode inside the button label, gated on `stages.length > 1`
              — so a league that has FINISHED beside a playoff stage that has
              not (the ordinary shape of a competition mid-way through) read
              "Auto-schedule Playoffs". Naming it only when a SELECTOR renders
              dropped that: one runnable stage means no selector, and the
              organiser was left with a bare "Auto-schedule" and nothing
              anywhere saying which stage a destructive rebuild would hit.
              A `title` alone does not repair it either — the old name was
              visible, and a hover title is desktop-only.

              A single-stage division still shows nothing, exactly as before:
              there is only one thing the actions could mean. */}
          {runnableStages.length > 1 && divisions.length > 1 ? (
            // COMPETITION board: one chip naming the target, a menu grouped
            // by division behind it. Pills multiplied by five divisions
            // pushed the solver buttons into a ragged wrap; the chip keeps
            // the action row to one line at every width and scales to any
            // division count. Gated on the DIVISION count, not on how many
            // groups survive the legend filter, so the control does not
            // change shape when an organiser filters down to one division.
            <StagePicker
              groups={stageGroups}
              divisionNames={divisionNames}
              activeStage={activeStage}
              onPick={setPickedStageId}
              label={msg("board.stageLabel")}
              menuLabel={msg("board.stageAria")}
            />
          ) : runnableStages.length > 1 ? (
            <div className="flex items-center gap-2">
              <span className="app-display text-[10px] font-semibold text-slate-500">
                {msg("board.stageLabel")}
              </span>
              <div
                role="group"
                aria-label={msg("board.stageAria")}
                // WRAPS, and that is the mobile answer rather than an
                // `overflow-x-auto` strip: a scrolling strip can leave the
                // ACTIVE option off-screen at 320px with nothing to say so
                // (the tab-strip trap this repo has already paid for), while
                // a wrapped group keeps every option — and the pressed
                // state — on screen at the cost of a second line.
                className="flex flex-wrap rounded-lg border border-slate-200 bg-slate-100 p-0.5"
              >
                {runnableStages.map((s) => (
                  // `aria-pressed`, not a radio group: these are toggle
                  // buttons that re-aim a control, not a form value that
                  // gets submitted.
                  <button
                    key={s.id}
                    type="button"
                    data-testid="schedule-stage"
                    data-stage-id={s.id}
                    aria-pressed={s.id === activeStage.id}
                    onClick={() => setPickedStageId(s.id)}
                    // A SELECTION, not an action. The purple fill this used
                    // to carry put a second loud control next to the
                    // primary button and made the pair read as one compound
                    // thing ("Auto League"), which is precisely how it was
                    // reported. Solid purple now means exactly one thing on
                    // this bar: the action that rebuilds the board.
                    className={`min-h-11 rounded-md px-3 py-1.5 text-xs transition ${
                      s.id === activeStage.id
                        ? "bg-white font-semibold text-slate-900 shadow-sm"
                        : "text-slate-600 hover:text-slate-900"
                    }`}
                  >
                    {s.name}
                  </button>
                ))}
              </div>
            </div>
          ) : stages.length > 1 ? (
            <div className="flex items-center gap-2">
              <span className="app-display text-[10px] font-semibold text-slate-500">
                {msg("board.stageLabel")}
              </span>
              <span
                data-testid="schedule-stage-static"
                className="inline-flex min-h-11 items-center rounded-lg border border-slate-200 bg-slate-100 px-3 py-1.5 text-xs font-semibold text-slate-900"
              >
                {activeStage.name}
              </span>
            </div>
          ) : null}
          {/* The hairline separates the stage zone from the actions, so it
              renders only when there IS a stage zone — otherwise it opens the
              bar with a rule against nothing. */}
          {stages.length > 1 && (
            <div className="hidden h-8 w-px bg-purple-100 lg:block" aria-hidden />
          )}
        </>
      )}
      {/* The bulk scheduling tools sit behind one closed control, with a
          standing warning once it is open (owner, 2026-12-06): one click on
          any of them can rearrange times that were set by hand. The testids
          below are unchanged — an e2e that clicks one opens the panel first. */}
      {advancedShown && (
        <AdvancedToolsToggle
          label={msg("board.advanced.toggle")}
          open={advancedOpen}
          controls={advancedBodyId}
          onToggle={toggleAdvanced}
        />
      )}
      {/* Off the tabs' row the body is this bar's item, after its toggle; beside the tabs it is the row's (see the render). */}
      {!tabs && advancedBody}
      {/* Lifecycle actions travel as one cluster (#349 Verdict D): at
          tablet widths (md) the toolbar doesn't fit on one line, and the
          flat list used to let "Freeze schedule" alone fit on row 1 —
          stranded past a stretched `flex-1` spacer — while Publish/Start
          wrapped to row 2. Nesting the group means the outer flex-wrap
          treats it as a single box: it either stays on row 1 in full
          (desktop) or wraps to row 2 in full (tablet), never split
          mid-cluster.

          `ms-auto` replaces that spacer element. Both push the cluster to
          the trailing edge on a row with room to spare, but an auto margin
          is a property of the cluster rather than a sibling box competing
          for the row: nothing can wrap BETWEEN a stretched spacer and the
          thing it was pushing, because there is no longer a spacer to wrap
          after. It also collapses to nothing once the row wraps, so the
          cluster starts at the leading edge of its own line instead of
          hanging off the right of a half-empty one — hence `lg:ms-auto`
          rather than a bare `ms-auto`, which keeps pushing right even on a
          wrapped second row (observed at 768: the cluster hung off the right
          of an otherwise empty line). */}
      <div className="flex flex-wrap items-center gap-2 lg:ms-auto">
        <ConflictsBadge
          count={visibleConflicts.length}
          open={panelOpen}
          onToggle={() => setPanelOpen((o) => !o)}
          checkFailed={actions.checkFailed}
          checking={actions.checking}
          onRetry={() => void actions.revalidate()}
        />
        {/* Three buttons, one row, right-aligned (owner, 2026-12-15): Lock the whole schedule, Publish schedule to players,
            Print scoring QR sheets — each an icon and one short word ("Lock", "Publish", "QR sheets") with the full name as its
            accessible name, then one help button. Lock and Print are the ones a phone has no room for beside the rest: below md
            they sit inside Advanced instead (`phoneOnlyTools`), each placed ONCE and with its full name.
            Every button of the row is a 44px target below lg, where a finger is the norm, and 36px from lg, where a mouse is (owner,
            2026-12-22: "a little bit smaller"); the text and the icons keep their size. */}
        {!phoneLock && lockControl(true)}
        {publishShown && (
          <button
            type="button"
            data-testid="board-publish-schedule"
            disabled={actions.busy}
            onClick={() => setPublishAsk({ scope: "division" })}
            aria-label={msg("board.publish")}
            title={msg("board.publish")}
            className={`btn btn-ghost ${TOOLBAR_BUTTON_SIZE}`}
          >
            <Send aria-hidden className="h-4 w-4 shrink-0" />
            {msg("board.publishShort")}
          </button>
        )}
        {!phone && printControl(true)}
        {/* One help button explains the buttons above it, only those this person has, and pinning a single match (it replaced the
            information button beside Advanced). */}
        <ScheduleActionsHelp
          lock={Boolean(canEdit && single)}
          publish={publishShown ? (props.competitionVisibility === "private" ? "private" : "public") : false}
          print={printOffered(printSheets)}
          inAdvanced={{ lock: phoneLock, print: phone }}
          pin={canEdit}
        />
        {/* The competition board of a one-division competition keeps its own Start; a division's header has the one Start. */}
        {canEdit && single && !startInHeader && single.status !== "active" && single.status !== "completed" && (
          <button
            type="button"
            data-testid="board-start-division"
            disabled={actions.busy}
            onClick={() =>
              void runGated(
                "start",
                `/api/v1/divisions/${single.id}/start`,
                msg("board.startNotice"),
              )
            }
            className={`btn btn-primary ${TOOLBAR_BUTTON_SIZE}`}
          >
            {msg("board.start")}
          </button>
        )}
      </div>
    </div>
  );

  // ------------------------------------------------------------- render
  return (
    // Full screen is this same element covering the window (board/board-fullscreen.tsx), never a second copy of the board.
    <div
      ref={boardRootRef}
      data-testid="schedule-board"
      data-fullscreen={fullscreenOn ? "true" : "false"}
      tabIndex={fullscreenOn ? -1 : undefined}
      role={fullscreenOn ? "region" : undefined}
      aria-label={fullscreenOn ? msg("board.fullscreen.region") : undefined}
      // Below lg the tray is a bar fixed to the window's bottom edge (board-tray.tsx): the cover keeps clear of it, or the grid,
      // which ends at the cover's bottom here, would end under the bar and its last rows could never be seen.
      className={
        fullscreenOn ? `${FULLSCREEN_ROOT_CLASS}${unscheduled.length > 0 ? " max-lg:pb-20" : ""}` : "space-y-4"
      }
    >
      {/* Live region: pick/place + stale-board announcements (WCAG, gap 11). */}
      <p aria-live="polite" role="status" className="sr-only">
        {announce}
      </p>

      {/* A division's Schedule tab: its tabs, then this toolbar, on one line, the toolbar at the far end (owner, 2026-12-22). The
          row wraps rather than squeezing: below md the toolbar always takes its own line (as it did under the tabs), and where the
          two do not fit side by side the toolbar drops under the tabs WHOLE, starting at the left (`justify-between` puts a lone
          item at the start). Full screen leaves the tabs out, and the toolbar spans the row as it does off this page. The body of
          Advanced is the row's last item, on its own line under both: inside the bar it would widen the bar and push it off the
          tabs' line the moment it opened. */}
      {tabs && (
        <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-3">
          {!fullscreenOn && tabs}
          {actionBar}
          {advancedBody}
        </div>
      )}
      {tabs && belowTabs && <div className={fullscreenOn ? "hidden" : "space-y-4"}>{belowTabs}</div>}

      {actions.paywall && <UpgradeGate feature={actions.paywall} viewerPlan={viewerPlan} />}
      {actions.notice && (
        <p className="rounded-md bg-emerald-50 px-3 py-2 text-sm text-emerald-700">{actions.notice}</p>
      )}
      {actions.error && (
        // pre-line: a refusal with several reasons puts each on its own line (board/reason-lines.ts).
        <p data-testid="board-error" className="whitespace-pre-line rounded-md bg-red-50 px-3 py-2 text-sm text-red-600">{actions.error}</p>
      )}
      {actions.error && actions.updateDraw && (
        <UpdateDrawAction stageId={actions.updateDraw.stageId} disabled={actions.busy} onBusyChange={actions.updateDrawBusy} onDone={actions.updateDrawDone} />
      )}
      {actions.error && actions.tooFew && (
        <ThirdPlaceUseShared stageId={actions.tooFew.stageId} disabled={actions.busy} onDone={() => void actions.act(actions.tooFew!.path, actions.tooFew!.done)} />
      )}
      {/* Directly under the green "Placed N matches" line, because it is the
          qualification OF that line: the solver is anytime, so what it returned
          may be neither optimal nor complete, and this is where that is said. */}
      {actions.lastRun && (
        <ScheduleResultStrip
          metrics={actions.lastRun.metrics}
          solver={actions.lastRun.solver}
          // The strip renders the override control only when the run it is
          // reporting actually needs one (infeasible + locked_kept > 0); this
          // callback only opens the confirm step, never sends the request.
          onOverrideLocks={() => setOverridePending(true)}
        />
      )}

      {!tabs && actionBar}

      {/* Legend doubles as the division filter (v3/04 §2) — URL-backed. */}
      <BoardLegend
        divisions={divisions}
        selected={selectedSlugs}
        onToggle={toggleFilter}
        onClear={() => toggleFilter(null)}
      />

      {/* Density modes + day picker + bulk tools */}
      <div className="flex flex-wrap items-center gap-2">
        <div role="group" aria-label={msg("board.densityAria")} className="flex rounded-lg border border-purple-100 bg-white p-0.5">
          {(
            [
              { v: "board" as const, label: msg("board.density.board") },
              { v: "agenda" as const, label: msg("board.density.agenda") },
              { v: "lanes" as const, label: msg("board.density.lanes") },
            ]
          ).map(({ v, label }) => (
            <button
              key={v}
              type="button"
              aria-pressed={density === v}
              onClick={() => pickDensity(v)}
              className={`rounded-md px-2.5 py-1 text-xs font-medium transition ${
                density === v ? "bg-purple-100 text-purple-800" : "text-slate-500 hover:text-purple-700"
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {density === "board" && view === "day" && <RowSizeControl value={rowMinutes} onChange={pickRowMinutes} />}

        {density === "board" && (
          <button
            type="button"
            onClick={() => setView(view === "day" ? "week" : "day")}
            className="btn btn-ghost px-3 py-1 text-xs"
          >
            {view === "day" ? msg("board.weekView") : msg("board.dayView")}
          </button>
        )}

        {(density !== "board" || view === "day") && (
          <>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => setDay(addDaysKey(day, -1))}
                aria-label={msg("board.prevDay")}
                className="btn btn-ghost px-2 py-1 text-xs"
              >
                ‹
              </button>
              <span className="min-w-32 text-center text-sm font-semibold text-slate-800">
                {dayLabel(day, locale)}
              </span>
              <button
                type="button"
                onClick={() => setDay(addDaysKey(day, 1))}
                aria-label={msg("board.nextDay")}
                className="btn btn-ghost px-2 py-1 text-xs"
              >
                ›
              </button>
            </div>
            <div className="scroll-x scroll-x-fade flex gap-1 whitespace-nowrap">
              {days.map((d) => (
                <button
                  key={d}
                  type="button"
                  onClick={() => setDay(d)}
                  aria-pressed={d === day}
                  className={`rounded-full px-3 py-1 text-xs font-medium ${
                    d === day ? "bg-purple-600 text-white" : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                  }`}
                >
                  {dayLabel(d, locale)}
                </button>
              ))}
            </div>
          </>
        )}

        {/* Last in the view row, at its trailing edge, from md up only: below md the board already has the whole width. */}
        <BoardFullscreenToggle on={fullscreenOn} onToggle={toggleFullscreen} buttonRef={fullscreenToggleRef} />
      </div>

      {/* Keyboard/precise move for the picked fixture (predates v3, stays). */}
      {canEdit && pickedFixture && (
        <MovePanel
          // Keyed by the picked match: picking another while the panel is open starts it fresh instead of keeping the first match's time.
          key={pickedFixture.id}
          fixture={pickedFixture}
          courts={courts}
          courtNames={courtNamesById}
          venueCap={venueCap}
          entrantNames={entrantNames}
          feedLabels={feedLabels}
          // The panel speaks the venue's clock: `orgTz` (never `tz`, #448) seeds it and reads what is typed. Its time takes any minute;
          // the grid's row size only decides the suggestions. Move locks the match (owner, 2026-12-15), so the automatic tools leave it.
          orgTz={settings.orgTz}
          rowMinutes={rowMinutes}
          onMove={(atIso, court, lock) => {
            void place(atIso, court, lock);
          }}
          onRemove={() => {
            void unplace();
          }}
          onClose={() => setPickedId(null)}
        />
      )}

      {/* "Some of this competition is still invisible to the public" (Option A,
          owner-approved). Above the board, below every piece of chrome that
          aims the actions — the competition board had NO publish path at all
          before this, and no symptom of one being needed. */}
      {shouldShowUnreleasedBanner({
        single,
        canEdit,
        competitionId: competition?.id,
        divisions,
        // `actions.board`, never the legend-filtered `board` below it: an
        // organiser filtering a division out of view would otherwise make it
        // look empty and take the button away.
        fixtures: actions.board,
      }) && (
        <UnreleasedBanner
          divisions={divisions}
          outcome={actions.publishAllOutcome}
          busy={actions.busy}
          onPublishAll={() =>
            setPublishAsk({ scope: "competition", count: unreleasedDivisions(divisions, actions.board).length })
          }
          board={actions.board}
          entrantNames={entrantNames}
          feedLabels={feedLabels}
          fixtureTitles={fixtureTitles}
        />
      )}

      {/* Knockout round-code key (2026-09-23): the codes on the cards in view
          — the day's cards plus the tray's. The week view's cards carry no
          round chip, so there only the tray's codes are listed. Renders
          nothing when nothing in view is coded. */}
      <BoardRoundLegend
        fixtures={density === "board" && view === "week" ? [] : dayFixtures}
        tray={unscheduled}
        codes={roundCodes}
      />

      {/* Board + tray share the row on desktop; tray is a sheet on mobile. Full screen on the grid (`fill`): the row takes the
          height left under the controls (never under 16rem, the cover scrolls first) and stretches the grid's column to it. */}
      <div className={fill ? "flex min-h-64 flex-1 items-stretch gap-4" : "flex items-start gap-4"}>
        <div className="min-w-0 flex-1">
          {density === "board" && view === "day" && (
            <BoardGrid
              fill={fill}
              day={day}
              tz={tz}
              slots={slots}
              rowMinutes={rowMinutes}
              courts={courts}
              courtNames={courtNamesById}
              fixtures={dayFixtures}
              divisionNames={divisionNames}
              entrantNames={entrantNames}
              feedLabels={feedLabels}
              fixtureTitles={fixtureTitles}
              conflictsByFixture={actions.conflictsByFixture}
              canEdit={canEdit}
              multi={multi}
              pickedId={pickedId}
              onPick={pick}
              onPlace={(iso, court) => void place(iso, court)}
              onDropCard={(fid, iso, court) => void actions.moveCard(fid, iso, court)}
              onTogglePin={(f) => void actions.togglePin(f)}
              venueCap={venueCap}
              highlightId={highlightId}
              ghosts={dayGhosts}
              blackouts={cfg.blackouts}
              matchMinutes={matchMinutes}
              lengthOf={lengthOfFixture}
              roundCodes={roundCodes}
            />
          )}

          {density === "board" && view === "week" && (
            <WeekView
              tz={tz}
              weekDays={weekDays}
              scheduled={scheduled}
              cfgStartAt={cfg.startAt ?? null}
              courts={courts}
              courtNames={courtNamesById}
              divisionNames={divisionNames}
              entrantNames={entrantNames}
              feedLabels={feedLabels}
              canEdit={canEdit}
              multi={multi}
              onMove={(fid, iso, court) => void actions.moveCard(fid, iso, court)}
            />
          )}

          {density === "agenda" && (
            <BoardAgenda
              tz={tz}
              fixtures={dayFixtures}
              divisionNames={divisionNames}
              entrantNames={entrantNames}
              feedLabels={feedLabels}
              fixtureTitles={fixtureTitles}
              conflictsByFixture={actions.conflictsByFixture}
              canEdit={canEdit}
              multi={multi}
              pickedId={pickedId}
              onPick={pick}
              onPlace={(iso, court) => void place(iso, court)}
              onTogglePin={(f) => void actions.togglePin(f)}
              highlightId={highlightId}
              courtNames={courtNamesById}
              roundCodes={roundCodes}
            />
          )}

          {density === "lanes" && (
            <BoardLanes
              day={day}
              tz={tz}
              divisions={visibleDivisions}
              fixtures={dayFixtures}
              entrantNames={entrantNames}
              feedLabels={feedLabels}
              fixtureTitles={fixtureTitles}
              conflictsByFixture={actions.conflictsByFixture}
              canEdit={canEdit}
              pickedId={pickedId}
              onPick={pick}
              onTogglePin={(f) => void actions.togglePin(f)}
              courtNames={courtNamesById}
              highlightId={highlightId}
              roundCodes={roundCodes}
            />
          )}
        </div>

        <BoardTray
          fullscreen={fullscreenOn}
          unscheduled={unscheduled}
          divisions={visibleDivisions}
          entrantNames={entrantNames}
          feedLabels={feedLabels}
          fixtureTitles={fixtureTitles}
          conflictsByFixture={actions.conflictsByFixture}
          canEdit={canEdit}
          pickedId={pickedId}
          onPick={pick}
          onTogglePin={(f) => void actions.togglePin(f)}
          roundCodes={roundCodes}
        />
      </div>

      {/* Same filter state as the legend above — repeated so a tall board
          never scrolls the division filter out of reach (board redesign,
          docs/superpowers/specs/2026-08-10-board-view-redesign-design.md).
          Not in full screen on the grid: the grid scrolls inside itself there, so the filter above never leaves the screen. */}
      {density === "board" && view === "day" && !fill && (
        <BoardLegend
          divisions={divisions}
          selected={selectedSlugs}
          onToggle={toggleFilter}
          onClear={() => toggleFilter(null)}
        />
      )}

      {panelOpen && (
        <ConflictsPanel
          conflicts={visibleConflicts}
          board={board}
          entrantNames={entrantNames}
          feedLabels={feedLabels}
          divisionNames={divisionNames}
          onJump={jumpTo}
          onClose={() => setPanelOpen(false)}
          checkFailed={actions.checkFailed}
          checking={actions.checking}
          onRetryCheck={() => void actions.revalidate()}
          fixtureTitles={fixtureTitles}
        />
      )}

      {/* Before it goes: who sees these times, and that nothing is sent. A refusal after it (warnings, blocking conflicts)
          opens the gate dialog below, as it always did. */}
      <PublishConfirmDialog
        ask={publishAsk}
        visibility={props.competitionVisibility}
        busy={actions.busy}
        onConfirm={() => {
          const ask = publishAsk;
          setPublishAsk(null);
          if (ask?.scope === "competition") void runPublishAll();
          else if (ask && single) {
            void runGated(
              "publish",
              `/api/v1/divisions/${single.id}/publish-schedule`,
              msg(props.competitionVisibility === "private" ? "board.publishNoticePrivate" : "board.publishNotice"),
            );
          }
        }}
        onCancel={() => setPublishAsk(null)}
      />

      {/* The way through the publish gate — and, for a blocking board, the
          honest statement that there is none. */}
      <ScheduleGateDialog
        gate={gate}
        // The competition-wide gate's conflicts can name fixtures in divisions
        // the legend filter has hidden; a map built from the FILTERED board
        // would render them as "removed fixture", which is a different and
        // alarming thing to tell an organiser. The single-division path keeps
        // the filtered board it has always had.
        board={gate?.scope === "competition" ? actions.board : board}
        entrantNames={entrantNames}
        feedLabels={feedLabels}
        fixtureTitles={fixtureTitles}
        divisionNames={gate?.scope === "competition" ? gate.divisionNames : undefined}
        busy={actions.busy}
        onConfirm={() => {
          if (!gate) return;
          if (gate.scope === "competition") {
            void runPublishAll(true);
            return;
          }
          void runGated(gate.action, gate.path, gate.done, true);
        }}
        onDismiss={() => setGate(null)}
      />

      {/* Every solver action's pre-run confirm (2026-09-17, owner ask —
          supersedes the #pins-ui "only when a lock is at risk" ruling for
          these three). One dialog, its copy keyed off `pendingAction.kind`; a
          run's mobile view is the SAME dialog, `ConfirmDialog` already
          renders as a bottom sheet under `sm`. */}
      <ConfirmDialog
        open={solverPending !== null}
        testId={
          solverPending
            ? ({ build: "schedule-rebuild", reflow: "schedule-reflow-confirm", polish: "schedule-polish-confirm" } as const)[
                solverPending.kind
              ]
            : undefined
        }
        title={
          solverPending
            ? msg(
                (
                  {
                    build: "board.autoConfirm.title",
                    reflow: "board.reflowConfirm.title",
                    polish: "board.polishConfirm.title",
                  } as const
                )[solverPending.kind],
              )
            : ""
        }
        confirmLabel={msg("board.autoConfirm.confirm")}
        // Nothing here is destroyed (locked cards stay put), so it is the primary action, not a red one.
        confirmVariant="primary"
        cancelLabel={msg("board.cancel")}
        // Saving the chosen courts is part of confirming, so the buttons wait for it like they wait for a run.
        busy={actions.busy || autoSave.saving}
        // Auto-schedule asks for courts first when there is a real choice to make: it waits for one.
        confirmDisabled={autoSummary?.needsChoice === true && autoCourts.length === 0}
        // The court picker can run past a phone's screen; the body scrolls and the buttons stay in reach.
        scrollBody={autoSummary !== null}
        onConfirm={() => {
          const p = solverPending;
          if (!p) return;
          if (p.kind === "build" && autoSummary?.needsChoice) {
            void saveCourtsThenRun(p, autoCourts);
            return;
          }
          setPendingAction(null);
          if (p.kind === "build") void runAuto(p.stageId, p.divisionId, false);
          else if (p.kind === "reflow") void runAuto(p.stageId, p.divisionId, true);
          else void runAuto(p.stageId, p.divisionId, true, "polish");
        }}
        // Not while the courts are being written: closing then would hide whether they landed.
        onCancel={() => {
          if (!autoSave.saving) setPendingAction(null);
        }}
      >
        {solverPending && (
          <>
            {/* Same copy as the button's own hover title — the grey line
                repeats it for whoever never hovers (touch, keyboard nav). */}
            <p className="text-slate-500">
              {msg(
                (
                  {
                    build: "board.autoScheduleTitle",
                    reflow: "board.reflowTitle",
                    polish: "board.polishTitle",
                  } as const
                )[solverPending.kind],
              )}
            </p>
            <p>
              {plural(
                (
                  {
                    build: "board.autoConfirm.moving",
                    reflow: "board.reflowConfirm.moving",
                    polish: "board.polishConfirm.moving",
                  } as const
                )[solverPending.kind],
                solverPending.moving,
              )}
            </p>
            {solverPending.locked > 0 && <p>{plural("board.lockedStaysConfirm", solverPending.locked)}</p>}
            {solverPending.handTimed > 0 && <p>{plural("board.confirm.handTimed", solverPending.handTimed)}</p>}
            {/* Auto-schedule (build) alone says what it will use: Re-flow and Improve times run on a board that is
                already laid out, and their dialogs are about what moves. */}
            {autoSummary && (
              <>
                <AutoScheduleSummary
                  startAt={autoSummary.startAt}
                  tz={autoSummary.tz}
                  matchMinutes={autoSummary.matchMinutes}
                  courtNames={autoSummary.needsChoice ? null : autoSummary.courtNames}
                  noCourts={autoSummary.noCourts}
                  venueCap={venueCap}
                  settingsHref={autoSummary.settingsHref}
                  courtsHref={autoSummary.courtsHref}
                />
                {autoSummary.needsChoice && (
                  <AutoScheduleCourtChoice
                    venues={venues}
                    value={autoCourts}
                    onChange={setAutoCourts}
                    venueCap={venueCap}
                    maxSelected={autoCourtLimit}
                    canAddCourt={canEdit}
                    saving={autoSave.saving}
                    error={autoSave.error}
                  />
                )}
              </>
            )}
          </>
        )}
      </ConfirmDialog>

      {/* The whole-day shift's confirm: it names the day and how many matches move (`dayMoveCount`, the number `bulkMove`
          really sends), and Cancel leaves every match where it is. */}
      <ConfirmDialog
        open={shiftPending !== null}
        testId="board-shift"
        title={msg("board.confirm.shiftTitle")}
        confirmLabel={msg("board.autoConfirm.confirm")}
        confirmVariant="primary"
        cancelLabel={msg("board.cancel")}
        busy={actions.busy}
        onConfirm={() => {
          const p = shiftPending;
          setPendingAction(null);
          if (p) void actions.shiftDay(p.day, p.minutes, tz);
        }}
        onCancel={() => setPendingAction(null)}
      >
        {shiftPending && (
          <>
            <p>
              {plural(shiftPending.minutes < 0 ? "board.confirm.shiftEarlier" : "board.confirm.shiftLater", shiftPending.count, {
                day: dayLabel(shiftPending.day, locale),
                minutes: Math.abs(shiftPending.minutes),
              })}
            </p>
            {lockedOnDay > 0 && <p>{plural("board.lockedStaysConfirm", lockedOnDay)}</p>}
          </>
        )}
      </ConfirmDialog>

      {/* The infeasible escape hatch's own confirm step (#pins-ui) — the single
          action in this whole feature that overrides an explicit organiser
          instruction (a lock), so it gets a checkpoint of its own rather than
          firing straight off the strip's inline link. Repeats the SAME stage/
          mode the infeasible run itself asked for, plus `ignore_locks: true`. */}
      <ConfirmDialog
        open={overridePending}
        testId="schedule-override-locks"
        title={msg("board.result.overrideConfirm.title")}
        confirmLabel={msg("board.result.overrideConfirm.confirm")}
        cancelLabel={msg("board.cancel")}
        busy={actions.busy}
        onConfirm={() => {
          setOverridePending(false);
          if (lastRunParams) {
            void runAuto(
              lastRunParams.stageId,
              lastRunParams.divisionId,
              lastRunParams.onlyUnlocked,
              lastRunParams.mode,
              true,
            );
          }
        }}
        onCancel={() => setOverridePending(false)}
      >
        <p>{msg("board.result.overrideConfirm.body")}</p>
      </ConfirmDialog>

      {/* The JOINT console (#350): every selected division planned in one run,
          applied in one transaction. Mounted only where `aiEntryPoint` says so,
          which needs the competition id the competition page alone supplies. */}
      {aiOpen && aiEntry === "competition" && competition && (
        <AiCompetitionConsole
          competitionId={competition.id}
          divisions={jointDivisions}
          aiAllowed={aiAllowed}
          currency={currency}
          fixtures={aiFixtures}
          entrantNames={entrantNames}
          courtNames={courtNamesById}
          onClose={() => {
            setAiOpen(false);
            setAiProposal(null);
          }}
          onApplied={() => router.refresh()}
          onRefetch={() => router.refresh()}
          onProposalChange={setAiProposal}
          viewerPlan={viewerPlan}
          tz={tz}
        />
      )}

      {aiOpen && single && (
        <AiConsole
          key={single.id}
          tz={tz}
          divisionId={single.id}
          expectedSeq={single.seq}
          aiAllowed={aiAllowed}
          currency={currency}
          // Absent lock state reads as unfrozen: the server is the authority
          // (409 SCHEDULE_LOCKED), so a missing field must not hide the button.
          scheduleFrozen={single.schedule_locked ?? false}
          brief={aiBrief}
          fixtures={aiFixtures}
          entrantNames={entrantNames}
          courtNames={courtNamesById}
          prefillRepair={aiRepairScope}
          onClose={closeAi}
          onApplied={() => router.refresh()}
          onRefetch={() => router.refresh()}
          onProposalChange={(plan) => {
            setAiProposal(plan);
            // Jump to the earliest day the proposal touches so the ghosts show.
            if (plan && plan.proposal.length > 0) {
              const earliest = Math.min(...plan.proposal.map((p) => new Date(p.scheduled_at).getTime()));
              setDay(dayKey(new Date(earliest).toISOString(), tz));
            }
          }}
          onPulse={pulse}
          viewerPlan={viewerPlan}
        />
      )}

      {/* Settings (hosted on the constraints tab when the page says so) */}
      {showSettings && (
        <SettingsPanel
          divisionId={settings.division_id}
          config={cfg}
          canEdit={canEdit}
          constraintsAllowed={constraintsAllowed}
          venueCap={venueCap}
          venues={venues}
          // This division's stages, in order: the block under Match length that gives a stage a length of its own.
          stages={stages.filter((s) => s.division_id === settings.division_id).map((s) => ({ id: s.id, name: s.name }))}
          orgTz={settings.orgTz}
          // The same two dates this board already takes for its day range —
          // the panel bounds its date pickers by them, so a range outside the
          // competition is refused by the picker rather than by the save's 422.
          competitionWindow={{ startsOn: competitionStart ?? null, endsOn: competitionEnd ?? null }}
          onSaved={() => {
            actions.setNotice(msg("boardset.saved"));
            router.refresh();
          }}
          onError={(err) => actions.setError(settingsErrorText(err, locale, msg("boardset.error")))}
          viewerPlan={viewerPlan}
        />
      )}
    </div>
  );
}

// Week view (cross-day drag) — behaviour unchanged from the pre-v3 board.
// Exported for its test only (schedule-board-week-held.test.tsx).
export function WeekView({
  tz,
  weekDays,
  scheduled,
  cfgStartAt,
  courts,
  courtNames,
  divisionNames,
  entrantNames,
  feedLabels,
  canEdit,
  multi,
  onMove,
}: {
  /** The ORGANISATION's zone (`settings.orgTz`): the days, the times and "today" all read on it, never the browser's. */
  tz: string;
  weekDays: string[];
  scheduled: BoardFixture[];
  cfgStartAt: string | null;
  courts: string[];
  /** P9 pass 4d: id -> venue-qualified display name — see `courtDisplayName`'s
   *  own doc comment. Optional, falling back to the fixture's own bare name
   *  when omitted. */
  courtNames?: Record<string, string>;
  divisionNames: Record<string, string>;
  entrantNames: Record<string, string>;
  feedLabels: Record<string, FeedLabelPair>;
  canEdit: boolean;
  multi: boolean;
  onMove: (fixtureId: string, atIso: string, court: string | null) => void;
}) {
  const msg = useMsg();
  const locale = useLocale();
  const [dragDay, setDragDay] = useState<string | null>(null);

  function moveToDay(fixtureId: string, targetDay: string) {
    const f = scheduled.find((x) => x.id === fixtureId);
    if (!f || !boardMovable(f)) return;
    if (f.scheduled_at && dayKey(f.scheduled_at as string, tz) === targetDay) return;
    // The same wall-clock time on the target day, on the organisation's clock (so a day with the clocks changed still lands on it).
    const from = f.scheduled_at ?? cfgStartAt;
    const hhmm = from ? zonedTimeInput(from, tz) : "09:00";
    const iso = isoFromZonedParts(targetDay, hhmm, tz) as string;
    // P9: the court must come from `court_id`. `court_label` is FROZEN — no
    // writer has touched it since the cutover — so reading it here made every
    // week-view day-drag fall through to `courts[0]`, silently REASSIGNING the
    // fixture to the first configured court instead of keeping its own.
    onMove(fixtureId, iso, f.court_id ?? courts[0] ?? null);
  }

  return (
    <div>
      {canEdit && (
        <p className="mb-2 text-xs text-slate-500">{msg("board.week.hint")}</p>
      )}
      <div className="scroll-x scroll-x-fade flex gap-3 pb-2">
        {weekDays.map((d) => {
          const dayFx = scheduled
            .filter((f) => dayKey(f.scheduled_at as string, tz) === d)
            .sort(
              (a, b) =>
                new Date(a.scheduled_at as string).getTime() -
                new Date(b.scheduled_at as string).getTime(),
            );
          const isToday = d === dayKey(new Date(), tz);
          const dropOver = dragDay === d;
          return (
            <div
              key={d}
              onDragOver={canEdit ? (e) => { e.preventDefault(); setDragDay(d); } : undefined}
              onDragLeave={canEdit ? () => setDragDay((cur) => (cur === d ? null : cur)) : undefined}
              onDrop={
                canEdit
                  ? (e) => {
                      e.preventDefault();
                      setDragDay(null);
                      const fid = e.dataTransfer.getData("text/fixture");
                      if (fid) moveToDay(fid, d);
                    }
                  : undefined
              }
              className={`flex w-52 shrink-0 flex-col rounded-xl border ${
                dropOver ? "border-purple-400 bg-purple-50/70" : "border-slate-200 bg-slate-50/60"
              }`}
            >
              <div
                className={`flex items-center justify-between rounded-t-xl border-b px-3 py-2 ${
                  isToday ? "border-purple-200 bg-purple-50" : "border-slate-200"
                }`}
              >
                <div className="leading-tight">
                  <p className="text-xs font-semibold text-slate-700">
                    {dayWeekday(d, locale)}
                  </p>
                  <p className="text-[11px] text-slate-500">
                    {dayDateShort(d, locale)}
                  </p>
                </div>
                <span className="rounded-full bg-white px-1.5 text-[11px] font-medium text-slate-500 ring-1 ring-inset ring-slate-200">
                  {dayFx.length}
                </span>
              </div>
              <ul className="flex min-h-24 flex-1 flex-col gap-1.5 p-2">
                {dayFx.length === 0 && (
                  <li className="flex flex-1 items-center justify-center rounded-lg border border-dashed border-slate-200 px-2 py-4 text-center text-[11px] text-slate-500">
                    {canEdit ? msg("board.week.drop") : msg("board.week.noFixtures")}
                  </li>
                )}
                {dayFx.map((f) => {
                  const movable = canEdit && boardMovable(f);
                  // Task 3c: a finished match is grey and says who won; a live one carries the live mark.
                  const look = cardLook(f.status);
                  const finished = look === "finished";
                  const note = finished ? "text-slate-600" : "text-slate-500";
                  return (
                    <li
                      key={f.id}
                      draggable={movable}
                      onDragStart={(e) => e.dataTransfer.setData("text/fixture", f.id)}
                      className={`rounded-lg border px-2 py-1.5 text-xs shadow-sm ${
                        finished ? "border-slate-300 bg-slate-100" : "border-slate-200 bg-white"
                      } ${movable ? "cursor-grab hover:border-purple-300" : look === "plain" ? "opacity-70" : ""}`}
                      style={{
                        borderLeftWidth: 3,
                        borderLeftColor: `hsl(${0} 0% 80%)`,
                      }}
                      data-fixture-id={f.id}
                      data-look={look}
                    >
                      <div className={`flex items-center justify-between text-[10px] ${note}`}>
                        <span>{timeLabel(f.scheduled_at as string, tz)}</span>
                        {/* P9 pass 4c item 1: court_label is frozen legacy (null
                            for anything scheduled since the cutover) — resolve
                            NAME first, same helper FixtureBlock's sibling
                            surfaces use, never the raw court_id. P9 pass 4d:
                            venue-qualified via courtNames when ambiguous. */}
                        <span>{courtDisplayName(f, courtNames)}</span>
                      </div>
                      <p
                        title={cardTitle(f, entrantNames, feedLabels, msg)}
                        className={`truncate font-medium ${finished ? "text-slate-600" : "text-slate-700"}`}
                      >
                        <CardNames
                          fixture={f}
                          title={cardTitle(f, entrantNames, feedLabels, msg)}
                          sides={cardSides(f, entrantNames, feedLabels, msg)}
                          finished={finished}
                        />
                      </p>
                      {multi && (
                        <p className={`truncate text-[10px] ${note}`}>
                          {divisionNames[f.division_id]}
                        </p>
                      )}
                      {look === "live" ? (
                        <span className="text-[10px]">
                          <LiveMark label={fstatusLabel(msg, f.status)} />
                        </span>
                      ) : (
                        f.status !== "scheduled" && (
                          <span className={`text-[10px] ${finished ? "text-slate-600" : "text-sky-600"}`}>
                            {fstatusLabel(msg, f.status)}
                          </span>
                        )
                      )}
                    </li>
                  );
                })}
              </ul>
            </div>
          );
        })}
      </div>
    </div>
  );
}
