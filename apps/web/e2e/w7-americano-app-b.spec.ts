import { test, expect } from "@playwright/test";
import { builtinModules } from "@seazn/engine/sports";
import { TIME_CALLED_EVENT, TIME_CALLED_NOT_OFFERED } from "../src/lib/time-called-policy";
import { TAG, apiJson, divisionPath, enclosingStageCard, expectNoHorizontalScroll, openStagePanel } from "./helpers";
import { dismissCookieBanner } from "./scorepad-a11y-kit";
import { AMERICANO_MAX_PLAYERS } from "@seazn/engine/scheduling";
import { builderAtFormat, say, shot, startedSession } from "./support/w7-americano-kit";

// W7a americano and mexicano, app PR B (spec 2026-12-03-format-matrix-w7-americano-mexicano-ladder-design.md; rulebook-W7-americano-mexicano-ladder.md).
// One describe per task that owes a browser-session proof, each driven over the real routes with the organiser's own session.
//
// EXPECTED VALUES. The sport is one the engine (12.0.0) lets hold a Time (`americano` declared), read off the registry; the code and the
// event type are the product's own constants.
//
// SERIAL OR NOT. No describe shares module state: every test builds its own competition and division over the v1 API, so the file runs in
// the default parallel project and no describe is serial.

// T2 (RB7-T5): engine 12.0.0 admits `core.time_called` on a timed match of every americano sport; the app does not offer timed rounds yet, so
// its own Time guard refuses a Time on every fixture - by name, before the fold, with the app's reason and never the engine's message - and
// nothing is written.
test.describe("W7a-B T2 bump", () => {
  test("core.time_called on a badminton league fixture in play is 422 TIME_CALLED_NOT_OFFERED (not_americano), with no engine message, and nothing is written", async ({ request }) => {
    const badminton = builtinModules.find((m) => m.key === "badminton")!;
    expect(badminton.americano, "premise: 12.0.0 lets badminton hold a Time").toBeDefined();
    const comp = await apiJson<{ id: string }>(request, "/api/v1/competitions", "POST", { ends_on: "2030-12-31", name: `W7a-B T2 Time ${TAG}`, visibility: "private" });
    expect(comp.status, JSON.stringify(comp.error)).toBe(201);
    const div = await apiJson<{ id: string }>(request, `/api/v1/competitions/${comp.data!.id}/divisions`, "POST", {
      name: "Badminton league",
      sport_key: "badminton",
      variant_key: Object.keys(badminton.variants)[0]!,
      config: { entrants: { kinds: ["individual"], defaultKind: "individual" } },
    });
    expect(div.status, JSON.stringify(div.error)).toBe(201);
    const divisionId = div.data!.id;
    const entrants = [];
    for (let i = 1; i <= 2; i++) {
      const p = await apiJson<{ id: string }>(request, "/api/v1/persons", "POST", { full_name: `W7a-B T2 ${i} ${TAG}`, consent: {} });
      expect(p.status, JSON.stringify(p.error)).toBe(201);
      entrants.push({ kind: "individual", display_name: `W7a-B T2 ${i} ${TAG}`, seed: i, members: [{ person_id: p.data!.id, is_captain: false, roles: [] }] });
    }
    expect((await apiJson(request, `/api/v1/divisions/${divisionId}/entrants`, "POST", entrants)).status).toBe(201);
    const stage = await apiJson<{ id: string }>(request, `/api/v1/divisions/${divisionId}/stages`, "POST", { seq: 1, kind: "league", name: "League", config: {} });
    expect(stage.status, JSON.stringify(stage.error)).toBe(201);
    const gen = await apiJson(request, `/api/v1/stages/${stage.data!.id}/generate`, "POST");
    expect(gen.status, JSON.stringify(gen.error)).toBeLessThan(300);
    expect((await apiJson(request, `/api/v1/divisions/${divisionId}/start`, "POST")).status).toBeLessThan(300);
    const fixtures = (await apiJson<{ id: string }[]>(request, `/api/v1/divisions/${divisionId}/fixtures`)).data!;
    expect(fixtures.length, "premise: the league drew a fixture").toBeGreaterThan(0);
    const fx = fixtures[0]!.id;
    const start = await apiJson(request, `/api/v1/fixtures/${fx}/events`, "POST", { expected_seq: 0, type: "core.start", payload: {} });
    expect(start.status, JSON.stringify(start.error)).toBeLessThan(300);

    const time = await apiJson(request, `/api/v1/fixtures/${fx}/events`, "POST", { expected_seq: 1, type: TIME_CALLED_EVENT, payload: {} });
    expect([time.status, time.error?.code]).toEqual([422, TIME_CALLED_NOT_OFFERED]);
    expect((time.error as { reason?: unknown } | undefined)?.reason, "the app's reason").toBe("not_americano");
    // Never the engine's refusal: its codes, its reasons, its English.
    expect(time.error?.message ?? "").not.toMatch(/INVALID_EVENT|time_called_unsupported|time_called_not_timed|not timed/i);
    const events = await apiJson<{ type: string }[]>(request, `/api/v1/fixtures/${fx}/events`);
    expect(events.data?.map((e) => e.type), "nothing written").toEqual(["core.start"]);
  });
});

// T4 (X-AM-9; RB7-S2, S4, S8; FX-G10): an americano court scored on its sport's OWN events banks that sport's points on the panel's read.
// Table tennis (the smoke drives badminton; the DB suite sweeps all five offered sports): the stage's rules shorten the match to one game
// (`PUT /stages/{id}/rules {bestOf: 1}`, ruling 329), the court is played rally by rally to the variant's `finalSetTo` (read off the
// engine) against 7, and `GET /stages/{id}/americano` prints that score on the court and on each of the four players' rows.
test.describe("W7a-B T4 per-sport points", () => {
  test("a table tennis americano court decided by rallies prints its points on the court and banks them for both players of each pair", async ({ request }) => {
    const tt = builtinModules.find((m) => m.key === "tabletennis")!;
    expect(tt.americano, "premise: table tennis declares a points entry").toBeDefined();
    const variant = Object.keys(tt.variants)[0]!;
    const target = (tt.variants as Record<string, { finalSetTo?: number }>)[variant]?.finalSetTo ?? 11;
    const LOSER = 7;
    const comp = await apiJson<{ id: string }>(request, "/api/v1/competitions", "POST", { ends_on: "2030-12-31", name: `W7a-B T4 points ${TAG}`, visibility: "private" });
    expect(comp.status, JSON.stringify(comp.error)).toBe(201);
    const div = await apiJson<{ id: string }>(request, `/api/v1/competitions/${comp.data!.id}/divisions`, "POST", { name: "Table tennis americano", sport_key: "tabletennis", variant_key: variant, config: {} });
    expect(div.status, JSON.stringify(div.error)).toBe(201);
    const divisionId = div.data!.id;
    const entrants = [];
    for (let i = 1; i <= 4; i++) {
      const p = await apiJson<{ id: string }>(request, "/api/v1/persons", "POST", { full_name: `W7a-B T4 ${i} ${TAG}`, consent: {} });
      expect(p.status, JSON.stringify(p.error)).toBe(201);
      entrants.push({ kind: "individual", display_name: `W7a-B T4 ${i} ${TAG}`, seed: i, members: [{ person_id: p.data!.id, is_captain: false, roles: [] }] });
    }
    expect((await apiJson(request, `/api/v1/divisions/${divisionId}/entrants`, "POST", entrants)).status).toBe(201);
    const stage = await apiJson<{ id: string }>(request, `/api/v1/divisions/${divisionId}/stages`, "POST", {
      seq: 1,
      kind: "americano",
      name: "Americano",
      config: { mode: "americano", courtCount: 1, rounds: 3 },
    });
    expect(stage.status, JSON.stringify(stage.error)).toBe(201);
    const stageId = stage.data!.id;
    const rules = await apiJson(request, `/api/v1/stages/${stageId}/rules`, "PUT", { rules: { bestOf: 1 } });
    expect(rules.status, JSON.stringify(rules.error)).toBe(200);
    expect((await apiJson(request, `/api/v1/stages/${stageId}/generate`, "POST")).status).toBeLessThan(300);
    expect((await apiJson(request, `/api/v1/divisions/${divisionId}/start`, "POST")).status).toBeLessThan(300);

    type View = {
      rounds: { matches: { fixture_id: string; team1: { entrant_id: string; score: number | null; players: { person_id: string }[] }; team2: { entrant_id: string; score: number | null; players: { person_id: string }[] } }[] }[];
      leaderboard: { person_id: string; points: number; diff: number }[];
    };
    const view = async () => (await apiJson<View>(request, `/api/v1/stages/${stageId}/americano`)).data!;
    const court = (await view()).rounds[0]!.matches[0]!;
    expect([court.team1.score, court.team2.score], "nothing counted before play").toEqual([null, null]);
    const wonBy: string[] = [];
    for (let i = 0; i < LOSER; i++) wonBy.push(court.team1.entrant_id, court.team2.entrant_id);
    for (let i = 0; i < target - LOSER; i++) wonBy.push(court.team1.entrant_id);
    let seq = 0;
    for (const ev of [{ type: "core.start", payload: {} }, ...wonBy.map((id) => ({ type: "tabletennis.rally", payload: { wonBy: id } }))]) {
      const res = await apiJson<{ seq: number }>(request, `/api/v1/fixtures/${court.fixture_id}/events`, "POST", { expected_seq: seq, ...ev });
      expect(res.status, `${ev.type} at ${seq}: ${JSON.stringify(res.error)}`).toBe(201);
      seq = res.data!.seq;
    }
    const after = await view();
    const scored = after.rounds[0]!.matches.find((m) => m.fixture_id === court.fixture_id)!;
    expect([scored.team1.score, scored.team2.score], "the court prints the rally points").toEqual([target, LOSER]);
    const by = new Map(after.leaderboard.map((r) => [r.person_id, r]));
    for (const p of scored.team1.players) expect([by.get(p.person_id)?.points, by.get(p.person_id)?.diff], "home player").toEqual([target, target - LOSER]);
    for (const p of scored.team2.players) expect([by.get(p.person_id)?.points, by.get(p.person_id)?.diff], "away player").toEqual([LOSER, LOSER - target]);
    expect(scored.team1.players.length + scored.team2.players.length, "anti-vacuity: four players checked").toBe(4);
  });
});

// T5 (RB7-S1, S4, S6; ruling 329; R24 pick 1): the americano panel opens the SPORT'S OWN scorer, and the match length is the stage's rules. A badminton
// americano of eight: Best of 1 is set in the stage's editor (`stage-format-editor`), court 1's link opens the badminton pad at that fixture, one
// 21-15 game decides the court, and the table shows 21 and 15. The panel itself posts nothing - the pad's own Set score sheet does.
test.describe("W7a-B T5 panel and stage rules", () => {
  test("a badminton americano of 8 set to Best of 1: court 1's link opens the badminton pad, 21-15 decides it after one game, and the table shows 21 / 15", async ({ page, request }) => {
    test.setTimeout(180_000);
    const STEP_MS = 20_000;
    const badminton = builtinModules.find((m) => m.key === "badminton")!;
    expect(badminton.americano, "premise: badminton declares a points entry").toBeDefined();
    const session = await startedSession(request, { mode: "americano", name: "W7B T5", tag: TAG, sport: "badminton", variant: "bwf", start: false });

    // 1-2. Best of 1 in the stage's own rules, through the editor.
    await page.goto(await divisionPath(request, session.divisionId, "?tab=fixtures"));
    await dismissCookieBanner(page);
    const row = page.getByTestId(`stage-format-row-${session.stageId}`);
    await expect(row).toBeVisible({ timeout: STEP_MS });
    await openStagePanel(enclosingStageCard(row), "format");
    await expect(row.getByTestId("stage-format-editor")).toBeVisible({ timeout: STEP_MS });
    await row.getByTestId("stage-rule-field-bestOf").getByRole("combobox").selectOption("1");
    await row.getByTestId("stage-format-save").click();
    await expect
      .poll(async () => (await apiJson<{ config: { rules?: { bestOf?: number } } }>(request, `/api/v1/stages/${session.stageId}`)).data?.config.rules?.bestOf, { timeout: STEP_MS })
      .toBe(1);
    expect((await apiJson(request, `/api/v1/divisions/${session.divisionId}/start`, "POST")).status).toBeLessThan(300);

    // 3. Court 1's control is a link to the scorer at that fixture; follow it.
    await page.goto(await divisionPath(request, session.divisionId, "?tab=fixtures"));
    await dismissCookieBanner(page);
    const link = page.locator('[data-testid^="americano-score-"]').first();
    await expect(link).toBeVisible({ timeout: STEP_MS });
    const fixtureId = (await link.getAttribute("data-testid"))!.slice("americano-score-".length);
    await expect(page.locator("input[type=number]"), "the panel has no score boxes").toHaveCount(0);
    await link.click();
    await expect(page).toHaveURL(/\/f\/\d+$/, { timeout: STEP_MS });
    const started = await apiJson<{ seq: number }>(request, `/api/v1/fixtures/${fixtureId}/events`, "POST", { expected_seq: 0, type: "core.start", payload: {} });
    expect(started.status, JSON.stringify(started.error)).toBeLessThan(300);
    await page.reload();

    // 4. The badminton pad: one game, 21-15 (the Set score sheet: a step per side).
    const pad = page.locator('[data-testid="score-pad"]');
    const tile = pad.locator('[data-tile-id="setScore"]');
    await expect(tile, "the badminton pad offers the Set score tile").toBeVisible({ timeout: STEP_MS });
    await tile.click();
    const sheet = pad.locator('[data-role="v3-sheet"]');
    await expect(sheet).toBeVisible({ timeout: STEP_MS });
    for (const value of ["21", "15"]) {
      const field = sheet.getByRole("spinbutton");
      await expect(async () => {
        await field.fill(value);
        await expect(field).toHaveValue(value, { timeout: 1_000 });
      }).toPass({ timeout: STEP_MS });
      await sheet.getByRole("button", { name: "Confirm", exact: true }).click();
    }
    await expect
      .poll(async () => (await apiJson<{ status: string }>(request, `/api/v1/fixtures/${fixtureId}/state`)).data?.status, { timeout: STEP_MS, message: "one game decides the court under Best of 1" })
      .toBe("decided");
    const events = (await apiJson<{ type: string; payload: { home?: number; away?: number } }[]>(request, `/api/v1/fixtures/${fixtureId}/events?since_seq=0`)).data!;
    expect(events.find((e) => e.type === "badminton.game.summary")?.payload).toMatchObject({ home: 21, away: 15 });

    // 5. The table shows 21 and 15 (the court's own read, and each player's total).
    const view = (await apiJson<{ rounds: { matches: { fixture_id: string; team1: { score: number | null }; team2: { score: number | null } }[] }[] }>(request, `/api/v1/stages/${session.stageId}/americano`)).data!;
    const court = view.rounds.flatMap((r) => r.matches).find((m) => m.fixture_id === fixtureId)!;
    expect([court.team1.score, court.team2.score]).toEqual([21, 15]);
    await page.goto(await divisionPath(request, session.divisionId, "?tab=fixtures"));
    const totals = page.locator('[data-testid^="americano-total-"]');
    await expect(totals.filter({ hasText: /^21$/ }), "the home pair's two players bank 21").toHaveCount(2, { timeout: STEP_MS });
    await expect(totals.filter({ hasText: /^15$/ }), "the away pair's two players bank 15").toHaveCount(2);
  });
});

// T6 (X-AM-8; RB7-L1, L4, 328): the table's order is the engine's ONE order (points incl. credit, then diff, then matches won; a full tie
// shares the place). Four players on one court, rounds 1 and 2 both won 21-15 by the home pair: americano rotates partners, so exactly one
// player wins twice (42, +12, 2 won), exactly one loses twice (30, −12, 0 won), and the other two each win one and lose one (36, 0, 1 won):
// level on every key, so they share place 2 - "1", "2=", "2=", "4" whichever partnerships the draw made.
test.describe("W7a-B T6 order", () => {
  test("a generic americano of 4: two players level on points, difference and wins share place 2 and the table reads 1, 2=, 2=, 4", async ({ page, request }) => {
    test.setTimeout(120_000);
    const STEP_MS = 20_000;
    const session = await startedSession(request, { mode: "americano", name: "W7B T6", tag: TAG, players: 4 });
    type View = { rounds: { round_no: number; matches: { fixture_id: string }[] }[]; leaderboard: { person_id: string; place: number; shared: boolean; total: number; pointsTenths: number; diff: number; won: number; split: boolean }[] };
    const view = async () => (await apiJson<View>(request, `/api/v1/stages/${session.stageId}/americano`)).data!;
    let scored = 0;
    for (const roundNo of [1, 2]) {
      const matches = (await view()).rounds.find((r) => r.round_no === roundNo)?.matches ?? [];
      expect(matches.length, `round ${roundNo}: four players fill one court`).toBe(1);
      const id = matches[0]!.fixture_id;
      expect((await apiJson(request, `/api/v1/fixtures/${id}/events`, "POST", { expected_seq: 0, type: "core.start", payload: {} })).status).toBeLessThan(300);
      const res = await apiJson(request, `/api/v1/fixtures/${id}/events`, "POST", { expected_seq: 1, type: "generic.result", payload: { p1Score: 21, p2Score: 15 } });
      expect(res.status, JSON.stringify(res.error)).toBeLessThan(300);
      scored++;
    }
    expect(scored).toBe(2);
    // The wire: places and the tenths the order ranks by (hand-worked above), and no split - an americano draws no seats by the table.
    const board = (await view()).leaderboard;
    expect(board.map((r) => [r.place, r.shared, r.pointsTenths, r.diff, r.won, r.split])).toEqual([
      [1, false, 420, 12, 2, false],
      [2, true, 360, 0, 1, false],
      [2, true, 360, 0, 1, false],
      [4, false, 300, -12, 0, false],
    ]);
    // The screen: the organiser's table reads the shared place as "2=".
    await page.goto(await divisionPath(request, session.divisionId, "?tab=fixtures"));
    await dismissCookieBanner(page);
    const places = page.getByTestId("americano-standings").locator('[data-testid^="americano-place-"]');
    await expect(places).toHaveCount(4, { timeout: STEP_MS });
    expect(await places.allTextContents()).toEqual(["1", "2=", "2=", "4"]);
  });
});

// T7 (X-AM-1 ... X-AM-5; RB7-A3, A4, A6, A9, B1, B2): Generate draws the engine-12 americano. EXPECTED VALUES from the rulebook, never the
// product: a round seats c* = min(courts, floor(players / 4)) courts, so the session is c* x R matches; players - 4c* sit each round; a
// partnership is one pair on one side of one match. The wire carries the shape; the organiser's screen shows one scorer link per match.
test.describe("W7a-B T7 generate", () => {
  // `distinct`: the partnerships the rulebook case pins as never repeated; null where it pins only the sits (6/1/6, RB7-B1).
  const CASES: { players: number; courts: number; rounds: number; partnerships: number; distinct: number | null; sitsEach: number }[] = [
    { players: 8, courts: 2, rounds: 7, partnerships: 28, distinct: 28, sitsEach: 0 }, // X-AM-1 RB7-A4: C(8,2) = 28, each pair once, nobody sits
    { players: 9, courts: 2, rounds: 9, partnerships: 36, distinct: 36, sitsEach: 1 }, // RB7-A3: C(9,2) = 36, one sits a round, each once
    { players: 5, courts: 1, rounds: 5, partnerships: 10, distinct: 10, sitsEach: 1 }, // X-AM-5 RB7-B2: one sits a round, each once, so each plays 4; C(5,2) = 10
    { players: 6, courts: 1, rounds: 6, partnerships: 12, distinct: null, sitsEach: 2 }, // X-AM-5 RB7-B1: two sit a round, each twice
  ];
  for (const c of CASES) {
    test(`${c.players}/${c.courts}/${c.rounds}: ${Math.min(c.courts, Math.floor(c.players / 4)) * c.rounds} matches, ${c.partnerships} partnerships, each player sits ${c.sitsEach}`, async ({ page, request }) => {
      test.setTimeout(120_000);
      const session = await startedSession(request, { mode: "americano", name: "W7B T7", tag: `${TAG}-${c.players}`, players: c.players, courtCount: c.courts, rounds: c.rounds });
      type Side = { players: { person_id: string }[] };
      type View = { rounds: { round_no: number; matches: { fixture_id: string; team1: Side; team2: Side }[] }[] };
      const view = (await apiJson<View>(request, `/api/v1/stages/${session.stageId}/americano`)).data!;
      const want = Math.min(c.courts, Math.floor(c.players / 4)) * c.rounds;
      const matches = view.rounds.flatMap((r) => r.matches);
      expect(matches.length, "c* x R (RB7-A9)").toBe(want);
      const pairs = matches.flatMap((m) => [m.team1, m.team2].map((s) => s.players.map((p) => p.person_id).sort().join("+")));
      expect(pairs.length, "partnerships: two a match").toBe(c.partnerships);
      if (c.distinct !== null) expect(new Set(pairs).size, "none repeated").toBe(c.distinct);
      const everyone = [...new Set(pairs.flatMap((p) => p.split("+")))];
      expect(everyone.length, "every player is seated somewhere").toBe(c.players);
      const sits = new Map(everyone.map((p) => [p, 0]));
      for (const r of view.rounds) {
        const seated = new Set(r.matches.flatMap((m) => [...m.team1.players, ...m.team2.players].map((p) => p.person_id)));
        for (const p of everyone) if (!seated.has(p)) sits.set(p, sits.get(p)! + 1);
      }
      expect([...new Set(sits.values())], "each player sits the same number of rounds").toEqual([c.sitsEach]);
      // The screen: the organiser's rotation shows every match of every round, each with its scorer link.
      await page.goto(await divisionPath(request, session.divisionId, "?tab=fixtures"));
      await dismissCookieBanner(page);
      await expect(page.locator('[data-testid^="americano-score-"]')).toHaveCount(want, { timeout: 20_000 });
    });
  }
});

// T7 (RB7-E14, A11): the builder stops Americano and Mexicano at the engine's 32 players. Past it each card is greyed, cannot be picked, and
// says the field cap's guidance (the en dictionary's sentence, max from the engine); at 32 neither is gated. Desktop here; the phone widths in
// e2e/mobile/w7-americano.spec.ts.
test.describe("W7a-B T7 builder cap", () => {
  test("33 players: Americano and Mexicano are gated with the field-cap guidance; 32: they are not", async ({ page, request }) => {
    test.setTimeout(120_000);
    await page.setViewportSize({ width: 1280, height: 900 });
    const compId = await builderAtFormat(page, request, "W7B T7 cap", AMERICANO_MAX_PLAYERS + 1);
    try {
      for (const key of ["americano", "mexicano"]) {
        const card = page.locator(`label[data-template="${key}"]`);
        await expect(card, `${key} stays on the picker`).toBeVisible();
        await expect(card).toHaveAttribute("data-max-gated", "");
        await expect(card).toHaveAttribute("aria-disabled", "true");
        await expect(card.locator("input"), `${key} cannot be picked`).toBeDisabled();
        await expect(page.getByTestId(`division-builder-max-reason-${key}`)).toHaveText(say("americano.err.AMERICANO_FIELD_CAP", { max: AMERICANO_MAX_PLAYERS }));
      }
      // Only the two rotation cards are gated by a max at this field.
      await expect(page.locator("label[data-max-gated]")).toHaveCount(2);
      await expectNoHorizontalScroll(page);
      await page.locator('label[data-template="americano"]').scrollIntoViewIfNeeded();
      await shot(page, "t7-builder-cap-33");
      await page.getByTestId("division-builder-plan-entrants").fill(String(AMERICANO_MAX_PLAYERS));
      for (const key of ["americano", "mexicano"]) {
        await expect(page.locator(`label[data-template="${key}"]`)).not.toHaveAttribute("data-max-gated", /.*/);
        await expect(page.getByTestId(`division-builder-max-reason-${key}`)).toHaveCount(0);
      }
    } finally {
      await apiJson(request, `/api/v1/competitions/${compId}`, "PATCH", { status: "archived", visibility: "private" });
    }
  });
});
