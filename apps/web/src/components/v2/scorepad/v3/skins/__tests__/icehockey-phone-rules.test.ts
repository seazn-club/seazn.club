// Ice hockey's phone board against the rulebook: matches in periods with the clock near each end, matches full of penalties, and shoot-outs. What each board
// should say comes from `_icehockey-rules.ts`, the book written out by hand, and the words from the phone pad's hockey design, typed here. Take nothing for
// them from the skin or from the engine: they would agree with a mistake there. Ice hockey only, as that book is: field hockey has a file of its own.
//
// Each entry is taken by the engine as the server takes a new one: by its strict rules.
//
// LEFT OUT, AND COUNTED. The places where the model says that the engine or the approved board differs from the book (its header has the letters). A look at a
// match is left out from the entry on where one of these has happened, and each test prints and pins their numbers: `out`, how many matches lost a look by
// it, and `limits`, by which. Two of them are not left out but compared as they were approved: (g), the strength of everybody in the box, and I7, a penalty of
// the goal's own second. How often the board says something there that the book does not is counted as well, by those names. Nothing else is left out.
// And what no pad can be asked about, or no match is without: `lost`, `canGo` and, for an attempt taken back, `shootOutByChance` say what.
//
// A normal run checks some of the matches (`STEP`) and the rare ones by their number (`RARE`), so that each case and each limit of the full run is in it.
// All of them, from apps/web:
//   PAD_RULES_FULL=1 DATABASE_URL= ../../node_modules/.bin/vitest run src/components/v2/scorepad/v3/skins/__tests__/icehockey-phone-rules.test.ts --testTimeout=600000
//
// It stops at the first difference and prints that match as one line of JSON. To see it again: `check(<the JSON>)` in a test here.
import { isDeepStrictEqual } from "node:util";
import { describe, expect, it } from "vitest";
import { foldMatch, initSquads, mulberry32, type EventEnvelope, type LineupPair } from "@seazn/engine/core";
import { makeEnvelope } from "@seazn/engine/testkit";
import { lineupsFor, periodCfg, summaryOf, type PeriodStateLike } from "../../__tests__/_period-fold";
import { latestClockAnchor, reconcileClock, stampOf, stampStillGood } from "../../clock";
import { coveredBy, placeKeys } from "../../phone/place-keys";
import type { PhoneBoardKey, PhoneBoardSpec, PhoneClockBoard, PhoneKicksBoard, PhoneMark } from "../../phone/types";
import type { GuidedSheetSpec, PadHostView } from "../../types";
import { other, type RuleEntry, type Side } from "./_hockey-rules";
import { IIHF, IIHF_KNOCKOUT, RECREATIONAL, iceBoard, type IceBoard, type IceFormat } from "./_icehockey-rules";
import { MODULE, skinOf, t } from "./_ice-phone";

const FULL = process.env.PAD_RULES_FULL === "1";
/** Every how many matches a normal run checks. No step divides a list that the matches are made from: with 7 each format meets every line of scores, and every
 *  second at which a period can end. */
const STEP = FULL ? { periods: 1, penalties: 1, shootOuts: 1, byChance: 1 } : { periods: 7, penalties: 11, shootOuts: 5, byChance: 11 };
/** Matches of penalties that a normal run checks as well: (b), (e), (f) and I2, and in the shoot-out a player who may not shoot, for a penalty given in it or
 *  for one not served when play ended, whoever serves it for him, and a goalkeeper, who still may. */
const RARE = [17, 149, 169, 439, 469, 523, 841, 915, 1036, 1360, 1526, 1530];
const SEED = 12345;

const SIDES = ["home", "away"] as const;
const TEAM = { home: "Westbrook", away: "Eastfield" } as const;
const BY = { home: "H", away: "A" } as const;
const REGULATION = ["P1", "P2", "P3"] as const;
type Period = (typeof REGULATION)[number] | "OT";
interface Time {
  period: string;
  elapsed: number;
}

/** Shirts 1 to 6 are on the ice, 1 in goal, and 7 and 8 sit on the bench. A player's id is his team and his shirt. */
const ON_THE_ICE = 6;
const BENCH = [7, 8];
function format(book: IceFormat, cfg: unknown, penalties: readonly string[]) {
  const team = (side: Side): LineupPair["home"] => {
    const lineup = lineupsFor(MODULE, cfg)[side];
    return { ...lineup, slots: lineup.slots.map((slot, i) => ({ ...slot, personId: `${side}-${i + 1}`, orderNo: i + 1, squadNumber: i + 1 })) };
  };
  return { book, cfg, penalties, lineups: { home: team("home"), away: team("away") } };
}
/** IIHF Rules 16 to 23. The second one is often there twice, so that goals against a double minor are. */
const ALL_PENALTIES = ["minor", "minor", "double_minor", "double_minor", "major", "match", "misconduct", "game_misconduct", "bench_minor"];
const FORMATS = {
  "overtime of 5": format(IIHF, periodCfg(MODULE), ALL_PENALTIES),
  "overtime of 10": format(IIHF_KNOCKOUT, periodCfg(MODULE, { overtime: { kind: "sudden_death", minutes: 10, skaters: 3 } }), ALL_PENALTIES),
  "no overtime": format({ ...IIHF, overtime: null }, periodCfg(MODULE, { overtime: null }), ALL_PENALTIES),
  // The house's own: no overtime, no shoot-out, and minors only.
  recreational: format(RECREATIONAL, periodCfg(MODULE, MODULE.variants.recreational as Record<string, unknown>), ["minor", "bench_minor"]),
};
type FormatName = keyof typeof FORMATS;
const FORMAT_NAMES = Object.keys(FORMATS) as FormatName[];
const periodsOf = (name: FormatName): readonly Period[] => (FORMATS[name].book.overtime === null ? REGULATION : [...REGULATION, "OT"]);
/** In seconds. */
const lengthOf = (name: FormatName, period: string) => 60 * (period === "OT" ? FORMATS[name].book.overtime!.minutes : FORMATS[name].book.minutes);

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
const clockEntry = (running: boolean, at: Time): RuleEntry => ["icehockey.clock", { running, at }];
const whistle = (period: Period, at: Time | null): RuleEntry => ["icehockey.period.advance", { to: period === "P1" ? "P2" : period === "P2" ? "P3" : "FT", ...timed(at) }];
const goal = (side: Side, at: Time | null, kind?: string): RuleEntry => ["icehockey.goal", { by: BY[kind === "og" ? other(side) : side], ...(kind === undefined ? {} : { kind }), ...timed(at) }];
const attempt = (side: Side, scored: boolean, retake = false, person?: string): RuleEntry => [
  "icehockey.shootout.attempt",
  { by: BY[side], scored, ...(retake ? { void: true } : {}), ...(person === undefined ? {} : { person }) },
];

const isWhistle = ({ type }: { type: string }) => type === "icehockey.period.advance";
const isPenalty = ({ type }: { type: string }) => type === "icehockey.suspension.start";
/** What still counts, with its place in the ledger: no voids, and nothing they took back. */
function standing(entries: readonly RuleEntry[]) {
  const back = new Set(entries.map(([, , voids]) => voids));
  return entries.flatMap(([type, payload, voids], place) => (voids !== undefined || back.has(`e-${place}`) ? [] : [{ type, payload, place }]));
}

// ---------------------------------------------------------------------------
// What the board should say, by hand
// ---------------------------------------------------------------------------

const mmss = (seconds: number) => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
const WORDS: Readonly<Record<string, string>> = { P1: "1st period", P2: "2nd period", P3: "3rd period", OT: "Overtime" };
/** IIHF 84.1: in overtime the first goal wins. Every format here plays it so. */
const IN_OVERTIME = "Next goal wins";
/** In front of the shirt number: the class's own minutes, or a word. */
const PENALTY: Readonly<Record<string, string>> = {
  ...{ minor: "2 min", bench_minor: "2 min", double_minor: "4 min", major: "5 min" },
  ...{ misconduct: "Misc.", game_misconduct: "Game", match: "Match" },
};
const shirtOf = (person: string) => Number(person.split("-")[1]!);

/** Who plays and who sits on the bench, by shirt. Null: somebody goes off who does not play, or comes on who does. */
function squads(entries: readonly RuleEntry[]): Record<Side, { plays: number[]; bench: number[] }> | null {
  const team = () => ({ plays: Array.from({ length: ON_THE_ICE }, (_, i) => i + 1), bench: [...BENCH] });
  const both = { home: team(), away: team() };
  for (const { type, payload } of standing(entries)) {
    if (type !== "core.lineup.substitution") continue;
    const team = both[payload.side === "H" ? "home" : "away"];
    const [off, on] = [payload.off as string, (payload.on as { personId: string }).personId].map(shirtOf);
    if (!team.plays.includes(off!) || !team.bench.includes(on!)) return null;
    team.plays = [...team.plays.filter((shirt) => shirt !== off), on!].sort((a, b) => a - b);
    team.bench = [...team.bench.filter((shirt) => shirt !== on), off!].sort((a, b) => a - b);
  }
  return both;
}

/** Whose match a penalty has ended, by shirt (Rules 21 and 23). He scores, serves and comes on no more, but can get another penalty. */
const sentOff = (entries: readonly RuleEntry[], side: Side) =>
  standing(entries).flatMap((one) =>
    isPenalty(one) && ["game_misconduct", "match"].includes(String(one.payload.class)) && String(one.payload.person).startsWith(side) ? [shirtOf(String(one.payload.person))] : [],
  );

/** Whom the pad offers for a team, in the order of its lists. */
function offeredByTheBook(entries: readonly RuleEntry[], side: Side) {
  const gone = sentOff(entries, side);
  const { plays, bench } = squads(entries)![side];
  const lists = (counts: (shirt: number) => boolean) => [["On the ice", ...plays.filter(counts)], ["Bench", ...bench.filter(counts)]].filter((list) => list.length > 1).map((list) => list.map(String));
  const stays = (shirt: number) => !gone.includes(shirt);
  const [playing, sitting] = [plays.filter(stays), bench.filter(stays)];
  return {
    scorers: [...lists(stays), ["", `Own goal, by ${TEAM[other(side)]}`]],
    ownGoal: lists(stays),
    penalised: lists(() => true),
    serves: lists((shirt) => stays(shirt) && shirt !== 1),
    swap: playing.length === 0 || sitting.length === 0 ? null : [playing.map(String), sitting.map(String)],
  };
}

function resultByTheBook({ winner, score, attempts, period }: IceBoard): readonly [line: string | null, note: string | null] {
  if (winner === null) return [null, null];
  if (winner === "level") return ["Draw", null];
  const line = `${TEAM[winner]} won ${score[winner]}–${score[other(winner)]}`;
  if (attempts === null) return [period === "OT" ? `${line} in overtime` : line, null];
  const goals = (side: Side) => attempts[side].filter(Boolean).length;
  return [`${line} after the shoot-out`, `Shoot-out ${goals(winner)}–${goals(other(winner))}`];
}

/** What the Goal key marks a goal as: by the strength the board shows (g), and only while it shows time left. */
function kindByTheBoard({ timed: known, boxed }: IceBoard, side: Side): { kind?: string } {
  if (!known || boxed === null || boxed.home === boxed.away) return {};
  return { kind: boxed[side] > boxed[other(side)] ? "pp" : "sh" };
}

function clockByTheBook(name: FormatName, entries: readonly RuleEntry[], clock: Time | null, rules: IceBoard) {
  const { stage, endsWith, face, score, marks, boxed } = rules;
  const period = rules.period as Period;
  const over = stage === "over";
  const inBreak = stage === "break";
  return {
    shown: over ? "Full time" : null,
    words: over ? "" : period === "OT" ? (inBreak ? WORDS.OT! : IN_OVERTIME) : inBreak ? "Intermission" : WORDS[period]!,
    button: over ? null : [inBreak ? (period === "OT" ? "Start overtime" : `Start ${WORDS[period]}`) : clock === null ? "Start" : "Resume", "Pause"],
    face: over ? null : mmss(face),
    strength: boxed === null ? null : `${boxed.home} v ${boxed.away}`,
    columns: SIDES.map((side) => {
      const says = marks[side].map(({ person, classKey, left }) => [PENALTY[classKey], ...(person === null ? [] : [`#${shirtOf(person)}`]), ...(left === null ? [] : [mmss(left)])].join(" "));
      return {
        side,
        team: String(TEAM[side]),
        score: String(score[side]),
        marks: [says[0] ?? null, says[1] ?? null, says.length > 2 ? `+${says.length - 2}` : null],
        goal: over ? null : { by: BY[side], ...kindByTheBoard(rules, side) },
      };
    }),
    // Off until something follows Start match. Due once the period has been played out, by the clock or by the newest entry.
    end:
      endsWith === null
        ? null
        : {
            label: endsWith === "FT" ? "Full time" : endsWith === "OT" ? "End overtime" : `End ${endsWith}`,
            lit: face === 0,
            entry: standing(entries).length === 1 ? null : whistle(period, { period, elapsed: played(name, entries, clock, period) })[1],
          },
    bottom: over ? [] : ["period-end", "more"],
    offered: over ? null : SIDES.map((side) => offeredByTheBook(entries, side)),
    result: resultByTheBook(rules),
  };
}
/** The seconds the clock has gone, or the newest entry of the period: past the end of it too, where the face stands at 0:00. */
const played = (name: FormatName, entries: readonly RuleEntry[], clock: Time | null, period: string) =>
  Math.max(clock?.elapsed ?? 0, ...standing(entries).flatMap(({ payload: { at } }) => (at !== undefined && (at as Time).period === period ? [(at as Time).elapsed] : [])));

/** "+" went in, "-" did not, ">" is the next, "o" one after that, and "|" the line before the extra attempts. */
function kicksByTheBook(entries: readonly RuleEntry[], first: Side | undefined, rules: IceBoard) {
  const { attempts, score, winner, mayNotShoot } = rules;
  const { home, away, sudden } = attempts!;
  const taken = { home, away };
  const over = winner !== null;
  const next = over ? null : (attempts!.next ?? first ?? null);
  const attemptsMade = standing(entries).filter(({ type }) => type === "icehockey.shootout.attempt");
  const last = attemptsMade.findLast(({ payload }) => payload.void !== true)?.payload.by;
  const rounds = Math.max(home.length, away.length);
  const drawn = (some: readonly boolean[]) => some.map((scored) => (scored ? "+" : "-")).join("");
  const sends = (scored: boolean, retake = false) => attempt(next!, scored, retake)[1];
  return {
    title: `Shoot-out, match score ${score.home}–${score.away}`,
    count: over ? null : sudden ? "Extra attempts" : `Attempt ${next === null ? 1 : taken[next].length + 1} of 5`,
    rows: SIDES.map((side) => {
      const mine = taken[side];
      const series = drawn(mine.slice(0, 5));
      const turn = side === next ? ">" : "";
      // Of the extra attempts the last two rounds.
      const marks = sudden ? `${series}|${drawn(mine.slice(Math.max(5, rounds - 2)))}${turn}` : `${series}${turn}`.padEnd(5, "o");
      const goals = mine.filter(Boolean).length;
      return { side, team: String(TEAM[side]), marks, score: String(goals), says: `${goals} scored of ${mine.length}` };
    }),
    ask: over ? "" : next === null ? "Which team goes first?" : `Next: ${TEAM[next]}`,
    // A team with two in a row opens the next pair.
    note: next !== null && last === BY[next] ? `${TEAM[next]} goes first now` : null,
    keys: over ? null : next === null ? SIDES.map((side) => [TEAM[side], { slotId: "firstKicker", value: side }]) : [["Scored", sends(true)], ["Missed", sends(false)]],
    takers: next === null ? null : takersByTheBook(entries, next, taken[next].length, mayNotShoot),
    bottom: over ? [] : [next !== null && attemptsMade.length === 0 ? "other-first" : "(other-first)", next === null ? "(retake)" : "retake", "more"],
    retake: next === null ? null : sends(false, true),
    result: resultByTheBook(rules),
  };
}
/** Everybody who has not been sent off, by shirt, and those who have shot in this series of five after them. A goalkeeper is no skater, and only a skater is
 *  kept out by his penalty (84.4 III). */
function takersByTheBook(entries: readonly RuleEntry[], side: Side, attempts: number, mayNotShoot: ReadonlySet<string>): readonly string[] {
  const made = standing(entries).filter(({ type, payload }) => type === "icehockey.shootout.attempt" && payload.by === BY[side] && payload.void !== true);
  const shot = made.slice(5 * Math.floor(attempts / 5)).flatMap(({ payload: { person } }) => (person === undefined ? [] : [shirtOf(String(person))]));
  const gone = sentOff(entries, side);
  const shirts = Array.from({ length: ON_THE_ICE + BENCH.length }, (_, i) => i + 1).filter((shirt) => !gone.includes(shirt));
  const says = (shirt: number) => (shirt !== 1 && mayNotShoot.has(`${side}-${shirt}`) ? `${shirt} May not shoot` : shot.includes(shirt) ? `${shirt} Has shot` : String(shirt));
  return [...shirts.filter((shirt) => !shot.includes(shirt)), ...shirts.filter((shirt) => shot.includes(shirt))].map(says);
}

// ---------------------------------------------------------------------------
// The board
// ---------------------------------------------------------------------------

const skin = skinOf();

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
    lineups,
    contextOverrides: first === undefined ? {} : { firstKicker: first },
    stageKind: null,
    canOrganise: true,
    entrantNames: TEAM,
  };
}

/** What a pad opened now has on its clock, at the moment when a running one says `wanted`: the same functions as `pad-host.tsx`, in the same order. */
function readingOf(view: PadHostView, wanted: Time | null): Time | null {
  const clock = reconcileClock(null, skin.clock!(view), latestClockAnchor(view.events, "icehockey.clock", new Set(view.events.map(({ id }) => id))), 0);
  const now = clock === null || clock.runningSince === null || wanted === null ? 0 : clock.runningSince + (wanted.elapsed - clock.base) * 1000;
  return stampOf(clock, now) ?? null;
}

/** What a key sends. */
const sent = (key: PhoneBoardKey | null | undefined) => (key?.press && "event" in key.press ? key.press.event.payload : null);
const markText = (mark: PhoneMark | null) => mark && [mark.text, mark.time].filter(Boolean).join(" ");

function offered(spec: PhoneBoardSpec, view: PadHostView, sheets: Readonly<Record<string, GuidedSheetSpec>>, side: Side): ReturnType<typeof offeredByTheBook> {
  const asked = (type: string, more: Record<string, unknown>) => {
    return (skin.phoneFollowUp!(type, view, { by: BY[side], ...more })?.groups ?? []).map(({ heading = "", rows }) => [heading, ...rows.map(({ lead, label }) => lead ?? label)]);
  };
  const swap = sheets[`swap:${side}`];
  return {
    scorers: asked("icehockey.goal", {}),
    ownGoal: asked("icehockey.goal", { kind: "og" }),
    penalised: asked("icehockey.suspension.start", { class: "minor" }),
    serves: asked("icehockey.suspension.start", { class: "bench_minor" }),
    swap:
      swap === undefined || spec.more!.every(({ id }) => id !== `swap-${side}`)
        ? null
        : swap.steps.flatMap((step) => (step.kind === "person" ? [step.groups!.flatMap(({ ids }) => ids.map((id) => step.candidateMeta?.[id]?.lead ?? id))] : [])),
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
    columns: columns.map(({ side, name, score, running, main }) => ({ side, team: name, score, marks: [...running!.lines.map(markText), running!.rest], goal: sent(main) as never })),
    end: end === undefined ? null : { label: end.label, lit: end.lit === true, entry: press && "sheet" in press ? sheets[press.sheet]!.buildPayload({}) : null },
    bottom: bottomOf(spec, view),
    offered: over ? null : SIDES.map((side) => offered(spec, view, sheets, side)),
    result: [spec.result, spec.resultNote ?? null],
  };
}

const MARKS = { scored: "+", missed: "-", next: ">", open: "o", gap: "|" } as const;
function kicksDrawn(spec: PhoneBoardSpec, board: PhoneKicksBoard, view: PadHostView): ReturnType<typeof kicksByTheBook> {
  const slot = spec.context?.slots[0];
  return {
    title: board.title,
    count: board.count,
    rows: board.rows.map(({ side, name, marks, score, says }) => ({ side, team: name, marks: marks.map((mark) => MARKS[mark]).join(""), score, says })),
    ask: board.ask,
    note: board.note ?? null,
    keys: board.keys && board.keys.map((key) => [key.label, key.press !== null && "select" in key.press ? key.press.select : (sent(key) as never)]),
    takers: slot === undefined ? null : slot.candidates!.map((id) => [slot.candidateMeta?.[id]?.lead, slot.candidateMeta?.[id]?.tag].filter(Boolean).join(" ")),
    bottom: bottomOf(spec, view),
    retake: sent(keyOf(spec, "retake")) as never,
    result: [spec.result, spec.resultNote ?? null],
  };
}

// ---------------------------------------------------------------------------
// The comparison
// ---------------------------------------------------------------------------

/** The one thing the model will not say, and throws. */
const IN_THE_BOX = "already in the box";
/** What the book says of a look, or why this look is left out. */
function byTheBook({ format: name }: Match, entries: readonly RuleEntry[], clock: Time | null): { rules: IceBoard; out: readonly string[] } | { rules: null; out: readonly string[] } {
  let rules: IceBoard;
  try {
    rules = iceBoard(entries, FORMATS[name].book, clock);
  } catch (error) {
    if (String(error).includes(IN_THE_BOX)) return { rules: null, out: [IN_THE_BOX] };
    throw error;
  }
  // The box is empty after the match, whatever was in it before.
  return { rules, out: rules.stage === "over" ? [] : [...rules.limits, ...(pastTheEnd(name, entries) ? ["I5"] : [])] };
}
/** I5: a penalty timed after the end of its period, or a goal after a double minor; and, after a penalty that has minutes, any entry timed after the end of
 *  the last period. */
function pastTheEnd(name: FormatName, entries: readonly RuleEntry[]): boolean {
  const last = periodsOf(name).at(-1)!;
  let [penalties, doubled] = [false, false];
  return standing(entries).some((one) => {
    const at = one.payload.at as Time | undefined;
    if (isPenalty(one) && one.payload.class !== "game_misconduct") penalties = true;
    if (one.payload.class === "double_minor") doubled = true;
    if (at === undefined || at.period === "SHOOTOUT" || at.elapsed <= lengthOf(name, at.period)) return false;
    return isPenalty(one) || (one.type === "icehockey.goal" && doubled) || (at.period === last && penalties);
  });
}

/** Compares every look at a match but those a limit takes out. `seen` hears of each what the book says, and why it was left out. */
function check(match: Match, seen: (rules: IceBoard | null, look: Look, out: readonly string[]) => void = () => {}): void {
  const where = FORMATS[match.format];
  const events = match.entries.map(([type, payload, voids], seq) => makeEnvelope(seq, { type, payload }, voids));
  // The server holds a new entry to the strict rules, and none before it: with something taken back an older one would not stand up to them. So from the
  // first void on each entry has its turn. Until then all of them at once is the same.
  const back = match.entries.findIndex(([, , voids]) => voids !== undefined);
  const inOneGo = back < 0 ? events.length : back;
  const fold = (count: number) => foldMatch(MODULE as never, where.cfg as never, where.lineups, events.slice(0, count), { strictFromSeq: count <= inOneGo ? 0 : count - 1 }) as PeriodStateLike;
  let taken = inOneGo;
  /** An entry that the engine refuses, because a limit made it let a penalty go sooner: no such match is on a server. By the limits there were then. */
  let refused: readonly string[] = [];
  const take = (count: number) => {
    try {
      fold(count);
    } catch (error) {
      refused = byTheBook(match, match.entries.slice(0, count), null).out;
      if (refused.length === 0) throw new Error(`The engine refuses the last entry of a match the book takes. ${String(error)}\n${JSON.stringify(match.entries.slice(0, count))}`);
    }
  };
  for (const look of match.looks) {
    const entries = match.entries.slice(0, look.after);
    const book = byTheBook(match, entries, look.clock);
    for (; refused.length === 0 && taken < look.after - 1; taken++) take(taken + 1);
    if (refused.length === 0 && book.out.length > 0) take(look.after);
    const { rules } = book;
    const out = refused.length > 0 ? refused : book.out;
    if (out.length > 0) {
      seen(rules, look, out);
      continue;
    }
    // Without a Start an entry still tells the pad how late it is, as one does that was made before the Start was taken back. At 0:00 it says nothing.
    const elapsed = rules!.attempts === null && rules!.stage !== "over" ? played(match.format, entries, null, rules!.period) : 0;
    const told = look.clock ?? (elapsed > 0 ? { period: rules!.period, elapsed } : null);
    const expected = rules!.attempts === null ? clockByTheBook(match.format, entries, told, rules!) : kicksByTheBook(entries, look.first, rules!);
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
    seen(rules, look, out);
  }
}

/** The first match, every `step`-th after it, and those of `rare`, with how many matches and looks there were, how many of the matches are not the same as another one, what `cases` names, and
 *  what was left out. */
function sweep(count: number, matchOf: (i: number) => Match, cases: (match: Match) => (rules: IceBoard, look: Look) => readonly string[], step: number, rare: readonly number[] = []) {
  const checked: Record<string, number> = { matches: 0, looks: 0 };
  const limits: Record<string, number> = {};
  let out = 0;
  const different = new Set<string>();
  for (const i of new Set([...Array.from({ length: Math.ceil(count / step) }, (_, k) => k * step), ...rare])) {
    const match = matchOf(i);
    const casesOf = cases(match);
    const why = new Set<string>();
    check(match, (rules, look, limited) => {
      for (const one of limited) why.add(one);
      if (limited.length === 0) for (const one of ["looks", ...casesOf(rules!, look)]) checked[one] = (checked[one] ?? 0) + 1;
    });
    checked.matches!++;
    if (why.size > 0) out++;
    for (const one of why) limits[one] = (limits[one] ?? 0) + 1;
    different.add(JSON.stringify(match));
  }
  const counts = { ...checked, different: different.size };
  console.info(`icehockey-phone-rules: ${JSON.stringify(counts)}, lost a look by a named limit: ${out} ${JSON.stringify(limits)}`);
  return { ...counts, out, limits };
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
/** For each of the first two whistles level or not, and for the third one level, home ahead or away ahead. */
const SCORES = 2 ** 2 * 3;
/** Each of `ENDS` at the first whistle, the next of them at the next one; and a match in which nobody reads a clock. */
const TURNS = ENDS.length + 1;
/** No goal in overtime, or one of either team. */
const OVERTIMES = [null, "home", "away"] as const;
const IN_PERIODS = FORMAT_NAMES.length * SCORES * TURNS;

function matchInPeriods(i: number): Match {
  const name = FORMAT_NAMES[i % FORMAT_NAMES.length]!;
  const scores = Math.floor(i / FORMAT_NAMES.length) % SCORES;
  const turn = Math.floor(i / FORMAT_NAMES.length / SCORES);
  // The four lists of scores that are level after three come first, so each of the three is there with every turn.
  const decided = (scores + turn) % OVERTIMES.length;
  const entries: RuleEntry[] = [START];
  const looks: Look[] = [{ after: 1, clock: null }];
  const record = (entry: RuleEntry, clock: Time | null) => {
    entries.push(entry);
    looks.push({ after: entries.length, clock });
  };
  let lead = 0;
  for (const [p, period] of periodsOf(name).entries()) {
    const length = lengthOf(name, period);
    const at = (elapsed: number): Time => ({ period, elapsed });
    const goals: Side[] = [];
    if (period === "OT") {
      const winner = OVERTIMES[decided]!;
      if (winner !== null) goals.push(winner);
    } else {
      const wanted = p === 2 ? [0, 1, -1][scores >> 2]! : (scores >> p) % 2 === 0 ? 0 : (scores + p) % 2 === 0 ? 1 : -1;
      for (; lead !== wanted; lead += Math.sign(wanted - lead)) goals.push(wanted > lead ? "home" : "away");
      if (goals.length === 0 && (scores + turn + p) % 2 === 0) goals.push("home", "away");
    }
    const end = turn === ENDS.length ? null : ENDS[(turn + p) % ENDS.length]!;
    // A break ends with the clock's start, or with a goal before it, which has no time.
    const early = (p + turn) % 2 === 0 && goals.length > 0;
    if (early) record(goal(goals.shift()!, null), null);
    if (period === "OT" && early) break;
    if (end !== null) record(clockEntry(true, at(0)), at(0));
    goals.forEach((side, k) => {
      const time = end === null ? null : at(length / 2 + 45 * k);
      record(goal(side, time, k === 1 ? "og" : undefined), period === "OT" ? null : time);
    });
    if (period === "OT" && goals.length > 0) break;
    if (end !== null) {
      looks.push({ after: entries.length, clock: at(length + end) });
      record(clockEntry(false, at(length + end)), at(length + end));
    }
    record(whistle(period, end === null ? null : at(length + end)), null);
    if (period === "P3" && lead !== 0) break;
  }
  return { format: name, entries, looks };
}

/** Where the match has got to. No penalty has a say in that, and the model will not take every list of them. */
const stageOf = (name: FormatName, entries: readonly RuleEntry[]) =>
  iceBoard(standing(entries).flatMap(({ type, payload }): RuleEntry[] => (type.startsWith("icehockey.suspension.") ? [] : [[type, payload]])), FORMATS[name].book, null);

/** A match as whoever scores it knows it, from the entries that stand. */
function known(name: FormatName, entries: readonly RuleEntry[]) {
  const stands = standing(entries);
  const { stage, period } = stageOf(name, entries);
  const periods: readonly string[] = [...periodsOf(name), "SHOOTOUT"];
  const place = periods.indexOf(period);
  const times = stands.flatMap(({ type, payload }) => {
    const time = payload.at as Time | undefined;
    return time === undefined ? [] : [{ type, place: periods.indexOf(time.period), elapsed: time.elapsed, running: payload.running === true }];
  });
  const [own, before] = [place, place - 1].map((one) => times.filter((time) => time.place === one)) as [typeof times, typeof times];
  const clock = own.findLast(({ type }) => type === "icehockey.clock");
  return {
    stage,
    period: period as Period | "SHOOTOUT",
    /** The newest second of this period, and whether any entry has a time in it. */
    now: Math.max(0, ...own.map(({ elapsed }) => elapsed)),
    stamped: own.length > 0,
    read: clock !== undefined,
    runs: clock?.running === true,
    /** The same of the period before. */
    before: Math.max(0, ...before.map(({ elapsed }) => elapsed)),
    readBefore: before.some(({ type }) => type === "icehockey.clock"),
    /** Moments no pad can be asked about. An entry of a period that has not begun, after its whistle was taken back: no clock on the board. And a clock
     *  that stopped before the newest entry, because its Start after that was taken back: every pad's then stands behind the match (`clock.ts`). */
    lost: times.some((time) => time.place > place) || (clock?.running === false && own.some(({ elapsed }) => elapsed > clock.elapsed)),
  };
}

/** Whether the match can still be told without this entry. Not without the start, or a whistle with another after it; not without a penalty that an early end
 *  of that team's can have been for; not without a substitution that a later one needs; and not where the match was over before its later entries. */
function canGo(name: FormatName, entries: readonly RuleEntry[], place: number): boolean {
  const stands = standing(entries);
  const [type, payload] = entries[place]!;
  if (type === "core.start" || (type === "icehockey.period.advance" && stands.findLast(isWhistle)!.place !== place)) return false;
  if (type === "icehockey.suspension.start" && stands.some((one) => one.type === "icehockey.suspension.end" && one.payload.by === payload.by && one.place > place)) return false;
  const without = [...entries, undo(place)];
  if (squads(without) === null) return false;
  try {
    return !known(name, without).lost;
  } catch {
    return false;
  }
}

/** A match of penalties. Seeded by its number, so that a normal run makes only the ones it checks. */
function matchOfPenalties(i: number): Match {
  const random = mulberry32(SEED + i);
  const int = (below: number) => Math.floor(random() * below);
  const pick = <T>(some: readonly T[]): T | undefined => some[int(some.length)];
  const name = pick(FORMAT_NAMES)!;
  const { book, lineups, penalties } = FORMATS[name];
  const usesClock = random() < 0.85;
  // One in four begins with its last period of regulation time, so that enough of them get to overtime and to the shoot-out.
  const entries: RuleEntry[] = [START, ...(random() < 0.25 ? [whistle("P1", null), whistle("P2", null)] : [])];
  /** Who is in the box, as far as the model says. */
  const held = (side: Side, at: Time | null) => {
    try {
      return iceBoard(entries, book, at).marks[side];
    } catch {
      return [];
    }
  };
  const voidable = () => standing(entries).map(({ place }) => place).filter((place) => canGo(name, entries, place));
  /** Blown too early, taken back, and blown again. Once the new period has a time the pad knows none for the old one. */
  const blowAgain = () => {
    const last = standing(entries).findLast(isWhistle);
    const { stage, period: begun, stamped, before } = known(name, entries);
    const period = [...periodsOf(name), "SHOOTOUT"][[...periodsOf(name), "SHOOTOUT"].indexOf(begun) - 1] as Period | undefined;
    if (last === undefined || period === undefined || stage === "over" || !canGo(name, entries, last.place)) return;
    entries.push(undo(last.place), whistle(period, stamped ? null : { period, elapsed: before }));
  };
  const penalty = (side: Side, stamp: { at?: Time }, classKey = pick(penalties)!) => {
    const inIt = held(side, null).map(({ person }) => person);
    // A third one in the box waits (I1), and the match is left out from there on. So not often.
    if (inIt.length > 1 && random() < 0.6) return null;
    const free = lineups[side].slots.map(({ personId }) => personId).filter((person) => !inIt.includes(person));
    // Now and then one who is in the box already: the model does not say how he serves it, and that look is left out.
    const person = classKey === "bench_minor" || random() < 0.15 ? undefined : random() < 0.03 && inIt.length > 0 ? (pick(inIt) ?? undefined) : pick(free);
    const minutes = classKey !== "game_misconduct" && random() < 0.12 ? { minutes: 1 + int(6) } : {};
    // Another skater serves it for the team, or for the goalkeeper.
    const servedBy = (classKey === "bench_minor" || person === `${side}-1`) && classKey !== "game_misconduct" && random() < 0.7 ? { servedBy: pick(free.filter((one) => one !== `${side}-1`)) } : {};
    entries.push(["icehockey.suspension.start", { by: BY[side], class: classKey, ...(person === undefined ? {} : { person }), ...minutes, ...servedBy, ...stamp }]);
    return classKey;
  };

  for (let steps = 8 + int(45); steps > 0; steps--) {
    const now = known(name, entries);
    const roll = random();
    if (now.stage === "over") {
      // Undo after the last whistle or the goal in overtime, or an older entry taken back: the match goes on, or ends another way.
      if (roll < 0.5) break;
      const places = voidable();
      if (places.length > 0) entries.push(undo(random() < 0.5 ? places.at(-1)! : pick(places)!));
      continue;
    }
    if (now.stage === "shootout") {
      const { attempts } = stageOf(name, entries);
      if (roll < 0.15) break;
      const side = attempts!.next ?? pick(SIDES)!;
      if (roll < 0.35) penalty(pick(SIDES)!, { at: { period: "SHOOTOUT", elapsed: 0 } });
      else if (roll < 0.45) entries.push(undo(voidable().at(-1)!));
      else entries.push(attempt(side, random() < 0.4, false, random() < 0.7 ? `${side}-${1 + int(8)}` : undefined));
      continue;
    }
    const period = now.period as Period;
    const length = lengthOf(name, period);
    // The clock can run on after the end of a period.
    const latest = Math.max(now.now, length + 90);
    // One in three at the same stoppage as the entry before it.
    const second = now.runs && random() < 0.67 ? Math.min(latest, now.now + int(period === "OT" ? 100 : 240)) : now.now;
    const at = { period, elapsed: second };
    // Without a clock an entry has the newest time of its period, if there is one.
    const stamp = now.read || now.now > 0 ? { at } : {};
    const side = pick(SIDES)!;
    const by = BY[side];
    // The goal of the last seconds, saved after the whistle. Not once this period has a time: the engine takes no older one then. Nor one that decides
    // the period before, because the match would have been over.
    const late: RuleEntry | null = now.readBefore && !now.stamped && period !== "OT" && random() < 0.3 ? goal(side, { period: periodsOf(name)[periodsOf(name).indexOf(period) - 1]!, elapsed: now.before + int(20) }) : null;
    if (late !== null) {
      entries.push(late);
    } else if (second >= length - 60 && random() < 0.5) {
      entries.push(whistle(period, at));
    } else if (usesClock && roll < (now.read ? 0.07 : 0.4)) {
      entries.push(clockEntry(!now.runs, at));
    } else if (now.read && roll < 0.1) {
      // The clock put right: it says something else, and runs or stands as before.
      entries.push(clockEntry(now.runs, { period, elapsed: Math.min(latest, second + int(30)) }));
    } else if (roll < 0.45) {
      if (second > length && random() < 0.9) continue;
      // Without a clock a penalty is given at 0:00, as in a break, or has no time at all.
      const given = "at" in stamp ? stamp : random() < 0.7 ? { at: { period, elapsed: 0 } } : {};
      const classKey = penalty(side, given);
      // Both teams at one stoppage, now and then: mostly for the same thing, and then the two cancel.
      if (classKey !== null && random() < 0.12) penalty(other(side), given, random() < 0.7 ? classKey : undefined);
    } else if (roll < 0.64) {
      if (period === "OT" && random() < 0.6) continue;
      // By whichever team, so at any strength. Against a double minor more often than not: only then does a goal leave some of the penalty.
      const doubled = SIDES.find((one) => held(one, now.read ? at : null).some((mark) => mark.classKey === "double_minor"));
      const scorer = doubled !== undefined && random() < 0.75 ? other(doubled) : side;
      entries.push(goal(scorer, "at" in stamp ? at : null, random() < 0.2 ? pick(["og", "ps"]) : undefined));
    } else if (roll < 0.7) {
      entries.push(random() < 0.5 ? ["icehockey.shot", { by, outcome: "saved", ...stamp }] : ["icehockey.set_piece", { by, kind: "ps", outcome: "missed", ...stamp }]);
    } else if (roll < 0.76) {
      const card = pick(held(side, now.read ? at : null).filter(({ classKey }) => classKey !== "game_misconduct"));
      if (card !== undefined) entries.push(["icehockey.suspension.end", { by, class: card.classKey, ...(card.person === null ? {} : { person: card.person }), ...stamp }]);
    } else if (roll < 0.83) {
      const { swap } = offeredByTheBook(entries, side);
      if (swap === null) continue;
      const [off, on] = swap.map((shirts) => lineups[side].slots[Number(pick(shirts)) - 1]!) as [LineupPair["home"]["slots"][number], LineupPair["home"]["slots"][number]];
      entries.push(["core.lineup.substitution", { side: by, off: off.personId, on: { personId: on.personId, slot: "starting", orderNo: on.orderNo }, ...stamp }]);
    } else if (roll < 0.91) {
      const places = voidable();
      // The newest, or any.
      const place = random() < 0.4 ? places.at(-1) : pick(places);
      if (place !== undefined) entries.push(undo(place));
    } else if (roll < 0.94) {
      blowAgain();
    } else {
      entries.push(whistle(period, at));
    }
  }

  const looks = [1 + int(entries.length), 1 + int(entries.length), entries.length]
    .filter((after) => !known(name, entries.slice(0, after)).lost)
    .sort((a, b) => a - b)
    .map((after): Look => {
      const { stage, read, runs, period, now } = known(name, entries.slice(0, after));
      if (stage === "shootout") return { after, clock: null, first: pick(SIDES)! };
      // Any second from here on, one in five of them after the end of the period.
      const reading = now + (runs ? int(200) + (random() < 0.2 ? Math.max(0, lengthOf(name, period) - now) : 0) : 0);
      return { after, clock: stage === "over" || !read ? null : { period, elapsed: reading } };
    });
  return { format: name, entries, looks };
}

/** Up to the last whistle, level at one of three scores. */
function levelMatch(name: FormatName, goals: number): RuleEntry[] {
  const scored = Array.from({ length: goals }, () => SIDES.map((side) => goal(side, null))).flat();
  return [START, ...scored, ...periodsOf(name).map((period) => whistle(period, null))];
}

/** Every line of scored and missed, up to five each or to where the book has a winner. Each is a match, looked at after its last attempt. */
function everyShootOut(): Match[] {
  const matches: Match[] = [];
  const goOn = (name: FormatName, first: Side, entries: readonly RuleEntry[], taken: number) => {
    const look = { after: entries.length, clock: null };
    // Before the first one the pad has asked who begins, and then knows it.
    matches.push({ format: name, entries, looks: taken === 0 ? [look, { ...look, first }] : [{ ...look, first }] });
    const { attempts, winner } = iceBoard(entries, FORMATS[name].book, null);
    if (winner !== null || taken === 10) return;
    for (const scored of [true, false]) goOn(name, first, [...entries, attempt(attempts!.next ?? first, scored)], taken + 1);
  };
  goOn("overtime of 5", "home", levelMatch("overtime of 5", 1), 0);
  goOn("no overtime", "away", levelMatch("no overtime", 0), 0);
  return matches;
}

/** Not with an attempt in it that comes after the last one. */
function isTold(name: FormatName, entries: readonly RuleEntry[]): boolean {
  try {
    stageOf(name, entries);
    return true;
  } catch {
    return false;
  }
}

/** Up to ten attempts each, with their takers, retakes, Undo, and an older attempt or retake taken back. Looked at after every entry. */
function shootOutByChance(i: number): Match {
  const random = mulberry32(SEED + i);
  const name = (["overtime of 5", "no overtime", "overtime of 10"] as const)[i % 3]!;
  const first = SIDES[Math.floor(random() * 2)]!;
  const entries = levelMatch(name, i % 2);
  const before = entries.length;
  for (let steps = 0; steps < 40; steps++) {
    const { attempts, winner } = stageOf(name, entries);
    const made = standing(entries).filter(({ type }) => type === "icehockey.shootout.attempt");
    const roll = random();
    if (winner !== null ? roll < 0.6 : attempts!.home.length === 10 && attempts!.away.length === 10) break;
    if (winner !== null || (roll < 0.1 && made.length > 0)) {
      entries.push(undo(made.at(-1)!.place));
    } else if (roll < 0.16 && made.length > 1) {
      // An older retake at any time. An older attempt only in the first series: after it the engine can find a winner on the way and take no such ledger.
      const older = made.slice(0, -1).filter(({ payload }) => payload.void === true || attempts!.home.length + attempts!.away.length <= 10);
      const back = undo(older[Math.floor(random() * older.length)]?.place ?? made.at(-1)!.place);
      if (isTold(name, [...entries, back])) entries.push(back);
    } else {
      const side = attempts!.next ?? first;
      const theirs = attempts![other(side)][attempts![side].length];
      const person = random() < 0.6 ? `${side}-${1 + Math.floor(random() * 8)}` : undefined;
      // The second of a pair does mostly as the first did, or few would get as far as ten each.
      entries.push(roll < 0.24 ? attempt(side, false, true, person) : attempt(side, theirs !== undefined && random() < 0.85 ? theirs : random() < 0.6, false, person));
    }
  }
  return { format: name, entries, looks: Array.from({ length: entries.length - before + 1 }, (_, k) => ({ after: before + k, clock: null, first })) };
}

// ---------------------------------------------------------------------------
// The sweeps
// ---------------------------------------------------------------------------

/** The goals of a match with a time, and what each was by the book at that second: which team had more skaters, and whom it was against. Up to `after`. */
function goalsOf({ format: name, entries: all }: Match, after: number): readonly string[] {
  const entries = all.slice(0, after);
  return standing(entries).flatMap(({ type, payload, place }) => {
    if (type !== "icehockey.goal" || payload.kind === "ps" || payload.at === undefined) return [];
    const by = payload.by === "H" ? "home" : "away";
    const scorer = payload.kind === "og" ? other(by) : by;
    const at = payload.at as Time;
    const before = byTheBook({ format: name, entries, looks: [] }, all.slice(0, place), null);
    if (before.out.length > 0 || before.rules === null || at.period !== before.rules.period) return [];
    const { marks, goal: kinds, timed: known } = iceBoard(all.slice(0, place), FORMATS[name].book, at);
    if (!known) return [];
    const kind = kinds[scorer];
    const doubled = kind === "pp" && marks[other(scorer)].some(({ classKey }) => classKey === "double_minor");
    return [kind === null ? "at even strength" : kind === "pp" ? "by the side with more" : "by the short side", ...(doubled ? ["against a double minor"] : [])];
  });
}

describe("the phone board says what the rulebook says", () => {
  it("matches in periods: the clock, the breaks, the key that ends a period, the score and the result", () => {
    const checked = sweep(IN_PERIODS, matchInPeriods, ({ entries }) => ({ stage, winner, face, period }, { after, clock }) => {
      const [type] = entries[after - 1]!;
      return when({
        [stage]: true,
        overtime: period === "OT",
        due: stage === "play" && face === 0,
        "not due yet": stage === "play" && face === 1,
        "a goal ended the break": stage === "play" && clock === null && type === "icehockey.goal" && period !== "P1",
        won: winner === "home" || winner === "away",
        level: winner === "level",
      });
    }, STEP.periods);
    expect(checked).toEqual(
      FULL
        ? {
            ...{ matches: 432, different: 432, looks: 6386, play: 5018, break: 936, "a goal ended the break": 560, "not due yet": 292 },
            ...{ overtime: 194, due: 1176, shootout: 60, over: 372, level: 36, won: 336 },
            out: 0,
            limits: {},
          }
        : {
            ...{ matches: 62, different: 62, looks: 917, play: 720, break: 135, "a goal ended the break": 81, "not due yet": 42, overtime: 31 },
            ...{ due: 170, shootout: 9, over: 53, won: 47, level: 6 },
            out: 0,
            limits: {},
          },
    );
  });

  it("matches of penalties: strength, marks with their order and time left, what a goal is, and whom the pad offers", () => {
    const goals: Record<string, number> = {};
    const checked = sweep(2000, matchOfPenalties, (match) => {
      const { entries: all } = match;
      let counted = 0;
      return (rules, { after, clock }) => {
        const { stage, marks, boxed, strength, goal: kinds, mayNotShoot } = rules;
        const entries = all.slice(0, after);
        // Each goal once, at the first look that has it.
        const scored = goalsOf(match, after);
        for (const one of scored.slice(counted)) goals[one] = (goals[one] ?? 0) + 1;
        counted = Math.max(counted, scored.length);
        const both = [...marks.home, ...marks.away];
        const stands = standing(entries);
        const back = takenBack(entries);
        const named = SIDES.map((side) => kindByTheBoard(rules, side).kind ?? null);
        const now = clock?.elapsed ?? 0;
        const calledNow = stands.some((one) => isPenalty(one) && (one.payload.at as Time | undefined)?.period === rules.period && (one.payload.at as Time).elapsed >= now);
        const givenInIt = stands.flatMap((one) => (isPenalty(one) && (one.payload.at as Time | undefined)?.period === "SHOOTOUT" ? [one.payload.person, one.payload.servedBy] : []));
        const byTheBox = !isDeepStrictEqual(boxed, strength);
        const otherKind = !isDeepStrictEqual(named, SIDES.map((side) => kinds[side]));
        if (otherKind && !byTheBox && !calledNow) throw new Error(`the Goal key and the book differ, and no limit says why: ${JSON.stringify({ format: match.format, entries, clock })}`);
        return when({
          [stage]: true,
          "a time left": both.some(({ left }) => left !== null),
          "no time left to say": both.some(({ left, classKey }) => left === null && classKey !== "game_misconduct"),
          "more than two in a team": marks.home.length > 2 || marks.away.length > 2,
          "a penalty in a break": stage === "break" && both.length > 0,
          "a power play by the board": named.includes("pp"),
          "a side is short, but nobody reads the clock": !rules.timed && boxed !== null && boxed.home !== boxed.away,
          "the strength counts a cancelled penalty (g)": byTheBox,
          "and so the goal has another kind (g, I7)": otherKind,
          "somebody may not shoot": stage === "shootout" && mayNotShoot.size > 0,
          "for a penalty from before it": stage === "shootout" && [...mayNotShoot].some((player) => !givenInIt.includes(player)),
          "for one that he serves for another": stage === "shootout" && stands.some((one) => isPenalty(one) && mayNotShoot.has(one.payload.servedBy as string)),
          "a goalkeeper has one": stage === "shootout" && SIDES.some((side) => mayNotShoot.has(`${side}-1`)),
          "a penalty ended early": stands.some(({ type }) => type === "icehockey.suspension.end"),
          "a line change": stands.some(({ type }) => type === "core.lineup.substitution"),
          "an older entry taken back": back.some(({ older }) => older),
          "a whistle blown again": back.some(({ type, then }) => type === "icehockey.period.advance" && then === type),
        });
      };
    }, STEP.penalties, RARE);
    console.info(`icehockey-phone-rules: goals ${JSON.stringify(goals)}`);
    expect({ ...checked, goals }).toEqual(
      FULL
        ? {
            ...{ matches: 2000, different: 1999, looks: 5175, play: 3684, "a line change": 2631, over: 661, "a time left": 1348 },
            ...{ "an older entry taken back": 1821, "a power play by the board": 1018, "more than two in a team": 273 },
            ...{ "a penalty ended early": 1041, break: 657, "and so the goal has another kind (g, I7)": 322, "no time left to say": 696 },
            ...{ "a penalty in a break": 213, "a whistle blown again": 317, shootout: 173, "somebody may not shoot": 88, "for a penalty from before it": 7 },
            ...{ "for one that he serves for another": 19, "a goalkeeper has one": 15 },
            ...{ "a side is short, but nobody reads the clock": 310, "the strength counts a cancelled penalty (g)": 356 },
            out: 467,
            limits: { I1: 249, I6: 40, a: 160, I5: 55, f: 19, "already in the box": 34, b: 3, I2: 7, e: 3 },
            goals: { "by the side with more": 605, "at even strength": 2707, "by the short side": 445, "against a double minor": 254 },
          }
        : {
            ...{ matches: 194, different: 194, looks: 508, play: 364, "a line change": 280, over: 69, "an older entry taken back": 179 },
            ...{ "a penalty ended early": 117, "a time left": 138, "a power play by the board": 102, "a whistle blown again": 25, break: 55 },
            ...{ "a penalty in a break": 16, "more than two in a team": 21, "the strength counts a cancelled penalty (g)": 36 },
            ...{ "and so the goal has another kind (g, I7)": 37, "no time left to say": 64, "a side is short, but nobody reads the clock": 28 },
            ...{ shootout: 20, "somebody may not shoot": 12, "for a penalty from before it": 3, "for one that he serves for another": 2, "a goalkeeper has one": 1 },
            out: 43,
            limits: { a: 12, I1: 22, I5: 5, "already in the box": 3, f: 2, I6: 5, I2: 2, b: 2, e: 2 },
            goals: { "by the side with more": 59, "at even strength": 273, "against a double minor": 20, "by the short side": 39 },
          },
    );
  });

  it("every shoot-out up to five each", () => {
    const matches = everyShootOut();
    const checked = sweep(matches.length, (i) => matches[i]!, () => ({ winner, attempts }) => when({ won: winner !== null, "level after five each": attempts!.sudden }), STEP.shootOuts);
    // 252 lines of five each have as many goals on both sides, for either team that begins: the sum of the squares of 1, 5, 10, 10, 5 and 1.
    expect(checked).toEqual(
      FULL
        ? {
            ...{ matches: 2686, different: 2686, looks: 2688, "level after five each": 504, won: 840 },
            out: 0,
            limits: {},
          }
        : {
            ...{ matches: 538, different: 538, looks: 539, "level after five each": 106, won: 160 },
            out: 0,
            limits: {},
          },
    );
  });

  it("shoot-outs up to ten each, with takers, retakes and attempts taken back", () => {
    const checked = sweep(1000, shootOutByChance, ({ entries: all }) => ({ winner, attempts }, { after }) => {
      const entries = all.slice(0, after);
      const { home, away, sudden } = attempts!;
      const back = takenBack(entries);
      return when({
        won: winner !== null,
        "extra attempts": sudden,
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
            ...{ matches: 1000, different: 1000, looks: 26033, "a retake": 15668, "an older one taken back": 11358, "the newest taken back": 16759 },
            ...{ won: 834, "extra attempts": 9272, "ten each": 492, "nothing left of it": 235 },
            out: 0,
            limits: {},
          }
        : {
            ...{ matches: 91, different: 91, looks: 2271, "a retake": 1381, "an older one taken back": 1035, "the newest taken back": 1432 },
            ...{ won: 87, "extra attempts": 718, "nothing left of it": 21, "ten each": 34 },
            out: 0,
            limits: {},
          },
    );
  });
});
