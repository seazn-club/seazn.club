import "server-only";
// server/usecases/online-package/rate.ts — the catalogue's credits per 16 players (owner ruling 2026-12-13: 2, or 4 with cameras), and the
// refusal an unreadable one raises. The figure is the plan row `online_chess.credits_per_16` (V577: community 2, pro 2; a competition with
// an Event Pass reads its organisation's plan, because the pass has no row of its own and `betterInt` would only ever pick the higher
// price). It is read through `getLimit`, a POOLED read, so a caller reads it BEFORE its transaction (lib/db.ts forbids one inside) and
// passes it in; a package then stores the rate it was priced at (`division_online_packages.credits_per_16`).
//
// `getLimit` answers 0 for a missing row and null for a cell with no figure, and a staff override can set anything, so a rate that is not
// a whole number from 1 up is UNREAD. Nothing that must price at it is quoted, debited or written: a typed 500, the family of
// `fee_rate_unread` (registrations/fee-unread.ts). What needs no catalogue price (a package at its own size and camera answer, valued at
// what it paid; a frozen row, which asks nothing) never meets it.
import { getLimit } from "@/lib/entitlements";
import { HttpError } from "@/lib/errors";
import { ONLINE_PACKAGE_CODES, isOnlineRate } from "@/lib/online-chess-package";
import { log } from "@/server/logger";

/** The plan row the catalogue's rate lives in. */
export const ONLINE_RATE_KEY = "online_chess.credits_per_16";

/** 500 online_price_unread: the catalogue's credits per 16 players cannot be read as a whole number from 1 up. Its message reaches the
 *  caller, so it names no organisation, competition or figure (`readOnlineRate` logs those at error level, which is how staff hear). */
export class OnlinePriceUnreadError extends HttpError {
  constructor() {
    super(500, "Online Chess prices are unavailable right now.", ONLINE_PACKAGE_CODES.priceUnread);
  }
}

/** The rate a package bought or changed in `competitionId` is priced at, or null when it cannot be read (and why, logged). Never throws for
 *  an unreadable figure: the caller passes the null on and the quote refuses at the point it must price (`OnlinePriceUnreadError`), so an
 *  open round on a division that is already paid is never held up by a broken price row. */
export async function readOnlineRate(orgId: string, competitionId: string): Promise<number | null> {
  const value = await getLimit(orgId, ONLINE_RATE_KEY, competitionId);
  if (value !== null && isOnlineRate(value)) return value;
  log.error(
    { orgId, competitionId, value },
    "online chess: the catalogue's credits per 16 players is not a whole number from 1 up; nothing that must be priced at it is quoted or charged",
  );
  return null;
}
