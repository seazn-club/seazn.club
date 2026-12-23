// The public profile leaves with the account, and is in the copy of its data (spec 2026-12-22 player home and public profile, Part 2
// rule 9 and settled item 11: deletion keeps the users row, so no foreign key takes the profile with it). Real Postgres.
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";

const authState = vi.hoisted(() => ({ user: null as { id: string; email: string; locale: string | null } | null }));
vi.mock("@/lib/auth", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/auth")>()),
  requireUser: vi.fn(async () => authState.user),
  destroySession: vi.fn(async () => {}),
  invalidateUser: vi.fn(async () => {}),
  invalidateUserOrgs: vi.fn(async () => {}),
}));

import { sql } from "@/lib/db";
import { DELETE } from "@/app/api/users/me/route";
import { GET as EXPORT } from "@/app/api/users/me/export/route";

const HAS_DB = !!process.env.DATABASE_URL;

async function account(slug?: string): Promise<string> {
  const email = `profile-${randomUUID()}@test.local`;
  const [{ id }] = await sql<{ id: string }[]>`
    insert into users (email, display_name, email_verified) values (${email}, 'Leaver', true) returning id`;
  if (slug) await sql`insert into player_share_profiles (user_id, slug, name, is_on) values (${id}, ${slug}, 'Shared Name', true)`;
  authState.user = { id, email, locale: null };
  return id;
}
const profiles = (userId: string) => sql`select slug from player_share_profiles where user_id = ${userId}`;

describe.skipIf(!HAS_DB)("the public profile, in the account's own hands", () => {
  let slug: string;
  beforeEach(() => {
    slug = `leaver-${randomUUID().slice(0, 8)}`;
  });
  afterAll(async () => {
    const globalForDb = globalThis as { _sql?: { end(): Promise<void> } };
    const client = globalForDb._sql;
    globalForDb._sql = undefined;
    await client?.end();
  });

  it("is deleted with the account, and nobody else's is", async () => {
    const other = await account(`other-${slug}`);
    const userId = await account(slug);
    expect(await profiles(userId)).toHaveLength(1);
    const res = await DELETE(new Request("http://test.local/api/users/me", { method: "DELETE", body: JSON.stringify({ confirm: "DELETE" }) }));
    expect(res.status).toBe(200);
    const [{ gone }] = await sql<{ gone: boolean }[]>`select deleted_at is not null as gone from users where id = ${userId}`;
    expect(gone, "the users row stays, marked").toBe(true);
    expect(await profiles(userId)).toHaveLength(0);
    expect(await profiles(other)).toHaveLength(1);
  });

  it("is in the data export", async () => {
    await account(slug);
    expect((await (await EXPORT()).json()).public_player_profile).toMatchObject({ address: `/p/${slug}`, name: "Shared Name", is_on: true });
  });

  it("comes with the player's records and the date of birth each holds, and nobody else's", async () => {
    const userId = await account(slug);
    const [{ id: orgId }] = await sql<{ id: string }[]>`insert into organizations (name, slug) values ('Export Club', ${`ex-${slug}`}) returning id`;
    await sql`
      insert into persons (org_id, full_name, user_id, dob)
      values (${orgId}, 'Listed Name', ${userId}, '1991-07-08'), (${orgId}, 'Somebody Else', null, '1980-01-01')`;
    expect((await (await EXPORT()).json()).player_records).toEqual([{ club: "Export Club", name: "Listed Name", date_of_birth: "1991-07-08" }]);
  });

  it("is null in the export of an account that never had one", async () => {
    await account();
    expect((await (await EXPORT()).json()).public_player_profile).toBeNull();
  });
});
