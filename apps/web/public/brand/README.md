# Seazn Sports brand assets

The mark: **Anton** wordmark "SEAZN SPORTS" in night ink, lime pitch line, red ball
resting at the line's right end, tagline "ANY SPORT · LIVE IN MINUTES" beneath.
Colours: night `#150b36`, cream `#f5f0e8`, lime `#a3e635`, ball `#ef4444`.

## Print (shirts, banners, merch)

| File | Use |
| --- | --- |
| `seazn-logo-print.svg` / `-4k.png` | Light backgrounds (white/cream shirts) |
| `seazn-logo-print-cream.svg` / `-4k.png` | Dark backgrounds (night/black shirts) |
| `seazn-logo-print-mono.svg` / `-4k.png` | Single-ink: embroidery, stamps, engraving |

The 4K PNGs are transparent, 4096px wide (the SVG fitted into a 4096 × 1700 canvas,
centred) — ~35 cm at 300 dpi, enough for a full chest print. The SVGs are the editable
masters. **The text is already outlined** (Anton, Google Fonts, SIL OFL 1.1, converted
to paths): no font is needed to open, edit or print them, and a print shop that asks for
outlined text can be handed the SVG as it is. The tagline is outlined too.

The app tile, favicon, Android icons and apple-touch icon (`../logo-square.png`,
`../icons/*`, `../favicon.ico`, `../apple-touch-icon.png`) carry no text and are
unchanged: the ball resting on the lime line.

## Screen (already wired into the app)

| File | Use |
| --- | --- |
| `../logo-wide.png` | Light backgrounds (817 × 280, no tagline) |
| `../logo-wide-night.png` | Console nav + night surfaces (817 × 280) |
| `../logo-wide-nav.webp` / `../logo-wide-night-nav.webp` | Marketing nav (light / floodlit hero): the two above at 315 × 108, lossless WebP |
| `../logo-square.png` | App tile source (`../icons/*` are derived sizes) |

## Stream overlay

| File | Use |
| --- | --- |
| `seazn-logo-night-tight.png` | The overlay's top-right watermark (R14, `core/watermark.tsx`; it replaced the "Powered by" corner badge): `logo-wide-night.png` cropped to its ink (694 × 156), so the wordmark fills a 30 px line |
