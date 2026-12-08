import "server-only";
// The Event Pass's clock (design 2026-12-06 §4): the purchase opens it, the first match played starts it, and `passStatus` reads it.
// What counts as play (`starts_pass_clock`, `competition_has_play`) and when a pass ends (`pass_ends_at`) are the database's answers; this
// module writes the two columns they read and never works either out itself.
import type { PassKey } from "@/lib/currency";
import { sql, type Tx } from "@/lib/db";
import { PASS_SAFETY_STOP_DAYS, passDatesSql, passLiveSql, passStatusOfRow, type PassStatus } from "@/lib/event-pass-window";

export type { PassStatus };

/**
 * Where a competition's pass stands now. It answers from the pass row alone: the competition's status and dates have no part in it.
 *
 * It does NOT check who is asking: a caller holds the competition id from a lookup that was already scoped to its organisation (the
 * competition layout, the upgrade page), and an id taken from a request without that lookup would read another organisation's pass. The
 * screens that print the dates read the same three columns in the query they already run, through `passStatusOfRow`, so the verdict and the
 * row cannot be read a moment apart; this is the standalone read for a caller with no such query. `q` is for a test that forges a row and
 * reads it inside one transaction, so `now()` is the same instant for both.
 */
export async function passStatus(competitionId: string, q: typeof sql = sql): Promise<PassStatus> {
  const [row] = await q<{ pass_live: boolean; pass_started: boolean; pass_at: Date }[]>`
    select ${passLiveSql(q)} as pass_live, ${passDatesSql(q)}
      from competition_passes cp
     where cp.competition_id = ${competitionId}`;
  return row ? passStatusOfRow(row) : { kind: "none" };
}

/**
 * Has anything that still stands been played in this competition? The database's own `competition_has_play`, the one function the purchase
 * stamps with and the migration's data step counts with. The buy page words its offer by it ("the 30 days start at its first match" or
 * "start when you buy"), so the sentence and what the purchase then does are one answer rather than a copy of it.
 */
export async function competitionHasPlay(competitionId: string): Promise<boolean> {
  const [row] = await sql<{ played: boolean }[]>`select competition_has_play(${competitionId}) as played`;
  return row!.played;
}

/**
 * Write a bought pass: the stop counts from now, and the clock starts now too when the competition has already been played. False when the
 * competition holds a pass (one per competition, for ever): nothing about that row moves. Throws the foreign-key error of a competition this
 * database does not hold.
 *
 * A match whose first event commits at the same moment is seen by neither side, and the clock waits for the next one: that costs the buyer
 * nothing, and the alternative is a lock on every scoring write.
 */
export async function insertEventPass(pass: {
  competitionId: string;
  orgId: string;
  passKey: PassKey;
  paymentIntent?: string | null;
}): Promise<boolean> {
  const rows = await sql`
    insert into competition_passes (competition_id, org_id, stripe_payment_intent, pass_key, clock_started_at, safety_stop_at)
    values (${pass.competitionId}, ${pass.orgId}, ${pass.paymentIntent ?? null}, ${pass.passKey},
            case when competition_has_play(${pass.competitionId}) then now() end,
            now() + make_interval(hours => ${PASS_SAFETY_STOP_DAYS * 24}))
    on conflict (competition_id) do nothing
    returning competition_id`;
  return rows.length > 0;
}

/**
 * Start the competition's waiting clock if `event` is play. The one append path calls it in the event's own transaction, as the tenant role
 * (which may do exactly this to the table and nothing else). A no-op for a competition with no pass, for a clock already started (it never
 * moves), and for an event that is not play.
 *
 * It never WAITS for the pass row. An append holds its match's lock, and a transaction that appends to several matches holds several, so a
 * wait here could close a circle with another append, a refund or a delete. Whoever holds the row is starting the clock or removing the
 * pass: this event leaves it to them, and if neither happens the next event starts the clock.
 */
export async function startPassClock(tx: Tx, competitionId: string, event: { fixtureId: string; type: string; payload: unknown }): Promise<void> {
  await tx`
    update competition_passes set clock_started_at = now()
     where competition_id = (
       select competition_id from competition_passes
        where competition_id = ${competitionId}
          and clock_started_at is null
          and starts_pass_clock(${event.fixtureId}, ${event.type}, ${tx.json((event.payload ?? {}) as never)})
        for no key update skip locked)`;
}
