// Per-sport overlay group 3 H4 (R18, R38) — a generic scoring press on the wire, through the REAL loader (`loadOverlayLiveData`) on
// BOTH doors, against a real DB, each read twice (a cache hit).
//
//   G1  a +3 press by home, a -2 correction by home and a press by away reach `recent` on both doors as `{side, points, person?}`,
//       `points` SIGNED as recorded; the credited person is named under consent and no person id is anywhere in the live data;
//   G2  consent moves with no event: an opted-out credited person is masked on the next read; a free-text `person` that is no
//       line-up player (generic's person is a free string the engine never checks) carries no person and its text is not on the wire;
//   G3  a struck press is gone from the window on both doors (the pad's Undo never airs a point);
//   G4  both doors agree, and the fold's keys are `overlay-fold-v8` / `overlay-fold-relay-v8` (H4 adds nothing to the cached value:
//       the projectors run per request).
//
// THE CACHE IS EXERCISED, not bypassed: `unstable_cache` is a map memoised on its key array that serialises its value like the real
// one. Every write goes through `scoreEvent` (`_db-fixture.ts`), the console's own door.
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const CACHE = vi.hoisted(() => new Map<string, unknown>());
vi.mock("next/cache", () => ({
  unstable_cache:
    (fn: (...args: unknown[]) => Promise<unknown>, keyParts: readonly string[]) =>
    async (...args: unknown[]) => {
      const key = JSON.stringify(keyParts);
      if (!CACHE.has(key)) CACHE.set(key, JSON.stringify(await fn(...args)));
      return JSON.parse(CACHE.get(key) as string) as unknown;
    },
  revalidateTag: vi.fn(),
  revalidatePath: vi.fn(),
}));

import { generic } from "@seazn/engine/sports/generic";
import { sql } from "@/lib/db";
import { DOORS, cacheFolds, readAt, seedFixture, write } from "./_db-fixture";

const HAS_DB = !!process.env.DATABASE_URL;

beforeAll(() => {
  vi.stubEnv("REALTIME_PUBLISH", "off");
});
afterAll(async () => {
  vi.unstubAllEnvs();
  if (!HAS_DB) return;
  const g = globalThis as { _sql?: { end(): Promise<void> } };
  const c = g._sql;
  g._sql = undefined;
  await c?.end();
});

describe.skipIf(!HAS_DB)("a generic press through the real loader", () => {
  it("G1/G3/G4: the press, its signed size and its consented person are on both doors, a struck press is gone, no person id leaks, both doors agree, the keys are -v8", async () => {
    // Both variants the module declares, each its own fixture (counted).
    const variants = Object.keys(generic.variants as Record<string, unknown>);
    expect(variants.length, "premise: more than one variant").toBeGreaterThan(1);
    let variantsChecked = 0;
    for (const variant of variants) {
      const r = await seedFixture("generic", { variant, homeNames: ["Hana Okafor"], awayNames: ["Abe Mensah"] });
      const [home] = r.homePeople;
      const [away] = r.awayPeople;
      await write(r, "core.start", {});
      const plus = await write(r, "generic.score", { by: r.home, points: 3, person: home!.id });
      const correction = await write(r, "generic.score", { by: r.home, points: -2 });
      const other = await write(r, "generic.score", { by: r.away, points: 4, person: away!.id });
      const struck = await write(r, "generic.score", { by: r.away, points: 1 });

      const wires = {} as Record<(typeof DOORS)[number], Awaited<ReturnType<typeof readAt>>>;
      for (const door of DOORS) {
        const before = cacheFolds(CACHE, r);
        const first = await readAt(r, door);
        const again = await readAt(r, door);
        expect(cacheFolds(CACHE, r), `${variant} ${door}: one fold per door and ledger position, the second read a hit`).toBe(before + 1);
        expect(again.recent, `${variant} ${door}: the second read (a cache hit)`).toEqual(first.recent);
        const byseq = new Map((first.recent ?? []).map((e) => [e.seq, e]));
        expect(byseq.get(plus.seq)!.payload, `${variant} ${door}: +3 by home, the credited person named`).toEqual({ side: 0, points: 3, person: { name: home!.fullName, masked: false } });
        expect(byseq.get(correction.seq)!.payload, `${variant} ${door}: the -2 correction is -2 as recorded`).toEqual({ side: 0, points: -2 });
        expect(byseq.get(other.seq)!.payload, `${variant} ${door}: away's press`).toEqual({ side: 1, points: 4, person: { name: away!.fullName, masked: false } });
        const text = JSON.stringify(first);
        for (const id of [home!.id, away!.id]) expect(text, `${variant} ${door}: ${id} on the wire`).not.toContain(id);
        wires[door] = first;
      }
      expect(wires.relay.recent, `${variant}: both doors agree on the window`).toEqual(wires.public.recent);

      // Undo the last press: it leaves the window on both doors (the pad's Undo never airs a point).
      await write(r, "core.void", { event_id: struck.event_id });
      for (const door of DOORS) {
        const wire = await readAt(r, door);
        expect((wire.recent ?? []).some((e) => e.seq === struck.seq), `${variant} ${door}: the struck press is not in the window`).toBe(false);
        expect((wire.recent ?? []).filter((e) => e.type === "generic.score").length, `${variant} ${door}: the three surviving presses`).toBe(3);
      }

      const keys = [...CACHE.keys()].filter((k) => k.includes(r.fixtureId)).map((k) => (JSON.parse(k) as string[])[0]);
      expect([...new Set(keys)].sort(), `${variant}: the fold keys`).toEqual(["overlay-fold-relay-v8", "overlay-fold-v8"]);
      variantsChecked++;
    }
    expect(variantsChecked).toBe(variants.length);
  }, 360_000);

  it("G2: consent moves with no event: an opted-out credited person is masked on the next read; a free-text person that is no line-up player is absent", async () => {
    const r = await seedFixture("generic", { variant: "score", homeNames: ["Hana Okafor"], awayNames: ["Abe Mensah"] });
    const [home] = r.homePeople;
    await write(r, "core.start", {});
    const press = await write(r, "generic.score", { by: r.home, points: 2, person: home!.id });
    for (const door of DOORS) {
      const named = (await readAt(r, door)).recent!.find((e) => e.seq === press.seq)!;
      expect(named.payload.person, `${door}: consented`).toEqual({ name: home!.fullName, masked: false });
    }
    await sql`update persons set consent = ${sql.json({ public_name: false })} where id = ${home!.id}`;
    for (const door of DOORS) {
      const masked = await readAt(r, door);
      expect(masked.recent!.find((e) => e.seq === press.seq)!.payload.person, `${door}: opted out, the form is first name + initial`).toEqual({ name: "Hana O.", masked: true });
      expect(JSON.stringify(masked), `${door}: the full name is gone`).not.toContain(home!.fullName);
      expect(JSON.stringify(masked), `${door}: and the id`).not.toContain(home!.id);
    }
    // Generic's `person` is a free string: text that is no line-up player is carried by nobody.
    const free = "Coach Bob (not on the line-up)";
    const second = await write(r, "generic.score", { by: r.away, points: 1, person: free });
    let checked = 0;
    for (const door of DOORS) {
      const wire = await readAt(r, door);
      const ev = wire.recent!.find((e) => e.seq === second.seq)!;
      expect(ev.payload, `${door}: the press names its side and size and nobody`).toEqual({ side: 1, points: 1 });
      expect("person" in ev.payload, `${door}: a person that is no line-up player is absent`).toBe(false);
      expect(JSON.stringify(wire), `${door}: and its text is not on the wire`).not.toContain("Coach Bob");
      checked++;
    }
    expect(checked).toBe(DOORS.length);
  }, 240_000);
});
