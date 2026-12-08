// The court board counts time since the start only where the stream overlay does (owner, 2026-12-08): not for a sport with a
// match clock of its own, and not for chess, where an elapsed 41:01 reads as a chess clock. Every registered sport is read
// through the real view, and through the staff gallery's sample.
//
// The expected answer is never this code's own list: "a clock of its own" is the engine module declaring `<sport>.clock`, and
// "chess" is the overlay drawing that sport with its chess design.
//
// The court-view half needs real Postgres (skipped without DATABASE_URL; CI runs it).
import { describe, expect, it, vi } from "vitest";
import { builtinModules } from "@seazn/engine/sports";
import { sql } from "@/lib/db";
import { designFor } from "@/components/overlay/designs";
import { OTHER_CHESS } from "@/components/overlay/designs/other/other-design";
import { keyLabels } from "@/components/tv/designs/__tests__/_frame";
import { at, place } from "@/server/usecases/__tests__/_match-day-seed";
import { getCourtView } from "../court-view";
import { tvGalleryFrame } from "../gallery";
import { HAS_DB, courtLink, pairsOf, registerCourtViewRig, seedDay, start } from "./_court-view-rig";

vi.mock("@/server/logger", () => ({ log: { warn: vi.fn(), info: vi.fn(), error: vi.fn(), debug: vi.fn() } }));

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
