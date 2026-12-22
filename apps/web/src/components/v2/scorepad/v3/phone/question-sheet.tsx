"use client";

// A question the pad asks by itself (`PhoneQuestion`), answered through the skin's own context slots. One slot with nobody marked: a tap
// on a name is the answer. Otherwise the picks are marked, and nothing is sent until the scorer confirms them. A name that may not
// be picked stays in the list with the reason. The pad's own Undo is covered while this is open, so the same Undo is on it.
import { useRef, useState, type ReactNode } from "react";
import { resolvePool, type PoolView, type TFn } from "../context-strip";
import type { ContextSlot } from "../types";
import { FOCUS_CLASS } from "./look";
import type { PhoneQuestion } from "./types";

const FOOT_BUTTON_CLASS = `min-h-12 min-w-0 rounded-xl border-2 px-3 text-base font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${FOCUS_CLASS}`;

export function QuestionSheet({
  question,
  slots,
  pool,
  personNames,
  figures,
  t,
  onSelect,
  onUndo,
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
  const pick = (personId: string) => {
    if (active === undefined) return;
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
      <div className="sticky -top-1 z-10 -mt-1 flex flex-col gap-3 rounded-t-2xl bg-white px-4 pb-3 pt-4">
        <h2 className="break-words text-lg font-semibold leading-snug text-slate-900">{question.title}</h2>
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
                className={`min-h-12 min-w-0 rounded-xl border-2 px-3 py-1 text-left transition-colors ${slot.id === activeId ? "border-violet-600 bg-violet-50" : "border-slate-200 bg-white active:bg-slate-100"} ${FOCUS_CLASS}`}
              >
                <span className="block truncate text-xs font-medium text-slate-600">{t(slot.label)}</span>
                <span className="block truncate text-sm font-semibold text-slate-900">{picks[slot.id] === undefined ? "–" : nameOf(picks[slot.id]!)}</span>
              </button>
            ))}
          </div>
        )}
      </div>
      {active !== undefined && (
        <ul className="flex flex-col gap-2 px-4">
          {offered(active).map((id) => {
            const reason = active.blocked?.[id];
            const place = slots.find((slot) => picks[slot.id] === id);
            const here = place?.id === active.id;
            const note = reason ?? (place === undefined ? figures.get(id) : t(place.label));
            return (
              <li key={id}>
                <button
                  type="button"
                  data-candidate-id={id}
                  {...(confirms ? { "aria-pressed": here } : {})}
                  disabled={reason !== undefined}
                  onClick={reason !== undefined ? undefined : () => pick(id)}
                  className={`flex min-h-12 w-full min-w-0 items-center justify-between gap-3 rounded-xl border-2 px-4 py-1.5 text-left transition-colors disabled:cursor-not-allowed disabled:border-slate-200 disabled:bg-slate-50 disabled:text-slate-500 ${here ? "border-violet-600 bg-violet-50 text-violet-900" : "border-slate-200 bg-white text-slate-900 active:bg-slate-100"} ${FOCUS_CLASS}`}
                >
                  <span className="min-w-0 break-words text-base font-medium">{nameOf(id)}</span>
                  {note !== undefined && note !== "" && (
                    <span className={`max-w-[45%] shrink-0 break-words text-right text-sm ${reason !== undefined ? "text-slate-600" : here ? "font-semibold" : "tabular-nums text-slate-600"}`}>{note}</span>
                  )}
                </button>
              </li>
            );
          })}
        </ul>
      )}
      <div className="sticky bottom-0 z-10 mt-3 flex gap-2 border-t border-slate-200 bg-white px-4 py-3">
        <button type="button" data-role="phone-question-undo" disabled={onUndo === null} onClick={onUndo ?? undefined} className={`${FOOT_BUTTON_CLASS} flex-1 border-slate-300 bg-slate-100 text-slate-700 active:bg-slate-200`}>
          {t("history.undo")}
        </button>
        {confirms && (
          <button
            type="button"
            data-role="phone-question-confirm"
            disabled={slots.some(({ id }) => picks[id] === undefined)}
            onClick={() => answer(picks)}
            className={`${FOOT_BUTTON_CLASS} flex-[2] border-violet-600 bg-violet-600 text-white active:bg-violet-700`}
          >
            {t("scorepad.action.confirm")}
          </button>
        )}
      </div>
    </div>
  );
}
