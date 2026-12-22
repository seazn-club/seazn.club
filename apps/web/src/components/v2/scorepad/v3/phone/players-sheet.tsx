"use client";

// The Players sheet: the picks the next entry will carry, then everybody the board knows about, in the groups the skin gives.
import type { ReactNode } from "react";
import type { PhoneBoardSpec } from "./types";

export function PlayersSheet({ groups, picks, close }: { groups: NonNullable<PhoneBoardSpec["players"]>; picks: ReactNode; close: ReactNode }): ReactNode {
  return (
    <div data-role="phone-players" className="flex flex-col gap-4 px-4 pb-4 pt-2">
      {picks}
      {groups.map(({ heading, people }) => (
        <section key={heading}>
          <h3 className="text-sm font-semibold text-slate-600">{heading}</h3>
          <ul className="divide-y divide-slate-200">
            {people.map(({ id, name, figures, mark }) => (
              <li key={id} aria-current={mark === "on" ? "true" : undefined} className={`flex min-w-0 items-baseline justify-between gap-3 py-2 text-base text-slate-900 ${mark === "on" ? "font-semibold" : ""}`}>
                <span className="min-w-0 break-words">{name}</span>
                <span className="shrink-0 text-sm tabular-nums text-slate-600">{figures}</span>
              </li>
            ))}
          </ul>
        </section>
      ))}
      {close}
    </div>
  );
}
