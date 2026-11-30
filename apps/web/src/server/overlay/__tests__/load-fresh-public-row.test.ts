// T2 review m9: the overlay's public door reads its row FRESH, never the cached public document.
//
// Since per-sport overlay T2 no overlay page polls: a browser source (OBS, the public door) reads once on join and once
// per pushed change. The match page's public document (`publicFixture`) is a cache-aside Redis doc with a 30 s TTL and
// no CAS fill, and two paths leave it BEHIND a push: an invalidation that failed before its delete (`scoring.ts`, R10h:
// the push still goes out) and the cache-aside race (a build that started before the commit SETs after the DEL). Had
// the overlay read that doc, the push's one read would land on the stale copy and, after the DECIDING write, nothing
// would ever read again: the end card and Final would never come on that OBS page.
//
// Driven through the REAL route (public door), the REAL scoring usecase and Postgres. The one double is the Redis
// cache, held in memory so the stale document is visible, with its DEL DROPPED: that is the failed invalidation, and
// it leaves exactly what the race leaves — the pre-write document cached after the write. The premise is asserted on
// the match page's own read (`publicFixture` still answers the stale doc) before the overlay's read is judged.
//
// Real Postgres required; skipped without DATABASE_URL.
import { afterAll, describe, expect, it, vi } from "vitest";

vi.mock("next/cache", () => ({
  unstable_cache: (fn: (...args: unknown[]) => unknown) => fn,
  revalidateTag: vi.fn(),
}));

const { store } = vi.hoisted(() => ({ store: new Map<string, string>() }));
vi.mock("@/lib/cache", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/cache")>()),
  cacheGet: async (key: string) => (store.has(key) ? (JSON.parse(store.get(key)!) as unknown) : null),
  cacheSet: async (key: string, value: unknown) => void store.set(key, JSON.stringify(value)),
  // The failed invalidation: no DEL lands, so what the match page cached before a write is still cached after it.
  cacheDel: async () => {},
}));

import { randomUUID } from "node:crypto";
import { seedOrg, GENERIC_CONFIG } from "@/server/usecases/__tests__/_seed";
import { createCompetition } from "@/server/usecases/competitions";
import { createDivision } from "@/server/usecases/divisions";
import { createEntrants } from "@/server/usecases/entrants";
import { createStages, generateStageFixtures } from "@/server/usecases/stages";
import { startDivision } from "@/server/usecases/schedule";
import { scoreEvent } from "@/server/usecases/scoring";
import { publicFixture } from "@/server/usecases/public";
import type { OverlayLiveData } from "@/components/public-site/live-score-data";
import { GET } from "@/app/api/v1/public/fixtures/[id]/overlay/route";

const HAS_DB = !!process.env.DATABASE_URL;

afterAll(async () => {
  if (!HAS_DB) return;
  const g = globalThis as { _sql?: { end(): Promise<void> } };
  const c = g._sql;
  g._sql = undefined;
  await c?.end();
});

/** A two-side generic fixture, started (seq 1), in a competition of the given visibility. */
async function seedStarted(visibility: "public" | "private") {
  const { auth } = await seedOrg("pro");
  const comp = await createCompetition(auth, { ends_on: "2030-12-31", name: `Fresh ${randomUUID().slice(0, 6)}`, visibility, branding: {} });
  const division = await createDivision(auth, comp.id, { name: "Open", sport_key: "generic", variant_key: "score", config: GENERIC_CONFIG });
  await createEntrants(auth, division.id, [1, 2].map((n) => ({ kind: "individual" as const, display_name: `Side ${n}`, seed: n, members: [] })));
  const [stage] = await createStages(auth, division.id, [{ seq: 1, kind: "league", name: "League", config: {} }]);
  const { fixtures } = await generateStageFixtures(auth, stage!.id);
  await startDivision(auth, division.id);
  const id = (fixtures[0] as { id: string }).id;
  await scoreEvent(auth, id, { expected_seq: 0, type: "core.start", payload: {} });
  return { auth, id };
}

/** One read of the public door, as a browser source makes it on join and on each push. */
async function overlayRead(id: string) {
  const res = await GET(
    new Request(`https://test.local/api/v1/public/fixtures/${id}/overlay`, {
      headers: { "x-forwarded-for": "10.9.9." + Math.floor(Math.random() * 250) },
    }),
    { params: Promise.resolve({ id }) },
  );
  const body = (await res.json()) as { data?: OverlayLiveData };
  return { status: res.status, data: body.data };
}

type Doc = { last_seq: number | null; status: string };

describe.skipIf(!HAS_DB)("m9: a stale public document never reaches the overlay's read", () => {
  it("decide → the doc stays stale → the push's read is the decided fixture; undo → the next read reopens it", async () => {
    const { auth, id } = await seedStarted("public");
    // The match page reads first: the in-play document is cached at seq 1.
    const page = (await publicFixture(id)) as Doc;
    expect(page.last_seq, "premise: the match page cached the started fixture").toBe(1);
    expect(store.size, "premise: the double holds that document").toBeGreaterThan(0);
    const joined = await overlayRead(id);
    expect(joined.status).toBe(200);
    expect(joined.data!.lastSeq, "the join read").toBe(1);

    // The deciding write. Its DEL is dropped above.
    const decided = await scoreEvent(auth, id, { expected_seq: 1, type: "generic.result", payload: { p1Score: 2, p2Score: 0 } });
    const stale = (await publicFixture(id)) as Doc;
    expect(stale.last_seq, "premise: the public document is still the pre-decide one").toBe(1);
    expect(stale.status, "premise: and still in play").toBe("in_play");

    const pushed = await overlayRead(id);
    expect(pushed.data!.lastSeq, "the push's read is the deciding write's").toBe(2);
    expect(pushed.data!.status, "the overlay sees the decision").toBe("decided");
    expect(pushed.data!.outcome, "with its outcome, for the end card").not.toBeNull();

    // A second call: the next push (or an OBS refresh's join) — still the decision, never the stale copy.
    expect((await overlayRead(id)).data!.lastSeq, "a second read stays on the decision").toBe(2);

    // After a void: the undo of the deciding entry reopens the fixture; the cached doc is STILL the seq-1 one.
    await scoreEvent(auth, id, { expected_seq: 2, type: "core.void", payload: { event_id: decided.event_id } } as never);
    expect(((await publicFixture(id)) as Doc).last_seq, "premise: the public document never moved").toBe(1);
    const reopened = await overlayRead(id);
    expect(reopened.data!.lastSeq, "the undo's read").toBe(3);
    expect(reopened.data!.status, "the undo reopens the fixture on the overlay").toBe("in_play");
    expect(reopened.data!.outcome, "and takes the outcome away").toBeNull();
  });

  it("visibility is still the view's: a private fixture's public door is a 404 (the pair)", async () => {
    const { id } = await seedStarted("private");
    const r = await overlayRead(id);
    expect(r.status, "a private fixture is not served by the public door").toBe(404);
  });
});
