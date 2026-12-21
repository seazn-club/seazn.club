/** Where a division is played. Client-safe: `playModeOf` (server/external-play/play-mode.ts) is the one reader that answers it,
 *  and a division with no mode (any sport but chess, or a document that does not say) is `null` there, never a third value. */
export type PlayMode = "online" | "over_the_board";
