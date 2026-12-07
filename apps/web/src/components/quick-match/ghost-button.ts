// The quick match home's ghost button, one definition for the two islands that put one in the same row (`share.tsx`'s Copy, Share and Show QR,
// `tv-sheet.tsx`'s Show on a TV). Moved verbatim out of share.tsx (hall TV court screens, plan Task 10); behaviour unchanged.

export const FOCUS = "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cream";
/** The mockup's ghost button: a violet rule on night, cream words, a 44px target. */
export const GHOST = `app-display inline-flex min-h-11 min-w-0 items-center justify-center gap-2 rounded-lg border border-[#4a3885] px-4 py-2 text-center text-sm font-semibold leading-tight text-cream [overflow-wrap:anywhere] transition-colors hover:border-[#b7aede] motion-reduce:transition-none ${FOCUS}`;
