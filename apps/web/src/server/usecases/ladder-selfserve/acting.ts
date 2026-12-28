import "server-only";
// Who may act for an entrant on a ladder (RB7-D7, D13; owner 2026-12-27): the player linked to a singles entry, either player of a pair, a team's
// captain alone. A team with no captain set has nobody: its organiser acts.
import type postgres from "postgres";
import type { EntrantKind } from "@seazn/engine/sport";
import { enteredKindOf } from "../entrant-shape";
import { notArchivedSql } from "../match-day-call";

/** An entrant on a ladder that somebody acts for. */
export interface LadderSeatHeld {
  stageId: string;
  orgId: string;
  divisionId: string;
  entrantId: string;
}

type Q = postgres.Sql | postgres.TransactionSql;

/**
 * Who acts for whom, over the pairs of an account and an entrant that `where` keeps (`p` persons, `e` entrants, `s` stages). In the field only
 * (registered, confirmed), never through a merged record or a deleted account, never in a division or a competition the organiser set aside.
 */
async function seats(q: Q, where: postgres.Fragment): Promise<(LadderSeatHeld & { userId: string })[]> {
  const rows = await q<
    (LadderSeatHeld & {
      userId: string; kind: EntrantKind; team_id: string | null; members: number; captain: boolean; captained: boolean;
      sport_key: string; module_version: string; config: unknown;
    })[]
  >`
    select s.id as "stageId", s.org_id as "orgId", d.id as "divisionId", e.id as "entrantId", p.user_id as "userId",
           e.kind, e.team_id, bool_or(em.is_captain) as captain, d.sport_key, d.module_version, d.config,
           (select count(*)::int from entrant_members mates where mates.entrant_id = e.id) as members,
           exists (select 1 from entrant_members mates where mates.entrant_id = e.id and mates.is_captain) as captained
      from persons p
      join users u on u.id = p.user_id and u.deleted_at is null
      join entrant_members em on em.person_id = p.id
      join entrants e on e.id = em.entrant_id and e.status in ('registered', 'confirmed')
      join divisions d on d.id = e.division_id
      join stages s on s.division_id = d.id and s.kind = 'ladder'
     where ${where} and p.merged_into is null
       and ${notArchivedSql(q, q`d.id`)}
     group by s.id, d.id, e.id, p.user_id
     order by s.id, e.id, p.user_id`;
  // A team with a captain is its captain's, two of them or eleven. Without one, by the kind it was entered as and not the one stored: a spreadsheet
  // import stores a singles player and a pair as a "team".
  return rows
    .filter((r) => (r.kind === "team" && r.captained ? r.captain : enteredKindOf(r) !== "team"))
    .map(({ stageId, orgId, divisionId, entrantId, userId }) => ({ stageId, orgId, divisionId, entrantId, userId }));
}

/**
 * Every entrant `userId` acts for on every ladder, or on one. `q` is the superuser client for the player's own page, which crosses clubs, and the
 * club's transaction for a write: either way the rows are pinned to the account by `persons.user_id`.
 */
export const ladderSeatsOf = (q: Q, userId: string, stageId?: string): Promise<LadderSeatHeld[]> =>
  seats(q, q`p.user_id = ${userId} and ${stageId === undefined ? q`true` : q`s.id = ${stageId}`}`);

/** The accounts that act for each of these entrants: who is told, and whether anybody can answer. An entrant with nobody is not in the map. */
export async function ladderActorsOf(q: Q, entrantIds: readonly string[]): Promise<Map<string, string[]>> {
  const actors = new Map<string, Set<string>>();
  if (entrantIds.length === 0) return new Map();
  for (const { entrantId, userId } of await seats(q, q`e.id = any(${[...entrantIds]}::uuid[])`)) {
    actors.set(entrantId, (actors.get(entrantId) ?? new Set()).add(userId));
  }
  return new Map([...actors].map(([entrantId, users]) => [entrantId, [...users]]));
}
