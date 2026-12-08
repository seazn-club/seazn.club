// The Event Pass as a thing with a lifetime. Map:
//   clock.ts  the purchase's row, the first match's stamp, and whether anything has been played (`competitionHasPlay`, the question the
//             purchase asks)
//   read.ts   the one read of a competition's pass row, for every screen that prints where the pass stands (`readPassRow`)
//   scope.ts  what that row says to the client: the rung, why it stopped applying, the dates as a line (`passScopeOf`)
// The figures, the "does it apply" fragments and `passStatusOfRow` (the row's three columns read as a status) are lib/event-pass-window.ts's:
// the resolver reads them outside Next.
export { competitionHasPlay, insertEventPass, startPassClock } from "./clock";
export { readPassRow, readPassRowOnce, type PassRow } from "./read";
export { passScopeOf, type PassRowScope } from "./scope";
