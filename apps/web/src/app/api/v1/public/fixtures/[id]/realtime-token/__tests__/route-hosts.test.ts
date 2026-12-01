// Per-sport overlay T2 (C4, M17, I13): every overlay host earns its realtime token through the ONE decision
// (`overlayEarnsRealtime`, server/overlay/overlay-access.ts), and each is fed the EXACT URL the client's one mint builds
// (`realtimeTokenPath(fixtureId, OVERLAY_REALTIME_PURPOSE, key, relay)`, which `mintOverlayToken` calls) — never a query
// string typed here. Positive and negative per door:
//   phone       the phone key of an ACTIVE stream code (a private fixture included) + `streaming.overlay` → 200;
//               without `streaming.overlay`, or a code that ended → 403
//   browser     the OBS URL's signed key on a public fixture + `streaming.overlay` → 200; without it → 403
//   keyless     a browser page with no key: `realtime` on the org → 200 (C4: it subscribes), without → 403 (one read)
//   compositor  a composed session's `sid` + `st` for THIS fixture + `streaming.overlay` → 200; a tampered `st`, a session
//               on another fixture, or the org without `streaming.overlay` → 403
// Real route, real key modules, real relay tokens and real entitlement reads on Postgres; the JWT mint is a spy (who may
// mint is under test, not the signature). Skipped without DATABASE_URL.
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createHash, randomBytes } from "node:crypto";

vi.mock("next/cache", () => ({
  unstable_cache: (fn: (...args: unknown[]) => unknown) => fn,
  revalidateTag: vi.fn(),
}));
const seams = vi.hoisted(() => ({ mint: vi.fn(async (fixtureId: string) => `token:${fixtureId}`) }));
vi.mock("@/lib/realtime", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/realtime")>()),
  mintPublicFixtureToken: (fixtureId: string) => seams.mint(fixtureId),
}));
vi.mock("@/lib/auth", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/auth")>()),
  getCurrentUser: async () => null,
}));

import { sql } from "@/lib/db";
import { invalidateOrgEntitlements } from "@/lib/entitlements";
import { OVERLAY_REALTIME_PURPOSE, realtimeTokenPath } from "@/components/public-site/live-score-data";
import { overlayKeyFor } from "@/server/overlay/overlay-key";
import { phoneOverlayKeyFor } from "@/server/overlay/phone-overlay-key";
import { insertStreamCode, wipeStreamCodeTok } from "@/server/relay/secret-columns";
import { rigUser } from "@/server/relay/__tests__/_session-rig";
import {
  endRelaySessions,
  ensureRelaySecret,
  relaySession,
  relayToken,
  seedOverlayRig,
  type OverlayRig,
} from "@/server/overlay/__tests__/_relay-overlay-rig";
import { GET } from "../route";

const HAS_DB = !!process.env.DATABASE_URL;

async function entitle(orgId: string, flags: { overlay: boolean; realtime: boolean }): Promise<void> {
  for (const [key, value] of [["streaming.overlay", flags.overlay], ["realtime", flags.realtime]] as const) {
    await sql`insert into org_entitlement_overrides (org_id, feature_key, bool_value, reason)
              values (${orgId}, ${key}, ${value}, 't2 route-hosts')
              on conflict (org_id, feature_key) do update set bool_value = ${value}`;
  }
  await invalidateOrgEntitlements(orgId);
}

async function phoneKey(rig: OverlayRig): Promise<{ key: string; codeId: string }> {
  const { id: codeId } = await sql.begin(async (tx) =>
    insertStreamCode(tx, {
      orgId: rig.orgId,
      fixtureId: rig.fixtureId,
      code: Array.from(randomBytes(12), (b) => "0123456789abcdefghjkmnpqrstvwxyz"[b % 32]).join(""),
      tokHash: createHash("sha256").update(randomBytes(16)).digest("hex"),
      tokEnc: Buffer.from("sealed-in-test"),
      issuedBy: await rigUser(),
    }),
  );
  const key = phoneOverlayKeyFor({ kind: "code", streamCodeId: codeId });
  expect(key, "premise: the server can sign a phone key").not.toBeNull();
  return { key: key!, codeId };
}

/** The status the route answers for the URL the client's one mint builds, and whether it minted. */
async function ask(fixtureId: string, key?: string, relay?: { sid: string; st: string }): Promise<number> {
  seams.mint.mockClear();
  const path = realtimeTokenPath(fixtureId, OVERLAY_REALTIME_PURPOSE, key, relay);
  const res = await GET(new Request(`http://app.test${path}`, { headers: { "x-forwarded-for": `10.2.${Math.floor(Math.random() * 250)}.9` } }), {
    params: Promise.resolve({ id: fixtureId }),
  });
  expect(seams.mint.mock.calls.length, `minted iff 200 (${res.status})`).toBe(res.status === 200 ? 1 : 0);
  return res.status;
}

/** A bad token that LOOKS right: its first character changed. */
const tampered = (t: string): string => (t[0] === "A" ? "B" : "A") + t.slice(1);

let restoreSecret: () => void = () => {};
beforeAll(() => {
  restoreSecret = ensureRelaySecret();
});
beforeEach(() => {
  seams.mint.mockClear();
});
afterAll(async () => {
  restoreSecret();
  if (!HAS_DB) return;
  await endRelaySessions();
  const g = globalThis as { _sql?: { end(): Promise<void> } };
  const client = g._sql;
  g._sql = undefined;
  await client?.end();
});

describe.skipIf(!HAS_DB)("realtime-token: every overlay host's door (per-sport overlay T2)", () => {
  let doors = 0;

  it("phone: an active code's key mints on a PRIVATE fixture; without streaming.overlay, or after the code ended, 403", async () => {
    const rig = await seedOverlayRig("private");
    await entitle(rig.orgId, { overlay: true, realtime: false });
    const { key, codeId } = await phoneKey(rig);
    expect(await ask(rig.fixtureId, key)).toBe(200);
    expect(await ask(rig.otherFixtureId, key), "the key is bound to its code's fixture").toBe(403);
    await entitle(rig.orgId, { overlay: false, realtime: false });
    expect(await ask(rig.fixtureId, key), "the org without streaming.overlay").toBe(403);
    await entitle(rig.orgId, { overlay: true, realtime: false });
    // The relay's own end-and-wipe (V430: an ended row holds no envelope) — never SQL typed here: the sealed column is named
    // only inside server/relay/** (enc-boundary.test.ts, r3).
    await sql.begin((tx) => wipeStreamCodeTok(tx, codeId, "expired", null));
    expect(await ask(rig.fixtureId, key), "a code that ended earns nothing").toBe(403);
    doors += 1;
  });

  it("browser with key: the OBS URL's signed key mints on a public fixture; without streaming.overlay, 403", async () => {
    const rig = await seedOverlayRig("public");
    await entitle(rig.orgId, { overlay: true, realtime: false });
    const key = overlayKeyFor(rig.fixtureId);
    expect(key, "premise: the server can sign an overlay key").not.toBeNull();
    expect(await ask(rig.fixtureId, key!)).toBe(200);
    expect(await ask(rig.fixtureId, tampered(key!)), "a tampered key").toBe(403);
    await entitle(rig.orgId, { overlay: false, realtime: false });
    expect(await ask(rig.fixtureId, key!), "the org without streaming.overlay").toBe(403);
    doors += 1;
  });

  it("browser keyless: subscribes on an org with realtime (C4), refused without it", async () => {
    const rig = await seedOverlayRig("public");
    await entitle(rig.orgId, { overlay: true, realtime: true });
    expect(await ask(rig.fixtureId), "keyless with realtime").toBe(200);
    await entitle(rig.orgId, { overlay: true, realtime: false });
    expect(await ask(rig.fixtureId), "keyless without realtime: the page keeps its one read").toBe(403);
    doors += 1;
  });

  it("compositor: a composed session's sid + st mints on a private fixture; tampered st, another fixture's session, no streaming.overlay → 403", async () => {
    const rig = await seedOverlayRig("private");
    await entitle(rig.orgId, { overlay: true, realtime: false });
    const sid = await relaySession(rig, rig.fixtureId);
    const st = await relayToken(sid);
    expect(await ask(rig.fixtureId, undefined, { sid, st })).toBe(200);
    expect(await ask(rig.fixtureId, undefined, { sid, st: tampered(st) }), "a tampered st").toBe(403);
    expect(await ask(rig.otherFixtureId, undefined, { sid, st }), "the session is on another fixture").toBe(403);
    await entitle(rig.orgId, { overlay: false, realtime: false });
    expect(await ask(rig.fixtureId, undefined, { sid, st }), "the org without streaming.overlay").toBe(403);
    doors += 1;
  });

  it("every door was asked", () => {
    expect(doors, "phone, browser with key, browser keyless, compositor").toBe(4);
  });
});
