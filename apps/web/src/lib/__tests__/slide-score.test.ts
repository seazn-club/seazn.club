// The slideshow's score as a TV scoreboard (owner layout A, 2026-12-08): one line per side, the match figure, then one column per
// set or game. `slideScoreOf` reads the ENGINE's structured summary (`perSide`, `detail.sets`, `detail.games`) and never its
// headline, so every expectation below comes from the engine's own fields or from its folded state — never from the shaping code
// and never from the headline. The sweep runs every sport the engine registers over its recorded golden streams.
import { foldMatchWithStoppage, outcomeOf, summaryOf, type EventEnvelope } from "@seazn/engine/core";
import { registry, resolvePositions, type AnySportModule } from "@seazn/engine/sport";
import { defaultLineupPair, makeEnvelope } from "@seazn/engine/testkit";
import { describe, expect, it } from "vitest";
import type { MatchDaySummary } from "@/lib/match-day/types";
import { slideScoreOf, type SlideColumn, type SlideScore, type SlideWords } from "@/lib/slide-score";
import { CORPORA, SPORTS, goldenMoments, liveSidesOf, type GoldenMoment } from "@/lib/score/__tests__/_golden";

type Raw = { home: number; away: number; closed: boolean; tb?: { home: number; away: number } };
type Game = { score: { home: number; away: number }; winner: string | null };
type Detail = { sets?: Raw[]; games?: Game[] | { home: number; away: number }; game?: string; gameKind?: string; superOver?: unknown; tiebreak?: { rung?: string; score?: string } };

/** The words a board is given, spelled out so a tag in an expectation says which word it asked for. */
const WORDS: SlideWords = { advantage: "Ad", superOver: "SO", phase: (token) => (token === "SHOOTOUT" ? "SO" : token), tiebreak: (rung) => rung ?? "tie-break" };
const outcomeIn = (state: unknown) => (state as { outcome?: unknown } | null)?.outcome ?? null;

const idsOf = (m: GoldenMoment): [string, string] => [m.summary.perSide![0]!.entrantId, m.summary.perSide![1]!.entrantId];
const shape = (m: GoldenMoment, inPlay = !m.decided): SlideScore | null => {
  const [homeId, awayId] = idsOf(m);
  return slideScoreOf(m.summary, { homeId, awayId, inPlay, words: WORDS, outcome: outcomeIn(m.state) });
};
const boardOf = (s: SlideScore | null) => {
  if (s === null || s.kind !== "board") throw new Error(`not a scoreboard: ${JSON.stringify(s)}`);
  return s;
};
const values = (c: SlideColumn): [string, string] => [c.cells[0].value, c.cells[1].value];

/** The engine's own table for a sport that scores in sets or games, in play order: `detail.sets` (the set and nested kernels) or
 *  `detail.games` (carrom, whose open game has no winner yet). Null for every other sport. */
function engineTable(m: GoldenMoment, ids: [string, string]): { home: number; away: number; closed: boolean; won: 0 | 1 | null; tb?: Raw["tb"] }[] | null {
  const d = (m.summary.detail ?? {}) as Detail;
  if (Array.isArray(d.sets) && d.sets.length > 0) {
    return d.sets.map((s) => ({ home: s.home, away: s.away, closed: s.closed, tb: s.tb, won: !s.closed ? null : s.home > s.away ? 0 : s.away > s.home ? 1 : null }));
  }
  if (Array.isArray(d.games) && d.games.length > 0) {
    return d.games.map((g) => ({ home: g.score.home, away: g.score.away, closed: g.winner !== null, won: g.winner === ids[0] ? 0 : g.winner === ids[1] ? 1 : null }));
  }
  return null;
}

/** What the engine says decides (or is deciding) a match outside the per-side figures and the set table, read from the engine's own
 *  HEADLINE (which the shaping never reads) and, for chess, from its tie-break record:
 *  cricket " · SO 9–8" / " · SO3 32–36"; the period sports " (OT)", " (GWS 2–1)" / " (SO 3–2)" and " · P2" / " · Q2". */
function outsideTheFigures(m: GoldenMoment, inPlay: boolean): { superOver: [string, string] | null; tag: string | undefined } {
  const headline = m.summary.headline ?? "";
  const over = / · SO\d* (\d+)–(\d+)$/.exec(headline);
  const shootout = / \((?:GWS|SO) \d+–\d+\)/.test(headline);
  const phase = / · ((?:[PQ]\d+|OT\d*))$/.exec(headline)?.[1];
  const tiebreak = (m.summary.detail as Detail | undefined)?.tiebreak;
  const rung = tiebreak === undefined ? undefined : (tiebreak.rung ?? (inPlay ? "tie-break" : undefined));
  return {
    superOver: over === null ? null : [over[1]!, over[2]!],
    tag: rung ?? (shootout ? "SO" : (phase ?? (headline.includes(" (OT)") ? "OT" : undefined))),
  };
}

describe("slideScoreOf — every registered sport's real engine output", () => {
  it("shapes every moment of every sport's recorded streams from the engine's structured fields (counted per sport, zero fails)", () => {
    const report: Record<string, { moments: number; columns: number; points: number; tiebreaks: number; notes: number; blank: number; deciders: number; tags: number }> = {};
    for (const key of SPORTS) {
      const r = (report[key] = { moments: 0, columns: 0, points: 0, tiebreaks: 0, notes: 0, blank: 0, deciders: 0, tags: 0 });
      for (const m of goldenMoments(key)) {
        const at = `${key} stream ${m.stream} @${m.events}`;
        const ids = idsOf(m);
        const lines = m.summary.perSide!.map((p) => p.line);
        const inPlay = !m.decided;
        const table = engineTable(m, ids);
        const got = shape(m);
        r.moments++;
        // The only moment with nothing to draw: the engine publishes no figure and no table (a chess game not yet decided).
        if (table === null && lines.every((l) => l === "")) {
          expect(got, `${at}: no figure published`).toBeNull();
          r.blank++;
          continue;
        }
        const board = boardOf(got);
        // The figures: the engine's per-side line. A sport with columns may carry the open game in brackets beside its figure
        // (carrom "1 (14)"), which the columns hold; every other sport's line is drawn whole, its bracket small.
        for (const i of [0, 1] as const) {
          const figure = board.figures![i];
          if (lines[i] === "") expect(figure.main, `${at}: an unpublished figure`).toBe("–");
          else if (table !== null) {
            expect(lines[i] === figure.main || lines[i]!.startsWith(`${figure.main} (`), `${at}: figure ${figure.main} of ${lines[i]}`).toBe(true);
            expect(figure.note, `${at}: the columns hold it`).toBeUndefined();
          } else {
            expect([figure.main, figure.note].filter((x) => x !== undefined).join(" "), `${at}: the engine's line, whole`).toBe(lines[i]);
            if (figure.note !== undefined) r.notes++;
          }
        }
        const outside = outsideTheFigures(m, inPlay);
        expect(board.tag, `${at}: the tag beside "${m.summary.headline}"`).toBe(outside.tag);
        if (outside.tag !== undefined) r.tags++;
        if (table === null) {
          // No set or game table: the only column such a match draws is a decider that is not in its figures.
          const deciders = board.columns.filter((c) => c.kind === "decider");
          expect(deciders, `${at}: no set or game table, so no other column`).toEqual(board.columns);
          if (outside.superOver !== null) {
            expect(deciders.map((c) => [c.label, values(c)]), `${at}: the super over of "${m.summary.headline}"`).toEqual([["SO", outside.superOver]]);
          }
          const score = (m.summary.detail as Detail | undefined)?.tiebreak?.score;
          if (score !== undefined && m.decided) expect(deciders.map((c) => values(c).sort()), `${at}: the tie-break score`).toEqual([score.split("–").sort()]);
          if (outside.superOver === null && score === undefined) expect(deciders, `${at}: nothing decides it outside the figures`).toEqual([]);
          r.deciders += deciders.length;
          continue;
        }
        // The columns: one per set or game of the engine's table (an untouched 0-0 open entry of a match that is over is nothing).
        const kept = table.filter((s) => s.closed || inPlay || s.home + s.away > 0);
        const tableColumns = board.columns.filter((c) => !(c.kind === "points" && typeof (m.summary.detail as Detail).game === "string" && (m.summary.detail as Detail).gameKind !== "matchTiebreak"));
        expect(tableColumns.map(values), `${at}: the engine's table`).toEqual(kept.map((s) => [String(s.home), String(s.away)]));
        expect(tableColumns.map((c) => c.won), `${at}: who took each`).toEqual(kept.map((s) => s.won));
        r.columns += tableColumns.length;
        // A tie-break: the loser's points beside the loser's games (ITF notation "7-6(5)").
        kept.forEach((s, i) => {
          const cells = tableColumns[i]!.cells;
          if (s.tb === undefined) {
            expect([cells[0].tiebreak, cells[1].tiebreak], at).toEqual([undefined, undefined]);
            return;
          }
          const loser = s.home > s.away ? 1 : 0;
          expect(cells[loser].tiebreak, `${at}: the loser's tie-break points`).toBe(String(Math.min(s.tb.home, s.tb.away)));
          expect(cells[1 - loser]!.tiebreak, at).toBeUndefined();
          r.tiebreaks++;
        });
        // The live level, read off the engine's folded STATE (`liveSidesOf`), never off the reader under test.
        const open = table.some((s) => !s.closed);
        const live = board.columns.filter((c) => c.kind !== "set");
        if (!inPlay || !open) {
          expect(live, `${at}: nothing live`).toEqual([]);
          continue;
        }
        const d = (m.summary.detail ?? {}) as Detail;
        if (typeof d.game === "string") {
          const sides = liveSidesOf(m)!;
          const points = board.columns.at(-1)!;
          expect([points.kind, values(points)], `${at}: tennis's game points`).toEqual(["points", sides]);
          if (d.gameKind !== "matchTiebreak") {
            const games = d.games as { home: number; away: number };
            expect([board.columns.at(-2)!.kind, values(board.columns.at(-2)!)], `${at}: the games of the set in play`).toEqual(["current", [String(games.home), String(games.away)]]);
          }
        } else {
          const last = board.columns.at(-1)!;
          expect(last.kind, `${at}: the open game is the live one`).toBe("points");
          if (Array.isArray(d.sets)) expect(values(last), `${at}: its points`).toEqual(liveSidesOf(m));
        }
        r.points++;
      }
    }
    console.table(report);
    const checked = Object.values(report).reduce((n, r) => n + r.moments, 0);
    expect(Object.keys(report).sort(), "every registered sport").toEqual([...SPORTS].sort());
    expect(SPORTS.length).toBeGreaterThanOrEqual(11);
    for (const key of SPORTS) {
      expect(CORPORA.some((c) => c.key === key), `${key} has a corpus`).toBe(true);
      expect(report[key]!.moments, `${key}: moments checked`).toBeGreaterThan(20);
    }
    expect(checked).toBeGreaterThan(1000);
    // The sweep reached each shape it claims to check.
    for (const key of ["badminton", "tabletennis", "volleyball", "tennis", "carrom"]) {
      expect(report[key]!.columns, `${key}: columns checked`).toBeGreaterThan(20);
      expect(report[key]!.points, `${key}: live levels checked`).toBeGreaterThan(5);
    }
    expect(report["tennis"]!.tiebreaks, "a tennis tie-break was checked").toBeGreaterThan(0);
    for (const key of ["football", "cricket", "boardgame", "generic", "hockey", "icehockey"]) expect(report[key]!.columns, `${key}: no set columns`).toBe(0);
    // The deciders and tags that live outside the figures were all reached.
    for (const key of ["cricket", "boardgame"]) expect(report[key]!.deciders, `${key}: decider columns checked`).toBeGreaterThan(0);
    for (const key of ["hockey", "icehockey", "boardgame"]) expect(report[key]!.tags, `${key}: tags checked`).toBeGreaterThan(0);
    for (const key of ["football", "generic", "carrom", "badminton", "tabletennis", "volleyball", "tennis", "cricket"]) expect(report[key]!.tags, `${key}: no tag`).toBe(0);
  });
});

// ---- The owner's own examples, folded by the engine -------------------------------------------------------------------------

const start = { type: "core.start", payload: {} };
const set = (home: number, away: number, tb?: [number, number]) => ({
  type: "tennis.set_summary",
  payload: { home, away, ...(tb === undefined ? {} : { tb: { home: tb[0], away: tb[1] } }) },
});
const point = (by: "H" | "A") => ({ type: "tennis.point", payload: { by } });
const times = (n: number, by: "H" | "A") => Array.from({ length: n }, () => point(by));

/** A tennis match folded from `events` under the engine's own variant: `tour` (best of three) or `grand-slam` (best of five, a
 *  ten-point tie-break in the fifth). */
function tennis(events: { type: string; payload: unknown }[], variant: "tour" | "grand-slam") {
  const mod = registry.latest("tennis") as AnySportModule;
  const cfg = mod.configSchema.parse(mod.variants[variant]);
  const lineups = defaultLineupPair(resolvePositions(mod, cfg));
  const envelopes: EventEnvelope[] = events.map((e, i) => makeEnvelope(i + 1, e));
  const folded = foldMatchWithStoppage(mod, cfg, lineups, envelopes);
  const summary = summaryOf(mod, folded) as MatchDaySummary;
  const [homeId, awayId] = summary.perSide!.map((p) => p.entrantId) as [string, string];
  return { summary, decided: outcomeOf(mod, folded) !== null, ids: { homeId, awayId } };
}

const cell = (c: SlideColumn, i: 0 | 1) => `${c.cells[i].value}${c.cells[i].tiebreak === undefined ? "" : `^${c.cells[i].tiebreak}`}`;
const rows = (s: SlideScore | null) => ([0, 1] as const).map((i) => [boardOf(s).figures![i].main, ...boardOf(s).columns.map((c) => cell(c, i))].join(" "));

describe("slideScoreOf — the owner's matches, folded by the engine", () => {
  it("a five-set match with two tie-breaks: 3 | 6 4 7 2 7 over 2 | 3 6 6^5 6 6^9, each set to its winner", () => {
    const m = tennis([start, set(6, 3), set(4, 6), set(7, 6, [7, 5]), set(2, 6), set(7, 6, [11, 9])], "grand-slam");
    expect(m.decided, "premise: the match is over").toBe(true);
    const score = slideScoreOf(m.summary, { ...m.ids, inPlay: false, words: WORDS });
    expect(rows(score)).toEqual(["3 6 4 7 2 7", "2 3 6 6^5 6 6^9"]);
    expect(boardOf(score).columns.map((c) => [c.kind, c.won])).toEqual([["set", 0], ["set", 1], ["set", 0], ["set", 1], ["set", 0]]);
  });

  it("a live game: sets 0-0, games 5-2 in the set in play, points 15-0, the two marked apart", () => {
    const game = (by: "H" | "A") => times(4, by);
    const m = tennis([start, ...game("H"), ...game("H"), ...game("A"), ...game("H"), ...game("A"), ...game("H"), ...game("H"), point("H")], "tour");
    expect(m.decided).toBe(false);
    const score = slideScoreOf(m.summary, { ...m.ids, inPlay: true, words: WORDS });
    expect(rows(score)).toEqual(["0 5 15", "0 2 0"]);
    expect(boardOf(score).columns.map((c) => c.kind)).toEqual(["current", "points"]);
  });

  it("advantage is the reader's word, not the engine's", () => {
    const m = tennis([start, ...times(3, "H"), ...times(3, "A"), point("H")], "tour");
    const score = slideScoreOf(m.summary, { ...m.ids, inPlay: true, words: { ...WORDS, advantage: "Av." } });
    expect(values(boardOf(score).columns.at(-1)!)).toEqual(["Av.", "40"]);
  });

  it("a fixture whose home entrant is the engine's AWAY side is drawn the other way round, figures, sets and tie-break alike", () => {
    const m = tennis([start, set(7, 6, [7, 5])], "tour");
    const straight = slideScoreOf(m.summary, { ...m.ids, inPlay: true, words: WORDS });
    const swapped = slideScoreOf(m.summary, { homeId: m.ids.awayId, awayId: m.ids.homeId, inPlay: true, words: WORDS });
    expect(rows(straight)).toEqual(["1 7", "0 6^5"]);
    expect(rows(swapped)).toEqual(["0 6^5", "1 7"]);
    expect(boardOf(swapped).columns[0]!.won).toBe(1);
  });
});

// ---- Deciders that live outside the figures, folded by the engine ------------------------------------------------------------

/** `events` folded under `sport`'s own variant with `overrides`, and the two entrant ids the engine used. */
function folded(sport: string, variant: string, overrides: object, events: (ids: { homeId: string; awayId: string }) => { type: string; payload: unknown }[]) {
  const mod = registry.latest(sport) as AnySportModule;
  const cfg = mod.configSchema.parse({ ...(mod.variants[variant] as object), ...overrides });
  const lineups = defaultLineupPair(resolvePositions(mod, cfg));
  const ids = { homeId: lineups.home.entrantId, awayId: lineups.away.entrantId };
  const out = foldMatchWithStoppage(mod, cfg, lineups, events(ids).map((e, i): EventEnvelope => makeEnvelope(i + 1, e)));
  const summary = summaryOf(mod, out) as MatchDaySummary;
  const outcome = outcomeOf(mod, out);
  return { summary, outcome, ids, shape: (inPlay = outcome === null, flipped = false) => slideScoreOf(summary, { homeId: flipped ? ids.awayId : ids.homeId, awayId: flipped ? ids.homeId : ids.awayId, inPlay, words: WORDS, outcome }) };
}

/** A tied T20 (49/3 and 49/4 in five overs each) taken to a super over: the side batting second bats first in it. */
function superOver(chase: number[]) {
  const ball = (by: "A" | "H", n: number, bat: number) => ({
    type: "cricket.superover.ball",
    payload: { over: 0, ballInOver: n, striker: `${by}-p1`, nonStriker: `${by}-p2`, bowler: by === "A" ? "H-p9" : "A-p9", runs: { bat } },
  });
  return folded("cricket", "t20", { superOver: true }, ({ homeId }) => [
    { type: "cricket.toss", payload: { wonBy: homeId, elected: "bat" } },
    start,
    { type: "cricket.innings.summary", payload: { runs: 49, wickets: 3, legalBalls: 30 } },
    { type: "cricket.innings.summary", payload: { runs: 49, wickets: 4, legalBalls: 30 } },
    // Even runs only, so the strike never changes. The away side scores 4 off its six balls.
    ...[4, 0, 0, 0, 0, 0].map((bat, i) => ball("A", i + 1, bat)),
    ...chase.map((bat, i) => ball("H", i + 1, bat)),
  ]);
}

describe("slideScoreOf — a super over is drawn as its own labelled column", () => {
  it("finished: 49/3 and 49/4 level, the super over 6 to 4, the winner's cell marked — flipped with the sides", () => {
    const m = superOver([6]);
    expect(m.outcome, "premise: the super over decided it").toMatchObject({ winner: m.ids.homeId, method: "super_over" });
    const straight = boardOf(m.shape());
    expect(straight.figures.map((f) => f.main)).toEqual(["49/3", "49/4"]);
    expect(straight.columns.map((c) => [c.kind, c.label, values(c), c.won])).toEqual([["decider", "SO", ["6", "4"], 0]]);
    const flipped = boardOf(m.shape(false, true));
    expect(flipped.columns.map((c) => [c.label, values(c), c.won])).toEqual([["SO", ["4", "6"], 1]]);
    expect(flipped.figures.map((f) => f.main)).toEqual(["49/4", "49/3"]);
  });

  it("live: the super over under way shows both sides' runs in it, nobody marked", () => {
    const m = superOver([2]);
    expect(m.outcome, "premise: still being played").toBeNull();
    expect(boardOf(m.shape()).columns.map((c) => [c.label, values(c), c.won])).toEqual([["SO", ["2", "4"], null]]);
  });
});

const drawnGame = { type: "boardgame.result", payload: { winner: null, method: "agreement" } };

describe("slideScoreOf — a chess tie-break is not two equal halves", () => {
  it("rapid with a score: the winner's part beside the winner, the rung named", () => {
    const m = folded("boardgame", "classical", { tiebreak: true }, ({ awayId }) => [
      start,
      drawnGame,
      { type: "boardgame.tiebreak", payload: { rung: "rapid", winner: awayId, score: "1½–½" } },
    ]);
    const board = boardOf(m.shape());
    expect(board.figures.map((f) => f.main), "premise: level on the board").toEqual(["½", "½"]);
    expect([board.tag, board.columns.map((c) => [c.kind, values(c), c.won])]).toEqual(["rapid", [["decider", ["½", "1½"], 1]]]);
    expect(boardOf(m.shape(false, true)).columns.map(values)).toEqual([["1½", "½"]]);
  });

  it("armageddon has no score: the rung alone, and no invented column", () => {
    const m = folded("boardgame", "classical", { tiebreak: true, tiebreakRungs: ["armageddon"] }, ({ homeId }) => [
      start,
      drawnGame,
      { type: "boardgame.tiebreak", payload: { rung: "armageddon", black: homeId, result: "draw" } },
    ]);
    expect(m.outcome, "premise: a drawn Armageddon is Black's").toMatchObject({ winner: m.ids.homeId });
    expect([boardOf(m.shape()).tag, boardOf(m.shape()).columns]).toEqual(["armageddon", []]);
  });

  it("while the tie-break is being played, the tag says so", () => {
    const m = folded("boardgame", "classical", { tiebreak: true }, () => [start, drawnGame]);
    expect([m.outcome, boardOf(m.shape()).tag]).toEqual([null, "tie-break"]);
  });
});

const advance = (sport: string, to: string) => ({ type: `${sport}.period.advance`, payload: { to } });
const goal = (sport: string, by: string) => ({ type: `${sport}.goal`, payload: { by } });

describe("slideScoreOf — hockey and ice hockey keep their overtime and live period", () => {
  it("live: the period or quarter in play is the tag", () => {
    let checked = 0;
    for (const [sport, to] of [["icehockey", "P2"], ["hockey", "Q2"], ["hockey", "Q3"]] as const) {
      const events = to === "Q3" ? [start, advance(sport, "Q2"), advance(sport, "Q3")] : [start, advance(sport, to)];
      const mod = registry.latest(sport) as AnySportModule;
      const m = folded(sport, Object.keys(mod.variants)[0]!, {}, () => events);
      expect(boardOf(m.shape()).tag, sport).toBe(to);
      checked++;
    }
    expect(checked).toBe(3);
  });

  it("an ice hockey overtime goal: OT once it is over, and not before overtime", () => {
    const mod = registry.latest("icehockey") as AnySportModule;
    const variant = Object.keys(mod.variants)[0]!;
    const level = ({ homeId, awayId }: { homeId: string; awayId: string }) => [start, goal("icehockey", homeId), goal("icehockey", awayId), advance("icehockey", "P2"), advance("icehockey", "P3"), advance("icehockey", "FT")];
    const live = folded("icehockey", variant, {}, level);
    expect((live.summary.detail as { phase: string }).phase, "premise: a level match goes to overtime at the end of P3").toBe("OT");
    expect(boardOf(live.shape()).tag, "overtime under way").toBe("OT");
    const won = folded("icehockey", variant, {}, (ids) => [...level(ids), goal("icehockey", ids.homeId)]);
    expect(won.outcome, "premise: an overtime win").toMatchObject({ method: "extra_time" });
    expect([boardOf(won.shape()).tag, boardOf(won.shape()).figures.map((f) => f.main)]).toEqual(["OT", ["2", "1"]]);
    const regulation = folded("icehockey", variant, {}, ({ homeId }) => [start, goal("icehockey", homeId), advance("icehockey", "P2"), advance("icehockey", "P3"), advance("icehockey", "FT")]);
    expect(regulation.outcome, "premise: won in regulation").toMatchObject({ method: "regulation" });
    expect(boardOf(regulation.shape()).tag).toBeUndefined();
  });
});

describe("slideScoreOf — a match stopped part way", () => {
  it("a retirement before a game of the set was won draws no empty column for it, but keeps the sets played", () => {
    const { awayId } = tennis([start], "tour").ids;
    const retired = { type: "core.forfeit", payload: { by: awayId, reason: "retired" } };
    let checked = 0;
    for (const [events, want] of [
      [[start, point("H"), retired], ["2", "0"]],
      [[start, set(6, 4), point("H"), retired], ["2 6", "0 4"]],
    ] as const) {
      const m = tennis([...events], "tour");
      const open = (m.summary.detail as Detail).sets!.at(-1)!;
      expect([open.home, open.away, open.closed], "premise: the engine keeps the untouched set open").toEqual([0, 0, false]);
      expect(rows(slideScoreOf(m.summary, { ...m.ids, inPlay: false, words: WORDS }))).toEqual(want);
      checked++;
    }
    expect(checked).toBe(2);
  });
});

describe("slideScoreOf — no structured data, or none to show", () => {
  const ctx = { homeId: "a", awayId: "b", inPlay: false, words: WORDS };

  it("empty case first: no summary, an empty object and an unplayed board game draw nothing", () => {
    let checked = 0;
    for (const summary of [null, undefined, "2-0", 7, {}, { headline: "" }, { headline: "vs" }, { headline: "vs", perSide: [{ entrantId: "a", line: "" }, { entrantId: "b", line: "" }] }]) {
      expect(slideScoreOf(summary, ctx), JSON.stringify(summary)).toBeNull();
      checked++;
    }
    expect(checked).toBe(8);
  });

  it("a headline with nothing structured beside it is kept as readable text, never dropped", () => {
    let checked = 0;
    for (const summary of [{ headline: "1–0" }, { headline: "1–0", perSide: [] }, { headline: "1–0", perSide: [{ entrantId: "a" }, null] }, { headline: "1–0", detail: { sets: [{ home: "x" }] } }]) {
      expect(slideScoreOf(summary, ctx), JSON.stringify(summary)).toEqual({ kind: "text", text: "1–0" });
      checked++;
    }
    expect(checked).toBe(4);
  });

  it("a table with a junk row is not drawn half: the figures alone", () => {
    const score = slideScoreOf({ headline: "1 — 0", perSide: [{ entrantId: "a", line: "1" }, { entrantId: "b", line: "0" }], detail: { sets: [{ home: 21, away: 15, closed: true }, { home: "?", away: 2 }] } }, ctx);
    expect(score).toEqual({ kind: "board", figures: [{ main: "1" }, { main: "0" }], columns: [] });
  });
});
