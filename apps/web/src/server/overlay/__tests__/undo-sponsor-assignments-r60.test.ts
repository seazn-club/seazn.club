// Per-sport overlay groups 1-2 G5c, the DB half of R60 (spec `c933be7724`, Q13): a Correct that OPENS a break the original never did takes
// ONE sponsor assignment for it - "a new fact, not a re-air" - for every set sport, on both hosts (`host=phone` first: the relay door reads the
// base tables, the browser the public view), through the REAL loader over a ledger written by the real `scoreEvent` (the atomic Correct: the void
// and the linked replacement in one transaction, `replaces_event_id`).
//
// The ledgers are `undo-opens.ts`'s (shared with the page-side rows in `group12-undo-cards.test.tsx`): the last point of a game or a set is
// recorded to the side that leaves it open, then corrected to the side that closes it. The break the replacement opens is keyed at the
// ORIGINAL's seq (R56: the root), its kind is the one the engine declares for it, and the plan names the replacement's own seq as the opener
// (`openedSeq`, cricket's T3 shape): the datum a page mounted between the two needs to air the SPONSOR once. THIS file proves the plan carries it; the
// page's own airing of it is driven in `group12-undo-cards.test.tsx` (R60: "the SPONSOR half of the same shape"), not here.
//
// Per row, on each host, on a fresh fixture (sponsors on, `busy`, so a minor break takes a card as well):
//   1. before the Correct: the table holds NO row at the original's seq (the original opened nothing);
//   2. after it: ONE new row, at the original's seq, for the engine's break kind; none keyed by the replacement's own seq; the plan serves
//      it and names the replacement as its opener; a second read writes nothing more;
//   3. the second Correct hands the point back: the break is gone again, as an undo - nothing airs, so its assignment is DELETED.
// Every expectation is read off the ledger, the engine's declared kinds and the table before the Correct. `ran` pins rows x hosts EXACTLY.
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("next/cache", () => ({
  unstable_cache: (fn: (...args: unknown[]) => unknown) => fn,
  revalidateTag: vi.fn(),
  revalidatePath: vi.fn(),
}));

import { builtinModules } from "@seazn/engine/sports";
import { sql } from "@/lib/db";
import { sponsorMomentId, type SponsorPlan } from "@/lib/sponsor-plan";
import { OPENS } from "@/components/overlay/__tests__/undo-opens";
import { readAt, write, type Rig } from "./_db-fixture";
import { HOST_DOORS, mapPayload, replay, seedMirror } from "./_db-replay";

const HAS_DB = !!process.env.DATABASE_URL;

beforeAll(() => {
  vi.stubEnv("REALTIME_PUBLISH", "off");
});
afterAll(async () => {
  vi.unstubAllEnvs();
  if (!HAS_DB) return;
  const g = globalThis as { _sql?: { end(): Promise<void> } };
  const c = g._sql;
  g._sql = undefined;
  await c?.end();
});

async function rotationOn(orgId: string, name: string): Promise<void> {
  await sql`insert into sponsors (org_id, name, url, tier, on_stream) values (${orgId}, ${name}, ${"https://example.com/" + encodeURIComponent(name)}, 'partner', true)`;
  await sql`insert into sponsor_stream_settings (org_id, enabled, frequency) values (${orgId}, true, 'busy')`;
}
interface AssignmentRow {
  moment_id: string;
  break_kind: string;
  position: number | null;
  seq: number;
}
const assignmentsOf = (r: Rig) =>
  sql<AssignmentRow[]>`select moment_id, break_kind, position, seq from sponsor_assignments where fixture_id = ${r.fixtureId} order by seq, moment_id`;
const planOf = (plan: SponsorPlan | null | undefined, momentId: string) => (plan?.airings ?? []).find((a) => a.momentId === momentId);

const ran: string[] = [];
const T = 300_000;

describe.skipIf(!HAS_DB)("G5c DB: a Correct that OPENS a break takes ONE sponsor assignment (R60), per set sport and host", () => {
  for (const o of OPENS) {
    for (const { host, door } of HOST_DOORS) {
      it(`${o.sport} / ${o.kind} — ${host} (${door} door): none before, ONE after (at the original's seq), a second read writes nothing, the hand-back deletes it`, async () => {
        const kinds = builtinModules.find((m) => m.key === o.sport)?.naturalBreaks?.kinds.map((k) => k.kind) ?? [];
        expect(kinds, `premise: ${o.sport} declares ${o.kind}`).toContain(o.kind);
        const rig = o.make();
        const m = await seedMirror(rig);
        const r = m.db;
        await rotationOn(r.auth.orgId, `Harbourside ${r.suffix}`);
        await replay(m);
        o.original(rig);
        const [O] = await replay(m);
        const wantId = sponsorMomentId(O!.seq, o.kind);

        // --- 1. before the Correct: the original opened nothing ------------------------------------------------------
        const first = await readAt(r, door);
        expect(first.fellBack, "a KNOWN read").toBeUndefined();
        const before = await assignmentsOf(r);
        expect(before.filter((x) => x.seq === O!.seq), "no assignment at the original's seq (it opened nothing)").toEqual([]);
        expect(planOf(first.sponsorPlan, wantId), "and the plan serves no such break").toBeUndefined();

        // --- 2. the Correct opens the break --------------------------------------------------------------------------
        const corrected = await write(r, o.corrected.type, mapPayload(m, o.corrected.payload(rig)), O);
        expect(corrected.seq, "the replacement is a later seq (the void is at tip+1, the replacement at tip+2)").toBeGreaterThan(O!.seq);
        const after = await readAt(r, door);
        expect(after.fellBack).toBeUndefined();
        const airing = planOf(after.sponsorPlan, wantId);
        expect(airing, "the plan serves the break the Correct opened, keyed at the ORIGINAL's seq").toBeDefined();
        expect(airing!.openedSeq, "and names the replacement's OWN seq as its opener").toBe(corrected.seq);
        const rows = await assignmentsOf(r);
        const atRoot = rows.filter((x) => x.seq === O!.seq);
        expect(atRoot.map((x) => [x.moment_id, x.break_kind]), "ONE new row, at the original's seq, for the engine's kind").toEqual([[wantId, o.kind]]);
        expect(rows.map((x) => x.moment_id), "none keyed by the replacement's own seq").not.toContain(sponsorMomentId(corrected.seq, o.kind));
        expect(rows.length, "every other row is as it was, plus this one").toBe(before.length + 1);
        const again = await readAt(r, door);
        expect(again.fellBack).toBeUndefined();
        expect(await assignmentsOf(r), "a second read writes nothing more").toEqual(rows);
        expect(planOf(again.sponsorPlan, wantId)?.openedSeq, "and still names the replacement once the row is stored").toBe(corrected.seq);

        // --- 3. the second Correct hands the point back ---------------------------------------------------------------
        await write(r, o.back.type, mapPayload(m, o.back.payload(rig)), corrected);
        const gone = await readAt(r, door);
        expect(gone.fellBack).toBeUndefined();
        expect(planOf(gone.sponsorPlan, wantId), "the break is gone again, as an undo").toBeUndefined();
        expect((await assignmentsOf(r)).filter((x) => x.seq === O!.seq), "nothing aired, so its assignment is deleted").toEqual([]);
        ran.push(`${o.sport}:${host}`);
      }, T);
    }
  }

  it("the rows owned are the rows covered (anti-vacuity): every set sport x host ran", () => {
    expect(OPENS.length, "set sports with an R60 ledger").toBe(4);
    expect([...ran].sort()).toEqual(OPENS.flatMap((o) => HOST_DOORS.map((h) => `${o.sport}:${h.host}`)).sort());
  });
});
