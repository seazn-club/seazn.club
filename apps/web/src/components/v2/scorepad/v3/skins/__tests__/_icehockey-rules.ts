// Ice hockey by the rulebook, by hand: what the board of a match should say after a list of entries. The pair of `_hockey-rules.ts`, which holds
// what the two books share. Like it, this imports nothing from the skins, from `period-*.ts` or from the engine. Its own tests, with all 63
// examples of Table 14 worked out on paper: `hockey-rules-model.test.ts`.
//
// Source: IIHF Official Rule Book 2024/25, Rules 15 to 23, 26, 39.2, 75.2 and 84 and Appendices II (terms) and IV (Tables 14, 15, 17 and 18), read as text. (2026/27
// could not be reached on 2026-12-24.) The copy is the one adapted for the German league, which changes numbers in Rule 84: three shots a side,
// where the engine's register (IH-SO-1) quotes five from 2026/27, and a play-off overtime of five skaters. Those numbers are the format's here.
//
// WHERE THE ENGINE (13.0.0) OR THE APPROVED BOARD IS KNOWN TO DIFFER. This model follows the book, and each place is marked DIFFERS below. The
// comparison may leave out these, by name, and nothing else. A difference that is not here is a finding, not one more thing to leave out.
// (a) to (g) are the letters of the engine's register, row IH-SU-1; I1 to I6 are not in that row.
//   (a) a double minor against one minor at one stoppage (G15, G1, H6, H7): the book cancels one half of it, the engine nothing.
//   (b) one player with a major and a minor of one stoppage (B1, C6 to C9, E2, E3, E5, G1): the major is served first, and the minor first if
//       the majors cancel (20.1). The engine runs both at once.
//   (c) a minor that the clock starts in the very second of a goal (C8, E5) counts and can end. The engine only sees when it was entered. A
//       penalty ENTERED at the goal's own second was called at that whistle: here too it neither counts nor ends.
//   (d) a goal in the delay before a double minor is called (18.2). No entry says that a penalty was signalled, so nobody can work it out: the
//       scorer enters two minutes, and both read them as one minor. For the same reason a minor that a goal cancels (E6, G12) is never entered.
//       So nothing has to be left out for (d).
//   (e) the last five minutes and overtime, a minor or double minor against a major (19.3): only the difference is served, as a major.
//   (f) a double minor against two minors at one stoppage: all cancel (19.4). In the engine none does.
//   (g) the strength is of the ice. The engine's chip counts the box, coincidental penalties too.
//   I1  (IH-ST-1) with two in the box the time of a third stands until there is a place (26.1), and of one stoppage the minors come before the
//       majors (26.3). The engine runs all three at once.
//   I2  one player with two equal penalties of one stoppage, entered apart: in a row. The engine runs both at once. INFERRED: from 18.1, where
//       two minors are four minutes, and Table 15, 25 and 27, "one Player for seven minutes". No rule says it for two entries.
//   I3  penalties at the end of a period and at 0:00 of the next are of one stoppage, so they can cancel. The engine sees two times. INFERRED:
//       19.4 says "at the same stoppage of play", and nothing about a break.
//   I4  a penalty that is not completed when overtime ends keeps its player in the box for the shoot-out, and so does any penalty given in it
//       (84.4 III). The engine clears every one that has a time at that whistle, a misconduct too, and ends one given in the shoot-out at once,
//       but not a misconduct. The approved board (design, section 8) ends every one that leaves the team short. So of the marks in the
//       shoot-out only a game misconduct can be compared.
//   I5  as F5: a penalty timed after the end of its period begins at the end. And a goal timed after the end is of the same second as that
//       penalty, so it does not end it. The engine sees two times, and ends it. The second half of a double minor that such a goal starts begins at the
//       end here as well, and in the engine at the time of the goal.
//   I6  one of two coincidental penalties is ended early by hand. The other one still never makes its team short, and no goal ends it: Appendix
//       II, "A coincident penalty never causes either Team to be 'shorthanded' for purposes of penalty termination". The engine counts who is
//       in the box, so after that end the other side is short, and a goal can end its penalty.
//   I7  a penalty called in the very second of a goal does not count for it ("S*" in Table 14): the goal is no power play goal by it. In the engine it ends
//       nothing either. But the Goal key says what kind a goal is, and to it a penalty entered before the tap was there before the goal: nothing in the
//       match says which of the two came first.
// `IceBoard` says which of these a match has come to, `boxed` says what the strength is where (g) differs, and `mayNotShoot` says who has the word for I4.
// NOT FROM A TEXT: how long a player sits who has one part cancelled and another on the clock (G1, G15, H6, H7; the tables give no time). Here the
// two run side by side, because Table 15 (1, 16, 23) has "an additional Player" in the box for the one on the clock.
// A LIMIT: 84.3 brings four or five skaters of overtime back to three "at the next stoppage of play". No entry says when that is, so here it is
// at once.
// NOT IN THE BOOK: a match penalty. It is the engine's class, five minutes short that no goal ends. 19.3 says major, so it is not meant there.
// NOT MODELLED: one player who gets another penalty at a later stoppage (39.2 and 75.2 add a minor for unsportsmanlike conduct to his time, and
// no rule says it of others), a misconduct together with another penalty (22.3: it begins when the minor has ended; the engine runs both), or
// either without a time. The model throws "... is already in the box". Leave such ledgers out by that name, and count them.
//
// NOT FROM THE BOOK, but the owner's phone pad (its design, section 8): a goal is marked as a power play or short-handed by itself only while the board shows
// time left. Where nobody reads a clock no penalty ends by itself, and every goal to the end of the match would be marked.
import { Box, other, playOut, type Card, type Part, type RuleBoard, type RuleEntry, type Side, type Stint } from "./_hockey-rules";

export type { RuleBoard, RuleEntry, RuleMark } from "./_hockey-rules";

export interface IceFormat {
  periods: 3;
  minutes: number;
  /** Sudden death, with so many skaters a side. */
  overtime: { minutes: number; skaters: number } | null;
  /** Shots a side before the tie-break shots. Null: the match can end level. */
  shootout: number | null;
}
export const IIHF: IceFormat = { periods: 3, minutes: 20, overtime: { minutes: 5, skaters: 3 }, shootout: 5 };
export const IIHF_KNOCKOUT: IceFormat = { ...IIHF, overtime: { minutes: 10, skaters: 3 } };
export const RECREATIONAL: IceFormat = { ...IIHF, overtime: null, shootout: null };

/** (c), (d) and I4 change nothing that is compared, and I5 is about the times of the entries, which this model has cut to the length of the period. */
export type IceLimit = "a" | "b" | "e" | "f" | "I1" | "I2" | "I3" | "I6";
export interface IceBoard extends RuleBoard {
  /** The places above where this match has come to something the engine does another way. From there on it can differ in anything. */
  limits: ReadonlySet<IceLimit>;
  /** DIFFERS (g): the strength with everybody in the box counted, as the approved board has it. */
  boxed: RuleBoard["strength"];
  /** What a goal scored now is, by the strength on the ice (16.2). Null: nothing, or the board can not say it (see above). */
  goal: Readonly<Record<Side, "pp" | "sh" | null>>;
  /** 84.4 III, in the shoot-out: whose penalty was not completed when play ended, and who serves one given since. Not one without a time: the book says he
   *  stays, but nobody can say that his is not completed. */
  mayNotShoot: ReadonlySet<string>;
}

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

export function iceBoard(ledger: readonly RuleEntry[], format: IceFormat, clock: { period: string; elapsed: number } | null): IceBoard {
  const box = new Box(SKATERS - FEWEST);
  const regulation = format.periods * format.minutes * MINUTE;
  const limits = new Set<IceLimit>();
  const mayNotShoot = new Set<string>();
  let boxed: IceBoard["boxed"] = null;
  let goal: IceBoard["goal"] = { home: null, away: null };
  /** Two that cancelled each other whole, by the second they were called at. */
  const pairs = new Map<number, (readonly [Card, Card])[]>();

  /** Called as the goal was scored, "(S*)" in Table 14: not in the box yet. */
  const inTheBox = (side: Side, moment: string) => box.serving(side).filter(({ parts }) => parts[0]!.card.moment !== moment);
  /** 84.3: "At no time will a Team have less than three (3) Skaters". "If a Team is penalized in Overtime, Teams play 4 on 3", and with two more penalties
   *  than the other side it "will remain at three (3) Skaters while the non-offending Team" has five. */
  const skaters = (off: Readonly<Record<Side, number>>, inOvertime: boolean) => {
    if (off.home === 0 && off.away === 0) return null;
    const of = (side: Side) => (inOvertime ? Math.min(SKATERS, format.overtime!.skaters + Math.max(0, off[other(side)] - off[side])) : Math.max(FEWEST, SKATERS - off[side]));
    return { home: of("home"), away: of("away") };
  };

  /** The penalties of one stoppage: which cancel, which are served one after the other, and which make their team short. */
  function assess(called: readonly Card[], at: number): Stint[] {
    const stint = ({ side }: Card, short: boolean, parts: Part[]): Stint => ({ side, short, calledAt: at, begunByGoalAt: null, parts });
    const misconducts = called.filter((card) => !penaltyOf(card).short).map((card) => stint(card, false, partsOf(card)));
    const served = called.filter((card) => penaltyOf(card).short).map((card) => ({ card, parts: partsOf(card) }));
    /** One player serves in a row. 20.1: "the Major Penalty shall be served first (...) except under Rule 19.2 - Coincidental Major Penalties are
     *  in effect, in which case the Minor Penalty will be recorded and served first". A major is only set aside under 19.2. DIFFERS (b), I2. */
    const inARow = (stints: Stint[], short: boolean, card: Card, parts: Part[]) => {
      const his = stints.find(({ side, parts: [first] }) => side === card.side && (first!.card === card || (card.person !== null && first!.card.person === card.person)));
      if (his === undefined) {
        stints.push(stint(card, short, parts));
        return;
      }
      if (his.parts[0]!.card !== card) limits.add(his.parts[0]!.minor === parts[0]!.minor ? "I2" : "b");
      his.parts = [...his.parts, ...parts].sort((a, b) => (short ? 1 : -1) * (Number(a.minor) - Number(b.minor)));
    };
    // 19.1: "Immediate substitution shall be made", and the player serves it all the same. Table 14: "always ... in their entirety". What
    // cancelled stays cancelled, also when one of the two is ended by hand. DIFFERS I6.
    const beside: Stint[] = [];
    const setAside = ({ card, parts }: (typeof served)[number], count: number) => inARow(beside, false, card, parts.splice(0, count));
    // 19.1 and 19.2, "of Equal Duration": penalties of one length, one a side, in the order entered. Which of a side's equal ones: the captain.
    const cancelled: [Card, Card][] = [];
    pairs.set(at, cancelled);
    for (const [i, one] of served.entries()) {
      const pair = served.slice(0, i).find((earlier) => earlier.card.side !== one.card.side && earlier.parts.length > 0 && secondsOf(earlier.parts) === secondsOf(one.parts));
      if (pair === undefined || one.parts.length === 0) continue;
      cancelled.push([pair.card, one.card]);
      if (pair.card.moment !== one.card.moment) limits.add("I3");
      setAside(pair, pair.parts.length);
      setAside(one, one.parts.length);
    }
    // 19.4: "Cancel as many Major Penalties as possible", then "as many Minor, Bench Minor and or Double-minor". DIFFERS (a) and (f): by halves.
    for (const home of served.filter(({ card }) => card.side === "home"))
      for (const away of served.filter(({ card }) => card.side === "away"))
        while (home.parts.length > 0 && away.parts.length > 0 && home.parts[0]!.left === away.parts[0]!.left) {
          setAside(home, 1);
          setAside(away, 1);
          // The whole double minor against two minors (19.4), or the first half of it.
          limits.add([home, away].every(({ parts }) => parts.length === 0) ? "f" : "a");
        }
    // 19.3: one minor or double minor against one major: "the three (3)-minute (or one (1)-minute) differential shall be served immediately as a
    // Major Penalty". DIFFERS (e).
    const left = served.filter(({ parts }) => parts.length > 0);
    const minors = left.find(({ parts }) => parts.every(({ minor }) => minor));
    const major = left.find(({ card }) => card.classKey === "major");
    if (at >= regulation - 5 * MINUTE && left.length === 2 && minors !== undefined && major !== undefined && minors.card.side !== major.card.side) {
      const differential = major.parts[0]!.left! - secondsOf(minors.parts);
      if (differential > 0) {
        limits.add("e");
        major.parts[0]!.left = differential;
        setAside(minors, minors.parts.length);
      }
    }
    const onTheClock: Stint[] = [];
    for (const { card, parts } of served) if (parts.length > 0) inARow(onTheClock, true, card, parts);
    // 26.3, on different players of one side: "the Penalty Timekeeper shall record the Minor Penalty as being the first penalty". So if one of
    // them has to wait, it is the major. I1.
    onTheClock.sort((a, b) => Number(b.parts[0]!.minor) - Number(a.parts[0]!.minor));
    return [...misconducts, ...beside, ...onTheClock];
  }

  const board = playOut(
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
      // 84.4 IX: the side "that shot second in the first" shots "will start first in the 'tie-break shots'". Each pair after them.
      opens: (first, pairs, attempts) => (pairs < attempts ? first : other(first)),
      box,
      gives(card, inShootout) {
        const { short } = penaltyOf(card);
        const forGood = (one: Card) => penaltyOf(one).minutes === Infinity;
        if (inShootout) {
          for (const player of [card.person, card.servedBy]) if (player !== null) mayNotShoot.add(player);
          // 84.4 III: he "must remain in the Penalty Box or in the Dressing Room until the end of the procedure". DIFFERS I4.
          box.stints.push({ side: card.side, short, calledAt: card.at, begunByGoalAt: null, parts: [{ card, left: forGood(card) ? Infinity : null, minor: false }] });
          return;
        }
        const his = box.cards.filter((one) => one !== card && one.side === card.side && one.person === card.person && card.person !== null && box.holds(one) && !forGood(one));
        if (!forGood(card) && his.some((one) => card.at === null || one.at !== card.at || !short || !penaltyOf(one).short))
          throw new Error(`${card.person} is already in the box, and this model does not say how he serves ${card.classKey} as well`);
        const { at } = card;
        if (at === null) {
          box.stints.push({ side: card.side, short, calledAt: null, begunByGoalAt: null, parts: partsOf(card) });
          return;
        }
        // One stoppage is one time of play, so what was called at it before is looked at again with this one. No time has gone by since. I3.
        const called = box.cards.filter((one) => one.at === at && (one === card || box.holds(one)));
        box.stints = [...box.stints.filter(({ calledAt }) => calledAt !== at), ...assess(called, at)];
        const waits = ({ parts }: Stint) => parts[0]!.left !== null;
        if ((["home", "away"] as const).some((side) => box.stints.filter((one) => one.side === side && one.short).slice(SKATERS - FEWEST).some(waits))) limits.add("I1");
      },
      /** 16.2: a minor ends when "(I) Is the Team scored against 'short-handed'? (II) Is the Team scored against serving a Minor Penalty on the
       *  clock?" are both yes. "This rule does not apply when a goal is scored on a 'Penalty Shot'." */
      concedes(side, moment, kind) {
        // Without a time nobody can say who was in the box. The entry's limit, not the book's.
        if (kind === "ps" || moment === null) return;
        if ([...pairs.values()].flat().some(([one, two]) => box.holds(one) !== box.holds(two))) limits.add("I6");
        if (inTheBox(side, moment).length <= inTheBox(other(side), moment).length) return;
        // "the one with the least amount of time on the clock". A minor that this very second's goal began is not ended by another one. One that
        // the clock began is, DIFFERS (c).
        const minors = inTheBox(side, moment).filter(({ parts, begunByGoalAt }) => parts[0]!.minor && parts[0]!.left !== null && begunByGoalAt !== moment);
        if (minors.length === 0) return;
        const ended = minors.reduce((least, one) => (one.parts[0]!.left! < least.parts[0]!.left! ? one : least));
        const before = box.serving(side);
        const [over] = ended.parts;
        box.keepOnly((part) => part !== over);
        // Table 14 A1: "First penalty ends, the second begins". D1: "Delayed penalty to A6 begins".
        for (const one of box.serving(side)) if (one === ended || !before.includes(one)) one.begunByGoalAt = moment;
      },
      /** 84.4 III: "Any Skater whose penalty had not been completed when the Overtime period ended (...) must remain in the Penalty Box". Any
       *  penalty, a coincidental one too. No clock runs, so none of them has a time any more. DIFFERS I4. */
      shootoutBegins() {
        for (const { parts } of box.stints)
          for (const { card, left } of parts) if (left !== null && left !== Infinity) for (const player of [card.person, card.servedBy]) if (player !== null) mayNotShoot.add(player);
        for (const { parts } of box.stints) for (const part of parts) if (part.left !== Infinity) part.left = null;
      },
      /** DIFFERS (g). */
      strength(inOvertime, moment) {
        const inIt = (side: Side) => box.cards.filter((card) => card.side === side && penaltyOf(card).short && box.holds(card)).length;
        boxed = skaters({ home: inIt("home"), away: inIt("away") }, inOvertime);
        const more = inTheBox("away", moment).length - inTheBox("home", moment).length;
        goal = { home: kindOf(more), away: kindOf(-more) };
        return skaters({ home: box.serving("home").length, away: box.serving("away").length }, inOvertime);
      },
    },
    clock,
  );
  return { ...board, limits, boxed, goal: board.timed ? goal : { home: null, away: null }, mayNotShoot };
}

/** `more`: skaters on the ice above the other side's. */
const kindOf = (more: number) => (more > 0 ? "pp" : more < 0 ? "sh" : null);
