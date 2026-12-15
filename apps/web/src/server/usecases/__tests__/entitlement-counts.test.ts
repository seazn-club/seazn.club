// The club, team and member counters the write path ENFORCES with and the billing page METERS with (plan-billing-redesign PR 6, Task 8).
// A meter and a cap are two faces of one fact: `createClub` / `createTeam` / the import commit count through `countClubs` / `countTeams`, an
// accepted invite through `countMembers`, and the page's usage bars read the same three, so there is no second `select count(*)` for them to
// drift from. The at-cap refusals through the real
// create paths stay in club-caps.test.ts; this proves the counters themselves, in a tenant transaction, on a real Postgres.
// Happy path only (owner 12-14). Another sport: N/A, clubs and teams carry no sport.
import { afterAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { sql, withTenant } from "@/lib/db";
import { countClubs, countClubsAndTeams, countMembers, countTeams } from "../entitlement-freeze";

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

describe.skipIf(!HAS_DB)("countMembers", () => {
  it("counts the organisation's own members, owner included, and not another organisation's", async () => {
    const mine = await seedOrg();
    const other = await seedOrg();
    const seat = async (orgId: string, role: string) => {
      const [{ id }] = await sql<{ id: string }[]>`
        insert into users (email, display_name) values (${`m-${randomUUID()}@test.local`}, 'member') returning id`;
      await sql`insert into org_members (org_id, user_id, role) values (${orgId}, ${id}, ${role})`;
    };
    await seat(mine, "owner");
    await seat(mine, "admin");
    await seat(mine, "viewer");
    await seat(other, "owner");

    expect(await withTenant(mine, (tx) => countMembers(tx, mine))).toBe(3);
    expect(await sql.begin((tx) => countMembers(tx, mine)), "also inside a plain transaction, the shape grantInvite holds").toBe(3);
  });
});

// A counter that read "no row" as zero would let enforcement admit: the destructuring it replaced threw. `count(*)` always answers one
// row, so this is an assumption, and an assumption is a guard (TEST-STRATEGY): it refuses by name, and this reaches it with a transaction
// that answers nothing.
describe("the counters refuse an answer with no row", () => {
  const empty = (async () => []) as never;
  it.each([
    ["countClubs", () => countClubs(empty)],
    ["countTeams", () => countTeams(empty)],
    ["countMembers", () => countMembers(empty, "org-1")],
  ])("%s throws instead of reading zero", async (name, call) => {
    await expect(call()).rejects.toThrow(`${name}: count(*) returned no row`);
  });
});

// The seam, not just the counters: the three callers must actually READ them. A meter that stopped calling `countClubsAndTeams` would be
// back to answering the question itself, and a green counter suite would not notice (no DB needed: the page is a server component with no
// importable query, so a source read is the witness, as in lib/__tests__/billing-meter-parity.test.ts).
describe("clubs, teams and members have ONE count", () => {
  const SRC = path.resolve(__dirname, "../../..");
  const CALLERS: [string, string, string][] = [
    ["createClub (enforcement)", "server/usecases/clubs.ts", "countClubs("],
    ["createTeam (enforcement)", "server/usecases/teams.ts", "countTeams("],
    ["the import commit's clubs.max (enforcement)", "server/usecases/imports.ts", "countClubs("],
    ["the import commit's teams.max (enforcement)", "server/usecases/imports.ts", "countTeams("],
    ["an accepted invite's members.max (enforcement)", "lib/invites.ts", "countMembers("],
    ["the billing page's clubs and teams (the meters)", "app/o/[orgSlug]/settings/billing/page.tsx", "countClubsAndTeams("],
    ["the billing page's members (the meter)", "app/o/[orgSlug]/settings/billing/page.tsx", "countMembers("],
  ];
  it.each(CALLERS)("%s reads the shared counter", (_label, file, call) => {
    expect(readFileSync(path.join(SRC, file), "utf8").includes(call), `${file} no longer calls ${call}`).toBe(true);
  });
});
