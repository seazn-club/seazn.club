"use client";
// PadHostV3 — R2/task B. R1 shipped six chassis primitives (scorebug,
// tile-grid, detail-dock, context-strip, swap-sheet, recording-chip) with
// ZERO production import sites, and registry.tsx:280 threw on purpose for
// any sport resolved to the v3 lane ("no v3 renderer is wired yet"). This
// file is that renderer: it assembles every v3 primitive — scorebug,
// ribbon, context strip, tile grid, detail dock, swap sheet, guided sheet,
// recording chip — into one pad, driven entirely by a `SkinDefV3`.
//
// DATA PATH: mirrors pad-renderer.tsx exactly — module/cfg/lineups/
// identity/transport/band/entitlements arrive as props, `usePadPipeline`
// is the ONE source of live state, `module.padSpec?.(cfg)` is the ONE
// source of the action vocabulary. No second data path anywhere in this
// file (task brief, explicit constraint).
//
// SOFT-COMMIT (spec §2.3): every dispatched event — a tile's `{event}`
// action, a guided sheet's completed wizard, a generic action-form
// confirm, a swap's built event, a context-strip selection the skin turns
// into an event — goes through ONE gateway: `dispatch`, built from
// `createSkinDispatch(padView, heldSubmit)` (skin-dispatch.ts, migrated
// here from skins/types.ts in R8 — "a skin cannot invent an event" holds
// here exactly as it did for every v2 skin). `heldSubmit` calls `pipeline.submitHeld`
// (use-pad-pipeline.ts) — the optimistic fold advances immediately,
// durable enqueue happens immediately, the actual network send is
// deferred `HOLD_MS` (queue.ts's chassis constant) unless the dock is
// dismissed early or a later tap flushes it. `onDue` — fired either way,
// exactly once — clears this component's own `held` state AND calls
// `pipeline.retryDrain()`, the one sanctioned way to trigger a real send
// outside `submit()` itself (`runDrain` stays private, per the brief).
//
// PURE BUILDERS below (task brief item 8) are what this file's own tests
// exercise. `PadHostV3` itself renders SEVEN independently-stateful
// nested v3 primitives (DetailDock/ContextStrip/SwapSheet/GuidedSheet/
// RecordingChip/TileGrid/ActionFormList each own a `useState`) — the
// node-only `_hook-harness` renders one function component ONE level deep,
// so a tree this deep is exactly the shape it cannot walk (discovered
// concretely while building action-form.tsx's own list — see that file's
// header). The React shell is covered by e2e in a later task; this file's
// own suite proves every DECISION, not the DOM.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { summaryOf, type EventEnvelope, type FoldedOutcomeFacts, type LineupPair, type PendingEndingSanction, type SanctionEndingDecl, type SquadState } from "@seazn/engine/core";
import { foldedFactsOf } from "@/lib/folded-facts";
import {
  CORE_EVENT_SCHEMAS,
  gameTimeOf,
  initSquads,
  isCoreEventType,
  lastLiveEvent,
  matchEndFacts,
  pendingEndingSanction,
  scorerMayForfeit,
} from "@seazn/engine/core";
import type { AnySportModule, FidelityBand, PadSpec } from "@seazn/engine/sport";
import { useLocaleOrDefault, useMsg, useMsgPlural } from "@/components/i18n/dict-provider";
import { WithdrawalConsequence, type ConsequenceState } from "@/components/v2/withdrawal-consequence";
import type { MessageKey } from "@/lib/messages";
import { FIXTURE_PLAYERS_CHANGED, refusedEntry } from "@/lib/players-changed";
import { useReloadMatch, useReportPlayersChanged } from "@/components/v2/players-changed-gate";
import { useLocalStorageItem, writeLocalStorageItem } from "@/lib/use-client-snapshot";
import { type MsgFn, type RefusalSurface } from "@/lib/scoring-vocab";
import { foldClientFacts } from "../module-client";
import { recordedSince, standingLike, type AddsTo, type OfferedAfter } from "../offered";
import { isDoublePress, refusalText } from "../refusal-copy";
import { terminalRefusalOf, type PadAuthMode, type PadTransport } from "../transport";
import type { OwnIdentity, PendingEvent } from "../types";
import { usePadPipeline } from "../use-pad-pipeline";
import type { RejectionInfo, UsePadPipelineResult } from "../use-pad-pipeline";
import { HOLD_MS, releaseHeld } from "../queue";
import { buildPadView, summaryHeadline, type PadActionView, type PadViewCtx } from "../view-model";
// R3/football: the STRUCTURAL `SquadState` check the legacy lane already
// carries — see `squadStateOf` below for why a field-name check is not
// enough. Imported, never re-stated: two structural checks for one shape is
// exactly where the legacy and v3 lanes would start to disagree about which
// squad a football pad is reading.
import { isSquadState } from "../attribution-picker";
import { byShirt, shirtNumbersOf } from "./shirt-numbers";
import { createSkinDispatch } from "./skin-dispatch";
import { ActionFormList } from "./action-form";
import { Scorebug } from "./scorebug";
import { TileGrid } from "./tile-grid";
import { ChoiceDock, DetailDock, makeDockStore, type DockStore } from "./detail-dock";
import { ContextStrip, type PoolView, type TFn } from "./context-strip";
import { withSideWords, type SideWords } from "./side-words";
import { SwapSheet, refusalMessage, type PolicyVerdict, type SwapSheetSpec } from "./swap-sheet";
import { GuidedSheet } from "./guided-sheet";
import { BANDS, RecordingChip } from "./recording-chip";
import { RulesChangedBanner } from "./rules-changed-banner";
import { EndingPrompt } from "./ending-prompt";
import { SANCTION_LEVEL_STEP_ID, SANCTION_PROMPT_STEP_ID, sideNameOf } from "./skins/sanction-ending";
import { activeTimeCallEventId, buildRibbon, timeCallDetailResolver, type Ribbon } from "./ribbon";
import {
  CLOCK_NUDGE_SECONDS,
  CLOCK_NUDGE_FINE_SECONDS,
  adjustClock,
  elapsedOf,
  formatClock,
  hasTime,
  latestClockAnchor,
  reconcileClock,
  stampOf,
  stampPayload,
  stampStillGood,
  toggleClock,
  type GameTimeStamp,
  type PadClock,
  type PayloadSchemaProbe,
} from "./clock";
import {
  ActivityPanel,
  activityRowState,
  canAmendRow,
  latestRowDetail,
  type ActivityDetailResolver,
  type ActivityEvent,
} from "./activity";
import { MORE_SHEET_KEY, type ContextStripSpec, type DockChip, type DockSpec, type GuidedSheetSpec, type PadHostView, type PadPhase, type ScorebugSpec, type SkinDefV3, type StripItem, type SwapSlot, type TapEvent, type TileSpec } from "./types";
import { usePadEvents } from "./pad-events";
import { sportThemeAttr, sportThemeStyle } from "./sport-theme";
import { lateAnswerTarget, stillCounts } from "./phone/follow-up";
import { othersHaveWritten, ownEntriesKey, useOwnEntries } from "./phone/own-entries";
import { PhonePad, type PhonePadProps } from "./phone/phone-pad";
import type { PhoneHostProps } from "./phone/phone-shell";
import { coveredBy } from "./phone/place-keys";
import { FreshPanel } from "./phone/tap-guard";
import { DockPlace, keptClear } from "./dock-place";
import type { PhoneAnswer, PhoneAsks, PhoneFollowUp } from "./phone/types";
import { phoneUndoTarget } from "./phone/undo-target";
import { useLeaving } from "./phone/use-leaving";
import { usePhonePad } from "./phone/use-phone-pad";
import { knownEvents, type ReportedMatch } from "@/lib/ladder/reported-score";
import { isOrganiserOnlyEvent, ORGANISER_ONLY } from "@/lib/organiser-only-events";
import { personAttributedEvents, quickMatchBandCeiling } from "@/lib/quick-match-pad";

// ---------------------------------------------------------------------------
// Pure builders — every decision this file makes, tested directly
// (__tests__/pad-host.test.ts). No React, no pipeline, no store: data in,
// data out, same discipline as every other v3 primitive's own split.
// ---------------------------------------------------------------------------

/**
 * The `SquadState` a skin's `view.squads` carries. `state.squads` wins when
 * the module's own fold populates it (most sports don't —
 * `reference_squad_state_persisted_only_when_it_adds_information`);
 * `initSquads(lineups)` — the SAME engine primitive every module's own
 * squad adopter falls back to internally — otherwise. A skin never
 * branches on which case it is.
 *
 * R3/football — `state.squads` IS NOT A RESERVED NAME, and this function used
 * to read it blind. `sports/squad-state.ts`'s `SquadCarrier` is the ADOPTED
 * shape (cricket and the period/setbased/nested kernels write it), but
 * football manages its OWN private projection at the identical field name —
 * `{home,away}` of `{onPitch, bench, offUsed, sentOff}`, with no `.members`
 * array anywhere (`FootballSquad`, football.ts). Every consumer of this
 * result reads `.members`: `combinedPool` spreads it, `sidePool` feeds
 * `resolvePool` -> `playingSquad`/`onFieldPersons` (core/lineup.ts), and
 * `ActionFormList` hands it to the shared attribution picker. So the blind
 * read did not return a slightly-wrong pool for football — it THREW
 * (`.members.filter is not a function`) the first time a swap sheet, a
 * guided-sheet person step, or a More-sheet person picker resolved a pool,
 * i.e. on football's very first substitution tap.
 *
 * The check is STRUCTURAL and REUSED, never a second copy: `isSquadState`
 * (../attribution-picker.tsx) is the identical guard the legacy lane has
 * carried since S10, written for this exact sport — its own header says
 * "reading `state.squads` blind would silently misinterpret football's squad
 * as empty/malformed". A non-adopting shape degrades to `initSquads(lineups)`,
 * the same third tier the legacy picker degrades to, so both lanes read one
 * squad for one fixture. Cricket and every other adopting module are
 * unaffected — their `state.squads` passes the shape check and is returned
 * verbatim, by reference, exactly as before.
 */
export function squadStateOf(state: unknown, lineups: LineupPair): SquadState {
  const squads = (state as { squads?: unknown } | null | undefined)?.squads;
  return isSquadState(squads) ? squads : initSquads(lineups);
}

/**
 * The union of both sides' rosters, as one `PoolView` — what backs the
 * context strip. A context slot (striker/non-striker/bowler) is
 * meaningfully "onfield, from EITHER side", unlike a guided sheet's person
 * steps (A5) or a swap (always within ONE side) — a real correctness gap
 * for those two, but only a slightly wider-than-ideal candidate list here
 * (see this file's own header note on why context-strip.tsx was NOT given
 * a `side` field this wave). `resolvePool`/`onFieldPersons`/`playingSquad`
 * (context-strip.tsx, core/lineup.ts) read `.members` only — never
 * `entrantId`/`subsUsed`/`exemptUsed` — so the synthesised squad below is
 * safe for every real caller despite carrying placeholder values for the
 * fields nothing reads.
 */
export function combinedPool(squads: SquadState): PoolView {
  return {
    squad: {
      entrantId: "combined",
      members: [...squads.home.members, ...squads.away.members],
      subsUsed: squads.home.subsUsed + squads.away.subsUsed,
      exemptUsed: {},
    },
  };
}

/** Which side's own squad backs a guided-sheet person step or a swap —
 *  A5's actual fix: never guesses, never defaults, just indexes. */
export function sidePool(side: "home" | "away", squads: SquadState): PoolView {
  return { squad: side === "home" ? squads.home : squads.away };
}

// ---------------------------------------------------------------------------
// The recording band — W1 / Task 4 (entitlements v18)
//
// This block used to be `entitledBandsFrom`, which resolved the set of bands
// an ORG had paid for. Bands are not sold any more: `PadSpec.fidelity` is a UX
// filter and the band is the SCORER'S own pick, held by this host, remembered
// per fixture, changeable mid-match from the Recording chip.
// ---------------------------------------------------------------------------

/** Per-fixture, because the choice is about THIS match's scoring effort —
 *  a volunteer on a Sunday fixture is not making a decision about the club's
 *  next one. Namespaced so it cannot collide with anything else this origin
 *  stores. */
export function bandStorageKey(fixtureId: string): string {
  return `seazn.pad.band.${fixtureId}`;
}

/** P2 #15/#197 (owner walkthrough: "Remember it per division"): the division's latest pick on this device, the band a
 *  match of that division opens at when it has no pick of its own. Cannot collide with a fixture's key (a uuid). */
export function divisionBandStorageKey(divisionId: string): string {
  return `seazn.pad.band.division.${divisionId}`;
}

/**
 * The band the pad opens at when the scorer has never picked one: the HIGHEST
 * band this sport's own `padSpec(cfg).fidelity` actually declares.
 *
 * NOT a constant 3, deliberately. Carrom and boardgame declare nothing above
 * band 1, so opening them at 3 would put "Every detail" on a pill above a pad
 * that has no such thing — a control asserting a level the sport does not
 * have. Taking the sport's own maximum means an unpicked pad hides none of
 * its own actions (proved for every builtin module in `__tests__/
 * pad-host.test.ts`) AND the pill never over-claims.
 *
 * Fails OPEN on an empty map: nothing is classified, so nothing would be
 * filtered either way, and the honest reading of "no declarations" is the top
 * of the scale rather than the bottom — the same posture `filterTilesByBand`
 * takes for an unclassifiable tile.
 */
export function defaultBandFor(fidelity: PadSpec["fidelity"]): FidelityBand {
  let top: FidelityBand | null = null;
  for (const band of Object.values(fidelity)) {
    if (top === null || band > top) top = band;
  }
  return top ?? 3;
}

/**
 * What the chip opens at, given whatever came out of storage.
 *
 * `stored` is untrusted: it is a string another version of this app wrote, a
 * user could have edited, or a shared device could have left behind. Anything
 * that is not one of the four band literals is discarded in favour of the
 * sport's own default — never coerced, because `Number("")` is 0 and would
 * silently open a full pad at "Result only".
 */
export function resolveInitialBand(stored: string | null, fidelity: PadSpec["fidelity"]): FidelityBand {
  if (stored === "0") return 0;
  if (stored === "1") return 1;
  if (stored === "2") return 2;
  if (stored === "3") return 3;
  return defaultBandFor(fidelity);
}

/**
 * THE RECORDING BAND (W1 / Task 4) — the scorer's pick of how much to record,
 * remembered per device and per fixture. Owned by `PadHostV3`, the component
 * that filters the tiles with it; a hook of its own so the storage/pick rules
 * can be driven without mounting a whole pad.
 */
export function usePadBand(
  fixtureId: string,
  fidelity: PadSpec["fidelity"],
  ceiling: FidelityBand | null = null,
  divisionId: string | null = null,
): [FidelityBand, (next: FidelityBand) => void] {
  // THE FIRST RENDER NEVER TOUCHES STORAGE (W1/Task 4 review, I-2). This used
  // to read `localStorage` in the `useState` initializer. `<ScorePad/>` SERVER
  // -RENDERS — `fixture-console.tsx` mounts it unconditionally, no `mounted`
  // gate and no `ssr: false` — so the server rendered the default band while a
  // returning scorer's hydration render read their stored one, and React threw
  // the whole tree away and re-rendered it client-side on every fixture page
  // view. With a stored "1" on football the server emits nine tiles and the
  // client's first render has three. That is the exact regression class
  // `__tests__/fixture-console-ssr.test.tsx` was written for, and it is
  // invisible to a node test because there IS no `window` there — the guard
  // that made the old code "safe" on the server is what hid it.
  //
  // The stored band is read through `useLocalStorageItem`
  // (`useSyncExternalStore`, server snapshot null): the server AND the
  // hydration render both see "nothing stored" and agree on the default, and
  // the stored band lands on the render after hydration. (ESLint L3: this was
  // a mount `useEffect` copying storage into state — the same timing, minus
  // the effect.) Storage reads never throw (Safari private mode throws on the
  // accessor itself, and a scoring pad must not fail to mount because a
  // preference could not be read). A pick made here wins for THIS fixture,
  // even when storage refuses to remember it; another fixture re-seeds from
  // its own key, and the sport's band map re-validates the stored value.
  //
  // PER DEVICE, AND THAT IS THE OWNER'S DECISION — NOT A DEFECT TO FIX
  // (ruling, fix round 2). `bandStorageKey` is `localStorage`, so a handed-over
  // device and a `/score/[token]` kiosk each start at `defaultBandFor` with no
  // memory of what the previous scorer picked. That was raised as a gap: a
  // match deliberately recorded at "Result only" continues at the sport
  // default on the second device. The owner ruled it INTENDED — the band is
  // how much detail THIS scorer wants to record, and one volunteer's choice
  // must not silently constrain the next one. Do not "fix" this by moving the
  // band to per-fixture server state; that is a different product, and it
  // would need its own ruling.
  const bandKey = bandStorageKey(fixtureId);
  const storedBand = useLocalStorageItem(bandKey);
  // P2 #15/#197: a match with no pick of its own opens at its division's latest pick (`divisionBandStorageKey`).
  const divisionKey = divisionId ? divisionBandStorageKey(divisionId) : null;
  const divisionBand = useLocalStorageItem(divisionKey ?? bandKey);
  const [pickedBand, setPickedBand] = useState<{ key: string; band: FidelityBand } | null>(null);
  // Quick match (decision log 2026-11-13): a guest's pad never goes above its sport's ceiling, whatever this device
  // stored or the sport's default says (`capBand`; the chip offers no row above it either).
  const band = capBand(
    pickedBand?.key === bandKey
      ? pickedBand.band
      : resolveInitialBand(storedBand ?? (divisionKey === null ? null : divisionBand), fidelity),
    ceiling,
  );
  const onBandChange = useCallback(
    (next: FidelityBand) => {
      setPickedBand({ key: bandKey, band: next });
      // A pad whose band cannot be REMEMBERED still has to be a pad whose
      // band can be CHANGED — the pick above is already set.
      writeLocalStorageItem(bandKey, String(next));
      if (divisionKey !== null) writeLocalStorageItem(divisionKey, String(next));
    },
    [bandKey, divisionKey],
  );
  return [band, onBandChange];
}

// ---------------------------------------------------------------------------
// Quick match: the guest's pad (decision log 2026-11-13, QM cricket = bands 0–1). A quick match side is a name with nobody
// in it, so a band whose actions need a named player is one a guest can never use: the host caps the band at the sport's
// quick match ceiling (`quickMatchBandCeiling`, lib/quick-match-pad.ts: cricket's is 1, so no ball tile and no player
// line), offers the Recording chip's rows up to it, and drops the context strip's person pickers (the striker, the
// non-striker and the bowler, which would otherwise wait on "No bowler is eligible"). Null = no ceiling: every organiser's
// pad, and every sport a quick match does not cap, is exactly as before.
// ---------------------------------------------------------------------------

/** The pad's band ceiling: a quick match's (the guest's) sport ceiling, null on every other pad (whole review m3: the
 *  organiser's pad is the case a leak would break, so it is a pure function a test calls both ways). */
export function padBandCeiling(quickMatch: boolean | undefined, sportKey: string, spec: PadSpec): FidelityBand | null {
  return quickMatch === true ? quickMatchBandCeiling(sportKey, spec) : null;
}

/** The band a capped pad records at: the scorer's band, never above `ceiling`. */
export function capBand(band: FidelityBand, ceiling: FidelityBand | null): FidelityBand {
  return ceiling === null || band <= ceiling ? band : ceiling;
}

/** The Recording chip's rows: every band, or the bands up to `ceiling`. */
export function bandsUpTo(ceiling: FidelityBand | null): readonly FidelityBand[] {
  return ceiling === null ? BANDS : BANDS.filter((b) => b <= ceiling);
}

/** The strip without its person pickers (any slot that is not a `mode` statement); no strip when nothing is left. */
export function withoutPersonSlots(spec: ContextStripSpec | null): ContextStripSpec | null {
  if (spec === null) return null;
  const slots = spec.slots.filter((slot) => slot.kind === "mode");
  return slots.length === 0 ? null : { ...spec, slots };
}

/**
 * The skin a capped (guest's) pad draws with (sign-off 2026-11-14, controller PO rec): the skin, less every action about
 * a player and every strip slot nothing on this pad can feed. The cap alone kept cricket's Review (band 1: it only ASKS
 * which batter and bowler, `personAttributedEvents`) and the strip's empty ▸ and ⚾ (a slot `fedBy` the ball, band 3).
 * An adapter rather than a filter at each call, so the tile grid, the More sheet (the refusals), the Recording chip's
 * counts (`reachableControls`) and the scorebug all see one pad. Null ceiling never reaches here: the organiser's pad
 * draws with the skin itself.
 */
export function quickMatchSkin(skin: SkinDefV3, spec: PadSpec, ceiling: FidelityBand): SkinDefV3 {
  const about = personAttributedEvents(spec);
  const feeds = (item: StripItem) => item.fedBy === undefined || (spec.fidelity[item.fedBy] ?? 0) <= ceiling;
  return {
    ...skin,
    tiles: (view) => {
      const sheets = skin.sheets?.(view) ?? {};
      const swaps = skin.swap?.(view) ?? [];
      return skin.tiles(view).filter((tile) => !about.has(tileEventType(tile, sheets, swaps) ?? ""));
    },
    // Left out of the More sheet as well: a tile-less event is listed there unless something refuses it.
    refusedEventTypes: (view) => [...(skin.refusedEventTypes?.(view) ?? []), ...about],
    scorebug: (view) => {
      const bug = skin.scorebug(view);
      return { ...bug, strip: bug.strip.filter(feeds) };
    },
  };
}

/**
 * Hall TV task 10 re-review (owner 2026-12-07): the skin a pad opened from a court screen's scan draws. The server withholds the
 * W2e D13 exception from that link (scoring.ts, `deviceLinkFromScreen`), so it records no ending: not the disqualification after
 * an END level, not the incomplete-team ending after a PROMPT level answered "no". Its sanction sheet (`decl.eventType`) keeps
 * every level that does not end the match, drops those that do (`decl.endLevels`, the ENGINE's list), drops the prompt level's
 * question (`SANCTION_PROMPT_STEP_ID`) and its `sideRetires`: a volleyball expulsion is still recorded, and whoever set the match
 * up records the ending if one is owed. Every other sheet, and every sport that declares no ending, is left as it is.
 */
export function screenScanSkin(skin: SkinDefV3, decl: SanctionEndingDecl | undefined): SkinDefV3 {
  const { sheets: sheetsOf, phoneBoard: boardOf } = skin;
  if (decl === undefined || sheetsOf === undefined) return skin;
  const withoutEnding = (sheet: GuidedSheetSpec): GuidedSheetSpec => {
    const adapted: GuidedSheetSpec = {
      ...sheet,
      steps: sheet.steps
        .filter((step) => step.id !== SANCTION_PROMPT_STEP_ID)
        .map((step) =>
          step.id === SANCTION_LEVEL_STEP_ID && step.kind === "choice"
            ? { ...step, options: step.options.filter((option) => !decl.endLevels.includes(option.id)) }
            : step,
        ),
    };
    delete adapted.sideRetires;
    return adapted;
  };
  const allWithout = (sheets: Readonly<Record<string, GuidedSheetSpec>>): Record<string, GuidedSheetSpec> =>
    Object.fromEntries(Object.entries(sheets).map(([key, sheet]) => [key, sheet.event === decl.eventType ? withoutEnding(sheet) : sheet]));
  const phoneBoard: SkinDefV3["phoneBoard"] = (view, t) => {
    const board = boardOf!(view, t);
    return board?.sheets === undefined ? board : { ...board, sheets: (at) => allWithout(board.sheets!(at)) };
  };
  return {
    ...skin,
    sheets: (view) => allWithout(sheetsOf(view)),
    // The phone's own sheets too.
    ...(boardOf === undefined ? {} : { phoneBoard }),
  };
}

/**
 * The TOP RIBBON's line for the most recent event, or null with nothing
 * recorded.
 *
 * R3/F (F1) — extracted from `PadHostV3`'s render body so the composition it
 * performs is assertable at all. `buildRibbon` has accepted a `detail` since
 * the 2026-08-17 sign-off review, and every converted skin builds one, but the
 * host called it with FOUR arguments here and threaded `activityDetail` into
 * `<ActivityPanel>` ONLY: `pad.ribbon.withDetail` never fired on the ribbon,
 * so a 320 capture showed "Goal recorded" on the ribbon while the dock
 * directly beneath it held the scorer's name.
 *
 * The detail comes from `latestRowDetail` (activity.tsx), NOT from a second
 * ordering rule written here — the ribbon and the panel's newest row describe
 * the same event and must read identically, which
 * `__tests__/top-ribbon.test.ts` pins against the panel's own rendered markup.
 */
export function buildTopRibbon(
  events: readonly ActivityEvent[],
  nameOf: (personId: string) => string,
  t: MsgFn,
  resolveDetail: ActivityDetailResolver | undefined,
): Ribbon | null {
  const latest = events.length > 0 ? events[events.length - 1] : undefined;
  if (latest === undefined) return null;
  return buildRibbon(
    latest.type,
    (latest.payload ?? {}) as Record<string, unknown>,
    nameOf,
    t,
    latestRowDetail(events, resolveDetail),
  );
}

/** Every event type ALREADY reachable through a dedicated tile, a guided
 *  sheet, or a swap slot — the "More" sheet's own exclusion set (item 4: a
 *  future engine action must appear WITHOUT a skin edit, which only holds if
 *  this set is derived from the skin's declarations, never hand-listed).
 *
 *  R3/football closed the one hole left here. A `{swap: id}` tile used to
 *  contribute NOTHING, so a sport whose substitution is also declared in
 *  `padSpec(cfg)` listed it BOTH on its Sub tile and again as a generic form
 *  inside "More". The original justification ("a swap's event cannot be known
 *  statically") stopped being true with R3's defect-3 fix, which gives
 *  `SwapSlot` a declared `eventType` precisely so it CAN be; all that was
 *  missing was the slot TABLE, since a `{swap}` action carries only an id.
 *  It is now a parameter, resolved through the SAME `resolveSwapSlot` the
 *  band filter uses — one resolution, so a tile cannot be band-filtered as
 *  one event and de-duplicated as another.
 *
 *  Why fixing it beat living with it (football's own ruling, `_INDEX.md`):
 *  the duplicate is not cosmetic. The generic More form for a substitution
 *  bypasses everything the swap sheet exists to provide — the module's own
 *  `lineupPolicy` verdict, the narrowed on/off lists, the reason an
 *  already-substituted player is ineligible, and the skin's stale-stamp guard
 *  on `at` — so the un-narrowed path sat one tap from the narrowed one. That
 *  is the same two-divergent-entry-points defect R2c closed for
 *  `cricket.retire`, which the sheet's own `event` already de-duplicates.
 *
 *  `swaps` is REQUIRED, not optional-with-a-default: an omitted argument
 *  would default a forgetful caller straight back to the duplicate, silently
 *  — the same reasoning `swapCandidates`'s own `offId` parameter states. A
 *  skin with no swap passes `[]`, which reads as the deliberate statement it
 *  is.
 *
 *  R4/tennis closed a third instance of it. (Not "the last" — this comment
 *  said that in draft, and a claim about holes nobody has found yet is a
 *  prediction, which is the shape this programme keeps having to correct.)
 *  Every
 *  skin before tennis was tapModel T, where the scorebug is a pure READOUT —
 *  football's own scorebug comment says declaring `tappable` there "would give
 *  one event two entry points", and it dodged the problem by not being
 *  tapModel S. Tennis IS tapModel S: its scoreboard halves ARE the point
 *  buttons, carrying a real `tapEvent`. That event was reachable from the
 *  board and STILL listed in the More sheet as a bare generic form, which is
 *  `cricket.retire` (R2c) and `football.sub` (R3) for the third time.
 *
 *  The cost of leaving it is not cosmetic, and it is worse here than for a
 *  swap: the generic form bypasses the dock, so a chair who records a point
 *  through More silently loses the shot-type enrichment (ace / double fault /
 *  winner / unforced error) that is the whole reason tennis's per-person ace
 *  and double-fault tallies can finally be fed from the pad at all.
 *
 *  `scorebug` is REQUIRED for the same reason `swaps` is. A tapModel-T skin
 *  passes its own spec and contributes nothing new, because a half with no
 *  `tappable` has no `tapEvent` to contribute — so cricket and football are
 *  provably unaffected (neither sets `tappable` on any half), and that is a
 *  property, not a promise: it falls out of the loop below rather than out of
 *  a special case.
 *
 *  R3.5/B closed a fourth instance, and this one is the INVERSE of the first
 *  three. R3/football's swap, R2c's `cricket.retire`, and R4/tennis's tappable
 *  half were all "this type IS reachable through a narrowed tile/sheet/half,
 *  so the generic More form is a redundant, worse-enrichment duplicate" — the
 *  type was claimed correctly, and the bug was a second route to it. Here the
 *  type is claimed by a surface nobody can actually reach: a cricket super
 *  over disables its ENTIRE delivery row (`TileSpec.disabled` — a transient
 *  per-tile block, never a phase-gated removal), and BOTH loops below used to
 *  add `cricket.superover.ball` regardless — the tile loop directly, and the
 *  `wicket` SHEET (`{sheet: "wicket"}` is that same tile's own action) a
 *  second, independent way, because a sheet's claim on its own event used to
 *  be unconditional. Fixing only the tile loop was not enough: `resolveSheet`
 *  (:854) has exactly ONE call site, reached only from a tile tap, so a sheet
 *  is never an independently reachable surface — one whose every opening
 *  tile is disabled is exactly as unreachable as those tiles, which is what
 *  `sheetOpenable` below answers. A sheet NO tile points at at all
 *  (`undefined`, never observed as `false`) stays claimed on purpose:
 *  cricket's `overSummary` sheet has no opening tile in the fine lane, and
 *  un-claiming it would surface `cricket.innings.summary` in More during a
 *  fine innings, where the fold refuses it outright (cricket.ts:1402-1404) —
 *  a brand-new dead-end tap, the exact defect class this whole function
 *  exists to prevent. Still not "the last" — but now the family has both
 *  directions: claimed-and-reachable-twice, and claimed-but-reachable-never.
 */
export function dedicatedEventTypes(
  tiles: readonly TileSpec[],
  sheets: Record<string, GuidedSheetSpec> | undefined,
  swaps: readonly SwapSlot[],
  scorebug: ScorebugSpec,
): Set<string> {
  const out = new Set<string>();
  for (const tile of tiles) {
    // R3.5/B — a DISABLED tile is not a reachable surface (see this
    // function's own doc above for the fourth, inverted instance this
    // closes). Per-TYPE correctness falls out for free: a type with one
    // enabled and one disabled tile is still added by the enabled one.
    if (tile.disabled === true) continue;
    if ("event" in tile.action) out.add(tile.action.event.type);
    else if ("swap" in tile.action) {
      const slot = resolveSwapSlot(tile.action.swap, swaps);
      if (slot) out.add(slot.eventType);
    }
  }
  // Which sheets an ENABLED tile can actually open — see this function's
  // own doc above for why a sheet is not an independent surface. Built from
  // EVERY tile (disabled included), unlike the loop above: a disabled
  // opener still needs to be counted so a sheet with only disabled openers
  // reads as `false`, not `undefined` (silently and wrongly treated as
  // "no opener at all", which stays claimed).
  const sheetOpenable = new Map<string, boolean>();
  for (const tile of tiles) {
    if (!("sheet" in tile.action)) continue;
    const key = tile.action.sheet;
    sheetOpenable.set(key, (sheetOpenable.get(key) ?? false) || tile.disabled !== true);
  }
  if (sheets) {
    for (const [key, spec] of Object.entries(sheets)) {
      // `false` = every tile that opens it is disabled — not claimed.
      // `undefined` = NO tile opens it at all — left claimed, deliberately.
      if (sheetOpenable.get(key) === false) continue;
      out.add(spec.event);
    }
  }
  // A tapModel-S half. `tappable` and `tapEvent` travel together by contract
  // (`assertScorebugSpec` refuses one without the other), so the `tapEvent`
  // guard is belt-and-braces against a spec that never reached the assert —
  // not a second opinion about what tappable means.
  for (const half of scorebug.halves) {
    if (half.tappable === true && half.tapEvent) out.add(half.tapEvent.type);
  }
  return out;
}

/**
 * PadClockBar is a dedicated surface that never appears in tiles/sheets/swaps/
 * scorebug, so `dedicatedEventTypes` cannot see it. When the skin declares
 * `clock()`, every `*.clock` fidelity key is already reachable there and must
 * stay out of More — the same de-duplication ruling as Goal / Sub / a
 * tappable half. Callers that rebuild the host's own More exclusion set must
 * run this after `dedicatedEventTypes`.
 */
export function claimPadClockDedicated(
  dedicated: ReadonlySet<string>,
  skin: SkinDefV3,
  fidelity: Readonly<Record<string, FidelityBand>>,
): Set<string> {
  if (typeof skin.clock !== "function") return new Set(dedicated);
  const out = new Set(dedicated);
  for (const type of Object.keys(fidelity)) {
    if (type.endsWith(".clock")) out.add(type);
  }
  return out;
}

/** The "More" sheet's own content: every `padSpec(cfg)` action NOT in
 *  `dedicated` and NOT in `refused`, phase/gate/band/entitlement-filtered
 *  exactly like the panel walk `buildPadView` already does for the legacy
 *  renderer — reused verbatim, never re-derived. De-duplicated by type: a
 *  module may legitimately declare the same wire type more than once across
 *  panels; the FIRST resolved view wins, the same "first match" convention
 *  the v2 skin contract (deleted, R8) used to document.
 *
 *  TWO EXCLUSION SETS, ON PURPOSE (R3 review round). `dedicated` is "already
 *  reachable through a narrowed surface" — see `dedicatedEventTypes` above.
 *  `refused` is `SkinDefV3.refusedEventTypes(view)`: "the fold will not accept
 *  this at all right now". They are not unioned into one parameter because a
 *  later reader must be able to tell which reason applied, and because they
 *  are computed from different things — the skin's own tile/sheet/swap
 *  declarations versus its engine's phase gates.
 *
 *  The comment `buildPadView` earns above ("a locked/wrong-phase action can
 *  never leak in here either") was TRUE OF THE PANEL GATE and false of the
 *  fold: `padSpec`'s gates are the only phase rules the view model can see,
 *  and football keeps most of its own inside `apply`. That gap is exactly what
 *  `refused` closes — it shipped as four dead-end taps during the shoot-out,
 *  two of them at band 0.
 *
 *  `refused` is REQUIRED, not optional-with-a-default, for the same reason
 *  `swaps` is on `dedicatedEventTypes`: a defaulted argument would silently
 *  restore the dead end for a forgetful caller. A skin that declares no
 *  refusals passes an empty set, which reads as the deliberate statement it
 *  is. */
export function moreActions(
  spec: PadSpec,
  ctx: PadViewCtx,
  dedicated: ReadonlySet<string>,
  refused: ReadonlySet<string>,
): PadActionView[] {
  const view = buildPadView(spec, ctx);
  const seen = new Set<string>();
  const out: PadActionView[] = [];
  for (const panel of view.panels) {
    for (const action of panel.actions) {
      if (dedicated.has(action.type) || refused.has(action.type) || seen.has(action.type)) continue;
      seen.add(action.type);
      out.push(action);
    }
  }
  return out;
}

/**
 * R7-39 (owner-approved), corrected by R7-39a: the More tile was offered
 * even when the sheet it opens has nothing in it. R7-39's own filing
 * overstated the symptom as a BLANK sheet — `action-form.tsx`'s
 * `actions.length === 0` branch renders `pad.host.moreEmpty` ("Nothing else
 * to record here yet."), never a blank panel, so this was never a rendering
 * bug. The real defect: a tile that is a GUARANTEED DEAD END at a knowable
 * phase/band, discoverable only by tapping it. `pad.host.moreEmpty` stays —
 * it is the safety net for any case this tile-level suppression cannot see
 * (a future skin that forgets to push the tile through this function, or a
 * hole this pure builder's own test suite has not yet enumerated).
 *
 * FIXED IN THE CHASSIS, not per-skin (R7-39's own ruling): `moreActionsList`
 * (this file's own render body) is already computed from exactly the inputs
 * that decide whether the More sheet has anything in it, so this function
 * takes that SAME list rather than re-deriving a second opinion. The tile is
 * found STRUCTURALLY, via `action.sheet === MORE_SHEET_KEY` — never the id
 * string `"more"`, which skins do not agree on (generic's own tile uses
 * `MORE_TILE_ID`, every other skin a bare `"more"` literal). One check here
 * fixes all seven current skins (and the eighth, whenever it lands) without
 * either one adding its own guard — `skins/generic.tsx` used to carry
 * exactly that guard (`moreHasContent`, a hand-mirror of `moreActions`
 * proved equal to it by its own test sweep) and it is DELETED as part of
 * this fix, not left beside it: two paths to one fact only ever drift.
 *
 * A skin's own `tiles(view)` now pushes the More tile UNCONDITIONALLY, the
 * same shape every non-generic skin already took before this fix — this
 * function is the one and only place that removes it.
 */
export function suppressEmptyMoreTile(tiles: readonly TileSpec[], moreActionsList: readonly PadActionView[]): TileSpec[] {
  return tiles.filter((tile) => moreActionsList.length > 0 || !("sheet" in tile.action) || tile.action.sheet !== MORE_SHEET_KEY);
}

export type SheetResolution = { kind: "guided"; spec: GuidedSheetSpec } | { kind: "action" } | { kind: "none" };

/**
 * Which sheet is OPEN - the key it was opened by, never the spec it resolved to (G4 #192). A skin's sheet closes over the view it was built
 * from: its legal choices and the reason it gives for a blocked one ("Full time - Not during First half") are that phase at that moment. A
 * spec kept in state therefore went on saying so after the period changed under it (a held entry landing, another device's write), and
 * had to be cancelled and opened again. Kept as a reference, the spec is rebuilt from the fixture as it is on every render
 * (`openSheetSpec`).
 *  - `guided`: a tile's `{ sheet: key }`, resolved against the skin's `sheets(view)`, or on a phone against its board's own. `at`: the clock when the
 *    key was pressed, for those (`PhoneBoardSpec.sheets`);
 *  - `more`: an entry of the More list the skin answers with its own sheet (`SkinDefV3.moreSheet`), by its event type;
 *  - `action`: the More list itself.
 */
export type OpenSheetRef = { kind: "guided"; key: string; at?: GameTimeStamp } | { kind: "more"; eventType: string } | { kind: "action" };

/** The guided spec an open sheet reads NOW, or null when it is the More list (no spec) or its sheet no longer resolves (the caller closes it). */
export function openSheetSpec(
  open: OpenSheetRef | null,
  sheets: Record<string, GuidedSheetSpec> | undefined,
  moreSheet: (eventType: string) => GuidedSheetSpec | null,
): GuidedSheetSpec | null {
  if (open === null || open.kind === "action") return null;
  return open.kind === "guided" ? (sheets?.[open.key] ?? null) : moreSheet(open.eventType);
}

/** What a tapped `{sheet: key}` tile actually opens. `MORE_SHEET_KEY` is
 *  checked FIRST, unconditionally — a skin's own `sheets` map must never
 *  shadow it (types.ts's own doc on the sentinel). An unknown key resolves
 *  to `"none"`, never a crash — a skin-authoring bug this chassis stays
 *  silent about rather than guessing. */
export function resolveSheet(sheetKey: string, sheets: Record<string, GuidedSheetSpec> | undefined): SheetResolution {
  if (sheetKey === MORE_SHEET_KEY) return { kind: "action" };
  const spec = sheets?.[sheetKey];
  return spec ? { kind: "guided", spec } : { kind: "none" };
}

/**
 * Blocker 1 (R2 review finding, `docs/superpowers/plans/2026-08-16-
 * scorepad-v3-r2-cricket.md`): `PadHostV3` built and held `pipeline.
 * lastRejection` (usePadPipeline's own surfaced 422-class refusal) but never
 * rendered it anywhere — a rejected v3 submission, in ANY sport, for ANY
 * reason, produced NO on-screen feedback at all; the pad simply looked like
 * it silently ignored the tap. This is chassis-wide (every later wave's
 * skin renders through this one host), not a per-sport fix.
 *
 * Ports the legacy renderer's own surface verbatim in semantics
 * (pad-renderer.tsx: `pipeline.lastRejection && <p>{…}</p>`) — same source
 * (`pipeline.lastRejection`), same resolver, same fallback key. `null` means
 * "render nothing", matching the legacy renderer's `&&`-gated JSX.
 *
 * R6 FIX PASS 3, GAP 1 — the resolver moved from `scoringErrorText` to
 * `refusalText` (../refusal-copy.ts), and BOTH lanes moved together. The
 * difference is the fall-through: `scoringErrorText`'s contract ends "…else
 * the RAW SERVER MESSAGE", which was unreachable while only a 422 could get
 * here (every engine code has copy) and became reachable the moment
 * transport.ts started surfacing the whole permanent 4xx class. A 402 then
 * resolved to "Plan upgrade required: scoring.match_timeline" — English in
 * every locale, and an internal feature slug on a rink-side screen.
 * `refusalText` never falls through to server prose. `scoringErrorText`
 * itself is untouched: the fixture console and the device pad still want its
 * raw-message behaviour, and neither is the pad chassis.
 */
export function rejectionText(rejection: RejectionInfo | null, m: MsgFn, surface: RefusalSurface = "console", control?: string): string | null {
  return refusalText(rejection, m, surface, control);
}

/** Which surface this pad is read on, for the one refusal that names a control (`alreadyDecidedText`): a device link's
 *  scorer, a quick match's guest, or the organiser's console. Read from what the pad was handed, not from the page. */
export function refusalSurfaceOf(auth: PadAuthMode, quickMatch: boolean | undefined): RefusalSurface {
  switch (auth.kind) {
    case "session":
      return "console";
    case "device_link":
      return quickMatch === true ? "quickMatch" : "device";
    default: {
      // A new door must say which surface it reads on: this stops compiling instead of quietly reading as the console.
      const unreachable: never = auth;
      return unreachable;
    }
  }
}

/**
 * The durable queue's own status, the other half of `usePadPipeline` this
 * host built and held but never rendered — same shape as `rejectionText`
 * above, and the same discovery method: R7 deleted the legacy renderer
 * (pad-renderer.tsx, `queueLabel`/`queueAttention`) without ever porting its
 * offline/resyncing/pending/synced indicator onto the v3 chassis, so a v3
 * scorer who goes offline gets no on-screen sign of it at all — the durable
 * queue (queue.ts) keeps working underneath; only the status pill was lost.
 * `usePadPipeline` is the SAME hook both lanes always shared, so `offline`/
 * `resyncing`/`queueDepth` were sitting on `pipeline` unused the whole time.
 * Ports the legacy renderer's own four-way precedence verbatim: offline
 * beats resyncing beats a non-zero queue beats synced.
 *
 * W1 (2026-09-21) adds a fifth rung, `throttled`, AHEAD of the queued count:
 * a rate-limited pad has a backlog too, so the count branch would otherwise
 * swallow it and the scorer would read a bare "3 queued" with no reason and
 * nothing to do. It sits BELOW offline because a pad with no connection is
 * not learning anything useful from a 429 it cannot even send.
 *
 * G4 (2026-12) adds `slow` directly under offline: a 5xx, or a write that got no answer in time, is the server failing and not the network,
 * and "Offline" told the scorer to fix a connection that was fine.
 */
function queueState(
  pipeline: Pick<UsePadPipelineResult, "offline" | "resyncing" | "queueDepth" | "throttled" | "slow">,
): "offline" | "slow" | "resyncing" | "throttled" | "pending" | "synced" {
  if (pipeline.offline) return "offline";
  // G4 #266/#269: the server is failing, the network is not. Right under Offline (no connection, nothing learned) and above the rest:
  // a pad that cannot save always has a backlog, so a rung below the count would never be read.
  if (pipeline.slow) return "slow";
  if (pipeline.resyncing) return "resyncing";
  if (pipeline.throttled) return "throttled";
  return pipeline.queueDepth > 0 ? "pending" : "synced";
}

export function queueStatusText(pipeline: Parameters<typeof queueState>[0], m: MsgFn): string {
  const state = queueState(pipeline);
  return state === "pending" ? m("scorepad.queue.pending", { count: pipeline.queueDepth }) : m(`scorepad.queue.${state}`);
}

/** The same state in the few words the phone pad's bar has room for beside its buttons and the games. What has not reached the
 *  server is counted, offline too, and only `synced` may say "saved". */
export function queueStatusShort(pipeline: Parameters<typeof queueState>[0], m: MsgFn): string {
  const state = queueState(pipeline);
  if (state === "pending") return m("pad.phone.sync.pending", { count: pipeline.queueDepth });
  if (state === "offline" && pipeline.queueDepth > 0) return m("pad.phone.sync.offlinePending", { count: pipeline.queueDepth });
  return m(`pad.phone.sync.${state}`);
}

/** Is everything this pad recorded on the server? Not the opposite of `queueStatusAttention`: a pad that is updating has nothing waiting. */
export const queueIsSaved = (pipeline: Parameters<typeof queueState>[0]): boolean => queueState(pipeline) === "synced";

/** Whether the status pill above needs the scorer's attention (amber, with a
 *  pulsing dot) rather than reading as steady-state clean (emerald). */
export function queueStatusAttention(
  pipeline: Pick<UsePadPipelineResult, "offline" | "queueDepth">,
): boolean {
  return pipeline.offline || pipeline.queueDepth > 0;
}

export type UndoDecision = { kind: "drop"; heldId: string } | { kind: "void"; eventId: string };

/** Undo INSIDE the hold window drops (no `core.void`, queue.ts's
 *  `dropHeld`); undo AFTER send voids, exactly as today (spec §2.3). The
 *  ribbon's own `EventEnvelope.id` for a still-held tap IS its
 *  `idempotencyKey` (use-pad-pipeline.ts's `pendingToEnvelope`) — the
 *  SAME id `submitHeld` hands back as `heldId` — so `heldId === eventId`
 *  is exactly "this is the tap still sitting in the hold window", never a
 *  coincidence needing a second lookup. */
export function decideUndo(eventId: string, heldId: string | null): UndoDecision {
  return heldId !== null && heldId === eventId ? { kind: "drop", heldId } : { kind: "void", eventId };
}

/**
 * WHICH event the ribbon's take-back acts on, or `null` for "offer nothing".
 *
 * R7/C4 (ruling R7-5, the open item the design of record left to verify —
 * and it was a real defect). The ribbon used to hand `handleUndo` the raw
 * `events[events.length - 1]`, UNFILTERED, where the console's own control
 * (`lastVoidable`, fixture-console.tsx) had always skipped `core.void` rows.
 * After ANY void the newest event IS a `core.void`, so the ribbon offered a
 * control the engine hard-refuses: `resolveVoids`
 * (packages/engine/src/core/events.ts) throws INVALID_EVENT — "voids are not
 * themselves voidable" — and an event some other void already cancelled is
 * refused for the same reason it is struck through in the panel. Offering
 * either is the pad promising what the engine will reject, which is the
 * defect class this programme exists to remove.
 *
 * A HELD tap short-circuits both rules while it is the newest entry. Inside the
 * soft-commit window take-back does not void at all — `decideUndo` returns
 * `{kind:"drop"}` and the submission never reaches the server (spec 2.3) —
 * so no ledger rule can apply to it, and gating it on one would delete the
 * cancel-before-send path for any skin whose held event happens to be a
 * `core.*` type.
 *
 * With a newer entry behind it the ledger rules are back, for THAT entry: the
 * line beside the button names it. "Interruption recorded — Take back" took
 * back the point before it, and the interruption stayed. The one exception is
 * a forfeit: it came with the sanction on hold (`runEnding`) and goes with it.
 *
 * Deliberately the SAME rule the panel beside it applies, not a second one:
 * two controls that both write `core.void` must agree on what is voidable.
 *
 * R7/C review fix #2 — and "the same rule" now means the same FUNCTION.
 * C4 restated the console's half of the rule and applied it on BOTH surfaces,
 * so a device link whose newest row came from the console was still offered a
 * take-back — one the activity panel one line below already hid, and one the
 * server refuses outright (`server/usecases/scoring.ts`: "A device link can
 * only undo its own events", 403). `activityRowState` (activity.tsx) is the
 * one place that rule lives; this delegates to it with the same arguments the
 * sibling `<ActivityPanel>` mount receives, and `authority` follows the
 * SURFACE exactly as those mounts' own props do — the in-app console
 * (`deviceLinkId === null`) mounts its ledger with authority and may void
 * anything that is not itself a void; the device link keeps
 * `isVoidableEventType`'s allowlist and its own rows. `voidingEnabled` is
 * `true` here because reaching this function IS the pad offering the control.
 */
export function ribbonUndoTarget(
  events: readonly ActivityEvent[],
  heldId: string | null,
  ownEventIds: ReadonlySet<string>,
  deviceLinkId: string | null,
): string | null {
  const latest = events.at(-1) ?? null;
  const newer = latest !== null && latest.id !== heldId && latest.type !== "core.forfeit" && events.some(({ id }) => id === heldId);
  if (heldId !== null && !newer) return heldId;
  if (latest === null) return null;
  const { canVoid } = activityRowState(
    latest,
    events,
    ownEventIds,
    deviceLinkId,
    true,
    deviceLinkId === null,
  );
  return canVoid ? latest.id : null;
}

/**
 * The event type a tile will dispatch, or `null` when it cannot be known
 * statically.
 *
 * THE MORE SHEET'S `null` IS LOAD-BEARING AND MUST NOT CHANGE. It hosts the
 * whole `padSpec(cfg)` action list rather than one event, and it is exactly
 * where a LOW-band org reaches its only recording action
 * (`cricket.innings.summary`) — band-filtering it would remove that. It
 * returns null because there is genuinely no single event to classify, and
 * every future edit to this function must keep it that way.
 *
 * R3 chassis sub-wave (owner ruling 2026-08-24, defect 3): a `{swap: id}` tile
 * NOW resolves, through the skin's own declared slots. It used to return null
 * for the same surface reason as the MORE sheet — "the event is built from the
 * picked people at tap time" — but the two nulls were never the same thing.
 * MORE has no single event by construction; a swap has exactly one, just not
 * yet built. `SwapSlot.eventType` (types.ts) declares it statically so the
 * band filter can see it, because `football.sub` sits above tiers 0/1 and a
 * band-0 scorer was otherwise shown a Sub tile that could only ever end in a
 * refusal after two picks.
 *
 * An id no slot declares still returns null and is therefore kept — see
 * `filterTilesByBand`'s fail-open reasoning below. (`resolveSwapSlot` fails
 * CLOSED for the same input, which is not a contradiction: showing a tile
 * nobody could classify is safe, whereas OPENING a sheet resolved to the wrong
 * slot would swap the wrong team's player.)
 */
export function tileEventType(
  tile: TileSpec,
  sheets: Record<string, GuidedSheetSpec>,
  swaps: readonly SwapSlot[],
): string | null {
  if ("event" in tile.action) return tile.action.event.type;
  if ("sheet" in tile.action) {
    if (tile.action.sheet === MORE_SHEET_KEY) return null;
    return sheets[tile.action.sheet]?.event ?? null;
  }
  return resolveSwapSlot(tile.action.swap, swaps)?.eventType ?? null;
}

/**
 * R7/C2 — THE OTHER HALF OF D-12. "Forfeit/Abandon are not representable in
 * the tile grid" has been a CONVENTION stated in prose since R1, with no
 * type and no runtime block (`_INDEX.md`: "Skin-level validation owes the
 * enforcement"). Nothing enforced it; the eleven shipped skins simply never
 * declared such a tile, which is not the same thing as the chassis refusing
 * one.
 *
 * Console chrome is where the enforcement belongs because console chrome is
 * where these two events LIVE: the labelled "Match actions" band
 * (fixture-console.tsx), below the pad and below the ledger, with a sentence
 * saying they end the match record and a confirmation on Abandon. A tile
 * reaching the same event from inside the scoring grid would put the most
 * destructive action in the product one thumb-width from a rally tap — the
 * hierarchy failure D-12 names — and bypass both the sentence and the
 * confirmation.
 *
 * Enforced INSIDE `filterTilesByBand` rather than as a separate pass with
 * its own call site: every tile the host renders already goes through that
 * one filter, so there is no second wiring step a later wave can forget, and
 * a guard nothing is wired to is not a guard.
 *
 * A CLOSED SET, not a ban on `core.*`. `core.note` and `core.award` stay
 * tile-able — the activity panel's own void allowlist already treats those
 * two as the safe ones for the same reason (no state effect).
 *
 * W2a (X-ST-2, ruling 77): it is the SAME set the server refuses for a device
 * link or an official scorer — `ORGANISER_ONLY` from
 * `lib/organiser-only-events.ts`, imported by identity, so the pad's filter
 * and the server's 403 cannot drift. It now holds `core.settle` too (no
 * padSpec declares it: settle is kernel-owned, Task 4).
 *
 * KNOWN, LATENT BYPASS — the MORE SHEET (R7/C review, item 5). This block
 * lives in `filterTilesByBand` and therefore covers the tile GRID only.
 * `dedicated` (`dedicatedEventTypes`, below) is built from the FILTERED
 * tiles, so an event this set removes leaves `dedicated` too, and
 * `moreActions` then has no reason to exclude it: a `padSpec`-declared
 * `core.forfeit`/`core.abandon` action would fall through to the More sheet
 * as an un-narrowed generic form, bypassing this block, the band's sentence
 * and the Abandon confirmation alike.
 *
 * It is latent and NOT a live defect: no engine `padSpec` declares either
 * type in any panel today, which is what makes the tile grid the only route
 * that exists. That premise is a tripwire, not an assumption — see "no
 * engine padSpec declares an authority action" in
 * `__tests__/authority-only-tiles.test.ts`, which fails the day a module
 * declares one. Deliberately recorded rather than fixed: the fix belongs
 * where the exclusion sets are decided (`moreActions`' own two-set contract),
 * not bolted onto a filter whose whole virtue is having a single call site.
 */
export const AUTHORITY_ONLY_EVENT_TYPES: ReadonlySet<string> = ORGANISER_ONLY;

/**
 * Sign-off review 2026-08-17: tiles were rendered regardless of the org's
 * fidelity band, so an org without `scoring.ball_by_ball` saw every ball tile
 * and each tap earned a server refusal — `assertEntitledToScore` gates at the
 * scoring door (`server/usecases/scoring.ts`). The events were never written,
 * so this was a wrong affordance rather than data loss, but a control that
 * always fails is not a control.
 *
 * Filtered on the CHASSIS, not in a skin: `PadSpec.fidelity` already maps
 * every event type to its band for all 11 sports, so one filter here fixes
 * the sports still to be converted too.
 *
 * FAIL-OPEN by design. A tile whose event type cannot be resolved, or whose
 * type carries no `fidelity` entry, is KEPT. Hiding a control we failed to
 * classify is a worse failure than showing one that refuses: the scorer can
 * see and report a refusal, but cannot report a button that was never drawn.
 *
 * ONE clause fails CLOSED — `AUTHORITY_ONLY_EVENT_TYPES`, see its own doc.
 * The fail-open reasoning above does not transfer to it and the two are not
 * in tension: a tile we could not classify is a nuisance, and a Forfeit tile
 * a scorer taps by mistake ends someone's match.
 */
export function filterTilesByBand(
  tiles: readonly TileSpec[],
  sheets: Record<string, GuidedSheetSpec>,
  swaps: readonly SwapSlot[],
  fidelity: PadSpec["fidelity"],
  chosenBand: FidelityBand,
): TileSpec[] {
  return tiles.filter((tile) => {
    const type = tileEventType(tile, sheets, swaps);
    if (type === null) return true;
    if (AUTHORITY_ONLY_EVENT_TYPES.has(type)) return false;
    // No payload clause: since W2b D15 no sport event is organiser-only by its payload (`ORGANISER_ONLY_SPORT_EVENTS`
    // is empty, pinned so in authority-only-tiles.test.ts). A row there owes a direct tile's payload check here.
    const band = fidelity[type];
    if (band === undefined) return true;
    // A LADDER, not a set (W1 / Task 4). The fifth argument used to be the
    // bands an org held; it is now the one band the scorer picked, and every
    // band at or below it is included by construction. The two agree on every
    // set the old entitlement resolution could actually produce — it only
    // ever built contiguous prefixes — so no case changed meaning here.
    return band <= chosenBand;
  });
}

/** What the Recording sheet counts under one of its rows. Broken out rather
 *  than summed inline so a test can say WHICH part moved, and so the report
 *  that justifies the number can quote its parts. */
export interface ReachableControls {
  /** Grid buttons a thumb can press at this band: enabled, band-filtered, and
   *  EXCLUDING the More drawer itself — its contents are counted one by one
   *  below, and counting the drawer as well would count it twice. */
  tiles: number;
  /** tapModel-S scorebug halves. Not grid buttons, but the racquet sports
   *  record their rally by pressing one, and it is the only thing band 3 buys
   *  on those sports — drop it and their picker is a no-op again. */
  halves: number;
  /** Entries inside the More sheet, INDIVIDUALLY. The whole reason the metric
   *  is not "grid tiles": More is never band-filtered, so as one tile it reads
   *  the same at every band and football's band 2 and band 3 collapse. */
  more: number;
  total: number;
}

/**
 * What a scorer can actually PRESS at `band`, on this fixture, right now — the
 * number the Recording sheet promises under each of its four rows.
 *
 * REBUILT PER CANDIDATE BAND, WHICH IS THE WHOLE POINT (W1/Task 4 review, C-1).
 * The first version of this counted the host's own `allTiles` re-run through
 * `filterTilesByBand` at each candidate. That is wrong, and wrong in the
 * direction that makes the picker useless: `allTiles` is `skin.tiles(view)`,
 * and SEVEN skins band-filter INSIDE `buildTiles` via their own `withinBand`
 * (football, badminton, tabletennis, tennis, volleyball, generic, boardgame).
 * So the list handed to the chassis filter has already been truncated to the
 * CURRENT band, and the chassis filter can only ever REMOVE — every row above
 * the current band came back capped. Measured on 11-a-side football at H1: at
 * band 0 or 1 all four rows read the same number, so a scorer sitting at
 * band 1 opened the picker to decide whether to raise it and was told every
 * option was identical. Rebuilding the skin's own tiles/sheets/swaps at the
 * candidate band is what makes the four rows independent of where the scorer
 * currently is.
 *
 * COUNTS CONTROLS, NOT EVENT TYPES (owner ruling, fix round 2 — which REVISED
 * an earlier ruling of the opposite). An intermediate version counted distinct
 * dispatchable event types, which put "2 actions on the pad" above three
 * visible buttons: football's Goal Home and Goal Away are two presses of one
 * type. The caption is read against the screen, so it counts what is on the
 * screen. Two Goal buttons are two.
 *
 * ...but NOT grid tiles alone either, which is the trap the type metric was
 * reaching for. `football.shot` is band 3 and has no tile of its own — it
 * rides the More sheet, and the More tile is deliberately never band-filtered
 * (`filterTilesByBand`'s own MORE case), so as one tile it counts once at
 * every band and bands 2 and 3 read identically. More is therefore expanded
 * into its entries, and the drawer itself is not counted on top of them.
 */
export function reachableControls(
  skin: SkinDefV3,
  spec: PadSpec,
  view: PadHostView,
  band: FidelityBand,
): ReachableControls {
  // The view the skin would see if the scorer picked this band. Reused by
  // reference when it IS the current band, so the common row costs nothing
  // extra and cannot disagree with the grid the host actually rendered.
  const at: PadHostView = view.band === band ? view : { ...view, band };
  const sheets = skin.sheets?.(at);
  const swaps = skin.swap?.(at) ?? [];
  const bandTiles = filterTilesByBand(skin.tiles(at), sheets ?? {}, swaps, spec.fidelity, band);
  const scorebug = skin.scorebug(at);
  const refused = new Set(skin.refusedEventTypes?.(at) ?? []);

  // `dedicated` is built exactly as the host builds it, and used for exactly
  // what the host uses it for: deciding what the More sheet holds. PadClockBar
  // is a fifth surface `dedicatedEventTypes` cannot see — claim it here.
  const dedicated = claimPadClockDedicated(
    dedicatedEventTypes(bandTiles, sheets, swaps, scorebug),
    skin,
    spec.fidelity,
  );
  const more = moreActions(spec, { state: at.state, summary: at.summary, phase: at.phase, band }, dedicated, refused);

  // A DISABLED tile is drawn but cannot be pressed, so it is not a control —
  // the same reading `dedicatedEventTypes` already takes of one. The More
  // drawer is skipped here and expanded below.
  const tiles = bandTiles.filter(
    (tile) => tile.disabled !== true && !("sheet" in tile.action && tile.action.sheet === MORE_SHEET_KEY),
  ).length;
  const halves = scorebug.halves.filter((half) => half.tappable === true && half.tapEvent).length;
  return { tiles, halves, more: more.length, total: tiles + halves + more.length };
}

const PHASE_ORDER: readonly PadPhase[] = ["pre", "live", "post"];

/** The distinct phases at least one tile currently declares, canonically
 *  ordered — the structural set `resolveNextPhase` below snaps into, the
 *  same "never depends on the CURRENT band/gate state" posture
 *  pad-renderer.tsx's own phase self-correction already established. */
export function phasesWithTiles(tiles: readonly TileSpec[]): PadPhase[] {
  const set = new Set<PadPhase>();
  for (const tile of tiles) for (const p of tile.phases) set.add(p);
  return PHASE_ORDER.filter((p) => set.has(p));
}

/** Keeps `current` when it still has something declared; snaps to the
 *  first available phase otherwise (never leaves the scorer stuck on a
 *  permanently-empty tab); keeps `current` unchanged when NOTHING is
 *  declared anywhere yet (nothing to snap to). A render-phase adjustment,
 *  same idiom pad-renderer.tsx's own phase correction uses. */
export function resolveNextPhase(current: PadPhase, available: readonly PadPhase[]): PadPhase {
  if (available.length === 0) return current;
  return available.includes(current) ? current : available[0]!;
}

/**
 * G3 (controller ruling 2026-08-16, `docs/superpowers/plans/2026-08-16-
 * scorepad-v3-r2-cricket.md`): when a skin declares `phase(view)`
 * (types.ts), its answer is AUTHORITATIVE — never re-derived or
 * cross-checked against `resolveNextPhase`'s tile-declared set, because
 * the whole point of G3 is "unavailable because the match is not there",
 * not "unavailable because a tab is unselected". `resolveNextPhase`'s
 * self-correcting default (task B) is used ONLY when the skin has no
 * `phase()` at all — R3–R7 opt in one sport at a time; a skin that omits
 * this method keeps behaving exactly as task B shipped it, zero change.
 */
export function resolvePadPhase(
  skinPhase: PadPhase | null,
  current: PadPhase,
  available: readonly PadPhase[],
): PadPhase {
  return skinPhase ?? resolveNextPhase(current, available);
}

/**
 * G5 (controller ruling 2026-08-16, `docs/superpowers/plans/2026-08-16-
 * scorepad-v3-r2-cricket.md`): the PRECEDENCE RULE for `PadHostView.
 * contextOverrides` — a pending context-strip pick lives only until the
 * fold itself advances. `true` means "the fold has moved on since
 * `overridesFor` was captured, so every override is stale and must be
 * dropped, unless the skin says otherwise" (`contextOverridesDropped`, below,
 * and a skin's `contextOverridesSurvive`, S2-4: without the hook this is the
 * whole rule, and the rest of this comment is that rule), checked by
 * REFERENCE: every module's own fold is an immutable
 * update (a new object every time, never a mutated one in place — same
 * assumption `squadStateOf`/every `useMemo` dependency in this file already
 * makes), so `prevState !== nextState` is exactly "at least one new
 * event landed". Deliberately WHOLE-MAP, never per-slot: any state change
 * means at least one ball/event was just processed, so the entire
 * pre-ball override set is stale, not merely whichever slot happened to
 * move (e.g. an odd run rotates the strike — the NON-striker slot's own
 * override is just as stale as the striker's, even though only one name
 * actually swapped). `PadHostV3`'s own render-phase reset (below) is the
 * one call site — see that block's own comment for why a ref cannot back
 * this comparison in this repo (`react-hooks/refs`).
 *
 * INVESTIGATED, NOT CHANGED (R2b live bug follow-up, 2026-08-17): the owner
 * also reported that manually picking a bowler and tapping again was
 * "still refused." Suspected cause, unverified going in: this reset firing
 * between the pick and the next tap. NOT confirmed for cricket specifically
 * — cricket declares no `contextSelect` (cricket.tsx's own header), so
 * `onSelect` below only calls `setContextOverrides`; it never dispatches,
 * so picking a candidate alone never touches `pipeline.state` and cannot by
 * itself trigger this reset. What IS real and worth a future investigator's
 * time: this doc's own claim that "`prevState !== nextState` is exactly
 * 'at least one new event landed'" is slightly stronger than the code
 * actually guarantees — `foldedState`'s own `useMemo` (use-pad-pipeline.ts)
 * depends on `lastRejection`/`serverOverride` in addition to the real event
 * stream, and a rejected submission always constructs a NEW `{code,
 * message}` object (no dedup against a same-content prior value), so
 * `pipeline.state` CAN get a fresh reference from an UNRELATED async
 * settlement (e.g. a different, earlier submission's rejection arriving
 * late) landing in the gap between a pick and the next tap, not only from
 * a change that actually affects the picked slot. Separately: the client's
 * own optimistic fold (`foldClient`, called with no `opts` from
 * use-pad-pipeline.ts) runs entirely non-strict (`strictFromSeq` undefined
 * -> `strict: false` for every event, packages/engine/src/core/events.ts:
 * 466/522), so an illegal bowler is NOT caught immediately client-side —
 * it looks accepted until the server round-trip rejects it after
 * `HOLD_MS`, which is a more likely source of "did my fix even take"
 * confusion than this reset. Left AS IS: no reproduction found for the
 * literal suspicion, and Part 1's fix (the bowler default is now always
 * eligible-or-empty) closes the most common path to an illegal FIRST tap
 * that this whole chain starts from. If this resurfaces, capture exact
 * pick-to-tap timing and whether a second device/tab was scoring the same
 * fixture concurrently — this file's own pure-builder test suite cannot
 * observe either.
 */
export function contextOverridesStale(overridesFor: unknown, currentState: unknown): boolean {
  return overridesFor !== currentState;
}

/**
 * S2-4 final fix wave I3 (controller ruling): whether the pending picks are DROPPED when the fold moves from
 * `overridesFor` to `currentState`. The chassis rule above, unless the skin's `contextOverridesSurvive` says this change
 * keeps them (a skin without the hook keeps today's behaviour exactly). Pure, so it is tested without a render.
 */
export function contextOverridesDropped(
  overridesFor: unknown,
  currentState: unknown,
  survive: ((prev: unknown, next: unknown) => boolean) | undefined,
): boolean {
  if (!contextOverridesStale(overridesFor, currentState)) return false;
  return !(survive?.(overridesFor, currentState) ?? false);
}

/**
 * R3 chassis sub-wave (owner ruling 2026-08-24, `_INDEX.md`, defects 1+2): the
 * slot a `{swap: id}` tile addresses, or `null`.
 *
 * FAIL-CLOSED, and that direction is deliberate — the opposite of
 * `filterTilesByBand`'s fail-open. An id no slot declares opens NOTHING rather
 * than falling back to the first slot: that fallback is precisely the defect
 * being fixed (one shared sheet for every swap tile, the side taken from
 * whichever slot happened to be first), so re-introducing it as an error path
 * would make the bug survive its own fix. Failing open costs a scorer a tap
 * that does nothing; failing to a fallback silently substitutes the WRONG
 * TEAM's player, which is a scoring error nobody would notice until the
 * timeline is read back.
 *
 * `slotId === null` is the ordinary "no sheet open" state — the host's own
 * `openSwapId`, which replaced R1's `swapOpen` boolean.
 */
export function resolveSwapSlot(slotId: string | null, slots: readonly SwapSlot[]): SwapSlot | null {
  if (slotId === null) return null;
  return slots.find((slot) => slot.id === slotId) ?? null;
}

/** Adapts a skin's primitive-only `SwapSlot` (types.ts) into swap-sheet.tsx's
 *  own concrete shapes — see types.ts's `SwapSlot` header for why the
 *  contract stays primitive-only (avoiding a circular type import) and why
 *  this adaptation, INCLUDING re-wrapping `policyMessage` through
 *  `refusalMessage()`, happens here rather than at the contract boundary. */
export function adaptSwapSlot(
  slot: SwapSlot,
  squads: SquadState,
): { spec: SwapSheetSpec; view: PoolView; policyVerdict: PolicyVerdict } {
  return {
    // R3 (defect 4): `candidates`/`blocked` cross verbatim, same field names on
    // both sides. A rename here is exactly where two narrowing idioms start to
    // drift, and dropping them here would leave the whole contract dead on the
    // production path while the sheet's own unit tests still passed.
    spec: {
      offLabel: slot.offLabel,
      onLabel: slot.onLabel,
      candidates: slot.candidates,
      offCandidates: slot.offCandidates,
      blocked: slot.blocked,
      // R5: same verbatim crossing, and the same reason. This adapter copies
      // BY HAND, so a field added to `SwapSlot` and to `SwapSheetSpec` but not
      // here is dead on the production path while both ends' unit tests stay
      // green — the defect this comment block was written for.
      candidateMeta: slot.candidateMeta,
      blockedCandidates: slot.blockedCandidates,
      // W2e Task 32 (M12b): same hand-copy, same reason -- a dropped `offOnly` leaves a retirement asking who comes ON.
      offOnly: slot.offOnly,
    },
    view: sidePool(slot.side, squads),
    policyVerdict: slot.policyOk
      ? { ok: true }
      : { ok: false, message: slot.policyMessage !== undefined ? refusalMessage(slot.policyMessage) : undefined },
  };
}

/**
 * R2b/task 4 (`_INDEX.md`, owner ruling): the ONE line that used to call
 * `props.skin.dock(held.eventType, view)` directly inside `PadHostV3`'s own
 * render body, extracted as a pure builder — same "data in, data out" split
 * as every other decision in this section. `null` while nothing is held —
 * the skin's own `dock()` is never called with nothing to build a dock for,
 * proved by the mutation suite (a skin that throws when called with no hold
 * must never actually be called here).
 *
 * `held.payload` is forwarded to `dock()` as its (optional) 3rd argument
 * VERBATIM — cricket's own no-ball/plain-single distinction (both dispatch
 * the identical `cricket.ball` event TYPE) is exactly why this widening
 * exists; see `SkinDefV3.dock`'s own doc, types.ts.
 */
/**
 * R6/task A — the host's stamping step, as a pure function so it can be driven
 * from a node test against a REAL engine module (`__tests__/clock.test.ts`
 * does exactly that: real skin tile -> this -> real `foldMatch`).
 *
 * The whole decision is delegated: `stampPayload` (../clock.ts) probes the
 * owning schema — `schemaFor` below — with the stamp applied, and keeps it
 * only if that schema parses. Nothing here mirrors which event types accept an
 * `at`: `at` is `GameTime.optional()` on all nine football payloads, on the
 * period kernel's seven, and on seven of the fourteen `CORE_EVENT_SCHEMAS`,
 * while the other seven are `z.strictObject`s that would reject the extra key
 * outright. See `stampPayload`'s own doc for why asking the engine beats a
 * skin-side list, and `schemaFor` for why the core table has to be reachable
 * at all.
 *
 * `eventSchemas` is OPTIONAL on `AnySportModule`, and a module without one
 * stamps nothing but its kernel events — the same fail-safe direction every
 * branch in this path takes: a pad that would have dispatched still dispatches.
 *
 * `floor` (S2-5 ruling 107) is the lowest `at` the stamp may carry in its own
 * period — the fold's `asOf`, for a SHARED clock only. A clock that follows
 * the ledger's clock events is read through a measured server offset, so it
 * can sit a second or two under a stamp another screen already recorded, and
 * the server refuses an event stamped below that (`NON_MONOTONIC_TIME`). See
 * `stampOf`. An unshared clock passes none, as before.
 */
export function stampFor(
  module: AnySportModule,
  type: string,
  payload: unknown,
  clock: PadClock | null,
  nowMs: number,
  floor?: GameTimeStamp,
): unknown {
  return stampPayload(payload, stampOf(clock, nowMs, floor), schemaFor(module, type));
}

/**
 * S2-5 ruling 107 — whether the clock's correction row stays open across a
 * change of the held clock. It closes when the PERIOD changes (it would be
 * offering to nudge a period the scorer has left) or the clock goes; it stays
 * open when a SHARED clock follows a new anchor in the same period, since a
 * Correct from this pad is itself such an anchor, and a row that shut on every
 * one would shut under the scorer's finger. An UNSHARED clock closes it on any re-seat,
 * as it did before ruling 107 (review I2); no skin declares one today (hockey and ice hockey share theirs since
 * 2026-11-18).
 */
export function correctionSurvives(prev: PadClock | null, next: PadClock | null, shared: boolean): boolean {
  return shared && prev !== null && next !== null && prev.period === next.period;
}

/**
 * The schema that owns `type` — the module's registry first, the KERNEL's
 * second.
 *
 * R6 review, gap 3. Consulting `module.eventSchemas` alone made the probe's
 * refusal arm dead code and left a real hole behind it: NO module registers a
 * `core.*` key (they are kernel-owned — `core/events.ts` validates them and
 * never forwards them to `module.apply`), so every kernel event a pad can send
 * fell through `stampPayload`'s `schema === undefined` arm and went out
 * unstamped however the clock read. `skins/period-shared.ts`'s `SWAP_TYPE` is
 * `core.lineup.substitution`, so a hockey line change — precisely the event a
 * window calculation reads `at` from — was the one thing a clocked pad could
 * never stamp.
 *
 * Both arms are now live and both are enumerated in `__tests__/clock.test.ts`
 * against the engine's own export: seven core types DECLARE `at`
 * (`core.suspend`, `core.resume`, and all five `core.lineup.*`) and seven are
 * `z.strictObject`s without it (`core.start`, `core.void`, `core.forfeit`,
 * `core.abandon`, `core.finalize`, `core.note`, `core.award`), which the probe
 * drops the stamp for rather than turning a dispatch that would have worked
 * into one that does not.
 *
 * `isCoreEventType` is the engine's own membership test rather than a bare
 * index, so an arbitrary type string cannot reach `Object.prototype` and hand
 * the probe something that merely looks callable. The module wins on a tie: a
 * sport that ever did register a `core.*` key of its own is answering about
 * its own payload.
 */
function schemaFor(module: AnySportModule, type: string): PayloadSchemaProbe | undefined {
  const own = module.eventSchemas?.[type];
  if (own !== undefined) return own;
  return isCoreEventType(type) ? CORE_EVENT_SCHEMAS[type] : undefined;
}

/**
 * R6/task A — the clock strip, extracted as a PURE presentational component
 * for the reason this file's own header gives: `PadHostV3` renders seven
 * independently-stateful nested primitives, which is exactly the shape the
 * node-only `_hook-harness` cannot walk. This one holds no state of its own,
 * so `__tests__/pad-host.test.ts` can render it and assert the real markup
 * instead of asserting a mirror of it.
 *
 * A DISPLAY PLUS TWO CONTROLS: start/stop it, and correct it. `aria-live="off"`
 * because a value that changes every second would otherwise be read out every
 * second.
 *
 * THE READOUT IS THE CONTROL (R6 fix pass 2, gap 7). The bar used to be
 * start/pause only, and always seated at 0, paused, per period — so a scorer who
 * reached the pad five minutes into a period stamped every `at` five minutes
 * low, and watched a penalty countdown that was wrong by the same amount, with
 * no way back. Starting late is the normal case, not the edge case.
 *
 * The correction is not a gear, a modal or a typed time. It is the time figure
 * itself: it sits in a shallow slate tray, which is what says "this is a field,
 * not a label", and pressing it reveals ONE subordinate row of two minute
 * nudges. At rest the bar is byte-identical to the one that already carries a
 * width sign-off, so the cost of the affordance is paid only by the scorer who
 * asks for it.
 *
 * AND IT IS NOT A SECOND SCORING SURFACE. Everything in the correction group is
 * monochrome — slate on slate, mono numerals, no accent — against a board whose
 * recording controls are large and coloured. Nothing here dispatches, and the
 * caption says so: a recorded time is a frozen fact and does not move.
 *
 * PURE, deliberately: `adjusting` is the HOST's state, not this component's, so
 * `__tests__/clock.test.ts` can render both halves of the disclosure and assert
 * the real markup rather than a mirror of it (apps/web vitest has no jsdom, so
 * a `useState` here would put the open state beyond every test in the tree).
 *
 * `fixtureId` — R6 fix pass 4, finding 6 (LOW). The disclosure's `id` used to
 * be the hardcoded literal `"v3-clock-adjust"`, document-unique by
 * construction; two clocked pads on one page (this repo's own harnesses
 * render side-by-side surfaces) produced duplicate ids and cross-wired the
 * `aria-controls` relationship — expanding one bar's disclosure could name
 * the WRONG one to assistive tech. `useId()` is unavailable in this repo's
 * node-only hook harness (`_hook-harness`), so the suffix comes from the one
 * value already guaranteed unique per pad: the fixture it is scoring.
 *
 * `display` — S2-5 ruling 108. The skin's own reading of `elapsed`
 * (`PadClockSpec.display`, football's match time), shown in the readout in
 * place of `formatClock(elapsed)` when given. Every other sport passes none.
 */
export function PadClockBar(props: {
  elapsed: number;
  display?: string;
  running: boolean;
  adjusting: boolean;
  onToggle: () => void;
  onToggleAdjust: () => void;
  onAdjust: (deltaSeconds: number) => void;
  fixtureId: string;
  t: TFn;
}) {
  const adjustId = `v3-clock-adjust-${props.fixtureId}`;
  return (
    <div className="space-y-1.5">
      <div
        data-role="v3-clock"
        data-running={props.running ? "yes" : "no"}
        data-adjusting={props.adjusting ? "yes" : "no"}
        className="flex items-center justify-between gap-2 rounded-full border border-slate-200 bg-white px-4 py-2"
      >
        <span className="min-w-0 flex-1 truncate text-xs font-semibold uppercase tracking-wider text-slate-500">
          {props.t("scorepad.clock.label")}
        </span>
        {/* The accessible name is the TIME, which is the information; what
         *  pressing does is carried by `aria-expanded` and the group it opens,
         *  and by the title. Naming the button "Correct the clock" instead would
         *  put the one number a scorer needs out of a screen reader's reach. */}
        <button
          type="button"
          data-role="v3-clock-value"
          aria-live="off"
          aria-expanded={props.adjusting}
          aria-controls={adjustId}
          title={props.t("scorepad.clock.adjust")}
          onClick={props.onToggleAdjust}
          style={{ minHeight: 44 }}
          className="shrink-0 rounded-lg bg-slate-50 px-2 text-right font-mono text-lg font-semibold tabular-nums text-slate-900 transition-colors hover:bg-slate-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-lime-400"
        >
          {props.display ?? formatClock(props.elapsed)}
        </button>
        <button
          type="button"
          data-role="v3-clock-toggle"
          onClick={props.onToggle}
          style={{ minHeight: 44, minWidth: 44 }}
          className="shrink-0 rounded-full px-3 text-sm font-semibold text-violet-700 transition-colors hover:bg-violet-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-lime-400"
        >
          {props.t(props.running ? "scorepad.clock.pause" : "scorepad.clock.start")}
        </button>
      </div>

      {props.adjusting && (
        <div id={adjustId} data-role="v3-clock-adjust" className="space-y-1">
          {/* Right-aligned, and content-sized: the row hangs off the readout it
             *  corrects rather than spanning the board like a tile. */}
          <div className="flex items-stretch justify-end gap-1.5">
            {/* Coarse OUTWARD, fine INWARD, and read left-to-right as a number
             *  line: −1 min, −10s, +10s, +1 min. The two a scorer reaches for
             *  most sit nearest the readout they correct. */}
            {[
              { role: "v3-clock-minus", delta: -CLOCK_NUDGE_SECONDS, label: "scorepad.clock.minute.off" },
              { role: "v3-clock-minus-fine", delta: -CLOCK_NUDGE_FINE_SECONDS, label: "scorepad.clock.second.off" },
              { role: "v3-clock-plus-fine", delta: CLOCK_NUDGE_FINE_SECONDS, label: "scorepad.clock.second.on" },
              { role: "v3-clock-plus", delta: CLOCK_NUDGE_SECONDS, label: "scorepad.clock.minute.on" },
            ].map((nudge) => (
              <button
                key={nudge.role}
                type="button"
                data-role={nudge.role}
                onClick={() => props.onAdjust(nudge.delta)}
                title={props.t(`${nudge.label}.hint`)}
                style={{ minHeight: 44 }}
                className="min-w-[44px] shrink-0 rounded-full border border-slate-200 bg-slate-50 px-3 font-mono text-[13px] font-semibold tabular-nums text-slate-700 transition-colors hover:bg-slate-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-lime-400"
              >
                {props.t(nudge.label)}
              </button>
            ))}
          </div>
          <p className="px-2 text-right text-[11px] leading-snug text-slate-500">{props.t("scorepad.clock.adjust.scope")}</p>
        </div>
      )}
    </div>
  );
}

export function resolveDockSpec(
  skin: SkinDefV3,
  held: { eventType: string; payload: unknown } | null,
  view: PadHostView,
): DockSpec | null {
  if (!held) return null;
  return dockFor(skin, held.eventType, view, held.payload as Record<string, unknown> | undefined);
}

/**
 * W2a (owner ruling D-O1; loop-H addendum 2) — THE dock a viewer is offered: the skin's own, minus every chip whose
 * write the server refuses this viewer. A chip only rewrites the held payload (`DockChip.mutate`), so "would this chip
 * write an organiser-only event" is the server's own predicate on the mutated payload — `isOrganiserOnlyEvent`, the
 * one list (scoring.ts's 403), never a second one. Chess is the case today: a scorer's
 * decisive tap offers "forfeit" and the drawn tap "double forfeit", each a 403 for anyone but an organiser.
 *
 * Read by BOTH the render (`resolveDockSpec`) and the dispatch's soft-commit decision, so the dock a scorer sees and
 * the hold the pad waits out can never disagree. Filtered on the chassis, not in a skin, for the reason
 * `filterTilesByBand` states: the predicate is sport-agnostic, and the next sport with a payload-scoped authority
 * write is covered without touching its skin.
 */
export function dockFor(
  skin: SkinDefV3,
  eventType: string,
  view: PadHostView,
  payload: Record<string, unknown> | undefined,
): DockSpec | null {
  const spec = skin.dock(eventType, view, payload);
  if (spec === null || view.canOrganise) return spec;
  const base = payload ?? {};
  return { ...spec, chips: spec.chips.filter((chip) => !isOrganiserOnlyEvent(eventType, chip.mutate(base))) };
}

/**
 * Soft-commit only when the skin has chips to enrich. Null dock, empty-chip
 * dock (plain cricket ball, unresolved card side), period advance, and any
 * other "nothing left to ask" event send immediately — waiting out HOLD_MS
 * would only delay the overlay (owner ruling 2026-09-13). A real dock (goal /
 * card person / six / noball bat-runs) still holds for the full window.
 *
 * `*.clock` (Pause / Start / Correct) never reaches this gate: `publishClock`
 * always `pipeline.submit`s. Soft-commit is for `send()` after dock resolution.
 */
export function usesSoftCommit(dock: DockSpec | null): boolean {
  return dock !== null && dock.chips.length > 0;
}

/**
 * W2d T18 (HK-TB-2, PS-7d; owner option A, 2026-10-20) — what the dispatch does with ONE tap, given the dock it would
 * open: `"send"` it now, `"hold"` it for the soft-commit window, or `"choose"` — queue NOTHING and ask the dock's
 * required question first (`DockSpec.requires`). A hockey goal is the case: the engine refuses it without its type,
 * so holding the bare tap would only drain a refusal six seconds later.
 *
 * `"choose"` only while the payload still lacks the field; the answered payload is re-planned by the same function
 * on the same dispatch, and lands on `"hold"`/`"send"` like any other tap. A required field that no chip of the dock
 * can set is a skin defect, refused by name here: rendered, it would be a question with no answer and only Cancel
 * to leave by — a goal that can never be recorded.
 */
export type SoftCommitPlan = "send" | "hold" | "choose";
/** `softCommitPlan` for a RENDER: a trapped dock (its refusal) renders nothing rather than throwing mid-render, which
 *  would blank the pad — the dispatch already raised the same refusal as the fallback banner. */
function softCommitPlanOrNull(dock: DockSpec | null, payload: Record<string, unknown> | undefined): SoftCommitPlan | null {
  try {
    return softCommitPlan(dock, payload);
  } catch {
    return null;
  }
}
export function softCommitPlan(dock: DockSpec | null, payload: Record<string, unknown> | undefined): SoftCommitPlan {
  const required = dock?.requires;
  if (dock !== null && required !== undefined && (payload ?? {})[required] === undefined) {
    const base = payload ?? {};
    if (!dock.chips.some((chip) => chip.mutate(base)[required] !== undefined)) {
      throw new Error(`softCommitPlan: the dock requires "${required}" but no chip of it can set it`);
    }
    return "choose";
  }
  return usesSoftCommit(dock) ? "hold" : "send";
}

/**
 * W2d T18 fix round 1 (m3) — whether a NEW tap may reach `dispatch` while a required question is open.
 *
 * Owner option A: nothing is queued until the goal's type is chosen, and Cancel is the one way to drop the goal. A
 * second tap that silently replaced the question dropped an unrecorded goal with no word to the scorer. So the question
 * is modal: while it is open every other tap is refused, NOT recorded, and the host says so on its own "that tap did
 * not stick" banner (`dispatchRefusal`) and brings the question back into view. The answer itself never comes through
 * here — `chooseDockChip` goes straight to `dispatch`.
 */
export function admitsTap(questionOpen: boolean): boolean {
  return !questionOpen;
}

/** What the ribbon's "Take back" does. See `takeBackAction`. */
export type TakeBackAction<T> = { readonly kind: "cancel-question" } | { readonly kind: "undo"; readonly target: T };

/**
 * W2d T18 fix round 1 (m2) — the ribbon's "Take back" is the scorer's undo of their LAST tap. With a required question
 * open, the last tap is the question's (nothing was queued for it), so Take back cancels the question — exactly what
 * the question's own Cancel does — and never voids the event before it. With no question open it is the ordinary undo
 * of `ribbonUndoTarget`'s answer; `null` when there is neither.
 */
export function takeBackAction<T>(questionOpen: boolean, undoTarget: T | null): TakeBackAction<T> | null {
  if (questionOpen) return { kind: "cancel-question" };
  return undoTarget === null ? null : { kind: "undo", target: undoTarget };
}

/**
 * R7-42/F (owner ruling on P-5, `_INDEX.md`) — "a doubles rally opens the
 * dock; if nobody answers within HOLD_MS the hold drains and the rally
 * submits with `wonBy` only... label the stat as partial wherever it
 * surfaces". This is that label's own predicate: whether a SETTLED event's
 * payload still lacks an attribution answer its own dock would offer for
 * it — chassis-level and sport-agnostic, driven entirely by the payload and
 * the skin's own REQUIRED `dock()` method (types.ts), never a stored flag.
 *
 * Deliberately NOT "did the hold's natural timer fire". A dock chip TAP
 * never releases the hold early — `detail-dock.tsx`'s own header: "dismissing
 * early sends immediately... exactly the same outcome as letting the window
 * expire on its own" — so an ANSWERED rally drains through the identical
 * natural timer an UNANSWERED one does. That signal cannot tell the two
 * apart; only the payload's own content can, which is why this calls
 * `skin.dock()` again with the FINAL payload rather than reading anything
 * recorded at hold time.
 *
 * `kind: "flag"` chips (types.ts, `DockChip.kind`) are excluded on purpose.
 * Football's own `ownGoal`/`penalty` are documented as skippable MODIFIERS
 * ("the dock closes on its own and the goal is already recorded") — an
 * ordinary goal that is neither is not "less than the scorer did", it is
 * the scorer correctly reporting an ordinary goal. A chip asks for something
 * only while it would fill in a field the payload lacks (`fillsGap`): a list is
 * made from the match as it is now, and the player an entry has booked or sent
 * off is no longer in it, so "one of the chips is the answer" cannot be asked
 * of the list. A dock whose answers only add to a complete entry says so
 * itself (`DockSpec.optional`).
 */
/**
 * R7/task D — does the chassis render its `data-role="v3-headline"` bar?
 *
 * Extracted rather than inlined at the JSX so it can be driven directly: the
 * host is not renderable in this workspace's test environment (node, no DOM),
 * and the whole point of this wave is that a declaration nobody can exercise
 * is a declaration nobody has checked.
 *
 * Two independent reasons NOT to render, and they must stay independent: the
 * engine published no usable headline at all (`summaryHeadline` degrades to
 * null rather than inventing copy), or the skin declares it already says all
 * of this itself. Omitting `ownsHeadline` means RENDER — see the method's own
 * doc for why the safe direction is a redundant bar rather than a lost result.
 */
export function shouldRenderHeadline(
  headline: string | null,
  skin: Pick<SkinDefV3, "ownsHeadline">,
  view: PadHostView,
): boolean {
  if (headline === null) return false;
  return !(skin.ownsHeadline?.(view) ?? false);
}

/** Whether this chip would fill in something the entry lacks, and not only put one answer in the place of another. */
function fillsGap(chip: DockChip, payload: Record<string, unknown>): boolean {
  const filled = chip.mutate(payload);
  return Object.keys(filled).some((field) => payload[field] === undefined && filled[field] !== undefined);
}

export function isPartialDockAnswer(
  skin: SkinDefV3,
  eventType: string,
  payload: Record<string, unknown>,
  view: PadHostView,
): boolean {
  const spec = skin.dock(eventType, view, payload);
  if (spec === null || spec.optional === true) return false;
  // W2d T18 fix round 1 (I1, m1). A dock that still REQUIRES an answer this stored payload lacks is a row recorded
  // BEFORE the requirement existed — an untyped hockey goal from before the deploy. It is not partial: the rule that
  // reads the answer already reads its absence (B3: an untyped goal is a field goal), and every live write carries it.
  // Calling it partial offered the amendment, whose re-append is this payload VERBATIM (`amendPlan`) — the very write
  // the strict path now refuses (GOAL_KIND_REQUIRED), with its bound void left queued behind the refusal.
  if (spec.requires !== undefined && payload[spec.requires] === undefined) return false;
  const attribution = spec.chips.filter((chip) => chip.kind !== "flag");
  if (attribution.length === 0) return false;
  return attribution.every((chip) => fillsGap(chip, payload));
}

/** R8/#675 — the two events an amendment IS. See `amendPlan` below. */
export interface AmendPlan {
  /** The original event, to be named by a `core.void`. */
  readonly voidId: string;
  /** Re-appended VERBATIM — the original's own type… */
  readonly type: string;
  /** …and its own payload, `at` stamp and all. */
  readonly payload: Record<string, unknown>;
}

/**
 * R8/#675 (owner ruling) — "tapping the Partial badge reopens that event's
 * detail dock so the scorer can supply the detail that was missed… appended,
 * the original never rewritten in place".
 *
 * WHAT AN AMENDMENT IS, AND WHY IT INVENTS NO EVENT TYPE. The engine has no
 * `core.amend`, and this pad may not mint one. It does not need to: the engine
 * already names its correction model, in its own words, beside the monotonic
 * time guard (packages/engine/src/core/events.ts §4.1) — "Void back to the
 * mistake, then re-append." So an amendment is `core.void` naming the original,
 * plus a re-append of the SAME event type carrying the payload the dock has
 * since completed. Both types already exist, no payload schema is loosened, and
 * the ledger only ever grows: the original stays in it, voided and visible,
 * byte for byte as it was recorded.
 *
 * WHY THE PAYLOAD IS COPIED VERBATIM AND NOT RE-STAMPED. `send` puts a fresh
 * `at` on everything it dispatches (`stampFor`, below) because it is stamping
 * the moment of a TAP. This is not a tap; it is the same event being recorded
 * again, and moving its game time to "now" would make a correction lie about
 * when the goal was scored. Carrying the original stamp is also what keeps the
 * re-append legal: the void removes the only stamp the replacement could have
 * been beaten by, which is exactly the case §4.1 describes as landing "forward
 * of whatever survives".
 *
 * The re-append therefore also bypasses `dispatch`/`createSkinDispatch`. That
 * gate exists so a SKIN cannot emit a type the current phase does not declare;
 * this type is not a skin's proposal at all — it is already in the ledger, and
 * a set boundary crossed since would otherwise refuse a correction to the very
 * rally that caused it.
 *
 * Pure and total: `null` for an id this ledger does not carry, and for a
 * `core.void` row, which the engine refuses to void a second time
 * (`resolveVoids`: "voids are not themselves voidable"). Whether the row is
 * amendable AT ALL — partial, unvoided, owned, and the newest thing the fold
 * still applies — is `activity.tsx`'s `canAmendRow`, next to the badge that
 * asks the question.
 */
export function amendPlan(
  eventId: string,
  events: readonly { id: string; type: string; payload: unknown }[],
): AmendPlan | null {
  const target = events.find((event) => event.id === eventId);
  if (target === undefined || target.type === "core.void") return null;
  return { voidId: target.id, type: target.type, payload: (target.payload ?? {}) as Record<string, unknown> };
}

/** The two pipeline calls `runEnding` needs, narrowed to exactly what it uses so
 *  a node test can drive it over a REAL `QueueStore` without a React tree.
 *  (`runAmend` used these too until R55; it now makes one call — `CorrectSubmitter`.) */
export interface AmendSubmitters {
  /** `pad-host`'s own `heldSubmit`, plus the release hook. `onReleased` runs
   *  when — and ONLY when — the held entry actually leaves the hold: the
   *  natural tick, an explicit "Send now" (`releaseHeld`), or a following tap
   *  flushing it (`flushHeldBefore`). Verified in `queue.ts`, not assumed:
   *  `dropHeld` (:298) cancels the tick and deletes the entry WITHOUT calling
   *  `onDue`. `null` is `submitHeld`'s double-submit refusal — nothing was
   *  held, so nothing will ever be released. */
  submitHeld: (type: string, payload: unknown) => Promise<{ heldId: string; heldUntil: number } | null>;
  /** `opts.dropWith` is the whole mechanism — see `runEnding` below. */
  submit: (type: string, payload: unknown, opts?: { dropWith?: string }) => Promise<void>;
}

/** R55 — the ONE pipeline call `runAmend` makes, narrowed so a node test can drive it without a React tree: `pad-host`'s
 *  `heldCorrection` over the pipeline's `submitCorrection`. `null` is its double-submit refusal: nothing was held. */
export interface CorrectSubmitter {
  submitCorrection: (type: string, payload: unknown, replaces: string) => Promise<{ heldId: string; heldUntil: number } | null>;
}

/**
 * R8/#675 — the amendment's two events, bound so they live or die TOGETHER.
 *
 * An amendment is a `core.void` of the original plus a re-append of it carrying
 * the detail the hold window cut short (see `amendPlan`). The re-append goes out
 * HELD, so for a whole `HOLD_MS` the scorer is looking at an open dock that
 * invites them to linger — and during that window the pad can be taken back,
 * reloaded, crashed, or discarded by a mobile browser. The binding therefore
 * needs TWO properties at once, and each of the two obvious designs has exactly
 * one of them. Both shipped here, and each was caught in review:
 *
 *  - ROUND 1, the void as an ordinary SIBLING enqueued beside the replacement.
 *    Durable — it survived a reload — but nothing could cancel it. Take-back
 *    (`ribbonUndoTarget` offers it on a held tap; the row's Void routes
 *    the same way) dropped the replacement and STRANDED the void, which drained
 *    alone and DELETED a scored event.
 *  - ROUND 2, the void fired from the held entry's release CLOSURE. Cancellable
 *    — a drop never calls it — but a closure is not durable. `ticksByStore`
 *    (queue.ts) is an in-memory WeakMap keyed on the store OBJECT, registered
 *    only by `enqueueHeld`; the resume path calls `releaseHeld` on a FRESH store
 *    whose tick map is empty, so `onDue` never runs. The replacement sent, the
 *    void did not, and the point DOUBLED — silently, durably, and only
 *    discoverable by a scorer noticing a wrong score.
 *
 * Swapping one for the other is how a fix round produces a mirror-image defect.
 * Do not "simplify" this back to either.
 *
 * WHAT ENFORCES EACH PROPERTY, line by line — all of it now inside the
 * pipeline's ONE call, `submitCorrection`:
 *
 *  - DURABLE: the void is written into the queue in the same step as the held
 *    replacement, bound by `dropWith`, persisted to IndexedDB. A reload finds
 *    both entries and resumes them in order.
 *  - CANCELLABLE: `queue.ts`'s `dropHeld` cascade-deletes every entry whose
 *    `dropWith` names the id it is dropping. Take-back removes the replacement
 *    AND its void, leaving the original event untouched.
 *
 * R55/R56 (per-sport overlay design §1, owner "apply rec" 2026-11-30): ONE
 * REQUEST. The two used to drain as two appends — the replacement, then (after
 * its ack) the void — and between them every reader saw BOTH events (football
 * 2-0 for one goal), and a Correct of the event that decided the match was
 * refused outright (the replacement folded against a decided stream). The
 * replacement now names the event it `replaces`, and the drain sends it and its
 * bound void as ONE request (`replaces_event_id`), which the server writes in
 * one transaction: its void, then the replacement, validated as the stream
 * without the original plus the replacement. The void entry stays in the queue
 * only for what it was always for — the slot count, the optimistic fold, the
 * take-back cascade — and is acked from the same answer.
 *
 * `null` from `submitCorrection` is the pipeline's own double-submit refusal —
 * nothing was held, so nothing is queued at all.
 *
 * Pure of React on purpose. The queue behaviour — durable, cancellable, one
 * request — is pinned over the REAL hook in `__tests__/use-pad-pipeline.test.tsx`
 * ("R8/#675", "R55"), the one suite that owns the resume seam.
 */
export async function runAmend(plan: AmendPlan, io: CorrectSubmitter): Promise<string | null> {
  const held = await io.submitCorrection(plan.type, plan.payload, plan.voidId);
  return held === null ? null : held.heldId;
}

// ---------------------------------------------------------------------------
// W2e Task 30 (D3, D13; rule X-SE-1) — a disqualifying sanction ends the match FROM THE PAD
// ---------------------------------------------------------------------------
//
// A sanction at a level the module declares as ENDING the match (`module.sanctionEnding.endLevels`: badminton's black card,
// tennis's default) is followed by its ending, `core.forfeit{by, reason:"disqualified"}` against the same side. Until that
// forfeit is recorded the write path refuses everything but a forfeit, an abandon or a void (`ENDING_SANCTION_PENDING`),
// so the pad must never leave a scorer holding the sanction alone: it sends the PAIR on the sheet's one Confirm, and it
// opens on the ending prompt for a ledger that is already pending (a failed second append, a reload, a match that was in
// progress when the rule shipped).
//
// Everything below is pure of React so a node test drives it over a real queue store and the engine's own readers.

/** What a confirmed end-level sanction sends: the sanction itself, and the sanctioned entrant its ending names. */
export interface EndingPlan {
  readonly type: string;
  readonly payload: Record<string, unknown>;
  /** The sanctioned entrant: the `by` of both the sanction and the forfeit that ends the match. */
  readonly by: string;
  /** The ending's reason: `disqualified` after an END level (D3, badminton's black card, tennis's default), `retired` after a
   *  PROMPT level the scorer answered "no" to (D12, volleyball's incomplete team). The engine's `scorerMayForfeit` admits each
   *  only after its own class of level. */
  readonly reason: "disqualified" | "retired";
}

/**
 * The plan for `type`/`payload`, or null when it is not an ending: not the module's declared sanction event, no entrant
 * named, or a level that does not end the match (a warning is one ordinary event). The levels are the ENGINE's declaration,
 * read here, never a list of this file's own.
 *
 * An END level is an ending, `disqualified`. A PROMPT level (volleyball, D12) is an ending only when the scorer answered the
 * sheet's question "no" (`sideRetires`) and then it is `retired`; asked about a level the declaration does not prompt on, a
 * stray `sideRetires` is ignored, so an answer that was never asked cannot end a match.
 */
export function endingPlanOf(module: AnySportModule, type: string, payload: unknown, sideRetires = false): EndingPlan | null {
  const decl = module.sanctionEnding;
  if (decl === undefined || type !== decl.eventType) return null;
  if (typeof payload !== "object" || payload === null) return null;
  const fields = payload as Record<string, unknown>;
  if (typeof fields.by !== "string" || fields.by.length === 0) return null;
  if (typeof fields.level !== "string") return null;
  if (decl.endLevels.includes(fields.level)) return { type, payload: fields, by: fields.by, reason: "disqualified" };
  if (sideRetires && decl.promptLevels.includes(fields.level)) return { type, payload: fields, by: fields.by, reason: "retired" };
  return null;
}

/**
 * The ending's two events, bound so they live or die TOGETHER — `runAmend`'s mechanism for the same reason.
 *
 * The sanction goes out HELD (`submitHeld`, the identical path an ordinary tap takes), and the forfeit is written behind it
 * with `dropWith` naming the held entry. That durable field is the whole binding: a reload finds both entries and resumes
 * them in order (the sanction drains first, the forfeit behind it), and Take back during the hold (`queue.ts`'s `dropHeld`
 * cascade) removes BOTH, so the forfeit can never drain alone and end a match the scorer took back. Do not send the forfeit
 * from the sanction's release closure: a closure does not survive a reload (`runAmend`'s round 2).
 *
 * `null` from `submitHeld` is the pipeline's own double-submit refusal: nothing was held, so no forfeit is written.
 */
export async function runEnding(plan: EndingPlan, io: AmendSubmitters): Promise<string | null> {
  const held = await io.submitHeld(plan.type, plan.payload);
  if (held === null) return null;
  // One literal per reason, not `reason: plan.reason`: forfeit-vocabulary-scan reads every `core.forfeit` write's reason as a
  // literal against the engine's closed vocabulary, and a variable would be a named exception there.
  if (plan.reason === "retired") await io.submit("core.forfeit", { by: plan.by, reason: "retired" }, { dropWith: held.heldId });
  else await io.submit("core.forfeit", { by: plan.by, reason: "disqualified" }, { dropWith: held.heldId });
  return held.heldId;
}

/**
 * Whether a NEW tap may reach `dispatch` while an ending prompt is open — `admitsTap`'s sibling, the same modal shape. With
 * an ending pending the write path refuses everything but the ending, so a tap would be sent to be refused; the host refuses
 * it first, says so, and leaves the prompt in front.
 */
export function admitsTapWhileEndingPending(pending: PendingEndingSanction | null): boolean {
  return pending === null;
}

/** The ending prompt's model: who was sanctioned, which live row to void, and what THIS viewer may do about it. */
export interface EndingPromptModel extends PendingEndingSanction {
  /** The sanctioned side, found from the lineups' entrant ids. */
  readonly side: "home" | "away";
  /** The live sanction row the prompt is about — what "Void the sanction" voids. */
  readonly sanctionId: string;
  /** The server lets this viewer record the ending: an organiser, or a scorer whose last live event IS the sanction (D13). */
  readonly canRecord: boolean;
  /** The pad lets this viewer void that row: the ledger's own rule (`activityRowState`). */
  readonly canVoid: boolean;
}

export interface EndingPromptInput {
  readonly module: AnySportModule;
  /** Hall TV task 10 re-review: the pad was opened from a court screen's scan, whose link the server never lets record an
   *  ending (`deviceLinkFromScreen`). Absent: an ordinary pad. */
  readonly screenScan?: boolean;
  /** The ledger the viewer sees: the server's rows plus this pad's queued writes. */
  readonly rows: readonly ActivityEvent[];
  /** The fold of those rows with its kernel facts (`pipeline.facts`; W7a: its active Time, so a time-called match is decided). */
  readonly facts: FoldedOutcomeFacts<unknown>;
  readonly canOrganise: boolean;
  readonly ownEventIds: ReadonlySet<string>;
  readonly deviceLinkId: string | null;
  readonly lineups: LineupPair;
}

/**
 * The ending prompt for this ledger, or null when no ending is pending. "Pending" is the ENGINE's one definition
 * (`pendingEndingSanction` over `matchEndFacts`): the same reading the write path refuses scoring on, so the pad is open on
 * the prompt exactly when the server would refuse a tap with `ENDING_SANCTION_PENDING`.
 *
 * `settlement` is read as null, as before engine 12.0.0 (the pipeline's facts now carry it, but this reading is unchanged by the
 * bump): a match whose ONLY decision is a settle therefore still reads as pending here; the server's own
 * reading counts the settle as the decision, so it takes the next write, and the organiser resolves the prompt from the
 * console.
 *
 * `canRecord` is asked of the SERVER's predicate (`scorerMayForfeit` over `lastLiveEvent`), so a scorer is offered the
 * ending only where the same forfeit would be admitted. Where it would not be (a pre-W2e ledger with rallies behind the
 * card), the prompt says who can resolve it instead of sending a request that returns the server's English 403.
 */
export function endingPromptOf(input: EndingPromptInput): EndingPromptModel | null {
  const { module, rows } = input;
  // A sport that declares no ending never has one: not an assumption, the declaration's own absence.
  const decl = module.sanctionEnding;
  if (decl === undefined) return null;
  // W7a (engine 12.0.0): the fold's `timeCall` rides through, so a time-called match is decided and owes no ending.
  const facts = matchEndFacts(module, foldedFactsOf({ ...input.facts, state: input.facts.state as never, settlement: null }), rows);
  const pending = pendingEndingSanction(module, rows, facts);
  if (pending === null) return null;
  // Two assumptions the engine's reading hands us, each a GUARD (W2e T30 fix round 1, M-2 and M-3): a pending ending is
  // about a live sanction row, and about one of the two lineups' entrants. Either failing means the pad and the engine
  // disagree about the ledger; the answer is a plain error that pages, never "no prompt" (the board would then offer taps
  // the write path refuses) and never a guess at the side (the prompt would name the wrong entrant).
  const sanction = sanctionRowOf(decl.eventType, pending, rows);
  const side = sideOfEntrant(input.lineups, pending.by);
  return {
    by: pending.by,
    level: pending.level,
    side,
    sanctionId: sanction.id,
    canRecord:
      input.screenScan !== true &&
      (input.canOrganise || scorerMayForfeit(module, lastLiveEvent(rows), { by: pending.by, reason: "disqualified" })),
    canVoid: activityRowState(sanction, rows, input.ownEventIds, input.deviceLinkId, true, input.deviceLinkId === null).canVoid,
  };
}

/** Which lineup `entrantId` is: "home" or "away". Neither is a broken invariant, not a default. */
function sideOfEntrant(lineups: LineupPair, entrantId: string): "home" | "away" {
  if (lineups.home.entrantId === entrantId) return "home";
  if (lineups.away.entrantId === entrantId) return "away";
  throw new Error(
    `endingPromptOf: the sanctioned entrant "${entrantId}" is neither lineup's entrant ("${lineups.home.entrantId}", "${lineups.away.entrantId}")`,
  );
}

/**
 * The LIVE row of `eventType` the pending ending is about: the latest one carrying the pending side and level. The engine's
 * `pendingEndingSanction` reads the same rows by the same void rule, so a pending ending always has one; none is a broken
 * invariant and throws (M-2) instead of reading as "no prompt".
 */
export function sanctionRowOf(eventType: string, pending: PendingEndingSanction, rows: readonly ActivityEvent[]): ActivityEvent {
  const voided = new Set<string>();
  for (const row of rows) if (row.type === "core.void" && typeof row.voids === "string") voided.add(row.voids);
  for (let i = rows.length - 1; i >= 0; i--) {
    const row = rows[i]!;
    if (row.type !== eventType || voided.has(row.id)) continue;
    const fields = (row.payload ?? {}) as { by?: unknown; level?: unknown };
    if (fields.by === pending.by && fields.level === pending.level) return row;
  }
  throw new Error(
    `endingPromptOf: no live ${eventType} row for the pending ending (by ${pending.by}, level ${pending.level}) in ${rows.length} ledger rows`,
  );
}

// ---------------------------------------------------------------------------
// PadHostV3 — the React shell
// ---------------------------------------------------------------------------

const EMPTY_SPEC: PadSpec = { panels: [], fidelity: {} };

export interface PadHostV3Props {
  module: AnySportModule;
  cfg: unknown;
  /** W2a Task 12 — copied into `PadHostView.stageKind`; see its doc (types.ts). */
  stageKind: string | null;
  /** W2c Task 15 (X-SR-7, owner P-1 "A") — the rules version `cfg` was loaded with; forwarded to `usePadPipeline`,
   *  whose `cfg` (the loaded one, or the rules it reloaded after a correction) is the one this host reads everywhere.
   *  Absent: the pad sends no version and never reloads. */
  rulesVersion?: number;
  /** W2a D-O1 — copied into `PadHostView.canOrganise`; see its doc (types.ts). False for every device link. */
  canOrganise: boolean;
  /** Quick match (decision log 2026-11-13): a guest's pad in the system org. Caps the band at the sport's quick match
   *  ceiling and drops the strip's person pickers (`capBand` / `withoutPersonSlots`). Absent: an ordinary pad. */
  quickMatch?: boolean;
  /** Hall TV task 10 re-review (owner 2026-12-07): this pad was opened from a court screen's scan (`device_links.tv_link_id`),
   *  in any org. It records no ending (`screenScanSkin`, the prompt's `canRecord`) and asks no withdrawal preview, all of which
   *  the server refuses that link. Absent: an ordinary pad. */
  screenScan?: boolean;
  /** Task 10b: rows the ledger read says this link may void though it did not record them (`screen_entry_voidable`: a quick
   *  match's guest and what a court screen's scan recorded; server link-void.ts). Offered and worded as such by the ledger,
   *  the ribbon and the ending prompt. Absent or empty: only its own rows, as before. */
  screenEntryIds?: ReadonlySet<string>;
  /** W7b PR 2: the entries a player's report wrote (`reported_span` of the match's `/state`). Those made up to carry the score are not listed and the
   *  ribbon does not name them; the fold, and what may be taken back, read them all. Absent: a match nobody reported. */
  reportedSpan?: ReportedMatch;
  /** W2a fix round 1 (I2) — copied into `PadHostView.entrantNames`; see its doc (types.ts). */
  entrantNames: PadHostView["entrantNames"];
  /** G9 #110 — the name each side is called by where the pad says the side word, built by `ScorePad` (registry.tsx)
   *  from the two entrant names (side-words.ts). Wraps this host's own `t`, as it wraps the skin factory's. Required: a
   *  forgotten producer is a tsc error, never a pad back on Home/Away. */
  sideWords: SideWords;
  fixtureId: string;
  /** P2 #15/#197 — the fixture's division: a match with no band pick of its own opens at the division's latest
   *  (`usePadBand`). Absent (a hand-built mount): the band is remembered per fixture only. */
  divisionId?: string | null;
  lineups: LineupPair;
  identity: OwnIdentity;
  transport: PadTransport;
  /** W1 / Task 4: there is no `band` prop any more. The recording band is
   *  the SCORER'S pick, owned by this host (see `defaultBandFor` /
   *  `resolveInitialBand` above), remembered per fixture, and changed from
   *  the Recording chip mid-match. Nothing upstream resolves one, because
   *  nothing upstream has the standing to. */
  entitlements: Readonly<Record<string, boolean>>;
  initialEvents?: readonly EventEnvelope[];
  queueDbName?: string;
  personNames?: Readonly<Record<string, string>>;
  /**
   * R7-46 — a sink the host publishes its `isPartial` predicate to, for
   * chrome that mounts the ledger ITSELF (`showActivity: false`).
   *
   * WHY THIS EXISTS. `isPartialDockAnswer` needs the skin AND a live
   * `PadHostView` — cfg, state, summary, phase, band, entitlements, squads,
   * events, context overrides and the host clock's live reading. The organiser
   * console has none of that: it passes `hideActivity` and renders its own
   * `<ActivityPanel>` one level out, which meant the partial badge was wired
   * on the device pad and INERT on the console — the one screen whose whole
   * job is telling an organiser what the courtside scorer left incomplete.
   *
   * WHY A HANDOFF RATHER THAN A SECOND CONSTRUCTION SITE. The console could
   * assemble a `PadHostView` of its own from `live.state` + cfg + lineups.
   * It must not: `fixture-console.tsx`'s R7-28 comment records what happened
   * the last time this exact bag was built twice — `plural` was added to one
   * site only, and the same rally read "1 pt" in the pad's ribbon and "1 pts"
   * in the console's ledger, on one screen. One construction site, published
   * upward.
   *
   * KNOWN GAP, recorded rather than hidden: the pad unmounts when a fixture is
   * decided, and never mounts at all on a fresh load of an already-decided
   * fixture — so the box is empty there and the console's rows carry no
   * partial badge. Rows already on screen keep theirs (the box is not cleared
   * on unmount, deliberately). Closing that needs the predicate to survive
   * without a pad, which is a bigger change than this one.
   */
  onPartialResolver?: (resolve: (eventType: string, payload: Record<string, unknown>) => boolean) => void;
  /**
   * R7/C1 (D-4, ruling R7-1) — whether THIS host also mounts the activity
   * ledger. Default true, which is the device link and every other surface
   * with no chrome of its own: `/score/[token]` has no page around the pad,
   * so the panel here is the only history a courtside scorer ever sees.
   *
   * The organiser console passes false and mounts the SAME component itself,
   * one level out — with void authority, provenance and the audit strip, and
   * outliving the pad, which unmounts the moment a fixture is decided. Two
   * mounts of one component, never two panels on one screen.
   */
  showActivity?: boolean;
  /** The resolved v3 skin — a REQUIRED prop, unlike the legacy renderer's
   *  registry-consulting default: registry.tsx already resolves this
   *  before choosing the v3 lane at all, so passing it explicitly keeps
   *  ONE place deciding which skin renders. */
  skin: SkinDefV3;
  /** The pad's fold, its summary, and the highest seq it knows (held and queued taps included) — see the report effect. */
  onStateChange?: (state: unknown, summary: unknown, tip: number) => void;
  onEvents?: (events: readonly EventEnvelope[]) => void;
  /** Scorer sheets §4.5 — fired when the pipeline's latest refusal is one that
   *  ends this surface's rights on the fixture (`CHROME_TERMINAL_CODES`), so the
   *  chrome can leave the pad. The pad still shows its own refusal banner. */
  onTerminalRefusal?: (rejection: RejectionInfo) => void;
  /** W2c Task 15 (X-SR-7) — fired once per correction this pad reloaded (`usePadPipeline`'s `rulesChanged`), with the
   *  version it now scores to and the line that says the rules now (null: the server has no words for them). The device chrome
   *  keeps its own writes ("Void my last entry") on the same version, or its next write would be refused for a correction the
   *  pad already follows; both pages say the line in the phone's match details. */
  onRulesChanged?: (rulesVersion: number, formatLine: string | null) => void;
  /** Load-bearing for REALTIME specifically, and for nothing else on this
   *  host. `transport` above is ALREADY built with the right credential by
   *  registry.tsx (`deviceLinkTransport` vs `sessionTransport`), so reads and
   *  writes are authorised without this prop. But `useFixtureStream` mints
   *  its OWN token from a separate public endpoint
   *  (`/api/v1/public/fixtures/[id]/realtime-token`) and needs the raw mode to
   *  send `Bearer dl_`. Absent it, `usePadPipeline` falls back to
   *  `SESSION_AUTH`, that request goes out unauthenticated, the token door
   *  refuses a fixture in a private competition, and a courtside device-link
   *  pad silently runs on the 15s poll instead of realtime — with no error
   *  anywhere. Forwarded from `ScorePadProps.auth`.
   *
   *  REQUIRED, not optional, and deliberately so (W1 review finding I5,
   *  2026-09-21). `auth?:` plus a `?? SESSION_AUTH` default is the exact
   *  shape that let this ship inert in the first place: registry.tsx simply
   *  did not forward the prop, the default silently absorbed it, and tsc had
   *  nothing to say. `ScorePadProps.auth` is already required and there is
   *  exactly one mount (`registry.tsx`), so the `?` bought no caller
   *  anything — it only disarmed the compiler. Keep it required: the next
   *  dropped forward should be a build error, not a silent downgrade to
   *  polling. */
  auth: PadAuthMode;
  /** Runs the pad full screen on a phone, for a skin with a phone board (`SkinDefV3.phoneBoard`). Absent: never a phone pad. */
  phone?: PhoneHostProps;
}

/** The pad at a tap. Answers that come after the hold change the entry's id, and not this. */
interface Before {
  /** The id the entry had then. */
  id: string;
  /** `pipeline.events`, without the entry itself. */
  events: readonly EventEnvelope[];
}

interface HeldTap {
  id: string;
  until: number;
  eventType: string;
  /** The tap's own payload, captured at hold time. Never changed. */
  tapped: unknown;
  /** R2b/task 4: the same payload with every answer given since — what
   *  `resolveDockSpec` forwards to `skin.dock()`'s optional 3rd argument
   *  (see that function's own doc, above). */
  payload: unknown;
  before: Before;
  /** It is an answer that came after the hold, and stands for the entry it answers: taking it back takes that one back too. */
  late?: true;
}

type Tap = Pick<HeldTap, "id" | "eventType" | "tapped" | "payload" | "before">;

/** The entry the phone pad's question is open about (`SkinDefV3.phoneFollowUp`). Not a `HeldTap`: the question outlives the hold. */
interface Asking {
  id: string;
  eventType: string;
  /** What it asks, given the answers so far and the match (`askedView`). The skin's `phoneFollowUp`, until a skip leads elsewhere. */
  ask: (payload: Record<string, unknown>, view: PadHostView) => PhoneFollowUp | null;
  /** As in `HeldTap`. */
  tapped: Record<string, unknown>;
  payload: Record<string, unknown>;
  before: Before;
  /** An answer is on its way into the entry, and this is the question as it was answered. */
  writing: PhoneFollowUp | null;
  /** The number and the payload the entry has, while the number on the sheet is another one. After the entry was sent each step would be a correction,
   *  which is a take-back and a new entry in the history: so the steps stay on the sheet, and the last number goes out once (`sendNumber`). */
  behind?: { value: number; payload: Record<string, unknown> };
  /** The entry that the last answer corrected. It stands again when the server refuses the answer. */
  was?: string;
}

/** What a question adds, or the one its skip leads to (`PhoneFollowUp.adds`), and what asks that. Null: neither adds anything. */
function offerOf(ask: Asking["ask"], payload: Asking["payload"], seen: PadHostView): { ask: Asking["ask"]; adds: NonNullable<PhoneFollowUp["adds"]> } | null {
  const first = ask(payload, seen);
  if (first?.adds !== undefined) return { ask, adds: first.adds };
  const skip = first?.afterSkip;
  const next = skip?.(payload, seen)?.adds;
  return skip === undefined || next === undefined ? null : { ask: skip, adds: next };
}

/** An entry that a question's own row records (`PhoneFollowUp.adds`). `unlessRecorded`: as in `PendingEvent`. */
interface AddedEntry {
  asks: boolean;
  unlessRecorded: OfferedAfter | undefined;
}

/** W2d T18 — a tap whose dock asks a REQUIRED question (`softCommitPlan` → "choose"): nothing is queued while this is
 *  set. `key` remounts `ChoiceDock` per tap, so a fresh question never inherits the last one's claimed chip. */
interface PendingChoice {
  key: number;
  eventType: string;
  payload: Record<string, unknown>;
}

const NO_ENTITLEMENTS: Readonly<Record<string, boolean>> = {};
const NO_NAMES: Readonly<Record<string, string>> = {};

/**
 * Hand the chrome around the pad (`onEvents`) the pipeline's ledger each time
 * it CHANGES — a submit, an ack, a foreign-write merge — and never the ledger
 * it was seeded with.
 *
 * The seed is the server bootstrap the chrome rendered from in the same
 * request, so reporting it tells the chrome nothing. It is not free, either:
 * both consumers (`fixture-console.tsx` and `device-score-pad.tsx`) answer
 * `onEvents` with a `/state` + `/events` resync under `padSyncing`, which
 * greys Start match, Undo, Void and Forfeit until it returns. Fired at mount,
 * that greyed the one filled button on the page for a round trip after every
 * load, and a tap landing in it was dropped by the browser — found as a CI
 * flake (run 35969236588: the trace's snapshot at the click shows the button
 * `disabled`, and the ledger stayed `[]`).
 *
 * "Changed" is identity against the last list reported, starting from the
 * seed: `pipeline.events` is a memo over `ledgerEvents` and
 * `pendingEnvelopes`, so it moves exactly when one of those is committed.
 * Identity rather than a first-run flag, so a development StrictMode
 * mount/unmount/remount replays the SAME seed and still reports nothing. A
 * restored offline queue is a real change (`commitPendingEnvelopes` after
 * mount) and is still reported.
 */
export function useReportLedgerChanges(
  events: readonly EventEnvelope[],
  onEvents: ((events: readonly EventEnvelope[]) => void) | undefined,
): void {
  const reported = useRef(events);
  useEffect(() => {
    if (events === reported.current) return;
    reported.current = events;
    onEvents?.(events);
  }, [events, onEvents]);
}

export function PadHostV3(props: PadHostV3Props) {
  const msg = useMsg();
  // Widens useMsg()'s MessageKey-only param to the loose `string` every v3
  // primitive's own `t` prop declares (tile-grid.tsx's own header explains
  // why: TileSpec.label/DockChip.label/ContextSlot.label are skin-authored
  // plain strings, not literal MessageKeys) — MsgFn's narrower parameter
  // is not itself assignable where the wider TFn is expected, so this is a
  // real (and safe) widening, not a formality.
  const msgT: TFn = useCallback((key: string, vars?: Record<string, string | number>) => msg(key as MessageKey, vars), [msg]);
  // Each named side's name in place of its side word (side-words.ts), the same words the skin factory's `t` carries.
  const t: TFn = useMemo(() => withSideWords(msgT, props.sideWords), [msgT, props.sideWords]);
  // Plural selection needs a count AND the locale, neither of which `t` or a
  // skin factory carries — see `ActivityDetailContext.plural`'s own doc.
  // Resolved HERE, from the same provider `useMsg` reads, so a skin never
  // reaches for a locale itself.
  const pluralMsg = useMsgPlural();

  // Fix round 4 (item 7): a tap refused because the match has other players now - the page loads them and says the tap was lost.
  const reportPlayersChanged = useReportPlayersChanged();
  const reloadMatch = useReloadMatch();
  const onRefused = useCallback(
    ({ code, event }: { code: string; event: PendingEvent }) => {
      // NOT_FOUND: the match itself is gone (a mexicano round drawn again, or undone).
      if (code !== FIXTURE_PLAYERS_CHANGED && code !== "NOT_FOUND") return;
      reportPlayersChanged({ ...refusedEntry(event.type), gone: code === "NOT_FOUND", madeFor: event.sides });
    },
    [reportPlayersChanged],
  );

  const { phoneAddsTo } = props.skin;
  const home = props.lineups.home.entrantId;
  const away = props.lineups.away.entrantId;
  const addsTo = useMemo<AddsTo | undefined>(
    () => (phoneAddsTo === undefined ? undefined : ({ type, payload }) => phoneAddsTo({ type, payload: (payload ?? {}) as Record<string, unknown> }, { home, away })),
    [phoneAddsTo, home, away],
  );
  const pipeline = usePadPipeline({
    fixtureId: props.fixtureId,
    module: props.module,
    cfg: props.cfg,
    lineups: props.lineups,
    identity: props.identity,
    transport: props.transport,
    auth: props.auth,
    initialEvents: props.initialEvents,
    queueDbName: props.queueDbName,
    rulesVersion: props.rulesVersion,
    sides: { home, away },
    onRefused,
    // A lineup saved on the console or on another pad reaches this one only by loading the page again.
    onLineupSaved: reloadMatch,
    addsTo,
  });
  const padEvents = usePadEvents(props, pipeline);
  // W2c Task 15 (X-SR-7): the format this pad scores under NOW — the loaded one, or the rules the pipeline reloaded
  // after a correction. Read below in place of `props.cfg`, so the board, the actions and the fold never disagree.
  const cfg = pipeline.cfg;

  // P2 #194 (C1): reported with the fold, so the console can tell a pad that is ahead of its own server read (a held tap)
  // from one that is behind it (a stream that died). The highest seq of every event the pad knows: its queued and held
  // taps carry the seq they expect, and they come after the ledger in `events` but may expect a seq below its tip.
  const padTip = useMemo(() => pipeline.events.reduce((tip, e) => Math.max(tip, e.seq), 0), [pipeline.events]);
  useEffect(() => {
    props.onStateChange?.(pipeline.state, pipeline.summary, padTip);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pipeline.state, pipeline.summary, padTip]);
  useReportLedgerChanges(pipeline.events, props.onEvents);
  useEffect(() => {
    const terminal = terminalRefusalOf(pipeline.lastRejection);
    if (terminal) props.onTerminalRefusal?.(terminal);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pipeline.lastRejection]);
  // W2c Task 15: keyed on the VERSION (not the object, which a dismiss nulls): each correction is reported once.
  const reloadedRules = pipeline.rulesChanged;
  const reloadedRulesVersion = reloadedRules?.rulesVersion;
  useEffect(() => {
    if (reloadedRules) props.onRulesChanged?.(reloadedRules.rulesVersion, reloadedRules.formatLine);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reloadedRulesVersion]);

  const personNames = props.personNames ?? NO_NAMES;
  const entitlements = props.entitlements ?? NO_ENTITLEMENTS;
  const spec = useMemo(() => props.module.padSpec?.(cfg) ?? EMPTY_SPEC, [props.module, cfg]);
  const squads = useMemo(() => squadStateOf(pipeline.state, props.lineups), [pipeline.state, props.lineups]);

  // THE RECORDING BAND (W1 / Task 4). Held here rather than passed in: it is
  // the scorer's own choice about how much to record, it changes mid-match
  // from the Recording chip, and this is the component that filters the tiles
  // with it — one owner, so a picked band and a rendered grid cannot drift.
  //
  // THE RECORDING BAND's storage and pick: `usePadBand`, below the component.
  // Quick match: the guest's ceiling (`capBand` above), null for every other pad.
  const bandCeiling = useMemo(
    () => padBandCeiling(props.quickMatch, props.module.key, spec),
    [props.quickMatch, props.module.key, spec],
  );
  const [band, onBandChange] = usePadBand(props.fixtureId, spec.fidelity, bandCeiling, props.divisionId ?? null);
  // Quick match: the guest's pad draws its tiles, its scorebug, its refusals and its chip's counts with the capped skin
  // (`quickMatchSkin`). A court screen's scan draws its sheets with no ending (`screenScanSkin`). Every other skin call below
  // reads `props.skin`, which neither adapter changes.
  const padSkin = useMemo(() => {
    const capped = bandCeiling === null ? props.skin : quickMatchSkin(props.skin, spec, bandCeiling);
    return props.screenScan === true ? screenScanSkin(capped, props.module.sanctionEnding) : capped;
  }, [props.skin, spec, bandCeiling, props.screenScan, props.module.sanctionEnding]);

  const [phase, setPhase] = useState<PadPhase>("live");
  const [held, setHeld] = useState<HeldTap | null>(null);
  const [asking, setAsking] = useState<Asking | null>(null);
  /** The last entry that was sent at once and whose question did not open by itself. *Add detail* opens it for as long as the entry is the last. */
  const [unasked, setUnasked] = useState<Tap | null>(null);
  /** The entry last taken back with a void of its own. */
  const undoneRef = useRef<string | null>(null);
  /** What the scorer last pressed on the wide pad, so the question it brings up is not put on it (`DockPlace`). */
  const pressedRef = useRef<Element | null>(null);
  const [choosing, setChoosing] = useState<PendingChoice | null>(null);
  // R3 chassis sub-wave (defect 2): the id of the OPEN swap slot, or null.
  // Was a bare `swapOpen` boolean, which could only ever mean "the swap sheet
  // is showing" — with one sheet per skin there was nothing else to say.
  const [openSwapId, setOpenSwapId] = useState<string | null>(null);
  const [openSheet, setOpenSheet] = useState<OpenSheetRef | null>(null);
  /** Counts the times a sheet was opened. A wider pad keeps its tiles in reach under an open sheet, and the next one pressed, or the same one again, asks
   *  from its first question: with the question and the answers of the sheet before it, a card was saved for the wrong team. */
  const [sheetsOpened, setSheetsOpened] = useState(0);
  const [unanswered, setUnanswered] = useState<string | null>(null);
  /** Counts the questions the open sheet has moved on by: every step of it is under the same name. */
  const [steps, setSteps] = useState(0);
  const nextStep = useCallback(() => setSteps((count) => count + 1), []);

  // G5's own precedence rule (contextOverridesStale, above): a pending
  // context-strip pick lives only until the fold itself advances. Render-
  // phase reset (React's own sanctioned "adjust state during render" recipe
  // — https://react.dev/reference/react/useState#storing-information-from-
  // previous-renders — TWO useState calls, deliberately NOT a ref: this
  // repo's react-hooks/refs lint rule forbids reading OR writing a ref's
  // `.current` during render, same reason DetailDock's own heldId reset
  // uses this exact recipe, detail-dock.tsx). `overridesFor` tracks WHICH
  // state object the current `contextOverrides` were captured against;
  // once `pipeline.state` moves to a new object (a ball/event just landed),
  // the whole map resets to `{}` in the SAME render that notices it, never
  // a stale value bleeding into this render's own `view`, unless the skin
  // keeps the picks across that change (`contextOverridesDropped`).
  const [contextOverrides, setContextOverrides] = useState<Record<string, string>>({});
  /** With what was answered at Start before this pad was there. */
  const startPicks = props.phone?.picks;
  const contextPicks = useMemo(() => (startPicks === undefined ? contextOverrides : { ...startPicks, ...contextOverrides }), [startPicks, contextOverrides]);
  const [overridesFor, setOverridesFor] = useState<unknown>(pipeline.state);
  if (contextOverridesStale(overridesFor, pipeline.state)) {
    // S2-4 final fix wave I3: the skin may keep the picks across a change that is not a ball (contextOverridesDropped).
    if (contextOverridesDropped(overridesFor, pipeline.state, props.skin.contextOverridesSurvive)) setContextOverrides({});
    setOverridesFor(pipeline.state);
  }

  // R6/task A — the pad-local clock (owner ruling R6-4). `clock` is the whole
  // of this host's clock state; the ticking value is DERIVED from it and
  // `nowMs`, never stored, so nothing here can persist a running time.
  //
  // `nowMs` is what the interval below moves. It exists as its own state
  // because a re-render is the only way a `Date.now()`-derived display can
  // advance, and because the SEND path deliberately does NOT read it: `send`
  // takes a fresh `Date.now()` at tap time, so a stamp is never up to a
  // tick-interval stale.
  //
  // SEEDED 0, NOT `Date.now()` (R6 review, gap 7). Eight of the eleven v3 skins
  // declare no `clock()` at all, and a lazy initialiser still runs on every one
  // of their mounts to produce a value nothing will ever read. Zero is not a
  // placeholder here, it is unreachable: `elapsedOf` ignores `nowMs` entirely
  // while a clock is PAUSED, and `reseatClock` only ever returns a paused clock
  // or the one already held. There are two transitions into running:
  // `toggleClockNow` below, which sets a real `Date.now()` in the same update
  // that starts it, and — for a SHARED clock (S2-5 ruling 107) — `followAnchor`
  // seating from a running clock event in the ledger, for which the tick effect
  // further down schedules an immediate `setNowMs(Date.now())`. All three facts
  // are pinned in `__tests__/clock.test.ts`.
  const [clock, setClock] = useState<PadClock | null>(null);
  // Updated only in mutators + reseat — never mirrored from render `clock`, so a
  // Correct tap that races a parent re-render cannot lose a nudge already
  // written to the ref ahead of the committed state.
  const clockRef = useRef<PadClock | null>(null);
  const [nowMs, setNowMs] = useState(0);
  // R6 fix pass 2 (gap 7) — whether the clock's correction row is showing. Held
  // HERE rather than inside `PadClockBar` so that component stays pure and both
  // halves of the disclosure are renderable by a node test (see its own doc).
  const [adjusting, setAdjusting] = useState(false);

  // R6 fix pass 2 (gap 2) — the live reading handed to the skins, so a skin can
  // render a number that moves between events. `stampOf` is THE derivation the
  // `send` gateway below stamps with, called here as well rather than
  // re-derived, so what a scorer watches count down and what an event records
  // cannot disagree. `known` gates it, so a pad nobody has started drives no
  // countdown from its placeholder zero.
  //
  // Split into its two primitives before the memo on purpose: `stampOf` builds
  // a fresh object every render and `nowMs` moves twice a second, so keying the
  // memo on the object would rebuild every tile, sheet, dock and swap slot in
  // the pad at 2 Hz. `elapsedOf` returns WHOLE seconds, so keyed on the values
  // the view's identity changes once a second while the clock runs and not at
  // all while it is paused.
  const liveStamp = stampOf(clock, nowMs);
  const livePeriod = liveStamp?.period;
  const liveElapsed = liveStamp?.elapsed;
  const clockAt = useMemo(
    () => (livePeriod === undefined || liveElapsed === undefined ? undefined : { period: livePeriod, elapsed: liveElapsed }),
    [livePeriod, liveElapsed],
  );

  const view: PadHostView = useMemo(
    () => ({
      cfg,
      state: pipeline.state,
      summary: pipeline.summary,
      phase,
      band,
      entitlements,
      personNames,
      squads,
      // The host clock's live reading — see PadHostView.clockAt (types.ts) for
      // why the period travels with the number and why this is display-only.
      clockAt,
      // C-gaps §G1 (docs/superpowers/plans/2026-08-16-scorepad-v3-r2-cricket.md):
      // state/summary alone cannot answer "what happened on ball N" — a skin
      // building an over-dots strip needs the raw stream. The SAME list this
      // component's own ribbon reads (`pipeline.events`), never a second copy.
      events: pipeline.events,
      foldedEvents: pipeline.foldedEvents,
      reportedSpan: props.reportedSpan,
      lineups: props.lineups,
      // G5: pending context-strip picks not yet reflected by the fold — see
      // types.ts's own doc on PadHostView.contextOverrides and this file's
      // contextOverridesStale/render-phase-reset block above.
      contextOverrides: contextPicks,
      stageKind: props.stageKind,
      canOrganise: props.canOrganise,
      entrantNames: props.entrantNames,
      // S2-4 (cricket) review I2: see PadHostView.sheetOpen (types.ts).
      sheetOpen: openSheet !== null && openSheet.kind !== "action",
    }),
    [cfg, props.stageKind, props.canOrganise, props.entrantNames, pipeline.state, pipeline.summary, phase, band, entitlements, personNames, squads, props.lineups, props.reportedSpan, pipeline.events, pipeline.foldedEvents, openSheet, contextPicks, clockAt],
  );

  // `sheets` is resolved BEFORE the tiles so the band filter below can read a
  // sheet-opening tile's underlying event type. Deliberately not memoized —
  // see the note that used to sit at this call's old position, further down:
  // a skin's sheet closes over live view state and a memo would let it go
  // stale the moment the match moves.
  const sheets = padSkin.sheets?.(view);
  const phone = padSkin.phoneBoard === undefined ? undefined : props.phone;
  const phoneMode = usePhonePad();
  /** The phone pad is on the screen. The question about an entry is only there (a wider pad has the dock), and so are its board's own sheets. */
  const phoneAsks = phone?.open === true && phoneMode === "phone";
  const phoneSpec = useMemo(() => (phoneAsks ? (padSkin.phoneBoard?.(view, t) ?? null) : null), [phoneAsks, padSkin, view, t]);
  // Beside `sheets`, never in it: `dedicatedEventTypes` below takes what a skin's sheet records out of More, on the desktop too.
  const openedAt = openSheet?.kind === "guided" ? openSheet.at : undefined;
  const phoneSheets = useMemo(() => phoneSpec?.sheets?.(stampStillGood(openedAt, props.skin.clock?.(view) ?? null)), [phoneSpec, openedAt, props.skin, view]);
  // G4 #192: the open sheet's spec, read from THIS render's view (see `OpenSheetRef`). A sheet that no longer resolves - its key gone from the skin,
  // or a More entry the skin stopped answering - closes in the same render rather than showing the spec it had.
  const openSpec = openSheetSpec(openSheet, phoneSheets === undefined ? sheets : { ...sheets, ...phoneSheets }, (eventType) => props.skin.moreSheet?.(eventType, view) ?? null);
  //
  // While the scorer is out of the phone pad its board has no sheets, and that closes none: a question waits for its answer. More is a list to read,
  // and is closed on the way out, as the match details and the activity are (`PhonePad`).
  const padLeft = phone?.open === false && phoneMode === "phone";
  if (openSheet !== null && (padLeft ? openSheet.kind === "action" : openSheet.kind !== "action" && openSpec === null)) setOpenSheet(null);
  // Kept here, beside `openSpec`, not down by its effect: a method call on a value derived from `sheets` AFTER the `useMemo`s that list `sheets`
  // reads as a mutation of it, and React Compiler then refuses to preserve those memos (react-hooks/preserve-manual-memoization).
  const sanctionSheetOpen = openSpec !== null && openSpec.event.endsWith(".sanction");
  // R3 (defect 3): resolved BEFORE the tiles for the same reason `sheets` is —
  // the band filter must resolve a `{swap: id}` tile's declared event type,
  // and it can only do that against the slot table. Moving this line back
  // below the tile build silently reinstates the unfiltered swap tile.
  const swapSlots = useMemo(() => props.skin.swap?.(view) ?? [], [props.skin, view]);
  // Band filter applied BEFORE `phasesWithTiles`, not at render: the phase
  // machinery must reason about the tiles a scorer can actually see, or the
  // pad can snap to a phase whose only tiles were filtered away and show an
  // empty grid.
  const allTiles = useMemo(() => padSkin.tiles(view), [padSkin, view]);
  const tiles = useMemo(
    () => filterTilesByBand(allTiles, sheets ?? {}, swapSlots, spec.fidelity, band),
    [allTiles, sheets, swapSlots, spec.fidelity, band],
  );
  // What the Recording sheet promises under each row — see
  // `reachableControls` above for why each candidate band rebuilds the
  // SKIN's own tiles rather than re-filtering the current band's list, and why
  // the metric is pressable controls rather than grid tiles or event types. Derived from
  // the skin and the engine, never estimated, so two bands a sport genuinely
  // does not distinguish read the same number and the scorer can see that
  // before tapping rather than after.
  //
  // `view` is the whole dependency: it already carries state, summary, phase,
  // squads and the fold's events, and every skin call below reads it. `sheets`
  // is deliberately not memoized (see its declaration), so this recomputes
  // with the fold — correct, because the count is about the pad as it stands
  // right now.
  const bandActionCounts = useMemo(() => {
    const counts = {} as Record<FidelityBand, number>;
    for (const candidate of BANDS) {
      counts[candidate] = reachableControls(padSkin, spec, view, candidate).total;
    }
    return counts;
  }, [padSkin, spec, view]);
  const availablePhases = useMemo(() => phasesWithTiles(tiles), [tiles]);
  // G3: a skin's own phase(view), when declared, overrides the self-correcting
  // default below rather than being cross-checked against it — see
  // resolvePadPhase's own doc.
  const nextPhase = resolvePadPhase(props.skin.phase?.(view) ?? null, phase, availablePhases);
  if (nextPhase !== phase) setPhase(nextPhase);

  const scorebugSpec = useMemo(() => padSkin.scorebug(view), [padSkin, view]);
  // Quick match: no person pickers on a capped (guest's) pad — nobody is in a quick match side (`withoutPersonSlots`).
  const contextSpec = useMemo(() => {
    const raw = props.skin.context?.(view) ?? null;
    return bandCeiling === null ? raw : withoutPersonSlots(raw);
  }, [props.skin, view, bandCeiling]);

  // The clock the skin declares RIGHT NOW, reconciled with the one this host
  // is holding. Render-phase adjustment, the same React-sanctioned recipe the
  // `contextOverrides` reset above uses and for the same reason (this repo's
  // react-hooks/refs rule forbids touching a ref during render).
  //
  // `reconcileClock` is `reseatClock` — where the load-bearing guard lives: it
  // re-seeds ONLY when the declared period changes, and otherwise returns the
  // held clock by reference. Following the spec's `seed` instead would drag a
  // running clock back to the last stamped event's time on every tap, since
  // `seed` is rebuilt from a fold that advances on every tap. See ../clock.ts.
  //
  // S2-5 ruling 107 — then, for a SHARED spec (football, hockey, ice hockey), it follows the
  // ledger's newest standing clock event from any screen (`followAnchor`,
  // property 7), read in server time through the transport's measured offset.
  // `pipeline.events` is the durable ledger plus this pad's still-queued taps,
  // and `pipeline.ownEventIds` says which of them carry this pad's own clock.
  const clockSpec = props.skin.clock?.(view) ?? null;
  const sharedClock = clockSpec?.shared === true;
  const anchor = useMemo(
    () => (sharedClock ? latestClockAnchor(pipeline.events, `${props.module.key}.clock`, pipeline.ownEventIds) : null),
    [sharedClock, pipeline.events, pipeline.ownEventIds, props.module.key],
  );
  const nextClock = reconcileClock(clock, clockSpec, anchor, props.transport.serverOffsetMs?.() ?? null);
  if (nextClock !== clock) {
    setClock(nextClock);
    // A whistle re-seats the clock, and a correction row left open across it
    // would be offering to nudge a period the scorer has already left. Closing
    // here rather than in an effect keeps it in the same render as the re-seat.
    // A followed anchor in the SAME period leaves it open, for a SHARED clock
    // only (`correctionSurvives`); every other skin closes it as before.
    if (adjusting && !correctionSurvives(clock, nextClock, sharedClock)) setAdjusting(false);
  }
  // S2-5 ruling 107 — the lowest `at` a SHARED clock may stamp or publish in
  // its own period: the newest time in it, `clockSpec.seed` (the same
  // source `adjustClockNow` uses for its floor). Split into primitives so the
  // floor's identity moves only when its value does, not on every render.
  const floorPeriod = clockSpec?.period;
  const floorElapsed = clockSpec?.shared === true && clockSpec.seed !== undefined ? clockSpec.seed : undefined;
  const floor = useMemo<GameTimeStamp | undefined>(
    () => (floorPeriod === undefined || floorElapsed === undefined ? undefined : { period: floorPeriod, elapsed: floorElapsed }),
    [floorPeriod, floorElapsed],
  );
  // Sync the ref AFTER render — react-hooks/refs forbids writing `.current`
  // during render (CI lint gate). Mutators still write the ref synchronously
  // so Correct/toggle see the latest seat before the next paint.
  useEffect(() => {
    clockRef.current = clock;
  }, [clock]);

  // W1/Task 4 review, M-1: `entitlements` used to ride along here. `PadViewCtx`
  // no longer declares it (view-model.ts) and `buildPadView` never reads it, so
  // it was an orphan surviving only because `useMemo`'s generic hides an
  // excess property from tsc — and it kept an unstable `props.entitlements`
  // identity in the deps, churning padViewCtx -> padView -> moreActionsList on
  // every render. Dropped from both.
  const padViewCtx: PadViewCtx = useMemo(
    () => ({ state: pipeline.state, summary: pipeline.summary, phase, band }),
    [pipeline.state, pipeline.summary, phase, band],
  );
  const padView = useMemo(() => buildPadView(spec, padViewCtx), [spec, padViewCtx]);
  // `sheets` is declared once, further up — it had to move above the tile
  // build so the band filter can resolve a sheet-opening tile's event type.
  // G4's reasoning for not memoizing it lives with that declaration.
  // R3/football: `swapSlots` is the third argument — without it a swap's own
  // event stays listed in the More sheet as an un-narrowed generic form
  // beside its Sub tile (see dedicatedEventTypes' own doc). PadClockBar is a
  // fifth surface the tile/sheet/swap/scorebug walk cannot see.
  const dedicated = useMemo(
    () =>
      claimPadClockDedicated(
        dedicatedEventTypes(tiles, sheets, swapSlots, scorebugSpec),
        props.skin,
        spec.fidelity,
      ),
    [tiles, sheets, swapSlots, scorebugSpec, props.skin, spec.fidelity],
  );
  // R3 review round: the skin's own "the fold refuses this right now" set —
  // `moreActions`' second exclusion set, see its doc for why the two are not
  // one. Built from `view` (not `padViewCtx`), because it is a SKIN call and
  // every skin method takes the same view bag.
  const refusedTypes = useMemo(
    () => new Set(padSkin.refusedEventTypes?.(view) ?? []),
    [padSkin, view],
  );
  const moreActionsList = useMemo(
    () => moreActions(spec, padViewCtx, dedicated, refusedTypes),
    [spec, padViewCtx, dedicated, refusedTypes],
  );
  // R7-39/R7-39a — the More tile is a guaranteed dead end once
  // `moreActionsList` is empty (this function's own doc, above); suppressed
  // here, the one render-time consumer of `tiles`, rather than upstream —
  // `dedicated`/`availablePhases`/`phasesWithTiles` above must keep seeing
  // the UNSUPPRESSED band-filtered set, since the More tile itself is never
  // band-filtered (`filterTilesByBand`'s own "NEVER hides the MORE tile"
  // case) and contributes nothing to `dedicatedEventTypes` either way
  // (`tileEventType` returns null for it).
  const visibleTiles = useMemo(() => suppressEmptyMoreTile(tiles, moreActionsList), [tiles, moreActionsList]);

  // The ONE dispatch gateway (task brief item 5): every event this host
  // sends — tile taps, guided-sheet completions, action-form confirms,
  // swap completions, context selections — passes through
  // `createSkinDispatch`'s "a skin cannot invent an event" guard, then
  // either soft-commit (when the skin's dock has chips to enrich) or an
  // immediate `pipeline.submit` (null / empty dock — period advance, plain
  // cricket ball, etc. — owner ruling 2026-09-13: do not make the overlay wait
  // out HOLD_MS for nothing).
  //
  // R8/#675 — the RETURNED result is new, and exists for a bound follow-up
  // (`runEnding` above; `runAmend` until R55): `submitHeld` answers `null` on its double-submit
  // refusal, and swallowing that let a caller write a follow-up event for a
  // submission that never happened. An ordinary tap ignores it, as before.
  //
  // There is deliberately NO release callback here. Fix round 1 added one so an
  // amendment could chain its void off it; a closure cannot survive a reload,
  // and that shipped a duplicated point. The binding is a durable `dropWith`
  // field now — see `runAmend`.
  const heldSubmit = useCallback(
    async (type: string, payload: unknown, unlessRecorded?: OfferedAfter) => {
      const taken = padEvents.tapped(type);
      try {
        const result = await pipeline.submitHeld(type, payload, HOLD_MS, () => {
          setHeld(null);
          void pipeline.retryDrain();
        }, unlessRecorded);
        if (result) setHeld({ id: result.heldId, until: result.heldUntil, eventType: type, tapped: payload, payload, before: { id: result.heldId, events: pipeline.events } });
        return result;
      } finally {
        taken(); // also when it could not be stored: a tap left waiting there would hide every later one of its type
      }
    },
    [pipeline, padEvents],
  );
  // R55 — `heldSubmit` for a Correct: the same hold, the same release, the same dock over the held replacement. `answered`: the entry was
  // tapped, and this is an answer to the question about it: it says what the tap was.
  const heldCorrection = useCallback(
    async (type: string, payload: unknown, replaces: string, answered?: Pick<HeldTap, "tapped" | "before">) => {
      const release = () => {
        setHeld(null);
        void pipeline.retryDrain();
      };
      const result = await pipeline.submitCorrection(type, payload, replaces, HOLD_MS, release, { answers: answered !== undefined });
      if (result) setHeld({ id: result.heldId, until: result.heldUntil, eventType: type, tapped: payload, payload, before: { id: result.heldId, events: pipeline.events }, ...(answered === undefined ? {} : { ...answered, late: true }) });
      return result;
    },
    [pipeline],
  );
  const asksAbout = useCallback(
    (eventType: string): Asking["ask"] =>
      (payload, seen) => props.skin.phoneFollowUp?.(eventType, seen, payload) ?? null,
    [props.skin],
  );
  /** The match these entries make, for the view of a question. Null: the engine refuses one of them. */
  const matchOf = useCallback(
    (foldedEvents: readonly EventEnvelope[]): Pick<PadHostView, "state" | "summary" | "squads" | "foldedEvents"> | null => {
      try {
        const facts = foldClientFacts(props.module, cfg, props.lineups, foldedEvents);
        return { state: facts.state, summary: summaryOf(props.module, facts), squads: squadStateOf(facts.state, props.lineups), foldedEvents };
      } catch {
        return null;
      }
    },
    [props.module, cfg, props.lineups],
  );
  /** The first question about a tap is asked before the pipeline has it, and yet about the match with it in. */
  const asksFirst = useCallback(
    (eventType: string, payload: Record<string, unknown>): PhoneAsks => {
      if (!phoneAsks) return null;
      if (props.skin.phoneAskedBefore?.(eventType) === true) return "nothing";
      if (props.skin.phoneFollowUp === undefined) return null;
      const entry: EventEnvelope = {
        id: "tapped",
        fixtureId: props.fixtureId,
        seq: Math.max(0, ...pipeline.events.map(({ seq }) => seq)) + 1,
        type: eventType,
        payload,
        recordedAt: new Date().toISOString(),
        recordedBy: props.identity.recordedBy,
      };
      const match = matchOf([...pipeline.foldedEvents, entry]);
      if (match === null) return null;
      const seen = { ...view, ...match, events: [...pipeline.events, entry] };
      return props.skin.phoneAsksNothing?.(eventType, seen, payload) === true ? "nothing" : asksAbout(eventType)(payload, seen);
    },
    [phoneAsks, props.skin, props.fixtureId, props.identity, pipeline.events, pipeline.foldedEvents, matchOf, asksAbout, view],
  );
  /** Every entry this scorer recorded, with those from before a reload. With no phone pad, the pipeline's own set as it is. */
  const ownEntries = useOwnEntries(phone !== undefined ? ownEntriesKey(props.fixtureId, props.identity) : null, pipeline.events, pipeline.ownEventIds);
  const othersHere = phoneAsks && othersHaveWritten(pipeline.events, ownEntries);
  /** For an entry the phone has a question about, or records without one (`quiet`), and for each answer. Another device's next entry can carry a later
   *  time than this one, and the server then refuses this one: so it does not wait for the answers, which are corrections once it is sent. An entry with
   *  only a dock waits as ever, on the phone as on the wide pad: a dock can only change what is on hold. True: it was sent. */
  const sendUnlessAlone = useCallback(
    (heldId: string, payload: unknown): boolean => {
      const sent = othersHere && hasTime(payload);
      if (sent) void releaseHeld(pipeline.queueStore, heldId);
      return sent;
    },
    [othersHere, pipeline.queueStore],
  );
  const heldId = held?.id ?? null;
  /** On the phone the scorer has gone on to the next entry. The one still on hold would be what Undo and *Add detail* are about, beside words about the
   *  new one, and would keep that one waiting behind it. Call it after `pipeline.submit`, which reads the press. The wide pad's panel stays open. */
  const endHold = useCallback((): void => {
    if (phoneAsks && heldId !== null) void releaseHeld(pipeline.queueStore, heldId);
  }, [phoneAsks, heldId, pipeline.queueStore]);
  /** `added`: a question's own row records it. */
  const record = useCallback(
    async (type: string, payload: unknown, added?: AddedEntry): Promise<void> => {
      const tap = payload as Record<string, unknown> | undefined;
      const dock = dockFor(props.skin, type, view, tap);
      const plan = softCommitPlan(dock, tap);
      // W2d T18 — a required answer is missing (a hockey goal's type): queue NOTHING, ask. The answered payload
      // comes back through this same dispatch (`chooseDockChip`) and lands on "hold"/"send" below. No other tap
      // reaches here while a question is open: `send` refuses it (`admitsTap`, fix round 1 m3).
      if (plan === "choose") {
        setChoosing((prev) => ({ key: (prev?.key ?? 0) + 1, eventType: type, payload: tap ?? {} }));
        return;
      }
      setChoosing(null);
      const quiet = added?.asks === false;
      const asks = quiet ? null : asksFirst(type, tap ?? {});
      const question = asks === "nothing" ? null : asks;
      if (asks === "nothing" || (plan === "send" && question === null)) {
        const taken = padEvents.tapped(type);
        try {
          const sent = pipeline.submit(type, payload, { unlessRecorded: added?.unlessRecorded });
          endHold();
          await sent;
        } finally {
          taken();
        }
        return;
      }
      const entry = await heldSubmit(type, payload, added?.unlessRecorded);
      if (entry === null || (question === null && !quiet)) return;
      const opens = question !== null && question.onRequest !== true;
      const about = { id: entry.heldId, eventType: type, before: { id: entry.heldId, events: pipeline.events } };
      if (opens) setAsking({ ...about, ask: asksAbout(type), tapped: tap ?? {}, payload: tap ?? {}, writing: null });
      if (sendUnlessAlone(entry.heldId, tap) && !opens) setUnasked({ ...about, tapped: tap, payload: tap });
    },
    [heldSubmit, props.skin, asksFirst, asksAbout, sendUnlessAlone, view, pipeline, padEvents, endHold],
  );
  // Adapted rather than passed raw: `SkinDispatch` promises `Promise<void>`, and
  // a skin has no business seeing a held id.
  const dispatchAs = useCallback((added?: AddedEntry) => createSkinDispatch(padView, (type, payload) => record(type, payload, added), phoneSpec?.records), [padView, record, phoneSpec]);
  const dispatch = useMemo(() => dispatchAs(), [dispatchAs]);

  // The activity panel reads four fields; `voids` is what makes a row show
  // as cancelled (activity.tsx derives it by looking for some OTHER event
  // pointing back at this id, never a flag on the target itself).
  //
  // Declared ABOVE the ribbon (R3/F, F1): the ribbon needs the same rows the
  // panel does, because it now resolves the same per-event detail for the
  // newest of them.
  // The rows this pad may void: its own taps, and those the chrome was told about (`screenEntryIds`, task 10b). ONE set for the
  // ledger, the ribbon, the amend and the ending prompt, so they never answer differently about a row. Not the shared clock's:
  // `latestClockAnchor` asks which rows carry THIS pad's clock, and reads `ownEventIds` alone.
  // On the phone pad its own taps are also those it remembers from before a reload, as they are for its Undo.
  const ownTapIds = phoneMode === "phone" ? ownEntries : pipeline.ownEventIds;
  const voidableIds = useMemo<ReadonlySet<string>>(
    () =>
      props.screenEntryIds === undefined || props.screenEntryIds.size === 0
        ? ownTapIds
        : new Set([...ownTapIds, ...props.screenEntryIds]),
    [ownTapIds, props.screenEntryIds],
  );
  const activityEvents = useMemo<ActivityEvent[]>(
    () =>
      pipeline.events.map((e) => ({
        fromScreen: props.screenEntryIds?.has(e.id) === true,
        id: e.id,
        seq: e.seq,
        type: e.type,
        payload: e.payload,
        voids: e.voids ?? null,
        // R7/C1 — the panel gained a provenance line. `recordedAt` is the
        // half this surface can answer; `recordedByLabel` is not, because
        // `recordedBy` is a USER id and `score_events.device_link_id` never
        // reaches an `EventEnvelope` at all — the console resolves that one
        // at its own mount.
        recordedAt: e.recordedAt,
      })),
    [pipeline.events, props.screenEntryIds],
  );
  const { reportedSpan } = props;
  const listedEvents = useMemo(
    () => (reportedSpan === undefined ? activityEvents : knownEvents(props.module.key, reportedSpan, activityEvents)),
    [activityEvents, props.module.key, reportedSpan],
  );
  const reportedOnly = reportedSpan?.stands && listedEvents.length < activityEvents.length ? msg("score.reportedOnly") : null;
  /** The newest entry is one that is not listed: whatever would name it says why it does not. */
  const newestUnlisted = reportedOnly !== null && listedEvents.at(-1) !== activityEvents.at(-1);

  // W2e Task 30 (D3, D13) — the ending prompt. `endingModel` is the LEDGER's reading (the engine's one definition of
  // "pending", over the rows this pad shows, queued writes included); `endingPrompt` is what the screen shows. They differ
  // only while this pad is itself writing the sanction-and-ending pair (`sendEnding`): between the two queue writes the
  // sanction is in the ledger alone for a few milliseconds, and flashing the prompt, or hiding the board, for that
  // instant would be a lie about a state that is about to be decided.
  const [endingBusy, setEndingBusy] = useState(false);
  /** A write from the PROMPT itself ("Record the ending" / "Void the sanction") is in flight: its buttons wait. */
  const [endingActing, setEndingActing] = useState(false);
  const endingModel = useMemo(
    () =>
      endingPromptOf({
        module: props.module,
        rows: activityEvents,
        facts: pipeline.facts,
        canOrganise: props.canOrganise,
        screenScan: props.screenScan === true,
        ownEventIds: voidableIds,
        deviceLinkId: props.identity.deviceLinkId,
        lineups: props.lineups,
      }),
    [
      props.module,
      activityEvents,
      pipeline.facts,
      props.canOrganise,
      props.screenScan,
      voidableIds,
      props.identity.deviceLinkId,
      props.lineups,
    ],
  );
  const endingPrompt = endingBusy ? null : endingModel;

  // W5 T8b (X-WDT-10, owner ruling 289): on a league, group or Swiss line a disqualification recorded here withdraws the side
  // from the stage (scoring.ts → `disqualifyFromMatch`). The sanction sheet's read-back and the pending-ending prompt say so
  // BEFORE the Confirm — her remaining matches, her count under the 50 percent rule, the undo — read from the cascade's own
  // decision (`GET /fixtures/{id}/withdrawal-preview`). Asked when the sanction sheet opens (both sides: which one the sheet
  // sanctions is the tile that opened it) or the prompt appears, and kept per entrant; a bracket line asks nothing (W4).
  const locale = useLocaleOrDefault();
  const [dqPreviews, setDqPreviews] = useState<Readonly<Record<string, ConsequenceState>>>({});
  // Never for a court screen's scan: it records no disqualification, and the route refuses it the preview (task 10 re-review).
  const previewsDq =
    props.screenScan !== true &&
    (props.stageKind === "league" || props.stageKind === "group" || props.stageKind === "swiss") &&
    props.transport.getWithdrawalPreview !== undefined &&
    (props.module.sanctionEnding?.endLevels.length ?? 0) > 0;
  const askDqPreview = useCallback(
    (entrantIds: readonly string[]) => {
      const ask = props.transport.getWithdrawalPreview;
      if (!previewsDq || ask === undefined) return;
      // Only the answer is stored: an entrant asked and not yet answered reads as loading (`dqConsequenceOf`), and an earlier
      // answer stays on screen until the fresh one lands.
      for (const id of entrantIds) {
        ask(props.fixtureId, id).then(
          (preview) => setDqPreviews((p) => ({ ...p, [id]: { kind: "ready", preview } })),
          () => setDqPreviews((p) => ({ ...p, [id]: { kind: "failed" } })),
        );
      }
    },
    [previewsDq, props.transport, props.fixtureId],
  );
  const sidesOfState = (pipeline.state as { entrants?: { home?: unknown; away?: unknown } } | null)?.entrants;
  const homeEntrant = typeof sidesOfState?.home === "string" ? sidesOfState.home : null;
  const awayEntrant = typeof sidesOfState?.away === "string" ? sidesOfState.away : null;
  useEffect(() => {
    if (sanctionSheetOpen) askDqPreview([homeEntrant, awayEntrant].filter((x): x is string => x !== null));
  }, [sanctionSheetOpen, homeEntrant, awayEntrant, askDqPreview]);
  const promptEntrant = endingPrompt?.by ?? null;
  useEffect(() => {
    if (promptEntrant !== null) askDqPreview([promptEntrant]);
  }, [promptEntrant, askDqPreview]);
  const dqConsequenceOf = (entrantId: unknown): ReactNode => {
    if (!previewsDq || typeof entrantId !== "string") return null;
    return <WithdrawalConsequence state={dqPreviews[entrantId] ?? { kind: "loading" }} t={t} locale={locale} />;
  };

  /**
   * THE send. Every dispatch site in this host goes through it.
   *
   * R5 blocker, found in a browser and not by any unit test: each of these six
   * call sites used to be a bare `void dispatch(...)`. `dispatch` is
   * `createSkinDispatch`'s async guard, so `void` DISCARDS a rejected promise —
   * and the one rejection it can raise (a type the spec does not declare) then
   * produced no event, no banner, no console line, and no clue. The volleyball
   * libero swap hit exactly that: the sheet closed on a completed off/on pick
   * and NOTHING was written. The type gate is fixed at its own end
   * (`skin-dispatch.ts`'s `KERNEL_DISPATCHABLE`), but a swallow that turns any
   * future dispatch fault into a silent no-op is the deeper defect, so it is
   * closed here rather than only at the one type that tripped it.
   *
   * Human copy only, `scorepad.rejection.fallback` — the same string the 422
   * path already shows, already in all four dictionaries. The raw reason names
   * internal event types and is useless to a scorer, so it goes to the console
   * exactly as `org-payment-instructions.tsx` does with Stripe's own errors.
   * Cleared on the next send, so one bad tap does not leave a stuck banner.
   */
  const [dispatchRefusal, setDispatchRefusal] = useState<string | null>(null);
  /** W2e T30 — write the sanction-and-ending pair (`runEnding`). `endingBusy` keeps the prompt down while the two queue
   *  writes land; a failed write leaves the ledger as it was (or the prompt, if only the sanction got in) and says so. */
  const sendEnding = useCallback(
    async (plan: EndingPlan): Promise<void> => {
      setEndingBusy(true);
      try {
        await runEnding(plan, { submitHeld: heldSubmit, submit: pipeline.submit });
      } catch (err: unknown) {
        console.error("scorepad v3: ending failed", plan.type, err);
        setDispatchRefusal(msg("scorepad.rejection.fallback"));
      } finally {
        setEndingBusy(false);
      }
    },
    [heldSubmit, pipeline.submit, msg],
  );
  const send = useCallback(
    (type: string, payload: unknown, opts?: { endsMatchOnConfirm?: boolean; sideRetires?: boolean; added?: AddedEntry }): void => {
      // W2e T30: an open ending prompt is modal too. The write path refuses everything but the ending (`ENDING_SANCTION_
      // PENDING`), so this tap is not recorded, the scorer is told why, and the prompt stays in front. The board is not
      // rendered while it is open; this is the guard for the controls that remain (the scorebug's own taps).
      if (!admitsTapWhileEndingPending(endingPrompt)) {
        setDispatchRefusal(msg("pad.ending.blocked"));
        return;
      }
      // W2d T18 fix round 1 (m3): an open required question is modal — this tap is not recorded, the scorer is told,
      // and the question is brought back into view (a new key remounts ChoiceDock, whose mount reveals it).
      if (!admitsTap(choosing !== null)) {
        setDispatchRefusal(msg("pad.dock.choice.blocked"));
        setChoosing((prev) => (prev === null ? null : { ...prev, key: prev.key + 1 }));
        return;
      }
      setDispatchRefusal(null);
      // R6/task A — THE one place `at` enters an event, for exactly the reason
      // this file's header gives for `dispatch` being the one gateway: a
      // second stamping site is a second answer to "what time is it". A pad
      // with no clock (`clock === null`, every skin that declares none) gets
      // the caller's own payload back by reference, unchanged.
      //
      // `Date.now()` here rather than the render-throttled `nowMs`: the stamp
      // must be the time of the TAP, not of the last tick. `floor` is set for a
      // shared clock only (S2-5 ruling 107, `stampFor`).
      const stamped = stampFor(props.module, type, payload, clock, Date.now(), floor);
      // W2e T30 (D3): a sheet that was confirmed ("This ends the match: <side> loses") on an end-level sanction sends the
      // sanction AND its ending, as one bound pair (`runEnding`). W2e T31 (D12): so does volleyball's "No" to "Can <team> still
      // field six players?" on an expulsion or a disqualification (`sideRetires`), with the retired ending. Only a SHEET completion may become an ending: the
      // confirm step belongs to the sheet, and any other route that records an end-level sanction simply lands on the
      // pending prompt. It goes around `dispatch` the way `runAmend`'s re-append does: `core.forfeit` is an organiser-only
      // core type no skin declares (so `createSkinDispatch` would refuse it), and neither badminton's nor tennis's
      // sanction has a dock for `dispatch` to soft-commit (pinned in w2e-ending-sanction.test.ts), so nothing is skipped.
      const plan = opts?.endsMatchOnConfirm === true ? endingPlanOf(props.module, type, stamped, opts.sideRetires === true) : null;
      if (plan !== null) {
        void sendEnding(plan);
        return;
      }
      void dispatchAs(opts?.added)(type, stamped).catch((err: unknown) => {
        console.error("scorepad v3: dispatch failed", type, err);
        setDispatchRefusal(msg("scorepad.rejection.fallback"));
      });
    },
    [dispatchAs, msg, clock, floor, props.module, choosing, endingPrompt, sendEnding],
  );

  // W2d T18 fix round 1 (m2) — the question's own Cancel and the ribbon's Take back are one action: drop the open
  // question (nothing was queued for it) and clear any "that tap was not recorded" line it caused.
  // The same claim as `handleUndo`'s: once the first half of a double tap has closed the question, Take back is the entry before it.
  const { claimPress } = pipeline;
  const cancelQuestion = useCallback((): void => {
    if (!claimPress("take-back")) return;
    setChoosing(null);
    setDispatchRefusal(null);
  }, [claimPress]);

  // An answer changes what the panel asks next, so the second half of a double press lands on another answer, and named a player who had
  // nothing to do with it.
  // One step more is not one of those: it changes a number in sight and nothing under the finger, and + is tapped quickly on purpose.
  const claimAnswer = useCallback((busy: boolean, step?: number) => claimPress(step === undefined ? "answer" : `step ${step}`, busy), [claimPress]);

  // W2d T18 — the scorer answered the open question. The payload already carries the TAP's own `at` (`send` stamped
  // it), so this goes straight to `dispatch`, not back through `send`: a second stamp would move the goal to the
  // moment the chip was picked. Same refusal handling as `send`.
  const chooseDockChip = useCallback(
    (chip: DockChip): void => {
      if (choosing === null) return;
      const { eventType, payload } = choosing;
      setDispatchRefusal(null);
      void dispatch(eventType, chip.mutate(payload)).catch((err: unknown) => {
        console.error("scorepad v3: dispatch failed", eventType, err);
        setDispatchRefusal(msg("scorepad.rejection.fallback"));
      });
    },
    [choosing, dispatch, msg],
  );

  // ONE interval, and only while the clock is actually running: a paused clock
  // cannot change, so re-rendering the whole pad once a second to redraw the
  // same digits would be pure waste. 500ms rather than 1000ms so the displayed
  // second is never a full second behind the second that would be STAMPED —
  // the two must not visibly disagree at the moment a scorer taps.
  //
  // No synchronous `setNowMs` in the effect body (react-hooks/set-state-in-
  // effect). `toggleClockNow` below sets it at the tap, and `reseatClock` never
  // returns a running clock. But a SHARED clock (S2-5 ruling 107) has a second
  // transition into running: `followAnchor` seating from another screen's
  // Start, with `nowMs` still 0 or up to half a second stale, so the bar would
  // paint the anchor's base until the first interval. The immediate
  // `setTimeout(…, 0)` paints it at once; for a toggle it repeats a value that
  // is already current, which costs one render.
  //
  // WHAT IS STILL UNPROVEN HERE, stated once for both this effect and
  // `toggleClockNow`. Neither is inert any more — R6/task C landed
  // `skins/hockey.tsx` and `skins/icehockey.tsx`, both of which declare
  // `clock()`, so `PadClockBar` mounts and both `setNowMs` sites run in the
  // product. What no test in this repo can execute is the React shell around
  // them: apps/web vitest is `environment: "node"` with no jsdom, so an
  // interval that stopped firing, or an `onToggle` that stopped being wired,
  // would leave every clock test green. THE BROWSER e2e IS R6/TASK E'S, and it
  // is the only thing that will ever see this effect run.
  useEffect(() => {
    if (!clock || clock.runningSince === null) return;
    const tick = setTimeout(() => setNowMs(Date.now()), 0);
    const id = setInterval(() => setNowMs(Date.now()), 500);
    return () => {
      clearTimeout(tick);
      clearInterval(id);
    };
  }, [clock]);

  const publishClock = useCallback(
    async (next: NonNullable<typeof clock>, now: number) => {
      const type = `${props.module.key}.clock`;
      if (props.module.eventSchemas?.[type] === undefined) return;
      try {
        const sent = pipeline.submit(type, {
          // Floored like a tap (S2-5 ruling 107, `stampFor`): a shared clock's
          // Start, Pause or Correct never records an `at` under the fold's
          // `asOf`. A clock that has never been told the time (an unmoved
          // Correct) has no stamp, and still publishes its reading as before.
          at: stampOf(next, now, floor) ?? { period: next.period, elapsed: elapsedOf(next, now) },
          running: next.runningSince !== null,
        });
        endHold();
        await sent;
      } catch (err: unknown) {
        console.error("scorepad v3: clock publish failed", type, err);
        setDispatchRefusal(msg("scorepad.rejection.fallback"));
      }
    },
    [pipeline, props.module, msg, floor, endHold],
  );

  const toggleClockNow = useCallback(() => {
    const current = clockRef.current;
    if (!current) return;
    // The second half of a double tap would undo the first: a clock that starts and stops at 0:00.
    if (!claimPress("clock")) return;
    const now = Date.now();
    const next = toggleClock(current, now);
    clockRef.current = next;
    setClock(next);
    setNowMs(now);
    void publishClock(next, now);
  }, [publishClock, claimPress]);

  // R6 fix pass 2, gap 7. `adjustClock` touches `base` only — host state — so
  // nothing already stamped moves and nothing is dispatched. `setNowMs` so a
  // RUNNING clock repaints at the tap instead of up to half a second later.
  //
  // R6 fix pass 4, findings 1+2 — `floor` is the high-water mark a correction
  // must not cross: `clockSpec` (just above) is the SKIN's declaration
  // rebuilt fresh THIS render from the live fold, and its `seed` — when
  // present — IS `state.asOf.elapsed` for the CURRENT period (`buildClock`'s
  // own doc, skins/period-shared.ts). Reading it here rather than `clock`'s
  // own `.base` is deliberate: `clock` is the host's held value, seeded once
  // per period and then left alone by design (property 3), so it can go
  // stale the instant another device — or this one's own last dispatch —
  // moves `state.asOf` forward; `clockSpec` cannot, because it is rebuilt on
  // every render from the SAME `view` the rest of this render pass uses.
  // `clockSpec` in the dependency list keeps this callback's closure as
  // fresh as that value. 2026-09-13: also publishes `*.clock` so the overlay
  // re-anchors immediately (no soft-commit).
  //
  // `clockRef` (not the render-closed `clock`) is the source of truth for
  // rapid Correct taps — each tap must stack on the previous local nudge
  // before React re-renders.
  const adjustClockNow = useCallback(
    (deltaSeconds: number) => {
      const current = clockRef.current;
      if (!current) return;
      const now = Date.now();
      const floor =
        clockSpec !== null && clockSpec.seed !== undefined
          ? { period: clockSpec.period, elapsed: clockSpec.seed }
          : undefined;
      const next = adjustClock(current, deltaSeconds, now, floor);
      clockRef.current = next;
      setClock(next);
      setNowMs(now);
      void publishClock(next, now);
    },
    [clockSpec, publishClock],
  );

  const handleTileAction = useCallback(
    (action: TileSpec["action"]) => {
      if ("swap" in action) {
        // R3 (defect 2): the tile names WHICH slot. `resolveSwapSlot` at
        // render time decides whether anything opens — an id no slot declares
        // is a no-op, never a fallback to the first slot.
        setOpenSwapId(action.swap);
        return;
      }
      if ("event" in action) send(action.event.type, action.event.payload);
    },
    [send],
  );
  const handleOpenSheet = useCallback(
    (sheetKey: string) => {
      // W2e T30: no sheet opens over an ending prompt — its answers would be refused (see `send`).
      if (!admitsTapWhileEndingPending(endingPrompt)) {
        setDispatchRefusal(msg("pad.ending.blocked"));
        return;
      }
      const resolution = resolveSheet(sheetKey, { ...sheets, ...phoneSheets });
      if (resolution.kind !== "none") setSheetsOpened((count) => count + 1);
      if (resolution.kind === "guided") setOpenSheet({ kind: "guided", key: sheetKey, at: stampOf(clock, Date.now()) });
      else if (resolution.kind === "action") setOpenSheet({ kind: "action" });
    },
    [sheets, phoneSheets, clock, endingPrompt, msg],
  );

  // R3 review round 4 — the held PAYLOAD has to advance with the dock.
  //
  // `heldSubmit` records the payload as it was at tap time, and a dock chip
  // mutates the QUEUE entry, never this state. So `resolveDockSpec` below kept
  // being handed the original payload and every payload-dependent dock froze on
  // its first step — football's goal dock asked for the scorer and never became
  // the assist step. The unit tests could not see it: they call `buildDock`
  // directly with whatever payload they like.
  //
  // `fn` is applied a second time here rather than read back from the store: a
  // chip's `mutate` is a pure `(payload) => payload` (types.ts), the store has
  // no read-one API, and re-reading would race the very drain that sends it.
  const { changeHeld, queueStore } = pipeline;
  const dockStore = useMemo<DockStore>(
    () => ({
      releaseHeld: makeDockStore(queueStore).releaseHeld,
      mutateHeld: async (id, fn) => {
        // The hold runs on as it was: an answer here corrects the entry, it does not keep it.
        if ((await changeHeld(id, fn, null)) === null) return false;
        setHeld((prev) =>
          prev && prev.id === id ? { ...prev, payload: fn((prev.payload ?? {}) as Record<string, unknown>) } : prev,
        );
        return true;
      },
    }),
    [changeHeld, queueStore],
  );
  // The match as it was when the entry was tapped, for the panel or the question that asks about it. An answer is in the match at once, and a list
  // made from the match would drop the very player it was just given: shown a card, sent off. Null: no answer yet, and `view` is that match.
  // A question left open when the phone is turned is not shown on the wide pad, whose panel is about the entry on hold.
  const askedEntry = phoneAsks ? (asking ?? held) : held;
  const askedAbout = useMemo(() => {
    if (askedEntry === null) return null;
    const { id, tapped: payload } = askedEntry;
    const answered = (event: EventEnvelope) => (event.id === id || event.id === pipeline.serverIds.get(id)) && event.payload !== payload;
    if (!pipeline.events.some(answered)) return null;
    const asTapped = (event: EventEnvelope) => (answered(event) ? { ...event, payload } : event);
    const match = matchOf(pipeline.foldedEvents.map(asTapped));
    // Null: an entry has gone from under it, and the match as it is now is the best there is.
    return match === null ? null : { ...match, events: pipeline.events.map(asTapped) };
  }, [askedEntry, pipeline.events, pipeline.foldedEvents, pipeline.serverIds, matchOf]);
  const askedView = askedAbout === null ? view : { ...view, ...askedAbout };
  const dockSpec = resolveDockSpec(props.skin, held, askedView);

  // The phone pad's question about an entry (`SkinDefV3.phoneFollowUp`). Made again on every draw, so its lists are never older than the match.
  const hasId = (event: EventEnvelope, id: string) => event.id === id || event.id === pipeline.serverIds.get(id);
  /** The entry this row is offered after, and those among `events` that this one is not. */
  const offeredAfter = ({ event }: NonNullable<PhoneFollowUp["adds"]>, { id }: Before, events: readonly EventEnvelope[]): OfferedAfter | undefined => {
    const tapped = pipeline.events.find((one) => hasId(one, id));
    if (addsTo === undefined || tapped === undefined) return undefined;
    // This phone's own entries have its own time of day (use-pad-pipeline.ts, `retireLanded`).
    const tappedAt = Date.parse(tapped.recordedAt) + (props.transport.serverOffsetMs?.() ?? 0);
    return { id, at: gameTimeOf(tapped.payload), tappedAt, known: standingLike(event, events, addsTo).map((one) => one.id) };
  };
  /** Whether what this row would record has been recorded since the tap on its entry: by another scorer, or by this one with a key or on the wide pad. */
  const isIn = (adds: NonNullable<PhoneFollowUp["adds"]>, before: Before): boolean => {
    const after = offeredAfter(adds, before, before.events);
    if (addsTo === undefined || after === undefined) return false;
    return recordedSince(after, adds.event, { events: pipeline.events, is: hasId, phases: props.module.playPhases?.(cfg as never) ?? [] }, addsTo);
  };
  const questionAbout = ({ ask, payload, before }: Asking) => {
    const next = phoneAsks ? ask(payload, askedView) : null;
    return next?.adds !== undefined && isIn(next.adds, before) ? null : next;
  };
  const followUp = asking === null ? null : (asking.writing ?? questionAbout(asking));
  const tooLate = asking !== null && held?.id !== asking.id && lateAnswerTarget(asking.id, activityEvents, pipeline.serverIds) === null;
  // Too late to correct the entry, but a new one (`adds`) corrects nothing. What it says goes by the match as it stood right after the entry it is
  // about, less what was taken back since. Only its time goes by the match as it is now, or the engine would refuse it.
  const overtaken = useMemo(() => {
    if (!tooLate || asking === null) return null;
    const id = [asking.id, asking.was].find((one) => one !== undefined && stillCounts(one, activityEvents, pipeline.serverIds));
    if (id === undefined) return null;
    const standing = pipeline.foldedEvents.filter((event) => event.type !== "core.void" && stillCounts(event.id, activityEvents, pipeline.serverIds));
    const events = standing.slice(0, standing.findLastIndex((event) => event.id === id || event.id === pipeline.serverIds.get(id)) + 1);
    const match = matchOf(events);
    return match === null ? null : { id, match: { ...match, events } };
  }, [tooLate, asking, activityEvents, pipeline.foldedEvents, pipeline.serverIds, matchOf]);
  const viewThen = overtaken === null ? null : { ...view, ...overtaken.match };
  const offered = asking === null || viewThen === null ? null : offerOf(asking.ask, asking.payload, viewThen);
  // In another period it would count there, whatever its time says.
  const samePeriod = viewThen !== null && props.skin.clock?.(viewThen)?.period === clockSpec?.period;
  const recorded = asking !== null && offered !== null && isIn(offered.adds, asking.before);
  const offer = asking === null || offered === null || recorded || !samePeriod ? null : offerOf(asking.ask, asking.payload, askedView);
  // Closed once its entry can take no answer: taken back, voided, refused by the server, or sent and no longer the last that counts. An answer on
  // its way decides that when it is through: until then the entry it replaces is voided and the new one has no name here. One with nothing left to ask
  // stays, unseen, until its number has gone out. One that adds an entry stays for as long as its own entry counts and nobody has recorded that one, and
  // one that leads to it goes on to it.
  if (asking !== null && asking.writing === null && phoneAsks && (tooLate || (followUp === null && asking.behind === undefined))) {
    if (offer !== null && overtaken !== null) {
      if (offer.ask !== asking.ask || overtaken.id !== asking.id) setAsking({ ...asking, id: overtaken.id, was: undefined, ask: offer.ask });
    } else {
      setAsking(null);
      // A correction would go behind the entry that came after it. The scorer saw the new number, or was about to add an entry, so he is told that it was
      // not taken. Not when it is there, whoever recorded it: nothing is lost.
      if ((offered !== null && !recorded) || (asking.behind !== undefined && stillCounts(asking.id, activityEvents, pipeline.serverIds))) setDispatchRefusal(msg("scorepad.rejection.fallback"));
    }
  }
  /** After an answer, and after a skip: on to what `about` asks now. Nothing: an entry on hold has nothing more to wait for, and goes. `was` is the
   *  entry's id when the press was made. A question that was closed meanwhile stays closed. */
  const go = (about: Asking, was: string = about.id) => {
    const next = questionAbout(about);
    setAsking((open) => (open?.id !== was ? open : next === null ? null : { ...about, writing: null, behind: undefined }));
    setUnasked((entry) => (entry?.id === was ? about : entry));
    if (next === null) void dockStore.releaseHeld(about.id);
  };
  /** On hold an answer changes the entry, and starts the hold again. False: the hold is over. */
  const changeOnHold = async ({ id, payload }: Asking, answer: PhoneAnswer): Promise<boolean> => {
    const changed = await changeHeld(id, answer, HOLD_MS);
    if (changed === null) return false;
    setHeld((prev) => (prev?.id === id ? { ...prev, payload, until: changed.heldUntil } : prev));
    sendUnlessAlone(id, payload);
    return true;
  };
  /** Writes an answer into its entry, straight from the press, and gives the entry's id from then on. Null: nothing was written. The entry has gone
   *  meanwhile, or this was a double press's second half. */
  const writeAnswer = async (about: Asking, answer: PhoneAnswer): Promise<string | null> => {
    // On hold it changes the entry. Later it is a correction. Only an entry whose hold ends during this very press is corrected after a wait.
    if (held?.id === about.id && (await changeOnHold(about, answer))) return about.id;
    const corrected = await heldCorrection(about.eventType, about.payload, about.id, { tapped: about.tapped, before: about.before });
    if (corrected === null) return null;
    // Undone while it was written: nothing to wait for, and its void is behind it.
    if (corrected.heldId === undoneRef.current) void dockStore.releaseHeld(corrected.heldId);
    else sendUnlessAlone(corrected.heldId, about.payload);
    return corrected.heldId;
  };
  /** The number on the sheet that went out last (`Asking.behind`). A page that is left says so more than once before it is drawn again. */
  const numberGone = useRef<Asking["behind"]>(undefined);
  /** `about` with the answer in it, and with what it asks from then on. */
  const sendAnswer = async (about: Asking, answer: PhoneAnswer): Promise<void> => {
    if (asking === null) return;
    setAsking({ ...asking, writing: followUp });
    numberGone.current = asking.behind; // the answer takes it along
    const written = writeAnswer(about, answer);
    // Whatever else this press sends goes here: behind the answer, and before the wait.
    const id = await written;
    // The rule above closes the question of an entry that has gone. After a double press's second half the question stands.
    if (id !== null) return go({ ...about, id, was: id === about.id ? about.was : about.id }, asking.id);
    numberGone.current = undefined;
    setAsking((open) => (open?.id === asking.id ? { ...open, writing: null } : open));
  };
  /** The phone could not keep the answer. Said like any tap that was not recorded, and the question takes another. */
  const answerLost = (err: unknown) => {
    console.error("scorepad v3: an answer was not written", err);
    setDispatchRefusal(msg("scorepad.rejection.fallback"));
    setAsking((open) => open && { ...open, writing: null });
  };
  const answerFollowUp = (answer: PhoneAnswer) => {
    if (asking !== null && claimAnswer(asking.writing !== null)) void sendAnswer({ ...asking, payload: answer(asking.payload) }, answer).catch(answerLost);
  };
  const skipFollowUp = () => {
    if (asking === null || !claimAnswer(asking.writing !== null)) return;
    const next: Asking = { ...asking, ask: followUp?.afterSkip ?? (() => null) };
    if (asking.behind === undefined) go(next);
    else void sendAnswer(next, () => asking.payload).catch(answerLost);
  };
  /** The number on the sheet goes out, when the scorer is done with it in another way than by an answer or a skip: the question closed, or the pad left.
   *  One correction, straight from the event. A question that is open stays open. `stays`: as in `useLeaving`. */
  const sendNumber = (about: Asking | null, stays: boolean) => {
    if (about?.behind === undefined || about.writing !== null || about.behind === numberGone.current) return;
    numberGone.current = about.behind;
    const its = (change: (open: Asking) => Asking) => setAsking((open) => (open?.id === about.id ? change(open) : open));
    its((open) => ({ ...open, writing: followUp }));
    heldCorrection(about.eventType, about.payload, about.id, { tapped: about.tapped, before: about.before })
      .then((corrected) => {
        if (corrected === null) return its((open) => ({ ...open, writing: null }));
        its(() => ({ ...about, id: corrected.heldId, writing: null, behind: undefined }));
        setUnasked((entry) => (entry?.id === about.id ? { ...about, id: corrected.heldId } : entry));
        if (stays) void dockStore.releaseHeld(corrected.heldId);
      })
      .catch(answerLost);
  };
  // Left with the pad closed or the phone turned, or because the match has nothing to ask here any more.
  const numberIsLeft = asking?.behind !== undefined && followUp === null;
  /** The question as it is on the screen now, for what comes after a wait. */
  const onScreen = useRef<Asking | null>(null);
  useLayoutEffect(() => {
    onScreen.current = asking;
    if (numberIsLeft) sendNumber(asking, true);
  });
  useLeaving((stays) => sendNumber(asking, stays));
  const stepFollowUp = (value: number) => {
    const stepper = followUp?.stepper;
    if (asking === null || stepper === undefined || !claimAnswer(asking.writing !== null, value)) return;
    const answer = stepper.answer(value);
    const stepped: Asking = { ...asking, payload: answer(asking.payload) };
    const behind = { ...(asking.behind ?? { value: stepper.value, payload: asking.payload }) };
    const onSheet: Asking = value === behind.value ? { ...asking, payload: behind.payload, behind: undefined } : { ...stepped, behind };
    if (held?.id !== asking.id) return setAsking(onSheet);
    setAsking({ ...asking, writing: followUp });
    changeOnHold(stepped, answer)
      .then((changed) => {
        if (changed) go(stepped);
        // Its hold ended during this very press. The question can have been closed since, and then nothing else sends the number.
        else if (onScreen.current?.id === asking.id) setAsking(onSheet);
        else sendNumber(onSheet, true);
      })
      .catch(answerLost);
  };
  /** A tap outside, or More. */
  const closeFollowUp = () => {
    setAsking(null);
    sendNumber(asking, true);
  };
  /** The question's own row records an entry as a key does, straight from the press. That sends the one it was about: a new entry ends the hold of those
   *  before it (`record`, `enqueueHeld`), and a release of our own here would take that one's `onDue` away. */
  const addFromFollowUp = () => {
    const adds = followUp?.adds;
    if (asking === null || adds === undefined || !claimAnswer(asking.writing !== null)) return;
    closeFollowUp();
    const { at } = adds.event.payload as { at?: unknown };
    // None of those that stand now is this one, or the question would have closed.
    const unlessRecorded = offeredAfter(adds, asking.before, pipeline.events);
    send(adds.event.type, { ...((offered?.adds ?? adds).event.payload as Record<string, unknown>), ...(at === undefined ? {} : { at }) }, { added: { asks: adds.asks, unlessRecorded } });
  };
  /** Opens the question about an entry. Null: there is none about it. */
  const asker = ({ id, eventType, tapped, payload, before }: Tap): (() => void) | null => {
    const about: Asking = { id, eventType, before, ask: asksAbout(eventType), tapped: (tapped ?? {}) as Record<string, unknown>, payload: (payload ?? {}) as Record<string, unknown>, writing: null };
    return questionAbout(about) === null ? null : () => setAsking(about);
  };
  // W2d T18 — the open question's dock, re-read against the live view like `dockSpec` (an organiser-only chip is still
  // filtered by `dockFor`). Rendered as a choice only while it still REQUIRES an answer the payload lacks.
  const choiceDock = choosing === null ? null : dockFor(props.skin, choosing.eventType, view, choosing.payload);
  const choiceSpec = choosing !== null && softCommitPlanOrNull(choiceDock, choosing.payload) === "choose" ? choiceDock : null;

  // Blocker 1 — see rejectionText's own doc above.
  const refusalSurface = refusalSurfaceOf(props.auth, props.quickMatch);
  const rejectionMsg = rejectionText(pipeline.lastRejection, msg, refusalSurface);
  // See queueStatusText's own doc above — the durable queue's status, ported
  // from the legacy renderer and never rendered on v3 until now.
  const queueLabel = queueStatusText(pipeline, msg);
  const queueAttention = queueStatusAttention(pipeline);
  // No memo, matching the legacy reader's own reasoning: a cheap read, and
  // `pipeline.summary` already changes identity on every fold advance.
  const headline = summaryHeadline(pipeline.summary);
  // What was not recorded, in red. The notice about a double press lost nothing, so it shows only when nothing was lost.
  const lost = (isDoublePress(pipeline.lastRejection) ? null : rejectionMsg) ?? dispatchRefusal;

  const events = pipeline.events;


  // ONE resolver, built once and handed to BOTH readers — the ribbon and the
  // panel. It used to be an inline closure at the `<ActivityPanel>` call site
  // only, which is precisely how the ribbon went four waves without a detail.
  //
  // R2b-cricket-over review fix (item 1): builds the single
  // `ActivityDetailContext` object (types.ts) the skin's `activityDetail`
  // takes, instead of seven positional arguments. `history` is forwarded
  // verbatim from the caller (the panel resolves per-row history itself —
  // `priorActivityEvents`, activity.tsx; `latestRowDetail` uses the same pair
  // for the newest row). `view.cfg` and `personNames` are CAPTURED from this
  // closure's own scope rather than crossing `ActivityPanel`'s prop contract:
  // both are static per render, not per-row facts. `personNames` is the SAME
  // map this component already resolves above for the ribbon and for
  // `<ActivityPanel personNames={personNames}>` (R2b owner ruling, live-tile
  // audit wave — "name the bowler").
  const shirtNumbers = useMemo(() => shirtNumbersOf(squads), [squads]);
  const skinResolveDetail = useMemo<ActivityDetailResolver | undefined>(
    () =>
      props.skin.activityDetail
        ? (eventType, payload, history) =>
            props.skin.activityDetail!({
              t,
              plural: pluralMsg,
              eventType,
              payload,
              history,
              cfg: view.cfg,
              // R3.5/Task E — `view.state` CAPTURED verbatim, same posture as
              // `view.cfg` one line up (types.ts's `ActivityDetailContext.state`
              // doc). Football's shoot-out kick is the first `activityDetail`
              // case that needs a state-level fact (entrant->side) no payload
              // field or cfg value can answer.
              state: view.state,
              personNames,
              shirtNumbers,
            })
        : undefined,
    [props.skin, t, pluralMsg, view.cfg, view.state, personNames, shirtNumbers],
  );
  // W7a Task 2 fix round 1 (review I-2): a `core.time_called` row's detail is the active Time's score, "Time called at 15–12"
  // (`timeCallDetailResolver`, ribbon.ts); every other row keeps the skin's detail.
  const activeTimeCall = pipeline.facts.timeCall;
  // App PR B Task 10: only the Time that stands names the score; a voided earlier Time stays bare.
  const activeTimeId = useMemo(() => activeTimeCallEventId(pipeline.events), [pipeline.events]);
  const resolveDetail = useMemo<ActivityDetailResolver | undefined>(
    () => timeCallDetailResolver(skinResolveDetail, activeTimeCall, activeTimeId),
    [skinResolveDetail, activeTimeCall, activeTimeId],
  );

  // R7-42/F — the SAME shape `resolveDetail` above takes, for the SAME
  // reason: `ActivityPanel` is chassis-level and has no dock vocabulary of
  // its own, so this is the one place `isPartialDockAnswer` gets called,
  // built once and handed to the panel below. `view` is captured verbatim
  // (its own identity already keys every other per-render memo here), so
  // this recomputes exactly when the dock's own inputs could have changed.
  const onPhone = phone !== undefined && phoneMode === "phone";
  const isPartial = useCallback(
    (eventType: string, payload: Record<string, unknown>) =>
      !(onPhone && props.skin.phoneAsksNothing?.(eventType, view, payload) === true) && isPartialDockAnswer(props.skin, eventType, payload, view),
    [onPhone, props.skin, view],
  );

  // R7-46 — publish it for chrome that renders the ledger itself. Deliberately
  // NOT cleared on unmount: a decided fixture unmounts the pad while its rows
  // stay on the console's screen, and a badge that vanished at the whistle
  // would be worse than one that persists. See `partialResolverRef`'s own note.
  const publishPartial = props.onPartialResolver;
  useEffect(() => {
    publishPartial?.(isPartial);
  }, [publishPartial, isPartial]);

  const ribbon = newestUnlisted ? { text: reportedOnly } : buildTopRibbon(activityEvents, (id) => personNames[id] ?? id, t, resolveDetail);
  // R7/C4 — see `ribbonUndoTarget`. Resolved next to the ribbon it belongs to
  // rather than inside the JSX so the rule is one named, testable function
  // instead of a condition buried in a `!`-asserted call site.
  const undoTarget = ribbonUndoTarget(
    activityEvents,
    held?.id ?? null,
    // The SAME two the `<ActivityPanel>` below is handed — pass anything
    // else and the ribbon and the ledger start answering differently
    // about the same row, which is the defect this rule was unified for.
    voidableIds,
    props.identity.deviceLinkId,
  );
  // W2d T18 fix round 1 (m2): with a required question open, Take back cancels the question, never the event before it.
  const takeBack = takeBackAction(choosing !== null, undoTarget);

  const [voidingId, setVoidingId] = useState<string | null>(null);
  const [amendingId, setAmendingId] = useState<string | null>(null);

  /**
   * R8/#675 — the Partial badge's own handler. `amendPlan` (above) carries the
   * whole ruling and the reason this is a void + re-append rather than a new
   * event type; this is only the wiring.
   *
   * ORDER IS LOAD-BEARING, IT IS THIS WAY ROUND, AND IT WAS MEASURED. The
   * replacement is enqueued FIRST and the void behind it. Both orders are legal
   * — `resolveVoids` only requires the void's target to be EARLIER than the
   * void, and the original is earlier than both — and both leave the same
   * surviving fold, so a reader could reasonably assume it does not matter. It
   * does, on screen:
   *
   * Voiding first, driven in a browser: the void acks while the replacement is
   * still held, the server's fold (original gone, replacement not yet sent)
   * diverges from the client's, `serverOverride` takes over — and the scorebug
   * read 0—0 with the serve line blank for the WHOLE reopened hold window,
   * before snapping back to 1—0. A scorer under time pressure taps "Partial"
   * and watches the point they are trying to complete disappear for twelve
   * seconds. That is the fear the owner's ruling was written against.
   *
   * Enqueued this way round, the queue's in-order drain does the rest: the void
   * cannot leave until the held replacement releases, so no ack can ever show a
   * ledger with the original gone and nothing in its place. Measured across the
   * same three points on a real prod build — after the drain, mid-amendment,
   * and after a reload — the scorebug reads 1—0 throughout. Pinned in TWO
   * places, because the e2e alone left it unguarded until after merge (`e2e.yml`
   * runs on push to `main`, so a PR gets no signal on it): the browser spec, and
   * `partial-amend.test.ts`'s queue-order case, which drives `runAmend` over a
   * real `memoryQueueStore` and reads `store.list()`.
   *
   * FIX ROUND 1, CRITICAL: the void is no longer submitted here at all. It is a
   * consequence of the replacement surviving its hold — see `runAmend` above for
   * the tap that deleted a scored event when the two were siblings.
   *
   * R55: the queue still holds them in this order, but they no longer drain as
   * two requests — the replacement carries the void in ONE (`replaces_event_id`),
   * written by the server in one transaction, so no reader ever sees both.
   *
   * The replacement goes out HELD, through `submitCorrection` — `submitHeld`'s
   * hold, the identical path an ordinary tap takes — which
   * is the entire point: the dock reopens for a full `HOLD_MS` window with the
   * skin's own chips over the queue's own entry, so the scorer answers it
   * exactly as they would have the first time, and every mechanism in between
   * (`dockStore.mutateHeld`, the depletion bar, dismiss-sends-now) is the one
   * already in production rather than a second copy written for amendments.
   *
   * A dock that is dismissed or left to drain without a chip tap re-records the
   * same payload and the badge comes straight back — honest, and no worse than
   * the state it was in. The double-submit guard (`submitHeld`'s, which
   * `submitCorrection` shares) cannot swallow this: it fires only inside DOUBLE_SUBMIT_WINDOW_MS (250ms) and a partial row
   * is by definition at least a whole hold window old.
   *
   * DOUBLE-TAP, recorded rather than guarded (fix round 1, MINOR). There is no
   * synchronous re-entrancy latch here: `amendingId` disables the badge, but
   * only once React has re-rendered. Two layers already catch a real double tap
   * and neither is this function's own — the `canAmendRow` re-derivation above
   * (once the first replacement is in `pendingEnvelopes` the original is no
   * longer the newest folding event, so the second tap returns early), and
   * failing that `submitCorrection`'s DOUBLE_SUBMIT_WINDOW_MS guard (`submitHeld`'s), which
   * refuses an identical (type, payload) — a same-tick repeat included, since
   * the first is recorded before any await — and returns `null`, for which
   * `runAmend` writes no void at all. A latch here would be a third answer to a question
   * two layers already answer; if one of them ever moves, this needs one.
   */
  async function handleAmend(eventId: string): Promise<string | null> {
    // RE-DERIVED at the moment of action, never trusted from the render that
    // drew the badge — `decideUndo`'s own posture one function down. A tap can
    // land after the ledger moved under it (the scorer hits a tile, then the
    // badge that was amendable a frame ago), and the whole safety of this
    // feature is the tail-only rule `canAmendRow` enforces.
    const row = activityEvents.find((e) => e.id === eventId);
    if (row === undefined) return null;
    const stillAmendable = canAmendRow(
      row,
      activityEvents,
      voidableIds,
      props.identity.deviceLinkId,
      held?.id ?? null,
      true,
      isPartial(row.type, (row.payload ?? {}) as Record<string, unknown>),
    );
    if (!stillAmendable) return null;
    const plan = amendPlan(eventId, events);
    if (plan === null) return null;
    // W2e T32 fix round 1 (review M1): an amend writes a void, so like `handleUndo` it clears the stale refusal banner.
    setDispatchRefusal(null);
    setAmendingId(eventId);
    try {
      const heldId = await runAmend(plan, { submitCorrection: heldCorrection });
      // The phone pad's question takes the dock's place here too.
      const open = heldId === null ? null : asker({ id: heldId, eventType: plan.type, tapped: plan.payload, payload: plan.payload, before: { id: heldId, events: pipeline.events } });
      open?.();
      return open === null ? heldId : null;
    } finally {
      setAmendingId(null);
    }
  }

  async function handleUndo(eventId: string) {
    // W2e T31 (T29 carry, M1): the pad's ONE void path, behind the ribbon's Take back, the activity row's Void and the ending
    // prompt's "Void the sanction". A void resolves whatever "record the ending or void the sanction first" a refused tap left
    // on screen, so it clears the banner like the prompt's own two answers do (N1).
    setDispatchRefusal(null);
    // Once the first half of a double tap has taken the last entry back, the same button takes back the one before it: the second half did.
    if (!claimPress("take-back")) return;
    setAsking(null);
    // A late answer is one entry with the one it answers, which was sent long ago. Dropped, it would bring that one back: so it goes out, and its
    // void right behind it.
    const late = held?.late === true && held.id === eventId;
    const decision = decideUndo(eventId, late ? null : (held?.id ?? null));
    setVoidingId(eventId);
    try {
      if (decision.kind === "drop") {
        if (await pipeline.dropHeldSubmission(decision.heldId)) setHeld(null);
        else {
          // Its hold ended as the button was pressed, and it is on its way: the void goes behind it. Null: a take-back before this one had it.
          const sent = pipeline.idNow(decision.heldId);
          if (sent !== null) await pipeline.submit("core.void", { event_id: sent });
        }
      } else {
        const voided = pipeline.submit("core.void", { event_id: decision.eventId });
        undoneRef.current = eventId; // an answer still being written is on hold later than this: `answerFollowUp`
        if (late) void dockStore.releaseHeld(eventId);
        await voided;
      }
    } finally {
      setVoidingId(null);
    }
    padEvents.used("undo");
  }

  // W2e Task 30 — the ending prompt's two answers. Record sends the ending the PENDING sanction calls for (a scorer is
  // offered it only where the server's `scorerMayForfeit` admits it, so a 403 is not the expected path); Void goes through
  // `handleUndo`, the pad's one void path, for the sanction row the prompt names.
  async function recordEnding(): Promise<void> {
    // The answer resolves whatever "record the ending or void the sanction first" a refused tap left on screen (N1).
    setDispatchRefusal(null);
    if (endingPrompt === null) return;
    setEndingActing(true);
    try {
      await pipeline.submit("core.forfeit", { by: endingPrompt.by, reason: "disqualified" });
    } catch (err: unknown) {
      console.error("scorepad v3: recording the ending failed", err);
      setDispatchRefusal(msg("scorepad.rejection.fallback"));
    } finally {
      setEndingActing(false);
    }
  }
  async function voidSanction(): Promise<void> {
    setDispatchRefusal(null);
    if (endingPrompt === null) return;
    setEndingActing(true);
    try {
      await handleUndo(endingPrompt.sanctionId);
    } catch (err: unknown) {
      console.error("scorepad v3: voiding the sanction failed", err);
      setDispatchRefusal(msg("scorepad.rejection.fallback"));
    } finally {
      setEndingActing(false);
    }
  }

  const openSwapSlot = resolveSwapSlot(openSwapId, swapSlots);
  const adaptedSwap = openSwapSlot ? adaptSwapSlot(openSwapSlot, squads) : null;

  // What today's tree and the phone pad both draw, built once. Only one of the two is on the screen.
  const selectContext = (slotId: string, personId: string) => {
    // G5: always record the pick as a pending override FIRST — the
    // chip must reflect it and the next tap's payload must carry
    // it even for a skin (like cricket) with no contextSelect at
    // all. A skin whose engine CAN persist the pick as a real
    // event (contextSelect present) still gets that event
    // dispatched too — the override simply self-clears once the
    // fold catches up (contextOverridesStale, above), so there is
    // no conflict between the two mechanisms.
    setContextOverrides((prev) => ({ ...prev, [slotId]: personId }));
    const event = props.skin.contextSelect?.(slotId, personId, view);
    if (event) send(event.type, event.payload);
  };
  const rulesBanner = pipeline.rulesChanged !== null && (
    <RulesChangedBanner formatLine={pipeline.rulesChanged.formatLine} onDismiss={pipeline.dismissRulesChanged} />
  );
  const clockBar = clock && (
    <PadClockBar
      elapsed={elapsedOf(clock, nowMs)}
      display={clockSpec?.display?.(elapsedOf(clock, nowMs))}
      running={clock.runningSince !== null}
      adjusting={adjusting}
      onToggle={toggleClockNow}
      onToggleAdjust={() => setAdjusting((open) => !open)}
      onAdjust={adjustClockNow}
      fixtureId={props.fixtureId}
      t={t}
    />
  );
  const endingBody = endingPrompt !== null && (
    <EndingPrompt
      sideName={sideNameOf(props.entrantNames, endingPrompt.side, t)}
      canRecord={endingPrompt.canRecord}
      canVoid={endingPrompt.canVoid}
      screenScan={props.screenScan === true}
      busy={endingActing}
      onRecord={() => void recordEnding()}
      onVoid={() => void voidSanction()}
      t={t}
      consequence={dqConsequenceOf(endingPrompt.by)}
    />
  );
  const recordingChip = (
    <RecordingChip
      activeBand={band}
      onBandChange={onBandChange}
      bands={bandsUpTo(bandCeiling)}
      actionCounts={bandActionCounts}
      t={msg}
      plural={pluralMsg}
    />
  );
  const choiceBody = choiceSpec !== null && choosing !== null && (
    <ChoiceDock key={choosing.key} spec={choiceSpec} t={t} onChoose={chooseDockChip} onCancel={cancelQuestion} />
  );
  const detailBody = held && (
    <DetailDock spec={dockSpec} heldId={held.id} store={dockStore} heldUntil={held.until} t={t} claimAnswer={claimAnswer} />
  );
  const swapBody = (onStep: () => void, onPhone = false) => openSwapSlot && adaptedSwap && (
    <SwapSheet
      key={openSwapSlot.id}
      spec={adaptedSwap.spec}
      view={adaptedSwap.view}
      policyVerdict={adaptedSwap.policyVerdict}
      // Owner ruling 2026-08-25: opt-in per-org "swap-sheet OFF-step
      // enforcement" — `scoring.swap_off_step_enforcement`, resolved by
      // fidelity.ts's resolveScorePadBootstrap into this SAME
      // `view.entitlements` map every other gated affordance already
      // reads. `=== true`, not a bare truthy check, so an absent key
      // (every org that hasn't been granted the override) reads as
      // `false` — BYTE-IDENTICAL to the sheet's default. See
      // swap-sheet.tsx's own `enforceOffStep`/`shouldRefuseOffStep`.
      enforceOffStep={view.entitlements["scoring.swap_off_step_enforcement"] === true}
      personNames={personNames}
      t={t}
      onSwap={(off, on) => {
        setOpenSwapId(null);
        const event = openSwapSlot.buildEvent(off, on);
        send(event.type, event.payload);
      }}
      onCancel={() => setOpenSwapId(null)}
      onStep={onStep}
      showBlocked={onPhone}
      order={onPhone ? (ids) => byShirt(ids, shirtNumbers) : undefined}
    />
  );
  const guidedBody = (onStep: () => void) => openSpec !== null && (
    <GuidedSheet
      key={sheetsOpened}
      spec={openSpec}
      views={{ home: sidePool("home", squads), away: sidePool("away", squads) }}
      personNames={personNames}
      t={t}
      onComplete={(event) => {
        setOpenSheet(null);
        send(event.type, event.payload, { endsMatchOnConfirm: true, sideRetires: event.sideRetires === true });
      }}
      onCancel={() => setOpenSheet(null)}
      confirmExtra={(payload) => dqConsequenceOf(payload.by)}
      onStep={onStep}
    />
  );
  /** Opens the sheet the skin has for an engine action. False when it has none now, and the action's own form is the way. */
  const openActionSheet = (type: string): boolean => {
    const spec = props.skin.moreSheet?.(type, view) ?? null;
    if (spec !== null) setOpenSheet({ kind: "more", eventType: type });
    return spec !== null;
  };
  // On a phone some of them are keys, or rows of the board's own, or cannot be used now.
  const covered = coveredBy(phoneSpec);
  const listedActions = moreActionsList.filter(({ type }) => !covered.has(type));
  const moreList: PhonePadProps["moreList"] = (onStep, opened) => (
    <ActionFormList
      actions={opened?.actions ?? listedActions}
      off={opened?.off}
      t={t}
      submittingType={null}
      onSubmit={(type, payload) => {
        // On a phone More covers the keys, so it closes on what it sent, as every other sheet does.
        if (phone !== undefined && phoneMode === "phone") setOpenSheet(null);
        send(type, payload);
      }}
      squads={squads}
      lineups={props.lineups}
      personNames={personNames}
      // S2-4 (cricket) Task 8: an entry the skin answers with its own sheet (SkinDefV3.moreSheet, types.ts).
      onOpenSheet={openActionSheet}
      onStep={onStep}
    />
  );
  const activityPanel = (collapsible: boolean, onAmend: (eventId: string) => void, titled = true) => (
    <ActivityPanel
      titled={titled}
      events={listedEvents}
      footer={reportedOnly !== null && <p className="text-sm text-slate-600">{reportedOnly}</p>}
      ownEventIds={voidableIds}
      deviceLinkId={props.identity.deviceLinkId}
      personNames={personNames}
      t={t}
      // Review fix: spec §3.9 — "the device-link page passes the same so
      // the one component has one rule". `fixture-console.tsx`'s own
      // `ActivityPanel` mount already gets this; this is the most
      // phone-like surface in the whole change and was rendering a
      // full-height ledger because the prop defaults to false.
      collapsible={collapsible}
      onVoid={(eventId) => void handleUndo(eventId)}
      voidingId={voidingId}
      // Threads the skin's own per-event detail into the panel (D2). The
      // helper and its tests landed without this line, which made the fix
      // INERT in the product while green in CI — the exact shape of defect
      // this wave already fixed three times.
      //
      // R3/F (F1): the SAME `resolveDetail` the top ribbon uses, built
      // once above rather than inlined here. It was inlined, this was its
      // only reader, and the ribbon spent four waves with no detail at all.
      resolveDetail={resolveDetail}
      // R7-42/F — "label the stat as partial wherever it surfaces"
      // (ruling on P-5). Wired here, not just built above: an
      // unwired helper is exactly the D2 defect this same comment
      // already warns about, one line up.
      isPartial={isPartial}
      // R8/#675 (owner ruling) — the badge above becomes the repair, not
      // just the diagnosis. Same "wire it, do not merely build it" warning
      // as the two lines above: `handleAmend` with no call site would be a
      // fourth inert seam in this same file.
      onAmend={onAmend}
      amendingId={amendingId}
      // The SAME `held?.id` `ribbonUndoTarget` above is handed: a row whose
      // hold window is still open already has its dock on screen, and its
      // id is client-fabricated. See `canAmendRow`'s own note.
      heldEventId={held?.id ?? null}
      idNow={pipeline.idNow}
    />
  );

  if (phone !== undefined && phoneMode === "phone") {
    // Closed: this component stays, and the queue with it. The page has no other word on a tap that is still here, or was refused. A
    // double press is neither, so it is not said here.
    if (!phone.open) {
      const unsent = lost ?? (pipeline.queueDepth > 0 ? queueLabel : null);
      if (phone.closed !== undefined) return phone.closed(unsent);
      return unsent === null ? null : (
        <p data-role="phone-unsent" role="status" className="mt-3 break-words rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900">
          {unsent}
        </p>
      );
    }
    const dismissRefusal = () => {
      pipeline.dismissRejection();
      setDispatchRefusal(null);
    };
    // What only the phone asks about is answered like the skin's own slots.
    const slots = [...(contextSpec?.slots ?? []), ...(phoneSpec?.context?.slots ?? [])];
    // A board with a clock draws it itself.
    const barAbove = phoneSpec?.board.kind === "clock" ? null : clockBar;
    // Not `ribbonUndoTarget`'s question, and only of entries this scorer recorded: never `voidableIds`, which has a court screen's too.
    const undoId = phoneUndoTarget(activityEvents, held?.id ?? null, ownEntries, props.identity.deviceLinkId);
    // The refusal that says which button scores again names this pad's own, whenever there is something for it to take back. Not the
    // organiser's: that sentence is about the match console, the page behind the pad, and keeps the name of the button there.
    const undoNamed = undoId !== null && refusalSurface !== "console";
    const said = isDoublePress(pipeline.lastRejection)
      ? (lost ?? rejectionMsg)
      : ((undoNamed ? rejectionText(pipeline.lastRejection, msg, refusalSurface, t("history.undo")) : rejectionMsg) ?? dispatchRefusal);
    return (
      <div className="contents" style={sportThemeStyle(props.skin.key)} data-sport-theme={sportThemeAttr(props.skin.key)}>
        <PhonePad
          onBack={phone.onBack}
          details={phone.details}
          activityTop={phone.activityTop}
          // A shoot-out's board names its last kick itself.
          spec={newestUnlisted && phoneSpec !== null ? { ...phoneSpec, last: undefined } : phoneSpec}
          tiles={visibleTiles}
          phase={phase}
          t={t}
          sync={{ label: queueLabel, short: queueStatusShort(pipeline, msg), attention: queueAttention, saved: queueIsSaved(pipeline) }}
          last={ribbon?.text ?? null}
          refusal={said ? { text: said, onDismiss: dismissRefusal } : null}
          onUndo={undoId === null || voidingId !== null ? null : () => void handleUndo(undoId)}
          onAction={handleTileAction}
          onOpenSheet={handleOpenSheet}
          onSelect={selectContext}
          context={slots.length === 0 ? null : { spec: { slots }, pool: combinedPool(squads) }}
          personNames={personNames}
          above={rulesBanner || barAbove ? <>{rulesBanner}{barAbove}</> : null}
          clock={clock === null ? null : { running: clock.runningSince !== null, onToggle: toggleClockNow, read: () => ({ elapsed: elapsedOf(clock, nowMs), floor: clockSpec?.seed ?? 0 }), onCorrect: adjustClockNow }}
          ending={endingPrompt === null ? null : { title: t("pad.ending.title", { side: sideNameOf(props.entrantNames, endingPrompt.side, t) }), body: endingBody, answerable: endingPrompt.canRecord || endingPrompt.canVoid }}
          choice={choiceSpec === null || !choiceBody ? null : { title: choiceSpec.title, body: choiceBody }}
          openSwapId={openSwapId}
          swap={openSwapSlot && adaptedSwap ? (onStep) => swapBody(onStep, true) : null}
          onCloseSwap={() => setOpenSwapId(null)}
          openSheet={openSheet}
          hasSheet={(key) => resolveSheet(key, { ...sheets, ...phoneSheets }).kind !== "none"}
          guided={openSpec === null ? null : guidedBody}
          guidedAsks={openSpec?.asks}
          onCloseSheet={() => setOpenSheet(null)}
          moreActions={listedActions}
          moreList={moreList}
          held={held}
          detail={dockSpec === null ? null : detailBody}
          followUp={followUp === null ? null : { spec: followUp, onAnswer: answerFollowUp, onStep: stepFollowUp, onAdd: addFromFollowUp, onSkip: skipFollowUp, onClose: closeFollowUp }}
          onAsk={asking !== null ? null : held !== null ? asker(held) : unasked !== null && lateAnswerTarget(unasked.id, activityEvents, pipeline.serverIds) !== null ? asker(unasked) : null}
          unanswered={unanswered}
          onUnanswered={setUnanswered}
          activity={(onAmend) => activityPanel(false, onAmend, false)}
          onAmend={handleAmend}
          recording={recordingChip}
          events={padEvents}
        />
      </div>
    );
  }

  return (
    /* R3/task B4 (owner ruling R3-6, per-sport visual identity): the ONE place
     * a sport's `--sport-*` overrides enter the DOM. Custom properties
     * inherit, so every descendant — scorebug, tiles, sheets, dock, swap —
     * resolves the sport's palette without any of them knowing which sport is
     * mounted. `sportThemeStyle` returns `undefined` for a sport that declares
     * no override (cricket, and every sport before its own wave), and React
     * renders no `style` attribute at all for `undefined` — an empty object
     * would emit a real `style=""` and change that pad's own markup. The
     * defaults live in globals.css's `:root` as ALIASES of the product's
     * `--mk-*` vars, so an un-overridden pad paints exactly what it painted
     * before the token layer existed. */
    <div
      data-role="pad-v3"
      // The server cannot know the width, so a phone gets this tree first. It is kept out of sight until the width is known.
      className={phone !== undefined && phoneMode === "unknown" ? "flex flex-col gap-3 max-md:invisible" : "flex flex-col gap-3"}
      style={sportThemeStyle(props.skin.key)}
      /* R3 review round — the ATTRIBUTE twin of the style above, emitted from
       * the same key on the same element. A CSS rule can read a `--sport-*`
       * property but cannot ask whether anyone overrode it, so a rule painting
       * "the sport's colour" had no way to leave an un-overriding sport alone:
       * B4's `.pad-half:focus-visible` turned cricket's focus ring lime. This
       * is what globals.css scopes such a rule to. `undefined` for a sport
       * with no palette, so its markup is unchanged. */
      data-sport-theme={sportThemeAttr(props.skin.key)}
      onClickCapture={({ target }) => {
        if (target instanceof Element && target.closest('[data-role="v3-dock"]') === null) pressedRef.current = keptClear(target);
      }}
    >
      {/* The durable queue's own status — offline/resyncing/pending(count)/
       *  synced, ported verbatim from the legacy renderer's header pill
       *  (pad-renderer.tsx: `queueLabel`/`queueAttention`), which v3 dropped
       *  along with the rest of that component. Right-aligned rather than
       *  sharing a row with phase tabs, since v3's chassis has no such row
       *  here — every skin gets it for free from the host, same as the
       *  rejection banner below. `-700`, not `-600` (axe caught it): this
       *  surface's own established fix for small bold text on white,
       *  timeline.tsx's `text-amber-600` (~3.19:1, WCAG AA fail) vs
       *  `text-amber-700` (~5.05:1, pass).
       *
       *  Review finding: the legacy pill lived in a wide DESKTOP header row
       *  beside phase tabs; `scorepad.queue.offline` is a full sentence
       *  (66 chars), and `shrink-0` on a `justify-end` flex child forces it
       *  to its natural single-line width, which overflows a phone-width
       *  pad LEFTWARD off screen, taking the status dot with it —
       *  `expectNoHorizontalScroll` only ever measures rightward overflow
       *  (`html.scrollWidth`), so the seven-width matrix never caught it.
       *  `min-w-0` on the label (same fix this chassis already uses for
       *  scorebug names, lineup rows, everywhere else text meets a flex
       *  item) lets it wrap onto a second line instead of refusing to
       *  shrink; the dot keeps its own `shrink-0` so it's never the thing
       *  that gets squeezed away. `resyncing`/`pending`/`synced` are all
       *  short and were never at risk — this only ever bit `offline`. */}
      <div className="flex justify-end">
        <span
          data-role="v3-queue-status"
          className={`flex min-w-0 max-w-full items-center gap-1.5 text-right text-[11px] font-semibold uppercase tracking-widest ${
            queueAttention ? "text-amber-700" : "text-emerald-700"
          }`}
        >
          <span
            aria-hidden
            className={`mt-0.5 h-1.5 w-1.5 shrink-0 self-start rounded-full ${queueAttention ? "animate-live-pulse bg-amber-500" : "bg-emerald-500"}`}
          />
          <span className="min-w-0">{queueLabel}</span>
        </span>
      </div>

      {/* Sign-off review 2026-08-17: the legacy renderer showed the fold's own
       *  headline (pad-renderer.tsx:192,296, added by S10/#419 as a fix) and
       *  v3 dropped it — `ScorebugSpec` carries no result field, so a finished
       *  match showed two scores and nothing that said who won. On a TIE that
       *  is the whole outcome, and on a super-over or boundary-count decision
       *  the pad said nothing about how it was decided. Rendered by the HOST,
       *  not a skin: the string comes from the engine's own summary, so it
       *  stays sport-agnostic and every converted skin gets it for free.
       *  `summaryHeadline` is the SAME reader the legacy pad uses — reused,
       *  not reimplemented, so the two cannot drift. It degrades to null for
       *  anything that is not a genuine `{headline: string}`, and null means
       *  render nothing rather than invent placeholder copy. */}
      {/* R7/task D — suppressed for a skin that declares it already says all
       *  of this itself (`SkinDefV3.ownsHeadline`). NOT a per-sport list in
       *  the chassis: R6's ruling is that the skin declares, so nothing here
       *  has to be kept in sync with eleven skins. `?? false` — omitting the
       *  method means KEEP, so a skin that has never considered the question
       *  shows one redundant bar rather than silently losing the only
       *  statement of its result. */}
      {shouldRenderHeadline(headline, props.skin, view) && headline && (
        <p data-role="v3-headline" className="rounded-xl bg-slate-900 px-4 py-2 text-center text-sm font-semibold text-white max-md:hidden">
          {headline}
        </p>
      )}

      <div data-role="v3-scorebug">
        <Scorebug
          spec={scorebugSpec}
          t={t}
          onTap={(event: TapEvent) => send(event.type, event.payload)}
          onOpenSheet={handleOpenSheet}
          inert={endingPrompt !== null}
        />
      </div>

      {/* W2c Task 15 (X-SR-7, owner P-1 "A"): the organiser corrected the format and this pad now scores to it. In the
       *  host's unordered band — after the scorebug, before the board on a phone (whose ordered rows are
       *  `max-md:order-1..4`) — so the scorer reads it before the next tap. */}
      {rulesBanner}

      {/* The server's own 422-class refusal (`pipeline.lastRejection`) and a
       *  CLIENT-side dispatch fault (`dispatchRefusal`, see `send` above) share
       *  one surface deliberately: to a scorer they are the same event — the tap
       *  did not stick — and a second banner would only ask them to tell two
       *  kinds of failure apart. Server first when both are set, because it
       *  carries a real reason code while the client one is always the generic
       *  fallback. */}
      {(lost ?? rejectionMsg) && (
        // P0 (2026-12): a refused tap stays reported until the scorer dismisses it - a later tap does not erase it (`usePadPipeline`'s
        // `lastRejection`), which is how a ball lost among rapid taps went unnoticed. The dismiss sits BESIDE the live region, not inside
        // it: the alert reads the sentence, and the button is its own control (own row's column, so it never wraps under the text at 320).
        // A double press lost nothing, so its line has the look of a notice (`RulesChangedBanner`'s), not of an error.
        <div
          className={`flex min-w-0 items-center gap-3 rounded-md border px-3 py-2 text-sm ${lost === null ? "border-amber-300 bg-amber-50 text-amber-900" : "border-red-200 bg-red-50 text-red-700"}`}
        >
          <p
            data-role="v3-rejection"
            // R6 fix pass 3, gap 1: this banner appears AFTER a tap, and it is
            // now the only evidence the tap happened at all — the optimistic
            // ribbon/row/chip/countdown are rolled back with it. A bare <p>
            // that materialises mid-match is announced to nobody; `alert` is a
            // live region, changes no pixel, and is the difference between
            // "rendered" and "noticed" for a scorer whose eyes are on the ice.
            role="alert"
            className="min-w-0 flex-1 break-words"
          >
            {lost ?? rejectionMsg}
          </p>
          <button
            type="button"
            data-testid="pad-rejection-dismiss"
            onClick={() => {
              pipeline.dismissRejection();
              setDispatchRefusal(null);
            }}
            style={{ minHeight: 44 }}
            className={`shrink-0 rounded-md border bg-white px-3 text-xs font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 ${lost === null ? "border-amber-300 text-amber-900 hover:bg-amber-100 focus-visible:outline-amber-700" : "border-red-200 text-red-700 hover:bg-red-100 focus-visible:outline-red-700"}`}
          >
            {msg("scorepad.rejection.dismiss")}
          </button>
        </div>
      )}

      {/* W2e Task 30 (D3, D13): a sanction that ends the match has no ending recorded. In the host's unordered band, right
       *  under the banner above and so directly under the scorebug on a phone (whose ordered rows are `max-md:order-1..4`):
       *  it is the one thing this pad can take, so it is the first thing below the score. The board, the dock and the
       *  sheets are not rendered while it is open (the write path would refuse every tap on them). */}
      {endingPrompt !== null && (
        <div data-role="v3-ending">
          {/* Who must lose, not the card's id: that changes when the server saves the card, and the question does not. */}
          <FreshPanel shown={endingPrompt.by}>{endingBody}</FreshPanel>
        </div>
      )}

      {/* R6/task A — the clock, between the scorebug and the ribbon: it belongs
       *  with the score (it is a readout of the match, not of the event log),
       *  and it must not sit above the scorebug, which is the one thing a
       *  scorer looks at without reading. Rendered only for a skin that
       *  declares `clock()`, so every pad written before this wave is
       *  unchanged down to the DOM. */}
      {clockBar}

      {/* Review fix: the phone order for these four (`max-md:order-N`) is now
       *  explicit rather than an accident of source order — ribbon(1) →
       *  context(2) → recording(3) → activity(4) — so reordering the JSX
       *  below cannot silently change what a scorer sees on a phone. */}
      {ribbon && (
        <div
          data-role="v3-ribbon"
          className="flex items-center justify-between gap-2 rounded-full border border-slate-200 bg-white px-4 py-2 max-md:order-1"
        >
          {/* W2a fix round 1: two lines, clamped — not `truncate`. The ribbon is standing context now ("Result
              recorded — …" for a whole chess tie-break), and at 320 truncate cut it to a word and an ellipsis. */}
          <span className="min-w-0 flex-1 line-clamp-2 break-words text-sm text-slate-700">{ribbon.text}</span>
          {/* Withdrawn, not disabled, when nothing on the strip can be taken
              back (R7/C4) — a disabled control still reads as "there is an
              action here", and after a void there is not. The strip's TEXT
              stays either way: losing the last-event line would be a
              different regression. */}
          {takeBack !== null && (
            <button
              type="button"
              data-role="v3-ribbon-undo"
              onClick={() => (takeBack.kind === "cancel-question" ? cancelQuestion() : void handleUndo(takeBack.target))}
              style={{ minHeight: 44, minWidth: 44 }}
              className="shrink-0 rounded-full px-3 text-sm font-semibold text-violet-700 transition-colors hover:bg-violet-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-lime-400"
            >
              {msg("pad.ribbon.takeBack")}
            </button>
          )}
        </div>
      )}

      <div data-role="v3-recording" className="max-md:order-3">
        {recordingChip}
      </div>

      {contextSpec && (
        <div data-role="v3-context" className="max-md:order-2">
          <ContextStrip
            spec={contextSpec}
            view={combinedPool(squads)}
            personNames={personNames}
            t={t}
            onSelect={selectContext}
          />
        </div>
      )}

      {endingPrompt === null && (
        <div data-role="v3-tiles">
          <TileGrid tiles={visibleTiles} phase={phase} t={t} onAction={handleTileAction} onOpenSheet={handleOpenSheet} />
        </div>
      )}

      {/* W2d T18 — an open REQUIRED question outranks the held dock: it is the scorer's latest tap, and the held one
       *  (an earlier tap) drains on its own timer whether or not its dock is on screen. */}
      {endingPrompt !== null ? null : choiceSpec !== null && choosing !== null ? (
        <DockPlace shown={`choice ${choosing.key}`} pressed={pressedRef}>{choiceBody}</DockPlace>
      ) : (
        held && <DockPlace shown={held.id} pressed={pressedRef}>{detailBody}</DockPlace>
      )}

      {/* Defect fix (walkthrough 2026-08-17): this mount used to omit
       *  onCancel entirely, while the sibling GuidedSheet mount just below
       *  always got one — a scorer opening cricket's Retire flow could
       *  only finish the whole off->on swap or navigate away. `onCancel`
       *  here closes the sheet the same way `onSwap` does (`setOpenSwapId
       *  (null)`, unmounting `<SwapSheet>` and discarding its own local
       *  state), and `SwapSheet` itself also resets its pending off pick
       *  before calling back — see swap-sheet.tsx's own handleCancel.
       *
       *  R3 (defect 2): keyed on the OPEN SLOT's id, so switching from the
       *  home Sub tile to the away one remounts `SwapSheet` and drops any
       *  half-made off pick from the previous slot. Without the key React
       *  would reuse the instance and carry a home player's id into the away
       *  sheet — a wrong-team swap with no visible tell. */}
      {endingPrompt === null && openSwapSlot && adaptedSwap && (
        <div data-role="v3-swap" data-swap-slot-id={openSwapSlot.id}>
          <FreshPanel shown={`${openSwapSlot.id} ${steps}`}>{swapBody(nextStep)}</FreshPanel>
        </div>
      )}

      {endingPrompt === null && openSheet && (
        <div data-role="v3-sheet">
          <FreshPanel shown={`${JSON.stringify(openSheet)} ${sheetsOpened} ${steps}`}>
            {guidedBody(nextStep) || (
              <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
                <div className="flex items-center justify-between gap-2 px-4 pt-3">
                  <p className="mk-eyebrow text-slate-600">{t("pad.host.moreTitle")}</p>
                  <button
                    type="button"
                    onClick={() => setOpenSheet(null)}
                    style={{ minHeight: 44 }}
                    className="min-w-0 shrink-0 break-words rounded-full border border-dashed border-slate-300 bg-transparent px-4 text-sm font-medium text-slate-500 transition-colors hover:bg-slate-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-lime-400"
                  >
                    {t("pad.sheet.cancel")}
                  </button>
                </div>
                <div className="px-4 pb-3 pt-2">
                  {moreList(nextStep)}
                </div>
              </div>
            )}
          </FreshPanel>
        </div>
      )}

      {/* Sign-off review 2026-08-17: the legacy renderer mounts <Timeline>
       *  INSIDE the pad, so event history and per-event void reached the
       *  device-link surface, which has no console chrome to fall back on.
       *  v3 shipped with neither (ribbon reads `latestEvent` only, and undo
       *  had a single call site passing `latestEvent.id`), so on cricket a
       *  scorer could not correct anything but the last ball once the hold
       *  window elapsed. Restored on the CHASSIS so R3-R6 inherit it. */}
      {(props.showActivity ?? true) && (
      <div data-role="v3-activity-slot" className="max-md:order-4">
        {activityPanel(true, (eventId) => void handleAmend(eventId))}
      </div>
      )}
    </div>
  );
}
