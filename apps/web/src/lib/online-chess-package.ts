// Online Chess, paid by size with Seazn credits (spec 2026-11-23-online-chess-credits-design.md, decisions 2-5, 9; P1, P10, P16, P17).
// The price leaf: the sizes, how a size is priced from a rate, the rounds each includes, the stage kinds an online division may hold and
// the refusal codes the package doors answer with. It imports NOTHING, so the smoke suite (scripts/smoke, bare node, which cannot resolve
// `@/`) and the client islands read the SAME arithmetic the server charges; the import-free invariant is pinned (import-free-leaves.test.ts).
// THE RATE IS NOT HERE. Credits per 16 players is a plan figure (`plan_entitlements` `online_chess.credits_per_16`, read through
// `getLimit`), and a package stores the rate it was priced at (`division_online_packages.credits_per_16`), so every price takes the rate as
// an argument and no number of credits is typed in this file.

/** The sizes an online chess division can be BOUGHT at today, smallest first. 256 came off sale (owner, 2026-12-13): the select, the
 *  receipt, the help table and the pay door offer these four, and a size outside them is refused for a new purchase. */
export const ONLINE_SIZES = [16, 32, 64, 128] as const;
/** The most places any package on sale holds: the figure a screen or a help page states as what an online division can hold. Not the
 *  platform's cap (`ONLINE_CHESS_MAX_ENTRANTS_PER_DIVISION`, 256), which only a package stored at 256 still reaches. */
export const ONLINE_LARGEST_SIZE = ONLINE_SIZES[ONLINE_SIZES.length - 1]!;
/** The sizes a STORED row may hold: the four on sale and 256, which V560's CHECK still allows (it is not changed, so a package bought
 *  while 256 was on sale stays valid, is valued at what it paid and can be moved down). 256 is the online cap
 *  (`ONLINE_CHESS_MAX_ENTRANTS_PER_DIVISION`, lib/online-chess-cap.ts). */
export const ONLINE_SIZES_STORED = [16, 32, 64, 128, 256] as const;
export type OnlineSize = (typeof ONLINE_SIZES_STORED)[number];
/** A size that is on sale: a type the pay door's input narrows to. */
export type OnlineSaleSize = (typeof ONLINE_SIZES)[number];

/** Whether `n` is a size a stored row may hold. A size read back from the database is asserted with this before anything prices it
 *  (server/usecases/online-package/read.ts): V560's CHECK guarantees it, and the assertion turns that "cannot happen" into a
 *  named refusal, so a corrupt row can never be quoted at packagePrice(0) = 0 or packagePrice(48) = 3. 256 passes: it is off sale,
 *  not invalid. */
export function isOnlineSize(n: number): n is OnlineSize {
  return (ONLINE_SIZES_STORED as readonly number[]).includes(n);
}

/** Whether `n` is a size that can be bought today (not 256, and not a number off the ladder). */
export function isOnSaleSize(n: number): n is OnlineSaleSize {
  return (ONLINE_SIZES as readonly number[]).includes(n);
}

/** One size unit is 16 players (decision 5). */
const PLAYERS_PER_UNIT = 16;
/** The Fair-play camera doubles the rate (decision 5; optional cameras cost the same as required, decision 13). */
const CAMERA_MULTIPLIER = 2;
/** The most credits per 16 players a rate may be read as. No plan prices 16 players anywhere near it: a cell above it is a corrupt cell and
 *  reads as unread, and the bound keeps the API's amount limits (`ONLINE_MAX_OWED`) finite. */
export const ONLINE_CREDITS_PER_16_MAX = 100;

/** Swiss rounds each size includes: log2(size) + 2 (P1). Knockout, play-off and tie-break games are always included (decision 2). */
const INCLUDED_ROUNDS: Record<OnlineSize, number> = { 16: 6, 32: 7, 64: 8, 128: 9, 256: 10 };

/** Whether `rate` can price a package: a whole number of credits per 16 players, from 1 to the ceiling. */
export function isOnlineRate(rate: number): boolean {
  return Number.isInteger(rate) && rate >= 1 && rate <= ONLINE_CREDITS_PER_16_MAX;
}

/** Credits for `size` at `creditsPer16`, with or without the Fair-play camera: every 16 players cost the rate, or twice it with cameras.
 *  No time-control multiplier (decision 6). The rate is the catalogue's for a package being bought or changed, and the ROW's own for a
 *  package already bought (it keeps the rate it was priced at). A rate that is not a whole number of at least 1 throws: a price of 0
 *  would be credits from nowhere, so an unread rate never reaches a quote as a quiet 0. */
export function packagePrice(size: OnlineSize, cameras: boolean, creditsPer16: number): number {
  if (!isOnlineRate(creditsPer16)) {
    throw new RangeError(`credits per ${PLAYERS_PER_UNIT} players must be a whole number from 1 to ${ONLINE_CREDITS_PER_16_MAX}, got ${String(creditsPer16)}`);
  }
  return (size / PLAYERS_PER_UNIT) * creditsPer16 * (cameras ? CAMERA_MULTIPLIER : 1);
}

/** The Swiss rounds a package of `size` includes (P1). */
export function includedRounds(size: OnlineSize): number {
  return INCLUDED_ROUNDS[size];
}

/** A count of places or rounds must be a non-negative number. A NaN or a negative reaching a money quote is a bug upstream, so it throws
 *  rather than quoting a size for it (NaN would otherwise read as "above 256" and a negative as the smallest). */
function assertCount(n: number, what: string): void {
  if (!(n >= 0)) throw new RangeError(`${what} must be a non-negative number, got ${String(n)}`);
}

/** The smallest size ON SALE that holds `places`. `sizeFor(0)` is 16 (an empty division quotes the smallest size); null above 128 (256 is
 *  not offered). */
export function sizeFor(places: number): OnlineSaleSize | null {
  assertCount(places, "places");
  return ONLINE_SIZES.find((s) => s >= places) ?? null;
}

/** The smallest size ON SALE whose included rounds cover `rounds` Swiss rounds; null above 9, the most 128 includes (P10). 0 rounds (a division
 *  with no stage yet) fits 16. */
export function sizeForRounds(rounds: number): OnlineSaleSize | null {
  assertCount(rounds, "rounds");
  return ONLINE_SIZES.find((s) => INCLUDED_ROUNDS[s] >= rounds) ?? null;
}

/** The next size up that is on sale, or null at 128 (and at a stored 256, which has none above it: never stepped back to 16). */
export function nextSize(size: OnlineSize): OnlineSaleSize | null {
  return ONLINE_SIZES.find((s) => s > size) ?? null;
}

/** Whether the plan may choose `size` (P17). A plan cap that is not a ladder value (a size pack's 96) may choose the smallest size at or
 *  above it, so a club allowed 96 can buy 128 and not only 64; min(plan cap, size, 256) still limits the seats. `null` is no plan cap. */
export function sizeAllowedByPlan(size: OnlineSize, planCap: number | null): boolean {
  if (planCap === null || size <= planCap) return true;
  return size === ONLINE_SIZES.find((s) => s >= planCap);
}

/** Stage kinds an online division may hold (decision 9, P16): Swiss and knockout, including double elimination (a knockout), the page
 *  play-off and the step ladder. */
export const ONLINE_ALLOWED_STAGE_KINDS: readonly string[] = ["swiss", "knockout", "double_elim", "page_playoff", "stepladder"];
/** Stage kinds that cannot turn online play on, and cannot be added to an online division (422 `ONLINE_FORMAT_NOT_SUPPORTED`). A ladder
 *  is open-ended and has no size. `americano` is in neither list: chess already refuses it (lib/chess-individual-only-rule.ts). */
export const ONLINE_REFUSED_STAGE_KINDS: readonly string[] = ["league", "group", "ladder"];

/** The error codes of the package doors, exactly (plan Global Constraints). Never reuse the stream ledger's `no_credits`. HTTP status
 *  and body fields: 402 noCredits (`owed`, `balance`); 402 unpaid (the quote); 409 quoteChanged (the fresh quote); 422 sizeFull (`size`,
 *  `nextSize`); 422 formatNotSupported (`kind`); 422 roundsNeedSize (`nextSize`); 422 roundsAboveMax; 422 camerasNeedUpgrade
 *  (`divisions: [{ id, name, owed }]`); 500 priceUnread (the catalogue rate `online_chess.credits_per_16` could not be read as a whole
 *  number from 1 up: nothing is quoted, debited or written; the same family as `fee_rate_unread`). */
export const ONLINE_PACKAGE_CODES = {
  noCredits: "ONLINE_CHESS_NO_CREDITS",
  unpaid: "ONLINE_CHESS_UNPAID",
  quoteChanged: "ONLINE_QUOTE_CHANGED",
  sizeFull: "ONLINE_SIZE_FULL",
  formatNotSupported: "ONLINE_FORMAT_NOT_SUPPORTED",
  roundsNeedSize: "ONLINE_ROUNDS_NEED_SIZE",
  roundsAboveMax: "ONLINE_ROUNDS_ABOVE_MAX",
  camerasNeedUpgrade: "ONLINE_CAMERAS_NEED_UPGRADE",
  priceUnread: "online_price_unread",
} as const;

/** The doors that read the size as the entrant limit (spec 5.2, 7.6), as data, so the door sweep (Task 7) has a list to count against:
 *  it drives each one through its real usecase at the size and at size + 1, and a source scan fails when a call to `sizeForDoor`
 *  (the one read of the live row) appears in a place no door here names. A door is added here in the same change that makes it
 *  read the size.
 *   add_entrants     the organiser adds entrants (createEntrants: one, a batch, the entrants route, a CSV through it)
 *   reinstate        a withdrawn or disqualified entrant brought back (patchEntrant)
 *   sign_up          the public sign-up (a full size waits on the ordinary waitlist: no size code reaches the registrant)
 *   promote          the organiser's Promote, oldest-first or one named
 *   confirm          the organiser's Confirm of a waitlisted or expired entry
 *   waive            the organiser's Waive (confirm without payment)
 *   auto_promotion   the promotions a freed place triggers: a withdrawal, an expiry, a lapsed pay window, a rejection
 *   online_switch    turning online play on / choosing a size: the size must hold the places held (assertSizeFits)
 *   capacity_save    the registration capacity an organiser may promise
 *   places_left      the public register panel's places left */
export const ONLINE_SIZE_DOORS: readonly string[] = [
  "add_entrants",
  "reinstate",
  "sign_up",
  "promote",
  "confirm",
  "waive",
  "auto_promotion",
  "online_switch",
  "capacity_save",
  "places_left",
];
