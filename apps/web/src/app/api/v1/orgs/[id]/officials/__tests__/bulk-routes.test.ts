// Roles and invites for several officials over HTTP: the organisation comes from the address, editors only. The real handlers over a real
// database; the session door (who is signed in) and the mail provider are fakes. What each does to an official is in
// server/usecases/__tests__/officials-console.test.ts. Sport: not applicable, an official belongs to no sport.
import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const HAS_DB = !!process.env.DATABASE_URL;
const signedIn = vi.hoisted(() => ({ userId: "" }));
const transport = vi.hoisted(() => ({ deliver: vi.fn() }));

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
vi.mock("@/server/email-outbox/transport", () => ({ deliver: transport.deliver }));

import { sql } from "@/lib/db";
import type { AuthCtx } from "@/server/api-v1/auth";
import { matchKeyRoute } from "@/server/api-v1/key-scopes";
import { createOfficial } from "@/server/usecases/officials";
import { stubOutboxEnv } from "@/server/usecases/__tests__/_invite-mail";
import { makeUser, seedOrg } from "@/server/usecases/__tests__/_seed";
import { POST as invites } from "../invites/route";
import { POST as roles } from "../roles/route";

const official = async (auth: AuthCtx) =>
  (await createOfficial(auth, { display_name: "Ana Ruiz", role_keys: ["referee"], email: `ana-${randomUUID().slice(0, 8)}@x.test` })).id;
const rolesOf = async (id: string) => (await sql<{ role_keys: string[] }[]>`select role_keys from officials where id = ${id}`)[0]!.role_keys;

async function call(handler: typeof roles, orgId: string, body: unknown) {
  const req = new Request(`https://test.local/api/v1/orgs/${orgId}/officials/x`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const res = await handler(req, { params: Promise.resolve({ id: orgId }) });
  return { status: res.status, data: ((await res.json()) as { data?: unknown }).data };
}

describe.skipIf(!HAS_DB)("/orgs/:id/officials/roles and /invites", () => {
  beforeEach(() => {
    stubOutboxEnv();
    transport.deliver.mockReset().mockImplementation(async () => ({ ok: true, providerId: `re_test_${randomUUID()}` }));
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("sets the roles, and says how many officials that was", async () => {
    const { auth } = await seedOrg();
    signedIn.userId = auth.userId!;
    const ids = [await official(auth), await official(auth)];
    expect(await call(roles, auth.orgId, { official_ids: ids, role_keys: ["judge"], mode: "add" })).toEqual({ status: 200, data: { updated: 2 } });
    expect([await rolesOf(ids[0]!), await rolesOf(ids[1]!)]).toEqual([["referee", "judge"], ["referee", "judge"]]);
  });

  it("invites, with links to the address the organiser is on, and never answers with a link", async () => {
    const { auth } = await seedOrg();
    signedIn.userId = auth.userId!;
    const id = await official(auth);
    const res = await call(invites, auth.orgId, { official_ids: [id] });
    expect(res).toEqual({ status: 200, data: { sent: [id], skipped: [], failed: [] } });
    expect((transport.deliver.mock.calls[0]![0] as { text: string }).text).toMatch(/https?:\/\/\S+\/claim\/pc_/);
  });

  it("refuses an official of another organisation, a viewer, somebody of another organisation, and a malformed body", async () => {
    const [mine, theirs] = [await seedOrg(), await seedOrg()];
    const [ana, foreign] = [await official(mine.auth), await official(theirs.auth)];
    const setRoles = { role_keys: ["judge"], mode: "replace" };
    signedIn.userId = mine.auth.userId!;
    expect((await call(roles, mine.auth.orgId, { official_ids: [ana, foreign], ...setRoles })).status).toBe(404);
    expect((await call(invites, mine.auth.orgId, { official_ids: [ana, foreign] })).status).toBe(404);
    const many = (n: number) => Array.from({ length: n }, () => randomUUID());
    const malformed: [typeof roles, unknown][] = [
      [roles, { official_ids: [], ...setRoles }], [roles, { official_ids: many(101), ...setRoles }], [roles, { official_ids: [ana], role_keys: [], mode: "add" }],
      [roles, { official_ids: [ana], role_keys: ["judge"] }], [invites, { official_ids: [] }], [invites, { official_ids: many(51) }],
    ];
    for (const [handler, body] of malformed) expect((await call(handler, mine.auth.orgId, body)).status, JSON.stringify(body).slice(0, 80)).toBe(400);
    expect(malformed).toHaveLength(6);

    const viewer = await makeUser("viewer");
    await sql`insert into org_members (org_id, user_id, role) values (${mine.auth.orgId}, ${viewer.id}, 'viewer')`;
    // 401 is the house answer to somebody who is not a member of the organisation in the address (`requireOrgAuth`).
    for (const [who, refused] of [[viewer.id, 403], [theirs.auth.userId!, 401]] as const) {
      signedIn.userId = who;
      expect((await call(roles, mine.auth.orgId, { official_ids: [ana], ...setRoles })).status, who).toBe(refused);
      expect((await call(invites, mine.auth.orgId, { official_ids: [ana] })).status, who).toBe(refused);
    }
    expect([await rolesOf(ana), await rolesOf(foreign), transport.deliver.mock.calls.length]).toEqual([["referee"], ["referee"], 0]);
  });

  it("an API key that may change an official may change several; none may invite", () => {
    const org = "/api/v1/orgs/11111111-1111-1111-1111-111111111111/officials";
    expect(matchKeyRoute("POST", `${org}/roles`)?.scope).toBe(matchKeyRoute("PATCH", "/api/v1/officials/11111111-1111-1111-1111-111111111111")!.scope);
    expect(matchKeyRoute("POST", `${org}/invites`)).toBeNull();
  });
});
