// A cricket LEDGER driven through the real engine, for the per-sport overlay's T5 suites (the cricket wire, the innings
// and batter cards, the R40 positions).
//
// Every delivery's striker, non-striker, bowler and `(over, ballInOver)` is read off the engine's OWN fold of the ledger
// before it — never tracked by hand — so a ledger built here is one the fold accepts as played, and a test's expected
// values come from the scorecard the engine derives from it (TEST-STRATEGY rule 2). The two-sided line-up is the scorepad
// suite's (`_cricket-fold.ts`: eleven a side, `H-1`…`H-11` and `A-1`…`A-11`, batting order = `orderNo`).
//
// Leading underscore = helper, not a suite (vitest's `*.test.ts` include never picks it up).
import { foldMatch, resolveVoids, type EventEnvelope, type LineupPair } from "@seazn/engine/core";
import { makeEnvelope } from "@seazn/engine/testkit";
import {
  activeInnings,
  cricket,
  nextBattingSide,
  deriveCricketScorecard,
  type CricketCfg,
  type CricketScorecard,
  type CricketState,
} from "@seazn/engine/sports/cricket";
import { cricketLineups } from "@/components/v2/scorepad/v3/__tests__/_cricket-fold";

interface Entry {
  type: string;
  payload: unknown;
  /** The seq this entry voids (`core.void`'s target travels in the envelope, never the payload). */
  voids?: number;
  /** An atomic Correct's replacement: the seq it replaces (the envelope's `replaces`, as `server/engine-db/fold.ts` maps
   *  `replaces_event_id`). */
  replaces?: number;
}

export interface BallOpts {
  bat?: number;
  boundary?: 4 | 6;
  /** The striker is bowled; `incoming` walks in (default: the next unused member of the batting side, by order). */
  out?: boolean;
  incoming?: string;
  /** A wide: one penalty run, not a legal ball (Law 22.6). */
  wide?: boolean;
}

export class CricketLedger {
  readonly cfg: CricketCfg;
  readonly lineups = cricketLineups();
  private readonly entries: Entry[] = [];

  /** Toss (home bats) and start. `cfg` overrides the engine's own defaults; nothing here assumes a number it did not
   *  read back off the parsed config. */
  constructor(cfg: Record<string, unknown> = {}) {
    this.cfg = cricket.configSchema.parse(cfg);
    this.push("cricket.toss", { wonBy: "H", elected: "bat" });
    this.push("core.start", {});
  }

  /** A copy of this ledger to diverge from (same cfg, same entries). */
  fork(): CricketLedger {
    const copy = Object.create(CricketLedger.prototype) as CricketLedger;
    Object.assign(copy, { cfg: this.cfg, lineups: this.lineups, entries: [...this.entries] });
    return copy;
  }

  /** Appends one entry and answers its seq (1-based, `makeEnvelope`'s id is `e-${seq}`). */
  push(type: string, payload: unknown, voids?: number): number {
    this.entries.push({ type, payload, ...(voids === undefined ? {} : { voids }) });
    return this.entries.length;
  }

  /** An atomic Correct of the delivery at `seq` (`scoreEvent` with `replaces_event_id`): its void, then the replacement —
   *  a delivery read off the fold once the original is void — carrying `replaces`. Answers the replacement's seq. */
  correct(seq: number, opts: BallOpts = {}): number {
    this.push("core.void", {}, seq);
    const d = deliveryFor(this.state(), this.lineups, opts);
    this.entries.push({ type: d.type, payload: d.payload, replaces: seq });
    return this.entries.length;
  }

  /** The pad's Undo: a `core.void` naming `seq`. */
  undo(seq: number): number {
    return this.push("core.void", {}, seq);
  }

  get tip(): number {
    return this.entries.length;
  }

  /** The envelopes through `upTo` (default: all). */
  envelopes(upTo = this.entries.length): EventEnvelope[] {
    return this.entries
      .slice(0, upTo)
      .map((e, i) => {
        const env = makeEnvelope(i + 1, { type: e.type, payload: e.payload } as never, e.voids === undefined ? undefined : `e-${e.voids}`);
        return e.replaces === undefined ? env : { ...env, replaces: `e-${e.replaces}` };
      });
  }

  /** The void-resolved stream the overlay folds (`FoldedFixture.active`). */
  active(upTo?: number): EventEnvelope[] {
    return resolveVoids(this.envelopes(upTo)) as EventEnvelope[];
  }

  state(upTo?: number): CricketState {
    return foldMatch(cricket, this.cfg, this.lineups, this.envelopes(upTo)) as CricketState;
  }

  scorecard(upTo?: number): CricketScorecard {
    return deriveCricketScorecard({ events: this.active(upTo) as never, cfg: this.cfg as never, lineups: this.lineups });
  }

  /** One legal delivery in the open innings, its people read off the fold (`deliveryFor`). Answers its seq. */
  ball(opts: BallOpts = {}): number {
    const d = deliveryFor(this.state(), this.lineups, opts);
    return this.push(d.type, d.payload);
  }

  /** `n` dot balls. Answers the last seq. */
  dots(n: number): number {
    let seq = this.tip;
    for (let i = 0; i < n; i++) seq = this.ball();
    return seq;
  }

  /** Dot balls until the open innings closes (its quota, or the chase's end). Answers the closing ball's seq. */
  closeInnings(): number {
    let seq = this.ball();
    const count = activeInnings(this.state()).list.length;
    for (let guard = 0; guard < 10_000; guard++) {
      const { list } = activeInnings(this.state());
      if (list.length !== count) throw new Error("premise: the innings count moved without a close");
      if (list.at(-1)!.closed) return seq;
      seq = this.ball();
    }
    throw new Error("premise: the innings never closed");
  }
}

/** A side's members in batting order (the line-up's `orderNo`). */
function byOrder(side: LineupPair["home"]): string[] {
  return [...side.slots].sort((a, b) => (a.orderNo ?? 0) - (b.orderNo ?? 0)).map((x) => x.personId);
}

/**
 * The next legal delivery in the open innings of `state`, its striker, non-striker, bowler and `(over, ballInOver)` read
 * off the fold — the one place the DB-gated suites and `CricketLedger` build a ball, so neither tracks a crease by hand.
 * Two bowlers alternate by over (the bowling side's last two in order; Law 17.8: never two overs in a row). A wicket's
 * `incoming` defaults to the batting side's lowest-order member who has not batted yet; with nobody left it is omitted —
 * the side's last wicket, all out (the engine refuses a missing `incoming` anywhere else, so the guard stays its).
 */
export function deliveryFor(state: CricketState, lineups: LineupPair, opts: BallOpts = {}): { type: string; payload: unknown } {
  const { list } = activeInnings(state);
  const open = list.at(-1);
  // No open innings: this ball opens the next one, batting the side the engine names (`nextBattingSide`).
  const fresh = open === undefined || open.closed;
  const battingSide = fresh ? nextBattingSide({ ...state, inningsCount: state.innings.length }) : open.battingSide;
  if (battingSide === null || state.outcome !== null) throw new Error("premise: no innings left to bowl in");
  const innings = fresh ? { battingSide, legalBalls: 0, fine: null } : open;
  const batSide = battingSide === "home" ? lineups.home : lineups.away;
  const bowlSide = battingSide === "home" ? lineups.away : lineups.home;
  const batters = byOrder(batSide);
  const bowlers = byOrder(bowlSide).slice(-2).reverse();
  const bpo = state.cfg.ballsPerOver;
  const over = Math.floor(innings.legalBalls / bpo);
  const fine = innings.fine;
  const striker = fine?.striker ?? batters[0]!;
  const nonStriker = fine?.nonStriker ?? batters[1]!;
  const bowler = fine?.currentBowler ?? bowlers[over % 2]!;
  const nextIn = (): string | undefined => {
    const batted = new Set<string | null | undefined>([...Object.keys(fine?.batterBalls ?? {}), striker, nonStriker, ...(fine?.retiredNotOut ?? [])]);
    return batters.find((p) => !batted.has(p));
  };
  const incoming = opts.out ? (opts.incoming ?? nextIn()) : undefined;
  return {
    type: state.phase === "super_over" ? "cricket.superover.ball" : "cricket.ball",
    payload: {
      over,
      ballInOver: (innings.legalBalls % bpo) + 1,
      striker,
      nonStriker,
      bowler,
      runs: { bat: opts.bat ?? 0, ...(opts.wide ? { extras: { kind: "wide", runs: 1 } } : {}) },
      ...(opts.boundary ? { boundary: opts.boundary } : {}),
      ...(opts.out
        ? { wicket: { kind: "bowled", out: striker, bowlerCredited: true, ...(incoming === undefined ? {} : { incoming }) } }
        : {}),
    },
  };
}
