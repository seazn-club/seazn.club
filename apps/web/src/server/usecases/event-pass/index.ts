// The Event Pass as a thing with a lifetime. Map:
//   clock.ts  the purchase's row, the first match's stamp, where a pass stands now (`passStatus`) and whether anything has been played
//             (`competitionHasPlay`, the question the purchase asks)
// The figures and the "does it apply" fragment are lib/event-pass-window.ts's: the resolver reads them outside Next.
export { competitionHasPlay, insertEventPass, passStatus, startPassClock, type PassStatus } from "./clock";
