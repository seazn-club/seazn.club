// A refresh of the organiser's match page that waits for the phone pad to be closed.
//
// Next keeps a drawn copy of the page for each address. A refresh made under `?pad=open` leaves the copy of the plain address empty, and a
// Back or Forward to it then changes the address and nothing on the screen, until a reload. So the page is refreshed at its own address.
// Kept here and not in the page, because the page can be mounted again (other players) or left by a link before its turn has come.
const owed = new Set<string>();

export const oweRefresh = (fixtureId: string): void => void owed.add(fixtureId);
export const refreshIsOwed = (fixtureId: string): boolean => owed.has(fixtureId);
export const refreshIsDone = (fixtureId: string): void => void owed.delete(fixtureId);
