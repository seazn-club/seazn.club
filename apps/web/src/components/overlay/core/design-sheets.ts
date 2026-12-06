// Per-sport overlay T6b fix round: every design's own stylesheet, loaded by the ONE module that draws a design — the overlay
// core (`overlay-core.tsx` imports this file for its side effect). A design's sheet rides the routes that mount an overlay
// stage (the overlay page, the organiser's template previews, the staff gallery) and no others: it used to be `@import`ed into
// `app/globals.css`, which put 43 KB of cricket rules (10.9 KB gzipped) into every route's global CSS, the marketing home
// included.
//
// It lives HERE and never in a design module: the designs table is read by Node loaders that cannot parse a stylesheet (every
// Playwright spec that reads a design's declarations, `overlay-gallery.spec.ts` first), so a stylesheet imported by a design
// stops those specs from loading at all. `designs/__tests__/import-boundary.test.ts` holds every sheet under `designs/` to a
// line here; a design added with its own sheet reds there until the sheet is wired.
import "../designs/cricket/cricket.css";
import "../designs/clock-goal/clock-goal.css";
import "../designs/set/set.css";
import "../designs/set/set-cards.css";
import "../designs/other/other.css";
import "../designs/shared/scene-cards.css";
