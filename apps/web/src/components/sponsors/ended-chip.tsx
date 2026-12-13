// The "Ended" chip of a sponsor whose "Show until" day has passed (#141/#238): one drawing for its row in the list and for its own
// page. It takes the shape of the row's "Archived" chip beside it. A function, not a component, so the chip is an element of its
// caller's own tree.
export function endedChip(testId: string, words: string) {
  return (
    <span
      data-testid={testId}
      title={words}
      className="min-w-0 max-w-full truncate rounded-full bg-slate-200 px-2 py-0.5 text-[10px] font-semibold uppercase text-slate-700"
    >
      {words}
    </span>
  );
}
