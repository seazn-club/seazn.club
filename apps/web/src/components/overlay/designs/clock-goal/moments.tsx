// Groups 1-2 G4a — the clock-and-goal MOMENT SLABS (football, hockey, ice hockey; mock v2 option A): a coloured word block
// (GOAL, YELLOW, PENALTY, PEN. CORNER, SCORED…), the SIDE's name and what happened under it, and the event's own time at the
// right end. Driven by the moment rules in `lib/overlay-moments.ts` (`goal`, `card`, `penalty`, `penaltyKick`, `shootoutKick`,
// `setPiece`): the design reads the moment the queue put on air and DRAWS it; it decides nothing about what airs.
//
// WHERE THE FACTS COME FROM. A moment carries `{kind, headline, line, tone, seq}` — enough for the legacy slab, not for this one,
// which names the SIDE and draws the TIME. Both ride the recent window (`frame.live.recent`): the event whose correction root
// is the moment's `seq` (`momentsFor` keys by `rootSeq ?? seq`), read for its side, its person, its time (`derived.minute` /
// `derived.periodTime`) and its suspension (`derived.suspensionMinutes`). An event the window no longer holds (the eight-event
// bound) draws the producer's own headline and line — the moment still airs, less the side and the time.
//
//   - R37: a side is named by `sideName` — a team in full, an individual or a pair initial + surname (a masked name whole);
//   - R22: a person on a slab is initial + surname (`drawnName`), a masked person as the consent layer made them;
//   - an own goal is CREDITED to the opponent of the side `payload.side` names (the striker's), so the slab names that side;
//   - R33 / R39: football and field hockey draw `{minute}'`, ice hockey `{period} {MM:SS}`.
//
// Hookless, like every design component: the queue's phase arrives as `frame.phase`, reduced motion as `frame.reducedMotion`
// (one class on the design's root — the same DOM, never removed content).
import type { CSSProperties, ReactNode } from "react";
import { GOAL_KIND_KEYS, type OverlayMoment } from "@/lib/overlay-moments";
import type { OverlayMsg } from "@/lib/overlay-model";
import type { RecentEvent } from "@/lib/overlay-recent-types";
import { disciplineLabel } from "@/lib/public-site";
import { OVERLAY_MOMENT_FOLD_MS } from "../../moment-timing";
import type { OverlayFrame } from "../types";
import { drawnName, sideName } from "../shared/names";
import { MatchWonView } from "./match-won";

/** The slab's colour family — one class per family, all defined in `clock-goal.css`. */
export type SlabColour = "lime" | "orange" | "yellow" | "green" | "red";

/** A card moment's colour by the kind the rule writes (`card.<colour|class>`): a yellow and a green are both `caution` to the
 *  queue, but the slab is the colour of the card in the referee's hand. `second_yellow` is a dismissal, red. */
const CARD_COLOUR: Readonly<Record<string, SlabColour>> = {
  green: "green",
  yellow: "yellow",
  red: "red",
  second_yellow: "red",
};

/** The slab's colour: a card by its own colour, otherwise by tone (`led` lime, `caution` orange, `dismissal` red). A scored
 *  attempt (a set piece or open-play penalty that went in) is lime — the outcome beats the kind's caution. */
export function slabColour(moment: OverlayMoment, event: RecentEvent | undefined): SlabColour {
  const base = baseKind(moment);
  if (base.startsWith("card.")) return CARD_COLOUR[base.slice("card.".length)] ?? (moment.tone === "dismissal" ? "red" : "orange");
  if (base === "setPiece" && event?.payload.outcome === "scored") return "lime";
  if (base === "shootoutKick") return event?.payload.scored === false ? "red" : "lime";
  return moment.tone === "dismissal" ? "red" : moment.tone === "caution" ? "orange" : "lime";
}

/** The moment's kind without the second beat's `.bis` (`doubleBeat` repeats a slab under `${kind}.bis`). */
const baseKind = (moment: OverlayMoment): string => moment.kind.replace(/\.bis$/, "");

/** The event a moment was raised by: the recent event whose correction ROOT is the moment's `seq` (`momentsFor`'s key). */
export function eventOfMoment(frame: OverlayFrame, moment: OverlayMoment): RecentEvent | undefined {
  return frame.live.recent?.find((e) => (e.rootSeq ?? e.seq) === moment.seq);
}

const clockOf = (elapsed: number): string => {
  const whole = Math.max(0, Math.floor(elapsed));
  return `${String(Math.floor(whole / 60)).padStart(2, "0")}:${String(whole % 60).padStart(2, "0")}`;
};
/** `M:SS` of a suspension's minutes (the mock's "2:00", "5:00"). */
const minutesClock = (minutes: number): string => `${Math.floor(minutes)}:${String(Math.round((minutes % 1) * 60)).padStart(2, "0")}`;

/** The event's own time as the slab draws it: `38'`, `45+2'`, `28'`, `P2 07:23`; null when the event carries none. */
export function eventTime(event: RecentEvent | undefined, msg: OverlayMsg): string | null {
  const d = event?.derived;
  if (d?.minute !== undefined) return `${d.minute}'`;
  if (d?.periodTime !== undefined) return msg("overlay.time.periodElapsed", { period: d.periodTime.period, clock: clockOf(d.periodTime.elapsed) });
  return null;
}

/** The credited side of an event, as an index into `model.sides`: the side `payload.side` names — the OPPONENT's on an own goal. */
function creditedSide(event: RecentEvent | undefined): 0 | 1 | null {
  const side = event?.payload.side;
  if (side === undefined) return null;
  return event?.payload.ownGoal === true ? (side === 0 ? 1 : 0) : side;
}

/** A set piece's or an open-play penalty's outcome word (`overlay.outcome.*`) — literals, one per token of the engine's
 *  `AttemptOutcome` (the producer's table is private; `moments.test.tsx` holds this one to the engine's enum). */
const OUTCOME_KEYS: Readonly<Record<string, string>> = {
  scored: "overlay.outcome.scored",
  saved: "overlay.outcome.saved",
  missed: "overlay.outcome.missed",
  post: "overlay.outcome.post",
};

/** `PeriodSuspensionReason` → its label. The dictionary's own words for the members the period kernel declares; a reason the
 *  table does not name (a scorer's free text) is never aired as typed (R37: a person's words are not the overlay's) - it draws the
 *  generic `REASON_FALLBACK_KEY` label instead. */
export const REASON_KEYS: Readonly<Record<string, string>> = {
  boarding: "overlay.reason.boarding",
  charging: "overlay.reason.charging",
  checking_from_behind: "overlay.reason.checking_from_behind",
  cross_checking: "overlay.reason.cross_checking",
  dangerous_play: "overlay.reason.dangerous_play",
  delay_of_game: "overlay.reason.delay_of_game",
  dissent: "overlay.reason.dissent",
  elbowing: "overlay.reason.elbowing",
  fighting: "overlay.reason.fighting",
  high_sticking: "overlay.reason.high_sticking",
  holding: "overlay.reason.holding",
  holding_the_stick: "overlay.reason.holding_the_stick",
  hooking: "overlay.reason.hooking",
  illegal_equipment: "overlay.reason.illegal_equipment",
  interference: "overlay.reason.interference",
  obstruction: "overlay.reason.obstruction",
  other: "overlay.reason.other",
  roughing: "overlay.reason.roughing",
  slashing: "overlay.reason.slashing",
  time_wasting: "overlay.reason.time_wasting",
  too_many_men: "overlay.reason.too_many_men",
  tripping: "overlay.reason.tripping",
  unsportsmanlike_conduct: "overlay.reason.unsportsmanlike_conduct",
};
/** What a reason outside `REASON_KEYS` draws as: the penalty is still a suspension, whatever its recorded text. */
const REASON_FALLBACK_KEY = "overlay.reason.suspension";
const reasonLabel = (reason: string, msg: OverlayMsg): string => msg(Object.hasOwn(REASON_KEYS, reason) ? REASON_KEYS[reason]! : REASON_FALLBACK_KEY);

/** What the slab says under the side's name, or null for nothing. Per moment family:
 *   - goal: the scorer (R22) and how it was scored (the producer's `goalKindLine` composes both, in the locale's order);
 *   - card: the player (R22); a hockey suspension card also its timer — `OUT FOR 2:00`, or `OFF FOR THE MATCH` for a rest-of-match
 *     class (`derived.suspensionMinutes === null`);
 *   - ice hockey penalty: the reason, then `M:SS` and the class word (`TRIPPING, 2:00 MINOR`); a permanent class OFF FOR THE MATCH;
 *   - open-play penalty, set piece: the taker and the outcome word, in the producer's own template (R22);
 *   - shoot-out kick: the taker (R22). */
function detailOf(frame: OverlayFrame, moment: OverlayMoment, event: RecentEvent | undefined): string | null {
  const { msg } = frame;
  const base = baseKind(moment);
  const person = event?.payload.person;
  const who = person === undefined ? undefined : drawnName(person) || undefined;
  const minutes = event?.derived?.suspensionMinutes;
  const timer = minutes === undefined ? undefined : minutes === null ? msg("overlay.timer.offForMatch") : msg("overlay.timer.outFor", { time: minutesClock(minutes) });
  if (base === "goal") {
    const kind = event?.payload.penalty === true ? "penalty" : event?.payload.kind;
    const key = typeof kind === "string" && Object.hasOwn(GOAL_KIND_KEYS, kind) ? GOAL_KIND_KEYS[kind]! : undefined;
    if (who !== undefined && key !== undefined) return msg("overlay.moment.goalKindLine", { name: who, kind: msg(key) });
    return who ?? (key === undefined ? null : msg(key));
  }
  if (base.startsWith("card.")) return [who, timer].filter((p): p is string => p !== undefined).join(" · ") || null;
  if (base.startsWith("penalty.")) {
    const cls = event?.payload.class;
    const reason = event?.payload.reason;
    const classWord = cls === undefined ? undefined : disciplineLabel(cls, (key) => msg(key));
    const clock = minutes === null ? msg("overlay.timer.offForMatch") : minutes === undefined ? undefined : minutesClock(minutes);
    const served = [clock, minutes === null ? undefined : classWord].filter((p): p is string => p !== undefined).join(" ");
    return [reason === undefined ? undefined : reasonLabel(reason, msg), served === "" ? undefined : served, who].filter((p): p is string => p !== undefined).join(", ") || null;
  }
  if (base === "penaltyKick" || base === "setPiece") {
    const outcome = event?.payload.outcome;
    const word = outcome !== undefined && Object.hasOwn(OUTCOME_KEYS, outcome) ? msg(OUTCOME_KEYS[outcome]!) : undefined;
    // The producer's own composition (`attemptLine`): ONE template, so a locale reorders the taker and the outcome.
    if (who !== undefined && word !== undefined) return msg("overlay.moment.outcomeLine", { name: who, outcome: word });
    return who ?? word ?? null;
  }
  return who ?? null;
}

/** Everything the slab draws, resolved: the word, its colour, the side's name, the detail line and the time. Exported for the
 *  tests, which read these facts without parsing markup. */
export interface Slab {
  word: string;
  colour: SlabColour;
  side: string | null;
  detail: string | null;
  time: string | null;
  /** True when the producer's own `line` stood in for a detail the window could not give (the event left the recent window). */
  fallback: boolean;
}

export function slabOf(frame: OverlayFrame, moment: OverlayMoment): Slab {
  const event = eventOfMoment(frame, moment);
  const side = creditedSide(event);
  const sideText = side === null ? null : sideName(frame.model.sides[side]);
  if (event === undefined) {
    return { word: moment.headline, colour: slabColour(moment, undefined), side: null, detail: moment.line ?? null, time: null, fallback: true };
  }
  return {
    word: moment.headline,
    colour: slabColour(moment, event),
    side: sideText,
    detail: detailOf(frame, moment, event),
    time: eventTime(event, frame.msg),
    fallback: false,
  };
}

/** The card chip beside a card's word — the colour of the card in the referee's hand. Only cards draw one. */
const isCard = (moment: OverlayMoment): boolean => baseKind(moment).startsWith("card.");

export function ClockGoalMoment({ frame }: { frame: OverlayFrame }): ReactNode {
  const { onAir, phase } = frame;
  const moment = onAir?.kind === "moment" ? onAir.moment : null;
  return (
    <div
      data-testid="ovl-moment-slot"
      className="ovl-moment-slot cg-moment-slot"
      style={{ "--ovl-slab-fold": `${OVERLAY_MOMENT_FOLD_MS}ms` } as CSSProperties}
    >
      {moment === null ? null : moment.graphic === "matchWon" ? <MatchWonView frame={frame} moment={moment} /> : <SlabView frame={frame} moment={moment} phase={phase} />}
    </div>
  );
}

function SlabView({ frame, moment, phase }: { frame: OverlayFrame; moment: OverlayMoment; phase: OverlayFrame["phase"] }): ReactNode {
  const slab = slabOf(frame, moment);
  return (
    <div
      data-testid="overlay-moment"
      data-kind={moment.kind}
      data-tone={moment.tone}
      data-phase={phase}
      data-seq={moment.seq}
      className={`cg-slab cg-slab--${slab.colour} cg-slab--${phase}`}
    >
      <b data-testid="overlay-moment-word" className="cg-slab-word">
        {isCard(moment) ? <i className="cg-card-chip" aria-hidden="true" /> : null}
        {slab.word}
      </b>
      {slab.side !== null || slab.detail !== null ? (
        <span className="cg-slab-text">
          {slab.side !== null ? (
            <span data-testid="overlay-moment-side" className="cg-slab-side">
              {slab.side}
            </span>
          ) : null}
          {slab.detail !== null ? (
            <span data-testid="overlay-moment-line" className="cg-slab-detail">
              {slab.detail}
            </span>
          ) : null}
        </span>
      ) : null}
      {slab.time !== null ? (
        <em data-testid="overlay-moment-time" className="cg-slab-time">
          {slab.time}
        </em>
      ) : null}
    </div>
  );
}
