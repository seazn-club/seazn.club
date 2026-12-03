// Cloudflare's Stream Player SDK (https://developers.cloudflare.com/stream/viewing-videos/using-the-stream-player/using-the-player-api/):
// `Stream(iframe)` returns a player whose media events (`error`, `stalled`, ...) come from inside the iframe. Loaded on demand, once, from
// the origin proxy.ts names in script-src, and only by a page that mounts the Cloudflare player. Nothing here sends anything: the island
// reports (seazn-video-report.ts). A script that will not load is `null`, and the player simply goes unreported.
import type { PlaybackFailure } from "./seazn-playback";

export const CF_STREAM_SDK_SRC = "https://embed.cloudflarestream.com/embed/sdk.latest.js";

export interface StreamPlayer {
  addEventListener: (name: string, fn: () => void) => void;
  removeEventListener: (name: string, fn: () => void) => void;
}
export type StreamFactory = (iframe: HTMLIFrameElement) => StreamPlayer;

let loading: Promise<StreamFactory | null> | null = null;

export function loadStreamSdk(): Promise<StreamFactory | null> {
  const w = window as unknown as { Stream?: StreamFactory };
  if (typeof w.Stream === "function") return Promise.resolve(w.Stream);
  loading ??= new Promise((resolve) => {
    const script = document.createElement("script");
    script.src = CF_STREAM_SDK_SRC;
    script.async = true;
    script.onload = () => resolve(typeof w.Stream === "function" ? w.Stream : null);
    script.onerror = () => {
      loading = null; // a later mount may try again
      resolve(null);
    };
    document.head.appendChild(script);
  });
  return loading;
}

/** What the island is told when Cloudflare's player raises `error`: codes only, and the SDK carries none (its `error` has no payload). */
export const CF_FAILURE: PlaybackFailure = { reason: "cf", hlsType: null, hlsDetails: null, httpStatus: null, mediaCode: null };
