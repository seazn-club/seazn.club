// Hall TV court screens, plan Task 10 (docs/superpowers/plans/2026-12-06-hall-tv-court-screens.md; spec
// docs/superpowers/specs/2026-12-06-hall-tv-court-screens-and-slideshow-design.md §5.4, §5.5): a quick match's "Show on a TV".
// The usecase is what the guest's home reaches by its credential (`/q/<token>`): it makes the quick match's ONE implicit court
// link on the tap, and drives that link's switch, Regenerate and Revoke for the quick match that holds it and for no other.
//
// Expected values come from the spec and the owner's rulings, never from the code under test:
//   - the link is made on the tap, never at creation (§5.5: "creates the link on tap (not automatically)"): zero rows first;
//   - the scoring QR defaults ON for a quick match (§5.4, owner 2026-12-06) and is read back from the row, never assumed;
//   - the screen resolves the live match, else the next unplayed (up next, NO countdown: a quick match has no schedule), else the
//     standings (§5.5);
//   - the link dies with the quick match: the sweep deletes the quick match and the link goes with it (§5.5);
//   - a guest is authorised by the home token alone (§6b): one guest never reaches another's link, nor an organiser's.
// Every sweep reports how many items it checked and zero is a failure (TEST-STRATEGY: anti-vacuity). Sequences: a second tap, a tap
// after Revoke, a tap after the sweep, another sport, a quick match that has not started, two live matches.
// Real Postgres required (skipped without DATABASE_URL; CI runs them).
import { randomUUID } from "node:crypto";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/server/logger", () => {
  const quiet: Record<string, unknown> = { info: () => undefined, warn: () => undefined, error: () => undefined, debug: () => undefined, trace: () => undefined, fatal: () => undefined };
  quiet.child = () => quiet;
  return { log: quiet };
});
vi.mock("@/lib/posthog-server", async (orig) => ({ ...(await orig<typeof import("@/lib/posthog-server")>()), captureServer: vi.fn() }));
// The per-quick-match mint bucket: every key the usecase asks of the limiter, and a switch to make it refuse (the 429).
const limiter = vi.hoisted(() => ({ asked: [] as [string, unknown][], refuse: false }));
vi.mock("@/lib/rate-limit", async (orig) => {
  const actual = await orig<typeof import("@/lib/rate-limit")>();
  const { HttpError } = await import("@/lib/errors");
  return {
    ...actual,
    rateLimit: async (key: string, cfg: unknown) => {
      limiter.asked.push([key, cfg]);
      if (limiter.refuse && key.startsWith("qm-tv:")) throw new HttpError(429, "Too many requests", "RATE_LIMITED");
    },
  };
});

import offerJson from "@/lib/quick-match-offer.generated.json";
import { sql } from "@/lib/db";
import { HttpError } from "@/lib/errors";
import { DEVICE_LINK_MINT_LIMIT } from "@/lib/rate-limit";
import { QUICK_MATCH_SIDE_NAME_MAX, QUICK_MATCH_SYSTEM_ORG_ID, QUICK_MATCH_SYSTEM_USER_ID } from "@/lib/quick-match-constants";
import { appendEvent } from "@/server/engine-db/append-event";
import { CreateQuickMatch } from "@/server/api-v1/schemas";
import { getCourtView } from "@/server/tv/court-view";
import { createQuickMatchTvLink, createTvLink, resolveTvCode, type TvLink } from "@/server/tv/links";
import { getScoringQrUrl } from "@/server/tv/scoring-qr";
import { resolveDeviceLinkToken } from "@/server/usecases/device-links";
import { putBackQuickMatchFixture, skipQuickMatchFixture } from "@/server/usecases/quick-match-skip";
import { HAS_DB, finish, makeQuickMatch, registerCourtViewRig, seedDay } from "@/server/tv/__tests__/_court-view-rig";
import { place } from "@/server/usecases/__tests__/_match-day-seed";
import { offerFor } from "@/server/usecases/quick-match-sports";
import { sweepQuickMatches } from "@/server/usecases/quick-match-sweep";
import { regenerateQuickMatchTv, revokeQuickMatchTv, setQuickMatchTvScoringQr, ensureQuickMatchTv } from "../quick-match-tv";

registerCourtViewRig();

const CODE = /^[A-Z2-7]{8}$/;

interface LinkRow { id: string; code: string; scoring_qr: boolean; scoring_qr_by: string | null; revoked: boolean }
/** Every link the quick match has ever had, the table's own truth, oldest first. */
const rowsOf = (quickMatchId: string): Promise<LinkRow[]> =>
  sql<LinkRow[]>`
    select id, code, scoring_qr, scoring_qr_by, (revoked_at is not null) as revoked
      from tv_links where quick_match_id = ${quickMatchId} order by created_at, id`;

/** The quick match's matches in play order: round, then place in the round. */
async function fixturesOf(quickMatchId: string): Promise<string[]> {
  const rows = await sql<{ id: string }[]>`
    select f.id from fixtures f join divisions d on d.id = f.division_id join quick_matches q on q.competition_id = d.competition_id
     where q.id = ${quickMatchId} order by f.round_no, f.seq_in_round, f.id`;
  return rows.map((r) => r.id);
}

/** A match started for real: the first score event through the real writer (it puts the fixture in play). */
const startMatch = (fixtureId: string) => appendEvent(QUICK_MATCH_SYSTEM_ORG_ID, fixtureId, 0, { type: "core.start", payload: {} });

const refused = async (p: Promise<unknown>): Promise<HttpError> => {
  const err = await p.then(() => null, (e: unknown) => e);
  expect(err, "premise: the call was refused").toBeInstanceOf(HttpError);
  return err as HttpError;
};

describe.skipIf(!HAS_DB)("ensureQuickMatchTv: the tap that makes the screen", () => {
  it("no link exists until the button is used; the first tap makes ONE for this quick match with the scoring QR ON; the second returns the SAME link and writes nothing", async () => {
    const qm = await makeQuickMatch();
    expect(await rowsOf(qm.id), "creating a quick match makes no screen link (§5.5: on tap, not automatically)").toHaveLength(0);
    expect((await fixturesOf(qm.id)).length, "premise: the quick match has its matches").toBe(6);

    const first = await ensureQuickMatchTv(qm);
    expect(first).toMatchObject({ kind: "court", orgId: QUICK_MATCH_SYSTEM_ORG_ID, quickMatchId: qm.id, competitionId: null, courtId: null, scoringQr: true, revokedAt: null });
    expect(first.code).toMatch(CODE);
    const [row, ...others] = await rowsOf(qm.id);
    expect(others, "one row").toHaveLength(0);
    expect(row).toMatchObject({ id: first.id, scoring_qr: true, scoring_qr_by: QUICK_MATCH_SYSTEM_USER_ID, revoked: false });

    const second = await ensureQuickMatchTv(qm);
    expect(second.id, "a second tap is the same link").toBe(first.id);
    expect(second.code).toBe(first.code);
    expect(await rowsOf(qm.id), "and writes nothing").toEqual([row]);
  });

  it("two taps at once make one link (the table's own lock, not luck)", async () => {
    const qm = await makeQuickMatch();
    const [a, b, c] = await Promise.all([ensureQuickMatchTv(qm), ensureQuickMatchTv(qm), ensureQuickMatchTv(qm)]);
    expect(new Set([a.id, b.id, c.id]).size).toBe(1);
    expect(await rowsOf(qm.id)).toHaveLength(1);
  });

  it("a second quick match gets its own link, and each opens only its own matches", async () => {
    const [a, b] = [await makeQuickMatch(), await makeQuickMatch()];
    const [la, lb] = [await ensureQuickMatchTv(a), await ensureQuickMatchTv(b)];
    expect(la.code).not.toBe(lb.code);
    const [fa, fb] = [await fixturesOf(a.id), await fixturesOf(b.id)];
    expect(fa.length + fb.length).toBe(12);
    expect(fa).toContain((await getCourtView(la.code)).match!.fixtureId);
    expect(fb).toContain((await getCourtView(lb.code)).match!.fixtureId);
    expect(fa).not.toContain((await getCourtView(lb.code)).match!.fixtureId);
  });

  it("the mint is limited per quick match, asked BEFORE anything is read: a refused tap is a 429 even for a quick match that does not exist, and nothing is written", async () => {
    const qm = await makeQuickMatch();
    limiter.asked.length = 0;
    await ensureQuickMatchTv(qm);
    expect(limiter.asked.filter(([k]) => k.startsWith("qm-tv:")), "the tap spends the quick match's own mint bucket, the device link's number").toEqual([[`qm-tv:${qm.id}`, DEVICE_LINK_MINT_LIMIT]]);

    const ghost = { id: randomUUID() };
    expect((await refused(ensureQuickMatchTv(ghost))).status, "room in the bucket: a quick match that is gone is a 404").toBe(404);
    limiter.refuse = true;
    try {
      expect((await refused(ensureQuickMatchTv(ghost))).status, "bucket spent: still 429, never the 404 the lookup would give").toBe(429);
      const fresh = await makeQuickMatch();
      expect((await refused(ensureQuickMatchTv(fresh))).status).toBe(429);
      expect(await rowsOf(fresh.id), "a refused tap writes nothing").toHaveLength(0);
    } finally {
      limiter.refuse = false;
    }
    expect((await ensureQuickMatchTv(qm)).quickMatchId, "positive pair: with room again the same tap works").toBe(qm.id);
  });
});

describe.skipIf(!HAS_DB)("the screen of a quick match: live, else up next (no countdown), else the standings", () => {
  it("not started: up next with the first match and NO countdown; started: live; two live at once: the earliest-started alone; all played: standings", async () => {
    const qm = await makeQuickMatch();
    const link = await ensureQuickMatchTv(qm);
    const fixtures = await fixturesOf(qm.id);
    expect(fixtures.length).toBe(6);

    // A quick match that has not started: the first match is next, there is no schedule so no time to count down to.
    const idle = await getCourtView(link.code);
    expect(idle.state).toBe("upnext");
    expect(idle.match!.status).toBe("scheduled");
    expect(fixtures).toContain(idle.match!.fixtureId);
    expect(idle.nextAt, "no countdown: a quick match has no planned time").toBeNull();
    expect(idle.timeZone).toBeNull();
    expect(idle.nextRefreshAt, "nothing to re-read at: no day gate").toBeNull();
    expect(idle.courtName, "a quick match has no court to name").toBe("");

    // Live: the match in play, and one screen shows it.
    const first = idle.match!.fixtureId;
    await startMatch(first);
    const live = await getCourtView(link.code);
    expect(live).toMatchObject({ state: "live" });
    expect(live.match!.fixtureId).toBe(first);

    // Two live at once (bad data for a court, possible when a guest starts a second match): the EARLIEST-started alone, no second match.
    const second = fixtures.find((f) => f !== first)!;
    await startMatch(second);
    const two = await getCourtView(link.code);
    expect(two.state).toBe("live");
    expect(two.match!.fixtureId, "the earliest-started match is the one on the screen").toBe(first);
    await finish(first);
    expect((await getCourtView(link.code)).match!.fixtureId, "positive pair: when the first ends the other is on").toBe(second);

    // Every match played: the standings, with no match on the screen.
    await finish(second);
    for (const f of fixtures.filter((x) => x !== first && x !== second)) await finish(f);
    const over = await getCourtView(link.code);
    expect(over).toMatchObject({ state: "standings", match: null });
    expect(over.scoringQr, "nothing left to score: no scoring QR").toEqual({ enabled: true, fixtureId: null });
  });

  it("every sport a guest can start has a screen: the link opens its matches in that sport (checked: every offered sport)", async () => {
    const sports = [...new Set(offerJson.offered.map((o) => o.sport_key))];
    expect(sports.length, "anti-vacuity: the offer lists sports").toBeGreaterThanOrEqual(8);
    let checked = 0;
    for (const sport of sports) {
      const variant = offerJson.offered.find((o) => o.sport_key === sport)!.variant_key;
      const kind = (await offerFor(sport, variant)).kinds[0]!;
      const qm = await makeQuickMatch("league", { sport_key: sport, variant_key: variant, kind, sides: ["Hana", "Arun", "Mei"] });
      const link = await ensureQuickMatchTv(qm);
      const view = await getCourtView(link.code);
      expect(view, `${sport}: the screen opens`).toMatchObject({ state: "upnext", sportKey: sport });
      for (const side of view.match!.sides) expect(["Hana", "Arun", "Mei"], `${sport}: names as typed`).toContain(side.name);
      expect(view.scoringQr.enabled, `${sport}: the scoring QR is on by default`).toBe(true);
      checked += 1;
    }
    expect(checked).toBe(sports.length);
  });

  // Task 10 review m4: the guest's "Not played" (`skipQuickMatchFixture`, the real writer) moves the screen on, its scoring QR with it, and
  // kills the link a phone scanned for the skipped match; Put back brings the match back to the screen. Expected values come from the rows
  // and the writers (which match was skipped, which are left), never from the screen's own order. Sport: one (badminton); the skip reads no
  // sport.
  it("Not played moves the screen on (up next and in play alike), the old QR's link dies, Put back brings the match back, and played-or-Not-played is the standings", async () => {
    const qm = await makeQuickMatch();
    const link = await ensureQuickMatchTv(qm);
    const fixtures = await fixturesOf(qm.id);
    expect(fixtures.length, "premise: six matches").toBe(6);
    const tokenOf = (path: string | null) => {
      expect(path, "the screen offers a scoring link").toMatch(/^\/score\/dl_/);
      return path!.slice("/score/".length);
    };
    const dead = (token: string, why: string) =>
      expect(resolveDeviceLinkToken(token), why).rejects.toMatchObject({ status: 401, code: "LINK_EXPIRED" });
    let steps = 0;

    // Up next, skipped: the screen and its QR move to another match still to play; the phone's link for the skipped one is dead.
    const first = await getCourtView(link.code);
    const a = first.match!.fixtureId;
    expect(first.scoringQr.fixtureId, "premise: the QR offers the match on the screen").toBe(a);
    const scannedA = tokenOf(await getScoringQrUrl(link, a));
    expect((await resolveDeviceLinkToken(scannedA)).fixture_id, "premise: the scanned link scores it").toBe(a);
    expect(await skipQuickMatchFixture(qm, a)).toEqual({ changed: true });
    const moved = await getCourtView(link.code);
    expect(moved.state).toBe("upnext");
    expect(moved.match!.fixtureId, "the skipped match is off the screen").not.toBe(a);
    expect(fixtures, "for one of the quick match's own").toContain(moved.match!.fixtureId);
    expect(moved.scoringQr.fixtureId, "the QR follows the screen").toBe(moved.match!.fixtureId);
    await dead(scannedA, "the skipped match's scanned link is dead");
    expect(await getScoringQrUrl(link, a), "and no new one is made for it").toBeNull();
    steps += 1;

    // Put back: the match is to be played again. Every other match Not played: it is the one on the screen.
    expect((await putBackQuickMatchFixture(qm, a)).changed).toBe(true);
    const others = fixtures.filter((x) => x !== a);
    for (const f of others) expect((await skipQuickMatchFixture(qm, f)).changed, f).toBe(true);
    const back = await getCourtView(link.code);
    expect(back.state).toBe("upnext");
    expect(back.match!.fixtureId, "put back, it is on the screen again").toBe(a);
    expect(back.scoringQr.fixtureId).toBe(a);
    steps += 1;

    // One of the others is put back and played, so the table has a result. Then the match on the screen is started, scanned and Not
    // played: nothing is left to play, so the screen is the standings, with no match and nothing to score, and the scan is dead.
    const b = others[0]!;
    expect((await putBackQuickMatchFixture(qm, b)).changed, "premise: a is still to play, so b can be put back").toBe(true);
    await finish(b);
    await startMatch(a);
    const live = await getCourtView(link.code);
    expect(live.state, "premise: live").toBe("live");
    expect(live.match!.fixtureId).toBe(a);
    const scannedLive = tokenOf(await getScoringQrUrl(link, a));
    expect((await resolveDeviceLinkToken(scannedLive)).fixture_id, "premise: the live match's scan scores it").toBe(a);
    expect(await skipQuickMatchFixture(qm, a)).toEqual({ changed: true });
    const over = await getCourtView(link.code);
    expect(over).toMatchObject({ state: "standings", match: null });
    expect(over.scoringQr.fixtureId, "no match, no scoring QR").toBeNull();
    await dead(scannedLive, "the live match's scan dies with it");
    steps += 1;
    expect(steps, "anti-vacuity: the three moves were all checked").toBe(3);
  });

  it("every match Not played (the empty case): the screen is the standings, offers no match and nothing to score", async () => {
    const qm = await makeQuickMatch();
    const link = await ensureQuickMatchTv(qm);
    const fixtures = await fixturesOf(qm.id);
    expect(fixtures.length, "premise: six matches").toBe(6);
    // Before: the first match is up next (the positive pair for the state below).
    expect((await getCourtView(link.code)).state, "premise: a match to play").toBe("upnext");
    for (const f of fixtures) expect((await skipQuickMatchFixture(qm, f)).changed, f).toBe(true);
    const none = await getCourtView(link.code);
    expect(none.match, "no match on the screen").toBeNull();
    // Task 10 re-review (owner 2026-12-07, "best for the customer"): nothing is left to play, so the screen says the quick match is
    // over (the standings), never an empty "Up next" for a match that will not come.
    expect(none.state, "every match Not played: the standings").toBe("standings");
    // The table names every side the guest entered, none of them having played: the entrants are read from the database, not the view.
    const [sides] = await sql<{ n: number }[]>`
      select count(*)::int as n from entrants e join divisions d on d.id = e.division_id join quick_matches q on q.competition_id = d.competition_id
       where q.id = ${qm.id}`;
    expect(sides!.n, "premise: four sides").toBe(4);
    expect(none.standings?.total, "the table of every side").toBe(sides!.n);
    expect(none.standings!.rows.map((r) => r.played), "none of them played").toEqual(Array(sides!.n).fill("0"));
    expect(none.scoringQr.fixtureId, "nothing to score").toBeNull();
    for (const f of fixtures) expect(await getScoringQrUrl(link, f), `${f}: no scoring link for a Not played match`).toBeNull();
  });
});

describe.skipIf(!HAS_DB)("the scoring QR of a quick match's screen: ON by default, the guest's switch, read back from the row", () => {
  it("ON on the first tap (the screen offers a scoring link for the match now up), the guest's untick turns it off and kills what was minted, a tick brings it back", async () => {
    const qm = await makeQuickMatch();
    const link = await ensureQuickMatchTv(qm);
    const fixtureId = (await getCourtView(link.code)).match!.fixtureId;

    // The REAL producer: the screen asks for the scoring link of the match it shows, and gets the pad's path.
    const path = await getScoringQrUrl(link, fixtureId);
    expect(path, "ON by default: the screen mints a scoring link").toMatch(/^\/score\/dl_[A-Za-z0-9_-]{43}$/);
    const [minted] = await sql<{ n: number }[]>`select count(*)::int as n from device_links where tv_link_id = ${link.id} and revoked_at is null`;
    expect(minted!.n).toBe(1);

    const off = await setQuickMatchTvScoringQr(qm, link.id, false);
    expect(off).toMatchObject({ id: link.id, code: link.code, scoringQr: false });
    expect((await rowsOf(qm.id))[0]!.scoring_qr, "read back from the row").toBe(false);
    expect((await getCourtView(link.code)).scoringQr, "the screen stops offering one").toEqual({ enabled: false, fixtureId: null });
    expect(await getScoringQrUrl({ ...link, scoringQr: false }, fixtureId), "nothing is minted while it is off").toBeNull();
    const [dead] = await sql<{ n: number }[]>`select count(*)::int as n from device_links where tv_link_id = ${link.id} and revoked_at is null`;
    expect(dead!.n, "the link the screen had minted is dead the moment the guest unticks").toBe(0);

    const on = await setQuickMatchTvScoringQr(qm, link.id, true);
    expect(on.scoringQr).toBe(true);
    expect((await getCourtView(link.code)).scoringQr).toEqual({ enabled: true, fixtureId });
    expect(await getScoringQrUrl(on, fixtureId), "ticked again: minted again").toMatch(/^\/score\/dl_/);
  });
});

describe.skipIf(!HAS_DB)("Regenerate and Revoke of a quick match's screen", () => {
  it("regenerate gives a new code and keeps the switch as the guest left it; the old code opens nothing", async () => {
    const qm = await makeQuickMatch();
    const link = await ensureQuickMatchTv(qm);
    await setQuickMatchTvScoringQr(qm, link.id, false);
    const fresh = await regenerateQuickMatchTv(qm, link.id);
    expect(fresh.code).not.toBe(link.code);
    expect(fresh).toMatchObject({ quickMatchId: qm.id, kind: "court", scoringQr: false });
    expect(await resolveTvCode(link.code), "the old code answers nothing").toBeNull();
    expect((await resolveTvCode(fresh.code))?.id).toBe(fresh.id);
    expect((await getCourtView(link.code)).state).toBe("unavailable");
    expect((await getCourtView(fresh.code)).state).toBe("upnext");
    const rows = await rowsOf(qm.id);
    expect(rows.map((r) => r.revoked), "the old row stays as history, one live link").toEqual([true, false]);
    // And a tap now shows the NEW link, never mints a third.
    expect((await ensureQuickMatchTv(qm)).id).toBe(fresh.id);
    // Positive pair: a switch that was ON stays ON through a regenerate.
    await setQuickMatchTvScoringQr(qm, fresh.id, true);
    expect((await regenerateQuickMatchTv(qm, fresh.id)).scoringQr).toBe(true);
    expect(await rowsOf(qm.id)).toHaveLength(3);
  });

  it("revoke turns the screen off for good; a later tap makes a NEW link under a new code (ON again, as a new link is); a double revoke is a no-op", async () => {
    const qm = await makeQuickMatch();
    const link = await ensureQuickMatchTv(qm);
    await setQuickMatchTvScoringQr(qm, link.id, false);
    await revokeQuickMatchTv(qm, link.id);
    await revokeQuickMatchTv(qm, link.id);
    expect(await resolveTvCode(link.code)).toBeNull();
    expect((await getCourtView(link.code)).state).toBe("unavailable");
    expect((await refused(setQuickMatchTvScoringQr(qm, link.id, true))).status, "a revoked link takes no switch").toBe(404);
    expect((await refused(regenerateQuickMatchTv(qm, link.id))).status, "a revoked link is not regenerated").toBe(404);

    const again = await ensureQuickMatchTv(qm);
    expect(again.id).not.toBe(link.id);
    expect(again.code, "a retired code is never handed out again").not.toBe(link.code);
    expect(again.scoringQr, "a NEW link is ON, whatever the retired one was").toBe(true);
    expect((await rowsOf(qm.id)).map((r) => r.revoked)).toEqual([true, false]);
    expect((await getCourtView(again.code)).state).toBe("upnext");
  });

  it("the mint doors spend the bucket (the tap and Regenerate); the switch and Revoke mint nothing and do not", async () => {
    const qm = await makeQuickMatch();
    limiter.asked.length = 0;
    const link = await ensureQuickMatchTv(qm);
    await setQuickMatchTvScoringQr(qm, link.id, false);
    const fresh = await regenerateQuickMatchTv(qm, link.id);
    await revokeQuickMatchTv(qm, fresh.id);
    expect(limiter.asked.filter(([k]) => k.startsWith("qm-tv:")).map(([k]) => k), "the tap and Regenerate").toEqual([`qm-tv:${qm.id}`, `qm-tv:${qm.id}`]);
    limiter.refuse = true;
    try {
      const other = await makeQuickMatch();
      limiter.refuse = false;
      const mine = await ensureQuickMatchTv(other);
      limiter.refuse = true;
      expect((await refused(regenerateQuickMatchTv(other, mine.id))).status, "Regenerate is a mint: refused 429").toBe(429);
      expect((await resolveTvCode(mine.code))?.id, "and the link is untouched").toBe(mine.id);
      expect((await setQuickMatchTvScoringQr(other, mine.id, false)).scoringQr, "the switch is not a mint").toBe(false);
      await revokeQuickMatchTv(other, mine.id);
      expect(await resolveTvCode(mine.code), "nor is Revoke: a guest can always turn the screen off").toBeNull();
    } finally {
      limiter.refuse = false;
    }
  });
});

describe.skipIf(!HAS_DB)("a guest reaches only their own quick match's link (the home token is the only credential)", () => {
  it("another quick match's link, and an organiser's court link, are 404 for the switch, Regenerate and Revoke, and are left exactly as they were", async () => {
    const [mine, theirs] = [await makeQuickMatch(), await makeQuickMatch()];
    const [ours, victim] = [await ensureQuickMatchTv(mine), await ensureQuickMatchTv(theirs)];
    const day = await seedDay();
    await place(day, day.comp.fixtures[0]!.id, 0, day.courts.c1);
    const organiser = await createTvLink(day.auth, { kind: "court", competitionId: day.comp.id, courtId: day.courts.c1, scoringQr: true });

    const snapshot = async () => {
      const rows = await sql`select id, code, scoring_qr, scoring_qr_by, revoked_at from tv_links where id in (${victim.id}, ${organiser.id}) order by id`;
      return JSON.stringify(rows);
    };
    const before = await snapshot();
    let refusals = 0;
    for (const [label, target] of [["another quick match's", victim], ["an organiser's", organiser]] as const) {
      for (const [verb, call] of [
        ["switch", () => setQuickMatchTvScoringQr(mine, target.id, false)],
        ["regenerate", () => regenerateQuickMatchTv(mine, target.id)],
        ["revoke", () => revokeQuickMatchTv(mine, target.id)],
      ] as const) {
        expect((await refused(call())).status, `${verb} of ${label} link`).toBe(404);
        refusals += 1;
      }
    }
    expect(refusals, "anti-vacuity: six refusals").toBe(6);
    expect(await snapshot(), "neither link moved").toBe(before);
    expect((await resolveTvCode(victim.code))?.id).toBe(victim.id);
    expect((await resolveTvCode(organiser.code))?.id).toBe(organiser.id);

    // Positive pair: each holder drives their own.
    expect((await setQuickMatchTvScoringQr(mine, ours.id, false)).scoringQr).toBe(false);
    expect((await setQuickMatchTvScoringQr(theirs, victim.id, false)).scoringQr).toBe(false);
    // An id that is no link and one that is no id: refused, not a database error.
    expect((await refused(setQuickMatchTvScoringQr(mine, randomUUID(), true))).status).toBe(404);
    expect((await refused(revokeQuickMatchTv(mine, "not-a-uuid"))).status).toBeGreaterThanOrEqual(400);
  });
});

describe.skipIf(!HAS_DB)("the link dies with the quick match", () => {
  it("the sweep deletes an expired quick match and its link, its scoring links and its code go with it; a quick match the sweep keeps keeps its link; a tap after is a 404 and writes nothing", async () => {
    const [doomed, kept] = [await makeQuickMatch(), await makeQuickMatch()];
    const [link, keptLink] = [await ensureQuickMatchTv(doomed), await ensureQuickMatchTv(kept)];
    // A scoring link the screen minted: the chain tv_links -> device_links must go too.
    const fixtureId = (await getCourtView(link.code)).match!.fixtureId;
    expect(await getScoringQrUrl(link, fixtureId), "premise: the screen minted a scoring link").toMatch(/^\/score\//);
    const [before] = await sql<{ n: number }[]>`select count(*)::int as n from device_links where tv_link_id = ${link.id}`;
    expect(before!.n).toBe(1);
    expect((await resolveTvCode(link.code))?.id, "premise: the code opens").toBe(link.id);

    await sql`update quick_matches set expires_at = now() - interval '1 hour' where id = ${doomed.id}`;
    const report = await sweepQuickMatches({ baseUrl: "https://test.local", onlyIds: [doomed.id, kept.id] });
    expect(report).toMatchObject({ checked: 2, expired: 1, failed: 0 });

    expect(await rowsOf(doomed.id), "the link rows are gone with the quick match").toHaveLength(0);
    const [chain] = await sql<{ n: number }[]>`select count(*)::int as n from device_links where tv_link_id = ${link.id}`;
    expect(chain!.n, "so are the scoring links it minted").toBe(0);
    expect(await resolveTvCode(link.code), "the code resolves to nothing").toBeNull();
    expect((await getCourtView(link.code)).state).toBe("unavailable");
    expect((await rowsOf(kept.id)).map((r) => r.id), "positive pair: the quick match the sweep kept keeps its link").toEqual([keptLink.id]);

    expect((await refused(ensureQuickMatchTv(doomed))).status, "a tap after the sweep: 404").toBe(404);
    expect(await rowsOf(doomed.id), "and no row is written for a quick match that is gone").toHaveLength(0);
  });
});

describe.skipIf(!HAS_DB)("what a guest types: long and odd names on the screen", () => {
  const ODD = [
    "🏸".repeat(30),                                   // 30 astral code points = 60 UTF-16 units: the bound, in emoji
    "مرحبا بالعالم وأهلا بكم في الملعب الكبير جدا هنا", // right-to-left, long
    "W".repeat(QUICK_MATCH_SIDE_NAME_MAX),             // the widest letter, to the bound
    "Zalgò́̂̃̄̅ Tom",   // stacked combining marks
    "<script>alert(1)</script>",                       // markup is a name like any other
  ];

  it("the bound a guest is held to is the bound the screen reads: names reach the screen as typed, none longer than the create allows, none empty", async () => {
    expect(ODD.every((n) => n.length <= QUICK_MATCH_SIDE_NAME_MAX), "premise: each odd name is within the create's bound").toBe(true);
    const qm = await makeQuickMatch("league", { kind: "individual", sides: ODD });
    const link = await ensureQuickMatchTv(qm);
    const fixtures = await fixturesOf(qm.id);
    expect(fixtures.length, "five sides play ten matches").toBe(10);
    const seen = new Set<string>();
    let checked = 0;
    for (const f of fixtures) {
      const view = await getCourtView(link.code);
      for (const side of view.match!.sides) {
        expect(ODD, `a typed name, unchanged: ${side.name}`).toContain(side.name);
        expect(side.name.length).toBeLessThanOrEqual(QUICK_MATCH_SIDE_NAME_MAX);
        expect(side.name.trim()).not.toBe("");
        seen.add(side.name);
        checked += 1;
      }
      await finish(view.match!.fixtureId);
      expect(f, "premise: a fixture was played").toBeTruthy();
    }
    expect(checked, "anti-vacuity: every match's two names were read").toBe(20);
    expect([...seen].sort(), "every odd name reached the screen at least once").toEqual([...ODD].sort());
    expect((await getCourtView(link.code)).state, "all played: the standings").toBe("standings");
  });

  it("a name past the bound never reaches a screen: the create's own schema refuses it, never clips it (premise of the above), and an empty one", () => {
    const body = { name: "Friday", sport_key: "badminton", variant_key: "bwf", kind: "individual", format: "league", sides: ["Bea", "Cy", "Dee"], plays: 1 };
    expect(CreateQuickMatch.safeParse(body).success, "premise: the shape is a valid create").toBe(true);
    for (const bad of ["a".repeat(QUICK_MATCH_SIDE_NAME_MAX + 1), "🏸".repeat(QUICK_MATCH_SIDE_NAME_MAX / 2 + 1), "   "]) {
      expect(CreateQuickMatch.safeParse({ ...body, sides: [bad, "Cy", "Dee"] }).success, JSON.stringify(bad)).toBe(false);
    }
  });
});

describe.skipIf(!HAS_DB)("createQuickMatchTvLink is the one writer: the usecase adds only the bucket and the scoping", () => {
  it("a link made by the service directly is the one the tap returns (so the two doors never make two)", async () => {
    const qm = await makeQuickMatch();
    const direct: TvLink = await createQuickMatchTvLink(qm);
    expect((await ensureQuickMatchTv(qm)).id).toBe(direct.id);
    expect(await rowsOf(qm.id)).toHaveLength(1);
  });
});
