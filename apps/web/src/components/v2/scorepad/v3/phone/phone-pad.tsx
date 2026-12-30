"use client";

// The phone pad: the skin's board, the last-tap line, the keys, and one sheet at a time over them. The host (pad-host.tsx) owns
// every value and every handler here; this file only decides where they go. What a key does is its tile's business (`placeKeys`),
// and nothing here asks which sport it is.
import { Fragment, useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { Check } from "lucide-react";
import { padLabel, type MsgFn } from "@/lib/scoring-vocab";
import type { PadActionView } from "../../view-model";
import { ContextStrip, isStatic, type PoolView, type TFn } from "../context-strip";
import { usePhonePadShown, type PadEvents } from "../pad-events";
import type { OpenSheetRef } from "../pad-host";
import { tilesForPhase } from "../tile-grid";
import { MORE_SHEET_KEY, type ContextSlot, type ContextStripSpec, type PadPhase, type TileSpec } from "../types";
import { AnswerRow } from "./answer-row";
import { ChoicesBoard } from "./choices-board";
import { CLOCK_BOARD_EDGE, ClockBoard } from "./clock-board";
import { ClockSheet } from "./clock-sheet";
import { DESIGN_HEIGHT, fitBoard, keyVariables, missingKeys, useUsableHeight, type BoardFit } from "./fit-board";
import { fitClockBoard, fitKicksBoard, type ClockBoardFit, type KicksBoardFit } from "./fit-clock-board";
import { FOLLOW_UP_NOTE, FollowUpSheet } from "./follow-up-sheet";
import { HalvesBoard } from "./halves-board";
import { InningsBoard } from "./innings-board";
import { KicksBoard, type KickRest } from "./kicks-board";
import { NOTICE_ON_LINE, PhoneNotice } from "./phone-notice";
import { PhoneSheet } from "./phone-sheet";
import { ACTIVITY_KEY, BACK_KEY, DETAILS_KEY, PhoneShell } from "./phone-shell";
import { boardKeys, coveredBy, placeKeys, type PlacedKey } from "./place-keys";
import { PlayersSheet } from "./players-sheet";
import { QuestionSheet } from "./question-sheet";
import { SquaresBoard } from "./squares-board";
import { FreshPanel, TapGuard, useFreshGuard } from "./tap-guard";
import type { PhoneAnswer, PhoneBoardKey, PhoneBoardSpec, PhoneClockControls, PhoneFollowUp, PhoneKeyLook, PhoneQuestion, PhoneRow } from "./types";
import { useKeyRest } from "./use-key-rest";

/** A sheet the host has already built, with the name it is announced by. */
export interface PhoneSheetContent {
  title: string;
  /** Whose it is, where two keys of the same name open one each. */
  of?: string;
  body: ReactNode;
}

export interface PhonePadProps {
  onBack: () => void;
  details?: ReactNode;
  activityTop?: ReactNode;
  /** `null`: the skin has no board right now. The frame stays, with no board and no keys. */
  spec: PhoneBoardSpec | null;
  tiles: readonly TileSpec[];
  phase: PadPhase;
  t: TFn;
  /** `short` is drawn and `label`, the whole of it, is read out. `saved` draws a tick, every other state a dot. */
  sync: { label: string; short: string; attention: boolean; saved: boolean };
  /** The last thing recorded, in the activity's own words. */
  last: string | null;
  /** On the last-tap line, or at the top of the sheet while one covers that line. */
  refusal: { text: string; onDismiss: () => void } | null;
  /** `null`: nothing here is this scorer's to take back, or a take-back is on its way. */
  onUndo: (() => void) | null;
  onAction: (action: TileSpec["action"]) => void;
  onOpenSheet: (sheetKey: string) => void;
  onSelect: (slotId: string, personId: string) => void;
  /** Today's context strip: who the next entry names, who else may be picked, and the squads its open pools draw on. */
  context: { spec: ContextStripSpec; pool: PoolView } | null;
  personNames: Readonly<Record<string, string>>;
  /** Above the board, when there is one: corrected match rules, the match clock where the board draws none. */
  above: ReactNode | null;
  /** The match clock, for a board that draws it. Null: this pad has none now. */
  clock: PhoneClockControls | null;
  /** The two questions that must be answered. `answerable: false`: this scorer may neither record the ending nor void it, so the
   *  prompt has no button of its own. */
  ending: (PhoneSheetContent & { answerable: boolean }) | null;
  choice: PhoneSheetContent | null;
  openSwapId: string | null;
  /** The open change of players, which calls `onStep` when it goes from one question to the other. */
  swap: ((onStep: () => void) => ReactNode) | null;
  onCloseSwap: () => void;
  openSheet: OpenSheetRef | null;
  /** Whether there is a sheet of this key now. */
  hasSheet: (sheetKey: string) => boolean;
  /** The open guided sheet, which calls `onStep` when it goes to another step. `null` while `openSheet` is set means it is More. */
  guided: ((onStep: () => void) => ReactNode) | null;
  /** What to call it, when its steps have titles of their own (`GuidedSheetSpec.asks`). */
  guidedAsks?: string;
  onCloseSheet: () => void;
  moreActions: readonly PadActionView[];
  /** Calls `onStep` when a form takes a row's place. `opened`: the actions the list opened with, and which of them cannot be recorded any more. Without it,
   *  `moreActions`. */
  moreList: (onStep: () => void, opened?: { actions: readonly PadActionView[]; off: readonly string[] }) => ReactNode;
  /** The tap still held on this phone, and the detail it can take. */
  held: { id: string } | null;
  detail: ReactNode | null;
  /** The question that opened by itself after an entry. `onClose` leaves it: nothing is answered, and nothing is sent. */
  followUp: { spec: PhoneFollowUp; onAnswer: (answer: PhoneAnswer) => void; onStep: (value: number) => void; onAdd: () => void; onSkip: () => void; onClose: () => void } | null;
  /** Opens that question again, in place of `detail`: for the held tap, or for one that was sent at once and is still the last. Null when there is none. */
  onAsk: (() => void) | null;
  activity: (onAmend: (eventId: string) => void) => ReactNode;
  /** The question a key opened that had no answer when the scorer left the pad, by its id, and how the pad says which that would be. */
  unanswered: string | null;
  onUnanswered: (id: string | null) => void;
  /** Reopens a row for its missing detail. Answers with the id of the held tap that replaces it, or null when there is none, or when the question
   *  about it is open already. */
  onAmend: (eventId: string) => Promise<string | null>;
  recording: ReactNode;
  /** What is counted of the pad's use. Told after the pad's own work, never before it. */
  events: PadEvents;
}

/** `fitBoard` sets the variables for a board that has to be fitted to the screen; these are the heights without one. A row of keys
 *  under two halves is the same on every screen but the shortest. */
const ROW_HEIGHT_CLASS: Record<PhoneRow["height"], string> = {
  run: "h-[var(--phone-key-run,64px)]",
  extra: "h-[var(--phone-key-extra,48px)]",
  action: "h-[var(--phone-key-action,52px)] [@media(max-height:500px)]:h-[var(--phone-key-action,44px)]",
};

/** Outlines on the board's ground: the led for the keys that matter, caution for extras and a loss, a plain line for the rest. */
const LOOK_CLASS: Record<PhoneKeyLook | "control" | "lit", string> = {
  run: "border-[1.5px] border-phone-line font-bold leading-none",
  boundary: "border-[1.5px] border-phone-led font-bold leading-none text-phone-led",
  extra: "border-[1.5px] border-phone-line bg-phone-surface text-lg font-semibold leading-[1.05] text-phone-caution",
  out: "border-[2.5px] border-phone-caution text-lg font-semibold leading-[1.05] text-phone-caution",
  plain: "border-[1.5px] border-phone-line text-lg font-semibold leading-[1.05]",
  control: "border-[1.5px] border-phone-line text-lg font-semibold leading-[1.05]",
  lit: "border-[2.5px] border-phone-led text-lg font-bold leading-[1.05] text-phone-led",
};
/** An answer in the keys' place: a key that matters, with words on it. */
const ANSWER_CLASS = "border-[1.5px] border-phone-led font-semibold leading-[1.05]";
/** Four keys of words side by side: in letters of 18 px the longest of them are wider than the narrowest phones. */
const WORDS_CLASS = "[@media(max-width:359px)]:text-base";
/** The one thing to do now. It keeps its colour under a finger, where every other key takes one. Its words are as large as those of the keys beside
 *  it; on a board that fills the screen (`framed`) they are larger and bolder, as on that board's own keys. */
const FILLED_CLASS = {
  plain: "bg-phone-led! text-lg font-semibold leading-[1.05] text-phone-ground active:enabled:brightness-90",
  framed: "bg-phone-led text-xl font-bold leading-[1.05] text-phone-ground active:enabled:bg-phone-led! active:enabled:opacity-80",
};
/** Where a long notice lies on a board whose keys it may not move. With a clock: under it, over the names. In a shoot-out: over its two rows. With two
 *  squares: over the names and what is above them. On a question's board: over the question. With two halves: over the last-tap line and the row of keys
 *  under it, as high as the two at least. Over the halves once the match is over, when they take no tap, so Undo and Back stay free; and while a question
 *  stands where the keys are, so the question, its answers and the way out of it do. */
const NOTICE_OVER = {
  framed: "inset-x-0 top-0 min-h-full",
  keys: "inset-x-1.5 top-0 min-h-[104px] [@media(max-height:500px)]:min-h-[92px]",
  halves: "inset-x-1.5 bottom-full",
};
/** The row the frame adds when the skin has no More key. */
type PlacedRow = ReturnType<typeof placeKeys>["rows"][number];
/** All as wide, but for a key that asks for more. */
function columnsOf({ keys, words }: PlacedRow): string {
  const least = words === true ? "min-content" : 0;
  if (!keys.some((key) => key.kind === "board" && key.key.wide === true)) return `repeat(${keys.length}, minmax(${least}, 1fr))`;
  return keys.map((key) => `minmax(${least}, ${key.kind === "board" && key.key.wide === true ? 1.7 : 1}fr)`).join(" ");
}

const MORE_ROW: PlacedRow = { height: "action", keys: [{ kind: "control", control: "more" }] };
const KEY_CLASS = "flex min-w-0 flex-col items-center justify-center rounded-xl px-0.5 text-center font-phone transition-colors active:enabled:bg-phone-press disabled:cursor-not-allowed disabled:opacity-40";
const ROW_CLASS = "phone-option w-full break-words text-left transition-colors disabled:cursor-not-allowed disabled:opacity-40";

/** A row of More that is not one of the engine's actions. */
interface MoreRow {
  readonly id: string;
  readonly label: string;
  /** The second, smaller line. Null: a row that has none now. */
  readonly note?: string | null;
  /** For a screen reader, where the two lines do not say it all. */
  readonly says?: string;
  /** What a tap on it does, to be compared. */
  readonly does: unknown;
  readonly off: boolean;
  readonly tap: () => void;
}
interface MoreList {
  readonly above: readonly MoreRow[];
  readonly actions: readonly PadActionView[];
  readonly below: readonly MoreRow[];
}
/** What a row is: its name, and what a tap on it does, whatever the time. */
const rowIs = ({ label, does }: MoreRow) => JSON.stringify([label, does], (name, value: unknown) => (name === "at" ? undefined : value));
/** A row of the open list as it is drawn: with the words it opened with, and off, once it is gone or is another one. Of the second line of a board's row the
 *  end may go, when a card that waited is the one that runs: `room` keeps its place. */
function asOpened(was: MoreRow, now: MoreRow | undefined): MoreRow & { room?: string } {
  if (now === undefined || rowIs(now) !== rowIs(was)) return { ...was, off: true };
  if (now.note === was.note) return now;
  const left = now.note ?? "";
  return was.says !== undefined && was.note?.startsWith(left) === true ? { ...now, room: was.note.slice(left.length) } : { ...was, off: true };
}
/** The same row in the two sheets of the bar, which keep the house's light theme. */
const DAY_CLOSE_CLASS = "min-h-11 w-full rounded-xl border-2 border-dashed border-slate-300 bg-white px-4 text-center text-sm font-medium text-slate-600 transition-colors active:bg-slate-100";
/** Parts of the desktop pad, dressed for the phone by globals.css. */
const borrowed = (part: ReactNode, asks = false): ReactNode => <div className={asks ? "phone-borrowed phone-asks" : "phone-borrowed"}>{part}</div>;

function tileLabel(tile: TileSpec, t: TFn): string {
  return tile.labelText ?? t(tile.label);
}
function tileSublabel(tile: TileSpec, t: TFn): string | undefined {
  return tile.sublabelText ?? (tile.sublabel === undefined ? undefined : t(tile.sublabel));
}

type SheetName = Pick<PhoneSheetContent, "title" | "of">;
/** What to call the open guided or swap sheet: the key or tile that opens it, with its second line (whose it is), because the sheet
 *  covers the key that was tapped. Or the action it was opened for in More. Null when none of them is there. */
function openedBy(props: Pick<PhonePadProps, "spec" | "openSheet" | "openSwapId" | "tiles" | "moreActions" | "t">): SheetName | null {
  const { spec, openSheet, openSwapId, tiles, moreActions, t } = props;
  const tile = tiles.find(({ action }) =>
    openSwapId !== null
      ? "swap" in action && action.swap === openSwapId
      : "sheet" in action && openSheet?.kind === "guided" && action.sheet === openSheet.key,
  );
  const opens = ({ press }: PhoneBoardKey) =>
    press !== null && (openSwapId !== null ? "tile" in press && press.tile === tile?.id : "sheet" in press && openSheet?.kind === "guided" && press.sheet === openSheet.key);
  const key = spec === null ? undefined : boardKeys(spec).find(opens);
  if (key !== undefined) return key.note === undefined ? { title: key.says } : { title: key.label, of: key.note };
  if (tile !== undefined) return { title: tileLabel(tile, t), of: tileSublabel(tile, t) };
  const action = openSheet?.kind === "more" ? moreActions.find(({ type }) => type === openSheet.eventType) : undefined;
  return action === undefined ? null : { title: padLabel(action.labelKey.key, t as MsgFn, action.labelKey.label) };
}

/** What a board needs from the frame. `covered`: a sheet is open, so nothing on the board may act. */
interface BoardFrame {
  covered: boolean;
  fit: BoardFit;
  players: { label: string; open: () => void } | null;
  onAction: PhonePadProps["onAction"];
  onOpenSheet: PhonePadProps["onOpenSheet"];
  /** How the match ended, for a board that says so itself. */
  result: ReactNode;
  clock: PhoneClockControls | null;
  clockFit: ClockBoardFit;
  kicksFit: KicksBoardFit;
  /** What the board with a clock has over its names, that of a shoot-out over its rows, that of the two squares over all that is above them, and a
   *  question's over the question. */
  notice: ReactNode;
  off: (key: PhoneBoardKey) => boolean;
  onPress: (key: PhoneBoardKey) => void;
  onRest: (rest: KickRest) => void;
  t: TFn;
}

/** The seam for the boards. */
function drawBoard(board: PhoneBoardSpec["board"], { covered, fit, players, onAction, onOpenSheet, result, clock, clockFit, kicksFit, notice, off, onPress, onRest, t }: BoardFrame): ReactNode {
  switch (board.kind) {
    case "innings":
      return <InningsBoard board={board} fit={fit} players={players} covered={covered} />;
    case "halves":
      return <HalvesBoard board={board} result={result} covered={covered} onTap={(event) => onAction({ event })} onOpen={onOpenSheet} />;
    case "clock":
      return <ClockBoard board={board} fit={clockFit} clock={clock} result={result} notice={notice} covered={covered} off={off} onPress={onPress} t={t} />;
    case "kicks":
      return <KicksBoard board={board} fit={kicksFit} frame={clockFit} result={result} notice={notice} covered={covered} off={off} onPress={onPress} onRest={onRest} />;
    case "squares":
      return <SquaresBoard board={board} fit={clockFit} result={result} notice={notice} covered={covered} off={off} onPress={onPress} />;
    case "choices":
      return <ChoicesBoard board={board} fit={clockFit} result={result} notice={notice} covered={covered} off={off} onPress={onPress} />;
    default: {
      const unknown: never = board;
      return unknown;
    }
  }
}

function SyncState({ label, short, attention, saved }: PhonePadProps["sync"]): ReactNode {
  return (
    <span data-role="v3-queue-status" className="relative flex min-w-0 items-center gap-1.5 text-[13px] leading-tight text-phone-line">
      {saved ? (
        // The icon has empty edges of its own; the margin takes them back.
        <span aria-hidden className="-mx-0.5 shrink-0 text-phone-led">
          <Check size={16} strokeWidth={3} />
        </span>
      ) : (
        // It fades and has no ring: a number stands close beside it.
        <span aria-hidden className={`h-[7px] w-[7px] shrink-0 rounded-full ${attention ? "animate-pulse bg-phone-caution motion-reduce:animate-none" : "bg-phone-led"}`} />
      )}
      <span aria-hidden className="min-w-0">{short}</span>
      <span className="sr-only">{label}</span>
    </span>
  );
}

export function PhonePad(props: PhonePadProps): ReactNode {
  const { spec, t, held, moreActions, context } = props;
  /** The sheet a button of the bar has opened. */
  const [barSheet, setBarSheet] = useState<"details" | "activity" | null>(null);
  const [playersOpen, setPlayersOpen] = useState(false);
  /** The held tap whose detail is open. Never set by a tap on a key: only *Add detail*, or a row reopened from the activity. */
  const [detailFor, setDetailFor] = useState<string | null>(null);
  /** Counts the steps of what is in a sheet. Every step is under the same title, so the title cannot tell the guard of a new one. */
  const [steps, setSteps] = useState(0);
  const nextStep = () => setSteps((count) => count + 1);
  /** The question a key or a row of More opened, by its id. The skin offers it for as long as an answer still counts. */
  const [askingFor, setAskingFor] = useState(props.unanswered);
  /** The correction of the clock is open, for the period of these words. */
  const [correcting, setCorrecting] = useState<string | null>(null);
  /** More as it was opened. Its rows stay the same ones until it is closed, because the sheet stands on the bottom of the screen: with one row more or less
   *  every other one moves under the thumb. */
  const [moreOpened, setMoreOpened] = useState<MoreList | null>(null);
  /** The rest of the keys of a shoot-out, as its board tells it. */
  const [kickRest, setKickRest] = useState<KickRest | null>(null);

  const tiles = props.tiles.map((tile) => (spec?.waiting?.includes(tile.id) === true ? { ...tile, disabled: true } : tile));
  const here = tilesForPhase(tiles, props.phase);
  const tileOf = (id: string) => here.find((tile) => tile.id === id);
  /** It stands for a tile that is off for good, or not there: no key under the board and no row in More. A column keeps its place, which is the skin's
   *  to give. */
  const isGone = ({ press }: PhoneBoardKey) => {
    const tile = press !== null && "tile" in press ? tileOf(press.tile) : null;
    return tile === undefined || tile?.offForLong === true;
  };
  const placed = placeKeys(spec?.rows ?? [], here, coveredBy(spec));
  const restingPress = placed.rows.flatMap(({ keys }) => keys.flatMap((key) => (key.kind === "board" && key.key.rests === true ? [key.key.press] : [])))[0];
  const keyRest = useKeyRest(restingPress != null && "event" in restingPress ? JSON.stringify(restingPress.event) : null);
  const keysLeft = placed.rows.map((row) => ({ ...row, keys: row.keys.filter((key) => key.kind !== "board" || !isGone(key.key)) }));
  const skinRows = keysLeft.filter((row) => row.keys.length > 0 || row.stays === true);
  const hasControl = (control: "undo" | "more") => skinRows.some((row) => row.keys.some((key) => key.kind === "control" && key.control === control));
  const undoOnLine = spec !== null && (spec.undo === "line" || !hasControl("undo"));
  const hasResult = spec !== null && spec.result !== null;
  const clockFace = spec?.board.kind === "clock" ? spec.board.clock : null;
  /** The board with a clock, that of a shoot-out, that of the two squares and that of a question: they fit themselves to the screen, on one frame. The
   *  result has its place on them, so their sizes stay as they are when the match ends, and no notice may move a key. */
  const framed = clockFace !== null || spec?.board.kind === "kicks" || spec?.board.kind === "squares" || spec?.board.kind === "choices";
  const { height, beyond, probe, above, result, last } = useUsableHeight({ above: props.above !== null, result: hasResult && !framed, refusal: props.refusal?.text ?? null });
  const clockFit = fitClockBoard(height ?? DESIGN_HEIGHT);
  const kicksFit = fitKicksBoard(height ?? DESIGN_HEIGHT);
  /** The innings board and the keys under it are cut to the screen (fit-board.ts). The halves are not: they take what is left. */
  const fitted = spec?.board.kind === "innings";
  const halves = spec?.board.kind === "halves";
  usePhonePadShown(props.events, height);
  const players = spec?.players ?? null;

  // A slot the skin's board narrows offers those people only, in the question and in the Players sheet alike.
  const contextSlots = (context?.spec.slots ?? []).map((slot) => {
    const candidates = spec?.candidates?.[slot.id];
    return candidates === undefined ? slot : { ...slot, candidates: [...candidates] };
  });

  /** A question with the slots it is answered through. Null while one of them cannot be picked for. */
  const answerable = (question: PhoneQuestion): { question: PhoneQuestion; slots: readonly ContextSlot[]; pool: PoolView } | null => {
    if (context === null) return null;
    const slots = question.slots.flatMap((id) => contextSlots.filter((slot) => slot.id === id && !isStatic(slot)));
    return slots.length > 0 && slots.length === question.slots.length ? { question, slots, pool: context.pool } : null;
  };
  /** The held tap can still take its detail, from the question about it or from its dock. */
  const heldTakesDetail = held !== null && (props.detail !== null || props.onAsk !== null || props.followUp !== null);
  /** The question that stands where the keys are (`PhoneFollowUp.place`). The board under it is as open as without it. */
  const inKeys = props.followUp?.spec.place === "keys" ? props.followUp : null;
  /** One that was sent can too, for as long as its question can be opened (`onAsk`). */
  const canAddDetail = heldTakesDetail || props.onAsk !== null;
  /** The question the skin asks. A tap still held here can take its detail first. */
  const asked = spec === null || spec.question === null || heldTakesDetail ? null : answerable(spec.question);
  const extraActions = (spec?.extraActions ?? []).filter((extra) => !("question" in extra) || answerable(extra.question) !== null);
  const moreNow = (spec?.more ?? []).filter((key) => !isGone(key));
  const canCorrect = clockFace !== null && props.clock !== null && clockFace.started && clockFace.button !== null;
  const hasMore = placed.more.length + moreActions.length + extraActions.length + moreNow.length > 0 || canCorrect;
  // It was for the period that was on when it was opened.
  if (correcting !== null && !(canCorrect && clockFace.words === correcting)) setCorrecting(null);
  // The skin has no More key once the match is over, but cricket still takes a player's scorecard there.
  const rows = spec !== null && hasMore && !hasControl("more") ? [...skinRows, MORE_ROW] : skinRows;
  const fit = fitBoard((height ?? DESIGN_HEIGHT) + missingKeys(rows), beyond);
  /** The one the scorer opened. Another device can answer it meanwhile, or bowl, and then it is gone for good. */
  const onKeys = spec === null ? [] : boardKeys(spec).flatMap(({ press }) => (press !== null && "question" in press ? [press.question] : []));
  const asking = [...extraActions.flatMap((extra) => ("question" in extra ? [extra.question] : [])), ...onKeys].find(({ id }) => id === askingFor);
  if (askingFor !== null && asking === undefined) setAskingFor(null);
  const changing = asking === undefined ? null : answerable(asking);
  // This component goes with the pad, and the question is there again with it. One that has its answer is only a list to change it in.
  const { onUnanswered } = props;
  const unanswered = changing !== null && changing.slots.some(({ personId }) => personId === undefined) ? changing.question.id : null;
  useEffect(() => onUnanswered(unanswered), [unanswered, onUnanswered]);

  /** Routed by the action's shape, as the desktop grid does (tile-grid.tsx). */
  const tapTile = ({ action }: TileSpec) => ("sheet" in action ? props.onOpenSheet(action.sheet) : props.onAction(action));
  /** Off for now: it has no press, its tile is off or not there, there is no such sheet, or its question has nobody to pick. */
  const isOff = ({ press }: PhoneBoardKey) => {
    if (press === null) return true;
    if ("sheet" in press) return !props.hasSheet(press.sheet);
    if ("question" in press) return answerable(press.question) === null;
    const tile = "tile" in press ? tileOf(press.tile) : undefined;
    return "tile" in press && (tile === undefined || tile.disabled === true || tile.offForLong === true);
  };
  const pressKey = ({ press }: PhoneBoardKey) => {
    if (press === null) return;
    if ("sheet" in press) return props.onOpenSheet(press.sheet);
    if ("event" in press) return props.onAction(press);
    if ("select" in press) return props.onSelect(press.select.slotId, press.select.value);
    if ("question" in press) return setAskingFor(press.question.id);
    const tile = tileOf(press.tile);
    if (tile !== undefined) tapTile(tile);
  };
  const amend = (eventId: string) => {
    setBarSheet(null);
    void props.onAmend(eventId).then(setDetailFor);
  };
  const openMore = () => {
    props.onOpenSheet(MORE_SHEET_KEY);
    props.events.used("more_opened");
  };
  const openPlayers = () => {
    setPlayersOpen(true);
    props.events.used("players_opened");
  };
  const closeButton = (onClose: () => void) => (
    <div className="phone-foot">
      <button type="button" onClick={onClose} className="phone-option phone-quiet w-full transition-colors">
        {t("pad.recording.close")}
      </button>
    </div>
  );

  const boardRow = (key: PhoneBoardKey): MoreRow => ({ id: key.id, label: key.label, note: key.note, says: key.says, does: key.means ?? key.press, off: isOff(key), tap: () => pressKey(key) });
  const tileRow = (tile: TileSpec): MoreRow => ({ id: tile.id, label: tileLabel(tile, t), note: tileSublabel(tile, t) ?? null, does: tile.means ?? tile.action, off: tile.disabled === true, tap: () => tapTile(tile) });
  const extraRow = (extra: (typeof extraActions)[number]): MoreRow =>
    "question" in extra
      ? { id: extra.id, label: extra.label, does: extra.question.id, off: false, tap: () => setAskingFor(extra.question.id) }
      : { id: extra.id, label: extra.label, does: extra.means ?? extra.select, off: false, tap: () => props.onSelect(extra.select.slotId, extra.select.personId) };
  // The board's own rows keep the order it gives them. Then what can be tapped now comes first. What is off for the moment is still there, so nobody
  // has to wonder where it went.
  const moreAsItIs: MoreList = {
    above: [
      ...moreNow.map(boardRow),
      ...(canCorrect ? [{ id: "clock", label: t("scorepad.clock.adjust"), does: null, off: false, tap: () => setCorrecting(clockFace.words) }] : []),
      ...placed.more.filter((tile) => tile.disabled !== true).map(tileRow),
      ...extraActions.map(extraRow),
    ],
    actions: moreActions,
    below: placed.more.filter((tile) => tile.disabled === true).map(tileRow),
  };
  const moreIsOpen = props.openSheet !== null && props.guided === null;
  if (moreIsOpen !== (moreOpened !== null)) setMoreOpened(moreIsOpen ? moreAsItIs : null);
  const more = () => {
    const { above, actions, below } = moreOpened ?? moreAsItIs;
    const now = [...moreAsItIs.above, ...moreAsItIs.below];
    const row = (was: MoreRow) => {
      const { id, label, note, says, off, tap, room } = asOpened(was, now.find((one) => one.id === was.id));
      return (
        <button
          key={id}
          type="button"
          data-more={id}
          disabled={off}
          onClick={() => {
            props.onCloseSheet();
            tap();
          }}
          className={`${ROW_CLASS}${says === undefined ? "" : " relative"}${note === undefined && says === undefined ? "" : " flex items-center justify-between gap-2.5"}`}
        >
          {says === undefined ? label : <span aria-hidden className="min-w-0 break-words">{label}</span>}
          {(note ?? room) != null && <small aria-hidden={says === undefined ? undefined : true}>{note}{room !== undefined && <span className="invisible">{room}</span>}</small>}
          {says !== undefined && <span className="sr-only">{says}</span>}
        </button>
      );
    };
    return (
      <div className="flex flex-col gap-2 px-3.5 pb-3.5 pt-2">
        {above.map(row)}
        {/* The list says "nothing here yet" when it is empty, which is only true when there is no row over it or under it. */}
        {(actions.length > 0 || above.length + below.length === 0) &&
          borrowed(props.moreList(nextStep, { actions, off: actions.flatMap(({ type }) => (moreActions.some((one) => one.type === type) ? [] : [type])) }))}
        {below.map(row)}
        {closeButton(props.onCloseSheet)}
      </div>
    );
  };

  // The key that opened a sheet can go off while it is open, after another device's entry. The sheet keeps its name then, or it would be a new one
  // under the thumb.
  const opened = props.swap !== null ? props : { ...props, openSwapId: null };
  const openKey = opened.openSwapId ?? (opened.openSheet?.kind === "guided" ? opened.openSheet.key : null);
  const found = openedBy(opened);
  const [named, setNamed] = useState<{ key: string; name: SheetName } | null>(null);
  if (openKey !== null && found !== null && !(named?.key === openKey && named.name.title === found.title && named.name.of === found.of)) setNamed({ key: openKey, name: found });
  const sheetName = found ?? (named !== null && named.key === openKey ? named.name : { title: t("pad.host.moreTitle") });

  // One sheet at a time. Those of the bar are on top because only the scorer opens them, and what was open is still there after them.
  const sheet = ((): (PhoneSheetContent & { onDismiss: (() => void) | null; asks?: string; describedBy?: string; day?: boolean; reads?: boolean }) | null => {
    if (barSheet !== null) {
      const close = () => setBarSheet(null);
      const closeRow = (
        <button type="button" onClick={close} className={DAY_CLOSE_CLASS}>
          {t("pad.recording.close")}
        </button>
      );
      if (barSheet === "details") {
        return {
          title: t(DETAILS_KEY),
          day: true,
          onDismiss: close,
          body: (
            <div className="flex flex-col gap-3 px-4 pb-4 pt-2">
              {props.details}
              <div data-role="v3-recording">{props.recording}</div>
              {closeRow}
            </div>
          ),
        };
      }
      return {
        title: t(ACTIVITY_KEY),
        day: true,
        reads: true,
        onDismiss: close,
        body: (
          <div className="px-4 pt-2">
            <div className="flex flex-col gap-3">
              {props.activityTop}
              {props.activity(amend)}
            </div>
            <div className="phone-foot z-10 pb-4 pt-3">{closeRow}</div>
          </div>
        ),
      };
    }
    if (props.ending !== null) {
      const { title, body, answerable } = props.ending;
      if (answerable) return { title, body: borrowed(body), onDismiss: null };
      // The bar is outside the dialog, so a keyboard or a screen reader needs a way on from inside it: to who recorded what. The
      // prompt is still there after it.
      const way = (
        <div className="px-3.5 pb-3.5">
          <button type="button" data-role="phone-ending-activity" onClick={() => setBarSheet("activity")} className={ROW_CLASS}>
            {t(ACTIVITY_KEY)}
          </button>
        </div>
      );
      return { title, body: <>{borrowed(body)}{way}</>, onDismiss: null };
    }
    if (props.choice !== null) return { title: props.choice.title, body: borrowed(props.choice.body), onDismiss: null };
    if (props.swap !== null) return { ...sheetName, body: borrowed(props.swap(nextStep)), onDismiss: props.onCloseSwap };
    if (props.openSheet !== null) {
      // Its steps draw the title, each its own, and are one sheet: `asks` stays the same from one to the next.
      if (props.guided !== null && props.guidedAsks !== undefined) return { title: props.guidedAsks, asks: "guided", body: borrowed(props.guided(nextStep), true), onDismiss: props.onCloseSheet };
      return props.guided !== null
        ? { ...sheetName, body: borrowed(props.guided(nextStep)), onDismiss: props.onCloseSheet }
        : { title: t("pad.host.moreTitle"), body: more(), onDismiss: props.onCloseSheet };
    }
    const questionSheet = ({ question, slots, pool }: NonNullable<typeof asked>, onSelect: PhonePadProps["onSelect"], onClose: (() => void) | null) => {
      const figures = new Map((players ?? []).flatMap(({ people }) => people.map((person) => [person.id, person.figures] as const)));
      return {
        title: question.title,
        of: question.of,
        onDismiss: onClose,
        body: <QuestionSheet key={question.id} question={question} slots={slots} pool={pool} personNames={question.names === undefined ? props.personNames : { ...props.personNames, ...question.names }} figures={figures} t={t} onSelect={onSelect} onUndo={props.onUndo} onMore={hasMore ? openMore : null} onClose={onClose} />,
      };
    };
    if (asked !== null) return questionSheet(asked, props.onSelect, null);
    // Whatever the board says by now: the entry it asks about can have ended the match.
    if (props.followUp !== null && inKeys === null) {
      const { spec: question, onAnswer, onStep, onAdd, onSkip, onClose } = props.followUp;
      const toMore = () => {
        onClose();
        openMore();
      };
      return {
        title: question.title,
        asks: question.id,
        ...(question.note === null ? {} : { describedBy: FOLLOW_UP_NOTE }),
        onDismiss: onClose,
        body: <FollowUpSheet spec={question} onAnswer={onAnswer} onStep={onStep} onAdd={onAdd} onSkip={onSkip} onUndo={props.onUndo} onMore={hasMore ? toMore : null} t={t} />,
      };
    }
    if (changing !== null) {
      const close = () => setAskingFor(null);
      const answer = (slotId: string, personId: string) => {
        close();
        props.onSelect(slotId, personId);
        props.events.picked(slotId, "more");
      };
      return questionSheet(changing, answer, close);
    }
    if (correcting !== null && clockFace !== null && props.clock !== null) {
      const close = () => setCorrecting(null);
      return { title: t("scorepad.clock.adjust"), onDismiss: close, body: <ClockSheet face={clockFace} clock={props.clock} onClose={close} t={t} /> };
    }
    if (playersOpen && players !== null) {
      const close = () => setPlayersOpen(false);
      const pick = (slotId: string, personId: string) => {
        props.onSelect(slotId, personId);
        props.events.picked(slotId, "players");
      };
      // The strip keeps room for lines that may come, so the keys under it never move. Nothing is under it here.
      const picks = context !== null && (
        <ContextStrip spec={{ slots: contextSlots.map((slot) => ({ ...slot, messageReserve: undefined })) }} view={context.pool} personNames={props.personNames} t={t} onSelect={pick} />
      );
      return { title: t("persons.tableLabel"), onDismiss: close, body: <PlayersSheet detail={spec?.board.kind === "innings" ? spec.board : null} groups={players} picks={picks} close={closeButton(close)} /> };
    }
    if (held !== null && props.detail !== null && detailFor === held.id) {
      return { title: t("pad.dock.title"), body: borrowed(props.detail), onDismiss: () => setDetailFor(null) };
    }
    return null;
  })();
  const covered = sheet !== null;
  /** The big keys of a shoot-out take each other's place. */
  const inPlace = spec?.board.kind === "kicks" ? (spec.board.keys ?? []).map(({ id }) => id).join(" ") : "";
  /** What is over the keys, for the guards: a new value is a new screen under the thumb. */
  const shown = `${steps} ${sheet?.title ?? ""} ${sheet?.of ?? ""} ${sheet?.asks ?? ""} ${inKeys?.spec.id ?? ""} ${inPlace}`;
  /** The keys are new under the thumb too, once a sheet has closed over them. */
  const guard = useFreshGuard(shown);
  /** A question in the keys' place takes the focus to its first answer, and gives it to Undo when it closes and the answer that had it is gone. */
  const answers = useRef<HTMLDivElement>(null);
  const undoButton = useRef<HTMLButtonElement>(null);
  const askedInKeys = useRef<string | null>(null);
  const inKeysId = inKeys?.spec.id ?? null;
  useEffect(() => {
    const was = askedInKeys.current;
    askedInKeys.current = inKeysId;
    if (inKeysId !== null) answers.current?.querySelector<HTMLButtonElement>("button:enabled")?.focus({ preventScroll: true });
    else if (was !== null && (document.activeElement === null || document.activeElement === document.body)) undoButton.current?.focus({ preventScroll: true });
  }, [inKeysId]);
  const tapBar = (name: "details" | "activity") => {
    // The second tap of a double.
    if (barSheet === name) return;
    // The bar is outside every sheet, so this tap dismisses one that can be dismissed, like any tap outside it.
    sheet?.onDismiss?.();
    setBarSheet(name);
    props.events.used(`${name}_opened`);
  };
  /** `across`: the words have the whole line, and Dismiss is under them beside Undo. */
  const refusal = (across: boolean) => props.refusal !== null && (
    <div className={`text-[13px] leading-4 ${across ? "contents" : "flex min-w-0 flex-1 items-center gap-2"}`}>
      <p data-role="v3-rejection" role="alert" className={`min-w-0 break-words ${across ? "basis-full" : "flex-1"}`}>
        {props.refusal.text}
      </p>
      <button type="button" data-testid="pad-rejection-dismiss" onClick={props.refusal.onDismiss} className="min-h-11 shrink-0 rounded-xl border-[1.5px] border-phone-caution px-3 font-phone text-base font-semibold active:bg-phone-press">
        {t("scorepad.rejection.dismiss")}
      </button>
    </div>
  );
  // On those boards and on the two halves a notice may not move a key.
  const notice = (!framed && !halves) || covered ? null : props.refusal;
  const overBoard = notice !== null && (hasResult || inKeys !== null || notice.text.length > NOTICE_ON_LINE);
  const place = NOTICE_OVER[!halves ? "framed" : hasResult || inKeys !== null ? "halves" : "keys"];
  // Beside a question the halves still take points, and one lies under the cross: the glass comes up for the second tap of a double.
  const dismissNotice = () => {
    if (inKeys !== null) nextStep();
    notice?.onDismiss();
  };
  const boardNotice = notice !== null && <PhoneNotice text={notice.text} onDismiss={dismissNotice} over={overBoard ? place : null} t={t} />;
  const lineRefusal = covered || overBoard ? false : boardNotice || refusal(undoOnLine);
  /** On a short screen the line gives its place up, but never while it holds a refusal or something to tap. */
  const showLast = !fitted || fit.last || lineRefusal !== false || canAddDetail || undoOnLine;

  const resultLine = (className: string): ReactNode =>
    hasResult && (
      <p ref={result} data-role="phone-result" className={`shrink-0 whitespace-pre-line break-words ${className}`}>
        {spec.result}
        {spec.resultScores?.map((score, index) => <Fragment key={index}>{" "}<span className="whitespace-nowrap">{score}</span></Fragment>)}
        {spec.resultNote !== undefined && <span data-role="phone-result-note" className="block text-[15px] font-semibold leading-snug">{spec.resultNote}</span>}
      </p>
    );
  const undoKey = (className: string) => (
    <button key="undo" ref={undoButton} type="button" data-key="undo" disabled={covered || props.onUndo === null} onClick={props.onUndo ?? undefined} className={`${KEY_CLASS} ${LOOK_CLASS.control} ${className}`}>
      {t("history.undo")}
    </button>
  );
  const drawKey = (key: PlacedKey, height: string): ReactNode => {
    if (key.kind === "control") {
      if (key.control === "undo") return undoKey(height);
      if (key.control === "gap") return <span key={`gap ${key.id}`} aria-hidden data-role="phone-key-gap" className={height} />;
      return (
        <button key="more" type="button" data-key="more" disabled={covered || !hasMore} onClick={openMore} className={`${KEY_CLASS} ${LOOK_CLASS.control} ${height}`}>
          {t("scorepad.skin.more")}
        </button>
      );
    }
    if (key.kind === "board") {
      const { id, label, says, lit, filled, under } = key.key;
      const rest = key.key.rests !== true ? null : spec?.board.kind === "kicks" ? kickRest : keyRest;
      const press = () => {
        if (rest?.tooSoon() !== true) pressKey(key.key);
      };
      return (
        <button key={id} type="button" data-key={id} disabled={covered || isOff(key.key) || rest?.on === true} onClick={press} className={`relative ${KEY_CLASS} ${filled === true ? FILLED_CLASS[framed ? "framed" : "plain"] : LOOK_CLASS[lit === true ? "lit" : "plain"]} ${height}`}>
          <span aria-hidden className="-my-1 line-clamp-2 max-w-full break-words py-1">{label}</span>
          {/* As wide as the key, whatever it says: the row gives each key at least its longest word. */}
          {under !== undefined && <span aria-hidden className="w-0 min-w-full truncate px-1 font-sans text-xs font-normal leading-[14px]">{under}</span>}
          <span className="sr-only">{says}</span>
        </button>
      );
    }
    const { tile } = key;
    const label = tileLabel(tile, t);
    const sublabel = tileSublabel(tile, t);
    // A number fills its key. Words on a key of the same look ("End of over 20") would not fit at that size.
    const figure = key.look !== "run" && key.look !== "boundary" ? "" : label.length > 2 ? "text-[28px]" : "text-[length:var(--phone-key-figure,42px)]";
    return (
      <button
        key={tile.id}
        type="button"
        data-key={tile.id}
        disabled={covered || tile.disabled === true}
        onClick={() => tapTile(tile)}
        className={`${KEY_CLASS} ${LOOK_CLASS[key.look]} ${figure} ${height}`}
      >
        {/* The padding is for the tail of a "g", which the clamp would cut off. */}
        <span className="-my-1 line-clamp-2 max-w-full break-words py-1">{label}</span>
        {sublabel !== undefined && <span className="max-w-full truncate font-sans text-[11px] font-medium">{sublabel}</span>}
      </button>
    );
  };

  const edge = framed ? CLOCK_BOARD_EDGE : "px-3";
  const keysClass = `flex shrink-0 flex-col gap-[var(--phone-key-gap,8px)] ${edge} pb-[max(0.5rem,env(safe-area-inset-bottom))] pt-1`;
  const besideLine = (width: string) => `min-h-11 shrink-0 rounded-lg ${width} font-phone text-base font-semibold leading-tight text-phone-led active:bg-phone-press`;
  const keysStyle = framed
    ? ({ "--phone-key-action": `${clockFit.bottom}px`, "--phone-key-gap": `${clockFit.gap}px`, paddingTop: clockFit.gap } as CSSProperties)
    : fitted ? keyVariables(fit) : undefined;

  return (
    <PhoneShell
      onBack={props.onBack}
      status={<SyncState {...props.sync} />}
      {...(spec?.board.kind === "halves" && spec.board.tally !== "" ? { tally: { label: spec.board.periodsLabel, value: spec.board.tally, named: spec.board.tallyNamed === true } } : {})}
      onDetails={() => tapBar("details")}
      onActivity={() => tapBar("activity")}
    >
      <div ref={probe} aria-hidden className="pointer-events-none invisible absolute inset-x-0 bottom-[max(0px,calc(env(safe-area-inset-bottom)-0.5rem))] top-0" />
      <div className="phone-night contents" onClickCapture={guard}>
        {/* Scrolls only when even the smallest board does not fit, so the score can always be reached. Focusable for that reason. */}
        <div role="group" aria-label={t("pad.scorebug.strip.label")} tabIndex={0} className="flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-phone-led">
          {props.above !== null && <div ref={above} className="flex flex-col gap-2 p-2">{props.above}</div>}
          {spec !== null && (
            <div data-role="phone-board" className={`flex flex-1 flex-col${framed ? " min-h-0" : ""}`}>
              {drawBoard(spec.board, {
                covered,
                fit,
                onAction: props.onAction,
                onOpenSheet: props.onOpenSheet,
                players: players === null ? null : { label: t("persons.tableLabel"), open: openPlayers },
                result: resultLine("rounded-xl bg-phone-led px-3.5 py-2.5 font-phone text-[21px] font-bold leading-[1.15] text-phone-ground [@media(max-height:500px)]:px-3 [@media(max-height:500px)]:py-1.5 [@media(max-height:500px)]:text-[17px]"),
                clock: props.clock,
                clockFit,
                kicksFit,
                notice: !halves && overBoard && boardNotice,
                off: isOff,
                onPress: pressKey,
                onRest: setKickRest,
                t,
              })}
            </div>
          )}
        </div>
        {!halves && !framed && resultLine("bg-phone-raised px-3 py-2 text-center text-sm leading-6 text-phone-ink-2 first-line:font-phone first-line:text-xl first-line:font-semibold first-line:text-phone-ink")}
        <div
          ref={last}
          data-role="phone-last"
          className={showLast ? `flex min-h-11 shrink-0 items-center gap-2 ${edge} text-sm ${lineRefusal ? "bg-phone-warn" : "text-phone-ink-2"} ${lineRefusal && undoOnLine && !framed && !halves ? "flex-wrap justify-between gap-y-1 pt-1.5 [@media(max-height:500px)]:pt-1" : ""} ${rows.length === 0 && inKeys === null ? "mb-[max(0.5rem,env(safe-area-inset-bottom))]" : ""} ${halves ? "relative mt-1.5 h-12 [@media(max-height:500px)]:mt-1 [@media(max-height:500px)]:h-11" : framed ? "h-12" : ""}` : "sr-only"}
          style={framed ? { marginTop: clockFit.gap } : undefined}
        >
          {lineRefusal || (
            <>
              {/* On the clock's frame, and for a question: three lines of 16 px, as high as the Undo beside them, because the end of the sentence says
                  when and how, or what is asked. */}
              <p aria-live="polite" className={`${framed || inKeys !== null ? "line-clamp-3 leading-4 [@media(max-width:359px)]:text-[13px]" : "line-clamp-2"} min-w-0 flex-1 break-words`}>
                {inKeys?.spec.title ?? spec?.last ?? props.last}
              </p>
              {inKeys !== null ? (
                <button key="skip" type="button" data-role="phone-follow-up-skip" disabled={covered} onClick={inKeys.onSkip} className={besideLine("min-w-min max-w-13 px-0")}>
                  {inKeys.spec.skip}
                </button>
              ) : canAddDetail && (
                <button key="add" type="button" data-role="phone-add-detail" onClick={props.onAsk ?? (() => setDetailFor(held?.id ?? null))} className={besideLine(framed ? "min-w-min max-w-13 px-0" : "max-w-24 px-1")}>
                  {t("pad.phone.addDetail")}
                </button>
              )}
            </>
          )}
          {/* The match is over: the way out is said in words too, where the scorer's thumb already is. Not in the seconds the last tap can take its
              detail, which leaves the words no room on a small phone; the bar's arrow is there. Then it comes where Add detail was, under a glass of
              its own: Undo beside it has not moved. */}
          {hasResult && (lineRefusal || !(heldTakesDetail || inKeys !== null)) && (
            <FreshPanel shown="back">
              <button type="button" data-role="phone-result-back" onClick={props.onBack} className={`${KEY_CLASS} ${LOOK_CLASS.control} h-11 shrink-0 px-3`}>
                {t(BACK_KEY)}
              </button>
            </FreshPanel>
          )}
          {undoOnLine && undoKey(halves ? "h-12 w-24 shrink-0 px-3 [@media(max-height:500px)]:h-11" : framed ? "h-12 w-21 shrink-0 [@media(max-width:359px)]:w-19" : "h-11 shrink-0 px-3")}
          {halves && overBoard && boardNotice}
        </div>
        {/* After the end there is no row to take the place of: they get one for as long as it is asked. */}
        {inKeys !== null ? (
          <AnswerRow spec={inKeys.spec} covered={covered} rowRef={answers} className={keysClass} style={keysStyle} keyClass={`${KEY_CLASS} ${ANSWER_CLASS} ${ROW_HEIGHT_CLASS[rows[0]?.height ?? "action"]}`} onAnswer={inKeys.onAnswer} />
        ) : rows.length > 0 && (
          <div data-role="phone-keys" style={keysStyle} className={keysClass}>
            {rows.map((row, index) =>
              row.keys.length === 0 ? (
                <div key={index} data-role="phone-key-row" aria-hidden className={ROW_HEIGHT_CLASS[row.height]} />
              ) : (
                <div key={index} data-role="phone-key-row" className="grid gap-[var(--phone-key-gap,8px)]" style={{ gridTemplateColumns: columnsOf(row) }}>
                  {row.keys.map((key) => drawKey(key, `${ROW_HEIGHT_CLASS[row.height]}${row.words === true ? ` ${WORDS_CLASS}` : ""}`))}
                </div>
              ),
            )}
            {spec?.note !== undefined && (
              <p data-role="phone-keys-note" aria-live="polite" className="-mt-1 h-[17px] truncate text-[13px] leading-[17px] text-phone-ink-2">
                {spec.note}
              </p>
            )}
          </div>
        )}
      </div>
      {sheet !== null && (
        <PhoneSheet
          title={sheet.title}
          of={sheet.of}
          shown={shown}
          asks={sheet.asks}
          describedBy={sheet.describedBy}
          day={sheet.day === true}
          reads={sheet.reads === true}
          onDismiss={sheet.onDismiss}
          notice={props.refusal !== null ? <div className="phone-night shrink-0 rounded-t-[20px] bg-phone-raised text-phone-ink"><div className="rounded-t-[20px] bg-phone-warn px-3.5 py-2">{refusal(false)}</div></div> : null}
        >
          {sheet.body}
        </PhoneSheet>
      )}
      <TapGuard key={shown} />
    </PhoneShell>
  );
}
