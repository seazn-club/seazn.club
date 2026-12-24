"use client";

// Match Day C2 (spec 2026-10-31 §12 Phase C; owner, 2026-10-31) — the Division rules strip, at the top of the division's
// Fixtures tab. It edits the DIVISION's defaults — the match format, the points and the tie-break order every stage plays
// unless its card sets its own — with the same three components the builder and the stage cards use (`MatchFormatEditor`,
// `PointsEditor`, `TiebreaksEditor`, scope "division"). It replaces Settings' Match rules block (variant, online play and its
// clock, Standings points, the rule grid; the Advanced overrides JSON is gone: owner, "we don't need"). FMT5 (owner-approved
// mock, 2026-11-03): "Format" — the stage structure, League / Swiss / Playoff — joined them here, as the first button
// (`DivisionFormatButton`, ./division-format.tsx) with the current format named in a chip; Settings › Format is gone.
//
// Three toggle buttons open their panels INLINE under the strip (owner, 2026-10-31, mock option 2: "so that we can reuse the
// component here and division builder"); several can be open at once. A reader who may not edit gets the same panels
// read-only (mode "locked").
//
// Every save is `PATCH /divisions/{id}` and is judged by `patchDivision`: a field a started stage plays is refused and named
// (`refused`), the rest lands; a stage pinned at generate keeps what it started with (`stagesKeptPinned`) and the strip says so
// beside the Save that caused it. The division's tie-break order is `divisions.tiebreakers`, the field a stage on "Use the
// division's order" reads (`loadTableRules`: own ?? division ?? sport).
import { useEffect, useId, useRef, useState, type Dispatch, type ReactNode, type SetStateAction } from "react";
import { useRouter } from "next/navigation";
import { apiV1, ApiV1Error } from "@/lib/client-v1";
import { UpgradeGate } from "@/components/upgrade-gate";
import type { ViewerPlan } from "@/lib/viewer-plan";
import { useLocaleOrDefault, useMsg, useMsgPlural } from "@/components/i18n/dict-provider";
import type { TableStageKind, TiebreakerKey } from "@seazn/engine/sport";
import type { Dict } from "@/lib/i18n-constants";
import { configIssueText, settingsSaveErrorText } from "@/lib/config-issue-copy";
import { onlinePlayShown } from "@/lib/online-chess";
import { packagePrice, type OnlineSize } from "@/lib/online-chess-package";
import type { OnlineReceiptRequest } from "@/lib/online-package-return";
import { capacityLoweredOf, onlineSizeChoice } from "@/lib/online-size-options";
import type { Currency } from "@/lib/currency";
import { onlineEntrantCapText } from "../online-entrant-cap-refusal";
import { ONLINE_MAX_ROUNDS, isOnlineSizeRaceCode, onlineSizeRaceText } from "@/lib/online-package-refusal";
import { OnlinePackageHost } from "../online-chess/package-host";
import { OnlinePriceLine } from "../online-chess/price-line";
import { OnlineSizeSelect } from "../online-chess/size-select";
import type { MessageKey } from "@/lib/messages";
import { CHESS_INDIVIDUAL_ONLY, isChessSport } from "@/lib/chess-individual-only";
import { CHESS_TYPE_FIELD_KEYS, chessTypeInStep, chessTypeOf, isChessType, valuesWithChessType, withTypedClock } from "@/lib/chess-type";
import { LICHESS_CLOCK_CONFIG_KEYS, ONLINE_OMITTED_FIELD_KEYS, selectedTimeControlKey, timeControlOptions, timeControlRuleValues } from "@/lib/online-time-control";
import { hasLinkGaps, linkGapSentence, type LinkGapsSummary } from "@/lib/online-link-gaps";
import { keptPinnedOf, refusedFieldsOf, type KeptPinnedStage, type RefusedField } from "@/lib/rule-errors";
import { hydrateRuleValues, rulesFor, visibleRuleFields } from "@/lib/match-rules";
import { moduleFor } from "@/lib/rule-scope";
import { rulesChipText, rulesLineText } from "@/lib/rules-line";
import { variantHint, variantOptionLabel } from "@/lib/variant-label-keys";
import { configUnderVariant, divisionFormatPatch, ruleValuesAfterVariantSwitch } from "@/components/v2/division-format-patch";
import { RULE_LOCK_PARTIAL_KEY, lockLineFor, lockSentence, mergeLocks, refusedLines, type RefusedLine } from "@/components/v2/division-settings-locks";
import { effectiveRuleCfg, ruleFormState } from "@/components/v2/match-rules-state";
import { divisionSummaryClauses, variantMeaningClauses } from "@/components/v2/stage-rules/stage-row-model";
import { LockLine } from "./lock-line";
import { MatchFormatEditor, divisionGridFields } from "./match-format-editor";
import { PointsEditor, divisionPointsDirty, divisionPointsKeys, divisionPointsOf, divisionPointsPatch, hydrateDivisionPoints } from "./points-editor";
import { TiebreaksEditor } from "./tiebreaks-editor";
import { DivisionFormatButton, formatChipText, type DivisionFormatProps } from "./division-format";

export type RulesPanel = "format" | "points" | "tiebreaks";

export interface DivisionRulesStripProps {
  divisionId: string;
  sportKey: string;
  /** The division's saved variant; null hides the variant select (no variant to choose between). */
  variantKey: string | null;
  divisionConfig: Record<string, unknown>;
  /** `divisions.tiebreakers`: the division's own order, or null while it follows the sport's. */
  divisionTiebreakers: readonly TiebreakerKey[] | null;
  /** The table kinds among the division's stages. Empty: no stage keeps a table, and Points / Tie-breaks are not offered. */
  tableKinds: readonly TableStageKind[];
  canEdit: boolean;
  /** The public dictionary's `format.*` slice, for the format's words. */
  ruleDict?: Dict;
  /** The public dictionary's `format.points.*` slice (`pointsLineDict`), for the points' words. */
  pointsDict?: Dict;
  /** `listVariantOptions` for the sport (the variant select). */
  variants: readonly { key: string; name: string; system?: boolean; config?: Record<string, unknown> }[];
  /** `divisionLockedFields`: the fields a started stage plays, locked before anyone types (W2c Task 20, S4). */
  lockedFields: readonly RefusedField[];
  /** Online chess is offered to this club (T20): an online division's Online Chess settings are drawn. */
  onlineChessOffered: boolean;
  lichessGaps?: LinkGapsSummary;
  /** Panels open on first render (tests, a deep link). */
  initialOpen?: readonly RulesPanel[];
  /** The new-division builder's Division rules step (Match Day C9, owner 2026-11-02: "the existing Division rules strip, as
   *  its own step; reuse the strip's component"). The strip then edits a DRAFT the builder owns and sends at Create: no
   *  PATCH, no Save, no locks, and the rules grid inherits the picked variant's preset. `divisionConfig` is the config
   *  the division would be created with, which the points and the summary read. */
  draft?: DivisionRulesDraft;
  /** FMT5: the division's format, changed from this card (saved divisions only; the builder has its own Format step). */
  format?: DivisionFormatProps;
  /** The plan the viewer's org holds, for the upgrade gate a plan refusal opens (an Online Chess size above the plan's own
   *  per-division limit is the plan's 402). Required, as `UpgradeGate`'s own prop is. */
  viewerPlan: ViewerPlan;
  /** Online Chess credits (spec 2026-11-23 §8.1): what the "Players, up to" select and its price line are drawn from, read by the
   *  page (`onlinePackageView`) for an online division. Absent where the club is not offered Online Chess: no select. */
  onlinePackage?: OnlinePackageStrip;
  /** #170: the card is folded into the fixtures bar's "Division rules" button. It stays mounted (the form it holds is the visit's),
   *  and draws only what is owed whether or not it is open: the Online Chess package line. */
  folded?: boolean;
  /** Folded, the package line's "Change size" still has to reach the format panel: asks the bar to open the card. */
  onExpand?: () => void;
  /** The id the bar's button points at (`aria-controls`). */
  id?: string;
}

/** What the strip knows about the division's Online Chess package, shared by the saved strip and the builder's draft. Every number
 *  here is the server's read (places held, the Swiss rounds counted, the plan's cap, the balance), never computed by the strip. */
export interface OnlinePackageFacts {
  /** The plan's `entrants.per_division.max` (null: no cap). */
  planCap: number | null;
  held: number;
  /** The Swiss rounds the division's stages declare (the drafted format's, in the builder). */
  rounds: number;
  /** Priced with the Fair-play camera (P9). */
  cameras: boolean;
  /** The catalogue's credits per 16 players (the plan row `online_chess.credits_per_16`), read by the server: what a package bought or changed
   *  today is priced at. A package already paid keeps the rate it was bought at (`stored.paid.creditsPer16`). */
  creditsPer16: number;
  /** What the org holds (the quote's balance; the builder page's projected one). */
  balance: number;
  /** Where credits are bought (opens in a new tab). */
  buyMoreHref: string;
}

/** The saved strip's package: the facts and the live package row. */
export interface OnlinePackageStrip extends OnlinePackageFacts {
  /** The live package row; null while the division has none. `paid`: the paid state at the row's own size, and the rate
   *  it was priced at. */
  stored: { size: OnlineSize; paid: { size: OnlineSize; camerasPaid: boolean; creditsPer16: number } | null; frozen: boolean } | null;
  /** The checkout return (`?oc=pay`): the receipt reopens for it, once per arrival; null on an ordinary visit. */
  receipt: OnlineReceiptRequest | null;
  /** Who pays and in which currency, for the credits chooser a short balance opens inside the receipt. Null: the chooser is a link to the
   *  credits page (a reader without the organisation's id). */
  buy: { orgId: string; currency: Currency; /** The sale on the Seazn credit packs (the server page's read, Task 3b): the chooser's tiles show it. Absent or null: no sale. */ discountPercent?: number | null } | null;
}

/** The builder's draft state, owned by the builder so it survives moving between its steps. */
export interface DivisionRulesDraft {
  variantKey: string;
  /** Called on a variant pick, in place of the saved strip's re-seed: the builder resets what the variant decides. */
  onVariantChange: (key: string) => void;
  ruleValues: Record<string, string>;
  setRuleValues: Dispatch<SetStateAction<Record<string, string>>>;
  /** Chess's type, picked with the sport on the builder's first step: read here, never set. */
  onlinePlay: "off" | "lichess";
  /** Null while untouched: the points the config keeps. */
  pointsValues: Record<string, string> | null;
  setPointsValues: (values: Record<string, string>) => void;
  order: TiebreakerKey[] | null;
  setOrder: (order: TiebreakerKey[] | null) => void;
  /** Match Day C9 fix round 1 (m6, mock A5): the builder's "Camera during online play" control, drawn first while the
   *  division is online. Saved divisions edit the camera in Settings (division-settings.tsx), not here. */
  cameraControl?: ReactNode;
  /** Online Chess credits: the builder's size choice. `size` is the organiser's pick (null untouched: the select follows the places
   *  and rounds); nothing is spent in the builder, the price line only tells what the package will cost at the first round. */
  onlinePackage?: OnlinePackageFacts & { size: OnlineSize | null; setSize: (size: OnlineSize | null) => void };
}

interface Feedback {
  panel: RulesPanel;
  notice: string | null;
  error: string | null;
  refused: RefusedField[];
  partial: boolean;
  keptPinned: KeptPinnedStage[];
  /** A plan refusal (402 PAYMENT_REQUIRED): the feature it names opens the upgrade gate, in place of a red sentence. */
  paywall: string | null;
  /** The registration capacity the save lowered to the Online Chess size (the save's `online.capacityLoweredTo`), or null. */
  capacityLowered: number | null;
}

export const TOGGLE_ON = "border-purple-200 bg-purple-50 text-purple-800";
export const TOGGLE_OFF = "border-slate-200 bg-white text-slate-700 hover:bg-slate-50";

export function DivisionRulesStrip({
  divisionId,
  sportKey,
  variantKey: savedVariantKey,
  divisionConfig,
  divisionTiebreakers,
  tableKinds,
  canEdit,
  ruleDict,
  pointsDict,
  variants,
  lockedFields,
  onlineChessOffered,
  lichessGaps,
  initialOpen = [],
  draft,
  format,
  viewerPlan,
  onlinePackage,
  folded = false,
  onExpand,
  id,
}: DivisionRulesStripProps) {
  const msg = useMsg();
  const plural = useMsgPlural();
  const locale = useLocaleOrDefault();
  const router = useRouter();
  const panelId = useId();
  const sportModule = moduleFor(sportKey);
  const [open, setOpen] = useState<ReadonlySet<RulesPanel>>(() => new Set(initialOpen));
  const mode = canEdit ? "edit" : "locked";

  // --- The match format's form (absorbed from Settings' Match rules block). ---
  const [savedFormVariantKey, setVariantKeyState] = useState<string>(savedVariantKey ?? "");
  const [savedFormRuleValues, setRuleValuesState] = useState<Record<string, string>>(() => hydrateRuleValues(sportKey, divisionConfig));
  const points = sportModule === null ? undefined : divisionPointsOf(sportModule, divisionConfig);
  const [savedFormPointsValues, setPointsValuesState] = useState<Record<string, string>>(() => hydrateDivisionPoints(sportKey, points));
  const [savedFormOrder, setOrderState] = useState<TiebreakerKey[] | null>(() => (divisionTiebreakers === null ? null : [...divisionTiebreakers]));
  // A saved change (or another tab's) arrives as new props after `router.refresh()`: the forms re-read them. Compared by
  // CONTENT, never by reference (every refresh hands back new objects; R3.5 review F6).
  // Online Chess credits: the organiser's pick on the saved strip (the stored size until they touch it) and the last pick on a PAID row's select,
  // which the package host turns into a receipt (`n` counts picks, so the same size picked twice opens twice).
  const [savedPicked, setSavedPicked] = useState<OnlineSize | null>(onlinePackage?.stored?.size ?? null);
  const [paidPick, setPaidPick] = useState<{ size: OnlineSize; n: number } | null>(null);
  // "Change size" on the amber line: open the format panel (where the select lives) and put focus in the select once it is drawn.
  const [focusSize, setFocusSize] = useState(0);
  useEffect(() => {
    if (focusSize === 0) return;
    const select = document.querySelector<HTMLElement>('[data-testid="online-size-select"]');
    select?.focus();
    if (typeof select?.scrollIntoView === "function") select.scrollIntoView({ block: "center" });
  }, [focusSize]);
  const signature = JSON.stringify([savedVariantKey, divisionConfig, divisionTiebreakers, onlinePackage?.stored ?? null]);
  const [synced, setSynced] = useState(signature);
  if (synced !== signature) {
    setSynced(signature);
    setSavedPicked(onlinePackage?.stored?.size ?? null);
    setVariantKeyState(savedVariantKey ?? "");
    setRuleValuesState(hydrateRuleValues(sportKey, divisionConfig));
    setPointsValuesState(hydrateDivisionPoints(sportKey, points));
    setOrderState(divisionTiebreakers === null ? null : [...divisionTiebreakers]);
  }
  // A draft's values are the builder's (the re-sync above only ever touches the saved strip's own form).
  const variantKey = draft ? draft.variantKey : savedFormVariantKey;
  const setVariantKey = draft ? draft.onVariantChange : setVariantKeyState;
  const ruleValues = draft ? draft.ruleValues : savedFormRuleValues;
  const setRuleValues = draft ? draft.setRuleValues : setRuleValuesState;
  // Online or over the board: the builder's pick, and on a saved division what it was created as (never a value of this form).
  const playsOnline = (draft ? draft.onlinePlay : divisionConfig.onlinePlay) === "lichess";
  const pointsValues = draft ? (draft.pointsValues ?? hydrateDivisionPoints(sportKey, points)) : savedFormPointsValues;
  const setPointsValues = draft ? draft.setPointsValues : setPointsValuesState;
  const order = draft ? draft.order : savedFormOrder;
  const setOrder = draft ? draft.setOrder : setOrderState;

  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  // What a save says is said where the organiser is looking: the panel's Save can sit at the bottom edge of the screen
  // (the strip heads a long Fixtures tab), so the answer under it is brought into view, no further than it takes.
  const feedbackRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (feedback !== null) feedbackRef.current?.scrollIntoView({ block: "nearest" });
  }, [feedback]);
  // Fields a save refused that the page did not know were locked (a stage started after it loaded); dropped when the page's
  // own list changes, since the refresh after that save carries them.
  const [learnedLocks, setLearnedLocks] = useState<RefusedField[]>([]);
  const lockedSignature = JSON.stringify(lockedFields);
  const [syncedLocked, setSyncedLocked] = useState(lockedSignature);
  if (lockedSignature !== syncedLocked) {
    setSyncedLocked(lockedSignature);
    setLearnedLocks([]);
  }
  const locks = mergeLocks(lockedFields, learnedLocks);

  if (sportModule === null) return null;

  const presetOf = (key: string | null) => (key === null ? undefined : variants.find((v) => v.key === key)?.config);
  // A draft has nothing stored: its grid inherits the picked variant's preset, as the create lays the overrides over it.
  const inheritedCfg = draft
    ? (presetOf(variantKey) ?? {})
    : configUnderVariant(divisionConfig, presetOf(savedVariantKey), presetOf(variantKey), variantKey === (savedVariantKey ?? ""));
  const ruleState = ruleFormState({ sportKey, variantKey, values: ruleValues, base: inheritedCfg });
  const lichessClock = isChessSport(sportKey) && playsOnline;
  const timeControl = lichessClock ? selectedTimeControlKey(ruleValues, divisionConfig) : "";
  // Chess has one control for its type (owner-approved design, 2026-12-22): online the time control, over the board the variant select, as
  // "Type of chess". Each writes the variant AND the clock family, so a started stage that plays either one locks it.
  const variantOffered = savedVariantKey !== null && variants.length > 0;
  const chessType = isChessSport(sportKey) && !lichessClock && variantOffered;
  // The clock family the select writes. Empty for an organisation's preset that declares none: its Clock family box stays in the grid.
  const typeFields = chessType && chessTypeOf(variantKey, presetOf(variantKey)) !== undefined ? CHESS_TYPE_FIELD_KEYS : [];
  const variantLock = lockLineFor("variant_key", locks, typeFields);
  const pointsLock = lockLineFor("points", locks);
  const clockLock = lockLineFor("clock", locks, ["variant", "variant_key"]);
  const hint = savedVariantKey === null ? undefined : variantHint(sportKey, variantKey, locale);
  // Match Day E1 item 4: what the PICKED variant plays, in the public line's own words, under the select (the dated BWF note below
  // it is a separate, older line). P2 #339: worded from what the division PLAYS under it - its own cfg under the picked variant with
  // the grid's edits laid over it, the merge Save sends - so a "Best of 1" pick re-words it; the preset alone kept saying "Best of 3".
  // No preset known for the picked variant: no line, as before.
  // One of chess's three types says no more than its own word there, so only an organisation's preset gets the line.
  const meaning =
    ruleDict === undefined || presetOf(variantKey) === undefined || (chessType && isChessType(variantKey))
      ? []
      : variantMeaningClauses(sportKey, sportModule, effectiveRuleCfg(sportKey, ruleValues, inheritedCfg));
  const meaningText = meaning.length === 0 || ruleDict === undefined ? undefined : rulesLineText(ruleDict, meaning);
  // The Match format section says its lock ONCE (fix round 1, I1; spec §12 items 4 and 13): every control it draws, each with
  // its lock (undefined: open), in the order they are drawn - the Online Chess size (never locked by a started stage; closed once a
  // round has opened), the variant, the Lichess clock, then the rule grid's own fields (`divisionGridFields`, the grid's own list). The
  // first lock names the stage for the whole section; when EVERY control is locked the section is read-only - its chips, no Save.
  const variantShown = variantOffered && !lichessClock;
  // An online chess division, where the club is offered Online Chess: the one answer for everything online this strip draws.
  const online = onlinePlayShown(sportKey, onlineChessOffered) && playsOnline;
  // --- Online Chess credits (spec 2026-11-23 §8.1, §8.2). ---
  // The facts come from the page (saved) or the builder (draft); the size shown is the locked package's own, else the pick while it
  // still fits the places, plan and rounds, else the default for them - so what the select shows is what a Save would write.
  const pkg: OnlinePackageFacts | undefined = draft ? draft.onlinePackage : onlinePackage;
  const stored = draft ? null : (onlinePackage?.stored ?? null);
  const sizeShown = online && pkg !== undefined;
  // Online the clock picker stands in for the clock's fields, and the rung list is not a rule there (`ONLINE_OMITTED_FIELD_KEYS`).
  const omitted = lichessClock ? ONLINE_OMITTED_FIELD_KEYS : typeFields.length > 0 ? typeFields : undefined;
  const formatControls: (RefusedField | undefined)[] = [
    ...(sizeShown && stored?.frozen !== true ? [undefined] : []),
    ...(variantShown ? [variantLock] : []),
    ...(lichessClock ? [clockLock] : []),
    ...divisionGridFields(sportKey, ruleValues, inheritedCfg, omitted, ruleState).map((f) => lockLineFor(f.key, locks, f.edits)),
  ];
  const formatLock = formatControls.find((l): l is RefusedField => l !== undefined);
  const formatAllLocked = formatLock !== undefined && formatControls.every((l) => l !== undefined);
  const offersTable = tableKinds.length > 0;
  const pointsKeys = divisionPointsKeys(sportKey, points);

  const lockedSize = stored !== null && (stored.paid !== null || stored.frozen) ? stored.size : null;
  const picked = draft ? (draft.onlinePackage?.size ?? null) : savedPicked;
  const pickSize = draft ? draft.onlinePackage?.setSize : setSavedPicked;
  const sizeChoice =
    pkg === undefined
      ? null
      : onlineSizeChoice({ planCap: pkg.planCap, held: pkg.held, rounds: pkg.rounds, cameras: pkg.cameras, paid: stored?.paid ?? null, picked, locked: lockedSize });
  const roundsAboveMaxText = () => msg("onlineChess.roundsAboveMax", { max: ONLINE_MAX_ROUNDS });

  const toggle = (panel: RulesPanel) =>
    setOpen((prev) => {
      const next = new Set(prev);
      if (next.has(panel)) next.delete(panel);
      else next.add(panel);
      return next;
    });

  const pickVariantKey = (next: string) => {
    if (draft) {
      draft.onVariantChange(next);
      return;
    }
    const switched = ruleValuesAfterVariantSwitch({
      sportKey,
      ruleValues,
      divisionConfig,
      savedPreset: presetOf(savedVariantKey),
      fromPreset: presetOf(variantKey),
      toPreset: presetOf(next),
      savedKey: savedVariantKey ?? "",
      fromKey: variantKey,
      toKey: next,
    });
    setRuleValues(chessType ? withTypedClock(ruleValues, valuesWithChessType(switched, chessTypeOf(next, presetOf(next))), presetOf(variantKey)) : switched);
    setVariantKey(next);
  };

  // A refusal keeps what is STORED, so the control it locks shows that again, not what was typed.
  const restoreRefused = (refused: readonly RefusedField[]) => {
    if (lockLineFor("variant_key", refused, typeFields) !== undefined) setVariantKey(savedVariantKey ?? "");
    if (lockLineFor("points", refused) !== undefined) setPointsValues(hydrateDivisionPoints(sportKey, points));
    const stored = hydrateRuleValues(sportKey, divisionConfig);
    const covered = rulesFor(sportKey).filter((f) => lockLineFor(f.key, refused, f.edits) !== undefined);
    setRuleValues((prev) => {
      const next = { ...prev };
      for (const f of covered) {
        if (Object.hasOwn(stored, f.key)) next[f.key] = stored[f.key]!;
        else delete next[f.key];
      }
      return next;
    });
  };

  /** One save: the PATCH, then what it kept and what it did not reach, said beside the panel's own Save. */
  async function save(panel: RulesPanel, body: () => Record<string, unknown>) {
    // A draft renders no Save: the builder sends it at Create. Reaching here would PATCH a division that does not exist.
    if (draft) throw new Error("the builder's draft rules strip never saves");
    setBusy(true);
    setFeedback(null);
    try {
      const saved = await apiV1<unknown>(`/api/v1/divisions/${divisionId}`, { method: "PATCH", json: body() });
      const refused = refusedFieldsOf(saved) ?? [];
      if (refused.length > 0) {
        setLearnedLocks((prev) => mergeLocks(prev, refused));
        restoreRefused(refused);
      }
      setFeedback({
        panel,
        notice: refused.length > 0 ? null : msg("divset.notice.rulesSaved"),
        error: null,
        refused,
        partial: refused.length > 0,
        keptPinned: keptPinnedOf(saved),
        paywall: null,
        capacityLowered: capacityLoweredOf(saved),
      });
      router.refresh();
    } catch (err) {
      const refused = err instanceof ApiV1Error ? (refusedFieldsOf(err.extra) ?? []) : [];
      if (refused.length > 0) {
        setLearnedLocks((prev) => mergeLocks(prev, refused));
        restoreRefused(refused);
      }
      // The plan's own refusal (an Online Chess size above a plan limit that changed since this page loaded) opens the upgrade
      // gate, as the entrants panel's add does - the server's sentence is English and names a feature key.
      const feature = err instanceof ApiV1Error && err.code === "PAYMENT_REQUIRED" ? err.extra.feature_key : undefined;
      if (typeof feature === "string" && feature !== "") {
        setFeedback({ panel, notice: null, error: null, refused, partial: false, keptPinned: [], paywall: feature, capacityLowered: null });
        return;
      }
      // A size write that raced a payment or a round opening (409): the screen's size is stale, so it re-reads what is stored.
      if (err instanceof ApiV1Error && isOnlineSizeRaceCode(err.code)) router.refresh();
      setFeedback({ panel, notice: null, error: saveErrorText(err), refused, partial: false, keptPinned: [], paywall: null, capacityLowered: null });
    } finally {
      setBusy(false);
    }
  }

  function saveErrorText(err: unknown): string {
    if (err instanceof ApiV1Error && err.code === "INVALID_TIME_CONTROL") {
      const controls = Array.isArray(err.extra.controls) ? err.extra.controls.map(String).join(", ") : "";
      return msg("divset.err.timeControlUnsupported", { controls });
    }
    // The size write's two races (paid for since this page loaded, or a round opened): their own sentences, off the code.
    const raced = err instanceof ApiV1Error ? onlineSizeRaceText(err, (key, vars) => msg(key as MessageKey, vars)) : null;
    if (raced !== null) return raced;
    // A size below the places held: somebody entered since this page loaded.
    const full = err instanceof ApiV1Error ? onlineEntrantCapText(err, (key, vars) => msg(key as MessageKey, vars)) : null;
    if (full !== null) return full;
    // A chess division stored with a legacy entrants override that names teams: the format save re-sends the config, and the
    // server refuses it (owner ruling 2026-10-26). Server English otherwise: localise the code.
    if (err instanceof ApiV1Error && err.code === CHESS_INDIVIDUAL_ONLY) return msg("divset.err.chessIndividualOnly");
    if (err instanceof Error && err.name === "FormProblem") return err.message;
    // A refused rules save names its problem (CONFIG_INVALID `issues`) in the reader's language (W2c P-5), and the package doors' four
    // (a format Online Chess does not run, rounds the size does not include, a camera not paid for) off their codes.
    return settingsSaveErrorText(err, msg, msg("divset.failed"));
  }

  const saveFormat = () =>
    void save("format", () => {
      // A format the write door would refuse is stopped here, beside the field it is about.
      const problem = ruleState.problems[0];
      if (problem !== undefined) {
        const e = new Error(configIssueText({ path: [], message: problem.sentence }, msg));
        e.name = "FormProblem";
        throw e;
      }
      // Chess: the type and the clock family leave as one word, also on a division stored with the two apart. A locked type is sent as
      // stored: the save would only be refused for it. Online the variant follows the clock and nothing else does (`variantKey` below is
      // still the stored one, so no other rule is handed back to a preset).
      const typeLocked = (lichessClock ? clockLock : variantLock) !== undefined;
      const inStep =
        (lichessClock || chessType) && !typeLocked
          ? chessTypeInStep({ online: lichessClock, variantKey, ruleValues, savedConfig: divisionConfig, presetOf })
          : { variantKey, ruleValues };
      const config = divisionFormatPatch({
        sportKey,
        divisionConfig,
        savedVariantKey: savedVariantKey ?? "",
        variantKey,
        savedVariantPreset: presetOf(savedVariantKey),
        variantPreset: presetOf(variantKey),
        ruleValues: inStep.ruleValues,
        // The points are the Points panel's: this Save leaves them as stored.
        pointsFieldKeys: [],
        pointsValues: {},
        savedPoints: undefined,
        advanced: null,
      });
      // Online Chess credits: the size the select shows rides the save only when it is not already the stored one. A paid package
      // changes only through its payment and a frozen one never: the select shows THEIR size (`onlineSizeChoice`: a locked package
      // is its own size, whatever the plan or places say now), so it equals the stored one and nothing is sent for them.
      let size: { online_size?: OnlineSize } = {};
      if (sizeShown) {
        if (sizeChoice === null) {
          // No size holds the rounds: the server would refuse every one, so the sentence is said here, beside the select.
          const e = new Error(roundsAboveMaxText());
          e.name = "FormProblem";
          throw e;
        }
        if (sizeChoice !== stored?.size) size = { online_size: sizeChoice };
      }
      return savedVariantKey === null ? { config, ...size } : { variant_key: inStep.variantKey, config, ...size };
    });

  const savePoints = () => void save("points", () => ({ config: { ...divisionConfig, points: divisionPointsPatch(sportKey, points, pointsValues) } }));
  const saveOrder = (next: TiebreakerKey[] | null) => void save("tiebreaks", () => ({ tiebreakers: next }));

  // --- Feedback, said once, under the Save that caused it. ---
  const keptLines = (refused: readonly RefusedField[]): RefusedLine[] =>
    refusedLines(
      visibleRuleFields(sportKey, ruleValues, inheritedCfg),
      refused,
      msg,
      pointsKeys.length > 0,
      lichessClock
        ? { labelKey: "divset.timeControl.label", keys: ["variant_key", ...LICHESS_CLOCK_CONFIG_KEYS] }
        : chessType
          ? { labelKey: "divset.chessType.label", keys: ["variant_key", ...typeFields] }
          : undefined,
    );
  const refusedItems = (lines: readonly RefusedLine[]) => (
    <ul className="mt-1 space-y-0.5">
      {lines.map((l) => (
        <li key={l.id} data-testid={`division-refused-${l.id}`}>
          <span className="font-medium">{l.label}</span>
          {": "}
          {lockSentence(l.lock, msg)}
        </li>
      ))}
    </ul>
  );
  const feedbackFor = (panel: RulesPanel): ReactNode => {
    if (feedback === null || feedback.panel !== panel) return null;
    const lines = keptLines(feedback.refused);
    return (
      <div ref={feedbackRef} className="space-y-2" data-testid="division-rules-feedback">
        {feedback.notice !== null && (
          <p role="status" className="rounded-md bg-emerald-50 px-3 py-2 text-xs text-emerald-700" data-testid="division-rules-saved">
            {feedback.notice}
          </p>
        )}
        {feedback.capacityLowered !== null && (
          <p role="status" className="rounded-md bg-slate-50 px-3 py-2 text-xs text-slate-700" data-testid="division-capacity-lowered">
            {msg("onlineChess.capacityLowered", { size: feedback.capacityLowered })}
          </p>
        )}
        {feedback.keptPinned.length > 0 && (
          <ul role="status" className="space-y-0.5 rounded-md bg-slate-50 px-3 py-2 text-xs text-slate-700" data-testid="division-kept-pinned">
            {feedback.keptPinned.map((k) => (
              <li key={k.stageId} data-testid={`division-kept-pinned-${k.stageId}`}>
                {msg("divset.keptPinned", { stage: k.name })}
              </li>
            ))}
          </ul>
        )}
        {feedback.partial && lines.length > 0 && (
          <div role="status" className="rounded-md bg-amber-50 px-3 py-2 text-xs text-amber-800" data-testid="division-partial-save">
            <p className="font-medium">{msg(RULE_LOCK_PARTIAL_KEY, { n: lines.length })}</p>
            {refusedItems(lines)}
          </div>
        )}
        {feedback.paywall !== null && <UpgradeGate feature={feedback.paywall} viewerPlan={viewerPlan} />}
        {feedback.error !== null && (
          <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-xs text-red-600" data-testid="division-settings-error">
            {feedback.error}
          </p>
        )}
        {feedback.error !== null && lines.length > 0 && (
          <div role="status" className="rounded-md bg-red-50 px-3 py-2 text-xs text-red-600" data-testid="division-refused-list">
            {refusedItems(lines)}
          </div>
        )}
      </div>
    );
  };

  // The card's summary line leaves out "an abandoned match is replayed": hidden until a one-step replay exists (owner
  // 2026-11-04) - an abandoned match keeps its partial score and `core.start` is refused after it. Only this line drops it
  // (award, share and the 4th-quarter rule stay); `describeAbandon` and every other surface still say it.
  const summary =
    ruleDict === undefined
      ? []
      : divisionSummaryClauses(sportKey, sportModule, divisionConfig)
          .filter((c) => c.key !== "format.rules.abandon.replay")
          .map((c) => rulesChipText(ruleDict, c));
  const panels: { id: RulesPanel; label: string }[] = [
    { id: "format", label: msg("rulesStrip.format") },
    ...(offersTable
      ? [
          { id: "points" as const, label: msg("stagePoints.title") },
          { id: "tiebreaks" as const, label: msg("stageTiebreaks.title") },
        ]
      : []),
  ];

  const variantControl = variantShown && (
    <div>
      {/* Match Day E1 item 4: every field in these panels is label-above, content-sized. The label is the `.label` span (the grid's own
          fields wear it), the select a block that is full width below md and 20rem from md - so the label can never sit beside it. */}
      <label className="block">
        <span className="label">{msg(chessType ? "divset.chessType.label" : "divset.variant")}</span>
        <select
          disabled={busy || variantLock !== undefined}
          value={variantKey}
          onChange={(e) => pickVariantKey(e.target.value)}
          aria-describedby={
            [chessType ? `${panelId}-chess-type-help` : undefined, meaningText === undefined ? undefined : `${panelId}-variant-meaning`, hint === undefined ? undefined : `${panelId}-variant-hint`]
              .filter((id) => id !== undefined)
              .join(" ") || undefined
          }
          data-testid="division-settings-variant"
          className="select block min-h-11 w-full md:max-w-xs"
        >
          {variants.map((v) => (
            <option key={v.key} value={v.key}>
              {variantOptionLabel(sportKey, v, msg)}
              {/* The builder's picker marks an organisation's own preset (as it did before Match Day C9); Settings
                  names it as the organiser did. */}
              {draft && !v.system ? msg("wizard.orgPreset") : ""}
            </option>
          ))}
        </select>
      </label>
      {chessType && (
        <p id={`${panelId}-chess-type-help`} className="mt-1 text-[11px] text-slate-600">
          {msg("divset.chessType.help")}
        </p>
      )}
      {meaningText !== undefined && (
        <p id={`${panelId}-variant-meaning`} data-testid="division-variant-meaning" className="mt-1 min-w-0 text-xs text-slate-700">
          {meaningText}
        </p>
      )}
      {hint !== undefined && (
        <p id={`${panelId}-variant-hint`} role="note" data-testid="division-variant-hint" className="mt-2 min-w-0 rounded-md bg-slate-50 px-3 py-2 text-xs leading-snug text-slate-700">
          {/* A locked variant cannot be picked (the select above is off), so the note drops its "choose" sentence. */}
          {msg(variantLock === undefined ? hint.key : hint.lockedKey, hint.vars)}
        </p>
      )}
    </div>
  );
  /** Who in the field cannot be paired online yet. It WARNS, it never blocks: every control and Save stay live. A draft holds nobody. */
  const linkGaps = online && !draft && lichessGaps !== undefined && hasLinkGaps(lichessGaps) && (
    <div
      role="status"
      data-testid="division-online-link-gaps"
      className="grid min-w-0 gap-2 break-words rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800"
    >
      {lichessGaps.unlinked.count > 0 && (
        <p data-testid="division-online-unlinked" className="min-w-0 [overflow-wrap:anywhere]">
          {linkGapSentence("unlinked", lichessGaps.unlinked, locale, plural)}
        </p>
      )}
      {lichessGaps.reconnect.count > 0 && (
        <p data-testid="division-online-reconnect" className="min-w-0 [overflow-wrap:anywhere]">
          {linkGapSentence("reconnect", lichessGaps.reconnect, locale, plural)}
        </p>
      )}
      {lichessGaps.empty.count > 0 && (
        <p data-testid="division-online-empty" className="min-w-0 [overflow-wrap:anywhere]">
          {linkGapSentence("empty", lichessGaps.empty, locale, plural)}
        </p>
      )}
    </div>
  );
  /** What an ONLINE chess division sets here, before the variant. Whether it plays online is not one of them: the builder asks that with
   *  the sport and it is fixed at creation (owner 2026-12-21), so an over-the-board division draws nothing of this. Spec §8.1 order: the
   *  Camera, Players up to, the price line. The Camera is the builder's (a saved division's lives in its Settings), and it sits before the
   *  size because it changes the price the size is read at. */
  const onlineControl = online && (
    <div className="grid min-w-0 gap-3">
      {linkGaps}
      {draft?.cameraControl}
      {sizeShown && (
        <div className="grid min-w-0 gap-2" data-testid="division-online-package">
          <OnlineSizeSelect
            value={sizeChoice}
            planCap={pkg.planCap}
            viewerPlan={viewerPlan}
            held={pkg.held}
            rounds={pkg.rounds}
            cameras={pkg.cameras}
            creditsPer16={pkg.creditsPer16}
            paid={stored?.paid ?? null}
            onChange={(size) => pickSize?.(size)}
            onPaidPick={(size) => setPaidPick((prev) => ({ size, n: (prev?.n ?? 0) + 1 }))}
            frozen={stored?.frozen === true}
            disabled={busy}
          />
          {sizeChoice === null && pkg.rounds > ONLINE_MAX_ROUNDS && (
            <p role="note" data-testid="division-online-rounds-above-max" className="min-w-0 text-[11px] text-amber-800 [overflow-wrap:anywhere]">
              {roundsAboveMaxText()}
            </p>
          )}
          {/* The money line is for a package still to be bought; a paid one has its receipt. Nothing here spends. */}
          {sizeChoice !== null && stored?.paid == null && (
            <OnlinePriceLine quote={{ price: packagePrice(sizeChoice, pkg.cameras, pkg.creditsPer16), balance: pkg.balance }} buyMoreHref={pkg.buyMoreHref} />
          )}
        </div>
      )}
    </div>
  );

  const packageLine = onlinePackage !== undefined && draft === undefined && onlinePackage.stored !== null && online;

  return (
    <section
      id={id}
      className="card min-w-0 p-0"
      aria-labelledby={folded ? undefined : `${panelId}-title`}
      aria-label={folded ? msg("rulesStrip.title") : undefined}
      data-testid={folded ? undefined : "division-rules-strip"}
      hidden={folded && !packageLine}
    >
      {!folded && (
        <div className="flex min-w-0 flex-col gap-3 px-4 py-3 md:flex-row md:items-start md:justify-between">
          <div className="min-w-0">
            <h2 id={`${panelId}-title`} className="text-sm font-semibold text-slate-900">
              {msg("rulesStrip.title")}
            </h2>
            <p className="mt-0.5 text-xs text-slate-600">{msg("rulesStrip.lead")}</p>
            {format !== undefined && draft === undefined && (
              <p className="mt-1.5">
                <span className="inline-block max-w-full rounded-full bg-purple-50 px-2.5 py-0.5 text-xs font-medium text-purple-800 [overflow-wrap:anywhere]" data-testid="division-rules-format-chip">
                  {formatChipText(format.stages, msg)}
                  {/* A fact, not a control (canvas SettingsPhone, moved here from Settings › Format's summary with the format):
                      a chess division that plays online says so whatever the club's flag, so a flag turned off does not hide it. */}
                  {lichessClock && ` · ${msg("divset.onlinePlay.summaryOn")}`}
                </span>
              </p>
            )}
            {summary.length > 0 && (
              <p className="mt-1 min-w-0 break-words text-xs text-slate-800" data-testid="division-rules-summary">
                {summary.join(" · ")}
              </p>
            )}
          </div>
          <div className="flex min-w-0 flex-wrap gap-2" role="group" aria-label={msg("rulesStrip.title")}>
            {format !== undefined && draft === undefined && <DivisionFormatButton {...format} />}
            {panels.map((p) => {
              const on = open.has(p.id);
              return (
                <button
                  key={p.id}
                  type="button"
                  aria-expanded={on}
                  aria-controls={`${panelId}-${p.id}`}
                  data-testid={`division-rules-toggle-${p.id}`}
                  onClick={() => toggle(p.id)}
                  className={`inline-flex min-h-11 items-center rounded-lg border px-3 text-xs font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-purple-600 ${on ? TOGGLE_ON : TOGGLE_OFF}`}
                >
                  {p.label}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* The package's own line: the amber "not paid" line or the paid chip, and the receipt each opens (spec 8.3-8.7). A draft pays nothing. */}
      {packageLine && onlinePackage !== undefined && onlinePackage.stored !== null && (
        <div className={folded ? "px-4 py-3" : "border-t border-slate-100 px-4 py-3"} data-testid="division-online-package-line">
          <OnlinePackageHost
            divisionId={divisionId}
            stored={onlinePackage.stored}
            planCap={onlinePackage.planCap}
            held={onlinePackage.held}
            rounds={onlinePackage.rounds}
            cameras={onlinePackage.cameras}
            creditsPer16={onlinePackage.creditsPer16}
            viewerPlan={viewerPlan}
            canEdit={canEdit}
            request={onlinePackage.receipt}
            pick={paidPick}
            onChangeSize={() => {
              onExpand?.();
              setOpen((prev) => new Set(prev).add("format"));
              setFocusSize((n) => n + 1);
            }}
            buy={onlinePackage.buy}
            buyMoreHref={onlinePackage.buyMoreHref}
          />
        </div>
      )}

      {!folded && open.has("format") && (
        <div id={`${panelId}-format`} role="region" aria-label={msg("rulesStrip.format")} className="space-y-3 border-t border-slate-100 px-4 py-3" data-testid="division-rules-panel-format">
          <h3 className="text-xs font-semibold text-slate-800">{msg("rulesStrip.format")}</h3>
          {mode === "locked" ? (
            <MatchFormatEditor scope="division" mode="locked" sportKey={sportKey} module={sportModule} values={ruleValues} onChange={setRuleValues} inherited={divisionConfig} ruleDict={ruleDict} />
          ) : formatAllLocked ? (
            // Every control is locked: the section reads, it does not offer a form it would refuse whole.
            <>
              <LockLine testId="division-locked-format" text={lockSentence(formatLock, msg)} />
              {onlineControl}
              <MatchFormatEditor scope="division" mode="locked" sportKey={sportKey} module={sportModule} values={ruleValues} onChange={setRuleValues} inherited={divisionConfig} ruleDict={ruleDict} />
              {feedbackFor("format")}
            </>
          ) : (
            <>
              {formatLock !== undefined && <LockLine testId="division-locked-format" text={lockSentence(formatLock, msg)} />}
              {onlineControl}
              {variantControl}
              {lichessClock && (
                <div>
                  <label className="block">
                    <span className="label">{msg("divset.timeControl.label")}</span>
                    <select
                      disabled={busy || clockLock !== undefined}
                      value={timeControl}
                      onChange={(e) => {
                        const picked = timeControlRuleValues(e.target.value);
                        if (picked) setRuleValues({ ...ruleValues, ...picked });
                      }}
                      className="select block min-h-11 w-full md:max-w-xs"
                      data-testid="division-time-control"
                    >
                      {timeControl === "" && <option value="">{msg("divset.timeControl.choose")}</option>}
                      {timeControlOptions(msg).map((o) => (
                        <option key={o.key} value={o.key}>
                          {o.label}
                        </option>
                      ))}
                    </select>
                  </label>
                  <p className="mt-1 text-[11px] text-slate-600">{msg("divset.timeControl.help")}</p>
                  {timeControl === "" && <p className="mt-1 text-[11px] text-amber-700">{msg("divset.timeControl.unsupported")}</p>}
                </div>
              )}

              <MatchFormatEditor
                scope="division"
                mode="edit"
                sportKey={sportKey}
                module={sportModule}
                values={ruleValues}
                onChange={setRuleValues}
                inherited={inheritedCfg}
                ruleDict={ruleDict}
                lockedFields={locks}
                omit={omitted}
                state={ruleState}
                disabled={busy}
              />
              {!draft && (
                <div className="flex flex-wrap items-center gap-3">
                  <button type="button" disabled={busy} onClick={saveFormat} className="btn btn-primary min-h-11 px-3 text-xs" data-testid="division-rules-format-save">
                    {busy ? msg("schedule.working") : msg("rulesStrip.format.save")}
                  </button>
                </div>
              )}
              {feedbackFor("format")}
            </>
          )}
        </div>
      )}

      {!folded && offersTable && open.has("points") && (
        <div id={`${panelId}-points`} role="region" aria-label={msg("stagePoints.title")} className="space-y-3 border-t border-slate-100 px-4 py-3" data-testid="division-rules-panel-points">
          <h3 className="text-xs font-semibold text-slate-800">{msg("stagePoints.title")}</h3>
          <PointsEditor
            scope="division"
            mode={mode === "edit" && pointsLock === undefined ? "edit" : "locked"}
            module={sportModule}
            divisionConfig={divisionConfig}
            value={pointsValues}
            onChange={setPointsValues}
            kinds={tableKinds}
            onSave={draft ? undefined : savePoints}
            dirty={draft ? undefined : divisionPointsDirty(sportKey, points, pointsValues)}
            saving={busy}
            lockText={pointsLock === undefined ? null : lockSentence(pointsLock, msg)}
            pointsDict={pointsDict}
          />
          {feedbackFor("points")}
        </div>
      )}

      {!folded && offersTable && open.has("tiebreaks") && (
        <div id={`${panelId}-tiebreaks`} role="region" aria-label={msg("stageTiebreaks.title")} className="space-y-3 border-t border-slate-100 px-4 py-3" data-testid="division-rules-panel-tiebreaks">
          <h3 className="text-xs font-semibold text-slate-800">{msg("stageTiebreaks.title")}</h3>
          <TiebreaksEditor
            scope="division"
            mode={mode}
            module={sportModule}
            value={order}
            stored={draft ? undefined : divisionTiebreakers}
            onChange={setOrder}
            divisionConfig={divisionConfig}
            kinds={tableKinds}
            onSave={draft ? undefined : saveOrder}
            saving={busy}
          />
          {feedbackFor("tiebreaks")}
        </div>
      )}
    </section>
  );
}
