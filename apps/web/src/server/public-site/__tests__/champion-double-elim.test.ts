// W6 app PR B, Task 5b (X-CH-9 <- RB6-C4; X-FR-8 <- RB6-R7): the public champion of a double elimination whose title is VACANT - both finalists out before
// the deciding match - reads `{ kind: "vacant" }` on the two public surfaces: the hub (`loadCompetitionHub`'s knockout view) and the live page's
// own input (`getPublicDivision` -> `divisionTitle`). The stage is brought there through the product's own doors (the Withdraw cascade and the bare
// status flip), never by writing the outcome: a rig that writes the double walkover proves the rig.
//
// The reading itself (`bracketTitleOf`) is Task 6's (it derives the champion from GF1's home seat today); this file asserts what a SPECTATOR sees for a
// vacant title only, on three shapes: reset on (the stored void reset sits behind a vacant GF1), reset off (GF1 feeds nothing), and an owed reset left
// vacant behind a GF1 the LB champion won. Task 6 adds the champion and joint shapes beside these.
//
// TO RUN (scoped):
//   cd <worktree>/apps/web && eval "$(~/.claude/skills/seazn-local-env/scripts/seazn-env.sh env --label <label>)" && \
//   npx vitest run --reporter=json --outputFile=<tmp>.json src/server/public-site/__tests__/champion-double-elim.test.ts
import { afterAll, describe, expect, it, vi } from "vitest";

vi.mock("next/cache", () => ({
  unstable_cache: (fn: (...args: unknown[]) => unknown) => fn,
  revalidateTag: vi.fn(),
}));

import { sql } from "@/lib/db";
import { declaredVariant, seedBracket } from "@/server/engine-db/__tests__/helpers/seed-bracket";
import { playBadminton, rowsOf, type FixtureRow } from "@/server/engine-db/__tests__/helpers/w2b-rig";
import { writeEntrantPatch } from "@/server/usecases/entrants";
import { withdrawEntrantCascade } from "@/server/usecases/withdrawal";
import { loadCompetitionHub } from "../competition-hub";
import { CompetitionHubDoc } from "../competition-hub-schema";
import { divisionTitle } from "../champion";
import { getPublicDivision } from "../data";

const HAS_DB = !!process.env.DATABASE_URL;
const dbIt = HAS_DB ? it : it.skip;

afterAll(async () => {
  if (!HAS_DB) return;
  const g = globalThis as { _sql?: { end(): Promise<void> } };
  const client = g._sql;
  g._sql = undefined;
  await client?.end();
});

const byKey = (rows: readonly FixtureRow[], key: string): FixtureRow => {
  const r = rows.find((x) => x.ext_key === key);
  if (r === undefined) throw new Error(`rig: no line ${key}`);
  return r;
};
const laneFinal = (rows: readonly FixtureRow[], prefix: "wb-" | "lb-"): FixtureRow =>
  [...rows.filter((r) => r.ext_key?.startsWith(prefix))].sort((a, b) => b.round_no - a.round_no || b.seq_in_round - a.seq_in_round)[0]!;

type Door = "withdraws" | "flip_then_withdraw";

/** A started badminton double elimination (n = 4) with every line before GF1 played, both finalists seated; `lbWonGf1`: GF1 decided for the LB champion. */
async function rig(opts: { reset: boolean; lbWonGf1: boolean }) {
  const s = await seedBracket({ sport: "badminton", variant: declaredVariant("badminton", "bwf"), stageKind: "double_elim", entrants: 4, stageConfig: { bracketReset: opts.reset } });
  for (let guard = 0; guard < 80; guard++) {
    const next = (await rowsOf(s.stageId)).find((r) => r.status === "scheduled" && r.home_entrant_id !== null && r.away_entrant_id !== null && r.ext_key !== "gf" && r.ext_key !== "gf-reset");
    if (next === undefined) break;
    await playBadminton(s.auth, next.id, true);
  }
  const rows = await rowsOf(s.stageId);
  const wb = laneFinal(rows, "wb-").outcome!.winner!;
  const lb = laneFinal(rows, "lb-").outcome!.winner!;
  if (opts.lbWonGf1) {
    const gf = byKey(rows, "gf");
    await playBadminton(s.auth, gf.id, gf.home_entrant_id === lb);
  }
  return { s, wb, lb };
}

const SHAPES = [
  { key: "reset on: the void reset behind a vacant GF1", reset: true, lbWonGf1: false, decidingKey: "gf", liveReads: false },
  { key: "reset off: GF1 feeds nothing", reset: false, lbWonGf1: false, decidingKey: "gf", liveReads: true },
  { key: "an owed reset left vacant behind a GF1 the LB champion won", reset: true, lbWonGf1: true, decidingKey: "gf-reset", liveReads: true },
] as const;

/** Both finalists out through one door, the stage's public slugs, and the deciding match as stored. */
async function vacate(shape: (typeof SHAPES)[number], door: Door, label: string) {
  const { s, wb, lb } = await rig(shape);
  if (door === "withdraws") await withdrawEntrantCascade(s.auth, wb, {});
  else await writeEntrantPatch(s.auth, wb, { status: "withdrawn" });
  await withdrawEntrantCascade(s.auth, lb, {});
  const deciding = byKey(await rowsOf(s.stageId), shape.decidingKey);
  expect([deciding.status, deciding.outcome], `${label}: premise - the deciding match is the departure double walkover`).toEqual(["forfeited", { kind: "double_walkover" }]);
  const [slugs] = await sql<{ org: string; comp: string; div: string }[]>`
    select o.slug as org, c.slug as comp, d.slug as div from divisions d
      join competitions c on c.id = d.competition_id join organizations o on o.id = d.org_id where d.id = ${s.divisionId}`;
  await sql`update competitions set visibility = 'public' where id = ${s.competitionId}`;
  return { s, deciding, slugs: slugs! };
}

describe("W6 T5b: the public title of a vacant double elimination (X-CH-9)", () => {
  dbIt("X-CH-9 a vacant grand final reads { kind: vacant } on the hub (3 shapes x 2 doors) and on the live page's input (the shapes its reader answers)", async () => {
    // differential: today GF1 is left open with both finalists out, so neither surface has a title to show (the final is still to be played).
    let hub = 0;
    let live = 0;
    for (const shape of SHAPES) {
      for (const door of ["withdraws", "flip_then_withdraw"] as const satisfies readonly Door[]) {
        const label = `${shape.key} / ${door}`;
        const { deciding, slugs } = await vacate(shape, door, label);

        // surface 1: the hub's knockout view
        const doc = (await loadCompetitionHub(slugs.org, slugs.comp))!;
        expect(CompetitionHubDoc.safeParse(doc).error?.issues ?? [], `${label}: the hub document parses`).toEqual([]);
        expect(doc.knockouts, `${label}: one knockout view`).toHaveLength(1);
        expect(doc.knockouts[0]!.title, `${label}: the hub's title`).toEqual({ kind: "vacant" });
        expect(doc.knockouts[0]!.championFixtureId, `${label}: the hub names the vacant match`).toBe(deciding.id);
        hub++;

        // surface 2: the live page's input (the division read the page hands `divisionTitle`)
        if (shape.liveReads) {
          const data = await getPublicDivision(slugs.org, slugs.comp, slugs.div);
          expect(data, `${label}: the public division reads`).not.toBeNull();
          expect(divisionTitle(data!.stages, data!.fixtures, data!.standings, data!.pools), `${label}: the live page's title`).toEqual({ kind: "vacant" });
          live++;
        }
      }
    }
    expect(hub, "hub reads asserted: 3 shapes x 2 doors").toBe(6);
    expect(live, "live-page reads asserted: the 2 shapes whose reader answers x 2 doors").toBe(4);
  }, 1_800_000);

  // KNOWN GAP, owed to Task 6 (recorded, not fixed here - `champion.ts` `bracketTitleOf` is Task 6's): the live page's reader withholds the title while a
  // later conditional final is "owed", and it reads "owed" from `winner === null || winner !== GF1's home seat`. A vacant GF1 has no winner, so the STORED VOID
  // reset behind it (which the hub filters out with `withoutVoidLines`, but `getPublicDivision` still carries) withholds the vacant title: `divisionTitle`
  // answers null. The expected value below is the right one, so the test is `.fails` until Task 6 reads the reset's stored form (`resetRowFormOrNull`)
  // instead of GF1's home seat; Task 6 removes `.fails`. The rig and premises are the same code as the passing test above, so a failure for any other
  // reason there is red there first.
  const dbItFails = HAS_DB ? it.fails : it.skip;
  dbItFails("X-CH-9 [Task 6] the live page's title over a vacant GF1 with the stored void reset behind it is { kind: vacant }", async () => {
    for (const door of ["withdraws", "flip_then_withdraw"] as const satisfies readonly Door[]) {
      const { slugs } = await vacate(SHAPES[0], door, `reset on / ${door}`);
      const data = (await getPublicDivision(slugs.org, slugs.comp, slugs.div))!;
      expect(divisionTitle(data.stages, data.fixtures, data.standings, data.pools), `reset on / ${door}: the live page's title`).toEqual({ kind: "vacant" });
    }
  }, 900_000);

  // The passing sibling of the `.fails` pin above (fix round 1, M1): the pin passes while ANY throw or null comes out of `getPublicDivision`, so this one
  // asserts what the live page's input holds TODAY - the division reads, it carries the vacant GF1 and the stage, and `divisionTitle` is null. The
  // `.fails` pin can then fail for exactly one reason. Task 6 flips both: it deletes this test and the `.fails` marker together.
  dbIt("X-CH-9 [Task 6] today: the live page's input reads the vacant GF1 and the stage, and its title is null (the gap the pin above names)", async () => {
    let reads = 0;
    for (const door of ["withdraws", "flip_then_withdraw"] as const satisfies readonly Door[]) {
      const label = `reset on / ${door}`;
      const { deciding, slugs } = await vacate(SHAPES[0], door, label);
      const data = await getPublicDivision(slugs.org, slugs.comp, slugs.div);
      expect(data, `${label}: the public division reads (not null)`).not.toBeNull();
      expect(data!.stages.some((s) => s.kind === "double_elim"), `${label}: it carries the double elimination`).toBe(true);
      const gf = data!.fixtures.find((f) => f.id === deciding.id);
      expect([gf?.status, gf?.outcome], `${label}: it carries the vacant GF1`).toEqual(["forfeited", { kind: "double_walkover" }]);
      expect(divisionTitle(data!.stages, data!.fixtures, data!.standings, data!.pools), `${label}: today the live page's title is withheld`).toBeNull();
      reads++;
    }
    expect(reads, "doors read").toBe(2);
  }, 900_000);

  dbIt("X-CH-9 the positive pair: one finalist out only is NOT vacant - the finalist still in is the champion on both surfaces", async () => {
    const { s, wb, lb } = await rig({ reset: true, lbWonGf1: false });
    await withdrawEntrantCascade(s.auth, wb, {});
    const [slugs] = await sql<{ org: string; comp: string; div: string }[]>`
      select o.slug as org, c.slug as comp, d.slug as div from divisions d
        join competitions c on c.id = d.competition_id join organizations o on o.id = d.org_id where d.id = ${s.divisionId}`;
    await sql`update competitions set visibility = 'public' where id = ${s.competitionId}`;
    const data = (await getPublicDivision(slugs!.org, slugs!.comp, slugs!.div))!;
    expect(divisionTitle(data.stages, data.fixtures, data.standings, data.pools)?.kind === "vacant", "a walkover over one finalist is no vacancy").toBe(false);
    const doc = (await loadCompetitionHub(slugs!.org, slugs!.comp))!;
    expect(doc.knockouts[0]!.title, "the hub: the finalist still in is champion").toEqual({ kind: "champion", champion: lb });
  }, 600_000);
});
