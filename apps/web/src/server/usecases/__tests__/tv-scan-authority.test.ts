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
import { GET as withdrawalPreview } from "@/app/api/v1/fixtures/[id]/withdrawal-preview/route";
import { requireFixtureActor, type AuthCtx } from "@/server/api-v1/auth";
import { getCourtView } from "@/server/tv/court-view";
import { createTvLink, type TvLink } from "@/server/tv/links";
import { getScoringQrUrl } from "@/server/tv/scoring-qr";
import { HAS_DB, makeQuickMatch, registerCourtViewRig, seedDay } from "@/server/tv/__tests__/_court-view-rig";
import { at, between, place, setStatus } from "./_match-day-seed";
import { playToDecided } from "./_quick-match-probe";
import { createDeviceLink, ensureGuestDeviceLink, resolveDeviceLinkToken } from "../device-links";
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
async function quickMatchScene() {
  const qm = await makeQuickMatch();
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
});

// 2. A screen's link never records the ending of a match-ending sanction (D13's scorer exception, scoring.ts `isOwnSanctionEnding`):
//    that forfeit disqualifies the entrant and its cascade withdraws her from the stage (her other matches walked over or voided,
//    no Reinstate in a quick match). Anyone who can see the screen holds the scan, so it scores the match and no more (owner
//    2026-12-07). The guest's link, and every ordinary device link (in-match-dq-cascade.test.ts), keep the exception.
//    End levels are the engine's declaration (`sanctionEnding.endLevels`), never typed here.
const BADMINTON = builtinModules.find((m) => m.key === "badminton")!;
const ENDING = BADMINTON.sanctionEnding!;
const entrantStatus = async (id: string): Promise<string> => (await sql<{ status: string }[]>`select status from entrants where id = ${id}`)[0]!.status;

describe.skipIf(!HAS_DB)("2. a screen's link never ends a match by disqualification (D13 exception withheld; re-review (a))", () => {
  it("the scan's sanction lands, its ending is refused and nobody is withdrawn; the guest's identical ending is admitted and the cascade runs", async () => {
    expect(ENDING.endLevels.length, "premise: badminton declares an end level").toBeGreaterThan(0);
    const s = await quickMatchScene();
    const [seats] = await sql<{ home: string; away: string }[]>`
      select home_entrant_id as home, away_entrant_id as away from fixtures where id = ${s.fixtureId}`;
    const victim = seats!.home;
    const before = await entrantStatus(victim);
    expect(before, "premise: the entrant is in the field").not.toBe("disqualified");
    expect((await attempt(s.tv, s.fixtureId, "core.start", {})).status).toBe(201);
    expect((await attempt(s.tv, s.fixtureId, ENDING.eventType, { by: victim, level: ENDING.endLevels[0] })).status, "the sanction itself is a scorer's").toBe(201);
    const ending = { by: victim, reason: "disqualified" };
    expect((await attempt(s.tv, s.fixtureId, "core.forfeit", ending)).status, "its ending is not a screen's to record").toBe(403);
    expect(await entrantStatus(victim), "nobody was withdrawn").toBe(before);
    expect(await statusOf(s.fixtureId), "the match is not decided").toBe("in_play");
    // Positive pair, on the SAME ledger (the sanction still the last live event): the guest records the ending, the cascade runs.
    expect((await attempt(s.guest, s.fixtureId, "core.forfeit", ending)).status, "the guest's ending is admitted").toBe(201);
    expect(await statusOf(s.fixtureId)).not.toBe("in_play");
    expect(await entrantStatus(victim), "the cascade ran for the guest's").toBe("disqualified");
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
