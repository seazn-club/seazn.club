// W6 app PR B, Task 13 (T6-c; design 6.6; RB6-X6, X7, B4, R9, C1): the helper behind the double-elimination FIELD SWEEP
// (`double-elim-field-sweep.test.ts`). One deep module with three jobs, each behind one small door:
//
//   1. WHO WINS    `winnerNumber` - the three result scripts (favourite wins, underdog wins, seeded random) as ONE pure function of
//                  (script, seed, the two entrants' strengths, which match). The product's play AND the reference's simulation call it,
//                  so the two cannot decide a match differently.
//   2. THE FIELD   `drawOf` - the two fields, both laid out by the REFERENCE's own fold and draw (`bracketProgression.draw`, RB4-D1 to D4): every
//                  entrant seeded, or the top four seeded and the rest DRAWN. Entrants sign up in strength order and the product draws the
//                  unseeded with the stage's own stored seed (RB6-D2, RB6-P4), so the reference's draw is asked only AFTER Generate, with the seed
//                  the product stored on the ledger (`readStageDrawSeed`); `drawOf` refuses a drawn field with no seed. That layout is what the
//                  product must store; it is never read back from the product to say what the product should store.
//   3. THE RUN     `playToEnd` - a pro org, a division of `n` entrants of `sport`, one `double_elim` stage with the setting named, Generate,
//                  BUILD + apply (so the lines that hold no slot are observable), Start, then every seated line played to a win through the
//                  sport's OWN scoring vocabulary and the real write path (`scoreEvent`), then Complete. It returns what the product holds.
//
// Everything that says what SHOULD be true (`expectationOf`) comes from `packages/reference` alone: `simulateDoubleElim` and
// `doubleElimFeeds` (who meets whom), `resetOwedRB6` (is a reset owed), `placesRB6` (the full order), `earliestRematchRound`. Nothing is
// read from the stored edges or from `bracketRanks`.
//
// The draw (RB6-D2, RB6-P4, owner rulings 268 and 295): a double elimination's unseeded entrants are drawn with the stage's own stored seed, the
// knockout's way, and Rebuild reuses it. The sweep's second field is therefore a REAL draw: the expectation is the reference's draw over the
// stored seed (found by this sweep in Task 13, fixed in the W6 draw follow-up; its own pins are `double-elim-draw.test.ts`).
import { randomUUID } from "node:crypto";
import { CarromBoardSummary } from "@seazn/engine/sports/carrom";
import { builtinModules } from "@seazn/engine/sports";
import { generateDoubleElim } from "@seazn/engine/scheduling";
import type { AnySportModule } from "@seazn/engine/sport";
import { sql } from "@/lib/db";
import { RESET_EXT_KEY, GRAND_FINAL_EXT_KEY } from "@/lib/reset-row";
import type { AuthCtx } from "@/server/api-v1/auth";
import {
  bracketProgression,
  doubleElimDeadLines,
  placesRB6,
  resetOwedRB6,
  simulateDoubleElim,
  type DoubleElimTitle,
  type DrawAnswer,
  type LbMatch,
} from "../../../../../../../packages/reference/src/index.ts";
import { createCompetition } from "../../competitions";
import { createDivision } from "../../divisions";
import { createEntrants } from "../../entrants";
import { applySchedule, autoSchedule, putScheduleSettings, startDivision } from "../../schedule";
import { scoreEvent } from "../../scoring";
import { completeStage, createStages, generateStageFixtures, readStageDrawSeed } from "../../stages";
import { createCourt, createVenue } from "../../venues";
import { seedOrg } from "../_seed";

// ─── the axes ────────────────────────────────────────────────────────────────────────────────────────────────────────

export const SCRIPTS = ["favourite", "underdog", "random"] as const;
export type Script = (typeof SCRIPTS)[number];
/** The field axis (named `draw` after the reference's fold and draw): `seeded` = every entrant seeded; `top4` = the top four seeded and the rest DRAWN with the stage's stored seed (RB6-D2). */
export const DRAWS = ["seeded", "top4"] as const;
export type Draw = (typeof DRAWS)[number];

/** How many entrants the second field seeds; the rest are drawn. A field of 4 or fewer has nobody left to draw (named in the report). */
export const SEEDED_TOP = 4;

export interface Cell {
  n: number;
  /** The grand-final setting: true = "reset if needed" (`bracketReset: true`), false = "single match". */
  reset: boolean;
  script: Script;
  draw: Draw;
  sport: string;
  /** The random script's seed: one printed number per run. (The draw's seed is the STAGE's own, stored by Generate and printed with the run: `Played.drawSeed`.) */
  seed: number;
}

/** A run's name: every axis and the seed, so a red names the run that reproduces it. */
export const cellKey = (c: Cell): string => `n=${c.n} reset=${c.reset ? "on" : "off"} script=${c.script} draw=${c.draw} sport=${c.sport} seed=${c.seed}`;

// ─── 1. who wins ─────────────────────────────────────────────────────────────────────────────────────────────────────────

/** Which match a result is for: the winners'/losers' bracket lines share one tag; the two finals have their own, so the random script can
 *  give GF1 and the reset different winners (a reset is only played when the setting is on and GF1 went to the losers' lane). */
export type MatchTag = "m" | "gf" | "reset";

function mulberry(seed: number): () => number {
  let a = seed | 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const TAG_CODE: Readonly<Record<MatchTag, number>> = { m: 1, gf: 2, reset: 3 };

/** The winner between strengths `a` and `b` (1 = the strongest; the LOWER number is the favourite). `random` is a pure function of the pair
 *  and the seed - never of play order - so a rematch of one pair under one tag repeats its winner and the reference's simulation, which
 *  decides in a different order than the product plays, still agrees. */
export function winnerNumber(script: Script, seed: number, a: number, b: number, tag: MatchTag): number {
  const [lo, hi] = a < b ? [a, b] : [b, a];
  if (script === "favourite") return lo;
  if (script === "underdog") return hi;
  const next = mulberry((seed ^ Math.imul(lo, 73856093) ^ Math.imul(hi, 19349663) ^ Math.imul(TAG_CODE[tag], 83492791)) >>> 0);
  return next() < 0.5 ? lo : hi;
}

// ─── 2. the field ────────────────────────────────────────────────────────────────────────────────────────────────────────

export interface Field {
  /** The REFERENCE's draw: round-1 slots (strength keys, `null` = a bye line) and the drawn order (the seeded first, then the unseeded as drawn). */
  answer: DrawAnswer;
  /** Strengths in sign-up order: 1..n (the favourite signs up first), so the unseeded are handed to the draw in the order the product reads them. */
  registration: readonly number[];
  /** Strength -> seed, for the seeded ones only. */
  seeds: ReadonlyMap<number, number>;
  /** Round-1 slots as strengths (`null` = a bye), two slots a game from the top. */
  slots: readonly (number | null)[];
  frame: number;
}

/** Whether a cell's field holds anybody the product DRAWS: an unseeded entrant (the second field, past four entrants). */
export const drawsUnseeded = (c: Pick<Cell, "n" | "draw">): boolean => c.draw === "top4" && c.n > SEEDED_TOP;

/** Who signs up, in what order, with which seeds: strengths 1..n, the top `seededCount` seeded by strength. Pure of any draw. */
export function registrationOf(c: Pick<Cell, "n" | "draw">): Pick<Field, "registration" | "seeds"> {
  const seededCount = c.draw === "seeded" ? c.n : Math.min(SEEDED_TOP, c.n);
  return {
    registration: Array.from({ length: c.n }, (_, i) => i + 1),
    seeds: new Map(Array.from({ length: seededCount }, (_, i) => [i + 1, i + 1] as const)),
  };
}

/** The field a cell asks for, laid out by the reference. Entrants are named by strength (1..n, 1 = the favourite), so the "favourite" and a
 *  seed coincide wherever the field is seeded. `drawSeed` is the seed the PRODUCT stored for the stage's draw (`Played.drawSeed`): it shuffles
 *  the unseeded, and a wholly seeded field ignores it. A drawn field asked for with no seed is refused by name - there is no seed of the cell's
 *  own that the product would draw with, and a stand-in here would be an expectation the product never promised. */
export function drawOf(c: Pick<Cell, "n" | "draw">, drawSeed?: number): Field {
  const { registration, seeds } = registrationOf(c);
  if (drawSeed === undefined && drawsUnseeded(c)) throw new Error(`drawOf: n=${c.n} draw=${c.draw} has ${c.n - seeds.size} unseeded entrants; their draw is the stage's stored seed, which this call was not given`);
  const answer = bracketProgression.draw(registration.map(String), new Map([...seeds].map(([k, v]) => [String(k), v] as const)), drawSeed ?? 0);
  const slots = answer.slots.map((s) => (s === null ? null : Number(s)));
  let frame = 2;
  while (frame < c.n) frame *= 2;
  return { answer, registration, seeds, slots, frame };
}

/** The ENGINE's own bracket over the field in sign-up order, `wb-r0-i{g}` -> the pair's strengths: the layout the product stored before the draw
 *  existed. It is never an expectation; the sweep counts the runs whose reference draw differs from it, so a draw the sweep cannot tell from sign-up
 *  order is a failure (anti-vacuity). */
export function signUpRound1(f: Pick<Field, "registration" | "seeds">): ReadonlyMap<string, string> {
  const ids = f.registration.map(String);
  const b = generateDoubleElim({ entrants: ids, seeds: new Map([...f.seeds].map(([s, seed]) => [String(s), seed] as const)), bracketReset: false });
  const pair = (x: string | null | undefined, y: string | null | undefined): string => [x, y].filter((v): v is string => v !== null && v !== undefined).sort().join("v");
  return new Map(b.fixtures.filter((x) => /^wb-r0-/.test(x.id)).map((x) => [x.id, pair(x.home, x.away)] as const));
}

/** The reference's round 1, game by game, in the same form as `signUpRound1`. */
export function drawnRound1(f: Pick<Field, "slots">): ReadonlyMap<string, string> {
  const out = new Map<string, string>();
  for (let g = 0; g < f.slots.length / 2; g++)
    out.set(`wb-r0-i${g}`, [f.slots[2 * g], f.slots[2 * g + 1]].filter((v): v is number => v !== null && v !== undefined).map(String).sort().join("v"));
  return out;
}

// ─── 3. what the reference says should happen ────────────────────────────────────────────────────────────────────────────

export interface Expectation {
  frame: number;
  /** Every LB line that is a real match, with who meets (strengths, unordered) and whether the pair had met before (RB6-X6, X7). */
  lbMatches: readonly LbMatch[];
  /** Every winners'-bracket match (a bye is none): stored key -> who meets, from the draw and the results alone. */
  wbMatches: ReadonlyMap<string, readonly [number, number]>;
  wbChampion: number;
  lbChampion: number;
  /** GF1's winner (strength). */
  gf1Winner: number;
  /** RB6-G11: is a reset owed after GF1 (setting on and the losers'-lane finalist won it)? */
  resetOwed: boolean;
  champion: number;
  runnerUp: number;
  /** Every entrant's place: the champion first, then by the LB round each went out in (RB6-R1 to R10), `placesRB6`. */
  places: ReadonlyMap<number, number>;
  /** Strengths that went out in an LB match, by that match's rulebook LB round (the input `placesRB6` was given). */
  exits: ReadonlyMap<number, number>;
}

/** The winners' bracket played over `slots`: its champion, the loser of its final and every match, named as the product stores it
 *  (`wb-r{round-1}-i{game-1}`). A bye advances its live side (RB6-B1) and is no match. */
function wbPlay(slots: readonly (number | null)[], decide: (a: number, b: number) => number): { champion: number; loser: number | null; matches: Map<string, readonly [number, number]> } {
  let layer = [...slots];
  let loser: number | null = null;
  const matches = new Map<string, readonly [number, number]>();
  for (let round = 0; layer.length > 1; round++) {
    const next: (number | null)[] = [];
    for (let g = 0; g < layer.length; g += 2) {
      const [a, b] = [layer[g] ?? null, layer[g + 1] ?? null];
      if (a !== null && b !== null) {
        const w = decide(a, b);
        next.push(w);
        matches.set(`wb-r${round}-i${g / 2}`, [a, b]);
        if (layer.length === 2) loser = w === a ? b : a;
      } else next.push(a ?? b);
    }
    layer = next;
  }
  const champion = layer[0];
  if (champion === null || champion === undefined) throw new Error("expectationOf: the winners' bracket crowned nobody");
  return { champion, loser, matches };
}

export type Decide = (a: number, b: number, tag: MatchTag) => number;
export const decideOf = (c: Pick<Cell, "script" | "seed">): Decide => (a, b, tag) => winnerNumber(c.script, c.seed, a, b, tag);

/** Everything the rulebook says about this cell, from `packages/reference` over the cell's own draw and script. */
export function expectationOf(c: Cell, field: Field, by: Decide = decideOf(c)): Expectation {
  const decide = (a: number, b: number): number => by(a, b, "m");
  const sim = simulateDoubleElim(field.frame, field.slots, decide);
  const wb = wbPlay(field.slots, decide);
  const lbRounds = 2 * (Math.log2(field.frame) - 1);
  let lbChampion: number;
  const exits = new Map<number, number>();
  if (field.frame === 2) {
    // RB6-E3: the winners' bracket is one match and there is no losers' bracket; its loser is the losers'-lane finalist.
    if (wb.loser === null) throw new Error("expectationOf: a frame of 2 with a bye");
    lbChampion = wb.loser;
  } else {
    const final = sim.lbMatches.find((m) => m.round === lbRounds && m.game === 1);
    if (final === undefined) throw new Error(`expectationOf: the LB final (LB ${lbRounds}.1) of a frame of ${field.frame} is not a match`);
    lbChampion = decide(final.pair[0], final.pair[1]);
    for (const m of sim.lbMatches) {
      const loser = decide(m.pair[0], m.pair[1]) === m.pair[0] ? m.pair[1] : m.pair[0];
      exits.set(loser, m.round);
    }
  }
  const gf1Winner = by(wb.champion, lbChampion, "gf");
  // RB6-G11: GF1 settled with a winner; owed exactly when that winner is the losers'-lane finalist and the setting is "reset if needed".
  const resetOwed = resetOwedRB6(c.reset ? "reset_if_needed" : "single_match", gf1Winner === lbChampion ? "lb_won" : "wb_won");
  const champion = resetOwed ? by(wb.champion, lbChampion, "reset") : gf1Winner;
  const runnerUp = champion === wb.champion ? lbChampion : wb.champion;
  const title: DoubleElimTitle = { kind: "champion", champion: String(champion), runnerUp: String(runnerUp) };
  const named = [
    ...[...exits].map(([entrant, lbRound]) => ({ entrantId: String(entrant), lbRound })),
    { entrantId: String(champion), lbRound: "deciding" as const },
    { entrantId: String(runnerUp), lbRound: "deciding" as const },
  ];
  const places = new Map([...placesRB6({ title, exits: named })].map(([k, v]) => [Number(k), v] as const));
  return { frame: field.frame, lbMatches: sim.lbMatches, wbMatches: wb.matches, wbChampion: wb.champion, lbChampion, gf1Winner, resetOwed, champion, runnerUp, places, exits };
}

/** The lines the ENGINE declares for a bracket of `n` (its own `generateDoubleElim(...).fixtures.length`, dead and bye lines included): the
 *  `lines(n)` the budget is derived from, in the same unit as `PER_LINE_MS`. */
export function declaredLines(n: number, reset = true): number {
  const ids = Array.from({ length: n }, (_, i) => `e${i + 1}`);
  const seeds = new Map(ids.map((id, i) => [id, i + 1] as const));
  return generateDoubleElim({ entrants: ids, seeds, bracketReset: reset }).fixtures.length;
}

/** The dead (draw-marked) LB lines for `n`, keyed as the product stores them (`lb-r{round-1}-i{game-1}`). */
export const deadLineKeys = (n: number): ReadonlySet<string> => new Set(doubleElimDeadLines(n).map((d) => lbKey(d.round, d.game)));
export const lbKey = (round: number, game: number): string => `lb-r${round - 1}-i${game - 1}`;

// ─── the sport's own win ─────────────────────────────────────────────────────────────────────────────────────────────────

export interface WinEvent {
  type: string;
  payload: unknown;
}
interface WinCtx {
  /** The sport's first declared variant, parsed by the module's own schema. */
  cfg: Record<string, unknown>;
  home: string;
  away: string;
  winner: "home" | "away";
  winnerId: string;
}

const num = (cfg: Record<string, unknown>, ...path: string[]): number => {
  let v: unknown = cfg;
  for (const k of path) v = (v as Record<string, unknown> | undefined)?.[k];
  if (typeof v !== "number") throw new Error(`double-elim-sweep: the sport's cfg holds no number at ${path.join(".")}`);
  return v;
};
const by = (c: WinCtx): string => c.winnerId;

/** A set sport (badminton, table tennis, volleyball): the winner takes the first ceil(bestOf/2) sets straight, each to its target. */
function setSport(coarse: string): (c: WinCtx) => WinEvent[] {
  return (c) => {
    const [bestOf, setTo, finalSetTo, winBy] = [num(c.cfg, "bestOf"), num(c.cfg, "setTo"), num(c.cfg, "finalSetTo"), num(c.cfg, "winBy")];
    return Array.from({ length: Math.ceil(bestOf / 2) }, (_, i) => {
      const target = i === bestOf - 1 ? finalSetTo : setTo;
      const [w, l] = [target, Math.max(0, target - winBy - 3)];
      return { type: coarse, payload: c.winner === "home" ? { home: w, away: l } : { home: l, away: w } };
    });
  };
}

/** The period kernel (hockey, ice hockey): a goal, then every whistle to full time. */
function periodSport(key: "hockey" | "icehockey"): (c: WinCtx) => WinEvent[] {
  return (c) => {
    const count = num(c.cfg, "periods", "count");
    const prefix = count === 4 ? "Q" : count === 2 ? "H" : "P";
    const labels = Array.from({ length: count }, (_, i) => `${prefix}${i + 1}`);
    return [
      { type: `${key}.goal`, payload: key === "hockey" ? { by: by(c), kind: "fg" } : { by: by(c) } },
      ...[...labels.slice(1), "FT"].map((to) => ({ type: `${key}.period.advance`, payload: { to } })),
    ];
  };
}

/** What each sport records for ONE decided win, after `core.start`. Copied from what the matrix's stream generators build for a plain
 *  win (tools/matrix/lib/streams/*; apps/ may never import a harness under tools/, ruling 56), each cut to the one shape the sport's FIRST
 *  declared variant needs. A variant whose cfg breaks that shape fails here BY NAME (the `num` guards, `inningsPerSide`, `halves`), never
 *  silently into a different result. */
export const WIN_SCRIPTS: Readonly<Record<string, (c: WinCtx) => WinEvent[]>> = {
  generic: (c) =>
    c.cfg.resultMode === "score"
      ? [{ type: "generic.result", payload: c.winner === "home" ? { p1Score: 3, p2Score: 1 } : { p1Score: 1, p2Score: 3 } }]
      : [{ type: "generic.result", payload: { winnerId: by(c) } }],
  boardgame: (c) => [{ type: "boardgame.result", payload: { winner: by(c), method: "checkmate" } }],
  badminton: setSport("badminton.game.summary"),
  tabletennis: setSport("tabletennis.game.summary"),
  volleyball: setSport("volleyball.set.summary"),
  tennis: (c) => {
    if (num(c.cfg, "bestOf") < 3 || c.cfg.finalSet !== "same") throw new Error("double-elim-sweep: tennis's first variant is no best-of-3 with the same final set");
    const [gamesTo, winBy] = [num(c.cfg, "set", "gamesTo"), num(c.cfg, "set", "winBy")];
    const [w, l] = [gamesTo, Math.max(0, gamesTo - winBy - 1)];
    return Array.from({ length: Math.ceil(num(c.cfg, "bestOf") / 2) }, () => ({
      type: "tennis.set_summary",
      payload: c.winner === "home" ? { home: w, away: l } : { home: l, away: w },
    }));
  },
  carrom: (c) => {
    // A straight win: the winner's boards carry the most coins a board holds, so the games end on their points before the extra board is owed.
    const coinMax = (CarromBoardSummary.shape.opponentCoinsLeft as unknown as { maxValue: number }).maxValue;
    const [gameTo, maxBoards, bestOf, ppc] = [num(c.cfg, "gameTo"), num(c.cfg, "maxBoards"), num(c.cfg, "bestOf"), num(c.cfg, "pointsPerCoin")];
    const boardsPerGame = Math.min(maxBoards, Math.ceil(gameTo / (coinMax * ppc)));
    return Array.from({ length: Math.ceil(bestOf / 2) * boardsPerGame }, () => ({
      type: "carrom.board.summary",
      payload: { winner: by(c), opponentCoinsLeft: coinMax, queenTo: null },
    }));
  },
  football: (c) => {
    const halves = num(c.cfg, "halves");
    const phases = halves === 2 ? ["HT", "FT"] : halves === 4 ? ["QT", "HT", "3QT", "FT"] : null;
    if (phases === null) throw new Error(`double-elim-sweep: football's first variant plays ${halves} halves`);
    return [{ type: "football.goal", payload: { by: by(c), minute: 10 } }, ...phases.map((phase) => ({ type: "football.period", payload: { phase } }))];
  },
  hockey: periodSport("hockey"),
  icehockey: periodSport("icehockey"),
  cricket: (c) => {
    if (num(c.cfg, "inningsPerSide") !== 1) throw new Error("double-elim-sweep: cricket's first variant is no limited-overs match");
    const balls = num(c.cfg, "ballsPerInnings");
    const allOut = num(c.cfg, "playersPerSide") - 1;
    const sum = (runs: number, wickets: number, legalBalls: number): WinEvent => ({ type: "cricket.innings.summary", payload: { runs, wickets, legalBalls } });
    // HOME bats first (no toss): home 180, away 150 all but the balls; or home 150 and away's chase of 151 at three down inside the quota.
    return c.winner === "home"
      ? [sum(180, Math.min(4, allOut), balls), sum(150, Math.min(5, allOut), balls)]
      : [sum(150, Math.min(5, allOut), balls), sum(151, Math.min(3, allOut - 1), Math.min(balls, 60))];
  },
};

/** The sports the registry offers, in registry order. */
export const registrySports = (): readonly string[] => builtinModules.map((m) => m.key);

/** A sport's first declared variant and its config as the module's own schema parses it. */
export function variantOf(sport: string): { key: string; raw: Record<string, unknown>; cfg: Record<string, unknown>; sportModule: AnySportModule } {
  const sportModule = builtinModules.find((m) => m.key === sport) as AnySportModule | undefined;
  if (sportModule === undefined) throw new Error(`double-elim-sweep: the engine registry has no ${sport}`);
  const key = Object.keys(sportModule.variants)[0];
  if (key === undefined) throw new Error(`double-elim-sweep: ${sport} declares no variant`);
  const raw = sportModule.variants[key] as Record<string, unknown>;
  return { key, raw, cfg: sportModule.configSchema.parse(raw) as Record<string, unknown>, sportModule };
}

// ─── 4. the run ──────────────────────────────────────────────────────────────────────────────────────────────────────────

export interface Row {
  id: string;
  ext_key: string | null;
  round_no: number;
  seq_in_round: number;
  home_entrant_id: string | null;
  away_entrant_id: string | null;
  home_slot_label: { key?: string } | null;
  away_slot_label: { key?: string } | null;
  status: string;
  outcome: { kind?: string; winner?: string; loser?: string | null; reason?: string } | null;
  court_id: string | null;
  venue_id: string | null;
  scheduled_at: Date | null;
}

export const rowsOf = (stageId: string): Promise<Row[]> =>
  sql<Row[]>`
    select id, ext_key, round_no, seq_in_round, home_entrant_id, away_entrant_id, home_slot_label, away_slot_label,
           status, outcome, court_id, venue_id, scheduled_at
      from fixtures where stage_id = ${stageId} order by round_no, seq_in_round`;

export interface Played {
  cell: Cell;
  /** The reference's field for this run: its draw is over `drawSeed`, the seed the product stored. */
  field: Field;
  /** The draw seed Generate stored on the ledger (`readStageDrawSeed`), or null when nobody was unseeded and nothing was drawn. */
  drawSeed: number | null;
  auth: AuthCtx;
  divisionId: string;
  stageId: string;
  /** Entrant id -> strength, and back. */
  strengthOf: ReadonlyMap<string, number>;
  idOf: ReadonlyMap<number, string>;
  /** The stage's rows after Generate and BUILD, before Start (what the schedule placed). */
  built: readonly Row[];
  /** The stage's rows after every line was played and the stage completed. */
  rows: readonly Row[];
  /** What Complete answered. */
  completed: boolean;
  /** The product's stored placement snapshot (entrant id -> rank), written at completion. */
  places: ReadonlyMap<string, number>;
  /** Every line played to a win through the scorer, in play order (a bye or a void line is not played): the product's own ledger of who met whom. */
  playedRows: readonly { extKey: string; home: number; away: number; winner: number }[];
  /** Lines played to a win through the scorer. */
  playedLines: number;
}

/** Register `registration` (strengths) as entrants of `sport`, seeds as `field.seeds` says. Their `created_at` is then set to the order given
 *  (one batch insert stamps one instant, and ties fall to a random id), so `active` order IS the sign-up order the draw is handed. */
async function registerField(auth: AuthCtx, divisionId: string, sport: string, field: Pick<Field, "registration" | "seeds">): Promise<Map<number, string>> {
  const { sportModule } = variantOf(sport);
  const kind = sportModule.entrantModel?.defaultKind ?? "individual";
  const made = await createEntrants(
    auth,
    divisionId,
    field.registration.map((s) => ({ kind, display_name: `E${s}`, ...(field.seeds.has(s) ? { seed: field.seeds.get(s)! } : {}), members: [] })) as never,
  );
  const idOf = new Map<number, string>();
  for (const e of made) idOf.set(Number(/^E(\d+)$/.exec(e.display_name)?.[1]), e.id);
  if (idOf.size !== field.registration.length) throw new Error("double-elim-sweep: an entrant's name did not come back");
  const ids = field.registration.map((s) => idOf.get(s)!);
  await sql`
    update entrants set created_at = base.at + (ord.i * interval '1 second')
      from (select now() - interval '1 hour' as at) base,
           unnest(${ids}::uuid[]) with ordinality as ord(id, i)
     where entrants.id = ord.id`;
  return idOf;
}

/** BUILD the stage and apply it, the way the Schedule tab's Build does (double-elim-dead-seats.test.ts `buildAndApply`). */
async function buildAndApply(auth: AuthCtx, stageId: string): Promise<number> {
  const build = await autoSchedule(auth, stageId, { only_unlocked: false, mode: "build" });
  await applySchedule(auth, stageId, {
    assignments: build.assignments.map((a) => ({ fixture_id: a.fixture_id, scheduled_at: a.scheduled_at, court_id: a.court_id })),
    source: "auto",
  });
  return build.assignments.length;
}

/** Score one decided win on `row` for `winnerId`: Start, then the sport's own events, each at the ledger's tip. */
async function playWin(auth: AuthCtx, row: Row, winnerId: string, sport: string): Promise<void> {
  const script = WIN_SCRIPTS[sport];
  if (script === undefined) throw new Error(`double-elim-sweep: no win script for ${sport}`);
  if (row.home_entrant_id === null || row.away_entrant_id === null) throw new Error(`double-elim-sweep: ${row.ext_key} is not seated`);
  const winner = winnerId === row.home_entrant_id ? "home" : "away";
  const events: WinEvent[] = [
    { type: "core.start", payload: {} },
    ...script({ cfg: variantOf(sport).cfg, home: row.home_entrant_id, away: row.away_entrant_id, winner, winnerId }),
  ];
  let last: Awaited<ReturnType<typeof scoreEvent>> | null = null;
  for (const [seq, e] of events.entries()) {
    last = await scoreEvent(auth, row.id, { expected_seq: seq, type: e.type, payload: e.payload } as never);
  }
  if (last?.status !== "decided") throw new Error(`double-elim-sweep: ${sport} ${row.ext_key} did not decide after ${events.length} event(s) (status ${String(last?.status)})`);
}

/** The whole run, end to end, through the usecases. Throws, naming the run, on anything the rig itself cannot reach. */
export async function playToEnd(cell: Cell, by: Decide = decideOf(cell)): Promise<Played> {
  const key = cellKey(cell);
  const signUp = registrationOf(cell);
  const { key: variantKey, raw } = variantOf(cell.sport);
  const { auth } = await seedOrg("pro");
  const suffix = randomUUID().slice(0, 8);
  const comp = await createCompetition(auth, { ends_on: "2030-12-31", name: "W6 sweep " + suffix, visibility: "private", branding: {} });
  const division = await createDivision(auth, comp.id, { name: "Open", slug: "open-" + suffix, sport_key: cell.sport, variant_key: variantKey, config: raw });
  const idOf = await registerField(auth, division.id, cell.sport, signUp);
  const venue = await createVenue(auth, { name: "Main " + suffix, sort: 0 });
  const courts = [
    (await createCourt(auth, venue.id, { name: "Court 1", sort: 0, tags: [] })).id,
    (await createCourt(auth, venue.id, { name: "Court 2", sort: 1, tags: [] })).id,
  ];
  await putScheduleSettings(auth, division.id, {
    config: { startAt: "2030-08-01T09:00:00.000Z", matchMinutes: 30, gapMinutes: 0, courts, perEntrantMinRest: 0, blackouts: [], sessionWindows: [] },
    tz: "UTC",
  });
  const [stage] = await createStages(auth, division.id, { seq: 1, kind: "double_elim", name: "DE", config: { bracketReset: cell.reset }, progression: null });
  if (stage === undefined) throw new Error(`${key}: createStages made no stage`);
  await generateStageFixtures(auth, stage.id);
  // RB6-D2: the seed the product drew with, read back through the one reader; the reference's draw is asked for with THAT seed. A drawn field
  // records one, and a field nobody is unseeded in records none (RB4-D4): both directions, or the run says which it broke.
  const drawSeed = await readStageDrawSeed(sql as never, stage.id);
  if (drawsUnseeded(cell) && drawSeed === null) throw new Error(`${key}: Generate drew ${cell.n - signUp.seeds.size} unseeded entrants and recorded no draw seed`);
  if (!drawsUnseeded(cell) && drawSeed !== null) throw new Error(`${key}: nobody was unseeded, yet Generate recorded draw seed ${drawSeed}`);
  const field = drawOf(cell, drawSeed ?? undefined);
  await buildAndApply(auth, stage.id);
  const built = await rowsOf(stage.id);
  await startDivision(auth, division.id);

  const strengthOf = new Map([...idOf].map(([s, id]) => [id, s] as const));
  const playedRows: { extKey: string; home: number; away: number; winner: number }[] = [];
  for (let guard = 0; ; guard++) {
    if (guard > 200) throw new Error(`${key}: the bracket did not finish in 200 lines`);
    const rows = await rowsOf(stage.id);
    const next = rows.find((r) => r.status === "scheduled" && r.home_entrant_id !== null && r.away_entrant_id !== null);
    if (next === undefined) break;
    const [a, b] = [strengthOf.get(next.home_entrant_id!)!, strengthOf.get(next.away_entrant_id!)!];
    const tag: MatchTag = next.ext_key === RESET_EXT_KEY ? "reset" : next.ext_key === GRAND_FINAL_EXT_KEY ? "gf" : "m";
    const winner = by(a, b, tag);
    await playWin(auth, next, idOf.get(winner)!, cell.sport);
    playedRows.push({ extKey: next.ext_key ?? "?", home: a, away: b, winner });
  }
  const done = await completeStage(auth, stage.id);
  const rows = await rowsOf(stage.id);
  const [snap] = await sql<{ rows: { entrantId: string; rank: number }[] }[]>`
    select rows from standings_snapshots where stage_id = ${stage.id} and pool_id is null`;
  return {
    cell,
    field,
    drawSeed,
    auth,
    divisionId: division.id,
    stageId: stage.id,
    strengthOf,
    idOf,
    built,
    rows,
    completed: done.completed === true,
    places: new Map((snap?.rows ?? []).map((r) => [r.entrantId, r.rank] as const)),
    playedRows,
    playedLines: playedRows.length,
  };
}
