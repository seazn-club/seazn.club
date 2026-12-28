// Field hockey by the rulebook, by hand: what the board of a match should say after a list of entries. A second, independent statement for
// `hockey-phone-rules.test.ts` to hold the phone board against. So it imports nothing: not the skins, not `period-*.ts`, not the engine.
// Whatever it took from them, it would agree with a mistake there. Its own tests, worked out on paper: `hockey-rules-model.test.ts`.
//
// Sources, read as text and not from memory:
//   FIH Rules of Hockey 2026, Rule 14.1: green "2 minutes of playing time", yellow "a minimum of 5 minutes", red for the rest of the match.
//   FIH Outdoor Tournament Regulations 2026, articles 3 and 4 (a second card for a player who is off) and Appendix 12 (the shoot-out).
// Not in a rulebook, and taken from the design of the phone pad (its R1 and R4, and section 6 for the break): what an entry without a time
// means, when a break ends on the screen, which card an entry that names no player ends, and when a card shows its time left: once somebody has
// read a clock in that period; and in a break too once somebody has in the match, while no entry has a later time than 0:00 of the period that comes.
// And which period an entry is of, for all of that: the one its own time says, wherever it stands. One of the last second can be saved after the
// whistle. One of the next period can stand before it, when the whistle was taken back and blown again. Without a time the whistles that stand before
// it say so, and only entries that still stand decide. So a goal without a time, saved before a whistle was blown again, counts for the period before.
//
// WHERE THE ENGINE (13.0.0) OR THE APPROVED BOARD IS KNOWN TO DIFFER. This model follows the book, and each place is marked DIFFERS below. The
// comparison may leave out these, by name, and nothing else. A difference that is not here is a finding, not one more thing to leave out.
//   F1  one player gets a second card while he is off. The book: its time is served after the first, and one player is short (Reg. 3e, 4f).
//       The engine: both run at once, two short.
//   F2  a yellow shown during the shoot-out. The book: that player takes no further part (App. 12, 16a). The board: over at once.
//   F3  a red entered with `minutes`. The book: for the rest of the match (14.1). The engine lets it run out.
//   F4  a green or yellow without a time, when the shoot-out begins. The book: he may take part, so the card is over (App. 12, 3). The engine
//       ends only cards that have a time, and keeps this one.
//   F5  an entry timed after the end of its period, because the scorer's clock ran on. The book counts "playing time" (14.1), and the period
//       had no more of it: a yellow at Q1 15:30 ends at Q2 5:00. The engine counts from the entry: Q2 5:30. The board's `timeLeft` takes the
//       clock's reading as this model does, in the last period too, but not the card's own time, which is the engine's. And in the last
//       period any entry timed past its length by as much as a card had left there makes the engine drop that card: a yellow at Q4 14:00 is
//       gone with a goal at Q4 19:00. The book: he still has four minutes to serve.
// TAKEN AS ENTERED: the minutes of a green or a yellow. 14.1 knows a green of two and a yellow of at least five. An entry with another number is
// not refused and not corrected, here and in the engine.
// NOT MODELLED: a division that gives one period a length of its own. Every period of a format has one length here.
// REFUSED, with a thrown error, so that a wrong input is not compared: an entry of another sport or stage, a time that goes back or is of a
// period that has not begun, one of a period whose whistle was taken back and not blown again, an early end that fits no card given, and a
// `clock` that is not of the period being played.

export type RuleEntry = readonly [type: string, payload: Record<string, unknown>, voids?: string];
/** `left`: seconds still to serve. Null: for the rest of the match, or nobody knows (no clock read, or a card without a time). */
export interface RuleMark {
  person: string | null;
  classKey: string;
  left: number | null;
}
export interface RuleBoard {
  /** The period being played, or in a break the one that comes. "SHOOTOUT". After the match: the one it was decided in. */
  period: string;
  stage: "play" | "break" | "shootout" | "over";
  /** The period the end key ends, as on the key: Q1 .. "FT", which is the last one of regulation time. "OT". Null: no end key. The entry's own
   *  `to` is the period after it, and FT from the last one and from OT.
   *  For Tasks 13 and 22: this model does not read `to`, and a plain fold of the engine takes a wrong one (`to: "Q4"` out of Q1 gives Q2). Only a
   *  fold with `strictFromSeq: 0` refuses it. Fold the sweeps with that, or a key with a wrong target passes on both sides. */
  endsWith: string | null;
  /** Seconds the face shows: 0 in the shoot-out and after the match. */
  face: number;
  /** Official: with the extra goal of an ice shoot-out win. */
  score: { home: number; away: number };
  /** The first to end first, then those without a time, then those for the rest of the match. None after the match. */
  marks: { home: readonly RuleMark[]; away: readonly RuleMark[] };
  /** Whether a mark can show its time left (R1). */
  timed: boolean;
  /** Players on the field or the ice. Null: nobody is short, or no teams are playing (shoot-out, over). */
  strength: { home: number; away: number } | null;
  /** `sudden`: the first series is level and over. */
  attempts: { home: readonly boolean[]; away: readonly boolean[]; next: "home" | "away" | null; sudden: boolean } | null;
  winner: "home" | "away" | "level" | null;
}

export interface FieldFormat {
  periods: 2 | 4;
  minutes: number;
  /** Players of a side, and the fewest that cards leave it. The fewest is a setting of the competition: Rule 14.1 names none. */
  players: { full: number; fewest: number };
  /** Minutes of the two cards that end. */
  cards: { green: number; yellow: number };
  /** Attempts a side in one series. Null: the match can end level. */
  shootout: number | null;
}
export const FIH_OUTDOOR: FieldFormat = { periods: 4, minutes: 15, players: { full: 11, fewest: 7 }, cards: { green: 2, yellow: 5 }, shootout: null };
export const FIH_SHOOTOUT: FieldFormat = { ...FIH_OUTDOOR, shootout: 5 };
/** The house's own youth format. No federation publishes one. */
export const FIH_YOUTH: FieldFormat = { ...FIH_OUTDOOR, minutes: 10, players: { full: 7, fewest: 4 }, cards: { green: 1, yellow: 3 } };

export function fieldBoard(ledger: readonly RuleEntry[], format: FieldFormat, clock: { period: string; elapsed: number } | null): RuleBoard {
  const box = new Box(Infinity);
  const { full, fewest } = format.players;
  return playOut(
    ledger,
    {
      sport: "hockey",
      periods: format.periods === 4 ? ["Q1", "Q2", "Q3", "Q4"] : ["H1", "H2"],
      minutes: format.minutes,
      overtime: null,
      attempts: format.shootout,
      clockRuns: "up",
      winnerGoal: 0,
      // App. 12, 20c: "the team whose player took the first shoot-out in a series defends the first shoot-out of the next series". 21b: "the
      // team which starts each shoot-out series alternates for each series".
      opens: (first, pairs, attempts) => (Math.floor(pairs / attempts) % 2 === 0 ? first : other(first)),
      box,
      gives(card, inShootout) {
        if (card.classKey !== "green" && card.classKey !== "yellow" && card.classKey !== "red") throw new Error(`no card ${card.classKey} in field hockey`);
        // App. 12, 15: "but not by a green card during the shoot-out competition".
        if (inShootout && card.classKey === "green") return;
        // DIFFERS F3 and F2.
        const time = card.classKey === "red" ? Infinity : inShootout || card.at === null ? null : 60 * (card.minutes ?? format.cards[card.classKey]);
        const part: Part = { card, left: time, minor: false };
        // 14.1: "for the duration of each temporary suspension, the offending team plays with one fewer player": one for each player who is off.
        // DIFFERS F1. Reg. 3e: "the time shall be added ... and served immediately after the end of the first suspension".
        const off = box.stints.find(({ side, parts }) => side === card.side && card.person !== null && parts[0]!.card.person === card.person);
        if (off === undefined) box.stints.push({ side: card.side, short: true, calledAt: card.at, begunByGoalAt: null, parts: [part] });
        else off.parts.push(part);
      },
      /** No card ends with a goal. */
      concedes() {},
      /** App. 12, 3: after a red he "cannot take part", after a green or yellow he may, "even if the period ... has not been completed". So that
       *  card is over, with a time or without. DIFFERS F4. */
      shootoutBegins: () => box.keepOnly(({ left }) => left === Infinity),
      strength() {
        const off = { home: box.serving("home").length, away: box.serving("away").length };
        if (off.home === 0 && off.away === 0) return null;
        return { home: Math.max(fewest, full - off.home), away: Math.max(fewest, full - off.away) };
      },
    },
    clock,
  );
}

// ---- What the two books share: a match in periods, a box with a clock, and a shoot-out in turns. `_icehockey-rules.ts` uses it too. Every
// rule on which the books are not the same is a field of `Course`.

export type Side = "home" | "away";
export const other = (side: Side): Side => (side === "home" ? "away" : "home");

/** One card or penalty as entered. `at`: seconds of play since the match began. The end of a period and 0:00 of the next are one second of
 *  play. `moment` tells them apart: it has the period too. Both null: entered without a time. */
export interface Card {
  side: Side;
  person: string | null;
  classKey: string;
  minutes: number | undefined;
  at: number | null;
  moment: string | null;
  /** Who is entered as serving it in his place. */
  servedBy: string | null;
}
/** One piece of time to serve. `left` null: no time to count. Infinity: for the rest of the match. */
export interface Part {
  card: Card;
  left: number | null;
  /** A goal can end it. */
  minor: boolean;
}
/** What one player serves, in a row. */
export interface Stint {
  side: Side;
  /** His team plays without him. */
  short: boolean;
  calledAt: number | null;
  /** The moment of the goal that made the present part begin. */
  begunByGoalAt: string | null;
  parts: Part[];
}

export class Box {
  stints: Stint[] = [];
  /** Every card, in the order entered. */
  readonly cards: Card[] = [];
  now = 0;
  /** `places`: how many of a side can serve at once. The others wait, and their time stands. */
  constructor(private readonly places: number) {}

  /** The players a side is short of. */
  serving(side: Side): Stint[] {
    return this.stints.filter((stint) => stint.side === side && stint.short).slice(0, this.places);
  }
  holds(card: Card): boolean {
    return this.stints.some(({ parts }) => parts.some((part) => part.card === card));
  }
  keepOnly(keeps: (part: Part) => boolean): void {
    for (const stint of this.stints) stint.parts = stint.parts.filter(keeps);
    this.stints = this.stints.filter(({ parts }) => parts.length > 0);
  }
  private running(): Part[] {
    const onTheClock = [...this.serving("home"), ...this.serving("away")];
    return this.stints.filter((stint) => !stint.short || onTheClock.includes(stint)).map(({ parts }) => parts[0]!);
  }
  /** Play goes on to `to`. One step for each penalty that ends on the way, because another can begin there. */
  pass(to: number): void {
    while (this.now < to) {
      const running = this.running().filter(({ left }) => left !== null);
      const step = Math.min(to - this.now, ...running.map(({ left }) => left!));
      this.now += step;
      for (const part of running) part.left! -= step;
      this.keepOnly(({ left }) => left !== 0);
    }
  }
  /** One early end. R4: the first card that fits, in the order entered, as the box stood after the entry before. That can be one that has run
   *  out since: then the running one behind it stays, and takes a second entry. If the only one that fits is over already, nothing changes.
   *  A card for the rest of the match cannot be ended. */
  end(side: Side, person: unknown, classKey: unknown, at: number): void {
    const forGood = (card: Card) => this.stints.some(({ parts }) => parts.some((part) => part.card === card && part.left === Infinity));
    const fits = this.cards.filter((one) => one.side === side && !forGood(one) && (person === undefined || one.person === person) && (classKey === undefined || one.classKey === classKey));
    const card = fits.find((one) => this.holds(one));
    if (fits.length === 0) throw new Error(`no card to end for ${side}: ${String(person)}, ${String(classKey)}`);
    this.pass(at);
    this.keepOnly((part) => part.card !== card);
  }
  /** When each card will be over if nothing more happens. A card that is not in here has no end. */
  private ends(): ReadonlyMap<Card, number> {
    const later = new Box(this.places);
    later.now = this.now;
    later.stints = this.stints.map((stint) => ({ ...stint, parts: stint.parts.map((part) => ({ ...part })) }));
    const ends = new Map<Card, number>();
    for (;;) {
      const next = Math.min(...later.running().map(({ left }) => left ?? Infinity));
      if (next === Infinity) return ends;
      later.pass(later.now + next);
      for (const card of this.cards) if (this.holds(card) && !ends.has(card) && !later.holds(card)) ends.set(card, later.now);
    }
  }
  marks(side: Side, clockKnown: boolean): RuleMark[] {
    const ends = this.ends();
    return this.cards
      .filter((card) => card.side === side && this.holds(card))
      .map((card) => {
        // Two halves of a double minor can run side by side, one of them served by a substitute: then the longer one is what is left of it.
        const each = this.stints.map(({ parts }) => parts.filter((part) => part.card === card).map(({ left }) => left)).filter((lefts) => lefts.length > 0);
        const left = each.some((lefts) => lefts.includes(null)) ? null : Math.max(...each.map((lefts) => lefts.reduce<number>((sum, one) => sum + one!, 0)));
        return { card, left, order: left === Infinity ? Infinity : (ends.get(card) ?? Number.MAX_VALUE) };
      })
      .sort((a, b) => (a.order === b.order ? 0 : a.order - b.order))
      .map(({ card, left }) => ({ person: card.person, classKey: card.classKey, left: clockKnown && left !== Infinity ? left : null }));
  }
}

export interface Course {
  sport: "hockey" | "icehockey";
  periods: readonly string[];
  minutes: number;
  overtime: { minutes: number } | null;
  /** Attempts a side in the first series. Null: no shoot-out. */
  attempts: number | null;
  clockRuns: "up" | "down";
  /** What winning the shoot-out adds to the score. */
  winnerGoal: 0 | 1;
  /** Who takes the first attempt of the next pair, after `pairs` full ones. */
  opens(first: Side, pairs: number, attempts: number): Side;
  box: Box;
  gives(card: Card, inShootout: boolean): void;
  concedes(side: Side, moment: string | null, kind: unknown): void;
  shootoutBegins(): void;
  /** `moment`: now, as a card's `moment` says it. */
  strength(inOvertime: boolean, moment: string): { home: number; away: number } | null;
}

interface Time {
  period: string;
  elapsed: number;
}
type Stage = RuleBoard["stage"] | "before";
const RUNNING: readonly Stage[] = ["play", "break"];
const NOT_OVER: readonly Stage[] = ["before", "play", "break", "shootout"];
/** The entries of a match and when each is possible. Anything else is no entry of these sports, and a mistake in the test that made it. */
const BELONGS: Readonly<Record<string, readonly Stage[]>> = {
  "core.start": ["before"],
  "core.lineup.substitution": NOT_OVER,
  "core.lineup.retirement": NOT_OVER,
  "suspension.start": NOT_OVER,
  "suspension.end": NOT_OVER,
  goal: RUNNING,
  "period.advance": RUNNING,
  clock: RUNNING,
  set_piece: RUNNING,
  shot: RUNNING,
  "shootout.attempt": ["shootout"],
};

interface Standing {
  type: string;
  payload: Record<string, unknown>;
  /** Whistles that had been blown, and not taken back, when it was saved. */
  begun: number;
}

/** Without the entries that were taken back. The third part of an entry is the id of the one it takes back: `e-4` is the fifth. */
function standing(ledger: readonly RuleEntry[]): readonly Standing[] {
  const back = new Set<string>();
  const saved: Standing[] = [];
  const whistles = new Set<string>();
  ledger.forEach(([type, payload, voids], i) => {
    if (voids !== undefined && !ledger.some((_, at) => voids === `e-${at}`)) throw new Error(`an entry takes back ${voids}, which is not there`);
    if (voids !== undefined) back.add(voids);
    whistles.delete(voids ?? "");
    saved.push({ type, payload, begun: whistles.size });
    if (type.endsWith(".period.advance")) whistles.add(`e-${i}`);
  });
  return saved.filter((_, i) => ledger[i]![2] === undefined && !back.has(`e-${i}`));
}

/** The standing entries in the order of play: all of a period, then the whistle that ends it. `placeOf` is the period of a time. */
function inOrderOfPlay(entries: readonly Standing[], placeOf: (time: Time) => number): readonly Standing[] {
  let whistles = 0;
  let latest = { order: -1, elapsed: 0 };
  const placed = entries.map((entry) => {
    const { type, payload, begun } = entry;
    const stamp = payload.at as Time | undefined;
    if (stamp !== undefined) {
      const order = placeOf(stamp);
      if (order > begun) throw new Error(`${type} has a time of ${stamp.period}, and ${stamp.period} has not begun`);
      if (order < latest.order || (order === latest.order && stamp.elapsed < latest.elapsed)) throw new Error(`${type} at ${stamp.period} ${stamp.elapsed} goes back in time`);
      latest = { order, elapsed: stamp.elapsed };
    }
    if (type.endsWith(".period.advance")) return { entry, period: whistles++, last: 1 };
    if (stamp !== undefined) return { entry, period: Math.max(0, placeOf(stamp)), last: 0 };
    // Of a goal without a time nobody can say more than the whistles it stands between. Cards and their ends keep the order they were entered in: an
    // early end is for the first that fits.
    return { entry, period: type.endsWith(".goal") ? whistles : Math.max(whistles, latest.order), last: 0 };
  });
  const lost = placed.find(({ period, last }) => last === 0 && period > whistles);
  if (lost !== undefined) throw new Error(`${lost.entry.type} is of a period whose whistle was taken back`);
  return placed.sort((a, b) => a.period - b.period || a.last - b.last).map(({ entry }) => entry);
}

function sideOf(by: unknown): Side {
  if (by === "H") return "home";
  if (by === "A") return "away";
  throw new Error(`an entry by nobody of this match: ${String(by)}`);
}

export function playOut(ledger: readonly RuleEntry[], course: Course, clock: Time | null): RuleBoard {
  const { box, periods, overtime } = course;
  const names = overtime === null ? periods : [...periods, "OT"];
  const lengthOf = (i: number) => 60 * (i < periods.length ? course.minutes : overtime!.minutes);
  const startOf = (i: number): number => (i === 0 ? 0 : startOf(i - 1) + lengthOf(i - 1));
  /** Seconds of play since the match began. Only play counts (14.1: "playing time"), so a clock that runs on after a period adds nothing, and a
   *  break is no time. DIFFERS F5, and I5 in ice hockey. */
  const secondsAt = ({ period, elapsed }: Time): number => {
    if (period === "pre") return 0;
    if (period === "SHOOTOUT") return startOf(names.length);
    const i = names.indexOf(period);
    if (i < 0) throw new Error(`no period ${period} in this format`);
    return startOf(i) + Math.min(elapsed, lengthOf(i));
  };

  let stage: Stage = "before";
  let at = -1;
  let shootout = false;
  /** The newest time entered in this period, and whether anybody has read a clock: in this period, in the match. */
  let newest = 0;
  let readHere = false;
  let readEver = false;
  let winner: RuleBoard["winner"] = null;
  let first: Side | null = null;
  const score = { home: 0, away: 0 };
  const attempts: Record<Side, boolean[]> = { home: [], away: [] };

  const placeOf = ({ period }: Time) => {
    const place = period === "pre" ? -1 : period === "SHOOTOUT" ? names.length : names.indexOf(period);
    if (place < 0 && period !== "pre") throw new Error(`no period ${period} in this format`);
    return place;
  };
  for (const { type, payload } of inOrderOfPlay(standing(ledger), placeOf)) {
    const name = type.startsWith(`${course.sport}.`) ? type.slice(course.sport.length + 1) : type;
    if (BELONGS[name]?.includes(stage) !== true) throw new Error(`${type} does not belong in ${stage}`);
    const stamp = payload.at as Time | undefined;
    const when = stamp === undefined ? null : secondsAt(stamp);
    if (stamp !== undefined && placeOf(stamp) === at) newest = stamp.elapsed;
    const moment = stamp === undefined ? null : `${stamp.period} ${when}`;
    if (name === "suspension.end") {
      box.end(sideOf(payload.by), payload.person, payload.class, when ?? box.now);
      continue;
    }
    if (when !== null) box.pass(when);
    if (name === "core.start") {
      at = 0;
      stage = "play";
    } else if (name === "clock") {
      if (stamp !== undefined) readHere = readEver = true;
      if (payload.running === true) stage = "play";
    } else if (name === "suspension.start") {
      const { by, person, class: classKey, minutes, servedBy } = payload as { by: string; person?: string; class: string; minutes?: number; servedBy?: string };
      const card: Card = { side: sideOf(by), person: person ?? null, classKey, minutes, at: when, moment, servedBy: servedBy ?? null };
      box.cards.push(card);
      course.gives(card, shootout);
    } else if (name === "goal") {
      const by = sideOf(payload.by);
      const scorer = payload.kind === "og" ? other(by) : by;
      score[scorer] += 1;
      stage = "play";
      course.concedes(other(scorer), moment, payload.kind);
      if (at === periods.length) winner = scorer; // The first goal of overtime wins.
    } else if (name === "period.advance") {
      // The period is over, whatever the clock says: a card whose time ends inside it has ended.
      box.pass(startOf(at) + lengthOf(at));
      newest = 0;
      readHere = false;
      const last = at === periods.length - 1;
      if (at < periods.length - 1 || (last && score.home === score.away && overtime !== null)) {
        at += 1;
        stage = "break";
      } else if (score.home !== score.away) winner = score.home > score.away ? "home" : "away";
      else if (course.attempts === null) winner = "level";
      else {
        stage = "shootout";
        shootout = true;
        course.shootoutBegins();
      }
    } else if (name === "shootout.attempt") {
      const by = sideOf(payload.by);
      first ??= by;
      if (payload.void === true) continue; // A retake is no attempt. It still says who began.
      attempts[by].push(payload.scored === true);
      const ahead = leader(attempts, course.attempts!);
      if (ahead !== null) {
        score[ahead] += course.winnerGoal;
        winner = ahead;
      }
    }
    if (winner !== null) {
      stage = "over";
      box.keepOnly(() => false);
    }
  }

  if (stage === "before") throw new Error("the match has not started: the start screen has no board");
  const running = RUNNING.includes(stage);
  const period = shootout ? "SHOOTOUT" : names[at]!;
  if (clock !== null && clock.period !== period) throw new Error(`a clock of ${clock.period} in ${period}`);
  const elapsed = Math.max(newest, clock?.elapsed ?? 0);
  if (running) box.pass(startOf(at) + Math.min(elapsed, lengthOf(at)));
  // R1: play is on and nobody reads a clock, so nobody knows how much is served. In a break nothing has been played yet, so all of it is left; but not
  // once an entry says that time has passed, as one does that was made before the clock's start was taken back.
  const timed = clock !== null || readHere || (stage === "break" && readEver && newest === 0);
  const taken = attempts.home.length + attempts.away.length;
  const series = 2 * (course.attempts ?? 0);
  const inOvertime = at === periods.length;
  return {
    period,
    stage,
    endsWith: !running ? null : at === periods.length - 1 ? "FT" : names[at]!,
    face: !running ? 0 : course.clockRuns === "up" ? elapsed : Math.max(0, lengthOf(at) - elapsed),
    score,
    marks: { home: box.marks("home", timed), away: box.marks("away", timed) },
    timed,
    strength: running ? course.strength(inOvertime, `${period} ${box.now}`) : null,
    attempts: !shootout ? null : { ...attempts, next: stage === "over" ? null : nextUp(), sudden: taken > series || (taken === series && stage !== "over") },
    winner,
  };

  function nextUp(): Side | null {
    if (first === null) return null; // The toss decides (App. 12, 6), and the board does not know it.
    const { home, away } = attempts;
    if (home.length !== away.length) return home.length < away.length ? "home" : "away";
    return course.opens(first, home.length, course.attempts!);
  }
}

/** App. 12, 14: "The team scoring the most goals (or ahead by more goals than the other team has untaken shoot-outs available) is the
 *  winner". 20d, after the first series: "one more goal than the opposing team after each team has taken the same number". */
function leader(attempts: Record<Side, boolean[]>, series: number): Side | null {
  const goals = (side: Side) => attempts[side].filter(Boolean).length;
  const lead = goals("home") - goals("away");
  const ahead: Side = lead > 0 ? "home" : "away";
  if (attempts.home.length <= series && attempts.away.length <= series) return Math.abs(lead) > series - attempts[other(ahead)].length ? ahead : null;
  return lead !== 0 && attempts.home.length === attempts.away.length ? ahead : null;
}
