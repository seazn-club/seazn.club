// What a skin tells the phone pad to draw. A skin gives one `PhoneBoardSpec` (`SkinDefV3.phoneBoard`): the board, which of its
// tiles are keys and where, and the question it is asking, if any. Every string is already in the reader's language and already
// formatted. The spec chooses place and size only: what a key does comes from the skin's `TileSpec`, or from the key's own `PhonePress`.
import type { GameTimeStamp } from "../clock";
import type { ContextStripSpec, GuidedSheetSpec, PadHostView, TapEvent } from "../types";

export type PhoneKeyLook = "run" | "boundary" | "extra" | "out" | "plain";

/** What a `PhoneBoardKey` does. `tile` is a TileSpec id: as if that tile were tapped, and off while it is. `sheet` names one in
 *  `PhoneBoardSpec.sheets`, or in the skin's own `sheets()`. `select` is a pick for a context slot, as `SkinDefV3.contextSelect` hears it. `question`
 *  opens one, which can be left without an answer; it closes when the key no longer asks it (its `id`), and the key is off while a slot is missing. */
export type PhonePress = { tile: string } | { sheet: string } | { event: TapEvent } | { select: { slotId: string; value: string } } | { question: PhoneQuestion };

/** A key that is not a tile of the desktop pad: in a column, in the bottom row, or a row of More. */
export interface PhoneBoardKey {
  /** `data-key` on the board, `data-more` in More. Not `clock`, `undo` or `more`: the pad has those itself. */
  id: string;
  label: string;
  /** The whole of it, with the team, for a screen reader. Also the title of the sheet the key opens, unless there is a `note`. Never a running time in
   *  either: a new title is a new sheet, which takes no tap at first. */
  says: string;
  /** A second line: the team, in More and in the title of the sheet the row opens. On a taker's key, what a tap on it does. */
  note?: string;
  /** A small line under the label, cut short where the key is narrow: who the point goes to. In the bottom row only. */
  under?: string;
  /** More of its row than the other keys: the one that is pressed again and again. In the bottom row only. */
  wide?: true;
  /** Before the label, in a colour of its own: a shirt number. Drawn on a taker's key only. */
  lead?: string;
  /** Null: drawn in its place, and off for a moment. A key that is off for good is left out. */
  press: PhonePress | null;
  /** In More: what a tap on it is for, where its `press` names more than that. As a tile's (`TileSpec.means`). */
  means?: string;
  /** Tile ids and engine event types this key stands for, so More does not list them again. The tile of a `{ tile }` press need not be named. */
  covers?: readonly string[];
  /** The little card on it. In a column it stands alone, and `label` is not drawn. */
  mark?: "caution" | "dismissal";
  /** Two arrows over the label: one goes off, one comes on. */
  glyph?: "swap";
  /** What it ends has been played out, so it is due. In the bottom row only: another look and the same size. */
  lit?: true;
  /** It stays where it is and means the other team after an entry, so it rests for a moment then: the second tap of a double is no entry of theirs. In the
   *  bottom row only. On the board of a shoot-out it rests with that board's keys (`PhoneKicksBoard.rest`), and a press on it starts no rest. */
  rests?: true;
  /** The one thing to do now, or all there is to do on this board: a filled key. In the bottom row only. */
  filled?: true;
}

/** `tile` is a TileSpec id. A tile the skin withholds is no key, and the others in its row take its room. `board` is a key of the
 *  bottom row that is not a tile. `gap` is a place with a key's width and no key in it, under a name of its own in the row: the others stay where they
 *  are when a key comes there. */
export type PhoneKey = { tile: string; look: PhoneKeyLook } | { board: PhoneBoardKey } | { control: "undo" | "more" } | { gap: string; tile?: never };

/** `stays`: left without a key the row keeps its height, because one comes back while the board above must not change size. `words`: its keys have words
 *  on them, so none is narrower than its longest word, and those with short words give way. Without it they are all as wide. */
export type PhoneRow = { height: "run" | "extra" | "action"; keys: readonly PhoneKey[]; stays?: true; words?: true };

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
  /** The side's worst so far, with its name for somebody who cannot see the colour. `over`: it is held together with one of this colour, which shows
   *  behind it. */
  card: { tone: "caution" | "dismissal"; label: string; over?: "caution" } | null;
  /** A stopwatch before the card: the play is timed from now on. In words, because it is only read out. */
  timer?: string;
  /** Null: the half is not a button now. */
  tap: TapEvent | null;
  /** `text` is on the half; `says` is the whole of it, for a screen reader. */
  hint: { text: string; says: string } | null;
  /** Which of a pair serves, on a line of its own under the names: "Meyer serves". */
  server?: string | null;
  /** Drawn before the finished periods, in place of the board's `periodsLabel`, which is only read out. Their boxes are dark then, without an outline. */
  periodsWord?: string;
  /** What this period stands at, after the finished ones. */
  count?: { label: string; value: string };
  /** What the next point can decide, on the half's last line: "Break point". Null: the line keeps its room, so the points never move.
   *  Given, also as null, it puts the points beside the rows on a screen under 500 high, and makes a long name smaller before it is cut. */
  call?: string | null;
  /** What the side has used of what it may have, at the end of the line of the call: "T/O 1/2". `used`: all of it, in the colour of a warning. `says` is
   *  read out in place of `label` and `value`. Only where `call` is given. */
  foot?: readonly { label?: string; value: string; says: string; used?: true }[];
  /** The match is over: everything under the names gives way to a box for each period and one for the periods won. `note` is small and in brackets. */
  final?: {
    boxes: readonly { label: string; value: string; note?: string; won: boolean }[];
    total: { label: string; value: string; won: boolean };
  };
  /** In an outline opposite the names: the colour the side plays. */
  plate?: string;
  /** The sheet a tap opens, by its key in `PhoneBoardSpec.sheets`. In place of `tap`, which is null then: the tap records nothing. */
  opens?: string;
}

export interface PhoneHalvesBoard {
  kind: "halves";
  /** Periods won, for the bar at the top. `""`: nothing to say yet, and nothing there. */
  tally: string;
  /** What the tally and the finished periods count. */
  periodsLabel: string;
  /** That word is on the bar beside the tally. Without it a screen reader alone has it. */
  tallyNamed?: true;
  left: string;
  /** Between the two. Null keeps its place. Absent: `right` may be as long as the line, as for a name. */
  middle?: string | null;
  right: string | null;
  halves: readonly [PhoneHalf, PhoneHalf];
}

/** The colour of a card, and the shape the official shows it in. Without a shape it is the little card. */
export interface PhoneCardFace {
  look: "advisory" | "caution" | "dismissal";
  shape?: "triangle" | "square" | "circle";
}

/** One mark on a column's line: a card, or plain words. `text` is drawn, `says` is read out. */
export interface PhoneMark extends Pick<PhoneCardFace, "shape"> {
  look: PhoneCardFace["look"] | "plain";
  text: string;
  /** How long it lasts, after `text`. It is never cut short: a long name gives way to it. So it does not belong in `text`. */
  time?: string;
  says: string;
}

/** One team, with its keys. */
export interface PhoneColumn {
  side: "home" | "away";
  name: string;
  score: string;
  marks: readonly PhoneMark[];
  /** Who is off now: two lines in place of the line of `marks`, which is `[]` then. They are there with nobody off too, on both sides when either has
   *  them, so no key moves when somebody goes. `rest`: how many more, at the end of the second line. */
  running?: { lines: readonly [PhoneMark | null, PhoneMark | null]; rest: string | null };
  /** The tall key that holds the score. Null: the score alone, once the match is over. */
  main: PhoneBoardKey | null;
  /** Three at most, or they are under 44 px wide on the narrowest phone. Null: a place kept empty, because its key can be back during play. `[]` on
   *  both sides: the row is gone. */
  small: readonly (PhoneBoardKey | null)[];
  /** Under the small keys, on one line. There is room for it on both sides when either has one. Give `""` from the start of the match when there can be
   *  something to say later: it keeps the room, and no key moves then. */
  note: string | null;
}

/** The clock over the columns. Whether it runs, and how far it is, come from the pad (`PhoneClockControls`). */
export interface PhoneClockFace {
  /** What the digits say after this many seconds played in this period. The board and the correction both use it. */
  face: (secondsPlayed: number) => string;
  /** In place of the running time: at a break and at the end. Any text: one line, made smaller until it fits. */
  shown: string | null;
  /** Under the digits: the period, or the break. A new one also closes an open correction, which was for the last period, so never a
   *  running time. */
  words: string;
  /** After the words: how many each team has on the field. `says` is drawn as it is, with `home` first in it, and `coloured` gives each number its
   *  team's colour. */
  beside?: { home: string; away: string; coloured: boolean; says: string };
  /** The period's length in seconds, where the face goes down from it to 0:00. The steps of the correction are steps of the face, so they turn round. */
  countsDownFrom?: number;
  /** False: stopped, but not yet Paused. This period's clock has not been started. */
  started: boolean;
  /** The wide key's label in either state. Null: no key, and no correction. */
  button: { stopped: string; running: string } | null;
  /** Why the clock cannot go back past this many seconds. */
  atFloor: (secondsPlayed: number) => string;
}

/** The match clock as the pad's host has it, for the board that draws it. A skin never gives this. */
export interface PhoneClockControls {
  running: boolean;
  /** Starts or stops it, with one entry. */
  onToggle: () => void;
  /** Seconds played now in this period, and the earliest the clock may be put back to: the `seed` of the skin's `clock(view)`. The skin has to count
   *  every standing entry with a time for it, the engine's own `core.lineup.*` too, or a correction it allows is refused. */
  read: () => { elapsed: number; floor: number };
  /** Puts it right by so many seconds, with one entry. */
  onCorrect: (deltaSeconds: number) => void;
}

/** A clock over two teams side by side, home first, each with its own keys. */
export interface PhoneClockBoard {
  kind: "clock";
  clock: PhoneClockFace;
  columns: readonly [PhoneColumn, PhoneColumn];
}

/** One attempt at goal. `next` is the one to come, `open` one after that; `gap` is the line between the regular ones and those of sudden death. */
export type PhoneKickMark = "scored" | "missed" | "next" | "open" | "gap";

/** One team's attempts. The team with a `next` is the one whose turn it is. */
export interface PhoneKickRow {
  side: "home" | "away";
  name: string;
  marks: readonly PhoneKickMark[];
  /** How many went in. */
  score: string;
  /** The marks and the score, for somebody who cannot see them. */
  says: string;
}

/**
 * A shoot-out: a row for each team, home first, over whose turn it is and the keys that answer. The keys stay where they are from the first question
 * to the last attempt, while a row gives way for the taker's key and for a name of two lines.
 */
export interface PhoneKicksBoard {
  kind: "kicks";
  title: string;
  /** Which one it is, at the other end of the title's line. In the led where a row has a `gap`. */
  count: string | null;
  rows: readonly [PhoneKickRow, PhoneKickRow];
  /** Over the keys: whose turn it is, or which team begins. `""` once it is over. */
  ask: string;
  /** Stands in place of `ask`, where it has to say more than whose turn it is: that the same team has the next one too. */
  note?: string;
  /** Who takes it. Its press is a `question` on a slot of `PhoneBoardSpec.context`. Null: nobody to ask for. */
  taker: PhoneBoardKey | null;
  /** The two teams, before anybody knows who begins. Then in and not in, in that order. Null once it is over. Other ids are other keys: the pad takes no
   *  tap for a moment. Keep them from one attempt to the next, or that moment would hold up Undo as well. */
  keys: readonly [PhoneBoardKey, PhoneBoardKey] | null;
  /** The keys record an attempt, and mean the other team after it: a press turns them and the taker off for `KICK_REST_MS`. */
  rest: boolean;
  /** How many attempts there are, of both teams. When it goes up without a press here, another scorer's has come, and the keys rest for that one too. */
  taken: number;
}

/** Where the match is, over the keys of a board without a clock. */
export interface PhonePlace {
  /** Large. Once the match is over: a word over the result, small. `""`: nothing. */
  title: string;
  /** Under the title, small: how the match is played. Not drawn once it is over. */
  line: string;
}

/** One side: its score in a square, and the square is its key. */
export interface PhoneSquare {
  side: "home" | "away";
  name: string;
  /** Under the name, after a dot: that this side begins. Null: nothing is there, and its line stays, so no key moves when the other side begins. Absent on
   *  both: this sport has no such line. */
  mark?: string | null;
  score: string;
  /** Under the score, smaller: what the side has won before. */
  won?: string;
  /** Null: the score alone, once the match is over or where it is not counted here. */
  main: PhoneBoardKey | null;
  /** Under the square, in one row: the same as the square does, by another amount. Three at most, or they are under 44 px wide on the narrowest phone. */
  small?: readonly PhoneBoardKey[];
}

/** Two squares side by side, home first, under the place the match is at. */
export interface PhoneSquaresBoard extends PhonePlace {
  kind: "squares";
  columns: readonly [PhoneSquare, PhoneSquare];
}

/** One question, asked on the board itself, over its answers. They share the screen between them. */
export interface PhoneChoicesBoard extends PhonePlace {
  kind: "choices";
  /** From the top. `text` is drawn. `main` null: the words alone, once the match is over. `quiet`: lower, and in outline. */
  choices: readonly { id: string; text: string; main: PhoneBoardKey | null; quiet?: true }[];
}

/** A question answered through context slots: the pad opens it by itself (`PhoneBoardSpec.question`), or the scorer does. */
export interface PhoneQuestion {
  /** A new id is a new question: the picks marked so far are for this one only. */
  id: string;
  title: string;
  /** Whose it is, under the title of one the scorer opened. */
  of?: string;
  slots: readonly string[];
  /** What the answers are called, where they are no persons: the two sides. */
  names?: Readonly<Record<string, string>>;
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
 * A question about an entry (`SkinDefV3.phoneFollowUp`), which opens by itself after it. The entry has counted already, and each answer changes it.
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
  /** It does not open by itself: *Add detail* opens it, and so does the entry's row in the activity. The entry waits for it as for a panel. With another
   *  device in the match an entry with a time goes at once, and *Add detail* is there for as long as it is the last one: the answers are corrections. */
  onRequest?: true;
  /** "keys": it stands where the keys are, with the title and *skip* in the last-tap line, and the board stays open: the next entry closes it. For a board
   *  with one row of keys, and for two or three short answers: a note, a heading, a switch, a number and `adds` are not drawn there. Absent: a sheet. */
  place?: "keys";
  /** A number to change by one, between two keys over the rows. The question stays open. `usual` stands under the number. `words`: the two keys and the
   *  number with their unit; without them "−1", the number and "+1". */
  stepper?: { label: string; value: number; min: number; max: number; usual: string; answer: (value: number) => PhoneAnswer; words?: { less: string; value: string; more: string } };
  /** A row that records an entry of its own, after the one this is about. It closes the question. `asks` false: nothing is asked about the new entry.
   *  Give the event the time it has to have (`at`): without one it gets the time of the press. It corrects nothing, so the question stays open when
   *  another entry comes after its own: give it no rows, switches or number beside this. It is offered only while nobody else has recorded the
   *  same (`SkinDefV3.phoneAddsTo`), and recorded only then: the pad says when it was not. */
  adds?: { label: string; event: TapEvent; asks: boolean };
  /** What is asked after *skip*. Asked again with every answer given there, and with the match, as `phoneFollowUp` is. Absent, or null: the entry goes. */
  afterSkip?: (payload: Record<string, unknown>, view: PadHostView) => PhoneFollowUp | null;
}

/** The first question about an entry. Null: none, and *Add detail* opens the wide pad's panel. `"nothing"`: not that panel either
 *  (`SkinDefV3.phoneAsksNothing`, `phoneAskedBefore`). */
export type PhoneAsks = PhoneFollowUp | "nothing" | null;

export interface PhoneBoardSpec {
  board: PhoneInningsBoard | PhoneHalvesBoard | PhoneClockBoard | PhoneKicksBoard | PhoneSquaresBoard | PhoneChoicesBoard;
  rows: readonly PhoneRow[];
  /** Under the bottom row, small: why a key of it is off. Give `""` from the start where there can be something to say later: it keeps the room, and no key
   *  moves then. */
  note?: string;
  /** Where Undo sits: a key in `rows`, or beside the last-tap line. */
  undo: "key" | "line";
  question: PhoneQuestion | null;
  /** Slots only the phone asks about, beside the skin's `context()`: one of those is a strip over the desktop pad. A pick for one is in
   *  `view.contextOverrides` like any other, for as long as the skin's `contextOverridesSurvive` says. */
  context?: ContextStripSpec;
  /** By slot id: the only people a context slot may offer here, where the slot's own list has names the next entry would be refused for. */
  candidates?: Readonly<Record<string, readonly string[]>>;
  /** Ids of tiles that wait for the question's answer although the desktop pad lets them through. */
  waiting?: readonly string[];
  result: string | null;
  /** After it, on the same line: how each period ended, "7–6(5)". No line ends inside one of them. */
  resultScores?: readonly string[];
  /** A second line under the result. */
  resultNote?: string;
  /** The last entry in the line beside Undo, where the history's own sentence is too long for it. What must not be cut off comes first. */
  last?: string;
  /** Rows More shows beside tiles and engine actions: a pick that is not a tile, or a question of the pad's own to answer again. That
   *  one records nothing and can be closed without an answer. The skin gives it only while an answer still counts. `means`: as a tile's. */
  extraActions: readonly ({ id: string; label: string; means?: string } & ({ select: { slotId: string; personId: string } } | { question: PhoneQuestion }))[];
  players: readonly { heading: string; people: readonly PhonePerson[] }[] | null;
  /** More's first rows, in this order. Under them comes whatever no key and no row covers. */
  more?: readonly PhoneBoardKey[];
  /** Tile ids and engine event types that cannot be used now, for a lasting reason: no key, and no row in More. */
  hidden?: readonly string[];
  /**
   * Sheets only the phone opens, by key. An open one closes when its key is no longer here.
   *
   * `at` is the clock when the key was pressed, raised to the `seed` of the skin's `clock(view)` as every stamp is; undefined without a clock, before its first start,
   * and once that period is over. Put it in the payload: without one the entry is stamped when it is confirmed.
   *
   * Never put these in the skin's `sheets()`: a sheet there takes its entry out of the desktop's More (`dedicatedEventTypes`).
   */
  sheets?: (at: GameTimeStamp | undefined) => Readonly<Record<string, GuidedSheetSpec>>;
  /** Engine event types this board records now although the engine's pad spec offers them in another part of the match only. The engine has to take them
   *  now: the skin's test records one of each. */
  records?: readonly string[];
}
