// The club page's old address, `/clubs/{id}`. It read the organisation from the session, so a club of another organisation of the same user
// was "not found". It leads to the club in the club's own organisation, on the tab that was asked for.
//
// The real page and the real door over a real database; only who is signed in is stood in for, with the organisation their session last
// opened. Sport: not applicable.
import { beforeAll, describe, expect, it, vi } from "vitest";

const session = vi.hoisted(() => ({ userId: null as string | null, lastOrg: "" }));
vi.mock("@/lib/auth", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/auth")>()),
  getCurrentUser: async () => (session.userId ? { id: session.userId } : null),
  getActiveOrgId: async () => session.lastOrg,
}));

import OldClubPage from "../[id]/page";
import { sql } from "@/lib/db";
import { createClub } from "@/server/usecases/clubs";
import { makeUser, seedOrg } from "@/server/usecases/__tests__/_seed";

const HAS_DB = !!process.env.DATABASE_URL;

/** What Next was told. */
const open = (id: string, sp: Record<string, string | string[]> = {}): Promise<string> =>
  Promise.resolve()
    .then(() => OldClubPage({ params: Promise.resolve({ id }), searchParams: Promise.resolve(sp) }))
    .then(() => "a page", (err: { digest?: string }) => err.digest ?? String(err));

describe.skipIf(!HAS_DB)("/clubs/{id}", () => {
  let club = "";
  let slug = "";
  let foreign = "";
  beforeAll(async () => {
    const [first, second, third] = [await seedOrg(), await seedOrg(), await seedOrg()];
    const user = await makeUser("two-orgs");
    for (const { auth } of [first, second])
      await sql`insert into org_members (org_id, user_id, role) values (${auth.orgId}, ${user.id}, 'viewer')`;
    club = (await createClub(second.auth, { name: "Riverside FC" })).id;
    foreign = (await createClub(third.auth, { name: "Not theirs" })).id;
    [{ slug }] = await sql<{ slug: string }[]>`select slug from organizations where id = ${second.auth.orgId}`;
    session.userId = user.id;
    // The other organisation is the one they opened last.
    session.lastOrg = first.auth.orgId;
  });

  it("leads to the club in the club's own organisation, on the tab that was asked for", async () => {
    const to = `/o/${slug}/directory/clubs/${club}`;
    expect(await open(club)).toBe(`NEXT_REDIRECT;replace;${to};307;`);
    expect(await open(club, { tab: "teams" })).toBe(`NEXT_REDIRECT;replace;${to}?tab=teams;307;`);
    // What is no tab of the page is dropped, so nothing of the old address can add to the new one.
    for (const tab of ["money", "teams&show=x#y"]) expect(await open(club, { tab }), tab).toBe(`NEXT_REDIRECT;replace;${to};307;`);
  });

  it("a club of an organisation they are not in, one that is not there, and an address that is no id are not found", async () => {
    for (const id of [foreign, "33333333-3333-4333-8333-333333333333", "riverside-fc"]) expect(await open(id), id).toBe("NEXT_HTTP_ERROR_FALLBACK;404");
  });

  it("someone signed out is asked to sign in", async () => {
    const was = session.userId;
    session.userId = null;
    expect(await open(club)).toBe("NEXT_REDIRECT;replace;/login;307;");
    session.userId = was;
  });
});
