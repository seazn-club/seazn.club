// Per-sport overlay groups 1-2 G3u, the DB half — the activity Void of a NON-newest shoot-out attempt (football's kick, hockey's and
// ice hockey's attempt), through the real `scoreEvent` and the real loader on both doors.
//
// The shoot-out alternates home, away, home... The engine ACCEPTS the void of an earlier attempt (the no-DB half's rows declare
// `outOfOrderVoid: "accepted"`), which leaves every LATER attempt standing out of turn. This file PINS what the overlay wire says
// about that ledger — it does not fix it — and states, from the engine's own fold of the same ledger, whether the overlay agrees
// with the engine: the wire's `shootout` is compared with the ENGINE's `summary().detail` for the rig that took the same void.
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("next/cache", () => ({
  unstable_cache: (fn: (...args: unknown[]) => unknown) => fn,
  revalidateTag: vi.fn(),
  revalidatePath: vi.fn(),
}));

import { footballNextKicker } from "@seazn/engine/sports/football";
import { rows } from "@/components/overlay/__tests__/undo-rows";
import { HOST_DOORS, readBothHosts, replay, seedMirror } from "./_db-replay";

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

const ROWS = rows().filter((r) => r.outOfOrderVoid !== undefined);
const ran: string[] = [];
let wrongNext = 0;

describe.skipIf(!HAS_DB)("G3u DB: the void of a non-newest alternating shoot-out attempt (pinned, not fixed)", () => {
  for (const row of ROWS) {
    it(`${row.matrix}: the engine accepts it, and the wire shows what is pinned below`, async () => {
      expect(row.outOfOrderVoid, "premise: the registry says the engine accepts it").toBe("accepted");
      const rig = row.make(true);
      const m = await seedMirror(rig);
      await replay(m);
      const k1 = row.rec(rig);
      const k2 = row.after!(rig);
      const k3 = row.after!(rig);
      await replay(m);
      const full = await readBothHosts(m.db);
      for (const { host } of HOST_DOORS) {
        expect(full[host].shootout?.kicks.map((k) => k.side), `${host}: three alternating attempts`).toEqual(["home", "away", "home"]);
        expect(full[host].shootout?.next, `${host}: away is next`).toBe("away");
      }

      // The activity Void of the FIRST attempt (a non-newest event): accepted by the engine and by the write path.
      rig.voidOf(k1);
      const [V] = await replay(m);
      expect(V, "premise: the write path took the void").toBeDefined();
      const after = await readBothHosts(m.db);
      for (const { host } of HOST_DOORS) {
        const w = after[host];
        expect(w.fellBack, `${host}: a KNOWN read`).toBeUndefined();
        const kicks = w.shootout?.kicks ?? [];
        // PINNED: the surviving attempts, in ledger order, are the voided attempt's successors — now OUT OF TURN (away, then home).
        expect(kicks.map((k) => k.seq), `${host}: the voided attempt is gone, the later two stand`).toEqual([m.written[k2.seq - 1]!.seq, m.written[k3.seq - 1]!.seq]);
        expect(kicks.map((k) => k.side), `${host}: out of turn, as the engine left it`).toEqual(["away", "home"]);
        // What the overlay says is the engine's own: the wire's `next` is the side the ENGINE's reader names for the same ledger
        // (football `footballNextKicker` over its kicks, a period sport its summary's `shootoutNext`), read off the rig that took
        // the same void — never off the loader.
        const state = rig.fold().state as { shootout: { kicks: unknown[] } };
        const engineNext = row.sport === "football" ? footballNextKicker(state.shootout.kicks as never) : (rig.summary().detail as { shootoutNext?: string }).shootoutNext;
        expect(engineNext === "home" || engineNext === "away", `premise: the engine names a next kicker (${String(engineNext)})`).toBe(true);
        expect(w.shootout?.next, `${host}: the wire's next is the engine's`).toBe(engineNext);
        // PINNED (reported, not fixed): after the void the surviving attempts are [away, home]. The wire's `next` is the side OPPOSITE
        // the newest surviving attempt (home kicked last, away is next) — the alternation read off the LAST kicker, not off the
        // count (a count of two would name home again, which is the one answer that would be wrong on screen). So the overlay shows
        // no wrong NEXT side; what the void leaves is an order that begins with the away side (the dots read away, home), which is
        // the ledger's own order and the engine's.
        const last = kicks.at(-1)!.side;
        const byCount = kicks.length % 2 === 0 ? "home" : "away";
        expect(byCount, "premise: the count rule and the last-kicker rule DISAGREE here (the row can tell them apart)").not.toBe(last === "home" ? "away" : "home");
        expect(w.shootout?.next, `${host}: next is the opposite of the side that kicked last`).toBe(last === "home" ? "away" : "home");
        expect(kicks.map((k) => k.scored), `${host}: the tally the dots show is the surviving attempts'`).toEqual([true, true]);
        wrongNext += w.shootout?.next === last ? 1 : 0;
      }
      ran.push(row.matrix);
    }, 240_000);
  }
  it("rows owned = rows covered", () => {
    expect(ROWS.length, "the registry owns shoot-out rows").toBeGreaterThan(0);
    expect(ran.length).toBe(ROWS.length);
    expect(wrongNext, "no read named the side that had just kicked as next").toBe(0);
  });
});
