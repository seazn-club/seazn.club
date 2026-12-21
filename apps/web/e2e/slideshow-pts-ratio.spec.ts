import { test, expect, type APIRequestContext, type Page } from "@playwright/test";
// `with { type: "json" }` is REQUIRED (see v6-sports.spec.ts: without it the
// spec collects no tests at all under Node's ESM loader).
import enUi from "../src/dictionaries/en/ui.json" with { type: "json" };
import { TAG, apiJson, addEntrantsViaApi, createStageAndGenerate } from "./helpers";
import { TV_VIEWPORT, onAir, readTable, type TableRead } from "./support/channel-kit";

// The organiser noticeboard's standings slide carries the normal table's
// "Pts ratio" column when the division ranks on `point_ratio` (volleyball and
// carrom by default, or any division given an order that names it), and is the
// slide it always was when it does not.
//
// The unit suites pin the builder (`slideshow-point-ratio.test.ts`), the table
// scene's grid and type (`channel/__tests__/table-columns.test.tsx`) and the
// public Present page (`channel/__tests__/present-pages.test.tsx`), each from
// hand-built inputs. What only the product shows is the whole path an organiser
// drives: a real badminton match scored through the ledger, folded into a
// standings snapshot, read by `/slideshow/divisions/[id]`, rendered by a real
// browser. That is this file.
//
// Hall TV slideshow (Task 9): the board is the channel, so "the standings slide"
// is its TABLE scene, stepped to with the arrow key, and a division is on air
// only once it is STARTED (both divisions are started below). The board is read
// at a hall TV's size (1920x1080) and nowhere else (no phone width, no 720p).
//
// The negative has its positive pair: a generic division on the same board
// renders its table and NO ratio column, so the absence is the cascade's and not
// an empty or unhydrated board.
//
// The organiser board is always English (`channelWords(DEFAULT_LOCALE)` in
// the page), so copy is taken from the en dictionary rather than typed.
//
// The board ROTATES every 9 s, so nothing here asserts across time: the table is
// read in ONE `evaluate` (an atomic snapshot of the scene on air, `readTable`)
// and every assertion is made on that data. A locator assertion with a 15 s
// timeout straddles two scenes — the first draft of this file did, and read the
// next slide's rows as "0 elements".

/** The board's column labels, from the dictionary the organiser board reads. */
const L = {
  entrant: enUi["slideshow.col.entrant"],
  played: enUi["slideshow.col.played"],
  won: enUi["slideshow.col.won"],
  drawn: enUi["slideshow.col.drawn"],
  lost: enUi["slideshow.col.lost"],
  points: enUi["slideshow.col.points"],
  pointRatio: enUi["slideshow.col.pointRatio"],
};
/** A badminton board's header with the ratio column. The board's D is the public table's (export review I2, round 2,
 *  2026-10-28): P2 #218, D wherever the stage can reach a draw, from the first table on. A badminton match cannot end level,
 *  so its board prints none; the generic division's score variant can, so its board prints D before any draw. */
const HEADER = ["#", L.entrant, L.played, L.won, L.lost, L.points];
const HEADER_WITH_RATIO = [...HEADER, L.pointRatio];
const GENERIC_HEADER = ["#", L.entrant, L.played, L.won, L.drawn, L.lost, L.points];

/** One API round trip against a local production build, with headroom. */
const API_CALL_MS = 1_500;
const FLOOR_MS = 60_000;
/** Competition; badminton: division, entrants, stage + generate, start, then
 *  core.start and two game summaries (each a state read + an append) and a
 *  standings poll; generic: division, entrants, stage + generate, start. */
const SEED_CALLS = 1 + (1 + 1 + 2 + 1 + 1 + 1 + 2 * 2 + 3) + (1 + 1 + 2 + 1);
const SEED_BUDGET_MS = FLOOR_MS + SEED_CALLS * API_CALL_MS;

/** Append one event on the fixture's current sequence, retrying the
 *  optimistic-concurrency 409 (v6-sports.spec.ts's own `sendEvent`). */
async function sendEvent(request: APIRequestContext, fixtureId: string, type: string, payload: unknown) {
  for (let attempt = 0; ; attempt++) {
    const state = await apiJson<{ last_seq: number }>(request, `/api/v1/fixtures/${fixtureId}/state`);
    expect(state.status, `state before ${type}`).toBe(200);
    const res = await apiJson(request, `/api/v1/fixtures/${fixtureId}/events`, "POST", {
      expected_seq: state.data!.last_seq,
      type,
      payload,
    });
    if (res.status === 201) return;
    if (res.status === 409 && attempt < 3) continue;
    throw new Error(`${type} -> ${res.status} ${JSON.stringify(res.error)}`);
  }
}

async function seed(request: APIRequestContext) {
  const comp = await apiJson<{ id: string }>(request, "/api/v1/competitions", "POST", {
    ends_on: "2030-12-31",
    name: `Pts ratio board ${TAG}-${Math.random().toString(36).slice(2, 6)}`,
    // The organiser board reads the console model, so a private competition
    // is enough — and a public one over the community cap silently downgrades.
    visibility: "private",
  });
  expect(comp.status, JSON.stringify(comp.error)).toBe(201);

  // Badminton: one league match, scored 21-0, 21-0 through the ledger, so the
  // winner's points ledger is 42 won / 0 lost (an unbeaten ratio) and the
  // loser's is 0 won / 42 lost. Ranked by the division's OWN order, which names
  // `point_ratio`: badminton's default did until W2d's signed order (spec
  // §5.10, BWF 16.2 ranks on the point DIFFERENCE). It opens on badminton's
  // primary measure and closes on `lots`, as spec §5.5 rule 1 requires (the
  // division create validates it from W2d Task 10 on); the stage pins it at
  // generate.
  const badminton = await apiJson<{ id: string }>(request, `/api/v1/competitions/${comp.data!.id}/divisions`, "POST", {
    name: "MS",
    sport_key: "badminton",
    variant_key: "bwf",
    config: {},
    tiebreakers: ["wins", "point_ratio", "lots"],
  });
  expect(badminton.status, JSON.stringify(badminton.error)).toBe(201);
  const badmintonId = badminton.data!.id;
  const entrants = await addEntrantsViaApi(request, badmintonId, ["Mina", "Rita"]);
  expect(entrants.ids).toHaveLength(2);
  const league = await createStageAndGenerate(request, badmintonId, { kind: "league", name: "Ratio League" });
  expect(league.fixtureIds).toHaveLength(1);
  expect((await apiJson(request, `/api/v1/divisions/${badmintonId}/start`, "POST")).status).toBe(200);
  const fixtureId = league.fixtureIds[0]!;
  await sendEvent(request, fixtureId, "core.start", {});
  await sendEvent(request, fixtureId, "badminton.game.summary", { home: 21, away: 0 });
  await sendEvent(request, fixtureId, "badminton.game.summary", { home: 21, away: 0 });
  // The board reads the stored snapshot: wait until the match is in it.
  await expect
    .poll(
      async () => {
        const standings = await apiJson<{ rows: { played: number }[] }>(request, `/api/v1/stages/${league.stageId}/standings`);
        return standings.data?.rows.map((r) => r.played);
      },
      { timeout: 20_000 },
    )
    .toEqual([1, 1]);

  // Generic: a sport whose cascade never names point_ratio.
  const generic = await apiJson<{ id: string }>(request, `/api/v1/competitions/${comp.data!.id}/divisions`, "POST", {
    name: "Table",
    sport_key: "generic",
    variant_key: "score",
    config: { points: { w: 3, d: 1, l: 0 }, progressScore: false },
  });
  expect(generic.status, JSON.stringify(generic.error)).toBe(201);
  const genericEntrants = await addEntrantsViaApi(request, generic.data!.id, ["North", "South"]);
  expect(genericEntrants.ids).toHaveLength(2);
  await createStageAndGenerate(request, generic.data!.id, { kind: "league", name: "Plain League" });
  // On air: the channel draws a division only once it has started (an unstarted one holds).
  expect((await apiJson(request, `/api/v1/divisions/${generic.data!.id}/start`, "POST")).status, "the generic division starts").toBe(200);

  return { badmintonId, genericId: generic.data!.id };
}

/** Open a division's board at a TV's size and read its table scene titled `caption` as one snapshot (the arrow key steps the rotation to it). */
async function standingsTable(page: Page, divisionId: string, caption: string): Promise<TableRead> {
  await page.setViewportSize(TV_VIEWPORT);
  await page.goto(`/slideshow/divisions/${divisionId}`);
  await onAir(page);
  return readTable(page, caption);
}

test.describe("organiser slideshow: the standings slide's Pts ratio column", () => {
  let seeded: Awaited<ReturnType<typeof seed>>;

  test.beforeAll(async ({ playwright }, testInfo) => {
    // A hook has its own clock; the test's `setTimeout` does not reach it.
    testInfo.setTimeout(SEED_BUDGET_MS);
    const request = await playwright.request.newContext({
      baseURL: testInfo.project.use.baseURL,
      storageState: testInfo.project.use.storageState,
    });
    try {
      seeded = await seed(request);
    } finally {
      await request.dispose();
    }
  });

  test("a badminton division ranked on point_ratio: its board headers the column and prints each row's ratio (unbeaten is the infinity sign)", async ({ page }, testInfo) => {
    const table = await standingsTable(page, seeded.badmintonId, "Ratio League");
    // For the ∞ glyph: it is not in every face the board's display font ships.
    await testInfo.attach("ratio-board-1920", { body: await page.locator("main").screenshot(), contentType: "image/png" });

    // The whole control set, membership and order: Pts, then the ratio last.
    expect(table.header).toEqual(HEADER_WITH_RATIO);
    expect(Object.keys(table.rows).sort()).toEqual(["Mina", "Rita"]);
    for (const [name, { texts: cells }] of Object.entries(table.rows)) {
      expect(cells, `${name}'s cells: rank, entrant, P, W, L, Pts, ratio`).toHaveLength(HEADER_WITH_RATIO.length);
      expect(cells.slice(2, 3), `${name} played one`).toEqual(["1"]);
    }
    // Home won both games 21-0, and which of the two entrants is home is the
    // draw's, so the two ratios are asserted as a pair: 42 won / 0 lost is the
    // engine's infinity sign, 0 won / 42 lost is its 0.00.
    const ratios = Object.values(table.rows).map(({ texts }) => texts.at(-1));
    expect(ratios.sort()).toEqual(["0.00", "∞"].sort());
  });

  test("a generic division's board renders its table with no ratio column (the negative pair)", async ({ page }) => {
    const table = await standingsTable(page, seeded.genericId, "Plain League");

    // The table IS on screen — its header and both rows — so the absence below
    // is the cascade's, not an unhydrated or empty board.
    expect(table.header).toEqual(GENERIC_HEADER);
    expect(Object.keys(table.rows).sort()).toEqual(["North", "South"]);
    for (const [name, { texts: cells }] of Object.entries(table.rows)) {
      expect(cells, `${name}'s cells: rank, entrant, P, W, D, L, Pts`).toHaveLength(GENERIC_HEADER.length);
    }
    expect(table.header).not.toContain(L.pointRatio);
  });
});
