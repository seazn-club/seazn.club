// GET /api/v1/orgs/{id}/stream-targets, the order a picker is shown in (plan limits PR 4, D3; owner 2026-12-13): with `?fixture=` or
// `?competition=` naming a competition that holds a live Event Pass, the organiser's own channel is listed BEFORE Seazn; with neither (the
// Streaming page), or with no pass, Seazn is first, as it always was. Over the REAL handler and the REAL session door; only `requireUser`
// is faked (target-route.test.ts's precedent). An id that is not this organisation's reads as missing, never as an answer about another
// organisation's pass. ONE SPORT on purpose (rule 6): the order reads no sport.
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const authState = vi.hoisted(() => ({ userId: "" }));
vi.mock("@/lib/auth", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/auth")>();
  return { ...actual, requireUser: async () => ({ id: authState.userId }), getCurrentUser: async () => ({ id: authState.userId }), getActiveOrgId: async () => null };
});
vi.mock("@/lib/sentry", () => ({ captureError: vi.fn() }));
vi.mock("@/lib/stripe", () => ({ getStripe: () => ({}) }));
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => undefined, set: () => {}, delete: () => {} }),
  headers: async () => new Headers(),
}));

import { randomBytes } from "node:crypto";
import { sql } from "@/lib/db";
import { buildOpenApiDocument } from "@/server/api-v1/openapi";
import { startedDivisionWithFixture } from "@/server/usecases/__tests__/_rig";
import { seedOrg as seedSignedInOrg } from "@/server/usecases/__tests__/_seed";
import { buyPass, closeDb } from "@/server/usecases/__tests__/_event-pass-credits-rig";
import { createStreamTarget } from "@/server/usecases/stream-targets";
import { GET } from "../route";

const HAS_DB = !!process.env.DATABASE_URL;
beforeEach(() => {
  vi.stubEnv("SEAZN_HOSTED_LIVE", "true");
  // `createStreamTarget` seals the destination with this key (relay/crypto.ts): a fresh one per test, never the machine's own.
  vi.stubEnv("RELAY_KEK", randomBytes(32).toString("hex"));
});
afterEach(() => {
  vi.unstubAllEnvs();
});
afterAll(async () => {
  if (HAS_DB) await closeDb();
});

type Envelope = { ok: boolean; data?: { kind: string; id: string }[]; error?: { code: string } };
const list = async (orgId: string, query = ""): Promise<{ status: number; body: Envelope }> => {
  const res = await GET(new Request(`http://localhost/api/v1/orgs/${orgId}/stream-targets${query}`), { params: Promise.resolve({ id: orgId }) });
  return { status: res.status, body: (await res.json()) as Envelope };
};
const kinds = (r: { body: Envelope }) => (r.body.data ?? []).map((t) => t.kind);

async function organiser(withPass: boolean) {
  const { auth } = await seedSignedInOrg("pro");
  authState.userId = auth.userId!;
  const { fixtureId } = await startedDivisionWithFixture(auth);
  const [{ competitionId }] = await sql<{ competitionId: string }[]>`
    select d.competition_id as "competitionId" from fixtures f join divisions d on d.id = f.division_id where f.id = ${fixtureId}`;
  await createStreamTarget(auth, auth.orgId, { kind: "youtube", label: "Club", streamKey: `k-${randomBytes(8).toString("hex")}` });
  if (withPass) await buyPass(auth.orgId, competitionId);
  return { auth, fixtureId, competitionId };
}

describe("GET stream-targets: the spec declares what the route reads", () => {
  it("both query parameters the picker sends are declared, optional, as uuids (checked=2)", () => {
    const op = (buildOpenApiDocument() as { paths: Record<string, { get?: { parameters?: { name: string; in: string; required?: boolean; schema?: { format?: string } }[] } }> })
      .paths["/api/v1/orgs/{id}/stream-targets"]!.get!;
    let checked = 0;
    for (const name of ["fixture", "competition"]) {
      const p = (op.parameters ?? []).find((x) => x.name === name);
      expect(p, `${name} is declared`).toBeDefined();
      expect(p).toMatchObject({ in: "query", required: false, schema: { format: "uuid" } });
      checked++;
    }
    expect(checked).toBe(2);
  });
});

describe.skipIf(!HAS_DB)("GET stream-targets: the picker's order on a live Event Pass", () => {
  it("?competition= and ?fixture= of a passed competition list the own channel first; no query, or no pass, lists Seazn first", async () => {
    const o = await organiser(true);
    expect(kinds(await list(o.auth.orgId, `?competition=${o.competitionId}`)), "by competition").toEqual(["youtube", "seazn"]);
    expect(kinds(await list(o.auth.orgId, `?fixture=${o.fixtureId}`)), "by fixture").toEqual(["youtube", "seazn"]);
    expect(kinds(await list(o.auth.orgId)), "the Streaming page names no competition").toEqual(["seazn", "youtube"]);
    const plain = await organiser(false);
    expect(kinds(await list(plain.auth.orgId, `?competition=${plain.competitionId}`)), "no pass: unchanged").toEqual(["seazn", "youtube"]);
    expect(kinds(await list(plain.auth.orgId, `?fixture=${plain.fixtureId}`))).toEqual(["seazn", "youtube"]);
  });

  it("another organisation's competition or fixture and a malformed id are both 404 (assertUuid's rule), never an answer about someone else's pass", async () => {
    const mine = await organiser(false);
    const theirs = await organiser(true);
    authState.userId = mine.auth.userId!;
    for (const q of [`?competition=${theirs.competitionId}`, `?fixture=${theirs.fixtureId}`]) {
      const res = await list(mine.auth.orgId, q);
      expect(res.status, q).toBe(404);
    }
    for (const q of ["?competition=not-a-uuid", "?fixture=not-a-uuid"]) {
      const res = await list(mine.auth.orgId, q);
      expect(res.status, q).toBe(404);
    }
  });
});
