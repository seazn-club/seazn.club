// Match Day blockers - GET /api/v1/competitions/{id}/match-day and GET …/match-day/candidates over HTTP, by the reader's ROLE
// (spec 2026-12-01-match-day-blockers-design.md, "Who sees it"). A blocker names another competition's match, so the LISTS
// are an editor's: both reads carry them, and both routes accept a view-only member and a read-scope key, so "stripped" is a
// claim about the WIRE, proved through the real handlers and the real door (`requireResourceAuth` unmocked; only the cookie
// door is faked one layer down, as hold-reasons.test.ts does):
//   - an OWNER and an ADMIN get the lists, on the court another competition has in use and on the blocked candidate;
//   - a VIEWER member and a read-scope key get both lists EMPTY, still told who is busy, where, and who has the court, and the
//     blocking match's id and address are nowhere in either answer.
// And every key a blocker carries is one the published schema declares (a plain z.object strips an undeclared one on parse).
//
// single-sport: who may read a list never depends on the sport; the seed's doubles rig gives one busy person and one held court.
// Real Postgres required; skipped without DATABASE_URL (CI runs them).
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const authState = vi.hoisted(() => ({ userId: "" }));

vi.mock("@/lib/auth", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/auth")>();
  return {
    ...actual,
    requireUser: async () => ({ id: authState.userId }),
    getCurrentUser: async () => ({ id: authState.userId }),
    getActiveOrgId: async () => null,
  };
});

vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => undefined, set: () => {}, delete: () => {} }),
  headers: async () => new Headers(),
}));

import { z } from "zod";
import { sql } from "@/lib/db";
import { MatchDayCandidate, MatchDayView } from "@/server/api-v1/schemas";
import { createApiKey } from "@/server/usecases/api-keys";
import { makeUser } from "@/server/usecases/__tests__/_seed";
import { place, seedCompetition, seedDay, setStatus, person, T0, type Day } from "@/server/usecases/__tests__/_match-day-seed";
import { GET as matchDayRoute } from "../route";
import { GET as candidatesRoute } from "../candidates/route";

const HAS_DB = !!process.env.DATABASE_URL;

afterAll(async () => {
  vi.unstubAllEnvs();
  if (!HAS_DB) return;
  const g = globalThis as { _sql?: { end(): Promise<void> } };
  const client = g._sql;
  g._sql = undefined;
  await client?.end();
});

type Envelope = { ok: boolean; data?: unknown; error?: { code?: string; message?: string } };
type WireBlocker = { fixture_id: string; path: string; competition_name: string };
type WireCourt = { court_id: string; state: string; in_use_by: string | null; in_use_blockers: WireBlocker[] };
type WireCandidate = { blocked: null | { person_name: string; court_name: string | null; blockers: WireBlocker[] } };
const ctx = (id: string) => ({ params: Promise.resolve({ id }) });

async function member(orgId: string, role: "admin" | "viewer"): Promise<string> {
  const u = await makeUser(role);
  await sql`insert into org_members (org_id, user_id, role) values (${orgId}, ${u.id}, ${role})`;
  return u.id;
}

describe.skipIf(!HAS_DB)("/api/v1/competitions/{id}/match-day and …/candidates - blocker lists by role, over the wire", () => {
  let day: Day;
  /** The other competition's match, in play on Court 1 with Ann in it. */
  let stuck: string;
  let stuckName: string;
  let readKey: string;
  let viewer: string;
  let admin: string;

  beforeAll(async () => {
    day = await seedDay();
    const [ann] = day.people;
    const other = await seedCompetition(
      day.auth,
      "Stuck Cup",
      [[ann!, await person(day.orgId, "Ivo Ince")], [await person(day.orgId, "Jo Judd"), await person(day.orgId, "Kai Kerr")]],
      { courts: [day.courts.c1] },
    );
    stuck = other.fixtures[0]!.id;
    stuckName = other.name;
    // The routes read the real clock: planned an hour ago, whatever the hour.
    await place(day, stuck, (Date.now() - Date.parse(T0)) / 60_000 - 60, day.courts.c1);
    await setStatus(stuck, "in_play");
    readKey = (await createApiKey(day.auth, { name: "blocker lists read", scopes: ["read"] })).secret;
    viewer = await member(day.orgId, "viewer");
    admin = await member(day.orgId, "admin");
  });

  /** One of the two reads as `who` makes it: a signed-in member by session, a key by its secret. */
  async function get(
    route: typeof matchDayRoute,
    path: string,
    userId: string,
    secret?: string,
  ): Promise<{ status: number; data: unknown }> {
    authState.userId = userId;
    const res = await route(
      new Request(`https://test.local/api/v1/competitions/${day.comp.id}${path}`, {
        headers: secret === undefined ? {} : { authorization: `Bearer ${secret}` },
      }),
      ctx(day.comp.id),
    );
    return { status: res.status, data: ((await res.json()) as Envelope).data };
  }

  async function both(userId: string, secret?: string) {
    const view = await get(matchDayRoute, "/match-day", userId, secret);
    const list = await get(candidatesRoute, `/match-day/candidates?court_id=${day.courts.c3}`, userId, secret);
    expect([view.status, list.status]).toEqual([200, 200]);
    const courts = (view.data as { courts: WireCourt[] }).courts;
    return {
      view: view.data,
      list: list.data,
      court1: courts.find((c) => c.court_id === day.courts.c1)!,
      blocked: (list.data as WireCandidate[]).flatMap((c) => (c.blocked === null ? [] : [c.blocked])),
    };
  }

  it("an OWNER and an ADMIN get the list on the court in use and on every blocked candidate; the published schema declares every key of it", async () => {
    let checked = 0;
    for (const [who, userId] of [["owner", day.auth.userId!], ["admin", admin]] as const) {
      const got = await both(userId);
      expect(got.court1.state, who).toBe("in_use_elsewhere");
      expect(got.court1.in_use_blockers.map((b) => b.fixture_id), who).toEqual([stuck]);
      // Ann's pair plays three of the day's six doubles matches.
      expect(got.blocked.length, `${who}: anti-vacuity, blocked candidates`).toBe(3);
      for (const b of got.blocked) expect(b.blockers.map((x) => x.fixture_id), who).toEqual([stuck]);
      // A parse strips an undeclared key, so an equal parse says every key of every blocker is declared.
      expect(MatchDayView.parse(got.view).courts.map((c) => c.in_use_blockers), who).toEqual(
        (got.view as { courts: WireCourt[] }).courts.map((c) => c.in_use_blockers),
      );
      expect(z.array(MatchDayCandidate).parse(got.list).map((c) => c.blocked), who).toEqual(
        (got.list as WireCandidate[]).map((c) => c.blocked),
      );
      checked++;
    }
    expect(checked).toBe(2);
  });

  it("a VIEWER member and a read-scope key get both lists EMPTY - still told who is busy, where, and who has the court; the blocking match is nowhere in either answer", async () => {
    const organiser = await both(day.auth.userId!);
    const address = organiser.court1.in_use_blockers[0]!.path;
    expect(JSON.stringify([organiser.view, organiser.list]), "premise: an organiser's answers carry it").toContain(address);
    let checked = 0;
    for (const [who, userId, secret] of [["viewer", viewer, undefined], ["read key", "", readKey]] as const) {
      const got = await both(userId, secret);
      expect(got.court1, who).toMatchObject({ state: "in_use_elsewhere", in_use_by: stuckName, in_use_blockers: [] });
      const courts = (got.view as { courts: WireCourt[] }).courts;
      expect(courts.length, who).toBe(3);
      for (const c of courts) expect(c.in_use_blockers, `${who}: ${c.court_id}`).toEqual([]);
      expect(got.blocked.length, `${who}: anti-vacuity, blocked candidates`).toBe(3);
      for (const b of got.blocked) expect(b, who).toEqual({ kind: "player_busy", person_name: "Ann Archer", court_name: "Court 1", blockers: [] });
      const wire = JSON.stringify([got.view, got.list]);
      expect(wire, `${who}: no id`).not.toContain(stuck);
      expect(wire, `${who}: no address`).not.toContain(address);
      checked++;
    }
    expect(checked, "anti-vacuity: every non-editor reader").toBe(2);
  });
});
