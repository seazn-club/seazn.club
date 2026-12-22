"use client";

// The Players sheet: the picks the next entry will carry, then everybody the board knows about, in the groups the skin gives.
import type { ReactNode } from "react";
import type { PhoneBoardSpec } from "./types";

export function PlayersSheet({ groups, picks, close }: { groups: NonNullable<PhoneBoardSpec["players"]>; picks: ReactNode; close: ReactNode }): ReactNode {
  return (
    <div data-role="phone-players" className="flex flex-col gap-4 px-3.5 pb-3.5 pt-2">
      {picks !== false && <div className="phone-borrowed">{picks}</div>}
      {groups.map(({ heading, people }) => (
        <section key={heading}>
          <h3 className="text-sm text-phone-line">{heading}</h3>
          <ul className="divide-y divide-phone-rule">
            {people.map(({ id, name, figures, mark }) => (
              <li key={id} aria-current={mark === "on" ? "true" : undefined} className={`flex min-w-0 items-baseline justify-between gap-3 py-2 font-phone text-lg font-semibold leading-6 ${mark === "on" ? "text-phone-led" : ""}`}>
                <span className="min-w-0 break-words">{name}</span>
                <span className="shrink-0 tabular-nums text-phone-ink-2">{figures}</span>
              </li>
            ))}
          </ul>
        </section>
      ))}
      {close}
    </div>
  );
}
