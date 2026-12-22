"use client";

// The phone pad: the skin's board, the last-tap line, the keys, and one sheet at a time over them. The host (pad-host.tsx) owns
// every value and every handler here; this file only decides where they go. What a key does is its tile's business (`placeKeys`),
// and nothing here asks which sport it is.
import { useState, type ReactNode } from "react";
import { padLabel, type MsgFn } from "@/lib/scoring-vocab";
import type { PadActionView } from "../../view-model";
import { ContextStrip, isStatic, type PoolView, type TFn } from "../context-strip";
import type { OpenSheetRef } from "../pad-host";
import { tilesForPhase } from "../tile-grid";
import { MORE_SHEET_KEY, type ContextSlot, type ContextStripSpec, type PadPhase, type TileSpec } from "../types";
import { DESIGN_HEIGHT, fitBoard, keyVariables, missingKeys, useUsableHeight, type BoardFit } from "./fit-board";
import { InningsBoard } from "./innings-board";
import { FOCUS_CLASS } from "./look";
import { PhoneSheet } from "./phone-sheet";
import { PhoneShell, type PhoneHostProps } from "./phone-shell";
import { placeKeys, type PlacedKey } from "./place-keys";
import { PlayersSheet } from "./players-sheet";
import { QuestionSheet } from "./question-sheet";
import { TapGuard } from "./tap-guard";
import type { PhoneBoardSpec, PhoneKeyLook, PhoneQuestion, PhoneRow } from "./types";

/** A sheet the host has already built, with the name it is announced by. */
export interface PhoneSheetContent {
  title: string;
  body: ReactNode;
}

export interface PhonePadProps {
  exit: PhoneHostProps["exit"];
  menu?: ReactNode;
  /** `null`: the skin has no board right now. The frame stays, with no board and no keys. */
  spec: PhoneBoardSpec | null;
  tiles: readonly TileSpec[];
  phase: PadPhase;
  t: TFn;
  sync: { label: string; attention: boolean };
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
  /** Above the board, when there is one: corrected match rules, the match clock. */
  above: ReactNode | null;
  /** The two questions that must be answered. `answerable: false`: this scorer may neither record the ending nor void it, so the
   *  prompt has no button of its own. */
  ending: (PhoneSheetContent & { answerable: boolean }) | null;
  choice: PhoneSheetContent | null;
  openSwapId: string | null;
  swap: ReactNode | null;
  onCloseSwap: () => void;
  openSheet: OpenSheetRef | null;
  /** The open guided sheet, which calls `onStep` when it goes to another step. `null` while `openSheet` is set means it is More. */
  guided: ((onStep: () => void) => ReactNode) | null;
  onCloseSheet: () => void;
  moreActions: readonly PadActionView[];
  moreList: ReactNode;
  /** The tap still held on this phone, and the detail it can take. */
  held: { id: string } | null;
  detail: ReactNode | null;
  activity: (onAmend: (eventId: string) => void) => ReactNode;
  /** Reopens a row for its missing detail. Answers with the id of the held tap that replaces it, or null when there is none. */
  onAmend: (eventId: string) => Promise<string | null>;
  recording: ReactNode;
}

/** `fitBoard` sets the variables for a board that has to be fitted to the screen; these are the heights without one. */
const ROW_HEIGHT_CLASS: Record<PhoneRow["height"], string> = {
  run: "h-[var(--phone-key-run,64px)]",
  extra: "h-[var(--phone-key-extra,48px)]",
  action: "h-[var(--phone-key-action,56px)]",
};

/** The desktop tiles' own colours (`KIND_CLASS`, tile-grid.tsx): white controls, violet for the key that matters, red for a loss. */
const LOOK_CLASS: Record<PhoneKeyLook | "control", string> = {
  run: "border-slate-200 bg-white text-2xl font-bold text-slate-900 active:bg-slate-100",
  boundary: "border-violet-300 bg-violet-50 text-2xl font-bold text-violet-700 active:bg-violet-100",
  extra: "border-slate-200 bg-white text-sm font-semibold text-slate-700 active:bg-slate-100",
  out: "border-red-300 bg-red-50 text-lg font-bold text-red-700 active:bg-red-100",
  plain: "border-slate-200 bg-white text-sm font-semibold text-slate-700 active:bg-slate-100",
  control: "border-slate-300 bg-slate-100 text-sm font-semibold text-slate-700 active:bg-slate-200",
};
const KEY_CLASS = `flex min-w-0 flex-col items-center justify-center rounded-xl border-2 px-1 text-center leading-tight transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${FOCUS_CLASS}`;
const ROW_BUTTON_CLASS = `min-h-11 w-full break-words rounded-xl border-2 border-slate-200 bg-white px-4 text-center text-sm font-medium text-slate-700 transition-colors active:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-40 ${FOCUS_CLASS}`;

function tileLabel(tile: TileSpec, t: TFn): string {
  return tile.labelText ?? t(tile.label);
}
function tileSublabel(tile: TileSpec, t: TFn): string | undefined {
  return tile.sublabelText ?? (tile.sublabel === undefined ? undefined : t(tile.sublabel));
}

/** What to call the open guided or swap sheet: the tile that opens it, or the action it was opened for in More. */
function openedBy(props: Pick<PhonePadProps, "openSheet" | "openSwapId" | "tiles" | "moreActions" | "t">): string {
  const { openSheet, openSwapId, tiles, moreActions, t } = props;
  const tile = tiles.find(({ action }) =>
    openSwapId !== null
      ? "swap" in action && action.swap === openSwapId
      : "sheet" in action && openSheet?.kind === "guided" && action.sheet === openSheet.key,
  );
  if (tile !== undefined) return tileLabel(tile, t);
  const action = openSheet?.kind === "more" ? moreActions.find(({ type }) => type === openSheet.eventType) : undefined;
  return action === undefined ? t("pad.host.moreTitle") : padLabel(action.labelKey.key, t as MsgFn, action.labelKey.label);
}

/** What a board needs from the frame. `covered`: a sheet is open, so nothing on the board may act. */
interface BoardFrame {
  covered: boolean;
  fit: BoardFit;
  players: { label: string; open: () => void } | null;
}

/** The seam for the two boards. Task 9 draws "halves" here, whose taps go to `PhonePadProps.onAction`. */
function drawBoard(board: PhoneBoardSpec["board"], frame: BoardFrame): ReactNode {
  switch (board.kind) {
    case "innings":
      return <InningsBoard board={board} {...frame} />;
    case "halves":
      return null;
    default: {
      const unknown: never = board;
      return unknown;
    }
  }
}

function SyncState({ label, attention }: PhonePadProps["sync"]): ReactNode {
  return (
    <span data-role="v3-queue-status" className="flex min-w-0 items-center gap-1.5 text-[11px] font-semibold leading-tight">
      <span aria-hidden className={`h-1.5 w-1.5 shrink-0 rounded-full ${attention ? "animate-live-pulse bg-amber-400" : "bg-emerald-400"}`} />
      <span className="line-clamp-3 min-w-0">{label}</span>
    </span>
  );
}

export function PhonePad(props: PhonePadProps): ReactNode {
  const { spec, t, held, moreActions, context } = props;
  const [menuOpen, setMenuOpen] = useState(false);
  const [playersOpen, setPlayersOpen] = useState(false);
  /** The held tap whose detail is open. Never set by a tap on a key: only *Add detail*, or a row reopened from the activity. */
  const [detailFor, setDetailFor] = useState<string | null>(null);
  /** Counts the steps of guided sheets. Every step is under the same title, so the title cannot tell the guard of a new one. */
  const [steps, setSteps] = useState(0);

  const tiles = props.tiles.map((tile) => (spec?.waiting?.includes(tile.id) === true ? { ...tile, disabled: true } : tile));
  const placed = placeKeys(spec?.rows ?? [], tilesForPhase(tiles, props.phase));
  const rows = placed.rows.filter((row) => row.keys.length > 0);
  const hasControl = (control: "undo" | "more") => rows.some((row) => row.keys.some((key) => key.kind === "control" && key.control === control));
  const extraActions = spec?.extraActions ?? [];
  const hasMore = placed.more.length + moreActions.length + extraActions.length > 0;
  const undoOnLine = spec !== null && (spec.undo === "line" || !hasControl("undo"));
  const hasResult = spec !== null && spec.result !== null;
  const { height, probe, above, result } = useUsableHeight({ above: props.above !== null, result: hasResult });
  const fit = fitBoard((height ?? DESIGN_HEIGHT) + missingKeys(rows));
  const fitted = spec?.board.kind === "innings";
  const players = spec?.players ?? null;

  // A slot the skin's board narrows offers those people only, in the question and in the Players sheet alike.
  const contextSlots = (context?.spec.slots ?? []).map((slot) => {
    const candidates = spec?.candidates?.[slot.id];
    return candidates === undefined ? slot : { ...slot, candidates: [...candidates] };
  });

  /** The question the skin asks, with the slots it is answered through. A tap still held here can take its detail first. */
  const asked = ((): { question: PhoneQuestion; slots: readonly ContextSlot[]; pool: PoolView } | null => {
    const question = spec?.question ?? null;
    if (question === null || context === null || (held !== null && props.detail !== null)) return null;
    const slots = question.slots.flatMap((id) => contextSlots.filter((slot) => slot.id === id && !isStatic(slot)));
    return slots.length > 0 && slots.length === question.slots.length ? { question, slots, pool: context.pool } : null;
  })();

  /** Routed by the action's shape, as the desktop grid does (tile-grid.tsx). */
  const tapTile = ({ action }: TileSpec) => ("sheet" in action ? props.onOpenSheet(action.sheet) : props.onAction(action));
  const amend = (eventId: string) => {
    setMenuOpen(false);
    void props.onAmend(eventId).then(setDetailFor);
  };
  const openMore = () => {
    setMenuOpen(false);
    props.onOpenSheet(MORE_SHEET_KEY);
  };
  const closeButton = (onClose: () => void, label = "pad.recording.close") => (
    <button type="button" onClick={onClose} className={`${ROW_BUTTON_CLASS} border-dashed border-slate-300 text-slate-600`}>
      {t(label)}
    </button>
  );

  const moreTile = (tile: TileSpec) => (
    <button
      key={tile.id}
      type="button"
      data-more={tile.id}
      disabled={tile.disabled === true}
      onClick={() => {
        props.onCloseSheet();
        tapTile(tile);
      }}
      className={ROW_BUTTON_CLASS}
    >
      {tileLabel(tile, t)}
      {tileSublabel(tile, t) !== undefined && <span className="block text-xs text-slate-600">{tileSublabel(tile, t)}</span>}
    </button>
  );
  // What can be tapped now comes first. What cannot is still there, so nobody has to wonder where it went.
  const more = () => (
    <div className="flex flex-col gap-2 px-4 pb-4 pt-2">
      {placed.more.filter((tile) => tile.disabled !== true).map(moreTile)}
      {extraActions.map((extra) => (
        <button
          key={extra.id}
          type="button"
          data-more={extra.id}
          onClick={() => {
            props.onCloseSheet();
            props.onSelect(extra.select.slotId, extra.select.personId);
          }}
          className={ROW_BUTTON_CLASS}
        >
          {extra.label}
        </button>
      ))}
      {/* The list says "nothing here yet" when it is empty, which is only true when the rows above are empty too. */}
      {(moreActions.length > 0 || !hasMore) && props.moreList}
      {placed.more.filter((tile) => tile.disabled === true).map(moreTile)}
      {closeButton(props.onCloseSheet)}
    </div>
  );

  // One sheet at a time. The menu is on top because only the scorer opens it, and what was open is still there when it closes.
  const sheet = ((): (PhoneSheetContent & { onDismiss: (() => void) | null }) | null => {
    if (menuOpen) {
      const close = () => setMenuOpen(false);
      return {
        title: t("device.scan.match"),
        onDismiss: close,
        body: (
          <div className="flex flex-col gap-3 px-4 pb-4 pt-2">
            {/* A question covers the More key, and the way past it (close the innings, score by the over) can be in More. */}
            {hasMore && (asked !== null || !hasControl("more")) && (
              <button type="button" data-key="more" onClick={openMore} className={ROW_BUTTON_CLASS}>
                {t("scorepad.skin.more")}
              </button>
            )}
            {props.activity(amend)}
            <div data-role="v3-recording">{props.recording}</div>
            {props.menu}
            {/* The bar above stays in reach, and its Close may leave the pad. */}
            {closeButton(close, "console.phone.hideDetails")}
          </div>
        ),
      };
    }
    if (props.ending !== null) {
      const { title, body, answerable } = props.ending;
      if (answerable) return { title, body, onDismiss: null };
      // The bar is outside the dialog, so a keyboard or a screen reader needs a way on from inside it. The prompt is still there
      // when the menu closes.
      const way = (
        <div className="px-4 pb-4">
          <button type="button" data-role="phone-ending-menu" onClick={() => setMenuOpen(true)} className={ROW_BUTTON_CLASS}>
            {t("device.scan.match")}
          </button>
        </div>
      );
      return { title, body: <>{body}{way}</>, onDismiss: null };
    }
    if (props.choice !== null) return { ...props.choice, onDismiss: null };
    if (props.swap !== null) return { title: openedBy(props), body: props.swap, onDismiss: props.onCloseSwap };
    if (props.openSheet !== null) {
      return props.guided !== null
        ? { title: openedBy({ ...props, openSwapId: null }), body: props.guided(() => setSteps((count) => count + 1)), onDismiss: props.onCloseSheet }
        : { title: t("pad.host.moreTitle"), body: more(), onDismiss: props.onCloseSheet };
    }
    if (asked !== null) {
      const { question, slots, pool } = asked;
      const figures = new Map((players ?? []).flatMap(({ people }) => people.map((person) => [person.id, person.figures] as const)));
      return {
        title: question.title,
        onDismiss: null,
        body: <QuestionSheet key={question.id} question={question} slots={slots} pool={pool} personNames={props.personNames} figures={figures} t={t} onSelect={props.onSelect} onUndo={props.onUndo} />,
      };
    }
    if (playersOpen && players !== null) {
      const close = () => setPlayersOpen(false);
      // The strip keeps room for lines that may come, so the keys under it never move. Nothing is under it here.
      const picks = context !== null && (
        <ContextStrip spec={{ slots: contextSlots.map((slot) => ({ ...slot, messageReserve: undefined })) }} view={context.pool} personNames={props.personNames} t={t} onSelect={props.onSelect} />
      );
      return { title: t("persons.tableLabel"), onDismiss: close, body: <PlayersSheet groups={players} picks={picks} close={closeButton(close)} /> };
    }
    if (held !== null && props.detail !== null && detailFor === held.id) {
      return { title: t("pad.dock.title"), body: props.detail, onDismiss: () => setDetailFor(null) };
    }
    return null;
  })();
  const covered = sheet !== null;
  const refusal = props.refusal !== null && (
    <div className="flex min-w-0 flex-1 items-center gap-2 text-sm text-amber-900">
      <p data-role="v3-rejection" role="alert" className="min-w-0 flex-1 break-words">
        {props.refusal.text}
      </p>
      <button type="button" data-testid="pad-rejection-dismiss" onClick={props.refusal.onDismiss} className={`min-h-11 shrink-0 rounded-lg border border-amber-300 bg-white px-3 text-sm font-semibold text-amber-900 active:bg-amber-100 ${FOCUS_CLASS}`}>
        {t("scorepad.rejection.dismiss")}
      </button>
    </div>
  );
  const lineRefusal = covered ? false : refusal;
  const canAddDetail = held !== null && props.detail !== null;
  /** On a short screen the line gives its place up, but never while it holds a refusal or something to tap. */
  const showLast = !fitted || fit.last || lineRefusal !== false || canAddDetail || undoOnLine;

  const undoKey = (className: string) => (
    <button key="undo" type="button" data-key="undo" disabled={covered || props.onUndo === null} onClick={props.onUndo ?? undefined} className={`${KEY_CLASS} ${LOOK_CLASS.control} ${className}`}>
      {t("history.undo")}
    </button>
  );
  const drawKey = (key: PlacedKey, height: string): ReactNode => {
    if (key.kind === "control") {
      if (key.control === "undo") return undoKey(height);
      return (
        <button key="more" type="button" data-key="more" disabled={covered || !hasMore} onClick={openMore} className={`${KEY_CLASS} ${LOOK_CLASS.control} ${height}`}>
          {t("scorepad.skin.more")}
        </button>
      );
    }
    const face =
      key.kind === "tile"
        ? { id: key.tile.id, label: tileLabel(key.tile, t), sublabel: tileSublabel(key.tile, t), press: key.tile.disabled === true ? undefined : () => tapTile(key.tile) }
        : { id: key.id, label: t(key.label), sublabel: key.sublabelText, press: undefined };
    return (
      <button
        key={face.id}
        type="button"
        data-key={face.id}
        disabled={covered || face.press === undefined}
        onClick={face.press}
        className={`${KEY_CLASS} ${LOOK_CLASS[key.look]} ${height}`}
      >
        <span className="line-clamp-2 max-w-full break-words">{face.label}</span>
        {face.sublabel !== undefined && <span className="max-w-full truncate text-[11px] font-medium">{face.sublabel}</span>}
      </button>
    );
  };

  return (
    <PhoneShell
      exit={props.exit}
      status={<SyncState {...props.sync} />}
      {...(spec?.board.kind === "halves" ? { tally: spec.board.tally } : {})}
      onMenu={() => {
        // The bar is outside every sheet, so this tap dismisses one that can be dismissed, like any tap outside it.
        if (!menuOpen) sheet?.onDismiss?.();
        setMenuOpen(true);
      }}
    >
      <div ref={probe} aria-hidden className="pointer-events-none invisible absolute inset-x-0 bottom-[max(0px,calc(env(safe-area-inset-bottom)-0.5rem))] top-0" />
      {/* Scrolls only when even the smallest board does not fit, so the score can always be reached. Focusable for that reason. */}
      <div role="group" aria-label={t("pad.scorebug.strip.label")} tabIndex={0} className="flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-lime-400">
        {props.above !== null && <div ref={above} className="flex flex-col gap-2 p-2">{props.above}</div>}
        {spec !== null && (
          <div data-role="phone-board" className="pad-board pad-ink flex flex-1 flex-col">
            {drawBoard(spec.board, { covered, fit, players: players === null ? null : { label: t("persons.tableLabel"), open: () => setPlayersOpen(true) } })}
          </div>
        )}
      </div>
      {hasResult && (
        <p ref={result} data-role="phone-result" className="shrink-0 whitespace-pre-line break-words bg-slate-900 px-4 py-2 text-center text-sm text-white first-line:text-base first-line:font-semibold">
          {spec.result}
        </p>
      )}
      <div
        data-role="phone-last"
        className={showLast ? `flex min-h-12 shrink-0 items-center gap-2 border-b px-3 py-0.5 text-sm ${lineRefusal ? "border-amber-300 bg-amber-50" : "border-slate-200 bg-white text-slate-700"}` : "sr-only"}
      >
        {lineRefusal || (
          <>
            <p aria-live="polite" className="line-clamp-2 min-w-0 flex-1 break-words">
              {props.last}
            </p>
            {canAddDetail && (
              <button type="button" data-role="phone-add-detail" onClick={() => setDetailFor(held.id)} className={`min-h-11 max-w-24 shrink-0 rounded-lg px-1 text-sm font-semibold leading-tight text-violet-700 active:bg-violet-50 ${FOCUS_CLASS}`}>
                {t("pad.phone.addDetail")}
              </button>
            )}
          </>
        )}
        {undoOnLine && undoKey("h-11 shrink-0 px-3")}
      </div>
      {rows.length > 0 && (
        <div data-role="phone-keys" style={fitted ? keyVariables(fit) : undefined} className="flex shrink-0 flex-col gap-[var(--phone-key-gap,8px)] px-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] pt-2">
          {rows.map((row, index) => (
            <div key={index} data-role="phone-key-row" className="grid gap-[var(--phone-key-gap,8px)]" style={{ gridTemplateColumns: `repeat(${row.keys.length}, minmax(0, 1fr))` }}>
              {row.keys.map((key) => drawKey(key, ROW_HEIGHT_CLASS[row.height]))}
            </div>
          ))}
        </div>
      )}
      {sheet !== null && (
        <PhoneSheet
          title={sheet.title}
          onDismiss={sheet.onDismiss}
          notice={refusal ? <div className="shrink-0 rounded-t-2xl border-b border-amber-300 bg-amber-50 px-4 py-2">{refusal}</div> : null}
        >
          {sheet.body}
        </PhoneSheet>
      )}
      <TapGuard key={`${steps} ${sheet?.title ?? ""}`} />
    </PhoneShell>
  );
}
