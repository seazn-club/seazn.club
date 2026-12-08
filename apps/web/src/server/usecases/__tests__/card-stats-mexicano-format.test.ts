// W7a app PR B, staging check 2026-12-08: a mexicano is stored as an `americano` stage with `config.mode: "mexicano"`, and the division
// ledger's format line on the competition page read "Americano" for it. `listDivisionCardStats` now hands the line the kind it is SAID as
// (`stageLabelKind`): `mexicano` for a mexicano, the stage's own kind for everything else. The positive pair (an americano, a league) and the
// empty case (no stage) are pinned beside it.
//
// Real Postgres required; skipped without DATABASE_URL (CI runs them).
import { afterAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { sql } from "@/lib/db";
import { createCompetition } from "../competitions";
import { createDivision } from "../divisions";
import { listDivisionCardStats } from "../card-stats";
import { seedOrg } from "./_seed";

const HAS_DB = !!process.env.DATABASE_URL;

afterAll(async () => {
  if (!HAS_DB) return;
  const g = globalThis as { _sql?: { end(): Promise<void> } };
  const client = g._sql;
  g._sql = undefined;
  await client?.end();
});

describe.skipIf(!HAS_DB)("listDivisionCardStats — the format line of a mexicano division", () => {
  it("a mexicano reads `mexicano`; an americano, a league and a division with no stage read as they always did", async () => {
    const { auth } = await seedOrg("pro");
    const c = await createCompetition(auth, { ends_on: "2030-12-31", name: `Mexicano ${randomUUID().slice(0, 6)}`, visibility: "private", branding: {} });
    const division = async (name: string, stage: { kind: string; config: Record<string, unknown> } | null) => {
      const d = await createDivision(auth, c.id, { name, sport_key: "badminton", variant_key: "bwf", config: {} });
      if (stage !== null) {
        await sql`insert into stages (org_id, division_id, seq, kind, name, config)
                  values (${auth.orgId}, ${d.id}, 1, ${stage.kind}, ${name}, ${sql.json(stage.config as never)})`;
      }
      return d.id;
    };
    const want: [string, string[]][] = [
      [await division("Mexicano", { kind: "americano", config: { mode: "mexicano" } }), ["mexicano"]],
      [await division("Americano", { kind: "americano", config: { mode: "americano" } }), ["americano"]],
      [await division("Americano no mode", { kind: "americano", config: {} }), ["americano"]],
      [await division("League", { kind: "league", config: { mode: "mexicano" } }), ["league"]],
      [await division("Empty", null), []],
    ];

    const stats = await listDivisionCardStats(auth, c.id);
    let checked = 0;
    for (const [id, kinds] of want) {
      expect(stats.get(id)?.stage_kinds, id).toEqual(kinds);
      checked++;
    }
    expect(checked).toBe(5);
  });
});
