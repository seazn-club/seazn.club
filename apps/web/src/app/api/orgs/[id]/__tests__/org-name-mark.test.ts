// The "name not chosen yet" mark (organizations.name_unconfirmed, the org-name banner, spec 2026-12-21) is cleared by the one
// organisation PATCH: the banner's Save (a rename), its Keep (`keep_name`), and any rename elsewhere - Settings' one Save sends the
// name with About - even when the same name is saved again. A save of anything else leaves it. requireOrgRole is stubbed; the
// writes run for real against the migrated test Postgres (route.test.ts's convention).
import { afterAll, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { sql } from "@/lib/db";
import type { User } from "@/lib/types";

const HAS_DB = !!process.env.DATABASE_URL;

const fakeUser: User = {
  id: randomUUID(),
  display_name: "Name Mark",
  email: "name-mark@test.local",
  avatar_url: null,
  timezone: null,
  locale: null,
};

vi.mock("@/lib/auth", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/auth")>();
  return { ...actual, requireOrgRole: vi.fn(async () => ({ user: fakeUser, role: "owner" as const })) };
});

import { PATCH } from "../route";

/** An organisation as ensureActiveOrg leaves it: an invented name, marked. */
async function inventedOrg(): Promise<{ id: string; name: string; slug: string }> {
  const suffix = randomUUID().slice(0, 8);
  const [org] = await sql<{ id: string; name: string; slug: string }[]>`
    insert into organizations (name, slug, name_unconfirmed)
    values (${"My organization"}, ${"my-organization-" + suffix}, true)
    returning id, name, slug`;
  return org!;
}

async function patch(id: string, body: unknown): Promise<Response> {
  return PATCH(
    new Request("http://localhost/api/orgs/x", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ id }) },
  );
}

async function stored(id: string): Promise<{ name: string; slug: string; name_unconfirmed: boolean }> {
  const [o] = await sql<{ name: string; slug: string; name_unconfirmed: boolean }[]>`
    select name, slug, name_unconfirmed from organizations where id = ${id}`;
  return o!;
}

afterAll(async () => {
  if (!HAS_DB) return;
  await sql.end({ timeout: 5 });
});

describe.skipIf(!HAS_DB)("PATCH /api/orgs/[id] and the organisation-name mark", () => {
  it("the banner's Save (a rename) clears the mark and moves the slug", async () => {
    const org = await inventedOrg();
    const name = `Riverside Badminton ${randomUUID().slice(0, 6)}`;
    const res = await patch(org.id, { name });
    expect(res.status).toBe(200);
    const after = await stored(org.id);
    expect(after).toMatchObject({ name, name_unconfirmed: false });
    expect(after.slug).not.toBe(org.slug);
  });

  it("Keep clears the mark and changes nothing else", async () => {
    const org = await inventedOrg();
    const res = await patch(org.id, { keep_name: true });
    expect(res.status).toBe(200);
    expect(await stored(org.id)).toEqual({ name: org.name, slug: org.slug, name_unconfirmed: false });
  });

  it("a rename elsewhere clears it: Settings' one Save (name with About), and the same name saved again", async () => {
    const settings = await inventedOrg();
    expect((await patch(settings.id, { name: `Settings Club ${randomUUID().slice(0, 6)}`, about: "We play on Sundays." })).status).toBe(200);
    expect((await stored(settings.id)).name_unconfirmed).toBe(false);

    const same = await inventedOrg();
    expect((await patch(same.id, { name: same.name })).status).toBe(200);
    expect(await stored(same.id)).toEqual({ name: same.name, slug: same.slug, name_unconfirmed: false });
  });

  it("a save of anything else (the time zone) leaves the mark", async () => {
    const org = await inventedOrg();
    expect((await patch(org.id, { timezone: "Europe/London" })).status).toBe(200);
    expect((await stored(org.id)).name_unconfirmed).toBe(true);
  });

  it("Keep is only `keep_name: true` on its own: false, or Keep with a name, is refused and leaves the mark", async () => {
    const org = await inventedOrg();
    expect((await patch(org.id, { keep_name: false })).status).toBe(400);
    expect((await patch(org.id, { keep_name: true, name: "Riverside" })).status).toBe(400);
    expect(await stored(org.id)).toEqual({ name: org.name, slug: org.slug, name_unconfirmed: true });
  });
});
