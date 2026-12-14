// A package quote for the receipt's suites. Every figure is DERIVED from the price leaf and the quote's own arithmetic (spec
// 2026-11-23-online-chess-credits-design.md §7.4 item 1): the price is `packagePrice`, `owed` is price less what the row's own size cost, the
// debit splits the included credits first (P4), a short balance's `shortBy` is owed less balance. Nothing here reads the receipt's code.
// A price is credits per 16 players times the size: the catalogue's rate for a package bought or changed today, and the paid package's OWN
// rate for the size and camera answer it already holds (the server's rule: `quoteLocked`).
import { packagePrice, type OnlineSize } from "@/lib/online-chess-package";
import type { ReceiptQuote } from "@/lib/online-receipt";

/** The catalogue's credits per 16 players (owner ruling 2026-12-13; V577: community 2, pro 2), typed: the figure a case names when it is about
 *  the rate itself (`rate: CATALOGUE_RATE`). */
export const CATALOGUE_RATE = 2;
/** What a package bought before the ruling paid per 16 players (V587 gives every row that existed this rate). The receipt's rules are about
 *  which button a quote arms and what is sent, not about the figure, so the suites type their totals at this first table (16 -> 1, 32 -> 2 ...)
 *  by default; a case about the rate passes `rate: CATALOGUE_RATE` or a paid package's own `creditsPer16`. */
export const OLD_RATE = 1;

export interface QuoteSpec {
  size: OnlineSize;
  cameras?: boolean;
  /** The catalogue's rate the quote is made at (default `OLD_RATE`: see its note). */
  rate?: number;
  /** The paid package's own size, camera state and the rate it was bought at (default the quote's); absent = an unpaid row (owed is the whole price). */
  paid?: { size: OnlineSize; camerasPaid: boolean; creditsPer16?: number };
  /** What the org holds: this month's credits, a live Event Pass's (which ends after the month), and bought ones. */
  monthly?: number;
  pass?: number;
  pack?: number;
  held?: number;
  rounds?: number;
  refusal?: ReceiptQuote["refusal"];
  /** On a move down: how much of the return has expired since (forfeited), and how much of the rest was this month's and a live pass's. */
  forfeited?: number;
  backMonthly?: number;
  backPass?: number;
}

export function quoteOf(s: QuoteSpec): ReceiptQuote {
  const cameras = s.cameras ?? false;
  const rate = s.rate ?? OLD_RATE;
  const paidRate = s.paid?.creditsPer16 ?? rate;
  const holdsIt = s.paid !== undefined && s.paid.size === s.size && s.paid.camerasPaid === cameras;
  const price = packagePrice(s.size, cameras, holdsIt ? paidRate : rate);
  const owed = s.paid === undefined ? price : price - packagePrice(s.paid.size, s.paid.camerasPaid, paidRate);
  const monthly = s.monthly ?? 0;
  const pass = s.pass ?? 0;
  const pack = s.pack ?? 0;
  const balance = monthly + pass + pack;
  const refusal = s.refusal ?? null;
  let take: ReceiptQuote["take"] = null;
  let shortBy: number | null = null;
  let back: ReceiptQuote["back"] = null;
  if (refusal === null && owed > 0) {
    if (balance >= owed) {
      const m = Math.min(monthly, owed);
      const p = Math.min(pass, owed - m);
      take = { monthly: m, pass: p, pack: owed - m - p };
    } else shortBy = owed - balance;
  } else if (refusal === null && owed < 0) {
    const returned = -owed;
    const forfeited = s.forfeited ?? 0;
    const kept = returned - forfeited;
    const backMonthly = Math.min(s.backMonthly ?? 0, kept);
    const backPass = Math.min(s.backPass ?? 0, kept - backMonthly);
    back = { pack: kept - backMonthly - backPass, pass: backPass, monthly: backMonthly, forfeited, passEnded: 0 };
  }
  return {
    size: s.size,
    cameras,
    creditsPer16: holdsIt ? paidRate : rate,
    price,
    owed,
    take,
    shortBy,
    back,
    monthlyExpiresOn: "2026-11-30",
    balance,
    held: s.held ?? 0,
    rounds: s.rounds ?? 0,
    refusal,
    covers: false,
  };
}
