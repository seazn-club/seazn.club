// What a skin tells the phone pad to draw. A skin gives one `PhoneBoardSpec` (`SkinDefV3.phoneBoard`): the board, which of its
// tiles are keys and where, and the question it is asking, if any. Every string is already in the reader's language and already
// formatted. The spec chooses place and size only: what a key does comes from the skin's `TileSpec`.
import type { TapEvent } from "../types";

export type PhoneKeyLook = "run" | "boundary" | "extra" | "out" | "plain";

/** `tile` is a TileSpec id. A tile the skin withholds is no key, and the others in its row take its room. */
export type PhoneKey = { tile: string; look: PhoneKeyLook } | { control: "undo" | "more" };

/** `stays`: left without a key the row keeps its height, because one comes back while the board above must not change size. */
export type PhoneRow = { height: "run" | "extra" | "action"; keys: readonly PhoneKey[]; stays?: true };

export interface PhonePerson {
  id: string;
  name: string;
  figures: string;
  mark?: "on" | null;
  /** Of the other side: drawn quieter than the ones the board is about. */
  quiet?: true;
}

export interface PhoneChip {
  text: string;
  tone: "dot" | "run" | "boundary" | "extra" | "wicket";
}

/** One figure in a box of its own. */
export interface PhoneFact {
  label: string;
  /** Whose figure it is. Cut short when the box is narrow; the value never is. */
  who?: string;
  value: string;
  /** How much of the row the box takes, beside the others. */
  share: number;
}

export interface PhoneInningsBoard {
  kind: "innings";
  title: string;
  big: string;
  bigNote: string;
  lines: readonly string[];
  /** Two lines as one, for a short screen, without what may go. Absent when there is one line. */
  joined?: string;
  people: readonly PhonePerson[];
  strip: { label: string; chips: readonly PhoneChip[] } | null;
  /** The over before the strip's, and what it cost. */
  previous: { label: string; total: string; chips: readonly PhoneChip[] } | null;
  facts: readonly PhoneFact[];
  notice: string | null;
}

/** The match detail: what a tall screen has under this over's balls, and the Players sheet at its top on every screen. */
export type PhoneDetail = Pick<PhoneInningsBoard, "previous" | "facts">;

/** One side, all of it one button: a tap says that side won the point. */
export interface PhoneHalf {
  side: "home" | "away";
  /** One for a player, two for a pair. */
  names: readonly string[];
  big: string;
  /** Points won in the match so far, over every period. One more than before is a point just counted, which the half shows. */
  won: number;
  /** Null while the side is not serving, and for both while nobody can say who is. */
  serving: string | null;
  lit: boolean;
  /** The finished ones, first to last. */
  periods: readonly { value: string; won: boolean }[];
  /** The side's worst so far, with its name for somebody who cannot see the colour. */
  card: { tone: "caution" | "dismissal"; label: string } | null;
  /** Null: the half is not a button now. */
  tap: TapEvent | null;
  /** `text` is on the half; `says` is the whole of it, for a screen reader. */
  hint: { text: string; says: string } | null;
}

export interface PhoneHalvesBoard {
  kind: "halves";
  /** Periods won, for the bar at the top. */
  tally: string;
  /** What the tally and the finished periods count. */
  periodsLabel: string;
  left: string;
  right: string | null;
  halves: readonly [PhoneHalf, PhoneHalf];
}

/** A question the pad opens by itself, answered through existing context slots. */
export interface PhoneQuestion {
  /** A new id is a new question: the picks marked so far are for this one only. */
  id: string;
  title: string;
  slots: readonly string[];
  /** Who is marked when it opens, by slot. Marked is not picked: the scorer still confirms. */
  preselect: Readonly<Record<string, string>>;
}

/** Pure: it is applied to what the queue holds and to what the pad shows. */
export type PhoneAnswer = (payload: Record<string, unknown>) => Record<string, unknown>;

export interface PhoneFollowUpRow {
  id: string;
  label: string;
  /** Before the label, in a column of its own: a shirt number. */
  lead?: string;
  note?: string;
  /** May not be picked, and why. */
  blocked?: string;
  answer: PhoneAnswer;
}

/**
 * A question that opens by itself after an entry (`SkinDefV3.phoneFollowUp`). The entry has counted already, and each answer changes it.
 *
 * Belongs to its entry, not to a key: neither the end of the match nor a key that is gone closes it.
 */
export interface PhoneFollowUp {
  /** A new id is a new question: the tap guard starts again. */
  id: string;
  title: string;
  /** Under the title: that the entry is recorded already. */
  note: string | null;
  /** Both ways: `answer` turns it off again when it is on. The question stays open. */
  switches: readonly { id: string; label: string; on: boolean; answer: PhoneAnswer }[];
  groups: readonly { heading?: string; rows: readonly PhoneFollowUpRow[] }[];
  /** What to call the way out without an answer: "Don't know", "No assist". */
  skip: string;
}

export interface PhoneBoardSpec {
  board: PhoneInningsBoard | PhoneHalvesBoard;
  rows: readonly PhoneRow[];
  /** Where Undo sits: a key in `rows`, or beside the last-tap line. */
  undo: "key" | "line";
  question: PhoneQuestion | null;
  /** By slot id: the only people a context slot may offer here, where the slot's own list has names the next entry would be refused for. */
  candidates?: Readonly<Record<string, readonly string[]>>;
  /** Ids of tiles that wait for the question's answer although the desktop pad lets them through. */
  waiting?: readonly string[];
  result: string | null;
  /** Rows More shows beside tiles and engine actions: a pick that is not a tile, or a question of the pad's own to answer again. That
   *  one records nothing and can be closed without an answer. The skin gives it only while an answer still counts. */
  extraActions: readonly ({ id: string; label: string } & ({ select: { slotId: string; personId: string } } | { question: PhoneQuestion }))[];
  players: readonly { heading: string; people: readonly PhonePerson[] }[] | null;
}
