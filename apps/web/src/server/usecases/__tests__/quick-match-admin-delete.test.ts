// /admin/quick-matches: staff take down a quick match (quick match streaming, Task 4), and the list's two streaming columns.
//
// Real Postgres, real quick matches, the real session (`createSession` on a jar), the real start path, tick and stop; the relay is the
// fake one on an injected clock. In a file of its own beside quick-match-admin.test.ts: a test that starts a guest stream takes turns with
// every other file that does (`takeGuestStreamTurn`), and that file's twenty seeded matches need no turn.
//
// And its two answers to a report about a video (controller additions, 2026-12-28): the match is found by the id the report's mail
// carries, and a stop that failed is told to the staff who pressed Delete.
//
// Expected values come from the design (docs/superpowers/specs/2026-12-27-quick-match-streaming-design.md §6: a stream that is starting
// holds one of the three places) and from the ruling that the delete is audited and that no home token is ever written down.
//
// ONE SPORT, on purpose (TEST-STRATEGY rule 6): no line under test reads a sport; every quick match here is badminton.
import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const jar = vi.hoisted(() => new Map<string, string>());
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => (jar.has(name) ? { name, value: jar.get(name)! } : undefined),
    set: (name: string, value: string) => { jar.set(name, value); },
    delete: (name: string) => { jar.delete(name); },
  }),
  headers: async () => new Headers(),
}));
vi.mock("@/lib/sentry", () => ({ captureError: vi.fn() }));
const capture = vi.hoisted(() => vi.fn<(args: unknown) => Promise<void>>(async () => undefined));
vi.mock("@/lib/posthog-server", async (orig) => ({
  ...(await orig<typeof import("@/lib/posthog-server")>()),
  captureServer: capture,
}));
const sink = vi.hoisted(() => ({ logged: [] as unknown[][] }));
vi.mock("@/server/logger", () => {
  const rec = (...a: unknown[]) => void sink.logged.push(a);
  const quiet: Record<string, unknown> = { info: rec, warn: rec, error: rec, debug: rec, trace: rec, fatal: rec };
  quiet.child = () => quiet;
  return { log: quiet };
});

import { createSession } from "@/lib/auth";
import { sql } from "@/lib/db";
import { AuthError } from "@/lib/errors";
import { QUICK_MATCH_SYSTEM_ORG_ID } from "@/lib/quick-match-constants";
import { __setRateLimitCounterForTests } from "@/lib/rate-limit";
import { HAS_DB, makeQuickMatchWithToken, registerCourtViewRig } from "@/server/tv/__tests__/_court-view-rig";
import type { QuickMatchRow } from "../quick-match-row";
import { adminDeleteQuickMatch, listQuickMatchesForAdmin } from "../quick-match-admin";
import { resolveQuickMatchToken } from "../quick-match-home";
import { readGuestStream, showGuestStreamCode, startGuestStream, stopGuestStream } from "../quick-match-stream";
import { tickSession, type SessionDeps } from "../stream-sessions";
import { type GuestRelay, guestRelay, guestStreamEnv, matchesOf, phoneScans, streamRow, takeGuestStreamTurn } from "./_guest-stream-rig";

registerCourtViewRig();
guestStreamEnv();
takeGuestStreamTurn();

const SEC = 1000;
const MIN = 60 * SEC;
const users: string[] = [];

let r: GuestRelay;
const deps = (): SessionDeps => r.deps;
beforeEach(() => {
  r = guestRelay();
  __setRateLimitCounterForTests(async () => ({ count: 1, ttlMs: 60_000 }));
  jar.clear();
  sink.logged.length = 0;
  capture.mockClear();
});
afterEach(() => __setRateLimitCounterForTests(null));
afterAll(async () => {
  if (!HAS_DB || users.length === 0) return;
  await sql`delete from staff_audit_log where actor_id = any(${users}::uuid[])`;
  await sql`delete from users where id = any(${users}::uuid[])`;
});

interface Made { qm: QuickMatchRow; token: string; m: string[] }
async function quickMatch(): Promise<Made> {
  const { qm, token } = await makeQuickMatchWithToken();
  const m = await matchesOf(qm.competitionId);
  expect(m.length, "PREMISE: a league of four has six matches").toBe(6);
  return { qm, token, m };
}
/** A phone scans the match's code, then the guest's Go live: starting, no picture yet. */
async function starting({ qm }: Made, fixtureId: string): Promise<string> {
  const { text } = await showGuestStreamCode(qm, fixtureId);
  await phoneScans(text, { at: r.deps.now() });
  return (await startGuestStream(qm, fixtureId, deps)).sessionId;
}
/** Go live, then the picture. */
async function live(made: Made, fixtureId: string): Promise<string> {
  const sessionId = await starting(made, fixtureId);
  r.tick(4 * SEC);
  expect((await readGuestStream(made.qm, fixtureId, deps)).active, "PREMISE: live").toMatchObject({ sessionId, state: "live" });
  return sessionId;
}
/** A fresh user, signed in: the jar holds only their session. */
async function signInAs(staff: boolean): Promise<string> {
  const [{ id }] = await sql<{ id: string }[]>`
    insert into users (email, display_name, email_verified, is_staff, staff_role)
    values (${`qm-admin-delete-${randomUUID()}@example.test`}, 'Quick match admin', true, ${staff}, ${staff ? "support" : null})
    returning id`;
  users.push(id);
  jar.clear();
  await createSession(id);
  return id;
}
const exists = async (id: string): Promise<boolean> => (await sql`select 1 from quick_matches where id = ${id}`).length === 1;
/** What the audit log holds about these ids, whoever wrote it. */
const audited = (...ids: string[]) => sql<{ actor_id: string; action: string; target_type: string; target_id: string; detail: unknown }[]>`
  select actor_id, action, target_type, target_id, detail from staff_audit_log where target_id = any(${ids}::text[]) order by created_at`;
const deletedEvents = () => capture.mock.calls.map(([a]) => a as { event: string }).filter((a) => a.event === "quick_match_deleted");
const refusalOf = (p: Promise<unknown>): Promise<unknown> => p.then(() => null, (e: unknown) => e);

describe.skipIf(!HAS_DB)("the list's streams and live", () => {
  it("each row counts its own streams, one that is starting included, and says whether one is on air now", async () => {
    const [none, over, twice, first] = [await quickMatch(), await quickMatch(), await quickMatch(), await quickMatch()];
    await signInAs(true);
    const rows = async () => {
      const list = await listQuickMatchesForAdmin({ onlyIds: [none, over, twice, first].map((x) => x.qm.id) });
      return Object.fromEntries(list.rows.map((x) => [x.id, { streams: x.streams, live: x.live }]));
    };
    const nothing = { streams: 0, live: false };
    expect(await rows(), "the empty case").toEqual({ [none.qm.id]: nothing, [over.qm.id]: nothing, [twice.qm.id]: nothing, [first.qm.id]: nothing });

    await stopGuestStream(over.qm, over.m[0]!, await live(over, over.m[0]!), deps);
    await stopGuestStream(twice.qm, twice.m[0]!, await live(twice, twice.m[0]!), deps);
    await live(twice, twice.m[1]!);
    const sid = await starting(first, first.m[0]!);
    expect(await streamRow(sid), "PREMISE: this one has no picture yet").toMatchObject({ started_at: null });
    expect(await rows()).toEqual({
      [none.qm.id]: nothing, [over.qm.id]: { streams: 1, live: false }, [twice.qm.id]: { streams: 2, live: true }, [first.qm.id]: { streams: 1, live: true },
    });
  });
});

describe.skipIf(!HAS_DB)("the match a report names", () => {
  it("is found by its id alone, whatever its age and under any filter; an id that is no quick match finds nothing", async () => {
    const [old, newer] = [await quickMatch(), await quickMatch()];
    await sql`update quick_matches set created_at = now() - interval '400 days' where id = ${old.qm.id}`;
    await signInAs(true);
    const found = async (id: string, filter?: "saved") => (await listQuickMatchesForAdmin({ id, filter })).rows.map((x) => x.id);
    const newest = await listQuickMatchesForAdmin({ onlyIds: [old.qm.id, newer.qm.id], limit: 1 });
    expect(newest, "PREMISE: past the cap, the list itself does not show it").toMatchObject({ rows: [{ id: newer.qm.id }], capped: true });
    expect(await found(old.qm.id)).toEqual([old.qm.id]);
    expect(await found(old.qm.id, "saved"), "PREMISE: nobody saved it").toEqual([old.qm.id]);
    expect(await found(old.qm.id.toUpperCase()), "as a mail client may spell it").toEqual([old.qm.id]);
    let nothing = 0;
    for (const id of [randomUUID(), "not-an-id", "", old.qm.competitionId]) {
      expect(await listQuickMatchesForAdmin({ id }), id).toEqual({ rows: [], capped: false });
      nothing++;
    }
    expect(nothing).toBe(4);
    await signInAs(false);
    for (const id of [old.qm.id, "not-an-id"]) expect(await refusalOf(listQuickMatchesForAdmin({ id })), id).toBeInstanceOf(AuthError);
  });
});

describe.skipIf(!HAS_DB)("staff delete a quick match", () => {
  it("a live one: its stream ends, it is gone and its link opens nothing, audited once with no token; a second delete finds nothing", async () => {
    const bad = await quickMatch();
    const bystander = await quickMatch();
    const sid = await live(bad, bad.m[0]!);
    const theirs = await live(bystander, bystander.m[0]!);
    const staff = await signInAs(true);
    expect(await resolveQuickMatchToken(bad.token), "PREMISE: the link works").not.toBeNull();
    sink.logged.length = 0;
    capture.mockClear();

    // The id as a client may spell it: what is written down is the row's own.
    expect(bad.qm.id.toUpperCase(), "PREMISE: the upper-case spelling differs").not.toBe(bad.qm.id);
    expect(await adminDeleteQuickMatch(bad.qm.id.toUpperCase(), deps)).toEqual({ streamLeftRunning: false });
    expect(await streamRow(sid), "stopped, not left running without its match").toMatchObject({ state: "completed", ended_at: expect.any(Date) });
    expect(await exists(bad.qm.id)).toBe(false);
    expect(await resolveQuickMatchToken(bad.token)).toBeNull();
    expect(await streamRow(theirs), "another quick match's stream runs on").toMatchObject({ state: "live" });
    expect(await exists(bystander.qm.id)).toBe(true);

    const record = await audited(bad.qm.id, bad.qm.id.toUpperCase());
    expect(record).toEqual([{
      actor_id: staff, action: "quick_match_delete", target_type: "quick_match", target_id: bad.qm.id,
      detail: { competition_id: bad.qm.competitionId, stream_left_running: false },
    }]);
    expect(deletedEvents()).toEqual([{
      event: "quick_match_deleted", distinctId: staff, orgId: QUICK_MATCH_SYSTEM_ORG_ID,
      properties: { quick_match_id: bad.qm.id, via: "staff", sport_key: "badminton", kind: "pair" },
    }]);

    const again = await refusalOf(adminDeleteQuickMatch(bad.qm.id, deps));
    expect(again).toMatchObject({ status: 404 });
    expect(await audited(bad.qm.id), "nothing more was deleted, nothing more is recorded").toEqual(record);
    expect(deletedEvents()).toHaveLength(1);

    const written = JSON.stringify([record, sink.logged, capture.mock.calls, String(again)]);
    expect(bad.token.length, "PREMISE: a real token").toBeGreaterThan(20);
    expect(written).toContain(bad.qm.id);
    expect(written).not.toContain(bad.token);
  });

  it("one that never streamed: deleted, and the relay is never built", async () => {
    const { qm } = await quickMatch();
    await signInAs(true);
    sink.logged.length = 0;   // the create logs its own scheduling
    expect(await adminDeleteQuickMatch(qm.id, () => { throw new Error("nothing to stop: the relay must not be built"); }))
      .toEqual({ streamLeftRunning: false });
    expect(await exists(qm.id)).toBe(false);
    expect(await audited(qm.id)).toHaveLength(1);
    expect(sink.logged).toEqual([]);
  });

  it("pressed by several people at once: one of them deleted it, and only that one is recorded", async () => {
    const { qm } = await quickMatch();
    const staff = await signInAs(true);
    const answers = await Promise.all(Array.from({ length: 4 }, () => refusalOf(adminDeleteQuickMatch(qm.id, deps))));
    expect(answers.filter((e) => e === null)).toHaveLength(1);
    expect(answers.filter((e) => (e as { status?: number } | null)?.status === 404)).toHaveLength(3);
    expect(await audited(qm.id)).toMatchObject([{ actor_id: staff }]);
    expect(deletedEvents()).toHaveLength(1);
  });

  it("a stop that fails does not hold the delete back, as for the saver's Delete: staff are told, the record and the log say so, and the stream ends at its own limit", async () => {
    const made = await quickMatch();
    const sid = await live(made, made.m[0]!);
    await signInAs(true);
    sink.logged.length = 0;
    expect(await adminDeleteQuickMatch(made.qm.id, () => { throw new Error("CLOUDFLARE_ACCOUNT_ID is not set"); })).toEqual({ streamLeftRunning: true });
    expect(await exists(made.qm.id)).toBe(false);
    expect(JSON.stringify(sink.logged)).toContain(sid);
    expect(await audited(made.qm.id)).toMatchObject([{ detail: { competition_id: made.qm.competitionId, stream_left_running: true } }]);

    // What the page then tells staff: it ends by itself, its match gone, at its time limit and not before.
    const left = await streamRow(sid);
    expect(left).toMatchObject({ state: "live", fixture_id: null, max_duration_minutes: 60 });
    r.tick(61 * MIN);
    await tickSession(sid, r.deps, "sweep");
    expect(await streamRow(sid)).toMatchObject({ state: "completed", ended_at: expect.any(Date) });
  });

  it("a stream whose own match is already gone cannot be stopped: staff are told that too", async () => {
    const made = await quickMatch();
    const sid = await live(made, made.m[0]!);
    await sql`delete from fixtures where id = ${made.m[0]!}`;
    expect(await streamRow(sid), "PREMISE: on air, and its match is gone").toMatchObject({ state: "live", fixture_id: null });
    await signInAs(true);
    expect(await adminDeleteQuickMatch(made.qm.id, deps)).toEqual({ streamLeftRunning: true });
    expect(await exists(made.qm.id)).toBe(false);
  });

  it("anyone else is refused before anything is looked up: the same answer for a real id, an unknown one and nonsense; nothing changes", async () => {
    const made = await quickMatch();
    const sid = await live(made, made.m[0]!);
    const callers: [who: string, signIn: () => Promise<unknown>, message: string][] = [
      ["no session", async () => { jar.clear(); }, "Not authenticated"],
      ["a signed-in person who is not staff", () => signInAs(false), "Staff access required"],
    ];
    let refused = 0;
    for (const [who, signIn, message] of callers) {
      await signIn();
      for (const id of [made.qm.id, randomUUID(), "not-an-id"]) {
        const e = await refusalOf(adminDeleteQuickMatch(id, deps));
        expect(e, `${who}: ${id}`).toBeInstanceOf(AuthError);
        expect((e as Error).message, `${who}: ${id}`).toBe(message);
        refused++;
      }
    }
    expect(refused).toBe(6);
    expect(await exists(made.qm.id)).toBe(true);
    expect(await streamRow(sid)).toMatchObject({ state: "live" });
    expect(await audited(made.qm.id)).toEqual([]);
  });

  it("an id that is no quick match is a 404 and records nothing", async () => {
    await signInAs(true);
    const unknown = [randomUUID(), "not-an-id"];
    for (const id of unknown) expect(await refusalOf(adminDeleteQuickMatch(id, deps)), id).toMatchObject({ status: 404 });
    expect(await audited(...unknown)).toEqual([]);
    expect(deletedEvents()).toEqual([]);
  });
});
