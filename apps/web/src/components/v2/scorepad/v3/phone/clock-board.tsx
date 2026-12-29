"use client";

// The board of a sport with a clock and a team on each side of it: the time over the key that starts and stops it, and a column for each team with its
// keys in it. It draws plain data and knows no rule and no sport's words. Every height here is in fit-clock-board.ts, which also says what is left for
// the tall key, the one part that gives way on a short screen.
import type { CSSProperties, ReactNode } from "react";
import { ArrowLeftRight, Pause, Play } from "lucide-react";
import type { TFn } from "../context-strip";
import { CLOCK_TOP, CLOCK_WORDS, columnHead, columnMin, columnParts, faceFontSize, GOAL_MIN, nameLetters, type ClockBoardFit, type ColumnParts } from "./fit-clock-board";
import { PhoneCard } from "./phone-card";
import type { PhoneBoardKey, PhoneClockBoard, PhoneClockControls, PhoneClockFace, PhoneColumn, PhoneMark } from "./types";

/** The space at the sides of this board, of the last-tap line and of the keys under it. Smaller where the small keys would be under 44 px wide. */
export const CLOCK_BOARD_EDGE = "px-3 [@media(max-width:359px)]:px-2 [@media(max-height:600px)]:px-2";

export const FIGURES = { fontVariantNumeric: "tabular-nums" } as const;
/** `opacity-40` is for a key that is off, and not for one that is only under a sheet. */
export const KEY = "relative flex min-w-0 items-center justify-center text-center font-phone transition-colors disabled:cursor-not-allowed";
/** Room for the tail of a "g" under the last line, which the clamp would cut off. It takes none in the layout. */
export const TAIL = "-mb-0.5 box-content pb-0.5";
export const faded = (off: boolean) => (off ? "opacity-40" : "");
/** The coloured edge that tells the two teams apart. */
export const EDGE: Record<PhoneColumn["side"], string> = { home: "border-phone-home", away: "border-phone-away" };

/** Drawn one way and read out another. The parent is `relative`: the hidden words are placed in it. */
export function Said({ text, says, className }: { text: ReactNode; says: string; className?: string }): ReactNode {
  return (
    <>
      <span aria-hidden className={className}>{text}</span>
      <span className="sr-only">{says}</span>
    </>
  );
}

type Strengths = NonNullable<PhoneClockFace["beside"]>;
/** The words as they are, with each team's number in its own colour. Words that do not have the two in this order keep one colour. */
function numbersOf({ home, away, coloured, says }: Strengths): ReactNode {
  const [first, last] = [says.indexOf(home), says.lastIndexOf(away)];
  if (!coloured || first < 0 || last < first + home.length) return says;
  return (
    <>
      {says.slice(0, first)}
      <span className="text-phone-home">{home}</span>
      {says.slice(first + home.length, last)}
      <span className="text-phone-away">{away}</span>
      {says.slice(last + away.length)}
    </>
  );
}

function Clock({ face, fit, clock, covered, t }: { face: PhoneClockFace; fit: ClockBoardFit; clock: PhoneClockControls | null; covered: boolean; t: TFn }): ReactNode {
  const running = clock?.running === true;
  const text = face.shown ?? face.face(clock?.read().elapsed ?? 0);
  const paused = clock !== null && !running && face.started && face.button !== null && face.shown === null;
  const Icon = running ? Pause : Play;
  const beside = fit.buttonBeside;
  // Beside its key the clock is 180 px wide on the narrowest phone, too little for the words, the tag and this. Under the key there is room.
  const underKey = beside && face.button !== null;
  const label = face.button === null ? "" : running ? face.button.running : face.button.stopped;
  const strengths = face.beside !== undefined && (
    <span data-role="phone-clock-beside" className={`whitespace-nowrap font-phone text-base font-bold tabular-nums text-phone-ink ${underKey ? "absolute bottom-0 left-full w-[118px] text-center leading-[19px]" : "shrink-0"}`} style={underKey ? { marginLeft: fit.gap } : undefined}>
      {numbersOf(face.beside)}
    </span>
  );
  return (
    <div data-role="phone-clock" role="group" aria-label={t("scorepad.clock.label")} className={`flex flex-[1_0_auto] ${beside ? "items-center" : "flex-col justify-center text-center"}`} style={{ gap: fit.gap, paddingTop: CLOCK_TOP }}>
      <div className={`relative min-w-0 ${beside ? "flex-1" : ""}`}>
        <div className="[container-type:inline-size]">
          <p data-role="phone-clock-digits" className={`whitespace-nowrap font-phone font-bold ${paused ? "text-phone-ink-2" : "text-phone-led"}`} style={{ ...FIGURES, fontSize: faceFontSize(text, fit.digits), lineHeight: `${fit.digits}px` }}>
            {text}
          </p>
        </div>
        <div className={`flex min-w-0 items-center gap-2 text-phone-ink-2 ${beside ? "" : "justify-center"}`} style={{ height: CLOCK_WORDS }}>
          <span data-role="phone-clock-words" className={`${TAIL} line-clamp-2 min-w-0 break-words leading-[14px] ${beside && face.words.length > 12 ? "text-[13px]" : "text-[15px]"}`}>
            {face.words}
          </span>
          {paused && <span className="shrink-0 rounded-md border-[1.5px] border-phone-led px-[7px] font-phone text-[15px] font-semibold leading-[19px] text-phone-led">{t("pad.phone.clock.paused")}</span>}
          {strengths}
        </div>
      </div>
      {face.button !== null && (
        <button
          type="button"
          data-role="phone-clock-toggle"
          data-key="clock"
          disabled={covered || clock === null}
          onClick={clock?.onToggle}
          className={`${KEY} gap-2 rounded-xl bg-phone-led px-2 font-bold leading-none text-phone-ground active:enabled:opacity-80 ${!beside ? "w-full text-xl" : label.length > 12 ? "w-[118px] shrink-0 text-[15px]" : "w-[118px] shrink-0 text-lg"} ${faded(clock === null)}`}
          style={{ height: fit.bottom }}
        >
          <Icon aria-hidden size={18} fill="currentColor" className="shrink-0" />
          <span className="min-w-0 break-words">{label}</span>
        </button>
      )}
    </div>
  );
}

/** A mark as short as a shirt number never gives way to the ones beside it: "#…" says nothing. */
const SHORT_MARK = 3;
const shortOr = (text: string) => (text.length <= SHORT_MARK ? "shrink-0" : "min-w-0 truncate");
const mark = (one: PhoneMark, index: number): ReactNode => {
  const { look, text, says } = one;
  if (one.time !== undefined || one.shape !== undefined || look === "advisory") return <TimedMark key={index} {...one} />;
  return look === "plain" ? (
    <Said key={index} text={text} says={says} className={`${shortOr(text)} text-phone-led`} />
  ) : (
    <span key={index} className="flex shrink-0 items-center gap-1">
      <PhoneCard look={look} className="h-[15px] w-[11px]" />
      <Said text={text} says={says} />
    </span>
  );
};

/** A mark with its time, or on a line of its own: what is too long gives way, and the time never does. */
function TimedMark({ look, shape, text, time, says }: PhoneMark): ReactNode {
  return (
    <span className={`flex min-w-0 items-center gap-1.5 ${look === "plain" ? "text-phone-led" : ""}`.trimEnd()}>
      {look !== "plain" && <PhoneCard look={look} shape={shape} className={shape === undefined ? "h-3.5 w-2.5" : "size-3.5"} />}
      {text !== "" && <span aria-hidden className={shortOr(text)}>{text}</span>}
      {time !== undefined && <span aria-hidden className="shrink-0 tabular-nums">{time}</span>}
      <span className="sr-only">{says}</span>
    </span>
  );
}

/** Who is off now. Its lines are there with nobody on them. */
function Running({ running: { lines, rest }, height }: { running: NonNullable<PhoneColumn["running"]>; height: number }): ReactNode {
  const line = height / 2;
  return (
    <div data-role="phone-running" className="relative shrink-0 overflow-hidden font-phone font-semibold leading-none" style={{ height }}>
      {lines.map((one, index) => (
        <p key={index} className="flex min-w-0 items-center gap-1.5" style={{ height: line, fontSize: Math.min(16, line) }}>
          {one !== null && <TimedMark {...one} />}
          {index === 1 && rest !== null && <span className="shrink-0 text-phone-ink-2">{rest}</span>}
        </p>
      ))}
    </div>
  );
}
const NOBODY_OFF = { lines: [null, null], rest: null } as const;

interface Press {
  /** A sheet is open, so nothing here may act. */
  covered: boolean;
  /** This key cannot be pressed now, whatever is over the board. */
  off: (key: PhoneBoardKey) => boolean;
  onPress: (key: PhoneBoardKey) => void;
}

/** The widest a letter is on average in a word of this type at 15 px. */
const LETTER = 6.6;
/** What a word may take in one of so many small keys on the narrowest phone: a column is 139 px inside there, with 3 px between two keys, and a key has
 *  an edge of 1.5 px and 3 px free at each side. */
const roomForWord = (keys: number) => (139 - 3 * (keys - 1)) / keys - 2 * (1.5 + 3);
/** The words of one row are one size. It is smaller on a narrow phone when the longest of them would touch the edge of its key. */
function lettersOf(small: PhoneColumn["small"]): string {
  const words = small.flatMap((place) => (place === null || place.mark !== undefined ? [] : place.label.split(" ")));
  return Math.max(0, ...words.map(({ length }) => length)) * LETTER > roomForWord(small.length) ? "[@media(max-width:374px)]:text-[13px]" : "";
}

function SmallKey({ place, height, letters, covered, off, onPress }: Press & { place: PhoneBoardKey | null; height: number; letters: string }): ReactNode {
  if (place === null) return <span aria-hidden style={{ height }} />;
  const { id, label, says, mark: card, glyph } = place;
  return (
    <button type="button" data-key={id} disabled={covered || off(place)} onClick={() => onPress(place)} style={{ height }} className={`${KEY} flex-col gap-[3px] rounded-xl border-[1.5px] border-phone-line text-[15px] font-semibold leading-none active:enabled:bg-phone-press ${faded(off(place))}`}>
      {card !== undefined ? <PhoneCard look={card} says={says} className="h-[27px] w-5" /> : (
        <>
          {glyph === "swap" && <ArrowLeftRight aria-hidden size={18} className="-my-0.5 shrink-0" />}
          <Said text={label} says={says} className={`${TAIL} line-clamp-2 max-w-full break-words ${letters}`} />
        </>
      )}
    </button>
  );
}

function Column({ column, parts, nameLines, has, covered, off, onPress }: Press & { column: PhoneColumn; parts: ColumnParts; nameLines: ClockBoardFit["nameLines"]; has: { small: boolean; note: boolean; running: boolean } }): ReactNode {
  const { side, name, score, marks, main, small, note, running = NOBODY_OFF } = column;
  const tall: CSSProperties = { flex: "0 1 min(41vw, 176px)", minHeight: GOAL_MIN };
  const figure = (
    <span data-role="phone-score" className="text-[length:min(66cqh,70cqw)] leading-[0.95]" style={FIGURES}>
      {score}
    </span>
  );
  const inside = "flex min-h-0 w-full flex-col items-center justify-center self-stretch [container-type:size]";
  const letters = nameLetters(name.length, parts.name);
  const smallLetters = lettersOf(small);
  return (
    <div
      role="group"
      aria-label={name}
      data-role="phone-column"
      data-side={side}
      className={`flex min-w-0 flex-1 basis-0 flex-col rounded-[14px] bg-phone-surface px-2 [@media(max-width:359px)]:px-[5px] ${EDGE[side]}`}
      style={{ borderTopWidth: parts.edge, paddingTop: parts.top, paddingBottom: parts.bottom, gap: parts.gap }}
    >
      <p data-role="phone-column-name" className={`${TAIL} shrink-0 break-words font-phone font-semibold ${nameLines === 1 ? "line-clamp-1" : "line-clamp-2"}`} style={{ height: parts.name, fontSize: letters.size, lineHeight: `${letters.line}px` }}>
        {name}
      </p>
      {has.running ? (
        <Running running={running} height={parts.marks} />
      ) : (
        <p data-role="phone-marks" className="relative flex min-w-0 shrink-0 items-center gap-2 overflow-hidden font-phone text-base font-semibold leading-none" style={{ height: parts.marks }}>
          {marks.map(mark)}
        </p>
      )}
      {main === null ? (
        <div className="flex rounded-xl border-[1.5px] border-phone-rule font-phone font-bold text-phone-led" style={tall}>
          <span className={inside}>{figure}</span>
        </div>
      ) : (
        <button type="button" data-key={main.id} disabled={covered || off(main)} onClick={() => onPress(main)} style={tall} className={`${KEY} w-full rounded-xl bg-phone-led font-bold text-phone-ground active:enabled:opacity-80 ${faded(off(main))}`}>
          <span className={inside}>
            {figure}{" "}
            <Said text={main.label} says={main.says} className="max-w-full truncate text-[length:max(16px,13cqh)] leading-[1.1]" />
          </span>
        </button>
      )}
      {has.small && (
        <div data-role="phone-small" className="grid shrink-0 gap-[5px] [@media(max-width:359px)]:gap-[3px]" style={{ height: parts.small, gridTemplateColumns: `repeat(${Math.max(1, small.length)}, minmax(0, 1fr))` }}>
          {small.map((place, index) => (
            <SmallKey key={place?.id ?? index} place={place} height={parts.small} letters={smallLetters} covered={covered} off={off} onPress={onPress} />
          ))}
        </div>
      )}
      {has.note && (
        <p data-role="phone-note" className="shrink-0 truncate text-[13px] text-phone-ink-2" style={{ height: parts.note, lineHeight: `${parts.note}px` }}>
          {note}
        </p>
      )}
    </div>
  );
}

export function ClockBoard({
  board: { clock: face, columns },
  fit,
  clock,
  result,
  notice,
  t,
  ...press
}: Press & {
  board: PhoneClockBoard;
  fit: ClockBoardFit;
  /** Null: the pad has no clock now. */
  clock: PhoneClockControls | null;
  /** The line that says how the match ended, once it has. */
  result: ReactNode;
  /** What lies under the clock (`PhoneNotice`), over the two names and their marks, where no key is. One of five lines or more reaches
   *  down over the top of the tall keys on a small screen: they stay where they are, and high enough to press. */
  notice?: ReactNode;
  t: TFn;
}): ReactNode {
  const has = { small: columns.some(({ small }) => small.length > 0), note: columns.some(({ note }) => note !== null), running: columns.some(({ running }) => running !== undefined) };
  const parts = columnParts(fit, has.running);
  return (
    <div className={`flex min-h-0 min-w-0 flex-1 flex-col ${CLOCK_BOARD_EDGE}`} style={{ gap: fit.gap }}>
      {result}
      <Clock face={face} fit={fit} clock={clock} covered={press.covered} t={t} />
      <div className="relative flex shrink" style={{ gap: fit.gap, minHeight: columnMin(parts, has) }}>
        {columns.map((column) => (
          <Column key={column.side} column={column} parts={parts} nameLines={fit.nameLines} has={has} {...press} />
        ))}
        {/* It takes the space under the clock as well, all but the last 2 px. */}
        <div style={{ top: 2 - fit.gap, height: columnHead(parts) + fit.gap - 2 }} className="absolute inset-x-0">{notice}</div>
      </div>
    </div>
  );
}
