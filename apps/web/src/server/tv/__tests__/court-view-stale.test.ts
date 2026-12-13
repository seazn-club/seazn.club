// A match idle for 24 hours is not live on a hall TV screen (#240, the TV half of PR #1398). The rule is the public pages': the
// match is `in_play` and its `match_states` row was last written more than 24 hours ago (a missing row is not stale); it is
// decided in SQL by the database's own clock, never by the `now` a view is read at. A stale match is never the live match of a
// court, a wall tile or the channel's live list, and it must not hide the court's next match.
//
// Expected values come from the stored rows and the rule, never from the code under test. Each case pairs its negative with the
// positive (the same match scored recently reads live). The sport sweep reads one court as every registered sport in turn.
//
// Real Postgres required; skipped without DATABASE_URL (CI runs it).
import { describe, expect, it, vi } from "vitest";
import { builtinModules } from "@seazn/engine/sports";
import { sql } from "@/lib/db";
import { at, between, iso, place, setStatus } from "@/server/usecases/__tests__/_match-day-seed";
import { createQuickMatchTvLink } from "../links";
import { getCourtView, getWallView, liveCourtMatches } from "../court-view";
import { HAS_DB, SIDES, cellOf, courtLink, makeQuickMatch, pairsOf, registerCourtViewRig, seedDay, start, wallLink } from "./_court-view-rig";

vi.mock("@/server/logger", () => ({ log: { warn: vi.fn(), info: vi.fn(), error: vi.fn(), debug: vi.fn() } }));
// Next's cache has no store outside its server: pass through here.
vi.mock("next/cache", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/cache")>()),
  unstable_cache: (fn: (...args: unknown[]) => unknown) => fn,
  revalidateTag: vi.fn(),
  revalidatePath: vi.fn(),
}));

registerCourtViewRig();

const HOUR = 3600;
/** The match's state row, last written `seconds` ago BY THE DATABASE'S CLOCK (the rule reads `now()`, never a view's `now`). A second
 *  call moves the same row: the next score event does exactly that. */
const scoredAgo = (fixtureId: string, seconds: number) => sql`
  insert into match_states (fixture_id, last_seq, state, summary, updated_at)
  values (${fixtureId}, 1, '{}'::jsonb, ${sql.json({ headline: "1 - 0" })}, now() - make_interval(secs => ${seconds}))
  on conflict (fixture_id) do update set updated_at = excluded.updated_at`;
const unscored = (fixtureId: string) => sql`delete from match_states where fixture_id = ${fixtureId}`;

/** Two fixtures of the day on `court`: `first` planned at minute 0, `second` at minute 60 (both today in the org's zone). */
async function twoOnCourt() {
  const day = await seedDay();
  const { p1, p2, p3, p4 } = pairsOf(day);
  const first = between(day.comp, p1, p2);
  const second = between(day.comp, p3, p4);
  await place(day, first.id, 0, day.courts.c1);
  await place(day, second.id, 60, day.courts.c1);
  return { day, first, second };
}

describe.skipIf(!HAS_DB)("a court screen: a match idle for 24 hours is not live", () => {
  it("the empty case first, then one match walked through fresh, never scored, stale, scored again", async () => {
    const day = await seedDay();
    const { p1, p2 } = pairsOf(day);
    const f = between(day.comp, p1, p2);
    const link = await courtLink(day, day.courts.c1, true);

    // Empty: a court with no match at all is up next with nothing, and no scoring QR.
    const none = await getCourtView(link.code, at(8));
    expect([none.state, none.match, none.scoringQr.fixtureId], "premise: nothing on the court").toEqual(["upnext", null, null]);

    await place(day, f.id, 0, day.courts.c1);
    await start(day, f.id, 5);
    expect((await sql`select 1 from match_states where fixture_id = ${f.id}`).length, "premise: a started match with no state row").toBe(0);

    // In play with NO state row: not stale, live (the pair of the stale cases below).
    const bare = await getCourtView(link.code, at(8));
    expect([bare.state, bare.match?.fixtureId, bare.match?.status]).toEqual(["live", f.id, "in_play"]);

    // Scored 23 hours ago: still live.
    await scoredAgo(f.id, 23 * HOUR);
    expect((await getCourtView(link.code, at(8))).state).toBe("live");

    // Scored 25 hours ago: stale. Nothing is left to play on this court, so it is the day-over state with no match and
    // nothing to scan; never the dead "live" it showed before.
    await scoredAgo(f.id, 25 * HOUR);
    const stale = await getCourtView(link.code, at(8));
    expect(stale.state).toBe("standings");
    expect(stale.match).toBeNull();
    expect(stale.scoringQr, "a stale match offers no scoring QR from the board").toEqual({ enabled: true, fixtureId: null });

    // A second read says the same (the rule holds no state of its own).
    expect((await getCourtView(link.code, at(8))).state).toBe("standings");

    // The next score event moves the state row and the match is live again; the fixture's own row never changed.
    await scoredAgo(f.id, 5);
    const again = await getCourtView(link.code, at(8));
    expect([again.state, again.match?.fixtureId]).toEqual(["live", f.id]);
    expect((await sql<{ status: string }[]>`select status from fixtures where id = ${f.id}`)[0]!.status, "display only: the row stays in_play").toBe("in_play");

    // Back to no state row: not stale.
    await unscored(f.id);
    expect((await getCourtView(link.code, at(8))).state).toBe("live");
  }, 120_000);

  it("a stale match does not hide the court's next match; a recent one does (the pair)", async () => {
    const { day, first, second } = await twoOnCourt();
    const link = await courtLink(day, day.courts.c1, true);
    await start(day, first.id, 5);

    await scoredAgo(first.id, 2 * HOUR);
    const live = await getCourtView(link.code, at(8));
    expect([live.state, live.match?.fixtureId], "premise: scored two hours ago, it is the live match").toEqual(["live", first.id]);

    await scoredAgo(first.id, 25 * HOUR);
    const next = await getCourtView(link.code, at(8));
    expect([next.state, next.match?.fixtureId, next.match?.status]).toEqual(["upnext", second.id, "scheduled"]);
    expect([next.nextAt, next.timeZone]).toEqual([iso(60), "Europe/Amsterdam"]);
    expect(next.scoringQr.fixtureId, "the next match is the one a phone may score").toBe(second.id);
  }, 120_000);

  it("a stale match yields to a recent one on the same court, even though it kicked off first", async () => {
    const { day, first, second } = await twoOnCourt();
    const link = await courtLink(day, day.courts.c1);
    // `first` kicked off at minute 5, `second` at minute 20: the earliest kick-off is shown alone, unless it is stale.
    await start(day, first.id, 5);
    await start(day, second.id, 20);
    await scoredAgo(first.id, 2 * HOUR);
    await scoredAgo(second.id, 2 * HOUR);
    expect((await getCourtView(link.code, at(30))).match?.fixtureId, "premise: both recent, the earliest kick-off wins").toBe(first.id);

    await scoredAgo(first.id, 25 * HOUR);
    const view = await getCourtView(link.code, at(30));
    expect([view.state, view.match?.fixtureId]).toEqual(["live", second.id]);
  }, 120_000);

  it("the rule reads the database's clock: the view's own `now` moves nothing", async () => {
    const day = await seedDay();
    const { p1, p2 } = pairsOf(day);
    const f = between(day.comp, p1, p2);
    await place(day, f.id, 0, day.courts.c1);
    await start(day, f.id, 5);
    await scoredAgo(f.id, 23 * HOUR);
    const link = await courtLink(day, day.courts.c1);
    // Read two days "later" by the view's clock: the match was scored 23 hours ago by the database's, so it is live.
    const later = new Date(at(8).getTime() + 48 * HOUR * 1000);
    expect((await getCourtView(link.code, later)).match?.fixtureId).toBe(f.id);
  }, 120_000);

  it("every registered sport: stale is not live, recent and never-scored are", async () => {
    const day = await seedDay();
    const { p1, p2 } = pairsOf(day);
    const f = between(day.comp, p1, p2);
    await place(day, f.id, 0, day.courts.c1);
    await start(day, f.id, 5);
    const link = await courtLink(day, day.courts.c1);
    let checked = 0;
    for (const m of builtinModules) {
      // One court, one match, its division read as each sport in turn: the live read is the sport's, the staleness is not.
      await sql`update divisions set sport_key = ${m.key}, module_version = ${m.version} where id = ${day.comp.divisionId}`;
      await unscored(f.id);
      const bare = await getCourtView(link.code, at(8));
      expect([bare.sportKey, bare.state, bare.match?.fixtureId], `${m.key}: never scored is live`).toEqual([m.key, "live", f.id]);
      await scoredAgo(f.id, 1 * HOUR);
      const recent = await getCourtView(link.code, at(8));
      expect([recent.state, recent.match?.fixtureId], `${m.key}: scored an hour ago is live`).toEqual(["live", f.id]);
      await scoredAgo(f.id, 25 * HOUR);
      const stale = await getCourtView(link.code, at(8));
      expect([stale.sportKey, stale.state, stale.match], `${m.key}: idle 25 hours is not live`).toEqual([m.key, "standings", null]);
      checked++;
    }
    expect(checked).toBe(builtinModules.length);
    expect(checked).toBeGreaterThan(0);
  }, 300_000);
});

describe.skipIf(!HAS_DB)("a court wall: the same rule, per tile", () => {
  it("a stale match is no live tile and does not hide its court's next match", async () => {
    const { day, first, second } = await twoOnCourt();
    // Court 2 holds nothing in play: its tile must not move with court 1's.
    const { p1, p3 } = pairsOf(day);
    const other = between(day.comp, p1, p3);
    await place(day, other.id, 30, day.courts.c2);
    const wall = await wallLink(day);
    await start(day, first.id, 5);

    await scoredAgo(first.id, 2 * HOUR);
    const live = await getWallView(wall.code, at(8));
    expect(cellOf(live, "Court 1"), "premise: recent, a live tile").toEqual({ state: "live", fixtureId: first.id });

    await scoredAgo(first.id, 25 * HOUR);
    const stale = await getWallView(wall.code, at(8));
    expect(cellOf(stale, "Court 1"), "stale: the next match, not a dead live tile").toEqual({ state: "upnext", fixtureId: second.id });
    expect(cellOf(stale, "Court 2"), "the other court is untouched").toEqual({ state: "upnext", fixtureId: other.id });

    // With nothing after it, the tile has no match at all.
    await setStatus(second.id, "cancelled");
    const alone = await getWallView(wall.code, at(8));
    expect(cellOf(alone, "Court 1"), "stale and alone: no live tile, no match").toEqual({ state: "standings", fixtureId: null });
  }, 120_000);
});

describe.skipIf(!HAS_DB)("a quick match's screen: no schedule, the same rule", () => {
  it("a stale in-play match does not hide the next match, and a recent one does", async () => {
    const qm = await makeQuickMatch();
    expect(SIDES.length, "premise: four sides play six matches").toBe(4);
    const link = await createQuickMatchTvLink(qm);
    const rows = await sql<{ id: string }[]>`
      select f.id from fixtures f join divisions d on d.id = f.division_id
       where d.competition_id = ${qm.competitionId} order by f.round_no, f.seq_in_round`;
    expect(rows.length, "premise: a league of four").toBe(6);
    const playing = rows[0]!.id;
    await setStatus(playing, "in_play");

    await scoredAgo(playing, 2 * HOUR);
    const live = await getCourtView(link.code, at(0));
    expect([live.state, live.match?.fixtureId], "premise: recent, live").toEqual(["live", playing]);

    await scoredAgo(playing, 25 * HOUR);
    const next = await getCourtView(link.code, at(0));
    expect(next.state).toBe("upnext");
    expect(next.match?.status).toBe("scheduled");
    expect(next.match?.fixtureId, "never the stale match").not.toBe(playing);
    expect(rows.map((r) => r.id)).toContain(next.match?.fixtureId);
  }, 120_000);
});

describe.skipIf(!HAS_DB)("the channel's live list", () => {
  it("lists recent and never-scored matches in play, never a stale one; all stale is the empty list", async () => {
    const day = await seedDay();
    const { p1, p2, p3, p4 } = pairsOf(day);
    const [recent, bare, stale] = [between(day.comp, p1, p2), between(day.comp, p3, p4), between(day.comp, p1, p3)];
    await place(day, recent.id, 0, day.courts.c1);
    await place(day, bare.id, 10, day.courts.c2);
    await place(day, stale.id, 20, day.courts.c3);
    await start(day, recent.id, 5);
    await start(day, bare.id, 6);
    await start(day, stale.id, 7);
    await scoredAgo(recent.id, 1 * HOUR);
    await scoredAgo(stale.id, 25 * HOUR);

    const input = { orgId: day.orgId, competitionId: day.comp.id, divisionIds: [day.comp.divisionId] };
    const ids = async (over: Partial<typeof input> & { fixtureIds?: ReadonlySet<string> } = {}) =>
      (await liveCourtMatches({ ...input, ...over }, at(30))).map((l) => l.match.fixtureId);

    expect(await ids(), "in kick-off order, without the stale one").toEqual([recent.id, bare.id]);
    expect(await ids({ fixtureIds: new Set([stale.id]) }), "asking for the stale one by id is still nothing").toEqual([]);

    await scoredAgo(recent.id, 30 * HOUR);
    await scoredAgo(bare.id, 26 * HOUR);
    expect(await ids(), "every match in play is stale: none is listed").toEqual([]);

    // The empty answers stay empty: no division is nothing, never everything.
    expect(await ids({ divisionIds: [] })).toEqual([]);
  }, 120_000);
});
