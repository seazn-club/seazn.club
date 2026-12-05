// Every value of fixtures.status (V214 + V432). Client-safe: no server-only. The status-set sweep
// (`lib/__tests__/status-set-sweep.test.ts`) classifies every OTHER list of these literals against this one, and
// V432's migration test holds the check constraint to it.
//
// W2a (spec §5.4.6, ruling 79): `needs_decision` — a play-produced level result in a bracket stage, held: played,
// not finished, nobody seated, closed by the organiser's `core.settle`.
import type { EngineErrorCode } from "@seazn/engine/core";
import { SETTLED_FIXTURE_STATUSES as ENGINE_SETTLED_STATUSES } from "@seazn/engine/competition";
import { engineFixtureStatus } from "./fixture-engine-status.ts"; // .ts: reached by scripts/openapi-gen.ts under plain node (W7a Task 9 fix of a Task 8 break)

export const FIXTURE_STATUSES = [
  "scheduled",
  "in_play",
  "decided",
  "finalized",
  "abandoned",
  "forfeited",
  "cancelled",
  "needs_decision",
] as const;
export type FixtureStatusValue = (typeof FIXTURE_STATUSES)[number];

/** The statuses whose ledger refuses every further append (finalized, cancelled) — the write path's lock
 *  (`server/engine-db/append-event.ts` re-exports it and refuses on it). Here, in the client-safe module, so a client
 *  reader that must agree with the lock (the live-fixture transport) imports the SAME set instead of copying it. */
export const LOCKED_FIXTURE_STATUSES: ReadonlySet<string> = new Set(["finalized", "cancelled"]);

/** The engine code the write path refuses an append on a LOCKED fixture with (`append-event.ts` throws it). The device
 *  pad's stale-write re-read keys on this name (quick match plan 4, T3 review m1), not on a history step's
 *  `PLAYED_REFUSAL_CODE` that happens to share its value, so the two can never drift apart silently. */
export const LOCKED_FIXTURE_REFUSAL_CODE = "ALREADY_DECIDED" as const satisfies EngineErrorCode;

/** Where a match stands for the fixture console's "Match rules" block (`loadFixtureMatchRules`): not yet played; under way
 *  (played, or decided without play with a scored award - a correction refits it); decided without play with NO award to
 *  refit (a bye: every change is refused); or finished (`LOCKED_FIXTURE_STATUSES`). */
export type MatchRulesState = "unstarted" | "live" | "decided" | "locked";

/** Settled but not locked: the match has ended (a result, a walkover or an abandonment), yet the ledger still takes a
 *  write — an undo reopens it. Every status that is neither open (scheduled, in_play, the held needs_decision) nor
 *  locked. `server/usecases/carried-forward.ts` reads it as `SETTLED_OPEN_STATUSES`; the live-fixture transport reads
 *  it to listen for a bounded window after a match ends (`SETTLED_LISTEN_MS`). */
export const SETTLED_FIXTURE_STATUSES: ReadonlySet<string> = new Set(["decided", "forfeited", "abandoned"]);

/** W7a (RB7-E15, OWNER 327; pre-flight F14): the statuses that close a round of an americano or mexicano session — the court is
 *  finished, whatever its result. Read by `roundIsTerminal` (lib/americano-standings.ts: the byes, the mexicano door) and by the
 *  americano reading of a stage's open count, so an abandoned or cancelled court can never open "Draw next round" while Finish refuses.
 *
 *  Not a second hand-typed list: it is the engine's own `SETTLED_FIXTURE_STATUSES` read over `engineFixtureStatus` (the one DB → engine
 *  mapping), so decided/finalized (decided), forfeited (walkover), abandoned and cancelled (void) are in, and scheduled, in_play and
 *  the held needs_decision are out. An abandon is terminal whatever kind it is — a withdrawal's expunge, the organiser's No result and
 *  an ordinary game-out abandon alike (RB7-O3 credits the last). `cancelled` is named as well because OWNER 327 rules it in for a
 *  pair round on its own authority; today the engine's void reading already carries it there, so the clause changes nothing until the
 *  engine maps cancelled otherwise. The status-set sweep (`lib/__tests__/status-set-sweep.test.ts`) holds this set to the rulebook's
 *  five and to this derivation, through its ledger row in `status-set-ledger.ts` `DERIVED_STATUS_SET_LEDGER`. */
export const PAIR_ROUND_TERMINAL_STATUSES: readonly FixtureStatusValue[] = FIXTURE_STATUSES.filter(
  (s) => ENGINE_SETTLED_STATUSES.has(engineFixtureStatus(s)) || s === "cancelled",
);
