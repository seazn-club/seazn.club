// The top of a club's and of a team's page: the crest, what it is, its name. `children` is the line under the name.
import type { ReactNode } from "react";

export function HubHeader({ eyebrow, name, short, crest, children }: { eyebrow: string; name: string; short?: string | null; crest: string | null; children?: ReactNode }) {
  return (
    <div className="mb-3 flex items-center gap-4">
      {crest ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={crest} alt="" aria-hidden className="h-14 w-14 shrink-0 rounded-xl bg-slate-50 object-contain p-1 ring-1 ring-slate-200" />
      ) : (
        <span
          aria-hidden
          className="inline-flex h-14 w-14 shrink-0 items-center justify-center rounded-xl bg-slate-50 text-xl font-semibold text-slate-500 ring-1 ring-slate-200"
        >
          {name.slice(0, 1).toUpperCase()}
        </span>
      )}
      <div className="min-w-0">
        <p className="app-eyebrow mb-1">{eyebrow}</p>
        <h1 className="page-title [overflow-wrap:anywhere]">{name}</h1>
        {(short || children) && (
          <div className="flex flex-wrap items-center gap-x-3 text-sm text-slate-600">
            {short && <span>{short}</span>}
            {children}
          </div>
        )}
      </div>
    </div>
  );
}
