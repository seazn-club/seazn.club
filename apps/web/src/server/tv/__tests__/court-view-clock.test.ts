// The court board counts time since the start only where the stream overlay does (owner, 2026-12-08): not for a sport with a
// match clock of its own, and not for chess, where an elapsed 41:01 reads as a chess clock. Every registered sport is read
// through the real view, and through the staff gallery's sample.
//
// The expected answer is never this code's own list: "a clock of its own" is the engine module declaring `<sport>.clock`, and
// "chess" is the overlay drawing that sport with its chess design.
//
// The court-view half needs real Postgres (skipped without DATABASE_URL; CI runs it).
//
// A sport with a clock of its own carries THAT on the board instead (`match.clock`, owner 2026-12-08): written here through the
// console's own door (`scoreEvent`) and read back through the court view. What the screen then draws from it is
// `components/tv/core/__tests__/court-clock.test.tsx`.
import { describe, expect, it, vi } from "vitest";
import { builtinModules } from "@seazn/engine/sports";
import { sql, statementCount } from "@/lib/db";
import { CLOCK_SPORT_KEYS } from "@/lib/sport-clock";
import { seedFixture, write } from "@/server/overlay/__tests__/_db-fixture";
import { createCourt, createVenue } from "@/server/usecases/venues";
import { designFor } from "@/components/overlay/designs";
import { OTHER_CHESS } from "@/components/overlay/designs/other/other-design";
import { keyLabels } from "@/components/tv/designs/__tests__/_frame";
import { at, place, setStatus } from "@/server/usecases/__tests__/_match-day-seed";
import { getCourtView, getWallView } from "../court-view";
import { tvGalleryFrame } from "../gallery";
import { createTvLink } from "../links";
import { tvClockOf } from "../match-clock";
import { HAS_DB, courtLink, pairsOf, registerCourtViewRig, seedDay, start, wholeCellOf } from "./_court-view-rig";

vi.mock("@/server/logger", () => ({ log: { warn: vi.fn(), info: vi.fn(), error: vi.fn(), debug: vi.fn() } }));
// Next's cache has no store outside its server: pass through here. Storing is `match-clock-cache.test.ts`'s, over the real one.
vi.mock("next/cache", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/cache")>()),
  unstable_cache: (fn: (...args: unknown[]) => unknown) => fn,
  revalidateTag: vi.fn(),
  revalidatePath: vi.fn(),
}));

registerCourtViewRig();

const declaresClock = (m: (typeof builtinModules)[number]): boolean =>
  (m.eventSchemas as Record<string, unknown> | undefined)?.[`${m.key}.clock`] !== undefined;
const overlayShowsNoTime = (m: (typeof builtinModules)[number]): boolean => declaresClock(m) || designFor(m.key) === OTHER_CHESS;

const without = builtinModules.filter(overlayShowsNoTime).map((m) => m.key).sort();

describe("which sports the board times", () => {
  it("premise: the engine and the overlay give both answers, so neither half of a sweep is empty", () => {
    expect(builtinModules.filter(declaresClock).length, "sports with a clock of their own").toBeGreaterThan(0);
    expect(builtinModules.filter((m) => designFor(m.key) === OTHER_CHESS).length, "sports drawn as chess").toBeGreaterThan(0);
    expect(without.length).toBeLessThan(builtinModules.length);
  });

  it("the staff gallery's live sample, for every registered sport", () => {
    const silent: string[] = [];
    let checked = 0;
    for (const m of builtinModules) {
      const frame = tvGalleryFrame({ sport: m.key, state: "live", labels: keyLabels, locale: "en" });
      expect(frame.sportKey, "premise: the sample is this sport's").toBe(m.key);
      if (frame.match!.elapsed === null) silent.push(m.key);
      else expect(frame.match!.elapsed, m.key).toBeGreaterThan(0);
      checked++;
    }
    expect(checked).toBe(builtinModules.length);
    expect(silent.sort()).toEqual(without);
  });
});

describe.skipIf(!HAS_DB)("getCourtView: time since the start", () => {
  it("a match started three minutes ago, in every registered sport: 180 seconds, or none where the overlay shows none", async () => {
    const day = await seedDay();
    const { p1, p2 } = pairsOf(day);
    const f = day.comp.fixtures.find((x) => [x.home, x.away].includes(p1.id) && [x.home, x.away].includes(p2.id))!;
    await place(day, f.id, 0, day.courts.c1);
    await start(day, f.id, 5);
    const link = await courtLink(day, day.courts.c1);
    const got: Record<string, number | null> = {};
    for (const m of builtinModules) {
      // One court, one match, its division read as each sport in turn: the clock rule reads nothing else.
      await sql`update divisions set sport_key = ${m.key}, module_version = ${m.version} where id = ${day.comp.divisionId}`;
      const view = await getCourtView(link.code, at(8));
      expect([view.sportKey, view.state], `premise: ${m.key} is the match on the board`).toEqual([m.key, "live"]);
      got[m.key] = view.match!.elapsed;
    }
    expect(Object.keys(got)).toHaveLength(builtinModules.length);
    expect(got).toEqual(Object.fromEntries(builtinModules.map((m) => [m.key, overlayShowsNoTime(m) ? null : 180])));
  }, 120_000);
});

describe.skipIf(!HAS_DB)("getCourtView: the sport's own match clock", () => {
  it("each clock sport through the console's door: none before the clock starts, then the clock; none on a wall cell or once the match is not in play", async () => {
    let checked = 0;
    for (const sport of CLOCK_SPORT_KEYS) {
      const rig = await seedFixture(sport);
      const [division] = await sql<{ competition_id: string }[]>`select competition_id from divisions where id = ${rig.divisionId}`;
      const venue = await createVenue(rig.auth, { name: "Hall A", sort: 0 });
      const court = await createCourt(rig.auth, venue.id, { name: "Court 1", sort: 0, tags: [] });
      await sql`update fixtures set court_id = ${court.id}, venue_id = ${venue.id}, scheduled_at = now() where id = ${rig.fixtureId}`;
      const link = await createTvLink(rig.auth, { kind: "court", competitionId: division!.competition_id, courtId: court.id });
      const wall = await createTvLink(rig.auth, { kind: "wall", competitionId: division!.competition_id });

      await write(rig, "core.start", {});
      const started = await getCourtView(link.code);
      expect([started.state, started.match!.fixtureId], `premise: ${sport} is the live match`).toEqual(["live", rig.fixtureId]);
      expect(started.match!.clock, `${sport}: no clock before the scorer starts it`).toBeNull();

      const phase = sport === "football" ? "H1" : sport === "hockey" ? "Q1" : "P1";
      await write(rig, `${sport}.clock`, { running: true, at: { period: phase, elapsed: 0 } });
      const [row] = await sql<{ recorded_at: Date }[]>`
        select recorded_at from score_events where fixture_id = ${rig.fixtureId} and type = ${`${sport}.clock`}`;
      const running = await getCourtView(link.code);
      expect(running.match!.clock!.clock, sport).toMatchObject({ phase, running: true, anchorSeconds: 0, anchorAtWallMs: row!.recorded_at.getTime() });
      expect(running.match!.elapsed, `${sport}: never both clocks`).toBeNull();

      const cell = wholeCellOf(await getWallView(wall.code), "Court 1");
      expect(cell.match!.fixtureId, "premise: the wall shows the same match").toBe(rig.fixtureId);
      expect(cell.match!.clock, `${sport}: a wall cell carries none`).toBeNull();

      await setStatus(rig.fixtureId, "scheduled");
      const idle = await getCourtView(link.code);
      expect([idle.state, idle.match!.fixtureId], "premise: the same match, no longer in play").toEqual(["upnext", rig.fixtureId]);
      expect(idle.match!.clock, `${sport}: not live, no clock`).toBeNull();
      checked++;
    }
    expect(checked).toBe(CLOCK_SPORT_KEYS.size);
    expect(checked).toBeGreaterThan(0);
  }, 120_000);

  it("a sport with no clock of its own costs the board no read (the pair: a clock sport is read)", async () => {
    const rig = await seedFixture("football");
    await write(rig, "core.start", {});
    await write(rig, "football.clock", { running: true, at: { period: "H1", elapsed: 0 } });
    const at2 = { lastSeq: 2, rulesVersion: 0, moduleVersion: (await sql<{ v: string }[]>`select module_version as v from divisions where id = ${rig.divisionId}`)[0]!.v };
    let checked = 0;
    for (const m of builtinModules.filter((x) => !declaresClock(x))) {
      const before = statementCount();
      expect(await tvClockOf(rig.fixtureId, m.key, at2), m.key).toBeNull();
      expect(statementCount() - before, `${m.key}: statements`).toBe(0);
      checked++;
    }
    expect(checked).toBeGreaterThan(0);
    const before = statementCount();
    expect(await tvClockOf(rig.fixtureId, "football", at2)).not.toBeNull();
    expect(statementCount()).toBeGreaterThan(before);
    // Bounded at the score on the board: a clock event past it is not read.
    expect(await tvClockOf(rig.fixtureId, "football", { ...at2, lastSeq: 1 })).toBeNull();
    expect(await tvClockOf(rig.fixtureId, "football", { ...at2, lastSeq: null }), "nothing recorded").toBeNull();
  }, 60_000);
});

