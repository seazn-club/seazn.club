// W6 app PR B (Task 12, T6-a): W6B_SINGLE_MATCH - the double elimination row posted with its reset setting OFF ("single match", RB6-G1). The template
// row (the builder's bodies) is "reset if needed" and draws a `gf-reset`; this variant row posts `bracketReset: false`, so the product must store it off
// and draw NO `gf-reset` (RB6-G6: a reset that is not owed does not exist). Planned ONLY by `--set w1-driving --scenario W6B_SINGLE_MATCH` on the
// double elimination row of every sport (w6b-cells.ts).
//
// The script plays the row end to end, as LIFECYCLE does, over a field of eight, and carries the shared assertions that judge a bracket
// (built-as-posted - which holds the setting stored off against the body that posted it off - the fold, the results as posted, referenceBracketFinish - which now reads every drive's loser seat and the full order of places
// from the REFERENCE, T6-b and T6-h - the stage completed, the loop bounded, the lineups) plus its own: no
// `gf-reset` row exists.
import type { ObservedRun } from "../observed.ts";
import { singleMatchBodies, w6bField } from "../w6b-cells.ts";
import { assertion, builtAsPosted, foldParity, lineupsPut, loopBounded, referenceBracketFinish, resultsAsPosted, stageCompleted, type Item } from "./assertions.ts";
import { Recorder, playDivision, setUpDivision, snapshot } from "./common.ts";
import type { Scenario } from "./types.ts";

/** The id of the script's own check. */
export const SINGLE_MATCH_CHECK = "w6b-single-match-no-reset";

/** The script's own items, one per double elimination stage the run built: no `gf-reset` row was drawn (RB6-G6: a reset that is not owed does not
 *  exist). The other facts a single-match run holds are not restated here: `builtAsPosted` judges the stored `bracketReset` against the posted body
 *  key by key, and `stageCompleted` needs `gf` decided (the stage's terminal finals, read from the stored config). Nothing else reads the drawn
 *  fixtures against the setting. A run with no double elimination stage has no items, which `assertion` fails (R25). */
export function singleMatchItems(observed: ObservedRun): Item[] {
  return observed.stages.filter((s) => s.kind === "double_elim").map((s) => {
    const resets = s.fixtures.filter((f) => f.extKey === "gf-reset").length;
    return { ok: resets === 0, note: `stage ${s.seq}: single match drew ${resets} gf-reset row(s), none expected (RB6-G6)` };
  });
}

export const w6bSingleMatch: Scenario = {
  key: "W6B_SINGLE_MATCH",
  entrantCount: 8,
  canaryCheck: null,
  async run(ctx) {
    const rec = new Recorder();
    const setup = await setUpDivision(ctx, rec, w6bField(), { bodies: singleMatchBodies });
    const plays = await playDivision(ctx, rec, setup, {});
    const observed = await snapshot(ctx, rec, setup, plays, { configEdit: null, withdrawal: null });
    return {
      observed,
      events: rec.events,
      notes: rec.notes,
      assertions: [
        builtAsPosted(setup.built, observed),
        foldParity(rec),
        resultsAsPosted(rec, observed),
        referenceBracketFinish(rec, observed),
        stageCompleted(observed),
        loopBounded(rec, observed),
        lineupsPut(rec, setup),
        assertion(SINGLE_MATCH_CHECK, singleMatchItems(observed)),
      ],
    };
  },
};

export const w6bScenarios: Readonly<Partial<Record<"W6B_SINGLE_MATCH", Scenario>>> = Object.freeze({ W6B_SINGLE_MATCH: w6bSingleMatch });
