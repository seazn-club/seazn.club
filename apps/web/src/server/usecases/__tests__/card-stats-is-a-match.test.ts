// P1 G3 (#77): ONE "is a match" rule for every count. `countsAsMatch` (lib/run-sheet-groups.ts) says which rows are matches - no byes
// (but a bye line still waiting on a walkover is one) and no void line; unpaired Swiss and waiting knockout matches count. Its SQL twin,
// `countsAsMatchSql` (engine-db/system-bye-sql.ts), is what the card queries read, so it is held here to the SAME stored rows, and the
// card, desk, run sheet and legend are asked for the same figure.
import { afterAll, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { sql } from "@/lib/db";
import { BYE_SLOT_LABEL } from "@/lib/bye-line";
import { BYE_LINE_SHAPES, rowOf as shapeRow } from "@/lib/__tests__/bye-line-shapes";
import { countsAsMatch, roundDone, type RunSheetFixture } from "@/lib/run-sheet-groups";
import { awaitsWalkoverSql, countsAsMatchSql } from "@/server/engine-db/system-bye-sql";
import { StagesPanel } from "@/components/v2/stages-panel";
import { createCompetition } from "../competitions";
import { createDivision } from "../divisions";
import { createEntrants } from "../entrants";
import { startDivision } from "../schedule";
import { createStages, generateStageFixtures } from "../stages";
import { listDivisionFixtures } from "../fixtures";
import { cardStatsCountsPlayed, listCompetitionCardStats, listDivisionCardStats } from "../card-stats";
import { getCompetitionDesk } from "../competition-desk";
import { hubBucketCards, hubBucketTotals } from "@/lib/hub-round-paging";
import { isByeCard } from "@/lib/matches-hub";
import { loadCompetitionHub } from "@/server/public-site/competition-hub";
import { seedOrg } from "./_seed";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }));
vi.mock("next/cache", () => ({ unstable_cache: (fn: (...args: unknown[]) => unknown) => fn, revalidateTag: vi.fn(), revalidatePath: vi.fn() }));
vi.mock("@/lib/posthog-server", () => ({ captureServer: vi.fn(async () => undefined) }));
vi.mock("@/components/ui/confirm-provider", () => ({ useConfirm: () => vi.fn(async () => false) }));

const HAS_DB = !!process.env.DATABASE_URL;
afterAll(async () => {
  if (!HAS_DB) return;
  const g = globalThis as { _sql?: { end(): Promise<void> } };
  const client = g._sql;
  g._sql = undefined;
  await client?.end();
});

/** A private competition with one badminton division of `entrants` seats and one stage of `kind`, its fixtures generated. */
async function rig(kind: "league" | "swiss", entrants: number, config: Record<string, unknown> = {}) {
  const { auth } = await seedOrg("pro");
  const suffix = randomUUID().slice(0, 8);
  const comp = await createCompetition(auth, { ends_on: "2030-12-31", name: "Is a match " + suffix, visibility: "private", branding: {} });
  const division = await createDivision(auth, comp.id, { name: "Open", slug: "open-" + suffix, sport_key: "badminton", variant_key: "bwf", config: {} });
  const names = Array.from({ length: entrants }, (_, i) => ({ kind: "individual", display_name: `E${i + 1}`, seed: i + 1, members: [] }));
  const list = await createEntrants(auth, division.id, names as never);
  const [stage] = await createStages(auth, division.id, { seq: 1, kind, name: kind === "swiss" ? "Swiss" : "League", config, progression: null });
  await generateStageFixtures(auth, stage!.id);
  const ids = (list as unknown as { id: string }[]).map((e) => e.id);
  return { auth, competitionId: comp.id, divisionId: division.id, stageId: stage!.id, ids };
}

/** Every row of the division with the two SQL answers, the flag read as the run sheet and the desk read it. */
const storedRows = (divisionId: string) =>
  sql<
    {
      id: string;
      stage_id: string;
      status: string;
      outcome: unknown;
      home_entrant_id: string | null;
      away_entrant_id: string | null;
      home_slot_label: unknown;
      away_slot_label: unknown;
      ext_key: string | null;
      awaits_walkover: boolean;
      twin: boolean;
    }[]
  >`
    select f.id, f.stage_id, f.status, f.outcome, f.home_entrant_id, f.away_entrant_id, f.home_slot_label, f.away_slot_label, f.ext_key,
           ${awaitsWalkoverSql(sql, "f")} as awaits_walkover, ${countsAsMatchSql(sql, "f")} as twin
      from fixtures f where f.division_id = ${divisionId} order by f.round_no, f.seq_in_round`;

describe.runIf(HAS_DB)("P1 G3 #77: a match is what countsAsMatch says, in SQL too", () => {
  it("SQL count equals countsAsMatch over every shape in lib/__tests__/bye-line-shapes.ts, plus a walkover-awaiting row and a void line", async () => {
    // A league of 10 draws 45 rows; each shape takes one, then a void line, a feeder and its waiting tie, then the extra shapes below.
    const s = await rig("league", 10);
    const [h, a, w, l] = s.ids;
    const rows = await storedRows(s.divisionId);
    // Shapes the bye-line table does not hold, where the match rule turns on one clause each. `match` is the rule's own answer: a one-seated
    // award is a walkover only when it names a loser who is not its winner, the seated side, for a reason other than a bye.
    const award = (over: Record<string, unknown>) => ({ kind: "award", winner: h, loser: a, reason: "withdrew", ...over });
    const oneSeat = { ext_key: null, status: "forfeited", home_entrant_id: h!, away_entrant_id: null };
    const extra = [
      { name: "a walkover naming its loser", ...oneSeat, outcome: award({}), match: true },
      { name: "a one-seated award naming no loser", ...oneSeat, outcome: award({ loser: undefined }), match: false },
      { name: "a one-seated award whose winner is not the seated side", ...oneSeat, outcome: award({ winner: a, loser: h }), match: false },
      { name: "a one-seated award whose loser is its winner", ...oneSeat, outcome: award({ loser: h }), match: false },
      { name: "a one-seated bye award naming a loser", ...oneSeat, outcome: award({ reason: "bye" }), match: false },
      { name: "a cancelled Swiss bye shell nobody is in", ext_key: "sw-r9-bye", status: "cancelled", home_entrant_id: null, away_entrant_id: null, outcome: null, match: false },
    ];
    expect(rows.length, "premise: a row for every shape and every extra").toBeGreaterThanOrEqual(BYE_LINE_SHAPES.length + 3 + extra.length);
    const json = (x: unknown) => (x === null ? null : sql.json(x as never));
    const writeShape = async (id: string, row: ReturnType<typeof shapeRow>) => sql`
      update fixtures set ext_key = ${row.ext_key}, status = ${row.status}, outcome = ${json(row.outcome)},
        home_entrant_id = ${row.home_entrant_id}, away_entrant_id = ${row.away_entrant_id},
        home_slot_label = ${json(row.home_slot_label)}, away_slot_label = ${json(row.away_slot_label)}
      where id = ${id}`;
    for (const [i, shape] of BYE_LINE_SHAPES.entries()) await writeShape(rows[i]!.id, shapeRow(shape, { H: h!, A: a! }));
    const [voided, feeder, tie] = rows.slice(BYE_LINE_SHAPES.length);
    await sql`update fixtures set ext_key = null, status = 'abandoned', outcome = null, home_entrant_id = null, away_entrant_id = null where id = ${voided!.id}`;
    // The walkover owed: the feeder handed `w` on into the tie's empty AWAY seat (slot 2), and `w` has since withdrawn.
    await sql`update fixtures set status = 'decided', outcome = ${sql.json({ kind: "win", winner: w, loser: l } as never)},
      home_entrant_id = ${w!}, away_entrant_id = ${l!}, winner_to_fixture = ${tie!.id}, winner_to_slot = 2 where id = ${feeder!.id}`;
    await sql`update fixtures set status = 'scheduled', outcome = null, home_entrant_id = ${h!}, away_entrant_id = null,
      home_slot_label = null, away_slot_label = ${sql.json(BYE_SLOT_LABEL as never)} where id = ${tie!.id}`;
    await sql`update entrants set status = 'withdrawn' where id = ${w!}`;
    const extraRows = rows.slice(BYE_LINE_SHAPES.length + 3);
    for (const [i, x] of extra.entries()) {
      await sql`update fixtures set ext_key = ${x.ext_key}, status = ${x.status}, outcome = ${json(x.outcome)},
        home_entrant_id = ${x.home_entrant_id}, away_entrant_id = ${x.away_entrant_id}, home_slot_label = null, away_slot_label = null
        where id = ${extraRows[i]!.id}`;
    }

    const stored = await storedRows(s.divisionId);
    for (const [i, x] of extra.entries()) expect(stored.find((r) => r.id === extraRows[i]!.id)!.twin, x.name).toBe(x.match);
    let checked = 0;
    for (const r of stored) {
      expect(r.twin, `${r.ext_key ?? r.id} ${r.status} ${JSON.stringify(r.outcome)}`).toBe(countsAsMatch(r));
      checked++;
    }
    console.info(`[#77] countsAsMatchSql vs countsAsMatch: ${checked} rows checked`);
    expect(checked, "anti-vacuity: every shape, the void line, the walkover pair, the extras and the untouched league rows").toBe(rows.length);
    expect(checked).toBeGreaterThanOrEqual(BYE_LINE_SHAPES.length + 3 + extra.length);

    // Anchors from the rule itself (never from the twin): the walkover owed counts, a void line and a Swiss bye do not.
    const waiting = stored.find((r) => r.id === tie!.id)!;
    expect([waiting.awaits_walkover, waiting.twin], "a bye line awaiting its walkover is a match owed").toEqual([true, true]);
    expect(stored.find((r) => r.id === voided!.id)!.twin, "a stored void line is no match").toBe(false);
    const byName = (name: string) => stored.find((r) => r.id === rows[BYE_LINE_SHAPES.findIndex((x) => x.name === name)]!.id)!;
    expect(byName("a Swiss bye shell after Pair (seated, settled)").twin, "a system bye is no match").toBe(false);
    expect(byName("a real match, decided").twin, "a played match counts").toBe(true);
    expect(byName("a Swiss board shell").twin, "an unpaired Swiss board counts").toBe(true);
    expect(stored.filter((r) => !r.twin).length, "both answers represented").toBeGreaterThan(0);

    // The cards read the same rule: the competition page's division card and the org home's competition card.
    const matches = stored.filter((r) => countsAsMatch(r));
    const total = matches.filter((r) => r.status !== "cancelled").length;
    const played = matches.filter(cardStatsCountsPlayed).length;
    expect(total, "premise: the rule leaves rows out").toBeLessThan(stored.filter((r) => r.status !== "cancelled").length);
    const division = (await listDivisionCardStats(s.auth, s.competitionId)).get(s.divisionId)!;
    expect({ total: division.total, played: division.played }, "division card").toEqual({ total, played });
    const competition = (await listCompetitionCardStats(s.auth)).get(s.competitionId)!;
    expect({ total: competition.total, played: competition.played }, "competition card").toEqual({ total, played });
    // The desk takes the card's numbers as they are (it subtracted the non-matches itself before #77).
    const desk = (await getCompetitionDesk(s.auth, s.competitionId)).divisions.get(s.divisionId)!;
    expect({ total: desk.total, played: desk.played }, "desk").toEqual({ total, played });
  }, 240_000);

  it("odd Swiss field: the legend, the card total and the run sheet give the same number, before and after the pairing bye", async () => {
    // Five entrants over three rounds: two matches a round and one sits out (FIDE pairing-allocated bye) - six matches in all,
    // however many rows the stage holds.
    const MATCHES = Math.floor(5 / 2) * 3;
    const s = await rig("swiss", 5, { rounds: 3 });
    await startDivision(s.auth, s.divisionId);
    const assertSameNumber = async (when: string) => {
      const list = await listDivisionFixtures(s.auth, s.divisionId);
      const fixtures = list as unknown as RunSheetFixture[];
      expect(fixtures.length, `${when}: premise: the bye rows are held too`).toBeGreaterThan(MATCHES);
      const card = (await listDivisionCardStats(s.auth, s.competitionId)).get(s.divisionId)!;
      expect(card.total, `${when}: the card`).toBe(MATCHES);
      expect(roundDone(fixtures, new Set()).total, `${when}: the run sheet`).toBe(MATCHES);
      const html = renderToStaticMarkup(
        createElement(StagesPanel, {
          divisionId: s.divisionId,
          competitionId: s.competitionId,
          orgSlug: "org",
          compSlug: "comp",
          divSlug: "div",
          tz: "UTC",
          orgTz: "UTC",
          canExport: false,
          viewerPlan: "pro",
          entrantNames: {},
          canEdit: true,
          stages: [{ id: s.stageId, seq: 1, kind: "swiss", name: "Swiss", config: { rounds: 3 }, progression: null, status: "active" }],
          fixtures: list,
          activeEntrantIds: s.ids,
        } as never),
      );
      const legend = /data-testid="stage-swiss-legend"[^>]*>([^<]*)</.exec(html)?.[1];
      expect(legend, `${when}: the legend`).toBe(`3 rounds · 2 matches + 1 bye per round · ${MATCHES} fixtures`);
    };
    await assertSameNumber("after Start");
    // Pair the first round if Start did not: then the pairing bye is a settled award row.
    await generateStageFixtures(s.auth, s.stageId);
    const byes = (await storedRows(s.divisionId)).filter((r) => (r.outcome as { reason?: string } | null)?.reason === "bye");
    expect(byes.length, "premise: the pairing bye is awarded").toBeGreaterThan(0);
    await assertSameNumber("after Pair");

    // The public hub, through its real builder: the bye card is listed (a player sees why they have no match) and counted nowhere.
    await sql`update competitions set visibility = 'public' where id = ${s.competitionId}`;
    const [slugs] = await sql<{ org: string; comp: string }[]>`
      select o.slug as org, c.slug as comp from competitions c join organizations o on o.id = c.org_id where c.id = ${s.competitionId}`;
    const doc = (await loadCompetitionHub(slugs!.org, slugs!.comp, new Date(), { uncached: true }))!;
    const byeCards = doc.matches.filter(isByeCard);
    expect(byeCards.map((x) => x.fixtureId).sort(), "the awarded bye is a bye card").toEqual(expect.arrayContaining(byes.map((b) => b.id).sort()));
    const counted = hubBucketTotals(doc);
    const cards = hubBucketCards(doc);
    const all = (c: typeof counted) => c.live + c.upcoming + c.completed;
    expect(all(cards), "premise: more cards than matches").toBeGreaterThan(all(counted));
    // Rounds not yet paired are untimed with nobody in, so Upcoming lists none of them (#142): round 1's two matches, for five entrants.
    expect(all(counted)).toBe(Math.floor(5 / 2));
  }, 240_000);
});
