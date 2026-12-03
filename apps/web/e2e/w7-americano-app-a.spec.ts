import { test, expect } from "@playwright/test";
import { effectiveEntrantModel } from "@seazn/engine/sport";
import { builtinModules } from "@seazn/engine/sports";
import { CHESS_SPORT_KEY } from "../src/lib/chess-individual-only-rule";
import { PAIR_FORMAT_NEEDS_INDIVIDUALS, PAIR_FORMAT_NEEDS_SCORE } from "../src/lib/pair-format-rule";
import { TAG, apiJson } from "./helpers";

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
