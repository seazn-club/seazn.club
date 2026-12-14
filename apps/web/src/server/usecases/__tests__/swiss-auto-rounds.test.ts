// P1 G3 (#76): a Swiss stage with `roundsAuto` has no round count until its matches are drawn. The draw stores the default for
// the round-1 field (`swissRoundsDefault`, the rulebook's bands), a number typed by the organiser wins, and until then no
// surface says the template's placeholder (5). Single-sport by nature: the count reads a field size, never a sport (the
// template's own sport, chess, is what the rig uses).
import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it, vi } from "vitest";

// `unstable_cache` is a Next server-runtime API with no incrementalCache outside a real request - passthrough, never a
// memoising double.
vi.mock("next/cache", () => ({
  unstable_cache: (fn: (...args: unknown[]) => unknown) => fn,
  revalidateTag: vi.fn(),
  revalidatePath: vi.fn(),
}));

import { sql } from "@/lib/db";
import { formatChoiceFromStages, formatStagesFor } from "@/lib/division-builder/format-choice";
import { swissRoundsDefault } from "@/lib/swiss-rounds";
import type { AuthCtx } from "@/server/api-v1/auth";
import { embedDivisionData } from "@/server/embed-data";
import { getPublicCompetition, readPublicDivisionDetail } from "@/server/public-site/data";
import { createCompetition } from "../competitions";
import { createDivision } from "../divisions";
import { createEntrants } from "../entrants";
import { undoDivision } from "../history";
import { countedRounds } from "../online-package/read";
import { onlinePackageQuote } from "../online-package/quote";
import { startDivision } from "../schedule";
import { listStageQualificationMeta } from "../stage-qualification";
import { createStages, generateStageFixtures, listStages, rebuildStageFixtures, replaceStages } from "../stages";
import { scoreEvent } from "../scoring";
import { addSwissRound, finishSwissNow, listSwissRoundControls, patchSwissStage } from "../swiss-rounds-admin";
import { seedOrg } from "./_seed";

const HAS_DB = !!process.env.DATABASE_URL;
/** What the `swiss11` catalog entry stores (templates.test.ts pins the file): `rounds` is a placeholder the draw replaces. */
const AUTO = { rounds: 5, roundsAuto: true };

afterAll(async () => {
  if (!HAS_DB) return;
  const g = globalThis as { _sql?: { end(): Promise<void> } };
  const client = g._sql;
  g._sql = undefined;
  await client?.end();
});

interface Rig {
  auth: AuthCtx;
  competitionId: string;
  divisionId: string;
  stageId: string;
}

const addEntrants = (auth: AuthCtx, divisionId: string, from: number, count: number) =>
  createEntrants(
    auth,
    divisionId,
    Array.from({ length: count }, (_, i) => ({
      kind: "individual" as const,
      display_name: `P${from + i}`,
      seed: from + i,
      members: [],
    })),
  );

async function swissRig(
  field: number,
  config: Record<string, unknown> = AUTO,
  sport: { sport_key: string; variant_key: string } = { sport_key: "boardgame", variant_key: "classical" },
): Promise<Rig> {
  const { auth } = await seedOrg("pro");
  const comp = await createCompetition(auth, {
    ends_on: "2030-12-31",
    name: "Auto rounds " + randomUUID().slice(0, 6),
    visibility: "private",
    branding: {},
  });
  const division = await createDivision(auth, comp.id, {
    name: "Open",
    slug: "open-" + randomUUID().slice(0, 6),
    ...sport,
    config: {},
  });
  await addEntrants(auth, division.id, 1, field);
  const [stage] = await createStages(auth, division.id, { seq: 1, kind: "swiss", name: "Swiss", config, progression: null });
  return { auth, competitionId: comp.id, divisionId: division.id, stageId: stage!.id };
}

async function stored(stageId: string): Promise<{ rounds: unknown; roundsAuto: unknown }> {
  const [row] = await sql<{ rounds: unknown; rounds_auto: unknown }[]>`
    select config -> 'rounds' as rounds, config -> 'roundsAuto' as rounds_auto from stages where id = ${stageId}`;
  return { rounds: row!.rounds, roundsAuto: row!.rounds_auto };
}

async function drawn(stageId: string): Promise<{ lines: number; rounds: number }> {
  const [row] = await sql<{ lines: number; rounds: number | null }[]>`
    select count(*)::int as lines, max(round_no)::int as rounds from fixtures where stage_id = ${stageId}`;
  return { lines: row!.lines, rounds: row!.rounds ?? 0 };
}

/** Every surface that states a Swiss's round count, read for one rig. */
async function surfaces(rig: Rig): Promise<Record<string, number | null>> {
  const [pub] = await sql<{ org_slug: string; comp_slug: string; division_slug: string }[]>`
    select o.slug as org_slug, c.slug as comp_slug, d.slug as division_slug
    from divisions d join competitions c on c.id = d.competition_id join organizations o on o.id = c.org_id
    where d.id = ${rig.divisionId}`;
  // The public readers show nothing of a private competition; set after create (createCompetition may downgrade a public one).
  await sql`update competitions set visibility = 'public' where id = ${rig.competitionId}`;
  const shell = await getPublicCompetition(pub!.org_slug, pub!.comp_slug);
  const division = shell!.divisions.find((d) => d.slug === pub!.division_slug)!;
  const detail = await readPublicDivisionDetail(division);
  const embed = await embedDivisionData(rig.divisionId);
  expect(embed.ok, "premise: the embed reads the division").toBe(true);
  const meta = (await listStageQualificationMeta(rig.auth, [rig.stageId])).get(rig.stageId)!;
  expect(Object.keys(meta), "the marker column never leaves the reader").not.toContain("rounds_auto");
  const publicStage = detail.stages.find((s) => s.id === rig.stageId)!;
  expect(Object.keys(publicStage), "the marker column never leaves the reader").not.toContain("rounds_auto");
  const embedStage = (embed as { data: { stages: { id: string; swiss_rounds: number | null }[] } }).data.stages.find(
    (s) => s.id === rig.stageId,
  )!;
  expect(Object.keys(embedStage), "the marker column never leaves the reader").not.toContain("rounds_auto");
  return {
    online_quote: (await onlinePackageQuote(rig.auth, rig.divisionId, 16)).rounds,
    counted: await countedRounds(sql, rig.divisionId),
    console_meta: meta.swiss_rounds,
    public_page: publicStage.swiss_rounds,
    embed: embedStage.swiss_rounds,
    desk_control: (await listSwissRoundControls(rig.auth, rig.divisionId))[rig.stageId]!.rounds,
  };
}

const allAre = (n: number) => ({ online_quote: n, counted: n, console_meta: n, public_page: n, embed: n, desk_control: n });

describe.runIf(HAS_DB)("P1 G3 (#76): rounds follow the field at the first draw", () => {
  it("4, 8 and 32 players: the draw stores the field's default, keeps the flag and draws that many rounds", async () => {
    let checked = 0;
    let differFromPlaceholder = 0;
    for (const field of [4, 8, 32]) {
      const rig = await swissRig(field);
      const rounds = swissRoundsDefault(field);
      await generateStageFixtures(rig.auth, rig.stageId);
      expect(await stored(rig.stageId), `field ${field}`).toEqual({ rounds, roundsAuto: true });
      expect(await drawn(rig.stageId), `field ${field}`).toEqual({ lines: rounds * (field / 2), rounds });
      checked++;
      if (rounds !== AUTO.rounds) differFromPlaceholder++;
    }
    expect(checked, "anti-vacuity").toBe(3);
    expect(differFromPlaceholder, "a sweep that only ever expects 5 proves nothing").toBeGreaterThanOrEqual(2);
  });

  it("an Undo back to no matches recomputes for the field as it stands then", async () => {
    const rig = await swissRig(4);
    await generateStageFixtures(rig.auth, rig.stageId);
    expect(await stored(rig.stageId)).toEqual({ rounds: swissRoundsDefault(4), roundsAuto: true });
    await undoDivision(rig.auth, rig.divisionId);
    expect(await drawn(rig.stageId), "premise: the Undo took every match").toEqual({ lines: 0, rounds: 0 });
    await addEntrants(rig.auth, rig.divisionId, 5, 4);
    await generateStageFixtures(rig.auth, rig.stageId);
    expect(swissRoundsDefault(8), "premise: the two fields differ").not.toBe(swissRoundsDefault(4));
    expect(await stored(rig.stageId)).toEqual({ rounds: swissRoundsDefault(8), roundsAuto: true });
    expect((await drawn(rig.stageId)).rounds).toBe(swissRoundsDefault(8));
  });

  it("a Rebuild draws the matches again from none, so the count recomputes too", async () => {
    const rig = await swissRig(4);
    await generateStageFixtures(rig.auth, rig.stageId);
    await addEntrants(rig.auth, rig.divisionId, 5, 4);
    await rebuildStageFixtures(rig.auth, rig.stageId);
    expect(await stored(rig.stageId)).toEqual({ rounds: swissRoundsDefault(8), roundsAuto: true });
    expect(await drawn(rig.stageId)).toEqual({ lines: swissRoundsDefault(8) * 4, rounds: swissRoundsDefault(8) });
  });

  it("a stage without the flag keeps its number at the draw", async () => {
    const rig = await swissRig(8, { rounds: 5 });
    await generateStageFixtures(rig.auth, rig.stageId);
    expect((await stored(rig.stageId)).rounds).toBe(5);
    expect((await drawn(rig.stageId)).rounds).toBe(5);
  });
});

describe.runIf(HAS_DB)("P1 G3 (#76): a typed number wins", () => {
  it("a typed number survives the draw", async () => {
    const rig = await swissRig(8);
    const out = await patchSwissStage(rig.auth, rig.stageId, { rounds: 4 });
    expect(out.rounds).toBe(4);
    expect(await stored(rig.stageId)).toEqual({ rounds: 4, roundsAuto: false });
    await generateStageFixtures(rig.auth, rig.stageId);
    expect(await stored(rig.stageId)).toEqual({ rounds: 4, roundsAuto: false });
    expect((await drawn(rig.stageId)).rounds).toBe(4);
  });

  it("typing the number the dialog already showed pins it too (the stored placeholder is not kept)", async () => {
    const rig = await swissRig(8);
    const shown = swissRoundsDefault(8);
    await patchSwissStage(rig.auth, rig.stageId, { rounds: shown });
    expect(await stored(rig.stageId)).toEqual({ rounds: shown, roundsAuto: false });
    await addEntrants(rig.auth, rig.divisionId, 9, 24);
    await generateStageFixtures(rig.auth, rig.stageId);
    expect(swissRoundsDefault(32), "premise: the bigger field would draw more").not.toBe(shown);
    expect((await drawn(rig.stageId)).rounds, "the field grew, the typed number did not").toBe(shown);
  });

  it("a colour-only save leaves the count automatic", async () => {
    // Badminton: a chess division's colours are always balanced, so only another sport has a colour switch to save.
    const rig = await swissRig(8, { ...AUTO, chess: false }, { sport_key: "badminton", variant_key: "bwf" });
    await patchSwissStage(rig.auth, rig.stageId, { chess: true });
    expect(await stored(rig.stageId)).toEqual({ rounds: 5, roundsAuto: true });
  });

  it("Add a round before the draw counts from the default and fixes the number", async () => {
    const rig = await swissRig(8);
    const out = await addSwissRound(rig.auth, rig.stageId);
    expect(out.rounds).toBe(swissRoundsDefault(8) + 1);
    expect(await stored(rig.stageId)).toEqual({ rounds: swissRoundsDefault(8) + 1, roundsAuto: false });
  });
});

describe.runIf(HAS_DB)("P1 G3 (#76): Start and the placeholder", () => {
  it("Start is not refused for a 4-player automatic stage, though 4 players cannot play the placeholder's 5", async () => {
    const rig = await swissRig(4);
    await startDivision(rig.auth, rig.divisionId);
    expect(await stored(rig.stageId)).toEqual({ rounds: swissRoundsDefault(4), roundsAuto: true });
    expect((await drawn(rig.stageId)).rounds).toBe(swissRoundsDefault(4));
  });

  it("the positive pair: the same 4 players with a typed 5 are still refused at Start", async () => {
    const rig = await swissRig(4, { rounds: 5 });
    await expect(startDivision(rig.auth, rig.divisionId)).rejects.toMatchObject({ code: "SWISS_ROUNDS_ABOVE_MAX" });
  });
});

describe.runIf(HAS_DB)("P1 G3 (#76): no surface shows 5 before the draw", () => {
  it("8 players: the quote, the pricing count, the console, the public page, the embed and the desk all say the default", async () => {
    const rig = await swissRig(8);
    const rounds = swissRoundsDefault(8);
    expect(rounds, "premise: the default differs from the placeholder").not.toBe(AUTO.rounds);
    expect(await surfaces(rig)).toEqual(allAre(rounds));
    expect((await listSwissRoundControls(rig.auth, rig.divisionId))[rig.stageId]!.automatic).toBe(true);
    // Once drawn, every reader reads the stored count and nothing is automatic any more.
    await generateStageFixtures(rig.auth, rig.stageId);
    expect(await surfaces(rig)).toEqual(allAre(rounds));
    expect((await listSwissRoundControls(rig.auth, rig.divisionId))[rig.stageId]!.automatic).toBeUndefined();
  });

  it("the positive pair: a stage without the flag reads its own number everywhere", async () => {
    const rig = await swissRig(8, { rounds: 5 });
    expect(await surfaces(rig)).toEqual(allAre(5));
    expect((await listSwissRoundControls(rig.auth, rig.divisionId))[rig.stageId]!.automatic).toBeUndefined();
  });

  it("a Swiss fed by an earlier stage has no field yet: the first band, then the qualifiers once there are some", async () => {
    const { auth } = await seedOrg("pro");
    const comp = await createCompetition(auth, { ends_on: "2030-12-31", name: "Fed " + randomUUID().slice(0, 6), visibility: "private", branding: {} });
    const division = await createDivision(auth, comp.id, {
      name: "Open",
      slug: "open-" + randomUUID().slice(0, 6),
      sport_key: "boardgame",
      variant_key: "classical",
      config: {},
    });
    await addEntrants(auth, division.id, 1, 12);
    const stages = await createStages(auth, division.id, [
      { seq: 1, kind: "league", name: "League", config: {} },
      {
        seq: 2,
        kind: "swiss",
        name: "Swiss",
        config: AUTO,
        progression: { sources: [{ stage: "previous", take: [{ kind: "rankRange", from: 1, to: 8 }] }], placement: "rank_order", timing: "on_complete" },
      },
    ] as never);
    const swissId = stages[1]!.id;
    const rig: Rig = { auth, competitionId: comp.id, divisionId: division.id, stageId: swissId };
    expect(await countedRounds(sql, division.id), "no qualifiers yet").toBe(swissRoundsDefault(undefined));
    // The desk says "Automatic" for it, so the screens state no number either; the quote and the dialog need one.
    expect(await surfaces(rig)).toEqual({
      online_quote: swissRoundsDefault(undefined),
      counted: swissRoundsDefault(undefined),
      console_meta: null,
      public_page: null,
      embed: null,
      desk_control: swissRoundsDefault(undefined),
    });
    expect((await listSwissRoundControls(auth, division.id))[swissId]!.automatic).toBe(true);
    const ids = await sql<{ id: string }[]>`select id from entrants where division_id = ${division.id} order by seed limit 8`;
    await sql`update stages set config = config || ${sql.json({ qualified: ids.map((r) => r.id) })} where id = ${swissId}`;
    expect(swissRoundsDefault(8), "premise: the two answers differ from the whole roster's").not.toBe(swissRoundsDefault(12));
    expect(await countedRounds(sql, division.id), "the qualifiers, not the whole roster").toBe(swissRoundsDefault(8));
    expect(await surfaces(rig), "with qualifiers every surface states their count").toEqual(allAre(swissRoundsDefault(8)));
  });
});

describe.runIf(HAS_DB)("P1 G3 (#76): the other writers of a Swiss stage's config", () => {
  it("the Format dialog's unchanged Save, as the dialog builds it, keeps the stage automatic through the replace", async () => {
    const rig = await swissRig(8);
    const rows = await listStages(rig.auth, rig.divisionId);
    const stored_ = formatChoiceFromStages(rows as never);
    expect(stored_.template, "premise: the dialog reads the stage as the Swiss format").toBe("swiss");
    expect(stored_.swissRounds, "the placeholder is not a picked number").toBeNull();
    const drafts = formatStagesFor(
      "swiss",
      { ...stored_, swissRounds: swissRoundsDefault(8) },
      8,
      undefined,
      "so_far",
    );
    await replaceStages(rig.auth, rig.divisionId, drafts.map((d, i) => ({ ...d, seq: i + 1 })) as never);
    const [next] = await listStages(rig.auth, rig.divisionId);
    expect(next!.id, "premise: the stage was replaced").not.toBe(rig.stageId);
    expect(await stored(next!.id)).toEqual({ rounds: swissRoundsDefault(8), roundsAuto: true });
    await addEntrants(rig.auth, rig.divisionId, 9, 24);
    await generateStageFixtures(rig.auth, next!.id);
    expect(swissRoundsDefault(32), "premise: the field's count moved after the Save").not.toBe(swissRoundsDefault(8));
    expect(await stored(next!.id)).toEqual({ rounds: swissRoundsDefault(32), roundsAuto: true });
  });

  it("Finish the Swiss now fixes the count it finished after", async () => {
    const rig = await swissRig(8);
    await startDivision(rig.auth, rig.divisionId);
    if ((await drawn(rig.stageId)).lines === 0) await generateStageFixtures(rig.auth, rig.stageId); // the shells
    await generateStageFixtures(rig.auth, rig.stageId); // Pair round 1
    const boards = await sql<{ id: string; home_entrant_id: string }[]>`
      select id, home_entrant_id from fixtures
      where stage_id = ${rig.stageId} and round_no = 1 and home_entrant_id is not null and away_entrant_id is not null`;
    expect(boards.length, "premise: round 1 has boards to play").toBe(4);
    expect(await stored(rig.stageId), "premise: drawn, still flagged").toEqual({ rounds: swissRoundsDefault(8), roundsAuto: true });
    for (const f of boards) {
      await scoreEvent(rig.auth, f.id, { expected_seq: 0, type: "core.start", payload: {} });
      await scoreEvent(rig.auth, f.id, { expected_seq: 1, type: "boardgame.result", payload: { winner: f.home_entrant_id, method: "resign" } });
    }
    await finishSwissNow(rig.auth, rig.stageId);
    expect(await stored(rig.stageId)).toEqual({ rounds: 1, roundsAuto: false });
  });
});
