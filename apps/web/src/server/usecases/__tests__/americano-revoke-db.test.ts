// W7a app PR B, fix round 4 (re-review 3, M-3): a mexicano's redraw deletes the open round's matches and carries their live scoring links to the new match of
// the same court. An organiser whose screen still shows the old match presses Revoke. Driven through the route, as that screen sends it.
// Expected values: the ruling of 2026-12-07 (a link the organiser can see always ends; the permission check stays as strict), never the code under test.
import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it, vi } from "vitest";

const signedIn = vi.hoisted(() => ({ userId: "" }));
vi.mock("@/lib/auth", async (io) => ({
  ...(await io<typeof import("@/lib/auth")>()),
  requireUser: async () => ({ id: signedIn.userId }),
  getCurrentUser: async () => ({ id: signedIn.userId }),
  getActiveOrgId: async () => null,
}));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined, set: () => {}, delete: () => {} }), headers: async () => new Headers() }));

vi.mock("@/lib/rate-limit", async (io) => ({ ...(await io<typeof import("@/lib/rate-limit")>()), rateLimit: async () => undefined }));

import { sql, withTenant } from "@/lib/db";
import { DELETE } from "@/app/api/v1/fixtures/[id]/device-links/[linkId]/route";
import { POST } from "@/app/api/v1/fixtures/[id]/device-links/reissue/route";
import { markAmericanoLeave } from "../americano-roster";
import { ensureDeviceLink, resolveDeviceLinkToken } from "../device-links";
import { generateStageFixtures } from "../stages";
import { withdrawEntrantCascade } from "../withdrawal";
import { seedOwner } from "./_external-play-seed";
import { fixturesOf, playRoundGeneric, truthRig, type TruthRig } from "./_americano-truth-rig";

const HAS_DB = !!process.env.DATABASE_URL;
afterAll(async () => {
  if (!HAS_DB) return;
  const g = globalThis as { _sql?: { end(): Promise<void> } };
  const client = g._sql;
  g._sql = undefined;
  await client?.end();
});

async function revoke(userId: string, fixtureId: string, linkId: string) {
  signedIn.userId = userId;
  const res = await DELETE(new Request(`https://test.local/api/v1/fixtures/${fixtureId}/device-links/${linkId}`, { method: "DELETE" }), {
    params: Promise.resolve({ id: fixtureId, linkId }),
  });
  return { status: res.status, body: (await res.json()) as { data?: { fixture_id: string; revoked_at: string | null } } };
}
/** Revoke & reissue, as the panel sends it: the match its screen shows, and the link it shows as live. */
async function reissue(userId: string, fixtureId: string, linkId?: string) {
  signedIn.userId = userId;
  const res = await POST(new Request(`https://test.local/api/v1/fixtures/${fixtureId}/device-links/reissue`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ link_id: linkId }) }), {
    params: Promise.resolve({ id: fixtureId }),
  });
  return { status: res.status, data: ((await res.json()) as { data?: { id: string; fixture_id: string; secret: string } }).data };
}
const dead = (secret: string) => expect(resolveDeviceLinkToken(secret)).rejects.toMatchObject({ status: 401 });
const openRound = async (r: TruthRig) => (await fixturesOf(r.stageId)).filter((f) => f.round_no === 2).sort((a, b) => a.seq_in_round - b.seq_in_round);
const leaverOn = (r: TruthRig, f: { people: string[] }) => r.ids[r.persons.indexOf(f.people[0]!)]!;

/** Eleven players on two courts, round 2 drawn and not begun, and court 1's link on the organiser's screen. Two can leave and both courts stay. */
async function shown() {
  const r = await truthRig({ mode: "mexicano", players: 11, rounds: 9 });
  await playRoundGeneric(r, 1);
  await generateStageFixtures(r.auth, r.stageId);
  const courts = await openRound(r);
  expect(courts.length, "premise: two courts").toBe(2);
  const { row, secret } = await ensureDeviceLink(r.auth, courts[0]!.id, null);
  return { r, court: courts[0]!, other: courts[1]!, linkId: row.id, secret };
}
async function redrawn(r: TruthRig, oldId: string) {
  await withdrawEntrantCascade(r.auth, leaverOn(r, (await openRound(r))[0]!));
  const now = (await openRound(r))[0]!;
  expect(now.id, "premise: drawn again").not.toBe(oldId);
  return now;
}

describe("M-3 Revoke from a screen that still shows the match the redraw deleted", () => {
  it.skipIf(!HAS_DB)("ends the link where it is now, after one redraw and after two", async () => {
    // differential: "not found", while the printed QR still opens the new match.
    let checked = 0;
    for (const times of [1, 2]) {
      const { r, court, linkId, secret } = await shown();
      let now = court;
      for (let i = 0; i < times; i++) now = await redrawn(r, now.id);
      expect((await resolveDeviceLinkToken(secret)).fixture_id, "premise: the link moved").toBe(now.id);
      const answer = await revoke(r.auth.userId!, court.id, linkId);
      expect([answer.status, answer.body.data?.fixture_id, typeof answer.body.data?.revoked_at], `${times}`).toEqual([200, now.id, "string"]);
      await dead(secret);
      checked++;
    }
    expect(checked).toBe(2);
  }, 120_000);

  it.skipIf(!HAS_DB)("ends it when the Revoke arrives while the redraw is moving it", async () => {
    // differential: the row it waited for is gone when the wait ends, so it answered "not found" over a link that lives on.
    const { r, court, linkId, secret } = await shown();
    let revoking: ReturnType<typeof revoke> | undefined;
    await withTenant(r.auth.orgId, async (tx) => {
      const [{ pid }] = await tx<{ pid: number }[]>`select pg_backend_pid() as pid`;
      await markAmericanoLeave(tx, null, r.divisionId, leaverOn(r, court));
      revoking = revoke(r.auth.userId!, court.id, linkId);
      revoking.catch(() => undefined);
      await vi.waitFor(async () => {
        const [w] = await sql<{ n: number }[]>`select count(*)::int as n from pg_stat_activity where ${pid} = any(pg_blocking_pids(pid))`;
        expect(w!.n, "premise: the Revoke is waiting").toBeGreaterThan(0);
      }, { timeout: 15_000, interval: 50 });
    });
    expect((await openRound(r)).some((f) => f.id === court.id), "premise: drawn again").toBe(false);
    expect((await revoking!).status).toBe(200);
    await dead(secret);
  }, 60_000);

  it.skipIf(!HAS_DB)("stays refused for another club's owner and for a member who cannot manage the division", async () => {
    const { r, court, linkId, secret } = await shown();
    const stranger = await seedOwner();
    const [viewer] = await sql<{ id: string }[]>`insert into users (email, email_verified, display_name) values (${`viewer-${randomUUID()}@t.local`}, true, 'Viewer') returning id`;
    await sql`insert into org_members (org_id, user_id, role) values (${r.auth.orgId}, ${viewer!.id}, 'viewer')`;
    const callers = [stranger.userId!, viewer!.id];
    const before = [];
    for (const c of callers) before.push((await revoke(c, court.id, linkId)).status);
    await redrawn(r, court.id);
    const after = [];
    for (const c of callers) after.push((await revoke(c, court.id, linkId)).status);
    expect([before.every((s) => s === 401 || s === 403), after], "refused as before the redraw").toEqual([true, before]);
    expect((await resolveDeviceLinkToken(secret)).id, "and the link lives").toBe(linkId);
  }, 60_000);

  it.skipIf(!HAS_DB)("is still not found when the match named never held the link: one that stands, one nobody has, another club's and another court's", async () => {
    const { r, court, other, linkId, secret } = await shown();
    const elsewhere = await shown();
    const stands = (await revoke(r.auth.userId!, other.id, linkId)).status;
    await redrawn(r, court.id);
    await redrawn(elsewhere.r, elsewhere.court.id);
    const now = (await openRound(r))[1]!;
    const answers = [stands];
    for (const id of [now.id, randomUUID(), elsewhere.court.id, other.id]) answers.push((await revoke(r.auth.userId!, id, linkId)).status);
    // A redraw that was undone: its cleared row stays in the history, and the match it names stands again.
    await sql`
      insert into division_events (division_id, seq, type, payload)
      select ${r.divisionId}, max(seq) + 1, 'fixtures_cleared', ${sql.json({ stage_id: r.stageId, fixture_ids: [now.id], fixtures: [{ id: now.id, stage_id: r.stageId, round_no: 2, seq_in_round: 1 }] })} from division_events where division_id = ${r.divisionId}`;
    answers.push((await revoke(r.auth.userId!, now.id, linkId)).status);
    expect(answers).toEqual([404, 404, 404, 404, 404, 404]);
    expect((await resolveDeviceLinkToken(secret)).id).toBe(linkId);
  }, 60_000);
});

// Fix round 5. The same screen, the other button, under Revoke's own rules.
describe("Revoke & reissue from a screen that still shows the match the redraw deleted", () => {
  it.skipIf(!HAS_DB)("ends the old link and makes the new one for the new match, after one redraw and after two, and again from the same screen", async () => {
    // differential: "not found", while the lost QR still opens the new match.
    let checked = 0;
    for (const times of [1, 2]) {
      const { r, court, linkId, secret } = await shown();
      let now = court;
      for (let i = 0; i < times; i++) now = await redrawn(r, now.id);
      expect((await resolveDeviceLinkToken(secret)).fixture_id, "premise: the link moved").toBe(now.id);
      const first = await reissue(r.auth.userId!, court.id, linkId);
      expect([first.status, first.data?.fixture_id], `${times}`).toEqual([201, now.id]);
      await dead(secret);
      expect(await resolveDeviceLinkToken(first.data!.secret)).toMatchObject({ id: first.data!.id, fixture_id: now.id });
      const second = await reissue(r.auth.userId!, court.id, first.data!.id);
      expect([second.status, second.data?.fixture_id], `${times}: again`).toEqual([201, now.id]);
      await dead(first.data!.secret);
      checked++;
    }
    expect(checked).toBe(2);
  }, 120_000);

  for (const earlier of [0, 1]) {
    it.skipIf(!HAS_DB)(`follows it when it arrives while a redraw is moving the link, ${earlier === 0 ? "the first one" : "for the second time"}`, async () => {
      const { r, court, linkId, secret } = await shown();
      let held = court;
      for (let i = 0; i < earlier; i++) held = await redrawn(r, held.id);
      let pressing: ReturnType<typeof reissue> | undefined;
      await withTenant(r.auth.orgId, async (tx) => {
        const [{ pid }] = await tx<{ pid: number }[]>`select pg_backend_pid() as pid`;
        await markAmericanoLeave(tx, null, r.divisionId, leaverOn(r, held));
        pressing = reissue(r.auth.userId!, court.id, linkId);
        pressing.catch(() => undefined);
        await vi.waitFor(async () => {
          const [w] = await sql<{ n: number }[]>`select count(*)::int as n from pg_stat_activity where ${pid} = any(pg_blocking_pids(pid))`;
          expect(w!.n, "premise: it is waiting").toBeGreaterThan(0);
        }, { timeout: 15_000, interval: 50 });
      });
      const now = (await openRound(r))[0]!;
      expect(now.id, "premise: drawn again").not.toBe(held.id);
      const answer = await pressing!;
      expect([answer.status, answer.data?.fixture_id]).toEqual([201, now.id]);
      await dead(secret);
    }, 60_000);
  }

  it.skipIf(!HAS_DB)("stays refused for another club's owner and for a member who cannot manage the division", async () => {
    const { r, court, linkId, secret } = await shown();
    const stranger = await seedOwner();
    const [viewer] = await sql<{ id: string }[]>`insert into users (email, email_verified, display_name) values (${`viewer-${randomUUID()}@t.local`}, true, 'Viewer') returning id`;
    await sql`insert into org_members (org_id, user_id, role) values (${r.auth.orgId}, ${viewer!.id}, 'viewer')`;
    const callers = [stranger.userId!, viewer!.id];
    const before = [];
    for (const c of callers) before.push((await reissue(c, court.id, linkId)).status);
    await redrawn(r, court.id);
    const after = [];
    for (const c of callers) after.push((await reissue(c, court.id, linkId)).status);
    expect([before.every((s) => s === 401 || s === 403), after], "refused as before the redraw").toEqual([true, before]);
    expect((await resolveDeviceLinkToken(secret)).id, "and the link lives").toBe(linkId);
  }, 60_000);

  it.skipIf(!HAS_DB)("is still not found for a match nobody has, another club's and another court's; a match that stands is reissued itself, whatever link is named", async () => {
    const { r, court, other, linkId, secret } = await shown();
    const elsewhere = await shown();
    await redrawn(r, court.id);
    await redrawn(elsewhere.r, elsewhere.court.id);
    const answers = [];
    for (const id of [randomUUID(), elsewhere.court.id, other.id]) answers.push((await reissue(r.auth.userId!, id, linkId)).status);
    answers.push((await reissue(r.auth.userId!, court.id)).status); // its own old match, and no link named: as before
    expect(answers).toEqual([404, 404, 404, 404]);
    const standing = (await openRound(r))[1]!;
    const answer = await reissue(r.auth.userId!, standing.id, linkId);
    expect([answer.status, answer.data?.fixture_id]).toEqual([201, standing.id]);
    expect((await resolveDeviceLinkToken(secret)).id, "the first court's link lives").toBe(linkId);
  }, 60_000);
});
