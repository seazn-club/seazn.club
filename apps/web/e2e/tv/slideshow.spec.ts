import { test, expect, type APIRequestContext, type Browser, type Page } from "@playwright/test";
import { TAG, addEntrantsViaApi, apiJson, createStageAndGenerate, expectNoHorizontalScroll, seedVenueWithCourts, withDb } from "../helpers";

/**
 * Hall TV slideshow, Task 7 (plan docs/superpowers/plans/2026-12-08-hall-tv-slideshow.md): `/tv/{code}` of a SLIDESHOW link in a real browser
 * at the size of a hall TV (1920x1080: the owner's ruling of 2026-12-12 is that a TV screen has no phone width and no 720p), with no login.
 * What the node-environment suites cannot see: the first paint, the rotation of scenes in real time, a point that is scored while the screen
 * is on, the screen keeping its page while the organiser unticks a division, a link that stops opening, and the pixels (nothing leaves the
 * frame, no name is cut, a bracket's names at a size a hall can read).
 *
 * Every state is built through the product: the competition, divisions, entrants and stages through `/api/v1`, a match played through the
 * real scoring door (`core.start`, `badminton.rally`, `badminton.game.summary`, `core.void`), and the slideshow link made by the same route
 * the organiser's Screens card calls. The only direct writes are the placements `seedScreensRig` makes (a court and a time on a match).
 *
 * KEYS. The screen walks its turns by itself every nine or ten seconds; ArrowRight / ArrowLeft step it by hand (the same stepper), which is
 * how a spec lands on a turn of a given kind without waiting out the cycle. The one test that proves the rotation's own rhythm does not press
 * a key.
 *
 * TWO SPORTS. Badminton is the set sport (a score of games, the match played to a win in straight games or three) and football the
 * goal sport (one figure a side, a draw possible), so the scenes are drawn from two different score shapes: the fit test puts a football
 * league on the same screen as the badminton bracket and measures both. The sport-specific live board is the court screens' own
 * (`tv/court-board.spec.ts`).
 */

const FRAME = { width: 1920, height: 1080 } as const;

async function anonymous(browser: Browser, over: { reducedMotion?: "reduce" | "no-preference" } = {}): Promise<{ page: Page; close: () => Promise<void> }> {
  const context = await browser.newContext({ storageState: { cookies: [], origins: [] }, viewport: FRAME, ...over });
  return { page: await context.newPage(), close: () => context.close() };
}

// ── the rig ───────────────────────────────────────────────────────────────────────────────────────────────────────────────

const nonce = (): string => Math.random().toString(36).slice(2, 7);

async function newCompetition(request: APIRequestContext, label: string): Promise<{ id: string; slug: string }> {
  // PRIVATE: a slideshow link shows every table, bracket and result of it all the same (the Screens card says so).
  const comp = await apiJson<{ id: string; slug: string }>(request, "/api/v1/competitions", "POST", {
    ends_on: "2030-12-31",
    name: `Show ${label} ${TAG}-${nonce()}`,
    visibility: "private",
  });
  if (comp.status >= 300 || !comp.data) throw new Error(`competition → ${comp.status} ${JSON.stringify(comp.error)}`);
  return comp.data;
}

interface Div {
  id: string;
  name: string;
  stageId: string;
  fixtureIds: string[];
  entrantIds: string[];
  names: string[];
}
/** A badminton division of `names.length` entrants (one stage, generated); started only when asked. */
async function division(
  request: APIRequestContext,
  competitionId: string,
  name: string,
  names: string[],
  o: { kind?: "league" | "knockout" | "double_elim"; entrantKind?: "individual" | "pair" | "team"; start?: boolean; sport?: "badminton" | "football" } = {},
): Promise<Div> {
  const sport = o.sport ?? "badminton";
  const div = await apiJson<{ id: string }>(request, `/api/v1/competitions/${competitionId}/divisions`, "POST", {
    name,
    sport_key: sport,
    variant_key: sport === "football" ? "11-a-side" : "bwf",
    config: {},
  });
  if (div.status >= 300 || !div.data) throw new Error(`division → ${div.status} ${JSON.stringify(div.error)}`);
  // A team sport takes teams: the entrants route refuses an individual football entrant with a 422 (`assertRosterFits`; `bracket-finish.spec.ts` seeds football the same way).
  const ents = await addEntrantsViaApi(request, div.data.id, names, o.entrantKind ?? (sport === "football" ? "team" : "individual"));
  if (ents.status >= 300 || ents.ids.length !== names.length) throw new Error(`entrants → ${ents.status}`);
  const kind = o.kind ?? "league";
  const { stageId, fixtureIds } = await createStageAndGenerate(request, div.data.id, {
    kind,
    name: kind === "league" ? "League" : "Cup",
    ...(kind === "double_elim" ? { config: { bracketReset: false } } : {}),
  });
  if (o.start === true) {
    const started = await apiJson(request, `/api/v1/divisions/${div.data.id}/start`, "POST");
    expect(started.status, `division start: ${JSON.stringify(started.error)}`).toBeLessThan(300);
  }
  return { id: div.data.id, name, stageId, fixtureIds, entrantIds: ents.ids, names };
}

const start = (request: APIRequestContext, divisionId: string) => apiJson(request, `/api/v1/divisions/${divisionId}/start`, "POST");

/** The slideshow link, made by the route the organiser's Screens card calls. */
async function slideshowLink(request: APIRequestContext, competitionId: string): Promise<{ id: string; code: string }> {
  const made = await apiJson<{ id: string; code: string; kind: string }>(request, `/api/v1/competitions/${competitionId}/tv-links`, "POST", { kind: "slideshow" });
  expect(made.status, `slideshow link: ${JSON.stringify(made.error)}`).toBeLessThan(300);
  expect(made.data!.kind).toBe("slideshow");
  return { id: made.data!.id, code: made.data!.code };
}

/** One event on a fixture's ledger, at the sequence the ledger is at. */
async function post(request: APIRequestContext, fixtureId: string, type: string, payload: unknown = {}): Promise<void> {
  const state = await apiJson<{ last_seq: number }>(request, `/api/v1/fixtures/${fixtureId}/state`);
  const res = await apiJson(request, `/api/v1/fixtures/${fixtureId}/events`, "POST", { expected_seq: state.data!.last_seq, type, payload });
  expect(res.status, `${type}: ${JSON.stringify(res.error)}`).toBeLessThan(300);
}

/** The two sides of a fixture, by entrant id, as the draw seated them. */
async function sidesOf(request: APIRequestContext, fixtureId: string): Promise<{ home: string; away: string }> {
  const fx = await apiJson<{ home_entrant_id: string; away_entrant_id: string }>(request, `/api/v1/fixtures/${fixtureId}`);
  return { home: fx.data!.home_entrant_id, away: fx.data!.away_entrant_id };
}
const nameOf = async (entrantId: string): Promise<string> =>
  (await withDb((sql) => sql<{ display_name: string }[]>`select display_name from entrants where id = ${entrantId}`))[0]!.display_name;

/** A match played to a straight-games win (bwf: best of three to 21), the home side winning unless told otherwise. */
async function playOut(request: APIRequestContext, fixtureId: string, games: [number, number][] = [[21, 10], [21, 12]]): Promise<void> {
  await post(request, fixtureId, "core.start");
  for (const [home, away] of games) await post(request, fixtureId, "badminton.game.summary", { home, away });
}

/** A football match played out to a 1-0 for the home side: the stream `bracket-finish.spec.ts` uses (start, a goal, half time, full time). */
async function playFootball(request: APIRequestContext, fixtureId: string): Promise<void> {
  const sides = await sidesOf(request, fixtureId);
  await post(request, fixtureId, "core.start");
  await post(request, fixtureId, "football.goal", { by: sides.home });
  await post(request, fixtureId, "football.period", { phase: "HT" });
  await post(request, fixtureId, "football.period", { phase: "FT" });
}

/** Rallies won by `wonBy`, one event each (the same door the scoring pad uses). A game is 21 and the match two games, so 42 straight rallies
 *  decide it: no mixing of rallies with a game's summary, which the engine does not take after points. */
async function rallies(request: APIRequestContext, fixtureId: string, wonBy: string, count: number): Promise<void> {
  for (let i = 0; i < count; i++) await post(request, fixtureId, "badminton.rally", { wonBy });
}

/** The fixtures of a division with both sides seated and nothing played (a bracket seats its first round only), in the order stored. */
async function playable(request: APIRequestContext, divisionId: string): Promise<string[]> {
  const all = await apiJson<{ id: string; status: string; home_entrant_id: string | null; away_entrant_id: string | null; fixture_no: number }[]>(request, `/api/v1/divisions/${divisionId}/fixtures`);
  expect(all.status).toBe(200);
  return (all.data ?? [])
    .filter((f) => f.status === "scheduled" && f.home_entrant_id !== null && f.away_entrant_id !== null)
    .sort((x, y) => x.fixture_no - y.fixture_no)
    .map((f) => f.id);
}

/** A match on a court, planned for now (what makes it an "up next"). */
async function plan(request: APIRequestContext, fixtureId: string, courtId: string): Promise<void> {
  await withDb((sql) => sql`update fixtures set court_id = ${courtId}, scheduled_at = now() where id = ${fixtureId}`);
  void request;
}

// ── the screen, by hand ───────────────────────────────────────────────────────────────────────────────────────────────────

const turnOf = async (page: Page): Promise<string | null> => page.getByTestId("tvc-turn").getAttribute("data-turn");

/** Step to the next turn by hand (the arrow key) and wait until the change has settled: a new key, and no leaving scene under it. */
async function next(page: Page): Promise<string | null> {
  const before = await turnOf(page);
  await page.keyboard.press("ArrowRight");
  await expect.poll(() => turnOf(page), { timeout: 4_000, intervals: [100] }).not.toBe(before).catch(() => undefined);
  await expect(page.getByTestId("tvc-turn-out")).toHaveCount(0, { timeout: 4_000 });
  return turnOf(page);
}

/** Press ArrowRight until `where` holds on the turn on screen, at most `max` presses. True when it held. */
async function stepUntil(page: Page, where: () => Promise<boolean>, max = 16): Promise<boolean> {
  for (let i = 0; i <= max; i++) {
    if (await where()) return true;
    await next(page);
  }
  return false;
}

const isLive = (key: string): boolean => key.startsWith("live:");

/** Every distinct turn of the cycle once, by hand, calling `visit` on each as it stands. Returns the keys it saw. A live match comes
 *  round between every two scenes, so the SAME live key turning up again is no sign the cycle is over (stopping there walked three
 *  scenes of a cycle of five): it ends when a scene comes round again, or at once when the screen has nothing but live turns. */
async function walk(page: Page, visit: (key: string) => Promise<void>, max = 40): Promise<string[]> {
  const seen: string[] = [];
  let key = await turnOf(page);
  for (let i = 0; i < max && key !== null; i++) {
    if (seen.includes(key)) {
      if (!isLive(key) || seen.every(isLive)) break;
    } else {
      seen.push(key);
      await visit(key);
    }
    key = await next(page);
  }
  return seen;
}

/** The names of the divisions the screen draws in a whole cycle: the division line of the frame on each turn. */
async function divisionsOnScreen(page: Page): Promise<Set<string>> {
  const names = new Set<string>();
  await walk(page, async () => {
    for (const el of await page.getByTestId("tvc-division").all()) names.add((await el.innerText()).trim());
  });
  return names;
}

/** A marker only a page that was never reloaded keeps. */
const mark = (page: Page) => page.evaluate(() => ((window as unknown as { __kept: number }).__kept = 1));
const kept = (page: Page) => page.evaluate(() => (window as unknown as { __kept?: number }).__kept);

// ── 1. holding until a division starts ────────────────────────────────────────────────────────────────────────────────────

test.describe("hall TV slideshow", () => {
  test("holds until a division starts, then draws the channel by itself, with no reload", async ({ browser, request }) => {
    test.setTimeout(150_000);
    const comp = await newCompetition(request, "holding");
    const div = await division(request, comp.id, "Open", ["Hana", "Arun", "Mei", "Joost"].map((n) => `${n} ${nonce()}`));
    const link = await slideshowLink(request, comp.id);

    const { page, close } = await anonymous(browser);
    try {
      const response = await page.goto(`/tv/${link.code}`);
      expect(response?.status()).toBe(200);
      const headers = response!.headers();
      expect(headers["cache-control"]).toContain("no-store");
      expect(headers["x-robots-tag"]).toContain("noindex");
      await expect(page.getByTestId("tvc-screen")).toBeVisible();
      await expect(page.getByTestId("tvc-holding"), "nothing has started: the holding scene").toBeVisible();
      await expect(page.getByTestId("tvc-table")).toHaveCount(0);
      await mark(page);

      expect((await start(request, div.id)).status).toBeLessThan(300);
      // The screen's own poll finds it: no reload. A holding screen has no division to hear a start on, so it reads every ten seconds (PAGE_IDLE_MS,
      // not the court screens' minute), and the holding turn gives way after its own nine.
      await expect(page.getByTestId("tvc-holding")).toHaveCount(0, { timeout: 45_000 });
      await expect(page.getByTestId("tvc-frame")).toBeVisible();
      expect(await kept(page), "the page was not reloaded").toBe(1);
    } finally {
      await close();
    }
  });

  // ── 2. the rotation ───────────────────────────────────────────────────────────────────────────────────────────────────────

  test("a table, up next and results rotate, and a live match comes every other turn", async ({ browser, request }) => {
    test.setTimeout(240_000);
    const comp = await newCompetition(request, "rotation");
    const div = await division(request, comp.id, "Open", ["Hana", "Arun", "Mei", "Joost"].map((n) => `${n} ${nonce()}`), { start: true });
    const { courts } = await seedVenueWithCourts(request, [`Show Court ${nonce()}`]);
    const [done, upNext, live] = div.fixtureIds;
    await playOut(request, done!); // a result
    await plan(request, upNext!, courts[0]!.id); // an up next
    await post(request, live!, "core.start"); // a match in play
    const link = await slideshowLink(request, comp.id);

    const { page, close } = await anonymous(browser);
    try {
      await page.goto(`/tv/${link.code}`);
      await expect(page.getByTestId("tvc-turn")).toBeAttached();
      // Nobody presses a key: the screen's own rhythm. Seven turns is table, live, up next, live, results, live and the table again.
      const turns: string[] = [];
      const deadline = Date.now() + 150_000;
      while (turns.length < 7 && Date.now() < deadline) {
        const key = await turnOf(page);
        if (key !== null && key !== turns.at(-1)) turns.push(key);
        await page.waitForTimeout(400);
      }
      expect(turns.length, `the screen walked its turns (saw ${JSON.stringify(turns)})`).toBe(7);
      // Every other turn is the live match: the first is a scene of the division, the second the live one, and so on.
      const kinds = turns.map((key) => (isLive(key) ? "live" : (/:(table|upnext|bracket|results|champion)\b/.exec(key)?.[1] ?? key)));
      expect(kinds.filter((_, i) => i % 2 === 1).every((k) => k === "live"), `every other turn is live: ${JSON.stringify(kinds)}`).toBe(true);
      expect(kinds.filter((_, i) => i % 2 === 0).some((k) => k === "live"), `and the others are not: ${JSON.stringify(kinds)}`).toBe(false);
      expect(new Set(kinds.filter((k) => k !== "live")), "the three scenes of the division").toEqual(new Set(["table", "upnext", "results"]));
      expect(turns.filter(isLive).every((k) => k === `live:${live}`), "and the live turn is the match in play").toBe(true);
    } finally {
      await close();
    }
  });

  // ── 3. a point, a result, a void ──────────────────────────────────────────────────────────────────────────────────────────

  test("a point shows on the live scene, deciding it makes it the results headline, and voiding takes it out again", async ({ browser, request }) => {
    test.setTimeout(360_000);
    const comp = await newCompetition(request, "ledger");
    const div = await division(request, comp.id, "Open", ["Hana", "Arun", "Mei", "Joost"].map((n) => `${n} ${nonce()}`), { start: true });
    const fixtureId = div.fixtureIds[0]!;
    const sides = await sidesOf(request, fixtureId);
    const winner = await nameOf(sides.home);
    await post(request, fixtureId, "core.start");
    const link = await slideshowLink(request, comp.id);

    const { page, close } = await anonymous(browser);
    try {
      await page.goto(`/tv/${link.code}`);
      await expect(page.getByTestId("tvc-turn")).toBeAttached();
      await mark(page);

      const onLive = () => stepUntil(page, async () => (await page.getByTestId("tvc-live").count()) > 0);
      const figures = async (): Promise<string[]> => (await page.getByTestId("tvc-live").locator('[data-testid^="tv-figure-"]').allInnerTexts()).map((t) => t.trim());

      // A point: home takes the first rally. The live scene's figures follow the ledger (the poll runs at five seconds with a match in play).
      expect(await onLive(), "premise: the live scene is on the cycle").toBe(true);
      const before = await figures();
      await post(request, fixtureId, "badminton.rally", { wonBy: sides.home });
      await expect
        .poll(
          async () => {
            await onLive();
            return (await figures()).join("-");
          },
          { timeout: 60_000, intervals: [2_000] },
        )
        .not.toBe(before.join("-"));
      expect((await figures()).join("-"), "one rally was played: the figures are one and zero in some order").toMatch(/^(1-0|0-1)$/);

      // Decided: home wins 41 more straight rallies (two games to nil). The match leaves the live scene and heads the results.
      await rallies(request, fixtureId, sides.home, 41);
      const headline = async (): Promise<string | null> => {
        const found = await stepUntil(page, async () => (await page.getByTestId("tvc-headline").count()) > 0);
        return found ? ((await page.getByTestId("tvc-headline").innerText()) ?? null) : null;
      };
      await expect.poll(async () => (await headline()) ?? "", { timeout: 60_000, intervals: [2_000] }).toContain(winner);

      // Voided: the deciding rally is taken back. The result goes, and so does its headline (the cached deck was dropped, not held).
      const deciding = (await withDb((sql) => sql<{ id: string }[]>`select id from score_events where fixture_id = ${fixtureId} and type = 'badminton.rally' order by seq desc limit 1`))[0]!;
      await post(request, fixtureId, "core.void", { event_id: deciding.id });
      await expect.poll(async () => (await headline()) ?? "", { timeout: 60_000, intervals: [2_000] }).not.toContain(winner);
      expect(await kept(page), "the page was not reloaded through any of it").toBe(1);
    } finally {
      await close();
    }
  });

  // ── 4. the ticks ──────────────────────────────────────────────────────────────────────────────────────────────────────────

  test("unticking a division takes it off the screen without a reload, and ticking all brings it back", async ({ browser, request }) => {
    test.setTimeout(240_000);
    const comp = await newCompetition(request, "ticks");
    const a = await division(request, comp.id, `Alpha ${nonce()}`, ["Hana", "Arun", "Mei", "Joost"].map((n) => `${n} ${nonce()}`), { start: true });
    const b = await division(request, comp.id, `Bravo ${nonce()}`, ["Lena", "Omar", "Tess", "Ravi"].map((n) => `${n} ${nonce()}`), { start: true });
    const link = await slideshowLink(request, comp.id);

    const { page, close } = await anonymous(browser);
    try {
      await page.goto(`/tv/${link.code}`);
      await expect(page.getByTestId("tvc-turn")).toBeAttached();
      await mark(page);
      expect([...(await divisionsOnScreen(page))].sort(), "both divisions to start with").toEqual([a.name, b.name].sort());

      const ticked = await apiJson<{ division_ids: string[] | null }>(request, `/api/v1/competitions/${comp.id}/tv-links/${link.id}`, "PATCH", { division_ids: [a.id] });
      expect(ticked.status, JSON.stringify(ticked.error)).toBe(200);
      await expect
        .poll(async () => [...(await divisionsOnScreen(page))].sort().join("|"), { timeout: 90_000, intervals: [3_000] })
        .toBe(a.name);

      const all = await apiJson<{ division_ids: string[] | null }>(request, `/api/v1/competitions/${comp.id}/tv-links/${link.id}`, "PATCH", { division_ids: null });
      expect(all.status).toBe(200);
      await expect
        .poll(async () => [...(await divisionsOnScreen(page))].sort().join("|"), { timeout: 90_000, intervals: [3_000] })
        .toBe([a.name, b.name].sort().join("|"));
      expect(await kept(page), "the page was not reloaded").toBe(1);
    } finally {
      await close();
    }
  });

  test("the organiser's Screens card makes the link, and its ticks reach the screen the same way", async ({ page, browser, request }) => {
    test.setTimeout(240_000);
    const comp = await newCompetition(request, "card");
    const orgSlug = (await withDb((sql) => sql<{ slug: string }[]>`select o.slug from organizations o join competitions c on c.org_id = o.id where c.id = ${comp.id}`))[0]!.slug;
    const a = await division(request, comp.id, `Alpha ${nonce()}`, ["Hana", "Arun", "Mei", "Joost"].map((n) => `${n} ${nonce()}`), { start: true });
    const b = await division(request, comp.id, `Bravo ${nonce()}`, ["Lena", "Omar", "Tess", "Ravi"].map((n) => `${n} ${nonce()}`), { start: true });
    await page.goto(`/o/${orgSlug}/c/${comp.slug}/screens`);
    const card = page.getByTestId("tv-slideshow");
    await expect(card).toBeVisible();
    // Said before the link exists, and in words: who can see it.
    await expect(card.getByTestId("tv-slideshow-reach")).toContainText("every table, bracket and result");
    // This competition is private (the rig above), so the card says the link shows it anyway; a public one's card does not (panel suite).
    await expect(card.getByTestId("tv-slideshow-reach")).toContainText("even if this competition is private");
    await expect(card.getByTestId("tv-scoring-qr"), "a slideshow has no scoring switch").toHaveCount(0);
    await card.getByTestId("tv-create").click();
    await expect(card.getByTestId("tv-link-url")).toBeVisible();
    const code = /\/tv\/([A-Z2-7]{8})$/.exec(await card.getByTestId("tv-link-url").inputValue())![1]!;
    const boxes = card.getByTestId("tv-division");
    await expect(boxes).toHaveCount(2);
    for (const box of await boxes.all()) await expect(box, "every division starts ticked").toBeChecked();

    // Untick Bravo: the stored ticks are Alpha's alone; Alpha's box is now the last and locked.
    await card.locator(`[data-division-id="${b.id}"]`).uncheck();
    await expect(card.locator(`[data-division-id="${a.id}"]`)).toBeDisabled();
    expect(
      (await withDb((sql) => sql<{ division_ids: string[] | null }[]>`select division_ids from tv_links where code = ${code}`))[0]!.division_ids,
      "the table holds what the card shows",
    ).toEqual([a.id]);
    await expectNoHorizontalScroll(page);

    const tv = await anonymous(browser);
    try {
      await tv.page.goto(`/tv/${code}`);
      await expect(tv.page.getByTestId("tvc-turn")).toBeAttached();
      expect([...(await divisionsOnScreen(tv.page))], "the screen shows only the ticked division").toEqual([a.name]);
    } finally {
      await tv.close();
    }
  });

  // ── 5. a link that stops opening ─────────────────────────────────────────────────────────────────────────────────────────

  test("a revoked link turns the open screen into Link replaced (never the holding scene), and a regenerated one opens on its new code", async ({ browser, request }) => {
    test.setTimeout(180_000);
    const comp = await newCompetition(request, "revoked");
    await division(request, comp.id, "Open", ["Hana", "Arun", "Mei", "Joost"].map((n) => `${n} ${nonce()}`), { start: true });
    const first = await slideshowLink(request, comp.id);

    const { page, close } = await anonymous(browser);
    try {
      await page.goto(`/tv/${first.code}`);
      await expect(page.getByTestId("tvc-frame")).toBeVisible();
      const renewed = await apiJson<{ id: string; code: string }>(request, `/api/v1/competitions/${comp.id}/tv-links/${first.id}/regenerate`, "POST");
      expect(renewed.status, JSON.stringify(renewed.error)).toBeLessThan(300);
      // The open tab was showing, and now the link answers nothing: the court screens' own words, and no holding scene.
      await expect(page.getByTestId("tv-unavailable")).toContainText("Link replaced", { timeout: 60_000 });
      await expect(page.getByTestId("tvc-holding")).toHaveCount(0);
      await expect(page.getByTestId("tvc-frame")).toHaveCount(0);
      expect(page.url(), "it stayed on its address").toContain(`/tv/${first.code}`);

      const gone = await page.goto(`/tv/${first.code}`);
      expect(gone?.status(), "a fresh visit to the retired code is the neutral 404").toBe(404);
      const fresh = await page.goto(`/tv/${renewed.data!.code}`);
      expect(fresh?.status()).toBe(200);
      await expect(page.getByTestId("tvc-screen"), "the new code opens the channel").toBeVisible();

      const revoked = await apiJson(request, `/api/v1/competitions/${comp.id}/tv-links/${renewed.data!.id}`, "DELETE");
      expect(revoked.status).toBeLessThan(300);
      await expect(page.getByTestId("tv-unavailable")).toContainText("Link replaced", { timeout: 60_000 });
      await expect(page.getByTestId("tvc-holding")).toHaveCount(0);
    } finally {
      await close();
    }
  });

  // ── 6. the pixels ────────────────────────────────────────────────────────────────────────────────────────────────────────

  /** A pair's name of exactly 43 characters: two players of twenty and the separator the product writes a pair with. */
  const GIVEN = ["Bartholomew", "Anastasia", "Maximilian", "Wilhelmina", "Evangeline", "Cornelius", "Theodora", "Leopold", "Isadora", "Fitzgerald", "Gwendolyn", "Hortensia", "Ignatius", "Jedediah", "Katarina", "Lysander"];
  const pairName = (i: number): string => {
    const player = (n: number): string => {
      const given = GIVEN[n % GIVEN.length]!;
      return `${given} ${"Montgomery-Featherstonehaugh".slice(0, 20 - given.length - 1)}`;
    };
    const name = `${player(i)} / ${player(i + 8)}`;
    if (name.length !== 43) throw new Error(`a 43-character pair name, got ${name.length}: ${name}`);
    return name;
  };

  test("nothing leaves the frame and no name is cut but a pair's players in the results scene: a double elimination of eight pairs with 43-character names and a set-sport score beside a football league, on every turn", async ({ browser, request }) => {
    test.setTimeout(300_000);
    const comp = await newCompetition(request, "fit");
    const names = Array.from({ length: 8 }, (_, i) => pairName(i));
    const div = await division(request, comp.id, "Doubles", names, { kind: "double_elim", entrantKind: "pair", start: true });
    // A set-sport result in the bracket: three games, so the score has its own columns; and a match in play beside it.
    const [first, second] = await playable(request, div.id);
    expect(first && second, "a first round with seated pairs").toBeTruthy();
    await playOut(request, first!, [[21, 19], [17, 21], [21, 18]]);
    await post(request, second!, "core.start");
    // The second sport on the same screen: a football league of four with one result in it (a goal sport's table and score shape).
    const football = await division(request, comp.id, "Football", ["Lysander", "Katarina", "Jedediah", "Ignatius"].map((n) => `${n} Featherstonehaugh-${nonce()}`), { sport: "football", start: true });
    const [kickoff] = await playable(request, football.id);
    expect(kickoff, "a football fixture with both sides seated").toBeTruthy();
    await playFootball(request, kickoff!);
    const link = await slideshowLink(request, comp.id);

    const { page, close } = await anonymous(browser);
    try {
      await page.goto(`/tv/${link.code}`);
      await expect(page.getByTestId("tvc-turn")).toBeAttached();
      await expectNoHorizontalScroll(page);

      let namesMeasured = 0;
      let bracketNames = 0;
      // The one name the design cuts: in the results scene a pair's two players share one line and each is cut with an ellipsis of its own
      // at extreme length (Task 5, `fit.test.tsx`: "each cut with an ellipsis of its own"). Every other name is held to NOT being cut.
      let strictNames = 0;
      let exemptNames = 0;
      let exemptCut = 0;
      let wrappedMeasured = 0;
      let turnsChecked = 0;
      const seen = await walk(page, async (key) => {
        const m = await page.evaluate(() => {
          const frame = document.querySelector('[data-testid="tvc-frame"]')!.getBoundingClientRect();
          const turn = document.querySelector('[data-testid="tvc-turn"]')!;
          const outside: string[] = [];
          for (const el of Array.from(turn.querySelectorAll<HTMLElement>("*"))) {
            const r = el.getBoundingClientRect();
            if (r.width === 0 || r.height === 0) continue;
            if (r.left < frame.left - 1 || r.right > frame.right + 1 || r.top < frame.top - 1 || r.bottom > frame.bottom + 1) {
              outside.push(`${el.tagName.toLowerCase()}.${String(el.className).split(" ")[0]} ${Math.round(r.left)},${Math.round(r.top)},${Math.round(r.right)},${Math.round(r.bottom)}`);
            }
          }
          const names = Array.from(turn.querySelectorAll<HTMLElement>(".tvc-name:not(.tv-name-pair), .tvc-name .tv-name-part")).map((el) => ({
            text: (el.textContent ?? "").trim(),
            cut: el.scrollWidth > el.clientWidth + 1,
            size: parseFloat(getComputedStyle(el).fontSize),
            inBracket: el.closest('[data-testid="tvc-bracket"]') !== null,
            pairPlayer: el.matches(".tv-name-part") && el.closest(".tv-name-pair") !== null,
            ellipsis: getComputedStyle(el).textOverflow === "ellipsis",
          }));
          const wrapped = Array.from(turn.querySelectorAll<HTMLElement>(".tvc-name.tv-name-pair")).map((el) => ({
            text: (el.textContent ?? "").trim(),
            cut: el.scrollHeight > el.clientHeight + 1 || el.scrollWidth > el.clientWidth + 1,
          }));
          return { frame: { w: Math.round(frame.width), h: Math.round(frame.height) }, outside, names, wrapped };
        });
        expect(m.frame, `${key}: the frame is the screen's`).toEqual({ w: FRAME.width, h: FRAME.height });
        expect(m.outside, `${key}: nothing leaves the frame`).toEqual([]);
        const inResults = /:results\b/.test(key);
        for (const n of m.names) {
          if (inResults && n.pairPlayer) {
            exemptNames++;
            // Cut by design, but only WITH an ellipsis: a player clipped silently, with nothing to say a name goes on, is still a defect.
            if (n.cut) {
              expect(n.ellipsis, `${key}: "${n.text}" is cut without an ellipsis`).toBe(true);
              exemptCut++;
            }
          } else {
            expect(n.cut, `${key}: "${n.text}" is cut`).toBe(false);
            strictNames++;
          }
          if (n.inBracket) {
            expect(n.size, `${key}: bracket name "${n.text}" is drawn at ${n.size}px`).toBeGreaterThanOrEqual(16);
            bracketNames++;
          }
          namesMeasured++;
        }
        for (const n of m.wrapped) expect(n.cut, `${key}: "${n.text}" is cut`).toBe(false);
        namesMeasured += m.wrapped.length;
        wrappedMeasured += m.wrapped.length;
        turnsChecked++;
      });
      console.log(`slideshow fit: ${turnsChecked} turns, ${namesMeasured} names measured, ${bracketNames} in a bracket, ${strictNames} held strict, ${exemptNames} pair players exempt in the results scene (${exemptCut} of them cut with an ellipsis)`);
      expect(seen.length, "the whole cycle was walked").toBeGreaterThanOrEqual(4);
      expect(turnsChecked).toBe(seen.length);
      expect(namesMeasured, "anti-vacuity: names were measured, printed above").toBeGreaterThan(0);
      expect(bracketNames, "and some of them are the bracket's").toBeGreaterThan(0);
      expect(strictNames, "anti-vacuity: names were held to not being cut").toBeGreaterThan(0);
      expect(exemptNames, "anti-vacuity: the results scene's pair players were reached, so the exemption is exercised").toBeGreaterThan(0);
      expect(strictNames + exemptNames, "every name measured fell into exactly one of the two").toBe(namesMeasured - wrappedMeasured);
      expect(seen.some((k) => k.includes(":bracket")), "the bracket is a turn of the cycle").toBe(true);
      expect(seen.filter((k) => k.startsWith(`${football.id}:`)).length, "the football division's own turns were walked and measured").toBeGreaterThan(0);
    } finally {
      await close();
    }
  });

  test("no QR and no scoring link on any turn, even with a court link beside it whose switch is on", async ({ browser, request }) => {
    test.setTimeout(240_000);
    const comp = await newCompetition(request, "noqr");
    const div = await division(request, comp.id, "Open", ["Hana", "Arun", "Mei", "Joost"].map((n) => `${n} ${nonce()}`), { start: true });
    const { courts } = await seedVenueWithCourts(request, [`Show Court ${nonce()}`, `Side Court ${nonce()}`]);
    // A channel only has the scenes it has content for: a match in play on the court the QR belongs to, plus a result and an up next,
    // so the cycle is a table, up next, results and the live match between them, and not the table and the live match alone.
    const [live, done, upNext] = div.fixtureIds;
    await plan(request, live!, courts[0]!.id);
    await post(request, live!, "core.start");
    await playOut(request, done!);
    await plan(request, upNext!, courts[1]!.id);
    // The pair: a court screen of the same match with its scoring QR on, which DOES draw one.
    const court = await apiJson<{ id: string; code: string }>(request, `/api/v1/competitions/${comp.id}/tv-links`, "POST", { kind: "court", court_id: courts[0]!.id });
    expect(court.status, JSON.stringify(court.error)).toBeLessThan(300);
    const on = await apiJson(request, `/api/v1/competitions/${comp.id}/tv-links/${court.data!.id}`, "PATCH", { scoring_qr: true });
    expect(on.status, JSON.stringify(on.error)).toBe(200);
    const link = await slideshowLink(request, comp.id);

    const { page, close } = await anonymous(browser);
    try {
      await page.goto(`/tv/${court.data!.code}`);
      await expect(page.getByTestId("tv-qr"), "premise: the court's own screen draws the QR").toBeVisible({ timeout: 30_000 });
      await page.goto(`/tv/${link.code}`);
      await expect(page.getByTestId("tvc-turn")).toBeAttached();
      let checked = 0;
      const seen = await walk(page, async (key) => {
        expect(await page.locator('[data-testid^="tv-qr"], [data-testid*="qr"]').count(), `${key}: no QR`).toBe(0);
        expect(await page.locator("svg[role='img'][aria-label*='QR' i]").count(), `${key}: no QR image`).toBe(0);
        const html = await page.content();
        expect(html, `${key}: no scoring path in the page`).not.toMatch(/\/score\/|dl_[A-Za-z0-9]{6,}/);
        checked++;
      });
      expect(checked, "anti-vacuity: turns were checked").toBeGreaterThanOrEqual(3);
      expect(checked, "every turn the walk reached was checked").toBe(seen.length);
      expect(seen.some(isLive), "the live scene, which embeds the court's board and so could draw its QR, was one of them").toBe(true);
      expect(seen.some((k) => !isLive(k)), "and so were scenes of the division").toBe(true);
    } finally {
      await close();
    }
  });

  test("reduced motion draws no net line on a change of scene; the same change with motion on does draw it", async ({ browser, request }) => {
    test.setTimeout(150_000);
    const comp = await newCompetition(request, "motion");
    const div = await division(request, comp.id, "Open", ["Hana", "Arun", "Mei", "Joost"].map((n) => `${n} ${nonce()}`), { start: true });
    // A channel with ONE scene has nowhere for a key press to go (a started league nobody has played or planned is a table alone): a result
    // and an up next make three, so every press is a change of scene.
    const { courts } = await seedVenueWithCourts(request, [`Show Court ${nonce()}`]);
    const [done, upNext] = div.fixtureIds;
    await playOut(request, done!);
    await plan(request, upNext!, courts[0]!.id);
    const link = await slideshowLink(request, comp.id);

    const reduced = await anonymous(browser, { reducedMotion: "reduce" });
    try {
      await reduced.page.goto(`/tv/${link.code}`);
      await expect(reduced.page.getByTestId("tvc-turn")).toBeAttached();
      let changes = 0;
      for (let i = 0; i < 4; i++) {
        const before = await turnOf(reduced.page);
        await reduced.page.keyboard.press("ArrowRight");
        await expect.poll(() => turnOf(reduced.page), { timeout: 4_000, intervals: [50] }).not.toBe(before);
        expect(await reduced.page.getByTestId("tvc-net").count(), "no net line on a cut").toBe(0);
        expect(await reduced.page.getByTestId("tvc-turn-out").count(), "and no scene held under the new one").toBe(0);
        changes++;
      }
      expect(changes, "anti-vacuity: changes were made").toBe(4);
    } finally {
      await reduced.close();
    }

    const full = await anonymous(browser, { reducedMotion: "no-preference" });
    try {
      await full.page.goto(`/tv/${link.code}`);
      await expect(full.page.getByTestId("tvc-turn")).toBeAttached();
      await full.page.keyboard.press("ArrowRight");
      await expect(full.page.getByTestId("tvc-net"), "the pair: with motion on, a change draws the net").toHaveCount(1, { timeout: 2_000 });
    } finally {
      await full.close();
    }
  });
});
