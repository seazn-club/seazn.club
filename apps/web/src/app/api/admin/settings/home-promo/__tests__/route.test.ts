// The home page promotion from the superadmin's write to the page's read, over a real Postgres (skipped without DATABASE_URL). Only the
// superadmin guard is replaced; with no REDIS_URL the cache misses, so every read is the row.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { AuthError } from "@/lib/errors";
import { sql } from "@/lib/db";
import type { HomePromo } from "@/lib/home-promo";

const requireSuperadmin = vi.hoisted(() => vi.fn<() => Promise<{ id: string }>>());
vi.mock("@/lib/admin", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/admin")>()), requireSuperadmin }));

import { readHomePromo } from "@/lib/home-promo-settings";
import { PUT } from "../route";

const put = (body: unknown) => PUT(new Request("http://test/api/admin/settings/home-promo", { method: "PUT", body: JSON.stringify(body) }));
const promo: HomePromo = {
  on: true,
  link: "/pilot",
  endsAt: "2027-01-31T23:59:00.000Z",
  tag: { en: "Offer", fr: "", es: "", nl: "" },
  message: { en: "Two for one", fr: "", es: "", nl: "" },
};

describe.skipIf(!process.env.DATABASE_URL)("PUT /api/admin/settings/home-promo", () => {
  let actor: string;
  let kept: { value: unknown } | undefined;

  beforeAll(async () => {
    [kept] = await sql<{ value: unknown }[]>`select value from platform_settings where key = 'home_promo'`;
    // The staff log is a hash chain, so its rows and the user they name stay (as in discount-settings.test.ts).
    const [row] = await sql<{ id: string }[]>`
      insert into users (email, display_name, email_verified) values (${`promo-staff-${randomUUID()}@test.local`}, 'Promo Staff', true) returning id`;
    actor = row!.id;
  });
  beforeEach(async () => {
    requireSuperadmin.mockReset().mockImplementation(async () => ({ id: actor }));
    await sql`delete from platform_settings where key = 'home_promo'`;
  });
  afterAll(async () => {
    await sql`delete from platform_settings where key = 'home_promo'`;
    if (kept) await sql`insert into platform_settings (key, value) values ('home_promo', ${sql.json(kept.value as never)})`;
  });

  it("stores what a superadmin saves, and refuses anyone else", async () => {
    expect((await put(promo)).status).toBe(200);
    expect(await readHomePromo()).toEqual(promo);

    requireSuperadmin.mockRejectedValueOnce(new AuthError("Superadmin access required"));
    expect((await put({ ...promo, on: false })).status).toBe(401);
    expect(await readHomePromo()).toEqual(promo);
  });
});
