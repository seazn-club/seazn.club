// Spec ⇄ implementation drift gate (PROMPT-11 acceptance: "OpenAPI spec
// validates and matches implemented routes"). Walks src/app/api/v1/**/route.ts
// and asserts an exact 1:1 with the ROUTES registry the spec is built from.
// Combined with CI's openapi:gen diff check, neither the spec file nor the
// route tree can drift from the other.
import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { buildOpenApiDocument, ROUTES } from "../openapi";
import { AmericanoViewReply } from "../schemas";

const API_ROOT = join(__dirname, "..", "..", "..", "app", "api", "v1");
const METHOD_RE = /export async function (GET|POST|PUT|PATCH|DELETE)/g;

function walk(dir: string, segments: string[] = []): { path: string; method: string }[] {
  const found: { path: string; method: string }[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      found.push(...walk(full, [...segments, entry]));
    } else if (entry === "route.ts") {
      const path = "/" + segments.map((s) => s.replace(/^\[(.+)\]$/, "{$1}")).join("/");
      const source = readFileSync(full, "utf8");
      for (const match of source.matchAll(METHOD_RE)) {
        found.push({ path, method: (match[1] as string).toLowerCase() });
      }
    }
  }
  return found;
}

describe("openapi coverage", () => {
  it("ROUTES registry matches the route files on disk exactly", () => {
    const implemented = walk(API_ROOT)
      .filter((r) => r.path !== "/openapi.json") // the spec endpoint itself
      .map((r) => `${r.method} ${r.path}`)
      .sort();
    const declared = ROUTES.map((r) => `${r.method} ${r.path}`).sort();
    expect(implemented).toEqual(declared);
  });

  it("builds a structurally sound 3.1 document", () => {
    const doc = buildOpenApiDocument() as {
      openapi: string;
      paths: Record<string, Record<string, { responses: Record<string, unknown> }>>;
    };
    expect(doc.openapi).toBe("3.1.0");
    expect(Object.keys(doc.paths).length).toBeGreaterThan(20);
    for (const [path, ops] of Object.entries(doc.paths)) {
      expect(path.startsWith("/api/v1/")).toBe(true);
      for (const op of Object.values(ops)) {
        expect(Object.keys(op.responses).length).toBeGreaterThan(0);
      }
    }
    // Serialisable (what the route + gen script emit).
    expect(() => JSON.stringify(doc)).not.toThrow();
  });

  // #386: the joint-restore entry shipped with `request:` and `errors:` but no
  // `response:`, so the spec advertised an untyped `{}` for `data` while the
  // route really returns restored/failed/ok. `openapi:gen` cannot catch that —
  // it regenerates the untyped shape happily — so the gate is here.
  it("types the joint schedule restore's response body", () => {
    const doc = buildOpenApiDocument() as {
      paths: Record<
        string,
        Record<
          string,
          {
            responses: Record<
              string,
              {
                content: {
                  "application/json": {
                    schema: { properties: { data: { properties?: Record<string, unknown> } } };
                  };
                };
              }
            >;
          }
        >
      >;
    };
    const op = doc.paths["/api/v1/competitions/{id}/schedule/restore"]!.post!;
    const data = op.responses["200"]!.content["application/json"].schema.properties.data;
    expect(Object.keys(data.properties ?? {}).sort()).toEqual(["failed", "ok", "restored"]);
  });

  // P4 review (2026-08-13) finding 8: the 409 `live_version` and 422
  // `{divisionIndex, stageIndex, cause}` extras (design doc's error table)
  // are real wire fields (templates.ts's HttpError `extra`) that were
  // undocumented in the spec. Registered per-route (ERROR_SCHEMA_OVERRIDES),
  // never folded into the shared ERROR_ENVELOPE — see
  // BASE_ERROR_PROPERTIES's own comment for why a shared addition is the
  // wrong fix (a prior one roughly doubled every route x error status in
  // the served spec). This test pins both the presence AND the scoping.
  it("documents the from-template route's 409/422 extras, scoped to that route only", () => {
    const doc = buildOpenApiDocument() as {
      paths: Record<
        string,
        Record<
          string,
          {
            responses: Record<
              string,
              {
                content: {
                  "application/json": {
                    schema: { properties: { error: { properties?: Record<string, unknown> } } };
                  };
                };
              }
            >;
          }
        >
      >;
    };
    const fromTemplate = doc.paths["/api/v1/competitions/from-template"]!.post!;
    const err409 = fromTemplate.responses["409"]!.content["application/json"].schema.properties.error;
    expect(Object.keys(err409.properties ?? {}).sort()).toEqual(
      ["code", "current_seq", "live_version", "message"].sort(),
    );
    const err422 = fromTemplate.responses["422"]!.content["application/json"].schema.properties.error;
    expect(Object.keys(err422.properties ?? {}).sort()).toEqual(
      ["cause", "code", "current_seq", "divisionIndex", "message", "stageIndex"].sort(),
    );
    // Scoped, not global: an unrelated route's 409 must NOT pick up
    // `live_version` (the #386-shaped mistake this override pattern exists
    // to prevent — see ERROR_SCHEMA_OVERRIDES's own comment).
    const otherRoute = doc.paths["/api/v1/competitions"]!.post!;
    const otherErr409 = otherRoute.responses["409"]!.content["application/json"].schema.properties.error;
    expect(Object.keys(otherErr409.properties ?? {})).not.toContain("live_version");
  });
});

// T15 F12 (review I10): what W7a app PR B changed is in the spec and on the changelog page. The sweep reads the summaries a client reads.
describe("W7a app PR B is documented", () => {
  const route = (method: string, path: string) => {
    const r = ROUTES.find((x) => x.method === method && x.path === path);
    if (r === undefined) throw new Error(`no ${method} ${path}`);
    return r;
  };

  it("GET /stages/{id}/americano has a typed response: the view's own keys, down to a court's side", () => {
    // differential: today no `response`, so the spec advertised an untyped `data`.
    const response = route("get", "/stages/{id}/americano").response;
    expect(response).toBe(AmericanoViewReply);
    expect(Object.keys(AmericanoViewReply.shape)).toContain("settings_locked");
  });

  it("the summaries say what is true: a shared place needs equal diff and wins, a one-member team is seated, a template writes its slot", () => {
    const view = route("get", "/stages/{id}/americano").summary;
    expect(view).not.toContain("are both 263 and share a place");
    expect(view).toContain("level on diff and matches won too");
    const add = route("post", "/divisions/{id}/entrants").summary;
    expect(add).not.toContain("(a name with no `members`, a pair, a team)");
    expect(add).toContain("a team of several");
    expect(route("post", "/competitions/from-template").summary).toContain("`schedule_settings`");
    const patch = route("patch", "/stages/{id}").summary;
    expect(patch).not.toContain("`rounds` (a whole number from 1)");
    expect(patch).toContain("AMERICANO_ROUNDS_INVALID");
    expect(patch).toContain("AMERICANO_COURTS_DRAWN");
    for (const verb of ["approve", "confirm", "mark-paid", "waive"]) expect(route("post", `/registrations/{id}/${verb}`).summary, verb).toContain("AMERICANO_FIELD_CAP");
    // T15 fix round 2: every door that changes who an entry is names the refusal.
    for (const [verb, path] of [["patch", "/entrants/{id}"], ["post", "/entrants/{id}/roster/sync"], ["post", "/imports/{id}/commit"], ["post", "/registrations/{id}/assign"],
      ["post", "/public/orgs/{orgSlug}/competitions/{slug}/register/join"]] as const) expect(route(verb, path).summary, path).toContain("AMERICANO_ROSTER_LOCKED");
    for (const [verb, path] of [["patch", "/entrants/{id}"], ["delete", "/entrants/{id}"], ["post", "/entrants/{id}/withdraw"]] as const) expect(route(verb, path).summary, `${verb} ${path}`).toContain("AMERICANO_SESSION_PAIR");
    expect(route("post", "/stages/{id}/complete").summary).toContain("americano_court_unreadable");
  });

  it("the developer changelog names every code and key the PR added or changed", () => {
    const page = readFileSync(join(__dirname, "..", "..", "..", "app", "developers", "changelog", "page.tsx"), "utf8");
    const owed = [
      "core.time_called", "TIME_CALLED_NOT_OFFERED", "426", "RESULT_CARRIED_FORWARD", "AMERICANO_ROUND_MINUTES_REQUIRED", "AMERICANO_ROUNDS_INVALID",
      "AMERICANO_ROUNDS_DRAWN", "MEXICANO_NO_ROUND_COUNT", "AMERICANO_COURTS_INVALID", "AMERICANO_COURTS_DRAWN", "AMERICANO_NEEDS_COURT", "AMERICANO_FIELD_CAP",
      "AMERICANO_LATE_ENTRY_NEEDS_PERSON", "AMERICANO_ROSTER_LOCKED", "AMERICANO_SESSION_PAIR", "AMERICANO_REDRAW_NOT_UNDOABLE", "FORMAT_TOO_MANY_ENTRANTS", "PAIR_FORMAT_NO_POINTS_UNIT", "americano_court_unreadable",
      "americano_unseated", "settings_locked", "schedule_settings", "matchMinutes",
    ];
    expect(owed.filter((code) => !page.includes(code)), "missing from the changelog").toEqual([]);
    expect(owed.length).toBe(23);
  });
});
