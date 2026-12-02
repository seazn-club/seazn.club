// W6 double elimination, app PR B, Task 11 fix round 1 (I1): the ONE marker of an "if needed" grand-final reset (`isIfNeededReset`, lib/reset-row.ts) as the two public header builders
// emit it - the hub card's `hubHeader` and the match page's `buildMatchCentre` -> `header.ifNeeded`. Both read the same reader, so this table runs through both for every stored form of
// the row and for the lines that must NOT carry it.
//
// The forms are told by stored columns (ext_key, status, outcome, the two seats) which no sport's rule reads, so the table does not vary by sport; it still runs over the whole sport
// registry on both builders, so a builder that began reading a sport field would be seen (anti-vacuity: the sport count and the case count are asserted).
// Expected values come from the rulebook of `reset-row.ts` (design 4.2: a reset row is seated iff owed; `if_needed` is scheduled + no outcome + no seats), never from the code under test.
import { describe, expect, it, vi } from "vitest";

vi.mock("next/cache", () => ({ unstable_cache: (fn: (...args: unknown[]) => unknown) => fn, revalidateTag: vi.fn(), revalidatePath: vi.fn() }));

import { builtinModules } from "@seazn/engine/sports";
import { buildMatchCentre, type MatchCentreInput } from "../match-centre";
import { hubHeader } from "../competition-hub";
import type { PublicFixture } from "../data";
import { MatchCentreHeader, type SideT } from "../match-centre-schema";

const SIDES: [SideT, SideT] = [
  { entrantId: "", name: "Winner of Grand final", short: "", colour: null, badgeUrl: null, masked: false },
  { entrantId: "", name: "Loser of Grand final", short: "", colour: null, badgeUrl: null, masked: false },
];
const NOW = "2026-11-10T12:00:00.000Z";

interface Case {
  name: string;
  row: Record<string, unknown>;
  /** What the rulebook says: is this line an "if needed" reset? */
  ifNeeded: boolean;
}
const reset = (over: Record<string, unknown>): Record<string, unknown> => ({ ext_key: "gf-reset", status: "scheduled", outcome: null, home_entrant_id: null, away_entrant_id: null, ...over });
const CASES: Case[] = [
  { name: "if needed: the reset, scheduled, no outcome, nobody seated", row: reset({}), ifNeeded: true },
  { name: "if needed with a time and a court the organiser set (RB6-G8)", row: reset({ scheduled_at: "2026-11-14T15:30:00.000Z" }), ifNeeded: true },
  { name: "legacy: a row written before `conditional` holds conditional = false - the KEY identifies the reset, not the column", row: reset({ conditional: false }), ifNeeded: true },
  { name: "owed: both finalists seated, scheduled", row: reset({ home_entrant_id: "e1", away_entrant_id: "e2" }), ifNeeded: false },
  { name: "not owed: the stored void line (abandoned, no outcome, nobody seated)", row: reset({ status: "abandoned" }), ifNeeded: false },
  { name: "played: decided", row: reset({ status: "decided", outcome: { kind: "win", winner: "e1", loser: "e2" }, home_entrant_id: "e1", away_entrant_id: "e2" }), ifNeeded: false },
  { name: "a shape the product never writes: one seat held (a legacy staging row) reads null, never 'if needed'", row: reset({ home_entrant_id: "e1" }), ifNeeded: false },
  { name: "GF1 itself, scheduled and unseated before the semi-finals are played: NOT the reset", row: { ...reset({}), ext_key: "gf" }, ifNeeded: false },
  { name: "a fixture with no ext_key (any other format's unseated slot)", row: { ...reset({}), ext_key: null }, ifNeeded: false },
  { name: "another stage's line that only looks like the reset (a different key)", row: { ...reset({}), ext_key: "wb-4-1" }, ifNeeded: false },
];

function fixture(row: Record<string, unknown>): PublicFixture {
  return {
    id: "fx1", division_id: "d1", stage_id: "s1", pool_id: null, round_no: 9, seq_in_round: 1, home_slot_label: null, away_slot_label: null,
    scheduled_at: null, venue: null, court_label: null, venue_name: null, court_name: null, summary: null, last_seq: null, is_final: false, third_place: false, joint_winners_at: null,
    lane: "GF", ...row,
  } as unknown as PublicFixture;
}

function matchCentreHeader(m: (typeof builtinModules)[number], row: Record<string, unknown>) {
  const input: MatchCentreInput = {
    fixture: fixture(row), sportKey: m.key, cfg: m.configSchema.parse(Object.values(m.variants ?? {})[0] ?? {}) as never, events: [], lineups: { home: [], away: [] }, sides: SIDES,
    venueTz: "UTC", locale: "en", now: new Date(NOW), hrefs: { division: "/d", competition: "/c", calendar: null }, stage: null, moduleVersion: null, formatLabel: null,
  };
  return buildMatchCentre(input).header;
}

describe("W6 T11 fix round 1 (I1) - header.ifNeeded from the two public builders", () => {
  it("every form, through hubHeader and buildMatchCentre, over every sport: the marker is present exactly for an 'if needed' reset, and absent (never false) otherwise", () => {
    expect(builtinModules.length, "anti-vacuity: the registry is not empty").toBeGreaterThan(0);
    expect(CASES.filter((c) => c.ifNeeded).length, "anti-vacuity: some case owes the marker").toBeGreaterThan(0);
    expect(CASES.filter((c) => !c.ifNeeded).length, "anti-vacuity: some case owes its absence").toBeGreaterThan(0);
    let checked = 0;
    for (const m of builtinModules) {
      for (const c of CASES) {
        const hub = hubHeader(fixture(c.row), SIDES, m.key, NOW);
        const page = matchCentreHeader(m, c.row);
        for (const [which, h] of [["hubHeader", hub], ["buildMatchCentre", page]] as const) {
          expect(h.ifNeeded, `${m.key} / ${which} / ${c.name}`).toBe(c.ifNeeded ? true : undefined);
          expect(MatchCentreHeader.parse(h).ifNeeded, `${m.key} / ${which} / ${c.name}: survives the schema`).toBe(c.ifNeeded ? true : undefined);
          checked++;
        }
      }
    }
    expect(checked, "every sport x every case x both builders").toBe(builtinModules.length * CASES.length * 2);
  });

  it("the marker never changes the status it sits beside: an 'if needed' reset still reads scheduled, so the hub still buckets it upcoming", () => {
    const hub = hubHeader(fixture(reset({})), SIDES, "badminton", NOW);
    expect([hub.status, hub.ifNeeded]).toEqual(["scheduled", true]);
    const page = matchCentreHeader(builtinModules[0]!, reset({}));
    expect([page.status, page.ifNeeded]).toEqual(["scheduled", true]);
  });

  it("the time the organiser set still reaches the page's status line beside the marker ('Starts ...')", () => {
    const page = matchCentreHeader(builtinModules[0]!, reset({ scheduled_at: "2026-11-14T15:30:00.000Z" }));
    expect(page.ifNeeded).toBe(true);
    expect(page.statusLine?.key).toBe("matchCentre.status.startsAt");
  });
});
