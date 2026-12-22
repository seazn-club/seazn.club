// One builder for the marketing pages' <head> (title, canonical, hreflang, Open
// Graph), so the pieces cannot drift apart page by page.
//
// Three defects it closes:
//  - the root title template appends " — Seazn Sports", and several dictionary
//    titles already carry the brand, so the tab read "… — Seazn Sports — Seazn Sports";
//  - a page-level `openGraph` replaces the inherited one wholesale (no og:image,
//    no og:title), and the home page's og:title was the bare brand name;
//  - the canonical is the /{lang} form, so the sitemap must list that same form.
import type { Metadata } from "next";
import { LOCALES } from "@/lib/i18n-constants";

const BRAND = "Seazn Sports";

/** Mirrors `alt` in app/opengraph-image.tsx (a test pins the two equal); the explicit image below would otherwise drop it. */
export const OG_ALT = "Seazn Sports — any sport, live in minutes";

/** `<link rel="alternate" type="text/plain">` advertising `/llms.txt` in `<head>` (segments declaring `alternates` merge it explicitly because Next shallow-merges `alternates`). */
export const LLMS_ALTERNATE = { "text/plain": "/llms.txt" } as const;

/** A title that already names the brand is used as-is; anything else gets the root template's suffix. */
export function pageTitle(title: string): Metadata["title"] {
  return title.includes(BRAND) ? { absolute: title } : title;
}

/** The share-card title: the same words without the brand, which og:site_name already carries. */
export function ogTitle(title: string): string {
  const stripped = title
    .replace(new RegExp(`^${BRAND}\\s*[—|-]\\s*`), "")
    .replace(new RegExp(`\\s*[—|-]\\s*${BRAND}$`), "")
    .replace(new RegExp(`\\s*\\|\\s*${BRAND}$`), "")
    .trim();
  return stripped || title;
}

/** Path under /{lang}: "" for the home page, "/pricing", "/sports/cricket". */
export function localizedPath(lang: string, path: string): string {
  return `/${lang}${path}`;
}

export function marketingMeta(opts: {
  lang: string;
  path: string;
  title: string;
  description: string;
  keywords?: string;
  /** Share-card description, when it differs from the meta description. */
  ogDescription?: string;
}): Metadata {
  const { lang, path, title, description } = opts;
  const canonical = localizedPath(lang, path);
  return {
    title: pageTitle(title),
    description,
    ...(opts.keywords ? { keywords: opts.keywords } : {}),
    alternates: {
      canonical,
      languages: {
        ...Object.fromEntries(LOCALES.map((l) => [l, localizedPath(l, path)])),
        "x-default": localizedPath("en", path),
      },
      types: LLMS_ALTERNATE,
    },
    openGraph: {
      type: "website",
      siteName: BRAND,
      title: ogTitle(title),
      description: opts.ogDescription ?? description,
      url: canonical,
      // Explicit: a page-level openGraph replaces the inherited one, which
      // would drop the root file-convention opengraph-image.
      images: [{ url: "/opengraph-image", width: 1200, height: 630, type: "image/png", alt: OG_ALT }],
    },
  };
}

/** The size of a share image: the site-wide card's (`OG_SIZE` in server/og/card.tsx). */
const SHARE_IMAGE_SIZE = { width: 1200, height: 630 } as const;

/**
 * `meta` (from `marketingMeta`) with the site-wide share image swapped for the page's own, a PNG served at `url`. Twitter is set explicitly:
 * a page-level `twitter` object replaces the layout's, so it carries the card type and the title and description the preview already showed.
 */
export function withShareImage(meta: Metadata, url: string, alt: string): Metadata {
  const images = [{ url, ...SHARE_IMAGE_SIZE, type: "image/png", alt }];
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
