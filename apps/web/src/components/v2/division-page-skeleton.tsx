"use client";

// P1 group 2 (#36): the division page is several reads long, and a fresh division's first visit (straight after Create)
// showed nothing until they were all done. Title, tabs, then two cards: the shape of what is coming. It is the fallback of
// the page's own Suspense boundary (`d/[divSlug]/page.tsx`).
import { useMsg } from "@/components/i18n/dict-provider";

export function DivisionPageSkeleton() {
  const msg = useMsg();
  return (
    <main className="mx-auto max-w-6xl px-4 py-8">
      <div role="status" data-testid="division-page-skeleton">
        <span className="sr-only">{msg("div.detail.loading")}</span>
        <div aria-hidden="true" className="animate-pulse space-y-6 motion-reduce:animate-none">
          <div className="h-8 w-56 max-w-full rounded-md bg-slate-200" />
          <div className="grid grid-cols-4 gap-3 border-b border-slate-200 pb-3 sm:max-w-md">
            {[0, 1, 2, 3].map((i) => (
              <div key={i} className="h-4 rounded bg-slate-200" />
            ))}
          </div>
          <div className="space-y-4">
            <div className="card h-32" />
            <div className="card h-48" />
          </div>
        </div>
      </div>
    </main>
  );
}
