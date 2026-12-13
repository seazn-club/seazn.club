// The online chess entrant cap's three refusals, said in the organiser's own language (owner ruling 2026-11-21). The server's
// words are English-only by design, so a screen never shows `err.message` for these: it maps the code to localized copy.
//
//   ONLINE_DIVISION_FULL            an online chess division already holds its most (the platform line, 256, which only a package stored
//                                   at 256 reaches; the sentence states the largest size on sale): add / promote / confirm / waive / a
//                                   registration capacity above it;
//   ONLINE_PLAY_TOO_MANY_ENTRANTS   turning online play on, for a division that already holds more than that (257, the platform line; the
//                                   sentence states the largest size on sale);
//   ONLINE_SIZE_FULL                the same doors, one line lower: the division already holds the SIZE its organiser chose
//                                   (Online Chess credits, spec §7.6), `size` and the next size up (`nextSize`) carried. At the largest size
//                                   on sale (and for a division turning online play on that holds more places than it) `nextSize` is null:
//                                   no package size holds more, said by its own sentence (`ONLINE_SIZE_FULL_LARGEST_KEY`).
//
// A CAPACITY limit, not a plan upsell: no sentence mentions plans, upgrading or Pro, and no screen offers an upgrade button.
// EVERY organiser screen that can meet one says it through this file (one wording per code).
import { ONLINE_DIVISION_FULL, ONLINE_PLAY_TOO_MANY_ENTRANTS } from "@/lib/online-chess";
import { ONLINE_LARGEST_SIZE, ONLINE_PACKAGE_CODES } from "@/lib/online-chess-package";

const ONLINE_SIZE_FULL = ONLINE_PACKAGE_CODES.sizeFull;

/** The copy keys, one per code. */
export const ONLINE_ENTRANT_CAP_KEYS = {
  [ONLINE_DIVISION_FULL]: "onlineChess.entrantCap",
  [ONLINE_PLAY_TOO_MANY_ENTRANTS]: "onlineChess.turnOnTooMany",
  [ONLINE_SIZE_FULL]: "onlineChess.sizeFull",
} as const;

/** ONLINE_SIZE_FULL with no size above `size` to choose (`nextSize` null): the sentence that says no package size holds more places. */
export const ONLINE_SIZE_FULL_LARGEST_KEY = "onlineChess.sizeFull.largest";

export function isOnlineEntrantCapCode(code: unknown): code is keyof typeof ONLINE_ENTRANT_CAP_KEYS {
  return typeof code === "string" && Object.hasOwn(ONLINE_ENTRANT_CAP_KEYS, code);
}

/** The refusal's text, or null when `err` is none of the codes (the caller keeps its own handling). The figure the two capacity sentences
 *  state as `{limit}` is the largest size on sale (`ONLINE_LARGEST_SIZE`), whatever the platform line the server judged (`extra.limit`, 256):
 *  256 came off sale, so 128 is what an online division can be bought to hold; `entrants` is what the division holds, named by the turn-on sentence;
 *  `size` and `nextSize` are the package's, named by the size sentence (without them the server's own words stay; a null `nextSize` is
 *  said by the largest-size sentence). */
export function onlineEntrantCapText(
  err: { code?: string; extra?: Record<string, unknown> },
  text: (key: string, vars: Record<string, string | number>) => string,
): string | null {
  if (!isOnlineEntrantCapCode(err.code)) return null;
  const limit = ONLINE_LARGEST_SIZE;
  if (err.code === ONLINE_DIVISION_FULL) return text(ONLINE_ENTRANT_CAP_KEYS[ONLINE_DIVISION_FULL], { limit });
  if (err.code === ONLINE_SIZE_FULL) {
    const { size, nextSize } = err.extra ?? {};
    if (typeof size !== "number") return null;
    if (typeof nextSize === "number") return text(ONLINE_ENTRANT_CAP_KEYS[ONLINE_SIZE_FULL], { size, nextSize });
    // `nextSize: null` is a number the server said, not one it left out: nothing larger is sold, so "choose a larger size" would send the
    // organiser nowhere. Absent altogether, the server's own words stay.
    return nextSize === null ? text(ONLINE_SIZE_FULL_LARGEST_KEY, { size }) : null;
  }
  const entrants = err.extra?.entrants;
  return typeof entrants === "number"
    ? text(ONLINE_ENTRANT_CAP_KEYS[ONLINE_PLAY_TOO_MANY_ENTRANTS], { entrants, limit })
    : null;
}
