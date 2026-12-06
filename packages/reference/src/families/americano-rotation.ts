// Model 1 of the W7a reference family (design §6.6): americano rotation coverage. Written from the RULEBOOK alone
// (rulebook-W7-americano-mexicano-ladder.md §4 RB7-A1–A6, A10, A12; A5a = ruling 325, which amends A5; §2 E1–E4, E8,
// E14), never from engine or app code (R8). It judges a schedule it is handed; it is not a second draw.
//
// What it decides, in the rulebook's words:
//   - A1 legality: each round seats c* = min(c, ⌊n/4⌋) courts of 4 (two pairs each), the other n − 4c* players sit,
//     and nobody is seated twice or comes from outside the field.
//   - A10 / A5 the exact case: n ∈ {4, 5, 8, 9, 12, 13, 16, 17, 20, 21, 24} with c ≥ ⌊n/4⌋. A2 states the case for
//     every n ≡ 0, 1 (mod 4); A5 sends "any n outside RB7-A10's table" to the heuristic, so the table binds.
//   - A3 full length: n − 1 rounds (n ≡ 0 mod 4) or n (n ≡ 1); A2 at full length: whist — every pair partners exactly
//     once and opposes exactly twice.
//   - A6 every prefix of an exact schedule is repeat-free: the exact case's no-repeat bar IS its full length.
//   - A5a (325) off the exact case: zero repeat partners for every R ≤ min(⌊n(n−1)/(4c*)⌋, n − 1). The ruling writes c;
//     the rounds-per-pair arithmetic counts courts USED (2c* partnerships a round), and the two agree whenever
//     c ≤ ⌊n/4⌋ (the brief writes c*).
//   - A5 "fewest repeats" past the bar is NOT judged against an optimum (A5, A12). For n ≤ 9 the brute force
//     `minPartnerRepeats` derives the achieved minimum, so a caller can apply A5's bound "whenever that bound is
//     achievable".
//   - A repeat is counted as A5 counts it: partnerships − distinct pairs (a pair partnered k times is k − 1 repeats).

export type Pair = readonly [string, string];
export type RefRound = { matches: readonly { team1: Pair; team2: Pair }[]; byes: readonly string[] };

/** RB7-A10: the exact whist sizes. */
export const EXACT_WHIST_SIZES_RB7: readonly number[] = Object.freeze([4, 5, 8, 9, 12, 13, 16, 17, 20, 21, 24]);
/** RB7-A11 / E14: the supported field. */
export const MAX_PLAYERS_RB7 = 32;
/** The brute force's scope (the brief: n ≤ 9). */
export const BRUTE_FORCE_MAX_PLAYERS = 9;

export type RotationRefusal = "americano_needs_four" | "americano_field_cap" | "americano_needs_court" | "no_rounds" | "brute_force_scope";

export class RotationRefused extends Error {
  readonly reason: RotationRefusal;
  constructor(reason: RotationRefusal, detail: string) {
    super(`reference americano-rotation: ${reason} — ${detail}`);
    this.name = "RotationRefused";
    this.reason = reason;
  }
}

function refuseField(n: number, courts: number): void {
  if (!Number.isInteger(n) || n < 4) throw new RotationRefused("americano_needs_four", `${n} players (RB7-E1, E2)`);
  if (n > MAX_PLAYERS_RB7) throw new RotationRefused("americano_field_cap", `${n} players, at most ${MAX_PLAYERS_RB7} (RB7-E14)`);
  if (!Number.isInteger(courts) || courts < 1) throw new RotationRefused("americano_needs_court", `${courts} courts (RB7-E3)`);
}

/** RB7-A1 / E4: courts actually used in a round. */
export function courtsUsed(n: number, courts: number): number {
  return Math.min(courts, Math.floor(n / 4));
}

/** RB7-A10 with E4: an exact whist schedule applies. */
export function isExact(n: number, courts: number): boolean {
  return EXACT_WHIST_SIZES_RB7.includes(n) && courts >= Math.floor(n / 4);
}

/** RB7-A3: the full length of an exact schedule, or null where none is defined. */
export function fullLength(n: number): number | null {
  if (n % 4 === 0) return n - 1;
  if (n % 4 === 1) return n;
  return null;
}

/** A6 (exact: the full length) or A5a / ruling 325 (otherwise): every R up to this owes zero repeat partners. */
export function noRepeatBar(n: number, courts: number): number {
  refuseField(n, courts);
  if (isExact(n, courts)) return fullLength(n)!;
  const c = courtsUsed(n, courts);
  return Math.min(Math.floor((n * (n - 1)) / (4 * c)), n - 1);
}

const key = (a: string, b: string): string => (a < b ? `${a}\u0000${b}` : `${b}\u0000${a}`);

export interface RotationVerdict {
  legal: boolean;
  /** Distinct unordered partner pairs over the whole schedule. */
  partnerPairs: number;
  /** Partnerships − distinct pairs (A5's count). */
  repeats: number;
  noRepeatBar: number;
  /** The first min(R, bar) rounds repeat no partnership (A6 / A5a). */
  meetsBar: boolean;
  exact: boolean;
  /** A2 at full length: true / false; null when not exact or R is not the full length. */
  whist: boolean | null;
  problems: string[];
}

export function rotationVerdict(n: number, courts: number, rounds: readonly RefRound[]): RotationVerdict {
  refuseField(n, courts);
  if (rounds.length === 0) throw new RotationRefused("no_rounds", "R = 0 (RB7-E8): an empty schedule is no verdict");
  const cStar = courtsUsed(n, courts);
  const exact = isExact(n, courts);
  const bar = noRepeatBar(n, courts);
  const problems: string[] = [];

  // A1: the field is the first round's seats and byes; every round seats and sits exactly that field.
  const first = rounds[0]!;
  const field = new Set<string>([...first.matches.flatMap((m) => [...m.team1, ...m.team2]), ...first.byes]);
  if (field.size !== n) problems.push(`round 1: a field of ${field.size} players, ${n} owed`);

  const partners = new Map<string, number>();
  const opposed = new Map<string, number>();
  let prefixRepeats = 0;
  let partnerships = 0;
  rounds.forEach((r, i) => {
    const at = `round ${i + 1}`;
    if (r.matches.length !== cStar) problems.push(`${at}: ${r.matches.length} courts seated, ${cStar} owed`);
    const seen = new Map<string, number>();
    for (const x of [...r.matches.flatMap((m) => [...m.team1, ...m.team2]), ...r.byes]) seen.set(x, (seen.get(x) ?? 0) + 1);
    const twice = [...seen].filter(([, k]) => k > 1).map(([x]) => x);
    if (twice.length > 0) problems.push(`${at}: ${twice.join(", ")} placed twice`);
    const strangers = [...seen.keys()].filter((x) => !field.has(x));
    const missing = [...field].filter((x) => !seen.has(x));
    if (strangers.length > 0 || missing.length > 0) problems.push(`${at}: not the field (strangers ${strangers.join(", ") || "none"}; missing ${missing.join(", ") || "none"})`);
    if (r.byes.length !== n - 4 * cStar) problems.push(`${at}: ${r.byes.length} byes, ${n - 4 * cStar} owed`);
    for (const m of r.matches) {
      for (const [a, b] of [m.team1, m.team2]) {
        if (a === b) problems.push(`${at}: ${a} partners themself`);
        const k = key(a, b);
        const before = partners.get(k) ?? 0;
        partners.set(k, before + 1);
        partnerships++;
        if (before > 0 && i < bar) prefixRepeats++;
      }
      for (const a of m.team1) for (const b of m.team2) opposed.set(key(a, b), (opposed.get(key(a, b)) ?? 0) + 1);
    }
  });

  const partnerPairs = partners.size;
  const repeats = partnerships - partnerPairs;
  let whist: boolean | null = null;
  if (exact && rounds.length === fullLength(n)) {
    const ids = [...field];
    whist = partnerPairs === (n * (n - 1)) / 2 && repeats === 0 && ids.length === n;
    for (let i = 0; whist && i < ids.length; i++) {
      for (let j = i + 1; j < ids.length; j++) {
        if (partners.get(key(ids[i]!, ids[j]!)) !== 1 || opposed.get(key(ids[i]!, ids[j]!)) !== 2) {
          whist = false;
          break;
        }
      }
    }
  }
  return { legal: problems.length === 0, partnerPairs, repeats, noRepeatBar: bar, meetsBar: prefixRepeats === 0, exact, whist, problems };
}

export interface BruteForceInput {
  players: readonly string[];
  courts: number;
  /** Rounds to draw. */
  rounds: number;
  /** Partnerships before the first drawn round (A12: a redraw from history). */
  history?: readonly Pair[];
  /** Sit-outs so far per player (B1, B9, B10); absent = 0. */
  rotation?: ReadonlyMap<string, number>;
}

/** The achieved minimum of new repeat partners (a new partnership whose pair partnered before, in `history` or an
 *  earlier drawn round), over every schedule of `rounds` rounds that keeps B1 (max − min of the rotation over the
 *  field ≤ 1 after every round, once it is). Partnerships only: which pair meets which on a court does not change a
 *  partner repeat. Exhaustive search, iterative deepening on the repeat budget; n ≤ 9. */
export function minPartnerRepeats(input: BruteForceInput): number {
  const { players, courts, rounds } = input;
  refuseField(players.length, courts);
  if (players.length > BRUTE_FORCE_MAX_PLAYERS) throw new RotationRefused("brute_force_scope", `${players.length} players, the brute force answers n ≤ ${BRUTE_FORCE_MAX_PLAYERS}`);
  if (new Set(players).size !== players.length) throw new RotationRefused("americano_needs_four", "a duplicate player");
  const n = players.length;
  const cStar = courtsUsed(n, courts);
  const sit = n - 4 * cStar;
  // History pairs with someone outside the field (a leaver) can never be re-formed: they are not counted, so the
  // "pairs never met" lower bound below counts pairs of this field only.
  const inField = new Set(players);
  const seen0 = new Map<string, number>();
  for (const [a, b] of input.history ?? []) if (inField.has(a) && inField.has(b)) seen0.set(key(a, b), (seen0.get(key(a, b)) ?? 0) + 1);
  const rot0 = players.map((p) => input.rotation?.get(p) ?? 0);
  const allPairs = (n * (n - 1)) / 2;

  const subsets = (k: number): number[][] => {
    const out: number[][] = [];
    const rec = (start: number, acc: number[]): void => {
      if (acc.length === k) {
        out.push(acc);
        return;
      }
      for (let i = start; i < n; i++) rec(i + 1, [...acc, i]);
    };
    rec(0, []);
    return out;
  };
  const sitterSets = subsets(sit);
  const gapOk = (rot: readonly number[]): boolean => Math.max(...rot) - Math.min(...rot) <= 1;

  const matchings = (idx: readonly number[]): [number, number][][] => {
    if (idx.length === 0) return [[]];
    const [a, ...rest] = idx;
    const out: [number, number][][] = [];
    rest.forEach((b, j) => {
      for (const m of matchings(rest.filter((_, t) => t !== j))) out.push([[a!, b], ...m]);
    });
    return out;
  };
  const matchCache = new Map<string, [number, number][][]>();

  const dfs = (r: number, rot: number[], seen: Map<string, number>, used: number, budget: number): boolean => {
    if (r === rounds) return true;
    // lower bound: partnerships still to place beyond the pairs never met
    const left = (rounds - r) * 2 * cStar;
    const unseen = allPairs - [...seen.values()].filter((v) => v > 0).length;
    if (used + Math.max(0, left - unseen) > budget) return false;
    for (const sitters of sitterSets) {
      const next = rot.slice();
      for (const s of sitters) next[s]! += 1;
      if (gapOk(rot) && !gapOk(next)) continue;
      const playing = players.map((_, i) => i).filter((i) => !sitters.includes(i));
      const ck = playing.join(",");
      let ms = matchCache.get(ck);
      if (ms === undefined) {
        ms = matchings(playing);
        matchCache.set(ck, ms);
      }
      for (const m of ms) {
        let cost = 0;
        for (const [a, b] of m) if ((seen.get(key(players[a]!, players[b]!)) ?? 0) > 0) cost++;
        if (used + cost > budget) continue;
        const s2 = new Map(seen);
        for (const [a, b] of m) s2.set(key(players[a]!, players[b]!), (s2.get(key(players[a]!, players[b]!)) ?? 0) + 1);
        if (dfs(r + 1, next, s2, used + cost, budget)) return true;
      }
    }
    return false;
  };
  const most = rounds * 2 * cStar;
  for (let budget = 0; budget <= most; budget++) if (dfs(0, rot0, seen0, 0, budget)) return budget;
  throw new RotationRefused("no_rounds", "no B1-keeping schedule exists for this field and rotation");
}
