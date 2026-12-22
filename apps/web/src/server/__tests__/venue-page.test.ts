// Which venue an address opens. Sport: not applicable. Real Postgres required: skipped without DATABASE_URL.
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";

vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("not found");
  },
}));

import { sql } from "@/lib/db";
import type { AuthCtx } from "@/server/api-v1/auth";
import { archiveVenue, createCourt, createVenue } from "@/server/usecases/venues";
import { venueForPage } from "../venue-page";

const HAS_DB = !!process.env.DATABASE_URL;

describe.skipIf(!HAS_DB)("venueForPage", () => {
  const RUN = `vp-${randomUUID().slice(0, 8)}`;
  const orgs: string[] = [];
  const authFor = async (name: string): Promise<AuthCtx> => {
    const [{ id }] = await sql<{ id: string }[]>`insert into organizations (name, slug) values (${name}, ${name}) returning id`;
    orgs.push(id);
    return { orgId: id, via: "session", userId: null, role: "owner", keyId: null };
  };
  let ours: AuthCtx;
  let theirs: AuthCtx;
  beforeAll(async () => {
    ours = await authFor(`${RUN}-ours`);
    theirs = await authFor(`${RUN}-theirs`);
  });
  afterAll(async () => {
    // Courts first: their foreign key refuses.
    await sql`delete from courts where org_id = any(${orgs})`;
    await sql`delete from organizations where id = any(${orgs})`;
    await sql.end();
  });

  it("opens the organisation's own venue, archived or not", async () => {
    const venue = await createVenue(ours, { name: "Hall", address: null, sort: 0 });
    await createCourt(ours, venue.id, { name: "Court 1", sort: 0, tags: [] });
    expect((await venueForPage(ours, venue.id)).courts.map((c) => c.name)).toEqual(["Court 1"]);
    await archiveVenue(ours, venue.id);
    expect((await venueForPage(ours, venue.id)).archived_at).not.toBeNull();
  });

  it("finds nothing at an address that is not an id, at an unknown id, and at another organisation's venue", async () => {
    const foreign = await createVenue(theirs, { name: "Hall", address: null, sort: 0 });
    const addresses = ["duplicates", "", randomUUID(), foreign.id];
    for (const id of addresses) await expect(venueForPage(ours, id), id).rejects.toThrow("not found");
    expect(addresses).toHaveLength(4);
    expect((await venueForPage(theirs, foreign.id)).id).toBe(foreign.id);
  });
});
