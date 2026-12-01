// The sponsor-airtime specs' shared seed (`sponsor-airtime.spec.ts`, `sponsor-airtime-emitter.spec.ts`). NOT a spec: a spec
// file cannot be imported from another without registering its tests twice.
import { randomBytes } from "node:crypto";
import { expect, type Page } from "@playwright/test";
import { TAG, addEntrantsViaApi, apiJson, createStageAndGenerate, withDb } from "../helpers";
import { signInAs } from "../overlay-kit";

/** A fresh Pro org (parallel-safe: the shared Pro org is never touched), signed in on `page`, with one generic fixture. */
export async function seedOrgWithFixture(page: Page): Promise<{ orgId: string; userId: string; fixtureId: string; tag: string }> {
  const tag = `${TAG}-${randomBytes(4).toString("hex")}`;
  const email = `delivered+airtime-${tag}@resend.dev`;
  const { orgId, userId } = await withDb(async (sql) => {
    const [{ id: uid }] = await sql<{ id: string }[]>`
      insert into users (email, display_name, email_verified) values (${email}, ${"Airtime Owner " + tag}, true) returning id`;
    const [{ id: oid }] = await sql<{ id: string }[]>`
      insert into organizations (name, slug, status, created_by) values (${"Airtime " + tag}, ${`airtime-${tag}`}, 'active', ${uid}) returning id`;
    await sql`insert into org_members (org_id, user_id, role) values (${oid}, ${uid}, 'owner')`;
    const [{ id: subId }] = await sql<{ id: string }[]>`
      insert into subscriptions (owner_user_id, plan_key, status) values (${uid}, 'pro', 'active') returning id`;
    await sql`update organizations set subscription_id = ${subId} where id = ${oid}`;
    return { orgId: oid, userId: uid };
  });
  await signInAs(page, email);
  const comp = await apiJson<{ id: string }>(page.request, "/api/v1/competitions", "POST", {
    ends_on: "2030-12-31", name: `Airtime ${tag}`, visibility: "private",
  });
  expect(comp.status, JSON.stringify(comp.error)).toBeLessThan(300);
  const div = await apiJson<{ id: string }>(page.request, `/api/v1/competitions/${comp.data!.id}/divisions`, "POST", {
    name: "Open", sport_key: "generic", variant_key: "score", config: { points: { w: 3, d: 1, l: 0 }, progressScore: false },
  });
  expect(div.status, JSON.stringify(div.error)).toBeLessThan(300);
  expect((await addEntrantsViaApi(page.request, div.data!.id, [`Asha ${tag}`, `Bala ${tag}`])).ids).toHaveLength(2);
  const { fixtureIds } = await createStageAndGenerate(page.request, div.data!.id);
  expect(fixtureIds.length, "premise: two entrants seat one fixture").toBe(1);
  return { orgId, userId, fixtureId: fixtureIds[0]!, tag };
}
