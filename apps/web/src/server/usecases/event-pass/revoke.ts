import "server-only";
// A pass whose money went back (design 2026-12-06 §4): a full refund, or a dispute the platform lost. The pass, what is left of its credits on
// both ledgers and whatever the caller writes about it go in ONE transaction, and the payment is remembered, so that no later copy of its purchase
// event brings any of it back (`insertEventPass` asks).
//
// Imports both credit ledgers, so it stays out of the folder's index: they import ./credits, and the scoring path imports the index.
import { lockWallet, takeBackPackPassGrant } from "@/lib/credits";
import { sql, type Tx } from "@/lib/db";
import { lockOrg } from "@/server/usecases/stream-credits";
import { rememberReversal } from "./payment";

export interface RevokedPass {
  org_id: string;
  competition_id: string;
}

/** Does this database already know the payment as a pass's: by the pass, or by the credits it gave when the pass itself is gone? */
export async function knownPassPayment(paymentIntent: string): Promise<boolean> {
  const [row] = await sql<{ known: boolean }[]>`
    select exists (select 1 from competition_passes where stripe_payment_intent = ${paymentIntent})
        or exists (select 1 from ai_credit_ledger where idempotency_key = ${`pass_grant:${paymentIntent}`}) as known`;
  return row!.known;
}

/**
 * Take back the pass this payment bought. Null when no pass has this payment: it was taken back before, or the purchase has not been recorded yet
 * (Stripe does not promise the order). The payment is remembered in every case, so the caller makes sure that it was a pass's
 * (lib/billing.ts `revokePassForReversedPayment`,
 * billing-events/unrecorded-pass.ts).
 *
 * `inRevoke` is the caller's write that must exist exactly when the pass goes (the owner's notice): it runs only when a pass was deleted, and a
 * throw from it undoes everything here.
 *
 * Nothing here says how many credits go. The pass row is deleted first, so the ledgers' own locks find the pass over and expire what is left of it:
 * never more than that, and never a bought credit. Only a grant from before the pass had its own bucket needs working out
 * (`takeBackPackPassGrant`, AI credits; the Seazn credits of such a grant stay with the buyer, owner ruling 2026-09-29).
 */
export async function revokePassForPayment(
  paymentIntent: string,
  opts: { inRevoke?: (tx: Tx, revoked: RevokedPass) => Promise<void> } = {},
): Promise<RevokedPass | null> {
  return sql.begin(async (tx) => {
    await rememberReversal(tx, paymentIntent);
    const [pass] = await tx<RevokedPass[]>`
      delete from competition_passes where stripe_payment_intent = ${paymentIntent} returning org_id, competition_id`;
    if (pass && opts.inRevoke) await opts.inRevoke(tx, pass);
    // Every wallet that ever held this pass's credits (they move when an organisation joins or leaves a shared bill), in one order, so two
    // refunds cannot wait for each other. A grant from before the pass had its own bucket sits in `pack` and names no pass, so it is not in
    // this list: `takeBackPackPassGrant` finds its wallet and locks it itself, after these. Such a pass has no credits in a pass bucket, so
    // there is no other wallet here to order it against (C3's review found the old `pass_grant`/`pack` arm of this query redundant; C4 removed it).
    const wallets = await tx<{ wallet_id: string }[]>`
      select distinct wallet_id from ai_credit_ledger
       where pass_competition_id = ${pass?.competition_id ?? null}
       order by wallet_id`;
    for (const w of wallets) await lockWallet(tx, w.wallet_id);
    await takeBackPackPassGrant(tx, paymentIntent);
    if (pass) await lockOrg(tx, pass.org_id);
    return pass ?? null;
  });
}
