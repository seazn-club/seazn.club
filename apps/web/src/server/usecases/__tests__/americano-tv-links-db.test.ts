// W7a app PR B meets main's court screens (#1374, V578/V579): a court's screen shows a live scoring link for its match (`device_links.tv_link_id`), and
// a redraw changes that match. Expected values: RB7-O8 and the rulings of 2026-12-07 (a screen's link moves with its court as any live link does, and
// main's own rules for it still hold: off, revoked or regenerated is dead), never the code under test. The screen's real doors
// throughout (`getCourtView`, `getScoringQrUrl`, the switch, Revoke); links resolved as a scorer's phone does.
import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, describe, expect, it, vi } from "vitest";
import { sql, withTenant } from "@/lib/db";
import { POST } from "@/app/api/v1/fixtures/[id]/events/route";
import { mayBeScreenScan, requireFixtureActor } from "@/server/api-v1/auth";
import { getCourtView } from "@/server/tv/court-view";
import { createTvLink, generateTvCode, regenerateTvLink, resolveTvCode, revokeTvLink, setScoringQr, type TvLink } from "@/server/tv/links";
import { getScoringQrUrl } from "@/server/tv/scoring-qr";
import { createDeviceLink, ensureDeviceLink, provideSealedLink, provideTvScoringLink, resolveDeviceLinkToken, revokeTvScoringLinks } from "../device-links";
import { openMatchForCode } from "../match-day-code-open";
import { mintMatchDayCode } from "../match-day-codes";
import { generateStageFixtures } from "../stages";
import { withdrawEntrantCascade } from "../withdrawal";
import { fixturesOf, playRoundGeneric, truthRig, type TruthFx, type TruthRig } from "./_americano-truth-rig";

const HAS_DB = !!process.env.DATABASE_URL;
vi.stubEnv("DEVICE_LINK_KEK", randomBytes(32).toString("hex")); // every mint seals; a throwaway key, never the developer's
vi.stubEnv("OAUTH_BASE_URL", "https://md.test.seazn.club"); // a Match Day code opens a match on an https origin only

afterAll(async () => {
  vi.unstubAllEnvs();
  if (!HAS_DB) return;
  const g = globalThis as { _sql?: { end(): Promise<void> } };
  const client = g._sql;
  g._sql = undefined;
  await client?.end();
});

interface Screened {
  r: TruthRig;
  screen: TvLink;
  courtId: string;
  /** Round 2's match on the screen's court. */
  match: TruthFx;
}

async function newCourt(r: TruthRig): Promise<string> {
  const [venue] = await sql<{ id: string }[]>`
    insert into venues (org_id, name) values (${r.auth.orgId}, ${"Hall " + randomUUID().slice(0, 6)}) returning id`;
  const [court] = await sql<{ id: string }[]>`
    insert into courts (venue_id, org_id, name, tags) values (${venue!.id}, ${r.auth.orgId}, 'Court 1', ${sql.array([])}) returning id`;
  return court!.id;
}

/** Nine players, round 1 played, round 2 drawn and unplayed; its court 1 on a real court, planned for now, with a screen whose scoring QR is on. */
async function screened(mode: "americano" | "mexicano"): Promise<Screened> {
  const r = await truthRig({ mode, players: 9, rounds: 9 });
  await playRoundGeneric(r, 1);
  if (mode === "mexicano") await generateStageFixtures(r.auth, r.stageId);
  const match = (await fixturesOf(r.stageId)).find((f) => f.round_no === 2 && f.seq_in_round === 1)!;
  const courtId = await newCourt(r);
  await sql`update fixtures set court_id = ${courtId}, scheduled_at = now() where id = ${match.id}`;
  const screen = await createTvLink(r.auth, { kind: "court", competitionId: r.competitionId, courtId, scoringQr: true });
  return { r, screen, courtId, match };
}

/** What a phone scans off the screen now: the secret in the path its QR draws. */
async function scan(s: Screened): Promise<string> {
  const offered = (await getCourtView(s.screen.code)).scoringQr.fixtureId;
  expect(offered, "premise: the screen offers a match").not.toBeNull();
  const path = await getScoringQrUrl(s.screen, offered!);
  expect(path, "premise: the screen shows a scoring QR").not.toBeNull();
  return path!.slice("/score/".length);
}

/** A player of the screen's match leaves, which draws its round again. */
const leave = (s: Screened) => withdrawEntrantCascade(s.r.auth, s.r.ids[s.r.persons.indexOf(s.match.people[0]!)]!);

const courtNow = async (s: Screened) => (await fixturesOf(s.r.stageId)).find((f) => f.round_no === 2 && f.seq_in_round === 1)!;

async function namesOf(f: TruthFx): Promise<string[]> {
  const rows = await sql<{ id: string; display_name: string }[]>`select id, display_name from entrants where id in ${sql([f.home, f.away])}`;
  return [f.home, f.away].map((id) => rows.find((e) => e.id === id)!.display_name);
}

const bearer = (secret: string) => new Request("http://t/", { headers: { authorization: `Bearer ${secret}` } });

async function waitUntilBlockedBy(pid: number, what: string): Promise<void> {
  await vi.waitFor(async () => {
    const [w] = await sql<{ n: number }[]>`select count(*)::int as n from pg_stat_activity where ${pid} = any(pg_blocking_pids(pid))`;
    expect(w!.n, `premise: ${what} is waiting`).toBeGreaterThan(0);
  }, { timeout: 15_000, interval: 50 });
}

/** The connection that waits for `pid`. */
async function blockedBy(pid: number): Promise<number> {
  const [w] = await sql<{ pid: number }[]>`select pid from pg_stat_activity where ${pid} = any(pg_blocking_pids(pid)) limit 1`;
  return w!.pid;
}

/** The org's live links whose match is gone (RB7-O8: none, whoever was first). */
const strays = (r: TruthRig) => sql`
  select dl.id from device_links dl
   where dl.org_id = ${r.auth.orgId} and dl.revoked_at is null and not exists (select 1 from fixtures f where f.id = dl.fixture_id)`;

/** Eight players on two courts, round 1 played: when the eighth leaves, seven are one court, and the redraw drops every later match of court 2.
 *  `match` is round 2's of them, on a real court and planned for now. */
async function dropping(): Promise<{ r: TruthRig; match: TruthFx; leave: () => Promise<unknown> }> {
  const r = await truthRig({ mode: "americano", players: 8, rounds: 7 });
  await playRoundGeneric(r, 1);
  const match = (await fixturesOf(r.stageId)).find((f) => f.round_no === 2 && f.seq_in_round === 2)!;
  await sql`update fixtures set court_id = ${await newCourt(r)}, scheduled_at = now() where id = ${match.id}`;
  return { r, match, leave: () => withdrawEntrantCascade(r.auth, r.ids[7]!) };
}

/** The regenerated screen makes a scoring link of its own, on the match its court has now. */
async function freshScreenScores(s: Screened, screen: TvLink, oldSecret: string, fixtureId: string): Promise<void> {
  expect(screen.id, "premise: a new screen").not.toBe(s.screen.id);
  const next = await scan({ ...s, screen });
  expect(next).not.toBe(oldSecret);
  expect(await resolveDeviceLinkToken(next)).toMatchObject({ fixture_id: fixtureId, tv_link_id: screen.id });
}

const standing = async (r: TruthRig, id: string) => (await fixturesOf(r.stageId)).some((f) => f.id === id);

describe("a court's screen after its match is drawn again", () => {
  for (const mode of ["americano", "mexicano"] as const) {
    it.skipIf(!HAS_DB)(`RB7-O8 ${mode}: the screen shows the new players, its QR is the same one, and a phone that scanned it scores for them`, async () => {
      // differential: a screen's link left behind with the deleted match answers LINK_INVALID to the phone that scanned it.
      const s = await screened(mode);
      const secret = await scan(s);
      const before = await namesOf(s.match);
      await leave(s);
      const after = await courtNow(s);
      expect(after.id === s.match.id, "premise: an americano's match is redrawn in place, a mexicano's is a new one").toBe(mode === "americano");
      expect(after.people, "premise: the leaver is off the court").not.toContain(s.match.people[0]);
      const view = await getCourtView(s.screen.code);
      expect(view.match?.fixtureId).toBe(after.id);
      expect(view.match?.sides.map((x) => x.name)).toEqual(await namesOf(after));
      expect(view.match?.sides.map((x) => x.name)).not.toEqual(before);
      expect(await scan(s), "the same QR").toBe(secret);
      const link = await resolveDeviceLinkToken(secret);
      expect([link.fixture_id, link.tv_link_id]).toEqual([after.id, s.screen.id]);
      expect(mayBeScreenScan(await requireFixtureActor(bearer(secret), after.id, "score")), "still a screen's scan").toBe(true);
      if (mode === "mexicano") {
        await expect(requireFixtureActor(bearer(secret), s.match.id, "score")).rejects.toMatchObject({ status: 409, code: "FIXTURE_PLAYERS_CHANGED" });
      }
    }, 60_000);
  }

  for (const end of ["switched off and on again", "revoked", "regenerated"] as const) {
    it.skipIf(!HAS_DB)(`V579 a screen ${end} after a redraw: the link that moved with the court is dead`, async () => {
      const s = await screened("mexicano");
      const secret = await scan(s);
      await leave(s);
      expect((await resolveDeviceLinkToken(secret)).fixture_id, "premise: it moved").toBe((await courtNow(s)).id);
      if (end === "revoked") await revokeTvLink(s.r.auth, s.screen.id);
      else if (end === "regenerated") await regenerateTvLink(s.r.auth, s.screen.id);
      else for (const on of [false, true]) await setScoringQr(s.r.auth, s.screen.id, on);
      await expect(resolveDeviceLinkToken(secret)).rejects.toMatchObject({ status: 401, code: "LINK_REVOKED" });
    }, 60_000);
  }

  it.skipIf(!HAS_DB)("Revoke & reissue from a panel that still shows the old match: the sheet's link and the screen's are both dead on the new one", async () => {
    // differential: the reissue ends the links of the match it names, which is gone; or it leaves the screen's link alone, as a plain print does.
    const s = await screened("mexicano");
    const scanned = await scan(s);
    const sheet = await ensureDeviceLink(s.r.auth, s.match.id, null);
    expect(sheet.secret, "premise: two links on one court").not.toBe(scanned);
    await leave(s);
    const now = await courtNow(s);
    expect(now.id, "premise: drawn again").not.toBe(s.match.id);
    for (const secret of [scanned, sheet.secret]) expect((await resolveDeviceLinkToken(secret)).fixture_id, "premise: it moved").toBe(now.id);
    const fresh = await createDeviceLink(s.r.auth, s.match.id, null, sheet.row.id);
    expect(fresh.fixture_id).toBe(now.id);
    for (const [whose, secret] of [["the sheet's", sheet.secret], ["the screen's", scanned]] as const) {
      await expect(resolveDeviceLinkToken(secret), whose).rejects.toMatchObject({ status: 401, code: "LINK_REVOKED" });
    }
    expect((await resolveDeviceLinkToken(fresh.secret)).id, "the new one lives").toBe(fresh.id);
    const next = await scan(s);
    expect(next, "the screen makes its next link itself").not.toBe(scanned);
    expect(await resolveDeviceLinkToken(next)).toMatchObject({ fixture_id: now.id, tv_link_id: s.screen.id });
    expect((await resolveDeviceLinkToken(fresh.secret)).id, "and leaves the sheet's alone").toBe(fresh.id);
  }, 60_000);

  for (const door of ["the screen's own poll", "Revoke", "Regenerate"] as const) {
    it.skipIf(!HAS_DB)(`RB7-O8 a redraw and ${door} at once: neither is killed`, async () => {
      // differential: each holds the screen's row and then asks for what the redraw holds (the match's link lock; the link's row), while the redraw
      // asks for the screen's row by the moved link's foreign key. Postgres kills one (40P01).
      const s = await screened("mexicano");
      const secret = await scan(s);
      const freshCode = generateTvCode();
      let leaving: Promise<unknown> | undefined;
      await withTenant(s.r.auth.orgId, async (tx) => {
        await tx`select id from tv_links where id = ${s.screen.id} for update`; // the first thing each door does
        const [{ pid }] = await tx<{ pid: number }[]>`select pg_backend_pid() as pid`;
        leaving = leave(s);
        leaving.catch(() => undefined);
        await waitUntilBlockedBy(pid, "the redraw");
        if (door !== "the screen's own poll") {
          await tx`update tv_links set revoked_at = now() where id = ${s.screen.id}`;
          expect(await revokeTvScoringLinks(tx, s.screen.id)).toBe(1);
          if (door === "Regenerate") {
            await tx`
              insert into tv_links (code, kind, org_id, competition_id, court_id, scoring_qr, scoring_qr_by)
              select ${freshCode}, kind, org_id, competition_id, court_id, scoring_qr, scoring_qr_by from tv_links where id = ${s.screen.id}`;
          }
        } else expect((await provideTvScoringLink(tx, s.screen.id, s.match.id))?.secret).toBe(secret);
      });
      await leaving;
      const after = await courtNow(s);
      expect(after.id, "premise: drawn again").not.toBe(s.match.id);
      expect(await strays(s.r), "no live link without a match").toHaveLength(0);
      if (door === "the screen's own poll") {
        expect((await resolveDeviceLinkToken(secret)).fixture_id).toBe(after.id);
        return;
      }
      await expect(resolveDeviceLinkToken(secret)).rejects.toMatchObject({ status: 401 }); // revoked first, so it was not moved: it went with the old match
      if (door === "Regenerate") await freshScreenScores(s, (await resolveTvCode(freshCode))!, secret, after.id);
    }, 60_000);
  }

  it.skipIf(!HAS_DB)("RB7-O8 Regenerate while a redraw has the screen's link in hand: neither is killed, and the link that moved is dead", async () => {
    // differential: a redraw that has not taken the screen first holds the link and asks for the screen's row as it puts the link back, while Regenerate
    // holds the screen and asks for the link. Postgres kills one (40P01).
    const s = await screened("mexicano");
    const secret = await scan(s);
    const sheet = await ensureDeviceLink(s.r.auth, s.match.id, null);
    await sql`update device_links set revoked_at = now() where id = ${sheet.row.id}`; // dead, so it is not lifted: it goes as the match is deleted
    let leaving: Promise<unknown> | undefined;
    let fresh: Promise<TvLink> | undefined;
    await sql.begin(async (tx) => {
      await tx`select id from device_links where id = ${sheet.row.id} for update`; // the redraw asks for it after the lift, before the link is put back
      const [{ pid }] = await tx<{ pid: number }[]>`select pg_backend_pid() as pid`;
      leaving = leave(s);
      leaving.catch(() => undefined);
      await waitUntilBlockedBy(pid, "the redraw");
      const redraw = await blockedBy(pid);
      fresh = regenerateTvLink(s.r.auth, s.screen.id);
      fresh.catch(() => undefined);
      await waitUntilBlockedBy(redraw, "Regenerate");
    });
    const [, screen] = await Promise.all([leaving, fresh]);
    const after = await courtNow(s);
    expect(after.id, "premise: drawn again").not.toBe(s.match.id);
    expect(await strays(s.r), "no live link without a match").toHaveLength(0);
    await expect(resolveDeviceLinkToken(secret)).rejects.toMatchObject({ status: 401, code: "LINK_REVOKED" });
    await freshScreenScores(s, screen!, secret, after.id);
  }, 60_000);

  it.skipIf(!HAS_DB)("V579 a screen switched off while its link is being moved: switching it on again does not bring that link back", async () => {
    // differential: the switch-off stamps the rows it finds, and the redraw has taken this one off the old match and not yet put it on the new.
    const s = await screened("mexicano");
    const secret = await scan(s);
    let leaving: Promise<unknown> | undefined;
    let off: Promise<unknown> | undefined;
    await sql.begin(async (tx) => {
      await tx`select id from courts where id = ${s.courtId} for update`; // the redraw asks for it after the lift, before the link is put back
      const [{ pid }] = await tx<{ pid: number }[]>`select pg_backend_pid() as pid`;
      leaving = leave(s);
      leaving.catch(() => undefined);
      await waitUntilBlockedBy(pid, "the redraw");
      const [{ redraw }] = await sql<{ redraw: number }[]>`select pid as redraw from pg_stat_activity where ${pid} = any(pg_blocking_pids(pid)) limit 1`;
      off = setScoringQr(s.r.auth, s.screen.id, false);
      off.catch(() => undefined);
      await waitUntilBlockedBy(redraw, "the switch");
    });
    await Promise.all([leaving, off]);
    await setScoringQr(s.r.auth, s.screen.id, true);
    await expect(resolveDeviceLinkToken(secret)).rejects.toMatchObject({ status: 401 });
  }, 60_000);

  it.skipIf(!HAS_DB)("RB7-O8 a redraw never waits for a screen it did not take first: that screen's link goes with the old match", async () => {
    // differential: the match has left the screen's court, so the screen is not one the redraw takes; a link carried for it asks for the screen's row
    // late, with the link locks in hand, which is the deadlock above.
    const s = await screened("mexicano");
    const secret = await scan(s);
    await sql`update fixtures set court_id = null where id = ${s.match.id}`;
    const left = await withTenant(s.r.auth.orgId, async (tx) => {
      await tx`select id from tv_links where id = ${s.screen.id} for update`;
      const leaving = leave(s).then(() => "done");
      leaving.catch(() => undefined);
      return Promise.race([leaving, new Promise((ok) => setTimeout(() => ok("waited for the screen"), 20_000))]);
    });
    expect(left).toBe("done");
    expect((await courtNow(s)).id, "premise: drawn again").not.toBe(s.match.id);
    await expect(resolveDeviceLinkToken(secret)).rejects.toMatchObject({ status: 401 });
  }, 60_000);

  it.skipIf(!HAS_DB)("RB7-O8 an americano redraw that drops two of a court's matches, and the court's screen moving its QR from one to the other: neither is killed", async () => {
    // differential: the screen has ended its link on the one match and asks for the other's row, by the new link's foreign key; the redraw has deleted
    // both and asks for the ended link, by the delete's cascade. Postgres kills one (40P01).
    const r = await truthRig({ mode: "americano", players: 8, rounds: 7 });
    await playRoundGeneric(r, 1);
    const court2 = (await fixturesOf(r.stageId)).filter((f) => f.seq_in_round === 2 && (f.round_no === 2 || f.round_no === 3));
    const [next, later] = [court2.find((f) => f.round_no === 2)!, court2.find((f) => f.round_no === 3)!];
    const courtId = await newCourt(r);
    await sql`update fixtures set court_id = ${courtId}, scheduled_at = now() where id = ${later.id}`;
    const screen = await createTvLink(r.auth, { kind: "court", competitionId: r.competitionId, courtId, scoringQr: true });
    await scan({ r, screen, courtId, match: later });
    const [old] = await sql<{ id: string }[]>`select id from device_links where tv_link_id = ${screen.id} and fixture_id = ${later.id} and revoked_at is null`;
    expect(old, "premise: the screen's link is on round 3's match").toBeDefined();
    await sql`update fixtures set court_id = ${courtId}, scheduled_at = now() - interval '1 minute' where id = ${next.id}`; // the organiser moves round 2's here
    let leaving: Promise<unknown> | undefined;
    let moved: Awaited<ReturnType<typeof provideTvScoringLink>> = null;
    await withTenant(r.auth.orgId, async (tx) => {
      // What the mint holds just before it writes the new link: the screen, and its last link.
      await tx`select id from tv_links where id = ${screen.id} for update`;
      await tx`select id from device_links where id = ${old!.id} for update`;
      const [{ pid }] = await tx<{ pid: number }[]>`select pg_backend_pid() as pid`;
      leaving = withdrawEntrantCascade(r.auth, r.ids[7]!);
      leaving.catch(() => undefined);
      await waitUntilBlockedBy(pid, "the redraw");
      moved = await provideTvScoringLink(tx, screen.id, next.id);
    });
    await leaving;
    expect(moved, "the screen had its new link").toMatchObject({ minted: true });
    const ids = (await fixturesOf(r.stageId)).map((f) => f.id);
    expect([ids.includes(next.id), ids.includes(later.id)], "premise: seven players are one court, so the redraw dropped both").toEqual([false, false]);
    expect((await sql`select 1 from device_links where tv_link_id = ${screen.id}`).length, "and their links went with them").toBe(0);
  }, 60_000);

  it.skipIf(!HAS_DB)("RB7-O8 a Match Day code opens a match, and an americano redraw drops it: neither is killed, and the link goes with the match", async () => {
    // differential: the open holds the match's row and asks for its link lock; a redraw that takes the link lock first holds it and asks for the row.
    // Postgres kills one (40P01).
    const { r, match, leave: leaves } = await dropping();
    let leaving: Promise<unknown> | undefined;
    const opened = await withTenant(r.auth.orgId, async (tx) => {
      await tx`select id from fixtures where id = ${match.id} for share`; // the first thing the open does
      const [{ pid }] = await tx<{ pid: number }[]>`select pg_backend_pid() as pid`;
      leaving = leaves();
      leaving.catch(() => undefined);
      await waitUntilBlockedBy(pid, "the redraw");
      return provideSealedLink(tx, match.id, r.auth.userId!);
    });
    await leaving;
    expect(opened, "the phone had its link").toMatchObject({ kind: "link", minted: true });
    expect(await standing(r, match.id), "premise: dropped").toBe(false);
    expect(await strays(r), "no live link without a match").toHaveLength(0);
    if (opened.kind === "link") await expect(resolveDeviceLinkToken(opened.secret)).rejects.toMatchObject({ status: 401, code: "LINK_INVALID" });
  }, 60_000);

  it.skipIf(!HAS_DB)("RB7-O8 Show QR on a match, and an americano redraw drops it: neither is killed, and the link goes with the match", async () => {
    // differential: Show QR holds the match's link lock and asks for the match's row, by the new link's foreign key; a redraw that holds that row any
    // more strongly than NO KEY UPDATE keeps it out while it waits for the link lock. Postgres kills one (40P01).
    const { r, match, leave: leaves } = await dropping();
    const first = await ensureDeviceLink(r.auth, match.id, null);
    await sql`update device_links set expires_at = now() - interval '1 minute' where id = ${first.row.id}`; // run out, so Show QR ends it and makes another
    let leaving: Promise<unknown> | undefined;
    let shown: ReturnType<typeof ensureDeviceLink> | undefined;
    await sql.begin(async (tx) => {
      await tx`select id from device_links where id = ${first.row.id} for update`; // Show QR asks for it with the link lock in hand, before the new link
      const [{ pid }] = await tx<{ pid: number }[]>`select pg_backend_pid() as pid`;
      shown = ensureDeviceLink(r.auth, match.id, null);
      shown.catch(() => undefined);
      await waitUntilBlockedBy(pid, "Show QR");
      const showing = await blockedBy(pid);
      leaving = leaves();
      leaving.catch(() => undefined);
      await waitUntilBlockedBy(showing, "the redraw");
    });
    const [link] = await Promise.all([shown!, leaving]);
    expect(link.minted, "Show QR had its new link").toBe(true);
    expect(await standing(r, match.id), "premise: dropped").toBe(false);
    expect(await strays(r), "no live link without a match").toHaveLength(0);
    await expect(resolveDeviceLinkToken(link.secret)).rejects.toMatchObject({ status: 401, code: "LINK_INVALID" });
  }, 60_000);

  for (const door of ["a Match Day code's open", "Show QR"] as const) {
    it.skipIf(!HAS_DB)(`RB7-O8 ${door} on a match an americano redraw is dropping: it waits, and is refused by name`, async () => {
      // differential: a door that does not wait, or does not look again once it has, writes a link for a match that is gone: a foreign key error, a 500.
      const { r, match, leave: leaves } = await dropping();
      const { row: code } = await mintMatchDayCode(r.auth, r.competitionId, { scope: { kind: "competition" }, canApprove: false });
      let leaving: Promise<unknown> | undefined;
      let asked: Promise<unknown> | undefined;
      await sql.begin(async (tx) => {
        // Court 1's later matches: the redraw gives them their new pairs after it has deleted court 2's.
        const kept = await tx`select id from fixtures where stage_id = ${r.stageId} and round_no > 1 and seq_in_round = 1 for share`;
        expect(kept.length, "premise: matches the redraw changes in place").toBe(6);
        const [{ pid }] = await tx<{ pid: number }[]>`select pg_backend_pid() as pid`;
        leaving = leaves();
        leaving.catch(() => undefined);
        await waitUntilBlockedBy(pid, "the redraw");
        const redraw = await blockedBy(pid);
        asked = door === "Show QR" ? ensureDeviceLink(r.auth, match.id, null) : openMatchForCode(code, match.id, new Date());
        asked.catch(() => undefined);
        await waitUntilBlockedBy(redraw, door);
      });
      await leaving;
      await expect(asked).rejects.toMatchObject({ status: 404, message: "fixture not found" });
      expect(await standing(r, match.id), "premise: dropped").toBe(false);
      expect((await sql`select id from device_links where org_id = ${r.auth.orgId}`).length, "and no link was written").toBe(0);
      expect((await sql`select id from match_day_code_uses where code_id = ${code.id}`).length, "nor an open logged").toBe(0);
    }, 60_000);
  }

  it.skipIf(!HAS_DB)("a phone that scanned an americano court's screen: what it sends for the old players is refused, and for the new ones saved", async () => {
    // differential: an americano's match keeps its id and the link stays live, so only the sides the phone names tell the two pairs apart.
    const s = await screened("americano");
    const secret = await scan(s);
    const send = async (sides: TruthFx, seq: number, type: string, payload: unknown) => {
      const res = await POST(
        new Request(`https://test.local/api/v1/fixtures/${s.match.id}/events`, {
          method: "POST",
          headers: { authorization: `Bearer ${secret}`, "content-type": "application/json" },
          body: JSON.stringify({ expected_seq: seq, type, payload, sides: { home: sides.home, away: sides.away } }),
        }),
        { params: Promise.resolve({ id: s.match.id }) },
      );
      const code = ((await res.json()) as { error?: { code?: string } }).error?.code;
      return [res.status, code, (await sql<{ type: string }[]>`select type from score_events where fixture_id = ${s.match.id} order by seq`).map((e) => e.type)];
    };
    await leave(s);
    const now = await courtNow(s);
    expect([now.id, now.home === s.match.home && now.away === s.match.away], "premise: the same match, other pairs").toEqual([s.match.id, false]);
    const result = { p1Score: 21, p2Score: 15 };
    expect(await send(s.match, 0, "core.start", {}), "Start, old players").toEqual([409, "FIXTURE_PLAYERS_CHANGED", []]);
    expect(await send(now, 0, "core.start", {}), "Start, new players").toEqual([201, undefined, ["core.start"]]);
    expect(await send(s.match, 1, "generic.result", result), "the score, old players").toEqual([409, "FIXTURE_PLAYERS_CHANGED", ["core.start"]]);
    expect(await send(now, 1, "generic.result", result), "the score, new players").toEqual([201, undefined, ["core.start", "generic.result"]]);
  }, 60_000);

  for (const mode of ["americano", "mexicano"] as const) {
    it.skipIf(!HAS_DB)(`RB7-O8 ${mode}: every redraw, and one that cancels what is left, tells the screens to read again`, async () => {
      // differential: a screen on the push channel never polls (`use-tv-live.ts`), so with nothing sent it shows the old players until somebody scores.
      const sent: { topic: string; event: string; private?: boolean }[] = [];
      vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://rig.supabase.co");
      vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "service-role");
      vi.stubGlobal("fetch", async (_url: unknown, init?: RequestInit) => {
        sent.push(...(JSON.parse(String(init?.body ?? "{}")) as { messages?: typeof sent }).messages ?? []);
        return new Response(null, { status: 202 });
      });
      try {
        const r = await truthRig({ mode, players: 5, rounds: 3, start: false, stageConfig: { courtCount: 1 } });
        // The pushes of the rig's own Generate, and of the last leave, are sent after a bound: wait until none has come for a while.
        const settled = async () => {
          for (let seen = -1; seen !== sent.length; ) {
            seen = sent.length;
            await new Promise((ok) => setTimeout(ok, 2_000));
          }
        };
        let told = 0;
        // Five players: the first leave draws what is left for four, the second leaves three, and the rounds are cancelled.
        for (const [leaver, status] of [[4, "scheduled"], [3, "cancelled"]] as const) {
          await settled();
          sent.length = 0;
          const was = new Map((await fixturesOf(r.stageId)).map((f) => [f.id, [f.home, f.away, f.status].join()]));
          await withdrawEntrantCascade(r.auth, r.ids[leaver]!);
          const now = await fixturesOf(r.stageId);
          // A round the leaver sat out can be drawn the same again: that match did not change, and nobody need read it.
          const changed = now.filter((f) => was.get(f.id) !== [f.home, f.away, f.status].join());
          expect(changed.length, "premise: the redraw changed a match").toBeGreaterThan(0);
          expect(now.every((f) => f.status === status), `premise: ${status}`).toBe(true);
          await vi.waitFor(() => expect(sent).toContainEqual(expect.objectContaining({ topic: `division:${r.divisionId}`, event: "schedule_changed", private: true })), { timeout: 5_000 });
          for (const f of changed) expect(sent.map((m) => m.topic), "and whoever has the match open").toContain(`fixture:${f.id}`);
          told++;
        }
        expect(told).toBe(2);
      } finally {
        vi.unstubAllGlobals();
        vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "");
        vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "");
      }
    }, 60_000);
  }
});
