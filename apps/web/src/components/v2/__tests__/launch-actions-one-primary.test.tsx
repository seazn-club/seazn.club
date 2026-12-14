// P1 G3 (#169): one primary button before the first match. With no match the stage's own Generate is the way in, so Start tournament
// waits for one; a ladder writes no matches, so it keeps Start. The kinds are the API's declared stage kinds, so a new one is swept too.
// single-sport (none): the rule reads the stage kind and whether a match exists, never a sport.
import { describe, expect, it, vi } from "vitest";
import { propsOf, renderIsland } from "@/components/__tests__/_hook-harness";
import { StageKind } from "@/server/api-v1/schemas/common";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/o/acme/c/champs/d/u12",
}));

import { LaunchActions } from "../launch-actions";

type LaunchProps = Parameters<typeof LaunchActions>[0];

const offersStart = (kind: string, fixturesExist: boolean): boolean => {
  const props: LaunchProps = {
    divisionId: "d1",
    orgSlug: "acme",
    compSlug: "champs",
    divSlug: "u12",
    status: "setup",
    canEdit: true,
    fixtures: [],
    fixturesExist,
    entrantNames: {},
    stages: [{ kind, progression: null, config: {} }],
    competitionStatus: "published",
    competitionVisibility: "public",
    viewerPlan: "community",
    activeEntrants: 4,
  };
  return renderIsland(LaunchActions, props)
    .tree()
    .some((node) => propsOf(node)["data-testid"] === "launch-start-division");
};

describe("Start tournament waits for the first match (#169)", () => {
  it("hidden with no matches for every first-stage kind except ladder", () => {
    let checked = 0;
    for (const kind of StageKind.options) {
      expect(offersStart(kind, false), kind).toBe(kind === "ladder");
      checked += 1;
    }
    console.log(`#169 no-match stage kinds checked: ${checked}`);
    expect(checked, "anti-vacuity").toBeGreaterThan(1);
  });

  it("shown once matches exist, for every first-stage kind", () => {
    let checked = 0;
    for (const kind of StageKind.options) {
      expect(offersStart(kind, true), kind).toBe(true);
      checked += 1;
    }
    console.log(`#169 with-match stage kinds checked: ${checked}`);
    expect(checked, "anti-vacuity").toBeGreaterThan(1);
  });
});
