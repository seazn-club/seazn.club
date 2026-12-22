// The record behind a player's own page in the Directory. A merged player's old address has to lead to the player that was kept, however
// many merges ago that was. Real Postgres required (row security). Sport: not applicable, a person belongs to no sport.
import { describe, expect, it } from "vitest";
import { sql } from "@/lib/db";
import { getPersonForConsole } from "../persons";
import { seedOrg } from "./_seed";

const HAS_DB = !!process.env.DATABASE_URL;

async function person(orgId: string, name: string): Promise<string> {
  const [row] = await sql<{ id: string }[]>`insert into persons (org_id, full_name) values (${orgId}, ${name}) returning id`;
  return row!.id;
}
const mergeInto = (kept: string, gone: string) => sql`update persons set merged_into = ${kept} where id = ${gone}`;

describe.skipIf(!HAS_DB)("getPersonForConsole", () => {
  it("answers a merged player's id with the player kept at the end of the chain", async () => {
    const { auth } = await seedOrg();
    const [first, second, kept] = [await person(auth.orgId, "First"), await person(auth.orgId, "Second"), await person(auth.orgId, "Kept")];
    await mergeInto(second, first);
    await mergeInto(kept, second);
    for (const id of [first, second, kept]) expect(await getPersonForConsole(auth, id)).toMatchObject({ id: kept, full_name: "Kept" });
  });

  it("says whether an invite is open, as the list does: one that expired is not", async () => {
    const { auth } = await seedOrg();
    const id = await person(auth.orgId, "Pat");
    const pending = async () => (await getPersonForConsole(auth, id)).claim_pending;
    expect(await pending()).toBe(false);
    await sql`
      insert into person_claims (org_id, person_id, email, token_hash, expires_at)
      values (${auth.orgId}, ${id}, 'pat@test.local', ${`h-${id}`}, now() + interval '1 day')`;
    expect(await pending()).toBe(true);
    await sql`update person_claims set expires_at = now() - interval '1 minute' where person_id = ${id}`;
    expect(await pending()).toBe(false);
  });

  it("does not find another organisation's player, or an id that is not one", async () => {
    const [mine, theirs] = [await seedOrg(), await seedOrg()];
    const stranger = await person(theirs.auth.orgId, "Theirs");
    let checked = 0;
    for (const id of [stranger, "duplicates", "", `${stranger}'`]) {
      await expect(getPersonForConsole(mine.auth, id), id).rejects.toMatchObject({ status: 404 });
      checked++;
    }
    expect(checked).toBe(4);
    await expect(getPersonForConsole(theirs.auth, stranger)).resolves.toMatchObject({ id: stranger });
  });
});
