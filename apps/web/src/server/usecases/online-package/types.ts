// server/usecases/online-package/types.ts — the shapes the Online Chess package modules share (spec
// 2026-11-23-online-chess-credits-design.md §7.1, §7.4). Types only.
import type { OnlineSize } from "@/lib/online-chess-package";

/** One `division_online_packages` row (V560), as the package doors read it. The four states (§7.1): unpaid (`paidAt` null,
 *  `frozenAt` null), paid (`paidAt` set, `frozenAt` null), frozen (`frozenAt` set; frozen with `paidAt` null is a
 *  grandfathered row of the backfill, and only that) and refunded (`refundedAt` set; history, never live). */
export interface PackageRow {
  id: string;
  orgId: string;
  /** Null once the division is deleted (`on delete set null`): a paid row outlives its division. */
  divisionId: string | null;
  /** The division's name when the row was written, for the credit history after a delete. */
  divisionName: string;
  /** On the ladder a row may hold (256 included: it is off sale, not invalid): asserted when the row is read (`livePackage`), so a price is
   *  never quoted for a size off it. */
  size: OnlineSize;
  /** Null until paid; true = the camera price was paid (P19: never lowered). */
  camerasPaid: boolean | null;
  /** Everything ever debited for this package; only ever grows. */
  creditsPaid: number;
  /** Everything the ledger returned, the credits of an ended Event Pass that expired on their return included. */
  creditsRefunded: number;
  /** Included credits given up on a move down or a refund because their month had ended (P6). */
  creditsForfeited: number;
  /** The credits per 16 players this package was priced at (V584): every row that existed before the rate was stored reads 1. A package is
   *  valued at its OWN rate; a paid change re-prices it at the catalogue's and writes that here (pay.ts). */
  creditsPer16: number;
  paidAt: Date | null;
  paidBy: string | null;
  frozenAt: Date | null;
  refundedAt: Date | null;
  createdAt: Date;
}

/** How a package debit splits over the ledger's buckets: what would be lost first pays first, `monthly` (this month's included
 *  credits) or `pass` (the organisation's Event Passes) by when each ends; `pack`, bought credits, pays the rest (P4). */
export type BucketSplit = { monthly: number; pass: number; pack: number };

/** What a package can still give back, read from its OWN ledger rows (spec §7.4):
 *  - `pack`: bought credits, pack consumes minus pack refunds. Always returnable.
 *  - `monthlyThisMonth`: included credits debited in the UTC month of `now`, minus included credits returned in that month.
 *    Returnable (P6).
 *  - `monthlyExpired`: every other included credit still debited — spent in a month that has ended. Never returnable;
 *    a return that reaches it forfeits it. It does NOT net the row's `credits_forfeited`: the caller subtracts that.
 *  - `passes`: what each Event Pass still has in the package. Returnable while that pass is the one it came from and lasts
 *    (`endsAt`); null: it has ended, was refunded, or the competition has a newer one. */
export type Returnable = { pack: number; monthlyThisMonth: number; monthlyExpired: number; passes: PassInPackage[] };
export type PassInPackage = { competitionId: string; credits: number; spentAt: string; endsAt: Date | null };

/** A return in P21's order, for the organiser: `pack`, `pass` and `monthly` come back, each to the bucket it came from; `forfeited`
 *  does not. `passEnded` is the part of `forfeited` that belonged to a pass that is over: the ledger writes those credits back and
 *  expires them in the same transaction, so they count as returned on the package row. The rest of `forfeited` (included credits of
 *  an earlier month) writes nothing and is counted on the row. */
export type ReturnPlan = { pack: number; pass: number; monthly: number; forfeited: number; passEnded: number };

/** What the server derives about a division before it prices or checks a size (spec §7.4 item 1): the client sends a size and
 *  nothing else. `cameras` is P9 (the effective camera policy of any stage is not `off`), `rounds` P15 (the Swiss stages'
 *  round counts, summed), `held` the places held (`countOnlineHeld`), `planCap` the plan's `entrants.per_division.max`
 *  (null = unlimited), read BEFORE the transaction. `readPackageFacts` (quote.ts) reads all four. */
export type PackageFacts = { cameras: boolean; rounds: number; held: number; planCap: number | null };
