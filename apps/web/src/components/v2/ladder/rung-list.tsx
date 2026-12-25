"use client";

// The rungs, top first: who is on each, who they are challenging or challenged by, and whether they are away or new (W7b T6). The console's panel
// hangs a menu on each row; the Standings tab draws the same list without one. A name wraps, never truncates.
import type { ReactNode } from "react";
import { useMsg } from "@/components/i18n/dict-provider";
import { CHIP_BASE, CHIP_STYLE } from "@/components/ui/status-chip-style";
import type { OrganiserLadder, OrganiserLadderRung } from "@/server/usecases/ladder";

export function RungList({ view, label, menuOf }: { view: OrganiserLadder; label: string; menuOf?: (rung: OrganiserLadderRung) => ReactNode }) {
  const msg = useMsg();
  const doing = (id: string): string[] =>
    view.challenges.flatMap(({ challenger, opponent }) => [
      ...(challenger.entrant_id === id && opponent.rung !== null ? [msg("ladder.row.challenging", { n: opponent.rung })] : []),
      ...(opponent.entrant_id === id && challenger.rung !== null ? [msg("ladder.row.challenged", { n: challenger.rung })] : []),
    ]);
  return (
    <ol role="list" aria-label={label} data-testid="ladder-rungs" className="divide-y divide-purple-50">
      {view.rungs.map((r) => (
        <li key={r.entrant_id} data-rung={r.rung} data-entrant={r.entrant_id} className="flex min-w-0 items-center gap-3 py-1 pl-3 pr-1 sm:pl-4">
          <span className="w-7 shrink-0 text-center font-display text-lg font-semibold tabular-nums text-purple-900">
            <span className="sr-only">{msg("ladder.rung", { n: r.rung })}</span>
            <span aria-hidden>{r.rung}</span>
          </span>
          <div className="flex min-h-11 min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-0.5 py-1.5">
            <span data-testid="ladder-name" className="min-w-0 text-sm font-medium text-slate-900 [overflow-wrap:anywhere]">
              {r.name}
            </span>
            {r.away && !view.finished && <span className={`${CHIP_BASE} ${CHIP_STYLE.draft}`}>{msg("ladder.away")}</span>}
            {r.newcomer && <span className={`${CHIP_BASE} ${CHIP_STYLE.registration}`}>{msg("ladder.new")}</span>}
            {doing(r.entrant_id).map((line) => (
              <span key={line} className="text-xs text-slate-600">
                {line}
              </span>
            ))}
          </div>
          {menuOf?.(r)}
        </li>
      ))}
    </ol>
  );
}
