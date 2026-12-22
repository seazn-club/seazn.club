// The chess page's own share card (og:image / twitter:image on /{lang}/sports/chess ONLY — owner, 2026-12-15).
// Every other sport page and marketing page keeps the site-wide card via `marketingMeta`; nothing here is reached
// from them. The picture itself is the route handler at `app/og/chess.png/route.tsx`; this file holds the one URL
// both ends agree on and the metadata overlay the chess branch of `generateMetadata` applies.
import type { Metadata } from "next";
import { withShareImage } from "@/lib/seo-meta";

/** Served by `app/og/chess.png/route.tsx`. Not under `/sports/`: the proxy rewrites that prefix to `/{locale}/sports/…`. */
export const CHESS_SHARE_IMAGE_PATH = "/og/chess.png";

/** `meta` (from `marketingMeta`) with its share image swapped for the chess card. `alt` is the page's own title in the page's language. */
export function withChessShareImage(meta: Metadata, alt: string): Metadata {
  return withShareImage(meta, CHESS_SHARE_IMAGE_PATH, alt);
}
