// W7b PR 2: what is known of a match that stands as a player reported it. Every sport a final score can be typed for: each is composed by
// `finalScoreEvents` and folded by its own engine module. What may be shown is written here by hand.
import { describe, expect, it } from "vitest";
import { foldMatchWithStoppage } from "@seazn/engine/core";
import { builtinModules } from "@seazn/engine/sports";
import type { AnySportModule } from "@seazn/engine/sport";
import { finalScoreEvents, type FinalScoreInput } from "../final-score";
import { knownEvents, knownSummary, standsAsReported } from "../reported-score";

const MODULES = builtinModules as readonly AnySportModule[];
const SIDES = { home: "H", away: "A" };
const sets = (...rows: [number, number][]): FinalScoreInput => ({ kind: "sets", sets: rows.map(([home, away]) => ({ home, away })) });
const totals = (home: number, away: number): FinalScoreInput => ({ kind: "totals", home, away });

/** The event types left to show, and the top level facts of `summary.detail` that go. */
const SPORTS: { sport: string; variant: string; input: FinalScoreInput; left: string[]; gone: string[] }[] = [
  { sport: "football", variant: "11-a-side", input: totals(3, 1), left: ["core.start"], gone: ["periods"] },
  { sport: "hockey", variant: "fih-outdoor", input: totals(2, 1), left: ["core.start"], gone: ["periods"] },
  { sport: "icehockey", variant: "iihf", input: totals(3, 1), left: ["core.start"], gone: ["periods"] },
  { sport: "carrom", variant: "icf", input: sets([25, 14], [25, 18]), left: ["core.start"], gone: ["firstBreak"] },
  {
    sport: "cricket",
    variant: "t20",
    input: { kind: "innings", battedFirst: "away", innings: [{ runs: 120, wickets: 6, balls: 120 }, { runs: 121, wickets: 4, balls: 110 }] },
    left: ["core.start", "cricket.innings.summary", "cricket.innings.summary"],
    gone: [],
  },
  { sport: "badminton", variant: "bwf", input: sets([21, 18], [21, 19]), left: ["core.start", "badminton.game.summary", "badminton.game.summary"], gone: [] },
  { sport: "tabletennis", variant: "bo5", input: sets([11, 7], [11, 9], [11, 5]), left: ["core.start", ...Array(3).fill("tabletennis.game.summary")], gone: [] },
  { sport: "volleyball", variant: "indoor", input: sets([25, 20], [25, 18], [25, 22]), left: ["core.start", ...Array(3).fill("volleyball.set.summary")], gone: [] },
  { sport: "tennis", variant: "tour", input: sets([6, 4], [6, 3]), left: ["core.start", "tennis.set_summary", "tennis.set_summary"], gone: [] },
];

function played(sport: string, variant: string, input: FinalScoreInput) {
  const sportModule = MODULES.find((m) => m.key === sport)!;
  const cfg = sportModule.configSchema.parse((sportModule.variants as Record<string, unknown>)[variant] ?? {});
  const out = finalScoreEvents(sport, cfg, input, SIDES);
  if (!out.ok) throw new Error(`${sport}: ${out.reason}`);
  const events = out.events.map((e, i) => ({
    id: `e${i + 1}`, fixtureId: "f", seq: i + 1, type: e.type, payload: e.payload, recordedAt: "2026-12-28T10:00:00.000Z", recordedBy: null, voids_event_id: null as string | null,
  }));
  const { state } = foldMatchWithStoppage(sportModule, cfg, { home: { entrantId: "H", slots: [] }, away: { entrantId: "A", slots: [] } } as never, events as never);
  return { events, span: { from: 1, to: events.length }, summary: sportModule.summary(state) as { headline: string; perSide: unknown; detail: Record<string, unknown> } };
}

describe("a match that stands as a player reported it", () => {
  it.each(SPORTS)("$sport: the score stays, what was made up to carry it goes", ({ sport, variant, input, left, gone }) => {
    const { events, span, summary } = played(sport, variant, input);
    for (const key of gone) expect(summary.detail, "the engine does write it").toHaveProperty(key);

    expect(knownEvents(sport, span, events).map((e) => e.type)).toEqual(left);
    const known = knownSummary(sport, summary);
    expect(known).toMatchObject({ headline: summary.headline, perSide: summary.perSide });
    expect(Object.keys(summary.detail).filter((key) => !(key in known.detail))).toEqual(gone);
    // The table of games or sets is what the player typed.
    if (input.kind === "sets") {
      const rows = (known.detail.sets ?? known.detail.games) as { score?: object; boards?: unknown[] }[];
      expect(rows.map((r) => r.score ?? r)).toMatchObject(input.sets);
      expect(rows.flatMap((r) => r.boards ?? [])).toEqual([]);
    }
  });

  it("a toss the organiser recorded before the report is not made up", () => {
    const events = [{ seq: 1, type: "cricket.toss" }, { seq: 2, type: "core.start" }, { seq: 3, type: "cricket.innings.summary" }];
    expect(knownEvents("cricket", { from: 2, to: 3 }, events)).toEqual(events);
  });

  it("it is the organiser's match once an entry is taken back or added; making it final changes nothing", () => {
    const { events, span } = played("football", "11-a-side", totals(1, 0));
    const next = (type: string, voids_event_id: string | null = null) => [...events, { ...events[0]!, id: "later", seq: span.to + 1, type, voids_event_id }];
    expect(standsAsReported(span, events)).toBe(true);
    expect(standsAsReported(span, next("core.finalize"))).toBe(true);
    expect(standsAsReported(span, next("core.void", events.at(-1)!.id))).toBe(false);
    expect(standsAsReported(span, next("football.goal"))).toBe(false);
    expect(standsAsReported(span, [])).toBe(false);
  });
});
