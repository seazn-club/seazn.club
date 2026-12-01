// Per-sport overlay T5 — the cricket wire's NEW fields (`OverlayCricketLive`: inningsIndex, partnership, crr, rrr,
// needRuns, ballsLeft, target; `OverlayCricketBatter`: order, fours, sixes, strikeRate), through the REAL projection.
//
// Every ledger is folded by the real engine (`_cricket-ledger.ts`), and every expected value is read off the scorecard the
// engine derives from it — the `live` block, the batting LINE of each person at the crease, the innings list — never typed
// (TEST-STRATEGY rule 2). The projection is `liveFromScorecard`; the naming step the loader runs after the cache is
// `nameCricketLive` / `nameCricketBundle`, which REBUILD the block field by field, so the survival rows read their OUTPUT.
import { describe, expect, it } from "vitest";
import type { CricketScorecard } from "@seazn/engine/sports/cricket";
import { lastClosedOverFromScorecard, liveFromScorecard, type OverlayCricketLive } from "../overlay-cricket";
import { nameCricketBundle, nameCricketLive, overlayCricketBundleIds } from "@/server/overlay/recent";
import { cricket } from "@seazn/engine/sports/cricket";
import { CricketLedger } from "./_cricket-ledger";

const idAsName = (id: string) => id;
/** A consent lookup that names everyone (`Name of H-3`), so a survival row can tell a named field from a dropped one. */
const named = (id: unknown) => (typeof id === "string" ? { name: `Name of ${id}`, masked: false } : undefined);

/** The live block's chase/rate fields, as the ENGINE states them. */
const LIVE_FIELDS = ["partnership", "crr", "rrr", "needRuns", "ballsLeft", "target"] as const;
/** The batting LINE's fields the batter carries, as the engine states them. */
const LINE_FIELDS = ["order", "runs", "balls", "fours", "sixes", "strikeRate"] as const;

/** Each projected batter against its own batting line (by person: `idAsName` keeps the id in `name`). Answers the count. */
function expectBattersFromLines(live: OverlayCricketLive, sc: CricketScorecard, why: string): number {
  const innings = sc.innings[live.inningsIndex]!;
  let checked = 0;
  for (const b of live.batters) {
    const line = innings.batting.find((l) => l.person === b.name);
    expect(line, `${why}: ${b.name} has a batting line`).toBeDefined();
    for (const f of LINE_FIELDS) {
      expect(b[f], `${why}: ${b.name}.${f}`).toEqual(line![f]);
      checked++;
    }
  }
  return checked;
}

/** A 2-over-a-side match, home batting first: a single, a FOUR, a wicket, a SIX, a single, mid-over. */
function firstInnings(): CricketLedger {
  const l = new CricketLedger({ ballsPerInnings: 12, minOversForResult: 1 });
  l.ball({ bat: 1 });
  l.ball({ bat: 4, boundary: 4 });
  l.ball({ out: true });
  l.ball({ bat: 6, boundary: 6 });
  l.ball({ bat: 1 });
  return l;
}

/** The same match into the CHASE: innings 1 played out, then a FOUR and a dot in the chase (target not reached). */
function chase(): CricketLedger {
  const l = firstInnings();
  l.closeInnings();
  l.ball({ bat: 4, boundary: 4 });
  l.ball();
  return l;
}

describe("the live block's new fields, as the engine states them", () => {
  it("projection carries partnership, crr, rrr, needRuns, ballsLeft, target as the engine states them (first innings nulls; a chase all set)", () => {
    let checked = 0;
    for (const [label, ledger, chasing] of [
      ["first innings", firstInnings(), false],
      ["chase", chase(), true],
    ] as const) {
      const sc = ledger.scorecard();
      const engine = sc.live;
      expect(engine, `premise: ${label} is live`).not.toBeNull();
      const live = liveFromScorecard(sc, idAsName)!;
      for (const f of LIVE_FIELDS) {
        expect(live[f], `${label}: ${f}`).toEqual(engine![f]);
        checked++;
      }
      // The engine's own split, stated as a premise so the rows above cannot pass on all-null blocks.
      const chaseFields = [engine!.target, engine!.rrr, engine!.needRuns];
      if (chasing) expect(chaseFields.every((v) => v !== null), "premise: a chase states its target, rate and need").toBe(true);
      else expect(chaseFields, "premise: a first innings states no target").toEqual([null, null, null]);
      expect([engine!.partnership, engine!.crr, engine!.ballsLeft].every((v) => v !== null), `premise: ${label} states its rates`).toBe(true);
    }
    expect(checked).toBe(2 * LIVE_FIELDS.length);
  });

  it("fours/sixes/strikeRate and order from the batting line, for each batter at the crease", () => {
    const l = firstInnings();
    const sc = l.scorecard();
    const live = liveFromScorecard(sc, idAsName)!;
    expect(live.batters, "premise: two at the crease").toHaveLength(2);
    // Premise: the ledger gives the lines something to carry — a boundary at the crease and an arrival past the openers.
    const lines = sc.innings[0]!.batting.filter((x) => live.batters.some((b) => b.name === x.person));
    expect(lines.some((x) => (x.fours ?? 0) + (x.sixes ?? 0) > 0), "premise: a boundary-hitter is in").toBe(true);
    expect(Math.max(...lines.map((x) => x.order)), "premise: the new batter's order is past the openers").toBeGreaterThan(2);
    expect(expectBattersFromLines(live, sc, "mid-innings")).toBe(2 * LINE_FIELDS.length);
  });

  it("fours/sixes at band 2: the engine names no crease, so no batter carries a band-2 line (the empty case)", () => {
    // Band 2 is the `cricket.player.line` ledger: lines attach to a CLOSED innings only (the engine refuses one for an open
    // innings), and an innings with no deliveries has no striker. So the band-2 nulls never reach a batter at the crease —
    // the crease is empty, and what the projection carries is exactly the engine's empty pair.
    const l = new CricketLedger({ ballsPerInnings: 12, minOversForResult: 1 });
    l.push("cricket.innings.summary", { runs: 30, wickets: 1, legalBalls: 12 });
    l.push("cricket.player.line", { innings: 1, person: "H-1", batting: { runs: 20, balls: 7 } });
    const sc = l.scorecard();
    expect(sc.band, "premise: the ledger is band 2").toBe(2);
    expect(sc.innings[0]!.batting.map((x) => [x.fours, x.sixes]), "premise: band 2's line states no boundaries").toEqual([[null, null]]);
    // T5 review m3: the summary CLOSES innings 1 (a band-2 innings is closed by its summary), so the engine states no live
    // innings at all — said under its real name, not as "no striker in an open innings".
    expect(sc.innings[0]!.closed, "premise: the summary closed innings 1").toBe(true);
    expect(sc.live, "premise: the engine states no live innings").toBeNull();
    // And the assumption that a band-2 line can never sit under a live crease is the ENGINE's refusal, reached: a player
    // line for an open ball-by-ball innings is refused, so no band-2 null can reach a batter at the crease.
    const open = new CricketLedger({ ballsPerInnings: 12, minOversForResult: 1 });
    open.ball();
    expect(open.scorecard().live, "premise: innings 1 is open").not.toBeNull();
    open.push("cricket.player.line", { innings: 1, person: "H-1", batting: { runs: 0, balls: 1 } });
    expect(() => open.state(), "the engine refuses a line for an open innings").toThrow(/is not a closed innings/);
    const live = liveFromScorecard(sc, idAsName);
    expect(live?.batters ?? [], "no batter at the crease, so none carries a boundary count").toEqual([]);
  });

  it("inningsIndex is the live innings' index in the scorecard (0, then 1 after the break)", () => {
    const rows: [string, CricketLedger][] = [
      ["first innings", firstInnings()],
      ["chase", chase()],
    ];
    const seen: number[] = [];
    for (const [label, ledger] of rows) {
      const sc = ledger.scorecard();
      // The engine's own answer: the one open innings card.
      const open = sc.innings.findIndex((i) => !i.closed);
      expect(open, `premise: ${label} has an open innings`).toBeGreaterThanOrEqual(0);
      expect(liveFromScorecard(sc, idAsName)!.inningsIndex, label).toBe(open);
      seen.push(open);
    }
    expect(seen).toEqual([0, 1]);
  });
});

describe("every new field survives the naming step the loader runs after the cache", () => {
  it("nameCricketLive keeps inningsIndex, the rates and every batter's order/fours/sixes/strikeRate", () => {
    let checked = 0;
    for (const [label, ledger] of [
      ["first innings", firstInnings()],
      ["chase", chase()],
    ] as const) {
      const sc = ledger.scorecard();
      const ids = liveFromScorecard(sc, idAsName)!;
      // Premise: the block carries every field before naming (an absent field "survives" as absent).
      expect(Object.keys(ids), `premise: ${label} carries the fields`).toEqual(expect.arrayContaining(["inningsIndex", ...LIVE_FIELDS]));
      expect(ids.batters.map((b) => typeof b.order), `premise: ${label}'s batters carry their order`).toEqual(["number", "number"]);
      const out = nameCricketLive(ids, named)!;
      expect(out.inningsIndex, `${label}: inningsIndex`).toBe(ids.inningsIndex);
      checked++;
      for (const f of LIVE_FIELDS) {
        expect(out[f], `${label}: ${f}`).toEqual(ids[f]);
        checked++;
      }
      expect(out.batters.map((b) => b.name), `premise: ${label} named both`).toEqual(ids.batters.map((b) => `Name of ${b.name}`));
      out.batters.forEach((b, i) => {
        for (const f of LINE_FIELDS) {
          expect(b[f], `${label}: batter ${i}.${f}`).toEqual(ids.batters[i]![f]);
          checked++;
        }
      });
    }
    expect(checked).toBe(2 * (1 + LIVE_FIELDS.length + 2 * LINE_FIELDS.length));
  });

  it("nameCricketBundle keeps the closed over's batter lines too (the over card reads them)", () => {
    const l = firstInnings();
    l.dots(1); // over 1 complete
    const sc = l.scorecard();
    const closedIds = lastClosedOverFromScorecard(sc, idAsName);
    expect(closedIds?.batters.length ?? 0, "premise: the closed over carries the crease").toBe(2);
    expect(closedIds!.batters.map((b) => typeof b.order), "premise: its batters carry their order").toEqual(["number", "number"]);
    const bundle = overlayCricketBundleIds(
      { sportKey: "cricket", module: cricket as never, cfg: l.cfg, lineups: l.lineups },
      l.active(),
    );
    const out = nameCricketBundle(bundle, named).lastClosedOver!;
    let checked = 0;
    out.batters.forEach((b, i) => {
      for (const f of LINE_FIELDS) {
        expect(b[f], `closed over batter ${i}.${f}`).toEqual(closedIds!.batters[i]![f]);
        checked++;
      }
    });
    expect(checked).toBe(2 * LINE_FIELDS.length);
  });
});
