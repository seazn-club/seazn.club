// The answers of a question that stands where the keys are (`PhoneFollowUp.place`). Its title and the way out are in the last-tap line above it
// (phone-pad.tsx), so nothing of the board is covered.
import type { CSSProperties, ReactNode, Ref } from "react";
import { fitLetters } from "./halves-board";
import type { PhoneAnswer, PhoneFollowUp } from "./types";

/** The letters of the longer line, when it is broken into two where that leaves the lines most alike. */
const inTwoLines = (label: string): number => Math.min(label.length, ...[...label.matchAll(/[ -]/g)].map(({ index }) => Math.max(index + 1, label.length - index - 1)));

export function AnswerRow({
  spec,
  covered,
  className,
  style,
  keyClass,
  rowRef,
  onAnswer,
}: {
  spec: PhoneFollowUp;
  /** A sheet is open, so nothing here may act. */
  covered: boolean;
  /** The frame's own for a row of keys: the edges, and how high and how round a key is. */
  className: string;
  style: CSSProperties | undefined;
  keyClass: string;
  rowRef: Ref<HTMLDivElement>;
  onAnswer: (answer: PhoneAnswer) => void;
}): ReactNode {
  const rows = spec.groups.flatMap((group) => group.rows);
  return (
    <div ref={rowRef} role="group" aria-label={spec.title} data-role="phone-answers" style={style} className={className}>
      <div className="grid gap-[var(--phone-key-gap,8px)]" style={{ gridTemplateColumns: `repeat(${rows.length}, minmax(0, 1fr))` }}>
        {rows.map(({ id, label, blocked, answer }) => (
          <button key={id} type="button" data-answer={id} disabled={covered || blocked !== undefined} onClick={() => onAnswer(answer)} className={keyClass}>
            {/* A name can be as long as it likes: it is in smaller letters before it takes a third line. A line is lower than its "g", so the last one has
                room below that moves nothing. */}
            <span className="w-full min-w-0 [container-type:inline-size]">
              <span className="-mb-[0.15em] line-clamp-3 break-words pb-[0.15em]" style={{ fontSize: fitLetters(inTwoLines(label), 13, 18) }}>{label}</span>
            </span>
          </button>
        ))}
      </div>
    </div>
  );
}
