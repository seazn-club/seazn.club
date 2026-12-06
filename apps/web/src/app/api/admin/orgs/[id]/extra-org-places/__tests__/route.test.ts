// POST /api/admin/orgs/[id]/extra-org-places — staff sets a billing group's extra organisation places.
// DB-backed for the gate: only `requireUser` is doubled, so the REAL requireSuperadmin reads a REAL users row (the stream-credits
// route test's idiom). The usecase is a spy here — extra-org-addon.test.ts drives the real one through Stripe — so this file proves
// what the ROUTE owns: who may call it, what body it takes, and that it hands the usecase the staff member, the org and the body.
//
// A refused caller is 401, not 403: `handler` maps every AuthError (requireStaff's and requireSuperadmin's) to 401, as for every
// other /api/admin route (the brief's 403 is not this repo's mapping).
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { sql } from "@/lib/db";
import { HttpError } from "@/lib/errors";

const { requireUserMock, staffSetMock } = vi.hoisted(() => ({
  requireUserMock: vi.fn<() => Promise<{ id: string }>>(),
  staffSetMock: vi.fn(),
}));
vi.mock("@/lib/auth", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/auth")>()),
  requireUser: () => requireUserMock(),
}));
vi.mock("@/server/usecases/extra-orgs", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/usecases/extra-orgs")>()),
  staffSetExtraOrgPlaces: staffSetMock,
}));

import { POST } from "../route";

const HAS_DB = !!process.env.DATABASE_URL;
const uniq = () => randomUUID().slice(0, 8);
const minted: string[] = [];

const post = (orgId: string, body: unknown) =>
  POST(
    new Request(`http://test/api/admin/orgs/${orgId}/extra-org-places`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ id: orgId }) },
  );

/** A fresh users row signed in as the caller: `role` null is a plain customer. */
async function signedIn(role: "support" | "superadmin" | null): Promise<string> {
  const [{ id }] = await sql<{ id: string }[]>`
    insert into users (email, display_name, email_verified, is_staff, staff_role)
    values (${`extra-org-places-${uniq()}@test.local`}, 'Places Staff', true, ${role !== null}, ${role})
    returning id`;
  minted.push(id);
  requireUserMock.mockReset().mockResolvedValue({ id });
  return id;
}

const RESULT = { subscriptionId: randomUUID(), previous: 0, extraOrgs: 2, charged: true, timing: "next_invoice" as const };

afterAll(async () => {
  if (!HAS_DB) return;
  if (minted.length) await sql`delete from users where id = any(${minted}::uuid[])`;
  const g = globalThis as { _sql?: { end(): Promise<void> } };
  const client = g._sql;
  g._sql = undefined;
  await client?.end();
});

describe.skipIf(!HAS_DB)("POST /api/admin/orgs/[id]/extra-org-places", () => {
  beforeEach(() => {
    staffSetMock.mockReset().mockResolvedValue(RESULT);
  });

  it("a superadmin's change reaches the usecase with the staff member, the org and the body, and answers its result", async () => {
    const staffId = await signedIn("superadmin");
    const orgId = randomUUID();

    const res = await post(orgId, { count: 2, reason: "  agreed on a call  " });

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, data: RESULT });
    expect(staffSetMock).toHaveBeenCalledTimes(1);
    expect(staffSetMock).toHaveBeenCalledWith({ staffUserId: staffId, orgId, count: 2, reason: "agreed on a call" });
  });

  it("support staff, a customer and a signed-out caller are refused before the body is read or the usecase runs", async () => {
    for (const role of ["support", null] as const) {
      await signedIn(role);
      expect((await post(randomUUID(), { count: 1, reason: "must not land" })).status, `${role ?? "customer"}`).toBe(401);
      // A malformed body is refused the same way: the caller learns nothing about the body.
      expect((await post(randomUUID(), { nope: true })).status, `${role ?? "customer"} malformed`).toBe(401);
    }
    requireUserMock.mockReset().mockRejectedValue(new (await import("@/lib/errors")).AuthError("Not signed in"));
    expect((await post(randomUUID(), { count: 1, reason: "must not land" })).status).toBe(401);
    expect(staffSetMock).not.toHaveBeenCalled();
  });

  it("a missing, short or blank reason, a non-integer count and an unknown key are 400, and nothing runs", async () => {
    await signedIn("superadmin");
    const bad: unknown[] = [
      { count: 1 },
      { count: 1, reason: "ab" },
      { count: 1, reason: "      " },
      { count: 1, reason: "x".repeat(501) },
      { count: 1.5, reason: "agreed on a call" },
      { count: "1", reason: "agreed on a call" },
      { count: 1, reason: "agreed on a call", charge: false },
    ];
    for (const body of bad) expect((await post(randomUUID(), body)).status, JSON.stringify(body).slice(0, 60)).toBe(400);
    expect(staffSetMock).not.toHaveBeenCalled();
    // The bounds' other side: 3 and 500 characters are accepted.
    expect((await post(randomUUID(), { count: 1, reason: "abc" })).status).toBe(200);
    expect((await post(randomUUID(), { count: 1, reason: "x".repeat(500) })).status).toBe(200);
  });

  it("the usecase's refusals pass through with their status (a decline keeps its code)", async () => {
    await signedIn("superadmin");
    staffSetMock.mockRejectedValueOnce(new HttpError(409, "Your card was declined.", "card_declined"));
    const res = await post(randomUUID(), { count: 1, reason: "agreed on a call" });
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ ok: false, code: "card_declined" });
    staffSetMock.mockRejectedValueOnce(new HttpError(423, "in use"));
    expect((await post(randomUUID(), { count: 0, reason: "agreed on a call" })).status).toBe(423);
  });
});
