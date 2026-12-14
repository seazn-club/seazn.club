// P1 group 3 (#1, #2): the groups-to-knockout rig the desktop spec (`start-knockout.spec.ts`) and the phone case
// (`mobile/progression-panel.spec.ts`) share. The knockout is NOT generated: its waiting matches are written by the press.
import { expect, type APIRequestContext } from "@playwright/test";
import { addEntrantsViaApi, apiJson } from "../helpers";

export interface GroupsToKnockout {
  divisionId: string;
  groupsId: string;
  knockoutId: string;
  /** The two group matches, one per group, and each one's home side. */
  matches: { id: string; home_entrant_id: string | null }[];
  /** entrant id -> display name */
  names: Map<string, string>;
}

/** Four entrants in two groups of two (one match each), the winner of each group into a `timing: "setup"` final. */
export async function seedGroupsToKnockout(request: APIRequestContext, tag: string): Promise<GroupsToKnockout> {
  const comp = await apiJson<{ id: string }>(request, "/api/v1/competitions", "POST", {
    ends_on: "2030-12-31",
    name: `Start KO ${tag}`,
    visibility: "private",
  });
  expect(comp.status, JSON.stringify(comp.error)).toBe(201);
  const div = await apiJson<{ id: string }>(request, `/api/v1/competitions/${comp.data!.id}/divisions`, "POST", {
    name: "Open",
    sport_key: "generic",
    variant_key: "score",
    config: { points: { w: 3, d: 1, l: 0 }, progressScore: false },
  });
  expect(div.status, JSON.stringify(div.error)).toBe(201);
  const divisionId = div.data!.id;
  const wanted = ["Start Ada", "Start Bo", "Start Cy", "Start Di"];
  const added = await addEntrantsViaApi(request, divisionId, wanted);
  expect(added.ids, "premise: four entrants").toHaveLength(4);

  const stages = await apiJson<{ id: string; kind: string }[]>(request, `/api/v1/divisions/${divisionId}/stages`, "POST", [
    { seq: 1, kind: "group", name: "Groups", config: { pools: { count: 2 } } },
    {
      seq: 2,
      kind: "knockout",
      name: "Knockout",
      config: {},
      progression: {
        sources: [{ stage: "previous", take: [{ kind: "topNPerGroup", n: 1 }] }],
        placement: "rank_order",
        timing: "setup",
      },
    },
  ]);
  expect(stages.status, JSON.stringify(stages.error)).toBeLessThan(300);
  const groupsId = stages.data!.find((s) => s.kind === "group")!.id;
  const knockoutId = stages.data!.find((s) => s.kind === "knockout")!.id;
  const gen = await apiJson<{ fixtures: { id: string; home_entrant_id: string | null }[] }>(
    request,
    `/api/v1/stages/${groupsId}/generate`,
    "POST",
  );
  expect(gen.data!.fixtures, "premise: one match a group").toHaveLength(2);
  expect((await apiJson(request, `/api/v1/divisions/${divisionId}/start`, "POST")).status).toBe(200);
  return {
    divisionId,
    groupsId,
    knockoutId,
    matches: gen.data!.fixtures,
    names: new Map(added.ids.map((id, i) => [id, wanted[i]!])),
  };
}
