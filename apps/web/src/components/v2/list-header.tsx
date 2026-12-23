"use client";

// The heading of the Directory's lists: what is listed, how many of it, and what can be done with the list as a whole.
import Link from "@/components/ui/console-link";

export type ListHeaderAction = { label: string; testId?: string } & ({ onSelect: () => void; disabled?: boolean } | { href: string });

export function ListHeader({
  title,
  count,
  actions,
}: {
  title: string;
  /** In words, "46 officials". Read out when it changes, so a search says what it found. */
  count: string;
  /** The last one is the main action: solid, and beside the title at every width. On a phone the others have a line of their own below. */
  actions: ListHeaderAction[];
}) {
  const others = actions.slice(0, -1);
  return (
    <div data-testid="list-header" className="flex flex-wrap items-center gap-2">
      <div className="min-w-0 flex-1">
        <h2 className="text-lg font-semibold leading-tight text-slate-900">{title}</h2>
        <p role="status" data-testid="list-count" className="text-sm tabular-nums text-slate-600">{count}</p>
      </div>
      {others.length > 0 && <div className="flex flex-wrap gap-2 max-sm:order-last max-sm:basis-full">{others.map((action) => drawn(action, "btn-ghost"))}</div>}
      {actions.slice(-1).map((action) => drawn(action, "btn-primary"))}
    </div>
  );
}

function drawn(action: ListHeaderAction, look: "btn-ghost" | "btn-primary") {
  const shared = { "data-testid": action.testId, className: `btn ${look} min-h-11` };
  return "href" in action ? (
    <Link key={action.label} href={action.href} {...shared}>{action.label}</Link>
  ) : (
    <button key={action.label} type="button" disabled={action.disabled} onClick={action.onSelect} {...shared}>{action.label}</button>
  );
}
