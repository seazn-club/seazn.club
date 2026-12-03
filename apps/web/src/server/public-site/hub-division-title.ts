// Hub Champions panel (owner 2026-12-02, Option A) - `divisions[].title`, the wire shape of what a division's deciding stage crowned.
//
// PURE and server-safe (no `sql`, no `server-only`): it derives NOTHING. Who won is `divisionTitleRead`'s (`./champion.ts`, the ONE
// derivation behind the Table tab's crown, the division page's banner and the OG card); this turns that read into the shape the Overview
// renders - names resolved, and for a bracket's champion the facts of "Beat X in the Grand final", read off the deciding final.
import { finalUnplayed } from "@/lib/matches-hub";
import type { DivisionTitleRead } from "./champion";
import type { HubDivisionTitleT } from "./competition-hub-schema";

/** The card's forfeit tag as `finalUnplayed` reads it: only an explicit `played: false` is a walkover. Named so a caller (and a test) never has to
 *  index into `DecidingFinal` for it (a quoted key inside square brackets is what the X-RS-1 retired-method scan greps for). */
export type DecidingForfeit = { played?: boolean } | null;

/** The facts of a deciding final the line needs, read by the caller off the fixture row and its hub card. */
export interface DecidingFinal {
  home: string | null;
  away: string | null;
  /** The round's name as its card carries it (`namer.roundLabel`), null when the round has none. */
  roundLabel: string | null;
  /** The card's forfeit tag (`HubMatch.forfeit`): only `played: false` claims the walkover line (`finalUnplayed`). */
  forfeit?: DecidingForfeit;
}

/** A name that can be printed: known and not blank. */
const named = (name: string | undefined): name is string => name !== undefined && name.trim() !== "";

/**
 * The wire title for one division, or null when there is nothing to print: no title decided, or a crowned entrant nobody can name (a blank
 * winner row is worse than no row, and every entrant of a public division - the departed included - carries a masked name, so this is a
 * guard that does not fire on a real read).
 *
 * A bracket's champion carries `beat` only when the whole line is readable - the final exists, the champion sat on one of its seats, the
 * other seat is a named entrant, and the round has a name. Anything less is the champion alone: the line is dropped, never guessed.
 */
export function hubDivisionTitle(a: {
  read: DivisionTitleRead | null;
  nameOf: (entrantId: string) => string | undefined;
  finalOf: (fixtureId: string) => DecidingFinal | undefined;
}): HubDivisionTitleT | null {
  const { read } = a;
  if (read === null) return null;
  switch (read.kind) {
    case "vacant":
      return { kind: "vacant" };
    case "joint": {
      const first = a.nameOf(read.winners[0]);
      const second = a.nameOf(read.winners[1]);
      return named(first) && named(second) ? { kind: "joint", names: [first, second] } : null;
    }
    case "champion": {
      const name = a.nameOf(read.champion);
      if (!named(name)) return null;
      const final = read.fixtureId === undefined ? undefined : a.finalOf(read.fixtureId);
      if (final === undefined) return { kind: "champion", name };
      const loserId = final.home === read.champion ? final.away : final.away === read.champion ? final.home : null;
      const loser = loserId === null ? undefined : a.nameOf(loserId);
      if (!named(loser) || final.roundLabel === null || final.roundLabel.trim() === "") return { kind: "champion", name };
      return { kind: "champion", name, beat: { name: loser, round: final.roundLabel, walkover: finalUnplayed(final) } };
    }
  }
}
