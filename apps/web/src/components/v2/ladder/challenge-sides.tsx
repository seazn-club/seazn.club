// The two of a challenge on an organiser's card: the one challenged on top, as they stand on the ladder.
import type { Speech } from "./words";

/** The tone of a chip that asks for the organiser. */
export const AMBER = "border border-amber-200 bg-amber-50 text-amber-800";

interface Seat {
  name: string | null;
  /** Null when they are not on the ladder any more. */
  rung: number | null;
}

export function ChallengeSides({ challenger, opponent, speech: { msg } }: { challenger: Seat; opponent: Seat; speech: Speech }) {
  const side = (seat: Seat, sends: boolean) => (
    <p className="flex min-w-0 items-baseline gap-3">
      <span className="w-6 shrink-0 text-center font-display text-base font-semibold tabular-nums text-purple-900">{seat.rung ?? "—"}</span>
      <span className="min-w-0 text-sm font-medium text-slate-900 [overflow-wrap:anywhere]">
        {seat.name ?? "—"}
        {sends && <span className="ml-2 text-xs font-normal text-slate-600">{msg("ladder.card.challenger")}</span>}
      </span>
    </p>
  );
  return (
    <div className="min-w-0 space-y-1">
      {side(opponent, false)}
      {side(challenger, true)}
    </div>
  );
}
