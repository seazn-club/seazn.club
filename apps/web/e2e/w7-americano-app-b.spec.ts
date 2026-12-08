import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { test, expect } from "@playwright/test";
import { builtinModules } from "@seazn/engine/sports";
import { TIME_CALLED_EVENT, TIME_CALLED_NOT_OFFERED } from "../src/lib/time-called-policy";
import { TAG, apiJson, divisionPath, enclosingStageCard, expectNoHorizontalScroll, openStagePanel } from "./helpers";
import { dismissCookieBanner } from "./scorepad-a11y-kit";
import { AMERICANO_MAX_PLAYERS } from "@seazn/engine/scheduling";
import { builderAtFormat, say, shot, startedSession } from "./support/w7-americano-kit";
import { HOLD_MS } from "../src/components/v2/scorepad/queue";

// W7a americano and mexicano, app PR B (spec 2026-12-03-format-matrix-w7-americano-mexicano-ladder-design.md; rulebook-W7-americano-mexicano-ladder.md).
// One describe per task that owes a browser-session proof, each driven over the real routes with the organiser's own session.
//
// EXPECTED VALUES. The sport is one the engine (12.0.0) lets hold a Time (`americano` declared), read off the registry; the code and the
// event type are the product's own constants.
//
// SERIAL OR NOT. No describe shares module state: every test builds its own competition and division over the v1 API, so the file runs in
// the default parallel project and no describe is serial.

// T2 (RB7-T5): engine 12.0.0 admits `core.time_called` on a timed match of every americano sport; the app's own Time guard refuses a Time on
// any fixture outside a timed americano or mexicano session (Task 9 opens those, below) - by name, before the fold, with the app's reason and
// never the engine's message - and nothing is written.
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

// T8 (X-AM-7; RB7-O5, O6, O8): a late arrival into a started americano is seated by redrawing the rounds with no started match, and an
// early leaver is redrawn out of them; the rounds already played stand. Driven over the organiser's own routes; the screen then shows the
// redrawn session's courts. (The late-join notice before saving, R24 pick 6, is Task 10's panel.)
test.describe("W7a-B T8 late and early", () => {
  test("a 9th after round 1 is seated in rounds 2-5; a leaver after round 2 is redrawn out of rounds 3-5; played rounds stand", async ({ page, request }) => {
    test.setTimeout(180_000);
    const session = await startedSession(request, { mode: "americano", name: "W7B T8", tag: TAG, players: 8, courtCount: 2, rounds: 5 });
    type Side = { players: { person_id: string }[] };
    type View = {
      rounds: { round_no: number; matches: { fixture_id: string; team1: Side; team2: Side }[] }[];
      late_join_round: number;
      field_changes: { person_id: string; joined_before_round: number; left_after_round: number | null; returned_before_round: number | null }[];
    };
    const view = async () => (await apiJson<View>(request, `/api/v1/stages/${session.stageId}/americano`)).data!;
    const seatedIn = (v: View, n: number) => (v.rounds.find((r) => r.round_no === n)?.matches ?? []).flatMap((m) => [...m.team1.players, ...m.team2.players].map((p) => p.person_id));
    const playRound = async (n: number) => {
      for (const m of (await view()).rounds.find((r) => r.round_no === n)!.matches) {
        expect((await apiJson(request, `/api/v1/fixtures/${m.fixture_id}/events`, "POST", { expected_seq: 0, type: "core.start", payload: {} })).status).toBe(201);
        expect((await apiJson(request, `/api/v1/fixtures/${m.fixture_id}/events`, "POST", { expected_seq: 1, type: "generic.result", payload: { p1Score: 21, p2Score: 15 } })).status).toBe(201);
      }
    };
    await playRound(1);
    const v1 = await view();
    expect(v1.late_join_round, "the notice's X: the first round with no started match").toBe(2);
    const round1 = JSON.stringify(v1.rounds.find((r) => r.round_no === 1));

    const p = await apiJson<{ id: string }>(request, "/api/v1/persons", "POST", { full_name: `W7B T8 late ${TAG}`, consent: {} });
    const added = await apiJson<{ id: string; late_entry?: { format: string; joined_before_round: number; redrawn: { from_round: number; to_round: number } | null } }>(
      request, `/api/v1/divisions/${session.divisionId}/entrants`, "POST",
      { kind: "individual", display_name: `W7B T8 late ${TAG}`, members: [{ person_id: p.data!.id, is_captain: false, roles: [] }] },
    );
    expect(added.status, JSON.stringify(added.error)).toBe(201);
    expect(added.data!.late_entry).toMatchObject({ format: "americano", joined_before_round: 2, redrawn: { from_round: 2, to_round: 5 } });
    const v2 = await view();
    expect(JSON.stringify(v2.rounds.find((r) => r.round_no === 1)), "round 1 stands").toBe(round1);
    const later = [2, 3, 4, 5].map((n) => seatedIn(v2, n));
    for (const s of later) expect(new Set(s).size, "two courts of four distinct players").toBe(8);
    expect(new Set(later.flat()).size, "rounds 2-5 hold all nine").toBe(9);
    expect(v2.field_changes).toContainEqual({ person_id: p.data!.id, joined_before_round: 2, left_after_round: null, returned_before_round: null });
    // Fix round 1 (I1): the redraw is an undo barrier - Undo is refused by name and moves nothing.
    const undo = await apiJson(request, `/api/v1/divisions/${session.divisionId}/undo`, "POST", {});
    expect([undo.status, undo.error?.code]).toEqual([409, "AMERICANO_REDRAW_NOT_UNDOABLE"]);
    expect(JSON.stringify((await view()).rounds), "the refused Undo moved nothing").toBe(JSON.stringify(v2.rounds));

    await playRound(2);
    const played = JSON.stringify((await view()).rounds.filter((r) => r.round_no <= 2));
    // The leaver: the session's first player, found by name in the entrant list and on the table.
    const entrants = (await apiJson<{ id: string; display_name: string }[]>(request, `/api/v1/divisions/${session.divisionId}/entrants`)).data!;
    const leaver = entrants.find((e) => e.display_name === session.names[0])!;
    const leaverPerson = (await apiJson<{ leaderboard: { person_id: string; name: string }[] }>(request, `/api/v1/stages/${session.stageId}/americano`)).data!.leaderboard.find((l) => l.name === session.names[0])!.person_id;
    expect((await apiJson(request, `/api/v1/entrants/${leaver.id}/withdraw`, "POST")).status).toBeLessThan(300);
    const v3 = await view();
    expect(JSON.stringify(v3.rounds.filter((r) => r.round_no <= 2)), "rounds 1-2 stand").toBe(played);
    for (const n of [3, 4, 5]) expect(seatedIn(v3, n), `round ${n}`).not.toContain(leaverPerson);
    expect(v3.field_changes).toContainEqual({ person_id: leaverPerson, joined_before_round: 1, left_after_round: 2, returned_before_round: null });

    // The screen: the organiser's rotation shows every redrawn court with its scorer link.
    const courts = v3.rounds.flatMap((r) => r.matches).length;
    await page.goto(await divisionPath(request, session.divisionId, "?tab=fixtures"));
    await dismissCookieBanner(page);
    await expect(page.locator('[data-testid^="americano-score-"]')).toHaveCount(courts, { timeout: 20_000 });
  });

  test("fix round 1 (I2): a mexicano leaver's open round is drawn again without her - nothing expunged, the screen shows the one court", async ({ page, request }) => {
    test.setTimeout(180_000);
    const session = await startedSession(request, { mode: "mexicano", name: "W7B T8 mx", tag: TAG, players: 8, courtCount: 2, rounds: 5 });
    type Side = { players: { person_id: string }[] };
    type View = { rounds: { round_no: number; matches: { fixture_id: string; team1: Side; team2: Side }[] }[]; leaderboard: { person_id: string; name: string }[] };
    const view = async () => (await apiJson<View>(request, `/api/v1/stages/${session.stageId}/americano`)).data!;
    for (const m of (await view()).rounds.find((r) => r.round_no === 1)!.matches) {
      expect((await apiJson(request, `/api/v1/fixtures/${m.fixture_id}/events`, "POST", { expected_seq: 0, type: "core.start", payload: {} })).status).toBe(201);
      expect((await apiJson(request, `/api/v1/fixtures/${m.fixture_id}/events`, "POST", { expected_seq: 1, type: "generic.result", payload: { p1Score: 21, p2Score: 15 } })).status).toBe(201);
    }
    expect((await apiJson(request, `/api/v1/stages/${session.stageId}/generate`, "POST")).status).toBeLessThan(300);
    const entrants = (await apiJson<{ id: string; display_name: string }[]>(request, `/api/v1/divisions/${session.divisionId}/entrants`)).data!;
    const leaver = entrants.find((e) => e.display_name === session.names[0])!;
    const leaverPerson = (await view()).leaderboard.find((l) => l.name === session.names[0])!.person_id;
    expect((await apiJson(request, `/api/v1/entrants/${leaver.id}/withdraw`, "POST")).status).toBeLessThan(300);
    const round2 = (await view()).rounds.find((r) => r.round_no === 2)!.matches;
    // Seven present on two courts: the engine seats min(2, floor(7/4)) = 1 court, and she is on none.
    expect(round2.length).toBe(Math.min(2, Math.floor(7 / 4)));
    expect(round2.flatMap((m) => [...m.team1.players, ...m.team2.players].map((p) => p.person_id))).not.toContain(leaverPerson);
    const courts = (await view()).rounds.flatMap((r) => r.matches).length;
    await page.goto(await divisionPath(request, session.divisionId, "?tab=fixtures"));
    await dismissCookieBanner(page);
    await expect(page.locator('[data-testid^="americano-score-"]')).toHaveCount(courts, { timeout: 20_000 });
  });
});

// T9 (X-AM-11; RB7-T1, T2, T5): timed rounds. The session setting opens at the PATCH door (timed, with its minutes); on an in-play court of a
// timed generic americano a Time ends the match at the score played - decided, the leading pair the winner; on a game-out session's court a
// Time is refused by name. Over the v1 routes with the organiser's session.
test.describe("W7a-B T9 timed", () => {
  const GENERIC = { resultMode: "score", allowDraws: true, points: { w: 3, d: 1, l: 0 }, progressScore: false };
  type Side = { entrant_id: string };
  type View = { rounds: { round_no: number; matches: { fixture_id: string; court: number; team1: Side; team2: Side }[] }[] };

  /** A generic americano of eight on 2 courts for 2 rounds, drawn but not started. */
  async function session(request: import("@playwright/test").APIRequestContext, label: string) {
    const comp = await apiJson<{ id: string }>(request, "/api/v1/competitions", "POST", { ends_on: "2030-12-31", name: `W7a-B T9 ${label} ${TAG}`, visibility: "private" });
    expect(comp.status, JSON.stringify(comp.error)).toBe(201);
    const div = await apiJson<{ id: string }>(request, `/api/v1/competitions/${comp.data!.id}/divisions`, "POST", { name: `Generic ${label}`, sport_key: "generic", variant_key: "score", config: GENERIC });
    expect(div.status, JSON.stringify(div.error)).toBe(201);
    const divisionId = div.data!.id;
    const entrants = [];
    for (let i = 1; i <= 8; i++) {
      const p = await apiJson<{ id: string }>(request, "/api/v1/persons", "POST", { full_name: `W7a-B T9 ${label} ${i} ${TAG}`, consent: {} });
      expect(p.status, JSON.stringify(p.error)).toBe(201);
      entrants.push({ kind: "individual", display_name: `W7a-B T9 ${label} ${i} ${TAG}`, seed: i, members: [{ person_id: p.data!.id, is_captain: false, roles: [] }] });
    }
    expect((await apiJson(request, `/api/v1/divisions/${divisionId}/entrants`, "POST", entrants)).status).toBe(201);
    const stage = await apiJson<{ id: string }>(request, `/api/v1/divisions/${divisionId}/stages`, "POST", {
      seq: 1,
      kind: "americano",
      name: "Americano",
      config: { mode: "americano", courtCount: 2, rounds: 2 },
    });
    expect(stage.status, JSON.stringify(stage.error)).toBe(201);
    return { divisionId, stageId: stage.data!.id };
  }
  /** Draw and start the session, then start round 1's first court and put `home`-`away` on its tally; the court and the next seq. */
  async function inPlay(request: import("@playwright/test").APIRequestContext, s: { divisionId: string; stageId: string }, home: number, away: number) {
    expect((await apiJson(request, `/api/v1/stages/${s.stageId}/generate`, "POST")).status).toBeLessThan(300);
    expect((await apiJson(request, `/api/v1/divisions/${s.divisionId}/start`, "POST")).status).toBeLessThan(300);
    const court = (await apiJson<View>(request, `/api/v1/stages/${s.stageId}/americano`)).data!.rounds.find((r) => r.round_no === 1)!.matches[0]!;
    let seq = 0;
    for (const ev of [
      { type: "core.start", payload: {} },
      { type: "generic.score", payload: { by: court.team1.entrant_id, points: home } },
      { type: "generic.score", payload: { by: court.team2.entrant_id, points: away } },
    ]) {
      const res = await apiJson<{ seq: number }>(request, `/api/v1/fixtures/${court.fixture_id}/events`, "POST", { expected_seq: seq, ...ev });
      expect(res.status, `${ev.type} at ${seq}: ${JSON.stringify(res.error)}`).toBe(201);
      seq = res.data!.seq;
    }
    return { court, seq };
  }

  test("PATCH /stages/{id} sets timed rounds of 12 minutes: 200, stored", async ({ request }) => {
    const s = await session(request, "patch");
    const res = await apiJson<{ settings: { matchLength: string; roundMinutes: number | null } }>(request, `/api/v1/stages/${s.stageId}`, "PATCH", { matchLength: "timed", roundMinutes: 12 });
    expect(res.status, JSON.stringify(res.error)).toBe(200);
    expect(res.data!.settings).toMatchObject({ matchLength: "timed", roundMinutes: 12 });
  });

  test("Time on an in-play timed generic americano court answers 201 decided, the leading pair the winner", async ({ request }) => {
    const s = await session(request, "time");
    expect((await apiJson(request, `/api/v1/stages/${s.stageId}`, "PATCH", { matchLength: "timed", roundMinutes: 12 })).status).toBe(200);
    const { court, seq } = await inPlay(request, s, 5, 3);
    const time = await apiJson<{ status: string; outcome: { winner?: string } | null }>(request, `/api/v1/fixtures/${court.fixture_id}/events`, "POST", { expected_seq: seq, type: TIME_CALLED_EVENT, payload: {} });
    expect(time.status, JSON.stringify(time.error)).toBe(201);
    expect([time.data!.status, time.data!.outcome?.winner]).toEqual(["decided", court.team1.entrant_id]);
  });

  test("Time on an in-play game-out americano court is 422 TIME_CALLED_NOT_OFFERED (game_out), and nothing is written", async ({ request }) => {
    const s = await session(request, "game-out");
    const { court, seq } = await inPlay(request, s, 2, 1);
    const time = await apiJson(request, `/api/v1/fixtures/${court.fixture_id}/events`, "POST", { expected_seq: seq, type: TIME_CALLED_EVENT, payload: {} });
    expect([time.status, time.error?.code, (time.error as { reason?: unknown } | undefined)?.reason]).toEqual([422, TIME_CALLED_NOT_OFFERED, "game_out"]);
    const events = await apiJson<{ type: string }[]>(request, `/api/v1/fixtures/${court.fixture_id}/events`);
    expect(events.data?.map((e) => e.type), "nothing written").toEqual(["core.start", "generic.score", "generic.score"]);
  });
});

// T10 (RB7-T1, T2, T5, T6, S1, R4; R24 picks 2, 3, owner 332): the timed screens, driven through the organiser's own controls. A badminton
// americano set to timed rounds of 15 minutes on the settings card (the chips, opening at 12); court 1 opened from the panel; 15-15 on the
// tally (the sport's own rallies, posted the way its scorer posts them); "Call time" from Match actions, its confirm naming 15-15; the pad then
// shows the match decided with no scoring control, and the table 15 each and no win. The same on the device link, signed out. A Time refused
// because another device called it first says the Spanish sentence to a Spanish reader, never the server's English.
// Written, not run here (Task 10's brief): CI runs it.
test.describe("W7a-B T10 timed screens", () => {
  const STEP_MS = 20_000;
  type Side = { entrant_id: string; score: number | null };
  type View = { rounds: { round_no: number; matches: { fixture_id: string; court: number; href: string; team1: Side; team2: Side }[] }[] };
  const ES = JSON.parse(readFileSync(fileURLToPath(new URL("../src/dictionaries/es/ui.json", import.meta.url)), "utf8")) as Record<string, string>;

  /** A badminton americano of eight, drawn, set to timed rounds of 15 minutes on the SETTINGS CARD (not the API), then started. */
  async function timedBadminton(page: import("@playwright/test").Page, request: import("@playwright/test").APIRequestContext, label: string) {
    const s = await startedSession(request, { mode: "americano", name: `W7B T10 ${label}`, tag: TAG, sport: "badminton", variant: "bwf", start: false, rounds: 2 });
    await page.goto(await divisionPath(request, s.divisionId, "?tab=fixtures"));
    await dismissCookieBanner(page);
    const card = page.getByTestId("americano-settings");
    await expect(card).toBeVisible({ timeout: STEP_MS });
    await expect(card.locator('input[value="game_out"]'), "opens at play the game out").toBeChecked();
    await expect(card.getByTestId("americano-round-minutes"), "no minutes before timed").toHaveCount(0);
    await card.locator('input[value="timed"]').check();
    await expect(card.getByTestId("americano-round-minutes"), "choosing timed asks the minutes, opening at 12").toHaveAttribute("data-minutes", "12");
    await expect(card.getByTestId("americano-round-minutes-12")).toHaveAttribute("aria-pressed", "true");
    await card.getByTestId("americano-round-minutes-15").click();
    await card.getByTestId("americano-settings-save").click();
    await expect
      .poll(async () => (await apiJson<{ config: { matchLength?: string; roundMinutes?: number } }>(request, `/api/v1/stages/${s.stageId}`)).data?.config, { timeout: STEP_MS })
      .toMatchObject({ matchLength: "timed", roundMinutes: 15 });
    expect((await apiJson(request, `/api/v1/divisions/${s.divisionId}/start`, "POST")).status).toBeLessThan(300);
    await page.reload();
    await expect(page.getByTestId("americano-round-length"), "the panel shows the round length").toHaveText(say("americano.roundLength", { minutes: 15 }), { timeout: STEP_MS });
    return s;
  }
  /** Start the court and play it to 15-15 by the sport's own rallies (`badminton.rally`, won by a side's entrant), alternating; the next seq. */
  async function fifteenAll(request: import("@playwright/test").APIRequestContext, court: { fixture_id: string; team1: Side; team2: Side }): Promise<number> {
    let seq = 0;
    const rallies = Array.from({ length: 30 }, (_, i) => ({ type: "badminton.rally", payload: { wonBy: (i % 2 === 0 ? court.team1 : court.team2).entrant_id } }));
    for (const ev of [{ type: "core.start", payload: {} }, ...rallies]) {
      const res = await apiJson<{ seq: number }>(request, `/api/v1/fixtures/${court.fixture_id}/events`, "POST", { expected_seq: seq, ...ev });
      expect(res.status, `${ev.type} at ${seq}: ${JSON.stringify(res.error)}`).toBe(201);
      seq = res.data!.seq;
    }
    return seq;
  }
  const court1 = async (request: import("@playwright/test").APIRequestContext, stageId: string) =>
    (await apiJson<View>(request, `/api/v1/stages/${stageId}/americano`)).data!.rounds.find((r) => r.round_no === 1)!.matches.find((m) => m.court === 1)!;
  /** After the Time: the table holds 15 each, and no one won. */
  async function fifteenEachNoWin(request: import("@playwright/test").APIRequestContext, stageId: string, fixtureId: string) {
    const view = (await apiJson<View & { leaderboard: { person_id: string; total: number; won: number }[] }>(request, `/api/v1/stages/${stageId}/americano`)).data!;
    const court = view.rounds.flatMap((r) => r.matches).find((m) => m.fixture_id === fixtureId)!;
    expect([court.team1.score, court.team2.score], "the court stands at 15-15").toEqual([15, 15]);
    const four = view.leaderboard.filter((l) => l.total === 15);
    expect(four.length, "the court's four players each bank 15").toBe(4);
    expect(four.every((l) => l.won === 0), "a level Time is a draw: no win").toBe(true);
  }

  test("the console: timed 15 min, court 1 from the panel, 15-15, Call time confirmed - decided, no scoring control; the table 15 each, no win", async ({ page, request }) => {
    test.setTimeout(240_000);
    const s = await timedBadminton(page, request, "console");
    const court = await court1(request, s.stageId);
    await page.locator(`[data-testid="americano-score-${court.fixture_id}"]`).click();
    await expect(page).toHaveURL(/\/f\/\d+$/, { timeout: STEP_MS });
    await fifteenAll(request, court);
    await page.reload();
    await dismissCookieBanner(page);
    await page.getByTestId("match-actions-toggle").click();
    const call = page.getByTestId("pad-time-call");
    await expect(call).toBeVisible({ timeout: STEP_MS });
    await expect(page.getByTestId("pad-round-length")).toHaveText(say("pad.timeCall.roundLength", { minutes: 15 }));
    await call.click();
    const confirm = page.getByTestId("pad-time-confirm-panel");
    await expect(confirm).toContainText(say("pad.timeCall.confirmTitle", { score: "15–15" }));
    await expect(confirm).toContainText(say("pad.timeCall.confirmDraw"));
    await shot(page, "w7a-b-t10-console-confirm");
    await page.getByTestId("pad-time-confirm").click();
    await expect
      .poll(async () => (await apiJson<{ status: string }>(request, `/api/v1/fixtures/${court.fixture_id}/state`)).data?.status, { timeout: STEP_MS })
      .toBe("decided");
    await page.reload();
    await expect(page.locator("[data-tile-id]"), "no scoring control").toHaveCount(0);
    await expect(page.getByTestId("pad-time-call"), "no Call time on a decided match").toHaveCount(0);
    await fifteenEachNoWin(request, s.stageId, court.fixture_id);
    // R27: a second Time is refused by name (`time_called`), and nothing is written.
    const tip = (await apiJson<{ last_seq: number }>(request, `/api/v1/fixtures/${court.fixture_id}/state`)).data!.last_seq;
    const again = await apiJson(request, `/api/v1/fixtures/${court.fixture_id}/events`, "POST", { expected_seq: tip, type: TIME_CALLED_EVENT, payload: {} });
    expect([again.status, again.error?.code, (again.error as { reason?: string } | undefined)?.reason]).toEqual([422, TIME_CALLED_NOT_OFFERED, "time_called"]);
    expect((await apiJson<{ last_seq: number }>(request, `/api/v1/fixtures/${court.fixture_id}/state`)).data!.last_seq, "nothing written").toBe(tip);
    await expectNoHorizontalScroll(page);
  });

  test("the device link: the same Time, signed out; a Time another device called first says the Spanish sentence", async ({ page, request, browser }) => {
    test.setTimeout(240_000);
    const s = await timedBadminton(page, request, "device");
    const court = await court1(request, s.stageId);
    await fifteenAll(request, court);
    const minted = await apiJson<{ secret: string }>(request, `/api/v1/fixtures/${court.fixture_id}/device-links`, "POST", { label: "W7B T10" });
    expect(minted.status, JSON.stringify(minted.error)).toBe(201);
    const ctx = await browser.newContext({ storageState: { cookies: [], origins: [] } });
    try {
      const p = await ctx.newPage();
      await p.goto(`/score/${minted.data!.secret}`);
      await dismissCookieBanner(p);
      const call = p.getByTestId("pad-time-call");
      await expect(call, "the device link offers Call time").toBeVisible({ timeout: STEP_MS });
      await call.click();
      await expect(p.getByTestId("pad-time-confirm-panel")).toContainText(say("pad.timeCall.confirmTitle", { score: "15–15" }));
      await p.getByTestId("pad-time-confirm").click();
      await expect
        .poll(async () => (await apiJson<{ status: string }>(request, `/api/v1/fixtures/${court.fixture_id}/state`)).data?.status, { timeout: STEP_MS })
        .toBe("decided");
      await expect(p.locator("[data-tile-id]"), "no scoring control").toHaveCount(0);
      await expect(p.getByTestId("device-void-mine"), "the scorer's take-back").toBeVisible();
      await fifteenEachNoWin(request, s.stageId, court.fixture_id);
    } finally {
      await ctx.close();
    }

    // R4: a Spanish reader on court 2, in play at 15-15, with Call time open. Another device calls Time first - posted INSIDE the route
    // handler of this screen's own confirm (fix round 1, I-4), so the confirm is clicked while it is certainly shown and no live update
    // (the stream, its 15 s poll) can unmount it first. The request then reaches the server at the ledger's new tip (the handler sets
    // `expected_seq` to it, so the refusal is the Time guard's, not a stale seq's) and the server refuses it 422 TIME_CALLED_NOT_OFFERED:
    // the screen says the Spanish sentence, never the server's English. The reader's language is the `seazn_locale` cookie: the device
    // link resolves its locale with no org default (`app/score/[token]/page.tsx`, `resolveLocale()`), so "an es org" cannot reach it.
    const court2 = (await apiJson<View>(request, `/api/v1/stages/${s.stageId}/americano`)).data!.rounds.find((r) => r.round_no === 1)!.matches.find((m) => m.court === 2)!;
    await fifteenAll(request, court2);
    const link = await apiJson<{ secret: string }>(request, `/api/v1/fixtures/${court2.fixture_id}/device-links`, "POST", { label: "W7B T10 es" });
    expect(link.status, JSON.stringify(link.error)).toBe(201);
    const es = await browser.newContext({ storageState: { cookies: [], origins: [] } });
    try {
      await es.addCookies([{ name: "seazn_locale", value: "es", url: new URL(page.url()).origin }]);
      const p = await es.newPage();
      await p.goto(`/score/${link.data!.secret}`);
      await dismissCookieBanner(p);
      await p.getByTestId("pad-time-call").click();
      await expect(p.getByTestId("pad-time-confirm")).toBeVisible({ timeout: STEP_MS });
      const tip = async () => (await apiJson<{ last_seq: number }>(request, `/api/v1/fixtures/${court2.fixture_id}/state`)).data!.last_seq;
      let first: { status: number; decided: string | undefined } | null = null;
      await p.route(`**/api/v1/fixtures/${court2.fixture_id}/events`, async (route) => {
        const other = await apiJson<{ status: string }>(request, `/api/v1/fixtures/${court2.fixture_id}/events`, "POST", { expected_seq: await tip(), type: TIME_CALLED_EVENT, payload: {} });
        first = { status: other.status, decided: other.data?.status };
        const body = route.request().postDataJSON() as Record<string, unknown>;
        await route.continue({ postData: JSON.stringify({ ...body, expected_seq: await tip() }) });
      });
      const answered = p.waitForResponse((r) => r.url().endsWith(`/api/v1/fixtures/${court2.fixture_id}/events`) && r.request().method() === "POST");
      await p.getByTestId("pad-time-confirm").click();
      const res = await answered;
      expect(first, "the other device's Time decides the court, first").toEqual({ status: 201, decided: "decided" });
      const err = ((await res.json()) as { error?: { code?: string; reason?: string; message?: string } }).error;
      expect([res.status(), err?.code], "the server's own refusal").toEqual([422, TIME_CALLED_NOT_OFFERED]);
      const sentence = ES[`americano.err.TIME_CALLED_NOT_OFFERED.${err!.reason}`];
      expect(sentence, `es has the sentence for reason ${err?.reason}`).toBeDefined();
      await expect(p.getByText(sentence!, { exact: false }), "the Spanish sentence").toBeVisible({ timeout: STEP_MS });
      if (err?.message) await expect(p.getByText(err.message, { exact: false }), "never the server's English").toHaveCount(0);
      // The brief's "a tap on a now-hidden control is impossible": once the page reads the decided match, Call time is gone.
      await p.unroute(`**/api/v1/fixtures/${court2.fixture_id}/events`);
      await p.reload();
      await expect(p.getByTestId("pad-time-call"), "no Call time on the decided court").toHaveCount(0, { timeout: STEP_MS });
      await expect(p.locator("[data-tile-id]"), "no scoring control").toHaveCount(0);
    } finally {
      await es.close();
    }
  });
});

// S7 (R26; RB7-S1, S2, S4, S8, T2, T5): EVERY offered sport, driven THROUGH THE PANEL, in the brief's order. The offered set is derived off the engine's
// registry (the modules declaring an `americano` points entry) and asserted to be the five sports this wave ships; per sport:
//   an americano of 4 on the division's first variant (tennis: its `short-sets`, the one short set), created UNGENERATED -> the stage's `bestOf: 1`
//   through the stage-rules editor -> Generate (the panel's own button) -> Start (the launch button) -> court 1's scorer opened FROM THE PANEL (the court
//   row's own link) and the match started THERE (its own Start match, the toss answered where the sport asks) -> the real scorer driven to a decided
//   match (its own sheet) -> back on the panel, each of the four rows holds ITS pair's scripted units.
// Plus a badminton MEXICANO the same way, and a TIMED session per offered sport: a non-zero LEVEL score tapped through the pad (two games or sets, one
// won each way, or a tally point each; two boards for carrom), then Time called through Match actions -> a draw on the table (the level total on all
// four rows, no win, M7). Generic has no match-scope rule key (Task 0 finding 2), so its stage has no editor step; carrom's `bestOf` step cannot change
// its path (three boards reach the game whatever the stage's `bestOf` is), so for carrom the editor step proves the editor, not the match length.
//
// THE SCRIPTED UNITS are this test's own arithmetic over the events it drives, never read off the product: the sheet values typed below (the games'
// targets and the short set's `gamesTo` come off the engine's variants). Carrom banks the winner's opponent's coins left per board (9 each, the sheet's
// own stepper), so three boards = 27 and a board each way = 9 apiece.
test.describe("W7a-B S7 every offered sport through the panel", () => {
  type Page = import("@playwright/test").Page;
  type Request = import("@playwright/test").APIRequestContext;
  const STEP_MS = 20_000;
  const offered = builtinModules.filter((m) => m.americano !== undefined);
  const OFFERED_KEYS = ["badminton", "carrom", "generic", "tabletennis", "tennis"];
  /** The soft-commit wait per scorer event (class 20): every sheet commit waits out HOLD_MS before the ledger can be polled. */
  const SLACK_MS = 5_000;
  /** Scorer commits per test: carrom's three boards are the most (the others commit one or two sheets, or two taps). */
  const SCORER_COMMITS = 6;
  const BUDGET_MS = Math.max(300_000, 180_000 + SCORER_COMMITS * (HOLD_MS + SLACK_MS));
  type Player = { person_id: string };
  type Side = { entrant_id: string; score: number | null; players: Player[] };
  type Court = { fixture_id: string; court: number; team1: Side; team2: Side };
  type View = { rounds: { round_no: number; matches: Court[] }[]; leaderboard: { person_id: string; total: number; won: number }[] };
  const variantsOf = (key: string) => builtinModules.find((m) => m.key === key)!.variants as Record<string, { finalSetTo?: number; set?: { gamesTo?: number } }>;

  test("the offered set is the five sports declaring an americano points entry (anti-vacuity)", () => {
    expect(offered.map((m) => m.key).sort()).toEqual(OFFERED_KEYS);
  });

  /** The division's own first variant; generic's is `score` (Win/Loss carries no points: refused). Tennis plays its short set. */
  const variantOf = (key: string): string => (key === "generic" ? "score" : key === "tennis" ? "short-sets" : Object.keys(variantsOf(key))[0]!);
  /** A game's target (the engine's variant, else the sport's own default of 11 for table tennis) and tennis's short set. */
  const gameTo = (key: string, variant: string): number => {
    const v = variantsOf(key)[variant]?.finalSetTo;
    if (v !== undefined) return v;
    expect(key, "only table tennis's bo5 declares no game target (the ITTF 11 default)").toBe("tabletennis");
    return 11;
  };
  const shortSetGames = (): number => {
    const g = variantsOf("tennis")["short-sets"]?.set?.gamesTo;
    expect(g, "premise: the short-sets variant declares its games").toBeDefined();
    return g!;
  };

  async function number(sheet: import("@playwright/test").Locator, value: number): Promise<void> {
    const field = sheet.getByRole("spinbutton");
    await expect(async () => {
      await field.fill(String(value));
      await expect(field).toHaveValue(String(value), { timeout: 1_000 });
    }).toPass({ timeout: STEP_MS });
    await sheet.getByRole("button", { name: "Confirm", exact: true }).click();
  }
  const statusOf = async (request: Request, id: string) => (await apiJson<{ status: string }>(request, `/api/v1/fixtures/${id}/state`)).data?.status;
  const countOf = async (request: Request, id: string, type: string) => (await apiJson<{ type: string }[]>(request, `/api/v1/fixtures/${id}/events?since_seq=0`)).data!.filter((e) => e.type === type).length;
  async function court1(request: Request, stageId: string): Promise<Court> {
    return (await apiJson<View>(request, `/api/v1/stages/${stageId}/americano`)).data!.rounds.find((r) => r.round_no === 1)!.matches.find((m) => m.court === 1)!;
  }

  /** Stage Best of 1 through the stage-rules editor (not for generic: it has no match-scope key), read back off the stage. */
  async function bestOfOne(page: Page, request: Request, s: { divisionId: string; stageId: string }): Promise<void> {
    await page.goto(await divisionPath(request, s.divisionId, "?tab=fixtures"));
    await dismissCookieBanner(page);
    const row = page.getByTestId(`stage-format-row-${s.stageId}`);
    await expect(row).toBeVisible({ timeout: STEP_MS });
    await openStagePanel(enclosingStageCard(row), "format");
    await expect(row.getByTestId("stage-format-editor")).toBeVisible({ timeout: STEP_MS });
    await row.getByTestId("stage-rule-field-bestOf").getByRole("combobox").selectOption("1");
    await row.getByTestId("stage-format-save").click();
    await expect.poll(async () => (await apiJson<{ config: { rules?: { bestOf?: number } } }>(request, `/api/v1/stages/${s.stageId}`)).data?.config.rules?.bestOf, { timeout: STEP_MS }).toBe(1);
  }
  /** Generate through the stage card's own button, then Start through the launch button and its confirm. */
  async function generateAndStart(page: Page, request: Request, s: { divisionId: string }): Promise<void> {
    const generate = page.getByTestId("stage-generate");
    await expect(generate).toBeVisible({ timeout: STEP_MS });
    await generate.click();
    await expect.poll(async () => (await apiJson<unknown[]>(request, `/api/v1/divisions/${s.divisionId}/fixtures`)).data!.length, { timeout: STEP_MS, message: "Generate drew round 1" }).toBeGreaterThan(0);
    await page.getByTestId("launch-start-division").click();
    await page.getByTestId("start-confirm").getByTestId("start-confirm-confirm").click();
    await expect.poll(async () => (await apiJson<{ status: string }>(request, `/api/v1/divisions/${s.divisionId}`)).data?.status, { timeout: STEP_MS, message: "the division started" }).toBe("active");
  }
  /** Open court 1's scorer FROM THE PANEL and start the match THERE (the toss, where the sport asks for one, answered with its first option). */
  async function openAndStart(page: Page, request: Request, s: { divisionId: string; stageId: string }): Promise<string> {
    await page.goto(await divisionPath(request, s.divisionId, "?tab=fixtures"));
    await dismissCookieBanner(page);
    const c1 = await court1(request, s.stageId);
    const link = page.locator(`[data-testid="americano-score-${c1.fixture_id}"]`);
    await expect(link, "court 1's row is a link to the scorer").toBeVisible({ timeout: STEP_MS });
    await link.click();
    await expect(page).toHaveURL(/\/f\/\d+$/, { timeout: STEP_MS });
    await page.getByTestId("score-start-match").click();
    const toss = page.getByTestId("score-start-toss");
    if (await toss.waitFor({ state: "visible", timeout: 3_000 }).then(() => true, () => false)) await toss.locator('[data-testid="pad-dock-choice"] button:not([data-testid="pad-dock-cancel"])').first().click();
    await expect.poll(() => countOf(request, c1.fixture_id, "core.start"), { timeout: STEP_MS, message: "the scorer's own Start match wrote core.start" }).toBe(1);
    await page.reload();
    await dismissCookieBanner(page);
    return c1.fixture_id;
  }

  /** Drive the sport's own scorer from a live court to a decided match; returns the scripted [home, away] points the table must bank. */
  async function decide(page: Page, request: Request, key: string, fixtureId: string, variant: string): Promise<[number, number]> {
    const pad = page.locator('[data-testid="score-pad"]');
    const sheet = pad.locator('[data-role="v3-sheet"]');
    const tile = (id: string) => pad.locator(`[data-tile-id="${id}"]`);
    const decided = async (what: string) => expect.poll(() => statusOf(request, fixtureId), { timeout: HOLD_MS + STEP_MS, message: what }).toBe("decided");
    if (key === "badminton" || key === "tabletennis") {
      const target = gameTo(key, variant);
      await tile("setScore").click();
      await expect(sheet).toBeVisible({ timeout: STEP_MS });
      await number(sheet, target);
      await number(sheet, 7);
      await decided(`${key}: one game to ${target} decides the court under Best of 1`);
      return [target, 7];
    }
    if (key === "tennis") {
      const games = shortSetGames();
      await tile("setScore").click();
      await expect(sheet).toBeVisible({ timeout: STEP_MS });
      await number(sheet, games);
      await number(sheet, 2);
      await decided(`tennis: the one short set (${games}-2) decides the court`);
      return [games, 2];
    }
    if (key === "carrom") {
      const boards = 3;
      for (let i = 0; i < boards; i++) {
        await tile("board").click();
        await expect(sheet).toBeVisible({ timeout: STEP_MS });
        await sheet.locator('[data-choice-option-id="home"]').click();
        await number(sheet, 9);
        if (i < boards - 1) await expect.poll(() => countOf(request, fixtureId, "carrom.board.summary"), { timeout: HOLD_MS + STEP_MS }).toBe(i + 1);
      }
      await decided("carrom: three boards of 9 reach the game");
      return [27, 0];
    }
    await tile("scoreEntry").click();
    await expect(sheet).toBeVisible({ timeout: STEP_MS });
    await number(sheet, 21);
    await number(sheet, 15);
    await decided("generic: the result card decides the court");
    return [21, 15];
  }

  /** Tap a non-zero LEVEL score through the pad, never deciding the match; returns the units each side holds (the same for both). */
  async function level(page: Page, request: Request, key: string, fixtureId: string, variant: string): Promise<number> {
    const pad = page.locator('[data-testid="score-pad"]');
    const sheet = pad.locator('[data-role="v3-sheet"]');
    const tile = (id: string) => pad.locator(`[data-tile-id="${id}"]`);
    const commit = async (type: string, n: number) => expect.poll(() => countOf(request, fixtureId, type), { timeout: HOLD_MS + STEP_MS, message: `${type} #${n} reached the ledger` }).toBe(n);
    const twice = async (open: () => Promise<void>, first: [number, number], second: [number, number], type: string) => {
      for (const [n, [h, a]] of [first, second].entries()) {
        await open();
        await expect(sheet).toBeVisible({ timeout: STEP_MS });
        await number(sheet, h);
        await number(sheet, a);
        await commit(type, n + 1);
      }
    };
    if (key === "badminton" || key === "tabletennis") {
      const target = gameTo(key, variant);
      await twice(() => tile("setScore").click(), [target, 7], [7, target], `${key}.game.summary`);
      return target + 7;
    }
    if (key === "tennis") {
      const games = shortSetGames();
      await twice(() => tile("setScore").click(), [games, 2], [2, games], "tennis.set_summary");
      return games + 2;
    }
    if (key === "carrom") {
      for (const [n, side] of ["home", "away"].entries()) {
        await tile("board").click();
        await expect(sheet).toBeVisible({ timeout: STEP_MS });
        await sheet.locator(`[data-choice-option-id="${side}"]`).click();
        await number(sheet, 9);
        await commit("carrom.board.summary", n + 1);
      }
      return 9;
    }
    // generic: the running tally, one point each (its halves are buttons).
    const halves = pad.locator('[data-role="v3-scorebug"] .grid > button');
    await expect(halves).toHaveCount(2, { timeout: STEP_MS });
    for (const [n, h] of [0, 1].entries()) {
      await halves.nth(h).click();
      await commit("generic.score", n + 1);
    }
    return 1;
  }

  async function throughThePanel(page: Page, request: Request, key: string, mode: "americano" | "mexicano") {
    test.setTimeout(BUDGET_MS);
    const variant = variantOf(key);
    const s = await startedSession(request, { mode, name: `W7B S7 ${key} ${mode}`, tag: TAG, sport: key, variant, players: 4, courtCount: 1, rounds: 3, start: false, generate: false });
    if (key !== "generic") await bestOfOne(page, request, s);
    else {
      await page.goto(await divisionPath(request, s.divisionId, "?tab=fixtures"));
      await dismissCookieBanner(page);
    }
    await generateAndStart(page, request, s);
    const fixtureId = await openAndStart(page, request, s);
    const [home, away] = await decide(page, request, key, fixtureId, variant);
    // Back on the panel: each of the four rows holds ITS pair's scripted units.
    await page.goto(await divisionPath(request, s.divisionId, "?tab=fixtures"));
    const view = (await apiJson<View>(request, `/api/v1/stages/${s.stageId}/americano`)).data!;
    const scored = view.rounds.flatMap((r) => r.matches).find((m) => m.fixture_id === fixtureId)!;
    expect([scored.team1.score, scored.team2.score], `${key}: the court prints the scripted units`).toEqual([home, away]);
    const rows = new Map(view.leaderboard.map((l) => [l.person_id, l.total]));
    for (const [side, units] of [["team1", home], ["team2", away]] as const) {
      expect(scored[side].players.length, `${key}: a pair is two players`).toBe(2);
      for (const p of scored[side].players) {
        expect(rows.get(p.person_id), `${key}: ${side}'s player banks ${side === "team1" ? "home" : "away"}'s units`).toBe(units);
        await expect(page.locator(`[data-testid="americano-total-${p.person_id}"]`), `${key}: the screen's row for that player`).toHaveText(String(units), { timeout: STEP_MS });
      }
    }
    expect(rows.size, `${key}: four rows`).toBe(4);
    await expectNoHorizontalScroll(page);
  }

  for (const key of OFFERED_KEYS) {
    test(`${key}: an americano of 4, stage Best of 1, Generate in the panel, court 1 from the panel scored on the real scorer to a decided match`, async ({ page, request }) => {
      await throughThePanel(page, request, key, "americano");
    });
  }
  test("badminton: a mexicano of 4 through the panel the same way", async ({ page, request }) => {
    await throughThePanel(page, request, "badminton", "mexicano");
  });

  for (const key of OFFERED_KEYS) {
    test(`${key}: a timed session - a level score tapped on the pad, Time called through Match actions, is a draw on the table`, async ({ page, request }) => {
      test.setTimeout(BUDGET_MS);
      const variant = variantOf(key);
      const s = await startedSession(request, { mode: "americano", name: `W7B S7 timed ${key}`, tag: TAG, sport: key, variant, players: 4, courtCount: 1, rounds: 2, start: false, generate: false });
      await page.goto(await divisionPath(request, s.divisionId, "?tab=fixtures"));
      await dismissCookieBanner(page);
      const card = page.getByTestId("americano-settings");
      await expect(card).toBeVisible({ timeout: STEP_MS });
      await card.locator('input[value="timed"]').check();
      await expect(card.getByTestId("americano-round-minutes"), "the minutes open at 12").toHaveAttribute("data-minutes", "12");
      await card.getByTestId("americano-settings-save").click();
      await expect.poll(async () => (await apiJson<{ config: { matchLength?: string } }>(request, `/api/v1/stages/${s.stageId}`)).data?.config.matchLength, { timeout: STEP_MS }).toBe("timed");
      await generateAndStart(page, request, s);
      const fixtureId = await openAndStart(page, request, s);
      const units = await level(page, request, key, fixtureId, variant);
      expect(units, "premise: the level score is not nil").toBeGreaterThan(0);
      expect(await statusOf(request, fixtureId), "a level score leaves the match in play").toBe("in_play");
      // Match actions -> Call time -> the inline confirm.
      const toggle = page.getByTestId("match-actions-toggle");
      await expect(toggle).toBeAttached({ timeout: STEP_MS });
      if (await toggle.isVisible()) await toggle.click();
      const call = page.getByTestId("pad-time-call");
      await expect(call, `${key}: a timed court offers Call time`).toBeVisible({ timeout: STEP_MS });
      await call.click();
      await expect(page.getByTestId("pad-time-confirm-panel")).toContainText(say("pad.timeCall.confirmDraw"));
      await page.getByTestId("pad-time-confirm").click();
      await expect.poll(() => statusOf(request, fixtureId), { timeout: STEP_MS }).toBe("decided");
      const view = (await apiJson<View>(request, `/api/v1/stages/${s.stageId}/americano`)).data!;
      const scored = view.rounds.flatMap((r) => r.matches).find((m) => m.fixture_id === fixtureId)!;
      expect([scored.team1.score, scored.team2.score], `${key}: the court stands level at the scripted units`).toEqual([units, units]);
      expect(view.leaderboard.map((l) => [l.total, l.won]), `${key}: a level Time is a draw - the level total on all four rows, nobody won`).toEqual(Array(4).fill([units, 0]));
    });
  }
});

// Step 5 of the brief (truth run): C9 (team-only sports) and boardgame stay refused. `americano-truth-b.test.ts` carries no such cell, so the
// evidence is this counted sweep over the registry: every module that declares NO americano points entry - derived, never listed - is refused
// 422 on BOTH modes at the stage door, and nothing is written. The count is asserted, and the five sports that DO declare it are the S7 set.
test.describe("W7a-B S7 refusals stay (C9 and boardgame)", () => {
  test("every sport without an americano points entry is refused 422 for americano and mexicano, and no stage is written", async ({ request }) => {
    const refused = builtinModules.filter((m) => m.americano === undefined);
    expect(refused.map((m) => m.key), "premise: the C9 team sports and boardgame are among them").toEqual(expect.arrayContaining(["football", "cricket", "volleyball", "icehockey", "hockey", "boardgame"]));
    const comp = await apiJson<{ id: string }>(request, "/api/v1/competitions", "POST", { ends_on: "2030-12-31", name: `W7B refusals ${TAG}`, visibility: "private" });
    expect(comp.status, JSON.stringify(comp.error)).toBe(201);
    let checked = 0;
    const seen: string[] = [];
    for (const m of refused) {
      const div = await apiJson<{ id: string }>(request, `/api/v1/competitions/${comp.data!.id}/divisions`, "POST", { name: `${m.key} refused`, sport_key: m.key, variant_key: Object.keys(m.variants)[0]!, config: {} });
      if (div.status !== 201) {
        seen.push(`${m.key}: division ${div.status}`);
        continue;
      }
      for (const mode of ["americano", "mexicano"]) {
        const res = await apiJson(request, `/api/v1/divisions/${div.data!.id}/stages`, "POST", { seq: 1, kind: "americano", name: "Rotation", config: { mode, courtCount: 2, rounds: 3 } });
        expect(res.status, `${m.key} x ${mode}: ${JSON.stringify(res.error)}`).toBe(422);
        seen.push(`${m.key}/${mode}: ${res.error?.code}`);
        checked++;
      }
      expect((await apiJson<unknown[]>(request, `/api/v1/divisions/${div.data!.id}/stages`)).data, `${m.key}: nothing written`).toEqual([]);
    }
    test.info().annotations.push({ type: "refusals", description: seen.join("; ") });
    expect(checked, `anti-vacuity: both modes of every refused sport were judged (${seen.join("; ")})`).toBe(refused.length * 2);
  });
});

// Fix round 4 (item 7): a phone left open on a court that has not begun, while a player leaves and the court is drawn again. Its old screen must never start
// or score the match for the new players: the refusal is said, the new names load by themselves, and the scorer goes on from there.
test.describe("W7a-B open pad, players changed", () => {
  test("a phone open on an unstarted court: Start under the old names is refused, the new names load with the notice, and the score is theirs", async ({ request, browser }) => {
    test.setTimeout(180_000);
    type Side = { players: { person_id: string; name: string }[]; score?: number | null };
    type View = { rounds: { round_no: number; matches: { fixture_id: string; court: number; team1: Side; team2: Side }[] }[]; leaderboard: { person_id: string; name: string; total: number }[] };
    const s = await startedSession(request, { mode: "americano", name: "W7B pad", tag: TAG, players: 9, courtCount: 2, rounds: 9 });
    const view = async () => (await apiJson<View>(request, `/api/v1/stages/${s.stageId}/americano`)).data!;
    const nameOf = (v: View, side: Side) => side.players.map((p) => v.leaderboard.find((l) => l.person_id === p.person_id)!.name);
    const before = await view();
    const shown = before.rounds.find((r) => r.round_no === 2)!.matches.find((m) => m.court === 1)!;
    const minted = await apiJson<{ secret: string }>(request, `/api/v1/fixtures/${shown.fixture_id}/device-links`, "POST", { label: "W7B pad" });
    expect(minted.status, JSON.stringify(minted.error)).toBe(201);

    const phone = await browser.newContext({ storageState: { cookies: [], origins: [] }, viewport: { width: 390, height: 844 } });
    try {
      const p = await phone.newPage();
      const start = p.getByTestId("score-start-match");
      const notice = p.getByTestId("players-changed");
      const pressStart = async () => {
        const answered = p.waitForResponse((r) => r.url().endsWith(`/api/v1/fixtures/${shown.fixture_id}/events`) && r.request().method() === "POST");
        await start.click();
        const res = await answered;
        return [res.status(), ((await res.json()) as { error?: { code?: string } }).error?.code];
      };
      await p.goto(`/score/${minted.data!.secret}`);
      await dismissCookieBanner(p);
      await expect(start).toBeVisible({ timeout: 20_000 });
      const leaver = nameOf(before, shown.team1)[0]!;
      await expect(p.getByText(leaver).first(), "premise: the phone shows the player who is about to leave").toBeVisible();
      await expect(notice).toHaveCount(0);

      const entrants = (await apiJson<{ id: string; display_name: string }[]>(request, `/api/v1/divisions/${s.divisionId}/entrants`)).data!;
      expect((await apiJson(request, `/api/v1/entrants/${entrants.find((e) => e.display_name === leaver)!.id}/withdraw`, "POST")).status).toBeLessThan(300);
      const after = await view();
      const now = after.rounds.flatMap((r) => r.matches).find((m) => m.fixture_id === shown.fixture_id)!;
      expect(now, "premise: the same match, drawn again").toBeDefined();

      expect(await pressStart(), "the old screen's Start").toEqual([409, "FIXTURE_PLAYERS_CHANGED"]);
      await expect(notice).toContainText(say("pad.playersChanged"), { timeout: 20_000 });
      for (const name of [...nameOf(after, now.team1), ...nameOf(after, now.team2)]) await expect(p.getByText(name).first(), `${name} plays now`).toBeVisible();
      await expect(p.getByText(leaver), "the player who left is off the screen").toHaveCount(0);
      expect((await apiJson<unknown[]>(request, `/api/v1/fixtures/${shown.fixture_id}/events?since_seq=0`)).data, "nothing was written").toEqual([]);
      await expectNoHorizontalScroll(p);
      await shot(p, "w7a-b-pad-players-changed");
      await notice.getByRole("button").click();
      await expect(notice, "it stays until it is read, then goes").toHaveCount(0);

      expect((await pressStart())[0], "Start again, under the new names").toBe(201);
      const sheet = p.locator('[data-role="v3-sheet"]');
      await p.locator('[data-tile-id="scoreEntry"]').click({ timeout: 20_000 });
      for (const points of [21, 15]) {
        const field = sheet.getByRole("spinbutton");
        await expect(async () => {
          await field.fill(String(points));
          await expect(field).toHaveValue(String(points), { timeout: 1_000 });
        }).toPass({ timeout: 20_000 });
        await sheet.getByRole("button", { name: "Confirm", exact: true }).click();
      }
      await expect
        .poll(async () => (await apiJson<{ status: string }>(request, `/api/v1/fixtures/${shown.fixture_id}/state`)).data?.status, { timeout: HOLD_MS + 20_000 })
        .toBe("decided");
      const totals = new Map((await view()).leaderboard.map((l) => [l.name, l.total]));
      expect(nameOf(after, now.team1).map((n) => totals.get(n)), "the new first pair's points").toEqual([21, 21]);
      expect(nameOf(after, now.team2).map((n) => totals.get(n)), "the new second pair's points").toEqual([15, 15]);
      await expect(notice).toHaveCount(0);
    } finally {
      await phone.close();
    }
  });
});
