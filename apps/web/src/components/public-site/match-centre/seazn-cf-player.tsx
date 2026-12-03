"use client";
// The match page's primary player (seazn-cf-trial.ts): Cloudflare's Stream Player in an iframe, in the same frame as the hls.js one.
// The address is a credential like the manifest's: it goes in the iframe's own `src` only (an iframe cannot take it from `data-src`),
// and PostHog must not record it, so `ph-no-capture` is on the wrapper and the frame.
//   - `follow` (the live): a fresh address, handed over 5 minutes before the token lapses, replaces the iframe's, so the picture
//     reloads once an hour at the live edge instead of dying. Off (a recording): the first address is held, so a reload never
//     restarts it at 0:00.
//   - `reconnecting` (R64, a live only): the same line the hls.js player lays over its picture while the server says the live input
//     is disconnected (seazn-video-reconnecting.ts), so a viewer on this player is told too.
import { useEffect, useRef, useState } from "react";
import { CF_FAILURE, loadStreamSdk } from "./seazn-cf-sdk";
import { cfIframeSrc } from "./seazn-cf-trial";
import type { PlaybackFailure } from "./seazn-playback";
import { SEAZN_PLAYER_FRAME } from "./seazn-player";

export function SeaznCfPlayer({ src, title, follow = false, reconnecting, accent, onFatal }: {
  src: string;
  title: string;
  follow?: boolean;
  reconnecting?: string;
  /** The org's brand colour (hex), for the player's controls. */
  accent?: string;
  /** Cloudflare's player raised its SDK `error` (seazn-cf-sdk.ts): the island reports it and reads the route again. `address` is the
   *  address the player was on, for the island's once-per-address report. */
  onFatal?: (failure: PlaybackFailure, address: string) => void;
}) {
  const [first] = useState(() => cfIframeSrc(src, accent));
  const shown = follow ? cfIframeSrc(src, accent) : first;
  const frame = useRef<HTMLIFrameElement | null>(null);
  const onFatalRef = useRef(onFatal);
  const srcRef = useRef(src);
  useEffect(() => {
    onFatalRef.current = onFatal;
    srcRef.current = src;
  });
  // The SDK attaches to the element once; a followed token swap reloads the SAME element, which the SDK keeps listening to.
  useEffect(() => {
    const el = frame.current;
    if (el === null) return;
    let off: (() => void) | null = null;
    let gone = false;
    void loadStreamSdk().then((Stream) => {
      if (Stream === null || gone) return;
      const player = Stream(el);
      const onError = () => onFatalRef.current?.(CF_FAILURE, srcRef.current);
      player.addEventListener("error", onError);
      off = () => player.removeEventListener("error", onError);
    });
    return () => {
      gone = true;
      off?.();
    };
  }, []);
  if (shown === null) return null;
  return (
    <div data-testid="seazn-cf-player" className={`ph-no-capture ${SEAZN_PLAYER_FRAME}`}>
      <iframe
        ref={frame}
        src={shown}
        title={title}
        allow="accelerometer; gyroscope; autoplay; encrypted-media; picture-in-picture; fullscreen"
        allowFullScreen
        className="ph-no-capture absolute inset-0 h-full w-full border-0"
      />
      {reconnecting ? (
        <div role="status" className="pointer-events-none absolute inset-x-3 top-3 flex items-start">
          <p data-testid="seazn-player-reconnecting" className="flex max-w-full items-center gap-2 rounded-2xl bg-black/75 px-3 py-1 text-balance text-sm font-semibold text-white">
            <span aria-hidden className="h-2 w-2 shrink-0 rounded-full bg-amber-400 motion-safe:animate-pulse" />
            {reconnecting}
          </p>
        </div>
      ) : null}
    </div>
  );
}
