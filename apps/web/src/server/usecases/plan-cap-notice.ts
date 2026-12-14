import "server-only";
// What an ORGANISER's desk is told about the limit on a division's entrants (plan limits PR 2, task B4): the facts behind
// `lib/plan-cap-notice.ts`, read once per competition and judged by the SAME functions the doors judge with. Nothing here is a second
// count or a second rule:
//   - the places a division HOLDS is `onlineHeldSql` (live entrants plus sign-ups let in), the count every door shares;
//   - the plan's limit is `getLimit` read through `readBuilderEntrantLimit` (with Community's own figure beside it, so "the plan's
//     figure" is told from a staff limit, a size pack or a retired pass), and `planCapIn` turns it into the limit that judges a division
//     in its status (none once it has started);
//   - an online chess division is judged by `effectiveEntrantCap` and `capBinder` (the plan's, the bought size's, 256);
//   - the format's maximum is `divisionFormatMaxes` (the first stage's, `lib/format-max-entrants.ts`);
//   - "there is room now" is Promote's own verdict (`promotionVerdict` on the registrations holding a place, the count `waitlist.ts` uses)
//     together with the places held under the doors' cap - the two halves Promote itself judges;
//   - the entrants to remove before Start are the ones Start counts (registered or confirmed: `refuseFormatTooManyAtStart`), never the pairs
//     an americano or mexicano draw made to seat them (`session_pair`);
//   - an online division's bought size is one read for all of them (`division_online_packages`, the live row), never a door's
//     `sizeForDoor`, which reports a division with no package as a fault: here it is simply a division with no size;
//   - the card rate this competition pays today is `feeBpsFor` (an Event Pass's lower rate included) and Pro's is `planFeeBps("pro")`.
//
// A COURTESY BESIDE THE ROSTER, never a gate: any read that fails is logged and the desk renders without the line. A failed limit read
// hides the notice; a failed rate read hides only the saving.
import { overrideRow } from "@/lib/entitlements";
import { isOnlineSize } from "@/lib/online-chess-package";
import { withTenant } from "@/lib/db";
import { entrantCapFor } from "@/lib/division-builder/format-choice";
import { FEE_BPS_KEY } from "@/lib/fee-rate";
import { planCapNotice, type CapOwner, type PlanCapNotice, type PlanCapNoticeInput } from "@/lib/plan-cap-notice";
import { SPOT_HOLDERS } from "@/lib/registration-status";
import type { ViewerPlan } from "@/lib/viewer-plan";
import { capBinder, effectiveEntrantCap, isRunningDivision, onlineHeldSql, planCapIn } from "@/server/external-play/online-entrant-cap";
import { log } from "@/server/logger";
import { readBuilderEntrantLimit } from "./builder-entrant-limit";
import { divisionFormatMaxes } from "./registrations/format-max";
import { feeBpsFor, planFeeBps } from "./registrations/helpers";
import { promotionVerdict } from "./registrations/places-left";

/** A division a desk is drawn for: what the judgments need to know about it that the caller already holds. */
export interface NoticeDivision {
  id: string;
  /** `divisions.status`. */
  status: string;
  /** `divisionPlaysOnline(division)`: the caller holds the sport and config. */
  online: boolean;
}

export interface DivisionCapFacts {
  notice: PlanCapNotice;
  /** The cap every door judges a join against before Start (`effectiveEntrantCap`): null for none, and for a division that has started
   *  (the plan no longer applies, and the capacity it was entered with stands). The hub row's capacity is the smaller of this and the
   *  stored capacity. */
  doorCap: number | null;
  /** The places held: the ONE count the notice judges (`onlineHeldSql`: live entrants, the organiser's own adds included, plus sign-ups
   *  that hold a place). The hub's meter shows this, so it and the notice can never disagree about how full the division is. */
  held: number;
}

interface FactRow {
  id: string;
  held: number;
  /** Registrations holding a place, a solo sign-up never one: the count Promote judges the format's maximum and the capacity on. */
  active: number;
  /** Entrants Start counts against the format's maximum. */
  start_field: number;
  waiting: number;
  paid: number;
  capacity: number | null;
  fee_cents: number | null;
  payment_method: string | null;
  enabled: boolean | null;
}

/** Every requested division's facts, or an empty map when anything the plan side needs could not be read (the desk then draws no line). */
export async function planCapNoticesFor(args: {
  orgId: string;
  competitionId: string;
  viewerPlan: ViewerPlan;
  divisions: readonly NoticeDivision[];
}): Promise<Map<string, DivisionCapFacts>> {
  const { orgId, competitionId, viewerPlan, divisions } = args;
  const out = new Map<string, DivisionCapFacts>();
  if (divisions.length === 0) return out;
  try {
    // Before the transaction: `getLimit` asks the pooled connection, which inside a transaction is the pool's self-deadlock (lib/db.ts).
    const limit = await readBuilderEntrantLimit(orgId, competitionId);
    if (limit === null) return out;
    // Staff's own limit is theirs whatever its figure; otherwise only Community's own figure on a Community viewer is the plan's.
    const capOwner: CapOwner = limit.staffLimit ? "staff" : entrantCapFor(limit.cap, viewerPlan, limit.communityFigure).community ? "plan" : "special";
    const ids = divisions.map((d) => d.id);

    const facts = await withTenant(orgId, async (tx) => {
      const rows = await tx<FactRow[]>`
        select d.id,
               ${onlineHeldSql(tx, tx`d.id`)} as held,
               (select count(*)::int from registrations r
                 where r.division_id = d.id and r.status in ${tx([...SPOT_HOLDERS])} and r.free_agent = false) as active,
               (select count(*)::int from entrants e where e.division_id = d.id and not e.session_pair and e.status in ('registered', 'confirmed')) as start_field,
               (select count(*)::int from registrations r where r.division_id = d.id and r.status = 'waitlisted') as waiting,
               (select count(*)::int from registrations r
                 where r.division_id = d.id and r.status in ${tx([...SPOT_HOLDERS])} and r.charged_at is not null) as paid,
               rs.capacity, rs.fee_cents, rs.payment_method, rs.enabled
          from divisions d
          left join registration_settings rs on rs.division_id = d.id
         where d.id in ${tx(ids)}`;
      const formatMaxes = await divisionFormatMaxes(tx, ids);
      // One read for every online division's live package (V560: at most one live row a division). A division without one has no size
      // term, and that is not a fault here - the desk is a courtesy - so nothing is logged or reported for it.
      const sizes = new Map<string, number | null>();
      const onlineIds = divisions.filter((d) => d.online).map((d) => d.id);
      if (onlineIds.length > 0) {
        const packages = await tx<{ division_id: string; size: number }[]>`
          select division_id, size from division_online_packages where division_id in ${tx(onlineIds)} and refunded_at is null`;
        for (const pkg of packages) sizes.set(pkg.division_id, isOnlineSize(pkg.size) ? pkg.size : null);
      }
      const [competition] = await tx<{ fee_bps: number | null }[]>`select fee_bps from competitions where id = ${competitionId}`;
      const [org] = await tx<{ currency: string | null }[]>`select currency from organizations where id = ${orgId}`;
      return { rows: new Map(rows.map((r) => [r.id, r])), formatMaxes, sizes, feeLocked: (competition?.fee_bps ?? 0) > 0, currency: org?.currency ?? "usd" };
    });

    const inputs = new Map<string, PlanCapNoticeInput>();
    for (const d of divisions) {
      const row = facts.rows.get(d.id);
      if (!row) continue; // not this organisation's division: nothing is said about it
      const planCap = planCapIn(d.status, limit.cap);
      const size = d.online ? (facts.sizes.get(d.id) ?? null) : null;
      const formatMax = facts.formatMaxes.get(d.id) ?? null;
      inputs.set(d.id, {
        planCap,
        capOwner,
        formatMax,
        proFigure: limit.proFigure,
        doorCap: effectiveEntrantCap(d.online, planCap, size),
        onlineBinder: capBinder(d.online, planCap, size),
        size,
        promotionOk: promotionVerdict({ capacity: row.capacity, planLimit: null, formatMax, active: row.active }).kind === "ok",
        startField: row.start_field,
        started: isRunningDivision(d.status),
        held: row.held,
        waiting: row.waiting,
        paid: row.paid,
        feeMinor: row.fee_cents,
        takesCard: row.enabled === true && row.payment_method === "stripe" && (row.fee_cents ?? 0) > 0,
        feeLocked: facts.feeLocked,
        fromBps: null,
        toBps: null,
        currency: facts.currency,
      });
    }

    // The two card rates, read only when a division is near the plan's own limit with a card fee a saving could be told about.
    let rates: { fromBps: number | null; toBps: number | null } | null = null;
    for (const [id, input] of inputs) {
      const first = planCapNotice(input);
      if (first.limit.kind === "near" && input.takesCard && !input.feeLocked) rates ??= await readCardRates(orgId, competitionId);
      const withRates = rates === null ? input : { ...input, ...rates };
      out.set(id, { notice: rates === null ? first : planCapNotice(withRates), doorCap: input.started ? null : input.doorCap, held: input.held });
    }
    return out;
  } catch (err) {
    log.error({ err, orgId, competitionId }, "the plan-limit notice: reading the desk's facts failed; the desk renders without the line");
    return new Map();
  }
}

/** The rate this competition pays today and the rate Pro would charge, or null for a rate that cannot be read (no saving is told). A
 *  staff rate on the organisation stays whatever the plan: Pro would not change it, so it is told as no drop (`to` = `from`). */
async function readCardRates(orgId: string, competitionId: string): Promise<{ fromBps: number | null; toBps: number | null }> {
  const read = async (what: string, fn: () => Promise<number>): Promise<number | null> => {
    try {
      return await fn();
    } catch (err) {
      log.warn({ err, orgId, competitionId }, `the plan-limit notice: the ${what} card rate could not be read; the line states no saving`);
      return null;
    }
  };
  const fromBps = await read("current", () => feeBpsFor(orgId, competitionId));
  if (fromBps === null) return { fromBps: null, toBps: null };
  try {
    if ((await overrideRow(orgId, FEE_BPS_KEY)) !== null) return { fromBps, toBps: fromBps };
  } catch (err) {
    log.warn({ err, orgId, competitionId }, "the plan-limit notice: the card-rate override could not be read; the line states no saving");
    return { fromBps: null, toBps: null };
  }
  return { fromBps, toBps: await read("Pro", () => planFeeBps("pro")) };
}
