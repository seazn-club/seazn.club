/** The "Beta" tag on Streaming (owner, 2026-12-29): on the corner of the menu bar's item, and beside the Streaming page's title. */
export function StreamingBeta({ label, className = "" }: { label: string; className?: string }) {
  return (
    <span data-testid="streaming-beta" className={`rounded-full bg-lime-400 font-bold leading-none text-night ${className}`}>
      {label}
    </span>
  );
}
