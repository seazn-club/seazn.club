// W6 Task 14c fix round 1 (review I1): a stored VOID line (`abandoned`, no outcome, nobody on it - `isStoredVoidLine`) is left out of EVERY public
// reader, not only the seven named in the first pass. Driven through the real producer (Generate on a double elimination of five: n=5 owes one void
// line, LB 1.2 - the reference's `doubleElimDeadLines`, never a typed list) and the real consumers, on Postgres:
//   - the public hub's Matches cards and Knockout rail (`loadCompetitionHub`),
//   - the public API's schedule list (`publicSchedule`) and single match (`publicFixture`: 404 like an unknown id, the same code and message),
//   - the division's calendar feed (`calendar.ics`, whole-division and the personal feed).
// Anti-vacuity: the void count comes from the reference and is > 0; every neighbour is asserted PRESENT (the positive pair); a later Rebuild (the
// line made live again) brings the void line back on every reader (the sequence, not just the state).
// Single-sport (badminton): a bracket reads no sport field; the page-level test of the same shape runs a second sport.
import { afterAll, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { builtinModules } from "@seazn/engine/sports";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));
vi.mock("next/cache", () => ({ unstable_cache: (fn: (...args: unknown[]) => unknown) => fn, revalidateTag: vi.fn(), revalidatePath: vi.fn() }));

import { sql } from "@/lib/db";
import { HttpError } from "@/lib/errors";
import { isStoredVoidLine } from "@/lib/bye-line";
import { createCompetition } from "@/server/usecases/competitions";
import { createDivision } from "@/server/usecases/divisions";
import { createEntrants } from "@/server/usecases/entrants";
import { startDivision } from "@/server/usecases/schedule";
import { createStages, generateStageFixtures } from "@/server/usecases/stages";
import { publicFixture, publicSchedule } from "@/server/usecases/public";
import { publicFixtureBoard } from "@/server/usecases/external-play-read";
import { seedOrg } from "@/server/usecases/__tests__/_seed";
import { post, rowsOf } from "@/server/engine-db/__tests__/helpers/w2b-rig";
import { doubleElimDeadLines } from "../../../../../../packages/reference/src/index.ts";
import { CompetitionHubDoc } from "../competition-hub-schema";
import { loadCompetitionHub } from "../competition-hub";
import { getPublicDivision } from "../data";
import { buildDivisionSlides, buildPublicDivisionSlides } from "@/server/slideshow-data";
import { BracketScene } from "@/components/tv/channel/bracket-scene";
import { bracketTurns } from "@/components/tv/channel/bracket-turns";
import { attr, tilesOf } from "@/components/tv/channel/__tests__/_markup";
import { channelWords } from "@/server/slideshow-labels";
import { buildDrawModel } from "@/lib/poster-draw";
import { GET as calendar } from "@/app/(public)/live/[orgSlug]/[competitionSlug]/[divisionSlug]/calendar.ics/route";

const HAS_DB = !!process.env.DATABASE_URL;
afterAll(async () => {
  if (!HAS_DB) return;
  const g = globalThis as { _sql?: { end(): Promise<void> } };
  const client = g._sql;
  g._sql = undefined;
  await client?.end();
});

const N = 5;

type Shape = { n: number; kind: "double_elim" | "knockout"; config: Record<string, unknown> };
const DOUBLE_ELIM: Shape = { n: N, kind: "double_elim", config: {} };

async function rig(shape: Shape = DOUBLE_ELIM) {
  const m = builtinModules.find((x) => x.key === "badminton")!;
  const { auth } = await seedOrg("pro");
  const suffix = randomUUID().slice(0, 8);
  const comp = await createCompetition(auth, { ends_on: "2030-12-31", name: "W6 void readers " + suffix, visibility: "public", branding: {} });
  const variant = Object.keys(m.variants)[0]!;
  const division = await createDivision(auth, comp.id, {
    name: "Open",
    slug: "open-" + suffix,
    sport_key: "badminton",
    variant_key: variant,
    config: m.variants[variant] as Record<string, unknown>,
  });
  await createEntrants(
    auth,
    division.id,
    Array.from({ length: shape.n }, (_, i) => ({ kind: m.entrantModel?.defaultKind ?? "individual", display_name: `E${i + 1}`, seed: i + 1, members: [] })) as never,
  );
  const [stage] = await createStages(auth, division.id, { seq: 1, kind: shape.kind, name: "Stage", config: shape.config, progression: null });
  await generateStageFixtures(auth, stage!.id);
  await startDivision(auth, division.id);
  const [org] = await sql<{ slug: string }[]>`select slug from organizations where id = ${auth.orgId}`;
  return { auth, comp, division, stageId: stage!.id, orgSlug: org!.slug };
}

type Row = { id: string; status: string; outcome: unknown; home_entrant_id: string | null; away_entrant_id: string | null };
const rows = (divisionId: string) =>
  sql<Row[]>`select id, status, outcome, home_entrant_id, away_entrant_id from fixtures where division_id = ${divisionId} order by round_no, seq_in_round`;

describe.runIf(HAS_DB)("W6 every public reader leaves a stored void line out", () => {
  it("W6 n=5: the hub cards and rail, the API schedule and match, and the calendar feed carry no void line - and every other line is still there", async () => {
    const r = await rig();
    const all = await rows(r.division.id);
    const voids = all.filter(isStoredVoidLine);
    const expectedVoids = doubleElimDeadLines(N).filter((d) => d.dead === 2).length;
    expect(expectedVoids, "anti-vacuity: the reference owes a void line at n=5").toBeGreaterThan(0);
    expect(voids.length, "the stored void lines are the reference's").toBe(expectedVoids);
    const live = all.filter((f) => !isStoredVoidLine(f));
    expect(live.length, "premise: the other lines exist").toBeGreaterThan(0);
    const voidIds = new Set(voids.map((v) => v.id));

    // The hub: Matches cards and the knockout rail.
    const hub = CompetitionHubDoc.parse(await loadCompetitionHub(r.orgSlug, r.comp.slug, new Date(), { uncached: true }));
    const cardIds = hub.matches.map((m) => m.fixtureId);
    expect(cardIds.filter((id) => voidIds.has(id)), "hub cards: no void line").toEqual([]);
    expect([...cardIds].sort(), "hub cards: every other line is a card").toEqual(live.map((f) => f.id).sort());
    const railIds = hub.knockouts.flatMap((k) => k.rounds.flatMap((rd) => rd.fixtureIds));
    expect(railIds.length, "premise: the rail carries lines").toBeGreaterThan(0);
    expect(railIds.filter((id) => voidIds.has(id)), "hub rail: no void line").toEqual([]);

    // The public API.
    const schedule = (await publicSchedule(r.orgSlug, r.comp.slug, r.division.slug)) as { fixtures: { id: string }[] };
    expect(schedule.fixtures.filter((f) => voidIds.has(f.id)), "API schedule: no void line").toEqual([]);
    expect(schedule.fixtures.map((f) => f.id).sort(), "API schedule: every other line").toEqual(live.map((f) => f.id).sort());
    const unknown = await publicFixture(randomUUID()).then(() => null, (e: unknown) => e);
    expect(unknown).toBeInstanceOf(HttpError);
    for (const v of voids) {
      const err = await publicFixture(v.id).then(() => null, (e: unknown) => e);
      expect(err, "API match: a void line is refused").toBeInstanceOf(HttpError);
      expect((err as HttpError).status, "the unknown id's own code").toBe((unknown as HttpError).status);
      expect((err as HttpError).message, "the unknown id's own message").toBe((unknown as HttpError).message);
    }
    expect(await publicFixture(live[0]!.id), "positive pair: a real line answers").toBeTruthy();
    // The watch island's board poll (`/public/fixtures/{id}/board`): the same 404 as an unknown id, never an empty 200 doc.
    const unknownBoard = await publicFixtureBoard(randomUUID()).then(() => null, (e: unknown) => e);
    expect(unknownBoard).toBeInstanceOf(HttpError);
    for (const v of voids) {
      const err = await publicFixtureBoard(v.id).then(() => null, (e: unknown) => e);
      expect(err, "board: a void line is refused").toBeInstanceOf(HttpError);
      expect((err as HttpError).status).toBe((unknownBoard as HttpError).status);
      expect((err as HttpError).message).toBe((unknownBoard as HttpError).message);
    }
    expect(await publicFixtureBoard(live[0]!.id), "positive pair: a real line's board answers").toBeTruthy();

    // The calendar: whole-division and the personal feed of an entrant (the personal feed adds every seatless line by design).
    const [entrant] = await sql<{ id: string }[]>`select id from entrants where division_id = ${r.division.id} order by seed limit 1`;
    for (const q of ["", `?entrant=${entrant!.id}`]) {
      const res = await calendar(new Request(`http://t/live/${r.orgSlug}/${r.comp.slug}/${r.division.slug}/calendar.ics${q}`), {
        params: Promise.resolve({ orgSlug: r.orgSlug, competitionSlug: r.comp.slug, divisionSlug: r.division.slug }),
      });
      const text = await res.text();
      expect(res.status).toBe(200);
      expect(text, `calendar ${q || "division"}: has events`).toContain("BEGIN:VEVENT");
      for (const v of voids) expect(text.includes(v.id), `calendar ${q || "division"}: no event for the void line`).toBe(false);
      expect(live.some((f) => text.includes(f.id)), `calendar ${q || "division"}: a real line is still an event`).toBe(true);
    }
  }, 240_000);

  it("W6 knockout third-place cascade void (review I-1, controller ruling: keep): both semi-finals a recorded double walkover voids the third-place line, and the schedule leaves it out while its public page is a 404", async () => {
    // single-sport: badminton - a bracket reads no sport field. The shape is a single knockout's, not a double elimination's: the REAL producer is the
    // organiser recording a double walkover (core.forfeit by both, nobody withdrew) on each semi-final; the cascade then finds the third-place line's
    // two loser feeds dead, and a recorded double walkover is NOT a departure, so the line is voided (seatDeparted, bracket-seats.ts).
    const r = await rig({ n: 4, kind: "knockout", config: { thirdPlace: true } });
    const stageRows = await rowsOf(r.stageId);
    const semis = stageRows.filter((f) => f.home_entrant_id && f.away_entrant_id);
    expect(semis.length, "rig: two seated semi-finals").toBe(2);
    const thirdId = semis[0]!.loser_to_fixture;
    expect(thirdId, "rig: both semi-finals' losers feed one third-place line").not.toBeNull();
    expect(semis[1]!.loser_to_fixture).toBe(thirdId);
    for (const sf of semis) {
      const dw = await post(r.auth, sf.id, "core.forfeit", { by: "both", reason: "walkover" });
      expect([dw.status, dw.outcome], "rig: the double walkover is recorded").toEqual(["forfeited", { kind: "double_walkover" }]);
    }
    const all = await rows(r.division.id);
    const third = all.find((f) => f.id === thirdId)!;
    expect(isStoredVoidLine(third), "the cascade voided the third-place line (abandoned, no outcome, nobody on it)").toBe(true);
    expect([third.status, third.outcome, third.home_entrant_id, third.away_entrant_id]).toEqual(["abandoned", null, null, null]);
    // The positive pair: a line that is not void is still public (the semis are recorded walkovers, settled lines with seats).
    const live = all.filter((f) => !isStoredVoidLine(f));
    expect(live.length, "premise: other lines exist").toBeGreaterThan(0);

    const schedule = (await publicSchedule(r.orgSlug, r.comp.slug, r.division.slug)) as { fixtures: { id: string }[] };
    expect(schedule.fixtures.map((f) => f.id), "API schedule: the third-place void line is left out").not.toContain(thirdId);
    expect(schedule.fixtures.map((f) => f.id).sort(), "API schedule: every other line is there").toEqual(live.map((f) => f.id).sort());
    const unknown = await publicFixture(randomUUID()).then(() => null, (e: unknown) => e);
    expect(unknown).toBeInstanceOf(HttpError);
    const err = await publicFixture(thirdId!).then(() => null, (e: unknown) => e);
    expect(err, "public fixture GET: the void third-place line is a 404 like an unknown id").toBeInstanceOf(HttpError);
    expect((err as HttpError).status).toBe(404);
    expect((err as HttpError).status).toBe((unknown as HttpError).status);
    expect((err as HttpError).message).toBe((unknown as HttpError).message);
    expect(await publicFixture(live[0]!.id), "positive pair: a real line answers").toBeTruthy();
  }, 240_000);

  it("W6 n=5: the slideshow's bracket slide keeps the void line's SLOT (geometry) but marks it no-match; the poster's draw has no row for it", async () => {
    const r = await rig();
    const all = await rows(r.division.id);
    const voidIds = new Set(all.filter(isStoredVoidLine).map((f) => f.id));
    expect(voidIds.size, "anti-vacuity: a void line is stored").toBeGreaterThan(0);
    const data = (await getPublicDivision(r.orgSlug, r.comp.slug, r.division.slug))!;
    expect(data.fixtures.length, "premise: the public read carries every line, void included").toBe(all.length);

    const slides = await buildPublicDivisionSlides({ ...data, orgLocale: data.org.default_locale });
    const bracket = slides.find((x) => x.kind === "bracket");
    expect(bracket, "premise: a bracket slide").toBeDefined();
    const nodes = (bracket as { fixtures: { id: string; noMatch?: true }[] }).fixtures;
    expect(nodes.length, "geometry: the slot is kept (every line is on the slide)").toBe(all.length);
    expect(nodes.filter((n) => n.noMatch === true).map((n) => n.id).sort(), "exactly the void lines are marked").toEqual([...voidIds].sort());

    // The organiser's own board slideshow (`buildDivisionSlides`) marks the same slot the same way.
    const board = (await buildDivisionSlides(r.auth, r.division.id, "Open")).find((x) => x.kind === "bracket");
    expect(board, "premise: the organiser board has a bracket slide").toBeDefined();
    const boardNodes = (board as { fixtures: { id: string; noMatch?: true }[] }).fixtures;
    expect(boardNodes.length, "board geometry: every line is on the slide").toBe(all.length);
    expect(boardNodes.filter((n) => n.noMatch === true).map((n) => n.id).sort(), "board: exactly the void lines are marked").toEqual([...voidIds].sort());

    // The screen: the slot is blank, every other node is drawn (a node is the `slide-node` card; the reset "if needed" is its own tile).
    // The channel airs a double elimination as more than one turn, so the nodes are counted across the turns, one draw each: a line drawn
    // twice (or a void line drawn once) would move the count, which a set of the ids would hide.
    const words = channelWords("en");
    const turns = bracketTurns(bracket as Parameters<typeof bracketTurns>[0]);
    expect(turns.length, "premise: the slide airs at least one turn").toBeGreaterThan(0);
    const html = turns.map((turn) => renderToStaticMarkup(createElement(BracketScene, { turn, words }))).join("");
    const tiles = tilesOf(html);
    const drawnIds = tiles.map((tile) => attr(tile, "data-fixture"));
    const cards = (html.match(/data-testid="slide-node"/g) ?? []).length;
    // W6 app PR B Task 11: this division's grand-final reset is "if needed" (reset on, GF1 unplayed), which the slide draws as its own dashed tile (`slide-reset-if-needed`), not as an
    // ordinary node card - so the lines on screen are the node cards plus that one tile. The positive pair: the tile is there (the reset is not silently dropped).
    const ifNeededTiles = (html.match(/data-testid="slide-reset-if-needed"/g) ?? []).length;
    expect(ifNeededTiles, "the reset's place is drawn once, as the 'If needed' tile").toBe(1);
    expect(cards, "anti-vacuity: node cards are drawn").toBeGreaterThan(0);
    expect(drawnIds.filter((id) => voidIds.has(id as string)), "no void line is drawn").toEqual([]);
    expect(cards + ifNeededTiles, "the slide draws every line but the void one, once each").toBe(all.length - voidIds.size);
    expect(new Set(drawnIds).size, "and no line twice").toBe(drawnIds.length);

    const stages = buildDrawModel(
      { stages: data.stages, pools: data.pools, fixtures: data.fixtures, entrantNames: Object.fromEntries(data.entrants.map((e) => [e.id, e.display_name])), poolText: (key) => key },
      (k) => k,
    );
    const drawn = stages.flatMap((g) => g.pools.flatMap((p) => p.rounds.flatMap((rd) => rd.fixtures.map((f) => f.id))));
    expect(drawn.filter((id) => voidIds.has(id)), "poster: no row for the void line").toEqual([]);
    expect(drawn.length, "poster: every other line has its row").toBe(all.length - voidIds.size);
  }, 240_000);

  it("W6 sequence: a line that stops being void is back on every reader", async () => {
    const r = await rig();
    const [v] = (await rows(r.division.id)).filter(isStoredVoidLine);
    expect(v, "premise: a void line").toBeDefined();
    await sql`update fixtures set status = 'scheduled', home_entrant_id = (select id from entrants where division_id = ${r.division.id} order by seed limit 1),
              away_entrant_id = (select id from entrants where division_id = ${r.division.id} order by seed desc limit 1) where id = ${v!.id}`;
    const hub = CompetitionHubDoc.parse(await loadCompetitionHub(r.orgSlug, r.comp.slug, new Date(), { uncached: true }));
    expect(hub.matches.map((m) => m.fixtureId)).toContain(v!.id);
    const schedule = (await publicSchedule(r.orgSlug, r.comp.slug, r.division.slug)) as { fixtures: { id: string }[] };
    expect(schedule.fixtures.map((f) => f.id)).toContain(v!.id);
    expect(await publicFixture(v!.id)).toBeTruthy();
  }, 240_000);
});
