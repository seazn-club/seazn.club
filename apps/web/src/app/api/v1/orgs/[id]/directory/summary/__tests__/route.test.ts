// The numbers beside the Directory menu's sections, over HTTP: the organisation comes from the address, any member may read them, and never
// an API key. The real handler over a real database; only the session door is faked (who is signed in, and the organisation their cookie
// names). Sport: not applicable, nothing counted here belongs to a sport.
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
import { matchKeyRoute } from "@/server/api-v1/key-scopes";
import { DirectorySummary } from "@/server/api-v1/schemas";
import { createClub } from "@/server/usecases/clubs";
import { createPerson } from "@/server/usecases/persons";
import { makeUser, seedOrg } from "@/server/usecases/__tests__/_seed";
import { GET } from "../route";

async function summary(orgId: string): Promise<{ status: number; data: unknown }> {
  const res = await GET(new Request(`https://test.local/api/v1/orgs/${orgId}/directory/summary`), { params: Promise.resolve({ id: orgId }) });
  const body = (await res.json()) as { data?: unknown };
  return { status: res.status, data: body.data };
}

describe.skipIf(!HAS_DB)("/orgs/:id/directory/summary", () => {
  it("answers a member, a viewer too but without what waits for an editor, for the organisation in the address and in the documented shape", async () => {
    const [mine, other] = [await seedOrg(), await seedOrg()];
    const viewer = await makeUser("viewer");
    for (const { auth } of [mine, other]) {
      await sql`insert into org_members (org_id, user_id, role) values (${auth.orgId}, ${viewer.id}, 'viewer')`;
      await createPerson(auth, { full_name: "Sam Reed", consent: {} });
    }
    await createClub(mine.auth, { name: "Riverside" });
    // The organisation opened last is the other one.
    signedIn.cookieOrg = other.auth.orgId;
    const counts = { players: 1, clubs: 1, teams: 0, officials: 0, venues: 0 };
    const asked: [who: string, attention: unknown][] = [[viewer.id, null], [mine.auth.userId!, { duplicates: 0, courtsWithoutHours: 0, invitesPending: 0 }]];
    for (const [userId, attention] of asked) {
      signedIn.userId = userId;
      const { status, data } = await summary(mine.auth.orgId);
      expect([status, data]).toEqual([200, { ...counts, attention }]);
      expect(DirectorySummary.strict().parse(data)).toEqual(data);
    }
    expect(asked).toHaveLength(2);
  });

  it("refuses someone who is not a member, and an address that is no organisation", async () => {
    const [mine, theirs] = [await seedOrg(), await seedOrg()];
    signedIn.userId = mine.auth.userId!;
    signedIn.cookieOrg = mine.auth.orgId;
    expect(await summary(theirs.auth.orgId)).toEqual({ status: 401, data: undefined });
    expect((await summary("not-an-id")).status).toBe(404);
  });

  it("no API key reaches it", () => {
    expect(matchKeyRoute("GET", "/api/v1/orgs/11111111-1111-1111-1111-111111111111/directory/summary")).toBeNull();
  });
});
