// Per-sport overlay groups 1-2 G3u — the R40 matrix's rows as DATA (a non-test module, the `_ledgers.ts` convention): one `Row` per
// sport x event KIND the plan's "Undo matrix (R40)" gives G3u. Every payload is written through the engine's own schemas and the
// write path's strict gate (`newLedger.add`), so a row no scorer could have written fails by name here, and a row's expected
// moments are read back from the MOMENT RULES over the route's own window (never typed).
//
// A Row is shaped for the four timings: `make()` is the ledger up to the page's mount; `neighbour` and `rec` are two events of the
// kind (an earlier un-undone one, and THE subject); `after` raises a later moment (queued behind the subject); `other` is an event
// of ANOTHER kind (the out-of-order neighbour); `filler` is a module event that counts toward the 8-event window (a group 1 row
// MUST have one: the window re-entry rows are owed for every group 1 producer, and a row without one fails by name).
//
// The DB-gated half (the write path's envelope, the never-both Correct, `sponsor_assignments`, the out-of-turn shoot-out) is the
// `server/overlay/__tests__/undo-*.test.ts` / `correct-never-both.test.ts` files; the break card, MATCH WON, the match tag and R60 (G5c) are
// `group12-undo-cards.test.tsx` and `undo-sponsor-assignments-r60.test.ts`; what no test here or there drives is `OWED` below.
import type { FoldEnvelope } from "@/server/engine-db/fold";
import { newLedger, type LedgerRig } from "@/server/overlay/__tests__/_ledgers";
import { wireOf } from "@/server/overlay/__tests__/_wire";

export type Group = 1 | 2;

export interface Row {
  /** The matrix row, verbatim from "Undo matrix (R40)": sport(s) | event kind. */
  matrix: string;
  sport: string;
  /** The event KIND the count is kept per (review-2 I-3). */
  kind: string;
  /** The `MOMENT_RULES` key (`lib/overlay-moments.ts`) this row drives: the registry's own declaration, so the coverage guard can
   *  derive what is REQUIRED from the engine side and fail on a rule no row (or `RULES_ELSEWHERE`) names. */
  rule: string;
  group: Group;
  /** The ledger up to the page's mount. `lead` = the tests that record `neighbour` BEFORE `rec` (a slab ahead in the queue): a
   *  set row then mounts one point earlier, so the neighbour is the set point and the subject the point that wins the set. Without
   *  `lead` the next `rec` IS the subject. Every group 1 row ignores the flag. */
  make(lead?: boolean): LedgerRig;
  /** An earlier event of the kind that is NOT undone. Default `rec`. */
  neighbour(rig: LedgerRig): FoldEnvelope;
  /** THE subject: the event that is undone, re-recorded and corrected. Stateless — callable again after a void. */
  rec(rig: LedgerRig): FoldEnvelope;
  /** A LATER event of the kind that raises its own moment (queued behind the subject). Absent where none does. */
  after?(rig: LedgerRig): FoldEnvelope;
  /** An event of another kind that raises a moment (the out-of-order neighbour: a goal with a later card). ABSENT for a
   *  shoot-out attempt, whose later attempts a non-newest void leaves out of turn (`outOfOrderVoid`). */
  other?(rig: LedgerRig): FoldEnvelope;
  /** What the engine does with the void of a NON-newest attempt of an alternating decider (both families take it today: the
   *  write path's strict gate judges the void's own seq on, the kick that follows is not re-judged). Rows with no `other` only. */
  outOfOrderVoid?: "refused" | "accepted";
  /** True when `other` raises its moment only AFTER the subject is voided (a later point that becomes the game winner). */
  otherRaisesAfterVoid?: boolean;
  /** A module event that raises no moment (window taps / `.sub` / `.shot`), group 1 only. */
  filler?(rig: LedgerRig): FoldEnvelope;
}

/** A moment rule proven NOT through a `Row` (the generic tests) but in the named file, with what it runs. Keyed `sport|ruleKey`. */
export const RULES_ELSEWHERE: Readonly<Record<string, string>> = {
  "tennis|derived.pointState": "group12-undo-state.test.tsx: point state across a void (fresh once, twin equality, the next point airs once)",
  "volleyball|derived.pointState": "group12-undo-state.test.tsx: point state across a void",
  "badminton|derived.pointState": "group12-undo-state.test.tsx: point state across a void",
  "tabletennis|derived.pointState": "group12-undo-state.test.tsx: point state across a void",
};

/**
 * What no test drives, each NAMED with why and who owns it (G3u review I-3). `group12-undo.test.tsx` asserts every entry carries a
 * reason and an owner, and that every "unreachable" entry is proven unreachable by the test it names (`check`).
 */
export interface Owed {
  id: string;
  why: string;
  owner: string;
  /** The test (file: title fragment) that PROVES an "unreachable" entry unreachable; absent for a row that is someone else's. */
  check?: string;
}
export const OWED: readonly Owed[] = [
  { id: "design-markup twin for a suspension ENDED EARLY / the end voided (clock-and-goal)", why: "the harness clock is two days past the ledger, so every suspension has expired and the timer pill is drawn in neither twin: a markup comparison would be vacuous (its 'the event had an effect' guard fails); the timer and strength state across the void is group12-undo-state.test.tsx's summary-level twin", owner: "G5c follow-up" },
  { id: "the break SPONSOR rows for the MINOR break kinds (tennis changeover, badminton interval, table tennis / volleyball timeout)", why: "the page rows drive the MAJOR kinds, whose sponsor the planner never withholds on its 90 s cooldown; the airing path is kind-independent (`<seq>:sponsor.<kind>`) and the minor kinds' persisted rows are the DB half (undo-sponsor-assignments.test.ts)", owner: "G5c follow-up" },
  { id: "an AIRED-then-undone break sponsor on the compositor (cut_short)", why: "the compositor is the second host; this suite drives the phone and browser pages", owner: "G8 (c)" },
  { id: "tennis toss voided while QUEUED", why: "nothing airs ahead of a pre-match toss, so it can never queue behind anything", owner: "unreachable", check: "the QUEUED timing is unreachable on tennis" },
  { id: "ACE for volleyball, badminton, table tennis", why: "their rally schemas carry no `meta`, so no payload can be an ace", owner: "unreachable", check: "ACE across the group 2 registry" },
  { id: "tennis SET slab same-id FACE change by a Correct of an earlier point", why: "a tennis game is a sequence and a replacement is appended at the tip, so every later game re-derives and no replacement keeps the closing seq with a changed set line", owner: "unreachable", check: "tennis set line" },
];

const H = (n: number) => `H-p${n}`;
const A = (n: number) => `A-p${n}`;
/** Monotone per period, and never past the period's length: a counter off the SURVIVING ledger (so a voided event leaves no gap:
 *  the twin that never had it stamps its events the same elapsed time, and the two answers compare equal). */
export const at = (rig: LedgerRig, period: string) => ({ period, elapsed: 60 + (rig.fold().active as unknown[]).length * 5 });
export const activeCount = (rig: LedgerRig, type: string): number => (rig.fold().active as readonly { type: string }[]).filter((e) => e.type === type).length;
/** The side that kicks next: the shoot-out alternates home, away, home... over the surviving attempts. */
const nextSide = (rig: LedgerRig, type: string): string => (activeCount(rig, type) % 2 === 0 ? rig.home : rig.away);

// --- football ----------------------------------------------------------------------------------------------------------------
const footballStarted = (cfg?: unknown): LedgerRig => {
  const rig = cfg === undefined ? newLedger("football") : newLedger("football", { cfg });
  rig.add("core.start", {});
  rig.add("football.clock", { running: true, at: { period: "H1", elapsed: 0 } });
  return rig;
};
export const fbGoal = (rig: LedgerRig) => rig.add("football.goal", { by: rig.away, scorer: A(4), at: at(rig, "H1") });
export const fbCard = (color: "yellow" | "red") => (rig: LedgerRig) =>
  rig.add("football.card", { by: rig.home, person: H(2 + activeCount(rig, "football.card")), color, at: at(rig, "H1") });
const fbPenalty = (rig: LedgerRig) =>
  rig.add("football.penalty", { by: rig.away, taker: A(9), goalkeeper: H(1), outcome: activeCount(rig, "football.penalty") % 2 === 0 ? "saved" : "missed", at: at(rig, "H1") });
const fbShot = (rig: LedgerRig) => rig.add("football.shot", { by: rig.home, taker: H(9), goalkeeper: A(1), outcome: "saved", at: at(rig, "H1") });
/** A football ledger with a shoot-out to take: level at full time, extra time off (the cfg `recent-group1` drives). */
const footballShootout = (): LedgerRig => {
  const rig = footballStarted({ shootout: true, extraTime: { enabled: false, halfMinutes: 15 } });
  rig.add("football.period", { phase: "HT" });
  rig.add("football.period", { phase: "FT" });
  return rig;
};
export const fbKick = (rig: LedgerRig) => rig.add("football.shootout.kick", { by: nextSide(rig, "football.shootout.kick"), scored: true });

// --- the period sports -------------------------------------------------------------------------------------------------------
export const FIRST = { hockey: "Q1", icehockey: "P1" } as const;
export type Period = keyof typeof FIRST;
const periodStarted = (key: Period): LedgerRig => {
  const rig = key === "hockey" ? newLedger("hockey", { variant: "fih-shootout" }) : newLedger("icehockey", { variant: "iihf" });
  rig.add("core.start", {});
  rig.add(`${key}.clock`, { running: true, at: { period: FIRST[key], elapsed: 0 } });
  return rig;
};
/** Drives a period sport to its shoot-out by its own `nextAdvance` (level, 0-0). */
const periodShootout = (key: Period): LedgerRig => {
  const rig = periodStarted(key);
  for (let i = 0; i < 8; i++) {
    const d = rig.summary().detail as { phase: string; nextAdvance: string };
    if (d.phase === "SHOOTOUT") return rig;
    rig.add(`${key}.period.advance`, { to: d.nextAdvance });
  }
  throw new Error(`premise: ${key} never reached its shoot-out`);
};
export const periodGoal = (key: Period) => (rig: LedgerRig) =>
  key === "hockey"
    ? rig.add("hockey.goal", { by: rig.away, person: A(4), kind: "fg", at: at(rig, FIRST[key]) })
    : rig.add("icehockey.goal", { by: rig.away, person: A(4), at: at(rig, FIRST[key]) });
export const periodSuspension = (key: Period) => (rig: LedgerRig) => {
  const person = A(3 + activeCount(rig, `${key}.suspension.start`));
  return key === "hockey"
    ? rig.add("hockey.suspension.start", { by: rig.away, person, class: "green", at: at(rig, FIRST[key]) })
    : rig.add("icehockey.suspension.start", { by: rig.away, person, class: "minor", at: at(rig, FIRST[key]) });
};
const periodSetPiece = (key: Period) => (rig: LedgerRig) =>
  key === "hockey"
    ? rig.add("hockey.set_piece", { by: rig.home, person: H(7), kind: "pc", outcome: "scored", at: at(rig, FIRST[key]) })
    : rig.add("icehockey.set_piece", { by: rig.home, person: H(7), kind: "ps", outcome: "saved", at: at(rig, FIRST[key]) });
export const periodAttempt = (key: Period) => (rig: LedgerRig) => {
  const type = `${key}.shootout.attempt`;
  const by = nextSide(rig, type);
  return rig.add(type, { by, person: by === rig.home ? H(5 + activeCount(rig, type)) : A(5 + activeCount(rig, type)), scored: true });
};
const periodShot = (key: Period) => (rig: LedgerRig) =>
  rig.add(`${key}.shot`, { by: rig.home, person: H(4), goalkeeper: A(1), outcome: "saved", at: at(rig, FIRST[key]) });

// --- the set sports ----------------------------------------------------------------------------------------------------------
export const SET_SPORTS = [
  { key: "tennis", variant: "tour", type: "tennis.point" },
  { key: "volleyball", variant: "indoor", type: "volleyball.rally" },
  { key: "badminton", variant: "bwf", type: "badminton.rally" },
  { key: "tabletennis", variant: "bo5", type: "tabletennis.rally" },
] as const;
type SetSport = (typeof SET_SPORTS)[number];
const pointPayload = (s: SetSport, rig: LedgerRig, over: Record<string, unknown> = {}) => (s.key === "tennis" ? { by: rig.home, ...over } : { wonBy: rig.home, ...over });
export const homePoint = (s: SetSport) => (rig: LedgerRig) => rig.add(s.type, pointPayload(s, rig));
const setStarted = (s: SetSport): LedgerRig => {
  const rig = newLedger(s.key, { variant: s.variant });
  rig.add("core.start", {});
  return rig;
};

/** The probe: how many consecutive home points the engine itself needs before `stop(derived)` holds on the newest event — read
 *  off the route's own answer, so no point count is typed. */
export function pointsUntil(s: SetSport, stop: (d: NonNullable<NonNullable<ReturnType<typeof wireOf>["recent"]>[number]["derived"]>) => boolean, cap = 160): number {
  const rig = setStarted(s);
  for (let n = 1; n <= cap; n++) {
    homePoint(s)(rig);
    const d = wireOf(rig).recent?.at(-1)?.derived;
    if (d !== undefined && stop(d)) return n;
  }
  throw new Error(`premise: ${s.key} reached no such state in ${cap} home points`);
}
export const setWinPoints = (s: SetSport): number => pointsUntil(s, (d) => d.setWon !== undefined);

/** The rows. `make()` of a set row replays `n` home points and leaves the page mounting there. */
export function rows(): Row[] {
  const out: Row[] = [];
  const g1 = (r: Omit<Row, "group" | "neighbour"> & { neighbour?: Row["neighbour"] }): void => {
    out.push({ group: 1, neighbour: r.rec, ...r });
  };

  // Football
  g1({ matrix: "Football | goal (football.goal)", sport: "football", kind: "goal", rule: "football.goal", make: () => footballStarted(), rec: fbGoal, after: fbGoal, other: fbCard("yellow"), filler: fbShot });
  g1({ matrix: "Football | card (football.card)", sport: "football", kind: "card", rule: "football.card", make: () => footballStarted(), rec: fbCard("yellow"), after: fbCard("yellow"), other: fbGoal, filler: fbShot });
  g1({
    matrix: "Football | card, second_yellow (football.card)",
    sport: "football",
    kind: "second_yellow",
    rule: "football.card",
    // The first yellow is before the mount; the subject is the SECOND yellow to the same player (R34: a yellow AND a red).
    make: () => {
      const rig = footballStarted();
      rig.add("football.card", { by: rig.away, person: A(2), color: "yellow", at: at(rig, "H1") });
      return rig;
    },
    neighbour: fbCard("red"),
    rec: (rig) => rig.add("football.card", { by: rig.away, person: A(2), color: "second_yellow", at: at(rig, "H1") }),
    other: fbGoal,
    filler: fbShot,
  });
  g1({ matrix: "Football | open-play penalty (football.penalty)", sport: "football", kind: "penalty", rule: "football.penalty", make: () => footballStarted(), rec: fbPenalty, after: fbPenalty, other: fbGoal, filler: fbShot });
  g1({ matrix: "Football | shoot-out kick (football.shootout.kick)", sport: "football", kind: "shootout.kick", rule: "football.shootout.kick", make: () => footballShootout(), rec: fbKick, after: fbKick, outOfOrderVoid: "accepted", filler: fbKick });

  // Hockey and ice hockey
  for (const key of ["hockey", "icehockey"] as const) {
    const name = key === "hockey" ? "Hockey" : "Ice hockey";
    g1({ matrix: `${name} | goal (${key}.goal)`, sport: key, kind: "goal", rule: `${key}.goal`, make: () => periodStarted(key), rec: periodGoal(key), after: periodGoal(key), other: periodSuspension(key), filler: periodShot(key) });
    g1({
      matrix: `${name} | suspension start (${key}.suspension.start)`,
      sport: key,
      kind: "suspension.start",
      rule: `${key}.suspension.start`,
      make: () => periodStarted(key),
      rec: periodSuspension(key),
      after: periodSuspension(key),
      other: periodGoal(key),
      filler: periodShot(key),
    });
    g1({ matrix: `${name} | shoot-out attempt (${key}.shootout.attempt)`, sport: key, kind: "shootout.attempt", rule: `${key}.shootout.attempt`, make: () => periodShootout(key), rec: periodAttempt(key), after: periodAttempt(key), outOfOrderVoid: "accepted", filler: periodAttempt(key) });
    g1({ matrix: `${name} | set piece (${key}.set_piece)`, sport: key, kind: "set_piece", rule: `${key}.set_piece`, make: () => periodStarted(key), rec: periodSetPiece(key), after: periodSetPiece(key), other: periodGoal(key), filler: periodShot(key) });
  }

  // Group 2: the point that wins a set / game (the SET/GAME slab), with the set point behind it as the neighbour.
  for (const s of SET_SPORTS) {
    const n = setWinPoints(s);
    out.push({
      group: 2,
      matrix: `Group 2 ${s.key} | point that wins a game or set (derived.setWon)`,
      sport: s.key,
      kind: "setWon",
      rule: "derived.setWon",
      // the subject is point n (the point that wins the set); with a `lead` the neighbour is point n-1 (the set point slab).
      make: (lead) => {
        const rig = setStarted(s);
        for (let i = 0; i < n - (lead === true ? 2 : 1); i++) homePoint(s)(rig);
        return rig;
      },
      neighbour: homePoint(s),
      rec: homePoint(s),
      other: homePoint(s),
      otherRaisesAfterVoid: true,
    });
  }
  // ACE: a tennis point whose shot is an ace, the serving side named. Tennis is the one group 2 sport with an ace RULE
  // (`MOMENT_RULES`); the others' point schemas are checked in the test's registry sweep.
  const tennis = SET_SPORTS[0];
  const ace = (rig: LedgerRig) => rig.add("tennis.point", { by: rig.home, meta: { kind: "ace" } });
  out.push({ group: 2, matrix: "Group 2 | ACE (a point whose payload.kind is ace)", sport: "tennis", kind: "ace", rule: "tennis.point", make: () => setStarted(tennis), neighbour: ace, rec: ace, after: ace, other: ace });
  return out;
}
