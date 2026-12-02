// Per-sport overlay groups 1-2 G3u, the DB half (R40, Step 1 "the ledger is written through the real `scoreEvent`,
// `assertUndoTarget` included") — the write path's UNDO ENVELOPE for every event kind the G3u rows own, on a real database.
//
// ONE REGISTRY. The rows are `components/overlay/__tests__/undo-rows.ts` (the no-DB half's own table: football goal / card /
// second_yellow / penalty / kick, hockey and ice hockey goal / suspension / attempt / set piece, the group 2 set-winning point of
// four sports, tennis ACE). Each is built on a `LedgerRig` through the engine's schemas and the write path's strict gate, then
// MIRRORED onto a real fixture (`_db-replay.ts`) event by event through `scoreEvent`. Nothing here types a payload.
//
// WHAT EACH ROW PROVES, per kind, through `scoreEvent` and the real loader on BOTH doors (the phone reads the base tables, the
// browser source the public view):
//   - a non-target is refused with its own terminal wire code and WRITES NOTHING: a malformed id (UNDO_NOOP), an id no ledger
//     holds (UNDO_TARGET_MISSING), an event of ANOTHER fixture of the same org (UNDO_TARGET_MISSING: the fixture clause, not RLS);
//   - the right target succeeds: ONE `core.void` row at tip + 1 naming it, and the route's answer equals the answer from before
//     the event existed (`canon`, the no-DB half's own position-stripped comparison), on both doors, both KNOWN reads;
//   - after the void the same target is UNDO_ALREADY_VOIDED, the void is UNDO_NOT_UNDOABLE, a Correct of it is
//     UNDO_ALREADY_VOIDED, a Correct to another type is 422 CORRECTION_TYPE_MISMATCH, a stale `expected_seq` is SEQ_CONFLICT;
//   - a re-record is a NEW event (new id, new seq) and the answer equals the one the first record gave;
//   - the atomic Correct (R55) of that record: void at tip + 1, the replacement at tip + 2 carrying `replaces_event_id`, the
//     answer naming the void, and the answer afterwards EQUAL to the answer before it — no read counts the moment twice; an undo
//     of the replacement then takes the answer back to the state before the moment.
//
// Every refusal code is also asserted to be one the pad's transport classifies TERMINAL (`TERMINAL_CONFLICT_CODES`), the contract
// the pad stops renegotiating on. `ran` pins rows × steps EXACTLY (anti-vacuity: zero is a failure).
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("next/cache", () => ({
  unstable_cache: (fn: (...args: unknown[]) => unknown) => fn,
  revalidateTag: vi.fn(),
  revalidatePath: vi.fn(),
}));

import { randomUUID } from "node:crypto";
import { sql } from "@/lib/db";
import { TERMINAL_CONFLICT_CODES } from "@/components/v2/scorepad/transport";
import { canon } from "@/components/overlay/__tests__/undo-path";
import { rows, type Row } from "@/components/overlay/__tests__/undo-rows";
import { scoreEvent } from "@/server/usecases/scoring";
import { tipOf, type Rig } from "./_db-fixture";
import { HOST_DOORS, mapPayload, readBothHosts, replay, sameOrgOtherFixture, seedMirror, type HostName, type Mirror } from "./_db-replay";

const HAS_DB = !!process.env.DATABASE_URL;

beforeAll(() => {
  // Nothing a local run does may reach a live realtime project (`lib/realtime.ts`).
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

const ROWS: readonly Row[] = rows();
/** What was proven, per row and step (the counters the pins at the end read). */
const ran: string[] = [];
const T = 240_000;

/** What a refused write answers, never throwing: the status, the wire code and (for an engine error) its code. */
async function refusal(p: Promise<unknown>): Promise<{ status: number | undefined; code: string | undefined }> {
  try {
    await p;
  } catch (e) {
    const err = e as { status?: number; code?: string };
    return { status: err.status, code: err.code };
  }
  throw new Error("premise: the write was meant to be refused and was accepted");
}

/** Both doors' answers, each a KNOWN read (no fallback, a folded row), as the position-stripped state the page draws from. */
async function stateOn(r: Rig, why: string): Promise<Record<HostName, unknown>> {
  const both = await readBothHosts(r);
  const out = {} as Record<HostName, unknown>;
  for (const { host } of HOST_DOORS) {
    const w = both[host];
    expect(w.fellBack, `${why} (${host}): a KNOWN read, never a fallback (two fallback answers would be equal vacuously)`).toBeUndefined();
    expect(w.lastSeq, `${why} (${host}): folded`).toBeGreaterThan(0);
    out[host] = canon(w);
  }
  return out;
}
const lastSeqOf = async (r: Rig, host: HostName): Promise<number> => {
  const both = await readBothHosts(r);
  return both[host].lastSeq as number;
};
const ledgerRows = (r: Rig) =>
  sql<{ seq: number; id: string; type: string; voids_event_id: string | null; replaces_event_id: string | null }[]>`
    select seq, id, type, voids_event_id, replaces_event_id from score_events where fixture_id = ${r.fixtureId} order by seq`;

describe.skipIf(!HAS_DB)("G3u DB: the undo envelope through scoreEvent for every group 1/2 event kind", () => {
  for (const row of ROWS) {
    it(`${row.matrix}: refusals write nothing; the undo, the re-record and the Correct leave the route's answer where the ledger says`, async () => {
      const rig = row.make(true);
      const m: Mirror = await seedMirror(rig);
      const r = m.db;
      await replay(m);
      row.neighbour(rig);
      await replay(m);
      const noMoment = await stateOn(r, "before the subject");

      // THE SUBJECT, recorded through the console's door.
      const subjectEnv = row.rec(rig);
      const [S] = await replay(m);
      expect(S, "premise: the subject was written").toBeDefined();
      const withMoment = await stateOn(r, "with the subject");
      for (const { host } of HOST_DOORS) {
        expect(JSON.stringify(withMoment[host]), `${host}: the subject changes the answer (else the equality below is vacuous)`).not.toBe(JSON.stringify(noMoment[host]));
      }
      expect(m.ids.get(subjectEnv.id), "the mirror maps the subject").toBe(S!.event_id);

      // --- a non-target is refused, and writes nothing -----------------------------------------------------------------
      const tip0 = await tipOf(r);
      const other = await sameOrgOtherFixture(r);
      const otherTip = await tipOf(other);
      const asVoid = (target: unknown, expectedSeq = tip0) => scoreEvent(r.auth, r.fixtureId, { expected_seq: expectedSeq, type: "core.void", payload: { event_id: target } } as never);
      const refusals: [string, () => Promise<unknown>, number, string][] = [
        ["a malformed id", () => asVoid("not-a-uuid"), 409, "UNDO_NOOP"],
        ["no event id at all", () => scoreEvent(r.auth, r.fixtureId, { expected_seq: tip0, type: "core.void", payload: {} } as never), 409, "UNDO_NOOP"],
        ["an id no ledger holds", () => asVoid(randomUUID()), 409, "UNDO_TARGET_MISSING"],
        ["an event of ANOTHER fixture of the same org", () => scoreEvent(r.auth, other.fixtureId, { expected_seq: otherTip, type: "core.void", payload: { event_id: S!.event_id } } as never), 409, "UNDO_TARGET_MISSING"],
        // R55: the Correct is held to every gate its void would meet alone, and a replacement of another type is refused by name.
        ["a Correct to another type", () => scoreEvent(r.auth, r.fixtureId, { expected_seq: tip0, type: "core.start", payload: {}, replaces_event_id: S!.event_id } as never), 422, "CORRECTION_TYPE_MISMATCH"],
      ];
      for (const [what, p, status, code] of refusals) {
        const got = await refusal(p());
        expect(got, what).toEqual({ status, code });
        if (status === 409) expect(TERMINAL_CONFLICT_CODES.has(code), `${what}: the pad treats ${code} as terminal`).toBe(true);
        ran.push(`${row.sport}/${row.kind}:refusal`);
      }
      // A stale `expected_seq` is the retryable refusal, never a terminal one.
      const stale = await refusal(asVoid(S!.event_id, tip0 - 1));
      expect(stale.code, "a stale expected_seq").toBe("SEQ_CONFLICT");
      expect(TERMINAL_CONFLICT_CODES.has("SEQ_CONFLICT"), "SEQ_CONFLICT is renegotiable, not terminal").toBe(false);
      ran.push(`${row.sport}/${row.kind}:stale`);
      expect(await tipOf(r), "every refusal wrote nothing").toBe(tip0);
      expect(await tipOf(other), "…and none touched the other fixture").toBe(otherTip);
      expect(JSON.stringify(await stateOn(r, "after the refusals"))).toBe(JSON.stringify(withMoment));

      // --- the right target succeeds ----------------------------------------------------------------------------------
      // The rig takes the subject back (`core.void`, the pad's Undo) and the mirror writes that void through `scoreEvent`.
      rig.voidOf(subjectEnv);
      const [V] = await replay(m);
      expect(V!.seq, "the void takes the next slot").toBe(tip0 + 1);
      const afterVoid = await ledgerRows(r);
      expect(afterVoid.at(-1), "ONE core.void row naming the subject").toMatchObject({ seq: tip0 + 1, type: "core.void", voids_event_id: S!.event_id, replaces_event_id: null });
      expect(afterVoid.filter((e) => e.voids_event_id === S!.event_id), "exactly one void of the subject").toHaveLength(1);
      const undone = await stateOn(r, "after the undo");
      for (const { host } of HOST_DOORS) {
        expect(JSON.stringify(undone[host]), `${host}: the answer after the undo is the answer from before the event`).toBe(JSON.stringify(noMoment[host]));
      }
      ran.push(`${row.sport}/${row.kind}:undo`);

      // --- after the void ---------------------------------------------------------------------------------------------
      const tip1 = await tipOf(r);
      const post: [string, () => Promise<unknown>, number, string][] = [
        ["the same target again", () => asVoid(S!.event_id, tip1), 409, "UNDO_ALREADY_VOIDED"],
        ["the void itself", () => asVoid(V!.event_id, tip1), 409, "UNDO_NOT_UNDOABLE"],
        ["a Correct of the undone event", () => scoreEvent(r.auth, r.fixtureId, { expected_seq: tip1, type: subjectEnv.type, payload: mapPayload(m, subjectEnv.payload), replaces_event_id: S!.event_id } as never), 409, "UNDO_ALREADY_VOIDED"],
      ];
      for (const [what, p, status, code] of post) {
        expect(await refusal(p()), what).toEqual({ status, code });
        expect(TERMINAL_CONFLICT_CODES.has(code), `${what}: terminal`).toBe(true);
        ran.push(`${row.sport}/${row.kind}:post-void`);
      }
      expect(await tipOf(r), "the post-void refusals wrote nothing").toBe(tip1);

      // --- the re-record: a NEW event ----------------------------------------------------------------------------------
      const again = row.rec(rig);
      expect(again.id, "premise: a re-record is a new rig event").not.toBe(subjectEnv.id);
      const [S2] = await replay(m);
      expect(S2!.event_id, "a new event id").not.toBe(S!.event_id);
      expect(S2!.seq, "a new, later seq").toBeGreaterThan(S!.seq);
      const rerecorded = await stateOn(r, "after the re-record");
      for (const { host } of HOST_DOORS) {
        expect(JSON.stringify(rerecorded[host]), `${host}: the re-record's answer is the first record's`).toBe(JSON.stringify(withMoment[host]));
      }
      ran.push(`${row.sport}/${row.kind}:rerecord`);

      // --- the atomic Correct (R55) of the re-record -------------------------------------------------------------------
      const tip2 = await tipOf(r);
      const corrected = await scoreEvent(r.auth, r.fixtureId, {
        expected_seq: tip2,
        type: subjectEnv.type,
        payload: mapPayload(m, subjectEnv.payload),
        replaces_event_id: S2!.event_id,
      } as never);
      expect(corrected.seq, "the replacement takes tip + 2").toBe(tip2 + 2);
      expect(corrected.void_event, "the answer names the void it wrote one slot before").toMatchObject({ seq: tip2 + 1 });
      const pair = (await ledgerRows(r)).filter((e) => e.seq > tip2);
      expect(pair.map((e) => [e.seq, e.type, e.voids_event_id, e.replaces_event_id]), "the void first, then the linked replacement").toEqual([
        [tip2 + 1, "core.void", S2!.event_id, null],
        [tip2 + 2, subjectEnv.type, null, S2!.event_id],
      ]);
      const afterCorrect = await stateOn(r, "after the Correct");
      for (const { host } of HOST_DOORS) {
        expect(JSON.stringify(afterCorrect[host]), `${host}: a Correct to the same record leaves the answer — never counted twice`).toBe(JSON.stringify(withMoment[host]));
      }
      // …and the Correct's replacement is undoable like any event: back to the state before the moment.
      await scoreEvent(r.auth, r.fixtureId, { expected_seq: corrected.seq, type: "core.void", payload: { event_id: corrected.event_id } } as never);
      const afterUndoOfCorrect = await stateOn(r, "after the undo of the replacement");
      for (const { host } of HOST_DOORS) {
        expect(JSON.stringify(afterUndoOfCorrect[host]), `${host}: the undo of the replacement`).toBe(JSON.stringify(noMoment[host]));
      }
      expect(await lastSeqOf(r, "phone"), "the loader folded through the last write").toBe(corrected.seq + 1);
      ran.push(`${row.sport}/${row.kind}:correct`);
    }, T);
  }

  it("the rows owned are the rows covered: every registry row ran every step (anti-vacuity)", () => {
    expect(ROWS.length, "the registry owns rows").toBeGreaterThan(0);
    const STEPS = { refusal: 5, stale: 1, undo: 1, "post-void": 3, rerecord: 1, correct: 1 } as const;
    let covered = 0;
    for (const row of ROWS) {
      for (const [step, n] of Object.entries(STEPS)) {
        const got = ran.filter((x) => x === `${row.sport}/${row.kind}:${step}`).length;
        expect(got, `${row.sport}/${row.kind}: ${step}`).toBe(n);
        covered++;
      }
    }
    expect(covered).toBe(ROWS.length * Object.keys(STEPS).length);
  });
});
