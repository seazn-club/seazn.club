// P2 #18: a team CSV's seed column is kept. The import plans the file (`planCsvImport`) and posts the plan as ONE
// `CreateEntrants` body (entrants-panel.tsx's CsvImport); before this the planner pushed every TEAM without its seed, so each
// team arrived with a blank one while individuals kept theirs. Proven through the real planner, the route's own body schema
// and the use case that writes the row - never a hand-built entrant body.
//
// The file is the shape the panel's sample (public/entrants-sample.csv) gives: the team's seed on its first member's line,
// blank on the others.
import { afterAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { sql } from "@/lib/db";
import { invalidateOrgEntitlements } from "@/lib/entitlements";
import { planCsvImport, type CsvRow } from "@/lib/entrants-csv-plan";
import { setOrgPlan } from "@/lib/__tests__/_billing-group";
import type { AuthCtx } from "@/server/api-v1/auth";
import { CreateEntrants } from "@/server/api-v1/schemas";
import { createCompetition } from "../competitions";
import { createDivision } from "../divisions";
import { createEntrants } from "../entrants";

const HAS_DB = !!process.env.DATABASE_URL;

// The sample file's rows (public/entrants-sample.csv), as the panel's parser reads them.
const ROWS: CsvRow[] = [
  { name: "A. Sharma", dob: "2011-04-02", gender: "m", seed: 2, team: "Riverside U16", squad_number: 7 },
  { name: "B. Khan", dob: "2010-11-19", gender: "m", team: "Riverside U16", squad_number: 10 },
  { name: "C. Patel", dob: "2011-01-25", gender: "f", seed: 1, team: "Lakeside U16", squad_number: 9 },
  { name: "D. Nguyen", dob: "2010-08-14", gender: "f", team: "Lakeside U16", squad_number: 4 },
  { name: "E. Lopez", team: "Hillside U16" }, // a team the file gives no seed
];

describe("planCsvImport: a team file keeps its seeds", () => {
  it("each team carries the seed its lines give, and a team with none carries null", () => {
    const plan = planCsvImport(ROWS, [], []);
    expect(plan.kind).toBe("team");
    expect(plan.entrants.map((e) => [e.display_name, e.seed])).toEqual([
      ["Riverside U16", 2],
      ["Lakeside U16", 1],
      ["Hillside U16", null],
    ]);
  });
});

afterAll(async () => {
  if (!HAS_DB) return;
  const globalForDb = globalThis as { _sql?: { end(): Promise<void> } };
  const client = globalForDb._sql;
  globalForDb._sql = undefined;
  await client?.end();
});

describe.skipIf(!HAS_DB)("a team CSV import writes each team's seed (the route's body, the use case)", () => {
  it("the planned body passes the route's schema and the stored teams hold the file's seeds", async () => {
    const suffix = randomUUID().slice(0, 8);
    const [{ id: orgId }] = await sql<{ id: string }[]>`
      insert into organizations (name, slug) values (${"Csv " + suffix}, ${"csv-" + suffix}) returning id`;
    await setOrgPlan(orgId);
    await invalidateOrgEntitlements(orgId);
    const auth: AuthCtx = { orgId, via: "session", userId: null, role: "owner", keyId: null };
    const comp = await createCompetition(auth, { ends_on: "2030-12-31", name: "Csv Cup " + suffix, visibility: "private", branding: {} });
    // Football takes teams only (its entrant model), the kind a team file makes.
    const division = await createDivision(auth, comp.id, { name: "U16", slug: "u16", sport_key: "football", variant_key: "11-a-side", config: {} });

    const plan = planCsvImport(ROWS, [], []);
    // What the panel posts (entrants-panel.tsx CsvImport): the plan's entrants, each with `allow_duplicate`.
    const body = CreateEntrants.parse(plan.entrants.map((e) => ({ ...e, allow_duplicate: true })));
    await createEntrants(auth, division.id, Array.isArray(body) ? body : [body], { refuseDuplicateName: true });

    const stored = await sql<{ display_name: string; seed: number | null }[]>`
      select display_name, seed from entrants where division_id = ${division.id} order by display_name`;
    expect(stored).toEqual([
      { display_name: "Hillside U16", seed: null },
      { display_name: "Lakeside U16", seed: 1 },
      { display_name: "Riverside U16", seed: 2 },
    ]);
  });
});
