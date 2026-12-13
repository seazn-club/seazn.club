// What a channel airs, at every address (capture review, 2026-12-13): a division still in setup has no standings to show, so its
// table is a row of zeros, and it is left off. ONE rule for the organiser's screen, the public Present page and a TV link alike, kept
// here so the three cannot drift (`view.ts` applies it where each builds its list of divisions).
//
// Archived divisions are a separate rule and stay where they are: the public views never list one, the organiser's competition screen
// and a TV link ask for none, and a division's own signed-in address keeps showing it.
//
// What is left, even nothing, is still a channel: a competition with no division on air holds on its holding scene (the competition's
// name and, where known, when play begins), never a blank screen.

/** Whether a division with this status goes on a channel. */
export const isOnAir = (division: { status: string }): boolean => division.status !== "setup";
