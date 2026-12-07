// The kiosk chrome's own words (the full-screen button and the screen-awake fallback): the entries they are read from and
// their one type. Here, not in the TV tree, because the slideshow reads them too and no stream or kiosk surface may import
// `components/tv` (tv/__tests__/scoring-qr-isolation.test.ts). PURE (no `server-only`): the caller builds them on the server
// from the `public` namespace and hands the client plain strings.
import { t } from "@/lib/i18n-runtime";
import type { Dict } from "@/lib/i18n-constants";
import type { DictionaryKey } from "@/lib/i18n-keys";

export const KIOSK_DICT_KEYS = {
  fullscreenEnter: "tv.fullscreen.enter",
  fullscreenExit: "tv.fullscreen.exit",
  wakeLockUnsupported: "tv.wakeLock.unsupported",
} as const satisfies Record<string, DictionaryKey>;

export type KioskWords = { [K in keyof typeof KIOSK_DICT_KEYS]: string };

/** The chrome's strings, in the dictionary's language. */
export function kioskWordsFrom(dict: Dict): KioskWords {
  return {
    fullscreenEnter: t(dict, KIOSK_DICT_KEYS.fullscreenEnter),
    fullscreenExit: t(dict, KIOSK_DICT_KEYS.fullscreenExit),
    wakeLockUnsupported: t(dict, KIOSK_DICT_KEYS.wakeLockUnsupported),
  };
}
