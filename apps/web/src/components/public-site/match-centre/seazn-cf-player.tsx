"use client";
// The `?player=cf` trial's player (seazn-cf-trial.ts): Cloudflare's Stream Player in an iframe, in the same frame as the hls.js one.
// The address is a credential like the manifest's: it goes in the iframe's own `src` only (an iframe cannot take it from `data-src`),
// and PostHog must not record it, so `ph-no-capture` is on the wrapper and the frame. The first address is held (see seazn-cf-trial.ts).
import { useState } from "react";
import { cfIframeSrc } from "./seazn-cf-trial";
import { SEAZN_PLAYER_FRAME } from "./seazn-player";

export function SeaznCfPlayer({ src, title }: { src: string; title: string }) {
  const [held] = useState(() => cfIframeSrc(src));
  if (held === null) return null;
  return (
    <div data-testid="seazn-cf-player" className={`ph-no-capture ${SEAZN_PLAYER_FRAME}`}>
      <iframe
        src={held}
        title={title}
        allow="accelerometer; gyroscope; autoplay; encrypted-media; picture-in-picture; fullscreen"
        allowFullScreen
        className="ph-no-capture absolute inset-0 h-full w-full border-0"
      />
    </div>
  );
}
