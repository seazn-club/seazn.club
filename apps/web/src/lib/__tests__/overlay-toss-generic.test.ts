// Groups 1-2, G1 (P21/P26) — the toss is generic: the toss card, its position and its source are read per sport from the
// engine's own declarations, never from a hand list. Cricket is byte-identical to before; tennis and carrom join it.
//
//  - THE SET of toss sports is the engine registry's: every `builtinModules` entry whose `eventSchemas` holds `<key>.toss`.
//    A sport that declares a toss with no arm FAILS BY NAME below (the declarations sweep).
//  - Expected copy is the en dictionary's own template for the sport's key filled with the team the toss names — the AWAY
//    side everywhere, so an arm that always answers "home" cannot pass.
//  - The cricket row is a CHARACTERISATION pinned against the pre-change `tossMoment` (it ran green on the old
//    `{ toss: OverlayCricketToss }` signature before the widening) — every field, for bat and for bowl.
//  - The source and the started-play facts come from the REAL producers: a ledger folded through the engine
//    (`foldFrom`) and projected by the loader's own projector.
import { describe, expect, it } from "vitest";
import { builtinModules } from "@seazn/engine/sports";
import { defaultLineupPair, makeEnvelope, SIM_CONFIGS } from "@seazn/engine/testkit";
import type { EventEnvelope } from "@seazn/engine/core";
import en from "@/dictionaries/en/public.json";
import { t } from "@/lib/i18n-runtime";
import type { OverlayMoment } from "@/lib/overlay-moments";
import { OVERLAY_TOSS_HOLD_MS, declaresToss, tossMoment } from "@/lib/overlay-openers";
import {
  TOSS_ABSENT,
  overlayTossOf,
  playStartedOf,
  tossPositionOf,
  tossSourceOf,
  wireScoringStarted,
  type OverlayToss,
} from "@/lib/overlay-toss";
import { foldFrom } from "@/server/engine-db/fold";
import { projectOverlayLiveData } from "@/server/overlay/project";

const dict = en as Record<string, string>;
const msg = (key: string, vars?: Record<string, string | number>) => t(dict, key, vars);
const SIDE_NAMES: [string, string] = ["Rovers", "United"];

const tossSports = builtinModules.filter((m) => Object.hasOwn(m.eventSchemas ?? {}, `${m.key}.toss`));
const noTossSports = builtinModules.filter((m) => !Object.hasOwn(m.eventSchemas ?? {}, `${m.key}.toss`));

/** One wire sample per toss sport, naming the AWAY side (1), and the dictionary template its card reads. */
const ROWS: Record<string, { wire: Parameters<typeof overlayTossOf>[0]; copy: (team: string) => string }> = {
  cricket: {
    wire: { cricketToss: { wonBySide: 1, elected: "bowl" } },
    copy: (team) => msg("overlay.toss.wonAndElected", { team, choice: dict["overlay.toss.bowl"]! }),
  },
  carrom: { wire: { carromToss: { firstBreakSide: 1 } }, copy: (team) => msg("overlay.toss.breaksFirst", { team }) },
  tennis: { wire: { tennisToss: { servesFirstSide: 1 } }, copy: (team) => msg("overlay.toss.servesFirst", { team }) },
};

const tossOf = (wire: Parameters<typeof overlayTossOf>[0]): OverlayToss => {
  const toss = overlayTossOf(wire);
  if (toss === null) throw new Error("premise: the sample wire carries a toss");
  return toss;
};

const moment = (toss: OverlayToss | null, over: { scoringStarted?: boolean; sideNames?: readonly [string, string] } = {}) =>
  tossMoment({ toss, sideNames: over.sideNames ?? SIDE_NAMES, scoringStarted: over.scoringStarted ?? false, msg });

// ── a real ledger, folded as the loader folds it ──────────────────────────────────────────────────────────────────────
type Lineups = ReturnType<typeof defaultLineupPair>;
type Step = { type: string; payload: (l: Lineups) => unknown; voids?: string };
function foldLedger(sportKey: string, steps: readonly Step[]) {
  const sportModule = builtinModules.find((m) => m.key === sportKey)!;
  const cfg = sportModule.configSchema.parse(SIM_CONFIGS[sportKey] ?? {});
  const lineups = defaultLineupPair(sportModule.positions);
  const envelopes: EventEnvelope[] = steps.map((s, i) => makeEnvelope(i + 1, { type: s.type, payload: s.payload(lineups) } as never, s.voids));
  return envelopes.length === 0 ? null : foldFrom("fx", { sportKey, module: sportModule, cfg, lineups, envelopes, stageKind: null });
}
const project = (folded: ReturnType<typeof foldLedger>) =>
  projectOverlayLiveData({ row: { status: "in_play", summary: null, outcome: null, last_seq: folded?.lastSeq ?? null }, folded, venueTz: "UTC" });

const TENNIS_TOSS: Step = { type: "tennis.toss", payload: (l) => ({ serving: l.away.entrantId }) };
const START: Step = { type: "core.start", payload: () => ({}) };
const TENNIS_POINT: Step = { type: "tennis.point", payload: (l) => ({ by: l.home.entrantId }) };
const CARROM_TOSS: Step = { type: "carrom.toss", payload: (l) => ({ firstBreak: l.away.entrantId }) };

describe("the empty case, first: no toss", () => {
  it("every toss sport: no toss → no moment, and a position BELOW the card's own seq (rule 8); a sport with none → null", () => {
    let checked = 0;
    for (const m of tossSports) {
      expect(moment(null), `${m.key}: no toss, no moment`).toBeNull();
      expect(tossPositionOf(m.key, null), `${m.key}: the source knew and there was no toss`).toBe(TOSS_ABSENT);
      expect(TOSS_ABSENT, "the card's seq is 0").toBeLessThan(0);
      checked++;
    }
    expect(checked, "the registry's toss sports").toBe(tossSports.length);
    expect(checked, "toss sports are cricket, carrom and tennis").toBeGreaterThanOrEqual(3);
  });

  it("football (no `football.toss`, and every other no-toss sport): position null even handed a toss — nothing is ever staged", () => {
    let checked = 0;
    for (const m of noTossSports) {
      expect(declaresToss(m.key), `${m.key} declares no toss`).toBe(false);
      expect(tossPositionOf(m.key, null), m.key).toBeNull();
      expect(tossPositionOf(m.key, tossOf(ROWS.tennis!.wire)), `${m.key}: a stray toss is not a position`).toBeNull();
      checked++;
    }
    expect(noTossSports.map((m) => m.key)).toContain("football");
    expect(checked, "the registry's no-toss sports").toBe(noTossSports.length);
    expect(checked).toBeGreaterThan(0);
  });
});

describe("the declarations sweep (assumption as guard)", () => {
  it("every registry module that declares `<key>.toss` has an arm in `overlayTossOf` — one that does not FAILS by name", () => {
    let checked = 0;
    for (const m of tossSports) {
      const row = ROWS[m.key];
      expect(row, `${m.key} declares a toss but this sweep has no wire sample for it — add its arm to overlayTossOf, tossMoment and ROWS`).toBeDefined();
      expect(declaresToss(m.key), `${m.key}: declaresToss`).toBe(true);
      const toss = overlayTossOf(row!.wire);
      expect(toss, `${m.key}: overlayTossOf has an arm for its wire field`).not.toBeNull();
      expect(toss!.sport, `${m.key}: the arm names its own sport`).toBe(m.key);
      expect(moment(toss), `${m.key}: tossMoment has an arm`).not.toBeNull();
      checked++;
    }
    console.log(`toss sports checked: ${checked}`);
    expect(checked).toBe(tossSports.length);
    expect(checked).toBeGreaterThanOrEqual(3);
  });
});

describe("cricket is byte-identical (characterisation, pinned before the change)", () => {
  it("bat and bowl: id, kind, graphic, hold, tone, retract key, source and headline — every field", () => {
    for (const [elected, headline] of [
      ["bat", "Rovers won the toss and elected to bat"],
      ["bowl", "Rovers won the toss and elected to bowl"],
    ] as const) {
      const m = moment({ sport: "cricket", toss: { wonBySide: 0, elected } });
      // `tossSide` is the one field this task ADDS (M4); everything else is what shipped.
      expect(m, elected).toEqual({
        seq: 0,
        kind: "toss",
        graphic: "toss",
        retractBy: "toss",
        source: "cricket",
        holdMs: OVERLAY_TOSS_HOLD_MS,
        tone: "led",
        headline,
        tossSide: 0,
      });
    }
    expect(moment({ sport: "cricket", toss: { wonBySide: 1, elected: "bowl" } })!.headline).toBe("United won the toss and elected to bowl");
  });
});

describe("tennis and carrom", () => {
  it("tennis: the headline is `overlay.toss.servesFirst` naming `servesFirstSide`'s side — both sides", () => {
    for (const side of [0, 1] as const) {
      const m = moment({ sport: "tennis", toss: { servesFirstSide: side } })!;
      expect(m.headline).toBe(msg("overlay.toss.servesFirst", { team: SIDE_NAMES[side] }));
      expect(m.headline).toContain(SIDE_NAMES[side]);
      expect(m.headline, "never the other side").not.toContain(SIDE_NAMES[side === 0 ? 1 : 0]);
    }
  });

  it("carrom: one headline row, `overlay.toss.breaksFirst` naming the side that breaks", () => {
    const m = moment({ sport: "carrom", toss: { firstBreakSide: 1 } })!;
    expect(m.headline).toBe(msg("overlay.toss.breaksFirst", { team: SIDE_NAMES[1] }));
  });

  it("every arm stamps the same card identity: id `0:toss`, kind and graphic toss, the toss hold, retract key `toss`", () => {
    let checked = 0;
    for (const m of tossSports) {
      const got = moment(tossOf(ROWS[m.key]!.wire))!;
      expect(got, m.key).toMatchObject({ seq: 0, kind: "toss", graphic: "toss", holdMs: OVERLAY_TOSS_HOLD_MS, tone: "led", retractBy: "toss" });
      expect(got.headline, `${m.key}: the sport's own copy, naming the away side`).toBe(ROWS[m.key]!.copy(SIDE_NAMES[1]));
      checked++;
    }
    expect(checked).toBe(tossSports.length);
  });

  it("scoring started, or a side with no name → no card, for every arm (the second call after play, an unnamed side)", () => {
    let checked = 0;
    for (const m of tossSports) {
      const toss = tossOf(ROWS[m.key]!.wire);
      expect(moment(toss, { scoringStarted: true }), `${m.key}: play has begun`).toBeNull();
      expect(moment(toss, { sideNames: ["Rovers", ""] }), `${m.key}: the named (away) side has no name`).toBeNull();
      expect(moment(toss, { sideNames: ["", "United"] }), `${m.key}: the OTHER side has no name — the card still airs`).not.toBeNull();
      checked++;
    }
    expect(checked).toBe(tossSports.length);
  });

  it("tossSide: each arm's moment carries the side its wire field names (cricket wonBySide, tennis servesFirstSide, carrom firstBreakSide)", () => {
    const named = (w: OverlayToss): number =>
      w.sport === "cricket" ? w.toss.wonBySide : w.sport === "tennis" ? w.toss.servesFirstSide : w.toss.firstBreakSide;
    let checked = 0;
    for (const m of tossSports) {
      for (const side of [0, 1] as const) {
        const wire = m.key === "cricket" ? { cricketToss: { wonBySide: side, elected: "bat" as const } } : m.key === "tennis" ? { tennisToss: { servesFirstSide: side } } : { carromToss: { firstBreakSide: side } };
        const toss = tossOf(wire);
        expect(named(toss), `${m.key}: premise, the wire names side ${side}`).toBe(side);
        expect(moment(toss)!.tossSide, `${m.key} side ${side}`).toBe(side);
        checked++;
      }
    }
    expect(checked).toBe(tossSports.length * 2);
  });
});

describe("the position", () => {
  it("cricket, tennis and carrom: present → 0 (the card's own seq), absent → TOSS_ABSENT; football → null", () => {
    // The expression T3 shipped for cricket, written out: `d.cricketToss ? 0 : TOSS_ABSENT`.
    const t3 = (cricketToss: unknown) => (cricketToss ? 0 : TOSS_ABSENT);
    expect(tossPositionOf("cricket", overlayTossOf({ cricketToss: { wonBySide: 0, elected: "bat" } }))).toBe(t3({ x: 1 }));
    expect(tossPositionOf("cricket", overlayTossOf({ cricketToss: null }))).toBe(t3(null));
    let checked = 0;
    for (const m of tossSports) {
      expect(tossPositionOf(m.key, tossOf(ROWS[m.key]!.wire)), `${m.key} present`).toBe(0);
      expect(tossPositionOf(m.key, null), `${m.key} absent`).toBe(TOSS_ABSENT);
      checked++;
    }
    expect(tossPositionOf("football", null)).toBeNull();
    expect(checked).toBe(tossSports.length);
  });
});

describe("the source — read off the producer, never typed", () => {
  it("a sport whose toss rides the FOLD names the fold; the sport whose toss rides only the cricket bundle names it", () => {
    // The loader's own projector, handed NO cricket-bundle inputs (the bundle is cricket's alone): whichever sport's toss
    // still arrives on the wire arrives off `folded` (`carromTossOf` / `tennisTossOf`, project.ts), so its source is the fold.
    const ledgers: Record<string, ReturnType<typeof foldLedger>> = {
      tennis: foldLedger("tennis", [TENNIS_TOSS]),
      carrom: foldLedger("carrom", [CARROM_TOSS]),
      cricket: foldLedger("cricket", [{ type: "cricket.toss", payload: (l) => ({ wonBy: l.away.entrantId, elected: "bowl" }) }]),
    };
    let checked = 0;
    for (const m of tossSports) {
      const ledger = ledgers[m.key];
      expect(ledger, `${m.key}: a ledger row to fold`).toBeDefined();
      const data = project(ledger!);
      const onTheFold = overlayTossOf(data) !== null;
      expect(tossSourceOf(m.key), `${m.key}: ${onTheFold ? "the fold carries its toss" : "the fold carries no toss — the bundle's"}`).toBe(
        onTheFold ? "fold" : "cricket",
      );
      expect(data.cricketToss, `${m.key}: no cricketToss without the bundle`).toBeUndefined();
      checked++;
    }
    expect(checked).toBe(tossSports.length);
    expect(tossSourceOf("tennis")).toBe("fold");
    expect(tossSourceOf("carrom")).toBe("fold");
    expect(tossSourceOf("cricket")).toBe("cricket");
  });

  it("every toss moment stamps the source its sport's toss rides", () => {
    for (const m of tossSports) expect(moment(tossOf(ROWS[m.key]!.wire))!.source, m.key).toBe(tossSourceOf(m.key));
  });

  it("a sport with no toss answers the fold (no id is ever staged under it)", () => {
    expect(tossSourceOf("football")).toBe("fold");
  });
});

describe("playStartedOf — over real tennis ledgers", () => {
  const activeOf = (steps: readonly Step[]) => foldLedger("tennis", steps)!.active;

  it("toss only → false; toss then a point → true; the point VOIDED → false again (a second call, after a void)", () => {
    expect(playStartedOf("tennis", activeOf([TENNIS_TOSS])), "toss only").toBe(false);
    expect(playStartedOf("tennis", activeOf([TENNIS_TOSS, START, TENNIS_POINT])), "toss then a point").toBe(true);
    expect(playStartedOf("tennis", activeOf([TENNIS_TOSS, START, TENNIS_POINT, { type: "core.void", payload: () => ({}), voids: "e-3" }])), "the point voided").toBe(false);
  });

  it("the empty case: no events → false; a lone core event is not play", () => {
    expect(playStartedOf("tennis", [])).toBe(false);
    expect(playStartedOf("tennis", [{ type: "core.start" }])).toBe(false);
  });

  it("another sport's events are not this sport's play (a carrom board on a tennis page)", () => {
    expect(playStartedOf("tennis", [{ type: "tennis.toss" }, { type: "carrom.board.summary" }])).toBe(false);
  });
});

describe("wireScoringStarted — what the loader puts on the wire (a table, counted)", () => {
  const PLAYED = [{ type: "tennis.toss" }, { type: "tennis.point" }];
  const NOT_PLAYED = [{ type: "tennis.toss" }];
  it("cricket → the bundle's value whatever `active` holds; unfolded → the bundle's; no sport key → true (fail closed); tennis → playStartedOf", () => {
    const rows: { why: string; got: boolean; want: boolean }[] = [
      { why: "cricket, the scorecard says started, no events", got: wireScoringStarted("cricket", true, NOT_PLAYED), want: true },
      { why: "cricket, the scorecard says not started, events say played", got: wireScoringStarted("cricket", false, PLAYED), want: false },
      { why: "unfolded (active null) → the bundle's value", got: wireScoringStarted("tennis", false, null), want: false },
      { why: "no division row (sport key null) → true: no toss card on a read that cannot name its sport", got: wireScoringStarted(null, false, PLAYED), want: true },
      { why: "tennis, toss only", got: wireScoringStarted("tennis", false, NOT_PLAYED), want: false },
      { why: "tennis, toss then a point — whatever the cricket bundle says", got: wireScoringStarted("tennis", false, PLAYED), want: true },
    ];
    let checked = 0;
    for (const r of rows) {
      expect(r.got, r.why).toBe(r.want);
      checked++;
    }
    expect(checked).toBe(rows.length);
    expect(checked).toBeGreaterThanOrEqual(4);
    // The tennis row agrees with `playStartedOf` over the same ledger (never a second rule).
    expect(wireScoringStarted("tennis", false, PLAYED)).toBe(playStartedOf("tennis", PLAYED));
    expect(wireScoringStarted("tennis", false, NOT_PLAYED)).toBe(playStartedOf("tennis", NOT_PLAYED));
  });
});

// A type-level guard the declarations sweep leans on: every moment `tossMoment` builds is a `graphic: "toss"` moment.
const _graphic: OverlayMoment["graphic"] = "toss";
void _graphic;
