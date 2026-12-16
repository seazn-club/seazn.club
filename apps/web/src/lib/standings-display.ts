// What a standings table SHOWS, as opposed to what it STORES (Task 17 and 18 of the schedule-and-standings batch).
//
// Everything here is display. The stored rows - their ranks, their tie notes, their order - are the engine's, and they are what the
// Swiss pairing, the stage's seeding cut and the qualification line read. These helpers take those rows and hand back a NEW list or
// map; they never write to what they are given, and nothing they return flows back into a write. The table builders
// (`components/public-site/standings-table.tsx` and `server/public-site/standings-view.ts`'s `buildTableView`) are the only callers
// that matter, so the organiser's table, the public one, the embed and the hub cannot print a place or a tie differently.
//
// Pure and import-light on purpose: client-safe, no `server-only`, no database.
import type { HubTabId } from "./matches-hub";

// ---------------------------------------------------------------- the entrant noun (#122)

/** The word a table or a tab uses for who is competing. `entrant` is the honest word for a mix. */
export type EntrantNoun = "team" | "player" | "pair" | "entrant";

/**
 * The noun for a field, from its entrants' KIND (`entrants.kind`: team / individual / pair), never from the sport: a chess
 * division is a division of individuals because its entrants are, and a padel division of pairs for the same reason. An empty field
 * is "team" - the word every table has always carried before anyone is listed.
 */
export function entrantNounOf(kinds: Iterable<string>): EntrantNoun {
  const seen = new Set<Exclude<EntrantNoun, "entrant">>();
  for (const kind of kinds) seen.add(kind === "individual" ? "player" : kind === "pair" ? "pair" : "team");
  if (seen.size === 0) return "team";
  return seen.size === 1 ? [...seen][0]! : "entrant";
}

/**
 * The dictionary key of a hub tab's label. Every tab but one is the same word whatever the competition holds; the `teams` tab lists
 * WHO IS COMPETING, so it reads Players for a field of individuals, Pairs for pairs, Teams for teams and Entrants for a mix - from
 * the entrants' kind (`entrants.kind`, on each team card), never the sport. The tab's id stays `teams`: it is the deep link
 * (`?tab=teams`) and the document's `tabs` list, neither of which may move. (Not in `lib/matches-hub.ts`, which a test loads in bare
 * Node and so cannot import a sibling.)
 */
export function hubTabLabelKey(id: HubTabId, teamKinds: Iterable<string>): `landing.tab.${HubTabId | "players" | "pairs" | "entrants"}` {
  if (id !== "teams") return `landing.tab.${id}`;
  const noun = entrantNounOf(teamKinds);
  return noun === "player" ? "landing.tab.players" : noun === "pair" ? "landing.tab.pairs" : noun === "entrant" ? "landing.tab.entrants" : "landing.tab.teams";
}

// ---------------------------------------------------------------- honest ties (#286, #287)

/** The rows the engine marks as still tied after every step of the cascade (`tieUnbroken`, written together with a `tieBreak` that
 *  names the other rows of the class). The shape both `StandingsRow` and a stored `stage_completed` place fit. */
interface TieRow {
  entrantId: string;
  rank?: number;
  tieUnbroken?: boolean;
  tieBreak?: { with: readonly string[] };
}

/**
 * The shared place of every row that is STILL tied, by entrant id. The engine ranks every row (`rank` is its position), so sixteen
 * rows level on 1 point hold ranks 1 to 16 and a lot or the seed has only put them in a line; the table says what is true instead:
 * all sixteen are joint first, "=1", and the next row, whose stored rank is 17, reads 17.
 *
 * A tie class is a row and the rows its `tieBreak.with` names. A name that is not in `rows` is not counted (a row taken out of
 * the list, a departed entrant), so a row left tied with nobody visible prints its own place. A row with no rank has no place to
 * share and is never in the map. The place is the lowest stored rank in the class: the engine writes a class in consecutive ranks,
 * so that is the first of them. Rows that are not tied are not in the map: absent means "prints its own rank".
 */
export function jointPlaces(rows: readonly TieRow[]): Map<string, number> {
  const rankOf = new Map<string, number>();
  for (const r of rows) if (r.rank !== undefined) rankOf.set(r.entrantId, r.rank);
  const places = new Map<string, number>();
  for (const r of rows) {
    if (r.tieUnbroken !== true || r.rank === undefined) continue;
    const mates = (r.tieBreak?.with ?? []).filter((id) => id !== r.entrantId && rankOf.has(id));
    if (mates.length === 0) continue;
    places.set(r.entrantId, Math.min(r.rank, ...mates.map((id) => rankOf.get(id)!)));
  }
  return places;
}

/** How many tied names a sentence lists before it counts the rest. */
export const TIE_NAMES_SHOWN = 3;

/**
 * The names a tie sentence lists and how many it leaves to a count: at most three names, then "and N more". A tie of 180 rows
 * named every one of them to every one of them. `points` is what the class is level on; the sentence carries it, this decides nothing
 * with it.
 */
// eslint-disable-next-line @typescript-eslint/no-unused-vars -- `points` is part of the call the sentence reads from; it picks no name
export function tieSummary(names: readonly string[], _points: number): { shown: string[]; others: number } {
  return { shown: names.slice(0, TIE_NAMES_SHOWN), others: Math.max(0, names.length - TIE_NAMES_SHOWN) };
}
