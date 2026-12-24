// The extra games of an online chess knockout (spec docs/superpowers/specs/2026-12-22-online-knockout-tiebreak-games-design.md): what an
// organiser can set for a stage, the clock of each game, and the time limits around one. Pure on purpose - no DB, no React, nothing
// server-only - so the server, the rules form and the match room read ONE answer.

/** `stages.config.extraGames`: two games (5+3, then 3+2), one game (3+2), or none (the organiser decides). In the order they are offered. */
export const EXTRA_GAMES_SETTINGS = ["two", "one", "none"] as const;
export type ExtraGamesSetting = (typeof EXTRA_GAMES_SETTINGS)[number];

/** A game's clock in seconds, the shape a Lichess challenge takes. */
export type ExtraClock = { limit: number; increment: number };

/** "5+3": minutes and the seconds added on each move, as chess players write a clock. */
export const clockLabel = (c: ExtraClock): string => `${c.limit / 60}+${c.increment}`;

/** The public result line of an online knockout match the organiser gave to a player: they win the match. Over the board they "advanced". */
export const ONLINE_SETTLED_KEY = "matchCentre.result.settled_organiser.online";
/** And of one won in an extra game, in the words the page's own panel has for it (`TIEBREAK_WON_KEY.game`). Over the board the line names
 *  the kind of game: "won on blitz tie-break". */
export const ONLINE_TIEBREAK_WON_KEY = "matchCentre.result.tiebreak.online";
/** The line of an online knockout match by the way it was won (`MatchOutcome.method`), or null: a game won outright reads as it does anywhere. */
export const onlineKnockoutKey = (method: string | undefined): typeof ONLINE_SETTLED_KEY | typeof ONLINE_TIEBREAK_WON_KEY | null =>
  method === "settled_organiser" ? ONLINE_SETTLED_KEY : method?.startsWith("tiebreak_") ? ONLINE_TIEBREAK_WON_KEY : null;

/** What gave a drawn online knockout to its winner: an extra game, the other player not being ready for one in time, or the organiser. */
export type TiebreakDecider = "game" | "ready" | "organiser";

/** That, in words (ui.json), wherever the drawn score is shown beside them: the public page and Match Day. `{name}` won, `{other}` did not. */
export const TIEBREAK_WON_KEY = {
  game: "externalPlay.watch.extra.won",
  ready: "externalPlay.watch.extra.wentThrough",
  organiser: "externalPlay.watch.result.won",
} as const satisfies Record<TiebreakDecider, string>;

/** How long the players have to press "I'm ready", from the draw. */
export const EXTRA_GAME_READY_MS = 5 * 60_000;
/** How long after that limit the server still tries to make a game both players are ready for, before the organiser is asked. */
export const EXTRA_GAME_CREATE_GIVE_UP_MS = 5 * 60_000;

const CLOCKS: Record<ExtraGamesSetting, readonly ExtraClock[]> = {
  two: [{ limit: 300, increment: 3 }, { limit: 180, increment: 2 }],
  one: [{ limit: 180, increment: 2 }],
  none: [],
};

/** The number of a match's game as a realtime message carries it (`gameNo`: 1 the main game, above it an extra one), or nothing at all from a
 *  server that does not send it. Anything else is not a message of ours. */
export const isGameNo = (x: unknown): x is number | undefined => x === undefined || (typeof x === "number" && Number.isInteger(x) && x >= 1);

/** The setting a stage's config carries, or null: a stage from before the setting (and one it does not apply to) has no such key, and
 *  plays no extra game. */
export function extraGamesOf(stageConfig: unknown): ExtraGamesSetting | null {
  const value = (stageConfig as { extraGames?: unknown } | null | undefined)?.extraGames;
  return EXTRA_GAMES_SETTINGS.find((s) => s === value) ?? null;
}

/** The clocks of the extra games, in playing order. */
export function extraGameClocks(s: ExtraGamesSetting | null): readonly ExtraClock[] {
  return s === null ? [] : CLOCKS[s];
}

/** The clock of game `gameNo` of the match. The main game is 1, so 2 is the first extra game; null when that number is no extra game of
 *  this setting: the main game itself, or one past the last. */
export function extraGameClock(s: ExtraGamesSetting | null, gameNo: number): ExtraClock | null {
  return extraGameClocks(s)[gameNo - 2] ?? null;
}
