"use client";
// The matches of a quick match whose replays can be watched, one button each, above the video (owner 2026-12-28, option A): on the camera card
// and on the watch link. Only drawn when there are two or more. The parts of ONE match's replay are the player's own buttons.
import type { ReactNode } from "react";
import { FOCUS } from "./ghost-button";

export interface ReplayChoice {
  fixtureId: string;
  label: string;
}

/** A plain function, not a component: the caller's own tree holds it. `label` names the group. */
export function replayPicker({ choices, shown, label, onPick, className = "" }: {
  choices: readonly ReplayChoice[];
  shown: string | null;
  label: string;
  onPick: (fixtureId: string) => void;
  className?: string;
}): ReactNode {
  if (choices.length < 2) return null;
  return (
    <div role="group" aria-label={label} data-testid="qm-stream-replays" className={`flex min-w-0 flex-wrap gap-2 ${className}`}>
      {choices.map((c) => (
        <button
          key={c.fixtureId}
          type="button"
          aria-pressed={c.fixtureId === shown}
          onClick={() => onPick(c.fixtureId)}
          className={`min-h-11 min-w-0 max-w-full rounded-full border px-4 py-1.5 text-left text-sm font-semibold leading-snug [overflow-wrap:anywhere] ${FOCUS} ${
            c.fixtureId === shown ? "border-[color:var(--mk-lime)] bg-[color:var(--mk-lime)] text-night" : "border-[#4a3885] text-cream hover:border-cream"
          }`}
        >
          {c.label}
        </button>
      ))}
    </div>
  );
}
