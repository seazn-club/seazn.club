// Every TV design's own stylesheet, loaded by the ONE module that draws a design: the stage core (`tv-stage.tsx` imports this file
// for its side effect), so a design's sheet rides the routes that mount a TV stage and no others (the overlay's way,
// `components/overlay/core/design-sheets.ts`). It lives HERE and never in a design module: the design table is read by Node loaders
// that cannot parse a stylesheet. `designs/__tests__/import-boundary.test.ts` holds every sheet under `designs/` to a line here; a
// design added with its own sheet reds there until it is wired.
import "../designs/generic/generic.css";
import "../designs/badminton/badminton.css";
