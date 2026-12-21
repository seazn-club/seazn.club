import "server-only";
import {
  AMERICANO_MAX_PLAYERS,
  drawMexicanoRound,
  generateAmericano,
  generateDoubleElim,
  generateRoundRobin,
  generateSingleElim,
  pairKey,
  pairRound,
  roundRobinFixtureCount,
  type AmericanoRow,
  type BracketFixtureGen,
  type Colour,
  type SwissHistory,
  type SwissStanding,
} from "@seazn/engine/scheduling";
import { z } from "zod";
import { funnelFormatKnobs } from "@/lib/funnel-formats";
import { HttpError } from "@/lib/errors";
import { TOOL_CONFIG, TOOL_LIMITS } from "@/lib/marketing/tool-pages";
import type {
  AmericanoDrawResult,
  AmericanoDrawRound,
  BracketDrawFixture,
  BracketDrawResult,
  RoundRobinDrawGroup,
  RoundRobinDrawResult,
  SwissDrawResult,
  SwissSampleOutcome,
  ToolDrawResult,
  ToolEntrant,
} from "@/lib/marketing/tool-draw-types";

/**
 * SERVER ONLY. Computes tournament draws for /tools/* SSR opening states and POST /api/public/tools/draw
 * using the real @seazn/engine/scheduling functions so marketing previews never drift from the product.
 */

const entrantNameSchema = z.string().trim().min(1).max(TOOL_LIMITS.maxNameLength);

export const toolDrawRequestSchema = z.discriminatedUnion("tool", [
  z.object({
    tool: z.literal("bracket-generator"),
    variant: z.enum(["single", "double"]).default("single"),
    entrants: z.array(entrantNameSchema).min(TOOL_LIMITS.minEntrants).max(TOOL_LIMITS.maxEntrants),
    thirdPlace: z.boolean().default(false),
    bracketReset: z.boolean().default(true),
    shuffleSeed: z.number().int().min(0).max(1_000_000).default(0),
  }),
  z.object({
    tool: z.literal("round-robin-generator"),
    variant: z.enum(["league", "groups-knockout"]).default("league"),
    entrants: z.array(entrantNameSchema).min(TOOL_LIMITS.minEntrants).max(TOOL_LIMITS.maxEntrants),
    legs: z.union([z.literal(1), z.literal(2)]).default(1),
    shuffleSeed: z.number().int().min(0).max(1_000_000).default(0),
  }),
  z.object({
    tool: z.literal("swiss-pairing"),
    pairing: z.enum(["fold", "rank_adjacent"]).default("fold"),
    entrants: z.array(entrantNameSchema).min(TOOL_LIMITS.minEntrants).max(TOOL_LIMITS.maxEntrants),
    roundNo: z.union([z.literal(1), z.literal(2)]).default(1),
    round1Results: z
      .array(
        z.object({
          board: z.number().int().min(1).max(32),
          result: z.enum(["white", "draw", "black"]),
        }),
      )
      .max(32)
      .default([]),
    shuffleSeed: z.number().int().min(0).max(1_000_000).default(0),
  }),
  z.object({
    tool: z.literal("americano-generator"),
    variant: z.enum(["americano", "mexicano"]).default("americano"),
    entrants: z
      .array(entrantNameSchema)
      .min(TOOL_LIMITS.americanoMinPlayers)
      .max(AMERICANO_MAX_PLAYERS),
    courtCount: z.number().int().min(1).max(TOOL_LIMITS.americanoMaxCourts).default(2),
    rounds: z.number().int().min(1).max(TOOL_LIMITS.americanoMaxRounds).default(7),
    shuffleSeed: z.number().int().min(0).max(1_000_000).default(0),
  }),
]);

export type ToolDrawRequest = z.infer<typeof toolDrawRequestSchema>;

/** Deterministic Mulberry32 shuffle so "Shuffle seeds" is reproducible in tests and stateless across requests. */
function orderedNames(raw: readonly string[], shuffleSeed: number): string[] {
  const list = [...raw];
  if (shuffleSeed === 0) return list;
  let s = shuffleSeed >>> 0;
  const next = () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  for (let i = list.length - 1; i > 0; i--) {
    const j = Math.floor(next() * (i + 1));
    [list[i], list[j]] = [list[j]!, list[i]!];
  }
  return list;
}

function buildEntrants(names: readonly string[], shuffleSeed: number): ToolEntrant[] {
  return orderedNames(names, shuffleSeed).map((name, i) => ({
    id: `e${i + 1}`,
    seed: i + 1,
    name,
  }));
}

function doubleElimLayoutRound(f: BracketFixtureGen, wbDepth: number): number {
  if (f.bracket === "WB") return f.round + 1;
  if (f.bracket === "LB") {
    const lbIndex = f.round - wbDepth;
    return 2 * wbDepth + lbIndex + 1;
  }
  // GF + optional reset
  return f.conditional ? 5 * wbDepth : 5 * wbDepth - 1;
}

type BracketFeed = NonNullable<BracketFixtureGen["homeFrom"]>;
/** Who fills a slot once the byes are played out: a known entrant, the result of a real match, or nobody. */
type BracketSlot = { entrantId: string } | { from: BracketFeed } | null;

/**
 * Plays out the first-round byes. A bye has a winner (the entrant) and no loser, which in a double elimination leaves
 * losers-bracket lines holding one player or none. Those are `phantom`, and every later slot is re-pointed past them,
 * so each remaining feed names a real match or a seated entrant. Real matches are numbered in order. Relies on the
 * engine listing every feeder before the line it feeds.
 */
function resolveByes(fixtures: readonly BracketFixtureGen[]) {
  const results = new Map<string, { winner: BracketSlot; loser: BracketSlot }>();
  const slot = (id: string | undefined, from: BracketFeed | undefined): BracketSlot => {
    if (id) return { entrantId: id };
    return from ? results.get(from.fixtureId)![from.side] : null;
  };
  let matches = 0;
  return fixtures.map((f) => {
    const home = slot(f.home, f.homeFrom);
    const away = slot(f.away, f.awayFrom);
    if (f.award) {
      results.set(f.id, { winner: { entrantId: f.award }, loser: null });
      return { f, home, away, phantom: false, matchNo: undefined };
    }
    if (!home || !away) {
      results.set(f.id, { winner: home ?? away, loser: null });
      return { f, home: null, away: null, phantom: true, matchNo: undefined };
    }
    results.set(f.id, {
      winner: { from: { fixtureId: f.id, side: "winner" } },
      loser: { from: { fixtureId: f.id, side: "loser" } },
    });
    return { f, home, away, phantom: false, matchNo: ++matches };
  });
}

export function drawBracket(req: Extract<ToolDrawRequest, { tool: "bracket-generator" }>): BracketDrawResult {
  const entrants = buildEntrants(req.entrants, req.shuffleSeed);
  const ids = entrants.map((e) => e.id);
  const seeds = new Map(entrants.map((e) => [e.id, e.seed]));
  const nameOf = new Map(entrants.map((e) => [e.id, e.name]));

  const effectiveThirdPlace = req.variant === "single" && req.thirdPlace && entrants.length >= 4;
  const generated =
    req.variant === "single"
      ? generateSingleElim({ entrants: ids, seeds, thirdPlace: effectiveThirdPlace })
      : generateDoubleElim({ entrants: ids, seeds, bracketReset: req.bracketReset });

  const wbDepth =
    req.variant === "single"
      ? generated.rounds
      : Math.max(1, Math.ceil(Math.log2(entrants.length)));

  const seqCounters = new Map<number, number>();
  const fixtures: BracketDrawFixture[] = resolveByes(generated.fixtures).map(({ f, home, away, phantom, matchNo }) => {
    const homeId = home && "entrantId" in home ? home.entrantId : null;
    const awayId = away && "entrantId" in away ? away.entrantId : null;
    const layoutRoundNo = req.variant === "single" ? f.round + 1 : doubleElimLayoutRound(f, wbDepth);
    const seq = (seqCounters.get(layoutRoundNo) ?? 0) + 1;
    seqCounters.set(layoutRoundNo, seq);
    return {
      id: f.id,
      ...(f.bracket ? { bracket: f.bracket } : {}),
      roundNo: f.round + 1,
      layoutRoundNo,
      seqInRound: seq,
      ...(f.isFinal ? { isFinal: true } : {}),
      ...(f.thirdPlace ? { thirdPlace: true } : {}),
      ...(f.conditional ? { conditional: true } : {}),
      ...(matchNo ? { matchNo } : {}),
      ...(phantom ? { phantom: true } : {}),
      homeId,
      awayId,
      homeName: homeId ? (nameOf.get(homeId) ?? null) : null,
      awayName: awayId ? (nameOf.get(awayId) ?? null) : null,
      ...(home && "from" in home ? { homeFrom: home.from } : {}),
      ...(away && "from" in away ? { awayFrom: away.from } : {}),
      ...(f.award ? { awardName: nameOf.get(f.award) } : {}),
    };
  });

  // Played matches = the numbered ones: neither a bye nor a line the byes emptied.
  const matchCount = fixtures.filter((f) => f.matchNo !== undefined).length;

  return {
    tool: "bracket-generator",
    variant: req.variant,
    thirdPlace: effectiveThirdPlace,
    bracketReset: req.variant === "double" && req.bracketReset,
    entrants,
    rounds: generated.rounds,
    fixtures,
    matchCount,
  };
}

/** Seeded snake assignment into pools ('A', 'B', …) matching roundRobinStagePlan in stages/generators.ts. */
function snakePools(entrants: readonly ToolEntrant[], poolCount: number): ToolEntrant[][] {
  const buckets: ToolEntrant[][] = Array.from({ length: poolCount }, () => []);
  entrants.forEach((e, idx) => {
    const row = Math.floor(idx / poolCount);
    const pos = idx % poolCount;
    const bucket = row % 2 === 0 ? pos : poolCount - 1 - pos;
    buckets[bucket]!.push(e);
  });
  return buckets;
}

export function drawRoundRobin(req: Extract<ToolDrawRequest, { tool: "round-robin-generator" }>): RoundRobinDrawResult {
  if (req.variant === "groups-knockout" && req.entrants.length < TOOL_LIMITS.groupsMinEntrants) {
    throw new HttpError(400, `Groups + knockout needs at least ${TOOL_LIMITS.groupsMinEntrants} entrants.`);
  }
  const entrants = buildEntrants(req.entrants, req.shuffleSeed);
  const nameOf = new Map(entrants.map((e) => [e.id, e.name]));

  let poolCount = 1;
  let knockoutPreview: RoundRobinDrawResult["knockoutPreview"] = null;
  if (req.variant === "groups-knockout") {
    const knobs = funnelFormatKnobs("groups-knockout", entrants.length);
    poolCount = knobs.poolCount;
    const ko = generateSingleElim({
      entrants: Array.from({ length: knobs.qualified }, (_, i) => `q${i + 1}`),
    });
    knockoutPreview = {
      qualifiedCount: knobs.qualified,
      bracketRounds: ko.rounds,
      bracketMatches: ko.fixtures.filter((f) => f.award === undefined).length,
    };
  }

  const buckets = snakePools(entrants, poolCount);
  const POOL_KEYS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
  let matchCount = 0;

  const groups: RoundRobinDrawGroup[] = buckets.map((groupEntrants, idx) => {
    const ids = groupEntrants.map((e) => e.id);
    const seeds = new Map(groupEntrants.map((e) => [e.id, e.seed]));
    const schedule = generateRoundRobin({ entrants: ids, seeds, config: { legs: req.legs } });
    matchCount += roundRobinFixtureCount(groupEntrants.length, req.legs);
    return {
      key: POOL_KEYS[idx] ?? String(idx + 1),
      entrants: groupEntrants,
      rounds: schedule.rounds.map((r) => ({
        roundNo: r.roundNo,
        leg: r.leg,
        byeName: r.bye ? (nameOf.get(r.bye) ?? null) : null,
        matches: r.fixtures.map((f) => ({
          id: `${POOL_KEYS[idx] ?? idx}-${f.id}`,
          court: f.court,
          homeName: nameOf.get(f.home) ?? f.home,
          awayName: nameOf.get(f.away) ?? f.away,
        })),
      })),
    };
  });

  if (knockoutPreview) matchCount += knockoutPreview.bracketMatches;

  return {
    tool: "round-robin-generator",
    variant: req.variant,
    legs: req.legs,
    entrants,
    groups,
    knockoutPreview,
    matchCount,
  };
}

export function drawSwiss(req: Extract<ToolDrawRequest, { tool: "swiss-pairing" }>): SwissDrawResult {
  const entrants = buildEntrants(req.entrants, req.shuffleSeed);
  const nameOf = new Map(entrants.map((e) => [e.id, e.name]));

  // Round 1 standings: everyone on 0, ordered by seed.
  const r1Standings: SwissStanding[] = entrants.map((e, i) => ({
    entrantId: e.id,
    score: 0,
    rank: i + 1,
  }));
  const r1 = pairRound(
    r1Standings,
    { played: new Set(), colours: new Map(), byes: new Set() },
    { chess: true, pairing: req.pairing },
  );
  if (!r1.ok) throw new HttpError(400, `Unable to pair round 1 (${r1.reason}).`);

  if (req.roundNo === 1) {
    const outcomeByBoard = new Map<number, SwissSampleOutcome["result"]>(
      req.round1Results.map((o) => [o.board, o.result]),
    );
    return {
      tool: "swiss-pairing",
      pairing: req.pairing,
      roundNo: 1,
      entrants,
      standings: entrants.map((e) => ({ id: e.id, rank: e.seed, name: e.name, score: 0 })),
      pairings: r1.pairings.map((p, idx) => ({
        board: idx + 1,
        whiteId: p.home,
        blackId: p.away,
        whiteName: nameOf.get(p.home) ?? p.home,
        blackName: nameOf.get(p.away) ?? p.away,
        whiteScore: 0,
        blackScore: 0,
      })),
      byeName: r1.bye ? (nameOf.get(r1.bye) ?? null) : null,
      round1Results: r1.pairings.map((_, idx) => ({
        board: idx + 1,
        result: outcomeByBoard.get(idx + 1) ?? (idx % 2 === 0 ? "white" : "draw"),
      })),
    };
  }

  // Round 2: fold Round 1 sample outcomes into scores, history, colours, and byes.
  const outcomeByBoard = new Map<number, SwissSampleOutcome["result"]>(
    req.round1Results.map((o) => [o.board, o.result]),
  );
  const scores = new Map<string, number>(entrants.map((e) => [e.id, 0]));
  const played = new Set<string>();
  const colours = new Map<string, Colour[]>();
  const byes = new Set<string>();

  const normalizedOutcomes: SwissSampleOutcome[] = r1.pairings.map((p, idx) => {
    const board = idx + 1;
    const result = outcomeByBoard.get(board) ?? "white";
    played.add(pairKey(p.home, p.away));
    colours.set(p.home, ["W"]);
    colours.set(p.away, ["B"]);
    if (result === "white") scores.set(p.home, (scores.get(p.home) ?? 0) + 1);
    else if (result === "black") scores.set(p.away, (scores.get(p.away) ?? 0) + 1);
    else {
      scores.set(p.home, (scores.get(p.home) ?? 0) + 0.5);
      scores.set(p.away, (scores.get(p.away) ?? 0) + 0.5);
    }
    return { board, result };
  });

  if (r1.bye) {
    byes.add(r1.bye);
    scores.set(r1.bye, (scores.get(r1.bye) ?? 0) + 1);
  }

  const r2Standings: SwissStanding[] = [...entrants]
    .map((e) => ({ id: e.id, seed: e.seed, name: e.name, score: scores.get(e.id) ?? 0 }))
    .sort((a, b) => b.score - a.score || a.seed - b.seed)
    .map((e, i) => ({ entrantId: e.id, score: e.score, rank: i + 1 }));

  const history: SwissHistory = { played, colours, byes };
  const r2 = pairRound(r2Standings, history, { chess: true, pairing: req.pairing });
  if (!r2.ok) throw new HttpError(400, `Unable to pair round 2 (${r2.reason}).`);

  return {
    tool: "swiss-pairing",
    pairing: req.pairing,
    roundNo: 2,
    entrants,
    standings: r2Standings.map((s) => ({
      id: s.entrantId,
      rank: s.rank,
      name: nameOf.get(s.entrantId) ?? s.entrantId,
      score: s.score,
    })),
    pairings: r2.pairings.map((p, idx) => ({
      board: idx + 1,
      whiteId: p.home,
      blackId: p.away,
      whiteName: nameOf.get(p.home) ?? p.home,
      blackName: nameOf.get(p.away) ?? p.away,
      whiteScore: scores.get(p.home) ?? 0,
      blackScore: scores.get(p.away) ?? 0,
    })),
    byeName: r2.bye ? (nameOf.get(r2.bye) ?? null) : null,
    round1Results: normalizedOutcomes,
  };
}

export function drawAmericano(
  req: Extract<ToolDrawRequest, { tool: "americano-generator" }>,
): AmericanoDrawResult {
  const entrants = buildEntrants(req.entrants, req.shuffleSeed);
  const ids = entrants.map((e) => e.id);
  const nameOf = new Map(entrants.map((e) => [e.id, e.name]));
  const nameFor = (id: string) => nameOf.get(id) ?? id;
  const activeCourts = Math.min(req.courtCount, Math.floor(entrants.length / 4));

  if (req.variant === "americano") {
    const rawRounds = generateAmericano(ids, {
      courtCount: activeCourts,
      rounds: req.rounds,
      drawSeed: req.shuffleSeed,
    });
    const rounds: AmericanoDrawRound[] = rawRounds.map((r) => ({
      roundNo: r.roundNo,
      matches: r.matches.map((m) => ({
        id: m.id,
        court: m.court,
        team1: [nameFor(m.team1[0]), nameFor(m.team1[1])],
        team2: [nameFor(m.team2[0]), nameFor(m.team2[1])],
      })),
      byes: r.byes.map(nameFor),
      partnerRepeat: r.warnings.includes("partner_repeat"),
    }));
    const matchCount = rounds.reduce((acc, r) => acc + r.matches.length, 0);
    return {
      tool: "americano-generator",
      variant: "americano",
      courtCount: activeCourts,
      roundsRequested: req.rounds,
      entrants,
      rounds,
      matchCount,
    };
  }

  // Mexicano: Round 1 by seed order, plus an illustrative Round 2 sorted off sample Round 1 game points
  // (using average bye credit) so visitors see Mexicano's ranked partner pairing live.
  const seeds = new Map(entrants.map((e) => [e.id, e.seed]));
  const initialRows: AmericanoRow[] = entrants.map((e) => ({
    playerId: e.id,
    pointsWon: 0,
    pointsConceded: 0,
    matchesWon: 0,
    gamesPlayed: 0,
    byes: 0,
    rotation: 0,
  }));
  const r1 = drawMexicanoRound({
    roundNo: 1,
    courtCount: activeCourts,
    rows: initialRows,
    credit: "average",
    partnerHistory: [],
    drawSeed: req.shuffleSeed,
    seeds,
  });

  const drawnRounds = [r1];
  if (req.rounds >= 2) {
    const byId = new Map(initialRows.map((r) => [r.playerId, { ...r }]));
    const partnerHistory: [string, string][] = [];
    for (const m of r1.matches) {
      partnerHistory.push(m.team1, m.team2);
      const winPts = 21;
      const losePts = 16;
      for (const pid of m.team1) {
        const row = byId.get(pid)!;
        row.pointsWon += winPts;
        row.pointsConceded += losePts;
        row.matchesWon += 1;
        row.gamesPlayed += 1;
      }
      for (const pid of m.team2) {
        const row = byId.get(pid)!;
        row.pointsWon += losePts;
        row.pointsConceded += winPts;
        row.gamesPlayed += 1;
      }
    }
    for (const byeId of r1.byes) {
      const row = byId.get(byeId)!;
      row.byes += 1;
      row.rotation += 1;
    }
    const r2 = drawMexicanoRound({
      roundNo: 2,
      courtCount: activeCourts,
      rows: [...byId.values()],
      credit: "average",
      partnerHistory,
      drawSeed: req.shuffleSeed,
    });
    drawnRounds.push(r2);
  }

  const rounds: AmericanoDrawRound[] = drawnRounds.map((r) => ({
    roundNo: r.roundNo,
    matches: r.matches.map((m) => ({
      id: m.id,
      court: m.court,
      team1: [nameFor(m.team1[0]), nameFor(m.team1[1])],
      team2: [nameFor(m.team2[0]), nameFor(m.team2[1])],
    })),
    byes: r.byes.map(nameFor),
    partnerRepeat: r.warnings.includes("partner_repeat"),
  }));
  const matchCount = rounds.reduce((acc, r) => acc + r.matches.length, 0);

  return {
    tool: "americano-generator",
    variant: "mexicano",
    courtCount: activeCourts,
    roundsRequested: Math.min(req.rounds, 2),
    entrants,
    rounds,
    matchCount,
  };
}

export function generateToolDraw(raw: unknown): ToolDrawResult {
  const req = toolDrawRequestSchema.parse(raw);
  switch (req.tool) {
    case "bracket-generator":
      return drawBracket(req);
    case "round-robin-generator":
      return drawRoundRobin(req);
    case "swiss-pairing":
      return drawSwiss(req);
    case "americano-generator":
      return drawAmericano(req);
  }
}

/** Opening SSR draw for a tool page. Never touches DB or network. */
export function initialToolDraw(
  tool: "bracket-generator" | "round-robin-generator" | "swiss-pairing" | "americano-generator",
): ToolDrawResult {
  const entrants = [...TOOL_CONFIG[tool].defaultEntrants];
  switch (tool) {
    case "bracket-generator":
      return drawBracket({
        tool,
        variant: "single",
        entrants,
        thirdPlace: false,
        bracketReset: true,
        shuffleSeed: 0,
      });
    case "round-robin-generator":
      return drawRoundRobin({
        tool,
        variant: "league",
        entrants,
        legs: 1,
        shuffleSeed: 0,
      });
    case "swiss-pairing":
      return drawSwiss({
        tool,
        pairing: "fold",
        entrants,
        roundNo: 1,
        round1Results: [],
        shuffleSeed: 0,
      });
    case "americano-generator":
      return drawAmericano({
        tool,
        variant: "americano",
        entrants,
        courtCount: 2,
        rounds: 7,
        shuffleSeed: 0,
      });
  }
}
