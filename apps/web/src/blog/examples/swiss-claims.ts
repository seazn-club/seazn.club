// Batch 3's shared claim helpers for the Swiss posts' examples. Pure readers of a committed result: they parse what a
// table cell says and never call the code that built it.
import { effectiveEntrantModel } from "@seazn/engine/sport";
import { forEachSport } from "@seazn/engine/testkit";
import { templatesForSport } from "@/lib/format-templates";
import type { Cell, Claim, ExampleResult } from "./types";

/** "1½" -> 1.5, "½" -> 0.5, "2" -> 2: a chess score as the table prints it. NaN for anything else. */
export function scoreOf(cell: Cell): number {
  const s = String(cell).trim();
  const m = /^(\d*)(½?)$/.exec(s);
  if (m === null || s.length === 0) return Number.NaN;
  return (m[1] === "" ? 0 : Number(m[1])) + (m[2] === "½" ? 0.5 : 0);
}

/** The column index of a header, or a thrown error naming it (a claim reports a missing column as a failure). */
export function col(result: ExampleResult, name: string): number {
  const i = result.table?.columns.indexOf(name) ?? -1;
  if (i < 0) throw new Error(`no column '${name}'`);
  return i;
}

/** Runs a check that may throw on a malformed result, and reports the throw as the claim's failure. */
export function guarded(check: (r: ExampleResult) => boolean | string): Claim["check"] {
  return (r) => {
    try {
      return check(r);
    } catch (e) {
      return e instanceof Error ? e.message : String(e);
    }
  };
}

/** Every sport in the registry, and whether the builder offers it a format whose stages include `stageKind`. */
export function offeredEverywhere(templateKey: string): { visited: number; missing: string[] } {
  const missing: string[] = [];
  const visited = forEachSport(({ module }) => {
    const kinds = effectiveEntrantModel(module.entrantModel, null).kinds;
    if (!templatesForSport(module.key, kinds).some((t) => t.key === templateKey)) missing.push(module.key);
  });
  return { visited, missing };
}

/** The example-wide claim: the format is offered for every sport in the registry, and the sweep counted them. */
export function offeredInEverySportClaim(templateKey: string, label: string, countFact: string): Claim {
  return {
    says: `the ${label} format is offered for every sport in the registry, and the post's sport count is the registry's`,
    source: "the formats the division builder offers a sport (templatesForSport over the sport's own entrant model), swept with forEachSport",
    check(result) {
      const { visited, missing } = offeredEverywhere(templateKey);
      if (visited === 0) return "the sweep visited no sport";
      if (missing.length > 0) return `not offered for ${missing.join(", ")}`;
      return Number(result.facts[countFact]) === visited || `${countFact} is ${String(result.facts[countFact])}, the registry has ${visited}`;
    },
  };
}

/** The table's own cell for a seeded player: the name and, in brackets, the seed the organiser gave. */
export const seededLabel = (name: string, seed: number) => `${name} (${seed})`;

/** Reads a `seededLabel` cell back; a cell that is not one throws (a claim reports a throw as its failure). */
export function parseSeededLabel(cell: Cell): { name: string; seed: number } {
  const m = /^(.+) \((\d+)\)$/.exec(String(cell));
  if (m === null) throw new Error(`'${String(cell)}' is not 'Name (seed)'`);
  return { name: m[1]!, seed: Number(m[2]) };
}

/** A fixture player: the name the table prints and the seed the organiser gave. */
export interface Seeded {
  name: string;
  seed: number;
}

/** The seed of a printed name, read from the fixture. A name the fixture does not hold throws (a claim reports a throw as its failure). */
export function seedReader(fixture: readonly Seeded[]): (name: string) => number {
  const by = new Map(fixture.map((p) => [p.name, p.seed]));
  return (name) => {
    const seed = by.get(name);
    if (seed === undefined) throw new Error(`no seed for '${name}' in the fixture`);
    return seed;
  };
}

/**
 * Why a fixture's seeds could not tell a pairing that reads the seed from one that reads the sign-up list or the names
 * (the blind spot the engine mutant that ignored `rank` slipped through): `null` when every player's seed differs from
 * their place in the list AND from their place in the alphabet, and the seeds are 1..n once each.
 * The fixture is given in sign-up order.
 */
export function seedsIndistinguishable(fixture: readonly Seeded[]): string | null {
  const n = fixture.length;
  if (n === 0) return "the fixture is empty";
  const sorted = fixture.map((p) => p.seed).sort((a, b) => a - b);
  if (sorted.some((s, i) => s !== i + 1)) return `the seeds are not 1..${n} once each: ${sorted.join(", ")}`;
  const alphabet = fixture.map((p) => p.name).sort((a, b) => a.localeCompare(b));
  for (const [i, p] of fixture.entries()) {
    if (p.seed === i + 1) return `${p.name}'s seed ${p.seed} is their place in the sign-up list`;
    if (p.seed === alphabet.indexOf(p.name) + 1) return `${p.name}'s seed ${p.seed} is their place in the alphabet`;
  }
  return null;
}

/**
 * The cell an example prints for a board with a bye (an odd field's engine-paired bye, never a withdrawn player's seat). One
 * declaration for the three examples that print it: the repo-wide bye-render guard (R116-4) counts each quoted "Bye" as a render
 * site, and this one is exempt there with its reason.
 */
export const BYE_CELL = "Bye";

// ---- the float rule, as an oracle that never calls the engine ----

/** One paired round as a post prints it: each player's score going in, who plays whom, and who sits out. */
export interface PairedRound {
  round: number;
  score: Map<string, number>;
  pairs: [string, string][];
  bye: string | null;
  /** Boards nobody played (a player left, the other won without playing): the board's pair (`key`, the two names sorted, joined by
   *  `|`) to the winner. A board here is no meeting (X-SW-15) and floats its winner down whatever the scores (FIDE C.04.3 Art. 1.4.3). */
  walkovers?: ReadonlyMap<string, string>;
}

/** The pair key a `PairedRound.walkovers` map is keyed by (also the rematch key). Exported so a post builds it the one way. */
export const key = (a: string, b: string) => (a < b ? `${a}|${b}` : `${b}|${a}`);

/** Every perfect matching of `players` that repeats no pair in `met`, as a generator (a field of eight has 105 at most). */
function* matchings(players: string[], met: ReadonlySet<string>): Generator<[string, string][]> {
  if (players.length === 0) {
    yield [];
    return;
  }
  const [first, ...rest] = players as [string, ...string[]];
  for (const other of rest) {
    if (met.has(key(first, other))) continue;
    for (const tail of matchings(
      rest.filter((p) => p !== other),
      met,
    ))
      yield [[first, other], ...tail];
  }
}

/** Which way each player floated in one printed round, by FIDE C.04.3 Art. 1.4.2-1.4.4 (the rule the engine documents as X-SW-32): on a
 *  played board between different scores the higher side floats down and the lower up; a bye and a forfeit win float down; an
 *  equal-score board and a forfeit loss float nobody. */
export function floatsOfRound(r: PairedRound): Map<string, "down" | "up"> {
  const out = new Map<string, "down" | "up">();
  for (const [a, b] of r.pairs) {
    const winner = r.walkovers?.get(key(a, b));
    if (winner !== undefined) {
      out.set(winner, "down");
      continue;
    }
    const [x, y] = [r.score.get(a), r.score.get(b)];
    if (x === undefined || y === undefined || x === y) continue;
    out.set(x > y ? a : b, "down");
    out.set(x > y ? b : a, "up");
  }
  if (r.bye !== null) out.set(r.bye, "down");
  return out;
}

/** What the three Swiss posts' float claim says and cites, one declaration: the rule is the engine's X-SW-32 row, read over the printed boards. */
export const FLOAT_RULE_SAYS =
  "each round from round 2 floats as few players out of each score group as any rematch-free pairing can, taking the groups from the top, and among the same number floats the lowest scores, then avoids a player who floated down in the previous round (and one the mover is paired against who floated up), then the round before that";
export const FLOAT_RULE_SOURCE =
  "the engine's own rule row (rules/cross-sport.md X-SW-32; scheduling/swiss.js header) under FIDE C.04.3 (1 Feb 2026) Art. 1.4.2-1.4.4 (a bye and a win without playing are downfloats), [C7] and [C14]-[C17], with [C1] no rematch (a board nobody played is no meeting, X-SW-15); brute force over every rematch-free pairing, never the engine, the floats read off the printed boards";

/** What one score group did in a pairing, in the order FIDE C.04.3 weighs it (the engine's X-SW-32 row): how many of its players
 *  (carried-in ones too) were paired below it, those players' scores ([C7]), the resident ones among them who floated down the
 *  previous round ([C14]), the lower sides of the boards the carried-in ones took who floated up the previous round ([C15]), and the
 *  same two for the round before ([C16], [C17]). Smaller is better in every place. The score differences ([C18]-[C21]) are not
 *  compared: they only order pairings that tie on all of these, and no post says anything about them. */
type GroupFloats = number[];

/** Scores of each player, which group (0 = highest score) each is in, and the opponents of a candidate matching: the pieces every group's profile reads. */
function floatProfile(
  seated: readonly string[],
  score: ReadonlyMap<string, number>,
  pairs: readonly [string, string][],
  previous: ReadonlyMap<string, "down" | "up">,
  twoBefore: ReadonlyMap<string, "down" | "up">,
): GroupFloats[] {
  const scores = [...new Set(seated.map((p) => score.get(p)!))].sort((a, b) => b - a);
  const groupOf = (p: string) => scores.indexOf(score.get(p)!);
  const opponent = new Map<string, string>();
  for (const [a, b] of pairs) {
    opponent.set(a, b);
    opponent.set(b, a);
  }
  return scores.map((_, g) => {
    // The players the group floats out: its own and the ones it carried in from above, paired below it.
    const floaters = [...opponent].filter(([p, o]) => groupOf(p) <= g && g < groupOf(o)).map(([p]) => p);
    const residentFloaters = floaters.filter((p) => groupOf(p) === g);
    // The boards the carried-in players take in this group: the lower side of each is the carried player's opponent.
    const carriedBoards = pairs.filter(([a, b]) => Math.max(groupOf(a), groupOf(b)) === g && Math.min(groupOf(a), groupOf(b)) < g);
    const lowerSides = carriedBoards.map(([a, b]) => (score.get(a)! > score.get(b)! ? b : a)).filter((p) => score.get(p) !== undefined);
    const count = (ps: readonly string[], way: "down" | "up", round: ReadonlyMap<string, "down" | "up">) => ps.filter((p) => round.get(p) === way).length;
    return [
      floaters.length,
      // [C7]: the floaters' scores, highest first (a lexicographic compare of equal-length lists).
      ...floaters.map((p) => score.get(p)!).sort((a, b) => b - a),
      count(residentFloaters, "down", previous),
      count(lowerSides, "up", previous),
      count(residentFloaters, "down", twoBefore),
      count(lowerSides, "up", twoBefore),
    ];
  });
}

/** Where two profiles first differ, from the top group down and within a group in the order above: the sign (negative when `a` is the
 *  better), and whether that place is one of the previous-round / two-rounds-before criteria ([C14]-[C17]) rather than the count or the scores. */
function comparePlaces(a: GroupFloats[], b: GroupFloats[]): { order: number; inWindow: boolean } {
  for (let i = 0; i < a.length; i++) {
    const [x, y] = [a[i]!, b[i]!];
    // The first place is the count of floaters: lists of different length only ever compare there.
    if (x[0] !== y[0]) return { order: x[0]! - y[0]!, inWindow: false };
    for (let j = 1; j < x.length; j++) if (x[j] !== y[j]) return { order: x[j]! - y[j]!, inWindow: j >= x.length - WINDOW_PLACES };
  }
  return { order: 0, inWindow: false };
}
const compareProfiles = (a: GroupFloats[], b: GroupFloats[]): number => comparePlaces(a, b).order;
/** The last places of a group's profile are the four window criteria ([C14], [C15], [C16], [C17]). */
const WINDOW_PLACES = 4;

const showProfile = (p: GroupFloats[]): string => p.map((g) => `${g[0]} out (window: ${g.slice(g.length - 4).join(", ")})`).join("; ");

/**
 * The float rule, the way the engine words it (X-SW-32; FIDE C.04.3 (1 Feb 2026) Art. 1.4.2-1.4.4, [C6]/[C7], [C14]-[C17]): over every
 * rematch-free way to seat the round's players, the one this round has floats the fewest out of the highest score group, and among
 * the same number the lowest scores ([C7]), then the fewest of the group's own players who floated down the previous round, the
 * fewest of the players they meet who floated up the previous round, the same two for the round before, and only then does the next
 * group down get the same. It is NOT the fewest mixed boards over the whole round: a lower group can end up with more floats
 * because the group above is settled first. A float three or more rounds back counts for nothing, and a bye and a forfeit win count
 * as downfloats (Art. 1.4.3).
 *
 * `rounds` is every round in order; a round's boards join the rematch history for the next unless nobody played them, and its floats
 * (`floatsOfRound`) the window for the next two. Returns null when each round after the first pairs that way, else why not. `checked`
 * counts the rounds the oracle compared (zero is a failure for the caller); `weighed` counts those where the window criteria
 * were live: some earlier-round float was in play, so a pairing that ignored it could have been told apart.
 */
export function floatRuleProblem(rounds: readonly PairedRound[]): { problem: string | null; checked: number; weighed: number } {
  const met = new Set<string>();
  const floated = new Map<number, Map<string, "down" | "up">>();
  let checked = 0;
  let weighed = 0;
  const none = new Map<string, "down" | "up">();
  for (const r of [...rounds].sort((a, b) => a.round - b.round)) {
    if (r.round > 1) {
      const seated = [...r.score.keys()].filter((p) => p !== r.bye).sort();
      const seatedHere = new Set(r.pairs.flat());
      if (seated.length !== seatedHere.size || seated.some((p) => !seatedHere.has(p))) return { problem: `round ${r.round}: the boards seat ${[...seatedHere].sort().join(", ")}, the field minus the bye is ${seated.join(", ")}`, checked, weighed };
      const previous = floated.get(r.round - 1) ?? none;
      const twoBefore = floated.get(r.round - 2) ?? none;
      const mine = floatProfile(seated, r.score, r.pairs, previous, twoBefore);
      const profiles = [...matchings(seated, met)].map((m) => floatProfile(seated, r.score, m, previous, twoBefore));
      if (profiles.length === 0) return { problem: `round ${r.round}: no rematch-free pairing exists`, checked, weighed };
      const best = profiles.reduce((a, b) => (compareProfiles(b, a) < 0 ? b : a));
      if (compareProfiles(mine, best) !== 0) return { problem: `round ${r.round}: floats out of each score group, top down, are ${showProfile(mine)}; the best possible are ${showProfile(best)}`, checked, weighed };
      checked++;
      // Live window: some rematch-free pairing ties the best on the count and the scores of every group above its first difference and is told apart from it by a previous-round or two-rounds-before place.
      if (profiles.some((p) => comparePlaces(p, best).order !== 0 && comparePlaces(p, best).inWindow)) weighed++;
    }
    floated.set(r.round, floatsOfRound(r));
    for (const [a, b] of r.pairs) {
      if (r.walkovers?.has(key(a, b))) continue;
      if (met.has(key(a, b))) return { problem: `round ${r.round}: ${a} and ${b} have met before`, checked, weighed };
      met.add(key(a, b));
    }
  }
  return { problem: null, checked, weighed };
}

// ---- captions ----

const WORDS = ["no", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen"];
/** A small count in words ("six"); the claim side's own list, so a caption built from another one is checked against this. */
export const numberWord = (n: number): string => WORDS[n] ?? String(n);
export const capitalised = (s: string): string => `${s.slice(0, 1).toUpperCase()}${s.slice(1)}`;

/**
 * A caption's counts and names are the result's own facts: the caption says each phrase `phrases` returns (built from the
 * result's facts, with this file's own number words), so a caption typed beside a changed example fails here.
 */
export function captionClaim(says: string, phrases: (facts: ExampleResult["facts"]) => string[]): Claim {
  return {
    says,
    source: "the example's own facts (the counts and names the post prints), read back into its caption",
    check: guarded((r) => {
      const caption = r.table?.caption ?? "";
      const wanted = phrases(r.facts);
      if (wanted.length === 0) return "no phrase to look for";
      for (const w of wanted) if (!caption.includes(w)) return `the caption '${caption}' does not say '${w}'`;
      return true;
    }),
  };
}
