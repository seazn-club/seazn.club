// START COMPETITION (owner-approved 2026-12-22): one action that starts every READY division of a competition, lists the
// blocked ones with the reason for each, and lists a running or finished division as already started. Real Postgres:
//
//  1. THE PREVIEW WRITES NOTHING. It rehearses each division's Start on a transaction it rolls back (`rehearseStartDivision`),
//     so a ready division with no fixtures still has none after it, and nothing moved status.
//  2. THE GATE IS THE REAL ONE. The too-few division is refused by the generator's own rule (fewer than 2 active entrants,
//     `stages/generate-tx.ts`), reached through the same `startDivision` the per-division door calls - never a copy.
//  3. BEST EFFORT, NOT ALL-OR-NOTHING: the ready division starts while its blocked sibling is left exactly as it was.
//  4. IDEMPOTENT: a second call starts nothing.
//
// Generic sport only: the competition-wide action has no sport branch; every sport rule it meets is `startDivision`'s, and
// those are pinned per sport by the schedule-start suites.
import { afterAll, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";

import { sql } from "@/lib/db";
import type { AuthCtx } from "@/server/api-v1/auth";
import { createCompetition, patchCompetition } from "../competitions";
import { captureServer } from "@/lib/posthog-server";
import { EVENTS } from "@/lib/analytics-events";
import { createDivision } from "../divisions";
import { createEntrants } from "../entrants";
import { createStages } from "../stages";
import { rehearseStartDivision, startDivision } from "../schedule";
import { previewCompetitionStart, startCompetition } from "../competition-start";
import { errorEnvelopeOf } from "@/server/api-v1/http";
import { TOO_FEW_ENTRANTS_REASON } from "@/lib/stage-ready-refusal";
import { GENERIC_CONFIG, seedOrg } from "./_seed";

// No organiser analytics leave a test run.
vi.mock("@/lib/posthog-server", () => ({ captureServer: vi.fn().mockResolvedValue(undefined) }));

// Review minor 2's interleaving: what lands between a division's start and the run's publish. Null (every other test): the real
// `startDivision`, untouched.
const afterStart = vi.hoisted(() => ({ current: null as null | (() => Promise<void>) }));
vi.mock("../schedule", async (importOriginal) => {
  const real = await importOriginal<typeof import("../schedule")>();
  return {
    ...real,
    startDivision: async (...args: Parameters<typeof real.startDivision>) => {
      const out = await real.startDivision(...args);
      await afterStart.current?.();
      return out;
    },
  };
});

const HAS_DB = !!process.env.DATABASE_URL;

async function seedCompetition(status: "published" | "draft" = "published"): Promise<{ auth: AuthCtx; competitionId: string }> {
  const { auth } = await seedOrg("pro");
  const tag = randomUUID().slice(0, 6);
  const comp = await createCompetition(auth, { ends_on: "2030-12-31", name: `Start All ${tag}`, visibility: "private", branding: {} });
  // `published`: the one status `startDivision` promotes to `live` (its own narrow `where`). `draft`: what Start
  // competition publishes itself (owner, 2026-12-22).
  await sql`update competitions set status = ${status} where id = ${comp.id}`;
  return { auth, competitionId: comp.id };
}

async function competitionStatusOf(competitionId: string): Promise<string> {
  const [row] = await sql<{ status: string }[]>`select status from competitions where id = ${competitionId}`;
  return row!.status;
}

/** A `setup` generic league with `count` entrants and NO fixtures - Start draws them on the way (quick-start). */
async function seedLeague(auth: AuthCtx, competitionId: string, name: string, count: number): Promise<string> {
  const division = await createDivision(auth, competitionId, {
    name,
    slug: `start-all-${randomUUID().slice(0, 8)}`,
    sport_key: "generic",
    variant_key: "score",
    config: GENERIC_CONFIG,
  });
  await createEntrants(
    auth,
    division.id,
    Array.from({ length: count }, (_, i) => ({ kind: "individual" as const, display_name: `${name} E${i + 1}`, seed: i + 1, members: [] })),
  );
  await createStages(auth, division.id, { seq: 1, kind: "league", name: "League", config: {} });
  return division.id;
}

async function statusOf(divisionId: string): Promise<string> {
  const [row] = await sql<{ status: string }[]>`select status from divisions where id = ${divisionId}`;
  return row!.status;
}

async function fixturesOf(divisionId: string): Promise<number> {
  const [row] = await sql<{ n: number }[]>`select count(*)::int as n from fixtures where division_id = ${divisionId}`;
  return row!.n;
}

/** The refusal `startDivision` itself answers with, as the per-division /start route would send it. */
async function realRefusal(auth: AuthCtx, divisionId: string): Promise<{ status: number; code: string }> {
  try {
    await startDivision(auth, divisionId);
  } catch (err) {
    const e = errorEnvelopeOf(err);
    return { status: e.status, code: e.code };
  }
  throw new Error("expected startDivision to refuse");
}

afterAll(async () => {
  if (!HAS_DB) return;
  const g = globalThis as { _sql?: { end(): Promise<void> } };
  const c = g._sql;
  g._sql = undefined;
  await c?.end();
});

describe.skipIf(!HAS_DB)("startCompetition", () => {
  it("previews without writing, starts only the ready division, and a second call starts nothing", async () => {
    const { auth, competitionId } = await seedCompetition();
    const ready = await seedLeague(auth, competitionId, "Ready", 4);
    const tooFew = await seedLeague(auth, competitionId, "Too few", 1);
    const live = await seedLeague(auth, competitionId, "Live", 4);
    await startDivision(auth, live);
    // Starting `live` promoted the competition; put it back so the bulk start's own promotion is witnessed.
    await sql`update competitions set status = 'published' where id = ${competitionId}`;

    const preview = await previewCompetitionStart(auth, competitionId);
    const p = new Map(preview.divisions.map((d) => [d.division_id, d]));
    expect(preview.divisions).toHaveLength(3);
    expect(p.get(ready)?.outcome).toBe("ready");
    expect(p.get(tooFew)?.outcome).toBe("blocked");
    expect(p.get(live)?.outcome).toBe("already_started");
    // The generator's own refusal for a field under two: STAGE_NOT_READY, 422, with P2 #314's reason and the count on the
    // wire (stages/generate-tx.ts), so the dialog reads the stage-ready sentence (start-competition-reason.ts).
    expect(p.get(tooFew)?.reason).toMatchObject({ code: "STAGE_NOT_READY", status: 422, extra: { reason: TOO_FEW_ENTRANTS_REASON, entrants: 1 } });
    expect({ ready: preview.ready, blocked: preview.blocked, already: preview.already_started }).toEqual({ ready: 1, blocked: 1, already: 1 });
    // The rehearsal rolled back: the ready division drew nothing and moved nowhere, and the competition did not go live.
    expect(await fixturesOf(ready)).toBe(0);
    expect(await statusOf(ready)).toBe("setup");
    expect((await sql<{ status: string }[]>`select status from competitions where id = ${competitionId}`)[0]!.status).toBe("published");

    const first = await startCompetition(auth, competitionId);
    const f = new Map(first.divisions.map((d) => [d.division_id, d]));
    expect(first.divisions.filter((d) => d.outcome === "started").map((d) => d.division_id)).toEqual([ready]);
    expect(f.get(ready)?.generated).toBeGreaterThan(0);
    expect(f.get(tooFew)).toMatchObject({ outcome: "blocked", reason: { code: "STAGE_NOT_READY" } });
    expect(f.get(live)?.outcome).toBe("already_started");
    expect(await statusOf(ready)).toBe("active");
    expect(await statusOf(tooFew)).toBe("setup");
    expect(await fixturesOf(tooFew)).toBe(0);
    expect(first.competition_status).toBe("live");
    // Published already: Start competition patches nothing, the division's own start moved it to live.
    expect(first.publish).toEqual({ outcome: "unchanged" });
    expect(preview.publishes).toBe(false);

    const second = await startCompetition(auth, competitionId);
    expect(second.started).toBe(0);
    expect(second.divisions.map((d) => [d.division_id, d.outcome]).sort()).toEqual(
      [[ready, "already_started"], [tooFew, "blocked"], [live, "already_started"]].sort(),
    );
  });

  // Owner, 2026-12-22: Start competition starts AND publishes. A draft with a ready division is published (the competition
  // PATCH's own usecase) and moved to live; the preview says so first; a second call starts and patches nothing.
  it("a draft competition with a ready division is published and live; a second call changes nothing", async () => {
    const { auth, competitionId } = await seedCompetition("draft");
    const ready = await seedLeague(auth, competitionId, "Ready", 4);
    const tooFew = await seedLeague(auth, competitionId, "Too few", 1);

    const preview = await previewCompetitionStart(auth, competitionId);
    expect(preview).toMatchObject({ publishes: true, ready: 1, blocked: 1 });
    expect(await competitionStatusOf(competitionId)).toBe("draft");

    const first = await startCompetition(auth, competitionId);
    expect(first.started).toBe(1);
    expect(first.publish).toEqual({ outcome: "published" });
    expect(first.competition_status).toBe("live");
    expect(await competitionStatusOf(competitionId)).toBe("live");
    expect(await statusOf(ready)).toBe("active");
    expect(await statusOf(tooFew)).toBe("setup");

    const second = await startCompetition(auth, competitionId);
    expect(second).toMatchObject({ started: 0, competition_status: "live", publish: { outcome: "unchanged" } });
    expect((await previewCompetitionStart(auth, competitionId)).publishes).toBe(false);
  }, 120_000);

  // Review minor 2: two organisers press Start competition on one draft at once, each starting a different division. The other
  // run publishes the draft and moves it live while this run is between its division's start and its own publish. This run must
  // find it live and publish nothing: never live -> published -> live, never a second COMPETITION_STARTED.
  it("a draft another organiser's run published meanwhile stays live, and starts once", async () => {
    const { auth, competitionId } = await seedCompetition("draft");
    await seedLeague(auth, competitionId, "Mine", 4);
    afterStart.current = async () => {
      afterStart.current = null;
      await patchCompetition(auth, competitionId, { status: "published" });
      await patchCompetition(auth, competitionId, { status: "live" });
    };
    vi.mocked(captureServer).mockClear();
    try {
      const out = await startCompetition(auth, competitionId);
      expect(out).toMatchObject({ started: 1, competition_status: "live", publish: { outcome: "unchanged" } });
      expect(await competitionStatusOf(competitionId)).toBe("live");
      const starts = vi
        .mocked(captureServer)
        .mock.calls.filter(([a]) => a.event === EVENTS.COMPETITION_STARTED && a.properties?.competition_id === competitionId);
      expect(starts).toHaveLength(1);
    } finally {
      afterStart.current = null;
    }
  }, 120_000);

  it("a draft competition where nothing is ready stays a draft", async () => {
    const { auth, competitionId } = await seedCompetition("draft");
    const tooFew = await seedLeague(auth, competitionId, "Too few", 1);

    expect((await previewCompetitionStart(auth, competitionId)).publishes).toBe(false);
    const out = await startCompetition(auth, competitionId);
    expect(out).toMatchObject({ started: 0, blocked: 1, competition_status: "draft", publish: { outcome: "unchanged" } });
    expect(await competitionStatusOf(competitionId)).toBe("draft");
    expect(await statusOf(tooFew)).toBe("setup");
  }, 120_000);

  it("the rehearsal refuses what the real start refuses, and passes what it starts", async () => {
    const { auth, competitionId } = await seedCompetition();
    const ready = await seedLeague(auth, competitionId, "Ready", 4);
    const tooFew = await seedLeague(auth, competitionId, "Too few", 1);

    let rehearsed: { status: number; code: string } | null = null;
    try {
      await rehearseStartDivision(auth, tooFew);
    } catch (err) {
      const e = errorEnvelopeOf(err);
      rehearsed = { status: e.status, code: e.code };
    }
    expect(rehearsed).not.toBeNull();
    expect(rehearsed).toEqual(await realRefusal(auth, tooFew));

    expect(await rehearseStartDivision(auth, ready)).toEqual({ alreadyStarted: false });
    expect(await fixturesOf(ready)).toBe(0);
    const out = await startDivision(auth, ready);
    expect(out.started).toBe(true);
    expect(await rehearseStartDivision(auth, ready)).toEqual({ alreadyStarted: true });
  });
});
