// A match idle for 24 hours (`in_play`, `live_stale`, #240) on the slide builders' wire: it is filed with the Results (never
// drawn as a live match), flagged `notFinished` for the screen to word, its score read as a STOPPED match (no live set, no live
// points), and counted as no result. The flag is the public view's `live_stale`, carried through `getPublicDivision`; the
// organiser builder asks the same rule in SQL (`slideshow-deck-db.test.ts`).
//
// Pure: no database. Every summary is the ENGINE's own fold of a recorded golden stream, in every registered sport, and the
// expected score of a stale match is the score reader's own reading of that summary as NOT in play (`slideScoreOf`, whose
// `inPlay: true` reading is the wrong answer this must differ from, in at least one sport).
import { describe, expect, it } from "vitest";
import { getDictionary } from "@/lib/i18n";
import { msgFor } from "@/lib/messages-i18n";
import { slideScoreOf, slideWords } from "@/lib/slide-score";
import { SPORTS, goldenMoments, type GoldenMoment } from "@/lib/score/__tests__/_golden";
import { RESULT_ROWS, buildPublicDivisionSlides, type PublicSlideInput, type Slide } from "@/server/slideshow-data";

type Fx = PublicSlideInput["fixtures"][number];

const HOME = "e-home";
const AWAY = "e-away";

const entrants = (home = HOME, away = AWAY): PublicSlideInput["entrants"] => [
  { id: home, display_name: "Kai Brandt", kind: "individual" },
  { id: away, display_name: "Noor Haddad", kind: "individual" },
];
const fixture = (id: string, o: Partial<Fx> & Pick<Fx, "stage_id" | "status">): Fx => ({
  id,
  round_no: 0,
  seq_in_round: 1,
  home_entrant_id: HOME,
  away_entrant_id: AWAY,
  summary: null,
  ...o,
});
const input = (
  fixtures: Fx[],
  o: { stages?: PublicSlideInput["stages"]; finishedAt?: ReadonlyMap<string, Date>; sport?: string; ids?: [string, string] } = {},
): PublicSlideInput => ({
  division: { id: "d1", name: "Open", sport_key: o.sport ?? "generic" },
  stages: o.stages ?? [{ id: "sl", kind: "league", name: "League" }],
  pools: [],
  standings: [],
  entrants: entrants(...(o.ids ?? [HOME, AWAY])),
  fixtures,
  ...(o.finishedAt === undefined ? {} : { finishedAt: o.finishedAt }),
});

const itemsOf = (slides: Slide[], scene: "results" | "upnext") =>
  slides.flatMap((s) => (s.kind === "fixtures" && s.scene === scene ? s.items : []));
const nodesOf = (slides: Slide[]) => slides.flatMap((s) => (s.kind === "bracket" ? s.fixtures : []));
const at = (minute: number) => new Date(Date.UTC(2026, 10, 7, 10, minute));

describe("a stale match on the Results turn", () => {
  it("the empty case first: no match at all, and only fresh in-play matches, put nothing on Results", async () => {
    expect(await buildPublicDivisionSlides(input([]))).toEqual([]);
    const fresh = [fixture("a", { stage_id: "sl", status: "in_play", live_stale: false }), fixture("b", { stage_id: "sl", status: "in_play", seq_in_round: 2 })];
    expect(itemsOf(await buildPublicDivisionSlides(input(fresh)), "results"), "live is on the live scene, not a slide").toEqual([]);
  });

  it("is listed once, flagged, still in_play on the wire, never as an up-next match", async () => {
    const slides = await buildPublicDivisionSlides(input([fixture("s", { stage_id: "sl", status: "in_play", live_stale: true })]));
    const results = itemsOf(slides, "results");
    expect(results).toHaveLength(1);
    expect(results[0]).toMatchObject({ status: "in_play", notFinished: true, home: "Kai Brandt", away: "Noor Haddad" });
    expect(itemsOf(slides, "upnext")).toEqual([]);
    // The pair: a decided match is a result and is not flagged.
    const decided = await buildPublicDivisionSlides(input([fixture("d", { stage_id: "sl", status: "decided" })]));
    expect(itemsOf(decided, "results")[0]!.notFinished, "a result is not 'not finished'").toBeUndefined();
  });

  it("files it with the results newest first by finish time, after the dated ones, and the cap keeps the five newest results", async () => {
    // Two results and a stale match: the stale one has no finish time, so it follows the dated ones.
    const finishedAt = new Map([["d1", at(10)], ["d2", at(20)]]);
    const few = [
      fixture("d1", { stage_id: "sl", status: "decided", seq_in_round: 1 }),
      fixture("s", { stage_id: "sl", status: "in_play", live_stale: true, seq_in_round: 2 }),
      fixture("d2", { stage_id: "sl", status: "decided", seq_in_round: 3 }),
    ];
    const ordered = itemsOf(await buildPublicDivisionSlides(input(few, { finishedAt })), "results");
    expect(ordered.map((i) => [i.status, i.notFinished ?? false])).toEqual([["decided", false], ["decided", false], ["in_play", true]]);

    // Five dated results fill the turn: the stale one is cut by the same cap as any other row.
    const many = Array.from({ length: RESULT_ROWS }, (_, i) => fixture(`r${i}`, { stage_id: "sl", status: "decided", seq_in_round: i + 10 }));
    const dates = new Map(many.map((f, i) => [f.id, at(i)] as const));
    const capped = itemsOf(await buildPublicDivisionSlides(input([...many, ...few.slice(1, 2)], { finishedAt: dates })), "results");
    expect(capped).toHaveLength(RESULT_ROWS);
    expect(capped.some((i) => i.notFinished), "the cap cuts it as it cuts any row").toBe(false);
  });

  it("is no result anywhere else: a flagged row that is not in play is just its own status, and a missing flag reads as live", async () => {
    // `live_stale` only means something on an in-play row (the view never sets it on another): the flag alone files nothing.
    const slides = await buildPublicDivisionSlides(input([fixture("x", { stage_id: "sl", status: "scheduled", live_stale: true })]));
    expect(itemsOf(slides, "results")).toEqual([]);
    expect(itemsOf(slides, "upnext")).toHaveLength(1);
    expect(itemsOf(slides, "upnext")[0]!.notFinished).toBeUndefined();
  });
});

describe("a stale match on the bracket", () => {
  const STAGES = [{ id: "sk", kind: "knockout", name: "Cup" }];
  const bracket = (fixtures: Fx[]) => input(fixtures, { stages: STAGES });

  it("is marked on its node and still in_play; its neighbour in play recently is not marked", async () => {
    const slides = await buildPublicDivisionSlides(
      bracket([
        fixture("k1", { stage_id: "sk", status: "in_play", live_stale: true }),
        fixture("k2", { stage_id: "sk", status: "in_play", live_stale: false, seq_in_round: 2 }),
        fixture("kf", { stage_id: "sk", status: "scheduled", round_no: 1, home_entrant_id: null, away_entrant_id: null }),
      ]),
    );
    const nodes = nodesOf(slides);
    const byId = new Map(nodes.map((n) => [n.id, n]));
    expect(nodes).toHaveLength(3);
    expect([byId.get("k1")!.status, byId.get("k1")!.notFinished]).toEqual(["in_play", true]);
    expect([byId.get("k2")!.status, byId.get("k2")!.notFinished]).toEqual(["in_play", undefined]);
    expect(byId.get("kf")!.notFinished).toBeUndefined();
    // Both also read: the stale one is on the Results turn, the live one is on no list.
    expect(itemsOf(slides, "results").map((i) => i.status)).toEqual(["in_play"]);
  });
});

describe("the score of a stale match, in every registered sport", () => {
  it("is read as a stopped match, and in at least one sport that differs from the live reading", async () => {
    const dict = await getDictionary("en", "public");
    const words = slideWords(dict, (k, v) => msgFor("en", k, v));
    let sports = 0;
    let moments = 0;
    let differs = 0;
    const withoutCorpus: string[] = [];
    for (const key of SPORTS) {
      // The latest moment of play (not decided) with a figure for each side: the summary the engine itself folded.
      const pick = goldenMoments(key)
        .filter((m: GoldenMoment) => !m.decided && m.summary.perSide?.length === 2)
        .at(-1);
      if (pick === undefined) {
        withoutCorpus.push(key);
        continue;
      }
      const [home, away] = pick.summary.perSide!.map((p) => p.entrantId) as [string, string];
      const summary = pick.summary as unknown as NonNullable<Fx["summary"]>;
      const slides = await buildPublicDivisionSlides(
        input(
          [
            fixture("L", { stage_id: "sl", status: "in_play", live_stale: true, summary, home_entrant_id: home, away_entrant_id: away }),
            fixture("k1", { stage_id: "sk", status: "in_play", live_stale: true, summary, home_entrant_id: home, away_entrant_id: away }),
            fixture("k2", { stage_id: "sk", status: "in_play", live_stale: false, summary, home_entrant_id: home, away_entrant_id: away, seq_in_round: 2 }),
            fixture("kf", { stage_id: "sk", status: "scheduled", round_no: 1, home_entrant_id: null, away_entrant_id: null }),
          ],
          { sport: key, ids: [home, away], stages: [{ id: "sl", kind: "league", name: "League" }, { id: "sk", kind: "knockout", name: "Cup" }] },
        ),
      );
      const reading = (inPlay: boolean) => slideScoreOf(summary, { homeId: home, awayId: away, inPlay, words, outcome: null });
      const stopped = JSON.stringify(reading(false));
      const live = JSON.stringify(reading(true));
      const node = (id: string) => nodesOf(slides).find((n) => n.id === id)!;
      expect(JSON.stringify(itemsOf(slides, "results")[0]!.score), `${key}: the Results row`).toBe(stopped);
      expect(JSON.stringify(node("k1").score), `${key}: the stale node`).toBe(stopped);
      expect(JSON.stringify(node("k2").score), `${key}: the live node keeps its live reading`).toBe(live);
      if (stopped !== live) differs++;
      sports++;
      moments++;
    }
    expect(sports + withoutCorpus.length, "every registered sport was either read or named as having no corpus").toBe(SPORTS.length);
    expect(sports, "anti-vacuity: sports read").toBeGreaterThan(0);
    expect(moments).toBe(sports);
    expect(differs, "anti-vacuity: the live reading differs from the stopped one in some sport").toBeGreaterThan(0);
  }, 120_000);
});
