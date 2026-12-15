// The club and team counters the write path ENFORCES with and the billing page METERS with (plan-billing-redesign PR 6, Task 8).
// A meter and a cap are two faces of one fact: `createClub` / `createTeam` count through `countClubs` / `countTeams`, and the page's
// usage bars read the same two, so there is no second `select count(*)` for them to drift from. The at-cap refusals through the real
// create paths stay in club-caps.test.ts; this proves the counters themselves, in a tenant transaction, on a real Postgres.
// Happy path only (owner 12-14). Another sport: N/A, clubs and teams carry no sport.
import { afterAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { sql, withTenant } from "@/lib/db";
import { countClubs, countClubsAndTeams, countTeams } from "../entitlement-freeze";

const HAS_DB = !!process.env.DATABASE_URL;

async function seedOrg(): Promise<string> {
  const suffix = randomUUID().slice(0, 8);
  const [{ id }] = await sql<{ id: string }[]>`
    insert into organizations (name, slug) values (${"Cnt " + suffix}, ${"cnt-" + suffix}) returning id`;
  return id;
}

/** `clubs` clubs, each with one team, plus `loose` standalone teams (a team needs no club). */
async function seedClubsAndTeams(orgId: string, clubs: number, loose: number): Promise<void> {
  await withTenant(orgId, async (tx) => {
    for (let i = 0; i < clubs; i++) {
      const [club] = await tx<{ id: string }[]>`
        insert into clubs (org_id, name) values (${orgId}, ${"Club " + i}) returning id`;
      await tx`insert into teams (org_id, name, club_id) values (${orgId}, ${"Team " + i}, ${club!.id})`;
    }
    for (let i = 0; i < loose; i++) {
      await tx`insert into teams (org_id, name) values (${orgId}, ${"Loose " + i})`;
    }
  });
}

afterAll(async () => {
  if (!HAS_DB) return;
  const g = globalThis as { _sql?: { end(): Promise<void> } };
  const client = g._sql;
  g._sql = undefined;
  await client?.end();
});

describe.skipIf(!HAS_DB)("countClubs / countTeams", () => {
  it("count the tenant's own rows: n clubs and n teams read n, and another org's rows are not in them", async () => {
    const mine = await seedOrg();
    const other = await seedOrg();
    await seedClubsAndTeams(mine, 3, 0); // 3 clubs, 3 teams (one each)
    await seedClubsAndTeams(other, 1, 4); // 1 club, 5 teams: must not leak into `mine`

    const [clubs, teams] = await withTenant(mine, async (tx) => [await countClubs(tx), await countTeams(tx)]);
    expect(clubs).toBe(3);
    expect(teams).toBe(3);
  });

  it("a team with no club still counts, and an org with nothing reads zero", async () => {
    const withLoose = await seedOrg();
    const empty = await seedOrg();
    await seedClubsAndTeams(withLoose, 1, 2); // 1 club, 3 teams: 1 under the club, 2 standalone

    expect(await withTenant(withLoose, (tx) => countTeams(tx))).toBe(3);
    expect(await withTenant(empty, (tx) => countClubs(tx))).toBe(0);
    expect(await withTenant(empty, (tx) => countTeams(tx))).toBe(0);
  });

  it("countClubsAndTeams, the page's read, is the same two numbers in one tenant transaction", async () => {
    const orgId = await seedOrg();
    await seedClubsAndTeams(orgId, 2, 1); // 2 clubs, 3 teams

    expect(await countClubsAndTeams(orgId)).toEqual({ clubs: 2, teams: 3 });
  });
});

// The seam, not just the counters: the three callers must actually READ them. A meter that stopped calling `countClubsAndTeams` would be
// back to answering the question itself, and a green counter suite would not notice (no DB needed: the page is a server component with no
// importable query, so a source read is the witness, as in lib/__tests__/billing-meter-parity.test.ts).
describe("clubs and teams have ONE count", () => {
  const SRC = path.resolve(__dirname, "../../..");
  const CALLERS: [string, string, string][] = [
    ["createClub (enforcement)", "server/usecases/clubs.ts", "countClubs("],
    ["createTeam (enforcement)", "server/usecases/teams.ts", "countTeams("],
    ["the billing page (the meters)", "app/o/[orgSlug]/settings/billing/page.tsx", "countClubsAndTeams("],
  ];
  it.each(CALLERS)("%s reads the shared counter", (_label, file, call) => {
    expect(readFileSync(path.join(SRC, file), "utf8").includes(call), `${file} no longer calls ${call}`).toBe(true);
  });
});
