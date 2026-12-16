// The chess page's own share card (og:image / twitter:image on /{lang}/sports/chess ONLY — owner, 2026-12-15).
// Every other sport page and marketing page keeps the site-wide card via `marketingMeta`; nothing here is reached
// from them. The picture itself is the route handler at `app/og/chess.png/route.tsx`; this file holds the one URL
// both ends agree on and the metadata overlay the chess branch of `generateMetadata` applies.
import type { Metadata } from "next";

/** Served by `app/og/chess.png/route.tsx`. Not under `/sports/`: the proxy rewrites that prefix to `/{locale}/sports/…`. */
export const CHESS_SHARE_IMAGE_PATH = "/og/chess.png";

/** The picture's size: the same 1200x630 as the site-wide card (`OG_SIZE` in `server/og/card.tsx`). */
export const CHESS_SHARE_IMAGE_SIZE = { width: 1200, height: 630 } as const;

/**
 * `meta` (from `marketingMeta`) with its share image swapped for the chess card. `alt` is the page's own title in
 * the page's language. Twitter is set explicitly: a page-level `twitter` object replaces the layout's, so it
 * carries the card type and the same title and description the share preview already showed.
 */
export function withChessShareImage(meta: Metadata, alt: string): Metadata {
  const images = [{ url: CHESS_SHARE_IMAGE_PATH, ...CHESS_SHARE_IMAGE_SIZE, type: "image/png", alt }];
  const og = meta.openGraph;
  return {
    ...meta,
    openGraph: { ...og, images },
    twitter: {
      card: "summary_large_image",
      title: og?.title ?? undefined,
      description: og?.description ?? undefined,
      images,
    },
  };
}
