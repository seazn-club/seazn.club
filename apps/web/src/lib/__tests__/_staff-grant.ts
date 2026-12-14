// A staff grant for ONE organisation, the way /admin writes it: a row in `org_entitlement_overrides`, then the entitlement cache dropped.
//
// There is no plan above Pro any more (plan limits PR 5). A test that needs a power no self-serve plan holds (`api.write`, badge removal
// through `dashboard.branding`, an unlimited or a lower cap than Pro's) gets it here, on a Community or Pro organisation, and the sibling
// test for the plan without the grant sits beside it. The REASON names the test rig so a row left behind is recognisable.
import { sql } from "@/lib/db";
import { invalidateOrgEntitlements } from "@/lib/entitlements";

/** A boolean feature: `true` grants it, `false` withholds it, whatever the plan says. */
export async function grantStaffBool(orgId: string, featureKey: string, value: boolean): Promise<void> {
  await sql`
    insert into org_entitlement_overrides (org_id, feature_key, bool_value, int_value, reason)
    values (${orgId}, ${featureKey}, ${value}, null, 'test rig: staff grant')
    on conflict (org_id, feature_key) do update set bool_value = ${value}, int_value = null, expires_at = null`;
  await invalidateOrgEntitlements(orgId);
}

/** A numeric cap: an integer sets the cap, `null` is UNLIMITED (the explicit catalogue meaning of NULL on a cap). */
export async function grantStaffInt(orgId: string, featureKey: string, value: number | null): Promise<void> {
  await sql`
    insert into org_entitlement_overrides (org_id, feature_key, bool_value, int_value, reason)
    values (${orgId}, ${featureKey}, null, ${value}, 'test rig: staff grant')
    on conflict (org_id, feature_key) do update set bool_value = null, int_value = ${value}, expires_at = null`;
  await invalidateOrgEntitlements(orgId);
}
