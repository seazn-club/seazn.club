import "server-only";
// Match Day: EVERY match that blocks a waiting match, or holds a court, as an organiser reads it
// (spec docs/superpowers/specs/2026-12-01-match-day-blockers-design.md). Reads only.
//
//  - Who is held is not judged here. The held matches, and the test of which of them block a waiting match, are the judge's
//    own (`heldMatches`, `readHolds`, match-day-call.ts: what PLAYER_BUSY and a candidate's `blocked` come from), so an
//    archived division's or competition's match is in no list. This module imports that one and is never imported by it.
//  - What is added here: whose match each one is, where to open it, what last happened on it, and who of the waiting match
//    is in it.
//  - An EDITOR's facts: they name other competitions of the organisation. The desk's two reads serve them
//    (`getMatchDay`, `matchDayCandidates`) and their routes and page strip them for any other reader (lib/match-day/view.ts
//    `matchDayForReader`, `candidatesForReader`). The Match Day code's reads never call this module.
//  - The board is polled: a fixed number of statements however many blockers, never one per blocker.
import type postgres from "postgres";
import type { MatchDayBlocker, MatchDayBlockerActivity } from "@/lib/match-day/types";
import { routes } from "@/lib/routes";
import { kickoffsOf } from "@/server/engine-db/kickoff";
import { heldMatches, readHolds, sidesOf, type HeldMatch, type Hold } from "./match-day-call";
import { courtNamesById } from "./schedule";

type Tx = postgres.TransactionSql;

/** A blocker before it says who is in it: the same facts whichever waiting match, or court, it is listed under. */
type Row = Omit<MatchDayBlocker, "people">;

/** Oldest activity first, a match with none last, then by match id: the same order on every poll. */
export function byOldestActivity(a: MatchDayBlocker, b: MatchDayBlocker): number {
  const when = (x: MatchDayBlocker): number => (x.activity === null ? Infinity : Date.parse(x.activity.at));
  return when(a) - when(b) || (a.fixture_id < b.fixture_id ? -1 : a.fixture_id > b.fixture_id ? 1 : 0);
}

/** The latest score event; with none, a called match's call time or a playing match's kick-off; with none of those, null. */
function activityOf(
  held: MatchDayBlocker["held"],
  at: { scored: Date | null; called: Date | null; kickoff: Date | undefined },
): MatchDayBlockerActivity | null {
  const of = (kind: MatchDayBlockerActivity["kind"], when: Date): MatchDayBlockerActivity => ({
    kind,
    at: new Date(when).toISOString(),
  });
  if (at.scored !== null) return of("scored", at.scored);
  if (held === "called") return at.called === null ? null : of("called", at.called);
  return at.kickoff === undefined ? null : of("started", at.kickoff);
}

/**
 * Who of the waiting match one held match keeps, as its row names them:
 *  - each held PERSON once, in `persons`' own order (by name), with the side of the held match whose roster they are on
 *    (home first, for a person a roster mistake put on both);
 *  - then each shared side with NO roster: the entrant itself, so both names are its own. A shared side that has a roster
 *    is named by its people above, never a second time.
 * `rosters` is `readHolds`' own, which `hold` was judged from: a held person on neither side's roster is a wiring fault,
 * refused rather than shown under a side they do not play for.
 */
export function heldPeople(
  hold: Hold,
  rosters: ReadonlyMap<string, readonly string[]>,
  persons: readonly { id: string; full_name: string }[],
  entrantName: (entrantId: string) => string,
): MatchDayBlocker["people"] {
  const kept = new Set(hold.personIds);
  const people = persons
    .filter((p) => kept.has(p.id))
    .map((p) => {
      const side = sidesOf(hold.match).find((e) => rosters.get(e)?.includes(p.id) === true);
      if (side === undefined) throw new Error(`match-day: held person ${p.id} is on neither side of match ${hold.match.id}`);
      return { person_name: p.full_name, entrant_name: entrantName(side) };
    });
  const entrants = hold.entrantIds
    .filter((e) => !rosters.has(e))
    .map((e) => ({ person_name: entrantName(e), entrant_name: entrantName(e) }));
  return [...people, ...entrants];
}

/** The held matches `held`, each as a blocker's row and its sides' names. Their facts, and each one's latest score event
 *  and call time, are ONE statement; the kick-offs of those in play with nothing scored are the shared kick-off reader's one
 *  (`kickoffsOf`). A match gone since the held read, or with a side whose entrant is gone (READ COMMITTED: deleted in the
 *  gap, which also nulls that side of its matches), has no row and holds nothing for this one answer. */
async function readRows(tx: Tx, held: readonly HeldMatch[]): Promise<{ rows: Map<string, Row>; entrantName: (id: string) => string }> {
  const names = new Map<string, string>();
  // Only ever asked for a side of a match that has a row (its own two, and what `heldPeople` takes from them), and those are
  // all named: a deletion cannot reach this. It refuses a caller asking for some other id, never showing a blank name.
  const entrantName = (id: string): string => {
    const name = names.get(id);
    if (name === undefined) throw new Error(`match-day: held side ${id} has no entrants row`);
    return name;
  };
  const rows = new Map<string, Row>();
  if (held.length === 0) return { rows, entrantName };
  // `scored_at`: a Start, and the taking back of a Start, are the kick-off's own business (`kickoffsOf`), not scoring; any
  // other event, a score taken back included, is. Not the competition desk's count, which leaves out `core.start` rows only
  // (competition-desk.ts): there a Start taken back is still counted.
  const facts = await tx<
    {
      id: string; fixture_no: number; org_slug: string; competition_slug: string; competition_name: string;
      division_slug: string; division_name: string; scored_at: Date | null; called_at: Date | null;
    }[]
  >`
    select g.id, g.fixture_no, o.slug as org_slug, c.slug as competition_slug, c.name as competition_name,
           d.slug as division_slug, d.name as division_name, fc.called_at,
           (select max(se.recorded_at) from score_events se
             where se.fixture_id = g.id and se.type <> 'core.start'
               and not (se.type = 'core.void'
                        and exists (select 1 from score_events t where t.id = se.voids_event_id and t.type = 'core.start'))
           ) as scored_at
      from fixtures g
      join divisions d on d.id = g.division_id
      join competitions c on c.id = d.competition_id
      join organizations o on o.id = c.org_id
      left join fixture_calls fc on fc.fixture_id = g.id
     where g.id in ${tx(held.map((h) => h.id))}`;
  const sides = [...new Set(held.flatMap(sidesOf))];
  if (sides.length > 0) {
    const entrants = await tx<{ id: string; display_name: string }[]>`
      select id, display_name from entrants where id in ${tx(sides)}`;
    for (const e of entrants) names.set(e.id, e.display_name);
  }
  const factsOf = new Map(facts.map((f) => [f.id, f]));
  const kickoffs = await kickoffsOf(
    tx,
    held.filter((h) => h.rank === 0 && factsOf.get(h.id)?.scored_at === null).map((h) => h.id),
  );
  const courtNames = await courtNamesById(tx);
  for (const h of held) {
    const f = factsOf.get(h.id);
    if (f === undefined || sidesOf(h).some((e) => !names.has(e))) continue;
    const kind = h.rank === 0 ? "playing" : "called";
    rows.set(h.id, {
      fixture_id: h.id,
      competition_name: f.competition_name,
      division_name: f.division_name,
      fixture_no: f.fixture_no,
      court_name: h.court_id === null ? null : (courtNames.get(h.court_id) ?? null),
      path: routes.fixture(f.org_slug, f.competition_slug, f.division_slug, f.fixture_no),
      held: kind,
      activity: activityOf(kind, { scored: f.scored_at, called: f.called_at, kickoff: kickoffs.get(h.id)?.at }),
      home: h.home_entrant_id === null ? null : entrantName(h.home_entrant_id),
      away: h.away_entrant_id === null ? null : entrantName(h.away_entrant_id),
    });
  }
  return { rows, entrantName };
}

/**
 * Every match that blocks each of `fixtures` (waiting matches), by waiting match id: one row per blocking match, naming
 * each of the waiting match's people in it (`heldPeople`), in `byOldestActivity` order. A match nothing blocks is absent:
 * the same `readHolds` the judge reads, so a match is here exactly when `whoIsBusy` names someone for it.
 */
export async function candidateBlockers(
  tx: Tx,
  fixtures: readonly { id: string; home_entrant_id: string | null; away_entrant_id: string | null }[],
): Promise<Map<string, MatchDayBlocker[]>> {
  const out = new Map<string, MatchDayBlocker[]>();
  const { rosters, of } = await readHolds(tx, fixtures);
  if (of.size === 0) return out;
  const holds = [...of.values()].flat();
  const { rows, entrantName } = await readRows(tx, [...new Map(holds.map((h) => [h.match.id, h.match])).values()]);
  const personIds = [...new Set(holds.flatMap((h) => h.personIds))];
  const persons =
    personIds.length === 0
      ? []
      : await tx<{ id: string; full_name: string }[]>`
          select id, full_name from persons where id in ${tx(personIds)} order by full_name, id`;
  for (const [fixtureId, mine] of of) {
    const list = mine.flatMap((hold) => {
      const row = rows.get(hold.match.id);
      return row === undefined ? [] : [{ ...row, people: heldPeople(hold, rosters, persons, entrantName) }];
    });
    if (list.length > 0) out.set(fixtureId, list.sort(byOldestActivity));
  }
  return out;
}

/** Every match holding each of the courts `courtIds` (in play on it, or called onto it with the call holding), by court
 *  id, in `byOldestActivity` order, naming nobody (`people` empty: a court waits for no one). A court nothing holds is
 *  absent. A match in play with no activity for 24 hours holds no court (`heldMatches`' `holdingCourt`), so it is no more in
 *  this list than the board's court state says it is: the two read the same rule. */
export async function courtBlockers(tx: Tx, courtIds: string[]): Promise<Map<string, MatchDayBlocker[]>> {
  const out = new Map<string, MatchDayBlocker[]>();
  if (courtIds.length === 0) return out;
  const asked = new Set(courtIds);
  const held = (await heldMatches(tx, { holdingCourt: true })).filter((h) => h.court_id !== null && asked.has(h.court_id));
  const { rows } = await readRows(tx, held);
  for (const h of held) {
    const row = rows.get(h.id);
    if (row === undefined) continue;
    const list = out.get(h.court_id!) ?? [];
    list.push({ ...row, people: [] });
    out.set(h.court_id!, list);
  }
  for (const list of out.values()) list.sort(byOldestActivity);
  return out;
}
