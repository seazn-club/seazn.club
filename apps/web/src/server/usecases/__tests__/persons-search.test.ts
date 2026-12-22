// The squad editor's person search. It replaced reading the organisation's oldest 2,000 people into the browser: a player added after
// those could not be found, and was added a second time. Sport: not applicable, a person belongs to no sport.
//
// Expected values come from what the test seeded, never from the usecase.
import { describe, expect, it } from "vitest";
import { sql } from "@/lib/db";
import type { AuthCtx } from "@/server/api-v1/auth";
import { mergePersons } from "../person-merge";
import { createPerson, searchPersons } from "../persons";
import { seedOrg } from "./_seed";

const HAS_DB = !!process.env.DATABASE_URL;
const add = async (auth: AuthCtx, full_name: string, external_ref?: string) =>
  (await createPerson(auth, { full_name, consent: {}, ...(external_ref ? { external_ref } : {}) })).id;
const names = async (auth: AuthCtx, q: string) => (await searchPersons(auth, q)).map((p) => p.full_name);

describe.skipIf(!HAS_DB)("searchPersons", () => {
  it("finds the 2,001st person added, and says no more than who they are", async () => {
    const { auth } = await seedOrg();
    await sql`insert into persons (org_id, full_name, created_at)
              select ${auth.orgId}, 'Player ' || lpad(n::text, 4, '0'), now() - interval '1 day' + n * interval '1 second' from generate_series(1, 2000) n`;
    const last = await add(auth, "Zelda Quinn", "MEM-77");
    const found = await searchPersons(auth, "zelda");
    expect(found).toEqual([{ id: last, full_name: "Zelda Quinn", external_ref: "MEM-77" }]);
    // At most 20 of the 2,000, in name order.
    expect(await names(auth, "player")).toEqual(Array.from({ length: 20 }, (_, i) => `Player ${String(i + 1).padStart(4, "0")}`));
  });

  it("reads a name without its capitals and accents, and %, _ and \\ as themselves", async () => {
    const { auth } = await seedOrg();
    for (const name of ["José Álvarez", "100% Effort", "snake_case", "back\\slash"]) await add(auth, name);
    await add(auth, "Ann Lee", "MEM_1");
    const table: [q: string, found: string[]][] = [
      ["jose alv", ["José Álvarez"]], ["JOSÉ", ["José Álvarez"]], ["  josé  ", ["José Álvarez"]],
      ["%", ["100% Effort"]], ["snake_c", ["snake_case"]], ["_", ["Ann Lee", "snake_case"]], ["\\", ["back\\slash"]],
      ["mem_1", ["Ann Lee"]], ["memx1", []], ["nobody", []],
      // Nothing asked for is nobody, not everybody.
      ["", []], ["   ", []], ["\u0000", []],
    ];
    let checked = 0;
    for (const [q, found] of table) {
      expect(await names(auth, q), JSON.stringify(q)).toEqual(found);
      checked++;
    }
    expect(checked).toBe(13);
  });

  it("puts the name that was typed first, however many contain it", async () => {
    const { auth } = await seedOrg();
    await sql`insert into persons (org_id, full_name) select ${auth.orgId}, 'Aaron Lee' || lpad(n::text, 2, '0') from generate_series(1, 30) n`;
    await add(auth, "Leeann Moss");
    await add(auth, "Lee");
    expect((await names(auth, "lee")).slice(0, 3)).toEqual(["Lee", "Leeann Moss", "Aaron Lee01"]);
  });

  it("leaves out the merged record, and everyone of another organisation", async () => {
    const [mine, theirs] = [await seedOrg(), await seedOrg()];
    const [keep, gone] = [await add(mine.auth, "Sam Reed"), await add(mine.auth, "Sam Reed")];
    await mergePersons(mine.auth, keep, gone, { confirmedBy: mine.auth.userId! });
    await add(theirs.auth, "Sam Reed");
    expect((await searchPersons(mine.auth, "sam reed")).map((p) => p.id)).toEqual([keep]);
  });
});
