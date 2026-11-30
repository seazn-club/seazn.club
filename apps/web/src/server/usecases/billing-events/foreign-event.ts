import "server-only";
// Stripe event processing: the screen for events this deployment acknowledges and leaves alone (see ./index.ts).
//
// stg 2026-11-30: staging and local dev share one Stripe test account, and Stripe delivers every event in an account to
// every endpoint on it. A developer's test purchase reached staging, named an org staging's database does not have, and
// raised 23503 in recordPurchase; the webhook answered 500 and Stripe retried for three days. The webhook route runs
// this screen BEFORE the claim (runEvent), so a foreign event writes nothing at all, not even its ledger row: one guard
// at the seam, covering every handler that writes by org (credits, packs, passes, subscriptions, invoices, Connect).
import type Stripe from "stripe";
import { sql } from "@/lib/db";
import { SEAZN_ENV_KEY, seaznEnvName } from "@/lib/stripe-env";

/** Why an event is not this deployment's to process. */
export type ForeignEvent =
  /** Its object carries another deployment's `seazn_env` tag. */
  | { kind: "other_env"; eventEnv: string; here: string }
  /** It names an org this database does not have. Orgs are never hard-deleted in app code, so in production this can
   *  only be an object minted against another database (or one rebuilt since). */
  | { kind: "unknown_org"; orgId: string };

export interface ScreenDeps {
  /** This deployment's environment name. */
  here: string;
  /** Whether this database has the org. Must THROW when it cannot tell: a lookup failure is a 5xx and a retry, never
   *  an unknown org. */
  orgExists(orgId: string): Promise<boolean>;
}

type Metadata = Record<string, string | null | undefined> | null | undefined;

/** The metadata the web stamps, wherever Stripe carries it on this event's object. An invoice carries none of its
 *  own: Stripe copies the subscription's metadata onto `parent.subscription_details.metadata`. */
function metadataOf(event: Stripe.Event): Metadata[] {
  const obj = event.data.object as {
    metadata?: Metadata;
    parent?: { subscription_details?: { metadata?: Metadata } | null } | null;
  };
  return [obj.metadata, obj.parent?.subscription_details?.metadata];
}

/** The keys an org is named under: `org_id` everywhere, `target_org_id` on a size pack. */
const ORG_KEYS = ["org_id", "target_org_id"] as const;

function present(v: string | null | undefined): string | null {
  const t = v?.trim();
  return t ? t : null;
}

/**
 * Null when this deployment should process the event as it always has; otherwise why not. The environment comes
 * first and needs no database. An untagged event (an older object, or one made outside the web) is judged on its
 * orgs alone, and an event naming no org passes untouched.
 */
export async function screenForeignEvent(event: Stripe.Event, deps: ScreenDeps): Promise<ForeignEvent | null> {
  const metadata = metadataOf(event);
  const eventEnv = metadata.map((m) => present(m?.[SEAZN_ENV_KEY])).find((v) => v !== null);
  if (eventEnv && eventEnv !== deps.here) return { kind: "other_env", eventEnv, here: deps.here };
  const orgIds = new Set(metadata.flatMap((m) => ORG_KEYS.map((k) => present(m?.[k]))).filter((v) => v !== null));
  for (const orgId of orgIds) {
    if (!(await deps.orgExists(orgId))) return { kind: "unknown_org", orgId };
  }
  return null;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** organizations.id is a uuid: anything else names no org here, and is answered without a query that would throw. */
async function orgExists(orgId: string): Promise<boolean> {
  if (!UUID.test(orgId)) return false;
  const [row] = await sql<{ present: boolean }[]>`
    select exists(select 1 from organizations where id = ${orgId}) as present`;
  return row!.present;
}

/** The screen as the webhook route runs it: this deployment's name and this database. */
export function screenEvent(event: Stripe.Event): Promise<ForeignEvent | null> {
  return screenForeignEvent(event, { here: seaznEnvName(), orgExists });
}
