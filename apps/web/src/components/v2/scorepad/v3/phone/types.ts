// What a skin tells the phone pad to draw. A skin gives one `PhoneBoardSpec` (`SkinDefV3.phoneBoard`): the board, which of its
// tiles are keys and where, and the question it is asking, if any. Every string is already in the reader's language and already
// formatted, except a `MessageKey`. The spec chooses place and size only: what a key does comes from the skin's `TileSpec`.
import type { MessageKey } from "@/lib/messages";
import type { TapEvent } from "../types";

export type PhoneKeyLook = "run" | "boundary" | "extra" | "out" | "plain";

/** `tile` is a TileSpec id. `standIn` keeps a disabled key in place when the skin withholds the tile. */
export type PhoneKey =
  | { tile: string; look: PhoneKeyLook; standIn?: { label: MessageKey; sublabelText?: string } }
  | { control: "undo" | "more" };

export type PhoneRow = { height: "run" | "extra" | "action"; keys: readonly PhoneKey[] };

export interface PhonePerson {
  id: string;
  name: string;
  figures: string;
  mark?: "on" | null;
}

export interface PhoneChip {
  text: string;
  tone: "dot" | "run" | "boundary" | "extra" | "wicket";
}

export interface PhoneInningsBoard {
  kind: "innings";
  title: string;
  big: string;
  bigNote: string;
  lines: readonly string[];
  people: readonly PhonePerson[];
  strip: { label: string; chips: readonly PhoneChip[] } | null;
  notice: string | null;
}

export interface PhoneHalf {
  side: "home" | "away";
  name: string;
  big: string;
  serving: string | null;
  lit: boolean;
  periods: readonly { value: string; won: boolean }[];
  card: "caution" | "dismissal" | null;
  tap: TapEvent | null;
  hint: string | null;
}

export interface PhoneHalvesBoard {
  kind: "halves";
  tally: string;
  left: string;
  right: string | null;
  halves: readonly [PhoneHalf, PhoneHalf];
}

/** A question the pad opens by itself, answered through existing context slots. */
export interface PhoneQuestion {
  id: string;
  title: string;
  slots: readonly string[];
  preselect: Readonly<Record<string, string>>;
}

export interface PhoneBoardSpec {
  board: PhoneInningsBoard | PhoneHalvesBoard;
  rows: readonly PhoneRow[];
  /** Where Undo sits: a key in `rows`, or beside the last-tap line. */
  undo: "key" | "line";
  question: PhoneQuestion | null;
  result: string | null;
  /** Rows More shows beside tiles and engine actions, e.g. a pending pick that is not a tile. */
  extraActions: readonly { id: string; label: string; select: { slotId: string; personId: string } }[];
  players: readonly { heading: string; people: readonly PhonePerson[] }[] | null;
}
