// What an ORGANISER's desk says about the limit on a division's entrants (plan limits PR 2, task B4): a quiet line when the division is
// close to the limit that judges it, and what raising it would do, at the limit. Pure and client-safe: every input is a plain value the
// server read once (`server/usecases/plan-cap-notice.ts`), so this file decides WHAT to say and the component says it.
//
// WHICH LIMIT. The doors judge a join against one cap (`doorCap`: the plan's before Start, and for an online chess division the smallest
// of the plan's, the bought size and 256 - `effectiveEntrantCap`), and Start judges the field against the format's maximum. Whichever
// of those binds is the one the line speaks about, and only the plan's own limit is ever sold:
//   - the FORMAT's maximum binds (it is no higher than the cap, ties included: at the doors the format answers first): its figures,
//     and no offer, because no plan raises it;
//   - the PLAN's limit binds and it is the plan's own figure: the near / at lines, Pro offered (and the Event Pass, by the gate the
//     component mounts), the card-fee saving on the near line;
//   - the PLAN's limit binds and it is NOT the plan's figure (a staff limit, a size pack, a retired pass): "this division's limit", with
//     nothing offered - a plan change would not move it;
//   - the bought SIZE binds (online chess): nothing here, the size prompt already says it;
//   - the ONLINE maximum binds: the maximum, nothing offered.
// A division that has started is past all of these: its field is run by the format, so no limit line (the room line below is not
// about a limit).
//
// THE WAITING LIST. An upgrade never promotes anyone by itself (a promotion can send the player a payment request). So an "at" line
// says how many are waiting, and when there is room again with people still waiting the desk says so and points at Promote.
import { formatFeePercent } from "@/lib/fee-rate";
import { formatMoneyExact } from "@/lib/format-money-exact";
import type { MessageKey } from "@/lib/messages";
import { ONLINE_CHESS_MAX_ENTRANTS_PER_DIVISION } from "@/lib/online-chess-cap";

/** Whose figure the limit in force is: the viewing plan's own row; a limit staff set for this organisation (even when its number is the
 *  plan's: an override outranks the plan, so a plan change would not move it); or another figure (a size pack, a retired pass, a plan
 *  whose figure could not be confirmed). */
export type CapOwner = "plan" | "staff" | "special";
/** Which line of an online chess division's judgment is the lowest (`capBinder`, server/external-play/online-entrant-cap.ts). */
export type OnlineBinder = "plan" | "size" | "online";

export interface PlanCapNoticeInput {
  /** The plan's limit that judges this division NOW (`planCapIn`): null for no limit - Pro, an Event Pass, a division that has started. */
  planCap: number | null;
  /** Whose figure `planCap` is. Read only when `planCap` is not null. */
  capOwner: CapOwner;
  /** The format's largest field (`divisionFormatMaxes`); null for none (ladder, no stage yet). */
  formatMax: number | null;
  /** Pro's own entrants figure (`readBuilderEntrantLimit`: the catalogue's); null for none stated or unread. What Pro raises the limit to
   *  is the lower of this and the format's maximum (D8: Pro holds 64, no longer the format's maximum alone). */
  proFigure: number | null;
  /** The cap every door judges a join against: `effectiveEntrantCap(online, planCap, size)`. null = none. */
  doorCap: number | null;
  /** For an online chess division, which line is lowest; null for any other division. */
  onlineBinder: OnlineBinder | null;
  /** The bought size of an online chess division's live package (`sizeForDoor`); null for any other division and for one with no live
   *  package. Read only to say what Pro would raise the limit to: the size is a line of its own that no plan moves. */
  size: number | null;
  /** Promoting the next waiting entry would go through unasked: `promotionVerdict` says ok, the format's maximum and the division's own
   *  registration capacity judged on the registrations that hold a place (`registrations/waitlist.ts`), the very verdict Promote answers
   *  with. The plan's, the size's and the online lines are judged on `held` below, as Promote judges them. */
  promotionOk: boolean;
  /** The entrants Start counts against the format's maximum (`refuseFormatTooManyAtStart`: registered or confirmed). Not `held`: a
   *  sign-up let in holds a place but is not an entrant yet, so only this count says how many to remove before Start. */
  startField: number;
  /** The division has started: the plan and the format's start gate are behind it. */
  started: boolean;
  /** The places the division holds (`countOnlineHeld`: live entrants plus sign-ups let in). */
  held: number;
  /** Sign-ups on the waiting list. */
  waiting: number;
  /** Sign-ups that paid by card. */
  paid: number;
  /** The entry fee in minor units; null = none. */
  feeMinor: number | null;
  /** The division takes its fee by card. */
  takesCard: boolean;
  /** The competition has taken a paid entry, so its card rate is locked (`competitions.fee_bps > 0`). */
  feeLocked: boolean;
  /** The card rate this competition pays today, in basis points; null = not read. */
  fromBps: number | null;
  /** The card rate Pro would charge, in basis points; null = not read. */
  toBps: number | null;
  /** The currency the fee is in. */
  currency: string;
}

/** What the card fee does when the plan is raised: the rates and the money on the places still to be paid. */
export interface CardFeeSaving {
  fromBps: number;
  toBps: number;
  savingMinor: number;
  currency: string;
}

export type LimitLine =
  | { kind: "none" }
  /** Close to the plan's own limit. `max` is what Pro raises it to (its own figure held to the format's maximum); null = neither states
   *  one, so Pro has no limit on this format. */
  | { kind: "near"; held: number; cap: number; max: number | null; saving: CardFeeSaving | null }
  /** At the plan's own limit: Pro (or an Event Pass) is offered. */
  | { kind: "at"; cap: number; waiting: number; offer: "upgrade" }
  /** A limit staff set for this organisation: said so, nothing offered. */
  | { kind: "staffNear"; held: number; cap: number }
  | { kind: "staffAt"; cap: number; waiting: number }
  /** A limit that is not the plan's figure: the division's limit, nothing offered. */
  | { kind: "specialNear"; held: number; cap: number }
  | { kind: "specialAt"; cap: number; waiting: number }
  /** The format's maximum: nothing offered. `formatOver` is Start's refusal. */
  | { kind: "formatNear"; held: number; max: number }
  | { kind: "formatAt"; max: number; waiting: number }
  | { kind: "formatOver"; held: number; max: number }
  /** An online chess division's maximum: nothing offered. */
  | { kind: "onlineNear"; held: number; max: number }
  | { kind: "onlineAt"; max: number; waiting: number };

export type WaitingLine = { kind: "none" } | { kind: "room"; waiting: number };

export interface PlanCapNotice {
  limit: LimitLine;
  waiting: WaitingLine;
}

/** Within the top fifth of `limit`, short of it: held x 5 >= limit x 4 and held < limit. Exported so the boundary is tested on its own:
 *  every caller has already returned for held >= limit, so the "short of it" half cannot be seen through them. */
export function isNear(held: number, limit: number): boolean {
  return held * 5 >= limit * 4 && held < limit;
}

/** The card fee's drop on the places still to be paid, or null when there is no figure to give. Two gates change the answer whatever the
 *  figures are (a division that takes no card, a rate already locked) and so are checked first; every other way to have nothing to say -
 *  a fee of nothing, no place left to pay for, a rate that does not drop - is a saving of nothing, and one guard says it. */
export function cardFeeSaving(i: PlanCapNoticeInput, cap: number): CardFeeSaving | null {
  const rates = i.fromBps !== null && i.toBps !== null ? { fromBps: i.fromBps, toBps: i.toBps } : null;
  if (!i.takesCard || i.feeLocked || rates === null) return null;
  // More paid than the limit (a lowered plan) makes this negative, and so a saving that is not above nothing: the one guard below says so.
  const remainingUnpaid = cap - i.paid;
  const savingMinor = Math.round(((i.feeMinor ?? 0) * remainingUnpaid * (rates.fromBps - rates.toBps)) / 10_000);
  return savingMinor > 0 ? { ...rates, savingMinor, currency: i.currency } : null;
}

/** What the desk says: the limit line, and the waiting-list line. */
export function planCapNotice(i: PlanCapNoticeInput): PlanCapNotice {
  return { limit: limitLine(i), waiting: waitingLine(i) };
}

function limitLine(i: PlanCapNoticeInput): LimitLine {
  if (i.started) return { kind: "none" };
  const { held, waiting } = i;

  // The format's maximum binds when no cap judges a join, or it is no higher than the cap (a tie goes to the format, as at the doors).
  if (i.formatMax !== null && (i.doorCap === null || i.formatMax <= i.doorCap)) {
    const max = i.formatMax;
    // Start refuses the entrants it counts past the maximum, so the "remove" sentence speaks of exactly those; the places held (sign-ups
    // let in included) say how full the format is.
    if (i.startField > max) return { kind: "formatOver", held: i.startField, max };
    if (held >= max) return { kind: "formatAt", max, waiting };
    return isNear(held, max) ? { kind: "formatNear", held, max } : { kind: "none" };
  }
  if (i.doorCap === null) return { kind: "none" };

  if (i.onlineBinder === "size") return { kind: "none" };
  if (i.onlineBinder === "online") {
    const max = ONLINE_CHESS_MAX_ENTRANTS_PER_DIVISION;
    if (held >= max) return { kind: "onlineAt", max, waiting };
    return isNear(held, max) ? { kind: "onlineNear", held, max } : { kind: "none" };
  }

  // The plan's cap binds (a division that is not online, or an online one where the plan is the lowest line).
  const cap = i.doorCap;
  if (i.capOwner === "staff") {
    if (held >= cap) return { kind: "staffAt", cap, waiting };
    return isNear(held, cap) ? { kind: "staffNear", held, cap } : { kind: "none" };
  }
  if (i.capOwner === "special") {
    if (held >= cap) return { kind: "specialAt", cap, waiting };
    return isNear(held, cap) ? { kind: "specialNear", held, cap } : { kind: "none" };
  }
  if (held >= cap) return { kind: "at", cap, waiting, offer: "upgrade" };
  if (!isNear(held, cap)) return { kind: "none" };
  // What Pro raises it to: its own figure, held to the format's maximum - and for an online division the doors' other two lines still
  // hold: never more than the bought size or the online maximum. A plan that would reach no higher than today's limit (a size equal to
  // it, a smaller one cannot be here) is raised by nothing, so no line promises it: the size prompt is what moves that limit.
  const planned = i.proFigure === null ? i.formatMax : Math.min(i.proFigure, i.formatMax ?? Infinity);
  const reach = i.onlineBinder === null ? planned : Math.min(planned ?? Infinity, i.size ?? Infinity, ONLINE_CHESS_MAX_ENTRANTS_PER_DIVISION);
  if (reach !== null && reach <= cap) return { kind: "none" };
  return { kind: "near", held, cap, max: reach, saving: cardFeeSaving(i, cap) };
}

/** People still waiting, and Promote would seat the next one without refusing or asking: the desk points at it. The two halves are
 *  Promote's own - the verdict on the registrations that hold a place (the format's maximum, the division's capacity), and the cap the
 *  doors judge on the places held (the plan's, the bought size's, 256). */
function waitingLine(i: PlanCapNoticeInput): WaitingLine {
  if (i.waiting <= 0) return { kind: "none" };
  const roomUnderDoors = i.doorCap === null || i.held < i.doorCap;
  return i.promotionOk && roomUnderDoors ? { kind: "room", waiting: i.waiting } : { kind: "none" };
}

// ---------------------------------------------------------------------------------------------------------------------
// The words
// ---------------------------------------------------------------------------------------------------------------------

/** What `planCapNoticeText` needs to speak: the active language's lookups (`useMsg`, `useMsgPlural`) and its locale. */
export interface NoticeTools {
  msg: (key: MessageKey, vars?: Record<string, string | number>) => string;
  plural: (key: string, count: number, vars?: Record<string, string | number>) => string;
  locale: string;
}

export interface NoticeText {
  /** The limit sentence; null for none. */
  limit: string | null;
  /** The sentence that follows an "at" line when people are waiting; null otherwise. */
  limitWaiting: string | null;
  /** The room-and-entries-waiting sentence; null for none. */
  room: string | null;
  /** The sentence that tells the organiser what to do about them ("Promote them from the waiting list."), drawn as the link to the
   *  waiting list where one is given; null whenever `room` is. */
  roomAction: string | null;
  /** The plan's own at-limit prompt: the Pro (and Event Pass) offer goes beneath it. */
  offer: boolean;
  /** The one figure the line stresses, exactly as it is printed inside `limit` (the money the card fee drops by); null when it has none. */
  emphasis: string | null;
}

/** The notice in the reader's language, figures grouped as that language groups them. Nothing to say is null, never an empty string. */
export function planCapNoticeText(notice: PlanCapNotice, { msg, plural, locale }: NoticeTools): NoticeText {
  const n = (v: number) => new Intl.NumberFormat(locale).format(v);
  const { limit, waiting } = notice;
  let text: string | null = null;
  let emphasis: string | null = null;
  let waitingCount = 0;
  switch (limit.kind) {
    case "none":
      break;
    case "near": {
      const vars: Record<string, string | number> = { n: n(limit.held), cap: n(limit.cap) };
      if (limit.max !== null) vars.max = n(limit.max);
      const key = limit.saving === null ? (limit.max === null ? "planCap.nearNoMax" : "planCap.near") : limit.max === null ? "planCap.nearSavingNoMax" : "planCap.nearSaving";
      if (limit.saving !== null) {
        vars.from = formatFeePercent(limit.saving.fromBps, locale);
        vars.to = formatFeePercent(limit.saving.toBps, locale);
        vars.saving = formatMoneyExact(limit.saving.savingMinor, limit.saving.currency, locale);
        emphasis = String(vars.saving);
      }
      text = plural(key, limit.held, vars);
      break;
    }
    case "at":
      text = msg("planCap.at", { cap: n(limit.cap) });
      waitingCount = limit.waiting;
      break;
    case "staffNear":
      text = plural("planCap.staffNear", limit.held, { n: n(limit.held), cap: n(limit.cap) });
      break;
    case "staffAt":
      text = msg("planCap.staffAt", { cap: n(limit.cap) });
      waitingCount = limit.waiting;
      break;
    case "specialNear":
      text = plural("planCap.specialNear", limit.held, { n: n(limit.held), cap: n(limit.cap) });
      break;
    case "specialAt":
      text = msg("planCap.specialAt", { cap: n(limit.cap) });
      waitingCount = limit.waiting;
      break;
    case "formatNear":
      text = plural("planCap.formatNear", limit.held, { n: n(limit.held), max: n(limit.max) });
      break;
    case "formatAt":
      text = msg("planCap.formatAt", { max: n(limit.max) });
      waitingCount = limit.waiting;
      break;
    case "formatOver":
      // Keyed on the entrants to remove (what the sentence asks for), not on the field's size.
      text = plural("planCap.formatOver", limit.held - limit.max, { n: n(limit.held), max: n(limit.max) });
      break;
    case "onlineNear":
      text = plural("planCap.onlineNear", limit.held, { n: n(limit.held), max: n(limit.max) });
      break;
    case "onlineAt":
      text = msg("planCap.onlineAt", { max: n(limit.max) });
      waitingCount = limit.waiting;
      break;
  }
  return {
    limit: text,
    limitWaiting: waitingCount > 0 ? plural("planCap.atWaiting", waitingCount, {}) : null,
    room: waiting.kind === "room" ? plural("planCap.roomWaiting", waiting.waiting, {}) : null,
    roomAction: waiting.kind === "room" ? plural("planCap.roomAction", waiting.waiting, {}) : null,
    offer: limit.kind === "at",
    emphasis,
  };
}
