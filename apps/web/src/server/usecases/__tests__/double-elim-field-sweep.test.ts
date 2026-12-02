// W6 app PR B, Task 13 (T6-c; design 6.6; RB6-X6, X7, B4, R9, C1): THE FIELD SWEEP. Every double-elimination size from 2 to 32 entrants (31 sizes,
// none cut), with the grand-final reset on and off, three result scripts (the favourite wins, the underdog wins, seeded random), two fields (every
// entrant seeded; the top four seeded and the rest DRAWN - RB6-D2, RB6-P4: the stage's own stored seed shuffles them, as a knockout's does), across
// all of the engine's sports. Each run goes through the real
// usecases (create, Generate, BUILD, Start, score every line through the sport's own events, Complete) and is judged by `packages/reference` alone:
// who plays whom in the winners' and the losers' bracket, the rematches, which lines hold no slot, the grand final and the reset, and the full order
// of places. The drawn field is judged against the reference's own draw over the seed the product STORED on the Generate's ledger row
// (`readStageDrawSeed`), so the plan cannot name a drawn field's slots before the run: the counters below are taken from the runs, not from the
// cells. The helper (`helpers/double-elim-sweep.ts`) holds the three scripts, the two fields and the play-to-end; this file is the plan and the proof.
//
// WHY A MEASURED PLAN, NOT THE FULL PRODUCT. The full product (31 sizes x 2 x 3 x 2 x 3 scripts and fields and sports) is ~1100 brackets and ~65k lines.
// The run count per size is DERIVED from a measured cost (AGENTS.md class 20): `PER_LINE_MS` below, measured over 20 real brackets, so moving the
// measurement moves the plan and the file's timeout with it. A pairwise cover (every pair of axis values seen) is asserted instead of a full product.
// To re-measure after a CI red: `SWEEP_MEASURE=1` runs the 20-bracket measurement alone (the sweep is skipped) and prints the new constant.
//
// single-sport notes: none - every run names its sport; the rotation visits the whole registry (`forEachSport`, so a new sport joins without an edit).
//
// TO RUN (scoped; about eight minutes - never the full suite):
//   cd <worktree>/apps/web && eval "$(~/.claude/skills/seazn-local-env/scripts/seazn-env.sh env --label <label>)" && \
//   npx vitest run --reporter=json --outputFile=<tmp>.json src/server/usecases/__tests__/double-elim-field-sweep.test.ts
import { loadavg } from "node:os";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { forEachSport } from "@seazn/engine/testkit";
import { isByeLine, isStoredVoidLine } from "@/lib/bye-line";
import { RESET_EXT_KEY, GRAND_FINAL_EXT_KEY } from "@/lib/reset-row";
import {
  doubleElimFeeds,
  earliestRematchRound,
  favouriteWinsRematches,
  simulateDoubleElim,
  type FeedLine,
} from "../../../../../../packages/reference/src/index.ts";
import {
  DRAWS,
  SCRIPTS,
  SEEDED_TOP,
  WIN_SCRIPTS,
  cellKey,
  deadLineKeys,
  declaredLines,
  decideOf,
  drawOf,
  drawnRound1,
  drawsUnseeded,
  expectationOf,
  lbKey,
  playToEnd,
  registrySports,
  signUpRound1,
  type Cell,
  type Decide,
  type Expectation,
  type Played,
  type Row,
  type Script,
} from "./helpers/double-elim-sweep";

const HAS_DB = !!process.env.DATABASE_URL;
/** `SWEEP_MEASURE=1` runs the 20-bracket measurement alone (to re-derive `PER_LINE_MS` after a CI red) and skips the sweep. */
const MEASURE = HAS_DB && process.env.SWEEP_MEASURE === "1";
const measureIt = MEASURE ? it : it.skip;

// ─── the measurement, and the plan derived from it ───────────────────────────────────────────────────────────────────────

/** MEASURED 2026-12-01, builder's machine (Apple silicon laptop, one local Postgres 17), load average 8-9: 20 brackets through the real usecases
 *  (n = 4, 8, 16, 24, 32 x reset on/off x favourite/underdog, cricket and boardgame alternating) took 35047 ms for 706 engine-declared lines (632
 *  decided): 49.6 ms a declared line, rounded UP to 50. An earlier pass of the same 20 brackets at load average ~35 read 88819 ms = 125.8 ms a line, so
 *  this is a measurement of a machine at a load, not a law: both passes are written beside the derived table in
 *  `.superpowers/sdd/2026-11-23-w6-double-elim-app-b/sweep-budget.md`. CI runs this count and never re-measures; a CI run slower than `FILE_TIMEOUT_MS`
 *  (three times the derived cost) is a red to read (this constant is stale), never a count to cut. */
const PER_LINE_MS = 50;
/** The file's wall-clock cap on the builder's machine. */
const CAP_MS = 8 * 60_000;
const MIN_PER_SIZE = 2;
/** The full script x draw x reset product for one sport. */
const MAX_PER_SIZE = SCRIPTS.length * DRAWS.length * 2;
const SIZES: readonly number[] = Array.from({ length: 31 }, (_, i) => i + 2);
/** A timeout never below this, however small the derived cost. */
const FLOOR_MS = 120_000;

/** `lines(n)`: what the ENGINE declares for the bracket (its own `generateDoubleElim`, reset on), dead and bye lines included. */
const linesOf = (n: number): number => declaredLines(n, true);
const costOf = (n: number, runs: number): number => runs * linesOf(n) * PER_LINE_MS;
/** RUNS_PER_SIZE(n) = clamp(floor(CAP x share(n) / (lines(n) x PER_LINE_MS)), MIN, MAX), share(n) = 1 / 31 for every size. */
const runsPerSize = (n: number): number =>
  Math.min(MAX_PER_SIZE, Math.max(MIN_PER_SIZE, Math.floor(CAP_MS / SIZES.length / (linesOf(n) * PER_LINE_MS))));
const TOTAL_COST_MS = SIZES.reduce((s, n) => s + costOf(n, runsPerSize(n)), 0);
/** The whole file's budget: three times the measured cost (a slower runner), never below the floor. */
const FILE_TIMEOUT_MS = Math.max(FLOOR_MS, TOTAL_COST_MS * 3);
const sizeTimeout = (n: number): number => Math.max(FLOOR_MS, costOf(n, runsPerSize(n)) * 3);
/** The named differential plays two brackets of n = 8. */
const NAMED_RUNS = 2;
const NAMED_TIMEOUT_MS = Math.max(FLOOR_MS, costOf(8, NAMED_RUNS) * 3);

// ─── the rotation: a fixed, printed plan over (script x draw x reset x sport) ────────────────────────────────────────────

const SPORTS: string[] = [];
forEachSport(({ key }) => {
  SPORTS.push(key);
});

/** The twelve (script, draw, reset) combinations, reset alternating fastest, so any two consecutive entries hold both reset values. */
const COMBOS = SCRIPTS.flatMap((script) => DRAWS.flatMap((draw) => [false, true].map((reset) => ({ script, draw, reset }))));
/** The strides of the rotation (found once by `node` over the derived run counts so that every pair is covered; the pairwise-cover test re-proves it). */
const STRIDE_COMBO = 5;
const STRIDE_SPORT = 3;
/** The size's anchor sport: cricket on an odd size, boardgame on an even one, so EVERY block of four consecutive sizes holds both (the two sports whose
 *  results differ most from the rest: an innings and a one-shot verdict). */
const anchorOf = (n: number): string => (n % 2 === 1 ? "cricket" : "boardgame");

/** The cells of size `n`: `runsPerSize(n)` of them. Run 0 is the anchor sport; the others rotate through the registry by size. Resets alternate within the
 *  size (an even start index), so both values run at every size. The seed of a run is printed in its key. */
function cellsOf(n: number): Cell[] {
  const start = (((n - 2) * STRIDE_COMBO) % COMBOS.length) - ((((n - 2) * STRIDE_COMBO) % COMBOS.length) % 2);
  const base = ((n - 2) * STRIDE_SPORT) % SPORTS.length;
  return Array.from({ length: runsPerSize(n) }, (_, j) => {
    const combo = COMBOS[(start + j) % COMBOS.length]!;
    return { n, ...combo, sport: j === 0 ? anchorOf(n) : SPORTS[(base + j) % SPORTS.length]!, seed: 10_000 + n * 100 + j };
  });
}
const PLAN: readonly Cell[] = SIZES.flatMap(cellsOf);

/** The axis pairs a cell covers. A pair that names the top-four field counts only where it differs from the fully seeded one (more than four
 *  entrants: at four or fewer nobody is left to place, so both fields are the same). */
const axisPairs = (c: Cell): string[] => {
  const draw = c.n > SEEDED_TOP || c.draw === "seeded";
  const pairs = [`script=${c.script}|reset=${c.reset}`, `script=${c.script}|sport=${c.sport}`, `reset=${c.reset}|sport=${c.sport}`];
  if (draw) pairs.push(`script=${c.script}|draw=${c.draw}`, `draw=${c.draw}|reset=${c.reset}`, `draw=${c.draw}|sport=${c.sport}`);
  return pairs;
};
/** The pairs that exist: every value of one axis with every value of another, six axis pairs. */
const pairsThatExist = (): Set<string> => {
  const axes: Record<string, readonly (string | boolean)[]> = { script: SCRIPTS, draw: DRAWS, reset: [false, true], sport: SPORTS };
  const out = new Set<string>();
  const names = ["script", "draw", "reset", "sport"] as const;
  for (const [i, a] of names.entries())
    for (const b of names.slice(i + 1)) for (const x of axes[a]!) for (const y of axes[b]!) out.add(`${a}=${String(x)}|${b}=${String(y)}`);
  // every pair is written in axis order script < draw < reset < sport, as `axisPairs` writes it
  return out;
};

// ─── what the sweep has seen (the last `it` asserts these) ───────────────────────────────────────────────────────────────

const ledger = {
  runs: 0,
  sizes: new Set<number>(),
  sports: new Set<string>(),
  pairs: new Set<string>(),
  /** LB matches whose stored seats were compared with the reference. */
  lbChecked: 0,
  /** Stored seat-pairs compared with the reference: WB matches, LB matches and the grand final. */
  pairsChecked: 0,
  entrantsRanked: 0,
  wbRound1Games: 0,
  deadLinesChecked: 0,
  byeLinesChecked: 0,
  x6Runs: 0,
  x7Runs: 0,
  rematches: 0,
  resetOwedPlayed: 0,
  resetVoid: 0,
  /** Void resets whose time, court and venue were read back null after holding a slot at BUILD. */
  resetSlotsReleased: 0,
  resetOff: 0,
  /** Runs at n > 2 whose losers' bracket held no match (must stay empty). */
  lbEmptyRuns: [] as string[],
  /** The reference's expectation for every run AS RUN (a drawn field's slots depend on the seed the product stored), in run order. */
  expectations: [] as Expectation[],
  /** Runs that drew unseeded entrants and read their stored seed back; the sports they covered; and those whose reference draw differs from sign-up order. */
  drawnRuns: 0,
  drawnSports: new Set<string>(),
  drawMoved: 0,
  /** The drawn runs with four or more unseeded entrants (n >= 8), where a draw that equals sign-up order is a 1-in-24 chance at most, and how many differ. */
  drawnBig: 0,
  drawMovedBig: 0,
  /** Runs nobody was unseeded in: they recorded no seed (checked in both directions). */
  undrawnRuns: 0,
  /** The named differential's own runs: outside the plan, counted beside it. */
  named: [] as Cell[],
  startedAt: 0,
};

const sortedEntries = <K extends string | number>(m: ReadonlyMap<K, unknown>): [K, unknown][] => [...m].sort((a, b) => (a[0] < b[0] ? -1 : 1));
const pairKey = (a: number, b: number): string => (a < b ? `${a}v${b}` : `${b}v${a}`);
const lbRoundsOf = (frame: number): number => 2 * (Math.log2(frame) - 1);
/** The round and game of a stored losers'-bracket key, `lb-r{round-1}-i{game-1}` (rulebook `LB round.game`). */
const parseLb = (extKey: string): { round: number; game: number } => {
  const m = /^lb-r(\d+)-i(\d+)$/.exec(extKey);
  if (m === null) throw new Error(`not a losers'-bracket key: ${extKey}`);
  return { round: Number(m[1]) + 1, game: Number(m[2]) + 1 };
};

/** Rematches read from what the PRODUCT played: an LB match whose pair met before - in the winners' bracket, or in an earlier LB round (same-round
 *  matches share no entrant). The reference's own simulation says the same of the field and results it is given; the two are compared. */
function observedRematches(p: Played): { key: string; round: number }[] {
  const met = new Set(p.playedRows.filter((r) => r.extKey.startsWith("wb-")).map((r) => pairKey(r.home, r.away)));
  const lb = p.playedRows
    .filter((r) => r.extKey.startsWith("lb-"))
    .map((r) => ({ ...r, ...parseLb(r.extKey) }))
    .sort((x, y) => x.round - y.round || x.game - y.game);
  const out: { key: string; round: number }[] = [];
  for (const m of lb) {
    const k = pairKey(m.home, m.away);
    if (met.has(k)) out.push({ key: m.extKey, round: m.round });
    met.add(k);
  }
  return out;
}

const unplayed = (r: Row): boolean => (r.status === "scheduled" || r.status === "abandoned") && r.outcome === null;
const placed = (r: Row): boolean => r.court_id !== null && r.scheduled_at !== null;

/** One run: play it, then compare everything the product holds with the reference. Throws (naming the run) on the first difference. */
async function runCell(cell: Cell, by: Decide = decideOf(cell), named = false): Promise<{ played: Played; exp: Expectation }> {
  let p: Played;
  try {
    p = await playToEnd(cell, by);
  } catch (err) {
    // a product error inside the run names the run that reproduces it
    throw new Error(`${cellKey(cell)}: the run threw before it could be judged: ${err instanceof Error ? err.message : String(err)}`, { cause: err });
  }
  // the draw's seed is the stage's own, stored by Generate: it is part of the run's name, so a red names the draw that reproduces it
  const key = p.drawSeed === null ? cellKey(cell) : `${cellKey(cell)} drawSeed=${p.drawSeed}`;
  const field = p.field;
  const exp = expectationOf(cell, field, by);
  const strength = (id: string | null): number | null => (id === null ? null : (p.strengthOf.get(id) ?? null));
  const rowOf = new Map(p.rows.map((r) => [r.ext_key, r] as const));
  expect(p.completed, `${key}: Complete answered completed`).toBe(true);

  // the field: the stored winners'-bracket round 1 is the reference's fold of the field (RB4-D1 to D4), game by game
  let games = 0;
  for (let g = 0; g < field.frame / 2; g++) {
    const row = rowOf.get(`wb-r0-i${g}`);
    expect(row, `${key}: wb-r0-i${g} is stored`).toBeDefined();
    const got = [strength(row!.home_entrant_id), strength(row!.away_entrant_id)].filter((x): x is number => x !== null).sort((a, b) => a - b);
    const want = [field.slots[2 * g], field.slots[2 * g + 1]].filter((x): x is number => x !== null).sort((a, b) => a - b);
    expect(got, `${key}: round 1 game ${g + 1} holds the reference's pair`).toEqual(want);
    games++;
  }
  expect(games, `${key}: every round-1 game was compared`).toBe(field.frame / 2);
  ledger.wbRound1Games += games;
  // RB6-D2: a field with unseeded entrants was DRAWN (a seed is stored, the helper has checked it); the draw is not sign-up order for a run that
  // lets the sweep tell them apart. A field with nobody unseeded was not drawn and stored no seed.
  if (drawsUnseeded(cell)) {
    expect(p.drawSeed, `${key}: a drawn field stored its seed`).not.toBeNull();
    ledger.drawnRuns++;
    ledger.drawnSports.add(cell.sport);
    const moved = [...drawnRound1(field)].some(([k, v]) => signUpRound1(field).get(k) !== v);
    if (moved) ledger.drawMoved++;
    if (cell.n - SEEDED_TOP >= 4) {
      ledger.drawnBig++;
      if (moved) ledger.drawMovedBig++;
    }
  } else {
    expect(p.drawSeed, `${key}: nobody was unseeded, so nothing was drawn and no seed was stored`).toBeNull();
    ledger.undrawnRuns++;
  }

  // who played whom, line by line, in both brackets and the grand final (the reference resolves `doubleElimFeeds` over the results)
  const playedPairs = (prefix: string): Map<string, string> =>
    new Map(p.playedRows.filter((r) => r.extKey.startsWith(prefix)).map((r) => [r.extKey, pairKey(r.home, r.away)] as const));
  const wantWb = new Map([...exp.wbMatches].map(([k, [a, b]]) => [k, pairKey(a, b)] as const));
  expect(sortedEntries(playedPairs("wb-")), `${key}: who played whom in the winners' bracket`).toEqual(sortedEntries(wantWb));
  const wantLb = new Map(exp.lbMatches.map((m) => [lbKey(m.round, m.game), pairKey(m.pair[0], m.pair[1])] as const));
  expect(sortedEntries(playedPairs("lb-")), `${key}: who played whom in the losers' bracket (doubleElimFeeds over the results)`).toEqual(sortedEntries(wantLb));
  const gf = p.playedRows.find((r) => r.extKey === GRAND_FINAL_EXT_KEY);
  expect(gf, `${key}: the grand final was played`).toBeDefined();
  expect(pairKey(gf!.home, gf!.away), `${key}: the grand final is the two lane champions`).toBe(pairKey(exp.wbChampion, exp.lbChampion));
  expect(gf!.winner, `${key}: the grand final's winner`).toBe(exp.gf1Winner);
  if (cell.n === 2) expect(exp.lbMatches.length, `${key}: n=2 has no losers' bracket (named: nothing to check)`).toBe(0);
  else if (exp.lbMatches.length === 0) ledger.lbEmptyRuns.push(key);
  ledger.lbChecked += exp.lbMatches.length;
  ledger.pairsChecked += games + wantWb.size + wantLb.size + 1;

  // rematches (RB6-X6, X7): what the product played against what the reference computes for this draw and these results
  const seen = observedRematches(p);
  const wantRem = exp.lbMatches.filter((m) => m.rematch).map((m) => lbKey(m.round, m.game));
  expect(seen.map((r) => r.key).sort(), `${key}: the losers'-bracket rematches are the reference's for this draw and these results`).toEqual(wantRem.sort());
  ledger.rematches += seen.length;
  if (field.frame >= 4) {
    const earliest = earliestRematchRound(field.frame);
    for (const r of seen) expect(r.round, `${key}: ${r.key} is a rematch before round ${earliest} (RB6-X6)`).toBeGreaterThanOrEqual(earliest);
    ledger.x6Runs++;
  }
  if (cell.draw === "seeded" && cell.script === "favourite" && cell.n >= 3) {
    // RB6-X7: a fully seeded field and the favourite always winning gives exactly one rematch, the losers' final
    const reference = favouriteWinsRematches(field.frame, field.slots);
    expect(reference.length, `${key}: the reference counts one favourite-wins rematch for this draw`).toBe(1);
    expect(seen.map((r) => r.key), `${key}: exactly one rematch, the losers' final (RB6-X7)`).toEqual([lbKey(lbRoundsOf(field.frame), 1)]);
    ledger.x7Runs++;
  }

  // dead and bye lines hold no slot (RB4 scheduling: a line nobody plays takes no court and no time), read after BUILD and before Start
  const open = p.built.filter(unplayed);
  const dead = deadLineKeys(cell.n);
  expect(open.filter((r) => !placed(r)).map((r) => r.ext_key).sort(), `${key}: the unplaced unplayed lines are exactly the reference's dead lines`).toEqual([...dead].sort());
  const byes = p.built.filter((r) => isByeLine(r));
  expect(byes.filter((r) => r.ext_key?.startsWith("wb-r0-")).length, `${key}: the frame's byes are the frame less the field (RB6-B1)`).toBe(field.frame - cell.n);
  for (const r of byes) expect(r.court_id !== null || r.scheduled_at !== null, `${key}: bye line ${r.ext_key} holds a court or a time`).toBe(false);
  const rest = open.filter((r) => !dead.has(r.ext_key ?? ""));
  expect(rest.length, `${key}: some other unplayed line exists`).toBeGreaterThan(0);
  for (const r of rest) expect(placed(r), `${key}: ${r.ext_key} holds a time and a court`).toBe(true);
  for (const k of dead) {
    const r = rowOf.get(k);
    expect(r, `${key}: dead line ${k} is stored`).toBeDefined();
    expect(r!.court_id === null && r!.scheduled_at === null, `${key}: dead line ${k} holds no court and no time at the end`).toBe(true);
  }
  ledger.deadLinesChecked += dead.size;
  ledger.byeLinesChecked += byes.length;

  // the reset: owed exactly when the setting is on and the losers' lane's finalist won the grand final (RB6-G11); a void row otherwise
  const reset = rowOf.get(RESET_EXT_KEY);
  if (!cell.reset) {
    expect(reset, `${key}: a single-match final stores no reset row`).toBeUndefined();
    ledger.resetOff++;
  } else if (exp.resetOwed) {
    // owed: the two lane champions meet again, and the title is the reset's winner (RB6-G11)
    const played = p.playedRows.find((r) => r.extKey === RESET_EXT_KEY);
    expect(played, `${key}: the owed reset was played`).toBeDefined();
    expect(pairKey(played!.home, played!.away), `${key}: the owed reset is the two lane champions`).toBe(pairKey(exp.wbChampion, exp.lbChampion));
    expect(played!.winner, `${key}: the owed reset's winner is the champion`).toBe(exp.champion);
    ledger.resetOwedPlayed++;
  } else {
    expect(reset, `${key}: the unowed reset row is stored`).toBeDefined();
    expect(isStoredVoidLine(reset!), `${key}: the unowed reset row is void (abandoned, no result, no seats)`).toBe(true);
    expect(p.playedRows.some((r) => r.extKey === RESET_EXT_KEY), `${key}: an unowed reset was not played`).toBe(false);
    // its slot is released: it held one after BUILD (so the release is observed, not assumed) and holds none now
    const builtReset = p.built.find((r) => r.ext_key === RESET_EXT_KEY);
    expect(builtReset !== undefined && placed(builtReset), `${key}: the reset row held a court and a time after BUILD`).toBe(true);
    expect(reset!.scheduled_at, `${key}: the void reset holds no time`).toBeNull();
    expect(reset!.court_id, `${key}: the void reset holds no court`).toBeNull();
    expect(reset!.venue_id, `${key}: the void reset holds no venue`).toBeNull();
    ledger.resetVoid++;
    ledger.resetSlotsReleased++;
  }
  expect(p.playedLines, `${key}: lines played = WB matches + LB matches + the grand final + the owed reset`).toBe(exp.wbMatches.size + exp.lbMatches.length + 1 + (exp.resetOwed ? 1 : 0));

  // places: the full order, and exactly one champion
  const got = new Map([...p.places].map(([id, rank]) => [strength(id)!, rank] as const));
  expect(got.size, `${key}: every entrant is ranked`).toBe(cell.n);
  expect(sortedEntries(got), `${key}: the full order of places is placesRB6's`).toEqual(sortedEntries(exp.places));
  const champions = [...got].filter(([, rank]) => rank === 1).map(([s]) => s);
  expect(champions, `${key}: exactly one champion, the reference's`).toEqual([exp.champion]);
  ledger.entrantsRanked += got.size;

  ledger.runs++;
  ledger.expectations.push(exp);
  if (named) ledger.named.push(cell);
  ledger.sizes.add(cell.n);
  ledger.sports.add(cell.sport);
  for (const pr of axisPairs(cell)) ledger.pairs.add(pr);
  return { played: p, exp };
}

// ─── the plan, proved without a database ─────────────────────────────────────────────────────────────────────────────────

describe("W6 field sweep: the measured plan (pure)", () => {
  it("T6-c the budget is derived from the measured constant: every size runs between the floor and the full product, and the minimum fits the cap", () => {
    const table = SIZES.map((n) => `n=${n}:${runsPerSize(n)}`).join(" ");
    console.info(`PER_LINE_MS=${PER_LINE_MS} CAP_MS=${CAP_MS}\nRUNS_PER_SIZE ${table}\ntotal runs ${PLAN.length}, derived cost ${Math.round(TOTAL_COST_MS / 1000)} s, file timeout ${Math.round(FILE_TIMEOUT_MS / 1000)} s`);
    // the rotation, one line a size: script/field/reset/sport#seed (the seed of the random script; a drawn field's draw seed is the stage's own, printed with the run)
    console.info(
      "ROTATION script/field/reset/sport#seed\n" +
        SIZES.map((n) => `n=${String(n).padStart(2, "0")} (${runsPerSize(n)}) ` + cellsOf(n).map((c) => `${c.script.slice(0, 3)}/${c.draw}/${c.reset ? "on" : "off"}/${c.sport}#${c.seed}`).join(" ")).join("\n"),
    );
    expect(SIZES.length, "every size from 2 to 32").toBe(31);
    expect(SIZES[0]).toBe(2);
    expect(SIZES.at(-1)).toBe(32);
    for (const n of SIZES) {
      expect(runsPerSize(n), `n=${n}`).toBeGreaterThanOrEqual(MIN_PER_SIZE);
      expect(runsPerSize(n), `n=${n}`).toBeLessThanOrEqual(MAX_PER_SIZE);
      expect(cellsOf(n).length, `n=${n}: the plan runs what the derivation says`).toBe(runsPerSize(n));
    }
    // the step-one rule: below two runs a size the cap cannot hold every size, which is the owner's call (hand back), never a silent cut
    expect(PLAN.length, "the derived total holds MIN_PER_SIZE for every size").toBeGreaterThanOrEqual(MIN_PER_SIZE * SIZES.length);
    expect(SIZES.reduce((s, n) => s + costOf(n, MIN_PER_SIZE), 0), "the minimum alone fits the cap").toBeLessThanOrEqual(CAP_MS);
    expect(TOTAL_COST_MS, "the derived cost fits the cap").toBeLessThanOrEqual(CAP_MS);
    expect(PLAN.length).toBeGreaterThan(0);
  });

  it("T6-c the rotation never drops: both reset values at every size, cricket and boardgame in every block of four sizes, every sport in the registry", () => {
    let checked = 0;
    for (const n of SIZES) {
      const resets = new Set(cellsOf(n).map((c) => c.reset));
      expect(resets, `n=${n}: both reset values run`).toEqual(new Set([true, false]));
      checked++;
    }
    for (let i = 0; i + 4 <= SIZES.length; i++) {
      const block = SIZES.slice(i, i + 4);
      const sports = new Set(block.flatMap((n) => cellsOf(n).map((c) => c.sport)));
      expect(sports.has("cricket") && sports.has("boardgame"), `sizes ${block.join(",")}: cricket and boardgame both run`).toBe(true);
      checked++;
    }
    expect(new Set(PLAN.map((c) => c.sport)), "every sport of the registry runs").toEqual(new Set(SPORTS));
    expect(SPORTS.length, "the registry is not empty").toBeGreaterThan(0);
    expect(new Set(registrySports()), "the helper and `forEachSport` read one registry").toEqual(new Set(SPORTS));
    for (const s of SPORTS) expect(WIN_SCRIPTS[s], `${s} has a win script in the helper`).toBeDefined();
    expect(checked).toBe(SIZES.length + SIZES.length - 3);
  });

  it("T6-c the rotation covers every pair of axis values: script x draw, script x reset, draw x reset, and each with the sport", () => {
    const want = pairsThatExist();
    const seen = new Set(PLAN.flatMap(axisPairs));
    const missing = [...want].filter((p) => !seen.has(p));
    console.info(`pairs that exist ${want.size}, covered ${seen.size - [...seen].filter((p) => !want.has(p)).length}`);
    expect(want.size, "anti-vacuity: pairs exist").toBeGreaterThan(0);
    expect(missing, "pairs no run covers").toEqual([]);
    expect([...seen].filter((p) => !want.has(p)), "no run claims a pair that does not exist").toEqual([]);
    // the expected size from the axes: 3x2 + 3x2 + 2x2 + 3x11 + 2x11 + 2x11
    expect(want.size).toBe(SCRIPTS.length * DRAWS.length + SCRIPTS.length * 2 + DRAWS.length * 2 + (SCRIPTS.length + DRAWS.length + 2) * SPORTS.length);
  });

  it("T6-c the plan reaches both ends of the reset: some run owes a reset and some run's reset is void (the reference's own reading of the plan)", () => {
    // a drawn field's slots wait on the seed the product stores, so the plan itself can only be read over the fields that name theirs (every seeded one);
    // the runs' own counters (`resetOwedPlayed`, `resetVoid`) cover the drawn ones
    const named = PLAN.filter((c) => c.reset && !drawsUnseeded(c));
    expect(named.length, "anti-vacuity: seeded runs with the reset on exist").toBeGreaterThan(0);
    const owed = named.filter((c) => expectationOf(c, drawOf(c)).resetOwed);
    const voided = named.filter((c) => !expectationOf(c, drawOf(c)).resetOwed);
    console.info(`planned seeded runs owing a reset ${owed.length}, with a void reset ${voided.length}`);
    expect(owed.length, "a planned run owes a reset").toBeGreaterThan(0);
    expect(voided.length, "a planned run leaves the reset void").toBeGreaterThan(0);
    // only the random script can make the lane champion beat the winners' champion in a pair where the favourite always wins
    expect(owed.every((c) => c.script === "random"), "favourite and underdog never owe a reset").toBe(true);
  });

  it("T6-c the three scripts: favourite and underdog are opposite, random is a pure function of the pair that both a seed and a tag change", () => {
    const sample = (script: Script, seed: number): number[] => [[1, 2], [3, 7], [5, 9], [2, 30]].map(([a, b]) => decideOf({ script, seed })(a!, b!, "m"));
    expect(sample("favourite", 1)).toEqual([1, 3, 5, 2]);
    expect(sample("underdog", 1)).toEqual([2, 7, 9, 30]);
    expect(sample("random", 5)).toEqual(sample("random", 5));
    const pairs = Array.from({ length: 200 }, (_, i) => [i + 1, i + 301] as const);
    const verdicts = (seed: number, tag: "m" | "gf" | "reset"): boolean[] => pairs.map(([a, b]) => decideOf({ script: "random", seed })(a, b, tag) === a);
    const favouriteWins = verdicts(5, "m").filter(Boolean).length;
    expect(favouriteWins, "random is neither always the favourite nor never").toBeGreaterThan(40);
    expect(favouriteWins, "random is neither always the favourite nor never").toBeLessThan(160);
    expect(verdicts(5, "m"), "a seed changes the verdicts").not.toEqual(verdicts(6, "m"));
    expect(pairs.some(([a, b]) => decideOf({ script: "random", seed: 5 })(a, b, "gf") !== decideOf({ script: "random", seed: 5 })(a, b, "reset")), "the reset can differ from the grand final").toBe(true);
    expect(drawOf({ n: 12, draw: "top4" }, 21).slots, "a drawn field's slots follow the draw seed").not.toEqual(drawOf({ n: 12, draw: "top4" }, 22).slots);
    expect(drawOf({ n: 12, draw: "top4" }, 21).slots, "...and the same seed gives the same slots").toEqual(drawOf({ n: 12, draw: "top4" }, 21).slots);
    expect(drawOf({ n: 12, draw: "seeded" }, 21).slots, "a fully seeded field ignores the draw seed").toEqual(drawOf({ n: 12, draw: "seeded" }, 22).slots);
    expect(drawOf({ n: 4, draw: "top4" }).slots, "four or fewer: nobody is unseeded, no seed is asked for").toEqual(drawOf({ n: 4, draw: "seeded" }).slots);
    expect(() => drawOf({ n: 12, draw: "top4" }), "a drawn field asked for with no stored seed is refused, never given a stand-in").toThrow(/stored seed/);
  });
});

// ─── the sweep ───────────────────────────────────────────────────────────────────────────────────────────────────────────

/** The measurement recipe: 20 brackets, n = 4, 8, 16, 24, 32 x reset on/off x favourite/underdog, cricket and boardgame alternating. */
const measureCells = (): Cell[] =>
  [4, 8, 16, 24, 32].flatMap((n) => [true, false].flatMap((reset) => (["favourite", "underdog"] as const).map((script) => ({ n, reset, script })))).map((c, i) => ({
    ...c,
    draw: "seeded" as const,
    sport: i % 2 === 0 ? "cricket" : "boardgame",
    seed: 11,
  }));

describe("W6 field sweep: the measurement recipe (pure)", () => {
  it("T6-c the re-measurement plays 20 brackets: five sizes, both resets, both scripts, cricket and boardgame", () => {
    const cells = measureCells();
    expect(cells.length).toBe(20);
    expect(new Set(cells.map((c) => c.n))).toEqual(new Set([4, 8, 16, 24, 32]));
    expect(new Set(cells.map((c) => c.reset))).toEqual(new Set([true, false]));
    expect(new Set(cells.map((c) => c.script))).toEqual(new Set(["favourite", "underdog"]));
    expect(new Set(cells.map((c) => c.sport))).toEqual(new Set(["cricket", "boardgame"]));
    expect(new Set(cells.map(cellKey)).size, "twenty distinct runs").toBe(20);
  });
});

describe("W6 field sweep: every size, both settings, scripts, fields and sports (real usecases)", () => {
  beforeAll(() => {
    ledger.startedAt = Date.now();
  });
  afterAll(async () => {
    if (!HAS_DB) return;
    const g = globalThis as { _sql?: { end(): Promise<void> } };
    const client = g._sql;
    g._sql = undefined;
    await client?.end();
    // a `-t` slice, a bail or a skipped size leaves runs unplayed: that is a failure, never a smaller green sweep
    // (the measurement run, `SWEEP_MEASURE=1`, skips the sweep on purpose and is not a sweep)
    if (MEASURE) return;
    expect(ledger.runs, "every planned run executed (a slice of this file is not the sweep)").toBe(PLAN.length + ledger.named.length);
  });

  for (const n of SIZES) {
    it.skipIf(!HAS_DB || MEASURE)(`T6-c n=${String(n).padStart(2, "0")}: ${runsPerSize(n)} runs, every one judged by the reference`, async () => {
      for (const cell of cellsOf(n)) await runCell(cell);
    }, sizeTimeout(n));
  }

  // `SWEEP_MEASURE=1 npx vitest run <this file>`: skipped by default. Prints the constant to commit; the machine's load is part of the measurement.
  measureIt("T6-c RE-MEASURE (SWEEP_MEASURE=1 only): PER_LINE_MS over the 20-bracket recipe", async () => {
    let ms = 0;
    let declared = 0;
    let decided = 0;
    for (const c of measureCells()) {
      const t = performance.now();
      const p = await playToEnd(c);
      ms += performance.now() - t;
      expect(p.completed, `${cellKey(c)}: completed`).toBe(true);
      declared += declaredLines(c.n, c.reset);
      decided += p.playedLines;
    }
    console.info(
      `MEASURE ${new Date().toISOString().slice(0, 10)} load ${loadavg().map((x) => x.toFixed(1)).join("/")}: 20 brackets, ${Math.round(ms)} ms, ${declared} declared lines ` +
        `(${decided} decided) = ${(ms / declared).toFixed(1)} ms a declared line -> PER_LINE_MS = ${Math.ceil(ms / declared)} (committed ${PER_LINE_MS})`,
    );
    expect(declared, "anti-vacuity: lines measured").toBeGreaterThan(0);
  }, CAP_MS);

  it.skipIf(!HAS_DB || MEASURE)("T6-c named differential n=8: the loser of WB 2.1 wins LB round 2 and meets a loser of WB 1.3 or 1.4 (RB6-X2); the straight drop would rematch, and a constructed result set rematches first in round E(8)", async () => {
    const frame = 8;
    // (a) the favourite always wins a fully seeded 8: WB 2.1's loser is the seed that beat the entrant who then wins LB 1.1
    const cell: Cell = { n: 8, reset: true, script: "favourite", draw: "seeded", sport: "boardgame", seed: 8 };
    const field = drawOf(cell);
    const { played, exp } = await runCell(cell, decideOf(cell), true);
    const wb21 = exp.wbMatches.get("wb-r1-i0")!;
    const wb13 = exp.wbMatches.get("wb-r0-i2")!;
    const wb14 = exp.wbMatches.get("wb-r0-i3")!;
    const lb21 = exp.lbMatches.find((m) => m.line === "LB 2.1")!;
    const lb22 = exp.lbMatches.find((m) => m.line === "LB 2.2")!;
    const loserOf21 = Math.max(...wb21); // the favourite wins every match, so the loser is the larger number
    const feeds = doubleElimFeeds(frame);
    expect(feeds.find((l) => l.line === "LB 2.2")!.away, "the rulebook crosses the drop: WB 2.1's loser is fed to LB 2.2 (RB6-X2)").toEqual({ line: "WB 2.1", side: "loser" });
    // the loser of WB 2.1 wins LB round 2 and sits in LB 2.2, against a loser of WB 1.3 or WB 1.4
    expect(lb22.pair.includes(loserOf21), "the loser of WB 2.1 sits in LB 2.2").toBe(true);
    expect(lb22.pair.find((x) => x !== loserOf21), "LB 2.2's other seat is a loser of WB 1.3 or WB 1.4").toSatisfy((x: number) => x === Math.max(...wb13) || x === Math.max(...wb14));
    expect(Math.min(...lb22.pair), "the loser of WB 2.1 wins LB 2.2").toBe(loserOf21);
    expect(lb21.pair.includes(loserOf21), "the loser of WB 2.1 is not in LB 2.1").toBe(false);
    // the straight drop (WB 2.1's loser into LB 2.1, WB 2.2's into LB 2.2) is what RB6-X2 crosses to avoid: with these results it would rematch in round 2
    const straight: FeedLine[] = feeds.map((l) =>
      l.line === "LB 2.1" ? { ...l, away: { line: "WB 2.1", side: "loser" as const } } : l.line === "LB 2.2" ? { ...l, away: { line: "WB 2.2", side: "loser" as const } } : l,
    );
    const decide = decideOf(cell);
    const straightRematches = simulateDoubleElim(frame, field.slots, (a, b) => decide(a, b, "m"), straight).lbMatches.filter((m) => m.rematch);
    expect(straightRematches.some((m) => m.round === 2), "premise: the straight drop would rematch in LB round 2 with these results").toBe(true);
    // and the product, with the crossed drop, holds no rematch in round 2
    expect(observedRematches(played).filter((r) => r.round === 2), "LB round 2 holds no rematch in the product").toEqual([]);

    // (b) reachability: a result set the reference says rematches first in round E(8); the product plays it and its first rematch is in that round too
    const earliest = earliestRematchRound(frame);
    expect(earliest, "E(8)").toBe(3);
    const seedCell = (seed: number): Cell => ({ n: 8, reset: false, script: "random", draw: "seeded", sport: "boardgame", seed });
    const firstRematchRound = (seed: number): number | null => {
      const c = seedCell(seed);
      const by = decideOf(c);
      const m = simulateDoubleElim(frame, drawOf(c).slots, (a, b) => by(a, b, "m")).lbMatches.filter((x) => x.rematch);
      return m.length === 0 ? null : Math.min(...m.map((x) => x.round));
    };
    const rounds = Array.from({ length: 400 }, (_, i) => ({ seed: i + 1, round: firstRematchRound(i + 1) })).filter((r) => r.round !== null);
    expect(rounds.length, "anti-vacuity: random result sets that rematch").toBeGreaterThan(0);
    expect(Math.min(...rounds.map((r) => r.round!)), "no result set rematches before round E(8)").toBe(earliest);
    const found = rounds.find((r) => r.round === earliest);
    expect(found, `a constructed result set rematches exactly in round ${earliest} (seed searched, printed)`).toBeDefined();
    const second = await runCell(seedCell(found!.seed), decideOf(seedCell(found!.seed)), true);
    const first = observedRematches(second.played).map((r) => r.round).sort((a, b) => a - b)[0];
    expect(first, `the product's first rematch for seed ${found!.seed} is in round ${earliest}`).toBe(earliest);
  }, NAMED_TIMEOUT_MS);

  it.skipIf(!HAS_DB || MEASURE)("T6-c the counters: the sweep ran what the plan derived, and every check looked at something", () => {
    const elapsed = Date.now() - ledger.startedAt;
    // every sum is over the plan and the named differential's own runs, from the reference's expectations: never a typed literal
    const ran: readonly Cell[] = [...PLAN, ...ledger.named];
    const exps = ledger.expectations;
    expect(exps.length, "one reference expectation per run, taken as the run was judged").toBe(ran.length);
    const wantLb = exps.reduce((s, e) => s + e.lbMatches.length, 0);
    const wantPairs = exps.reduce((s, e) => s + e.frame / 2 + e.wbMatches.size + e.lbMatches.length + 1, 0);
    console.info(
      `field sweep: runs ${ledger.runs} (plan ${PLAN.length} + ${ledger.named.length} named), sizes ${ledger.sizes.size}, sports ${ledger.sports.size}, ` +
        `pairs covered ${ledger.pairs.size}, LB matches ${ledger.lbChecked}, pairs checked ${ledger.pairsChecked}, entrants ranked ${ledger.entrantsRanked}, ` +
        `rematches ${ledger.rematches}, reset owed+played ${ledger.resetOwedPlayed} void ${ledger.resetVoid} off ${ledger.resetOff}, ` +
        `X6 runs ${ledger.x6Runs}, X7 runs ${ledger.x7Runs}, dead lines ${ledger.deadLinesChecked}, bye lines ${ledger.byeLinesChecked}, wall ${Math.round(elapsed / 1000)} s of ${Math.round(FILE_TIMEOUT_MS / 1000)} s`,
    );
    expect(ledger.named.length, "the named differential ran its brackets").toBe(NAMED_RUNS);
    expect(ledger.runs, "runs = the derived plan plus the named differential's").toBe(PLAN.length + ledger.named.length);
    expect(ledger.runs).toBeGreaterThan(0);
    expect([...ledger.sizes].sort((a, b) => a - b), "every size ran").toEqual([...SIZES]);
    expect(ledger.sizes.size).toBe(31);
    expect(ledger.sports, "every sport of the registry ran").toEqual(new Set(SPORTS));
    expect(ledger.sports.size).toBe(SPORTS.length);
    expect(ledger.pairs.size, "pairs covered").toBeGreaterThan(0);
    expect(ledger.pairs, "pairs covered = pairs that exist").toEqual(pairsThatExist());
    // RB6-D2: the second field is a real draw, in every sport, and the sweep can tell it from sign-up order
    expect(ledger.drawnRuns, "runs that drew unseeded entrants").toBeGreaterThan(0);
    expect(ledger.undrawnRuns, "runs with nobody unseeded").toBeGreaterThan(0);
    expect(ledger.drawnRuns + ledger.undrawnRuns, "every run is one or the other").toBe(ledger.runs);
    expect(ledger.drawnSports, "every sport of the registry ran a DRAWN field").toEqual(new Set(SPORTS));
    expect(ledger.drawnBig, "drawn runs with four or more unseeded entrants").toBeGreaterThan(0);
    expect(ledger.drawMovedBig, "most of them are told apart from sign-up order by the reference's own draw").toBeGreaterThanOrEqual(Math.ceil(ledger.drawnBig / 2));
    expect(ledger.lbEmptyRuns, "every run at n > 2 checked a losers'-bracket match (n=2 has none, named)").toEqual([]);
    expect(ledger.lbChecked, "LB matches checked").toBeGreaterThan(0);
    expect(ledger.lbChecked, "LB matches checked = the reference's count over every run").toBe(wantLb);
    expect(ledger.pairsChecked, "pairs checked").toBeGreaterThan(0);
    expect(ledger.pairsChecked, "pairs checked = the reference's count over every run").toBe(wantPairs);
    expect(ledger.entrantsRanked, "entrants ranked = the sum of the field sizes").toBe(ran.reduce((s, c) => s + c.n, 0));
    expect(ledger.wbRound1Games, "round-1 games compared").toBe(exps.reduce((s, e) => s + e.frame / 2, 0));
    expect(ledger.deadLinesChecked, "dead lines checked").toBeGreaterThan(0);
    expect(ledger.byeLinesChecked, "bye lines checked").toBeGreaterThan(0);
    expect(ledger.rematches, "rematches observed").toBeGreaterThan(0);
    expect(ledger.x6Runs, "RB6-X6 runs").toBeGreaterThan(0);
    expect(ledger.x7Runs, "RB6-X7 runs").toBeGreaterThan(0);
    expect(ledger.resetOwedPlayed, "an owed reset was played").toBeGreaterThan(0);
    expect(ledger.resetVoid, "an unowed reset was void").toBeGreaterThan(0);
    expect(ledger.resetSlotsReleased, "every void reset released the slot it held").toBe(ledger.resetVoid);
    expect(ledger.resetOff, "single-match runs").toBeGreaterThan(0);
    expect(elapsed, "the file ran inside its derived budget (a slower runner is allowed three times the measured cost)").toBeLessThanOrEqual(FILE_TIMEOUT_MS);
  });
});
