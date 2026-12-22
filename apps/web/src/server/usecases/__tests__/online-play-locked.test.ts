// Online or over the board is fixed when a chess division is created (owner ruling 2026-12-21; spec
// 2026-12-21-chess-online-or-over-the-board-design.md "The type is locked at creation"). REAL doors (`createDivision`, `patchDivision`,
// `payOnlinePackage`) against a REAL database (skipped without DATABASE_URL).
//
//   * naming the other type is 422 ONLINE_PLAY_LOCKED and writes NOTHING: not the config, not a valid field beside it, not the package
//     row, not the credits - paid or unpaid, and before the flag, the size or the entrant cap is asked;
//   * null, absent and "off" are one type, so a re-send of the stored one is accepted (a settings save re-sends the whole config) and
//     whatever else that save changes lands;
//   * a save that does not name it keeps the stored one.
//
// The refund on DELETE is delete-doors.test.ts's ("delete division: paid → refund in the same transaction").
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/posthog-server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/posthog-server")>();
  return { ...actual, isServerFeatureEnabled: vi.fn(async () => false) };
});
// Outside a Next request there is no incrementalCache; a passthrough keeps the route case honest.
vi.mock("next/cache", () => ({
  unstable_cache: (fn: (...args: unknown[]) => unknown) => fn,
  revalidateTag: vi.fn(),
  revalidatePath: vi.fn(),
}));

import { PATCH } from "@/app/api/v1/divisions/[id]/route";
import { sql } from "@/lib/db";
import { invalidateOrgEntitlements } from "@/lib/entitlements";
import { createApiKey } from "@/server/usecases/api-keys";
import { createDivision, patchDivision } from "@/server/usecases/divisions";
import { forgetOnlineChessFlagCache } from "@/server/usecases/external-play/online-chess-flag";
import {
  balance, buy, CLOCK, gcPrice, liveOf, ocCompetition, ocDivision, ocOrg, orgLedgerCount, packagesOf, pay, refusal, seedEntrants, spendTheMonth, suffix,
  type Org,
} from "@/server/usecases/online-package/__tests__/_oc-rig";

const HAS_DB = !!process.env.DATABASE_URL;
const ALWAYS = process.env.ONLINE_CHESS_ALWAYS;

beforeAll(() => {
  process.env.ONLINE_CHESS_ALWAYS = "1";
  forgetOnlineChessFlagCache();
});
afterAll(async () => {
  if (ALWAYS === undefined) delete process.env.ONLINE_CHESS_ALWAYS;
  else process.env.ONLINE_CHESS_ALWAYS = ALWAYS;
  forgetOnlineChessFlagCache();
  if (HAS_DB) await sql.end({ timeout: 2 }).catch(() => undefined);
});

/** Another curated Board API control (15+10), so a clock change is a legal one online too. */
const CLOCK_2 = { base: 900, increment: 10 };
const LOCKED = { status: 422, code: "ONLINE_PLAY_LOCKED" };

const storedConfig = async (id: string) =>
  (await sql<{ config: Record<string, unknown> }[]>`select config from divisions where id = ${id}`)[0]!.config;

/** Everything a refused save must leave as it was: the whole division row, its packages, the credits and their ledger. */
async function stateOf(o: Org, id: string) {
  const [division] = await sql`select * from divisions where id = ${id}`;
  return { division, packages: await packagesOf(id), balance: await balance(o.orgId), ledger: await orgLedgerCount(o.orgId) };
}

/** The save is refused by name and nothing of it - nor of a valid rename sent beside it - is written. */
async function expectLocked(o: Org, id: string, onlinePlay: unknown, label: string, extra: Record<string, unknown> = {}) {
  const before = await stateOf(o, id);
  const err = await refusal(
    patchDivision(o.auth, id, { config: { variant: "classical", clock: CLOCK_2, onlinePlay }, name: `Renamed ${suffix()}`, ...extra } as never),
  );
  expect({ status: err.status, code: err.code }, label).toEqual(LOCKED);
  expect(await stateOf(o, id), `${label}: nothing was written`).toEqual(before);
}

describe.skipIf(!HAS_DB)("a division's type cannot change after it is created", () => {
  it("over the board to online is refused, with places held, a size named or the club not offered Online Chess", async () => {
    const o = await ocOrg();
    const c = await ocCompetition(o);
    const d = await ocDivision(o, c, { online: false });
    expect((await storedConfig(d.id)).onlinePlay, "premise: over the board").toBeUndefined();
    await expectLocked(o, d.id, "lichess", "an empty division");
    expect(await packagesOf(d.id), "no package was opened").toEqual([]);
    // Before the package: a size beside it is not the refusal.
    await expectLocked(o, d.id, "lichess", "a size named beside it", { online_size: 32 });
    // Before the cap: 200 places are more than any size on sale holds.
    await seedEntrants(o.orgId, d.id, 200);
    await expectLocked(o, d.id, "lichess", "200 places held");
    // Before the flag: a club not offered Online Chess is told the same thing.
    delete process.env.ONLINE_CHESS_ALWAYS;
    forgetOnlineChessFlagCache();
    try {
      await expectLocked(o, d.id, "lichess", "the club is not offered Online Chess");
    } finally {
      process.env.ONLINE_CHESS_ALWAYS = "1";
      forgetOnlineChessFlagCache();
    }
  }, 60_000);

  it("online to over the board is refused, \"off\" and null alike, unpaid and paid: the package and the credits stay", async () => {
    const o = await ocOrg();
    await spendTheMonth(o.orgId);
    await buy(o.orgId, 10);
    const d = await ocDivision(o, await ocCompetition(o), { size: 32 });
    let checked = 0;
    for (const paid of [false, true]) {
      if (paid) await pay(o, d.id, 32);
      for (const value of ["off", null]) {
        await expectLocked(o, d.id, value, `${paid ? "paid" : "unpaid"}, ${JSON.stringify(value)}`);
        checked += 1;
      }
    }
    expect(checked).toBe(4);
    expect(await liveOf(d.id), "still the paid package").toMatchObject({ size: 32, credits_paid: gcPrice(32), credits_refunded: 0 });
    expect((await balance(o.orgId)).pack, "nothing came back").toBe(10 - gcPrice(32));
    expect((await storedConfig(d.id)).onlinePlay).toBe("lichess");
  });

  it("the public API answers it too: PATCH /divisions/{id} is 422 ONLINE_PLAY_LOCKED in both directions, and 200 for the stored type", async () => {
    const o = await ocOrg();
    const c = await ocCompetition(o);
    // `pro` carries `api.access` but not `api.write`: the override the sibling route suites use to mint a manage key.
    await sql`
      insert into org_entitlement_overrides (org_id, feature_key, bool_value, reason)
      values (${o.orgId}, 'api.write', true, 'test')
      on conflict (org_id, feature_key) do update set bool_value = true`;
    await invalidateOrgEntitlements(o.orgId);
    const { secret } = await createApiKey(o.auth, { name: "manager", scopes: ["manage"] });
    const send = async (id: string, onlinePlay: string) => {
      const res = await PATCH(
        new Request(`https://test.local/api/v1/divisions/${id}`, {
          method: "PATCH",
          headers: { authorization: `Bearer ${secret}`, "content-type": "application/json" },
          body: JSON.stringify({ config: { variant: "classical", clock: CLOCK, onlinePlay } }),
        }),
        { params: Promise.resolve({ id }) },
      );
      return { status: res.status, code: ((await res.json()) as { error?: { code: string } }).error?.code };
    };
    let checked = 0;
    for (const [online, same, other] of [[true, "lichess", "off"], [false, "off", "lichess"]] as const) {
      const d = await ocDivision(o, c, { online });
      expect(await send(d.id, other), `online ${online} -> ${other}`).toEqual(LOCKED);
      expect(await send(d.id, same), `online ${online}, re-sent`).toEqual({ status: 200, code: undefined });
      checked += 1;
    }
    expect(checked).toBe(2);
  });
});

describe.skipIf(!HAS_DB)("a save that keeps the type is a save like any other", () => {
  it("re-sending the stored type with another change is accepted, and the other change is saved", async () => {
    const o = await ocOrg();
    const c = await ocCompetition(o);
    const online = await ocDivision(o, c);
    const otb = await ocDivision(o, c, { online: false });
    let checked = 0;
    for (const [d, value, stored] of [[online, "lichess", "lichess"], [otb, "off", undefined], [otb, null, undefined]] as const) {
      const name = `Kept ${suffix()}`;
      // The clock moves there and back, so each save has a config change of its own to land.
      const clock = checked % 2 === 0 ? CLOCK_2 : CLOCK;
      const saved = await patchDivision(o.auth, d.id, { config: { variant: "classical", clock, onlinePlay: value }, name } as never);
      expect(saved.name, `${String(value)}: the rename landed`).toBe(name);
      expect(await storedConfig(d.id), `${String(value)}: the clock landed`).toMatchObject({ clock });
      expect((await storedConfig(d.id)).onlinePlay, `${String(value)}: the type is as it was`).toBe(stored);
      checked += 1;
    }
    expect(checked).toBe(3);
  });

  it("a save that does not name it keeps the stored type, whether it sends a config or none", async () => {
    const o = await ocOrg();
    const c = await ocCompetition(o);
    let checked = 0;
    for (const online of [true, false]) {
      const d = await ocDivision(o, c, { online });
      const want = online ? "lichess" : undefined;
      await patchDivision(o.auth, d.id, { config: { variant: "classical", clock: CLOCK_2 } });
      expect(await storedConfig(d.id)).toMatchObject({ clock: CLOCK_2 });
      expect((await storedConfig(d.id)).onlinePlay, `online ${online}: a config without it`).toBe(want);
      await patchDivision(o.auth, d.id, { name: `Plain ${suffix()}` });
      expect((await storedConfig(d.id)).onlinePlay, `online ${online}: no config`).toBe(want);
      checked += 1;
    }
    expect(checked).toBe(2);
  });

  it("every other sport still saves its config with onlinePlay off or null in it, and \"lichess\" is refused as the sport's, not as locked", async () => {
    const o = await ocOrg();
    const c = await ocCompetition(o);
    const sports = await sql<{ sport_key: string; key: string }[]>`
      select distinct on (sport_key) sport_key, key from sport_variants
       where is_system and org_id is null and sport_key <> 'boardgame' order by sport_key, key`;
    let checked = 0;
    for (const s of sports) {
      const d = await createDivision(o.auth, c, { name: `${s.sport_key} ${suffix()}`, sport_key: s.sport_key, variant_key: s.key, config: {} } as never);
      const config = d.config as Record<string, unknown>;
      for (const value of ["off", null]) {
        const name = `${s.sport_key} ${suffix()}`;
        const saved = await patchDivision(o.auth, d.id, { config: { ...config, onlinePlay: value }, name } as never);
        expect(saved.name, `${s.sport_key}: ${String(value)}`).toBe(name);
      }
      const err = await refusal(patchDivision(o.auth, d.id, { config: { ...config, onlinePlay: "lichess" } }));
      expect(err.code, s.sport_key).toBe("ONLINE_PLAY_SPORT");
      checked += 1;
    }
    expect(checked, "sports other than chess in the catalogue").toBeGreaterThan(5);
  }, 60_000);
});
