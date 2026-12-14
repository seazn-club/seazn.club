import { test, expect } from "@playwright/test";
import { effectiveEntrantModel } from "@seazn/engine/sport";
import { builtinModules } from "@seazn/engine/sports";
import { CHESS_SPORT_KEY } from "../src/lib/chess-individual-only-rule";
import { PAIR_FORMAT_NEEDS_INDIVIDUALS, PAIR_FORMAT_NEEDS_SCORE } from "../src/lib/pair-format-rule";
import { TAG, activeOrg, apiJson, divisionPath, expectNoHorizontalScroll, pickBuilderSport, showAllFormats } from "./helpers";
import { dismissCookieBanner } from "./scorepad-a11y-kit";
import { fixturesOf, say, scoreGenericCourt, shot, startedSession } from "./support/w7-americano-kit";

// W7a americano and mexicano, app PR A (spec 2026-12-03-format-matrix-w7-americano-mexicano-ladder-design.md; rulebook-W7-americano-mexicano-ladder.md).
// One describe per task that owes a browser-session proof (global constraints, "E2E"), each driven over the real routes with the organiser's own
// session.
//
// EXPECTED VALUES. The refused sport and the refused variant are read off the engine's registry (`effectiveEntrantModel` over each module's
// declaration; the variant whose preset records only a winner), never typed here; the codes are the product's own constants.
//
// SERIAL OR NOT. No describe shares module state: every test builds its own competition and divisions over the v1 API, so the file runs in the
// default parallel project and no describe is serial.

const americano = (mode: "americano" | "mexicano" = "americano") => ({ seq: 1, kind: "americano", name: "Rotation", config: { mode, courtCount: 2, rounds: 3 } });

/** The first sport the registry declares with no individual entrant kind (a C9 sport: football today). */
const TEAM_ONLY = builtinModules.find((m) => m.key !== CHESS_SPORT_KEY && !effectiveEntrantModel(m.entrantModel ?? null, null).kinds.includes("individual"))!;
/** The module and variant whose engine preset records only a winner (generic `win_loss` today). */
const WIN_LOSS = (() => {
  const m = builtinModules.find((x) => Object.values(x.variants).some((v) => (v as { resultMode?: unknown }).resultMode === "win_loss"))!;
  return { sport: m.key, variant: Object.entries(m.variants).find(([, v]) => (v as { resultMode?: unknown }).resultMode === "win_loss")![0] };
})();

async function competition(request: Parameters<typeof apiJson>[0], name: string): Promise<string> {
  const comp = await apiJson<{ id: string }>(request, "/api/v1/competitions", "POST", { ends_on: "2030-12-31", name: `${name} ${TAG}`, visibility: "private" });
  expect(comp.status, JSON.stringify(comp.error)).toBe(201);
  return comp.data!.id;
}
async function division(request: Parameters<typeof apiJson>[0], compId: string, sport_key: string, variant_key: string): Promise<string> {
  const d = await apiJson<{ id: string }>(request, `/api/v1/competitions/${compId}/divisions`, "POST", { name: `${sport_key} ${variant_key}`, sport_key, variant_key, config: {} });
  expect(d.status, JSON.stringify(d.error)).toBe(201);
  return d.data!.id;
}

// T3 (RB7-R1, S5, R4): the server refuses a pair format where it cannot be played, by name, with what to choose instead.
test.describe("W7a T3 refusals", () => {
  test("an americano or mexicano stage on a team-only sport is 422 PAIR_FORMAT_NEEDS_INDIVIDUALS at create and at the Format dialog's replace; the league stands", async ({ request }) => {
    expect(TEAM_ONLY, "premise: the registry holds a team-only sport").toBeDefined();
    const compId = await competition(request, "W7 T3 team-only");
    const divisionId = await division(request, compId, TEAM_ONLY.key, Object.keys(TEAM_ONLY.variants)[0]!);
    for (const mode of ["americano", "mexicano"] as const) {
      const created = await apiJson(request, `/api/v1/divisions/${divisionId}/stages`, "POST", americano(mode));
      expect(created.status, mode).toBe(422);
      expect(created.error?.code, mode).toBe(PAIR_FORMAT_NEEDS_INDIVIDUALS);
      expect(created.error?.message, mode).toMatch(/Choose/);
    }
    const league = await apiJson(request, `/api/v1/divisions/${divisionId}/stages`, "POST", { seq: 1, kind: "league", name: "League", config: {} });
    expect(league.status, JSON.stringify(league.error)).toBe(201);
    const replaced = await apiJson(request, `/api/v1/divisions/${divisionId}/stages`, "PUT", [americano("mexicano")]);
    expect([replaced.status, replaced.error?.code]).toEqual([422, PAIR_FORMAT_NEEDS_INDIVIDUALS]);
    const stages = await apiJson<{ kind: string }[]>(request, `/api/v1/divisions/${divisionId}/stages`);
    expect(stages.data?.map((s) => s.kind), "the league stands").toEqual(["league"]);
  });

  test("an americano stage on a division that records only a winner is 422 PAIR_FORMAT_NEEDS_SCORE", async ({ request }) => {
    const compId = await competition(request, "W7 T3 win-loss");
    const divisionId = await division(request, compId, WIN_LOSS.sport, WIN_LOSS.variant);
    const created = await apiJson(request, `/api/v1/divisions/${divisionId}/stages`, "POST", americano());
    expect([created.status, created.error?.code]).toEqual([422, PAIR_FORMAT_NEEDS_SCORE]);
    expect(created.error?.message).toMatch(/Choose/);
    const stages = await apiJson<unknown[]>(request, `/api/v1/divisions/${divisionId}/stages`);
    expect(stages.data, "nothing written").toEqual([]);
  });
});

// T5 (RB7-R5, R6): the `formats.advanced` denied state, observed. A Community org is refused americano and mexicano at the server with
// the 402 the paywall reads (`feature_key`), and the builder says so on the Format step: picking either card opens its existing UpgradeGate
// (`data-feature` carries the same key as the 402 - the stable selector, journey-community.spec.ts). The negative pair: a knockout opens none.
// The Community org has only a few active-competition slots (competitions.max_active, read from plan_entitlements, never typed here), shared with the serial community specs, so the test retires its own leftovers first
// and archives its competition in `finally` (as ai-architect.spec.ts does).
test.describe("W7a T5 denied state", () => {
  test.use({ storageState: "e2e/.auth/community.json" });
  const PREFIX = "W7 T5 denied ";

  test("in a Community org the builder's Americano and Mexicano cards open their UpgradeGate, and the server answers 402 formats.advanced", async ({ page, request }) => {
    const leftovers = await apiJson<{ items: { id: string; name: string }[] }>(request, "/api/v1/competitions");
    for (const c of leftovers.data?.items ?? []) {
      if (c.name.startsWith(PREFIX)) await apiJson(request, `/api/v1/competitions/${c.id}`, "PATCH", { status: "archived", visibility: "private" });
    }
    const badminton = builtinModules.find((m) => m.key === "badminton");
    expect(badminton, "premise: the registry holds badminton").toBeDefined();
    const comp = await apiJson<{ id: string; slug: string }>(request, "/api/v1/competitions", "POST", { ends_on: "2030-12-31", name: `${PREFIX}${TAG}`, visibility: "private" });
    expect(comp.status, JSON.stringify(comp.error)).toBe(201);
    try {
      // The server: a division that plays americano (badminton, individuals), so the only refusal left is the plan's.
      const div = await apiJson<{ id: string }>(request, `/api/v1/competitions/${comp.data!.id}/divisions`, "POST", {
        name: "Badminton individuals",
        sport_key: badminton!.key,
        variant_key: Object.keys(badminton!.variants)[0]!,
        config: { entrants: { kinds: ["individual"], defaultKind: "individual" } },
      });
      expect(div.status, JSON.stringify(div.error)).toBe(201);
      for (const mode of ["americano", "mexicano"] as const) {
        const res = await apiJson(request, `/api/v1/divisions/${div.data!.id}/stages`, "POST", americano(mode));
        const error = res.error as { code?: string; feature_key?: string } | undefined;
        expect([res.status, error?.code, error?.feature_key], mode).toEqual([402, "PAYMENT_REQUIRED", "formats.advanced"]);
      }
      const stages = await apiJson<unknown[]>(request, `/api/v1/divisions/${div.data!.id}/stages`);
      expect(stages.data, "nothing written").toEqual([]);

      // The builder: the Format step of a new badminton division.
      const org = await activeOrg(page);
      await page.setViewportSize({ width: 1280, height: 900 });
      await page.goto(`/o/${org.slug}/c/${comp.data!.slug}/d/new`);
      await dismissCookieBanner(page);
      const name = page.getByTestId("division-builder-name");
      await expect(name).toBeVisible({ timeout: 20_000 });
      await name.fill(`T5 denied ${TAG}`);
      await pickBuilderSport(page, badminton!.key);
      await page.getByTestId("division-builder-step-format").click();
      await expect(page.getByTestId("division-builder")).toHaveAttribute("data-step", "format");
      await showAllFormats(page);
      const gate = page.locator('[data-feature="formats.advanced"]');
      // the negative pair first: a knockout is free, so no plan card
      const knockout = page.locator('label[data-template="knockout"]');
      await knockout.click();
      await expect(knockout.locator("input")).toBeChecked();
      await expect(gate, "a knockout opens no formats.advanced gate").toHaveCount(0);
      for (const key of ["americano", "mexicano"]) {
        const card = page.locator(`label[data-template="${key}"]`);
        await card.click();
        await expect(card.locator("input"), key).toBeChecked();
        await expect(gate, `${key} opens its UpgradeGate`).toBeVisible();
      }
    } finally {
      await apiJson(request, `/api/v1/competitions/${comp.data!.id}`, "PATCH", { status: "archived", visibility: "private" });
    }
  });
});

// T6 (RB7-B4, T1): an americano session's settings over the real routes. A new stage opens at own average and game out (written by the create
// door, read back off the stage); the organiser changes the bye credit before round 1 (200); timed rounds are refused by name until app PR B;
// once a match of round 1 starts through the scorer's own events route, the next PATCH is 409 AMERICANO_SETTINGS_LOCKED and the stored
// setting is the one that landed before the start.
test.describe("W7a T6 settings", () => {
  test("an americano's bye credit opens at own average, changes before round 1, and is locked once round 1 starts", async ({ request }) => {
    const compId = await competition(request, "W7 T6 settings");
    const div = await apiJson<{ id: string }>(request, `/api/v1/competitions/${compId}/divisions`, "POST", {
      name: "Padel",
      sport_key: "generic",
      variant_key: "score",
      config: { points: { w: 3, d: 1, l: 0 }, progressScore: false },
    });
    expect(div.status, JSON.stringify(div.error)).toBe(201);
    const divisionId = div.data!.id;
    // americano needs individuals backed by persons (formats.spec.ts)
    const players = [];
    for (let i = 0; i < 8; i++) {
      const p = await apiJson<{ id: string }>(request, "/api/v1/persons", "POST", { full_name: `T6 ${i + 1} ${TAG}`, consent: {} });
      expect(p.status, JSON.stringify(p.error)).toBe(201);
      players.push({ kind: "individual", display_name: `Player ${i + 1}`, seed: i + 1, members: [{ person_id: p.data!.id, is_captain: false, roles: [] }] });
    }
    const entrants = await apiJson(request, `/api/v1/divisions/${divisionId}/entrants`, "POST", players);
    expect(entrants.status, JSON.stringify(entrants.error)).toBe(201);
    const stage = await apiJson<{ id: string; config: Record<string, unknown> }>(request, `/api/v1/divisions/${divisionId}/stages`, "POST", americano());
    expect(stage.status, JSON.stringify(stage.error)).toBe(201);
    const stageId = stage.data!.id;
    // RB7-B4 "Own average (default)"; RB7-T1 "Play the game out" - what the controls open at, read off the stored stage.
    expect([stage.data!.config.byeCredit, stage.data!.config.matchLength]).toEqual(["average", "game_out"]);

    const gen = await apiJson<{ fixtures: { id: string; round_no: number }[] }>(request, `/api/v1/stages/${stageId}/generate`, "POST");
    expect(gen.status, JSON.stringify(gen.error)).toBeLessThan(300);
    const started = await apiJson(request, `/api/v1/divisions/${divisionId}/start`, "POST");
    expect(started.status, JSON.stringify(started.error)).toBeLessThan(300);

    // Before round 1 (a division Start is not a match start): the organiser's change lands.
    const changed = await apiJson<{ stage_id: string; settings: Record<string, unknown> }>(request, `/api/v1/stages/${stageId}`, "PATCH", { byeCredit: "none" });
    expect(changed.status, JSON.stringify(changed.error)).toBe(200);
    expect(changed.data!.settings).toEqual({ byeCredit: "none", matchLength: "game_out", roundMinutes: null });
    // App PR B Task 9 (RB7-T1): timed rounds need their minutes - refused by name without them (and nothing moves).
    const timed = await apiJson(request, `/api/v1/stages/${stageId}`, "PATCH", { matchLength: "timed" });
    expect([timed.status, timed.error?.code]).toEqual([422, "AMERICANO_ROUND_MINUTES_REQUIRED"]);

    // Round 1 starts: the scorer's first event on a round-1 match.
    const first = gen.data!.fixtures.find((f) => f.round_no === 1)!;
    const start = await apiJson(request, `/api/v1/fixtures/${first.id}/events`, "POST", { expected_seq: 0, type: "core.start", payload: {} });
    expect(start.status, JSON.stringify(start.error)).toBe(201);
    const locked = await apiJson(request, `/api/v1/stages/${stageId}`, "PATCH", { byeCredit: "average" });
    expect([locked.status, locked.error?.code]).toEqual([409, "AMERICANO_SETTINGS_LOCKED"]);
    const after = await apiJson<{ config: Record<string, unknown> }>(request, `/api/v1/stages/${stageId}`);
    expect(after.data!.config.byeCredit, "the setting that landed before the start stands").toBe("none");
  });
});

// T6b (owner ruling 2026-12-04): a withdrawal BEFORE round 1 (since app PR B Task 8: redraws the rounds without the leaver), and that
// must not lock the stage's rules, the division's format or the session settings - only a start does. Over the real routes: the
// organiser's withdrawal (`POST /entrants/{id}/withdraw`, the cascade's route), then each door; then a real start through the scorer's events route,
// and each door is locked as before. The open answers are the no-withdrawal ones: the rules save lands, and the Format change asks for its
// confirm (FORMAT_CHANGE_CONFIRM, fixtures exist) instead of refusing (FORMAT_LOCKED).
test.describe("W7a T6b withdrawal before round 1", () => {
  test("a withdrawal before round 1 leaves an americano's rules, format and settings open; a start then locks them", async ({ request }) => {
    const compId = await competition(request, "W7 T6b withdrawal");
    const div = await apiJson<{ id: string }>(request, `/api/v1/competitions/${compId}/divisions`, "POST", {
      name: "Padel",
      sport_key: "generic",
      variant_key: "score",
      config: { points: { w: 3, d: 1, l: 0 }, progressScore: false },
    });
    expect(div.status, JSON.stringify(div.error)).toBe(201);
    const divisionId = div.data!.id;
    const players = [];
    for (let i = 0; i < 8; i++) {
      const p = await apiJson<{ id: string }>(request, "/api/v1/persons", "POST", { full_name: `T6b ${i + 1} ${TAG}`, consent: {} });
      expect(p.status, JSON.stringify(p.error)).toBe(201);
      players.push({ kind: "individual", display_name: `Player ${i + 1}`, seed: i + 1, members: [{ person_id: p.data!.id, is_captain: false, roles: [] }] });
    }
    const entrants = await apiJson<{ id: string }[]>(request, `/api/v1/divisions/${divisionId}/entrants`, "POST", players);
    expect(entrants.status, JSON.stringify(entrants.error)).toBe(201);
    const stage = await apiJson<{ id: string }>(request, `/api/v1/divisions/${divisionId}/stages`, "POST", americano());
    expect(stage.status, JSON.stringify(stage.error)).toBe(201);
    const stageId = stage.data!.id;
    const gen = await apiJson(request, `/api/v1/stages/${stageId}/generate`, "POST");
    expect(gen.status, JSON.stringify(gen.error)).toBeLessThan(300);
    const started = await apiJson(request, `/api/v1/divisions/${divisionId}/start`, "POST");
    expect(started.status, JSON.stringify(started.error)).toBeLessThan(300);

    const withdrawn = await apiJson(request, `/api/v1/entrants/${entrants.data![0]!.id}/withdraw`, "POST");
    expect(withdrawn.status, JSON.stringify(withdrawn.error)).toBeLessThan(300);
    type Fx = { id: string; round_no: number; status: string };
    const fixtures = async () => (await apiJson<Fx[]>(request, `/api/v1/divisions/${divisionId}/fixtures`)).data!;
    // App PR B Task 8 (RB7-O8; americano-withdrawal-format-locks.test.ts `withdrawBeforeRoundOne`): nothing was played, so the withdrawal
    // REDRAWS the rounds without her - nothing is expunged, and she is seated nowhere. (App PR A's cascade expunged her matches instead.)
    expect((await fixtures()).filter((f) => f.status === "abandoned").length, "premise: the withdrawal redrew instead of expunging").toBe(0);
    type Seats = { rounds: { matches: { team1: { players: { person_id: string }[] }; team2: { players: { person_id: string }[] } }[] }[] };
    const seats = (await apiJson<Seats>(request, `/api/v1/stages/${stageId}/americano`)).data!;
    const seated = seats.rounds.flatMap((r) => r.matches.flatMap((m) => [...m.team1.players, ...m.team2.players].map((p) => p.person_id)));
    expect(seated.length, "premise: the redraw seats the others").toBeGreaterThan(0);
    expect(seated, "premise: she is redrawn out").not.toContain(players[0]!.members[0]!.person_id);

    const rules = () => apiJson(request, `/api/v1/stages/${stageId}/rules`, "PUT", { rules: {} });
    const format = () => apiJson(request, `/api/v1/divisions/${divisionId}/stages`, "PUT", [americano()]);
    const settings = () => apiJson(request, `/api/v1/stages/${stageId}`, "PATCH", { byeCredit: "none" });
    const codes = async () => {
      const [r, f, s] = [await rules(), await format(), await settings()];
      return { rules: [r.status, r.error?.code ?? null], format: [f.status, f.error?.code ?? null], settings: [s.status, s.error?.code ?? null] };
    };
    expect(await codes(), "open after a withdrawal before round 1").toEqual({
      rules: [200, null],
      format: [409, "FORMAT_CHANGE_CONFIRM"],
      settings: [200, null],
    });
    // Fix round 1 (I1): the confirm the dialog builds from the preview says "nothing has been played" (voided_scores 0), never that
    // the withdrawal's expunges are voided scores to delete.
    const preview = await apiJson<{ fixtures: number; voided_scores: number }>(request, `/api/v1/divisions/${divisionId}/stages?dry_run=1`, "PUT", [americano()]);
    expect(preview.status, JSON.stringify(preview.error)).toBe(200);
    expect([preview.data!.fixtures > 0, preview.data!.voided_scores]).toEqual([true, 0]);

    // Round 1 starts: the scorer's first event on a round-1 match the withdrawal left standing.
    const first = (await fixtures()).find((f) => f.round_no === 1 && f.status === "scheduled")!;
    const start = await apiJson(request, `/api/v1/fixtures/${first.id}/events`, "POST", { expected_seq: 0, type: "core.start", payload: {} });
    expect(start.status, JSON.stringify(start.error)).toBe(201);
    expect(await codes(), "locked once round 1 starts").toEqual({
      rules: [409, "STAGE_FORMAT_LOCKED"],
      format: [409, "FORMAT_LOCKED"],
      settings: [409, "AMERICANO_SETTINGS_LOCKED"],
    });
  });
});

// T7 (RB7-O13, O1): the organiser records a no-show over the real route (`POST /fixtures/{id}/no-show`, the fixture's write door). One
// person of the home pair is absent: the answer names them, the match reads `forfeited` on the fixture's own route, and the walkover is
// the home pair's on the ledger. The seat list is read off the entrant route (the stored members), never typed. Refusals by name: a
// person seated in ANOTHER match is 422 NO_SHOW_PERSON_NOT_SEATED, an empty list is 400, and the match keeps its state.
test.describe("W7a T7 no-show", () => {
  test("a no-show forfeits the match as the absent player's pair's walkover; a player from another match is refused by name", async ({ request }) => {
    const compId = await competition(request, "W7 T7 no-show");
    const div = await apiJson<{ id: string }>(request, `/api/v1/competitions/${compId}/divisions`, "POST", {
      name: "Padel",
      sport_key: "generic",
      variant_key: "score",
      config: { points: { w: 3, d: 1, l: 0 }, progressScore: false },
    });
    expect(div.status, JSON.stringify(div.error)).toBe(201);
    const divisionId = div.data!.id;
    const players = [];
    for (let i = 0; i < 8; i++) {
      const p = await apiJson<{ id: string }>(request, "/api/v1/persons", "POST", { full_name: `T7 ${i + 1} ${TAG}`, consent: {} });
      expect(p.status, JSON.stringify(p.error)).toBe(201);
      players.push({ kind: "individual", display_name: `Player ${i + 1}`, seed: i + 1, members: [{ person_id: p.data!.id, is_captain: false, roles: [] }] });
    }
    const entrants = await apiJson(request, `/api/v1/divisions/${divisionId}/entrants`, "POST", players);
    expect(entrants.status, JSON.stringify(entrants.error)).toBe(201);
    const stage = await apiJson<{ id: string }>(request, `/api/v1/divisions/${divisionId}/stages`, "POST", americano());
    expect(stage.status, JSON.stringify(stage.error)).toBe(201);
    const gen = await apiJson(request, `/api/v1/stages/${stage.data!.id}/generate`, "POST");
    expect(gen.status, JSON.stringify(gen.error)).toBeLessThan(300);
    const started = await apiJson(request, `/api/v1/divisions/${divisionId}/start`, "POST");
    expect(started.status, JSON.stringify(started.error)).toBeLessThan(300);

    type Fx = { id: string; round_no: number; status: string; home_entrant_id: string; away_entrant_id: string };
    const round1 = (await apiJson<Fx[]>(request, `/api/v1/divisions/${divisionId}/fixtures`)).data!.filter((f) => f.round_no === 1);
    expect(round1.length, "premise: round 1 holds two courts").toBe(2);
    const [match, other] = round1 as [Fx, Fx];
    const membersOf = async (entrantId: string) =>
      (await apiJson<{ members: { person_id: string }[] }>(request, `/api/v1/entrants/${entrantId}`)).data!.members.map((m) => m.person_id);
    const home = await membersOf(match.home_entrant_id);
    const elsewhere = (await membersOf(other.home_entrant_id))[0]!;
    expect(home.length, "premise: a pair of two").toBe(2);

    const notSeated = await apiJson(request, `/api/v1/fixtures/${match.id}/no-show`, "POST", { absent: [elsewhere] });
    expect([notSeated.status, notSeated.error?.code]).toEqual([422, "NO_SHOW_PERSON_NOT_SEATED"]);
    const empty = await apiJson(request, `/api/v1/fixtures/${match.id}/no-show`, "POST", { absent: [] });
    expect(empty.status).toBe(400);
    expect((await apiJson<{ status: string }>(request, `/api/v1/fixtures/${match.id}`)).data!.status, "nothing written by a refusal").toBe("scheduled");

    const noShow = await apiJson<{ fixture_id: string; status: string; absent: string[] }>(request, `/api/v1/fixtures/${match.id}/no-show`, "POST", { absent: [home[0]] });
    expect(noShow.status, JSON.stringify(noShow.error)).toBe(200);
    expect(noShow.data).toEqual({ fixture_id: match.id, status: "forfeited", absent: [home[0]] });
    expect((await apiJson<{ status: string }>(request, `/api/v1/fixtures/${match.id}`)).data!.status).toBe("forfeited");
    const events = await apiJson<{ type: string; payload: unknown }[]>(request, `/api/v1/fixtures/${match.id}/events`);
    expect(events.data!.filter((e) => e.type === "core.forfeit").map((e) => e.payload)).toEqual([{ by: match.home_entrant_id, reason: "walkover" }]);
  });
});

// T10 (RB7-M5, M6, M7): the mexicano "Draw next round" door over its real route (`POST /stages/{id}/next-round`, the stage's write door).
// Round 1 of an eight-player, two-court mexicano is decided on the scorer's own events route; the door then draws round 2 (200, `created: 2`
// - two courts, the rulebook's 8 ÷ 4), and a second press for the same round is refused by name (409 MEXICANO_ROUND_OPEN naming the round
// and both of round 2's courts, still unplayed) with nothing written. Before round 1 is decided the door is refused the same way.
test.describe("W7a T10 next round", () => {
  test("decide round 1, Draw next round draws round 2 (created 2); a second press is 409 MEXICANO_ROUND_OPEN and writes nothing", async ({ request }) => {
    const compId = await competition(request, "W7 T10 next round");
    const div = await apiJson<{ id: string }>(request, `/api/v1/competitions/${compId}/divisions`, "POST", {
      name: "Padel",
      sport_key: "generic",
      variant_key: "score",
      config: { points: { w: 3, d: 1, l: 0 }, progressScore: false },
    });
    expect(div.status, JSON.stringify(div.error)).toBe(201);
    const divisionId = div.data!.id;
    const players = [];
    for (let i = 0; i < 8; i++) {
      const p = await apiJson<{ id: string }>(request, "/api/v1/persons", "POST", { full_name: `T10 ${i + 1} ${TAG}`, consent: {} });
      expect(p.status, JSON.stringify(p.error)).toBe(201);
      players.push({ kind: "individual", display_name: `Player ${i + 1}`, seed: i + 1, members: [{ person_id: p.data!.id, is_captain: false, roles: [] }] });
    }
    expect((await apiJson(request, `/api/v1/divisions/${divisionId}/entrants`, "POST", players)).status).toBe(201);
    const stage = await apiJson<{ id: string }>(request, `/api/v1/divisions/${divisionId}/stages`, "POST", americano("mexicano"));
    expect(stage.status, JSON.stringify(stage.error)).toBe(201);
    const stageId = stage.data!.id;
    const gen = await apiJson(request, `/api/v1/stages/${stageId}/generate`, "POST");
    expect(gen.status, JSON.stringify(gen.error)).toBeLessThan(300);
    expect((await apiJson(request, `/api/v1/divisions/${divisionId}/start`, "POST")).status).toBeLessThan(300);

    type Fx = { id: string; round_no: number; seq_in_round: number };
    const fixtures = async () => (await apiJson<Fx[]>(request, `/api/v1/divisions/${divisionId}/fixtures`)).data!;
    const round1 = (await fixtures()).filter((f) => f.round_no === 1);
    expect(round1.length, "premise: round 1 holds two courts").toBe(2);
    type Refusal = { code?: string; round?: number; courts?: number[] };

    // M6: the door is shut while round 1 is open.
    const early = await apiJson(request, `/api/v1/stages/${stageId}/next-round`, "POST");
    expect([early.status, (early.error as Refusal | undefined)?.code, (early.error as Refusal | undefined)?.courts]).toEqual([409, "MEXICANO_ROUND_OPEN", [1, 2]]);

    for (const f of round1) {
      const start = await apiJson(request, `/api/v1/fixtures/${f.id}/events`, "POST", { expected_seq: 0, type: "core.start", payload: {} });
      expect(start.status, JSON.stringify(start.error)).toBe(201);
      const result = await apiJson(request, `/api/v1/fixtures/${f.id}/events`, "POST", { expected_seq: 1, type: "generic.result", payload: { p1Score: 21, p2Score: 15 } });
      expect(result.status, JSON.stringify(result.error)).toBe(201);
    }

    // M5: every court of round 1 is terminal - the door draws round 2.
    const next = await apiJson<{ created: number }>(request, `/api/v1/stages/${stageId}/next-round`, "POST");
    expect(next.status, JSON.stringify(next.error)).toBe(200);
    expect(next.data!.created).toBe(2);
    const afterDraw = await fixtures();
    expect(afterDraw.filter((f) => f.round_no === 2).map((f) => f.seq_in_round).sort()).toEqual([1, 2]);

    // M7: a second press for the same round is refused by name, and nothing is written.
    const again = await apiJson(request, `/api/v1/stages/${stageId}/next-round`, "POST");
    const refusal = again.error as Refusal | undefined;
    expect([again.status, refusal?.code, refusal?.round, refusal?.courts]).toEqual([409, "MEXICANO_ROUND_OPEN", 2, [1, 2]]);
    expect((await fixtures()).length, "nothing written").toBe(afterDraw.length);
  });
});

// T11 (RB7-M5, M6, L4a, L7, B4, B8, O1; OWNER 330): the screens, in the organiser's own browser session. A generic (score) mexicano of eight, two courts:
// the rail's Draw next round is DISABLED naming the courts that play; round 1 is scored in the panel (the boxes post generic.result - Task 4's D1);
// the door enables and one tap draws round 2; the table shows Diff, Won, Games and Byes beside the tie line, with shared places read "1=" and
// "5="; the settings card turns read-only once round 1 started; a no-show on a round-2 court credits the three who turned up (the credit mark).
test.describe("W7a T11 screens", () => {
  test("the door, the table, the settings and the no-show on the real page", async ({ page, request }) => {
    test.setTimeout(180_000);
    const session = await startedSession(request, { mode: "mexicano", name: "W7 T11", tag: "desk" });
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto(await divisionPath(request, session.divisionId, "?tab=fixtures"));
    await dismissCookieBanner(page);
    // P1 G3 #341: a mexicano card says it ranks by personal points and offers no points rule or tie-break order.
    await expect(page.getByTestId("stage-format-summary")).toContainText(say("stageCard.summary.personalPoints"));
    await expect(page.getByTestId("stage-tool-points")).toHaveCount(0);
    await expect(page.getByTestId("stage-tool-tiebreaks")).toHaveCount(0);
    const draw = page.getByTestId("stage-draw-next");
    await expect(draw, "Draw next round leads the rail").toBeVisible({ timeout: 20_000 });
    await expect(draw).toHaveText(say("americano.drawNext"));
    // M6: while round 1 plays, disabled, the reason naming both courts (never "court null").
    await expect(draw).toHaveAttribute("aria-disabled", "true");
    await expect(page.getByTestId("stage-draw-next-hint")).toHaveText(say("americano.err.MEXICANO_ROUND_OPEN.many", { round: 1, courts: "1, 2" }));
    await draw.scrollIntoViewIfNeeded();
    await draw.focus(); // the reason is a tip on focus/hover: the picture shows the rail AND the sentence
    await expect(page.getByTestId("stage-draw-next-hint")).toBeVisible();
    await shot(page, "t11-desk-door-disabled");
    // Finish sits in the stage menu, not on the rail.
    await expect(page.getByTestId("stage-complete")).not.toBeVisible();
    await page.getByTestId("stage-more").click();
    await expect(page.getByTestId("stage-complete")).toBeVisible();
    await expect(page.getByTestId("stage-complete")).toHaveAttribute("aria-disabled", "true");
    await page.keyboard.press("Escape");

    // L7 + L4: the table before any score: eight rows on one shared place, the tie line under it.
    const standings = page.getByTestId("americano-standings");
    await expect(standings.locator('[data-testid^="americano-row-"]')).toHaveCount(8);
    await expect(page.getByTestId("americano-tie-line")).toHaveText(say("americano.tieLine"));
    // B4: the settings open at the defaults, editable.
    const settings = page.getByTestId("americano-settings");
    await expect(settings.locator('input[value="average"]')).toBeChecked();
    await expect(settings.locator('input[value="game_out"]')).toBeChecked();
    await expect(settings.locator('input[value="none"]')).toBeEnabled();
    // App PR B Task 9/10 (RB7-T1): timed rounds are offered, and the settings lock at the first event, not at Start - so before any score
    // the timed choice is open (app PR A held it disabled while TIMED_ROUNDS_OPEN was false).
    await expect(settings.locator('input[value="timed"]')).toBeEnabled();

    // Score round 1 in the panel.
    const panel = page.getByLabel(say("americano.rotationAria"), { exact: true });
    const round1 = panel.locator("section", { has: page.getByRole("heading", { name: say("schedule.round", { n: 1 }), exact: true }) });
    for (let i = 0; i < 2; i++) {
      const li = round1.locator("li").nth(i);
      await scoreGenericCourt(page, request, li, 21, 15);
      await expect(li.getByText(say("americano.scored"))).toBeVisible({ timeout: 20_000 });
    }
    // M5: every court terminal - the door is open, one tap draws round 2.
    await expect(draw).not.toHaveAttribute("aria-disabled", "true", { timeout: 20_000 });
    await shot(page, "t11-desk-door-enabled");
    // Round 1's results: four winners level on points and difference share a place, four losers likewise - "1=" and "5=".
    const places = (await standings.locator('[data-testid^="americano-place-"]').allTextContents()).sort();
    expect(places, "four share first, four share fifth").toEqual(["1=", "1=", "1=", "1=", "5=", "5=", "5=", "5="]);
    // The second line: Diff, Won, Games, Byes - and no byes in a round nobody sat.
    const first = standings.locator('[data-testid^="americano-row-"]').first();
    for (const k of ["americano.diff", "americano.won", "americano.games", "americano.byes"]) await expect(first).toContainText(say(k));
    // B4: read-only once round 1 started, with the reason.
    await expect(settings).toHaveAttribute("data-locked", "");
    await expect(settings.locator('input[value="none"]')).toBeDisabled();
    await expect(page.getByTestId("americano-settings-locked")).toHaveText(say("americano.settings.locked"));
    await expect(page.getByTestId("americano-settings-save")).toHaveCount(0);
    await shot(page, "t11-desk-table-settings-locked");

    await draw.click();
    await expect(panel.getByRole("heading", { name: say("schedule.round", { n: 2 }), exact: true })).toBeVisible({ timeout: 20_000 });
    expect((await fixturesOf(request, session.divisionId)).filter((f) => f.round_no === 2).length, "round 2 is drawn").toBe(2);
    // The rail reads the new round: both round-2 courts are open again, so the door shuts and names them.
    await expect(draw).toHaveAttribute("aria-disabled", "true", { timeout: 20_000 });
    await expect(page.getByTestId("stage-draw-next-hint")).toHaveText(say("americano.err.MEXICANO_ROUND_OPEN.many", { round: 2, courts: "1, 2" }));

    // O1: a no-show on a round-2 court. Tick one player: the match is a walkover, the three who turned up are credited (the credit mark, B8).
    const round2 = panel.locator("section", { has: page.getByRole("heading", { name: say("schedule.round", { n: 2 }), exact: true }) });
    const court = round2.locator("li").first();
    await court.getByRole("button", { name: say("americano.noShow.button") }).click();
    const boxes = court.locator('input[type="checkbox"]');
    await expect(boxes, "the court's four players").toHaveCount(4);
    await boxes.first().check();
    await court.getByRole("button", { name: say("americano.noShow.record") }).click();
    await expect(court.getByText(say("americano.walkover"))).toBeVisible({ timeout: 20_000 });
    const credited = standings.locator('[data-testid^="americano-credit-"]');
    await expect(credited, "the three who turned up carry a credit mark").toHaveCount(3, { timeout: 20_000 });
    await expect(credited.first()).toHaveText(/^incl\. \d+\.\d avg$/);
    // L4a: a credited total shows one decimal; a total with no credit shows none.
    const decimals = await standings.locator('[data-testid^="americano-total-"]').allTextContents();
    await shot(page, "t11-desk-table-credit");
    expect(decimals.filter((t) => t.includes(".")).length, "exactly the credited three show a decimal").toBe(3);
  });
});

// T11 pick 5 (OWNER 330): the builder's guidance. The pair formats stay on the Format step as DISABLED cards, each with the reason (what the division
// takes instead) and a help link - for a Win/Loss generic division (no points to rank by) and for a team-only sport (no individual to seat).
test.describe("W7a T11 builder guidance (pick 5)", () => {
  for (const sport of [
    { key: "generic", code: "PAIR_FORMAT_NEEDS_SCORE", kind: undefined as "pair" | undefined, variant: "win_loss" },
    { key: "badminton", code: "PAIR_FORMAT_NEEDS_INDIVIDUALS", kind: "pair" as "pair" | undefined, variant: undefined as string | undefined },
  ]) {
    test(`${sport.key}: Americano and Mexicano are shown disabled with the reason and a help link, at 1280 and 390`, async ({ page, request }) => {
      const comp = await apiJson<{ id: string; slug: string }>(request, "/api/v1/competitions", "POST", { ends_on: "2030-12-31", name: `W7 T11 guidance ${sport.key} ${TAG}`, visibility: "private" });
      expect(comp.status, JSON.stringify(comp.error)).toBe(201);
      try {
        const org = await activeOrg(page);
        await page.setViewportSize({ width: 1280, height: 900 });
        await page.goto(`/o/${org.slug}/c/${comp.data!.slug}/d/new`);
        await dismissCookieBanner(page);
        const name = page.getByTestId("division-builder-name");
        await expect(name).toBeVisible({ timeout: 20_000 });
        await name.fill(`T11 guidance ${sport.key} ${TAG}`);
        await pickBuilderSport(page, sport.key);
        if (sport.kind !== undefined) {
          const kinds = page.getByTestId("division-builder-entrant-kind");
          await expect(async () => {
            await kinds.locator(`label[data-entrant-kind="${sport.kind}"]`).click();
            await expect(kinds.locator(`input[value="${sport.kind}"]`)).toBeChecked({ timeout: 1_000 });
          }).toPass({ timeout: 10_000 });
        }
        if (sport.variant !== undefined) {
          // The division records only a winner: its variant is the Win/Loss one (set on Division rules, where the strip's variant select lives).
          await page.getByTestId("division-builder-step-rules").click();
          await page.getByTestId("division-settings-variant").selectOption(sport.variant);
        }
        await page.getByTestId("division-builder-step-format").click();
        await expect(page.getByTestId("division-builder")).toHaveAttribute("data-step", "format");
        for (const width of [1280, 390]) {
          await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
          for (const key of ["americano", "mexicano"]) {
            const card = page.locator(`label[data-template="${key}"]`);
            await expect(card, `${key} stays on the picker`).toBeVisible();
            await expect(card, `${key} says why`).toHaveAttribute("data-pair-refused", sport.code);
            await expect(card.locator("input"), `${key} cannot be picked`).toBeDisabled();
            await expect(page.getByTestId(`division-builder-pair-reason-${key}`)).not.toHaveText("");
            await expect(page.getByTestId(`division-builder-pair-help-${key}`)).toHaveAttribute("href", "/help/formats/americano");
          }
          await expectNoHorizontalScroll(page);
          await page.locator('label[data-template="americano"]').scrollIntoViewIfNeeded();
          await shot(page, `t11-builder-${sport.key}`);
        }
      } finally {
        await apiJson(request, `/api/v1/competitions/${comp.data!.id}`, "PATCH", { status: "archived", visibility: "private" });
      }
    });
  }
});
