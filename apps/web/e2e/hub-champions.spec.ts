import { test, expect, type APIRequestContext, type Page } from "@playwright/test";
import {
  TAG,
  apiJson,
  addEntrantsViaApi,
  createStageAndGenerate,
  scoreFixture,
  expectNoHorizontalScroll,
} from "./helpers";

// The competition hub's Champions panel in a real browser (owner ruling 2026-12-02, Option A: one dark panel on the
// Overview tab, one row per DECIDED division, absent until the first title is decided).
//
// What the unit suites cannot see, and this file exists for (`apps/web` vitest is `environment: "node"`: markup, no
// cascade, no layout): the panel through the REAL page - the server builds `divisions[].title`, the ISR page serves it,
// the client mounts the Overview - at the widths a spectator opens it at; the stacked-on-a-phone / two-column-from-`sm`
// row; "All brackets" as a real navigation that lands on the Knockout tab; and that a competition with nothing decided
// has no panel at all. Every competition is seeded through the product's own API, and every expected NAME is read from
// the organiser's own fixture and entrant rows (the final's home side wins, `generic.result` 2-1), never from the hub
// document the page renders from.
//
// Each assertion that something is SHOWN has its opposite somewhere in this file, so none passes on an element that is
// simply always there:
//   Men's row visible, count "1 of 2 decided"      <-> the Women's row (semi-finals only) is absent
//   a competition with a decided division: panel   <-> a competition with none: no panel, on the same tab
//   "All brackets" on a knockout competition       <-> absent on a league-only one (no Knockout tab to go to)
//   division name BESIDE the winner from `sm`      <-> stacked ABOVE it at 390 and 320 (a composition, not a shrink)

// ---------------------------------------------------------------------------
// Budget (AGENTS.md 20): derived from what the seeding does, so a bigger bracket moves the ceiling with it.
// ---------------------------------------------------------------------------

/** One API round trip against a local production build, with headroom for a loaded machine. */
const API_CALL_MS = 1_500;
const STEP_MS = 15_000;
const FLOOR_MS = 60_000;
const FILL_POLL_MS = 20_000;

/** API calls a 4-entrant knockout division costs: division create + read, entrants, stage create + generate, start; then per
 *  scored round one fixtures read (a fill poll's first try) and two per score (`scoreFixture` reads the seq before it posts). */
const knockoutCalls = (scored: readonly number[]) => 6 + scored.reduce((calls, n) => calls + 1 + 2 * n, 0);
const COMPETITION_CALLS = 2; // create + the hub document read
const FINISHED = [2, 1] as const; // both semi-finals, then the final
const SEMIS_ONLY = [2] as const;
const LEAGUE_CALLS = 5 + 1 + 3 * 2 + 2; // division create + read, entrants, stage create + generate; fixtures read; three scores; start + entrants read
const SEED_CALLS =
  1 + // the active org's slug
  COMPETITION_CALLS + knockoutCalls(FINISHED) + // F: one division, fully played
  COMPETITION_CALLS + knockoutCalls(FINISHED) + knockoutCalls(SEMIS_ONLY) + // K: Men fully played, Women semi-finals only
  COMPETITION_CALLS + knockoutCalls([]) + // U: nothing played
  COMPETITION_CALLS + LEAGUE_CALLS + // L: a league, fully played
  4 * 2; // entrant-name reads
const SEED_BUDGET_MS = FLOOR_MS + SEED_CALLS * API_CALL_MS;
const budget = (steps: number) => Math.max(FLOOR_MS, steps * STEP_MS);

// ---------------------------------------------------------------------------
// The document's shapes, as far as this file reads them
// ---------------------------------------------------------------------------

interface FixtureRow {
  id: string;
  round_no: number;
  seq_in_round: number;
  home_entrant_id: string | null;
  away_entrant_id: string | null;
  third_place?: boolean;
}
interface HubDoc {
  tabs: string[];
  divisions: { slug: string; title?: { kind: string } }[];
  matches: { fixtureId: string; bucket: string; scheduledAt: string | null }[];
}
interface Seeded {
  compSlug: string;
  divisionSlugs: string[];
  doc: HubDoc;
  /** Who the organiser's own rows say won, and whom they beat, per decided division slug. */
  champion: Record<string, { name: string; beaten?: string }>;
}

// ---------------------------------------------------------------------------
// Seeding, through the real API
// ---------------------------------------------------------------------------

async function publicCompetition(request: APIRequestContext, label: string) {
  const res = await apiJson<{ id: string; slug: string; visibility: string }>(request, "/api/v1/competitions", "POST", {
    ends_on: "2030-12-31",
    name: `${label} ${TAG}-${Math.random().toString(36).slice(2, 6)}`,
    visibility: "public",
  });
  expect(res.status, JSON.stringify(res.error)).toBe(201);
  // A create over the public-dashboard cap degrades to private with a 201, and a private competition 404s off /live/*.
  expect(res.data!.visibility).toBe("public");
  return res.data!;
}

async function genericDivision(request: APIRequestContext, competitionId: string, name: string) {
  const created = await apiJson<{ id: string }>(request, `/api/v1/competitions/${competitionId}/divisions`, "POST", {
    name,
    sport_key: "generic",
    variant_key: "score",
    config: { points: { w: 3, d: 1, l: 0 }, progressScore: false },
  });
  expect(created.status, JSON.stringify(created.error)).toBe(201);
  const read = await apiJson<{ id: string; slug: string }>(request, `/api/v1/divisions/${created.data!.id}`);
  expect(read.status).toBe(200);
  return read.data!;
}

async function divisionFixtures(request: APIRequestContext, divisionId: string) {
  const res = await apiJson<FixtureRow[]>(request, `/api/v1/divisions/${divisionId}/fixtures`);
  expect(res.status, JSON.stringify(res.error)).toBe(200);
  return res.data!;
}

async function entrantNames(request: APIRequestContext, divisionId: string) {
  const res = await apiJson<{ id: string; display_name: string }[]>(request, `/api/v1/divisions/${divisionId}/entrants`);
  expect(res.status, JSON.stringify(res.error)).toBe(200);
  return new Map(res.data!.map((e) => [e.id, e.display_name] as const));
}

/** A single-elimination stage's rounds in bracket order, each in seq order, third-place match left out. */
function bracketRounds(rows: readonly FixtureRow[]): FixtureRow[][] {
  const byRound = new Map<number, FixtureRow[]>();
  for (const row of rows) {
    if (row.third_place === true) continue;
    byRound.set(row.round_no, [...(byRound.get(row.round_no) ?? []), row]);
  }
  return [...byRound.entries()].sort(([a], [b]) => a - b).map(([, round]) => round.sort((a, b) => a.seq_in_round - b.seq_in_round));
}

/** Score the first `scored[r]` fixtures of each round r, the HOME side winning 2-1. Round r+1 fills from round r's winners. */
async function playRounds(request: APIRequestContext, divisionId: string, scored: readonly number[]) {
  for (const [r, count] of scored.entries()) {
    let targets: FixtureRow[] = [];
    await expect
      .poll(
        async () => {
          targets = (bracketRounds(await divisionFixtures(request, divisionId))[r] ?? []).slice(0, count);
          return targets.length === count && targets.every((f) => f.home_entrant_id !== null && f.away_entrant_id !== null);
        },
        { timeout: FILL_POLL_MS, message: `round ${r} never filled ${count} fixtures` },
      )
      .toBe(true);
    for (const fixture of targets) await scoreFixture(request, fixture.id, 2, 1);
  }
}

/** A 4-entrant knockout, played as far as `scored` says; returns who won the final if it was played. */
async function knockoutDivision(request: APIRequestContext, competitionId: string, name: string, scored: readonly number[]) {
  const division = await genericDivision(request, competitionId, name);
  const added = await addEntrantsViaApi(
    request,
    division.id,
    Array.from({ length: 4 }, (_, i) => `${name} ${String(i + 1).padStart(2, "0")}`),
  );
  expect(added.ids).toHaveLength(4);
  const { fixtureIds } = await createStageAndGenerate(request, division.id, { kind: "knockout", name: "Cup" });
  expect(fixtureIds.length).toBeGreaterThan(0);
  const started = await apiJson(request, `/api/v1/divisions/${division.id}/start`, "POST");
  expect(started.status, JSON.stringify(started.error)).toBeLessThan(300);
  await playRounds(request, division.id, scored);
  if (scored.length < 2) return { division, result: undefined };
  const rounds = bracketRounds(await divisionFixtures(request, division.id));
  const final = rounds[rounds.length - 1]![0]!;
  const names = await entrantNames(request, division.id);
  return {
    division,
    result: { name: names.get(final.home_entrant_id!)!, beaten: names.get(final.away_entrant_id!)! },
  };
}

/** A 3-entrant league, every line played so that the SECOND entrant wins both of its matches (the sole rank 1, whatever the draw's seat order). */
async function leagueDivision(request: APIRequestContext, competitionId: string, name: string) {
  const division = await genericDivision(request, competitionId, name);
  const added = await addEntrantsViaApi(request, division.id, [1, 2, 3].map((i) => `${name} ${String(i).padStart(2, "0")}`));
  expect(added.ids).toHaveLength(3);
  const { fixtureIds } = await createStageAndGenerate(request, division.id, { kind: "league", name: "League" });
  expect(fixtureIds).toHaveLength(3);
  const started = await apiJson(request, `/api/v1/divisions/${division.id}/start`, "POST");
  expect(started.status, JSON.stringify(started.error)).toBeLessThan(300);
  const winner = added.ids[1]!;
  for (const fixture of await divisionFixtures(request, division.id)) {
    // p1 is the home side: the winner takes whichever seat it was drawn into.
    await scoreFixture(request, fixture.id, fixture.away_entrant_id === winner ? 1 : 2, fixture.away_entrant_id === winner ? 2 : 1);
  }
  const names = await entrantNames(request, division.id);
  return { division, result: { name: names.get(winner)! } };
}

async function hubDoc(request: APIRequestContext, orgSlug: string, compSlug: string) {
  const res = await apiJson<HubDoc>(request, `/api/v1/public/orgs/${orgSlug}/competitions/${compSlug}/hub`);
  expect(res.status, JSON.stringify(res.error)).toBe(200);
  return res.data!;
}

async function activeOrgSlug(request: APIRequestContext) {
  const orgs = await apiJson<{ id: string; slug: string }[]>(request, "/api/orgs");
  const active = (await request.storageState()).cookies.find((c) => c.name === "seazn_org")?.value;
  const org = orgs.data?.find((o) => o.id === active) ?? orgs.data?.[0];
  if (!org) throw new Error("no org for the e2e session");
  return org.slug;
}

// ---------------------------------------------------------------------------
// Page handles
// ---------------------------------------------------------------------------

const hubUrl = (orgSlug: string, seeded: Seeded, query = "") => `/live/${orgSlug}/${seeded.compSlug}${query}`;

/** The Overview is the first tab, but the panel mounts only after the client has read `?tab=` - the first paint is the document's first tab. */
async function openOverview(page: Page, url: string) {
  await page.goto(url);
  await expect(page.getByTestId("mh-overview")).toBeVisible();
}

const rowOf = (page: Page, slug: string) => page.getByTestId(`mh-champions-row-${slug}`);

test.describe("competition hub: Champions panel", () => {
  // One seeding for the whole file, so the tests run in order in one worker - but NOT serial: a red must not skip the tests after it (AGENTS.md 21).
  test.describe.configure({ mode: "default" });

  let orgSlug = "";
  /** F: one knockout division, played to its final -> the `finished` rung. */
  let finished: Seeded;
  /** K: Men's fully played, Women's semi-finals only -> a decided and an undecided division on one page. */
  let mixed: Seeded;
  /** U: a knockout with nothing played -> no title anywhere. */
  let undecided: Seeded;
  /** L: a league, every line played -> a table champion and no Knockout tab. */
  let leagueOnly: Seeded;

  test.beforeAll(async ({ playwright }, testInfo) => {
    testInfo.setTimeout(SEED_BUDGET_MS);
    const request = await playwright.request.newContext({
      baseURL: testInfo.project.use.baseURL,
      storageState: testInfo.project.use.storageState,
    });
    try {
      orgSlug = await activeOrgSlug(request);
      {
        const comp = await publicCompetition(request, "Hub Champions Finished");
        const cup = await knockoutDivision(request, comp.id, "Open Cup", FINISHED);
        finished = {
          compSlug: comp.slug,
          divisionSlugs: [cup.division.slug],
          doc: await hubDoc(request, orgSlug, comp.slug),
          champion: { [cup.division.slug]: cup.result! },
        };
      }
      {
        const comp = await publicCompetition(request, "Hub Champions Mixed");
        const men = await knockoutDivision(request, comp.id, "Mens Cup", FINISHED);
        const women = await knockoutDivision(request, comp.id, "Womens Cup", SEMIS_ONLY);
        mixed = {
          compSlug: comp.slug,
          divisionSlugs: [men.division.slug, women.division.slug],
          doc: await hubDoc(request, orgSlug, comp.slug),
          champion: { [men.division.slug]: men.result! },
        };
      }
      {
        const comp = await publicCompetition(request, "Hub Champions Undecided");
        const cup = await knockoutDivision(request, comp.id, "Draw Cup", []);
        undecided = { compSlug: comp.slug, divisionSlugs: [cup.division.slug], doc: await hubDoc(request, orgSlug, comp.slug), champion: {} };
      }
      {
        const comp = await publicCompetition(request, "Hub Champions League");
        const league = await leagueDivision(request, comp.id, "Sunday League");
        leagueOnly = {
          compSlug: comp.slug,
          divisionSlugs: [league.division.slug],
          doc: await hubDoc(request, orgSlug, comp.slug),
          champion: { [league.division.slug]: league.result },
        };
      }
    } finally {
      await request.dispose();
    }
  });

  test("a decided division has its row with the champion and the beaten finalist; an undecided one has none; the count says which", async ({ page }) => {
    test.setTimeout(budget(2));
    await page.setViewportSize({ width: 1280, height: 900 });
    const [menSlug, womenSlug] = mixed.divisionSlugs as [string, string];
    // Premise, from the hub document the page renders from: one title, on the division the organiser's own rows say is decided.
    expect(mixed.doc.divisions.map((d) => [d.slug, d.title?.kind ?? null])).toEqual([
      [menSlug, "champion"],
      [womenSlug, null],
    ]);
    // Premise of the "decided title LEADS" assertion below, read off the same document: it holds only while nothing in this competition is live or
    // has a start time (`landingStatus`: a live match is the `live` rung, a future scheduled one is `next` - both put a section above the panel).
    // `/start` does not schedule anything, so this is true today; if a change makes `/start` give fixtures a time, this names why the assertion moved.
    expect(mixed.doc.matches.length, "premise: the competition has fixtures at all").toBeGreaterThan(0);
    expect(
      mixed.doc.matches.filter((x) => x.bucket === "live" || x.scheduledAt !== null).map((x) => x.fixtureId),
      "premise: no fixture is live or scheduled, so Live now / Next up cannot precede the Champions panel",
    ).toEqual([]);
    await openOverview(page, hubUrl(orgSlug, mixed));
    const panel = page.getByTestId("mh-champions");
    await expect(panel).toBeVisible();
    const men = mixed.champion[menSlug]!;
    await expect(rowOf(page, menSlug)).toContainText(men.name);
    // The owner-approved sentence, in the product's own words ("Beat {name} in the {round}").
    await expect(rowOf(page, menSlug)).toContainText(`Beat ${men.beaten!} in the`);
    await expect(rowOf(page, menSlug)).toHaveAttribute("data-kind", "champion");
    await expect(rowOf(page, womenSlug)).toHaveCount(0);
    await expect(page.getByTestId("mh-champions-count")).toHaveText("1 of 2 decided");
    // Its position is the ladder's: this competition still has an unplayed final, so the rung is not `finished`, and a
    // decided title still LEADS (nothing live precedes it). The status line is not a section; `mh-sec-*` order is.
    const firstSection = await page.locator('[data-testid^="mh-sec-"]').first().getAttribute("data-testid");
    expect(firstSection).toBe("mh-sec-champions");
    // And it is the ONLY section (no table, no registration): with nothing for a rail to hold there is no rail, so the panel spans the whole
    // Overview column instead of sitting in 648px beside an empty 20rem.
    await expect(page.locator('[data-testid^="mh-sec-"]'), "premise: the panel is the only section").toHaveCount(1);
    await expect(page.getByTestId("mh-overview")).toHaveAttribute("data-split", "false");
    const widths = { panel: (await panel.boundingBox())!.width, overview: (await page.getByTestId("mh-overview").boundingBox())!.width };
    expect(Math.abs(widths.panel - widths.overview), `the panel (${widths.panel}px) fills the Overview (${widths.overview}px)`).toBeLessThanOrEqual(1);
  });

  test("nothing decided: no panel at all, on the same tab that shows it elsewhere", async ({ page }) => {
    test.setTimeout(budget(2));
    await page.setViewportSize({ width: 1280, height: 900 });
    expect(undecided.doc.divisions.every((d) => d.title === undefined), "premise: no title in the document").toBe(true);
    await openOverview(page, hubUrl(orgSlug, undecided));
    await expect(page.getByTestId("mh-champions")).toHaveCount(0);
    await expect(page.getByTestId("mh-sec-champions")).toHaveCount(0);
    // The opposite, on the same page shape: the competition with a decided division has it.
    await openOverview(page, hubUrl(orgSlug, finished));
    await expect(page.getByTestId("mh-champions")).toBeVisible();
  });

  test("a finished competition leads with the panel at 1280, 768, 390 and 320: names visible, no page scroll, stacked on a phone and beside from `sm`", async ({ page }) => {
    test.setTimeout(budget(8));
    const slug = finished.divisionSlugs[0]!;
    const { name, beaten } = finished.champion[slug]!;
    for (const width of [1280, 768, 390, 320]) {
      await test.step(`${width}px`, async () => {
        await page.setViewportSize({ width, height: 900 });
        await openOverview(page, hubUrl(orgSlug, finished));
        const panel = page.getByTestId("mh-champions");
        await expect(panel).toBeVisible();
        const row = rowOf(page, slug);
        await expect(row).toContainText(name);
        await expect(row).toContainText(beaten!);
        await expectNoHorizontalScroll(page);
        // The panel sits wholly inside the viewport (a clip, not a scroll, is how a too-wide row would hide).
        const box = await panel.boundingBox();
        expect(box, `${width}: the panel has a box`).not.toBeNull();
        expect(box!.x).toBeGreaterThanOrEqual(0);
        expect(box!.x + box!.width, `${width}: the panel's right edge`).toBeLessThanOrEqual(width + 0.5);
        // The row's two cells: the division name and the winner. Beside each other from `sm` (640), one above the other below it.
        const cells = await row.evaluate((li) => {
          const [division, winner] = [...li.children].map((c) => c.getBoundingClientRect());
          return { divisionRight: division!.right, divisionBottom: division!.bottom, winnerLeft: winner!.left, winnerTop: winner!.top };
        });
        if (width >= 640) {
          expect(cells.winnerLeft, `${width}: the winner sits beside the division`).toBeGreaterThanOrEqual(cells.divisionRight - 0.5);
        } else {
          expect(cells.winnerTop, `${width}: the winner sits under the division`).toBeGreaterThanOrEqual(cells.divisionBottom - 0.5);
        }
        // The winner's name is whole on the page - not clipped by an overflow on any ancestor.
        const winnerName = row.getByText(name, { exact: true });
        const nameBox = await winnerName.boundingBox();
        expect(nameBox!.x + nameBox!.width, `${width}: the champion's name stays in the viewport`).toBeLessThanOrEqual(width + 0.5);
      });
    }
  });

  test("'All brackets' is a real 44px tap target that opens the Knockout tab; a league-only competition has neither the link nor the tab", async ({ page }) => {
    test.setTimeout(budget(4));
    await page.setViewportSize({ width: 390, height: 844 });
    await openOverview(page, hubUrl(orgSlug, finished));
    const link = page.getByTestId("mh-champions-all");
    await expect(link).toBeVisible();
    const box = await link.boundingBox();
    expect(box!.height, "the tap target is at least 44px tall").toBeGreaterThanOrEqual(43.5);
    // Hit-test, do not measure: the point at the link's centre resolves to the link (or a child), not to an overlay.
    const hit = await link.evaluate((el) => {
      const r = el.getBoundingClientRect();
      const at = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return at !== null && el.contains(at);
    });
    expect(hit, "the link is what a tap at its centre reaches").toBe(true);
    await link.click();
    await expect(page).toHaveURL(/[?&]tab=knockout/);
    await expect(page.getByTestId("mh-tab-panel-knockout")).toBeVisible();
    await expect(page.getByTestId("mh-knockout")).toBeVisible();

    // The opposite: no knockout tab, so no link - the row is there, the link is not.
    expect(leagueOnly.doc.tabs).not.toContain("knockout");
    await openOverview(page, hubUrl(orgSlug, leagueOnly));
    const leagueSlug = leagueOnly.divisionSlugs[0]!;
    await expect(rowOf(page, leagueSlug)).toContainText(leagueOnly.champion[leagueSlug]!.name);
    await expect(page.getByTestId("mh-champions-all")).toHaveCount(0);
    // A table champion has no final: nothing under the name says "Beat".
    await expect(rowOf(page, leagueSlug)).not.toContainText("Beat");
    await expectNoHorizontalScroll(page);
  });

  test("on a finished league the panel sits ABOVE the table preview on a phone and in the main column beside it at 1280", async ({ page }) => {
    test.setTimeout(budget(4));
    const sectionBoxes = async () => ({
      champions: (await page.getByTestId("mh-sec-champions").boundingBox())!,
      tables: (await page.getByTestId("mh-sec-tables").boundingBox())!,
    });
    // Below `lg` the wrappers are `display: contents`, so `order-N` alone sequences the sections: champions (order 1) over tables (order 2).
    for (const width of [390, 320]) {
      await page.setViewportSize({ width, height: 900 });
      await openOverview(page, hubUrl(orgSlug, leagueOnly));
      await expect(page.getByTestId("mh-sec-tables")).toBeVisible();
      const { champions, tables } = await sectionBoxes();
      expect(champions.y + champions.height, `${width}: the panel ends above the tables`).toBeLessThanOrEqual(tables.y + 0.5);
      await expectNoHorizontalScroll(page);
    }
    // From `lg` the split gives the panel the main column and the tables the 20rem rail beside it: the panel is the wide one, on the left.
    await page.setViewportSize({ width: 1280, height: 900 });
    await openOverview(page, hubUrl(orgSlug, leagueOnly));
    await expect(page.getByTestId("mh-sec-tables")).toBeVisible();
    const { champions, tables } = await sectionBoxes();
    expect(champions.x, "the panel is in the left column").toBeLessThan(tables.x);
    expect(champions.width, "the main column is wider than the 20rem rail").toBeGreaterThan(tables.width);
    await expectNoHorizontalScroll(page);
  });
});
