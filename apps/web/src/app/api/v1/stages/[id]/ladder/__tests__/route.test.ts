// W7b T6: the four ladder addresses, through their real handlers on a real database (only the auth door is stubbed; it reads a session cookie).
// One sport: the handlers never read a sport field.
import { afterAll, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import type { AuthCtx } from "@/server/api-v1/auth";
import { LadderAwayReply, LadderChallengeCancelled, LadderPlaceReply, OrganiserLadder } from "@/server/api-v1/schemas";
import { createCompetition } from "@/server/usecases/competitions";
import { createDivision } from "@/server/usecases/divisions";
import { createEntrants } from "@/server/usecases/entrants";
import { createStages, issueChallenge } from "@/server/usecases/stages";
import { GENERIC_CONFIG, seedOrg } from "@/server/usecases/__tests__/_seed";

const current = vi.hoisted(() => ({ auth: null as AuthCtx | null }));
vi.mock("@/server/api-v1/auth", async (io) => ({
  ...(await io<typeof import("@/server/api-v1/auth")>()),
  requireResourceAuth: vi.fn(async () => {
    if (current.auth === null) throw new Error("test: no auth set");
    return current.auth;
  }),
}));

import { GET } from "../route";
import { POST as place } from "../place/route";
import { POST as away } from "../away/route";
import { POST as cancel } from "../challenges/[fixtureId]/cancel/route";

const HAS_DB = !!process.env.DATABASE_URL;
afterAll(async () => {
  if (!HAS_DB) return;
  const g = globalThis as { _sql?: { end(): Promise<void> } };
  const client = g._sql;
  g._sql = undefined;
  await client?.end();
});

const req = (method: string, body?: unknown) =>
  new Request("http://localhost/api/v1/stages/x/ladder", { method, headers: { "content-type": "application/json" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
const dataOf = async (res: Response): Promise<unknown> => ((await res.json()) as { data: unknown }).data;

describe("W7b T6: /stages/{id}/ladder", () => {
  it.skipIf(!HAS_DB)("reads the ladder, places, marks Away and cancels, each in the documented shape", async () => {
    const { auth } = await seedOrg("pro");
    current.auth = auth;
    const comp = await createCompetition(auth, { ends_on: "2030-12-31", name: "Ladder API " + randomUUID().slice(0, 6), visibility: "private", branding: {} });
    const division = await createDivision(auth, comp.id, { name: "Open", sport_key: "generic", variant_key: "score", config: GENERIC_CONFIG });
    const ids = (await createEntrants(auth, division.id, [1, 2, 3, 4].map((n) => ({ kind: "individual" as const, display_name: `P${n}`, seed: n, members: [] })))).map((e) => e.id);
    const [stage] = await createStages(auth, division.id, { seq: 1, kind: "ladder" as never, name: "Ladder", config: {} });
    const id = stage!.id;
    const ctx = { params: Promise.resolve({ id }) };
    const [p1, p2, p3, p4] = ids as [string, string, string, string];

    const placed = await place(req("POST", { entrant_id: p4, rung: 2 }), ctx);
    expect([placed.status, LadderPlaceReply.strict().parse(await dataOf(placed)).ladder_order]).toEqual([200, [p1, p4, p2, p3]]);

    const { fixture_id } = await issueChallenge(auth, id, { challenger_id: p3, opponent_id: p2 });
    const cancelled = await cancel(req("POST"), { params: Promise.resolve({ id, fixtureId: fixture_id }) });
    expect([cancelled.status, LadderChallengeCancelled.strict().parse(await dataOf(cancelled))]).toEqual([200, { fixture_id, status: "cancelled" }]);

    for (const fixtureId of ["not-a-uuid", randomUUID()]) {
      expect((await cancel(req("POST"), { params: Promise.resolve({ id, fixtureId }) })).status, fixtureId).toBe(404);
    }

    const off = await away(req("POST", { entrant_id: p2, away: true }), ctx);
    expect([off.status, LadderAwayReply.strict().parse(await dataOf(off))]).toEqual([200, { entrant_id: p2, away: true, cancelled_fixture_ids: [] }]);

    const read = await GET(req("GET"), ctx);
    const ladder = OrganiserLadder.strict().parse(await dataOf(read));
    expect(ladder.rungs.map((r) => [r.entrant_id, r.away])).toEqual([[p1, false], [p4, false], [p2, true], [p3, false]]);

    const refused = await place(req("POST", { entrant_id: p4, rung: 9 }), ctx);
    expect([refused.status, await refused.json()]).toMatchObject([422, { error: { code: "LADDER_RUNG_OUT_OF_RANGE" } }]);
    expect((await place(req("POST", { entrant_id: p4, rung: 0 }), ctx)).status).toBe(400);
  });
});
