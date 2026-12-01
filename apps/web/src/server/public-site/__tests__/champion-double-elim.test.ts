// W6 app PR B, Tasks 5b + 6 (X-CH-9 <- RB6-C2, C4, C5; X-DE-11 <- RB6-G6, G11; X-FR-8 <- RB6-R7): the public champion of a double elimination reads the reset row
// AS STORED (`resetRowFormOrNull`, written by `settleReset`), never GF1's home seat (RB6-D6). Two public surfaces are read for every shape: the hub
// (`loadCompetitionHub`'s knockout view) and the live page's own input (`getPublicDivision` -> `divisionTitle`, which is what the live page, its OG card and
// the hub's Table tab crown from). The stages are brought to each shape through the product's own doors (Withdraw, the bare status flip, Reinstate, a take-back,
// the scorer's writes), never by writing the outcome - except where NO door exists yet, and then the rig says so: joint winners on a double elimination (Task 8
// opens that door; the row a joint ruling stores is `status = decided, outcome = null, joint_winners_at = now()`) and the swap of GF1's two seats (nothing in the
// product seats the WB champion away, and no API or door can: it is reachable only by a hand edit of the row, done here by SQL; the rule must not care).
//
// EXPECTED VALUES. Whether the reset is owed is the rulebook's `resetOwedRB6` (packages/reference), and the title each shape wears is the rulebook's `DoubleElimTitle`
// projected onto the public wire shape; who the finalists are is read off the stored outcomes of the two lanes' last lines BEFORE the step under test.
//
// TO RUN (scoped):
//   cd <worktree>/apps/web && eval "$(~/.claude/skills/seazn-local-env/scripts/seazn-env.sh env --label <label>)" && \
//   npx vitest run --reporter=json --outputFile=<tmp>.json src/server/public-site/__tests__/champion-double-elim.test.ts
import { afterAll, describe, expect, it, vi } from "vitest";

vi.mock("next/cache", () => ({
  unstable_cache: (fn: (...args: unknown[]) => unknown) => fn,
  revalidateTag: vi.fn(),
}));

import { randomUUID } from "node:crypto";
import { builtinModules } from "@seazn/engine/sports";
import { forEachSportAsync } from "@seazn/engine/testkit";
import { sql, withTenant } from "@/lib/db";
import { resetRowFormOrNull, RESET_EXT_KEY } from "@/lib/reset-row";
import { settleReset } from "@/server/engine-db/competition/reset-row";
import { declaredVariant, legacyAbandon, seedBracket, type SeededBracket } from "@/server/engine-db/__tests__/helpers/seed-bracket";
import { fixtureRow, playBadminton, post, rowsOf, type FixtureRow } from "@/server/engine-db/__tests__/helpers/w2b-rig";
import { CreateStage } from "@/server/api-v1/schemas";
import { createCompetition } from "@/server/usecases/competitions";
import { createDivision } from "@/server/usecases/divisions";
import { createEntrants, patchEntrant, writeEntrantPatch } from "@/server/usecases/entrants";
import { startDivision } from "@/server/usecases/schedule";
import { completeStage, createStages, generateStageFixtures, getSeedProposal } from "@/server/usecases/stages";
import { confirmResolvingTies } from "@/server/usecases/__tests__/_confirm-with-ties";
import { seedOrg } from "@/server/usecases/__tests__/_seed";
import { withdrawEntrantCascade } from "@/server/usecases/withdrawal";
import { resetOwedRB6, type DoubleElimTitle, type Gf1State } from "../../../../../../packages/reference/src/index.ts";
import { loadCompetitionHub } from "../competition-hub";
import { CompetitionHubDoc } from "../competition-hub-schema";
import { divisionTitle, titleEntrantIds, type DivisionTitle } from "../champion";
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

/** A started badminton double elimination (n = 4 unless said) with every line before GF1 played, both finalists seated. `lbWonGf1`: GF1 decided for the LB
 *  champion. `swap`: GF1's two seats are swapped BEFORE it is played, so the WB champion sits AWAY - the generator never seats it so and no API or door
 *  can, only a hand edit of the row (done here by SQL); the rule under test reads the stored reset row and must not care which seat is home (RB6-D6). */
async function rig(opts: { reset: boolean; lbWonGf1: boolean; n?: number; swap?: boolean }) {
  const s = await seedBracket({ sport: "badminton", variant: declaredVariant("badminton", "bwf"), stageKind: "double_elim", entrants: opts.n ?? 4, stageConfig: { bracketReset: opts.reset } });
  await playLines(s, notGfOrReset);
  const rows = await rowsOf(s.stageId);
  const wb = laneFinal(rows, "wb-").outcome!.winner!;
  const lb = laneFinal(rows, "lb-").outcome!.winner!;
  if (opts.swap === true) await swapGf1Seats(s);
  if (opts.lbWonGf1) await decideGf1(s, lb);
  return { s, wb, lb };
}

const notGfOrReset = (r: FixtureRow) => r.ext_key !== "gf" && r.ext_key !== RESET_EXT_KEY;

/** Play every seated, scheduled line `pick` accepts (home side wins) until none is left. */
async function playLines(s: SeededBracket, pick: (r: FixtureRow) => boolean): Promise<void> {
  for (let guard = 0; guard < 80; guard++) {
    const next = (await rowsOf(s.stageId)).find((r) => r.status === "scheduled" && r.home_entrant_id !== null && r.away_entrant_id !== null && pick(r));
    if (next === undefined) return;
    await playBadminton(s.auth, next.id, true);
  }
  throw new Error("rig: the bracket did not finish in 80 lines");
}

/** Decide GF1 by play for `target`, found by identity - never by which seat is home. */
async function decideGf1(s: SeededBracket, target: string): Promise<void> {
  const gf = byKey(await rowsOf(s.stageId), "gf");
  await playBadminton(s.auth, gf.id, gf.home_entrant_id === target);
}

async function swapGf1Seats(s: SeededBracket): Promise<void> {
  const gf = byKey(await rowsOf(s.stageId), "gf");
  await sql`
    update fixtures set home_entrant_id = away_entrant_id, away_entrant_id = home_entrant_id,
                        home_slot_label = away_slot_label, away_slot_label = home_slot_label
     where id = ${gf.id}`;
  const after = byKey(await rowsOf(s.stageId), "gf");
  expect([after.home_entrant_id, after.away_entrant_id], "rig: GF1's seats are swapped").toEqual([gf.away_entrant_id, gf.home_entrant_id]);
}

/** A STARTED badminton division of 4 holding a LEAGUE (seq 1) that feeds a double elimination with the reset on (seq 2, `timing: setup`, all four qualify): the one
 *  shape in which the hub's Table tab flags the champion, because `competition-hub.ts` crowns it from `divisionTitle` over the UNSTRIPPED fixtures and then skips
 *  every bracket stage's table - so the flag lands on the FEEDER league's rows. The league is played (home side wins) and completed, the seed proposal confirmed,
 *  and the double elimination is then brought to GF1 as `rig` does (`swap`: the WB champion AWAY, by a hand edit of the row; `lbWonGf1`: the LB champion wins it). */
async function leagueFedRig(opts: { swap?: boolean; lbWonGf1?: boolean }) {
  const { auth } = await seedOrg("pro");
  const slug = randomUUID().slice(0, 6);
  const comp = await createCompetition(auth, { ends_on: "2030-12-31", name: "W6 T6 " + slug, visibility: "public", branding: {} });
  const division = await createDivision(auth, comp.id, { name: "Open", slug: "open-" + slug, sport_key: "badminton", variant_key: declaredVariant("badminton", "bwf"), config: {} });
  await createEntrants(auth, division.id, Array.from({ length: 4 }, (_, i) => ({ kind: "individual" as const, display_name: `L${i + 1}`, seed: i + 1, members: [] })));
  const [league] = await createStages(auth, division.id, CreateStage.parse({ seq: 1, kind: "league", name: "League", config: {}, progression: null }));
  const [de] = await createStages(
    auth,
    division.id,
    CreateStage.parse({
      seq: 2,
      kind: "double_elim",
      name: "Double",
      config: { bracketReset: true },
      progression: { timing: "setup", placement: "rank_order", sources: [{ stage: "previous", take: [{ kind: "rankRange", from: 1, to: 4 }] }] },
    }),
  );
  await generateStageFixtures(auth, league!.id);
  await startDivision(auth, division.id);
  await generateStageFixtures(auth, de!.id);
  const s: SeededBracket = { auth, competitionId: comp.id, divisionId: division.id, stageId: de!.id, fixtureIds: [] };
  // the league: every line played, the home side winning, then completed - which writes its table and offers the seed proposal
  await playLines({ ...s, stageId: league!.id }, () => true);
  expect((await completeStage(auth, league!.id)).completed, "rig: the league completed").toBe(true);
  const proposal = await getSeedProposal(auth, de!.id);
  expect(proposal?.status, "rig: the double elimination's seed proposal is a draft").toBe("draft");
  await confirmResolvingTies(auth, de!.id, proposal!.id);
  await playLines(s, notGfOrReset);
  const rows = await rowsOf(s.stageId);
  const wb = laneFinal(rows, "wb-").outcome!.winner!;
  const lb = laneFinal(rows, "lb-").outcome!.winner!;
  if (opts.swap === true) await swapGf1Seats(s);
  if (opts.lbWonGf1 === true) await decideGf1(s, lb);
  return { s, wb, lb };
}

/** Take back every live event of a line, newest first (the console's Take back, repeated). */
async function undoAll(s: SeededBracket, fixtureId: string): Promise<void> {
  for (let guard = 0; guard < 20; guard++) {
    const [last] = await sql<{ id: string }[]>`
      select e.id from score_events e
       where e.fixture_id = ${fixtureId} and e.type <> 'core.void'
         and not exists (select 1 from score_events v where v.fixture_id = e.fixture_id and v.voids_event_id = e.id)
       order by e.seq desc limit 1`;
    if (last === undefined) return;
    await post(s.auth, fixtureId, "core.void", { event_id: last.id });
  }
  throw new Error("rig: could not take back the line");
}

/** n = 8: everything is played except the WB final and the last two LB rounds; the WB final is a recorded double walkover (RB6-F7); then the LB's last
 *  played line is decided and the resolver settles the LB final and GF1 by byes in that write's transaction: GF1 holds ONE seat and no loser. */
async function wbFinalDoubleWalkoverThenPlayOut(s: SeededBracket): Promise<void> {
  const rows = await rowsOf(s.stageId);
  const wbFinal = laneFinal(rows, "wb-");
  const lbLast = laneFinal(rows, "lb-");
  const early = (r: FixtureRow) =>
    notGfOrReset(r) && r.id !== wbFinal.id && !(r.ext_key!.startsWith("lb-") && r.round_no >= lbLast.round_no - 1) && !(r.ext_key!.startsWith("wb-") && r.round_no >= wbFinal.round_no);
  await playLines(s, early);
  const seated = await fixtureRow(wbFinal.id);
  expect([seated.home_entrant_id !== null, seated.away_entrant_id !== null], "rig: the WB final is seated").toEqual([true, true]);
  await post(s.auth, wbFinal.id, "core.forfeit", { by: "both", reason: "walkover" });
  await playLines(s, notGfOrReset);
}

/** A stage's public slugs, made readable by the public (a competition is private until it says otherwise). */
async function publicSlugs(s: SeededBracket): Promise<{ org: string; comp: string; div: string }> {
  const [slugs] = await sql<{ org: string; comp: string; div: string }[]>`
    select o.slug as org, c.slug as comp, d.slug as div from divisions d
      join competitions c on c.id = d.competition_id join organizations o on o.id = d.org_id where d.id = ${s.divisionId}`;
  await sql`update competitions set visibility = 'public' where id = ${s.competitionId}`;
  return slugs!;
}

/** What the two public surfaces answer for the stage right now. `live`: `divisionTitle` over the division read the live page, its OG card and the hub's Table
 *  tab hand it; `hub`: the hub's knockout view of the same stage (the title it carries and the fixture that crowned it). */
async function surfaces(slugs: { org: string; comp: string; div: string }, label: string) {
  const data = await getPublicDivision(slugs.org, slugs.comp, slugs.div);
  expect(data, `${label}: the public division reads`).not.toBeNull();
  const live = divisionTitle(data!.stages, data!.fixtures, data!.standings, data!.pools);
  const doc = (await loadCompetitionHub(slugs.org, slugs.comp))!;
  expect(CompetitionHubDoc.safeParse(doc).error?.issues ?? [], `${label}: the hub document parses`).toEqual([]);
  expect(doc.knockouts, `${label}: one knockout view`).toHaveLength(1);
  return { live, hub: doc.knockouts[0]!.title, hubFixtureId: doc.knockouts[0]!.championFixtureId };
}

/** The rulebook's title (`DoubleElimTitle`) as the public wire shape: a champion, joint winners (order is the seats', so compared sorted), or a vacancy. */
const wire = (t: DoubleElimTitle): DivisionTitle =>
  t.kind === "champion" ? { kind: "champion", champion: t.champion } : t.kind === "joint" ? { kind: "joint", winners: [...t.winners].sort() as [string, string] } : { kind: "vacant" };
const sorted = (t: DivisionTitle | null): DivisionTitle | null => (t?.kind === "joint" ? { kind: "joint", winners: [...t.winners].sort() as [string, string] } : t);

/** Read both surfaces and assert each answers `want` (null: no title yet). Returns how many titles were read and asserted. */
async function expectTitle(slugs: { org: string; comp: string; div: string }, want: DivisionTitle | null, label: string, wantFixtureId?: string): Promise<number> {
  const got = await surfaces(slugs, label);
  expect(sorted(got.live), `${label}: the live page's title`).toEqual(want);
  expect(sorted(got.hub), `${label}: the hub's title`).toEqual(want);
  if (want === null) expect(got.hubFixtureId, `${label}: the hub names no deciding match while the title is withheld`).toBeNull();
  else if (wantFixtureId !== undefined) expect(got.hubFixtureId, `${label}: the hub names the deciding match`).toBe(wantFixtureId);
  return 2;
}

const resetOf = async (stageId: string) => byKey(await rowsOf(stageId), RESET_EXT_KEY);
const formOfRow = (r: FixtureRow) => resetRowFormOrNull({ status: r.status, outcome: r.outcome, home_entrant_id: r.home_entrant_id, away_entrant_id: r.away_entrant_id });
/** The stored form the rulebook calls for behind a GF1 in `state` (the reset is OWED, both finalists seated, exactly when `resetOwedRB6` says so; else the stored void). */
const oracleForm = (state: Gf1State): "owed" | "not_owed" => (resetOwedRB6("reset_if_needed", state) ? "owed" : "not_owed");

describe("X-CH-9: the public title of a double elimination reads the STORED reset (T5b + T6)", () => {
  // The vacant shapes of Task 5b, brought about by the real doors: both finalists out through the Withdraw cascade, or the bare status flip then the cascade.
  const VACANT_SHAPES = [
    { key: "reset on: the void reset behind a vacant GF1", reset: true, lbWonGf1: false, decidingKey: "gf" },
    { key: "reset off: GF1 feeds nothing", reset: false, lbWonGf1: false, decidingKey: "gf" },
    { key: "an owed reset left vacant behind a GF1 the LB champion won", reset: true, lbWonGf1: true, decidingKey: "gf-reset" },
  ] as const;

  /** Both finalists out through one door, the stage's public slugs, and the deciding match as stored. */
  async function vacate(shape: (typeof VACANT_SHAPES)[number], door: Door, label: string) {
    const { s, wb, lb } = await rig(shape);
    if (door === "withdraws") await withdrawEntrantCascade(s.auth, wb, {});
    else await writeEntrantPatch(s.auth, wb, { status: "withdrawn" });
    await withdrawEntrantCascade(s.auth, lb, {});
    const deciding = byKey(await rowsOf(s.stageId), shape.decidingKey);
    expect([deciding.status, deciding.outcome], `${label}: premise - the deciding match is the departure double walkover`).toEqual(["forfeited", { kind: "double_walkover" }]);
    return { s, wb, lb, deciding, slugs: await publicSlugs(s) };
  }

  dbIt("X-CH-9 a vacant grand final reads { kind: vacant } on the hub AND on the live page's input (3 shapes x 2 doors x 2 surfaces)", async () => {
    // differential: before Task 5b GF1 was left open with both finalists out, so neither surface had a title; before Task 6 the live page's input still read
    // null on the first shape (the stored void reset behind a vacant GF1 was "owed" because a vacant GF1 has no winner).
    let reads = 0;
    for (const shape of VACANT_SHAPES) {
      for (const door of ["withdraws", "flip_then_withdraw"] as const satisfies readonly Door[]) {
        const label = `${shape.key} / ${door}`;
        const { deciding, slugs, wb, lb } = await vacate(shape, door, label);
        // the vacant title the rulebook declares for these two finalists (RB6-C4): 2nd place shared, nobody first
        reads += await expectTitle(slugs, wire({ kind: "vacant", finalists: [wb, lb] }), label, deciding.id);
      }
    }
    expect(reads, "titles read and asserted: 3 shapes x 2 doors x 2 surfaces").toBe(12);
  }, 1_800_000);

  dbIt("X-CH-9 the live page's input over a vacant GF1 carries the stage and the double walkover, and its title is { kind: vacant } (the read the former pin stood on)", async () => {
    let reads = 0;
    for (const door of ["withdraws", "flip_then_withdraw"] as const satisfies readonly Door[]) {
      const label = `reset on / ${door}`;
      const { deciding, slugs } = await vacate(VACANT_SHAPES[0], door, label);
      const data = await getPublicDivision(slugs.org, slugs.comp, slugs.div);
      expect(data, `${label}: the public division reads (not null)`).not.toBeNull();
      expect(data!.stages.some((st) => st.kind === "double_elim"), `${label}: it carries the double elimination`).toBe(true);
      const gf = data!.fixtures.find((f) => f.id === deciding.id);
      expect([gf?.status, gf?.outcome], `${label}: it carries the vacant GF1`).toEqual(["forfeited", { kind: "double_walkover" }]);
      const reset = data!.fixtures.find((f) => f.ext_key === RESET_EXT_KEY);
      expect([reset?.status, reset?.outcome, reset?.home_entrant_id, reset?.away_entrant_id], `${label}: and the stored void reset behind it`).toEqual(["abandoned", null, null, null]);
      expect(divisionTitle(data!.stages, data!.fixtures, data!.standings, data!.pools), `${label}: the live page's title`).toEqual({ kind: "vacant" });
      reads++;
    }
    expect(reads, "doors read").toBe(2);
  }, 900_000);

  dbIt("X-CH-9 the positive pair: one finalist out only is NOT vacant - the finalist still in is the champion on BOTH surfaces", async () => {
    // regression guard: this one crowns on the hub today (the hub strips the void line), but the live page withheld it (the reset behind a walkover GF1 read "owed"
    // from GF1's seats); the weaker form of this test (`kind !== vacant`) passed on a null.
    const { s, wb, lb } = await rig({ reset: true, lbWonGf1: false });
    await withdrawEntrantCascade(s.auth, wb, {});
    const slugs = await publicSlugs(s);
    expect(await expectTitle(slugs, wire({ kind: "champion", champion: lb, runnerUp: wb }), "one finalist out"), "titles read").toBe(2);
  }, 600_000);

  // ─── the four not-owed shapes the brief names, on both surfaces ─────────────────────────────────────────────────────

  dbIt("X-CH-9 the public title in each not-owed shape (joint, vacant, GF1 with no loser, a walkover over an out WB champion): 2 surfaces x 4 shapes = 8 titles", async () => {
    // differential (first three): today the live page's title is withheld while the reset row is unsettled - the stored void reads "owed" off GF1's seats
    // regression guard (the fourth): the hub crowns it today (the void line is stripped before the title is read); the LIVE page read it as owed because the
    // winner (the LB champion) is not GF1's home seat, so with the reset stored void the old reading withheld it for good.
    let reads = 0;
    const checked: Gf1State[] = [];
    const forms: string[] = [];

    // 1. joint winners on GF1: rigged (no door until Task 8) - the row a joint ruling stores - then the writer settles the reset
    {
      const { s, wb, lb } = await rig({ reset: true, lbWonGf1: false });
      const gf = byKey(await rowsOf(s.stageId), "gf");
      await sql`update fixtures set status = 'decided', outcome = null, joint_winners_at = now() where id = ${gf.id}`;
      await withTenant(s.auth.orgId, (tx) => settleReset(tx, s.stageId));
      expect(formOfRow(await resetOf(s.stageId)), "joint: the stored reset is the form the rulebook calls for").toBe(oracleForm("joint"));
      forms.push(oracleForm("joint"));
      reads += await expectTitle(await publicSlugs(s), wire({ kind: "joint", winners: [wb, lb] }), "joint winners on GF1 [rigged: Task 8 opens the door]", gf.id);
      checked.push("joint");
    }
    // 2. a vacant GF1, written by the real withdrawal door (Task 5b)
    {
      const { s, wb, lb } = await rig({ reset: true, lbWonGf1: false });
      await withdrawEntrantCascade(s.auth, wb, {});
      await withdrawEntrantCascade(s.auth, lb, {});
      const gf = byKey(await rowsOf(s.stageId), "gf");
      expect([gf.status, gf.outcome], "vacant: premise - the departure double walkover").toEqual(["forfeited", { kind: "double_walkover" }]);
      expect(formOfRow(await resetOf(s.stageId)), "vacant: the stored reset is the form the rulebook calls for").toBe(oracleForm("vacant"));
      forms.push(oracleForm("vacant"));
      reads += await expectTitle(await publicSlugs(s), wire({ kind: "vacant", finalists: [wb, lb] }), "a vacant GF1 (the Withdraw door)", gf.id);
      checked.push("vacant");
    }
    // 3. GF1 with no loser after a WB-final double walkover: the LB champion, unopposed
    {
      const s = await seedBracket({ sport: "badminton", variant: declaredVariant("badminton", "bwf"), stageKind: "double_elim", entrants: 8, stageConfig: { bracketReset: true } });
      await wbFinalDoubleWalkoverThenPlayOut(s);
      const gf = byKey(await rowsOf(s.stageId), "gf");
      expect([gf.status, gf.outcome?.kind, gf.outcome?.reason], "bye: premise - GF1 was settled by the resolver as a bye").toEqual(["forfeited", "award", "bye"]);
      const seated = [gf.home_entrant_id, gf.away_entrant_id].filter((x): x is string => x !== null);
      expect(seated, "bye: GF1 holds ONE seat - the LB champion, nobody to lose it").toHaveLength(1);
      expect(gf.outcome?.winner, "bye: the stored winner is that seat").toBe(seated[0]);
      expect(formOfRow(await resetOf(s.stageId)), "bye: the stored reset is the form the rulebook calls for").toBe(oracleForm("bye_no_wb_champion"));
      forms.push(oracleForm("bye_no_wb_champion"));
      reads += await expectTitle(await publicSlugs(s), wire({ kind: "champion", champion: seated[0]!, runnerUp: null }), "GF1 with no loser (a WB-final double walkover)", gf.id);
      checked.push("bye_no_wb_champion");
    }
    // 4. a GF1 walkover over an out WB champion: the LB champion
    {
      const { s, wb, lb } = await rig({ reset: true, lbWonGf1: false });
      await withdrawEntrantCascade(s.auth, wb, {});
      const gf = byKey(await rowsOf(s.stageId), "gf");
      expect(gf.outcome, "walkover: premise - GF1 awarded to the LB champion over the withdrawn WB champion").toMatchObject({ kind: "award", winner: lb, loser: wb, reason: "withdrew" });
      expect(formOfRow(await resetOf(s.stageId)), "walkover: the stored reset is the form the rulebook calls for").toBe(oracleForm("walkover_over_out_finalist"));
      forms.push(oracleForm("walkover_over_out_finalist"));
      reads += await expectTitle(await publicSlugs(s), wire({ kind: "champion", champion: lb, runnerUp: wb }), "a GF1 walkover over an out WB champion", gf.id);
      checked.push("walkover_over_out_finalist");
    }
    expect(checked, "the four rulebook states the table drives").toEqual(["joint", "vacant", "bye_no_wb_champion", "walkover_over_out_finalist"]);
    expect(forms, "the rulebook's answer for each of the four shapes: none of them earns a reset, so each stores the void").toEqual(["not_owed", "not_owed", "not_owed", "not_owed"]);
    expect(reads, "titles read and asserted: 2 surfaces x 4 shapes").toBe(8);
  }, 1_800_000);

  dbIt("X-CH-9 a vacant title after a Reinstate: the reinstated finalist is champion on both surfaces, and reinstating the second withholds the title again", async () => {
    // the Reinstate door (ruling 271: the final's seat was never taken, so nothing is placed): Reinstate is the undo of the vacancy (Task 5b)
    const { s, wb, lb } = await rig({ reset: true, lbWonGf1: false });
    await withdrawEntrantCascade(s.auth, wb, {});
    await withdrawEntrantCascade(s.auth, lb, {});
    const slugs = await publicSlugs(s);
    const gfId = byKey(await rowsOf(s.stageId), "gf").id;
    let reads = 0;
    reads += await expectTitle(slugs, { kind: "vacant" }, "both out", gfId);
    await patchEntrant(s.auth, wb, { status: "confirmed" });
    reads += await expectTitle(slugs, wire({ kind: "champion", champion: wb, runnerUp: lb }), "the WB champion reinstated", gfId);
    await patchEntrant(s.auth, lb, { status: "confirmed" });
    const reopened = byKey(await rowsOf(s.stageId), "gf");
    expect([reopened.status, reopened.outcome], "premise: GF1 is open again").toEqual(["scheduled", null]);
    expect(formOfRow(await resetOf(s.stageId)), "premise: the reset is 'if needed' again").toBe("if_needed");
    reads += await expectTitle(slugs, null, "both reinstated: the title is withheld again");
    // and out again by the same doors: vacant again (a second call of the whole sequence)
    await withdrawEntrantCascade(s.auth, wb, {});
    await withdrawEntrantCascade(s.auth, lb, {});
    reads += await expectTitle(slugs, { kind: "vacant" }, "both out again", gfId);
    expect(reads, "titles read and asserted: 4 steps x 2 surfaces").toBe(8);
  }, 900_000);

  // ─── the seat order the old reading depended on ─────────────────────────────────────────────────────────────────────

  dbIt("X-CH-9 a swapped-seat GF1 (the WB champion AWAY): the title follows the stored reset, whichever seat is home - and the sequence take-back, owed reset, played reset", async () => {
    // differential: the old reading was "the reset is owed iff GF1's winner is not its HOME entrant". With the WB champion away it (a) WITHHELD the WB champion's
    // title behind a void reset, and (b) CROWNED the LB champion while the reset it earned was still to be played.
    const { s, wb, lb } = await rig({ reset: true, lbWonGf1: false, swap: true });
    const slugs = await publicSlugs(s);
    const gf = byKey(await rowsOf(s.stageId), "gf");
    expect(gf.away_entrant_id, "premise: the WB champion sits AWAY").toBe(wb);
    expect(gf.home_entrant_id, "premise: the LB champion sits at HOME").toBe(lb);
    let reads = 0;
    // a. the empty case: GF1 unsettled and the reset "if needed" - nothing to crown, nothing withheld by the reset
    expect(formOfRow(await resetOf(s.stageId)), "a: the reset is 'if needed'").toBe("if_needed");
    reads += await expectTitle(slugs, null, "a: GF1 unsettled");
    // b. the WB champion wins: the reset is void and the WB champion is crowned though it is the AWAY seat
    await decideGf1(s, wb);
    expect(formOfRow(await resetOf(s.stageId)), "b: the reset is the stored void").toBe("not_owed");
    reads += await expectTitle(slugs, wire({ kind: "champion", champion: wb, runnerUp: lb }), "b: the WB champion (away) won GF1", gf.id);
    // c. taken back: the title goes, and the reset is 'if needed' again
    await undoAll(s, gf.id);
    expect(formOfRow(await resetOf(s.stageId)), "c: the reset is 'if needed' again").toBe("if_needed");
    reads += await expectTitle(slugs, null, "c: GF1 taken back");
    // d. the LB champion (home) wins: the reset it earned is owed and unplayed, so NOBODY is crowned
    await decideGf1(s, lb);
    const owed = await resetOf(s.stageId);
    expect(formOfRow(owed), "d: the reset is owed, both finalists seated").toBe("owed");
    reads += await expectTitle(slugs, null, "d: the LB champion (home) won GF1 - the reset is owed");
    // e. the reset is played: its winner is the champion, and the hub names the reset as the deciding match
    await playBadminton(s.auth, owed.id, owed.home_entrant_id === wb);
    reads += await expectTitle(slugs, wire({ kind: "champion", champion: wb, runnerUp: lb }), "e: the WB champion won the reset", owed.id);
    expect(reads, "titles read and asserted: 5 steps x 2 surfaces").toBe(10);
  }, 900_000);

  // ─── a reset the organiser abandoned: unreadable, so withheld, and no throw ───────────────────────────────────────────

  dbIt("X-DE-11 an owed reset left abandoned mid-play by an older build (rigged by SQL since Task 7) still withholds the title on both surfaces, in either seat order, and a row the reader cannot read does not throw (2 cases)", async () => {
    // differential: a reader that took `abandoned` for "not owed" (the status alone) would crown GF1's winner here, over a reset the LB champion earned; and the
    // old seat-order reading CROWNED the LB champion when it sat at HOME (the swapped case), the reset it earned abandoned or not.
    let reads = 0;
    for (const swap of [false, true]) {
      const label = `swapped=${swap}`;
      const { s, wb, lb } = await rig({ reset: true, lbWonGf1: true, swap });
      const owed = await resetOf(s.stageId);
      expect([formOfRow(owed), owed.home_entrant_id !== null && owed.away_entrant_id !== null], `${label}: premise - owed, both finalists seated`).toEqual(["owed", true]);
      await post(s.auth, owed.id, "core.start");
      // the rig: the funnel refuses an organiser's abandon of an owed reset since Task 7 (X-DE-12), so the row an older build left is written by SQL
      await legacyAbandon(owed.id);
      const stored = await resetOf(s.stageId);
      expect([stored.status, stored.outcome, stored.home_entrant_id !== null && stored.away_entrant_id !== null], `${label}: premise - the organiser's recorded abandon: abandoned, no outcome, both seats held`).toEqual(["abandoned", null, true]);
      expect(formOfRow(stored), `${label}: premise - the stored row is none of the four forms`).toBeNull();
      expect([wb, lb].includes(byKey(await rowsOf(s.stageId), "gf").outcome!.winner!), `${label}: premise - GF1 has a winner a status-only reading would crown`).toBe(true);
      const slugs = await publicSlugs(s);
      await expect(surfaces(slugs, label), `${label}: no throw from either surface`).resolves.toBeDefined();
      reads += await expectTitle(slugs, null, `${label}: an owed reset abandoned on the record`);
    }
    expect(reads, "titles read and asserted: 2 cases x 2 surfaces").toBe(4);
  }, 900_000);

  // ─── the hub's Table tab: the flag on a FEEDER's rows (the half of the hub the knockout view cannot witness) ──────────────────────────────

  dbIt("X-CH-9 the hub's Table tab flags the title's entrants on the feeder league's rows, per the rulebook: a swapped-seat WB win and a joint ruling behind the stored void are the differential cases", async () => {
    // The hub's knockout view strips the stored void line before it reads the title (`withoutVoidLines`), so it was already right on the old code. The Table tab's
    // flag is the other hub read: `divisionTitle(stages, fixtures, ...)` over the UNSTRIPPED fixtures, whose result `titleEntrantIds` turns into `doc.tables[].rows[].champion`
    // - and `competition-hub.ts` skips bracket stages' tables, so a title can only be witnessed there in a MULTI-STAGE division, on the feeder league's rows.
    // differential: the WB champion winning GF1 from the AWAY seat (the old reading withheld it: nobody flagged), a joint ruling (a joint GF1 has no winner, so the old
    // reading called the stored void "owed": nobody flagged) and the LB champion at HOME winning GF1 (the old reading called the reset not owed and flagged the LB champion
    // while the reset it earned was still to be played). Regression guards: the generator's own seat order, and a vacant GF1 (nobody is flagged either way).
    let rowsSeen = 0;
    let flaggedSeen = 0;
    const labels: string[] = [];
    const read = async (s: SeededBracket, want: DivisionTitle | null, label: string) => {
      const slugs = await publicSlugs(s);
      const tables = (await loadCompetitionHub(slugs.org, slugs.comp).then((d) => (CompetitionHubDoc.parse(d), d)))!.tables.filter((t) => t.divisionId === s.divisionId);
      expect(tables.length, `${label}: the hub publishes the feeder league's table and no bracket table`).toBe(1);
      const rows = tables[0]!.rows;
      expect(rows.length, `${label}: all four league rows were looked at`).toBe(4);
      const flagged = rows.filter((r) => r.champion).map((r) => r.entrantId).sort();
      expect(flagged, `${label}: the Table tab flags exactly the title's entrants`).toEqual([...titleEntrantIds(want)].sort());
      // the same title on the other two surfaces, so the rig is the shape it claims
      await expectTitle(slugs, want, label);
      rowsSeen += rows.length;
      flaggedSeen += flagged.length;
      labels.push(label);
    };

    // 1. regression guard: the WB champion (home, as generated) wins GF1 - the reset is the stored void
    {
      const { s, wb, lb } = await leagueFedRig({});
      await decideGf1(s, wb);
      expect(formOfRow(await resetOf(s.stageId)), "1: the stored reset is the form the rulebook calls for").toBe(oracleForm("wb_won"));
      await read(s, wire({ kind: "champion", champion: wb, runnerUp: lb }), "1: the WB champion (home) won GF1");
    }
    // 2. differential: the WB champion wins GF1 from the AWAY seat
    {
      const { s, wb, lb } = await leagueFedRig({ swap: true });
      const gf = byKey(await rowsOf(s.stageId), "gf");
      expect(gf.away_entrant_id, "2: premise - the WB champion sits AWAY").toBe(wb);
      await decideGf1(s, wb);
      expect(formOfRow(await resetOf(s.stageId)), "2: the stored reset is the form the rulebook calls for").toBe(oracleForm("wb_won"));
      await read(s, wire({ kind: "champion", champion: wb, runnerUp: lb }), "2: the WB champion (away) won GF1");
    }
    // 3. differential: joint winners on GF1 (rigged - no door until Task 8), then the writer settles the reset
    {
      const { s, wb, lb } = await leagueFedRig({});
      const gf = byKey(await rowsOf(s.stageId), "gf");
      await sql`update fixtures set status = 'decided', outcome = null, joint_winners_at = now() where id = ${gf.id}`;
      await withTenant(s.auth.orgId, (tx) => settleReset(tx, s.stageId));
      expect(formOfRow(await resetOf(s.stageId)), "3: the stored reset is the form the rulebook calls for").toBe(oracleForm("joint"));
      await read(s, wire({ kind: "joint", winners: [wb, lb] }), "3: joint winners on GF1 [rigged: Task 8 opens the door]");
    }
    // 4. regression guard: a vacant GF1 flags nobody (the title is a vacancy), by the real withdrawal door
    {
      const { s, wb, lb } = await leagueFedRig({});
      await withdrawEntrantCascade(s.auth, wb, {});
      await withdrawEntrantCascade(s.auth, lb, {});
      expect(formOfRow(await resetOf(s.stageId)), "4: the stored reset is the form the rulebook calls for").toBe(oracleForm("vacant"));
      await read(s, wire({ kind: "vacant", finalists: [wb, lb] }), "4: a vacant GF1");
    }
    // 5. differential: the LB champion, at HOME, wins GF1 - the reset it earned is owed, so nobody is flagged yet
    {
      const { s, lb } = await leagueFedRig({ swap: true, lbWonGf1: true });
      const gf = byKey(await rowsOf(s.stageId), "gf");
      expect(gf.home_entrant_id, "5: premise - the LB champion sits at HOME").toBe(lb);
      expect(formOfRow(await resetOf(s.stageId)), "5: the stored reset is the form the rulebook calls for").toBe(oracleForm("lb_won"));
      await read(s, null, "5: the LB champion (home) won GF1 - the reset is owed");
    }
    expect(labels.length, "shapes read").toBe(5);
    expect(rowsSeen, "feeder rows looked at: 5 shapes x 4 league rows").toBe(20);
    expect(flaggedSeen, "anti-vacuity: some rows really carried the flag (1 + 1 + 2 + 0 + 0)").toBe(4);
  }, 3_600_000);

  // ─── another sport ──────────────────────────────────────────────────────────────────────────────────────────────────

  dbIt("X-CH-9 every sport: a swapped-seat GF1 the WB champion wins crowns the WB champion on both surfaces (one shape x the whole registry, the sport-blind door)", async () => {
    let reads = 0;
    const sports = await forEachSportAsync(async ({ key, module: sportModule }) => {
      const variant = Object.keys(sportModule.variants)[0];
      if (variant === undefined) throw new Error(`${key} declares no variant`);
      const s = await seedBracket({ sport: key, variant: declaredVariant(key, variant), stageKind: "double_elim", entrants: 4, stageConfig: { bracketReset: true } });
      // every line before GF1 by a walkover of the away side (one loss, so the loser drops): sport-blind
      for (let guard = 0; guard < 40; guard++) {
        const next = (await rowsOf(s.stageId)).find((r) => r.status === "scheduled" && r.home_entrant_id !== null && r.away_entrant_id !== null && notGfOrReset(r));
        if (next === undefined) break;
        await post(s.auth, next.id, "core.forfeit", { by: next.away_entrant_id!, reason: "walkover" });
      }
      const rows = await rowsOf(s.stageId);
      const wb = laneFinal(rows, "wb-").outcome?.winner;
      const lb = laneFinal(rows, "lb-").outcome?.winner;
      if (wb === undefined || lb === undefined) throw new Error(`${key}: rig - the lanes' last lines are not decided`);
      await swapGf1Seats(s);
      const gf = byKey(await rowsOf(s.stageId), "gf");
      await post(s.auth, gf.id, "core.forfeit", { by: lb, reason: "walkover" }); // the LB champion forfeits GF1: the WB champion (away) won
      expect(formOfRow(await resetOf(s.stageId)), `${key}: the reset is the stored void`).toBe("not_owed");
      reads += await expectTitle(await publicSlugs(s), wire({ kind: "champion", champion: wb, runnerUp: lb }), `${key}: the WB champion (away) won GF1`, gf.id);
    });
    expect(sports, "the registry's whole size").toBe(builtinModules.length);
    expect(reads, "titles read and asserted: 2 surfaces per sport").toBe(builtinModules.length * 2);
  }, 3_600_000);
});
