// The football phone board against the Laws of the Game: every way the periods of a match can end, every shoot-out up to the regular kicks and sudden
// death to ten each, and random matches with own goals, cards, substitutions and entries taken back. What each board should say comes from `playOut`
// and the three `...ByTheLaws` below, written by hand from Laws 3, 7, 10 and 12. Take nothing for them from the skin or from the engine's rules: they
// would agree with a mistake there. Football only, as those Laws are.
//
// A normal run checks every fifth ledger. All of them, from apps/web:
//   PAD_RULES_FULL=1 DATABASE_URL= ../../node_modules/.bin/vitest run src/components/v2/scorepad/v3/skins/__tests__/football-phone-rules.test.ts --testTimeout=600000
//
// It stops at the first difference and prints that ledger as one line of JSON. To see it again: `check(<the JSON>)` in a test here.
import { isDeepStrictEqual } from "node:util";
import type { Lineup, LineupPair } from "@seazn/engine/core";
import type { FootballCfg } from "@seazn/engine/sports/football";
import { describe, expect, it } from "vitest";
import { footballCfg, lineupsFor } from "../../__tests__/_football-fold";
import type { PhoneClockBoard, PhoneKicksBoard } from "../../phone/types";
import type { PadHostView } from "../../types";
import { footballFollowUp, footballPhoneBoard } from "../football-phone";
import { buildSwap } from "../football";
import { answered, goal, phaseOf, t, undo, viewOf, whistle, type Entry } from "./_football-phone";

const FULL = process.env.PAD_RULES_FULL === "1";
/** Odd, because many ledgers come in pairs that differ only in the last kick or in which team is ahead. */
const STEP = FULL ? 1 : 5;
const SEED = 12345;

/** The rules a competition may choose (Laws 3, 7 and 10). */
interface Format {
  quarters: boolean;
  minutes: number;
  /** Minutes of each half of extra time. Null: there is none. */
  extra: number | null;
  /** Kicks of each team before sudden death. Null: a level match is a draw. */
  kicks: number | null;
  /** How many substitutions each team has. Null: no limit. "rolling": no limit, and who came off may return. */
  subs: number | "rolling" | null;
}
interface Ledger {
  about: "board" | "people";
  format: Format;
  /** After the start of the match. The first is `e-1`. */
  events: readonly Entry[];
  /** What the clock has counted in this period, in seconds. None: it was not started. */
  now?: number;
}

const LEAGUE: Format = { quarters: false, minutes: 45, extra: null, kicks: null, subs: null };
/** As `viewOf` names them. Side 0 is home. */
const TEAMS = ["Westbrook FC", "Harbour Town"] as const;
type Side = 0 | 1;
const BOTH: readonly Side[] = [0, 1];
const other = (side: Side): Side => (side === 0 ? 1 : 0);

// ---- The Laws, by hand

interface Period {
  id: string;
  words: string;
  /** The whistle that ends it, and how it is said. */
  whistle: string;
  said: string;
  /** In seconds of the match. */
  starts: number;
  lasts: number;
}
const HALVES = [["H1", "First half", "HT", "Half-time"], ["H2", "Second half", "FT", "Full-time"]] as const;
const QUARTERS = [
  ["H1", "First quarter", "QT", "Quarter-time"], ["Q2", "Second quarter", "HT", "Half-time"],
  ["Q3", "Third quarter", "3QT", "Three-quarter-time"], ["Q4", "Fourth quarter", "FT", "Full-time"],
] as const;
const EXTRA = [["ET_H1", "Extra time — first half", "ET_HT", "Extra time — half-time"], ["ET_H2", "Extra time — second half", "ET_FT", "End of extra time"]] as const;

function periodsOf({ quarters, minutes, extra }: Format): Period[] {
  const regular = quarters ? QUARTERS : HALVES;
  return [...regular, ...(extra === null ? [] : EXTRA)].map(([id, words, whistled, said], i) => {
    const [before, late] = [Math.min(i, regular.length), Math.max(i - regular.length, 0)];
    return { id, words, whistle: whistled, said, starts: 60 * (before * minutes + late * (extra ?? 0)), lasts: 60 * (i < regular.length ? minutes : extra!) };
  });
}

/** Its people by shirt number. */
interface Team {
  goals: number;
  pitch: number[];
  /** Who may still come on: nobody who was taken off for good or sent off. */
  bench: number[];
  subsUsed: number;
  cautioned: number[];
  yellows: number;
  reds: number;
}
interface Match {
  teams: readonly [Team, Team];
  /** The one that is played, or the last one that was. */
  period: Period;
  /** The break before it goes on until its clock starts or a goal is scored in it. */
  pause: string | null;
  started: boolean;
  stoppedAt: number;
  /** Null: not in the kicks. */
  kicks: { side: Side; scored: boolean }[] | null;
  over: boolean;
  winner: Side | null;
}

/** Law 10: the kicks are over when one team has more goals than the other can still score; after that, when both have had the same number of kicks. */
function winnerOfKicks(kicks: NonNullable<Match["kicks"]>, regular: number): Side | null {
  const taken = (side: Side) => kicks.filter((kick) => kick.side === side).length;
  const scored = (side: Side) => kicks.filter((kick) => kick.side === side && kick.scored).length;
  const decided = (side: Side) => {
    const lead = scored(side) - scored(other(side));
    return taken(0) >= regular && taken(1) >= regular ? taken(0) === taken(1) && lead > 0 : lead > regular - taken(other(side));
  };
  return BOTH.find(decided) ?? null;
}

const shirt = (id: unknown) => Number(String(id).slice(1));

/** Null: something the Laws do not allow, which is no match. */
function playOut(format: Format, entries: readonly Entry[]): Match | null {
  const periods = periodsOf(format);
  const team = (): Team => ({ goals: 0, pitch: PITCH, bench: BENCH, subsUsed: 0, cautioned: [], yellows: 0, reds: 0 });
  const at: Match = { teams: [team(), team()], period: periods[0]!, pause: null, started: false, stoppedAt: 0, kicks: null, over: false, winner: null };
  for (const [type, payload = {}] of entries) {
    if (at.over) return null;
    const side = payload.by === "H" ? 0 : 1;
    const own = at.teams[side];
    if (type === "football.clock") {
      at.started = true;
      at.pause = null;
    } else if (type === "football.goal") {
      if (payload.scorer !== undefined && !own.pitch.includes(shirt(payload.scorer))) return null;
      // Law 10: a goal is for the team that attacks that goal, whoever put it in.
      at.teams[payload.ownGoal === true ? other(side) : side].goals++;
      at.pause = null;
    } else if (type === "football.card") {
      const person = shirt(payload.person);
      if (![...own.pitch, ...own.bench].includes(person)) return null;
      // Law 12: a second caution in the same match is a sending-off, and only that.
      if (own.cautioned.includes(person) !== (payload.color === "second_yellow") && payload.color !== "red") return null;
      if (payload.color === "yellow") {
        own.yellows++;
        own.cautioned = [...own.cautioned, person];
      } else {
        own.reds++;
        own.pitch = own.pitch.filter((one) => one !== person);
        own.bench = own.bench.filter((one) => one !== person);
        // Law 3: a match does not go on with fewer than seven players in a team.
        if (own.pitch.length < 7) return null;
      }
    } else if (type === "football.sub") {
      const [off, on] = [shirt(payload.off), shirt(payload.on)];
      if (!own.pitch.includes(off) || !own.bench.includes(on) || own.subsUsed === format.subs) return null;
      own.subsUsed++;
      own.pitch = [...own.pitch.filter((one) => one !== off), on];
      own.bench = [...own.bench.filter((one) => one !== on), ...(format.subs === "rolling" ? [off] : [])];
    } else if (type === "football.period") {
      const next = periods[periods.indexOf(at.period) + 1];
      const [home, away] = at.teams.map(({ goals }) => goals) as [number, number];
      at.started = false;
      at.stoppedAt = (payload.at as { elapsed: number } | undefined)?.elapsed ?? 0;
      // Law 10: extra time only when it is level, and then all of it; the kicks only when it is level after everything.
      if (next !== undefined && (at.period.whistle !== "FT" || home === away)) {
        at.pause = at.period.said;
        at.period = next;
      } else if (home === away && format.kicks !== null) {
        at.kicks = [];
      } else {
        at.over = true;
        at.winner = home === away ? null : home > away ? 0 : 1;
      }
    } else if (type === "football.shootout.kick") {
      // Law 10: the teams take turns.
      if (at.kicks === null || at.kicks.at(-1)?.side === side) return null;
      at.kicks.push({ side, scored: payload.scored === true });
      at.winner = winnerOfKicks(at.kicks, format.kicks!);
      at.over = at.winner !== null;
    }
  }
  return at;
}

/** What still counts: no voids, and nothing they took back. */
function standing(events: readonly Entry[]): Entry[] {
  const voided = new Set(events.map(([, , voids]) => voids));
  return events.filter(([, , voids], i) => voids === undefined && !voided.has(`e-${i + 1}`));
}

const digits = (seconds: number) => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
/** The time of the match: 45+2:10 is 2:10 into the added time of the first half. */
const reads = ({ starts, lasts }: Period, played: number) => (played <= lasts ? digits(starts + played) : `${(starts + lasts) / 60}+${digits(played - lasts)}`);

/** What the end of this period records: Law 7 has the referee play at least the added minutes that were announced, so only whole ones count. The pad
 *  leaves out more than half an hour, which is a clock that nobody stopped. */
function endingAt({ id, whistle: phase, lasts }: Period, now: number | undefined): Entry {
  const added = now === undefined ? 0 : Math.floor((now - lasts) / 60);
  return ["football.period", { phase, ...(now === undefined ? {} : { at: { period: id, elapsed: now } }), ...(added >= 1 && added <= 30 ? { addedMinutes: added } : {}) }];
}

function clockByTheLaws({ events, now }: Ledger, { teams, period, pause, started, stoppedAt, over, winner }: Match) {
  return {
    clock: reads(period, over ? stoppedAt : (now ?? 0)),
    words: over ? "Match over" : (pause ?? period.words),
    toggle: over ? null : [started ? "Resume" : "Start", "Pause"],
    teams: teams.map(({ goals }) => `${goals}${over ? "" : ", Goal"}`),
    // Right after the start there is nothing to end.
    end: over ? null : [period.said, standing(events).length === 0 ? null : endingAt(period, now)],
    result: !over ? null : winner === null ? "Draw" : `${TEAMS[winner]} won`,
  };
}

function kicksByTheLaws({ format }: Ledger, { teams, kicks, over, winner }: Match) {
  const regular = format.kicks!;
  const own = BOTH.map((side) => kicks!.filter((kick) => kick.side === side).map(({ scored }) => (scored ? "+" : "-")).join(""));
  const scored = own.map((row) => row.replaceAll("-", "").length);
  const rounds = Math.max(...own.map((row) => row.length));
  const last = kicks!.at(-1);
  const next = over || last === undefined ? null : other(last.side);
  const sudden = rounds > regular || (!over && own.every((row) => row.length === regular));
  return {
    title: `Shoot-out · Score ${teams[0].goals}–${teams[1].goals}`,
    count: over ? null : sudden ? "Sudden death" : `Kick ${next === null ? 1 : own[next]!.length + 1} of ${regular}`,
    ask: over ? "" : next === null ? "Who kicks first?" : `Next kicker: ${TEAMS[next]}`,
    // "+" in, "-" not in, ">" the next one, "o" to come. After "|" the last two rounds of sudden death.
    rows: BOTH.map((side) => {
      const turn = side === next ? ">" : "";
      return sudden ? `${own[side]!.slice(0, regular)}|${own[side]!.slice(Math.max(regular, rounds - 2))}${turn}` : `${own[side]}${turn}`.padEnd(regular, "o");
    }),
    scored: scored.map(String),
    keys: over ? null : next === null ? [...TEAMS] : [["Scored", { by: "HA"[next], scored: true }], ["Missed", { by: "HA"[next], scored: false }]],
    result: winner === null ? null : `${TEAMS[winner]} won ${scored[winner]}–${scored[other(winner)]} on penalties`,
  };
}

/** Each list is by shirt number. */
function peopleByTheLaws({ format }: Ledger, { teams }: Match) {
  const inOrder = (people: readonly number[]) => [...people].sort((a, b) => a - b).join(" ");
  return BOTH.map((side) => {
    const { goals, pitch, bench, subsUsed, cautioned, yellows, reds } = teams[side];
    const rival = teams[other(side)];
    const scorer = Math.min(...pitch);
    // Law 12 also lets a player who was taken off be shown a card. The pad does not name him: decided in the plan (Task 7), and he can be left unnamed.
    const carded = [inOrder(pitch), ...(bench.length === 0 ? [] : [`Bench ${inOrder(bench)}`])];
    const canChange = subsUsed !== format.subs && bench.length > 0;
    return {
      goals: String(goals),
      marks: [...(yellows === 0 ? [] : [`caution ${yellows}`]), ...(reds === 0 ? [] : [`dismissal ${reds}`])],
      whoScored: `${inOrder(pitch)} own-goal`,
      whoAssisted: inOrder(pitch.filter((one) => one !== scorer)),
      whoPutItIn: inOrder(rival.pitch),
      yellow: carded,
      secondYellow: inOrder([...pitch, ...bench].filter((one) => cautioned.includes(one))),
      red: carded,
      penalty: [inOrder(pitch), inOrder(rival.pitch)],
      shot: [inOrder(pitch)],
      sub: canChange ? { off: inOrder(pitch), on: inOrder(bench) } : "No subs left",
    };
  });
}

// ---- The board

/** Eleven and five, `H1` to `H16` by shirt. */
const [PITCH, BENCH] = [Array.from({ length: 11 }, (_, i) => i + 1), Array.from({ length: 5 }, (_, i) => i + 12)];
const LINEUPS: LineupPair = (() => {
  const eleven = lineupsFor(footballCfg());
  const named = (team: Lineup, by: string): Lineup => ({
    ...team,
    slots: [
      ...team.slots.filter(({ slot }) => slot === "starting").map((slot, i) => ({ ...slot, personId: `${by}${i + 1}`, squadNumber: i + 1 })),
      ...BENCH.map((n) => ({ personId: `${by}${n}`, slot: "bench" as const, orderNo: n, squadNumber: n })),
    ],
  });
  return { home: named(eleven.home, "H"), away: named(eleven.away, "A") };
})();

const configs = new Map<string, FootballCfg>();
function cfgOf(format: Format): FootballCfg {
  const key = JSON.stringify(format);
  const { quarters, minutes, extra, kicks, subs } = format;
  if (!configs.has(key)) {
    configs.set(key, footballCfg({
      halves: quarters ? 4 : 2,
      halfMinutes: minutes,
      ...(extra === null ? {} : { extraTime: { enabled: true, halfMinutes: extra } }),
      ...(kicks === null ? {} : { shootout: true, shootoutAttempts: kicks }),
      ...(subs === "rolling" ? { rollingSubs: true } : subs === null ? {} : { maxSubs: subs }),
    }));
  }
  return configs.get(key)!;
}

function clockDrawn(view: PadHostView, now: number | undefined): ReturnType<typeof clockByTheLaws> {
  const { board, rows, sheets, result } = footballPhoneBoard(view, t)!;
  const { clock, columns } = board as PhoneClockBoard;
  const end = rows.flatMap(({ keys }) => keys.flatMap((key) => ("board" in key && key.board.id === "period-end" ? [key.board] : [])))[0];
  const pressed = end?.press && "sheet" in end.press ? sheets!(view.clockAt)[end.press.sheet] : undefined;
  return {
    clock: clock.shown ?? clock.face(now ?? 0),
    words: clock.words,
    toggle: clock.button && [clock.button.stopped, clock.button.running],
    teams: columns.map(({ score, main }) => `${score}${main === null ? "" : `, ${main.label}`}`),
    end: end === undefined ? null : [end.label, pressed === undefined ? null : answered(pressed, "yes")],
    result: result as string | null,
  };
}

const SIGNS = { scored: "+", missed: "-", next: ">", open: "o", gap: "|" } as const;
function kicksDrawn(view: PadHostView): ReturnType<typeof kicksByTheLaws> {
  const { board, result } = footballPhoneBoard(view, t)!;
  const { title, count, ask, rows, keys } = board as PhoneKicksBoard;
  return {
    title,
    count,
    ask,
    rows: rows.map(({ marks }) => marks.map((mark) => SIGNS[mark]).join("")),
    scored: rows.map(({ score }) => score),
    keys: keys && keys.map(({ label, press }) => (press !== null && "event" in press ? [label, press.event.payload] : label)) as never,
    result: result as string | null,
  };
}

function peopleDrawn(view: PadHostView): ReturnType<typeof peopleByTheLaws> {
  const spec = footballPhoneBoard(view, t)!;
  const sheets = spec.sheets!(undefined);
  const swaps = buildSwap(view, t);
  const shirts = (ids: readonly string[]) => ids.map((id) => id.replace(/^[HA](?=\d)/, "")).join(" ");
  const sorted = (ids: readonly string[]) => shirts([...ids].sort((a, b) => shirt(a) - shirt(b)));
  const peopleIn = (sheet: string) => sheets[sheet]!.steps.flatMap((step) => (step.kind === "person" ? [step] : []));
  const asked = (payload: Record<string, unknown>) => shirts(footballFollowUp("football.goal", view, payload, t)!.groups.flatMap(({ rows }) => rows.map(({ id }) => id)));
  return BOTH.map((i) => {
    const [side, by, rival] = [(["home", "away"] as const)[i], "HA"[i]!, "HA"[other(i)]!];
    const { score, marks, small, note } = (spec.board as PhoneClockBoard).columns[i];
    const card = (colour: string) => peopleIn(`card:${side}:${colour}`)[0]!;
    const groups = (colour: string) => card(colour).groups!.filter(({ ids }) => ids.length > 0).map(({ heading, ids }) => [heading, shirts(ids)].filter((part) => part !== undefined).join(" "));
    const listed = card("yellow").groups!.flatMap(({ ids }) => ids);
    const lists = (sheet: string) => peopleIn(`${sheet}:${side}`).map(({ candidates }) => shirts(candidates!));
    const swap = swaps.find(({ id }) => small.some((key) => key?.id === id && id === `sub-${side}`));
    return {
      goals: score,
      marks: marks.map(({ look, text }) => `${look} ${text}`),
      whoScored: asked({ by }),
      whoAssisted: asked({ by, scorer: listed.find((id) => shirt(id) === Math.min(...card("yellow").groups![0]!.ids.map(shirt))) }),
      whoPutItIn: asked({ by: rival, ownGoal: true }),
      yellow: groups("yellow"),
      secondYellow: sorted(listed.filter((id) => card("yellow").candidateMeta?.[id]?.tag === "Second yellow, sent off")),
      red: groups("red"),
      penalty: lists("penalty"),
      shot: lists("shot"),
      sub: swap === undefined ? (note ?? "") : { off: sorted(swap.offCandidates!), on: sorted(swap.candidates!.filter((id) => swap.blocked?.[id] === undefined)) },
    };
  });
}

function check(ledger: Ledger): void {
  const { about, format, events, now } = ledger;
  const match = playOut(format, standing(events))!;
  const expected = about === "people" ? peopleByTheLaws(ledger, match) : match.kicks === null ? clockByTheLaws(ledger, match) : kicksByTheLaws(ledger, match);
  let actual: unknown;
  try {
    // The fold is strict: the engine has to take each entry as a new one.
    const folded = viewOf(events, { cfg: cfgOf(format), lineups: LINEUPS });
    const view: PadHostView = now === undefined ? folded : { ...folded, clockAt: { period: phaseOf(folded), elapsed: now } };
    actual = about === "people" ? peopleDrawn(view) : match.kicks === null ? clockDrawn(view, now) : kicksDrawn(view);
  } catch (error) {
    actual = String(error);
  }
  if (isDeepStrictEqual(actual, expected)) return;
  throw new Error(`The board is not what the Laws say. Replay:\n${JSON.stringify({ ...ledger, expected, actual })}`);
}

// ---- The ledgers

/** Every period is ended this many seconds after its last one, in one match. Null: a match without a clock. */
const PAST: readonly (number | null)[] = [null, -60, -1, 0, 59, 60, 130, 29 * 60, 30 * 60, 31 * 60];

/** Each whistle with the match level or not, for every format. At the last whistle of normal time and of extra time either team is ahead; before that
 *  one of them, in turn. */
function everyWhistle(): Ledger[] {
  const ledgers: Ledger[] = [];
  const formats = [false, true].flatMap((quarters) => [null, quarters ? 5 : 15].flatMap((extra) => [null, 5].map((kicks): Format => ({ quarters, minutes: quarters ? 10 : 45, extra, kicks, subs: null }))));
  for (const format of formats) {
    const periods = periodsOf(format);
    for (const past of PAST) {
      const play = (before: readonly Entry[]) => {
        const board = (events: readonly Entry[], now?: number) => ledgers.push({ about: "board", format, events, now });
        const { period, teams, kicks, over } = playOut(format, before)!;
        board(before);
        if (over || kicks !== null) return;
        const nth = periods.indexOf(period);
        for (const ahead of ["FT", "ET_FT"].includes(period.whistle) ? [null, 0, 1] : [null, nth % 2]) {
          const events = [...before];
          let now: number | undefined;
          const start = () => {
            if (past === null) return;
            now = 0;
            board(events.concat([["football.clock", { at: { period: period.id, elapsed: 0 }, running: true }]]), now);
            events.push(["football.clock", { at: { period: period.id, elapsed: 0 }, running: true }]);
          };
          // In every second period the first goal comes before anybody starts the clock.
          const goalFirst = nth % 2 === 1;
          if (!goalFirst) start();
          const lead = teams[0].goals - teams[1].goals;
          const wanted = ahead === null ? 0 : ahead === 0 ? 1 : -1;
          for (let i = 0; i < Math.abs(wanted - lead); i++) {
            if (now !== undefined) now = 60 * (i + 1);
            events.push(goal(wanted > lead ? "H" : "A", now === undefined ? {} : { at: { period: period.id, elapsed: now } }));
            board([...events], now);
          }
          if (goalFirst) start();
          if (past !== null) {
            now = period.lasts + past;
            board([...events], now);
          }
          play([...events, endingAt(period, now)]);
        }
      };
      play([]);
    }
  }
  return ledgers;
}

/** Level after normal time, so to the kicks: each of them scored or missed, with either team first. Each also with its last kick taken back. */
function everyShootOut(): Ledger[] {
  const LEVEL = [goal("H"), goal("A"), whistle("HT"), whistle("FT")];
  const ledgers: Ledger[] = [];
  for (const kicks of [3, 5]) {
    const format: Format = { ...LEAGUE, kicks };
    for (const first of BOTH) {
      const kick = (nth: number, scored: boolean): Entry => ["football.shootout.kick", { by: "HA"[nth % 2 === 0 ? first : other(first)], scored }];
      const from = (taken: readonly Entry[], most: number) => {
        const events = [...LEVEL, ...taken];
        ledgers.push({ about: "board", format, events });
        if (taken.length > 0) ledgers.push({ about: "board", format, events: [...events, undo(events.length)] });
        if (taken.length === most || playOut(format, events)!.over) return;
        for (const scored of [true, false]) from([...taken, kick(taken.length, scored)], most);
      };
      from([], 2 * kicks);
      // Both score, then both miss, and so on: level after the regular ones. Then every way to go on, to ten each.
      const regular = Array.from({ length: 2 * kicks }, (_, i) => kick(i, i % 4 < 2));
      for (const scored of [true, false]) from([...regular, kick(regular.length, scored)], 20);
    }
  }
  return ledgers;
}

/** 2,000 matches, each as it stands after one to sixty entries. */
function randomMatches(): Ledger[] {
  let last = SEED;
  // mulberry32: `Math.imul` keeps every product within what a number can hold, so the run does not fall into a loop.
  const random = () => {
    last = (last + 0x6d2b79f5) | 0;
    let mixed = Math.imul(last ^ (last >>> 15), last | 1);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
  const one = <T>(some: readonly T[]): T => some[Math.floor(random() * some.length)]!;

  const anything = (events: readonly Entry[], { teams }: Match): Entry => {
    const side = one(BOTH);
    const by = "HA"[side]!;
    const { pitch, bench, cautioned } = teams[side];
    const roll = random();
    if (roll < 0.2) return ["football.goal", { by, ...(random() < 0.7 ? { scorer: by + one(pitch) } : {}), ...(random() < 0.2 ? { penalty: true } : {}) }];
    if (roll < 0.3) return ["football.goal", { by, ownGoal: true, ...(random() < 0.7 ? { scorer: by + one(pitch) } : {}) }];
    if (roll < 0.6) {
      const person = random() < 0.4 && cautioned.length > 0 ? one(cautioned) : one([...pitch, ...bench]);
      return ["football.card", { by, person: by + person, color: random() < 0.15 ? "red" : cautioned.includes(person) ? "second_yellow" : "yellow" }];
    }
    if (roll < 0.85) return ["football.sub", { by, off: by + one(pitch), on: by + one(bench) }];
    const counts = standing(events);
    // The last one, or any.
    return undo(1 + events.indexOf(random() < 0.6 ? counts.at(-1)! : one(counts)));
  };

  return Array.from({ length: 2000 }, (_, i): Ledger => {
    const format: Format = { ...LEAGUE, subs: ([3, 5, null, "rolling"] as const)[i % 4]! };
    const events: Entry[] = [];
    const length = 1 + Math.floor(random() * 60);
    while (events.length < length) {
      const next = anything(events, playOut(format, standing(events))!);
      // Not one that the Laws do not allow, also not once an older one is taken back.
      if (next[2] !== "e-0" && playOut(format, standing([...events, next])) !== null) events.push(next);
    }
    return { about: "people", format, events };
  });
}

// ---- What was checked

/** What a ledger is a case of. */
function casesOf({ about, format, events, now }: Ledger): string[] {
  const counts = standing(events);
  const { teams, period, pause, kicks, over } = playOut(format, counts)!;
  const [type, payload = {}] = events.at(-1) ?? ["kick-off"];
  if (about === "people") {
    const noSubs = teams.some(({ subsUsed, bench }) => subsUsed === format.subs || bench.length === 0);
    return [
      `${format.subs ?? "any number of"} subs`,
      type === "football.card" ? String(payload.color) : payload.ownGoal === true ? "own goal" : type,
      ...(noSubs ? ["a team without a sub"] : []),
      ...(teams.some(({ pitch }) => pitch.length < 11) ? ["a team with fewer than eleven"] : []),
    ];
  }
  if (kicks === null) return [over ? "over" : pause !== null ? `break, ${pause}` : counts.length === 0 ? "kick-off" : now === undefined ? "played without a clock" : "played", ...(now !== undefined && now > period.lasts ? ["added time"] : [])];
  const long = kicks.length > 2 * format.kicks!;
  return [`${format.kicks} kicks each`, ...(type === "core.void" ? ["taken back"] : []), long ? "sudden death" : "regular kicks", ...(over ? [long ? "won in sudden death" : kicks.length < 2 * format.kicks! ? "won early" : "won with the last regular kick"] : [])];
}

describe("the model of the Laws", () => {
  const score = (home: number, away: number) => [...Array(home).fill(goal("H")), ...Array(away).fill(goal("A"))] as Entry[];
  const ends = (format: Format, ...entries: Entry[]) => {
    const { period, kicks, over, winner } = playOut(format, [...entries, whistle("HT"), whistle("FT")])!;
    return over ? ["over", winner] : kicks !== null ? ["kicks", null] : [period.id, null];
  };

  it("level after normal time: extra time where there is any, then the kicks where there are any, or a draw; not level: over", () => {
    const [cup, kicksOnly, extraOnly] = [{ ...LEAGUE, extra: 15, kicks: 5 }, { ...LEAGUE, kicks: 5 }, { ...LEAGUE, extra: 15 }];
    expect(ends(kicksOnly, ...score(1, 1))).toEqual(["kicks", null]);
    expect([cup, extraOnly, LEAGUE].map((format) => ends(format, ...score(1, 1)))).toEqual([["ET_H1", null], ["ET_H1", null], ["over", null]]);
    expect([cup, LEAGUE].map((format) => ends(format, ...score(1, 2)))).toEqual([["over", 1], ["over", 1]]);
  });

  const kicksOf = (line: string) => line.split(" ").map((one) => ({ side: one[0] === "H" ? 0 : 1, scored: one[1] === "+" }) as const);
  it.each([
    ["3-0 after three each of five is over", "H+ A- H+ A- H+ A-", 0],
    ["3-0 before the other's third is not: it has three to come", "A+ H- A+ H- A+", null],
    ["2-0 after three each is not: it has two to come", "H+ A- H+ A- H- A-", null],
    ["4-4 after five each is not over", "H+ A+ H+ A+ H+ A+ H+ A+ H- A-", null],
    ["5-4 after five each is", "H+ A+ H+ A+ H+ A+ H+ A+ H+ A-", 0],
    ["5-4 with six and five taken is not", "H+ A+ H+ A+ H+ A+ H+ A+ H- A- H+", null],
    ["5-4 after six each is", "H+ A+ H+ A+ H+ A+ H+ A+ H- A- H+ A-", 0],
  ] as const)("%s", (_, line, winner) => {
    expect(winnerOfKicks(kicksOf(line), 5)).toBe(winner);
  });

  it("Laws 3 and 12: no match with a second plain yellow, a substitute who comes on twice, a fourth of three subs, or six players", () => {
    const three: Format = { ...LEAGUE, subs: 3 };
    const change = (off: number, on: number): Entry => ["football.sub", { by: "H", off: `H${off}`, on: `H${on}` }];
    const shown = (person: number, color: string): Entry => ["football.card", { by: "H", person: `H${person}`, color }];
    const reds = (most: number) => Array.from({ length: most }, (_, i) => shown(i + 1, "red"));
    const allowed = (format: Format, entries: Entry[]) => playOut(format, entries) !== null;
    expect([[shown(2, "yellow"), shown(2, "second_yellow")], [shown(12, "red")], [change(2, 12), change(3, 13), change(4, 14)], reds(4)].map((entries) => allowed(three, entries))).toEqual([true, true, true, true]);
    expect([[shown(2, "yellow"), shown(2, "yellow")], [shown(2, "second_yellow")], [change(2, 12), change(12, 2)], [shown(12, "red"), change(2, 12)], [change(2, 12), change(3, 13), change(4, 14), change(5, 15)], reds(5)].map((entries) => allowed(three, entries))).toEqual(Array(6).fill(false));
    expect(allowed({ ...LEAGUE, subs: "rolling" }, [change(2, 12), change(12, 2)])).toBe(true);
  });
});

describe("the phone board says what the Laws say", () => {
  // What was checked, by what the ledger is a case of (`casesOf`): in a full run, and in a normal one.
  it.each([
    [
      "every whistle",
      everyWhistle(),
      {
        ledgers: 12232, "kick-off": 80, played: 8460, "added time": 2064, "played without a clock": 252, over: 1900, "5 kicks each": 300, "regular kicks": 300,
        "break, Quarter-time": 80, "break, Half-time": 240, "break, Three-quarter-time": 320, "break, Full-time": 200, "break, Extra time — half-time": 400,
      },
      {
        ledgers: 2447, "kick-off": 17, played: 1690, "added time": 413, "played without a clock": 48, over: 382, "5 kicks each": 59, "regular kicks": 59,
        "break, Quarter-time": 15, "break, Half-time": 48, "break, Three-quarter-time": 60, "break, Full-time": 42, "break, Extra time — half-time": 86,
      },
    ],
    [
      "every shoot-out",
      everyShootOut(),
      {
        ledgers: 9556, "3 kicks each": 3442, "5 kicks each": 6114, "taken back": 4776, "regular kicks": 5772, "sudden death": 3784,
        "won early": 356, "won with the last regular kick": 544, "won in sudden death": 632,
      },
      {
        ledgers: 1912, "3 kicks each": 689, "5 kicks each": 1223, "taken back": 955, "regular kicks": 1155, "sudden death": 757,
        "won early": 60, "won with the last regular kick": 114, "won in sudden death": 122,
      },
    ],
    [
      "random matches",
      randomMatches(),
      {
        ledgers: 2000, "3 subs": 500, "5 subs": 500, "any number of subs": 500, "rolling subs": 500, "a team without a sub": 825, "a team with fewer than eleven": 1535,
        "football.goal": 478, "own goal": 230, yellow: 348, second_yellow: 157, red: 87, "football.sub": 359, "core.void": 341,
      },
      {
        ledgers: 400, "3 subs": 100, "5 subs": 100, "any number of subs": 100, "rolling subs": 100, "a team without a sub": 170, "a team with fewer than eleven": 309,
        "football.goal": 99, "own goal": 45, yellow: 65, second_yellow: 34, red: 20, "football.sub": 75, "core.void": 62,
      },
    ],
  ] as const)("%s", (_, ledgers, all, fifth) => {
    const checked: Record<string, number> = {};
    for (let i = 0; i < ledgers.length; i += STEP) {
      const ledger = ledgers[i]!;
      check(ledger);
      for (const what of ["ledgers", ...casesOf(ledger)]) checked[what] = (checked[what] ?? 0) + 1;
    }
    expect(checked).toEqual(FULL ? all : fifth);
  });
});
