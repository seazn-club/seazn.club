// A pass buyer for the DB-backed tests that drive a real purchase: a fresh organisation, one competition, and the community
// subscription every organisation gets at creation (a raw `insert into organizations` does not make one, and without it the wallet is
// the organisation's own id and the billing-group paths are not the ones a customer takes).
import { randomUUID } from "node:crypto";
import { sql } from "@/lib/db";

export async function seedPassBuyer(label = "Pass Buyer"): Promise<{ orgId: string; compId: string }> {
  const suffix = randomUUID().slice(0, 8);
  const slug = label.toLowerCase().replace(/\s+/g, "-");
  const [{ id: orgId }] = await sql<{ id: string }[]>`
    insert into organizations (name, slug)
    values (${`${label} Org ${suffix}`}, ${`${slug}-org-${suffix}`}) returning id`;
  const [{ id: compId }] = await sql<{ id: string }[]>`
    insert into competitions (org_id, name, slug)
    values (${orgId}, ${`${label} Cup ${suffix}`}, ${`${slug}-cup-${suffix}`}) returning id`;
  await sql`
    with _owner as (
      insert into users (email, display_name, email_verified)
      values ('seedowner-' || gen_random_uuid() || '@test.local', 'Seed Owner', true)
      returning id
    ),
    _seed_sub as (
      insert into subscriptions (owner_user_id, plan_key, status)
      select coalesce(o.created_by, (select id from _owner)), 'community', 'active' from organizations o where o.id = ${orgId}
      returning id
    )
    update organizations set subscription_id = (select id from _seed_sub) where id = ${orgId}`;
  return { orgId, compId };
}
