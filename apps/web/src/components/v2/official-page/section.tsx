// A heading on an official's page and what is under it. `aside` stands beside the heading: what the section comes down to, or its button.
import type { ReactNode } from "react";

export function Section({ id, title, aside, children }: { id: string; title: string; aside?: ReactNode; children: ReactNode }) {
  return (
    <section aria-labelledby={`official-${id}`} data-testid={`official-${id}-section`} className="min-w-0">
      <div className="mb-2 flex flex-wrap items-center gap-x-3 gap-y-1">
        <h2 id={`official-${id}`} className="text-base font-semibold text-slate-800">
          {title}
        </h2>
        {aside}
      </div>
      {children}
    </section>
  );
}
