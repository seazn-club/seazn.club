// POST /api/claims/[token]/dob, through its REAL handler after a REAL claim, over a real database: the date of birth a player gives once,
// right after claiming (registration follow-up C). Only the cookie door is faked, one layer down, as in the accept route's test beside it.
//   - the accept answer says whether to ask (`ask_dob`), and the claim saves the invited address on a record with none;
//   - the date fills a BLANK record; an organiser's date is never asked about and never overwritten;
//   - a date under 16 closes the public name setting through the existing lock (setMyConsent);
//   - only the account that claimed the profile may answer.
// Skipped without DATABASE_URL (CI unit shards have none; nothing here touches `sql` at module level).
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";

type SessionUser = { id: string; email: string; display_name: string };
const auth = vi.hoisted(() => ({ user: null as null | { id: string; email: string; display_name: string } }));

vi.mock("@/lib/auth", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/auth")>();
  const { AuthError } = await import("@/lib/errors");
  return {
    ...actual,
    getCurrentUser: async () => auth.user,
    requireUser: async () => {
      if (!auth.user) throw new AuthError("Not authenticated");
      return auth.user;
    },
  };
});
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => undefined, set: () => {}, delete: () => {} }),
  headers: async () => new Headers({ "x-forwarded-for": "203.0.113.9" }),
}));

import { sql } from "@/lib/db";
import type { AuthCtx } from "@/server/api-v1/auth";
import { setMyConsent } from "@/server/usecases/me";
import { createClaimInvite } from "@/server/usecases/person-claims";
import { createPerson } from "@/server/usecases/persons";
import { POST as acceptRoute } from "../../accept/route";
import { POST } from "../route";

const HAS_DB = !!process.env.DATABASE_URL;

async function read(res: Response) {
  const body = (await res.json()) as { ok: boolean; data?: Record<string, unknown>; code?: string };
  return { status: res.status, body };
}
const ctx = (token: string) => ({ params: Promise.resolve({ token }) });
const accept = async (token: string) =>
  read(await acceptRoute(new Request(`http://localhost/api/claims/${token}/accept`, { method: "POST" }), ctx(token)));
const saveDob = async (token: string, dob: unknown) =>
  read(
    await POST(
      new Request(`http://localhost/api/claims/${token}/dob`, { method: "POST", body: JSON.stringify({ dob }) }),
      ctx(token),
    ),
  );

async function makeUser(email: string): Promise<SessionUser> {
  const [u] = await sql<{ id: string }[]>`
    insert into users (email, display_name, email_verified) values (${email}, 'Me', true) returning id`;
  return { id: u!.id, email, display_name: "Me" };
}

/** An invited player whose record holds `person`, and the account the invite went to, signed in. */
async function rig(person: { dob?: string; email?: string } = {}) {
  const suffix = randomUUID().slice(0, 8);
  const organiser = await makeUser(`owner-${suffix}@test.local`);
  const [{ id: orgId }] = await sql<{ id: string }[]>`
    insert into organizations (name, slug, created_by)
    values (${"Dob Org " + suffix}, ${"dob-org-" + suffix}, ${organiser.id}) returning id`;
  await sql`insert into org_members (org_id, user_id, role) values (${orgId}, ${organiser.id}, 'owner')`;
  const owner: AuthCtx = { orgId, via: "session", userId: organiser.id, role: "owner", keyId: null };
  const { id: personId } = await createPerson(owner, { full_name: "Dob Player", consent: {} } as never);
  await sql`update persons set dob = ${person.dob ?? null}, email = ${person.email ?? null} where id = ${personId}`;
  const email = `dob-${suffix}@test.local`;
  const invite = await createClaimInvite(owner, personId, email);
  const me = await makeUser(email);
  auth.user = me;
  return { personId, email, me, token: invite.emailSecret };
}

const record = async (id: string) =>
  (await sql<{ dob: string | null; email: string | null; user_id: string | null }[]>`
    select dob::text, email, user_id from persons where id = ${id}`)[0]!;

beforeEach(() => {
  auth.user = null;
});
afterAll(async () => {
  if (!HAS_DB) return;
  const globalForDb = globalThis as { _sql?: { end(): Promise<void> } };
  const client = globalForDb._sql;
  globalForDb._sql = undefined;
  await client?.end();
});

describe.skipIf(!HAS_DB)("the date of birth after a claim", () => {
  it("a record with none: the claim says to ask, saves the invited address, and the answer lands on the record", async () => {
    const { personId, email, me, token } = await rig();

    const claimed = await accept(token);
    expect(claimed.body.data).toMatchObject({ ask_dob: true, redirect: "/me?claimed=1" });
    // Claimed already: skipping the question from here loses nothing.
    expect(await record(personId)).toEqual({ dob: null, email, user_id: me.id });

    const saved = await saveDob(token, "1994-03-08");
    expect(saved).toMatchObject({ status: 200, body: { data: { saved: true } } });
    expect((await record(personId)).dob).toBe("1994-03-08");
  });

  it("a date and an address the organiser entered: not asked, and neither is overwritten", async () => {
    const { personId, token } = await rig({ dob: "1988-12-01", email: "organiser-typed@test.local" });

    expect((await accept(token)).body.data).toMatchObject({ ask_dob: false });
    expect((await saveDob(token, "1994-03-08")).body.data).toEqual({ saved: false });

    expect(await record(personId)).toMatchObject({ dob: "1988-12-01", email: "organiser-typed@test.local" });
  });

  it("a date under 16 closes the public name setting, which was open while the record had no date", async () => {
    const { personId, me, token } = await rig();
    await accept(token);
    await setMyConsent(me.id, personId, { public_name: true }); // premise: open without a date

    const thirteen = `${new Date().getUTCFullYear() - 13}-01-01`;
    expect((await saveDob(token, thirteen)).status).toBe(200);

    await expect(setMyConsent(me.id, personId, { public_name: false })).rejects.toMatchObject({
      status: 403,
      code: "CONSENT_LOCKED",
    });
  });

  it("nobody else may answer: not before the claim, not another account, not a visitor who is signed out", async () => {
    const { personId, me, token } = await rig();
    expect(await saveDob(token, "1994-03-08")).toMatchObject({ status: 404, body: { code: "CLAIM_INVALID" } });

    await accept(token);
    auth.user = await makeUser(`other-${randomUUID().slice(0, 8)}@test.local`);
    expect(await saveDob(token, "1994-03-08")).toMatchObject({ status: 404, body: { code: "CLAIM_INVALID" } });
    auth.user = null;
    expect((await saveDob(token, "1994-03-08")).status).toBe(401);
    expect((await record(personId)).dob).toBeNull();

    auth.user = me; // the positive pair: the same link, the account that claimed it
    expect((await saveDob(token, "1994-03-08")).status).toBe(200);
  });

  it("a date that is no player's is refused with its own code and nothing is saved; something that is no date is 400", async () => {
    const { personId, token } = await rig();
    await accept(token);
    const thisYear = new Date().getUTCFullYear();
    for (const dob of [`${thisYear + 1}-06-01`, new Date().toISOString().slice(0, 10), `${thisYear - 3}-01-01`, "0015-06-01"]) {
      expect(await saveDob(token, dob), dob).toMatchObject({ status: 422, body: { code: "DOB_INVALID" } });
    }
    for (const none of ["08/03/1994", "2013-02-31"]) expect((await saveDob(token, none)).status, none).toBe(400);
    expect((await record(personId)).dob).toBeNull();
    // Nothing was locked in by a slip: the real date still goes in.
    expect(await saveDob(token, "1994-03-08")).toMatchObject({ status: 200, body: { data: { saved: true } } });
  });
});
