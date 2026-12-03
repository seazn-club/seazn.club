// Seazn-hosted video (2026-12-02, owner device rounds on stg: "most of the time I see 'video can't play right now'"): when a FATAL
// hls.js error is tried again in place instead of ending the player. Pure; the controller (seazn-playback.ts) does the calls.
//
// Why: hls.js raises a fatal NETWORK_ERROR when its own retries are spent (a segment dropped by Cloudflare at a phone's focus edge, a
// playlist reload that failed once) and a fatal MEDIA_ERROR on a decode hiccup. Both used to go straight to the note and a route re-read.
// The hls.js documentation's own recovery is `startLoad()` for a network error and `recoverMediaError()` for a media error.
//   - network: `startLoad(-1)` (resume at the live edge, skipping a segment that is gone). Not for 401 / 403: that is a lapsed or refused
//     token, which only a fresh address mends, so it goes to the island at once (as before).
//   - media: `recoverMediaError()`.
//   - a MANIFEST failure (`manifestLoadError`, `manifestLoadTimeOut`, `manifestParsingError`, ...): give up at once. `startLoad` resumes
//     fragment and level loading, and a player whose first manifest never arrived has neither, so it would raise nothing again and sit
//     black with no note and no route re-read (seen in CI: a 503 on the manifest left the player silent for a minute). A fresh read of the
//     route rebuilds the player with a fresh address, which is what a refused manifest needs.
//   - anything else (an unknown or `otherError` type), or the tries spent: give up.
// The tries are MAX_RECOVERIES in a row; a fragment that loads (`reset`) proves the stream runs again and refills them.

/** Tries in a row before the player gives up. Two: one for the blip, one for a blip that follows it; more is a dead stream. */
export const MAX_RECOVERIES = 2;

export type RecoveryStep = "network" | "media" | "giveup";

export interface Recovery {
  /** What to do about a fatal error; spends a try when it answers `network` or `media`. */
  next: (data: unknown) => RecoveryStep;
  /** A fragment loaded: the tries are whole again. */
  reset: () => void;
}

export function createRecovery(): Recovery {
  let used = 0;
  return {
    next(data) {
      const d = (typeof data === "object" && data !== null ? data : {}) as { type?: unknown; details?: unknown; response?: { code?: unknown } | null };
      const manifest = typeof d.details === "string" && d.details.startsWith("manifest");
      const code = d.response?.code;
      const refused = code === 401 || code === 403;
      const step: RecoveryStep = d.type === "networkError" && !refused && !manifest ? "network" : d.type === "mediaError" ? "media" : "giveup";
      if (step === "giveup" || used >= MAX_RECOVERIES) return "giveup";
      used++;
      return step;
    },
    reset() {
      used = 0;
    },
  };
}
