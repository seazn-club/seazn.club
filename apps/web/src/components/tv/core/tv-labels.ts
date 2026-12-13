// The hall TV's words (hall TV court screens, Task 7): which dictionary entry each label a design draws is read from, and the little
// builders that turn a loaded dictionary into the frame's `labels`. PURE (no `server-only`): the route builds them on the server from
// the `public` namespace and hands the client shell plain strings, so no dictionary ships to a TV.
//
// A design never types a word (`designs/types.ts`: the CALLER builds the labels from its dictionary), and the locale is the
// DICTIONARY's tag (en, es, fr, nl), never `navigator.language`: a hall TV's browser language is whatever the manufacturer shipped.
//
// Where the product already has the word, the entry is REUSED, not copied (one authority per fact): the reader's word for a game
// point called advantage, a group's label, the table's played and points heads, the overlay's "Live" and "Game {n}". Every other
// word has an entry of its own under `tv.`.
import { PLAY_WORD_KEYS } from "@/components/overlay/designs/clock-goal/labels";
import { t } from "@/lib/i18n-runtime";
import type { Dict } from "@/lib/i18n-constants";
import type { DictionaryKey } from "@/lib/i18n-keys";
import { TV_LABEL_KEYS, type TvLabels } from "../designs/types";

export type TvLabelKey = (typeof TV_LABEL_KEYS)[number];

/** The dictionary key each label is read from. `satisfies` makes a key the English file lacks (after `i18n:gen-keys`) a TYPE error, and
 *  the `Record<TvLabelKey, ...>` makes a label without a key one too. */
export const TV_LABEL_DICT_KEYS = {
  brand: "tv.brand",
  live: "overlay.header.live",
  upNext: "tv.upNext",
  next: "tv.next",
  nextAt: "tv.nextAt",
  upNextAt: "tv.upNextAt",
  free: "tv.free",
  versus: "tv.versus",
  standingsTitle: "tv.standingsTitle",
  standingsBody: "tv.standingsBody",
  standingsName: "tv.standingsName",
  standingsPlayed: "table.col.played",
  standingsPoints: "table.col.points",
  standingsPool: "table.poolLabel",
  unavailableTitle: "tv.unavailableTitle",
  unavailableBody: "tv.unavailableBody",
  levelWon: "tv.levelWon",
  levelMid: "tv.levelMid",
  historyGame: "overlay.header.game",
  historyInPlay: "tv.historyInPlay",
  advantage: "matchCentre.level.advantage",
  servingAria: "tv.servingAria",
  presentedBy: "tv.presentedBy",
  scoreThisMatch: "tv.scoreThisMatch",
  scoreThisMatchHint: "tv.scoreThisMatchHint",
  qrAlt: "tv.qrAlt",
  reconnecting: "tv.reconnecting",
  offline: "tv.offline",
} as const satisfies Record<TvLabelKey, DictionaryKey>;

/** What an unavailable screen says once it WAS a board: the organiser replaced or switched off its link (the view cannot tell replaced
 *  from revoked or deleted, so the words say "replaced or switched off"). Only these two labels change. */
export const TV_REPLACED_DICT_KEYS = {
  unavailableTitle: "tv.replacedTitle",
  unavailableBody: "tv.replacedBody",
} as const satisfies Partial<Record<TvLabelKey, DictionaryKey>>;

/** The wall's own words (hall TV Task 8): the stage the wall draws around its cells, which no frame label can carry (a cell is a court's
 *  and a design's; the page marker and the empty wall are the wall's and the core's). `page` is a TEMPLATE, "Page {n} of {total}". */
export const TV_WALL_DICT_KEYS = {
  page: "tv.wallPage",
  emptyTitle: "tv.wallEmptyTitle",
  emptyBody: "tv.wallEmptyBody",
} as const satisfies Record<string, DictionaryKey>;

export type TvReplacedWords = { [K in keyof typeof TV_REPLACED_DICT_KEYS]: string };
export type TvWallWords = { [K in keyof typeof TV_WALL_DICT_KEYS]: string };

/** Every label the designs draw, in the dictionary's language. Templates (`nextAt`, `upNextAt`, `historyGame`, `standingsPool`) come
 *  back with their `{name}` still in, for the design to fill. */
export function tvLabelsFrom(dict: Dict): TvLabels {
  return Object.fromEntries(TV_LABEL_KEYS.map((k) => [k, t(dict, TV_LABEL_DICT_KEYS[k])])) as TvLabels;
}

/** The two words an unavailable screen swaps in once its link was replaced. */
export function tvReplacedLabelsFrom(dict: Dict): TvReplacedWords {
  return { unavailableTitle: t(dict, TV_REPLACED_DICT_KEYS.unavailableTitle), unavailableBody: t(dict, TV_REPLACED_DICT_KEYS.unavailableBody) };
}

/** The labels a screen draws: the plain words, or, once the link was replaced, the two unavailable words swapped for the replaced ones.
 *  One function for the court, wall and slideshow screens, so none of them imports another screen's module for it. */
export function labelsFor(labels: TvLabels, replacedLabels: TvReplacedWords, replaced: boolean): TvLabels {
  return replaced ? { ...labels, ...replacedLabels } : labels;
}

/** The wall's words, in the dictionary's language. `page` comes back with its `{n}` and `{total}` still in, for the wall to fill. */
export function tvWallWordsFrom(dict: Dict): TvWallWords {
  return { page: t(dict, TV_WALL_DICT_KEYS.page), emptyTitle: t(dict, TV_WALL_DICT_KEYS.emptyTitle), emptyBody: t(dict, TV_WALL_DICT_KEYS.emptyBody) };
}

/** The stream overlay's own words for a match clock's period, interval and shoot-out (`clock-goal/labels.ts`), templates left in
 *  (`{n}`, `{ordinal}`): the court board says what the stream says, from the same entries. */
export type TvClockWords = Readonly<Record<string, string>>;
export function tvClockWordsFrom(dict: Dict): TvClockWords {
  return Object.fromEntries(PLAY_WORD_KEYS.map((k) => [k, t(dict, k)]));
}
