import "server-only";
// server/usecases/online-package/size.ts — the package half of the division CREATE and SAVE: choosing an unpaid size and writing the
// unpaid row (spec 2026-11-23-online-chess-credits-design.md §7.1, §7.3, §7.4 item 2, §7.6; P14, P17). A division is online or over the
// board from its creation (owner 2026-12-21, spec 2026-12-21-chess-online-or-over-the-board-design.md), so a save only ever moves the
// size of a package that exists; the package goes with the division when it is deleted (refund.ts).
//
// Both doors run as the tenant role inside `withTenant`, and the package table is write-sealed, so the work comes in withTenant's
// phases (§7.3: "the checks run in the tenant callback, under the division lock the prelude took"):
//   1. `lockOnlineSize`     — PRELUDE (privileged) of a save that names a size: the `division:` lock and the size before the save.
//   2. `decideOnlineSize`   — TENANT CALLBACK: what size is written, if any, every refusal judged here (`assertSizeFits`).
//   3. `writeOnlineSize`    — EPILOGUE (privileged): write the unpaid row, committing or rolling back with the division's own writes.
//
//  * P14: a division created online opens at the smallest size on sale; the create may name a size instead, and then it must fit
//    (`assertSizeFits`). The default is never refused: it is unpaid, and the rounds door and the round-1 payment gate police the
//    rounds (§7.6).
//  * A size on a PAID row changes only through the payment (`payOnlinePackage`: money moves either way), and a FROZEN row never
//    changes: this door refuses both, unless the size asked is the one the row already has (a re-send).
import type { Tx } from "@/lib/db";
import { HttpError, PaymentRequiredError } from "@/lib/errors";
import { ONLINE_PACKAGE_CODES, ONLINE_SIZES, isOnSaleSize, sizeFor, type OnlineSize } from "@/lib/online-chess-package";
import { lockDivisionForCap } from "@/server/external-play/online-entrant-cap";
import { divisionPlaysOnline } from "@/server/external-play/online-play";
import { formatNotSupported, roundsAboveMax, roundsNeedSize } from "./format";
import { clampCapacity } from "./pay";
import { refusalFor, readPackageFacts } from "./quote";
import { livePackage } from "./read";
import type { PackageFacts } from "./types";

/** The refusals of the size door, each the leaf's code (plan Global Constraints), judged in the quote's ONE order (`refusalFor`):
 *  - below the places held: 422 ONLINE_SIZE_FULL { size, nextSize }, `nextSize` the smallest size that holds them;
 *  - above what the plan allows (P17): the plan's own 402 (`entrants.per_division.max`), as every entrant cap answers it;
 *  - more Swiss rounds than any size includes (P10): 422 ONLINE_ROUNDS_ABOVE_MAX;
 *  - more Swiss rounds than this size includes (P1, P15): 422 ONLINE_ROUNDS_NEED_SIZE { nextSize }, the smallest size that does. */
export function assertSizeFits(size: OnlineSize, facts: PackageFacts): void {
  // A size chosen for a package is a size on sale: the API schema answers 400 for 256 (off sale 2026-12-13) before a save gets here, so a
  // 256 reaching this door is a caller's bug. Refused by name, never written (the row would then quote `not_on_sale` at its first open).
  if (!isOnSaleSize(size)) throw new RangeError(`Online Chess size ${String(size)} is not on sale`);
  const refusal = refusalFor(size, facts, false);
  if (refusal === null) return;
  if (refusal === "below_held") {
    throw new HttpError(
      422,
      `This division holds ${facts.held} places, more than an Online Chess size of ${size} holds`,
      ONLINE_PACKAGE_CODES.sizeFull,
      { size, nextSize: sizeFor(facts.held) },
    );
  }
  if (refusal === "plan") throw new PaymentRequiredError("entrants.per_division.max", { size, planCap: facts.planCap });
  if (refusal === "rounds_above_max") throw roundsAboveMax(facts.rounds);
  if (refusal === "rounds") throw roundsNeedSize(size, facts.rounds);
  // `frozen` is judged by the door from the row, never here (`refusalFor` is asked with frozen = false).
  throw new HttpError(500, `Online Chess size ${size}: unexpected refusal ${refusal}`, "online_size_refusal_unknown");
}

/** PRELUDE of a save that names a size: the `division:` lock first (the lock every money writer and format writer of the division
 *  takes; re-entrant, so the camera gate taking it too never waits), then the size of the division's live package as it stands
 *  before the save, read under it and scoped to the org (null: none, or the division does not play online). The caller compares it
 *  after the commit: a size that moved UP promotes the waitlist into the new room (P18, registrations/promote-into-room.ts). */
export async function lockOnlineSize(ptx: Tx, a: { orgId: string; divisionId: string }): Promise<OnlineSize | null> {
  await lockDivisionForCap(ptx, a.divisionId);
  const [d] = await ptx<{ sport_key: string; config: unknown }[]>`
    select sport_key, config from divisions where id = ${a.divisionId} and org_id = ${a.orgId}`;
  if (d === undefined || !divisionPlaysOnline(d)) return null;
  return (await livePackage(ptx, a.divisionId))?.size ?? null;
}

/** TENANT CALLBACK: the size to write, or null for none. `online` is whether the division plays online, `requested` the size the
 *  request named, `planCap` the plan's per-division cap read before the transaction (needed only when a size is requested). Under
 *  the division lock (a create needs none: nobody else sees its division yet); reads as app_user.
 *    - over the board: no size; a requested one is 422 ONLINE_FORMAT_NOT_SUPPORTED;
 *    - no live row and no size requested (a create that names none): the smallest size on sale, P14's default, since a division just
 *      created holds nobody;
 *    - no live row and a size requested (a create, or an online division the migration should have given one): it must fit;
 *    - a live row: only a requested size that differs from its own moves it: an unpaid row (must fit), never a paid one (409
 *      `online_size_paid`) or a frozen one (409 `online_size_frozen`). */
export async function decideOnlineSize(
  tx: Tx,
  a: { divisionId: string; online: boolean; requested?: OnlineSize; planCap: number | null },
): Promise<OnlineSize | null> {
  if (!a.online) {
    if (a.requested !== undefined) throw formatNotSupported(null); // the pay door's own refusal of a division not online
    return null;
  }
  const live = await livePackage(tx, a.divisionId);
  if (a.requested === undefined) return live === null ? ONLINE_SIZES[0]! : null;
  if (live !== null) {
    if (live.size === a.requested) return null;
    if (live.frozenAt !== null) {
      throw new HttpError(409, "A round of this division has opened: its Online Chess size can no longer change", "online_size_frozen", { size: live.size });
    }
    if (live.paidAt !== null) {
      throw new HttpError(409, "This division's Online Chess size is paid for: change it through the payment, which moves the credits", "online_size_paid", { size: live.size });
    }
  }
  assertSizeFits(a.requested, await readPackageFacts(tx, a.divisionId, a.planCap));
  return a.requested;
}

/** What a division save did to its Online Chess package, for the save's response (PATCH /divisions/{id} `online`): the capacity
 *  the size write lowered, or null when it lowered none, or wrote no size. */
export type OnlineSaveResult = { capacityLoweredTo: number | null };

/** EPILOGUE: the division's unpaid row at `size` — a new one when it has no live row, else its size moved — then a stored
 *  registration capacity above the size lowered to it (§7.4 item 2, the payment's own clamp). The row must be unpaid and unfrozen:
 *  the callback refused anything else, so meeting one here is a named 500 that rolls the save back. The name is snapshotted for
 *  the credit history after a delete (§7.1). */
export async function writeOnlineSize(
  etx: Tx, a: { orgId: string; divisionId: string; divisionName: string; size: OnlineSize },
): Promise<OnlineSaveResult> {
  const live = await livePackage(etx, a.divisionId, { forUpdate: true });
  if (live === null) {
    await etx`
      insert into division_online_packages (org_id, division_id, division_name, size)
      values (${a.orgId}, ${a.divisionId}, ${a.divisionName}, ${a.size})`;
  } else {
    if (live.orgId !== a.orgId.toLowerCase() || live.paidAt !== null || live.frozenAt !== null) {
      throw new HttpError(500, `Online Chess package ${live.id} is not an unpaid package of this organisation; its size was not changed`, "online_package_not_unpaid");
    }
    await etx`update division_online_packages set size = ${a.size}, division_name = ${a.divisionName} where id = ${live.id}`;
  }
  return { capacityLoweredTo: await clampCapacity(etx, a.divisionId, a.size) };
}
