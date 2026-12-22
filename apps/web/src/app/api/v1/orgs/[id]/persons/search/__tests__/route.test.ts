// The squad editor's person search over HTTP: the organisation comes from the address, any member may read it, and never an API key.
// The real handler over a real database; only the session door is faked (who is signed in, and the organisation their cookie names).
// Sport: not applicable, a person belongs to no sport.
import { describe, expect, it, vi } from "vitest";

const HAS_DB = !!process.env.DATABASE_URL;
const signedIn = vi.hoisted(() => ({ userId: "", cookieOrg: null as string | null }));

vi.mock("@/lib/auth", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/auth")>()),
  requireUser: async () => ({ id: signedIn.userId }),
  getCurrentUser: async () => ({ id: signedIn.userId }),
  getActiveOrgId: async () => signedIn.cookieOrg,
}));
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => undefined, set: () => {}, delete: () => {} }),
  headers: async () => new Headers(),
}));

import { sql } from "@/lib/db";
import type { AuthCtx } from "@/server/api-v1/auth";
import { matchKeyRoute } from "@/server/api-v1/key-scopes";
import { createPerson } from "@/server/usecases/persons";
import { makeUser, seedOrg } from "@/server/usecases/__tests__/_seed";
import { GET } from "../route";

const person = async (auth: AuthCtx, full_name: string) => (await createPerson(auth, { full_name, consent: {}, dob: "2001-02-03" })).id;

async function search(orgId: string, query: string): Promise<{ status: number; data: unknown }> {
  const res = await GET(new Request(`https://test.local/api/v1/orgs/${orgId}/persons/search${query}`), { params: Promise.resolve({ id: orgId }) });
  const body = (await res.json()) as { data?: unknown };
  return { status: res.status, data: body.data };
}

describe.skipIf(!HAS_DB)("/orgs/:id/persons/search", () => {
  it("answers a member, a viewer too, with the three fields and nothing else, from the organisation in the address", async () => {
    const [mine, other] = [await seedOrg(), await seedOrg()];
    const viewer = await makeUser("viewer");
    for (const { auth } of [mine, other])
      await sql`insert into org_members (org_id, user_id, role) values (${auth.orgId}, ${viewer.id}, 'viewer')`;
    const id = await person(mine.auth, "Sam Reed");
    await person(other.auth, "Sam Reed");
    signedIn.userId = viewer.id;
    // The organisation opened last is the other one.
    signedIn.cookieOrg = other.auth.orgId;
    expect(await search(mine.auth.orgId, "?q=sam")).toEqual({ status: 200, data: [{ id, full_name: "Sam Reed", external_ref: null }] });
    // No text is nobody, with the parameter or without it.
    for (const query of ["", "?q="]) expect(await search(mine.auth.orgId, query), query).toEqual({ status: 200, data: [] });
  });

  it("refuses someone who is not a member, and an address that is no organisation", async () => {
    const [mine, theirs] = [await seedOrg(), await seedOrg()];
    await person(theirs.auth, "Sam Reed");
    signedIn.userId = mine.auth.userId!;
    signedIn.cookieOrg = mine.auth.orgId;
    expect(await search(theirs.auth.orgId, "?q=sam")).toEqual({ status: 401, data: undefined });
    expect((await search("not-an-id", "?q=sam")).status).toBe(404);
  });

  it("no API key reaches it", () => {
    expect(matchKeyRoute("GET", "/api/v1/orgs/11111111-1111-1111-1111-111111111111/persons/search")).toBeNull();
  });
});
