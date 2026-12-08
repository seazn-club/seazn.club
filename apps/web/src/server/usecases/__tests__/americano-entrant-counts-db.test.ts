// W7a app PR B, fix round 4: how many entrants a club and the public are told a division has. An americano or mexicano draw makes pair rows to seat its
// players; they are the session's, not entries, so no count holds them. Each count is read where its screen reads it, off rows the real doors wrote.
// Expected values: the scenario (8 players, and the entries made in the division beside them), never the code under test.
import { afterAll, describe, expect, it } from "vitest";
import { sql } from "@/lib/db";
import { readPublicCompetitionShell } from "@/server/public-site/data";
import { listCompetitionCardStats, listDivisionCardStats } from "../card-stats";
import { createDivision } from "../divisions";
import { createEntrants, patchEntrant } from "../entrants";
import { gettingStarted } from "../getting-started";
import { undoDivision } from "../history";
import { truthRig, type TruthRig } from "./_americano-truth-rig";
import { GENERIC_CONFIG } from "./_seed";

const HAS_DB = !!process.env.DATABASE_URL;

afterAll(async () => {
  if (!HAS_DB) return;
  const g = globalThis as { _sql?: { end(): Promise<void> } };
  const client = g._sql;
  g._sql = undefined;
  await client?.end();
});

/** A division of pairs people entered, beside the session: four, of which one has withdrawn. Nothing about it may change. */
async function pairsDivision(r: TruthRig): Promise<string> {
  const division = await createDivision(r.auth, r.competitionId, { name: "Doubles", slug: "doubles", sport_key: "generic", variant_key: "score", config: GENERIC_CONFIG } as never);
  const made = await createEntrants(r.auth, division.id, ["A", "B", "C", "D"].map((n, i) => ({ kind: "pair", display_name: `${n} & ${n}${n}`, seed: i + 1, members: [] })) as never);
  await patchEntrant(r.auth, made[3]!.id, { status: "withdrawn" } as never);
  return division.id;
}

async function counts(r: TruthRig, doubles: string) {
  const [org] = await sql<{ slug: string }[]>`select slug from organizations where id = ${r.auth.orgId}`;
  const [comp] = await sql<{ slug: string }[]>`select slug from competitions where id = ${r.competitionId}`;
  const cards = await listDivisionCardStats(r.auth, r.competitionId);
  const shell = await readPublicCompetitionShell(org!.slug, comp!.slug);
  const open = (id: string) => shell?.divisions.find((d) => d.id === id)?.entrant_count;
  const [listed] = await sql<{ entrant_count: number }[]>`select entrant_count from public_discovery_v where id = ${r.competitionId}`;
  return {
    "competition page": [cards.get(r.divisionId)?.entrants, cards.get(doubles)?.entrants],
    "public page": [open(r.divisionId), open(doubles)],
    "club home": (await listCompetitionCardStats(r.auth)).get(r.competitionId)?.entrants,
    "first steps": (await gettingStarted(r.auth, r.competitionId)).entrants.count,
    discovery: listed?.entrant_count,
  };
}

describe("the pairs a draw makes are in no entrant count", () => {
  for (const mode of ["americano", "mexicano"] as const) {
    it.skipIf(!HAS_DB)(`${mode}: eight players read as eight, drawn and after an Undo of the draw, and entered pairs count as before`, async () => {
      // differential: every pair the draw made is a registered row, so 8 players over 7 rounds on two courts read as up to 36.
      const r = await truthRig({ mode, players: 8, rounds: 7, start: false });
      const doubles = await pairsDivision(r);
      await sql`update users set email_verified = true where id = ${r.auth.userId}`;
      await sql`update competitions set visibility = 'public', discoverable = true, status = 'published' where id = ${r.competitionId}`;
      // Discovery lists a competition once a division is past setup; the doubles one is.
      await sql`update divisions set status = 'active' where id = ${doubles}`;
      const [{ rows }] = await sql<{ rows: number }[]>`select count(*)::int as rows from entrants where division_id = ${r.divisionId}`;
      expect(rows, "premise: the draw made pairs").toBeGreaterThan(8);
      const expected = { "competition page": [8, 3], "public page": [8, 3], "club home": 11, "first steps": 11, discovery: 11 };
      expect(await counts(r, doubles)).toEqual(expected);
      await undoDivision(r.auth, r.divisionId);
      expect(await counts(r, doubles), "the draw undone").toEqual(expected);
    }, 60_000);
  }
});
