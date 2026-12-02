// Final places (Option A, owner 2026-12-02): the card above a bracket that names each place as soon as it is final - on the public bracket
// and on the organiser's console, for a double elimination and a single knockout. Hookless and prop-serialisable: the server builds a
// `FinalPlacesView` (lib/final-places-view.ts: the words, the chips, the staff lines) from the ONE reader and this only lays it out, so it
// mounts from a server page and from a client island alike and never computes a place.
//
// Layout (mock 2026-12-02, layout only; the house tokens here): on a phone each place is one row - the chip on the left, the names
// stacked on the right. From a 601px-wide CARD (a container query, never the viewport: the console's rail and the public page's gutters
// change the room a card has) the places lay out four to a row, a shared place spanning as many columns as it has names.
// One chip over the names, worded "5th, shared": an entrant never repeats the place word.
//
// Names truncate (a 43-character name must not widen a phone page), so `min-w-0` runs the WHOLE chain: card, grid, cell, list, item.
// The staff line (`sub`) is only ever present in a view built from the console's copy; this component prints what it is given. It is a short sentence,
// not a name, so it WRAPS (`break-words`) and is never ellipsised: "Out in semi-fina..." at 320px read as a different sentence.
import type { FinalPlacesGroupView, FinalPlacesView } from "@/lib/final-places-view";

/** A place's cell spans as many of the four wide columns as it has names, at most four. Whole class names: Tailwind scans for them. */
const SPAN: Record<number, string> = {
  1: "@min-[601px]:col-span-1",
  2: "@min-[601px]:col-span-2",
  3: "@min-[601px]:col-span-3",
  4: "@min-[601px]:col-span-4",
};
const NAME_COLUMNS: Record<number, string> = {
  1: "@min-[601px]:grid-cols-1",
  2: "@min-[601px]:grid-cols-2",
  3: "@min-[601px]:grid-cols-3",
  4: "@min-[601px]:grid-cols-4",
};
const clampCols = (n: number): number => Math.min(4, Math.max(1, n));

function chipClass(g: FinalPlacesGroupView): string {
  const base = "inline-block max-w-full justify-self-start truncate rounded-full px-2.5 py-0.5 text-xs font-semibold";
  if (g.shared) return `${base} bg-orange-100 text-orange-900`;
  if (g.rank === 1) return `${base} bg-amber-100 text-amber-900`;
  return `${base} bg-accent-soft text-accent-strong`;
}

export function FinalPlacesCard({ view }: { view: FinalPlacesView }) {
  return (
    <section
      aria-label={view.title}
      data-testid="final-places"
      data-kind={view.kind}
      data-complete={view.complete ? "true" : "false"}
      className="@container min-w-0 max-w-full overflow-hidden rounded-xl border border-zinc-200/80 bg-surface shadow-sm"
    >
      <header className="flex min-w-0 flex-wrap items-baseline gap-x-2.5 gap-y-0.5 border-b border-zinc-100 px-4 py-3">
        <h4 className="font-display text-base font-semibold text-ink">{view.title}</h4>
        <span data-testid="final-places-count" className="text-xs text-ink-muted">
          {view.count}
        </span>
      </header>
      <ol className="m-0 grid min-w-0 list-none grid-cols-1 gap-px bg-zinc-100 p-0 @min-[601px]:grid-cols-4">
        {view.vacant !== null ? (
          <li
            data-testid="final-places-vacant"
            className="grid min-w-0 grid-cols-[7rem_minmax(0,1fr)] items-start gap-x-3 bg-zinc-50 px-4 py-3 @min-[601px]:col-span-1 @min-[601px]:grid-cols-1 @min-[601px]:gap-2 @min-[601px]:py-3.5"
          >
            <span className="inline-block max-w-full justify-self-start truncate rounded-full border border-dashed border-zinc-300 px-2.5 py-0.5 text-xs font-semibold text-ink-muted">
              {view.vacant.label}
            </span>
            <span className="min-w-0 truncate text-sm italic text-ink-muted" title={view.vacant.reason}>
              {view.vacant.reason}
            </span>
          </li>
        ) : null}
        {view.groups.map((g) => {
          const top = g.rank === 1 && !g.shared;
          return (
            <li
              key={g.rank}
              data-testid="final-places-group"
              data-rank={g.rank}
              data-shared={g.shared ? "true" : "false"}
              className={`grid min-w-0 grid-cols-[7rem_minmax(0,1fr)] items-start gap-x-3 bg-surface px-4 py-3 @min-[601px]:grid-cols-1 @min-[601px]:gap-2 @min-[601px]:py-3.5 ${SPAN[clampCols(g.holders.length)]}`}
            >
              <span data-testid="final-places-chip" className={chipClass(g)}>
                {g.chip}
              </span>
              <ul className={`m-0 grid min-w-0 list-none grid-cols-1 gap-1.5 p-0 @min-[601px]:gap-x-4 ${NAME_COLUMNS[clampCols(g.holders.length)]}`}>
                {g.holders.map((h) => (
                  <li key={h.entrantId} data-testid="final-places-holder" className="min-w-0">
                    <span
                      data-testid="final-places-name"
                      title={h.name}
                      className={`block min-w-0 truncate text-ink ${top ? "text-[15px] font-semibold" : "text-sm"}`}
                    >
                      {h.name}
                    </span>
                    {h.sub !== null ? (
                      <span data-testid="final-places-sub" className="block min-w-0 break-words text-xs text-ink-muted">
                        {h.sub}
                      </span>
                    ) : null}
                  </li>
                ))}
              </ul>
            </li>
          );
        })}
      </ol>
      {view.note !== null ? (
        <p data-testid="final-places-note" className="border-t border-zinc-100 bg-zinc-50 px-4 py-2.5 text-xs text-ink-muted">
          {view.note}
        </p>
      ) : null}
    </section>
  );
}
