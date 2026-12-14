// `api.write` is checked on EVERY keyed write, not only when the key is minted (plan limits PR 5, final review I1).
//
// No plan holds `api.write`: staff switch it on for one organisation (an `org_entitlement_overrides` row), and setting that row
// false or deleting it is the only way out. The mint refuses a Score or Manage key without the grant (usecases/api-keys.ts), but
// until the door checked it too, a key minted under the grant kept writing for ever after staff withdrew it, while the Settings
// API tab told the same organisation that Score and Manage were "On request". A running integration stops only because staff
// chose to stop it, and starts again on a re-grant: the keys are not revoked (owner ruling, final fix wave).
//
// DB-backed, through the REAL door (`requireOrgAuth`, `requireAuth`: `apiKeyAuth` behind them) and the real `/competitions`
// route handlers: real organisations, real keys minted by `createApiKey`, real overrides, the real entitlement cache.
// The expected answers are the entitlement rules' own: `hasFeature(org, "api.write")` is read beside every phase as the premise,
// and a write is refused exactly when it is false (never a typed table of phases beside the code under test).
//
// single-sport: the door reads the key's scope and the org's entitlement, never a sport.
import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { sql } from "@/lib/db";
import { PaymentRequiredError } from "@/lib/errors";
import { hasFeature, invalidateOrgEntitlements } from "@/lib/entitlements";
import { grantStaffBool } from "@/lib/__tests__/_staff-grant";
import { GET as listCompetitionsRoute, POST as createCompetitionRoute } from "@/app/api/v1/competitions/route";
import { createApiKey } from "@/server/usecases/api-keys";
import { seedOrg } from "@/server/usecases/__tests__/_seed";
import { hashApiKey, mintApiKeySecret, requireAuth, requireOrgAuth } from "../auth";
import { runV1Context } from "../context";

const HAS_DB = !!process.env.DATABASE_URL;

afterAll(async () => {
  if (!HAS_DB) return;
  const g = globalThis as { _sql?: { end(): Promise<void> } };
  const c = g._sql;
  g._sql = undefined;
  await c?.end();
});

const BASE = "https://test.local/api/v1";
const keyed = (secret: string, method: string, path: string, body?: unknown): Request =>
  new Request(`${BASE}${path}`, {
    method,
    headers: { authorization: `Bearer ${secret}`, "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

/** What the real door answers: `ok`, or the error it threw (a 402, a 403, ...). */
type Verdict = "ok" | { status: number; featureKey: string | null; message: string };

async function verdictOf(run: () => Promise<unknown>): Promise<Verdict> {
  try {
    await runV1Context(run);
    return "ok";
  } catch (err) {
    const e = err as { status?: number; message?: string };
    return {
      status: e.status ?? 0,
      featureKey: err instanceof PaymentRequiredError ? err.featureKey : null,
      message: e.message ?? String(err),
    };
  }
}

/** A keyed READ at the org-scoped door (GET /competitions: the route map reads the method and path only). */
const readDoor = (orgId: string, secret: string) =>
  verdictOf(() => requireOrgAuth(keyed(secret, "GET", "/competitions"), orgId, "read"));
/** A keyed `manage` WRITE at the org-less door (POST /competitions). */
const manageDoor = (secret: string) => verdictOf(() => requireAuth(keyed(secret, "POST", "/competitions", {}), "write"));
/** A keyed `score` WRITE at the org-scoped door (POST /divisions/:id/start). An unpinned key resolves no division, so any id will do. */
const scoreDoor = (orgId: string, secret: string) =>
  verdictOf(() => requireOrgAuth(keyed(secret, "POST", `/divisions/${randomUUID()}/start`, {}), orgId, "write"));

async function routeAnswer(res: Response): Promise<{ status: number; code: string | null }> {
  const body = (await res.json()) as { ok: boolean; error?: { code: string } };
  return { status: res.status, code: body.ok ? null : (body.error?.code ?? null) };
}
/** The real handlers. A POST with an invalid body is the probe for "past the auth door": the validator answers 400 VALIDATION. */
const routeRead = async (secret: string) => routeAnswer(await listCompetitionsRoute(keyed(secret, "GET", "/competitions")));
const routeWrite = async (secret: string) => routeAnswer(await createCompetitionRoute(keyed(secret, "POST", "/competitions", { name: "x" })));

/** A key row the way the product stored them before the scopes were renamed: `["write"]`, which the door reads as manage. */
async function legacyWriteKey(orgId: string): Promise<string> {
  const secret = mintApiKeySecret();
  await sql`
    insert into api_keys (org_id, name, key_hash, scopes)
    values (${orgId}, 'legacy write', ${hashApiKey(secret)}, ${sql.json(["write"] as never)})`;
  return secret;
}

async function dropGrant(orgId: string): Promise<void> {
  await sql`delete from org_entitlement_overrides where org_id = ${orgId} and feature_key = 'api.write'`;
  await invalidateOrgEntitlements(orgId);
}

interface Rig {
  orgId: string;
  read: string;
  score: string;
  manage: string;
  legacy: string;
}
/** A Pro org (which holds `api.access` and not `api.write`), the staff grant, and one key of every kind minted under it. */
async function rig(): Promise<Rig> {
  const { auth } = await seedOrg("pro");
  expect(await hasFeature(auth.orgId, "api.access"), "premise: Pro holds api.access").toBe(true);
  expect(await hasFeature(auth.orgId, "api.write"), "premise: and not api.write, until staff grant it").toBe(false);
  const read = (await createApiKey(auth, { name: "reader", scopes: ["read"] })).secret;
  await grantStaffBool(auth.orgId, "api.write", true);
  const score = (await createApiKey(auth, { name: "scoreboard", scopes: ["score"] })).secret;
  const manage = (await createApiKey(auth, { name: "manager", scopes: ["manage"] })).secret;
  return { orgId: auth.orgId, read, score, manage, legacy: await legacyWriteKey(auth.orgId) };
}

describe.skipIf(!HAS_DB)("a key's writes follow the organisation's api.write grant on every request", () => {
  it("grant, withdraw (false), re-grant, delete the row, re-grant: writes stop and resume on the SAME keys, reads never stop", async () => {
    const a = await rig();
    // A second organisation holds the grant throughout: a refusal for A must be A's own, never a global one.
    const b = await rig();
    let checked = 0;

    /** One phase: every write kind and every read kind, against the resolver's own answer for the org. */
    const phase = async (label: string, granted: boolean) => {
      expect(await hasFeature(a.orgId, "api.write"), `${label}: premise, the resolver's answer`).toBe(granted);
      const writes = {
        "manage key (POST /competitions)": await manageDoor(a.manage),
        "score key (POST /divisions/:id/start)": await scoreDoor(a.orgId, a.score),
        "legacy write key (POST /competitions)": await manageDoor(a.legacy),
      };
      for (const [what, verdict] of Object.entries(writes)) {
        if (granted) expect(verdict, `${label}: ${what} writes`).toBe("ok");
        else {
          expect(verdict, `${label}: ${what} is refused`).toMatchObject({ status: 402, featureKey: "api.write" });
          expect((verdict as { message: string }).message, `${label}: ${what} names the key`).toContain("api.write");
        }
        checked++;
      }
      // Reads keep working on every kind of key, granted or not: only the writes were ever the grant's.
      for (const [what, secret] of Object.entries({ read: a.read, score: a.score, manage: a.manage, legacy: a.legacy })) {
        expect(await readDoor(a.orgId, secret), `${label}: a ${what} key still reads`).toBe("ok");
        checked++;
      }
      // The real route handlers: a refused write answers the API's paywall shape, a granted one gets past the door to the validator.
      expect(await routeRead(a.manage), `${label}: GET /competitions with the manage key`).toEqual({ status: 200, code: null });
      checked++;
      expect(await routeWrite(a.manage), `${label}: POST /competitions with the manage key`).toEqual(
        granted ? { status: 400, code: "VALIDATION" } : { status: 402, code: "PAYMENT_REQUIRED" },
      );
      checked++;
      // The other organisation never noticed.
      expect(await manageDoor(b.manage), `${label}: the other organisation's manage key`).toBe("ok");
      checked++;
    };

    await phase("granted", true);
    await grantStaffBool(a.orgId, "api.write", false);
    await phase("withdrawn (override false)", false);
    await grantStaffBool(a.orgId, "api.write", true);
    await phase("re-granted", true);
    await dropGrant(a.orgId);
    await phase("withdrawn (override row deleted)", false);
    await grantStaffBool(a.orgId, "api.write", true);
    await phase("re-granted again", true);

    console.info(`api.write on every keyed request: ${checked} checks`);
    expect(checked, "anti-vacuity: 5 phases x (3 writes + 4 reads + 2 routes + 1 other org)").toBe(50);
  }, 120_000);

  it("a read-only key's write is refused for its SCOPE (403), withdrawn or not: the 402 is never the answer to a key that could not write at all", async () => {
    const a = await rig();
    const asked = async (label: string) => {
      const verdict = await manageDoor(a.read);
      expect(verdict, `${label}: a read key posting`).toMatchObject({ status: 403 });
      expect((verdict as { message: string }).message).toContain("limited to 'read'");
    };
    await asked("granted");
    await grantStaffBool(a.orgId, "api.write", false);
    await asked("withdrawn");
  }, 60_000);
});
