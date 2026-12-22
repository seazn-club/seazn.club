// Match Day court card, Option A (owner rulings 2026-12-22): the live score each sport's card draws - each side's big figure, the
// mark beside a side (who serves, bats, breaks; chess's colours) and the ONE quiet line under the rows.
//
// Every expected value is read off the ENGINE's own fold of its recorded golden streams (`goldenCorpora`) - the summary's raw
// fields, read here by hand, never through the module under test - and every word off the real dictionaries through Match Day's own
// slice (`matchDayScoreDict`), so a key the slice does not carry fails here rather than printing a key name on a court. The serve
// mark's side is the engine's serve reader's (`setBasedServeContext`, the call the read model makes) or, for tennis, the summary's
// own `detail.serving`.
//
// The sport list is the engine's registry (`forEachSport`): a sport with no rule of its own fails the sweep, and each sweep says how
// many sports it checked (zero is a failure).
import { describe, expect, it } from "vitest";
import { foldMatchWithStoppage, initSquads, summaryOf, type EventEnvelope } from "@seazn/engine/core";
import { resolvePositions, type AnySportModule } from "@seazn/engine/sport";
import { builtinModules } from "@seazn/engine/sports";
import { setBasedServeContext, type SetBasedServeSource, type SetBasedState } from "@seazn/engine/sports/setbased";
import { defaultLineupPair, forEachSport, goldenCorpora } from "@seazn/engine/testkit";
import enUi from "@/dictionaries/en/ui.json";
import enPublic from "@/dictionaries/en/public.json";
import nlUi from "@/dictionaries/nl/ui.json";
import nlPublic from "@/dictionaries/nl/public.json";
import type { Dict } from "@/lib/i18n-constants";
import { t } from "@/lib/i18n-runtime";
import { GAME_UNIT_SPORTS } from "@/lib/public-site";
import { matchDayScoreDict } from "@/lib/match-day/score-dict";
import { CARD_RULES, courtCardScore, type CardWords } from "@/lib/match-day/court-card-score";

const ui = enUi as Dict;
const pub = matchDayScoreDict(enPublic as Dict);
const STARTED = "Started 12:20";
const WORDS: CardWords = { dict: ui, scoreDict: pub, started: STARTED };

interface Corpus {
  key: string;
  configs: Record<string, unknown>;
  streams: { config: string; events: { type: string; payload: unknown }[] }[];
}
type Summary = { headline: string; perSide: { entrantId: string; line: string }[]; detail?: Record<string, unknown> };
interface Moment {
  summary: Summary;
  /** The stream's config as the engine parsed it (its declarations: cricket's balls per over). */
  cfg: Record<string, unknown>;
  /** The engine's serve reader over the same prefix: who serves next (set kernels only). */
  serveReader: "home" | "away" | null;
}

const corpusOf = (key: string): Corpus =>
  goldenCorpora()
    .map(({ corpus }) => corpus as Corpus)
    .find((c) => c.key === key)!;
const moduleOf = (key: string): AnySportModule => builtinModules.find((m) => m.key === key) as AnySportModule;

/** Every prefix of every recorded stream of a sport, folded: the moments a court card can be drawn at, in corpus order. */
function* momentsOf(key: string): Generator<Moment> {
  const mod = moduleOf(key);
  for (const stream of corpusOf(key).streams) {
    const cfg = mod.configSchema.parse(stream.config in corpusOf(key).configs ? corpusOf(key).configs[stream.config] : {});
    const lineups = defaultLineupPair(resolvePositions(mod, cfg));
    for (let n = 1; n <= stream.events.length; n++) {
      const envelopes: EventEnvelope[] = stream.events.slice(0, n).map((e, i) => ({
        id: `e-${i}`,
        fixtureId: "f-golden",
        seq: i,
        type: e.type,
        payload: e.payload,
        recordedAt: new Date(Date.UTC(2026, 11, 22, 12, 0, i)).toISOString(),
        recordedBy: null,
      }));
      let folded;
      try {
        folded = foldMatchWithStoppage(mod, cfg, lineups, envelopes);
      } catch {
        continue; // a prefix the engine refuses (an event that needs a later one) is no moment
      }
      const reads = mod as Partial<SetBasedServeSource>;
      const serveReader =
        typeof reads.serveRotation === "object" && reads.serveRotation !== null && typeof reads.coarseEventType === "string"
          ? setBasedServeContext(
              mod as unknown as SetBasedServeSource,
              { ...(folded.state as SetBasedState), squads: (folded.state as SetBasedState).squads ?? initSquads(lineups) },
              envelopes,
            ).side
          : null;
      yield { summary: summaryOf(mod, folded) as unknown as Summary, serveReader, cfg: cfg as Record<string, unknown> };
    }
  }
}

/** The first recorded moment of `key` that `pick` accepts; a sport whose corpus holds none fails, by name. */
function momentOf(key: string, what: string, pick: (s: Summary, m: Moment) => boolean): Moment {
  for (const m of momentsOf(key)) if (pick(m.summary, m)) return m;
  throw new Error(`${key}: the golden corpus holds no moment where ${what}`);
}

type SetEntry = { home: number; away: number; closed: boolean };
const setsOf = (s: Summary): SetEntry[] => (s.detail?.sets as SetEntry[] | undefined) ?? [];
const lines = (s: Summary): [string, string] => [s.perSide[0]!.line, s.perSide[1]!.line];
const cardOf = (key: string, m: Moment, serving: "home" | "away" | null = null) =>
  courtCardScore({ sportKey: key, summary: m.summary, serving, homeId: "H", awayId: "A" }, WORDS);

// The moment each sport's card is drawn at, and what the card must say there - read off the engine's summary by hand.
const SPORT_CASES: Record<string, () => void> = {
  // Set kernels: the open set's points are the figures (the hall TV board's rule), the server's dot from the engine's serve reader,
  // and the quiet line is the unit and the games/sets won, then each finished one in play order.
  ...Object.fromEntries(
    ["badminton", "tabletennis", "volleyball"].map((key) => [
      key,
      () => {
        const m = momentOf(key, "a set is open with a point in it and one is finished, and the engine names the server", (s, mm) => {
          const sets = setsOf(s);
          const open = sets.find((x) => !x.closed);
          return open !== undefined && open.home + open.away > 0 && sets.some((x) => x.closed) && mm.serveReader !== null;
        });
        const sets = setsOf(m.summary);
        const open = sets.find((x) => !x.closed)!;
        const unit = t(pub, GAME_UNIT_SPORTS.has(key) ? "matchCentre.games" : "matchCentre.sets");
        const [wonH, wonA] = lines(m.summary);
        const card = cardOf(key, m, m.serveReader)!;
        expect(card.figures, key).toEqual([String(open.home), String(open.away)]);
        expect(card.marks, key).toEqual(m.serveReader === "home" ? ["serving", null] : [null, "serving"]);
        expect(card.line, key).toEqual([
          `${unit} ${wonH}–${wonA}`,
          sets.filter((x) => x.closed).map((x) => `${x.home}–${x.away}`).join(", "),
        ]);
      },
    ]),
  ),
  // Tennis: the game's points are the figures (an advantage call in the reader's word), the summary names its own server, and the
  // quiet line is the sets won and the games of the set in play (the TV's pill).
  tennis: () => {
    const m = momentOf("tennis", "a standard game is under way with an advantage called", (s) => {
      const d = s.detail ?? {};
      return d.gameKind === "standard" && typeof d.game === "string" && d.game.includes("Ad") && setsOf(s).some((x) => !x.closed);
    });
    const d = m.summary.detail as { game: string; games: { home: number; away: number }; serving: "home" | "away" };
    const advantage = t(pub, "matchCentre.level.advantage");
    const [ptsH, ptsA] = d.game.split("–").map((p) => (p === "Ad" ? advantage : p));
    const [wonH, wonA] = lines(m.summary);
    const card = cardOf("tennis", m)!;
    expect(card.figures).toEqual([ptsH, ptsA]);
    expect(card.marks).toEqual(d.serving === "home" ? ["serving", null] : [null, "serving"]);
    expect(card.line).toEqual([
      `${t(pub, "matchCentre.sets")} ${wonH}–${wonA}`,
      `${t(pub, "matchCentre.games")} ${d.games.home}–${d.games.away}`,
    ]);
  },
  // Cricket (mock ccl01): each side's runs and wickets are its figure - never the overs, which go on the quiet line - and the side
  // whose innings is open bats. The quiet line is "Over x.y" for the open innings, then in a chase "Need N": the target the engine
  // names (`detail.target`, a revised one), else the first innings' runs + 1. Both cases are read off the summary's own innings and
  // the config's balls per over, never off the engine's formatted line.
  cricket: () => {
    type Inn = { entrantId: string; runs: number; wickets: number; legalBalls: number; closed: boolean };
    const innsOf = (s: Summary) => (s.detail?.innings as Inn[] | undefined) ?? [];
    // A side's figure, as the scorebook writes it: runs/wickets; picked below where no side is all out (that drops the wickets).
    const fig = (i: Inn) => `${i.runs}/${i.wickets}`;
    const oversOf = (m: Moment, i: Inn) => {
      const bpo = m.cfg.ballsPerOver as number;
      expect(bpo, "premise: the config declares its balls per over").toBeGreaterThan(0);
      const rem = i.legalBalls % bpo;
      return `${Math.floor(i.legalBalls / bpo)}${rem === 0 ? "" : `.${rem}`}`;
    };
    const sideOf = (id: string) => (id === "H" ? 0 : 1);

    // The chase: the first innings closed, the second open with balls bowled and runs still needed.
    const chase = momentOf("cricket", "a chase is under way with runs still needed and nobody all out", (s) => {
      const inns = innsOf(s);
      if (inns.length !== 2 || !inns[0]!.closed || inns[1]!.closed || inns[1]!.legalBalls === 0) return false;
      const target = typeof s.detail?.target === "number" ? (s.detail.target as number) : inns[0]!.runs + 1;
      return target - inns[1]!.runs > 0 && inns.every((i) => i.wickets < 9);
    });
    const [first, second] = innsOf(chase.summary) as [Inn, Inn];
    const target = typeof chase.summary.detail!.target === "number" ? (chase.summary.detail!.target as number) : first.runs + 1;
    const figures: [string, string] = ["", ""];
    figures[sideOf(first.entrantId)] = fig(first);
    figures[sideOf(second.entrantId)] = fig(second);
    const card = cardOf("cricket", chase)!;
    expect(card.figures).toEqual(figures);
    for (const f of card.figures!) expect(f, "the overs never sit in the figure").not.toMatch(/\(/);
    expect(card.marks).toEqual(second.entrantId === "H" ? ["batting", null] : [null, "batting"]);
    expect(card.line).toEqual([t(ui, "matchDay.live.over", { overs: oversOf(chase, second) }), t(ui, "matchDay.live.need", { runs: target - second.runs })]);

    // The first innings: its side's runs and wickets, the other side's engine mark for "not batted yet", the over - and no Need.
    const opening = momentOf("cricket", "the first innings is open with balls bowled", (s) => {
      const inns = innsOf(s);
      return inns.length === 1 && !inns[0]!.closed && inns[0]!.legalBalls > 0 && inns[0]!.wickets < 9;
    });
    const [only] = innsOf(opening.summary) as [Inn];
    const card1 = cardOf("cricket", opening)!;
    const other = 1 - sideOf(only.entrantId);
    expect(card1.figures![sideOf(only.entrantId)]).toBe(fig(only));
    expect(card1.figures![other]).toBe(lines(opening.summary)[other]);
    expect(card1.line).toEqual([t(ui, "matchDay.live.over", { overs: oversOf(opening, only) })]);
  },
  // Goal sports: the goals are the figures, no mark, and the quiet line is the period in play in the public scoreboard's own words
  // (`term.<phase>`): the kernel's `detail.phase`, else football's open period (the last of its list).
  ...Object.fromEntries(
    ["football", "hockey", "icehockey"].map((key) => [
      key,
      () => {
        const m = momentOf(key, "a later period is in play", (s) => {
          const periods = (s.detail?.periods as { phase: string }[] | undefined) ?? [];
          const phase = s.detail?.phase;
          return periods.length >= 2 && (phase === undefined || (typeof phase === "string" && phase !== "SHOOTOUT" && phase !== "FT"));
        });
        const periods = m.summary.detail!.periods as { phase: string }[];
        const token = typeof m.summary.detail!.phase === "string" ? (m.summary.detail!.phase as string) : periods.at(-1)!.phase;
        const card = cardOf(key, m)!;
        expect(card.figures, key).toEqual(lines(m.summary));
        expect(card.marks, key).toEqual([null, null]);
        expect(card.line, key).toEqual([t(pub, `term.${token}`)]);
        expect(card.line[0], `${key}: a period word, never the raw token`).not.toBe(token);
      },
    ]),
  ),
  // Carrom: the open game's points are the figures, the breaker of the board in play carries the mark, and the quiet line is the
  // games won, then which game and which board are being played (counted off the summary's own lists).
  carrom: () => {
    const m = momentOf("carrom", "a game is open with a board played and an earlier game won", (s) => {
      const games = (s.detail?.games as { winner: string | null; boards: unknown[] }[] | undefined) ?? [];
      const open = games.find((g) => g.winner === null);
      return open !== undefined && open.boards.length > 0 && games.some((g) => g.winner !== null) && typeof s.detail?.breaker === "string";
    });
    const d = m.summary.detail as { games: { winner: string | null; score: { home: number; away: number }; boards: unknown[] }[]; breaker: string };
    const open = d.games.find((g) => g.winner === null)!;
    const won = (id: string) => d.games.filter((g) => g.winner === id).length;
    const card = cardOf("carrom", m)!;
    expect(card.figures).toEqual([String(open.score.home), String(open.score.away)]);
    expect(card.marks).toEqual(d.breaker === "H" ? ["breaks", null] : [null, "breaks"]);
    expect(card.line).toEqual([
      `${t(pub, "matchCentre.games")} ${won("H")}–${won("A")}`,
      t(pub, "matchCentre.col.game", { n: d.games.indexOf(open) + 1 }),
      t(ui, "matchDay.live.board", { n: open.boards.length + 1 }),
    ]);
  },
  // Chess over the board: the engine's line is "vs" until the result, so nothing is counted; each row says its colour (home is White
  // when `colorOfHome` is "W") and the quiet line says when it started and that there is no score until the result.
  boardgame: () => {
    const m = momentOf("boardgame", "a game is in play with its colours recorded", (s) => s.headline === "vs" && typeof s.detail?.colorOfHome === "string");
    const homeWhite = m.summary.detail!.colorOfHome === "W";
    const card = cardOf("boardgame", m)!;
    expect(card.figures).toBeNull();
    expect(card.marks).toEqual(homeWhite ? ["white", "black"] : ["black", "white"]);
    expect(card.line).toEqual([STARTED, t(ui, "matchDay.live.noScoreUntilResult")]);
  },
  // Other: the running tally is each side's own line, and the quiet line is when it started.
  generic: () => {
    const m = momentOf("generic", "a tally is running", (s) => s.perSide.every((p) => /^\d+$/.test(p.line)) && s.perSide.some((p) => p.line !== "0"));
    const card = cardOf("generic", m)!;
    expect(card.figures).toEqual(lines(m.summary));
    expect(card.marks).toEqual([null, null]);
    expect(card.line).toEqual([STARTED]);
  },
};

describe("courtCardScore: each sport's card, from the engine's own fold", () => {
  it("every sport in the engine's registry has a rule of its own and its card reads as the engine's summary says", () => {
    const checked: string[] = [];
    const visited = forEachSport(({ module }) => {
      expect(Object.hasOwn(CARD_RULES, module.key), `${module.key}: no card rule of its own`).toBe(true);
      const run = SPORT_CASES[module.key];
      expect(run, `${module.key}: no case in this test`).toBeDefined();
      run!();
      checked.push(module.key);
    });
    console.log(`court card: ${checked.length} sports checked (${checked.join(", ")})`);
    expect(visited).toBeGreaterThan(0);
    expect(checked).toHaveLength(visited);
  }, 180_000); // folds every prefix of every golden stream: about 40 s on a loaded machine

  it("a set sport between games: the figures are the games won and the line drops the count (the TV board's rule)", () => {
    // One sport stands for the set kernel here: the rule is the kernel's, and the sweep above already ran all three mid-set.
    const m = momentOf("badminton", "a game has just finished and none is open", (s) => {
      const sets = setsOf(s);
      return sets.length > 0 && sets.every((x) => x.closed);
    });
    const sets = setsOf(m.summary);
    const card = cardOf("badminton", m)!;
    expect(card.figures).toEqual(lines(m.summary));
    expect(card.line).toEqual([sets.map((x) => `${x.home}–${x.away}`).join(", ")]);
  });

  it("no summary, or one with no headline yet: no score to draw (the card says so in its own words)", () => {
    let checked = 0;
    for (const key of Object.keys(CARD_RULES)) {
      expect(courtCardScore({ sportKey: key, summary: null, serving: null, homeId: "H", awayId: "A" }, WORDS), key).toBeNull();
      expect(courtCardScore({ sportKey: key, summary: { headline: "", perSide: [] }, serving: null, homeId: "H", awayId: "A" }, WORDS), key).toBeNull();
      checked++;
    }
    expect(checked).toBeGreaterThan(0);
  });

  it("a sport the table does not know reads as Other: its engine lines and when it started, never a crash", () => {
    const summary = { headline: "7 — 4", perSide: [{ entrantId: "H", line: "7" }, { entrantId: "A", line: "4" }] };
    expect(courtCardScore({ sportKey: "petanque", summary, serving: null, homeId: "H", awayId: "A" }, WORDS)).toEqual({
      figures: ["7", "4"],
      marks: [null, null],
      line: [STARTED],
    });
  });

  it("the quiet line is in the reader's language: a Dutch period word and a Dutch unit", () => {
    const nlWords: CardWords = { dict: nlUi as Dict, scoreDict: matchDayScoreDict(nlPublic as Dict), started: null };
    const hockey = momentOf("hockey", "a quarter after the first is in play", (s) => typeof s.detail?.phase === "string" && s.detail.phase !== "Q1" && s.detail.phase !== "SHOOTOUT" && s.detail.phase !== "FT");
    const phase = hockey.summary.detail!.phase as string;
    const card = courtCardScore({ sportKey: "hockey", summary: hockey.summary, serving: null, homeId: "H", awayId: "A" }, nlWords)!;
    expect(card.line).toEqual([t(nlPublic as Dict, `term.${phase}`)]);
    expect(card.line[0]).not.toBe(t(enPublic as Dict, `term.${phase}`));
  });
});
