// W7b PR 2: the final score a player types for a ladder match, turned into the engine's events (rulebook-W7-americano-mexicano-ladder.md RB7-D31).
//
// The matches are written through the scoring door itself (`appendEventInTx`) on a real ladder challenge, home = the challenger, with the cfg the
// server resolves for that match. Every expected winner and headline below is written by hand from the sport's rules, never read back from the
// module under test.
import { afterAll, describe, expect, it } from "vitest";
import { foldMatchWithStoppage, outcomeOf } from "@seazn/engine/core";
import { builtinModules } from "@seazn/engine/sports";
import type { AnySportModule } from "@seazn/engine/sport";
import { sql, withTenant } from "@/lib/db";
import { appendEventInTx } from "@/server/engine-db/append-event";
import { resolveFixtureCfg } from "@/server/engine-db/fixture-cfg";
import { seedBracket } from "@/server/engine-db/__tests__/helpers/seed-bracket";
import { finalScoreEvents, finalScoreForm, type FinalScoreEvent, type FinalScoreInput } from "../final-score";

const HAS_DB = !!process.env.DATABASE_URL;
const MODULES = builtinModules as readonly AnySportModule[];
const SIDES = { home: "challenger", away: "defender" };

afterAll(async () => {
  if (!HAS_DB) return;
  const g = globalThis as { _sql?: { end(): Promise<void> } };
  const c = g._sql;
  g._sql = undefined;
  await c?.end();
});

/** Score pairs as they are said, the challenger's first; a third pair is the tie-break of that set. */
const sets = (...rows: ([number, number] | [number, number, [number, number]])[]): FinalScoreInput => ({
  kind: "sets",
  sets: rows.map(([home, away, tb]) => ({ home, away, ...(tb === undefined ? {} : { tiebreak: { home: tb[0], away: tb[1] } }) })),
});
const totals = (home: number, away: number, shootout?: [number, number]): FinalScoreInput => ({
  kind: "totals",
  home,
  away,
  ...(shootout === undefined ? {} : { shootout: { home: shootout[0], away: shootout[1] } }),
});

interface Played {
  sport: string;
  variant: string;
  input: FinalScoreInput;
  won: "home" | "away" | "draw" | "tie";
  /** What the scoreboard shows, the challenger's score first (`summary.headline`). */
  headline: string;
}

/** One finished match of each sport. */
const DECIDED: Played[] = [
  { sport: "generic", variant: "score", input: totals(3, 1), won: "home", headline: "3 — 1" },
  { sport: "boardgame", variant: "classical", input: { kind: "winner", winner: "away" }, won: "away", headline: "0 — 1" },
  { sport: "badminton", variant: "bwf", input: sets([18, 21], [21, 19], [21, 19]), won: "home", headline: "2 — 1 · 18–21, 21–19, 21–19" },
  { sport: "tabletennis", variant: "bo5", input: sets([11, 7], [9, 11], [11, 9], [12, 10]), won: "home", headline: "3 — 1 · 11–7, 9–11, 11–9, 12–10" },
  { sport: "volleyball", variant: "indoor", input: sets([25, 20], [23, 25], [25, 18], [20, 25], [13, 15]), won: "away", headline: "2 — 3 · 25–20, 23–25, 25–18, 20–25, 13–15" },
  { sport: "tennis", variant: "tour", input: sets([6, 4], [6, 7, [5, 7]], [7, 5]), won: "home", headline: "2 — 1 · 6–4 6–7(5) 7–5" },
  { sport: "carrom", variant: "icf", input: sets([25, 14], [18, 25], [25, 20]), won: "home", headline: "2 — 1" },
  {
    sport: "cricket",
    variant: "t20",
    // The defender batted first and made 150; the challenger passed it with eight balls left.
    input: { kind: "innings", battedFirst: "away", innings: [{ runs: 150, wickets: 7, balls: 120 }, { runs: 151, wickets: 4, balls: 112 }] },
    won: "home",
    headline: "151/4 (18.4) — 150/7 (20)",
  },
  { sport: "football", variant: "11-a-side", input: totals(2, 1), won: "home", headline: "2 — 1" },
  { sport: "hockey", variant: "fih-outdoor", input: totals(1, 3), won: "away", headline: "1 — 3" },
  { sport: "icehockey", variant: "iihf", input: totals(4, 2), won: "home", headline: "4 — 2" },
];

/** Level matches: they stand where the sport's rules leave them level (RB7-D31), and go to the shoot-out where the rules have one. */
const LEVEL: Played[] = [
  { sport: "football", variant: "11-a-side", input: totals(1, 1), won: "draw", headline: "1 — 1" },
  { sport: "boardgame", variant: "classical", input: { kind: "winner", winner: null }, won: "draw", headline: "½ — ½" },
  {
    sport: "cricket",
    variant: "t20",
    input: { kind: "innings", battedFirst: "home", innings: [{ runs: 140, wickets: 6, balls: 120 }, { runs: 140, wickets: 9, balls: 120 }] },
    won: "tie",
    headline: "140/6 (20) — 140/9 (20)",
  },
  { sport: "hockey", variant: "fih-shootout", input: totals(2, 2, [3, 4]), won: "away", headline: "2 — 2 (SO 3–4)" },
];

/** The match as the server would write it: the cfg it resolves for the challenge, then every event through the scoring door, in one transaction. */
async function record({ sport, variant, input }: Pick<Played, "sport" | "variant" | "input">, toss?: { wonBy: "home" | "away"; elected: "bat" | "bowl" }) {
  const s = await seedBracket({ sport, variant, stageKind: "ladder", entrants: 2 });
  const fixtureId = s.fixtureIds[0]!;
  const [row] = await sql<{ home: string; away: string; division: unknown; kind: string; stage: unknown }[]>`
    select f.home_entrant_id as home, f.away_entrant_id as away, d.config as division, st.kind, st.config as stage
      from fixtures f join divisions d on d.id = f.division_id join stages st on st.id = f.stage_id where f.id = ${fixtureId}`;
  const sides = { home: row!.home, away: row!.away };
  const cfg = resolveFixtureCfg(
    { config_snapshot: null, rules_override: null },
    row!.division,
    { kind: row!.kind, config: row!.stage } as never,
    MODULES.find((m) => m.key === sport)!,
  );
  const recordedToss = toss && { wonBy: sides[toss.wonBy], elected: toss.elected };
  const made = finalScoreEvents(sport, cfg, input, sides, { recordedToss });
  if (!made.ok) throw new Error(`${sport}: refused as ${made.reason} (${String(made.at)})`);
  const ledger = [...(recordedToss ? [{ type: "cricket.toss", payload: recordedToss }] : []), ...made.events];
  const summary = await withTenant(s.auth.orgId, async (tx) => {
    let last: unknown = null;
    for (const [seq, event] of ledger.entries()) last = (await appendEventInTx(tx, s.auth.orgId, fixtureId, seq, event as never)).appended.summary;
    return last as { headline: string };
  });
  const [f] = await sql<{ status: string; outcome: { kind: string; winner?: string } }[]>`select status, outcome from fixtures where id = ${fixtureId}`;
  const side = f!.outcome.winner === sides.home ? "home" : f!.outcome.winner === sides.away ? "away" : f!.outcome.kind;
  return { status: f!.status, won: side, headline: summary.headline, types: made.events.map((e) => e.type) };
}

describe("W7b: a reported final score is recorded as a decided match", () => {
  it("covers every sport the engine ships", () => {
    expect(DECIDED.map((m) => m.sport).sort()).toEqual(MODULES.map((m) => m.key).sort());
    expect(DECIDED).toHaveLength(11);
  });

  for (const m of [...DECIDED, ...LEVEL])
    it.skipIf(!HAS_DB)(`${m.sport} ${m.variant}: ${JSON.stringify(m.input)} is ${m.won}`, async () => {
      const { status, won, headline } = await record(m);
      expect({ status, won, headline }).toEqual({ status: "decided", won: m.won, headline: m.headline });
    });
});

describe("W7b: a cricket match whose toss the organiser has recorded", () => {
  // The defender batted first and made 150; the challenger passed it.
  const chased: FinalScoreInput = { kind: "innings", battedFirst: "away", innings: [{ runs: 150, wickets: 7, balls: 120 }, { runs: 151, wickets: 4, balls: 112 }] };

  for (const toss of [{ wonBy: "away", elected: "bat" }, { wonBy: "home", elected: "bowl" }] as const)
    it.skipIf(!HAS_DB)(`the score goes on top of it, with no second toss (${toss.wonBy} won it and chose to ${toss.elected})`, async () => {
      const { status, won, headline, types } = await record({ sport: "cricket", variant: "t20", input: chased }, toss);
      expect({ status, won, headline }).toEqual({ status: "decided", won: "home", headline: "151/4 (18.4) — 150/7 (20)" });
      expect(types).toEqual(["core.start", "cricket.innings.summary", "cricket.innings.summary"]);
    });

  it("a report that puts the other side in first is refused, not credited to the wrong sides", () => {
    const say = (battedFirst: "home" | "away", wonBy: string, elected: "bat" | "bowl") =>
      finalScoreEvents("cricket", cfgOf("cricket", "t20"), { ...chased, battedFirst }, SIDES, { recordedToss: { wonBy, elected } });
    const other = { ok: false, reason: "toss_differs" };
    expect([say("home", SIDES.away, "bat"), say("home", SIDES.home, "bowl"), say("away", SIDES.home, "bat"), say("away", SIDES.away, "bowl")]).toEqual([other, other, other, other]);
    expect([say("away", SIDES.away, "bat").ok, say("home", SIDES.home, "bat").ok]).toEqual([true, true]);
  });
});

/** A sport's own format, with `over` laid on it. */
const cfgOf = (sport: string, variant: string, over: Record<string, unknown> = {}) => {
  const m = MODULES.find((x) => x.key === sport)!;
  return { ...(m.variants[variant] as Record<string, unknown>), ...over };
};

describe("W7b: the formats that end another way", () => {
  /** The match folded here from its events, as every reader of a stored match folds it. */
  const replay = (sport: string, cfg: unknown, events: FinalScoreEvent[]) => {
    const m = MODULES.find((x) => x.key === sport)!;
    const resolved = m.configSchema.parse(cfg);
    const lineups = { home: { entrantId: SIDES.home, slots: [] }, away: { entrantId: SIDES.away, slots: [] } };
    const ledger = events.map((e, i) => ({ id: `e${i}`, fixtureId: "f", seq: i + 1, ...e, recordedAt: "2026-12-27T10:00:00.000Z", recordedBy: null }));
    const folded = foldMatchWithStoppage(m, resolved, lineups, ledger, { strictFromSeq: 1 });
    const outcome = outcomeOf(m, folded);
    return { won: outcome?.kind === "win" ? outcome.winner : outcome?.kind, headline: m.summary(folded.state).headline, state: folded.state as Record<string, never> };
  };
  const formats: [name: string, sport: string, variant: string, over: Record<string, unknown>, input: FinalScoreInput, won: string, headline: string][] = [
    ["a winner alone", "generic", "win_loss", {}, { kind: "winner", winner: "away" }, SIDES.away, "L — W"],
    ["a fifth set's tie-break to ten", "tennis", "grand-slam", {}, sets([6, 4], [4, 6], [6, 3], [3, 6], [7, 6, [10, 8]]), SIDES.home, "3 — 2 · 6–4 4–6 6–3 3–6 7–6(8)"],
    ["short sets, a tie-break at 3-3 won by one", "tennis", "fast4", {}, sets([4, 3, [5, 4]], [4, 1]), SIDES.home, "2 — 0 · 4–3(4) 4–1"],
    ["a match tie-break for the third set", "tennis", "doubles-noad-mtb10", {}, sets([6, 4], [3, 6], [8, 10]), SIDES.away, "1 — 2 · 6–4 3–6 [8–10]"],
    ["four quarters", "football", "mini-soccer", {}, totals(2, 3), SIDES.away, "2 — 3"],
    ["extra time, then penalties past the first five", "football", "11-a-side", { extraTime: { enabled: true, halfMinutes: 15 }, shootout: true }, totals(1, 1, [6, 7]), SIDES.away, "1 — 1 (6–7 pens)"],
    // IIHF: the winner of the shoot-out is credited one more goal.
    ["overtime, then a shoot-out", "icehockey", "iihf", {}, totals(3, 3, [2, 1]), SIDES.home, "4 — 3 (GWS 2–1)"],
    ["tie-break shots, the second side opening", "icehockey", "iihf", {}, totals(0, 0, [6, 7]), SIDES.away, "0 — 1 (GWS 6–7)"],
    ["a second series, the other side opening", "hockey", "fih-shootout", {}, totals(0, 0, [8, 7]), SIDES.home, "0 — 0 (SO 8–7)"],
    ["overs of five balls", "cricket", "hundred", {}, { kind: "innings", battedFirst: "home", innings: [{ runs: 130, wickets: 10, balls: 97 }, { runs: 121, wickets: 8, balls: 100 }] }, SIDES.home, "130 (19.2) — 121/8 (20)"],
  ];
  for (const [name, sport, variant, over, input, won, headline] of formats)
    it(`${sport}: ${name}`, () => {
      const cfg = cfgOf(sport, variant, over);
      const made = finalScoreEvents(sport, cfg, input, SIDES);
      if (!made.ok) throw new Error(`refused as ${made.reason}`);
      const { won: by, headline: shown } = replay(sport, cfg, made.events);
      expect([by, shown]).toEqual([won, headline]);
    });

  it("carrom: the boards add up to every game typed, to 25, to 29, and in a game that eight boards ended", () => {
    const games = (variant: string, over: Record<string, unknown>, ...rows: [number, number][]) => {
      const cfg = cfgOf("carrom", variant, over);
      const made = finalScoreEvents("carrom", cfg, sets(...rows), SIDES);
      if (!made.ok) throw new Error(`refused as ${made.reason}`);
      const played = replay("carrom", cfg, made.events).state.games as { score: { home: number; away: number } }[];
      return played.map((g) => [g.score.home, g.score.away]);
    };
    expect(games("icf", {}, [25, 24], [0, 33], [18, 15])).toEqual([[25, 24], [0, 33], [18, 15]]);
    expect(games("club-29", {}, [29, 28], [28, 29], [37, 28])).toEqual([[29, 28], [28, 29], [37, 28]]);
    // Four boards of nine coins are 36 points at most: the 44 of a 24-20 game need the queen's too.
    expect(games("icf", { maxBoards: 4 }, [24, 20], [25, 0])).toEqual([[24, 20], [25, 0]]);
  });
});

describe("W7b: what a player is asked", () => {
  it("a racket sport asks a score for each game, the deciding one to its own target", () => {
    expect(finalScoreForm("volleyball", cfgOf("volleyball", "indoor"))).toMatchObject({ kind: "sets", unit: "set", bestOf: 5, draw: false });
    const form = finalScoreForm("volleyball", cfgOf("volleyball", "indoor"));
    expect(form?.kind === "sets" && form.sets.map((s) => s.target)).toEqual([25, 25, 25, 25, 15]);
  });

  it("tennis asks the tie-break points at 7-6, and a match tie-break for a deciding set that is one", () => {
    const form = finalScoreForm("tennis", cfgOf("tennis", "doubles-noad-mtb10"));
    expect(form?.kind === "sets" && form.sets.map((s) => [s.target, s.tiebreakAt, s.matchTiebreak])).toEqual([
      [6, 6, false],
      [6, 6, false],
      [10, null, true],
    ]);
  });

  it("a level score is offered where the rules leave a match level, and the shoot-out where they have one", () => {
    const ask = (sport: string, variant: string, over = {}) => {
      const f = finalScoreForm(sport, cfgOf(sport, variant, over));
      return f && [f.kind, f.draw, f.kind === "totals" && f.shootout];
    };
    expect(ask("football", "11-a-side")).toEqual(["totals", true, false]);
    expect(ask("football", "11-a-side", { shootout: true })).toEqual(["totals", false, true]);
    expect(ask("hockey", "fih-shootout")).toEqual(["totals", false, true]);
    expect(ask("generic", "win_loss")).toEqual(["winner", false, false]);
    expect(ask("boardgame", "classical", { tiebreak: true })).toEqual(["winner", false, false]);
    expect(ask("cricket", "t20")).toEqual(["innings", true, false]);
    expect(ask("cricket", "t20", { superOver: true, superOverStillTied: "shared" })).toEqual(["innings", false, false]);
  });

  it("a two-innings cricket match and an unknown sport have no final score to ask", () => {
    expect(finalScoreForm("cricket", cfgOf("cricket", "test"))).toBeNull();
    expect(finalScoreForm("curling", {})).toBeNull();
    expect(finalScoreEvents("curling", {}, totals(1, 0), SIDES)).toEqual({ ok: false, reason: "not_offered" });
  });
});

describe("W7b: a score that is not a finished match is refused with its reason", () => {
  const refusals: [name: string, sport: string, variant: string, over: Record<string, unknown>, input: FinalScoreInput, refusal: object][] = [
    ["one game of three", "badminton", "bwf", {}, sets([21, 10]), { reason: "unfinished" }],
    ["a third game after two wins", "badminton", "bwf", {}, sets([21, 10], [21, 10], [21, 10]), { reason: "too_many", at: 2 }],
    ["21-20, not two clear", "badminton", "bwf", {}, sets([21, 10], [21, 20]), { reason: "impossible_score", at: 1 }],
    ["7-6 without its tie-break", "tennis", "tour", {}, sets([7, 6], [6, 0]), { reason: "tiebreak_needed", at: 0 }],
    ["a carrom game short of 25 no eight boards add up to", "carrom", "icf", {}, sets([3, 0], [25, 0]), { reason: "impossible_score", at: 0 }],
    // ICF Laws 52, 54: 24 and a last board of nine coins; the queen pays nothing from 22 on.
    ["a carrom game to 34", "carrom", "icf", {}, sets([34, 0], [25, 0]), { reason: "impossible_score", at: 0 }],
    ["a level badminton game", "badminton", "bwf", {}, sets([21, 21], [21, 0]), { reason: "impossible_score", at: 0 }],
    ["level where a winner is needed", "generic", "score", { allowDraws: false }, totals(2, 2), { reason: "level_not_allowed" }],
    ["level with a super over to play", "cricket", "t20", { superOver: true }, LEVEL[2]!.input, { reason: "level_not_allowed" }],
    ["level with penalties to come", "football", "11-a-side", { shootout: true }, totals(0, 0), { reason: "shootout_needed" }],
    ["penalties nobody can win 5-0", "football", "11-a-side", { shootout: true }, totals(0, 0, [5, 0]), { reason: "impossible_score" }],
    ["penalties after a match that was won", "football", "11-a-side", { shootout: true }, totals(1, 0, [4, 3]), { reason: "impossible_score" }],
    ["eleven wickets", "cricket", "t20", {}, { kind: "innings", battedFirst: "home", innings: [{ runs: 9, wickets: 11, balls: 60 }, { runs: 10, wickets: 0, balls: 6 }] }, { reason: "impossible_score", at: 0 }],
    ["more goals than a match is taken to have", "hockey", "fih-outdoor", {}, totals(51, 0), { reason: "impossible_score" }],
    ["more penalties than a shoot-out is taken to have", "football", "11-a-side", { shootout: true }, totals(0, 0, [51, 50]), { reason: "impossible_score" }],
    ["more points than a match is taken to have", "generic", "score", {}, totals(501, 0), { reason: "impossible_score" }],
    ["a tie-break in a carrom game", "carrom", "icf", {}, sets([25, 0, [7, 5]], [25, 0]), { reason: "impossible_score", at: 0 }],
    ["another sport's shape", "tennis", "tour", {}, totals(2, 0), { reason: "wrong_shape" }],
  ];
  for (const [name, sport, variant, over, input, refusal] of refusals)
    it(`${sport}: ${name}`, () => {
      expect(finalScoreEvents(sport, cfgOf(sport, variant, over), input, SIDES)).toEqual({ ok: false, ...refusal });
    });

  it("an answer that is not a score at all", () => {
    for (const input of [null, {}, { kind: "totals", home: -1, away: 0 }, { kind: "totals", home: 1.5, away: 0 }])
      expect(finalScoreEvents("football", {}, input as never, SIDES)).toEqual({ ok: false, reason: "wrong_shape" });
  });
});
