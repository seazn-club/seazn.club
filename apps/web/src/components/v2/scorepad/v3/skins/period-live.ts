// v3/skins/period-live.ts — what is true NOW in a match of a period sport: the moment everything is judged at, the break, the
// running cards or penalties, the strength, and which of them a scorer can end. Pure, and it names no sport.
//
// Why the folded state alone does not say it: the engine lets a card go at the next entry with a time or at a whistle, so between
// two entries it still holds one whose time is up. Here everything is judged at the clock's time. No rule is typed: when a card ends
// comes from the state, the strength from the module's own `summary`, the periods from its `playPhases`.
//
// The capture app's `periodSuspensionSheet.ts` is the model for `endRows`.
//
// FOR WHOEVER DRAWS FROM THIS. Never use `RunningCard.id` as the id of a tile or a row, or in the DOM: the phone pad writes a
// tile's id into the page, where analytics can read it, and this one holds a player's id. And a result screen has to leave the
// cards and the strength out itself: after the match a card for good is still here, and its team still one short.
import { gameTimeOf } from "@seazn/engine/core";
import type { AnySportModule } from "@seazn/engine/sport";
import type { GameTimeShape } from "@/lib/period-clock";
import { foldClient } from "../../module-client";
import type { PadHostView } from "../types";
import {
  SHOOTOUT_PHASE,
  asCfg,
  asState,
  asSummary,
  isPlayPhaseToken,
  readPhase,
  showsTimeLeft,
  standingOf,
  whistleAt,
  type PeriodEventTypes,
  type Side,
} from "./period-shared";
import { periodLengths, timeLeft } from "./period-time";

export type PeriodModule = Pick<AnySportModule, "summary" | "playPhases">;

export interface RunningCard {
  /** No other card has it, and the card keeps it when the list changes. It holds the player's id: a React key and nothing else, never
   *  in the page or a log. */
  readonly id: string;
  readonly side: Side;
  readonly classKey: string;
  readonly person: string | null;
  /** For the rest of the match. */
  readonly permanent: boolean;
  /** Seconds. Null: no time to show. */
  readonly left: number | null;
}

/**
 * The moment everything is judged at: the clock's time, never before the newest entry of the period. In a break the newest time in
 * the period that comes, or its 0:00 (O2). The shoot-out has no clock: always its own 0:00, where a card that leaves the team short
 * is over as it is given.
 *
 * Null where a card's time left can not be shown, by the rule the strip of the pad from 768 up asks too (`showsTimeLeft`): no clock
 * entry with a time stands in the match (R1), play is on in a period nobody has read a clock in, outside play, and after a whistle
 * is taken back while an entry of that break still stands. A card can be over then too: `heldCards`.
 */
export function nowOf(view: PadHostView): GameTimeShape | null {
  if (readPhase(view.state) === SHOOTOUT_PHASE) return { period: SHOOTOUT_PHASE, elapsed: 0 };
  // The time a whistle blown now would get is this moment exactly.
  return showsTimeLeft(view) ? (whistleAt(view) ?? null) : null;
}

/**
 * The phase just ended, while the break after it lasts; else null. The engine has no phase for a break. It lasts from the newest
 * standing whistle until the clock is started or a goal is scored, whichever comes first: the goal is for the scorer who never
 * uses the clock. A card, a set piece, a substitution and a corrected clock happen in a break and do not end it.
 *
 * Which period such an entry is of, its own time says, wherever it stands. One of the period that comes can stand before the whistle,
 * when the whistle was taken back and given again; one of the period that ended can stand after it, when another device saved it late.
 * Without a time it is of the period it was saved in.
 *
 * NOT WHERE A NEW CARD GETS ITS TIME. In a match without a clock, a corner, a shot or a card's end recorded first in the break leaves
 * this at "break", and the next card is saved without a time. And after a Start is taken back this says break while the pad's clock
 * counts on. A sentence such as "Its time starts with the next period" has to ask `suspensionStamp`.
 */
export function breakAfter(view: PadHostView, types: PeriodEventTypes, order: readonly string[]): string | null {
  const phase = readPhase(view.state);
  if (!isPlayPhaseToken(phase)) return null;
  const standing = standingOf(view);
  const whistle = standing.findLastIndex(({ type }) => type === types.advance);
  if (whistle < 0) return null;
  const playing = standing.some(
    ({ type, payload }, place) =>
      (type === types.goal || (type === types.clock && (payload as { running?: unknown } | null)?.running === true)) &&
      (gameTimeOf(payload)?.period ?? (place > whistle ? phase : null)) === phase,
  );
  return playing ? null : (order[order.indexOf(phase) - 1] ?? null);
}

/** As the engine keeps it. `servedBy`: who sits it out in its player's place. */
export type Suspension = NonNullable<ReturnType<typeof asState>["suspensions"]>[number] & { servedBy?: string };

/** A card the engine holds, in the engine's order: the order it looks for one to end in. */
interface Held {
  readonly suspension: Suspension;
  readonly card: RunningCard;
  /** Its time is up. The engine lets it go at its next entry with a time, but a substitution's time is not one of those. */
  readonly over: boolean;
  /** For the order on the board, compared from the left: for good or not, the phase it ends in, the second. */
  readonly ends: readonly number[];
}

function heldCards(view: PadHostView, module: PeriodModule, now: GameTimeShape | null): readonly Held[] {
  const order = module.playPhases?.(view.cfg) ?? [];
  const lengths = periodLengths(view.cfg, order);
  // Nobody can say how much time is left, and still an entry can say how far play is at least. Never the pad's own clock: nobody has read it.
  const played = now ?? whistleAt(view, undefined);
  const twins = new Map<string, number>();
  return (asState(view.state).suspensions ?? []).flatMap((suspension) => {
    const { side, classKey, person = null, permanent = false, startedAt, minutes, expiresAt } = suspension;
    if ((side !== "home" && side !== "away") || classKey === undefined) return [];
    // Of a card given after the clock ran past the period's length this is more than its minutes: that is when the engine ends it.
    const left = played === undefined ? null : timeLeft(expiresAt, played, order, lengths);
    // Two cards of one class without a player differ in when they started and in minutes changed by hand. Where those are the same
    // too, nobody can tell them apart. Not `expiresAt`: a goal can move it.
    const kind = [side, classKey, person ?? "", startedAt?.period ?? "", startedAt?.elapsed ?? "", minutes ?? ""].join(":");
    const twin = twins.get(kind) ?? 0;
    twins.set(kind, twin + 1);
    const due = expiresAt === undefined ? -1 : order.indexOf(expiresAt.period);
    return {
      suspension,
      card: { id: `${kind}:${twin}`, side, classKey, person, permanent, left: permanent || now === null ? null : left },
      over: left === 0,
      ends: [permanent ? 1 : 0, due < 0 ? order.length : due, expiresAt?.elapsed ?? 0],
    };
  });
}

/** The cards that still run at `now`. The first to end first, then those with no time, then those for the rest of the match. */
export function runningCards(view: PadHostView, module: PeriodModule, now: GameTimeShape | null): readonly RunningCard[] {
  return heldCards(view, module, now)
    .filter(({ over }) => !over)
    .sort((a, b) => a.ends.map((n, i) => n - b.ends[i]!).find((difference) => difference !== 0) ?? 0)
    .map(({ card }) => card);
}

/** Players on the field or the ice at `now`, from the module's own `summary`, asked about a state without the cards that are over
 *  (B6). Null: nobody is short. */
export function strengthNow(view: PadHostView, module: PeriodModule, now: GameTimeShape | null): { home: number; away: number } | null {
  const suspensions = heldCards(view, module, now)
    .filter(({ over }) => !over)
    .map(({ suspension }) => suspension);
  // No card, so nobody is short; and a pad that has folded nothing yet has no state to ask about.
  if (suspensions.length === 0) return null;
  const strength = asSummary(module.summary({ ...asState(view.state), suspensions })).detail?.strength;
  const [, home, away] = /^(\d+)v(\d+)$/.exec(strength ?? "") ?? [];
  return home === undefined || away === undefined ? null : { home: Number(home), away: Number(away) };
}

/**
 * The cards that still had time left when play ended, for a sport that keeps their players out of the shoot-out. The state no longer has them: the engine
 * clears every card with a time at the last whistle. So the match up to that whistle is folded again, and the engine says which were over by then, by a goal
 * or by hand. Nobody can say it of a card without a time, so none of those is here. `whistle`: the engine's name for the entry that ends a period.
 */
export function unservedCards(view: PadHostView, module: AnySportModule, whistle: string): readonly Suspension[] {
  const standing = standingOf(view);
  const last = standing.findLastIndex(({ type }) => type === whistle);
  if (last < 0 || view.lineups === undefined) return [];
  const state = foldClient(module, view.cfg, view.lineups, standing.slice(0, last));
  // The end of that period, whatever the clock said at the whistle: a card that was to end inside it is over.
  return heldCards({ ...view, state }, module, { period: readPhase(state), elapsed: Infinity })
    .filter(({ card, over }) => !over && card.left !== null)
    .map(({ suspension }) => suspension);
}

/** A running card the scorer may end. `blockedBy`: the engine would end that one instead, so it has to go first. `again`: one whose
 *  time is up stands before it and takes the first tap, so this one may need a second. */
export interface EndRow {
  readonly card: RunningCard;
  readonly blockedBy: RunningCard | null;
  readonly again: boolean;
}

/** One class, and one player or none: an entry that ends one cannot tell the two apart. */
const same = (one: RunningCard, other: RunningCard): boolean => one.classKey === other.classKey && one.person === other.person;

/** Whether the engine would take `other` for the entry that ends `card`: one that names no player fits any of its class. */
const fits = (card: RunningCard, other: RunningCard): boolean => (card.person === null ? card.classKey === other.classKey : same(card, other));

/**
 * R4. One row per running card of a side that a scorer may end, the same ones once, in the engine's order. The engine ends the
 * first that fits. It still holds a card whose time is up: that one has no row and blocks none, but it takes the first tap.
 */
export function endRows(view: PadHostView, side: Side, module: PeriodModule, now: GameTimeShape | null): readonly EndRow[] {
  const held = heldCards(view, module, now).filter(({ card }) => card.side === side && !card.permanent);
  const running = held.filter(({ over }) => !over).map(({ card }) => card);
  return running
    .filter((card, index) => running.findIndex((other) => same(card, other)) === index)
    .map((card) => {
      const first = running.find((other) => fits(card, other)) ?? card;
      return {
        card,
        blockedBy: same(first, card) ? null : first,
        again: held.find(({ card: other }) => fits(card, other))?.over === true,
      };
    });
}

/** The minutes for a card's entry: only a number that is not the class's own, because the engine takes a sent one over it, a wrong
 *  one too. A class without minutes never gets any: they would end a card that is for the rest of the match. */
export function awardedMinutes(cfg: unknown, classKey: string, chosen: number | null): { minutes?: number } {
  const own = asCfg(cfg).suspensions?.classes?.[classKey]?.minutes;
  return typeof own !== "number" || chosen === null || chosen === own ? {} : { minutes: chosen };
}
