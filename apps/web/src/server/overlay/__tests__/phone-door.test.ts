// Stage A, plan Task 3: the PHONE's door into the overlay, driven through the REAL page, the REAL JSON route and the REAL
// realtime-token route against a REAL private fixture and REAL stream-code rows (Review Focus 3).
//
// The phone draws the overlay page into its own video, so a private competition's match must still render on it: the
// phone key (phone-overlay-key.ts) reads one fixture's page, its JSON and its realtime token while its code is active.
// What it must NOT open: a private fixture to the OBS key or to no key; any fixture but its own; anything once its code
// has ended. Expected outcomes come from that rule, never from the access module.
//
// A phone key is a credential: it is held in locals and compared as booleans or reduced to statuses, never put in an
// assertion message or a printed value.
//
// Real Postgres required; skipped without DATABASE_URL.
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createHash, randomBytes } from "node:crypto";
import type { ReactElement } from "react";

vi.mock("next/cache", () => ({
  unstable_cache: (fn: (...args: unknown[]) => unknown) => fn,
  revalidateTag: vi.fn(),
  revalidatePath: vi.fn(),
}));
const seams = vi.hoisted(() => ({ throwPhoneCheck: false, mint: vi.fn(async (fixtureId: string) => `token:${fixtureId}`) }));
vi.mock("@/lib/realtime", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/realtime")>()),
  mintPublicFixtureToken: (fixtureId: string) => seams.mint(fixtureId),
}));
vi.mock("@/server/overlay/phone-overlay-key", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/overlay/phone-overlay-key")>();
  return {
    ...actual,
    phoneKeyReadsFixture: (...a: Parameters<typeof actual.phoneKeyReadsFixture>) => {
      if (seams.throwPhoneCheck) throw new Error("db down while checking the phone key");
      return actual.phoneKeyReadsFixture(...a);
    },
  };
});
vi.mock("@/lib/auth", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/auth")>()),
  getCurrentUser: async () => null,
}));

import { sql } from "@/lib/db";
import { log } from "@/server/logger";
import { OVERLAY_REALTIME_PURPOSE, overlayPollPath, realtimeTokenPath } from "@/components/public-site/live-score-data";
import { insertStreamCode, wipeStreamCodeTok } from "@/server/relay/secret-columns";
import { rigUser } from "@/server/relay/__tests__/_session-rig";
import { overlayKeyFor } from "@/server/overlay/overlay-key";
import { phoneOverlayKeyFor } from "@/server/overlay/phone-overlay-key";
import { GET as OVERLAY_ROUTE } from "@/app/api/v1/public/fixtures/[id]/overlay/route";
import { GET as TOKEN_ROUTE } from "@/app/api/v1/public/fixtures/[id]/realtime-token/route";
import OverlayPage from "@/app/overlay/fixtures/[fixtureId]/page";
import { ensureRelaySecret, seedOverlayRig, type OverlayRig } from "./_relay-overlay-rig";

const HAS_DB = !!process.env.DATABASE_URL;
const NOT_FOUND = "NEXT_HTTP_ERROR_FALLBACK;404";

let restoreSecret: () => void = () => {};
let priv: OverlayRig;
let pub: OverlayRig;
let userId: string;
beforeAll(async () => {
  if (!HAS_DB) return;
  restoreSecret = ensureRelaySecret();
  priv = await seedOverlayRig("private");
  pub = await seedOverlayRig("public");
  userId = await rigUser();
});
afterAll(async () => {
  restoreSecret();
  if (!HAS_DB) return;
  const g = globalThis as { _sql?: { end(): Promise<void> } };
  const c = g._sql;
  g._sql = undefined;
  await c?.end();
});

/** An ACTIVE match stream code on the fixture (any earlier one is reissued first: one active code per fixture), and the
 *  phone key derived from it. */
async function phoneKeyFor(rig: OverlayRig, fixtureId: string): Promise<{ key: string; codeId: string }> {
  const live = await sql<{ id: string }[]>`select id from fixture_stream_codes where fixture_id = ${fixtureId} and ended_at is null`;
  for (const { id } of live) await sql.begin((tx) => wipeStreamCodeTok(tx, id, "reissued", userId));
  const code = Array.from(randomBytes(12), (b) => "0123456789abcdefghjkmnpqrstvwxyz"[b % 32]).join("");
  const { id } = await sql.begin((tx) =>
    insertStreamCode(tx, {
      orgId: rig.orgId, fixtureId, code, tokHash: createHash("sha256").update(randomBytes(16)).digest("hex"),
      tokEnc: Buffer.from("sealed-in-test"), issuedBy: userId,
    }),
  );
  return { key: phoneOverlayKeyFor({ kind: "code", streamCodeId: id })!, codeId: id };
}

async function pageStatus(fixtureId: string, query: Record<string, string>): Promise<200 | 404> {
  try {
    (await OverlayPage({ params: Promise.resolve({ fixtureId }), searchParams: Promise.resolve(query) })) as ReactElement;
    return 200;
  } catch (err) {
    if ((err as { digest?: string }).digest === NOT_FOUND) return 404;
    throw err;
  }
}
const phoneQuery = (key: string) => ({ style: "classic", host: "phone", key });

let ip = 0;
const readStatus = async (fixtureId: string, search: string): Promise<number> =>
  (await OVERLAY_ROUTE(new Request(`https://test.local${overlayPollPath(fixtureId)}${search}`, { headers: { "x-forwarded-for": `10.8.0.${++ip % 250}` } }), {
    params: Promise.resolve({ id: fixtureId }),
  })).status;
const tokenStatus = async (fixtureId: string, key: string | undefined): Promise<number> =>
  (await TOKEN_ROUTE(
    new Request(`https://test.local${realtimeTokenPath(fixtureId, OVERLAY_REALTIME_PURPOSE, key)}`, { headers: { "x-forwarded-for": `10.7.0.${++ip % 250}` } }),
    { params: Promise.resolve({ id: fixtureId }) },
  )).status;

describe.skipIf(!HAS_DB)("the phone's door into a private fixture's overlay", () => {
  it("phone key serves a private fixture's page / read / token", async () => {
    const { key } = await phoneKeyFor(priv, priv.fixtureId);
    expect(await pageStatus(priv.fixtureId, {}), "premise: no key, the private page 404s").toBe(404);
    expect(await pageStatus(priv.fixtureId, phoneQuery(key))).toBe(200);
    expect(await readStatus(priv.fixtureId, ""), "premise: the public read of a private fixture 404s").toBe(404);
    expect(await readStatus(priv.fixtureId, `?host=phone&key=${encodeURIComponent(key)}`)).toBe(200);
    expect(await tokenStatus(priv.fixtureId, undefined), "premise: no key, no token").toBe(403);
    expect(await tokenStatus(priv.fixtureId, key)).toBe(200);
  });

  it("OBS key and no key still 404 a private fixture", async () => {
    const obs = overlayKeyFor(priv.fixtureId)!;
    expect(await pageStatus(priv.fixtureId, { style: "classic" })).toBe(404);
    expect(await pageStatus(priv.fixtureId, { style: "classic", key: obs })).toBe(404);
    expect(await pageStatus(priv.fixtureId, { style: "classic", host: "phone", key: obs }), "the OBS key under host=phone").toBe(404);
    expect(await readStatus(priv.fixtureId, `?key=${encodeURIComponent(obs)}`)).toBe(404);
    expect(await readStatus(priv.fixtureId, `?host=phone&key=${encodeURIComponent(obs)}`)).toBe(404);
    expect(await tokenStatus(priv.fixtureId, obs), "OBS key: the public gate still refuses a private fixture").toBe(403);
  });

  it("phone key for another fixture 404s", async () => {
    const mine = await phoneKeyFor(priv, priv.fixtureId);
    await phoneKeyFor(priv, priv.otherFixtureId);
    expect(await pageStatus(priv.otherFixtureId, phoneQuery(mine.key))).toBe(404);
    expect(await readStatus(priv.otherFixtureId, `?host=phone&key=${encodeURIComponent(mine.key)}`)).toBe(404);
    expect(await tokenStatus(priv.otherFixtureId, mine.key)).toBe(403);
    expect(await pageStatus(priv.fixtureId, phoneQuery(mine.key)), "its own still reads").toBe(200);
  });

  it("an ended code's key reads nothing, and the key without host=phone opens no private page", async () => {
    const { key, codeId } = await phoneKeyFor(priv, priv.fixtureId);
    expect(await pageStatus(priv.fixtureId, { style: "classic", key }), "key alone is not the phone door").toBe(404);
    await sql.begin((tx) => wipeStreamCodeTok(tx, codeId, "reissued", userId));
    expect(await pageStatus(priv.fixtureId, phoneQuery(key))).toBe(404);
    expect(await readStatus(priv.fixtureId, `?host=phone&key=${encodeURIComponent(key)}`)).toBe(404);
    expect(await tokenStatus(priv.fixtureId, key)).toBe(403);
  });

  it("a bad phone key on a PUBLIC fixture is judged as the public request it is; a good one renders", async () => {
    expect(await pageStatus(pub.fixtureId, phoneQuery("not-a-key"))).toBe(200);
    expect(await readStatus(pub.fixtureId, "?host=phone&key=not-a-key")).toBe(200);
    const { key } = await phoneKeyFor(pub, pub.fixtureId);
    expect(await pageStatus(pub.fixtureId, phoneQuery(key))).toBe(200);
  });

  it("a throwing phone check answers the public read, not 500", async () => {
    const { key } = await phoneKeyFor(pub, pub.fixtureId);
    const logged = vi.spyOn(log, "error").mockImplementation(() => undefined);
    seams.throwPhoneCheck = true;
    try {
      expect(await readStatus(pub.fixtureId, `?host=phone&key=${encodeURIComponent(key)}`), "public fixture: the public read").toBe(200);
      expect(await readStatus(priv.fixtureId, `?host=phone&key=${encodeURIComponent(key)}`), "private fixture: the public 404, not a 500").toBe(404);
      expect(logged, "the failure is logged").toHaveBeenCalled();
      expect(JSON.stringify(logged.mock.calls).includes(key), "the log never carries the key").toBe(false);
    } finally {
      seams.throwPhoneCheck = false;
      logged.mockRestore();
    }
  });

  it("the entitlement gate still applies to the phone's page and token", async () => {
    const { key } = await phoneKeyFor(priv, priv.fixtureId);
    await sql`update org_entitlement_overrides set bool_value = false where org_id = ${priv.orgId} and feature_key = 'streaming.overlay'`;
    const { invalidateOrgEntitlements } = await import("@/lib/entitlements");
    await invalidateOrgEntitlements(priv.orgId);
    try {
      expect(await pageStatus(priv.fixtureId, phoneQuery(key))).toBe(404);
      expect(await tokenStatus(priv.fixtureId, key)).toBe(403);
    } finally {
      await sql`update org_entitlement_overrides set bool_value = true where org_id = ${priv.orgId} and feature_key = 'streaming.overlay'`;
      await invalidateOrgEntitlements(priv.orgId);
    }
  });
});
