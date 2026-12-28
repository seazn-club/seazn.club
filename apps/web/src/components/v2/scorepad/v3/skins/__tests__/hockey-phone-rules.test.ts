// Field hockey's phone board against the rulebook: matches in periods with the clock near each end, matches full of cards, and shoot-outs. What each
// board should say comes from `_hockey-rules.ts`, the book written out by hand, and the words from the phone pad's hockey design, typed here. Take
// nothing for them from the skin or from the engine: they would agree with a mistake there. Field hockey only, as that book is.
//
// The skin is the real one, as the registry gives it, and each entry is taken by the engine as the server takes a new one: by its strict rules.
//
// NOT IN HERE. The places where the model says, by name, that the engine or the approved board differs from the book: a second card for a player who is
// still off (F1), a card in the shoot-out (F2), a red with minutes (F3), a card given after the end of its period and, while a card runs, an entry after
// the end of the last one (F5). F4 is a card in the shoot-out as well, and that board shows none. And what no pad can be asked about, or no match is
// without: `lost`, `canGo` and, for an attempt taken back, `shootOutByChance` say what. Where the two are compared, nothing is left out.
//
// A normal run checks some of the matches (`STEP`) and the rare ones by their number (`RARE`), so that each case of the full run is in it. All of them, from
// apps/web:
//   PAD_RULES_FULL=1 DATABASE_URL= ../../node_modules/.bin/vitest run src/components/v2/scorepad/v3/skins/__tests__/hockey-phone-rules.test.ts --testTimeout=600000
//
// It stops at the first difference and prints that match as one line of JSON. To see it again: `check(<the JSON>)` in a test here.
import { isDeepStrictEqual } from "node:util";
import { describe, expect, it } from "vitest";
import { foldMatch, initSquads, mulberry32, type EventEnvelope, type LineupPair } from "@seazn/engine/core";
import type { AnySportModule } from "@seazn/engine/sport";
import { makeEnvelope } from "@seazn/engine/testkit";
import uiEn from "@/dictionaries/en/ui.json";
import type { Dict } from "@/lib/i18n-constants";
import { interpolate, lookup } from "@/lib/i18n-runtime";
import { hockey, lineupsFor, periodCfg, summaryOf, type PeriodStateLike } from "../../__tests__/_period-fold";
import { latestClockAnchor, reconcileClock, stampOf, stampStillGood } from "../../clock";
import { coveredBy, placeKeys } from "../../phone/place-keys";
import type { PhoneBoardKey, PhoneBoardSpec, PhoneClockBoard, PhoneKicksBoard, PhoneMark } from "../../phone/types";
import { resolvePad } from "../../registry";
import { withSideWords } from "../../side-words";
import type { GuidedSheetSpec, PadHostView } from "../../types";
import type { TFn } from "../period-shared";
import { FIH_OUTDOOR, FIH_SHOOTOUT, FIH_YOUTH, fieldBoard, other, type FieldFormat, type RuleBoard, type RuleEntry, type Side } from "./_hockey-rules";

const FULL = process.env.PAD_RULES_FULL === "1";
/** Every how many matches a normal run checks. No step divides a list that the matches are made from: with 11 every line of scores is there, and each format
 *  meets every second at which a period can end. */
const STEP = FULL ? { periods: 1, cards: 1, shootOuts: 1, byChance: 1 } : { periods: 11, cards: 11, shootOuts: 5, byChance: 11 };
/** Matches of cards that a normal run checks as well: in these only a substitution says how far play is. */
const RARE = [315, 1233];
const SEED = 12345;

const SIDES = ["home", "away"] as const;
const TEAM = { home: "Westbrook", away: "Eastfield" } as const;
const BY = { home: "H", away: "A" } as const;
const PERIODS = ["Q1", "Q2", "Q3", "Q4"] as const;
type Period = (typeof PERIODS)[number];
interface Time {
  period: string;
  elapsed: number;
}

const MODULE = hockey as AnySportModule;
const YOUTH = hockey.variants.youth as Record<string, unknown>;
/** Shirts 1 to `full` play, and the two after them sit on the bench. A player's id is his team and his shirt. The catalogue has 11 to play in every
 *  format, so a youth team is the first seven of them. */
function format(book: FieldFormat, cfg: unknown) {
  const team = (side: Side): LineupPair["home"] => {
    const lineup = lineupsFor(MODULE, cfg)[side];
    const slots = [...lineup.slots.slice(0, book.players.full), ...lineup.slots.slice(-2)];
    return { ...lineup, slots: slots.map((slot, i) => ({ ...slot, personId: `${side}-${i + 1}`, orderNo: i + 1, squadNumber: i + 1 })) };
  };
  return { book, cfg, lineups: { home: team("home"), away: team("away") } };
}
const FORMATS = {
  "4 x 15": format(FIH_OUTDOOR, periodCfg(MODULE)),
  "4 x 15, shoot-out": format(FIH_SHOOTOUT, periodCfg(MODULE, { shootout: { attempts: 5 } })),
  "4 x 10": format(FIH_YOUTH, periodCfg(MODULE, YOUTH)),
  "4 x 10, shoot-out": format({ ...FIH_YOUTH, shootout: 5 }, periodCfg(MODULE, { ...YOUTH, shootout: { attempts: 5 } })),
};
type FormatName = keyof typeof FORMATS;
const FORMAT_NAMES = Object.keys(FORMATS) as FormatName[];

/** One moment of a match: after so many entries, when the clock that somebody started says this. Null: nobody started one in this period. */
interface Look {
  after: number;
  clock: Time | null;
  /** Who goes first in the shoot-out, picked on this phone. It counts until the first attempt. */
  first?: Side;
}
/** The third part of an entry is the id of the one it takes back: `e-4` is the fifth. */
interface Match {
  format: FormatName;
  entries: readonly RuleEntry[];
  looks: readonly Look[];
}

const START: RuleEntry = ["core.start", {}];
const timed = (at: Time | null) => (at === null ? {} : { at });
const undo = (place: number): RuleEntry => ["core.void", {}, `e-${place}`];
const clockEntry = (running: boolean, at: Time): RuleEntry => ["hockey.clock", { running, at }];
const whistle = (period: Period, at: Time | null): RuleEntry => ["hockey.period.advance", { to: PERIODS[PERIODS.indexOf(period) + 1] ?? "FT", ...timed(at) }];
const goal = (side: Side, at: Time | null, kind = "fg"): RuleEntry => ["hockey.goal", { by: BY[kind === "og" ? other(side) : side], kind, ...timed(at) }];
const attempt = (side: Side, scored: boolean, retake = false): RuleEntry => ["hockey.shootout.attempt", { by: BY[side], scored, ...(retake ? { void: true } : {}) }];

const isWhistle = ({ type }: { type: string }) => type === "hockey.period.advance";
/** What still counts, with its place in the ledger: no voids, and nothing they took back. */
function standing(entries: readonly RuleEntry[]) {
  const back = new Set(entries.map(([, , voids]) => voids));
  return entries.flatMap(([type, payload, voids], place) => (voids !== undefined || back.has(`e-${place}`) ? [] : [{ type, payload, place }]));
}

// ---------------------------------------------------------------------------
// What the board should say, by hand
// ---------------------------------------------------------------------------

const mmss = (seconds: number) => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
/** The period, and the break before it. */
const WORDS: Readonly<Record<string, readonly [period: string, breakBefore: string | null]>> = {
  Q1: ["1st quarter", null],
  Q2: ["2nd quarter", "Quarter-time"],
  Q3: ["3rd quarter", "Half-time"],
  Q4: ["4th quarter", "Three-quarter-time"],
};
const SHAPES: Readonly<Record<string, string>> = { green: "triangle", yellow: "square", red: "circle" };
const shirtOf = (person: string) => person.split("-")[1]!;

/** Who plays and who sits on the bench, by shirt. Null: somebody goes off who does not play, or comes on who does. */
function squads(name: FormatName, entries: readonly RuleEntry[]): Record<Side, { plays: number[]; bench: number[] }> | null {
  const { full } = FORMATS[name].book.players;
  const team = () => ({ plays: Array.from({ length: full }, (_, i) => i + 1), bench: [full + 1, full + 2] });
  const both = { home: team(), away: team() };
  for (const { type, payload } of standing(entries)) {
    if (type !== "core.lineup.substitution") continue;
    const team = both[payload.side === "H" ? "home" : "away"];
    const [off, on] = [payload.off as string, (payload.on as { personId: string }).personId].map((person) => Number(shirtOf(person)));
    if (!team.plays.includes(off!) || !team.bench.includes(on!)) return null;
    team.plays = [...team.plays.filter((shirt) => shirt !== off), on!].sort((a, b) => a - b);
    team.bench = [...team.bench.filter((shirt) => shirt !== on), off!].sort((a, b) => a - b);
  }
  return both;
}

/** Whom the pad offers for a team, in the order of its lists. A red takes a player off all of them. Who has been given a green is told so before he gets
 *  another card. */
function offeredByTheBook(name: FormatName, entries: readonly RuleEntry[], side: Side) {
  const given = (colour: string) => standing(entries).flatMap(({ type, payload }) => (type === "hockey.suspension.start" && payload.class === colour && payload.person !== undefined ? [String(payload.person)] : []));
  const [red, green] = [given("red"), given("green")];
  const { plays, bench } = squads(name, entries)![side];
  const [playing, sitting] = [plays, bench].map((shirts) => shirts.filter((shirt) => !red.includes(`${side}-${shirt}`)));
  const lists = (says: (shirt: number) => string) => [["", ...playing!.map(says)], ["Bench", ...sitting!.map(says)]].filter((list) => list.length > 1);
  return {
    scorers: lists(String),
    ownGoal: lists(String),
    cards: lists((shirt) => `${shirt}${green.includes(`${side}-${shirt}`) ? " Has a green card" : ""}`),
    swap: playing!.length === 0 || sitting!.length === 0 ? null : [playing!.map(String), sitting!.map(String)],
  };
}

function resultByTheBook({ winner, score, attempts }: RuleBoard): string | null {
  if (winner === null) return null;
  if (winner === "level") return "Draw";
  const goals = (side: Side) => (attempts === null ? score[side] : attempts[side].filter(Boolean).length);
  return `${TEAM[winner]} won ${goals(winner)}–${goals(other(winner))}${attempts === null ? "" : " in the shoot-out"}`;
}

function clockByTheBook(name: FormatName, entries: readonly RuleEntry[], clock: Time | null, rules: RuleBoard) {
  const { stage, period, endsWith, face, score, marks, strength } = rules;
  const over = stage === "over";
  const [play, breakWord] = WORDS[period]!;
  return {
    shown: over ? "Full time" : stage === "break" ? breakWord : null,
    words: over ? "" : stage === "break" ? `Next: ${play}` : play,
    button: over ? null : [stage === "break" ? `Start the ${play}` : clock === null ? "Start" : "Resume", "Pause"],
    face: over ? null : mmss(face),
    strength: strength === null ? null : `${strength.home} v ${strength.away}`,
    columns: SIDES.map((side) => {
      const says = marks[side].map(({ person, classKey, left }) => [SHAPES[classKey], ...(person === null ? [] : [`#${shirtOf(person)}`]), ...(left === null ? [] : [mmss(left)])].join(" "));
      return {
        side,
        team: String(TEAM[side]),
        score: String(score[side]),
        marks: [says[0] ?? null, says[1] ?? null, says.length > 2 ? `+${says.length - 2}` : null],
        corner: over ? null : { by: BY[side], kind: "pc" },
      };
    }),
    // Off until something follows Start match. Due once the period has been played out, by the clock or by the newest entry.
    end:
      endsWith === null
        ? null
        : {
            label: endsWith === "FT" ? "Full time" : `End ${endsWith}`,
            lit: face >= 60 * FORMATS[name].book.minutes,
            entry: standing(entries).length === 1 ? null : whistle(period as Period, { period, elapsed: face })[1],
          },
    bottom: over ? [] : ["period-end", "more"],
    offered: over ? null : SIDES.map((side) => offeredByTheBook(name, entries, side)),
    result: resultByTheBook(rules),
  };
}

/** "+" went in, "-" did not, ">" is the next, "o" one after that, and "|" the line before sudden death. */
function kicksByTheBook(entries: readonly RuleEntry[], first: Side | undefined, rules: RuleBoard) {
  const { attempts, score, winner } = rules;
  const { home, away, sudden } = attempts!;
  const taken = { home, away };
  const over = winner !== null;
  const next = over ? null : (attempts!.next ?? first ?? null);
  const attemptsMade = standing(entries).filter(({ type }) => type === "hockey.shootout.attempt");
  const last = attemptsMade.findLast(({ payload }) => payload.void !== true)?.payload.by;
  const rounds = Math.max(home.length, away.length);
  const drawn = (some: readonly boolean[]) => some.map((scored) => (scored ? "+" : "-")).join("");
  const sends = (scored: boolean, retake = false) => attempt(next!, scored, retake)[1];
  return {
    title: `Shoot-out, match score ${score.home}–${score.away}`,
    count: over ? null : sudden ? "Sudden death" : `Attempt ${next === null ? 1 : taken[next].length + 1} of 5`,
    rows: SIDES.map((side) => {
      const mine = taken[side];
      const series = drawn(mine.slice(0, 5));
      const turn = side === next ? ">" : "";
      // Of sudden death the last two rounds.
      const marks = sudden ? `${series}|${drawn(mine.slice(Math.max(5, rounds - 2)))}${turn}` : `${series}${turn}`.padEnd(5, "o");
      const goals = mine.filter(Boolean).length;
      return { side, team: String(TEAM[side]), marks, score: String(goals), says: `${goals} scored of ${mine.length}` };
    }),
    ask: over ? "" : next === null ? "Which team goes first?" : `Next: ${TEAM[next]}`,
    // A team with two in a row opens the next series.
    note: next !== null && last === BY[next] ? `${TEAM[next]} goes first now` : null,
    keys: over ? null : next === null ? SIDES.map((side) => [TEAM[side], { slotId: "firstKicker", value: side }]) : [["Scored", sends(true)], ["Missed", sends(false)]],
    bottom: over ? [] : [next !== null && attemptsMade.length === 0 ? "other-first" : "(other-first)", next === null ? "(retake)" : "retake", "more"],
    retake: next === null ? null : sends(false, true),
    result: resultByTheBook(rules),
  };
}

// ---------------------------------------------------------------------------
// The board
// ---------------------------------------------------------------------------

const english: TFn = (key, vars) => {
  const words = lookup(uiEn as Dict, key);
  return typeof words === "string" ? interpolate(words, vars) : key;
};
const t = withSideWords(english, TEAM);
const skin = resolvePad("hockey", t);

function viewOf({ cfg, lineups }: (typeof FORMATS)[FormatName], events: readonly EventEnvelope[], state: PeriodStateLike, first?: Side): PadHostView {
  return {
    cfg,
    state,
    summary: summaryOf(MODULE, state),
    phase: "live",
    band: 3,
    entitlements: {},
    personNames: {},
    squads: (state.squads ?? initSquads(lineups)) as PadHostView["squads"],
    events,
    foldedEvents: events,
    contextOverrides: first === undefined ? {} : { firstKicker: first },
    stageKind: null,
    canOrganise: true,
    entrantNames: TEAM,
  };
}

/** What a pad opened now has on its clock, at the moment when a running one says `wanted`: the same functions as `pad-host.tsx`, in the same order. */
function readingOf(view: PadHostView, wanted: Time | null): Time | null {
  const clock = reconcileClock(null, skin.clock!(view), latestClockAnchor(view.events, "hockey.clock", new Set(view.events.map(({ id }) => id))), 0);
  const now = clock === null || clock.runningSince === null || wanted === null ? 0 : clock.runningSince + (wanted.elapsed - clock.base) * 1000;
  return stampOf(clock, now) ?? null;
}

/** What a key sends. */
const sent = (key: PhoneBoardKey | null | undefined) => (key?.press && "event" in key.press ? key.press.event.payload : null);
const markText = (mark: PhoneMark | null) => mark && [mark.shape, mark.text, mark.time].filter(Boolean).join(" ");

function offered(spec: PhoneBoardSpec, view: PadHostView, sheets: Readonly<Record<string, GuidedSheetSpec>>, side: Side): ReturnType<typeof offeredByTheBook> {
  const asked = (kind: string) => skin.phoneFollowUp!("hockey.goal", view, { by: BY[side], kind })!.groups.map(({ heading = "", rows }) => [heading, ...rows.map(({ lead }) => lead!)]);
  const people = (key: string) =>
    sheets[key]!.steps.flatMap((step) => {
      if (step.kind !== "person") return [];
      return [step.groups!.map(({ heading = "", ids }) => [heading, ...ids.map((id) => [step.candidateMeta?.[id]?.lead, step.candidateMeta?.[id]?.tag].filter(Boolean).join(" "))])];
    });
  return {
    scorers: asked("fg"),
    ownGoal: asked("og"),
    cards: people(`card:${side}`)[0]!,
    swap: sheets[`swap:${side}`] === undefined || spec.more!.every(({ id }) => id !== `swap-${side}`) ? null : people(`swap:${side}`).map(([list]) => list!.slice(1)),
  };
}

/** The places under the board, from the left. An empty one is in brackets. */
const bottomOf = (spec: PhoneBoardSpec, view: PadHostView) =>
  placeKeys(spec.rows, skin.tiles(view), coveredBy(spec)).rows.flatMap(({ keys }) =>
    keys.map((key) => (key.kind === "board" ? key.key.id : key.kind === "tile" ? `tile ${key.tile.id}` : "id" in key ? `(${key.id})` : key.control)),
  );
const keyOf = (spec: PhoneBoardSpec, id: string) => spec.rows.flatMap(({ keys }) => keys.flatMap((key) => ("board" in key ? [key.board] : []))).find((key) => key.id === id);

function clockDrawn(spec: PhoneBoardSpec, { clock: face, columns }: PhoneClockBoard, view: PadHostView): ReturnType<typeof clockByTheBook> {
  const over = face.button === null;
  const end = keyOf(spec, "period-end");
  const sheets = spec.sheets!(stampStillGood(view.clockAt, skin.clock!(view)));
  const press = end?.press;
  return {
    shown: face.shown,
    words: face.words,
    button: face.button && [face.button.stopped, face.button.running],
    face: over ? null : face.face(view.clockAt?.elapsed ?? 0),
    strength: face.beside?.says ?? null,
    columns: columns.map(({ side, name, score, running, small }) => ({
      side,
      team: name,
      score,
      marks: [...running!.lines.map(markText), running!.rest],
      corner: sent(small.find((key) => key?.id === `corner-${side}`)) as never,
    })),
    end: end === undefined ? null : { label: end.label, lit: end.lit === true, entry: press && "sheet" in press ? sheets[press.sheet]!.buildPayload({}) : null },
    bottom: bottomOf(spec, view),
    offered: over ? null : SIDES.map((side) => offered(spec, view, sheets, side)),
    result: spec.result,
  };
}

const MARKS = { scored: "+", missed: "-", next: ">", open: "o", gap: "|" } as const;
function kicksDrawn(spec: PhoneBoardSpec, board: PhoneKicksBoard, view: PadHostView): ReturnType<typeof kicksByTheBook> {
  return {
    title: board.title,
    count: board.count,
    rows: board.rows.map(({ side, name, marks, score, says }) => ({ side, team: name, marks: marks.map((mark) => MARKS[mark]).join(""), score, says })),
    ask: board.ask,
    note: board.note ?? null,
    keys: board.keys && board.keys.map((key) => [key.label, key.press !== null && "select" in key.press ? key.press.select : (sent(key) as never)]),
    bottom: bottomOf(spec, view),
    retake: sent(keyOf(spec, "retake")) as never,
    result: spec.result,
  };
}

// ---------------------------------------------------------------------------
// The comparison
// ---------------------------------------------------------------------------

/** Compares every look at a match. `seen` hears of each what the book says. */
function check(match: Match, seen: (rules: RuleBoard, look: Look) => void = () => {}): void {
  const where = FORMATS[match.format];
  const events = match.entries.map(([type, payload, voids], seq) => makeEnvelope(seq, { type, payload }, voids));
  // The server holds a new entry to the strict rules, and none before it: with something taken back an older one would not stand up to them. So from the
  // first void on each entry has its turn. Until then all of them at once is the same.
  const back = match.entries.findIndex(([, , voids]) => voids !== undefined);
  const inOneGo = back < 0 ? events.length : back;
  const fold = (count: number) => foldMatch(hockey as never, where.cfg as never, where.lineups, events.slice(0, count), { strictFromSeq: count <= inOneGo ? 0 : count - 1 }) as PeriodStateLike;
  let taken = inOneGo;
  for (const look of match.looks) {
    const entries = match.entries.slice(0, look.after);
    for (; taken < look.after - 1; taken++) fold(taken + 1);
    const rules = fieldBoard(entries, where.book, look.clock);
    // Without a Start an entry still tells the pad how late it is, as one does that was made before the Start was taken back. At 0:00 it says nothing.
    const told = look.clock ?? (rules.face > 0 ? { period: rules.period, elapsed: rules.face } : null);
    const expected = rules.attempts === null ? clockByTheBook(match.format, entries, told, rules) : kicksByTheBook(entries, look.first, rules);
    let actual: unknown;
    try {
      const view = viewOf(where, events.slice(0, look.after), fold(look.after), look.first);
      const reading = readingOf(view, look.clock);
      if (!isDeepStrictEqual(reading, told)) throw new Error(`the pad's clock says ${JSON.stringify(reading)}`);
      const seenOnThePad: PadHostView = reading === null ? view : { ...view, clockAt: reading };
      const spec = skin.phoneBoard!(seenOnThePad, t)!;
      const { board } = spec;
      actual = board.kind === "clock" ? clockDrawn(spec, board, seenOnThePad) : board.kind === "kicks" ? kicksDrawn(spec, board, seenOnThePad) : board.kind;
    } catch (error) {
      actual = String(error);
    }
    if (!isDeepStrictEqual(actual, expected)) {
      throw new Error(`The board is not what the rulebook says. Replay:\n${JSON.stringify({ format: match.format, entries, looks: [{ ...look, after: entries.length }], expected, actual })}`);
    }
    seen(rules, look);
  }
}

/** The first match, every `step`-th after it, and those of `rare`, with how many matches and looks there were, how many of the matches are not the same as another one, and what `cases` names. */
function sweep(count: number, matchOf: (i: number) => Match, cases: (match: Match) => (rules: RuleBoard, look: Look) => readonly string[], step: number, rare: readonly number[] = []): Record<string, number> {
  const checked: Record<string, number> = { matches: 0, looks: 0 };
  const different = new Set<string>();
  for (const i of new Set([...Array.from({ length: Math.ceil(count / step) }, (_, k) => k * step), ...rare])) {
    const match = matchOf(i);
    const casesOf = cases(match);
    check(match, (rules, look) => {
      for (const one of ["looks", ...casesOf(rules, look)]) checked[one] = (checked[one] ?? 0) + 1;
    });
    checked.matches!++;
    different.add(JSON.stringify(match));
  }
  return { ...checked, different: different.size };
}
const when = (cases: Readonly<Record<string, boolean>>) => Object.keys(cases).filter((one) => cases[one]);
/** Each time something was taken back: what it was, whether something newer stood, and what was entered next. */
const takenBack = (entries: readonly RuleEntry[]) =>
  entries.flatMap(([, , voids], place) => {
    if (voids === undefined) return [];
    const older = voids !== `e-${standing(entries.slice(0, place)).at(-1)!.place}`;
    return [{ type: entries[Number(voids.slice(2))]![0], older, then: entries[place + 1]?.[0] }];
  });

// ---------------------------------------------------------------------------
// The matches
// ---------------------------------------------------------------------------

/** Seconds from the end of a period to its whistle. Null: nobody starts the clock in it. */
const ENDS = [-60, -30, -1, 0, 1, 30, 90, null] as const;
/** For each of the first three whistles level or not, and for the last one level, home ahead or away ahead. */
const SCORES = 2 ** 3 * 3;
/** Each of `ENDS` at the first whistle, the next of them at the next one; and a match in which nobody reads a clock. */
const TURNS = ENDS.length + 1;

function matchInPeriods(i: number): Match {
  const name = FORMAT_NAMES[i % FORMAT_NAMES.length]!;
  const scores = Math.floor(i / FORMAT_NAMES.length) % SCORES;
  const turn = Math.floor(i / FORMAT_NAMES.length / SCORES);
  const length = 60 * FORMATS[name].book.minutes;
  const entries: RuleEntry[] = [START];
  const looks: Look[] = [{ after: 1, clock: null }];
  const record = (entry: RuleEntry, clock: Time | null) => {
    entries.push(entry);
    looks.push({ after: entries.length, clock });
  };
  let lead = 0;
  PERIODS.forEach((period, q) => {
    const at = (elapsed: number): Time => ({ period, elapsed });
    const wanted = q === 3 ? [0, 1, -1][scores >> 3]! : (scores >> q) % 2 === 0 ? 0 : (scores + q) % 2 === 0 ? 1 : -1;
    const goals: Side[] = [];
    for (; lead !== wanted; lead += Math.sign(wanted - lead)) goals.push(wanted > lead ? "home" : "away");
    if (goals.length === 0 && (scores + turn + q) % 2 === 0) goals.push("home", "away");
    const end = turn === ENDS.length ? null : ENDS[(turn + q) % ENDS.length]!;
    // A break ends with the clock's start, or with a goal before it, which has no time.
    if ((q + turn) % 2 === 0 && goals.length > 0) record(goal(goals.shift()!, null), null);
    if (end !== null) record(clockEntry(true, at(0)), at(0));
    goals.forEach((side, k) => {
      const time = end === null ? null : at(length / 2 + 45 * k);
      record(goal(side, time, k === 1 ? "og" : "fg"), time);
    });
    if (end !== null) {
      looks.push({ after: entries.length, clock: at(length + end) });
      record(clockEntry(false, at(length + end)), at(length + end));
    }
    record(whistle(period, at(end === null ? 0 : length + end)), null);
  });
  return { format: name, entries, looks };
}

/** A match as whoever scores it knows it, from the entries that stand. */
function known(entries: readonly RuleEntry[]) {
  const stands = standing(entries);
  const whistles = stands.filter(isWhistle).length;
  const period = Math.min(whistles, 3);
  const times = stands.flatMap(({ type, payload }) => {
    const time = payload.at as Time | undefined;
    return time === undefined ? [] : [{ type, place: PERIODS.indexOf(time.period as Period), elapsed: time.elapsed, running: payload.running === true }];
  });
  const [own, before] = [period, period - 1].map((one) => times.filter(({ place }) => place === one)) as [typeof times, typeof times];
  const clock = own.findLast(({ type }) => type === "hockey.clock");
  return {
    period,
    ended: whistles === PERIODS.length,
    /** The newest second of this period, and whether any entry has a time in it. */
    now: Math.max(0, ...own.map(({ elapsed }) => elapsed)),
    stamped: own.length > 0,
    read: clock !== undefined,
    runs: clock?.running === true,
    /** The same of the period before. */
    before: Math.max(0, ...before.map(({ elapsed }) => elapsed)),
    readBefore: before.some(({ type }) => type === "hockey.clock"),
    /** Moments no pad can be asked about. An entry of a period that has not begun, after its whistle was taken back: no clock on the board. And a clock
     *  that stopped before the newest entry, because its Start after that was taken back: every pad's then stands behind the match (`clock.ts`). */
    lost: times.some(({ place }) => place > period) || (clock?.running === false && own.some(({ elapsed }) => elapsed > clock.elapsed)),
    /** Nobody has read a clock in this period, and a substitution alone says how far play is: "a card that a substitution's time says is over", below. */
    onlyBySwap: clock === undefined && own.some(({ type, elapsed }) => type === "core.lineup.substitution" && own.every((one) => one.type === type || one.elapsed < elapsed)),
  };
}

/** Whether the match can still be told without this entry. Not without the start, or a whistle with another after it; not without a card that an early end
 *  of that team's can have been for; and not without a substitution that a later one needs. */
function canGo(name: FormatName, entries: readonly RuleEntry[], place: number): boolean {
  const stands = standing(entries);
  const [type, payload] = entries[place]!;
  if (type === "core.start" || (type === "hockey.period.advance" && stands.findLast(isWhistle)!.place !== place)) return false;
  if (type === "hockey.suspension.start" && stands.some((one) => one.type === "hockey.suspension.end" && one.payload.by === payload.by && one.place > place)) return false;
  const without = [...entries, undo(place)];
  return squads(name, without) !== null && !known(without).lost;
}

/** A match of cards. Seeded by its number, so that a normal run makes only the ones it checks. */
function matchOfCards(i: number): Match {
  const random = mulberry32(SEED + i);
  const int = (below: number) => Math.floor(random() * below);
  const pick = <T>(some: readonly T[]): T | undefined => some[int(some.length)];
  const name = pick(FORMAT_NAMES)!;
  const { book, lineups } = FORMATS[name];
  const length = 60 * book.minutes;
  const usesClock = random() < 0.8;
  const entries: RuleEntry[] = [START];

  /** When his last card is played out, in seconds of play since the match began. Infinity: he has a red, or a card without a time. */
  const offUntil = (person: string) =>
    Math.max(
      -1,
      ...standing(entries).flatMap(({ type, payload }) => {
        if (type !== "hockey.suspension.start" || payload.person !== person) return [];
        const { class: colour, at, minutes } = payload as { class: "green" | "yellow" | "red"; at?: Time; minutes?: number };
        if (colour === "red" || at === undefined) return [Infinity];
        return [PERIODS.indexOf(at.period as Period) * length + Math.min(at.elapsed, length) + 60 * (minutes ?? book.cards[colour])];
      }),
    );
  /** Blown too early, taken back, and blown again. Once the new period has a time the pad knows none for the old one. */
  const blowAgain = () => {
    const last = standing(entries).findLast(isWhistle);
    if (last === undefined) return;
    const { period: begun, stamped, before } = known(entries);
    const period = PERIODS[begun - 1]!;
    entries.push(undo(last.place), whistle(period, stamped ? null : { period, elapsed: before }));
  };

  for (let steps = 6 + int(50); steps > 0; steps--) {
    const now = known(entries);
    const roll = random();
    if (now.ended) {
      // Undo after the last whistle, or an older entry taken back: the match goes on, or ends another way.
      if (roll < 0.5) break;
      const places = standing(entries).map(({ place }) => place).filter((place) => canGo(name, entries, place));
      entries.push(undo(random() < 0.5 ? places.at(-1)! : pick(places)!));
      continue;
    }
    const period = PERIODS[now.period]!;
    // The clock can run on after the end of a period; in the last one no entry is made then.
    const latest = Math.max(now.now, period === "Q4" ? length : length + 90);
    const second = now.runs ? Math.min(latest, now.now + int(240)) : now.now;
    const played = now.period * length + second;
    const at = { period, elapsed: second };
    // Without a clock an entry has the newest time of its period, if there is one.
    const stamp = now.read || now.now > 0 ? { at } : {};
    const side = pick(SIDES)!;
    const by = BY[side];
    // The goal of the last seconds, saved after the whistle. Not once this period has a time: the engine takes no older one then.
    if (now.readBefore && !now.stamped && random() < 0.3) {
      entries.push(goal(side, { period: PERIODS[now.period - 1]!, elapsed: now.before + int(20) }));
    } else if (second >= length - 60 && random() < 0.5) {
      entries.push(whistle(period, at));
    } else if (usesClock && roll < (now.read ? 0.07 : 0.35)) {
      entries.push(clockEntry(!now.runs, at));
    } else if (now.read && roll < 0.1) {
      // The clock put right: it says something else, and runs or stands as before.
      entries.push(clockEntry(now.runs, { period, elapsed: Math.min(latest, second + int(30)) }));
    } else if (roll < 0.52) {
      if (second > length) continue;
      const colour = random() < 0.5 ? "green" : random() < 0.75 ? "yellow" : "red";
      const free = lineups[side].slots.map(({ personId }) => personId).filter((person) => offUntil(person) <= ("at" in stamp ? played : -1));
      const again = free.filter((person) => offUntil(person) >= 0);
      const person = random() < 0.3 ? undefined : random() < 0.4 && again.length > 0 ? pick(again) : pick(free);
      const minutes = colour !== "red" && random() < 0.2 ? { minutes: 1 + int(6) } : {};
      // Without a clock a card is given at 0:00, as in a break, or has no time at all.
      const given = "at" in stamp ? stamp : random() < 0.7 && (person === undefined || offUntil(person) <= now.period * length) ? { at: { period, elapsed: 0 } } : {};
      entries.push(["hockey.suspension.start", { by, class: colour, ...(person === undefined ? {} : { person }), ...minutes, ...given }]);
    } else if (roll < 0.6) {
      entries.push(goal(side, "at" in stamp ? at : null, random() < 0.2 ? "og" : pick(["fg", "pc", "stroke"])));
    } else if (roll < 0.63) {
      entries.push(["hockey.set_piece", { by, kind: "pc", ...stamp }]);
    } else if (roll < 0.71) {
      const held = fieldBoard(entries, book, now.read ? at : null).marks[side].filter(({ classKey }) => classKey !== "red");
      const card = pick(held);
      if (card !== undefined) entries.push(["hockey.suspension.end", { by, class: card.classKey, ...(card.person === null ? {} : { person: card.person }), ...stamp }]);
    } else if (roll < 0.79) {
      const { swap } = offeredByTheBook(name, entries, side);
      if (swap === null) continue;
      const [off, on] = swap.map((shirts) => lineups[side].slots[Number(pick(shirts)) - 1]!) as [LineupPair["home"]["slots"][number], LineupPair["home"]["slots"][number]];
      entries.push(["core.lineup.substitution", { side: by, off: off.personId, on: { personId: on.personId, slot: "starting", orderNo: on.orderNo }, ...stamp }]);
    } else if (roll < 0.89) {
      const places = standing(entries).map(({ place }) => place).filter((place) => canGo(name, entries, place));
      // The newest, or any.
      const place = random() < 0.4 ? places.at(-1) : pick(places);
      if (place !== undefined) entries.push(undo(place));
    } else if (roll < 0.93) {
      blowAgain();
    } else {
      entries.push(whistle(period, at));
    }
  }

  const looks = [1 + int(entries.length), 1 + int(entries.length), entries.length]
    .filter((after) => !known(entries.slice(0, after)).lost)
    .sort((a, b) => a - b)
    .map((after): Look => {
      const { ended, read, runs, period, now } = known(entries.slice(0, after));
      // Any second from here on, one in five of them after the end of the period.
      const reading = now + (runs ? int(330) + (random() < 0.2 ? Math.max(0, length - now) : 0) : 0);
      return { after, clock: ended || !read ? null : { period: PERIODS[period]!, elapsed: reading } };
    });
  return { format: name, entries, looks };
}

/** Up to the last whistle, level at one of three scores. */
function levelMatch(goals: number): RuleEntry[] {
  const scored = Array.from({ length: goals }, () => SIDES.map((side) => goal(side, null))).flat();
  return [START, ...scored, ...PERIODS.map((period) => whistle(period, { period, elapsed: 0 }))];
}

/** Every line of scored and missed, up to five each or to where the book has a winner. Each is a match, looked at after its last attempt. */
function everyShootOut(): Match[] {
  const matches: Match[] = [];
  const goOn = (format: FormatName, first: Side, entries: readonly RuleEntry[], taken: number) => {
    const look = { after: entries.length, clock: null };
    // Before the first one the pad has asked who begins, and then knows it.
    matches.push({ format, entries, looks: taken === 0 ? [look, { ...look, first }] : [{ ...look, first }] });
    const { attempts, winner } = fieldBoard(entries, FORMATS[format].book, null);
    if (winner !== null || taken === 10) return;
    for (const scored of [true, false]) goOn(format, first, [...entries, attempt(attempts!.next ?? first, scored)], taken + 1);
  };
  goOn("4 x 15, shoot-out", "home", levelMatch(1), 0);
  goOn("4 x 10, shoot-out", "away", levelMatch(0), 0);
  return matches;
}

/** Not with an attempt in it that comes after the last one. */
function isTold(entries: readonly RuleEntry[], book: FieldFormat): boolean {
  try {
    fieldBoard(entries, book, null);
    return true;
  } catch {
    return false;
  }
}

/** Up to ten attempts each, with retakes, Undo, and an older attempt or retake taken back. Looked at after every entry. */
function shootOutByChance(i: number): Match {
  const random = mulberry32(SEED + i);
  const name: FormatName = i % 2 === 0 ? "4 x 15, shoot-out" : "4 x 10, shoot-out";
  const { book } = FORMATS[name];
  const first = SIDES[Math.floor(random() * 2)]!;
  const entries = levelMatch(i % 3);
  const before = entries.length;
  for (let steps = 0; steps < 40; steps++) {
    const { attempts, winner } = fieldBoard(entries, book, null);
    const made = standing(entries).filter(({ type }) => type === "hockey.shootout.attempt");
    const roll = random();
    if (winner !== null ? roll < 0.6 : attempts!.home.length === 10 && attempts!.away.length === 10) break;
    if (winner !== null || (roll < 0.1 && made.length > 0)) {
      entries.push(undo(made.at(-1)!.place));
    } else if (roll < 0.16 && made.length > 1) {
      // An older retake at any time. An older attempt only in the first series: after it the engine can find a winner on the way and take no such ledger.
      const older = made.slice(0, -1).filter(({ payload }) => payload.void === true || attempts!.home.length + attempts!.away.length <= 10);
      const back = undo(older[Math.floor(random() * older.length)]?.place ?? made.at(-1)!.place);
      if (isTold([...entries, back], book)) entries.push(back);
    } else {
      const side = attempts!.next ?? first;
      const theirs = attempts![other(side)][attempts![side].length];
      // The second of a pair does mostly as the first did, or few would get as far as ten each.
      entries.push(roll < 0.24 ? attempt(side, false, true) : attempt(side, theirs !== undefined && random() < 0.85 ? theirs : random() < 0.6));
    }
  }
  return { format: name, entries, looks: Array.from({ length: entries.length - before + 1 }, (_, k) => ({ after: before + k, clock: null, first })) };
}

// ---------------------------------------------------------------------------
// The sweeps
// ---------------------------------------------------------------------------

describe("the phone board says what the rulebook says", () => {
  it("matches in periods: the clock, the breaks, the key that ends a period, the score and the result", () => {
    const checked = sweep(FORMAT_NAMES.length * SCORES * TURNS, matchInPeriods, ({ format: name, entries }) => ({ stage, winner, face, period }, { after, clock }) => {
      const [type] = entries[after - 1]!;
      return when({
        [stage]: true,
        due: stage === "play" && face >= 60 * FORMATS[name].book.minutes,
        "not due yet": stage === "play" && face === 60 * FORMATS[name].book.minutes - 1,
        "a goal ended the break": stage === "play" && clock === null && type === "hockey.goal" && period !== "Q1",
        won: winner === "home" || winner === "away",
        level: winner === "level",
      });
    }, STEP.periods);
    expect(checked).toEqual(
      FULL
        ? { matches: 864, different: 864, looks: 16440, play: 12984, break: 2592, over: 720, shootout: 144, won: 576, level: 144, due: 3072, "not due yet": 768, "a goal ended the break": 1696 }
        : { matches: 79, different: 79, looks: 1501, play: 1185, break: 237, over: 66, shootout: 13, won: 53, level: 13, due: 280, "not due yet": 70, "a goal ended the break": 161 },
    );
  });

  it("matches of cards: strength, marks with their order and time left, and whom the pad offers", () => {
    const checked = sweep(2000, matchOfCards, ({ format: name, entries: all }) => ({ stage, marks }, { after, clock }) => {
      const entries = all.slice(0, after);
      const running = [...marks.home, ...marks.away].filter(({ classKey }) => classKey !== "red");
      const stands = standing(entries);
      const carded = stands.flatMap(({ type, payload }) => (type === "hockey.suspension.start" && payload.person !== undefined ? [payload.person] : []));
      const back = takenBack(entries);
      return when({
        [stage]: true,
        "a time left": running.some(({ left }) => left !== null),
        "no time left to say": running.some(({ left }) => left === null),
        "more than two in a team": marks.home.length > 2 || marks.away.length > 2,
        "a card in a break": stage === "break" && running.length > 0,
        "a card and the clock past the end": running.length > 0 && clock !== null && clock.elapsed > 60 * FORMATS[name].book.minutes,
        "a player's second card": new Set(carded).size < carded.length,
        "a card ended early": stands.some(({ type }) => type === "hockey.suspension.end"),
        "a substitution": stands.some(({ type }) => type === "core.lineup.substitution"),
        "only a substitution says how far play is": known(entries).onlyBySwap,
        "a goal saved after the whistle": stands.some(({ type, payload: { at }, place }) => type === "hockey.goal" && at !== undefined && (at as Time).period !== PERIODS[known(entries.slice(0, place)).period]),
        "an older entry taken back": back.some(({ older }) => older),
        "a whistle blown again": back.some(({ type, then }) => type === "hockey.period.advance" && then === type),
      });
    }, STEP.cards, RARE);
    expect(checked).toEqual(
      FULL
        ? {
            ...{ matches: 2000, different: 2000, looks: 5943, play: 4082, break: 1271, over: 505, shootout: 85, "a time left": 1391, "no time left to say": 1693 },
            ...{ "more than two in a team": 1071, "a card in a break": 741, "a card and the clock past the end": 167, "a player's second card": 1617, "a card ended early": 1823 },
            ...{ "a substitution": 3634, "only a substitution says how far play is": 3, "a goal saved after the whistle": 1683, "an older entry taken back": 3048, "a whistle blown again": 1643 },
          }
        : {
            ...{ matches: 184, different: 184, looks: 547, play: 379, break: 104, over: 57, shootout: 7, "a time left": 145, "no time left to say": 128 },
            ...{ "more than two in a team": 98, "a card in a break": 59, "a card and the clock past the end": 15, "a player's second card": 163, "a card ended early": 182 },
            ...{ "a substitution": 335, "only a substitution says how far play is": 2, "a goal saved after the whistle": 162, "an older entry taken back": 282, "a whistle blown again": 154 },
          },
    );
  });

  // Nobody has read a clock in the period, and the engine ends no card at a substitution. The one at 3:20 still says that the two minutes are played.
  it("a card that a substitution's time says is over, once the clock's Start is taken back", () => {
    check({
      format: "4 x 15",
      entries: [
        START,
        clockEntry(true, { period: "Q1", elapsed: 0 }),
        ["hockey.suspension.start", { by: "H", class: "green", at: { period: "Q1", elapsed: 0 } }],
        ["core.lineup.substitution", { side: "A", off: "away-1", on: { personId: "away-12", slot: "starting", orderNo: 12 }, at: { period: "Q1", elapsed: 200 } }],
        undo(1),
      ],
      looks: [{ after: 5, clock: null }],
    });
  });

  it("every shoot-out up to five each", () => {
    const matches = everyShootOut();
    const checked = sweep(matches.length, (i) => matches[i]!, () => ({ winner, attempts }) => when({ won: winner !== null, "level after five each": attempts!.sudden }), STEP.shootOuts);
    // 252 lines of five each have as many goals on both sides, for either team that begins: the sum of the squares of 1, 5, 10, 10, 5 and 1.
    expect(checked).toEqual(FULL ? { matches: 2686, different: 2686, looks: 2688, won: 840, "level after five each": 504 } : { matches: 538, different: 538, looks: 539, won: 160, "level after five each": 106 });
  });

  it("shoot-outs up to ten each, with retakes and attempts taken back", () => {
    const checked = sweep(1000, shootOutByChance, ({ entries: all }) => ({ winner, attempts }, { after }) => {
      const entries = all.slice(0, after);
      const { home, away, sudden } = attempts!;
      const back = takenBack(entries);
      return when({
        won: winner !== null,
        "sudden death": sudden,
        "ten each": home.length === 10 && away.length === 10,
        "a retake": standing(entries).some(({ payload }) => payload.void === true),
        "the newest taken back": back.some(({ older }) => !older),
        "an older one taken back": back.some(({ older }) => older),
        "nothing left of it": back.length > 0 && home.length + away.length === 0,
      });
    }, STEP.byChance);
    expect(checked).toEqual(
      FULL
        ? {
            ...{ matches: 1000, different: 1000, looks: 26354, won: 862, "sudden death": 9599, "ten each": 513 },
            ...{ "a retake": 15783, "the newest taken back": 17498, "an older one taken back": 11584, "nothing left of it": 239 },
          }
        : {
            ...{ matches: 91, different: 91, looks: 2231, won: 87, "sudden death": 724, "ten each": 38 },
            ...{ "a retake": 1342, "the newest taken back": 1335, "an older one taken back": 958, "nothing left of it": 27 },
          },
    );
  });
});
