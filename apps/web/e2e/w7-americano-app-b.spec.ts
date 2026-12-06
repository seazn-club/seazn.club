import { test, expect } from "@playwright/test";
import { builtinModules } from "@seazn/engine/sports";
import { TIME_CALLED_EVENT, TIME_CALLED_NOT_OFFERED } from "../src/lib/time-called-policy";
import { TAG, apiJson } from "./helpers";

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
