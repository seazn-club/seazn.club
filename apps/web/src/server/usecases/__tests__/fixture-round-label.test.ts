// P2 #8/#210: the match page's header said "Round 2" for a knockout final while the stage card's bar said "Final". The page's read
// (`fixtureRoundLabelOf`) through a REAL generated knockout: the stage's own rows, read from the match, named by its place. The words
// are the dictionaries' (en and nl, two locales whose role words differ); the positions a four-entrant single elimination with a
// third-place match has (two semi-finals, then the final and the third-place match in the last round). A league match reads
// nothing (null: the console says "Round N" itself). Single sport (generic): the role is the stage's, not the sport's.
import { afterAll, describe, expect, it } from "vitest";
import { sql } from "@/lib/db";
import { createCompetition } from "../competitions";
import { createDivision } from "../divisions";
import { createEntrants } from "../entrants";
import { createStages, generateStageFixtures } from "../stages";
import { fixtureRoundLabelOf } from "../fixture-round-label";
import { seedBracket } from "../../engine-db/__tests__/helpers/seed-bracket";
import { GENERIC_CONFIG, seedOrg } from "./_seed";
import { msgFor } from "@/lib/messages-i18n";
import type { MessageKey } from "@/lib/messages";

const HAS_DB = !!process.env.DATABASE_URL;

afterAll(async () => {
  if (!HAS_DB) return;
  const globalForDb = globalThis as { _sql?: { end(): Promise<void> } };
  const client = globalForDb._sql;
  globalForDb._sql = undefined;
  await client?.end();
});

async function seedStage(kind: "knockout" | "league", config: Record<string, unknown>) {
  const { auth } = await seedOrg("pro");
  const comp = await createCompetition(auth, { ends_on: "2030-12-31", name: "P2 round label", visibility: "private", branding: {} });
  const division = await createDivision(auth, comp.id, { name: "Open", slug: "open", sport_key: "generic", variant_key: "score", config: GENERIC_CONFIG });
  await createEntrants(
    auth,
    division.id,
    Array.from({ length: 4 }, (_, i) => ({ kind: "individual" as const, display_name: `Entrant ${i + 1}`, seed: i + 1, members: [] })),
  );
  const [stage] = await createStages(auth, division.id, { seq: 1, kind, name: kind, config });
  await generateStageFixtures(auth, stage!.id);
  const rows = await sql<{ id: string; round_no: number; is_final: boolean; third_place: boolean }[]>`
    select id, round_no, is_final, third_place from fixtures where stage_id = ${stage!.id} order by round_no, seq_in_round`;
  return { auth, rows };
}

describe.skipIf(!HAS_DB)("fixtureRoundLabelOf (P2 #8/#210)", () => {
  it("a knockout's matches say their role, in each locale; a league's read nothing", async () => {
    const { auth, rows } = await seedStage("knockout", { thirdPlace: true });
    const last = Math.max(...rows.map((r) => r.round_no));
    let checked = 0;
    for (const locale of ["en", "nl"] as const) {
      const m = (key: MessageKey, vars?: Record<string, string | number>) => msgFor(locale, key, vars);
      for (const r of rows) {
        const want = r.third_place ? m("bracket.round.thirdPlace") : r.is_final ? m("bracket.round.final") : m("bracket.round.semi");
        const got = await fixtureRoundLabelOf(auth, r.id, "knockout", m);
        expect(got, `${locale} round ${r.round_no}`).toBe(want);
        expect(got, `${locale}: not the round number`).not.toBe(m("schedule.round", { n: r.round_no }));
        checked++;
      }
    }
    // Premise: the generator made the four-entrant shape (2 semis + final + third place), so every role above was met.
    expect(rows.filter((r) => r.round_no === last).map((r) => (r.is_final ? "F" : r.third_place ? "3" : "?")).sort()).toEqual(["3", "F"]);
    expect(checked).toBe(rows.length * 2);
    expect(checked).toBeGreaterThanOrEqual(8);

    const league = await seedStage("league", {});
    expect(league.rows.length, "premise: the league has matches").toBeGreaterThan(0);
    expect(await fixtureRoundLabelOf(league.auth, league.rows[0]!.id, "league", (k, v) => msgFor("en", k, v))).toBeNull();
  });

  it("a ladder's match is a challenge, whatever its number", async () => {
    const { auth, fixtureIds } = await seedBracket({ sport: "generic", variant: "score", stageKind: "ladder", entrants: 2 });
    expect(await fixtureRoundLabelOf(auth, fixtureIds[0]!, "ladder", (k, v) => msgFor("en", k, v))).toBe(msgFor("en", "schedule.challenge"));
  });
});
