// Groups 1-2 G4b review I-F — LOADED ledgers for the break-card fit sweeps: every sport walked through every whistle its engine offers,
// with the facts that make a card's cells as many and as long as they get (football's extra time and its shoot-out break; hockey's three
// card colours on both sides; ice hockey's penalty minutes and tracked shots). The cells a card draws are the PRODUCER's (`statCellsOf`
// over the real fold): this file only supplies inputs, never an expected value.
//
// Leading underscore = helper, not a suite.
import { SIM_CONFIGS } from "@seazn/engine/testkit";
import { AWAY, HOME, type LedgerRig } from "@/server/overlay/__tests__/_ledgers";
import { footballFull, started } from "./_break-frames";

/** `rig` taken through every whistle the engine's own `nextAdvance` offers, up to the shoot-out. */
function walkAdvance(rig: LedgerRig): void {
  for (let i = 0; i < 12; i++) {
    const d = rig.summary().detail as { phase: string; nextAdvance?: string };
    if (d.phase === "SHOOTOUT" || d.nextAdvance === undefined || d.nextAdvance === null) return;
    rig.add(`${rig.key}.period.advance`, { to: d.nextAdvance });
  }
}

export interface Walk {
  name: string;
  sport: "football" | "hockey" | "icehockey";
  rig: LedgerRig;
}

/** One loaded ledger per sport (plus every shape the engine's own SIM config gives each). */
export function loadedWalks(): Walk[] {
  const out: Walk[] = [];
  // Football: extra time and a shoot-out, with goals in extra time so its cell is drawn (level at the end, or no shoot-out break opens).
  const fb = footballFull();
  fb.add("football.period", { phase: "HT" });
  fb.add("football.period", { phase: "FT" });
  fb.add("football.clock", { running: true, at: { period: "ET_H1", elapsed: 0 } });
  fb.add("football.goal", { by: HOME, scorer: "H-p4", at: { period: "ET_H1", elapsed: 100 } });
  fb.add("football.goal", { by: AWAY, scorer: "A-p4", at: { period: "ET_H1", elapsed: 200 } });
  fb.add("football.period", { phase: "ET_HT" });
  fb.add("football.clock", { running: true, at: { period: "ET_H2", elapsed: 0 } });
  fb.add("football.period", { phase: "ET_FT" });
  out.push({ name: "football (extra time + shoot-out)", sport: "football", rig: fb });
  // Football, no extra time: the two-cell-fewer shapes.
  const plain = started("football", { ...((SIM_CONFIGS.football ?? {}) as object), shootout: true, extraTime: { enabled: false, halfMinutes: 15 } });
  plain.add("football.period", { phase: "HT" });
  plain.add("football.period", { phase: "FT" });
  out.push({ name: "football (shoot-out, no extra time)", sport: "football", rig: plain });

  const hk = started("hockey");
  const at = { period: "Q1", elapsed: 300 };
  hk.add("hockey.suspension.start", { by: HOME, person: "H-p5", class: "green", at });
  hk.add("hockey.suspension.start", { by: AWAY, person: "A-p5", class: "yellow", at });
  hk.add("hockey.suspension.start", { by: HOME, person: "H-p6", class: "red", at });
  walkAdvance(hk);
  out.push({ name: "hockey", sport: "hockey", rig: hk });

  const ih = started("icehockey");
  // Level (1-1) so the engine opens overtime and a shoot-out break; a lead at the end of P3 decides the match.
  ih.add("icehockey.goal", { by: HOME, person: "H-p4", at: { period: "P1", elapsed: 300 } });
  ih.add("icehockey.goal", { by: AWAY, person: "A-p4", at: { period: "P1", elapsed: 350 } });
  ih.add("icehockey.suspension.start", { by: AWAY, person: "A-p5", class: "minor", reason: "tripping", at: { period: "P1", elapsed: 443 } });
  ih.add("icehockey.shot", { by: HOME, person: "H-p4", goalkeeper: "A-p1", outcome: "saved", at: { period: "P1", elapsed: 500 } });
  walkAdvance(ih);
  out.push({ name: "icehockey (penalties + shots)", sport: "icehockey", rig: ih });
  return out;
}
