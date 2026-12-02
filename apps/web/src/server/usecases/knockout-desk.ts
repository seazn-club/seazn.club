import "server-only";
// W4 app-A Tasks 19 + 20 (lane B6a): what a knockout stage card on the division's Fixtures tab reads for the organiser.
//
// - `listKnockoutWaiting` (T19, X-LE-10; R24 pick 1A): the players waiting to join a started root knockout — an
//   automatic arrival (a paid or confirmed registration, a waitlist promotion, an import, a Reinstate) the app never
//   places by itself (ruling 271). The card lists them in a "Waiting to join the bracket" strip, one "Add to bracket"
//   each (the tap, `placeWaitingKnockoutEntrant`). The SAME set the desk's `late_players_waiting` row counts
//   (`competition-desk.ts`: the marker, on a stage that is not complete, an entrant still in the field), so the row's
//   "Open bracket" always lands on a card that lists someone to add.
// - `listStageDrawSeeds` (T20, K5 "shown"; R24 pick 3A): the seed each stage's newest Generate drew with
//   (`readStageDrawSeed`, the ONE reader of that ledger field) — shown under the stage header as "Random draw · #…".
// - `listResetLockedStageIds` (W6 app B T10, X-DE-9): the double eliminations whose first grand final has a result — the stage card's
//   Grand final control is read-only there, on the very predicate (`grandFinalHasResult`) the PATCH refuses on.
import type { AuthCtx } from "@/server/api-v1/auth";
import { withTenant } from "@/lib/db";
import { DEPARTED_STATUSES } from "./entrants";
import { readStageDrawSeed } from "./stages";
import { stageHasStarted } from "./fixture-started-sql";
import { grandFinalHasResult } from "@/server/engine-db/competition/reset-row";
import { EngineError } from "@seazn/engine/core";
import { isDriverError } from "@/server/api-v1/http";
import { log } from "@/server/logger";

export interface KnockoutWaitingEntrant {
  entrantId: string;
  stageId: string;
  name: string;
  /** The entry was paid online and not fully refunded: a refused tap's exit names a refund (B3 review #5). */
  paid: boolean;
}

/** The division's waiting players, in arrival order (`created_at`, then id). */
export async function listKnockoutWaiting(auth: AuthCtx, divisionId: string): Promise<KnockoutWaitingEntrant[]> {
  return withTenant(auth.orgId, async (tx) => {
    const rows = await tx<{ id: string; stage_id: string; display_name: string; paid: boolean }[]>`
      select e.id, e.knockout_waiting_stage_id as stage_id, e.display_name,
             -- Polish wave P5 (carry d): THIS entry's own card payment (V387), net of the refunds of that payment
             -- (ownPaymentRefundedCents, V512) - never the cart's intent, which names whichever entry paid.
             exists (select 1 from registrations r
                      where r.entrant_id = e.id and r.payment_intent_id is not null
                        and r.amount_cents > r.refunded_cents - r.late_refunded_cents) as paid
        from entrants e
        join stages s on s.id = e.knockout_waiting_stage_id
       where e.division_id = ${divisionId}
         and s.status <> 'complete'
         and e.status not in ${tx([...DEPARTED_STATUSES])}
       order by e.created_at, e.id`;
    return rows.map((r) => ({
      entrantId: r.id,
      stageId: r.stage_id,
      name: r.display_name,
      paid: r.paid,
    }));
  });
}

/** Each stage of the division whose newest Generate drew its field at random, with the seed it drew with. A stage that
 *  drew nothing (a seeded field, a fed bracket, nothing generated) is absent. */
export async function listStageDrawSeeds(auth: AuthCtx, divisionId: string): Promise<Record<string, number>> {
  return withTenant(auth.orgId, async (tx) => {
    const stages = await tx<{ id: string }[]>`select id from stages where division_id = ${divisionId} order by seq`;
    const out: Record<string, number> = {};
    for (const s of stages) {
      const seed = await readStageDrawSeed(tx, s.id);
      if (seed !== null) out[s.id] = seed;
    }
    return out;
  });
}

/** W5 app PR B T5 (FX-G5, ruling 281; R24 pick 18 A): each stage whose live seed proposal drew its seats across the source's
 *  pools - the stored draw seed it used (`computed.crossPoolDraw.seed`, `drawAcrossPools`) and, when the engine refused the draw
 *  (RB5-D4/D10), the named refusal with its numbers; for a stage seeded `on_complete` (no proposal), the seed its `stage_seeded`
 *  ledger row recorded (B2 review m-3). The card shows "Cross-pool draw · #…", or the refusal as a red band. A stage fed from one
 *  pool, a league, or nothing is absent. */
export interface CrossPoolDrawRead {
  seed: number;
  refused?: { code: string; vars: Record<string, string | number> };
}
export async function listCrossPoolDraws(auth: AuthCtx, divisionId: string): Promise<Record<string, CrossPoolDrawRead>> {
  return withTenant(auth.orgId, async (tx) => {
    const rows = await tx<{ stage_id: string; draw: { seed?: unknown; refused?: { code?: unknown; vars?: unknown } } | null }[]>`
      select distinct on (p.stage_id) p.stage_id, p.computed->'crossPoolDraw' as draw
        from stage_seed_proposals p join stages s on s.id = p.stage_id
       where s.division_id = ${divisionId} and p.status <> 'stale'
       order by p.stage_id, p.created_at desc, p.id desc`;
    const out: Record<string, CrossPoolDrawRead> = {};
    for (const r of rows) {
      if (typeof r.draw?.seed !== "number") continue;
      const refused = r.draw.refused;
      out[r.stage_id] = {
        seed: r.draw.seed,
        ...(typeof refused?.code === "string" ? { refused: { code: refused.code, vars: (refused.vars ?? {}) as Record<string, string | number> } } : {}),
      };
    }
    // B2 review m-3: a knockout seeded `on_complete` is never proposed - its draw records the seed on the stage's `stage_seeded`
    // ledger row (`seedNextStage`, stages/carry-over.ts). The newest such row stands for a stage no live proposal speaks for; a
    // refused on_complete draw seeds nothing (completion answers STAGE_COMPLETED_SEEDING_FAILED), so this read only ever has a seed.
    const seeded = await tx<{ stage_id: string; seed: unknown }[]>`
      select distinct on (e.payload->>'stageId') e.payload->>'stageId' as stage_id, e.payload->'crossPoolDraw'->'seed' as seed
        from division_events e
       where e.division_id = ${divisionId} and e.type = 'stage_seeded'
       order by e.payload->>'stageId', e.seq desc`;
    for (const r of seeded) if (out[r.stage_id] === undefined && typeof r.seed === "number") out[r.stage_id] = { seed: r.seed };
    return out;
  });
}

/** B4 T10 (C35): the stages of the division whose newest seed proposal drew a plate WITHOUT the third-place match it was asked
 *  for (`computed.thirdPlaceDropped`, written by `proposeStageSeeding`). The stage card says so in one line. */
export async function listThirdPlaceDropped(auth: AuthCtx, divisionId: string): Promise<string[]> {
  return withTenant(auth.orgId, async (tx) => {
    const rows = await tx<{ stage_id: string }[]>`
      select distinct on (p.stage_id) p.stage_id
        from stage_seed_proposals p join stages s on s.id = p.stage_id
       where s.division_id = ${divisionId} and p.computed ->> 'thirdPlaceDropped' = 'true'
         and p.created_at = (select max(q.created_at) from stage_seed_proposals q where q.stage_id = p.stage_id)
       order by p.stage_id`;
    return rows.map((r) => r.stage_id);
  });
}

/** B4 M-7: the knockout stages of the division that have STARTED by the server's own rule (`stageHasStarted`: a result, a decided
 *  line, a Match Day call). The stage card's Third place control reads this, so it is read-only on exactly the stages the PATCH
 *  would refuse (the card's own "a line is not scheduled" guess misses a called-but-unscored stage). */
export async function listStartedKnockoutStageIds(auth: AuthCtx, divisionId: string): Promise<string[]> {
  return withTenant(auth.orgId, async (tx) => {
    const stages = await tx<{ id: string }[]>`select id from stages where division_id = ${divisionId} and kind = 'knockout' order by seq`;
    const out: string[] = [];
    for (const s of stages) if (await stageHasStarted(tx, s.id)) out.push(s.id);
    return out;
  });
}

/** W6 app B T10 (X-DE-9; owner ruling 305(a)): the double eliminations of the division whose FIRST grand final has a result - any settled state of it (played,
 *  a walkover, joint winners, the vacant title, the stage complete). The stage card's Grand final control is read-only on exactly these, because this IS the
 *  predicate `PATCH /stages/{id} { bracketReset }` refuses on (`grandFinalHasResult`): the card cannot offer a flip the server would answer RESET_SETTING_LOCKED,
 *  and cannot lock one it would accept. A guess made on the page from the lines it holds would miss a vacant title and a joint ruling.
 *
 *  A stage whose stored rows cannot be rebuilt into a bracket (the read throws: CONFIG_INVALID, an outcome kind the engine does not know) must not turn the
 *  organiser's fixtures tab into a 500, so it is left UNLOCKED - the PATCH reads the same rows and refuses on its own account - and the fault is logged ONCE for
 *  the call, naming every stage. A database or socket error (`isDriverError`: a Postgres refusal, CONNECTION_CLOSED, ECONNREFUSED) is not that: it is
 *  rethrown (the transaction is already lost). */
export async function listResetLockedStageIds(auth: AuthCtx, divisionId: string): Promise<string[]> {
  return withTenant(auth.orgId, async (tx) => {
    const stages = await tx<{ id: string }[]>`select id from stages where division_id = ${divisionId} and kind = 'double_elim' order by seq`;
    const out: string[] = [];
    const unreadable: { stageId: string; err: unknown }[] = [];
    for (const s of stages) {
      try {
        if (await grandFinalHasResult(tx, s.id)) out.push(s.id);
      } catch (err) {
        // Only the STAGE's own fault is swallowed. An EngineError carries a string `code` too, so it is told apart first; anything else that the
        // driver or the socket raised (a Postgres refusal, CONNECTION_CLOSED, ECONNREFUSED) means the transaction is lost.
        if (!(err instanceof EngineError) && err instanceof Error && isDriverError(err)) throw err;
        unreadable.push({ stageId: s.id, err });
      }
    }
    if (unreadable.length > 0) {
      log.warn({ divisionId, stageIds: unreadable.map((u) => u.stageId), err: unreadable[0]!.err }, "reset-lock: a double elimination's rows cannot be read; its Grand final control stays editable and the PATCH decides");
    }
    return out;
  });
}
