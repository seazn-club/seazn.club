// Plan limits PR 4, D8b (walkthrough #290): the builder's example drew at most 64 entrants whatever the plan box said, because the use case
// cut `count` to 64 behind a route that already did. The route now holds the field to the first stage's own maximum; the draw takes
// the field it is given. Expected counts come from the engine: `roundRobinFixtureCount` for a league's lines, and `startLines` (the real
// generators' own count, `lib/format-max-entrants.ts`) for a knockout, never a figure typed here.
import { describe, expect, it } from "vitest";
import { roundRobinFixtureCount } from "@seazn/engine/scheduling";
import { previewDivisionFixtures } from "../stages";
import { startLines } from "@/lib/format-max-entrants";
import { buildTemplateStages } from "@/lib/format-templates";
import { openingKnobs } from "@/lib/division-builder/model";

const matchesOf = (phases: ReturnType<typeof previewDivisionFixtures>) => phases.flatMap((p) => p.sections).reduce((n, s) => n + s.matches.length, 0);
// The placeholder entrants are the A, B ... AA labels; a later round names its feeders ("Winner of R1·1"), which are not entrants.
const entrantsOf = (phases: ReturnType<typeof previewDivisionFixtures>) =>
  new Set(phases.flatMap((p) => p.sections).flatMap((s) => s.matches).flatMap((m) => [m.home, m.away]).filter((l) => /^[A-Z]+$/.test(l)));

describe("previewDivisionFixtures draws the field it is given (D8b)", () => {
  const league = buildTemplateStages("league", openingKnobs(16)).slice(0, 1);
  const knockout = buildTemplateStages("knockout", openingKnobs(16)).slice(0, 1);

  it("a league past 64 draws every line of its field: the engine's count, with every one of its entrants in it", () => {
    let checked = 0;
    for (const n of [64, 65, 100]) {
      const phases = previewDivisionFixtures(league as never, n);
      expect(matchesOf(phases), `league of ${n}`).toBe(roundRobinFixtureCount(n, 1));
      expect(entrantsOf(phases).size, `league of ${n}: every entrant plays`).toBe(n);
      checked++;
    }
    expect(checked).toBe(3);
  });

  it("a knockout past 64 draws its bracket: the generator's own line count at 128", () => {
    const stage = knockout[0]!;
    const phases = previewDivisionFixtures(knockout as never, 128);
    expect(matchesOf(phases)).toBe(startLines({ kind: stage.kind, config: stage.config }, 128));
    expect(entrantsOf(phases).size).toBe(128);
  });

  it("keeps its floor: a field under two, or one that is not a number, draws two", () => {
    for (const n of [0, 1, Number.NaN]) expect(entrantsOf(previewDivisionFixtures(league as never, n)).size, `${n}`).toBe(2);
  });
});
