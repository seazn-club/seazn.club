// W6 app PR B Task 0 Step 6c (fix round 1, M2): Undo, Redo and a save-point Restore refuse by name, writing nothing, when putting a
// double elimination's lines back would restore one with no lane (`DE_SNAPSHOT_HAS_NO_LANE`, 422, `history/restore.ts`). The three
// routes must DOCUMENT it: an API-key client generated from the spec otherwise has a 422 on these routes and no name for it. The code and
// its status are read from the table the usecase throws through (`lib/double-elim-refusals.ts`), never retyped.
import { describe, expect, it } from "vitest";
import { DOUBLE_ELIM_REFUSALS, type DoubleElimRefusalCode } from "@/lib/double-elim-refusals";
import { buildOpenApiDocument, ROUTES } from "../openapi";

type Op = { summary?: string; responses: Record<string, { description: string }> };

const CODE: DoubleElimRefusalCode = "DE_SNAPSHOT_HAS_NO_LANE";
const PATHS = ["/divisions/{id}/undo", "/divisions/{id}/redo", "/divisions/{id}/restore"];

describe("OpenAPI - the history steps document the double-elimination snapshot refusal", () => {
  it("each of the three routes declares the refusal's status and names its code in the summary", () => {
    const status = DOUBLE_ELIM_REFUSALS[CODE].status;
    let checked = 0;
    for (const path of PATHS) {
      const route = ROUTES.find((r) => r.path === path && r.method === "post");
      expect(route, `rig: ${path} is registered`).toBeDefined();
      expect(route!.errors, `${path}: declares ${status}`).toContain(status);
      expect(route!.summary, `${path}: names ${CODE}`).toContain(CODE);
      checked++;
    }
    expect(checked, "anti-vacuity: routes checked").toBe(PATHS.length);
  });

  it("the built document carries the response and the code (every document the routes are in)", () => {
    const status = String(DOUBLE_ELIM_REFUSALS[CODE].status);
    const docs = [buildOpenApiDocument(), buildOpenApiDocument({ published: true })];
    let checked = 0;
    for (const doc of docs) {
      for (const path of PATHS) {
        const op = (doc.paths as Record<string, Record<string, Op>>)[`/api/v1${path}`]?.post;
        if (op === undefined) continue; // a route the published document leaves out
        expect(Object.keys(op.responses), `${path}: response ${status}`).toContain(status);
        expect(op.summary, `${path}: names ${CODE}`).toContain(CODE);
        checked++;
      }
    }
    expect(checked, "anti-vacuity: (document, route) pairs checked").toBeGreaterThan(0);
  });
});

// W6 app PR B Task 7 (X-DE-12): the events route DOCUMENTS the two refusals of an owed grand-final reset, by the names and the status the table throws.
describe("OpenAPI - the events route documents the owed-reset refusals", () => {
  const CODES: readonly DoubleElimRefusalCode[] = ["RESET_OWED_NEEDS_A_RESULT", "GRAND_FINAL_WINNER_LOCKED", "GRAND_FINAL_WINNER_LOCKED_JOINT"];

  it("the route declares each code's status and names it in the summary, in both documents", () => {
    const route = ROUTES.find((r) => r.path === "/fixtures/{id}/events" && r.method === "post");
    expect(route, "rig: the events route is registered").toBeDefined();
    let checked = 0;
    for (const code of CODES) {
      expect(route!.errors, `${code}: its status is declared`).toContain(DOUBLE_ELIM_REFUSALS[code].status);
      expect(route!.summary, `${code}: named in the summary`).toContain(code);
      for (const doc of [buildOpenApiDocument(), buildOpenApiDocument({ published: true })]) {
        const op = (doc.paths as Record<string, Record<string, Op>>)["/api/v1/fixtures/{id}/events"]?.post;
        if (op === undefined) continue; // a route the published document leaves out
        expect(op.summary, `${code}: named in the built document`).toContain(code);
        expect(Object.keys(op.responses), `${code}: the response is declared`).toContain(String(DOUBLE_ELIM_REFUSALS[code].status));
        checked++;
      }
    }
    expect(checked, "anti-vacuity: (code, document) pairs checked").toBeGreaterThan(0);
  });
});
