// Per-sport overlay group 3 H5u (R40) — the ROUTE's answers across an undo, as properties over the engine's own generated ledgers
// (no database: `wireOf` is the loader's own pure body). Two properties, swept over every prefix of every deciding carrom ledger:
//
//   P1  THE POSITION IS THE ENGINE'S COUNT. At every tip, the position the page reads for BOARD n (`stageRead(...).positions.carromBoard`,
//       the producer's own number) equals `games.length * 1000 + boards in the last game` counted off the ENGINE's own `summary().detail`
//       (`detailThrough`), never off the producer. This is the number the retract guard compares an id's key against (R52, C14).
//   P2  AN UNDO IS ITS TWIN. After the newest event of a prefix is voided, the route's answer equals the answer of the ledger that never
//       had it (modulo ledger positions, `canon`), and the BOARD ids the rules raise over it are the twin's. So "the position fell" is a
//       fact about the answer, not about a test's script.
//
// Anti-vacuity: each property reports how many prefixes it checked and zero is a failure; the sweep must include prefixes in a SECOND
// game (a position that crosses the stride) and at least one void that moved the position DOWN (the case the guard exists for).
import { describe, expect, it } from "vitest";
import { isVoidableEventType } from "@/components/v2/scorepad/v3/activity";
import { momentIdOf } from "@/components/overlay/moment-queue";
import { canon } from "@/components/overlay/__tests__/undo-path";
import type { OverlayLiveData } from "@/components/public-site/live-score-data";
import { stageRead } from "@/lib/overlay-incoming";
import { CARROM_BOARD_KEY_STRIDE, momentsFor } from "@/lib/overlay-moments";
import { newLedger, type LedgerRig } from "@/server/overlay/__tests__/_ledgers";
import { detailThrough, generatorRigs } from "@/server/overlay/__tests__/_carrom-rig";
import { wireOf } from "@/server/overlay/__tests__/_wire";

const SEEDS = 12;
const SIDES: readonly [string, string] = ["HOM", "AWY"];
const boardIdsOf = (w: OverlayLiveData): string[] => momentsFor("carrom", w.recent ?? [], 0, (k) => k, SIDES).filter((m) => m.kind === "board").map(momentIdOf);

/** The engine's own count of the position: games opened x the stride + boards in the last one. */
const enginePosition = (rig: LedgerRig, seq: number): number | null => {
  const games = detailThrough(rig, seq);
  return games.length === 0 ? null : games.length * CARROM_BOARD_KEY_STRIDE + games[games.length - 1]!.boards.length;
};

/** A twin ledger of `rig` through `seq`, rebuilt event by event (the void and the voided event dropped). */
function twinThrough(rig: LedgerRig, seq: number, skipSeq: number): LedgerRig {
  const twin = newLedger("carrom", { cfg: rig.cfg });
  for (const e of rig.events) {
    if (e.seq > seq || e.seq === skipSeq || e.type === "core.void") continue;
    twin.add(e.type, e.payload);
  }
  return twin;
}

describe("the route's answers across an undo — carrom BOARD n over generated ledgers (R40, R52)", () => {
  const rigs = generatorRigs(SEEDS);

  it("the sweep has material: deciding ledgers that cross into a second game", () => {
    expect(rigs.length, "deciding ledgers generated (anti-vacuity)").toBeGreaterThan(0);
    const crossing = rigs.filter((r) => detailThrough(r, r.events.length).length >= 2);
    expect(crossing.length, "ledgers that cross a game boundary").toBeGreaterThan(0);
  });

  it("P1: at every tip the producer's position is the engine's own count (games x stride + boards in the last)", () => {
    let checked = 0;
    let secondGame = 0;
    for (const rig of rigs) {
      for (const e of rig.events) {
        const wire = wireOf(rig, { lastSeq: e.seq });
        if (wire.fellBack !== undefined) continue;
        const want = enginePosition(rig, e.seq);
        const got = stageRead(wire, "carrom").positions.carromBoard;
        expect(got, `${rig.key} seq ${e.seq}`).toBe(want);
        checked++;
        if ((want ?? 0) >= 2 * CARROM_BOARD_KEY_STRIDE) secondGame++;
      }
    }
    expect(checked, "tips checked").toBeGreaterThan(50);
    expect(secondGame, "tips in a second game or later (the stride is crossed)").toBeGreaterThan(0);
  });

  it("P2: after the newest event is voided the route's answer equals its twin's, and the position falls exactly when a board is taken away", () => {
    let checked = 0;
    let refused = 0;
    let unvoidable = 0;
    let preStart = 0;
    let fell = 0;
    for (const rig of rigs) {
      const tip = rig.events.length;
      for (let n = 1; n <= tip; n++) {
        const probe = newLedger("carrom", { cfg: rig.cfg });
        const through = rig.events.filter((e) => e.seq <= n && e.type !== "core.void");
        for (const e of through) probe.add(e.type, e.payload);
        const target = probe.events.at(-1)!;
        if (!probe.events.some((e) => e.type === "core.start")) {
          preStart++; // before the match starts there is no fold to compare (a toss recorded ahead of the start): named and counted
          continue;
        }
        if (!isVoidableEventType(target.type)) {
          unvoidable++; // the pad's own allowlist refuses it (core.start): a control that voids obeys the same list
          continue;
        }
        const before = wireOf(probe);
        try {
          probe.voidOf(target);
        } catch {
          refused++; // the write path's own refusal (a non-voidable type): named and counted, not skipped silently
          probe.events.pop();
          continue;
        }
        const voided = wireOf(probe);
        const twin = twinThrough(probe, probe.events.length, target.seq);
        if (voided.fellBack !== undefined || voided.lastSeq === undefined) continue;
        const twinWire = wireOf(twin);
        expect(canon(voided), `${rig.key}: voiding seq ${target.seq} leaves the twin's answer`).toEqual(canon(twinWire));
        expect(boardIdsOf(voided), `${rig.key}: voiding seq ${target.seq} leaves the twin's board ids`).toEqual(boardIdsOf(twinWire));
        const was = stageRead(before, "carrom").positions.carromBoard;
        const now = stageRead(voided, "carrom").positions.carromBoard;
        expect(now, "the position after the undo is the twin's").toBe(stageRead(twinWire, "carrom").positions.carromBoard);
        if (target.type === "carrom.board.summary") {
          expect(now! < was!, `${rig.key}: taking a board away moves the position DOWN (${was} → ${now})`).toBe(true);
          fell++;
        } else {
          expect(now, `${rig.key}: voiding a ${target.type} leaves the position where it was`).toBe(was);
        }
        checked++;
      }
    }
    expect(checked, "prefixes checked").toBeGreaterThan(50);
    expect(fell, "voids that moved the position down (the case the retract guard exists for)").toBeGreaterThan(0);
    expect(refused, "refusals stay a minority: the sweep is not mostly skipped").toBeLessThan(checked);
    expect(checked + refused + unvoidable + preStart, `prefixes visited: ${checked} checked, ${refused} refused by the write path, ${unvoidable} not voidable from the pad, ${preStart} before the start`).toBeGreaterThan(checked);
  });
});
