// Owner layout A (2026-12-08): a slide row carries the score as the TV scoreboard's parts (`lib/slide-score.ts`), never as the
// engine's headline string ("3 — 2 · 6–3 4–6 7–6(5) 2–6 7–6(9)" ran off the screen). The builder's own output over the engine's
// real fold, for both of its surfaces' rows: the fixtures slides and the bracket slide. A match in play is on the bracket slide only
// (the hall TV channel draws it from its own live read, not from a slide). (The shaping itself, every sport, is
// `lib/__tests__/slide-score.test.ts`.)
import { describe, expect, it } from "vitest";
import { foldMatchWithStoppage, outcomeOf, summaryOf, type EventEnvelope } from "@seazn/engine/core";
import { builtinModules } from "@seazn/engine/sports";
import { resolvePositions } from "@seazn/engine/sport";
import { defaultLineupPair, makeEnvelope } from "@seazn/engine/testkit";
import { msgFor } from "@/lib/messages-i18n";
import { buildPublicDivisionSlides, type FixtureSlideItem, type PublicSlideInput, type Slide } from "@/server/slideshow-data";
import { getDictionary } from "@/lib/i18n";
import { t } from "@/lib/i18n-runtime";

const tennis = builtinModules.find((m) => m.key === "tennis")!;

function played(events: { type: string; payload: unknown }[], variant: string) {
  const cfg = tennis.configSchema.parse(tennis.variants[variant]);
  const lineups = defaultLineupPair(tennis.positions);
  const envelopes: EventEnvelope[] = events.map((e, i) => makeEnvelope(i + 1, e));
  const folded = foldMatchWithStoppage(tennis as never, cfg as never, lineups, envelopes);
  return {
    home: lineups.home.entrantId,
    away: lineups.away.entrantId,
    summary: summaryOf(tennis as never, folded) as { headline: string },
    outcome: outcomeOf(tennis as never, folded),
  };
}

const set = (home: number, away: number, tb?: [number, number]) => ({
  type: "tennis.set_summary",
  payload: { home, away, ...(tb === undefined ? {} : { tb: { home: tb[0], away: tb[1] } }) },
});
const start = { type: "core.start", payload: {} };
const point = (by: "H" | "A") => ({ type: "tennis.point", payload: { by } });

const FIVE = played([start, set(6, 3), set(4, 6), set(7, 6, [7, 5]), set(2, 6), set(7, 6, [11, 9])], "grand-slam");
const LIVE = played([start, point("H"), point("A"), point("A"), point("A")], "tour");

const input = (locale?: string): PublicSlideInput => ({
  division: { id: "d1", name: "Open", sport_key: "tennis", module_version: tennis.version },
  stages: [{ id: "sk", kind: "knockout", name: "Cup" }],
  pools: [],
  standings: [],
  entrants: [
    { id: FIVE.home, display_name: "Kai Brandt", kind: "individual" },
    { id: FIVE.away, display_name: "Noor Haddad", kind: "individual" },
  ],
  fixtures: [
    { id: "k1", stage_id: "sk", round_no: 0, seq_in_round: 1, home_entrant_id: FIVE.home, away_entrant_id: FIVE.away, status: "decided", summary: FIVE.summary, outcome: FIVE.outcome },
    { id: "k2", stage_id: "sk", round_no: 0, seq_in_round: 2, home_entrant_id: LIVE.home, away_entrant_id: LIVE.away, status: "in_play", summary: LIVE.summary, outcome: LIVE.outcome },
    { id: "kf", stage_id: "sk", round_no: 1, seq_in_round: 1, home_entrant_id: null, away_entrant_id: null, status: "scheduled", summary: null },
  ],
  ...(locale === undefined ? {} : { orgLocale: locale }),
});

const rowsOf = (slides: Slide[]): FixtureSlideItem[] => slides.flatMap((s) => (s.kind === "fixtures" ? s.items : []));
const nodesOf = (slides: Slide[]) => slides.flatMap((s) => (s.kind === "bracket" ? s.fixtures : []));

const columnsOf = (score: FixtureSlideItem["score"]): [string, string][] => {
  if (score === null || score.kind !== "board") throw new Error(`not a scoreboard: ${JSON.stringify(score)}`);
  return score.columns.map((c) => [c.cells[0].value, c.cells[1].value]);
};

describe("a slide row's score is the scoreboard's parts, never the headline string", () => {
  it("premise: the engine's headline for the five sets is the long string the TV used to print", () => {
    expect(FIVE.summary.headline).toBe("3 — 2 · 6–3 4–6 7–6(5) 2–6 7–6(9)");
  });

  it("the finished match: sets won per side, one column per set, the winner named by side, on the row and the bracket node alike", async () => {
    const slides = await buildPublicDivisionSlides(input());
    const row = rowsOf(slides).find((r) => r.status === "decided")!;
    const node = nodesOf(slides).find((n) => n.id === "k1")!;
    let checked = 0;
    for (const [where, item] of [["row", row], ["node", node]] as const) {
      expect(columnsOf(item.score), where).toEqual([["6", "3"], ["4", "6"], ["7", "6"], ["2", "6"], ["7", "6"]]);
      expect(item.score, where).toMatchObject({ figures: [{ main: "3" }, { main: "2" }] });
      expect(item.winner, where).toBe(0);
      expect(JSON.stringify(item), `${where}: no headline string on the wire`).not.toContain("6–3");
      checked++;
    }
    expect(checked).toBe(2);
  });

  it("the live match, on its bracket node: the set in play and the game's points are live columns; nobody has won", async () => {
    const slides = await buildPublicDivisionSlides(input());
    expect(rowsOf(slides).filter((r) => r.status === "in_play"), "premise: a match in play is on no fixtures slide").toEqual([]);
    const node = nodesOf(slides).find((n) => n.id === "k2")!;
    expect(columnsOf(node.score)).toEqual([["0", "0"], ["15", "40"]]);
    expect(node.score).toMatchObject({ columns: [{ kind: "current" }, { kind: "points" }] });
    expect(node.winner).toBeUndefined();
  });

  it("an unplayed match carries no score and no winner", async () => {
    const slides = await buildPublicDivisionSlides(input());
    const row = rowsOf(slides).find((r) => r.status === "scheduled")!;
    expect([row.score, row.winner]).toEqual([null, undefined]);
    expect(nodesOf(slides).find((n) => n.id === "kf")!.score).toBeNull();
  });

  it("the advantage point is written in the org's words", async () => {
    const adv = played([start, point("H"), point("H"), point("H"), point("A"), point("A"), point("A"), point("H")], "tour");
    const base = input("fr");
    const slides = await buildPublicDivisionSlides({
      ...base,
      fixtures: base.fixtures.map((f) => (f.id === "k2" ? { ...f, summary: adv.summary } : f)),
    });
    const fr = await getDictionary("fr", "public");
    const word = t(fr, "matchCentre.level.advantage");
    expect(word, "premise: the key resolves").not.toContain("matchCentre.");
    expect(columnsOf(nodesOf(slides).find((n) => n.id === "k2")!.score).at(-1)).toEqual([word, "40"]);
  });
});

// ---- what decides a match outside its figures, on the wire in the org's words ---------------------------------------------

/** One decided or live match of `sport`, folded by the engine under `variant`, as the public builder's only fixture. */
async function oneRow(locale: string, key: string, variant: string, overrides: object, events: (ids: { home: string; away: string }) => { type: string; payload: unknown }[]) {
  const mod = builtinModules.find((m) => m.key === key)!;
  const cfg = mod.configSchema.parse({ ...(mod.variants[variant] as object), ...overrides });
  const lineups = defaultLineupPair(resolvePositions(mod as never, cfg as never));
  const ids = { home: lineups.home.entrantId, away: lineups.away.entrantId };
  const folded = foldMatchWithStoppage(mod as never, cfg as never, lineups, events(ids).map((e, i): EventEnvelope => makeEnvelope(i + 1, e)));
  const outcome = outcomeOf(mod as never, folded);
  const slides = await buildPublicDivisionSlides({
    division: { id: "d1", name: "Open", sport_key: key, module_version: mod.version },
    // A knockout of one: a decided match is on a results row AND on its node, a match in play on its node alone.
    stages: [{ id: "sk", kind: "knockout", name: "Final" }],
    pools: [],
    standings: [],
    entrants: [
      { id: ids.home, display_name: "Home Side", kind: "team" },
      { id: ids.away, display_name: "Away Side", kind: "team" },
    ],
    fixtures: [
      { id: "m1", stage_id: "sk", round_no: 0, seq_in_round: 1, home_entrant_id: ids.home, away_entrant_id: ids.away, status: outcome === null ? "in_play" : "decided", summary: summaryOf(mod as never, folded), outcome },
    ],
    orgLocale: locale,
  });
  const item = rowsOf(slides)[0] ?? nodesOf(slides).find((n) => n.id === "m1");
  if (item === undefined) throw new Error("the match is on neither a row nor a node");
  const score = item.score;
  if (score === null || score.kind !== "board") throw new Error(`not a scoreboard: ${JSON.stringify(score)}`);
  return score;
}

describe("what decides a match outside its figures reaches the board in the org's words", () => {
  it("a super over is a column labelled from the dictionary (4 locales)", async () => {
    const ball = (by: "A" | "H", n: number, bat: number) => ({
      type: "cricket.superover.ball",
      payload: { over: 0, ballInOver: n, striker: `${by}-p1`, nonStriker: `${by}-p2`, bowler: by === "A" ? "H-p9" : "A-p9", runs: { bat } },
    });
    let checked = 0;
    for (const locale of ["en", "es", "fr", "nl"]) {
      const score = await oneRow(locale, "cricket", "t20", { superOver: true }, ({ home }) => [
        { type: "cricket.toss", payload: { wonBy: home, elected: "bat" } },
        start,
        { type: "cricket.innings.summary", payload: { runs: 49, wickets: 3, legalBalls: 30 } },
        { type: "cricket.innings.summary", payload: { runs: 49, wickets: 4, legalBalls: 30 } },
        ...[4, 0, 0, 0, 0, 0].map((bat, i) => ball("A", i + 1, bat)),
        ball("H", 1, 6),
      ]);
      expect(score.columns.map((c) => [c.label, c.cells[0].value, c.cells[1].value, c.won]), locale).toEqual([[msgFor(locale as "en", "slideshow.col.superOver"), "6", "4", 0]]);
      expect(msgFor(locale as "en", "slideshow.col.superOver"), "premise: the key resolves").not.toContain("slideshow.");
      checked++;
    }
    expect(checked).toBe(4);
  });

  it("an ice hockey overtime win says OT, and a hockey quarter in play says which", async () => {
    const advance = (sport: string, to: string) => ({ type: `${sport}.period.advance`, payload: { to } });
    const goal = (by: string) => ({ type: "icehockey.goal", payload: { by } });
    const variantOf = (key: string) => Object.keys(builtinModules.find((m) => m.key === key)!.variants)[0]!;
    const overtime = await oneRow("fr", "icehockey", variantOf("icehockey"), {}, ({ home, away }) => [
      start, goal(home), goal(away), advance("icehockey", "P2"), advance("icehockey", "P3"), advance("icehockey", "FT"), goal(home),
    ]);
    const fr = await getDictionary("fr", "public");
    expect(overtime.tag).toBe(t(fr, "term.short.OT"));
    const quarter = await oneRow("en", "hockey", variantOf("hockey"), {}, () => [start, advance("hockey", "Q2")]);
    expect(quarter.tag).toBe("Q2");
  });

  it("a chess Armageddon is named in the org's words", async () => {
    const score = await oneRow("es", "boardgame", "classical", { tiebreak: true, tiebreakRungs: ["armageddon"] }, ({ home }) => [
      start,
      { type: "boardgame.result", payload: { winner: null, method: "agreement" } },
      { type: "boardgame.tiebreak", payload: { rung: "armageddon", black: home, result: "draw" } },
    ]);
    expect(score.tag).toBe(msgFor("es", "rules.field.tiebreakRungs.option.armageddon"));
  });
});
