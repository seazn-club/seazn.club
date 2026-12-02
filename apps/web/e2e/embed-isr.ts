// The embed widget's freshness, as the product declares it. `src/app/embed/divisions/[id]/[widget]/page.tsx` is ISR-cached (`export const revalidate = 30`) and, unlike the
// /live pages, its data is NOT behind an `unstable_cache` tag - so a write (a result, a void) is NOT busted into it: the next hit inside the window serves the render from
// BEFORE the write (`x-nextjs-cache: HIT`), and the first hit after it serves that render once more (`STALE`) while the new one is made in the background.
//
// An e2e that reads one division's embed twice, with a write between the reads, therefore has to wait this window out: it polls the embed until it shows the write, for no
// longer than `EMBED_SETTLE_MS`. The unit test beside the page (`page-schedule-copy.test.ts`, "ISR window") pins `EMBED_REVALIDATE_S` to the page's own `revalidate`, so a page
// that moves its window moves this wait with it. Pure constants, no imports: the Playwright runtime and vitest both load this file.
export const EMBED_REVALIDATE_S = 30;
/** Slack past the window: one stale serve that triggers the background render, the render itself, and the poll's own interval. */
export const EMBED_SETTLE_SLACK_S = 20;
export const EMBED_SETTLE_MS = (EMBED_REVALIDATE_S + EMBED_SETTLE_SLACK_S) * 1_000;
