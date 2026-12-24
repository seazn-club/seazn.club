// Ice hockey by the rulebook, by hand: what the board of a match should say after a list of entries. The pair of `_hockey-rules.ts`, which holds
// what the two books share. Like it, this imports nothing from the skins, from `period-*.ts` or from the engine. Its own tests, with all 63
// examples of Table 14 worked out on paper: `hockey-rules-model.test.ts`.
//
// Source: IIHF Official Rule Book 2024/25, Rules 15.3 to 20.1 and Appendix IV, Table 14, read as text. (2026/27 could not be reached on
// 2026-12-24.) Rules 26.1 and 84 were not in that text. They are here as the engine's own register quotes them from 2026/27: 26.1 in its row
// IH-ST-1, 84.4 VIII, IX and XI in IH-SO-1. That a shoot-out ends once it cannot be caught up is from the plan's own example, not from a text.
//
// WHERE THE ENGINE IS KNOWN TO DIFFER FROM THE BOOK. This model follows the book. Each place is marked DIFFERS below, and the comparison with
// the engine leaves out exactly these. (a) to (g) are the letters of the engine's register, row IH-SU-1 (13.0.0); I1 to I4 are not in that row.
//   (a) a double minor against one minor at one stoppage (G15, G1, H6, H7): the book cancels one half of it, the engine nothing.
//   (b) one player with a major and a minor of one stoppage (B1, C6 to C9, E2, E3, E5, G1): the major is served first. The engine runs both.
//   (c) a minor that the clock starts in the very second of a goal (C8, E5) counts and can end. The engine only sees when it was entered. A
//       penalty ENTERED at the goal's own second was called at that whistle: here too it neither counts nor ends.
//   (d) a goal in the delay before a double minor is called (18.2). No entry says that a penalty was signalled, so nobody can work it out: the
//       scorer enters two minutes, and both read them as one minor. For the same reason a minor that a goal cancels (E6, G12) is never entered.
//       So nothing has to be left out for (d).
//   (e) the last five minutes and overtime, a minor or double minor against a major (19.3): only the difference is served, as a major.
//   (f) a double minor against two minors at one stoppage: all cancel (19.4). In the engine none does.
//   (g) the strength is of the ice. The engine's chip counts the box, coincidental penalties too.
//   I1  (IH-ST-1) with two in the box the time of a third stands until there is a place (26.1). The engine runs all three at once.
//   I2  one player with two minors of one stoppage, entered apart: in a row, as a double minor is. The engine runs both at once.
//   I3  penalties at the end of a period and at 0:00 of the next are of one stoppage, so they can cancel. The engine sees two times.
//   I4  a misconduct that is not over when play ends stays in the shoot-out. The engine clears it at the whistle of the last period.
// NOT ANSWERED, because the text at hand does not: one player who gets another penalty while he is in the box, or a misconduct together with
// another penalty (Rule 22). The model throws "... is already in the box". Leave such ledgers out by that name.
import { Box, other, playOut, type Card, type Part, type RuleBoard, type RuleEntry, type Side, type Stint } from "./_hockey-rules";

export type { RuleBoard, RuleEntry, RuleMark } from "./_hockey-rules";

export interface IceFormat {
  periods: 3;
  minutes: number;
  /** Sudden death, with so many skaters a side. */
  overtime: { minutes: number; skaters: number } | null;
  /** Shots a side before the extra pairs. Null: the match can end level. */
  shootout: number | null;
}
export const IIHF: IceFormat = { periods: 3, minutes: 20, overtime: { minutes: 5, skaters: 3 }, shootout: 5 };
export const IIHF_KNOCKOUT: IceFormat = { ...IIHF, overtime: { minutes: 10, skaters: 3 } };
export const RECREATIONAL: IceFormat = { ...IIHF, overtime: null, shootout: null };

/** Five skaters, and never fewer than three (26.1). So two of a side serve at once and the others wait. */
const SKATERS = 5;
const FEWEST = 3;
const MINUTE = 60;
const MINOR = 2 * MINUTE;

/** Rules 16 to 23: the minutes of each penalty, and whether the team plays without the player. */
const PENALTIES: Readonly<Record<string, { minutes: number; short: boolean }>> = {
  minor: { minutes: 2, short: true },
  bench_minor: { minutes: 2, short: true },
  double_minor: { minutes: 4, short: true },
  major: { minutes: 5, short: true },
  match: { minutes: 5, short: true },
  misconduct: { minutes: 10, short: false },
  game_misconduct: { minutes: Infinity, short: false },
};
const penaltyOf = ({ classKey }: Card) => {
  const penalty = PENALTIES[classKey];
  if (penalty === undefined) throw new Error(`no penalty ${classKey} in ice hockey`);
  return penalty;
};

/** A penalty as it is served. A double minor is two minors in a row (18.1): the second is whole, the first is what was given besides it. */
function partsOf(card: Card): Part[] {
  const minor = card.classKey === "minor" || card.classKey === "bench_minor" || card.classKey === "double_minor";
  const { minutes } = penaltyOf(card);
  const part = (left: number | null): Part => ({ card, left, minor });
  if (minutes === Infinity) return [part(Infinity)];
  if (card.at === null) return [part(null)];
  const all = MINUTE * (card.minutes ?? minutes);
  return card.classKey === "double_minor" && all > MINOR ? [part(all - MINOR), part(MINOR)] : [part(all)];
}
const secondsOf = (parts: readonly Part[]) => parts.reduce((sum, { left }) => sum + left!, 0);

export function iceBoard(ledger: readonly RuleEntry[], format: IceFormat, clock: { period: string; elapsed: number } | null): RuleBoard {
  const box = new Box(SKATERS - FEWEST);
  const regulation = format.periods * format.minutes * MINUTE;

  /** The penalties of one stoppage: which cancel, which are served one after the other, and which make their team short. */
  function assess(called: readonly Card[], at: number): Stint[] {
    const stint = ({ side }: Card, short: boolean, parts: Part[]): Stint => ({ side, short, calledAt: at, begunByGoalAt: null, parts });
    const misconducts = called.filter((card) => !penaltyOf(card).short).map((card) => stint(card, false, partsOf(card)));
    const served = called.filter((card) => penaltyOf(card).short).map((card) => ({ card, parts: partsOf(card) }));
    /** One player serves in a row. 20.1: "the Major Penalty shall be served first". DIFFERS (b) and I2. */
    const inARow = (stints: Stint[], short: boolean, card: Card, parts: Part[]) => {
      const his = stints.find(({ side, parts: [first] }) => side === card.side && (first!.card === card || (card.person !== null && first!.card.person === card.person)));
      if (his === undefined) stints.push(stint(card, short, parts));
      else his.parts = [...his.parts, ...parts].sort((a, b) => Number(a.minor) - Number(b.minor));
    };
    // 19.1: "Immediate substitution shall be made", and the player serves it all the same. Table 14: "always ... in their entirety".
    const beside: Stint[] = [];
    const setAside = ({ card, parts }: (typeof served)[number], count: number) => inARow(beside, false, card, parts.splice(0, count));
    // 19.1 and 19.2, "of Equal Duration": penalties of one length, one a side, in the order entered. Which of a side's equal ones: the captain.
    for (const [i, one] of served.entries()) {
      const pair = served.slice(0, i).find((earlier) => earlier.card.side !== one.card.side && earlier.parts.length > 0 && secondsOf(earlier.parts) === secondsOf(one.parts));
      if (pair === undefined || one.parts.length === 0) continue;
      setAside(pair, pair.parts.length);
      setAside(one, one.parts.length);
    }
    // 19.4: "Cancel as many Major Penalties as possible", then "as many Minor, Bench Minor and or Double-minor". DIFFERS (a) and (f): by halves.
    for (const home of served.filter(({ card }) => card.side === "home"))
      for (const away of served.filter(({ card }) => card.side === "away"))
        while (home.parts.length > 0 && away.parts.length > 0 && home.parts[0]!.left === away.parts[0]!.left) {
          setAside(home, 1);
          setAside(away, 1);
        }
    // 19.3: one minor or double minor against one major: "the three (3)-minute (or one (1)-minute) differential shall be served immediately as a
    // Major Penalty". DIFFERS (e).
    const left = served.filter(({ parts }) => parts.length > 0);
    const minors = left.find(({ parts }) => parts.every(({ minor }) => minor));
    const major = left.find(({ card }) => card.classKey === "major");
    if (at >= regulation - 5 * MINUTE && left.length === 2 && minors !== undefined && major !== undefined && minors.card.side !== major.card.side) {
      const differential = major.parts[0]!.left! - secondsOf(minors.parts);
      if (differential > 0) {
        major.parts[0]!.left = differential;
        setAside(minors, minors.parts.length);
      }
    }
    const onTheClock: Stint[] = [];
    for (const { card, parts } of served) if (parts.length > 0) inARow(onTheClock, true, card, parts);
    return [...misconducts, ...beside, ...onTheClock];
  }

  return playOut(
    ledger,
    {
      sport: "icehockey",
      periods: ["P1", "P2", "P3"],
      minutes: format.minutes,
      overtime: format.overtime,
      attempts: format.shootout,
      clockRuns: "down",
      // 84.4 XI: only the decisive goal counts in the result.
      winnerGoal: 1,
      // 84.4 IX: "The team that shot second in the first five Penalty Shot will start first in the 'tie-break shots'". Each pair after them.
      opens: (first, pairs, attempts) => (pairs < attempts ? first : other(first)),
      box,
      gives(card, inShootout) {
        const { short } = penaltyOf(card);
        const forGood = (one: Card) => penaltyOf(one).minutes === Infinity;
        const his = box.cards.filter((one) => one !== card && one.side === card.side && one.person === card.person && card.person !== null && box.holds(one) && !forGood(one));
        if (!forGood(card) && his.some((one) => one.at !== card.at || !short || !penaltyOf(one).short))
          throw new Error(`${card.person} is already in the box, and the rule text at hand does not say how he serves ${card.classKey}`);
        if (inShootout) {
          // No clock runs. The board has nobody short there; who has to stay in the box does.
          if (!short) box.stints.push({ side: card.side, short, calledAt: card.at, begunByGoalAt: null, parts: [{ card, left: forGood(card) ? Infinity : null, minor: false }] });
          return;
        }
        const { at } = card;
        if (at === null) {
          box.stints.push({ side: card.side, short, calledAt: null, begunByGoalAt: null, parts: partsOf(card) });
          return;
        }
        // One stoppage is one time of play, so what was called at it before is looked at again with this one. No time has gone by since. I3.
        const called = box.cards.filter((one) => one.at === at && (one === card || box.holds(one)));
        box.stints = [...box.stints.filter(({ calledAt }) => calledAt !== at), ...assess(called, at)];
      },
      /** 16.2: a minor ends when "(I) Is the Team scored against 'short-handed'? (II) Is the Team scored against serving a Minor Penalty on the
       *  clock?" are both yes. "This rule does not apply when a goal is scored on a 'Penalty Shot'." */
      concedes(side, at, kind) {
        // Without a time nobody can say who was in the box. The entry's limit, not the book's.
        if (kind === "ps" || at === null) return;
        // Called as the goal was scored, "(S*)" in Table 14: not in the box yet.
        const inTheBox = (of: Side) => box.serving(of).filter(({ calledAt }) => calledAt !== at);
        if (inTheBox(side).length <= inTheBox(other(side)).length) return;
        // "the one with the least amount of time on the clock". A minor that this very second's goal began is not ended by another one. One that
        // the clock began is, DIFFERS (c).
        const minors = inTheBox(side).filter(({ parts, begunByGoalAt }) => parts[0]!.minor && parts[0]!.left !== null && begunByGoalAt !== at);
        if (minors.length === 0) return;
        const ended = minors.reduce((least, one) => (one.parts[0]!.left! < least.parts[0]!.left! ? one : least));
        const before = box.serving(side);
        const [over] = ended.parts;
        box.keepOnly((part) => part !== over);
        // Table 14 A1: "First penalty ends, the second begins". D1: "Delayed penalty to A6 begins".
        for (const one of box.serving(side)) if (one === ended || !before.includes(one)) one.begunByGoalAt = at;
      },
      /** Nobody is short in the shoot-out. A misconduct keeps its player off, and no clock takes its time. DIFFERS I4. */
      shootoutBegins() {
        box.keepOnly(({ card, left }) => left === null || !penaltyOf(card).short);
        for (const { parts } of box.stints) for (const part of parts) if (part.left !== Infinity) part.left = null;
      },
      /** DIFFERS (g). 84, overtime: nobody goes under its skaters, the other side has one more for each penalty it has fewer. */
      strength(inOvertime) {
        const off = { home: box.serving("home").length, away: box.serving("away").length };
        if (off.home === 0 && off.away === 0) return null;
        const skaters = (side: Side) => (inOvertime ? Math.min(SKATERS, format.overtime!.skaters + Math.max(0, off[other(side)] - off[side])) : SKATERS - off[side]);
        return { home: skaters("home"), away: skaters("away") };
      },
    },
    clock,
  );
}
