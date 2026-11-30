// W6 Task 14c (owner option C, public half): a stored VOID line has no public match page - `getPublicFixture` answers null (the page's `notFound()`, the
// same answer any unknown fixture gets), while the line's neighbours keep theirs. Driven through the REAL loader against Postgres, on the loaders scene's cup
// league (the shape is the stored one: `abandoned`, no outcome, both seats empty - `isStoredVoidLine`). Skipped without DATABASE_URL.
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("next/cache", () => ({
  unstable_cache: (fn: (...args: unknown[]) => unknown) => fn,
  revalidateTag: vi.fn(),
  revalidatePath: vi.fn(),
}));

import { sql } from "@/lib/db";
import { getPublicFixture } from "../data";
import { sceneFixtureIds, seedLoadersScene, type LoadersScene } from "./_public-loaders-scene";

const HAS_DB = !!process.env.DATABASE_URL;
let scene: LoadersScene;
let ids: string[];

beforeAll(async () => {
  if (!HAS_DB) return;
  scene = await seedLoadersScene();
  ids = await sceneFixtureIds(scene.cup.id);
}, 120_000);

afterAll(async () => {
  if (!HAS_DB) return;
  const g = globalThis as { _sql?: { end(): Promise<void> } };
  const client = g._sql;
  g._sql = undefined;
  await client?.end();
});

const page = (id: string) => getPublicFixture(scene.orgSlug, scene.compSlug, scene.cup.slug, id);

describe.skipIf(!HAS_DB)("W6 the public match page of a void line is not found", () => {
  it("W6 the sequence: a seated line has its page; made void it has none; its neighbour keeps its page; restored it is back", async () => {
    const [seated] = await sql<{ id: string; status: string; outcome: unknown; home_entrant_id: string; away_entrant_id: string }[]>`
      select id, status, outcome, home_entrant_id, away_entrant_id from fixtures
      where division_id = ${scene.cup.id} and home_entrant_id is not null and away_entrant_id is not null and status = 'scheduled' order by round_no, seq_in_round limit 1`;
    expect(seated, "premise: the cup holds a seated, scheduled line").toBeDefined();
    const neighbour = ids.find((id) => id !== seated!.id)!;
    expect(ids.length, "anti-vacuity: a division with more than one line").toBeGreaterThan(1);
    expect(await page(seated!.id), "positive pair: the seated line has a public page").not.toBeNull();

    await sql`update fixtures set status = 'abandoned', outcome = null, home_entrant_id = null, away_entrant_id = null where id = ${seated!.id}`;
    try {
      expect(await page(seated!.id), "the void line answers not found").toBeNull();
      expect(await page(neighbour), "its neighbour is untouched").not.toBeNull();
    } finally {
      await sql`update fixtures set status = ${seated!.status}, outcome = ${seated!.outcome as never}, home_entrant_id = ${seated!.home_entrant_id}, away_entrant_id = ${seated!.away_entrant_id} where id = ${seated!.id}`;
    }
    expect(await page(seated!.id), "restored: the page is back").not.toBeNull();
  }, 60_000);

  it("W6 an abandoned line that still holds its seats keeps its page (not void)", async () => {
    const [row] = await sql<{ id: string }[]>`
      select id from fixtures where division_id = ${scene.cup.id} and home_entrant_id is not null and away_entrant_id is not null and status = 'scheduled'
      order by round_no desc, seq_in_round desc limit 1`;
    await sql`update fixtures set status = 'abandoned' where id = ${row!.id}`;
    try {
      expect(await page(row!.id), "abandoned with seats is a recorded abandon, not a void line").not.toBeNull();
    } finally {
      await sql`update fixtures set status = 'scheduled' where id = ${row!.id}`;
    }
  }, 60_000);
});
