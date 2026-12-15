import "server-only";
import { sql } from "@/lib/db";
import {
  capacityBasis,
  groupOrgLimit,
  nextAttachOnPaidPlace,
  purchasedCapacity,
  rideOutAvailable,
} from "@/lib/billing-group";
import { LIVE_SUBSCRIPTION_STATUSES, groupAcceptsOrgs } from "@/lib/subscription-status";
import type { ViewGroup } from "@/lib/billing-group-view";

/**
 * The listing's row, as `GET /api/billing/groups` answers it and as the billing page's "Who's on this bill" section reads it
 * (plan-billing-redesign PR 6, Task 10): the panel's `ViewGroup` plus the three period fields the wire payload also carries.
 */
export type PayerGroup = ViewGroup & {
  current_period_end: string | null;
  cancel_at_period_end: boolean;
  trial_end: string | null;
  /**
   * The resolver's admission cap is BELOW what the bill holds: dunning past its grace, a never-paid first invoice, an expired trial, a
   * suspended organisation. It means "an organisation cannot be added right now", never "you bought less than you thought". This is the
   * Add-ons tab's `capReduced` (that page is gone; the billing page draws the notice in its section), read from the same two numbers:
   * what the bill bought (`purchasedCapacity`) against what the resolver admits (`groupOrgLimit`). A boolean, not a second figure: two
   * caps on one screen is the confusion the tab was shaped to avoid.
   */
  cap_reduced: boolean;
};

/**
 * The billing groups a user PAYS for, with the organisations in each and the resolved caps. This is the query `GET /api/billing/groups`
 * ran inline, moved here verbatim so the route and the billing page's server-rendered organisation numbers read ONE listing: the route's
 * contract is unchanged (its own header says what each field means and why it is payer-gated).
 */
export async function listPayerGroups(userId: string): Promise<PayerGroup[]> {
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
        owners: { id: string; name: string | null }[];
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
                        -- The org's OLDEST OWNER MEMBER. A payer can only hand
                        -- the bill to someone who owns an organisation in it
                        -- (the candidate list is the owners key below, not this).
                        -- Name only, never email: the payer funds these orgs,
                        -- which is not a reason to hand them contact details.
                        'owner_user_id', owner.user_id, 'owner_name', owner.display_name,
                        -- EVERY owner member, oldest first: the Team tab's role
                        -- select makes an Owner as well as Transfer ownership
                        -- does, and each of them can receive the bill. The pair
                        -- above is only the oldest (the heir), which for a club
                        -- its payer created is the payer, who cannot be handed
                        -- their own bill: with it alone a second owner never
                        -- appeared as a candidate.
                        'owners', coalesce((
                          select json_agg(json_build_object('id', om.user_id, 'name', ou.display_name)
                                          order by om.created_at, om.user_id)
                            from org_members om
                            join users ou on ou.id = om.user_id and ou.deleted_at is null
                           where om.org_id = o.id and om.role = 'owner'),
                          '[]'::json))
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
     where s.owner_user_id = ${userId}
     -- subscriptions has no created_at; updated_at is what groupIdsOwnedBy
     -- orders by, and matching it keeps the two listings in the same order.
     order by s.updated_at`;

  // Resolved per group rather than in the query above: the cap is an
  // ENTITLEMENT (`orgs.max_owned`), which comes from the cache-aside resolver
  // and not from a column, so a join here would answer with a stale or
  // override-blind number. null means unlimited, or an empty group with no
  // member org to resolve a plan through.
  //
  // A group closed to attach reports the orgs it already holds as its cap (an
  // empty closed row reads 0), never the plan's.
  return Promise.all(
    rows.map(async ({ stripe_subscription_id, ...g }) => {
      const accepts_orgs = groupAcceptsOrgs({ ...g, stripe_subscription_id });
      // `orgs` holds the live organisations only, the count detach uses.
      const basis = await capacityBasis(g.id, g.plan_key, "orgs.max_owned");
      // The resolver's admission cap: it is `max_orgs` for a bill that takes organisations, and it is what `cap_reduced` weighs against the
      // purchased capacity for every bill (a closed one still reports a reduced cap, as the Add-ons tab did).
      const admissionCap = await groupOrgLimit(g.id);
      const purchased = purchasedCapacity(basis);
      return {
        ...g,
        accepts_orgs,
        max_orgs: accepts_orgs ? admissionCap : g.orgs.length,
        // A null ADMISSION cap is unlimited: the resolver being more generous than the receipt is not a reduction. A null PURCHASED cap is
        // unlimited too, and a finite admission cap below it is a reduction (a staff NULL override on a suspended group).
        cap_reduced: admissionCap !== null && (purchased === null || admissionCap < purchased),
        ride_out_available: rideOutAvailable(g.status, g.orgs.length, basis),
        next_attach_on_paid_place: accepts_orgs && nextAttachOnPaidPlace(g.orgs.length, basis),
      };
    }),
  );
}
