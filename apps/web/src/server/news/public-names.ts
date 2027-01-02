import "server-only";
// The names a generated post may print (privacy fix, 2027-01-02).
//
// A drafted post is text that goes public, and it is frozen: nothing masks it again when it is read. So every name is settled HERE, before it
// reaches a template, by the public match page's own decision: `maskPublicEntrantNames` for a side (a singles entrant's name is the player's;
// a team's own name is never masked) and `resolvePersonDisplayName` for a player. No rule of its own lives in this file.
//
// Never read `persons.full_name` or `entrants.display_name` for a post's text anywhere else.
import type postgres from "postgres";
import { resolvePersonDisplayName } from "@/lib/name-display";

type Tx = postgres.TransactionSql;

export interface PublicEntrantName {
  /** As the public pages print it under the entrant's own division. */
  name: string;
  /** `entrants.status`, which decides a leaver's mark. */
  status: string;
}

/** The sides a post names, by entrant id. An id with no entrant behind it is absent. The ids may come from several divisions (the digest's
 *  next seven days): each is masked by its own. */
export async function publicEntrantNames(tx: Tx, ids: readonly (string | null)[]): Promise<Map<string, PublicEntrantName>> {
  const wanted = [...new Set(ids.filter((id): id is string => id !== null))];
  if (wanted.length === 0) return new Map();
  const rows = await tx<
    { id: string; kind: string; display_name: string; status: string; youth: boolean; player_name_display: string | null }[]
  >`
    select e.id, e.kind, e.display_name, e.status, d.youth, d.player_name_display
      from entrants e join divisions d on d.id = e.division_id
     where e.id = any(${wanted})`;
  const byPolicy = new Map<string, (typeof rows)[number][]>();
  for (const r of rows) {
    const policy = `${r.youth}|${r.player_name_display}`;
    byPolicy.set(policy, [...(byPolicy.get(policy) ?? []), r]);
  }
  // At the call, never at module load: a decided match drafts its posts, so the scoring files would load the whole public site with them
  // (as `ladder/notices.ts` does).
  const { maskPublicEntrantNames } = await import("@/server/public-site/data");
  const out = new Map<string, PublicEntrantName>();
  for (const group of byPolicy.values()) {
    for (const e of await maskPublicEntrantNames(group, group[0]!, tx)) out.set(e.id, { name: e.display_name, status: e.status });
  }
  return out;
}

/** The players a post names, by person id, under the division they are named for. A merged duplicate is absent, as in the public line-ups
 *  (`readPublicLineups`): its own consent is out of date. A division that is not there names nobody. */
export async function publicPersonNames(tx: Tx, divisionId: string, ids: readonly string[]): Promise<Map<string, string>> {
  if (ids.length === 0) return new Map();
  const rows = await tx<
    { id: string; full_name: string; consent: { public_name?: boolean } | null; youth: boolean; player_name_display: string | null }[]
  >`
    select p.id, p.full_name, p.consent, d.youth, d.player_name_display
      from persons p join divisions d on d.id = ${divisionId}
     where p.id = any(${[...ids]}) and p.merged_into is null`;
  return new Map(rows.map((r) => [r.id, resolvePersonDisplayName(r.full_name, r.consent, r.player_name_display, r.youth)]));
}
