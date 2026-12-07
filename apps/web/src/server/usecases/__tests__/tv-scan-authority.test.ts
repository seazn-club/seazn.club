// Hall TV task 10 re-review (task-10-rereview.md; owner 2026-12-07: "apply rec and best for customer"): what a link scanned off a
// court screen (`device_links.tv_link_id`, minted by `provideTvScoringLink`) may do beyond scoring its match, and what a quick match's
// guest may do about what it recorded.
//   1. The guest (the quick match's own link: the system org's guest lane, `ensureGuestDeviceLink`) may void what a screen's link
//      recorded on the SAME match, so a wrong deciding point from a scan is never permanent. Nothing else widens: a screen's link still
//      voids only its own events, a guest's link nothing on another match, and an organiser's device link nothing it did not record.
//
// Every write goes through the real door (`requireFixtureActor`, the events route's own) and the real `scoreEvent`; the screen's link
// is the one the screen really offers (`getCourtView` -> `getScoringQrUrl`). Plays are the engine's own (`playToDecided`). Expected
// values come from the re-review's rule and the rows the writes leave, never from scoring.ts.
// Sport: badminton for the quick match (the only quick-match sport the rig makes; a void reads no sport) and the organiser rig's
// generic doubles for the organiser court.
//
// Real Postgres required (skipped without DATABASE_URL; CI runs them).
import { describe, expect, it } from "vitest";
import { builtinModules } from "@seazn/engine/sports";
import { sql } from "@/lib/db";
import { HttpError } from "@/lib/errors";
import { systemAuth } from "@/lib/quick-match-auth";
import { GET as eventsRead } from "@/app/api/v1/fixtures/[id]/events/route";
import { GET as withdrawalPreview } from "@/app/api/v1/fixtures/[id]/withdrawal-preview/route";
import { mayBeScreenScan, requireFixtureActor, type AuthCtx } from "@/server/api-v1/auth";
import offerJson from "@/lib/quick-match-offer.generated.json";
import { getCourtView } from "@/server/tv/court-view";
import { createTvLink, type TvLink } from "@/server/tv/links";
import { getScoringQrUrl } from "@/server/tv/scoring-qr";
import { HAS_DB, makeQuickMatch, registerCourtViewRig, seedDay } from "@/server/tv/__tests__/_court-view-rig";
import { at, between, place, setStatus } from "./_match-day-seed";
import { playToDecided } from "./_quick-match-probe";
import { createDeviceLink, ensureGuestDeviceLink, resolveDeviceLinkToken } from "../device-links";
import { createCompetition } from "../competitions";
import { createDivision } from "../divisions";
import { createEntrants } from "../entrants";
import { startDivision } from "../schedule";
import { createStages } from "../stages";
import { seedOrg } from "./_seed";
import { ensureQuickMatchTv } from "../quick-match-tv";
import { scoreEvent } from "../scoring";

registerCourtViewRig();

const SCORE_PATH = /^\/score\/(dl_[A-Za-z0-9_-]{43})$/;
/** The token out of what a screen offers, after checking it is the pad's path. */
function tokenOf(path: string | null): string {
  const m = SCORE_PATH.exec(path ?? "");
  expect(m, `the screen offers a scoring link (${path})`).not.toBeNull();
  return m![1]!;
}
/** A link's AuthCtx from the scoring route's own door. */
const doorFor = (secret: string, fixtureId: string): Promise<AuthCtx> =>
  requireFixtureActor(new Request("http://test.local/api/v1", { headers: { authorization: `Bearer ${secret}` } }), fixtureId, "score");
/** What a write answers: the status it put, or the refusal's HTTP status (403 is the authority gate). */
async function attempt(auth: AuthCtx, fixtureId: string, type: string, payload: unknown): Promise<{ status: number; fixture?: string }> {
  const [tip] = await sql<{ n: number }[]>`select coalesce(max(seq), 0)::int as n from score_events where fixture_id = ${fixtureId}`;
  try {
    const out = await scoreEvent(auth, fixtureId, { expected_seq: tip!.n, type, payload });
    return { status: 201, fixture: out.status };
  } catch (e) {
    if (e instanceof HttpError) return { status: e.status };
    throw e;
  }
}
const voidOf = (eventId: string) => ({ event_id: eventId });
/** What the scoring door says to a token: LIVE, or the refusal code the pad's dead-link screen keys on. */
async function doorSays(token: string): Promise<string> {
  try {
    await resolveDeviceLinkToken(token);
    return "LIVE";
  } catch (e) {
    if (e instanceof HttpError) return e.code ?? `HTTP ${e.status}`;
    throw e;
  }
}
const statusOf = async (fixtureId: string): Promise<string> =>
  (await sql<{ status: string }[]>`select status from fixtures where id = ${fixtureId}`)[0]!.status;
const eventsBy = async (linkId: string, fixtureId: string): Promise<{ id: string; type: string; payload: unknown }[]> =>
  sql<{ id: string; type: string; payload: unknown }[]>`
    select id, type, payload from score_events where fixture_id = ${fixtureId} and device_link_id = ${linkId} order by seq`;

/** A quick match, its TV, the match the screen offers, the screen's scan of it and the guest's own link for the same match. */
async function quickMatchScene(over: Parameters<typeof makeQuickMatch>[1] = {}) {
  const qm = await makeQuickMatch("league", over);
  const screen = await ensureQuickMatchTv(qm);
  const fixtureId = (await getCourtView(screen.code)).scoringQr.fixtureId;
  expect(fixtureId, "premise: the screen offers a match to score").not.toBeNull();
  const tvSecret = tokenOf(await getScoringQrUrl(screen, fixtureId!));
  const tv = await doorFor(tvSecret, fixtureId!);
  const guestLink = await ensureGuestDeviceLink(qm, fixtureId!);
  const guest = await doorFor(guestLink.secret, fixtureId!);
  expect(tv.deviceLinkId, "premise: two different links").not.toBe(guest.deviceLinkId);
  expect(await doorSays(tvSecret), "premise: the guest's link left the screen's alone").toBe("LIVE");
  return { qm, screen, fixtureId: fixtureId!, tvSecret, tv, guest, guestSecret: guestLink.secret };
}

/** The ledger as a link's own screen reads it: the events route with that link's token. */
async function readAs(secret: string, fixtureId: string): Promise<{ id: string; type: string; voids_event_id: string | null; device_link_id: string | null; screen_entry_voidable?: boolean }[]> {
  const res = await eventsRead(
    new Request(`http://test.local/api/v1/fixtures/${fixtureId}/events?since_seq=0`, { headers: { authorization: `Bearer ${secret}` } }),
    { params: Promise.resolve({ id: fixtureId }) },
  );
  expect(res.status, "the ledger read").toBe(200);
  return ((await res.json()) as { data: Awaited<ReturnType<typeof readAs>> }).data;
}
/** Would the gate admit this link's void of `eventId`? Asked at a stale seq, so nothing is written either way: the authority gate
 *  answers 403 first, and an admitted void meets the seq conflict behind it. */
async function gateAdmits(auth: AuthCtx, fixtureId: string, eventId: string): Promise<boolean> {
  try {
    await scoreEvent(auth, fixtureId, { expected_seq: 0, type: "core.void", payload: voidOf(eventId) });
  } catch (e) {
    if (e instanceof HttpError && e.status === 403) return false;
    expect((e as { code?: string }).code, "past the gate, the stale seq is what refuses").toBe("SEQ_CONFLICT");
    return true;
  }
  throw new Error("a void at seq 0 on a started match must not be written");
}
/** Every live entry of the ledger as `secret` reads it: what its screen would offer (its own entries, and those the read marks) must
 *  be what the gate admits. Returns the counts, so a sweep that looked at nothing, or at one kind only, fails. */
async function offerMatchesGate(secret: string, auth: AuthCtx, fixtureId: string, who: string) {
  const rows = await readAs(secret, fixtureId);
  const voided = new Set(rows.map((r) => r.voids_event_id));
  const counts = { checked: 0, offered: 0, refused: 0, marked: 0 };
  for (const row of rows) {
    if (row.type === "core.void" || voided.has(row.id)) continue;
    const offered = row.device_link_id === auth.deviceLinkId || row.screen_entry_voidable === true;
    expect(await gateAdmits(auth, fixtureId, row.id), `${who}: ${row.type} offered=${offered}`).toBe(offered);
    counts.checked += 1;
    counts[offered ? "offered" : "refused"] += 1;
    if (row.screen_entry_voidable !== undefined) counts.marked += 1;
  }
  return counts;
}

describe.skipIf(!HAS_DB)("1. a quick match's guest undoes what a screen's link recorded on the same match (re-review, Important)", () => {
  it("a wrong deciding point from the TV: the guest voids it, the match reopens and the screen offers it again under a fresh link that scores", async () => {
    const s = await quickMatchScene();
    const played = await playToDecided(s.tv, s.fixtureId);
    if (played.kind !== "decided") throw new Error(`premise: the screen's link decides the match (${JSON.stringify(played)})`);
    expect(await statusOf(s.fixtureId)).toBe("decided");
    const deciding = (await eventsBy(s.tv.deviceLinkId!, s.fixtureId)).at(-1)!;
    expect(deciding.id, "premise: the deciding event is the screen's").toBe(played.lastEventId);
    expect(await doorSays(s.tvSecret), "the scan died with the result").toBe("LINK_EXPIRED");

    // The TV moves on, as one on the wall does: the next match is up next, and the screen mints ITS scan (stamping its earlier ones).
    const next = await getCourtView(s.screen.code);
    expect(next.state).toBe("upnext");
    expect(next.match!.fixtureId).not.toBe(s.fixtureId);
    const nextScan = tokenOf(await getScoringQrUrl(s.screen, next.match!.fixtureId));

    // The guest undoes the screen's deciding point: the match is open again.
    const undo = await attempt(s.guest, s.fixtureId, "core.void", voidOf(deciding.id));
    expect(undo, "the guest's void of the screen's event is admitted").toEqual({ status: 201, fixture: "in_play" });
    expect(await statusOf(s.fixtureId)).toBe("in_play");

    // The screen shows it live again, under a FRESH scan; the one the screen offered meanwhile is stamped; the first scan stays dead
    // (the screen moved on and stamped it), so a scanner who kept it is sent back to the screen.
    const back = await getCourtView(s.screen.code);
    expect(back.state).toBe("live");
    expect(back.match!.fixtureId).toBe(s.fixtureId);
    expect(back.scoringQr.fixtureId).toBe(s.fixtureId);
    const freshScan = tokenOf(await getScoringQrUrl(s.screen, s.fixtureId));
    expect(freshScan).not.toBe(s.tvSecret);
    expect(await doorSays(s.tvSecret), "the first scan stays dead").toBe("LINK_REVOKED");
    expect(await doorSays(nextScan), "the next match's scan was stamped by the fresh one").toBe("LINK_REVOKED");
    expect(await doorSays(freshScan)).toBe("LIVE");
    const fresh = await doorFor(freshScan, s.fixtureId);
    // A fresh scan is a screen's link too: it voids only its own events, never the first scan's (only the guest undoes those).
    const [firstScreenEvent] = await eventsBy(s.tv.deviceLinkId!, s.fixtureId);
    expect((await attempt(fresh, s.fixtureId, "core.void", voidOf(firstScreenEvent!.id))).status, "a scan never voids another scan's event").toBe(403);

    // And it scores: the fresh scan records the right point (here the same play again) and the match is decided once more.
    const again = await attempt(fresh, s.fixtureId, deciding.type, deciding.payload);
    expect(again).toEqual({ status: 201, fixture: "decided" });
  });

  it("the guest may void any event the screen's link recorded on the match, not only the last", async () => {
    const s = await quickMatchScene();
    const played = await playToDecided(s.tv, s.fixtureId);
    if (played.kind !== "decided") throw new Error("premise: decided");
    const screenEvents = await eventsBy(s.tv.deviceLinkId!, s.fixtureId);
    expect(screenEvents.length, "premise: the screen recorded more than the deciding event").toBeGreaterThan(1);
    // An earlier event of the screen's (its second): the rule is who recorded it, not where it sits.
    const undo = await attempt(s.guest, s.fixtureId, "core.void", voidOf(screenEvents[1]!.id));
    expect(undo.status, "an earlier screen event is the guest's to void").toBe(201);
  });

  it("a screen's link may not void the guest's play, and still voids its own (unchanged)", async () => {
    const s = await quickMatchScene();
    expect((await attempt(s.guest, s.fixtureId, "core.start", {})).status, "premise: the guest starts the match").toBe(201);
    const [guestStart] = await eventsBy(s.guest.deviceLinkId!, s.fixtureId);
    expect(await doorSays(s.tvSecret), "premise: the scan still scores (in play)").toBe("LIVE");
    expect((await attempt(s.tv, s.fixtureId, "core.void", voidOf(guestStart!.id))).status, "the guest's event is not the screen's to void").toBe(403);
    // Positive pair: the screen's link records a note and voids it, its own event.
    expect((await attempt(s.tv, s.fixtureId, "core.note", { text: "scan" })).status).toBe(201);
    const [own] = await eventsBy(s.tv.deviceLinkId!, s.fixtureId);
    expect((await attempt(s.tv, s.fixtureId, "core.void", voidOf(own!.id))).status, "its own event, voided").toBe(201);
  });

  it("the guest voids only what a SCREEN recorded: an event the quick match's own server writer recorded is not the guest's to void", async () => {
    const s = await quickMatchScene();
    expect((await attempt(s.guest, s.fixtureId, "core.start", {})).status, "premise: started").toBe(201);
    expect((await attempt(systemAuth(), s.fixtureId, "core.note", { text: "system" })).status, "premise: a server-side event").toBe(201);
    const [systemNote] = await sql<{ id: string }[]>`
      select id from score_events where fixture_id = ${s.fixtureId} and device_link_id is null and type = 'core.note'`;
    expect((await attempt(s.guest, s.fixtureId, "core.void", voidOf(systemNote!.id))).status, "not a screen's event").toBe(403);
    // Positive pair: the screen's note, on the same ledger, is the guest's to void.
    expect((await attempt(s.tv, s.fixtureId, "core.note", { text: "scan" })).status).toBe(201);
    const [screenNote] = await eventsBy(s.tv.deviceLinkId!, s.fixtureId);
    expect((await attempt(s.guest, s.fixtureId, "core.void", voidOf(screenNote!.id))).status).toBe(201);
  });

  it("the guest of ANOTHER match voids nothing the screen recorded: the door refuses the match, and a void sent to its own match names no event there", async () => {
    const s = await quickMatchScene();
    expect((await attempt(s.tv, s.fixtureId, "core.note", { text: "scan" })).status).toBe(201);
    const [tvEvent] = await eventsBy(s.tv.deviceLinkId!, s.fixtureId);
    const [{ id: otherFixture }] = await sql<{ id: string }[]>`
      select f.id from fixtures f join divisions d on d.id = f.division_id
       where d.competition_id = ${s.qm.competitionId} and f.id <> ${s.fixtureId} and f.status = 'scheduled'
         and f.home_entrant_id is not null and f.away_entrant_id is not null
       order by f.round_no, f.seq_in_round limit 1`;
    const otherGuest = await ensureGuestDeviceLink(s.qm, otherFixture);
    // Sent to the screen's match: the door's own fixture check refuses the other match's link.
    await expect(doorFor(otherGuest.secret, s.fixtureId)).rejects.toMatchObject({ status: 403 });
    // Sent to its own match: that ledger has no such event, so there is nothing of the screen's to undo.
    const own = await doorFor(otherGuest.secret, otherFixture);
    expect((await attempt(own, otherFixture, "core.void", voidOf(tvEvent!.id))).status).toBe(403);
    expect((await eventsBy(s.tv.deviceLinkId!, s.fixtureId)).length, "the screen's event stands").toBe(1);
  });

  it("an organiser court (not the quick match org): an ordinary device link gains nothing, it still cannot void what the screen's scan recorded", async () => {
    const day = await seedDay();
    const [p1, p2] = day.comp.pairs;
    const f = between(day.comp, p1!, p2!);
    await place(day, f.id, 0, day.courts.c1);
    // The division under way (scoring is closed before a division starts) and the match in play on court 1.
    await sql`update divisions set status = 'active' where competition_id = ${day.comp.id}`;
    await setStatus(f.id, "in_play");
    const screen: TvLink = await createTvLink(day.auth, { kind: "court", competitionId: day.comp.id, courtId: day.courts.c1, scoringQr: true });
    const scan = tokenOf(await getScoringQrUrl(screen, f.id, at(5)));
    const tv = await doorFor(scan, f.id);
    expect((await attempt(tv, f.id, "core.note", { text: "scan" })).status, "premise: the scan records").toBe(201);
    const [tvEvent] = await eventsBy(tv.deviceLinkId!, f.id);
    const sheet = await createDeviceLink(day.auth, f.id, "Court phone");
    const organiserLink = await doorFor(sheet.secret, f.id);
    expect(organiserLink.via, "premise: a device link").toBe("device_link");
    expect((await attempt(organiserLink, f.id, "core.void", voidOf(tvEvent!.id))).status, "not its event: refused, as before").toBe(403);
    // Positive pair: the organiser's own session voids it (an organiser undoes anything before finalize).
    expect((await attempt(day.auth, f.id, "core.void", voidOf(tvEvent!.id))).status).toBe(201);
  });

  it("the ledger read tells each link what it may void, and it is what the gate admits: the guest also gets the screen's entries marked", async () => {
    const s = await quickMatchScene();
    // Three writers on one ledger: the screen starts it and records a note, the guest records one, a server writer records one.
    expect((await attempt(s.tv, s.fixtureId, "core.start", {})).status, "premise: the screen starts it").toBe(201);
    expect((await attempt(s.tv, s.fixtureId, "core.note", { text: "scan" })).status).toBe(201);
    expect((await attempt(s.guest, s.fixtureId, "core.note", { text: "guest" })).status).toBe(201);
    expect((await attempt(systemAuth(), s.fixtureId, "core.note", { text: "system" })).status).toBe(201);

    const guest = await offerMatchesGate(s.guestSecret, s.guest, s.fixtureId, "the guest");
    expect(guest, "the guest: its own note and the screen's two entries (marked), never the server's").toEqual({ checked: 4, offered: 3, refused: 1, marked: 2 });
    const marked = (await readAs(s.guestSecret, s.fixtureId)).filter((r) => r.screen_entry_voidable === true);
    expect(marked.map((r) => r.device_link_id), "marked: the screen's, and only them").toEqual([s.tv.deviceLinkId, s.tv.deviceLinkId]);

    const tv = await offerMatchesGate(s.tvSecret, s.tv, s.fixtureId, "the screen's scan");
    expect(tv, "the scan: its own two entries, nothing marked").toEqual({ checked: 4, offered: 2, refused: 2, marked: 0 });
  });

  it("a void row and an entry already voided are never marked: only the screen's live entries are offered to the guest", async () => {
    const s = await quickMatchScene();
    // The screen starts the match and records two notes; it voids the first itself, the guest voids the second.
    expect((await attempt(s.tv, s.fixtureId, "core.start", {})).status, "premise: the screen starts it").toBe(201);
    expect((await attempt(s.tv, s.fixtureId, "core.note", { text: "a" })).status).toBe(201);
    expect((await attempt(s.tv, s.fixtureId, "core.note", { text: "b" })).status).toBe(201);
    const [start, a, b] = await eventsBy(s.tv.deviceLinkId!, s.fixtureId);
    expect((await attempt(s.tv, s.fixtureId, "core.void", voidOf(a!.id))).status, "premise: the screen voids its own note").toBe(201);
    expect((await attempt(s.guest, s.fixtureId, "core.void", voidOf(b!.id))).status, "premise: the guest voids the other").toBe(201);

    const rows = await readAs(s.guestSecret, s.fixtureId);
    // Premise: the screen's own void row is on the ledger the guest reads, under the screen's link, so it could have been marked.
    expect(rows.filter((r) => r.type === "core.void" && r.device_link_id === s.tv.deviceLinkId)).toHaveLength(1);
    expect(rows).toHaveLength(5);
    expect(rows.filter((r) => r.screen_entry_voidable !== undefined).map((r) => r.id), "marked: the live start, nothing else").toEqual([start!.id]);
    // And the one mark is what the gate admits.
    expect(await gateAdmits(s.guest, s.fixtureId, start!.id)).toBe(true);
  });

  it("an organiser court: neither the organiser's device link nor the scan is marked anything, and the gate agrees", async () => {
    const day = await seedDay();
    const [p1, p2] = day.comp.pairs;
    const f = between(day.comp, p1!, p2!);
    await place(day, f.id, 0, day.courts.c1);
    await sql`update divisions set status = 'active' where competition_id = ${day.comp.id}`;
    await setStatus(f.id, "in_play");
    // The organiser's link first: making one revokes every link before it, while a screen's scan revokes nothing.
    const sheet = await createDeviceLink(day.auth, f.id, "Court phone");
    const screen: TvLink = await createTvLink(day.auth, { kind: "court", competitionId: day.comp.id, courtId: day.courts.c1, scoringQr: true });
    const scan = tokenOf(await getScoringQrUrl(screen, f.id, at(5)));
    const tv = await doorFor(scan, f.id);
    expect((await attempt(tv, f.id, "core.note", { text: "scan" })).status).toBe(201);
    const organiserLink = await doorFor(sheet.secret, f.id);
    expect((await attempt(organiserLink, f.id, "core.note", { text: "court phone" })).status).toBe(201);

    expect(await offerMatchesGate(sheet.secret, organiserLink, f.id, "the organiser's link")).toEqual({ checked: 2, offered: 1, refused: 1, marked: 0 });
    expect(await offerMatchesGate(scan, tv, f.id, "the scan")).toEqual({ checked: 2, offered: 1, refused: 1, marked: 0 });
  });
});

// 2. A screen's link never records the ending of a match-ending sanction (D13's scorer exception, scoring.ts `isOwnSanctionEnding`):
//    that forfeit disqualifies the entrant and its cascade withdraws her from the stage (her other matches walked over or voided,
//    no Reinstate in a quick match). Anyone who can see the screen holds the scan, so it scores the match and no more (owner
//    2026-12-07). The guest's link, and every ordinary device link (in-match-dq-cascade.test.ts), keep the exception.
//    Nor does it record the match-ending SANCTION itself (security check I1): one would stall the match (ENDING_SANCTION_PENDING)
//    and hand the cascade to whichever link records the ending next. And a device-link ctx that does not say it is no screen's is
//    treated as one (fail closed, security check m1).
//    End levels are the engine's declaration (`sanctionEnding.endLevels`), never typed here.
const BADMINTON = builtinModules.find((m) => m.key === "badminton")!;
const ENDING = BADMINTON.sanctionEnding!;
const entrantStatus = async (id: string): Promise<string> => (await sql<{ status: string }[]>`select status from entrants where id = ${id}`)[0]!.status;

describe.skipIf(!HAS_DB)("2. a screen's link never ends a match by disqualification (D13 exception withheld; re-review (a))", () => {
  it("the scan's match-ending sanction is refused and the match never stalls; after the guest's, the scan's ending is refused and the guest's runs the cascade", async () => {
    expect(ENDING.endLevels.length, "premise: badminton declares an end level").toBeGreaterThan(0);
    const s = await quickMatchScene();
    const [seats] = await sql<{ home: string; away: string }[]>`
      select home_entrant_id as home, away_entrant_id as away from fixtures where id = ${s.fixtureId}`;
    const victim = seats!.home;
    const before = await entrantStatus(victim);
    expect(before, "premise: the entrant is in the field").not.toBe("disqualified");
    expect((await attempt(s.tv, s.fixtureId, "core.start", {})).status).toBe(201);
    const sanction = { by: victim, level: ENDING.endLevels[0] };
    expect((await attempt(s.tv, s.fixtureId, ENDING.eventType, sanction)).status, "the match-ending sanction is not a screen's").toBe(403);
    expect((await eventsBy(s.tv.deviceLinkId!, s.fixtureId)).map((e) => e.type), "nothing of it was written").toEqual(["core.start"]);
    // Not stalled: an ordinary event from the scan is still admitted (a pending ending would refuse it).
    expect((await attempt(s.tv, s.fixtureId, "core.note", { text: "still scoring" })).status, "the match goes on").toBe(201);
    // The guest records the same sanction (the pair), and the match now waits on its ending.
    expect((await attempt(s.guest, s.fixtureId, ENDING.eventType, sanction)).status, "the guest's sanction is admitted").toBe(201);
    const ending = { by: victim, reason: "disqualified" };
    expect((await attempt(s.tv, s.fixtureId, "core.forfeit", ending)).status, "its ending is not a screen's to record").toBe(403);
    expect(await entrantStatus(victim), "nobody was withdrawn").toBe(before);
    expect(await statusOf(s.fixtureId), "the match is not decided").toBe("in_play");
    // Positive pair, on the SAME ledger (the sanction still the last live event): the guest records the ending, the cascade runs.
    expect((await attempt(s.guest, s.fixtureId, "core.forfeit", ending)).status, "the guest's ending is admitted").toBe(201);
    expect(await statusOf(s.fixtureId)).not.toBe("in_play");
    expect(await entrantStatus(victim), "the cascade ran for the guest's").toBe("disqualified");
  });

  it("every engine sport that declares a sanction ending: the scan's end-level sanction is 403, the guest's and an organiser's device link's are 201; prompt levels stay the scan's", async () => {
    const declaring = builtinModules.filter((m) => m.sanctionEnding !== undefined);
    expect(declaring.map((m) => m.key), "premise: the sports this covers").toEqual(expect.arrayContaining(["badminton", "tennis", "volleyball"]));
    let sports = 0;
    let endLevels = 0;
    let promptLevels = 0;
    for (const m of declaring) {
      const decl = m.sanctionEnding!;
      const offer = offerJson.offered.find((o) => o.sport_key === m.key);
      expect(offer, `premise: a guest can start ${m.key}`).toBeDefined();
      const kind = m.key === "volleyball" ? "team" : "pair";
      const s = await quickMatchScene({ sport_key: m.key, variant_key: offer!.variant_key, kind } as never);
      const [seats] = await sql<{ home: string }[]>`select home_entrant_id as home from fixtures where id = ${s.fixtureId}`;
      expect((await attempt(s.tv, s.fixtureId, "core.start", {})).status, `${m.key}: started`).toBe(201);
      // A prompt level (volleyball's expulsion) never ends a match by itself: still the scan's to record (the pad offers it).
      for (const level of decl.promptLevels) {
        expect((await attempt(s.tv, s.fixtureId, decl.eventType, { by: seats!.home, level })).status, `${m.key}/${level}: scan`).toBe(201);
        promptLevels += 1;
      }
      for (const level of decl.endLevels) {
        const sanction = { by: seats!.home, level };
        expect((await attempt(s.tv, s.fixtureId, decl.eventType, sanction)).status, `${m.key}/${level}: scan`).toBe(403);
        expect((await attempt(s.guest, s.fixtureId, decl.eventType, sanction)).status, `${m.key}/${level}: guest`).toBe(201);
        // An organiser's own device link (any org; not from a screen) on a match of the same sport.
        const { auth } = await seedOrg("pro");
        const comp = await createCompetition(auth, { ends_on: "2030-12-31", name: `TV I1 ${m.key}`, visibility: "private", branding: {} });
        const d = await createDivision(auth, comp.id, { name: "Open", slug: `o-${s.fixtureId.slice(0, 6)}`, sport_key: m.key, variant_key: offer!.variant_key, config: {} });
        const es = await createEntrants(auth, d.id, [1, 2].map((i) => ({ kind: "individual" as const, display_name: `P${i}`, seed: i, members: [] })));
        await createStages(auth, d.id, { seq: 1, kind: "league", name: "Stage", config: { legs: 1 }, progression: null } as never);
        await startDivision(auth, d.id);
        const [line] = await sql<{ id: string }[]>`select id from fixtures where division_id = ${d.id} order by round_no, seq_in_round limit 1`;
        const phone = await doorFor((await createDeviceLink(auth, line!.id, "Court phone")).secret, line!.id);
        expect(phone.deviceLinkFromScreen, "premise: an ordinary link").toBe(false);
        expect((await attempt(phone, line!.id, "core.start", {})).status, `${m.key}: organiser link started`).toBe(201);
        expect((await attempt(phone, line!.id, decl.eventType, { by: es[0]!.id, level })).status, `${m.key}/${level}: organiser's link`).toBe(201);
        endLevels += 1;
      }
      sports += 1;
    }
    expect(sports, "every declaring sport").toBe(declaring.length);
    expect(endLevels, "end levels checked").toBeGreaterThan(0);
    expect(promptLevels, "prompt levels checked").toBeGreaterThan(0);
  });

  it("fail closed: a device-link ctx that does not say it is no screen's is refused the match-ending sanction and the D13 ending", async () => {
    // The one producer of a device-link ctx (`requireFixtureActor`) always sets the flag; a ctx built anywhere else without it is
    // treated as a screen's, never as an ordinary link's.
    const s = await quickMatchScene();
    const [seats] = await sql<{ home: string }[]>`select home_entrant_id as home from fixtures where id = ${s.fixtureId}`;
    const unsaid: AuthCtx = { ...s.guest };
    delete unsaid.deviceLinkFromScreen;
    expect(s.guest.deviceLinkFromScreen, "premise: the guest's own ctx says it is no screen's").toBe(false);
    expect((await attempt(s.guest, s.fixtureId, "core.start", {})).status).toBe(201);
    const sanction = { by: seats!.home, level: ENDING.endLevels[0] };
    expect((await attempt(unsaid, s.fixtureId, ENDING.eventType, sanction)).status, "the sanction, flag missing").toBe(403);
    expect((await attempt(s.guest, s.fixtureId, ENDING.eventType, sanction)).status, "the pair: the same link, flag said").toBe(201);
    const ending = { by: seats!.home, reason: "disqualified" };
    expect((await attempt(unsaid, s.fixtureId, "core.forfeit", ending)).status, "the ending, flag missing").toBe(403);
    expect((await attempt(s.guest, s.fixtureId, "core.forfeit", ending)).status, "the pair: the same link, flag said").toBe(201);
  });

  it("mayBeScreenScan: a device link is one unless it says false; a session, a code or a key never is", () => {
    const base = { orgId: "00000000-0000-0000-0000-000000000001" } as AuthCtx;
    const cases: [Partial<AuthCtx>, boolean][] = [
      [{ via: "device_link", deviceLinkFromScreen: true }, true],
      [{ via: "device_link" }, true],
      [{ via: "device_link", deviceLinkFromScreen: false }, false],
      [{ via: "session" }, false],
      [{ via: "match_day_code" }, false],
      [{ via: "api_key" }, false],
    ];
    let checked = 0;
    for (const [over, expected] of cases) {
      expect(mayBeScreenScan({ ...base, ...over } as AuthCtx), JSON.stringify(over)).toBe(expected);
      checked += 1;
    }
    expect(checked).toBe(cases.length);
  });

  it("every organiser-only event is refused to a screen's link (checked: settle, abandon, walkover, retirement, a bare disqualification)", async () => {
    const s = await quickMatchScene();
    const [seats] = await sql<{ home: string }[]>`select home_entrant_id as home from fixtures where id = ${s.fixtureId}`;
    expect((await attempt(s.tv, s.fixtureId, "core.start", {})).status).toBe(201);
    const kinds: [string, unknown][] = [
      ["core.settle", { winner: seats!.home }],
      ["core.abandon", { reason: "weather" }],
      ["core.forfeit", { by: seats!.home, reason: "walkover" }],
      ["core.forfeit", { by: seats!.home, reason: "retired" }],
      ["core.forfeit", { by: seats!.home, reason: "disqualified" }],
    ];
    let checked = 0;
    for (const [type, payload] of kinds) {
      expect((await attempt(s.tv, s.fixtureId, type, payload)).status, `${type} ${JSON.stringify(payload)}`).toBe(403);
      checked += 1;
    }
    expect(checked, "anti-vacuity").toBe(kinds.length);
    expect(await entrantStatus(seats!.home)).not.toBe("disqualified");
  });
});

// 3. The withdrawal preview (`GET /api/v1/fixtures/{id}/withdrawal-preview`) names the entrant's other lines, for the sanction
//    ending's read-back. A screen's link records no ending, so it is refused the preview (re-review (c)); the guest is not.
describe.skipIf(!HAS_DB)("3. a screen's link is refused the withdrawal preview (re-review (c))", () => {
  const preview = (secret: string, fixtureId: string, entrant: string) =>
    withdrawalPreview(
      new Request(`http://test.local/api/v1/fixtures/${fixtureId}/withdrawal-preview?entrant=${entrant}`, {
        headers: { authorization: `Bearer ${secret}` },
      }),
      { params: Promise.resolve({ id: fixtureId }) },
    );

  it("403 for the scan, 200 for the guest's link on the same match and entrant", async () => {
    const s = await quickMatchScene();
    const [seats] = await sql<{ home: string }[]>`select home_entrant_id as home from fixtures where id = ${s.fixtureId}`;
    const refused = await preview(s.tvSecret, s.fixtureId, seats!.home);
    expect(refused.status, "the scan").toBe(403);
    const body = (await refused.json()) as { ok: boolean; data?: unknown };
    expect(body.ok).toBe(false);
    expect(body.data, "nothing of the preview in a refusal").toBeUndefined();
    const allowed = await preview(s.guestSecret, s.fixtureId, seats!.home);
    expect(allowed.status, "the guest").toBe(200);
  });
});
