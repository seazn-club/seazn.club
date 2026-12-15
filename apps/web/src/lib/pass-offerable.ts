// lib/pass-offerable.ts — WHO is offered an Event Pass when a screen draws the buy offer for the viewer's own organisation (plan-billing-redesign
// PR 6 Task 11 for Plan & Billing, Task 12 for /pricing). One predicate, read by both, so the two never disagree about whether to show the button.
//
// The org's OWNER who is also the organisation's PAYER (not a guest in another organisation's billing group), with the pass ON SALE (A3). A
// covered organisation keeps its past purchases and loses only the offer; a non-owner member is never offered one. A guest owner is the owner
// of an org whose bill someone else pays: `role === "owner"` and not the payer.
import { sql } from "@/lib/db";
import { onSale } from "@/lib/on-sale";

export function canBuyPass(opts: { role: string | null; isPayer: boolean }): boolean {
  const isOwner = opts.role === "owner";
  const isGuestOwner = isOwner && !opts.isPayer;
  return isOwner && !isGuestOwner && onSale("event_pass");
}

/** Does `userId` pay this organisation's bill (own the subscription row the org is attached to)? An org with no subscription has no payer. */
export async function isOrgPayer(orgId: string, userId: string): Promise<boolean> {
  const [payer] = await sql<{ owner_user_id: string }[]>`
    select s.owner_user_id
    from organizations o
    join subscriptions s on s.id = o.subscription_id
    where o.id = ${orgId}`;
  return !!payer && payer.owner_user_id === userId;
}
