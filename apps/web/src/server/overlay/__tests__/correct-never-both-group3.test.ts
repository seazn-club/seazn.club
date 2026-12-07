// Per-sport overlay group 3 H5u, the DB half (R54, R55, R56: "never both events", the group 3 sports) — a Correct of a carrom BOARD, a
// generic SCORE press and a chess RESULT lands as ONE request through the REAL write path, and a read landing in any seam of it never
// sees both events, never neither, on both doors. This is `correct-never-both.test.ts` (groups 1-2: football, tennis) over group 3:
//
//   LANDING  The Correct is ONE `scoreEvent` call carrying `replaces_event_id`: the ledger gains exactly the void of the original at
//            tip + 1 and the replacement at tip + 2, the replacement's `replaces_event_id` naming the original (the pad's own path,
//            `runAmend` -> `submitCorrection`, sends this one request: R55).
//   I1       IN FLIGHT. A second connection holds an UNCOMMITTED row at the slot the replacement needs (tip + 2), so the transaction has
//            written its void and WAITS on the replacement. A reader lands there: the ledger holds NOTHING past the old tip and the
//            loader's answer on both doors equals the answer from before the Correct.
//   I2       COMMIT BETWEEN THE ROW READ AND THE FOLD. A Correct that commits between the loader's row read and its fold must not leak
//            into the fold bounded at the row's seq (R40 rule 6).
//   PAIR     The pre-#1333 shape, written on purpose: a plain replacement, a read, then the void. For a BOARD and a press the read
//            BETWEEN sees both events (the state I1 and I2 must never show - the proof the equality can fail). For a chess RESULT the
//            plain replacement is REFUSED by the strict fold (a decided match takes no second result), which is why the pre-R55 pad
//            could not Correct the event that decided a match at all; the PAIR there is the refusal, asserted.
//
// Three cases: carrom (a board corrected to the OTHER side, so a double count reads two boards), generic (a +1 corrected to the other
// side: 1-1) and chess (a result corrected to the other side's win). Every expected figure is the ENGINE's own `summary()` over a rig of
// the same ledger (`newLedger`), never a number typed here.
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const HOOK = vi.hoisted(() => ({ beforeFold: null as null | (() => Promise<void>), fired: 0 }));
vi.mock("next/cache", () => ({
  // A passthrough, but a hook may run just BEFORE the fold the loader asks for (and only that one): the loader has read its
  // row by then, so a write staged here commits between its two reads.
  unstable_cache: (fn: (...args: unknown[]) => Promise<unknown>, keyParts: readonly string[]) =>
    async (...args: unknown[]) => {
      const hook = HOOK.beforeFold;
      if (hook !== null && String(keyParts[0]).startsWith("overlay-fold")) {
        HOOK.beforeFold = null;
        HOOK.fired++;
        await hook();
      }
      return fn(...args);
    },
  revalidateTag: vi.fn(),
  revalidatePath: vi.fn(),
}));

import postgres from "postgres";
import { connectionOptions, sql } from "@/lib/db";
import type { OverlayLiveData } from "@/components/public-site/live-score-data";
import { scoreEvent } from "@/server/usecases/scoring";
import { AWAY, HOME, newLedger, type LedgerRig } from "./_ledgers";
import { bankBoard, carromRig } from "./_carrom-rig";
import { tipOf, write, readAt, type Rig, type Written } from "./_db-fixture";
import { HOST_DOORS, mapPayload, replay, seedMirror, type Mirror } from "./_db-replay";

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

// ---------------------------------------------------------------------------------------------------------------------
// The two rows: a ledger builder per state, so the ENGINE says what each state reads.
// ---------------------------------------------------------------------------------------------------------------------
type Side = "home" | "away";
interface Case {
  name: string;
  sport: string;
  /** The subject's type, and a rig carrying the ledger with the subject recorded for each of `sides` in order. */
  type: string;
  rig(sides: readonly Side[]): LedgerRig;
  /** False where a second subject is refused by the strict fold (chess: a decided match takes no second result). */
  canDouble: boolean;
}
const sideId = (rig: LedgerRig, s: Side): string => (s === "home" ? rig.home : rig.away);
const carromBoards = (sides: readonly Side[]): LedgerRig => {
  const rig = carromRig();
  for (const s of sides) bankBoard(rig, s === "home" ? HOME : AWAY, 4);
  return rig;
};
const genericPresses = (sides: readonly Side[]): LedgerRig => {
  const rig = newLedger("generic", { variant: "score" });
  rig.add("core.start", {});
  for (const s of sides) rig.add("generic.score", { by: sideId(rig, s), points: 1 });
  return rig;
};
const chessResults = (sides: readonly Side[]): LedgerRig => {
  const rig = newLedger("boardgame", { cfg: { variant: "classical" } });
  rig.add("core.start", {});
  for (const s of sides) rig.add("boardgame.result", { winner: sideId(rig, s), method: "checkmate" });
  return rig;
};
const CASES: readonly Case[] = [
  { name: "carrom: a board corrected to the other side", sport: "carrom", type: "carrom.board.summary", rig: carromBoards, canDouble: true },
  { name: "generic: a press corrected to the other side", sport: "generic", type: "generic.score", rig: genericPresses, canDouble: true },
  { name: "chess: a result corrected to the other side's win", sport: "boardgame", type: "boardgame.result", rig: chessResults, canDouble: false },
];

/** The figures a page draws a score from, off a wire: its headline and the per-side summary, plus every subject event the
 *  window holds. (The window is the page's own source of moments, so a double there is a double airing.) */
const figures = (w: OverlayLiveData, type: string) => ({
  headline: w.summary?.headline,
  perSide: w.summary?.perSide,
  subjects: (w.recent ?? []).filter((e) => e.type === type).length,
});

/** The engine's own figures for `rig`'s ledger, its rig ids mapped onto the database fixture's. */
function engineFigures(m: Mirror, rig: LedgerRig, type: string) {
  const s = JSON.parse(JSON.stringify(rig.summary())) as { headline: string; perSide: unknown };
  return {
    headline: s.headline,
    perSide: mapPayload(m, s.perSide),
    subjects: rig.fold().active.filter((e) => e.type === type).length,
  };
}

// ---------------------------------------------------------------------------------------------------------------------
// The seam: an uncommitted row at the slot a Correct's second write needs.
// ---------------------------------------------------------------------------------------------------------------------
async function withReplacementSlotHeld<T>(r: Rig, tip: number, run: (waiting: () => Promise<void>) => Promise<T>): Promise<T> {
  const url = process.env.DATABASE_URL!;
  const { ssl, schema } = connectionOptions(url);
  // A SEPARATE client, never the app pool: the blocker must not compete for the pool's five connections (a cold run stalled).
  const holder = postgres(url, { max: 1, ssl, connection: { search_path: schema } });
  let release: () => void = () => {};
  const gate = new Promise<void>((res) => (release = res));
  const STOP = new Error("rollback the blocker");
  let inserted: () => void = () => {};
  const placed = new Promise<void>((res) => (inserted = res));
  const held = holder
    .begin(async (tx) => {
      // The slot the replacement takes (tip + 2): unique on (fixture_id, seq), so a second insert there WAITS on this row.
      await tx`insert into score_events (fixture_id, seq, type, payload) values (${r.fixtureId}, ${tip + 2}, 'core.start', '{}'::jsonb)`;
      inserted();
      await gate;
      throw STOP;
    })
    .catch((e: unknown) => {
      if (e !== STOP) throw e;
    });
  try {
    await placed;
    // The Correct's second write is parked on the blocker's row: its backend waits on a lock in an `insert into score_events`.
    const waiting = async () => {
      for (let i = 0; i < 200; i++) {
        const [row] = await sql<{ n: number }[]>`
          select count(*)::int as n from pg_stat_activity
           where wait_event_type = 'Lock' and query ilike '%insert into score_events%' and pid <> pg_backend_pid()`;
        if (row!.n > 0) return;
        await new Promise((res) => setTimeout(res, 25));
      }
      throw new Error("premise: the Correct's second write never waited on the held slot");
    };
    // `run` hands back the Correct's pending outcome INSIDE an object: returned bare, the async callback would adopt it and
    // wait for a commit that only the release below allows.
    const out = await run(waiting);
    release();
    return out;
  } finally {
    release();
    await held;
    await holder.end({ timeout: 5 });
  }
}

const rowsPast = async (r: Rig, tip: number) =>
  (await sql<{ seq: number; type: string; voids_event_id: string | null; replaces_event_id: string | null }[]>`
    select seq, type, voids_event_id, replaces_event_id from score_events where fixture_id = ${r.fixtureId} and seq > ${tip} order by seq`);

describe.skipIf(!HAS_DB)("H5u DB: a Correct of a group 3 event lands as one request and no read sees both events (R54, R55, R56)", () => {
  for (const c of CASES) {
    for (const { host, door } of HOST_DOORS) {
      it(`${c.name} — ${host} (${door} door): in flight, between the row read and the fold, and the pre-#1333 pair`, async () => {
        const origRig = c.rig(["away"]);
        const m = await seedMirror(origRig);
        const r = m.db;
        const original = (await replay(m)).at(-1)!;
        expect(original, "premise: the original (the ledger's last write) was written").toBeDefined();
        const subjectPayload = (rig: LedgerRig, n: number) => mapPayload(m, rig.events.filter((e) => e.type === c.type)[n]!.payload);

        const S0 = engineFigures(m, origRig, c.type);
        const S1 = engineFigures(m, c.rig(["home"]), c.type);
        const BOTH = c.canDouble ? engineFigures(m, c.rig(["away", "home"]), c.type) : null;
        expect(S0.subjects, "premise: one subject in the original state").toBe(1);
        expect(S1.subjects).toBe(1);
        expect(JSON.stringify([S0.headline, S0.perSide]), "premise: the engine tells the original from the correction").not.toBe(JSON.stringify([S1.headline, S1.perSide]));
        if (BOTH !== null) {
          expect(BOTH.subjects, "premise: the double state holds two").toBe(2);
          expect(JSON.stringify([BOTH.headline, BOTH.perSide]), "premise: …and both from either (a double count is visible)").not.toBe(JSON.stringify([S0.headline, S0.perSide]));
          expect(JSON.stringify([BOTH.headline, BOTH.perSide])).not.toBe(JSON.stringify([S1.headline, S1.perSide]));
        }

        // Every answer a reader receives, with the state it showed; the pins at the end read these.
        const seen: { when: string; wire: OverlayLiveData }[] = [];
        const read = async (when: string): Promise<OverlayLiveData> => {
          const w = await readAt(r, door);
          expect(w.fellBack, `${when}: a KNOWN read`).toBeUndefined();
          seen.push({ when, wire: w });
          return w;
        };
        const expectState = (w: OverlayLiveData, want: ReturnType<typeof engineFigures>, when: string) =>
          expect(figures(w, c.type), `${when} (${host})`).toEqual(want);

        const tip0 = await tipOf(r);
        expectState(await read("before the Correct"), S0, "before the Correct");

        // --- I1: IN FLIGHT --------------------------------------------------------------------------------------------
        const correctTo1 = () => scoreEvent(r.auth, r.fixtureId, { expected_seq: tip0, type: c.type, payload: subjectPayload(c.rig(["home"]), 0), replaces_event_id: original.event_id } as never);
        const done = await withReplacementSlotHeld(r, tip0, async (waiting) => {
          const settled = correctTo1().then((v) => ({ v }), (e: unknown) => ({ e }));
          await waiting();
          // The ledger holds NOTHING past the old tip: the void is not autocommitted, the replacement not committed.
          expect(await rowsPast(r, tip0), "mid-Correct: nothing past the old tip is committed (the void is in the open transaction)").toEqual([]);
          const mid = await read("in flight");
          expectState(mid, S0, "in flight");
          expect(mid.lastSeq, "in flight: still folded at the old tip").toBe(tip0);
          return { settled };
        });
        const outcome = await done.settled;
        expect("e" in outcome ? String(outcome.e) : "", "the Correct commits once the slot is free").toBe("");
        const corrected1 = (outcome as { v: Awaited<ReturnType<typeof scoreEvent>> }).v;
        expect(corrected1.seq).toBe(tip0 + 2);
        expect((await rowsPast(r, tip0)).map((x) => [x.seq, x.type, x.voids_event_id, x.replaces_event_id]), "the void then the linked replacement").toEqual([
          [tip0 + 1, "core.void", original.event_id, null],
          [tip0 + 2, c.type, null, original.event_id],
        ]);
        const after1 = await read("after the Correct");
        expectState(after1, S1, "after the Correct");
        // R56: the replacement is the SAME moment — its window entry names the original's seq as its root.
        const entry = (after1.recent ?? []).filter((e) => e.type === c.type);
        expect(entry.map((e) => [e.seq, e.rootSeq]), "the window holds the replacement once, rooted at the original's seq").toEqual([[corrected1.seq, original.seq]]);

        // --- I2: A COMMIT BETWEEN THE ROW READ AND THE FOLD -------------------------------------------------------------
        const tip1 = await tipOf(r);
        let second: Written | null = null;
        HOOK.beforeFold = async () => {
          // Correct the replacement BACK to the original side: the read that triggered this hook has already read its row.
          second = await write(r, c.type, subjectPayload(origRig, 0), { seq: corrected1.seq, event_id: corrected1.event_id });
        };
        const firedBefore = HOOK.fired;
        const raced = await read("a Correct commits between the row read and the fold");
        expect(HOOK.fired, "premise: the commit really happened inside the read").toBe(firedBefore + 1);
        expect(second, "premise: the staged Correct was written").not.toBeNull();
        expect(second!.seq, "premise: it landed past the row the read had taken").toBe(tip1 + 2);
        expectState(raced, S1, "the raced read is the state BEFORE that Correct (the fold is bounded at the row's seq)");
        expect(raced.lastSeq, "…at the row's own seq").toBe(tip1);
        // The figures above hold the same subject COUNT in both states, so identity is pinned too: the window's entry for the subject
        // is the replacement the row had (not the staged Correct's, which an unbounded fold would show).
        const subjectEntries = (w: OverlayLiveData) => (w.recent ?? []).filter((e) => e.type === c.type).map((e) => [e.seq, e.rootSeq]);
        expect(subjectEntries(raced), "the raced window names the replacement the ROW had, rooted at the original").toEqual([[corrected1.seq, original.seq]]);
        const later = await read("the read after the race");
        expectState(later, S0, "the read after the race");
        expect(subjectEntries(later), "the next read names the staged Correct's replacement, the same moment").toEqual([[second!.seq, original.seq]]);

        // --- PAIR: the pre-#1333 two-request order, which R55 removed ----------------------------------------------------
        const tip2 = await tipOf(r);
        const current = second!;
        if (BOTH !== null) {
          const replacement = await write(r, c.type, subjectPayload(c.rig(["away", "home"]), 1));
          expect(replacement.seq, "premise: a plain replacement, one slot").toBe(tip2 + 1);
          const between = await read("PAIR: between a plain replacement and its void");
          expectState(between, BOTH, "PAIR: the split order shows BOTH events — the state the Correct must never show");
          await write(r, "core.void", { event_id: current.event_id });
          const settled = await read("PAIR: after the void");
          expect(figures(settled, c.type).subjects, "PAIR: the second request leaves one").toBe(1);
        } else {
          // A decided match takes no second result: the plain replacement is refused and NOTHING is written (the pre-R55 pad could not
          // Correct the event that decided a match).
          await expect(write(r, c.type, subjectPayload(origRig, 0)), "PAIR: a plain second result against a decided match is refused").rejects.toThrow();
          expect(await tipOf(r), "PAIR: the refused write left the ledger where it was").toBe(tip2);
          expectState(await read("PAIR: after the refused write"), S0, "PAIR: the refusal leaves the settled state");
        }

        // Every in-Correct read was neither the double: no answer read during the atomic Correct or its race shows the double.
        const atomic = seen.filter((x) => !x.when.startsWith("PAIR"));
        expect(atomic.length, "reads counted > 0 (anti-vacuity)").toBeGreaterThanOrEqual(5);
        for (const x of atomic) {
          if (BOTH !== null) expect(JSON.stringify([x.wire.summary?.headline, x.wire.summary?.perSide]), `${host}: ${x.when} is not the double`).not.toBe(JSON.stringify([BOTH.headline, BOTH.perSide]));
          expect(figures(x.wire, c.type).subjects, `${host}: ${x.when} holds one subject, never two`).toBe(1);
        }
      }, 240_000);
    }
  }
  it("the cases owned are the cases covered", () => {
    expect(CASES.length * HOST_DOORS.length, "three sports x two hosts").toBe(6);
  });
});

