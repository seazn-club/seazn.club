// "Not the same person": a suggested pair the organiser answered leaves the duplicates queue and its count, and comes back when they
// change their mind. Real Postgres required (row security, a pair stored once whichever way round it is named). Sport: not applicable,
// a person belongs to no sport.
import { describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { sql } from "@/lib/db";
import type { AuthCtx } from "@/server/api-v1/auth";
import { createPerson } from "../persons";
import { listDistinctPairs, markDistinct, restorePair, toldApartAt } from "../person-distinct";
import { countDuplicateCandidates, inWaitingPairs, listDuplicateCandidates, waitingDuplicates } from "../person-duplicates";
import { mergePersons, reverseMerge } from "../person-merge";
import { seedOrg } from "./_seed";

const HAS_DB = !!process.env.DATABASE_URL;

const namesake = async (auth: AuthCtx) => (await createPerson(auth, { full_name: "Alex Morgan", consent: {} })).id;
const key = (a: string, b: string) => [a, b].sort().join("+");

/** The queue as the three reads give it: every suggested pair, whichever way round, the count beside it and the marks on the Players list. */
async function queue(auth: AuthCtx): Promise<string[]> {
  const pairs = (await listDuplicateCandidates(auth, {})).items.map((c) => key(c.a.id, c.b.id)).sort();
  expect(await countDuplicateCandidates(auth), "the count is of the same pairs").toBe(pairs.length);
  const everybody = await sql<{ id: string }[]>`select id from persons where org_id = ${auth.orgId}`;
  const marked = await inWaitingPairs(auth, everybody.map((p) => p.id));
  expect([(await waitingDuplicates(auth)).pairs, marked.sort()], "and so is what the Players list says and marks").toEqual([
    pairs.length,
    [...new Set(pairs.flatMap((pair) => pair.split("+")))].sort(),
  ]);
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
    const { merge_id } = await mergePersons(auth, kept, b, { confirmedBy: auth.userId! });
    expect(await dismissed(auth)).toEqual([]);
    await reverseMerge(auth, merge_id, { confirmedBy: auth.userId! });
    expect(await dismissed(auth)).toEqual([key(a, b)]);
  });

  it("puts the older record first, whichever of the two has the lower id", async () => {
    const { auth } = await seedOrg();
    const [a, b] = [await namesake(auth), await namesake(auth)];
    await markDistinct(auth, a, b);
    const inOrder = async () => (await listDistinctPairs(auth)).map((p) => [p.a.id, p.b.id]);
    expect(await inOrder()).toEqual([[a, b]]);
    await sql`update persons set created_at = created_at - interval '1 day' where id = ${b}`;
    expect(await inOrder()).toEqual([[b, a]]);
  });

  it("says when a pair was told apart, asked either way round, and nothing once it is restored", async () => {
    const [{ auth }, theirs] = [await seedOrg(), await seedOrg()];
    const [a, b, c] = [await namesake(auth), await namesake(auth), await namesake(auth)];
    await markDistinct(auth, b, a);
    const said = (await listDistinctPairs(auth))[0]!.created_at;
    expect([await toldApartAt(auth, a, b), await toldApartAt(auth, b, a), await toldApartAt(auth, a, c)]).toEqual([said, said, null]);
    expect(await toldApartAt(theirs.auth, a, b), "another organisation").toBeNull();
    await restorePair(auth, a, b);
    expect(await toldApartAt(auth, a, b)).toBeNull();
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
