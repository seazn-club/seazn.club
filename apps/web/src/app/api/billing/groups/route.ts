import { requireUser } from "@/lib/auth";
import { handler } from "@/lib/http";
import { listPayerGroups } from "@/server/usecases/billing-groups-list";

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
 * Each organisation in a group carries `owners`: EVERY member whose role is owner, oldest first (`id` and `name`). That is the list the
 * hand-over dialog offers as recipients, so an owner set on an organisation's Team tab is offered as well as its first owner.
 * `owner_user_id` / `owner_name` on the organisation stay its OLDEST owner (the heir, as detachOrgFromGroup picks one), not a recipient list.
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
 *
 * `cap_reduced` is true when the resolver's admission cap is below what the bill bought (dunning past grace, an unpaid first invoice,
 * an expired trial, a suspended organisation): an organisation cannot be added right now. The billing page reads it for its notice; the
 * panel ignores it.
 */
export async function GET() {
  return handler(async () => {
    const user = await requireUser();
    // The query and the per-group cap resolution live in `listPayerGroups`, so the billing page's server-rendered organisation numbers
    // read the same listing this route answers with.
    return listPayerGroups(user.id);
  });
}
