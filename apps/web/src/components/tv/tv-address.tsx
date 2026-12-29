"use client";
// The address of a court screen, in the quick match's "Show on a TV" and in the organiser's Screens panel. It stands there once: what a person reads and
// types on a TV, what a screen reader is told, and what Copy selects when the clipboard refuses.

const selectAll = (box: HTMLElement) => window.getSelection()?.selectAllChildren(box);

/** Copy's way out with no clipboard: the whole address selected, one Ctrl+C away. */
export function selectTvAddress(box: HTMLElement | null): void {
  if (box === null) return;
  box.focus();
  selectAll(box);
}

interface TvAddressProps {
  id: string;
  "data-testid": string;
  /** The id of its label. */
  labelledBy: string;
  /** The whole address, or its path alone until the page is in a browser. */
  address: string;
  code: string;
  className: string;
  codeClassName: string;
}

/** Looks like a field, and wraps: a real one cuts the code off at 320. */
export function TvAddress({ id, "data-testid": testId, labelledBy, address, code, className, codeClassName }: TvAddressProps) {
  // As it is typed, without https://, the code apart and never broken over two lines. An address that does not end in its code stands whole.
  const lead = address.endsWith(code) ? address.slice(0, -code.length).replace(/^\w+:\/\//, "") : null;
  return (
    <div
      id={id}
      data-testid={testId}
      role="textbox"
      aria-readonly="true"
      aria-labelledby={labelledBy}
      tabIndex={0}
      onFocus={(event) => selectAll(event.currentTarget)}
      // Not left to the browser: a press on words that are selected already ends the selection.
      onMouseDown={(event) => {
        event.preventDefault();
        selectTvAddress(event.currentTarget);
      }}
      className={`ph-no-capture min-h-11 w-full min-w-0 cursor-text select-all py-2.5 font-mono text-sm [overflow-wrap:anywhere] ${className}`}
    >
      {lead ?? address}
      {lead === null ? null : <strong className={`whitespace-nowrap font-bold ${codeClassName}`}>{code}</strong>}
    </div>
  );
}
