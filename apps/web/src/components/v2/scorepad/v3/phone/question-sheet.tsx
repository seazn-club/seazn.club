"use client";

// A question the pad asks by itself (`PhoneQuestion`), answered through the skin's own context slots. One slot with nobody marked: a tap
// on a name is the answer. Otherwise the picks are marked, and nothing is sent until the scorer confirms them. A name that may not
// be picked stays in the list with the reason. The pad's own Undo is covered while this is open, so the same Undo is on it. A
// question the scorer opened, to pick somebody else, can be closed instead, and who is picked now is marked. Where nobody has to be
// picked, a tap on the marked name takes him off again: the answer is then `""`. The More key is covered
// too, and the way past the question (close the innings, score by the over) can be in More: so the pad's own question has a More.
import { useRef, useState, type ReactNode } from "react";
import { resolvePool, type PoolView, type TFn } from "../context-strip";
import type { ContextSlot } from "../types";
import { QuestionTitle } from "./question-title";
import type { PhoneQuestion } from "./types";

export function QuestionSheet({
  question,
  slots,
  pool,
  personNames,
  figures,
  t,
  onSelect,
  onUndo,
  onMore = null,
  onClose = null,
}: {
  question: PhoneQuestion;
  /** The slots the question names, in its order. */
  slots: readonly ContextSlot[];
  pool: PoolView;
  personNames: Readonly<Record<string, string>>;
  /** What the board knows of a person so far, shown beside the name. */
  figures: ReadonlyMap<string, string>;
  t: TFn;
  onSelect: (slotId: string, personId: string) => void;
  onUndo: (() => void) | null;
  /** Null when there is nothing in More. */
  onMore?: (() => void) | null;
  /** The scorer opened this himself. The sheet around it then has its title, and leaving it changes nothing. */
  onClose?: (() => void) | null;
}): ReactNode {
  const [marked, setMarked] = useState(question.preselect);
  // Who may be picked can change while this is open (another device). A mark on somebody who no longer may be is no pick.
  const offered = (slot: ContextSlot) => slot.candidates ?? resolvePool(slot, pool);
  const picks: Readonly<Record<string, string>> = Object.fromEntries(
    slots.flatMap((slot) => {
      const id = marked[slot.id];
      return id !== undefined && offered(slot).includes(id) && slot.blocked?.[id] === undefined ? [[slot.id, id]] : [];
    }),
  );
  const [activeId, setActiveId] = useState(slots[0]?.id);
  const active = slots.find(({ id }) => id === activeId);
  const several = slots.length > 1;
  const confirms = several || Object.keys(question.preselect).length > 0;
  const nameOf = (id: string) => personNames[id] ?? t("eventCopy.unknownPerson");

  // The sheet is gone once the pad has the answer. A second tap of a quick double can still come first, with the same answer.
  const answered = useRef<string | null>(null);
  const answer = (with_: Readonly<Record<string, string>>) => {
    const key = slots.map(({ id }) => with_[id]).join(" ");
    if (answered.current === key) return;
    answered.current = key;
    for (const { id } of slots) onSelect(id, with_[id]!);
  };
  /** He is picked now, and need not be. */
  const clears = (slot: ContextSlot, personId: string) => !confirms && !slot.required && slot.personId === personId;
  const pick = (personId: string) => {
    if (active === undefined) return;
    if (clears(active, personId)) {
      // Not with the second tap of the double that picked him.
      if (answered.current === null) answer({ [active.id]: "" });
      return;
    }
    if (!confirms) return answer({ [active.id]: personId });
    // Nobody is in two places: a name taken from another slot trades with the one it replaces.
    const from = slots.find(({ id }) => picks[id] === personId)?.id;
    const next: Record<string, string> = { ...picks };
    const replaced = next[active.id];
    if (from !== undefined && replaced !== undefined) next[from] = replaced;
    else if (from !== undefined) delete next[from];
    next[active.id] = personId;
    setMarked(next);
  };

  return (
    <div data-role="phone-question">
      {/* `-top-1 -mt-1`: over the sheet's own top padding, or the list shows in it. The corners are the sheet's. */}
      <div className={onClose === null ? "sticky -top-1 z-10 -mt-1 flex flex-col gap-2.5 rounded-t-[20px] bg-phone-raised px-3.5 pb-2.5 pt-4" : "pt-2"}>
        {onClose === null && <QuestionTitle title={question.title} onMore={onMore} t={t} />}
        {several && (
          <div role="group" aria-label={question.title} className="grid gap-2" style={{ gridTemplateColumns: `repeat(${slots.length}, minmax(0, 1fr))` }}>
            {slots.map((slot) => (
              <button
                key={slot.id}
                type="button"
                data-role="phone-question-slot"
                data-slot-id={slot.id}
                aria-pressed={slot.id === activeId}
                onClick={() => setActiveId(slot.id)}
                className={`min-h-[52px] min-w-0 rounded-xl border-[1.5px] px-3 py-1 text-left transition-colors active:bg-phone-press ${slot.id === activeId ? "border-phone-led bg-phone-rule" : "border-phone-line"}`}
              >
                <span className="block truncate text-[13px] leading-4 text-phone-ink-2">{t(slot.label)}</span>
                <span className="block truncate font-phone text-lg font-semibold leading-[22px]">{picks[slot.id] === undefined ? "–" : nameOf(picks[slot.id]!)}</span>
              </button>
            ))}
          </div>
        )}
      </div>
      {active !== undefined && (
        <ul className="flex flex-col gap-2 px-3.5">
          {offered(active).map((id) => {
            const reason = active.blocked?.[id];
            const place = slots.find((slot) => picks[slot.id] === id);
            const here = place?.id === active.id;
            const now = !confirms && reason === undefined && id === active.personId;
            const { lead, tag } = active.candidateMeta?.[id] ?? {};
            const note = reason ?? (now && clears(active, id) ? t("pad.phone.clearPick") : place === undefined ? (figures.get(id) ?? tag) : t(place.label));
            return (
              <li key={id}>
                <button
                  type="button"
                  data-candidate-id={id}
                  {...(confirms ? { "aria-pressed": here } : {})}
                  aria-current={now || undefined}
                  data-blocked={reason !== undefined || undefined}
                  disabled={reason !== undefined}
                  onClick={reason !== undefined ? undefined : () => pick(id)}
                  className={`phone-option flex w-full min-w-0 items-center justify-between gap-2.5 text-left transition-colors ${here || now ? "phone-chosen" : ""}`}
                >
                  <span className={lead === undefined ? "min-w-0 break-words" : "flex min-w-0 gap-2.5"}>
                    {/* The space is for a screen reader. */}
                    {lead !== undefined && <><span className={`min-w-[25px] shrink-0 tabular-nums ${here || now || reason !== undefined ? "" : "text-phone-led"}`}>{lead}</span>{" "}</>}
                    {lead === undefined ? nameOf(id) : <span className="min-w-0 break-words">{nameOf(id)}</span>}
                  </span>
                  {note !== undefined && note !== "" && <small className="shrink-0 break-words tabular-nums">{note}</small>}
                </button>
              </li>
            );
          })}
        </ul>
      )}
      <div className="sticky bottom-0 z-10 flex gap-2 bg-phone-raised px-3.5 py-2.5">
        {onClose === null ? (
          <button type="button" data-role="phone-question-undo" disabled={onUndo === null} onClick={onUndo ?? undefined} className="phone-option phone-quiet min-w-0 flex-1 transition-colors disabled:cursor-not-allowed disabled:opacity-40">
            {t("history.undo")}
          </button>
        ) : (
          <button type="button" data-role="phone-question-close" onClick={onClose} className="phone-option phone-quiet min-w-0 flex-1 transition-colors">
            {t("pad.recording.close")}
          </button>
        )}
        {confirms && (
          <button
            type="button"
            data-role="phone-question-confirm"
            disabled={slots.some(({ id }) => picks[id] === undefined)}
            onClick={() => answer(picks)}
            className="phone-option phone-chosen min-w-0 flex-[2] transition-colors disabled:cursor-not-allowed disabled:opacity-40"
          >
            {t("scorepad.action.confirm")}
          </button>
        )}
      </div>
    </div>
  );
}
