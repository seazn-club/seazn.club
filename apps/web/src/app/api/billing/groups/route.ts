import { sql } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { handler } from "@/lib/http";
import {
  capacityBasis,
  groupOrgLimit,
  nextAttachOnPaidPlace,
  rideOutAvailable,
} from "@/lib/billing-group";
import { LIVE_SUBSCRIPTION_STATUSES, groupAcceptsOrgs } from "@/lib/subscription-status";

/**
 * GET /api/billing/groups — the billing groups you PAY for, with the
 * organisations in each (spec 2026-07-21 billing-groups §Operations).
 *
 * This exists because `POST /api/billing/group/attach` needs a
 * `subscription_id` and nothing returned one. `GET /api/orgs/[id]/subscription`
 * deliberately does not: it is gated on ORG_ROLES, so any member of any org in
 * the group can read it, and it dropped `stripe_customer_id` for exactly that
 * reason. The group's identity belongs to the payer, not to everyone billed
 * through it — so it is published here instead, gated on `owner_user_id`.
 *
 * Payer-gated, not member-gated. Being inside an organisation someone else pays
 * for tells you nothing about their other organisations, and this response
 * names them.
 *
 * `seats_paid` is `quantity_paid`, and it can legitimately exceed the org count:
 * a slot that has been paid for and freed stays yours until renewal, which is
 * what makes re-adding an organisation cost nothing. The UI needs the two
 * numbers separately to say so — a single "5 of 5" would make a free re-add look
 * like a purchase.
 *
 * `accepts_orgs` is `groupAcceptsOrgs` — the SAME predicate attachOrgToGroup
 * refuses with. The create-org form filters on it rather
 * than re-deriving the rule. A closed row (a ride-out, a staff comp) reports its
 * own org count as `max_orgs`, so it reads "1/1" rather than the plan's cap: it
 * holds what it holds and takes nothing more.
 *
 * `ride_out_available` is `rideOutAvailable` — the SAME rule detachOrgFromGroup
 * applies before it hands a leaving organisation its plan to the period end. It
 * is false on a bill that is not paying (past_due, incomplete) and while
 * organisations stand on PAID extra-organisation places; a ride_out there lands on Community now. The remove dialog reads it to
 * decide whether to offer the choice, rather than re-deriving the rule.
 *
 * `next_attach_on_paid_place` is `nextAttachOnPaidPlace` on a bill that takes
 * organisations: the next one to join would stand on a PAID extra-organisation
 * place that is bought and unused, so the attach leaves the plan item where it
 * is and charges nothing. The attach dialog reads it to
 * say "no extra charge" — the same thing the remove dialog promised when it
 * freed the place — rather than re-deriving the rule.
 */
export async function GET() {
  return handler(async () => {
    const user = await requireUser();

    // One query, not one per group: a payer with several groups is the normal
    // shape after a detach, and the org list is the whole point of the payload.
    const rows = await sql<
      {
        id: string;
        plan_key: string;
        status: string;
        quantity_paid: number;
        current_period_end: string | null;
        cancel_at_period_end: boolean;
        trial_end: string | null;
        has_live_subscription: boolean;
        /** Read ONLY to compute `accepts_orgs`; stripped before the response. */
        stripe_subscription_id: string | null;
        orgs: {
          id: string;
          name: string;
          slug: string;
          status: string;
          owner_user_id: string | null;
          owner_name: string | null;
        }[];
      }[]
    >`
      select s.id, s.plan_key, s.status, s.quantity_paid,
             s.current_period_end, s.cancel_at_period_end, s.trial_end,
             s.stripe_subscription_id,
             -- Liveness, not mere presence: a cancelled subscription keeps its
             -- id for ever. This is what tells the UI whether a transfer is the
             -- two-phase card handover or a one-step move, and the confirm copy
             -- promises different things in each case.
             --
             -- The status list is INTERPOLATED from LIVE_SUBSCRIPTION_STATUSES,
             -- never spelled out here. This column is literally named after
             -- hasLiveSubscription(), which billing-groups.ts uses to answer the
             -- same question for the same UI — a hand-written list drifts from
             -- it the moment the set changes, and it already had: 'incomplete'
             -- (a never-paid first invoice, live enough to block a second
             -- checkout) was missing, so the two disagreed about the same group.
             (s.stripe_subscription_id is not null
              and s.status in ${sql([...LIVE_SUBSCRIPTION_STATUSES])}) as has_live_subscription,
             coalesce(
               (select json_agg(json_build_object(
                          'id', o.id, 'name', o.name, 'slug', o.slug, 'status', o.status,
                          -- The org's OWNER MEMBER, for the transfer picker. A
                          -- payer can only hand the bill to someone who owns an
                          -- organisation in it, so this is the candidate list.
                          -- Name only, never email: the payer funds these orgs,
                          -- which is not a reason to hand them contact details.
                          'owner_user_id', owner.user_id, 'owner_name', owner.display_name)
                        order by o.created_at)
                  from organizations o
                  left join lateral (
                    select m.user_id, u.display_name
                      from org_members m
                      join users u on u.id = m.user_id and u.deleted_at is null
                     where m.org_id = o.id and m.role = 'owner'
                     -- Oldest owner wins, matching detachOrgFromGroup's choice
                     -- of heir, so the two never disagree about who "the owner"
                     -- of an organisation is.
                     order by m.created_at, m.user_id limit 1) owner on true
                 where o.subscription_id = s.id and o.deleted_at is null),
               '[]'::json) as orgs
        from subscriptions s
       where s.owner_user_id = ${user.id}
       -- subscriptions has no created_at; updated_at is what groupIdsOwnedBy
       -- orders by, and matching it keeps the two listings in the same order.
       order by s.updated_at`;

    // Resolved per group rather than in the query above: the cap is an
    // ENTITLEMENT (`orgs.max_owned`), which comes from the cache-aside resolver
    // and not from a column, so a join here would answer with a stale or
    // override-blind number. null means unlimited, or an empty group with no
    // member org to resolve a plan through.
    //
    // A group closed to attach skips the resolver: its cap is the orgs it
    // already holds (an empty closed row reads 0), never the plan's.
    return Promise.all(
      rows.map(async ({ stripe_subscription_id, ...g }) => {
        const accepts_orgs = groupAcceptsOrgs({ ...g, stripe_subscription_id });
        // `orgs` holds the live organisations only, the count detach uses.
        const basis = await capacityBasis(g.id, g.plan_key, "orgs.max_owned");
        return {
          ...g,
          accepts_orgs,
          max_orgs: accepts_orgs ? await groupOrgLimit(g.id) : g.orgs.length,
          ride_out_available: rideOutAvailable(g.status, g.orgs.length, basis),
          next_attach_on_paid_place: accepts_orgs && nextAttachOnPaidPlace(g.orgs.length, basis),
        };
      }),
    );
  });
}
