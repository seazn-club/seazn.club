import "server-only";
import { sql } from "@/lib/db";

// Size-pack one-time add-on (design/v17-pricing-entitlements/SPEC-2 §3/§11.3, v17 Phase 3 Task 3b): a one-time purchase that
// lifted ONE competition's `entrants.per_division.max` by `delta_each`. It is no longer sold: the checkout, the staff catalog
// editor and the price lookup are gone. What stays is the one read the FULFILMENT limb needs (`billing-events/checkout.ts`): a
// purchase that was opened before the change and completes after it is still granted, once, from the snapshot the session
// carries or, failing that, from this catalog row. The `size_pack_catalog` table and every `org_addons` row stay until the
// contract migration.

/** One catalog row (size_pack_catalog, V325). `feature_key`/`delta_each` are OUR fields (never sent to Stripe) — the webhook
 *  snapshots them into the org_addons row it grants. */
export interface SizePackCatalogRow {
  key: string;
  label: string;
  feature_key: string;
  delta_each: number;
  stripe_lookup_key: string;
  active: boolean;
  created_at: string;
  updated_at: string;
}

/** One catalog row by key, or null when absent. */
export async function getSizePack(key: string): Promise<SizePackCatalogRow | null> {
  const [row] = await sql<SizePackCatalogRow[]>`
    select key, label, feature_key, delta_each, stripe_lookup_key, active, created_at, updated_at
      from size_pack_catalog where key = ${key}`;
  return row ?? null;
}
