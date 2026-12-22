// The home page promotion from the superadmin's write to the visitor's read, over a real Postgres (skipped without DATABASE_URL). Only the
// superadmin guard is replaced; with no REDIS_URL the cache misses, so every read is the row.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { AuthError } from "@/lib/errors";
import { sql } from "@/lib/db";
import type { HomePromo } from "@/lib/home-promo";

const requireSuperadmin = vi.hoisted(() => vi.fn<() => Promise<{ id: string }>>());
vi.mock("@/lib/admin", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/admin")>()), requireSuperadmin }));

import { homePromoPill } from "@/lib/home-promo";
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
const seen = async (now: string) => homePromoPill(await readHomePromo(), "en", new Date(now));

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

  it("is off until a superadmin saves it, shows until its end, hides after it, and is in the staff log", async () => {
    expect(await readHomePromo()).toBeNull();
    expect(await seen("2027-01-01T00:00:00Z")).toBeNull();

    expect((await put(promo)).status).toBe(200);
    expect(await readHomePromo()).toEqual(promo);
    expect(await seen("2027-01-01T00:00:00Z")).toEqual({ tag: "Offer", message: "Two for one", href: "/en/pilot" });
    expect(await seen("2027-02-01T00:00:00Z")).toBeNull();

    expect((await put({ ...promo, on: false })).status).toBe(200);
    expect(await seen("2027-01-01T00:00:00Z")).toBeNull();

    const log = await sql<{ detail: unknown }[]>`
      select detail from staff_audit_log where actor_id = ${actor} and action = 'home_promo_set' and target_id = 'home_promo' order by created_at`;
    expect(log.map((r) => r.detail)).toEqual([promo, { ...promo, on: false }]);
  });

  it("refuses a script link and a caller who is not a superadmin, and stores neither", async () => {
    const refused = await put({ ...promo, link: "javascript:alert(1)" });
    expect(refused.status).toBe(422);
    expect(((await refused.json()) as { error: string }).error).toContain("https://");
    requireSuperadmin.mockRejectedValueOnce(new AuthError("Superadmin access required"));
    expect((await put(promo)).status).toBe(401);
    expect(await readHomePromo()).toBeNull();
  });
});
