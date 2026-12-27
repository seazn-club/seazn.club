// The ladder's order, derived (RB7-D3): the starting order plus a replay of the
// confirmed events, in confirmation order. Pure: no database, no clock, and the
// inputs are never written to. Correcting a result (RB7-D4) is editing its event
// in place. A voided one keeps its row in the log and is not handed to the replay
// (the loader skips it). Then replay the whole log again.
// The starting order is handed in: building it (RB7-D6) is the caller's job.
// Rules: rulebook W7 (americano / mexicano / ladder) §10, rows RB7-D1…D5,
// D22…D25, D30, D31.

const LADDER_OUTCOMES = ["challenger", "defender", "draw"] as const;
export type LadderOutcome = (typeof LADDER_OUTCOMES)[number];

/** A confirmed challenge. A walkover is a result with a winner. */
export interface LadderResultEvent {
  kind: "result";
  challenger: string;
  defender: string;
  outcome: LadderOutcome;
}

/**
 * The organiser puts an entrant who is on the ladder on a rung (RB7-D23); a
 * newcomer joins first. `rung` is a 1-based whole number.
 */
export interface LadderPlaceEvent {
  kind: "place";
  entrant: string;
  rung: number;
}

/** A newcomer (RB7-D22) or a returning player (RB7-D25): the bottom rung. */
export interface LadderJoinEvent {
  kind: "join";
  entrant: string;
}

/** A leaver (RB7-D24): removed, and everyone below moves up one. */
export interface LadderLeaveEvent {
  kind: "leave";
  entrant: string;
}

export type LadderEvent =
  | LadderResultEvent
  | LadderPlaceEvent
  | LadderJoinEvent
  | LadderLeaveEvent;

/** The log or the starting order is malformed: no ladder can be read from it. */
export class LadderReplayError extends Error {
  override readonly name = "LadderReplayError";
}

/** The entrant's rung, 1 = top; null when they are not on the ladder. */
export function rungOf(order: readonly string[], entrant: string): number | null {
  const index = order.indexOf(entrant);
  return index === -1 ? null : index + 1;
}

/** The order after every event, rung 1 first: always a permutation of the live entrants (RB7-D30). */
export function replayLadder(
  startingOrder: readonly string[],
  events: readonly LadderEvent[],
): string[] {
  assertNoDuplicates(startingOrder);
  return events.reduce<string[]>(applyEvent, [...startingOrder]);
}

function applyEvent(order: string[], event: LadderEvent): string[] {
  switch (event.kind) {
    case "result":
      return applyResult(order, event);
    case "place":
      return applyPlace(order, event);
    case "join":
      return order.includes(event.entrant) ? order : [...order, event.entrant];
    case "leave":
      return order.filter((id) => id !== event.entrant);
    default:
      throw new LadderReplayError(
        `replayLadder: unknown event kind ${String((event as { kind?: unknown }).kind)}`,
      );
  }
}

/**
 * Leapfrog (RB7-D1): a challenger who wins from below takes the defender's rung,
 * and the defender and everyone between drop one. Nobody moves on a defender's
 * win (RB7-D2), on a draw (RB7-D31), when the challenger is already above the
 * defender (RB7-D5), or when either of them is no longer on the ladder.
 */
function applyResult(order: string[], event: LadderResultEvent): string[] {
  if (!LADDER_OUTCOMES.includes(event.outcome)) {
    throw new LadderReplayError(`replayLadder: unknown outcome ${String(event.outcome)}`);
  }
  if (event.outcome !== "challenger") return order;
  const from = rungOf(order, event.challenger);
  const to = rungOf(order, event.defender);
  if (from === null || to === null || from <= to) return order;
  return putOnRung(order, event.challenger, to);
}

/**
 * A placement moves somebody who is on the ladder and never adds anybody: a
 * leaver comes back only by joining (RB7-D25). The rung is checked first, so a
 * malformed event is refused even when it would have moved nobody.
 */
function applyPlace(order: string[], event: LadderPlaceEvent): string[] {
  if (!Number.isInteger(event.rung)) {
    throw new LadderReplayError(
      `replayLadder: rung must be a whole number, got ${String(event.rung)} (${typeof event.rung})`,
    );
  }
  if (!order.includes(event.entrant)) return order;
  return putOnRung(order, event.entrant, Math.min(Math.max(event.rung, 1), order.length));
}

/** Lift an entrant off the ladder and put them back on `rung`; everyone from that rung down shifts one. */
function putOnRung(order: string[], entrant: string, rung: number): string[] {
  const others = order.filter((id) => id !== entrant);
  return [...others.slice(0, rung - 1), entrant, ...others.slice(rung - 1)];
}

/** No event can add an entrant twice, so a clean start keeps RB7-D30 for the whole replay. */
function assertNoDuplicates(startingOrder: readonly string[]): void {
  const seen = new Set<string>();
  for (const id of startingOrder) {
    if (seen.has(id)) {
      throw new LadderReplayError(`replayLadder: duplicate entrant ${id} in the starting order`);
    }
    seen.add(id);
  }
}
