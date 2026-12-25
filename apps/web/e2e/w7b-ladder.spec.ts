import { mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { test, expect, type APIRequestContext, type Browser, type Page, type TestInfo } from "@playwright/test";
import { apiJson, TAG, activeOrg, competitionPath, divisionPath, pickBuilderSport, scoreFixture, showAllFormats, withDb } from "./helpers";
import { challengeInPanel, ladderNames, ladderRung, opponentChoice, pickChallenger, rungAction } from "./ladder-kit";
import { CONSENT_KEY, CONSENT_VERSION_KEY, COOKIE_POLICY_VERSION } from "../src/lib/consent";

// W7b T1: what the ladder of TODAY does, driven through the running product, before it is rebuilt. Every test RECORDS (one `T1|` line per
// observation, also attached) and asserts only what was seen, so the file is green on the old ladder. It is rewritten into the ladder's
// real walkthrough by a later task of the same plan: an assertion here is "this is how it was on 2026-12-24", never "this is right".
//
// W7b T4 rewrote what it changed: B, C, E, G and H now expect the RULEBOOK (rulebook-W7 §10: RB7-D1 leapfrog, D4 correction, D5, D28
// standings = rungs), written by hand. W7b T5 did the same for D (RB7-D15, D18: the limits), and T6 for E (RB7-D24 to D26: a player leaves and comes back). W7b T7 did it for F (RB7-D27: the public page draws the rungs). A and I still
// record the ladder as T1 found it. J is the organiser's own panel (T6), pressed from the first challenge to the last cancel.
//
// Names are deliberately in neither seed order, creation order nor alphabetical order in step: the order printed is the list of SEEDS from
// the top rung down, so "1,2,3,4,5,6" can only come from the seeds.
const GENERIC_CONFIG = { resultMode: "score", allowDraws: true, points: { w: 3, d: 1, l: 0 }, progressScore: false };
const PLAYERS = [
  { name: "Tom", seed: 4 },
  { name: "Mia", seed: 1 },
  { name: "Kai", seed: 6 },
  { name: "Zed", seed: 2 },
  { name: "Bea", seed: 5 },
  { name: "Ana", seed: 3 },
] as const;
/** RB7-D1, D4, D5. 5 beats 2: 1,5,2,3,4,6; then 3 beats 5 and takes rung 2. With the first corrected to 2's win, 3 was already above 5
 *  when it beat them, so nobody moves. */
const LATE_CORRECTION = { between: "1,3,5,2,4,6", shown: "1,2,3,4,5,6", stored: "1,2,3,4,5,6" };
const SHOTS = join(homedir(), "seazn-artifacts", "w7b-ladder", "t1");

interface Rig {
  competitionId: string;
  divisionId: string;
  stageId: string;
  /** Entrant id by seed (seed = the rung they start on). */
  bySeed: Map<number, string>;
  seedOf: Map<string, number>;
  seedOfName: Map<string, number>;
}
interface FixtureRow { id: string; home_entrant_id: string | null; away_entrant_id: string | null; status: string; outcome?: unknown }

function recorder(testInfo: TestInfo): (item: string, fact: string) => void {
  return (item, fact) => {
    console.log(`T1|${item}|${fact}`);
    testInfo.annotations.push({ type: `T1-${item}`, description: fact });
  };
}

async function seed(request: APIRequestContext, name: string, opts: { visibility?: "public" | "private"; autoProgress?: boolean } = {}): Promise<Rig> {
  const comp = await apiJson<{ id: string }>(request, "/api/v1/competitions", "POST", { ends_on: "2030-12-31", name: `${name} ${TAG}`, visibility: opts.visibility ?? "private" });
  expect(comp.status, JSON.stringify(comp.error)).toBe(201);
  const div = await apiJson<{ id: string }>(request, `/api/v1/competitions/${comp.data!.id}/divisions`, "POST", { name: "Club ladder", sport_key: "generic", variant_key: "score", config: GENERIC_CONFIG });
  expect(div.status, JSON.stringify(div.error)).toBe(201);
  const divisionId = div.data!.id;
  const ents = await apiJson<{ id: string }[]>(request, `/api/v1/divisions/${divisionId}/entrants`, "POST", PLAYERS.map((p) => ({ kind: "individual", display_name: p.name, seed: p.seed })));
  expect(ents.status, JSON.stringify(ents.error)).toBe(201);
  const stages = await apiJson<{ id: string }[]>(request, `/api/v1/divisions/${divisionId}/stages`, "POST", [{ seq: 1, kind: "ladder", name: "Club ladder", config: { challengeRange: 3 } }]);
  expect(stages.status, JSON.stringify(stages.error)).toBe(201);
  if (opts.autoProgress) {
    const patched = await apiJson(request, `/api/v1/divisions/${divisionId}`, "PATCH", { auto_progress: true });
    expect(patched.status, JSON.stringify(patched.error)).toBe(200);
  }
  return {
    competitionId: comp.data!.id,
    divisionId,
    stageId: stages.data![0]!.id,
    bySeed: new Map(PLAYERS.map((p, i) => [p.seed, ents.data![i]!.id])),
    seedOf: new Map(PLAYERS.map((p, i) => [ents.data![i]!.id, p.seed])),
    seedOfName: new Map(PLAYERS.map((p) => [p.name, p.seed])),
  };
}

/** A result is refused ("division has not started - scoring is closed", 422) until the division is started. */
async function start(request: APIRequestContext, rig: Rig): Promise<void> {
  const res = await apiJson(request, `/api/v1/divisions/${rig.divisionId}/start`, "POST", {});
  expect(res.status, JSON.stringify(res.error)).toBeLessThan(300);
}

const fixturesOf = async (request: APIRequestContext, divisionId: string): Promise<FixtureRow[]> => (await apiJson<FixtureRow[]>(request, `/api/v1/divisions/${divisionId}/fixtures`)).data ?? [];

const challenge = (request: APIRequestContext, rig: Rig, challenger: number, opponent: number) =>
  apiJson<{ fixture_id: string; ladder_order: string[] }>(request, `/api/v1/stages/${rig.stageId}/challenges`, "POST", { challenger_id: rig.bySeed.get(challenger)!, opponent_id: rig.bySeed.get(opponent)! });

/** The order stored on the stage row, as seeds; "none" when the stage holds no order at all. */
async function storedOrder(rig: Rig): Promise<string> {
  return withDb(async (sql) => {
    const [row] = await sql<{ o: string[] | null }[]>`select config->'ladder_order' as o from stages where id = ${rig.stageId}`;
    expect(row, "the stage row").toBeDefined();
    return row!.o === null ? "none" : row!.o.map((id) => rig.seedOf.get(id) ?? "?").join(",");
  });
}

const stageStatus = (rig: Rig): Promise<string> => withDb(async (sql) => (await sql<{ status: string }[]>`select status from stages where id = ${rig.stageId}`)[0]!.status);
const snapshotRows = (rig: Rig): Promise<{ rows: { entrantId?: string; rank?: number }[] }[]> => withDb(async (sql) => [...(await sql<{ rows: { entrantId?: string; rank?: number }[] }[]>`select rows from standings_snapshots where stage_id = ${rig.stageId}`)]);

/** The order the organiser's console shows, as seeds, top rung first. Reloads the page: what is read is what a fresh visit draws. */
async function shownOrder(page: Page, rig: Rig, players: number = PLAYERS.length): Promise<string> {
  await page.goto(await divisionPath(page.request, rig.divisionId, "?tab=fixtures"));
  return (await ladderNames(page, players)).map((n) => rig.seedOfName.get(n) ?? "?").join(",");
}

async function eventsOf(request: APIRequestContext, fixtureId: string): Promise<{ id: string; type: string; seq: number }[]> {
  return (await apiJson<{ id: string; type: string; seq: number }[]>(request, `/api/v1/fixtures/${fixtureId}/events`)).data ?? [];
}

/** Take the standing result back (`core.void` on its row): the ledger's own correction, what the pad's undo writes. */
async function voidResult(request: APIRequestContext, fixtureId: string): Promise<{ status: number; error?: unknown }> {
  const result = (await eventsOf(request, fixtureId)).filter((e) => e.type === "generic.result").at(-1);
  expect(result, "a generic.result to take back").toBeDefined();
  const state = await apiJson<{ last_seq: number }>(request, `/api/v1/fixtures/${fixtureId}/state`);
  return apiJson(request, `/api/v1/fixtures/${fixtureId}/events`, "POST", { expected_seq: state.data!.last_seq, type: "core.void", payload: { event_id: result!.id } });
}

/** A signed-out visitor: a bare `newContext()` would inherit the organiser's session. */
async function asSpectator<T>(browser: Browser, width: number, run: (page: Page) => Promise<T>): Promise<T> {
  const context = await browser.newContext({ storageState: { cookies: [], origins: [] }, viewport: { width, height: width < 768 ? 720 : 900 } });
  // The cookie banner is answered beforehand: it covers the lower part of the page a picture is taken of.
  await context.addInitScript(([k, vk, v]) => { localStorage.setItem(k!, "rejected"); localStorage.setItem(vk!, v!); }, [CONSENT_KEY, CONSENT_VERSION_KEY, COOKIE_POLICY_VERSION]);
  try {
    return await run(await context.newPage());
  } finally {
    await context.close();
  }
}

test.describe("W7b T1 truth run", () => {
  test.setTimeout(180_000);

  test("A B C: Generate, a rung 5 → rung 2 win, and its correction", async ({ page, request }, testInfo) => {
    const note = recorder(testInfo);
    const rig = await seed(request, "T1 order");

    // A. The console lists the field in seed order before anything is stored; Generate stores no order and makes no match.
    const before = await shownOrder(page, rig);
    note("A", `before Generate: shown=${before} stored=${await storedOrder(rig)} stage=${await stageStatus(rig)}`);
    expect(before).toBe("1,2,3,4,5,6");
    await page.getByTestId("stage-generate").click();
    await expect.poll(() => stageStatus(rig), { message: "the console's Generate" }).toBe("active");
    expect(await fixturesOf(request, rig.divisionId)).toHaveLength(0);
    expect(await storedOrder(rig)).toBe("none");
    const after = await shownOrder(page, rig);
    note("A", `after the console's Generate: shown=${after} stored=${await storedOrder(rig)} stage=active fixture rows=0`);
    expect(after).toBe("1,2,3,4,5,6");
    const startButton = page.getByTestId("launch-start-division");
    await startButton.click();
    await page.getByTestId("start-confirm").getByTestId("start-confirm-confirm").click();
    await expect(startButton).toHaveCount(0);
    note("A", `the division starts from the console with no match: fixture rows=${(await fixturesOf(request, rig.divisionId)).length} stored=${await storedOrder(rig)}`);

    // B, sent from the console's own form.
    await challengeInPanel(page, "Bea", "Zed");
    await expect.poll(async () => (await fixturesOf(request, rig.divisionId)).length).toBe(1);
    const [fixture] = await fixturesOf(request, rig.divisionId);
    expect(fixture!.home_entrant_id, "the challenger is the home side").toBe(rig.bySeed.get(5));
    expect(await storedOrder(rig), "the first challenge stores the order").toBe("1,2,3,4,5,6");
    await scoreFixture(request, fixture!.id, 2, 1);
    const won = { shown: await shownOrder(page, rig), stored: await storedOrder(rig) };
    note("B", `5 beats 2: shown=${won.shown} stored=${won.stored}`);
    expect(won, "5 takes rung 2; 2, 3 and 4 drop one (RB7-D1)").toEqual({ shown: "1,5,2,3,4,6", stored: "1,5,2,3,4,6" });

    // C, the correction over the API: the result taken back (`core.void`), then the defender's win recorded.
    const voided = await voidResult(request, fixture!.id);
    expect(voided.status, JSON.stringify(voided.error)).toBe(201);
    const open = { fixture: (await fixturesOf(request, rig.divisionId))[0]!.status, shown: await shownOrder(page, rig), stored: await storedOrder(rig) };
    note("C", `the result taken back, nothing recorded yet: match=${open.fixture} shown=${open.shown} stored=${open.stored}`);
    expect(open, "the ladder as if the match was never played (RB7-D4)").toEqual({ fixture: "scheduled", shown: "1,2,3,4,5,6", stored: "1,2,3,4,5,6" });
    await scoreFixture(request, fixture!.id, 1, 2);
    const fixed = { shown: await shownOrder(page, rig), stored: await storedOrder(rig) };
    note("C", `then the defender's win: shown=${fixed.shown} stored=${fixed.stored}`);
    expect(fixed).toEqual({ shown: "1,2,3,4,5,6", stored: "1,2,3,4,5,6" });
  });

  test("C, with a later result in between: the correction re-derives it (RB7-D4)", async ({ page, request }, testInfo) => {
    const note = recorder(testInfo);
    const rig = await seed(request, "T1 late correction");
    await start(request, rig);
    const first = await challenge(request, rig, 5, 2);
    await scoreFixture(request, first.data!.fixture_id, 2, 1);
    const second = await challenge(request, rig, 3, 5);
    expect(second.status, JSON.stringify(second.error)).toBe(201);
    await scoreFixture(request, second.data!.fixture_id, 2, 1);
    const between = await storedOrder(rig);
    const voided = await voidResult(request, first.data!.fixture_id);
    expect(voided.status, JSON.stringify(voided.error)).toBe(201);
    await scoreFixture(request, first.data!.fixture_id, 1, 2);
    const shown = await shownOrder(page, rig);
    note("C", `5 beats 2, 3 beats 5 (${between}), then the FIRST result corrected to 2's win: shown=${shown} stored=${await storedOrder(rig)}`);
    expect({ between, shown, stored: await storedOrder(rig) }).toEqual(LATE_CORRECTION);
  });

  test("D: open-challenge caps and a rematch (RB7-D15, D18)", async ({ request }, testInfo) => {
    const note = recorder(testInfo);
    const rig = await seed(request, "T1 caps");
    await start(request, rig);
    const answer = async (challenger: number, opponent: number) => {
      const res = await challenge(request, rig, challenger, opponent);
      note("D", `${challenger}→${opponent}: ${res.status} ${res.error?.code ?? ""}`);
      return { status: res.status, code: res.error?.code, fixtureId: res.data?.fixture_id };
    };
    const first = await answer(5, 4);
    expect(first.status).toBe(201);
    expect(await answer(5, 3), "one open challenge sent").toMatchObject({ status: 422, code: "LADDER_CHALLENGE_SENT_LIMIT" });
    expect(await answer(6, 4), "one open challenge received").toMatchObject({ status: 422, code: "LADDER_CHALLENGE_RECEIVED_LIMIT" });
    expect(await answer(5, 4), "one open challenge between two players").toMatchObject({ status: 422, code: "LADDER_CHALLENGE_ALREADY_OPEN" });
    expect(await fixturesOf(request, rig.divisionId), "a refused challenge makes no match").toHaveLength(1);

    // The defender (home or away, read from the row) wins, so the order stands and 5 → 4 is upward again.
    const row = (await fixturesOf(request, rig.divisionId)).find((f) => f.id === first.fixtureId)!;
    const defenderHome = row.home_entrant_id === rig.bySeed.get(4);
    await scoreFixture(request, row.id, defenderHome ? 2 : 1, defenderHome ? 1 : 2);
    expect(await storedOrder(rig)).toBe("1,2,3,4,5,6");
    expect(await answer(5, 4), "the same two wait 7 days").toMatchObject({ status: 422, code: "LADDER_REMATCH_COOLDOWN" });
    expect((await answer(5, 3)).status, "another player may be challenged at once").toBe(201);
    expect((await answer(6, 4)).status, "4 can be challenged again").toBe(201);
  });

  test("E: a withdrawal in the middle of the ladder", async ({ page, request }, testInfo) => {
    const note = recorder(testInfo);
    const rig = await seed(request, "T1 withdraw");
    await start(request, rig);
    const played = await challenge(request, rig, 6, 5);
    expect(played.status, JSON.stringify(played.error)).toBe(201);
    note("E", `before: shown=${await shownOrder(page, rig)} stored=${await storedOrder(rig)}`);
    const out = await apiJson(request, `/api/v1/entrants/${rig.bySeed.get(3)!}/withdraw`, "POST");
    expect(out.status, JSON.stringify(out.error)).toBeLessThan(300);
    const shown = await shownOrder(page, rig, 5);
    note("E", `rung 3 withdraws with no open challenge: shown=${shown} stored=${await storedOrder(rig)}`);
    expect({ shown, stored: await storedOrder(rig) }, "off the ladder, everybody below moves up (RB7-D24)").toEqual({ shown: "1,2,4,5,6", stored: "1,2,4,5,6" });
    // A player who leaves while holding an open challenge against them.
    const pending = await challenge(request, rig, 4, 2);
    expect(pending.status, JSON.stringify(pending.error)).toBe(201);
    const gone = await apiJson(request, `/api/v1/entrants/${rig.bySeed.get(2)!}/withdraw`, "POST");
    expect(gone.status, JSON.stringify(gone.error)).toBeLessThan(300);
    const line = (await fixturesOf(request, rig.divisionId)).find((f) => f.id === pending.data!.fixture_id)!;
    const left = { match: line.status, shown: await shownOrder(page, rig, 4), stored: await storedOrder(rig) };
    note("E", `rung 2 withdraws while challenged by 4: that match=${left.match}; shown=${left.shown} stored=${left.stored}`);
    expect(left, "the challenge is cancelled, no walkover: nobody climbs over the leaver (RB7-D26)").toEqual({ match: "cancelled", shown: "1,4,5,6", stored: "1,4,5,6" });
    expect((await challenge(request, rig, 4, 1)).status, "4 may challenge again at once").toBe(201);
    const back = await apiJson(request, `/api/v1/entrants/${rig.bySeed.get(2)!}`, "PATCH", { status: "registered" });
    expect(back.status, JSON.stringify(back.error)).toBe(200);
    expect({ shown: await shownOrder(page, rig, 5), stored: await storedOrder(rig) }, "back at the bottom (RB7-D25)").toEqual({ shown: "1,4,5,6,2", stored: "1,4,5,6,2" });
  });

  test("F H: what a spectator sees, and whether a standings table exists", async ({ browser, page, request }, testInfo) => {
    const note = recorder(testInfo);
    // Two ladders in the same state (5 beat 2; 6 → 4 open). On the second the stage's standings are read once over the API first.
    for (const read of [false, true]) {
      const rig = await seed(request, read ? "T1 public read" : "T1 public", { visibility: "public" });
      const label = read ? "after one GET /stages/{id}/standings" : "untouched";
      await start(request, rig);
      const won = await challenge(request, rig, 5, 2);
      await scoreFixture(request, won.data!.fixture_id, 2, 1);
      const open = await challenge(request, rig, 6, 4);
      expect(open.status, JSON.stringify(open.error)).toBe(201);
      const rungs = "1,5,2,3,4,6";
      expect(await storedOrder(rig)).toBe(rungs);
      expect((await snapshotRows(rig)).map((s) => s.rows.map((x) => rig.seedOf.get(x.entrantId ?? "")).join(",")), "a result stores the standings: the rungs (RB7-D28)").toEqual([rungs]);
      if (read) {
        const api = await apiJson<{ rows: { entrantId: string }[] }>(request, `/api/v1/stages/${rig.stageId}/standings`);
        expect(api.status, JSON.stringify(api.error)).toBe(200);
        const ranks = api.data!.rows.map((r) => rig.seedOf.get(r.entrantId)).join(",");
        note("H", `GET stage standings: 200, ranks (seeds)=${ranks}`);
        expect(ranks, "the API reads the rungs").toBe(rungs);
      }
      // H, the organiser's tab.
      await page.goto(await divisionPath(request, rig.divisionId, "?tab=standings"));
      const shown = (await ladderNames(page, 6)).map((n) => rig.seedOfName.get(n)).join(",");
      expect(shown, "the organiser's Standings tab is the rungs").toBe(rungs);
      await expect(page.getByRole("link", { name: "Challenges are on the Fixtures tab" })).toBeVisible();
      const snaps = (await snapshotRows(rig)).length;
      note("H", `${label}: standings_snapshots rows=${snaps}; organiser Standings tab: tables=${await page.locator("main table").count()}, rungs (seeds)=${shown}`);
      expect(snaps).toBe(1);

      // F, the public page.
      const comp = await apiJson<{ slug: string }>(request, `/api/v1/competitions/${rig.competitionId}`);
      const div = await apiJson<{ slug: string }>(request, `/api/v1/divisions/${rig.divisionId}`);
      const base = `/live/${(await activeOrg(page)).slug}/${comp.data!.slug}/${div.data!.slug}`;
      mkdirSync(SHOTS, { recursive: true });
      for (const width of [1280, 320]) {
        await asSpectator(browser, width, async (visitor) => {
          for (const tab of read ? ["standings"] : ["schedule", "standings", "entrants"]) {
            const res = await visitor.goto(tab === "schedule" ? base : `${base}?tab=${tab}`);
            expect(res?.status()).toBe(200);
            const main = visitor.locator("main");
            await expect(main).toBeVisible();
            await visitor.screenshot({ path: join(SHOTS, `public-${tab}-${read ? "after-api-read" : "untouched"}-${width}.png`), fullPage: true });
            if (width !== 1280) continue;
            const seen = { tables: await main.locator("table").count(), matches: await main.locator('a[href*="/fixtures/"]').count() };
            note("F", `${label}, public ${tab}: tables=${seen.tables} match links=${seen.matches} players named=${await namesOn(visitor)}; ends "${await tail(visitor)}"`);
            if (tab === "schedule") {
              expect(seen).toEqual({ tables: 0, matches: 2 });
              await expect(main.getByText("Challenges", { exact: true }), "a ladder's matches are challenges, not rounds").toBeVisible();
              await expect(main.getByText(/^Round \d+$/)).toHaveCount(0);
            }
            if (tab === "standings") {
              // RB7-D27: the rungs, whether or not the API was read. 5 (Bea) beat 2 (Zed) and took rung 2; 6 (Kai) has challenged 4 (Tom).
              expect(seen.tables, "never the stored standings, whose every count is 0").toBe(0);
              await expect(main.getByRole("tab", { name: "Ladder", exact: true })).toBeVisible();
              const rungs = main.locator('[data-testid^="ladder-rung-"]');
              await expect(rungs).toHaveCount(6);
              for (const [i, words] of [["Mia", "No match yet"], ["Bea", "Beat Zed", "Up 3"], ["Zed", "Lost to Bea", "Down 1"], ["Ana", "No match yet"], ["Tom", "Challenged by Kai"], ["Kai", "Challenging Tom"]].entries())
                for (const said of words) await expect(rungs.nth(i), `rung ${i + 1}`).toContainText(said);
              await expect(main.getByText("Challenge anyone up to 3 rungs above you.", { exact: false })).toBeVisible();
            }
          }
          if (read || width !== 320) return;
          // The organiser cancels the open challenge: the next visit has it nowhere.
          const cancelled = await apiJson(request, `/api/v1/stages/${rig.stageId}/ladder/challenges/${open.data!.fixture_id}/cancel`, "POST");
          expect(cancelled.status, JSON.stringify(cancelled.error)).toBe(200);
          await visitor.goto(`${base}?tab=standings`);
          await expect(visitor.getByTestId("ladder-rung-6")).toContainText("Kai");
          await expect(visitor.getByText("Challenging Tom")).toHaveCount(0);
          await visitor.goto(base);
          await expect(visitor.locator('main a[href*="/fixtures/"]')).toHaveCount(1);
        });
      }
    }
  });

  test("G: auto-progress does not finish a ladder by itself", async ({ page, request }, testInfo) => {
    const note = recorder(testInfo);
    for (const auto of [true, false]) {
      const label = `auto_progress ${auto ? "ON" : "OFF (never set)"}`;
      const rig = await seed(request, auto ? "T1 auto" : "T1 manual", { autoProgress: auto });
      const stored = await withDb(async (sql) => (await sql<{ a: boolean }[]>`select auto_progress as a from divisions where id = ${rig.divisionId}`)[0]!.a);
      expect(stored, "the column's value: off unless asked for").toBe(auto);
      const divisionStatus = async () => (await apiJson<{ status: string }>(request, `/api/v1/divisions/${rig.divisionId}`)).data!.status;
      const steps: string[] = [];
      const step = async (what: string) => { steps.push(`${what}: stage=${await stageStatus(rig)} division=${await divisionStatus()}`); };
      await start(request, rig);
      const one = await challenge(request, rig, 2, 1);
      const two = await challenge(request, rig, 4, 3);
      expect([one.status, two.status]).toEqual([201, 201]);
      await step("2 open");
      await scoreFixture(request, one.data!.fixture_id, 2, 1);
      await step("1 decided, 1 open");
      expect(await stageStatus(rig)).toBe("active");
      await scoreFixture(request, two.data!.fixture_id, 2, 1);
      await page.waitForTimeout(3_000); // a wait, not a poll: what is checked is that NOTHING happens
      await step("2 decided, 0 open");
      expect({ stage: await stageStatus(rig), division: await divisionStatus(), snapshots: (await snapshotRows(rig)).length }).toEqual({ stage: "active", division: "active", snapshots: 1 });
      note("G", `${label}: ${steps.join(" | ")} | snapshots=${(await snapshotRows(rig)).length}`);
      // The ladder goes on: 6 challenges 5 and wins.
      const next = await challenge(request, rig, 6, 5);
      let score = "not tried";
      if (next.status === 201) score = await scoreFixture(request, next.data!.fixture_id, 2, 1).then(() => "accepted", (e: Error) => e.message);
      const [snap] = await snapshotRows(rig);
      note("G", `${label}: a further challenge 6→5: ${next.status} ${JSON.stringify(next.error ?? null)}; its result: ${score}; stored order=${await storedOrder(rig)}; stage=${await stageStatus(rig)}; snapshot ranks=${snap ? snap.rows.map((x) => rig.seedOf.get(x.entrantId ?? "") ?? "?").join(",") : "none"}`);
      expect({ status: next.status, score, stored: await storedOrder(rig), stage: await stageStatus(rig) }).toEqual({ status: 201, score: "accepted", stored: "2,1,4,3,6,5", stage: "active" });
      expect(snap?.rows.map((x) => rig.seedOf.get(x.entrantId ?? "")), "the standings follow the rungs").toEqual([2, 1, 4, 3, 6, 5]);
    }
  });

  test("J: the organiser runs the ladder from its panel", async ({ page, request }) => {
    const rig = await seed(request, "W7b panel");
    await start(request, rig);
    const url = await divisionPath(request, rig.divisionId, "?tab=fixtures");
    await page.goto(url);
    const cards = page.getByTestId("ladder-challenge");

    // The settings, open until the first challenge: a save is kept, and the rules above say it.
    const toggle = page.getByTestId("ladder-settings-toggle");
    await expect(async () => {
      if ((await toggle.getAttribute("aria-expanded")) !== "true") await toggle.click();
      await expect(page.getByTestId("ladder-settings")).toBeVisible({ timeout: 1_000 });
    }).toPass({ timeout: 30_000 });
    await expect(page.getByTestId("ladder-rules")).toContainText("7 days before a rematch.");
    const wait = page.getByTestId("ladder-setting-rematchCooldownDays");
    await wait.fill("0");
    await page.getByTestId("ladder-settings-save").click();
    await expect(page.getByTestId("ladder-settings").getByRole("status")).toHaveText("Settings saved.");
    await expect(page.getByTestId("ladder-rules")).toContainText("No wait before a rematch.");
    await expect(wait).toHaveValue("0");
    await toggle.click();
    await expect(page.getByTestId("ladder-settings")).toHaveCount(0);

    // A challenge: who is in reach, what a win does, then the card and the rungs say it.
    expect(await pickChallenger(page, "Bea"), "Bea is on rung 5, the reach is 3").toEqual(["Zed", "Ana", "Tom"]);
    await opponentChoice(page, "Zed").getByRole("radio").check();
    await expect(page.getByTestId("ladder-if-they-win")).toHaveText("If they win, they take rung 2. Zed and everyone between drop one rung.");
    await page.getByTestId("ladder-create-challenge").click();
    await expect(cards).toHaveCount(1);
    await expect(cards).toContainText(/Open.*Reply by \d+ \w+.*Zed.*Bea/);
    await expect(ladderRung(page, "Bea")).toContainText("Challenging rung 2");
    await expect(ladderRung(page, "Zed")).toContainText("Challenged by rung 5");

    // Its match is one press away; the result moves the rungs.
    await cards.getByRole("link", { name: "Enter score: Bea against Zed" }).click();
    await expect(page).toHaveURL(/\/f\/\d+$/);
    const [match] = await fixturesOf(request, rig.divisionId);
    await scoreFixture(request, match!.id, 2, 1);
    await page.goto(url);
    expect(await ladderNames(page, 6), "Bea takes rung 2").toEqual(["Mia", "Bea", "Zed", "Ana", "Tom", "Kai"]);
    await expect(cards).toHaveCount(0);

    // Away: the row says so, and nobody can pick her.
    await rungAction(page, "Ana", "away");
    await expect(ladderRung(page, "Ana")).toContainText("Away");
    await pickChallenger(page, "Tom");
    await expect(opponentChoice(page, "Ana").getByRole("radio")).toBeDisabled();
    await expect(opponentChoice(page, "Ana")).toContainText("Away");
    await rungAction(page, "Ana", "back");
    await expect(ladderRung(page, "Ana")).not.toContainText("Away");
    await expect(opponentChoice(page, "Ana").getByRole("radio"), "back, so she can be picked again").toBeEnabled();

    // A newcomer joins at the bottom and is put on rung 3 before their first match.
    const added = await apiJson(request, `/api/v1/divisions/${rig.divisionId}/entrants`, "POST", [{ kind: "individual", display_name: "Nia", seed: 7 }]);
    expect(added.status, JSON.stringify(added.error)).toBe(201);
    await page.goto(url);
    await expect(ladderRung(page, "Nia")).toContainText("New");
    await rungAction(page, "Nia", "move");
    const dialog = page.getByRole("dialog", { name: "Move Nia" });
    await dialog.getByTestId("ladder-move-rung").fill("3");
    await expect(dialog.getByTestId("ladder-move-after").locator("li")).toHaveText([/2\s*Bea\s*No change/, /3\s*Nia\s*From 7/, /4\s*Zed\s*Was 3/, /5\s*Ana\s*Was 4/, /6\s*Tom\s*Was 5/, /7\s*Kai\s*Was 6/]);
    await dialog.getByRole("button", { name: "Move to rung 3" }).click();
    await expect(dialog).toHaveCount(0);
    await expect.poll(() => ladderNames(page, 7)).toEqual(["Mia", "Bea", "Nia", "Zed", "Ana", "Tom", "Kai"]);

    // A challenge started from a rung's own menu, then cancelled: it asks first, and nobody moves.
    await rungAction(page, "Kai", "challenge");
    await expect(page.getByTestId("ladder-challenger")).toBeFocused();
    await opponentChoice(page, "Tom").getByRole("radio").check();
    await page.getByTestId("ladder-create-challenge").click();
    await expect(cards).toHaveCount(1);
    await cards.getByRole("button", { name: "Cancel challenge: Kai against Tom" }).click();
    await page.getByRole("alertdialog", { name: "Cancel this challenge?" }).getByRole("button", { name: "Cancel challenge", exact: true }).click();
    await expect(page.getByText("No open challenges.")).toBeVisible();
    expect(await ladderNames(page, 7)).toEqual(["Mia", "Bea", "Nia", "Zed", "Ana", "Tom", "Kai"]);
    expect((await fixturesOf(request, rig.divisionId)).filter((f) => f.status === "cancelled"), "the cancelled match").toHaveLength(1);

    // Off the ladder: everyone below moves up. Put back: the bottom rung, and new on it again.
    await rungAction(page, "Zed", "leave");
    await page.getByRole("alertdialog", { name: "Withdraw Zed?" }).getByRole("button", { name: "Withdraw entrant", exact: true }).click();
    await expect.poll(() => ladderNames(page, 6)).toEqual(["Mia", "Bea", "Nia", "Ana", "Tom", "Kai"]);
    const left = page.getByTestId("ladder-left");
    await expect(left).toContainText(/Zed\s*Withdrawn/);
    await left.getByRole("button", { name: "Put back on the bottom rung" }).click();
    const back = page.getByRole("alertdialog", { name: "Reinstate Zed?" });
    await expect(back).toContainText("On a ladder they join on the bottom rung");
    await back.getByRole("button", { name: "Reinstate", exact: true }).click();
    await expect.poll(() => ladderNames(page, 7)).toEqual(["Mia", "Bea", "Nia", "Ana", "Tom", "Kai", "Zed"]);
    await expect(ladderRung(page, "Zed")).toContainText("New");
    await expect(left).toHaveCount(0);
  });
});

test.describe("W7b T1 truth run, on a Free org", () => {
  test.setTimeout(120_000);
  test.use({ storageState: "e2e/.auth/community.json" });

  test("I: adding a ladder stage without the plan", async ({ page, request }, testInfo) => {
    const note = recorder(testInfo);
    const comp = await apiJson<{ id: string }>(request, "/api/v1/competitions", "POST", { ends_on: "2030-12-31", name: `T1 free ${TAG}`, visibility: "private" });
    expect(comp.status, JSON.stringify(comp.error)).toBe(201);
    const div = await apiJson<{ id: string }>(request, `/api/v1/competitions/${comp.data!.id}/divisions`, "POST", { name: "Free ladder", sport_key: "generic", variant_key: "score", config: GENERIC_CONFIG });
    expect(div.status, JSON.stringify(div.error)).toBe(201);
    const refused = await apiJson(request, `/api/v1/divisions/${div.data!.id}/stages`, "POST", [{ seq: 1, kind: "ladder", name: "Ladder", config: { challengeRange: 3 } }]);
    note("I", `POST stages (ladder): ${refused.status} error=${JSON.stringify(refused.error ?? null)}`);
    expect({ status: refused.status, code: refused.error?.code }).toEqual({ status: 402, code: "PAYMENT_REQUIRED" });

    await page.goto(await competitionPath(request, comp.data!.id, "/d/new"));
    await page.getByRole("textbox").first().fill("Free ladder two");
    await pickBuilderSport(page, "badminton");
    await page.getByTestId("division-builder-step-format").click();
    await showAllFormats(page);
    const card = page.locator('label[data-template="ladder"]');
    note("I", `builder ladder card: "${(await card.innerText()).replace(/\s+/g, " ")}"; pickable=${await card.locator("input").isEnabled()}`);
    await expect(card).toContainText("Pro");
    await expect(card.locator("input")).toBeEnabled();
    await card.click();
    await page.getByRole("button", { name: "Review", exact: true }).click();
    const builder = page.getByTestId("division-builder");
    await expect(builder).toBeVisible();
    await expect(builder.getByText("Ladder is not in your plan. Upgrade, or pick another format.")).toBeVisible();
    await expect(builder, "Review is not reached").toHaveAttribute("data-step", "format");
    const said = await builder.locator('[role="alert"], [role="status"], [data-feature]').allInnerTexts();
    note("I", `picked, then Review: step=${await builder.getAttribute("data-step")}; it says ${JSON.stringify(said.map((s) => s.replace(/\s+/g, " ").trim()).filter(Boolean))}`);
    mkdirSync(SHOTS, { recursive: true });
    await page.screenshot({ path: join(SHOTS, "free-builder-1280.png"), fullPage: true });
  });
});

/** Which of the six players the page's main column names. No leading `\b`: a table row's monogram runs into the name ("BEBea"). */
async function namesOn(page: Page): Promise<string> {
  const text = await page.locator("main").innerText();
  const seen = PLAYERS.filter((p) => new RegExp(`${p.name}\\b`).test(text)).map((p) => p.name);
  return seen.length === 0 ? "none" : seen.join("/");
}

/** The last part of the main column's text on one line, short enough to read in a log. */
async function tail(page: Page): Promise<string> {
  return (await page.locator("main").innerText()).replace(/\s+/g, " ").slice(-260);
}
