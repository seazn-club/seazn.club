import { test, expect } from "@playwright/test";
import { effectiveEntrantModel } from "@seazn/engine/sport";
import { builtinModules } from "@seazn/engine/sports";
import { CHESS_SPORT_KEY } from "../src/lib/chess-individual-only-rule";
import { PAIR_FORMAT_NEEDS_INDIVIDUALS, PAIR_FORMAT_NEEDS_SCORE } from "../src/lib/pair-format-rule";
import { TAG, activeOrg, apiJson, pickBuilderSport, showAllFormats } from "./helpers";
import { dismissCookieBanner } from "./scorepad-a11y-kit";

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
// The Community org has ONE active-competition slot, shared with the serial community specs, so the test retires its own leftovers first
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
    const timed = await apiJson(request, `/api/v1/stages/${stageId}`, "PATCH", { matchLength: "timed", roundMinutes: 12 });
    expect([timed.status, timed.error?.code]).toEqual([422, "AMERICANO_TIMED_NOT_YET"]);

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

// T6b (owner ruling 2026-12-04): a withdrawal BEFORE round 1 expunges the leaver's unplayed matches through the scoring ledger, and that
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
    expect((await fixtures()).filter((f) => f.status === "abandoned").length, "premise: the withdrawal expunged the leaver's matches").toBeGreaterThan(0);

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
