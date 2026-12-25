import { test, expect, type APIRequestContext } from "@playwright/test";
import { apiJson, TAG, divisionPath, expectNoHorizontalScroll, screenshotAtWidths } from "./helpers";
import { challengeInPanel, ladderNames, offeredChallengers, opponentChoice, pickChallenger } from "./ladder-kit";

// The ladder console, with a player who has left.
//
// Two things no vitest in `apps/web` can see (`environment: "node"`, no DOM,
// and the panel's catch block only runs against a real response):
//
//  1. the challenge PICKERS must not offer a withdrawn player. `issueChallenge`
//     refuses her with a 422 LADDER_ENTRANT_WITHDRAWN, but a refusal is the
//     backstop for a ladder that changed between render and POST — a control
//     that offers a choice the server will reject is a dead end wearing a menu;
//  2. a refusal must reach the organiser as DICTIONARY copy, not the server's
//     own English prose. That is the whole point of the LADDER_* codes, and it
//     is provable in English alone: the copy and the wire message are different
//     sentences, so seeing the copy proves the resolver is wired. A unit test
//     can prove the resolver returns the right string and still leave the panel
//     rendering `err.message` — the inert-seam shape.
//
// Her ROW leaves the table and everybody below moves up (W7b, RB7-D24). Her
// open challenges are cancelled with no result, so the player at the other end
// is free at once (RB7-D26); reinstated, she joins at the bottom (RB7-D25).
const GENERIC_CONFIG = {
  resultMode: "score",
  allowDraws: true,
  points: { w: 3, d: 1, l: 0 },
  progressScore: false,
};

interface Rig {
  divisionId: string;
  stageId: string;
  order: string[];
  nameOf: Map<string, string>;
}

/** A 4-rung ladder, seated by a first real challenge so `config.ladder_order`
 *  exists the way a live ladder gets it. */
async function seedLadder(
  request: APIRequestContext,
  tag: string,
  opts: { rungs?: number; range?: number } = {},
): Promise<Rig> {
  const rungs = opts.rungs ?? 4;
  const range = opts.range ?? 3;
  const comp = await apiJson<{ id: string }>(request, "/api/v1/competitions", "POST", {
    ends_on: "2030-12-31",
    name: `Ladder Withdraw ${tag}`,
    visibility: "private",
  });
  expect(comp.status, JSON.stringify(comp.error)).toBe(201);

  const div = await apiJson<{ id: string }>(
    request,
    `/api/v1/competitions/${comp.data!.id}/divisions`,
    "POST",
    { name: "Club ladder", sport_key: "generic", variant_key: "score", config: GENERIC_CONFIG },
  );
  expect(div.status, JSON.stringify(div.error)).toBe(201);
  const divisionId = div.data!.id;

  const entrants = await apiJson<{ id: string; display_name: string }[]>(
    request,
    `/api/v1/divisions/${divisionId}/entrants`,
    "POST",
    Array.from({ length: rungs }, (_, i) => ({
      kind: "individual",
      display_name: `Rung ${i + 1}`,
      seed: i + 1,
    })),
  );
  expect(entrants.status, JSON.stringify(entrants.error)).toBe(201);

  const stages = await apiJson<{ id: string }[]>(
    request,
    `/api/v1/divisions/${divisionId}/stages`,
    "POST",
    [{ seq: 1, kind: "ladder", name: "Club ladder", config: { challengeRange: range } }],
  );
  expect(stages.status, JSON.stringify(stages.error)).toBe(201);
  const stageId = stages.data![0]!.id;

  const ids = entrants.data!.map((e) => e.id);
  const seated = await apiJson<{ ladder_order: string[] }>(
    request,
    `/api/v1/stages/${stageId}/challenges`,
    "POST",
    { challenger_id: ids[1]!, opponent_id: ids[0]! },
  );
  expect(seated.status, JSON.stringify(seated.error)).toBe(201);

  return {
    divisionId,
    stageId,
    order: seated.data!.ladder_order,
    nameOf: new Map(entrants.data!.map((e) => [e.id, e.display_name])),
  };
}

test("the ladder console does not offer a withdrawn player, and says so in dictionary copy", async ({
  page,
  request,
}, testInfo) => {
  const rig = await seedLadder(request, `${TAG}-ladder`);
  const url = await divisionPath(request, rig.divisionId, "?tab=fixtures");

  const departing = rig.order[2]!;
  const departingName = rig.nameOf.get(departing)!;

  // BEFORE: everyone is offered. Without this half the assertion below cannot
  // tell a working filter from a picker that was always empty.
  await page.goto(url);
  expect(await offeredChallengers(page)).toContain(departingName);
  expect(await pickChallenger(page, "Rung 4")).toContain(departingName);

  const withdrawn = await apiJson(request, `/api/v1/entrants/${departing}/withdraw`, "POST");
  expect(withdrawn.status, JSON.stringify(withdrawn.error)).toBeLessThan(300);

  await page.goto(url);
  // AFTER: gone from both pickers…
  // …with everyone else still offered (the top rung has nobody above it), and
  // off the ladder: rung 4 has moved up to 3.
  expect(await offeredChallengers(page)).toEqual(["Rung 2", "Rung 4"]);
  expect(await pickChallenger(page, "Rung 4")).toEqual(["Rung 1", "Rung 2"]);
  expect(await ladderNames(page, 3)).toEqual(["Rung 1", "Rung 2", "Rung 4"]);

  // The refusal an organiser CAN still reach: the ladder changed after the page
  // was drawn. The server's own message is "…so they cannot be challenged" after
  // "the player being challenged is away"; the panel says the dictionary's
  // sentence, then shows the ladder as it is now.
  await opponentChoice(page, "Rung 2").getByRole("radio").check();
  const away = await apiJson(request, `/api/v1/stages/${rig.stageId}/ladder/away`, "POST", { entrant_id: rig.order[1]!, away: true });
  expect(away.status, JSON.stringify(away.error)).toBe(200);
  await page.getByTestId("ladder-create-challenge").click();
  await expect(page.getByTestId("ladder-challenge-form").getByRole("alert")).toHaveText("The player being challenged is away, so they cannot be challenged.");
  await expect(opponentChoice(page, "Rung 2").getByRole("radio")).toBeDisabled();

  await screenshotAtWidths(page, testInfo, "ladder-withdrawn", [1280, 768, 320]);
  for (const width of [1280, 768, 320]) {
    await page.setViewportSize({ width, height: 900 });
    await expectNoHorizontalScroll(page);
  }
});


test("a challenge is legal once the rungs between have left, and the form offers just what is in reach", async ({
  page,
  request,
}, testInfo) => {
  // The owner's ruling of 2026-09-21, in the browser: reach is measured in
  // LIVE rungs. Seven rungs, a reach of two, and rungs 2 and 3 withdrawn — so
  // rung 5, four places from the top before they left, now stands two below it.
  // Rung 2's own open challenge on rung 1 is cancelled with her, or rung 1 would
  // still be at the one challenge a player may have received.
  //
  // This is the half no unit test can reach: the form, from the real field to
  // the match it makes.
  const rig = await seedLadder(request, `${TAG}-reach`, { rungs: 7, range: 2 });
  const url = await divisionPath(request, rig.divisionId, "?tab=fixtures");

  for (const gone of [rig.order[1]!, rig.order[2]!]) {
    const out = await apiJson(request, `/api/v1/entrants/${gone}/withdraw`, "POST");
    expect(out.status, JSON.stringify(out.error)).toBeLessThan(300);
  }

  await page.goto(url);
  expect(await ladderNames(page, 5)).toEqual(["Rung 1", "Rung 4", "Rung 5", "Rung 6", "Rung 7"]);

  // THREE live places up is still out of reach: rung 6 is offered the two above it, and not the top.
  expect(await pickChallenger(page, "Rung 6")).toEqual(["Rung 4", "Rung 5"]);

  await screenshotAtWidths(page, testInfo, "ladder-reach", [1280, 768, 320]);
  for (const width of [1280, 768, 320]) {
    await page.setViewportSize({ width, height: 900 });
    await expectNoHorizontalScroll(page);
  }
  await page.setViewportSize({ width: 1280, height: 900 });

  // TWO live places up, four when they were drawn: allowed under the ruling, refused before
  // it. The fixture is the witness. Poll, don't read once: the POST is still in
  // flight when the click returns (seen on CI, run 36093472811).
  await challengeInPanel(page, "Rung 5", "Rung 1");
  await expect
    .poll(
      async () => {
        const fixtures = await apiJson<{ home_entrant_id: string; away_entrant_id: string }[]>(
          request,
          `/api/v1/divisions/${rig.divisionId}/fixtures`,
        );
        expect(fixtures.status, JSON.stringify(fixtures.error)).toBe(200);
        return fixtures.data!.some(
          (f) => f.home_entrant_id === rig.order[4]! && f.away_entrant_id === rig.order[0]!,
        );
      },
      { message: "the live-legal challenge produced no fixture", timeout: 15_000 },
    )
    .toBe(true);
});
