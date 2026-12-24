// Field hockey by the rulebook, by hand: what the board of a match should say after a list of entries. A second, independent statement for
// `hockey-phone-rules.test.ts` to hold the phone board against. So it imports nothing: not the skins, not `period-*.ts`, not the engine.
// Whatever it took from them, it would agree with a mistake there. Its own tests, worked out on paper: `hockey-rules-model.test.ts`.
//
// Sources, read as text and not from memory:
//   FIH Rules of Hockey 2026, Rule 14.1: green "2 minutes of playing time", yellow "a minimum of 5 minutes", red for the rest of the match.
//   FIH Outdoor Tournament Regulations 2026, articles 3 and 4 (a second card for a player who is off) and Appendix 12 (the shoot-out).
// Not in a rulebook, and taken from the design of the phone pad (its R1 and R4, and section 6 for the break): what an entry without a time
// means, when a break ends on the screen, and which card an entry that names no player ends.
//
// WHERE THE ENGINE OR THE APPROVED BOARD IS KNOWN TO DIFFER. Each place is marked DIFFERS below. The comparison leaves out exactly these:
//   F1  one player gets a second card while he is off. The book: its time is served after the first, and one player is short (Reg. 3e, 4f).
//       The engine: both run at once, two short.
//   F2  a yellow shown during the shoot-out. The book: that player takes no further part (App. 12, 16a). The board: over at once.
//   F3  a red entered with `minutes`. The book: for the rest of the match. The engine lets it run out.
// Every period of a format has one length here. A division that gives one period a length of its own is not modelled.

export type RuleEntry = readonly [type: string, payload: Record<string, unknown>, voids?: string];
/** `left`: seconds still to serve. Null: for the rest of the match, or nobody knows (no clock in the match, or a card without a time). */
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
   *  `to` is the period after it, and FT from the last one and from OT. */
  endsWith: string | null;
  /** Seconds the face shows: 0 in the shoot-out and after the match. */
  face: number;
  /** Official: with the extra goal of an ice shoot-out win. */
  score: { home: number; away: number };
  /** The first to end first, then those without a time, then those for the rest of the match. None after the match. */
  marks: { home: readonly RuleMark[]; away: readonly RuleMark[] };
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
      /** App. 12, 3: after a red he "cannot take part", after a green or yellow he may, "even if the period ... has not been completed". */
      shootoutBegins: () => box.keepOnly(({ left }) => left === null || left === Infinity),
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

/** One card or penalty as entered. `at`: seconds of play since the match began; null: entered without a time. */
export interface Card {
  side: Side;
  person: string | null;
  classKey: string;
  minutes: number | undefined;
  at: number | null;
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
  /** The time of the goal that made the present part begin. */
  begunByGoalAt: number | null;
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
   *  out since: then the running one behind it stays, and takes a second entry. A card for the rest of the match cannot be ended. */
  end(side: Side, person: unknown, classKey: unknown, at: number): void {
    const forGood = (card: Card) => this.stints.some(({ parts }) => parts.some((part) => part.card === card && part.left === Infinity));
    const card = this.cards.find(
      (one) => one.side === side && this.holds(one) && !forGood(one) && (person === undefined || one.person === person) && (classKey === undefined || one.classKey === classKey),
    );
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
        // Two halves of a double minor can run side by side: then the longer one is what is left of it.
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
  concedes(side: Side, at: number | null, kind: unknown): void;
  shootoutBegins(): void;
  strength(inOvertime: boolean): { home: number; away: number } | null;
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

/** Without the entries that were taken back. The third part of an entry is the id of the one it takes back: `e-4` is the fifth. */
function standing(ledger: readonly RuleEntry[]): readonly RuleEntry[] {
  const back = new Set<string>();
  for (const [, , voids] of ledger) {
    if (voids === undefined) continue;
    if (!ledger.some((_, i) => voids === `e-${i}`)) throw new Error(`an entry takes back ${voids}, which is not there`);
    back.add(voids);
  }
  return ledger.filter(([, , voids], i) => voids === undefined && !back.has(`e-${i}`));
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
  /** Seconds of play since the match began. Only play counts, so a clock that runs on after a period adds nothing, and a break is no time. */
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
  /** The newest time entered in this period, and whether a clock was ever used. */
  let newest = 0;
  let clockUsed = clock !== null;
  let winner: RuleBoard["winner"] = null;
  let first: Side | null = null;
  const score = { home: 0, away: 0 };
  const attempts: Record<Side, boolean[]> = { home: [], away: [] };

  for (const [type, payload] of standing(ledger)) {
    const name = type.startsWith(`${course.sport}.`) ? type.slice(course.sport.length + 1) : type;
    if (BELONGS[name]?.includes(stage) !== true) throw new Error(`${type} does not belong in ${stage}`);
    const stamp = payload.at as Time | undefined;
    const when = stamp === undefined ? null : secondsAt(stamp);
    if (stamp !== undefined && stamp.period === names[at]) newest = Math.max(newest, stamp.elapsed);
    if (name === "suspension.end") {
      box.end(sideOf(payload.by), payload.person, payload.class, when ?? box.now);
      continue;
    }
    if (when !== null) box.pass(when);
    if (name === "core.start") {
      at = 0;
      stage = "play";
    } else if (name === "clock") {
      clockUsed ||= stamp !== undefined;
      if (payload.running === true) stage = "play";
    } else if (name === "suspension.start") {
      const { by, person, class: classKey, minutes } = payload as { by: string; person?: string; class: string; minutes?: number };
      const card: Card = { side: sideOf(by), person: person ?? null, classKey, minutes, at: when };
      box.cards.push(card);
      course.gives(card, shootout);
    } else if (name === "goal") {
      const by = sideOf(payload.by);
      const scorer = payload.kind === "og" ? other(by) : by;
      score[scorer] += 1;
      stage = "play";
      course.concedes(other(scorer), when, payload.kind);
      if (at === periods.length) winner = scorer; // The first goal of overtime wins.
    } else if (name === "period.advance") {
      // The period is over, whatever the clock says: a card whose time ends inside it has ended.
      box.pass(startOf(at) + lengthOf(at));
      newest = 0;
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
  const elapsed = clock !== null && clock.period === names[at] ? Math.max(newest, clock.elapsed) : newest;
  if (running) box.pass(startOf(at) + Math.min(elapsed, lengthOf(at)));
  const taken = attempts.home.length + attempts.away.length;
  const series = 2 * (course.attempts ?? 0);
  const inOvertime = at === periods.length;
  return {
    period: shootout ? "SHOOTOUT" : names[at]!,
    stage,
    endsWith: !running ? null : at === periods.length - 1 ? "FT" : names[at]!,
    face: !running ? 0 : course.clockRuns === "up" ? elapsed : Math.max(0, lengthOf(at) - elapsed),
    score,
    marks: { home: box.marks("home", clockUsed), away: box.marks("away", clockUsed) },
    strength: running ? course.strength(inOvertime) : null,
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
