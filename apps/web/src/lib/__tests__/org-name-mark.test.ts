// The "name not chosen yet" mark (organizations.name_unconfirmed, the org-name banner, spec 2026-12-21): set only where the APP
// invents an organisation's name. `ensureActiveOrg` invents "My organization" for a signed-in user who belongs to none; a name the
// person typed (POST /api/orgs, which calls createOrgForUser with that name) is theirs and is never marked. The funnel claim's
// invented "{name} organisers" is pinned beside its own naming assertion in funnel-claim-build.test.ts. Real Postgres.
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";

const jar = vi.hoisted(() => new Map<string, string>());
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (n: string) => (jar.has(n) ? { name: n, value: jar.get(n)! } : undefined),
    set: (n: string, v: string) => void jar.set(n, v),
    delete: (n: string) => void jar.delete(n),
  }),
  headers: async () => new Headers(),
}));

import { sql } from "@/lib/db";
import { createOrgForUser, ensureActiveOrg } from "@/lib/auth";
import { renameOrgSchema } from "@/lib/types";

const HAS_DB = !!process.env.DATABASE_URL;
const uniq = () => randomUUID().slice(0, 8);

async function newUser(): Promise<string> {
  const [u] = await sql<{ id: string }[]>`
    insert into users (email, display_name, email_verified)
    values (${`org-name-mark-${uniq()}@test.local`}, 'Name Mark', true) returning id`;
  return u!.id;
}
async function markOf(orgId: string): Promise<{ name: string; name_unconfirmed: boolean }> {
  const [o] = await sql<{ name: string; name_unconfirmed: boolean }[]>`
    select name, name_unconfirmed from organizations where id = ${orgId}`;
  return o!;
}

describe.skipIf(!HAS_DB)("the organisation-name mark at creation", () => {
  beforeEach(() => jar.clear());
  afterAll(async () => {
    await sql.end({ timeout: 5 });
  });

  it("ensureActiveOrg's invented 'My organization' is marked as not chosen yet", async () => {
    const orgId = await ensureActiveOrg(await newUser());
    expect(await markOf(orgId)).toEqual({ name: "My organization", name_unconfirmed: true });
  });

  it("a name the person typed (the create-organisation form's call) is never marked", async () => {
    const typed = `Riverside Badminton ${uniq()}`;
    const org = await createOrgForUser(await newUser(), typed, { source: "manual" });
    expect(await markOf(org.id)).toEqual({ name: typed, name_unconfirmed: false });
  });

  it("an invented name longer than a rename accepts is cut, so the banner's Keep and Save can send it back", async () => {
    // The funnel claim names the organisation after the event, and an event name runs to 200 characters.
    const long = `${"Riverside Summer Open Badminton Championship ".repeat(5)}${uniq()}`;
    expect(renameOrgSchema.safeParse({ name: long }).success, "premise: the rename refuses the uncut name").toBe(false);
    const org = await createOrgForUser(await newUser(), long, { source: "auto", nameInvented: true });
    const stored = await markOf(org.id);
    expect(stored.name_unconfirmed).toBe(true);
    expect(long.startsWith(stored.name), "the stored name is the start of the invented one").toBe(true);
    expect(renameOrgSchema.safeParse({ name: stored.name }).success, "the rename accepts the stored name").toBe(true);
  });
});
