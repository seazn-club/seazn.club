// Seazn-hosted video, Phase 4 Task 38 (V558): the club defaults' usecase — read and save — on the real table. The route's envelope
// (doors, 400s, the paused seat) is the route test's, the chain a session copies is stream-club-timing.test.ts's; this file owns the
// write itself: a field the body leaves out is left alone UNDER CONCURRENCY (one statement, no read-modify-write), another org's
// id is the 404, and a second save of the same body is the same answer at a higher revision. (Per-sport overlay T7 retired the
// club's default style: the one field left is the Score timing.)
//
// Sport-agnostic on purpose (TEST-STRATEGY rule 6): the defaults hold no sport.
import { afterAll, describe, expect, it } from "vitest";
import { sql } from "@/lib/db";
import { HttpError } from "@/lib/errors";
import { orgStreamDefaultsOf, saveOrgStreamDefaults } from "../org-stream-defaults";
import { seedOrg } from "./_rig";

const HAS_DB = !!process.env.DATABASE_URL;
afterAll(async () => {
  if (!HAS_DB) return;
  const g = globalThis as { _sql?: { end(): Promise<void> } };
  const client = g._sql;
  g._sql = undefined;
  await client?.end();
});

describe.skipIf(!HAS_DB)("orgStreamDefaultsOf / saveOrgStreamDefaults", () => {
  it("an org with no row reads nothing set, with a null revision; the first save makes the row at revision 1; a second save of the same body is the same values at revision 2", async () => {
    const { auth } = await seedOrg();
    expect(await orgStreamDefaultsOf(auth.orgId)).toEqual({ overlayDelayMs: null, revision: null });
    const first = await saveOrgStreamDefaults(auth, auth.orgId, { overlayDelayMs: 4500 });
    expect(first).toEqual({ overlayDelayMs: 4500, revision: 1 });
    const second = await saveOrgStreamDefaults(auth, auth.orgId, { overlayDelayMs: 4500 });
    expect(second).toEqual({ overlayDelayMs: 4500, revision: 2 });
    expect(await orgStreamDefaultsOf(auth.orgId)).toEqual(second);
  });

  it("a clear is a SAVE of null, not a delete: the row stays, the field null, the revision still rising — and a field left out is left alone", async () => {
    const { auth } = await seedOrg();
    await saveOrgStreamDefaults(auth, auth.orgId, { overlayDelayMs: 0 });
    expect(await saveOrgStreamDefaults(auth, auth.orgId, {}), "a body naming nothing keeps the 0 (a real value, not 'unset')").toEqual({ overlayDelayMs: 0, revision: 2 });
    expect(await saveOrgStreamDefaults(auth, auth.orgId, { overlayDelayMs: null }), "the timing named null").toEqual({ overlayDelayMs: null, revision: 3 });
    expect((await sql`select 1 from org_stream_defaults where org_id = ${auth.orgId}`).length, "one row").toBe(1);
  });

  it("a save that names nothing racing a save that names the timing, on a fresh org: both land and the timing survives (one statement per save — the conflict path merges, it never overwrites)", async () => {
    let checked = 0;
    for (let i = 0; i < 6; i++) {
      const { auth } = await seedOrg();
      // Both orders of arrival are the same answer: the empty save either makes the row (and the other updates it) or finds the
      // row and leaves the timing alone — it never erases the 4.5 s.
      await Promise.all([
        saveOrgStreamDefaults(auth, auth.orgId, {}),
        saveOrgStreamDefaults(auth, auth.orgId, { overlayDelayMs: 4500 }),
      ]);
      expect(await orgStreamDefaultsOf(auth.orgId), `round ${i}`).toEqual({ overlayDelayMs: 4500, revision: 2 });
      checked++;
    }
    expect(checked).toBe(6);
  });

  it("another org's id is the 404 (the caller's own org is authorised, never another's) and writes nothing to either org", async () => {
    const a = await seedOrg();
    const b = await seedOrg();
    const refused = await saveOrgStreamDefaults(a.auth, b.auth.orgId, { overlayDelayMs: 4500 }).then(() => null, (e: unknown) => e);
    expect(refused).toBeInstanceOf(HttpError);
    expect((refused as HttpError).status).toBe(404);
    expect((await sql`select 1 from org_stream_defaults where org_id in ${sql([a.auth.orgId, b.auth.orgId])}`).length).toBe(0);
  });

  it("records who saved: updated_by is the saver's user id (an audit stamp, never read back)", async () => {
    const { auth } = await seedOrg();
    const who = "00000000-0000-4000-8000-0000000000a1";
    await saveOrgStreamDefaults({ ...auth, userId: who }, auth.orgId, { overlayDelayMs: 1000 });
    const [row] = await sql<{ updated_by: string | null }[]>`select updated_by from org_stream_defaults where org_id = ${auth.orgId}`;
    expect(row!.updated_by).toBe(who);
  });
});
