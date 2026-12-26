// Match Day's Start match opens the match's page and asks it to press its own Start, once. This is how the address asks.
//
// A fragment, not a search parameter. Next keeps the search a page was opened with even after the page has taken it off the address, and
// it throws away a refresh that answers for another search, to ask again. A Back in that moment (out of the phone pad, whose closing
// refreshes the page) left an empty copy: Forward then changed the address and Match Day stayed on the screen.
export const START_ON_OPEN = "#start-match";

/** Does the address ask for it now? Never on the server, which is not sent the fragment. */
export const startIsAsked = (): boolean => typeof window !== "undefined" && window.location.hash === START_ON_OPEN;
