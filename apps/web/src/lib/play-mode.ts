/** Where a division is played. Client-safe: `playModeOf` (server/external-play/play-mode.ts) is the one reader that answers it,
 *  and it answers `null`, never a third value, for any sport but chess and for a config that was not read. */
export type PlayMode = "online" | "over_the_board";
