// Per-sport overlay T5b (R18, group 2 data, wire only): `serveIdsOf` and `nameServe`, who serves in a set-based match,
// off the engine's own reader over the overlay's fold.
//
// Every ledger is folded through the REAL fold the overlay caches (`foldFrom`). Every expected value is the ENGINE's:
// `setBasedServeContext` called directly on `foldMatch` of the same ledger. Equality with the reader alone would pass if
// every row were null (a plumbing fault, such as a ledger mismatch, answers null on both sides), so each row with a
// declared server ALSO asserts the side the module's own declaration predicts (`serveRotation.within`, `turnLength`,
// `setStart`, `decidingSetTossed`; r4-m1). Swept over the registry (`forEachSport`), counted.
import { beforeEach, describe, expect, it, vi } from "vitest";

const { logError } = vi.hoisted(() => ({ logError: vi.fn() }));
vi.mock("@/server/logger", () => ({ log: { error: logError, warn: vi.fn(), info: vi.fn(), debug: vi.fn() } }));

import { foldMatch, type EventEnvelope, type Lineup, type LineupPair } from "@seazn/engine/core";
import { forEachSport, lineupFromCatalog, makeEnvelope, onePlayEvent, SIM_CONFIGS } from "@seazn/engine/testkit";
import { badminton, setBasedServeContext, tabletennis, volleyball, type SetBasedServeContext, type SetBasedServeSource, type SetBasedState } from "@seazn/engine/sports/setbased";
import type { AnySportModule } from "@seazn/engine/sport";
import { foldFrom, type FoldedFixture } from "@/server/engine-db/fold";
import { resolvePersonDisplayName } from "@/lib/name-display";
import type { RecentPerson } from "@/lib/overlay-recent-types";
import { nameServe, serveIdsOf } from "../serve";

beforeEach(() => logError.mockReset());

type Side = "home" | "away";
const HOME = "E-home";
const AWAY = "E-away";
const idOf = (s: Side) => (s === "home" ? HOME : AWAY);
const other = (s: Side): Side => (s === "home" ? "away" : "home");

/** The test's OWN reading of the declaration, never `readsServe`: the source shape the engine reader takes. */
const declares = (m: AnySportModule): m is AnySportModule & SetBasedServeSource =>
  typeof (m as { serveRotation?: unknown }).serveRotation === "object" && (m as { serveRotation?: unknown }).serveRotation !== null;

const catalogPair = (m: AnySportModule): LineupPair => ({
  home: lineupFromCatalog(m.positions, HOME),
  away: lineupFromCatalog(m.positions, AWAY),
});

/** A pair team sheet, first-named first. `orderNo` runs the OTHER way from `pairOrder` (the pad tests' own trap), so a
 *  reader that sorted by `orderNo` would name the wrong partner. */
const pairSide = (entrantId: string, first: string, second: string): Lineup => ({
  entrantId,
  slots: [
    { personId: second, slot: "starting", orderNo: 1, pairOrder: 2 },
    { personId: first, slot: "starting", orderNo: 2, pairOrder: 1 },
  ],
});
const PAIRS: LineupPair = { home: pairSide(HOME, "H-first", "H-second"), away: pairSide(AWAY, "A-first", "A-second") };

/** A ledger on the console's terms: `core.start`, then the module's own rallies (`<key>.rally`, `{ wonBy, serving? }`). */
function ledgerOf(m: AnySportModule, opts: { lineups?: LineupPair; cfg?: unknown } = {}) {
  const cfg = m.configSchema.parse(opts.cfg ?? {});
  const lineups = opts.lineups ?? catalogPair(m);
  const events: EventEnvelope[] = [makeEnvelope(1, { type: "core.start", payload: {} } as never)];
  const push = (type: string, payload: unknown, voids?: string): EventEnvelope => {
    const e = makeEnvelope(events.length + 1, { type, payload } as never, voids);
    events.push(e);
    return e;
  };
  return {
    m,
    cfg,
    lineups,
    events,
    rally: (wonBy: Side, serving?: Side) =>
      push(`${m.key}.rally`, { wonBy: idOf(wonBy), ...(serving === undefined ? {} : { serving: idOf(serving) }) }),
    void: (target: EventEnvelope) => push("core.void", { event_id: target.id }, target.id),
  };
}
type Ledger = ReturnType<typeof ledgerOf>;

/** The overlay's own fold of the ledger (`foldFrom`, what `cachedFold` caches). */
const foldedOf = (l: Ledger): FoldedFixture =>
  foldFrom("fx-t5b", { sportKey: l.m.key, module: l.m, cfg: l.cfg, lineups: l.lineups, envelopes: [...l.events], stageKind: null });
const wireOf = (l: Ledger) => serveIdsOf(l.m, foldedOf(l));
/** The ENGINE's answer: its reader, called directly, on `foldMatch` of the whole ledger (voids included). */
const engineOf = (l: Ledger): SetBasedServeContext =>
  setBasedServeContext(l.m as AnySportModule & SetBasedServeSource, foldMatch(l.m, l.cfg, l.lineups, l.events) as SetBasedState, l.events);
const stateOf = (l: Ledger) => foldMatch(l.m, l.cfg, l.lineups, l.events) as SetBasedState;

/** The wire equals the reader, side and person; returns the wire's side (null when it ships none). */
function expectReader(l: Ledger, why: string): Side | null {
  const wire = wireOf(l);
  const ctx = engineOf(l);
  // Unknown ships NO serve, not a serve with no side: `?.` below would read both as null.
  if (ctx.side === null) expect(wire, `${l.m.key} ${why}: no serve object when the reader names no side`).toBeNull();
  expect(wire?.side ?? null, `${l.m.key} ${why}: side`).toBe(ctx.side);
  expect(wire?.personId ?? null, `${l.m.key} ${why}: person`).toBe(ctx.serverPersonId);
  return wire?.side ?? null;
}

/** The side the declaration predicts within a set (no deuce reached): side-out gives the serve to the last rally's
 *  winner; fixed turns give `turnLength` rallies a turn from the set's first server, whoever wins them. */
function predictedWithin(rot: SetBasedServeSource["serveRotation"], firstServer: Side, points: number, lastWinner: Side): Side {
  if (rot.within === "rally-winner") return lastWinner;
  const turn = rot.turnLength;
  if (turn === undefined) throw new Error("premise: a fixed-turns rotation declares its turn length");
  return Math.floor(points / turn) % 2 === 0 ? firstServer : other(firstServer);
}

/** The target of set `index` (0-based), off the cfg: the deciding set plays to `finalSetTo`. */
const targetOf = (cfg: { bestOf: number; setTo: number; finalSetTo: number }, index: number) =>
  index === cfg.bestOf - 1 ? cfg.finalSetTo : cfg.setTo;

describe("serveIdsOf — who serves, off the engine's reader", () => {
  it("for every module that declares serveRotation, the wire's side and person equal setBasedServeContext on the same folded ledger", () => {
    let modules = 0;
    let rows = 0;
    let predicted = 0;
    const visited = forEachSport(({ module: m }) => {
      if (!declares(m)) return;
      modules++;
      const rot = m.serveRotation;
      const cfg = m.configSchema.parse({}) as { bestOf: number; setTo: number; finalSetTo: number };

      // The empty case first: nothing has said who serves.
      const l = ledgerOf(m);
      expect(engineOf(l).unknownBecause, `${m.key}: premise, nothing declared`).toBe("undeclared");
      expect(expectReader(l, "empty"), `${m.key}: no serve before anyone declared one`).toBeNull();
      rows++;

      // A declared first server: the first rally names who served it (the anchor sheet's shape), and the server wins it.
      l.rally("home", "home");
      let points = 1;
      let side = expectReader(l, "declared");
      expect(side, `${m.key}: the declared server`).toBe(predictedWithin(rot, "home", points, "home"));
      expect(side).not.toBeNull();
      rows++;
      predicted++;

      // The differential: every next rally is won by the RECEIVER. Side-out flips the serve every time; fixed turns keep
      // it for `turnLength` rallies whoever wins them. 2·turnLength + 1 rallies, so the last one crosses a turn either way.
      const steps = 2 * (rot.turnLength ?? 1) + 1;
      let flips = 0;
      let kept = 0;
      let lastFlip: { rally: EventEnvelope; before: Side } | null = null;
      for (let i = 0; i < steps; i++) {
        const before = side!;
        const receiver = other(before);
        const rally = l.rally(receiver);
        points++;
        side = expectReader(l, `receiver wins, ${points} points`);
        expect(side, `${m.key}: ${points} points, the declaration's side`).toBe(predictedWithin(rot, "home", points, receiver));
        predicted++;
        rows++;
        if (side !== before) {
          flips++;
          lastFlip = { rally, before };
        } else kept++;
      }
      expect(flips, `${m.key}: the receiver's rallies moved the serve`).toBeGreaterThan(0);
      if (rot.within === "rally-winner") expect(kept, `${m.key}: side-out — every receiver's rally takes the serve`).toBe(0);
      else expect(kept, `${m.key}: fixed turns — a rally inside a turn never moves the serve, whoever wins it`).toBeGreaterThan(0);

      // A void: the flipping rally taken back answers the pre-rally side; re-recorded, the flip again.
      if (lastFlip === null || lastFlip.rally !== l.events[l.events.length - 1]) throw new Error(`premise (${m.key}): the last rally flipped`);
      const flipped = side;
      l.void(lastFlip.rally);
      expect(expectReader(l, "after the void"), `${m.key}: the void restores the pre-rally side`).toBe(lastFlip.before);
      l.rally(other(lastFlip.before));
      expect(expectReader(l, "redone"), `${m.key}: re-recorded, the flip again`).toBe(flipped);
      rows += 2;
      predicted += 2;

      // Across a set boundary: home wins set 1 to nil from its own anchor; set 2 opens per `setStart`.
      const s = ledgerOf(m);
      s.rally("home", "home");
      for (let p = 1; p < targetOf(cfg, 0); p++) s.rally("home");
      expect(stateOf(s).sets[0]?.closed, `${m.key}: premise, set 1 closed`).toBe(true);
      const opener = rot.setStart === "set-winner" ? "home" : other("home");
      expect(expectReader(s, "set 2, before its first rally"), `${m.key}: set 2's opener per setStart ${rot.setStart}`).toBe(opener);
      rows++;
      predicted++;

      // A finished match: home wins straight sets; nobody serves next.
      const f = ledgerOf(m);
      f.rally("home", "home");
      const toWin = Math.floor(cfg.bestOf / 2) + 1;
      for (let set = 0; set < toWin; set++) for (let p = set === 0 ? 1 : 0; p < targetOf(cfg, set); p++) f.rally("home");
      expect(engineOf(f).unknownBecause, `${m.key}: premise, the match is over`).toBe("match-over");
      expect(expectReader(f, "finished"), `${m.key}: no serve once the match is over`).toBeNull();
      rows++;

      // FIVB 12.1.1, where declared: the deciding set's first serve is the toss's, so the wire ships none until a rally says.
      if (rot.decidingSetTossed === true) {
        const d = ledgerOf(m);
        d.rally("home", "home");
        for (let set = 0; set < cfg.bestOf - 1; set++) {
          const winner: Side = set % 2 === 0 ? "home" : "away";
          for (let p = set === 0 ? 1 : 0; p < targetOf(cfg, set); p++) d.rally(winner);
        }
        expect(engineOf(d).unknownBecause, `${m.key}: premise, the deciding set is tossed`).toBe("deciding-set-toss");
        expect(expectReader(d, "deciding set"), `${m.key}: no serve at the deciding set's toss`).toBeNull();
        rows++;
      }
    });
    expect(visited, "the registry was swept").toBeGreaterThan(0);
    expect(modules, "modules that declare serveRotation").toBeGreaterThan(0);
    expect(rows).toBeGreaterThan(modules * 8);
    expect(predicted).toBeGreaterThan(modules * 6);
    expect(logError, "no row reached the reader's catch").not.toHaveBeenCalled();
  });

  it("every module without serveRotation yields no serve, and not through the reader's catch", () => {
    const visited: string[] = [];
    forEachSport(({ module: m }) => {
      if (declares(m)) return;
      const cfg = m.configSchema.parse(SIM_CONFIGS[m.key] ?? {});
      const lineups = catalogPair(m);
      const start = makeEnvelope(1, { type: "core.start", payload: {} } as never);
      const play = onePlayEvent(m, cfg, lineups, [start]);
      const envelopes = play === null ? [start] : [start, play];
      const folded = foldFrom("fx-t5b", { sportKey: m.key, module: m, cfg, lineups, envelopes, stageKind: null });
      expect(serveIdsOf(m, folded), `${m.key}: no serve`).toBeNull();
      visited.push(m.key);
    });
    expect(visited.length, "modules swept").toBeGreaterThan(0);
    for (const key of ["tennis", "football", "cricket"]) expect(visited, `premise: ${key} declares no serve rotation`).toContain(key);
    expect(logError, "the answer is the declaration's, never a failure caught").not.toHaveBeenCalled();
  });

  it("a reader that throws costs the overlay its serve, never its fold — logged, null", () => {
    // Badminton's declaration over a state no badminton fold produced: the reader itself throws on it (premise).
    const folded: FoldedFixture = { ...foldedOf(ledgerOf(badminton)), state: {} };
    expect(() => setBasedServeContext(badminton, folded.state as SetBasedState, folded.active), "premise: the reader throws").toThrow();
    expect(serveIdsOf(badminton, folded)).toBeNull();
    expect(logError).toHaveBeenCalledTimes(1);
  });
});

describe("nameServe — the person, consent-resolved, where the engine names one", () => {
  const FULL: Record<string, string> = {
    "H-first": "Hana First",
    "H-second": "Hugo Second",
    "A-first": "Ada First",
    "A-second": "Abe Second",
  };
  /** The one read's resolver shape (`loadRecentPersonOf`), each name through the one consent resolver. */
  const personOfWith =
    (optedOut: ReadonlySet<string> = new Set()) =>
    (id: unknown): RecentPerson | undefined => {
      if (typeof id !== "string" || FULL[id] === undefined) return undefined;
      const consent = optedOut.has(id) ? { public_name: false } : null;
      return { name: resolvePersonDisplayName(FULL[id], consent, "full", false), masked: optedOut.has(id) };
    };

  it("badminton doubles with a declared pair order names no person (F14: the engine's own serverPersonId is null)", () => {
    const l = ledgerOf(badminton, { lineups: PAIRS });
    l.rally("home", "home");
    l.rally("away");
    expect(engineOf(l).serverPersonId, "premise: the engine names nobody").toBeNull();
    const ids = wireOf(l);
    expect(ids).toEqual({ side: engineOf(l).side, personId: null });
    expect(nameServe(ids, personOfWith()), "the side alone, though every partner has a name").toEqual({ side: "away" });
  });

  it("table tennis doubles with a declared pairOrder carries the consent-resolved name of the person the engine names", () => {
    const l = ledgerOf(tabletennis, { lineups: PAIRS });
    l.rally("home", "home");
    let named = 0;
    // A turn and the next: the engine moves the server along the pair order; the name follows it.
    for (let i = 0; i < 3; i++) {
      const ctx = engineOf(l);
      expect(ctx.serverPersonId, `premise (${i}): the engine names a person`).not.toBeNull();
      const wire = nameServe(wireOf(l), personOfWith());
      expect(wire).toEqual({ side: ctx.side, name: resolvePersonDisplayName(FULL[ctx.serverPersonId!]!, null, "full", false) });
      named++;
      l.rally("away");
    }
    expect(named).toBe(3);
    // Opted out: the masked form, from the same resolver.
    const ctx = engineOf(l);
    const masked = nameServe(wireOf(l), personOfWith(new Set([ctx.serverPersonId!])));
    expect(masked).toEqual({ side: ctx.side, name: resolvePersonDisplayName(FULL[ctx.serverPersonId!]!, { public_name: false }, "full", false) });
    expect(masked?.name, "premise: masking changed the name").not.toBe(FULL[ctx.serverPersonId!]);
  });

  it("beach volleyball with a declared pairOrder carries the consent-resolved name of the person the engine names, and indoor volleyball names nobody", () => {
    const beach = ledgerOf(volleyball, { lineups: PAIRS, cfg: volleyball.variants["beach"] });
    beach.rally("home", "home");
    beach.rally("away");
    const ctx = engineOf(beach);
    expect(ctx.serverPersonId, "premise: beach names the server").not.toBeNull();
    expect(nameServe(wireOf(beach), personOfWith())).toEqual({ side: ctx.side, name: resolvePersonDisplayName(FULL[ctx.serverPersonId!]!, null, "full", false) });

    // An indoor team sheet (the catalog's six) declares no pair order.
    const indoor = ledgerOf(volleyball, { cfg: volleyball.variants["indoor"] });
    indoor.rally("home", "home");
    indoor.rally("away");
    expect(engineOf(indoor).serverPersonId, "premise: indoor names nobody").toBeNull();
    expect(nameServe(wireOf(indoor), () => ({ name: "Anyone", masked: false }))).toEqual({ side: engineOf(indoor).side });
  });

  it("a name the line-up withholds → the side alone; no serve → null", () => {
    const l = ledgerOf(tabletennis, { lineups: PAIRS });
    l.rally("home", "home");
    const ids = wireOf(l);
    expect(ids?.personId, "premise: the engine names a person").toEqual(expect.any(String));
    expect(nameServe(ids, () => undefined), "nobody in the public line-up").toEqual({ side: ids!.side });
    expect(nameServe(ids, () => ({ name: "", masked: false })), "an empty name").toEqual({ side: ids!.side });
    expect(nameServe(null, personOfWith())).toBeNull();
  });
});
