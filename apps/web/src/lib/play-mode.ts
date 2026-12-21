import type { MessageKey } from "@/lib/messages";

/** Where a division is played. Client-safe: `playModeOf` (server/external-play/play-mode.ts) is the one reader that answers it,
 *  and it answers `null`, never a third value, for any sport but chess and for a config that was not read. */
export const PLAY_MODES = ["online", "over_the_board"] as const;
export type PlayMode = (typeof PLAY_MODES)[number];

/** The words of each mode, for `PlayModeTag`'s `label`. The same key is in the `ui` and the `public` dictionary. */
export const PLAY_MODE_LABEL_KEY = {
  online: "playMode.online",
  over_the_board: "playMode.overTheBoard",
} as const satisfies Record<PlayMode, MessageKey>;
