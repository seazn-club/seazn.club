// The Event Pass pitch on Plan & Billing (PR 6 Task 11, owner ruling B 2026-12-14): the lines a viewer is shown are the axes where the pass
// BEATS their plan, derived from `plan_entitlements` and never typed. The matrices below are fixtures shaped like the table; the expected
// axes and numbers come from the fixture's own cells, and the one English sentence is the addendum's (design 2026-12-14, section 2.7).
import { describe, expect, it } from "vitest";
import type { MatrixCell, MatrixData } from "@/lib/pricing-matrix";
import { passPitchAxes, passTicketLines, pitchLead, planCapsActiveCompetitions, type PitchAxis } from "@/lib/billing-pass-pitch";
import type { Dict } from "@/lib/i18n-constants";
import { t } from "@/lib/i18n-runtime";
import enUi from "@/dictionaries/en/ui.json";
import esUi from "@/dictionaries/es/ui.json";

const int = (n: number | null): MatrixCell => ({ bool_value: null, int_value: n });
const flag = (b: boolean): MatrixCell => ({ bool_value: b, int_value: null });

interface Figures {
  divisions: [pass: number, plan: number];
  entrants: [pass: number | null, plan: number | null];
  courts: [pass: number, plan: number];
  ownChannel: [pass: boolean, plan: boolean];
  feeBps: [pass: number, plan: number];
  credits: number;
}

/** A plan table slice with a pass column and a Pro column, one figure pair per axis (pass first). */
const matrixOf = (f: Figures): MatrixData => ({
  "divisions.per_competition.max": { event_pass: int(f.divisions[0]), pro: int(f.divisions[1]) },
  "entrants.per_division.max": { event_pass: int(f.entrants[0]), pro: int(f.entrants[1]) },
  "streaming.courts_at_once.max": { event_pass: int(f.courts[0]), pro: int(f.courts[1]) },
  "streaming.own_channel_free": { event_pass: flag(f.ownChannel[0]), pro: flag(f.ownChannel[1]) },
  "registration.fee_bps": { event_pass: int(f.feeBps[0]), pro: int(f.feeBps[1]) },
  "streaming.credits.monthly": { event_pass: int(f.credits), pro: int(f.credits + 90) },
});

/** The shape the addendum quotes: the pass beats Pro on all four axes. */
const ALL_FOUR: Figures = {
  divisions: [15, 10],
  entrants: [128, 64],
  courts: [8, 4],
  ownChannel: [true, false],
  feeBps: [250, 300],
  credits: 10,
};

const dictOf = (locale: "en" | "es"): Dict =>
  locale === "en" ? (enUi as unknown as Dict) : ({ ...enUi, ...esUi } as unknown as Dict);

describe("passPitchAxes", () => {
  it("names all four axes, in the order the sentence reads, each carrying the PASS's own figure", () => {
    const axes = passPitchAxes(matrixOf(ALL_FOUR), "event_pass", "pro");
    expect(axes).toEqual<PitchAxis[]>([
      { id: "size", divisions: ALL_FOUR.divisions[0], entrants: ALL_FOUR.entrants[0] },
      { id: "courts", n: ALL_FOUR.courts[0] },
      { id: "ownChannel" },
      { id: "fee", bps: ALL_FOUR.feeBps[0] },
    ]);
  });

  it("follows the cells: a different table gives different numbers, so nothing in the pitch is typed", () => {
    const other: Figures = { ...ALL_FOUR, divisions: [21, 12], entrants: [200, 80], courts: [9, 5], feeBps: [175, 290] };
    expect(passPitchAxes(matrixOf(other), "event_pass", "pro")).toEqual<PitchAxis[]>([
      { id: "size", divisions: 21, entrants: 200 },
      { id: "courts", n: 9 },
      { id: "ownChannel" },
      { id: "fee", bps: 175 },
    ]);
  });

  it("an axis where the pass does not beat the plan is left out; the size axis stays while either of its two cells is better", () => {
    const onlyEntrants: Figures = { ...ALL_FOUR, divisions: [10, 10], courts: [4, 4], ownChannel: [true, true], feeBps: [300, 300] };
    expect(passPitchAxes(matrixOf(onlyEntrants), "event_pass", "pro")).toEqual<PitchAxis[]>([
      { id: "size", divisions: 10, entrants: 128 },
    ]);
  });

  it("a pass that beats the plan nowhere has no axes (the empty case: the pitch is not drawn)", () => {
    const same: Figures = { ...ALL_FOUR, divisions: [10, 10], entrants: [64, 64], courts: [4, 4], ownChannel: [true, true], feeBps: [300, 300] };
    expect(passPitchAxes(matrixOf(same), "event_pass", "pro")).toEqual([]);
  });

  it("AI credits are never an axis, and a lower fee is the better one", () => {
    // The pass's credits row beats Pro's here on purpose: it must still not appear, and a fee that is HIGHER on the pass must not either.
    const m = matrixOf({ ...ALL_FOUR, feeBps: [400, 300] });
    m["ai.credits.monthly"] = { event_pass: int(999), pro: int(1) };
    expect(passPitchAxes(m, "event_pass", "pro").map((a) => a.id)).toEqual(["size", "courts", "ownChannel"]);
  });
});

describe("passTicketLines (the Community ticket)", () => {
  it("reads the pass's own size, own-channel and one-off credits cells", () => {
    expect(passTicketLines(matrixOf(ALL_FOUR), "event_pass")).toEqual({
      size: { divisions: 15, entrants: 128 },
      ownChannel: true,
      credits: 10,
    });
  });

  it("a cell it cannot read draws no line: no own-channel flag, no credits row", () => {
    const m = matrixOf(ALL_FOUR);
    delete m["streaming.own_channel_free"];
    delete m["streaming.credits.monthly"];
    expect(passTicketLines(m, "event_pass")).toEqual({ size: { divisions: 15, entrants: 128 }, ownChannel: false, credits: null });
  });
});

describe("pitchLead", () => {
  it("reads the addendum's sentence in English, the fee as 2.5%", () => {
    const axes = passPitchAxes(matrixOf(ALL_FOUR), "event_pass", "pro");
    expect(pitchLead(dictOf("en"), "en", axes)).toBe(
      "Bigger event coming up? Add a pass to one competition: 15 divisions × 128 teams or players, 8 courts streaming at once, unlimited streams to your own channel (YouTube) and a 2.5% registration fee.",
    );
  });

  it("joins with the language's own word: 'and' in English, 'y' in Spanish, and the fee takes its comma", () => {
    const axes = passPitchAxes(matrixOf(ALL_FOUR), "event_pass", "pro");
    const es = dictOf("es");
    const lead = pitchLead(es, "es", axes);
    // The last item follows " y " and no comma, and the fee takes Spanish's decimal comma (250 bps is 2,5).
    expect(lead.endsWith(` y ${t(es, "billing.pitch.fee", { fee: "2,5" })}.`)).toBe(true);
    expect(lead).not.toMatch(/[{}]/);
  });

  it("an entrants cell that is the format's own maximum says so instead of a number", () => {
    const m = matrixOf({ ...ALL_FOUR, entrants: [null, 64] });
    const axes = passPitchAxes(m, "event_pass", "pro");
    expect(pitchLead(dictOf("en"), "en", axes)).toContain("15 divisions, entrants up to the format's maximum");
  });
});

describe("planCapsActiveCompetitions: does the plan's own cell put a number on active competitions", () => {
  const table: MatrixData = { "competitions.max_active": { community: int(3), pro: int(null) } };

  it("a number is capped, NULL is not, and a cell the table does not hold is not claimed", () => {
    expect(planCapsActiveCompetitions(table, "community")).toBe(true);
    expect(planCapsActiveCompetitions(table, "pro")).toBe(false);
    expect(planCapsActiveCompetitions(table, "event_pass")).toBe(false);
    expect(planCapsActiveCompetitions(null, "community")).toBe(false);
  });
});
