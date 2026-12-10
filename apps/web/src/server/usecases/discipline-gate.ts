import "server-only";
// Does discipline run in this division? ONE module answers it for every gate of the Discipline feature (task C4b, owner ruling 2026-12-10):
// the team-sheet check, the pad's banner, the organiser's list and its decisions, a manual suspension, the referee-report bridge, the desk's
// "bans to review" count and the Discipline tab's data. Each used to ask the plan alone (`discipline.enforced`), so the moment an Event Pass
// ended or the club left Pro, a division in the middle of an event lost every one of them at once: a banned player was accepted on a sheet,
// and a ban still being raised and still counting down could no longer be seen, confirmed or waived.
//
// The answer has three values:
//   "plan"  a plan or an Event Pass covers the competition: everything, as before, including changing the rules.
//   "kept"  nothing covers it any more, but the division ALREADY USES suspensions: running the event keeps working. Turning rules on and
//           changing them is NOT part of that, and `putDisciplineRules` keeps asking the plan itself.
//   "none"  gated, as before: a division that never used suspensions needs a pass or Pro.
//
// "Already uses" (the owner's rule, in ONE place, `divisionsUsingDiscipline` below): the division has a `discipline_rules` row with
// `enabled = true`, OR holds at least one row in `suspensions`, of any status. A gate never copies it.
//
// Two safety properties, both pinned by discipline-gate.test.ts:
//   - TENANCY. The rows are read for THIS organisation (`d.org_id = orgId`), so another organisation's division never opens a gate for the
//     caller: the caller's refusal is the 402 it always was, not a 404 that tells it the division uses suspensions.
//   - A STAFF DENY IS NOT A LAPSE. The rule is about a plan that ran out. A live staff override that denies THIS key (a staff decision about
//     this very feature) keeps the gate shut however many rows the division holds. An organisation suspended by staff does not: C4's other
//     kept rules (a ladder's challenges, paying a sent invoice, save points) still work for it, and this one matches them.
//
// Pooled `sql` and `hasFeature`: await these BEFORE opening a tenant transaction, never inside one (the pool self-deadlock `lib/db.ts` guards).
import { sql } from "@/lib/db";
import { PaymentRequiredError } from "@/lib/errors";
import { hasFeature, overrideRow } from "@/lib/entitlements";

export type DisciplineAccess = "plan" | "kept" | "none";

/** The divisions, among `divisionIds`, that ALREADY USE suspensions for this organisation: an enabled rules row, or any suspension row. */
async function divisionsUsingDiscipline(orgId: string, divisionIds: readonly string[]): Promise<Set<string>> {
  const rows = await sql<{ id: string }[]>`
    select d.id
    from divisions d
    where d.org_id = ${orgId}
      and d.id = any(${divisionIds as string[]})
      and (
        exists (select 1 from discipline_rules r where r.division_id = d.id and r.enabled)
        or exists (select 1 from suspensions s where s.division_id = d.id)
      )`;
  return new Set(rows.map((r) => r.id));
}

/** A staff action, not a lapse: a live override that denies the key. `overrideRow` is the resolver's own override read (one statement, two callers). */
async function deniedByStaff(orgId: string): Promise<boolean> {
  return (await overrideRow(orgId, "discipline.enforced"))?.bool_value === false;
}

/**
 * The access each division has, for one organisation and one competition. The plan is asked once (a pass is per competition, so the
 * competition is the scope); only when it says no are the divisions' own rows read, in one query, and the staff override after that.
 *
 * `competitionId` is undefined only for a division the caller named wrongly: the plan then resolves org-wide, exactly as the gates did
 * before, and the 404 is raised by the caller's own transaction.
 */
export async function disciplineAccessFor(
  orgId: string,
  competitionId: string | undefined,
  divisionIds: readonly string[],
): Promise<Map<string, DisciplineAccess>> {
  const access = new Map<string, DisciplineAccess>();
  if (divisionIds.length === 0) return access;
  if (await hasFeature(orgId, "discipline.enforced", competitionId)) {
    for (const id of divisionIds) access.set(id, "plan");
    return access;
  }
  // The divisions' own rows FIRST: most calls with no plan (a Community fixture page, a line-up save, the desk) hold no discipline at all and
  // cost this one read. The staff override is read only for a division that uses discipline, where it can change the answer.
  const using = await divisionsUsingDiscipline(orgId, divisionIds);
  const shut = using.size > 0 && (await deniedByStaff(orgId));
  for (const id of divisionIds) access.set(id, using.has(id) && !shut ? "kept" : "none");
  return access;
}

/** The competition a division belongs to, for THIS organisation (a pass is read per competition). */
async function competitionOf(orgId: string, divisionId: string): Promise<string | undefined> {
  const [row] = await sql<{ competition_id: string }[]>`
    select competition_id from divisions where id = ${divisionId} and org_id = ${orgId}`;
  return row?.competition_id;
}

/**
 * One division's access. A caller that already holds the competition (it read the division) passes it and saves the lookup.
 *
 * `divisionId` is undefined for an id that names nothing (a suspension that does not exist): there is no division whose rows could keep
 * anything open, so the answer is the plan's, org-wide, as the gates gave before, and the caller's own transaction raises the 404.
 */
export async function disciplineAccessIn(
  orgId: string,
  divisionId: string | undefined,
  competitionId?: string,
): Promise<DisciplineAccess> {
  if (divisionId === undefined) return (await hasFeature(orgId, "discipline.enforced", competitionId)) ? "plan" : "none";
  const scope = competitionId ?? (await competitionOf(orgId, divisionId));
  return (await disciplineAccessFor(orgId, scope, [divisionId])).get(divisionId)!;
}

/** `disciplineAccessIn`, refused: `none` is the 402 on `discipline.enforced` every gate threw before. Returns the access it let through. */
export async function requireDisciplineAccess(
  orgId: string,
  divisionId: string | undefined,
  competitionId?: string,
): Promise<Exclude<DisciplineAccess, "none">> {
  const access = await disciplineAccessIn(orgId, divisionId, competitionId);
  if (access === "none") throw new PaymentRequiredError("discipline.enforced");
  return access;
}
