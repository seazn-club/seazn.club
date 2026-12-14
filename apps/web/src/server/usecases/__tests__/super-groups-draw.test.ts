// Owner ruling (P1 G3): in Groups -> Super groups -> Knockout, two qualifiers from one first group never share a super group, so they
// do not play each other again there. Read off the placement the server runs - the engine's expansion and placement, then the setup
// draw (`generateForStage`) - over the builder's stages and the two catalog templates of the same shape. Sport-free: the draw reads no
// sport.
import { describe, expect, it } from "vitest";
import { expandSources, placeDescriptors } from "@seazn/engine/competition";
import { formatStagesFor } from "@/lib/division-builder/format-choice";
import type { StageDraft } from "@/lib/format-templates";
import { getTemplate } from "@/server/templates/catalog";
import { resolveTemplate } from "@/server/templates/resolve";
import { generateForStage, POOL_KEYS } from "../stages/generators";

/** The builder's range of first groups (the Pools box of this format). */
const FEWEST = 3;
const MOST = 26;

/** The super groups as the setup draw seats them: each as the first-group letters of its qualifiers. */
function superGroupsOf(groups: number, progression: NonNullable<StageDraft["progression"]>): string[][] {
  const pots = expandSources(progression.sources, () => ({ poolKeys: Array.from({ length: groups }, (_, i) => POOL_KEYS[i]!) }));
  const seats = placeDescriptors(pots, progression.placement, progression.map, "group").map(({ descriptor }, i) => {
    if (descriptor.kind !== "group_rank") throw new Error(`a super group seat is a group's ${descriptor.kind}`);
    return { id: `${descriptor.pool}${descriptor.rank}`, seed: i + 1, swiss_first_round: null };
  });
  const fixtures = generateForStage("super", "group", { legs: 1, pools: { count: 2 } }, seats, new Map([["A", "one"], ["B", "two"]]));
  return ["one", "two"].map((pool) =>
    [...new Set(fixtures.filter((f) => f.poolId === pool).flatMap((f) => [f.home, f.away]))].flatMap((id) => (id === null ? [] : [id[0]!])),
  );
}

/** Each super group holds `groups` qualifiers, no two from one first group. */
function expectApart(groups: number, progression: StageDraft["progression"], label: string) {
  const drawn = superGroupsOf(groups, progression!);
  expect(drawn.map((g) => g.length), `${label}: two equal super groups`).toEqual([groups, groups]);
  expect(drawn.map((g) => new Set(g).size), `${label}: no first group twice in a super group (${drawn.map((g) => g.join("")).join(" | ")})`).toEqual([groups, groups]);
}

describe("Super groups: group-mates are drawn apart", () => {
  it("for every group count the builder allows", () => {
    let checked = 0;
    for (let groups = FEWEST; groups <= MOST; groups++) {
      const knobs = { qualified: 4, swissRounds: 3, poolCount: 2, legs: 1, standingsCarry: "none" as const, thirdPlace: "shared" as const, bracketReset: true, superGroups: groups };
      const [first, second] = formatStagesFor("groups_super_ko", knobs, groups * 4);
      expect((first!.config.pools as { count: number }).count, "the premise: the typed group count is built").toBe(groups);
      expectApart(groups, second!.progression, `${groups} groups`);
      checked++;
    }
    console.info(`[super-groups draw] ${checked} group counts checked (${FEWEST}..${MOST})`);
    expect(checked).toBe(24);
  });

  it("in the catalog's super-groups at every offered field, and in t20-super8", () => {
    const superGroups = getTemplate("super-groups")!;
    const options = superGroups.divisions[0]!.entrantCountOptions!;
    const resolved = [
      ...options.map((entrantCount) => resolveTemplate(superGroups, { sportKey: "badminton", variantKey: "bwf", entrantKind: "individual", entrantCount })),
      resolveTemplate(getTemplate("t20-super8")!, undefined),
    ];
    let checked = 0;
    for (const r of resolved) {
      expect(r.ok).toBe(true);
      if (!r.ok) continue;
      const [first, second] = r.template.divisions[0]!.stages;
      expectApart(first!.groups!, second!.progression as StageDraft["progression"], `${first!.groups} groups`);
      checked++;
    }
    console.info(`[super-groups draw] ${checked} catalog fields checked`);
    expect(checked).toBe(options.length + 1);
  });
});
