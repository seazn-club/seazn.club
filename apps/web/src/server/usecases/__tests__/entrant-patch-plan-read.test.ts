// The plan's entrant cap is an entitlement read, made OUTSIDE the tenant transaction (the pool self-deadlock, lib/db.ts). `patchEntrant`
// needs it only when the patch brings a departed entrant back (a Reinstate takes a place again); every other status patch - a rename, a
// live entrant's status, a withdrawal, a departed entrant moved between departed statuses - pays no entitlement read.
//
// The read is counted at the entitlement resolver itself (`getLimit`, wrapped and delegating), by the cap's own key, so a door that
// reads the plan for a patch that cannot need it fails here; the Reinstate case proves the counter sees a read when there is one.
//
// Single sport: football - what is read is a function of the patch and the entrant's stored status, not of the sport; the sport sweep of
// the cap itself lives in entrant-plan-cap.test.ts.
//
// Real Postgres required (skipped without DATABASE_URL).
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/entitlements", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/entitlements")>();
  return { ...actual, getLimit: vi.fn(actual.getLimit) };
});

import { randomUUID } from "node:crypto";
import { sql } from "@/lib/db";
import { getLimit } from "@/lib/entitlements";
import { createCompetition } from "../competitions";
import { createDivision } from "../divisions";
import { patchEntrant } from "../entrants";
import { ENTRANT_CAP_KEY } from "../entrant-plan-cap";
import { seedOwner } from "./_external-play-seed";

const HAS_DB = !!process.env.DATABASE_URL;

afterAll(async () => {
  if (HAS_DB) await sql.end({ timeout: 2 }).catch(() => undefined);
});

/** How many times the plan's entrant cap was asked of the resolver since the last clear. */
const capReads = (): number => vi.mocked(getLimit).mock.calls.filter((c) => c[1] === ENTRANT_CAP_KEY).length;

beforeEach(() => {
  vi.mocked(getLimit).mockClear();
});

describe.skipIf(!HAS_DB)("patchEntrant reads the plan only when the patch reinstates a departed entrant", () => {
  async function rig() {
    const auth = await seedOwner();
    const competition = await createCompetition(auth, {
      name: "Patch Cup " + randomUUID().slice(0, 6),
      visibility: "private",
      branding: {},
      starts_on: "2030-11-01",
      ends_on: "2030-11-02",
    });
    const division = await createDivision(auth, competition.id, { name: "Open", slug: "open", sport_key: "football", variant_key: "11-a-side", config: {} } as never);
    const rows = await sql<{ id: string; status: string }[]>`
      insert into entrants (division_id, kind, display_name, status)
      values (${division.id}, 'team', 'Live', 'confirmed'), (${division.id}, 'team', 'Left', 'withdrawn'), (${division.id}, 'team', 'Out', 'disqualified')
      returning id, status`;
    const idOf = (status: string): string => rows.find((r) => r.status === status)!.id;
    return { auth, live: idOf("confirmed"), withdrawn: idOf("withdrawn"), disqualified: idOf("disqualified") };
  }

  it("a rename, a live entrant's status, a withdrawal and a move between departed statuses read nothing; a Reinstate reads the plan once", async () => {
    const r = await rig();
    const cases: [string, () => Promise<unknown>, number][] = [
      ["a rename", () => patchEntrant(r.auth, r.live, { display_name: "Renamed" }), 0],
      ["a live entrant's status", () => patchEntrant(r.auth, r.live, { status: "registered" }), 0],
      ["a withdrawal", () => patchEntrant(r.auth, r.live, { status: "withdrawn" }), 0],
      ["a departed entrant moved to another departed status", () => patchEntrant(r.auth, r.disqualified, { status: "withdrawn" }), 0],
      ["a Reinstate", () => patchEntrant(r.auth, r.withdrawn, { status: "confirmed" }), 1],
    ];
    let checked = 0;
    for (const [name, run, reads] of cases) {
      vi.mocked(getLimit).mockClear();
      await run();
      expect(capReads(), `${name}: plan reads`).toBe(reads);
      checked += 1;
    }
    expect(checked, "patches driven").toBe(cases.length);
  }, 120_000);
});
