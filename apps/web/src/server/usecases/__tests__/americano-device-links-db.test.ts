// W7a app PR B, T15 fix round 3 (re-review 2, E-2): a mexicano's open round is drawn again by deleting its courts and writing new ones, and a court's
// scoring link (the QR on its printed sheet) hangs on the match. Driven through the real doors; links resolved as a scorer's phone does.
// Expected values: RB7-O8 and the ruling of 2026-12-07 (links are carried by court, as officials are), never the code under test.
import { afterAll, describe, expect, it, vi } from "vitest";
import { sql } from "@/lib/db";
import { createDeviceLink, ensureDeviceLink, provideSealedLink, resolveDeviceLinkToken, revokeDeviceLink } from "../device-links";
import { generateStageFixtures } from "../stages";
import { withdrawEntrantCascade } from "../withdrawal";
import { fixturesOf, playRoundGeneric, truthRig } from "./_americano-truth-rig";

const HAS_DB = !!process.env.DATABASE_URL;

afterAll(async () => {
  if (!HAS_DB) return;
  const g = globalThis as { _sql?: { end(): Promise<void> } };
  const client = g._sql;
  g._sql = undefined;
  await client?.end();
});

describe("E-2 a mexicano's open round keeps its scoring links", () => {
  it.skipIf(!HAS_DB)("RB7-O8 each court's live link opens the new match on that court; a revoked and an expired one stay dead", async () => {
    // differential: device_links cascades with the deleted fixture, so a printed sheet answers LINK_INVALID.
    const r = await truthRig({ mode: "mexicano", players: 9, rounds: 9 });
    await playRoundGeneric(r, 1);
    await generateStageFixtures(r.auth, r.stageId);
    const courts = (await fixturesOf(r.stageId)).filter((f) => f.round_no === 2);
    expect(courts.length, "premise: two courts").toBe(2);
    const lost = await createDeviceLink(r.auth, courts[0]!.id, "lost");
    await revokeDeviceLink(r.auth, courts[0]!.id, lost.id);
    const links = [];
    for (const c of courts) links.push({ court: c.seq_in_round, secret: (await ensureDeviceLink(r.auth, c.id, null)).secret });
    const old = await createDeviceLink(r.auth, courts[1]!.id, "old"); // revokes court 2's; put that one back, and let this one run out
    await sql`update device_links set expires_at = now() - interval '1 hour' where id = ${old.id}`;
    await sql`update device_links set revoked_at = null where fixture_id = ${courts[1]!.id} and id <> ${old.id}`;
    await withdrawEntrantCascade(r.auth, r.ids[r.persons.indexOf(courts[0]!.people[0]!)]!);
    const after = (await fixturesOf(r.stageId)).filter((f) => f.round_no === 2);
    expect(after.some((f) => courts.some((c) => c.id === f.id)), "premise: drawn again").toBe(false);
    for (const l of links) expect((await resolveDeviceLinkToken(l.secret)).fixture_id, `court ${l.court}`).toBe(after.find((f) => f.seq_in_round === l.court)!.id);
    for (const dead of [lost.secret, old.secret]) await expect(resolveDeviceLinkToken(dead)).rejects.toMatchObject({ status: 401 });
    expect((await ensureDeviceLink(r.auth, after[0]!.id, null)).secret, "a reprint shows the same QR").toBe(links[0]!.secret);
    expect((await sql<{ n: number }[]>`select count(*)::int as n from device_links where fixture_id in ${sql(after.map((f) => f.id))}`)[0]!.n, "the live ones only").toBe(2);
  });

  it.skipIf(!HAS_DB)("RB7-O8 a court the new round does not have takes its link with it", async () => {
    const r = await truthRig({ mode: "mexicano", players: 8, rounds: 9 });
    await playRoundGeneric(r, 1);
    await generateStageFixtures(r.auth, r.stageId);
    const courts = (await fixturesOf(r.stageId)).filter((f) => f.round_no === 2);
    const links = [];
    for (const c of courts) links.push((await ensureDeviceLink(r.auth, c.id, null)).secret);
    await withdrawEntrantCascade(r.auth, r.ids[0]!);
    const after = (await fixturesOf(r.stageId)).filter((f) => f.round_no === 2);
    expect([courts.length, after.length], "premise: seven players fill one court of two").toEqual([2, 1]);
    expect((await resolveDeviceLinkToken(links[0]!)).fixture_id).toBe(after[0]!.id);
    await expect(resolveDeviceLinkToken(links[1]!)).rejects.toMatchObject({ status: 401 });
  });

  for (const door of ["a phone opening the match (its row, then its links)", "the console minting a link (the links, then the row's key)"] as const) {
    it.skipIf(!HAS_DB)(`RB7-O8 a redraw waits for ${door}, and carries the link it made`, async () => {
      // differential: with the link lock taken before the match's row, or the row held against a link's foreign key, the two wait on each other and
      // Postgres kills one (40P01).
      const r = await truthRig({ mode: "mexicano", players: 9, rounds: 9 });
      await playRoundGeneric(r, 1);
      await generateStageFixtures(r.auth, r.stageId);
      const court = (await fixturesOf(r.stageId)).find((f) => f.round_no === 2)!;
      let leaving: Promise<unknown> | undefined;
      const secret = await sql.begin(async (tx) => {
        if (door.startsWith("a phone")) await tx`select id from fixtures where id = ${court.id} for share`;
        else await tx`select pg_advisory_xact_lock(hashtext(${"device_link:" + court.id}))`;
        const [{ pid }] = await tx<{ pid: number }[]>`select pg_backend_pid() as pid`;
        leaving = withdrawEntrantCascade(r.auth, r.ids[r.persons.indexOf(court.people[0]!)]!);
        leaving.catch(() => undefined);
        await vi.waitFor(async () => {
          const [w] = await sql<{ n: number }[]>`select count(*)::int as n from pg_stat_activity where ${pid} = any(pg_blocking_pids(pid))`;
          expect(w!.n, "premise: the redraw is waiting").toBeGreaterThan(0);
        }, { timeout: 15_000, interval: 50 });
        const link = await provideSealedLink(tx as never, court.id, r.auth.userId!);
        return link.kind === "link" ? link.secret : null;
      });
      await leaving;
      const after = (await fixturesOf(r.stageId)).find((f) => f.round_no === 2 && f.seq_in_round === court.seq_in_round)!;
      expect(after.id, "premise: drawn again").not.toBe(court.id);
      expect((await resolveDeviceLinkToken(secret!)).fixture_id).toBe(after.id);
    }, 60_000);
  }
});
