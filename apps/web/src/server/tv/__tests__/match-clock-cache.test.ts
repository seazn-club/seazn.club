// The court board folds a match's ledger once per score, not once per screen read (review, 2026-12-08): a screen with no realtime
// reads every 5 s. Read through the court view a TV reads, with Next's REAL `unstable_cache` over a memory-only `IncrementalCache`,
// in the request context a route handler runs in. Folds are counted at `foldOverlay`, the fold itself. Real Postgres (skipped without
// DATABASE_URL; CI runs it).
//
// single-sport: the cache and its key are the same for every sport; each clock sport's facts are in court-view-clock.test.ts.
import { describe, expect, it, vi } from "vitest";

vi.hoisted(() => {
  // Next's node environment installs this before any server module loads; without it Next's storages throw on `run`.
  const g = globalThis as { AsyncLocalStorage?: unknown };
  g.AsyncLocalStorage ??= process.getBuiltinModule("node:async_hooks").AsyncLocalStorage;
});

const probe = vi.hoisted(() => ({ folds: 0, next: null as null | "throws" | "partial" }));
vi.mock("@/server/overlay/load", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/overlay/load")>();
  return {
    ...actual,
    foldOverlay: (...args: Parameters<typeof actual.foldOverlay>) => {
      probe.folds += 1;
      const how = probe.next;
      probe.next = null;
      if (how === "throws") throw new Error("the fold broke");
      const out = actual.foldOverlay(...args);
      return how === "partial" ? { ...out, fellBack: ["window" as const] } : out;
    },
  };
});
vi.mock("next/cache", async (importOriginal) => {
  const actual = await importOriginal<typeof import("next/cache")>();
  return { ...actual, revalidateTag: vi.fn(), revalidatePath: vi.fn(), updateTag: vi.fn() };
});
vi.mock("@/server/logger", () => ({ log: { warn: vi.fn(), info: vi.fn(), error: vi.fn(), debug: vi.fn() } }));

import { randomUUID } from "node:crypto";
import os from "node:os";
import path from "node:path";
import { workAsyncStorage, type WorkStore } from "next/dist/server/app-render/work-async-storage.external";
import { workUnitAsyncStorage, type WorkUnitStore } from "next/dist/server/app-render/work-unit-async-storage.external";
import { defaultConfig } from "next/dist/server/config-shared";
import { IncrementalCache } from "next/dist/server/lib/incremental-cache";
import FileSystemCache from "next/dist/server/lib/incremental-cache/file-system-cache";
import { nodeFs } from "next/dist/server/lib/node-fs-methods";
import { sql } from "@/lib/db";
import { log } from "@/server/logger";
import { seedFixture, tipOf, write, type Rig } from "@/server/overlay/__tests__/_db-fixture";
import { writeFixtureRulesOverride } from "@/server/usecases/fixture-rules";
import { createCourt, createVenue } from "@/server/usecases/venues";
import { getCourtView } from "../court-view";
import { createTvLink } from "../links";
import { HAS_DB, registerCourtViewRig } from "./_court-view-rig";

registerCourtViewRig();

const cache = new IncrementalCache({
  fs: nodeFs,
  dev: false,
  flushToDisk: false,
  minimalMode: false,
  serverDistDir: path.join(os.tmpdir(), `tv-match-clock-cache-${randomUUID()}`, "server"),
  requestHeaders: {},
  maxMemoryCacheSize: 50 * 1024 * 1024,
  previewProps: { previewModeId: "t", previewModeSigningKey: "t", previewModeEncryptionKey: "t" },
  prerenderManifest: {
    version: 4,
    routes: {},
    dynamicRoutes: {},
    notFoundRoutes: [],
    preview: { previewModeId: "t", previewModeSigningKey: "t", previewModeEncryptionKey: "t" },
  } as unknown as ConstructorParameters<typeof IncrementalCache>[0]["prerenderManifest"],
  fetchCacheKeyPrefix: "",
  CurCacheHandler: FileSystemCache,
  allowedRevalidateHeaderKeys: [],
});

/** One route-handler request, as Next runs it: the read inside both storages, then every pending cache write awaited. */
async function request<T>(read: () => Promise<T>): Promise<T> {
  const workStore = {
    route: "/api/tv/[code]/view",
    page: "/api/tv/[code]/view/route",
    incrementalCache: cache,
    isStaticGeneration: false,
    isOnDemandRevalidate: false,
    isDraftMode: false,
    nextFetchId: 1,
    cacheLifeProfiles: defaultConfig.cacheLife,
  } as unknown as WorkStore & { pendingRevalidates?: Record<string, Promise<unknown>> };
  const unit = { type: "request", phase: "render", url: { pathname: "/api/tv/probe/view", search: "" } } as unknown as WorkUnitStore;
  return workAsyncStorage.run(workStore, () =>
    workUnitAsyncStorage.run(unit, async () => {
      const out = await read();
      await Promise.all(Object.values(workStore.pendingRevalidates ?? {}));
      return out;
    }),
  );
}

/** A football match in play with its clock running, on a court with a screen. */
async function courtMatch(): Promise<{ rig: Rig; code: string }> {
  const rig = await seedFixture("football");
  const [division] = await sql<{ competition_id: string }[]>`select competition_id from divisions where id = ${rig.divisionId}`;
  const venue = await createVenue(rig.auth, { name: "Hall A", sort: 0 });
  const court = await createCourt(rig.auth, venue.id, { name: "Court 1", sort: 0, tags: [] });
  await sql`update fixtures set court_id = ${court.id}, venue_id = ${venue.id}, scheduled_at = now() where id = ${rig.fixtureId}`;
  const link = await createTvLink(rig.auth, { kind: "court", competitionId: division!.competition_id, courtId: court.id });
  await write(rig, "core.start", {});
  await write(rig, "football.clock", { running: true, at: { period: "H1", elapsed: 0 } });
  return { rig, code: link.code };
}

const clockOn = async (code: string) => {
  const view = await request(() => getCourtView(code));
  expect(view.state, "premise: the court is live").toBe("live");
  return view.match!.clock;
};

describe.skipIf(!HAS_DB)("the court board's clock is folded once per score", () => {
  it("one fold for many reads; a new event, a void, a format correction and a re-pinned module each fold again", async () => {
    const { rig, code } = await courtMatch();
    probe.folds = 0;
    let reads = 0;
    /** Three reads of one state: the same answer each time, and `folds` folds in all so far. */
    const thrice = async (label: string, folds: number) => {
      const first = await clockOn(code);
      expect(await clockOn(code), label).toEqual(first);
      expect(await clockOn(code), label).toEqual(first);
      reads += 3;
      expect(probe.folds, `${label}: folds after ${reads} reads`).toBe(folds);
      return first!;
    };

    const started = await thrice("the clock running", 1);
    expect(started.clock).toMatchObject({ phase: "H1", running: true, anchorSeconds: 0, nominalSeconds: 45 * 60 });

    const stop = await write(rig, "football.clock", { running: false, at: { period: "H1", elapsed: 600 } });
    expect((await thrice("a new event", 2)).clock).toMatchObject({ running: false, anchorSeconds: 600 });

    await write(rig, "core.void", { event_id: stop.event_id });
    expect((await thrice("the stop undone", 3)).clock).toEqual(started.clock);

    // A format correction of a started match moves no score: the same tip, another half length.
    const tip = await tipOf(rig);
    await writeFixtureRulesOverride(rig.auth, [rig.fixtureId], { halfMinutes: 40 });
    expect(await tipOf(rig), "premise: the correction wrote no event").toBe(tip);
    expect((await thrice("the half shortened", 4)).clock).toMatchObject({ nominalSeconds: 40 * 60 });

    // The division pinned to a module this build does not ship: nothing folded under the old one is served for it.
    await sql`update divisions set module_version = '0.0.0' where id = ${rig.divisionId}`;
    expect(await clockOn(code), "re-pinned").toBeNull();
    expect(reads).toBeGreaterThan(0);
  }, 120_000);

  it("a fold that fails is not stored, and a fold with a part missing is served but not stored", async () => {
    const { code } = await courtMatch();
    probe.folds = 0;
    vi.mocked(log.warn).mockClear();
    probe.next = "throws";
    expect(await clockOn(code), "the failed read draws none").toBeNull();
    expect(vi.mocked(log.warn).mock.calls.filter(([, msg]) => String(msg).includes("clock fold failed"))).toHaveLength(1);
    expect(await clockOn(code), "the next read folds again").not.toBeNull();
    expect(probe.folds).toBe(2);

    const other = await courtMatch();
    probe.folds = 0;
    probe.next = "partial";
    expect(await clockOn(other.code), "a partial fold is still served").not.toBeNull();
    expect(await clockOn(other.code)).not.toBeNull();
    expect(probe.folds, "it was not stored: the second read folded again").toBe(2);
    expect(await clockOn(other.code)).not.toBeNull();
    expect(probe.folds, "the whole one is").toBe(2);
  }, 120_000);
});
