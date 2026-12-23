// "Not the same person" over HTTP: the organisation comes from the address, editors only, and never an API key. The real handler over a
// real database; only the session door is faked (who is signed in). Sport: not applicable, a person belongs to no sport.
import { describe, expect, it, vi } from "vitest";

const HAS_DB = !!process.env.DATABASE_URL;
const signedIn = vi.hoisted(() => ({ userId: "" }));

vi.mock("@/lib/auth", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/auth")>()),
  requireUser: async () => ({ id: signedIn.userId }),
  getCurrentUser: async () => ({ id: signedIn.userId }),
  getActiveOrgId: async () => null,
}));
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => undefined, set: () => {}, delete: () => {} }),
  headers: async () => new Headers(),
}));

import { sql } from "@/lib/db";
import type { AuthCtx } from "@/server/api-v1/auth";
import { matchKeyRoute } from "@/server/api-v1/key-scopes";
import { countDuplicateCandidates } from "@/server/usecases/person-duplicates";
import { createPerson } from "@/server/usecases/persons";
import { makeUser, seedOrg } from "@/server/usecases/__tests__/_seed";
import { DELETE, POST } from "../route";

const person = async (auth: AuthCtx) => (await createPerson(auth, { full_name: "Sam Reed", consent: {} })).id;

function call(handler: typeof POST, orgId: string, body: unknown): Promise<Response> {
  const req = new Request(`https://test.local/api/v1/orgs/${orgId}/persons/distinct-pairs`, {
    method: handler === POST ? "POST" : "DELETE",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  return handler(req, { params: Promise.resolve({ id: orgId }) });
}

describe.skipIf(!HAS_DB)("/orgs/:id/persons/distinct-pairs", () => {
  it("takes a pair out of the queue and puts it back", async () => {
    const { auth } = await seedOrg();
    signedIn.userId = auth.userId!;
    const pair = { person_a: await person(auth), person_b: await person(auth) };
    expect(await countDuplicateCandidates(auth)).toBe(1);
    expect((await call(POST, auth.orgId, pair)).status).toBe(204);
    expect(await countDuplicateCandidates(auth)).toBe(0);
    expect((await call(DELETE, auth.orgId, pair)).status).toBe(204);
    expect(await countDuplicateCandidates(auth)).toBe(1);
  });

  it("refuses a person of another organisation, a viewer, and a body with one person in it", async () => {
    const [mine, theirs] = [await seedOrg(), await seedOrg()];
    const [a, b, foreign] = [await person(mine.auth), await person(mine.auth), await person(theirs.auth)];
    signedIn.userId = mine.auth.userId!;
    expect((await call(POST, mine.auth.orgId, { person_a: a, person_b: foreign })).status).toBe(404);
    expect((await call(POST, mine.auth.orgId, { person_a: a })).status).toBe(400);

    const viewer = await makeUser("viewer");
    await sql`insert into org_members (org_id, user_id, role) values (${mine.auth.orgId}, ${viewer.id}, 'viewer')`;
    signedIn.userId = viewer.id;
    expect((await call(POST, mine.auth.orgId, { person_a: a, person_b: b })).status).toBe(403);
    expect((await call(DELETE, mine.auth.orgId, { person_a: a, person_b: b })).status).toBe(403);
    expect(await countDuplicateCandidates(mine.auth)).toBe(1);
  });

  it("no API key reaches it", () => {
    let checked = 0;
    for (const method of ["POST", "DELETE"]) {
      expect(matchKeyRoute(method, "/api/v1/orgs/11111111-1111-1111-1111-111111111111/persons/distinct-pairs"), method).toBeNull();
      checked++;
    }
    expect(checked).toBe(2);
  });
});
