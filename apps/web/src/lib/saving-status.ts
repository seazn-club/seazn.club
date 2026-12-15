// G4 T3 (#266): "saving is slow". A write that is riding out a server blip (`apiV1(..., { retryTransient: true })`) tells the
// page, and the page shows one polite toast until the write settles (components/nav-progress.tsx, G4 T4). A window event
// keeps the writer and the toast apart: neither imports the other, and a page with no toast mounted loses nothing.
//
// The event's `detail` is `{ on: boolean }`: true while ANY write is still retrying. Two writes can retry at once; the
// first to settle must not clear the toast the second still needs, so the count lives here and `on` is the aggregate.

/** The `window` event name; its `detail` is `{ on: boolean }`. */
export const SAVING_SLOW_EVENT = "seazn:saving-slow";

let slowWrites = 0;

/** A write starts (`true`) or stops (`false`) riding out a blip. Pairs of calls; an unmatched `false` is ignored. A no-op on
 *  the server, where there is no page to tell. */
export function emitSavingSlow(on: boolean): void {
  slowWrites = on ? slowWrites + 1 : Math.max(0, slowWrites - 1);
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent(SAVING_SLOW_EVENT, { detail: { on: slowWrites > 0 } }));
}
