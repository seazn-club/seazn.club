// "Not the same person": a suggested pair the organiser answered leaves the duplicates queue and its count, and comes back when they
// change their mind. Real Postgres required (row security, a pair stored once whichever way round it is named). Sport: not applicable,
// a person belongs to no sport.
import { describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { sql } from "@/lib/db";
import type { AuthCtx } from "@/server/api-v1/auth";
import { createPerson } from "../persons";
import { listDistinctPairs, markDistinct, restorePair } from "../person-distinct";
import { countDuplicateCandidates, listDuplicateCandidates } from "../person-duplicates";
import { seedOrg } from "./_seed";

const HAS_DB = !!process.env.DATABASE_URL;

const namesake = async (auth: AuthCtx) => (await createPerson(auth, { full_name: "Alex Morgan", consent: {} })).id;
const key = (a: string, b: string) => [a, b].sort().join("+");

/** The queue as the two reads give it: every suggested pair, whichever way round, and the count beside the list. */
async function queue(auth: AuthCtx): Promise<string[]> {
  const pairs = (await listDuplicateCandidates(auth, {})).items.map((c) => key(c.a.id, c.b.id)).sort();
  expect(await countDuplicateCandidates(auth), "the count is of the same pairs").toBe(pairs.length);
  return pairs;
}
const dismissed = async (auth: AuthCtx) => (await listDistinctPairs(auth)).map((p) => key(p.a.id, p.b.id));

describe.skipIf(!HAS_DB)("not the same person", () => {
  it("takes the pair out of the queue whichever way round it is named, once, and restoring brings it back", async () => {
    const { auth } = await seedOrg();
    const [a, b] = [await namesake(auth), await namesake(auth)];
    expect(await queue(auth)).toEqual([key(a, b)]);
    let checked = 0;
    for (const [x, y] of [[a, b], [b, a]] as const) {
      await markDistinct(auth, x, y);
      await markDistinct(auth, y, x);
      expect(await queue(auth)).toEqual([]);
      expect(await dismissed(auth)).toEqual([key(a, b)]);
      await restorePair(auth, y, x);
      await restorePair(auth, y, x);
      expect(await queue(auth)).toEqual([key(a, b)]);
      expect(await dismissed(auth)).toEqual([]);
      checked++;
    }
    expect(checked).toBe(2);
  });

  it("answers for that pair only: a third namesake is still suggested with both", async () => {
    const { auth } = await seedOrg();
    const [a, b, c] = [await namesake(auth), await namesake(auth), await namesake(auth)];
    await markDistinct(auth, a, b);
    expect(await queue(auth)).toEqual([key(a, c), key(b, c)].sort());
  });

  it("names both people and says when, and leaves a pair out while one of the two is merged away", async () => {
    const { auth } = await seedOrg();
    const [a, b, kept] = [await namesake(auth), await namesake(auth), await namesake(auth)];
    await markDistinct(auth, a, b);
    const [pair] = await listDistinctPairs(auth);
    expect([pair!.a.full_name, pair!.b.full_name]).toEqual(["Alex Morgan", "Alex Morgan"]);
    expect(Date.parse(pair!.created_at)).toBeGreaterThan(Date.now() - 10 * 60_000);

    // A merge takes nothing out of the table, so an undo finds the answer still given.
    await sql`update persons set merged_into = ${kept} where id = ${b}`;
    expect(await dismissed(auth)).toEqual([]);
    await sql`update persons set merged_into = null where id = ${b}`;
    expect(await dismissed(auth)).toEqual([key(a, b)]);
  });

  it("refuses a person of another organisation, an unknown one, a merged one and the same one twice", async () => {
    const [mine, theirs] = [await seedOrg(), await seedOrg()];
    const [a, gone, foreign] = [await namesake(mine.auth), await namesake(mine.auth), await namesake(theirs.auth)];
    await sql`update persons set merged_into = ${a} where id = ${gone}`;
    let checked = 0;
    for (const other of [foreign, randomUUID(), gone]) {
      await expect(markDistinct(mine.auth, a, other), other).rejects.toMatchObject({ status: 404 });
      await expect(markDistinct(mine.auth, other, a), other).rejects.toMatchObject({ status: 404 });
      checked++;
    }
    expect(checked).toBe(3);
    await expect(markDistinct(mine.auth, a, a)).rejects.toMatchObject({ status: 422 });
    const [stored] = await sql<{ n: number }[]>`
      select count(*)::int as n from person_distinct_pairs where org_id in (${mine.auth.orgId}, ${theirs.auth.orgId})`;
    expect(stored!.n).toBe(0);
  });

  it("another organisation neither sees nor restores the pair", async () => {
    const [mine, theirs] = [await seedOrg(), await seedOrg()];
    const [a, b] = [await namesake(mine.auth), await namesake(mine.auth)];
    await markDistinct(mine.auth, a, b);
    expect(await dismissed(theirs.auth)).toEqual([]);
    await restorePair(theirs.auth, a, b);
    expect(await dismissed(mine.auth)).toEqual([key(a, b)]);
  });
});
