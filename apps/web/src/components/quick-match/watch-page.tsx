// The page behind a quick match's watch link, `/watch/<code>` (quick match streaming, the watch link; spec
// docs/superpowers/specs/2026-12-27-quick-match-streaming-design.md §12): the logo and the video, and no way from here to the match itself.
// The shell and the one screen for a link that opens nothing; what the video does is `watch-view.tsx`'s.
import type { ReactNode } from "react";
import Link from "@/components/ui/console-link";
import { FOCUS } from "./ghost-button";
import { streamFrame } from "./stream-frame";

/** The video runs edge to edge on a phone and stops at 56rem on a computer, where a laptop shows all of it with the names under it. Only the
 *  video: what the player draws beside it (how far it runs behind, the parts of a replay) keeps the page's margin. */
export function QuickMatchWatchPage({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-screen flex-col bg-night text-cream">
      <header className="border-b border-[#2a1c5c] bg-night-2">
        <div className="mx-auto flex w-full max-w-4xl min-w-0 items-center px-4 py-2">
          <Link href="/" prefetch={false} className={`inline-flex min-h-11 flex-none items-center rounded-md ${FOCUS}`}>
            {/* eslint-disable-next-line @next/next/no-img-element -- the static wordmark, as the quick match page paints it */}
            <img src="/logo-wide-night.png" alt="Seazn Sports" width={93} height={32} className="h-8 w-auto flex-none" />
          </Link>
        </div>
      </header>
      <main data-testid="qm-watch" className="mx-auto w-full max-w-4xl min-w-0 pb-10 sm:px-4 sm:pt-6 max-sm:[&_.rounded-xl]:rounded-none max-sm:[&_section>.flex]:px-4 max-sm:[&_section>.flex]:pt-3 max-sm:[&_section>p]:px-4">
        {children}
      </main>
    </div>
  );
}

/** A code no quick match has, one that is no code, and one whose match is over: the same words, so the page never says which. */
export const watchGone = (title: string, body: string): ReactNode => (
  <div data-testid="qm-watch-gone">{streamFrame(null, title, body, { heading: true })}</div>
);
