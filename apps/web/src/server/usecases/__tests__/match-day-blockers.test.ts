// Match Day blockers, Task 1: a match whose division is archived, or whose competition is archived, holds no player and no
// court (spec docs/superpowers/specs/2026-12-01-match-day-blockers-design.md, "Who counts as a blocker").
//
// Every read of "who is held" is witnessed, and each has two arms (a match in play, a match called with the call holding):
//  - the player-busy judge: a candidate's `blocked`, and a call refused PLAYER_BUSY;
//  - the court-busy check in a call: COURT_BUSY;
//  - the board's court holders: a court's state on `getMatchDay`.
// The two holds are two matches on two courts, each sharing a different person with a different waiting match, so each arm is
// witnessed on its own. The unarchived case is the positive pair: the same seed MUST block, or the archived cases prove
// nothing. Each archive goes through its real producer (`archiveDivision`, `patchCompetition`), and the premise check says
// each writes its own column only, so the predicate's two halves are witnessed one at a time.
//
// And the other side of the same rule (controller ruling R5): an archived match is never CALLED. On its own board such a call
// would hold nothing — the court would read free with no Undo, and calls would stack — so the call and its preview refuse it
// NOT_CALLABLE (`status: "archived"`), through both doors (desk and Match Day code), and no list offers it. Undo stays open:
// a call made before the archive can still be taken back.
//
// single-sport: who is held is judged from fixtures, calls and rosters, never a sport column; one doubles rig is a person held.
//
// Real Postgres required; skipped without DATABASE_URL (CI runs them).
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { randomBytes } from "node:crypto";
import { sql } from "@/lib/db";
import { HttpError } from "@/lib/errors";
import { patchCompetition } from "../competitions";
import { archiveDivision, restoreDivision } from "../divisions";
import { callFixtureToCourt, previewCall, undoCall } from "../match-day-call";
import { getMatchDay, matchDayCandidates } from "../match-day";
import { callForCode, candidatesForCode, previewCallForCode } from "../match-day-code-call";
import { mintMatchDayCode, type MatchDayCodeRow } from "../match-day-codes";
import {
  at,
  between,
  callRows,
  iso,
  person,
  place,
  seedCompetition,
  seedDay,
  setStatus,
  slotOf,
  T0,
  type Comp,
  type Day,
} from "./_match-day-seed";

vi.stubEnv("DEVICE_LINK_KEK", randomBytes(32).toString("hex"));
vi.stubEnv("OAUTH_BASE_URL", "https://md.test.seazn.club");

const HAS_DB = !!process.env.DATABASE_URL;

afterAll(async () => {
  vi.unstubAllEnvs();
  if (!HAS_DB) return;
  const g = globalThis as { _sql?: { end(): Promise<void> } };
  const client = g._sql;
  g._sql = undefined;
  await client?.end();
});

const MODES = ["unarchived", "division archived", "competition archived"] as const;
type Mode = (typeof MODES)[number];
const ARCHIVED_MODES = ["division archived", "competition archived"] as const;

/** Archives `comp` as `mode` says, through the real producers. */
async function archive(day: Day, comp: Comp, mode: Mode): Promise<void> {
  if (mode === "division archived") await archiveDivision(day.auth, comp.divisionId);
  if (mode === "competition archived") await patchCompetition(day.auth, comp.id, { status: "archived" });
}

/** Premise: the archive wrote its own column and not the other's. */
async function expectArchiveState(mode: Mode, divisionId: string): Promise<void> {
  const [state] = await sql<{ division_archived: boolean; competition_status: string }[]>`
    select d.archived_at is not null as division_archived, c.status as competition_status
      from divisions d join competitions c on c.id = d.competition_id where d.id = ${divisionId}`;
  expect(state!.division_archived, "only the division mode sets divisions.archived_at").toBe(mode === "division archived");
  expect(state!.competition_status === "archived", "only the competition mode sets competitions.status").toBe(
    mode === "competition archived",
  );
}

/** The two ways a match of the other competition holds: playing on Court 1 (Ann in it), called onto Court 2 (Cat in it).
 *  `waiting` names the waiting match of the day's own competition that shares that one person. */
const ARMS = [
  { arm: "in play", court: "c1", courtName: "Court 1", person: "Ann Archer", waiting: "annsMatch" },
  { arm: "called", court: "c2", courtName: "Court 2", person: "Cat Cole", waiting: "catsMatch" },
] as const;

interface Rig {
  day: Day;
  /** The other competition, "Stuck Cup", whose two matches hold. */
  other: Comp;
  /** The day's own waiting matches: Ann in one, Cat in another, and one nobody in either hold is in (the negative control). */
  waiting: { annsMatch: string; catsMatch: string; nobodysMatch: string };
}

/** The day's competition, plus another competition whose match is in play on Court 1 and whose other match is called onto
 *  Court 2, both left that way for good. `mode` then archives the other competition's division, the competition, or neither. */
async function seedHeldDay(mode: Mode): Promise<Rig> {
  const day = await seedDay();
  const [ann, , cat] = day.people;
  const fresh = [];
  for (const n of ["Ivo Ince", "Jo Judd", "Kai Kerr", "Lia Lowe", "Max Moss", "Nia Nash"]) fresh.push(await person(day.orgId, n));
  const [ivo, jo, kai, lia, max, nia] = fresh;
  const other = await seedCompetition(day.auth, "Stuck Cup", [[ann!, ivo!], [jo!, kai!], [cat!, lia!], [max!, nia!]], {
    courts: [day.courts.c1, day.courts.c2],
  });
  const [q1, q2, q3, q4] = other.pairs;
  const playing = between(other, q1!, q2!).id;
  const called = between(other, q3!, q4!).id;
  await place(day, playing, -60, day.courts.c1);
  await sql`
    insert into score_events (fixture_id, org_id, seq, type, payload, recorded_at)
    values (${playing}, ${day.orgId}, 1, 'core.start', '{}', ${at(-60)})`;
  await setStatus(playing, "in_play");
  await callFixtureToCourt(day.auth, called, day.courts.c2, at(-5)); // the real producer of a live call

  await archive(day, other, mode);

  // Premise: only this mode's column is written, and both holds are still on file, just as they were.
  await expectArchiveState(mode, other.divisionId);
  expect(await slotOf(playing)).toMatchObject({ status: "in_play", court_id: day.courts.c1 });
  expect(await slotOf(called)).toMatchObject({ status: "scheduled", court_id: day.courts.c2 });
  expect(await callRows(called)).toHaveLength(1);

  const [p1, p2, p3, p4] = day.comp.pairs;
  return {
    day,
    other,
    waiting: {
      annsMatch: between(day.comp, p1!, p3!).id,
      catsMatch: between(day.comp, p2!, p4!).id,
      nobodysMatch: between(day.comp, p3!, p4!).id,
    },
  };
}

/** What calling a match onto a court at T0 ends in: the refusal, or "called". A call that went through is undone, so every
 *  case reads the same board. Anything but an HttpError refusal fails the test. */
async function attemptCall(
  day: Day,
  fixtureId: string,
  courtId: string,
): Promise<"called" | { status: number; code: string | undefined; extra: unknown }> {
  try {
    await callFixtureToCourt(day.auth, fixtureId, courtId, at(0));
  } catch (e) {
    if (!(e instanceof HttpError)) throw e;
    return { status: e.status, code: e.code, extra: e.extra };
  }
  await undoCall(day.auth, fixtureId);
  return "called";
}

async function candidateOf(rig: Rig, fixtureId: string) {
  // Court 3 is free in every mode: nothing of the other competition may use it.
  const list = await matchDayCandidates(rig.day.auth, rig.day.comp.id, rig.day.courts.c3, at(0));
  const found = list.find((c) => c.fixture.id === fixtureId);
  // A missing candidate would make a "not blocked" assertion say nothing.
  if (found === undefined) throw new Error(`candidate ${fixtureId} is not offered on Court 3 (${list.length} offered)`);
  return found;
}

async function courtOn(rig: Rig, courtId: string) {
  const view = await getMatchDay(rig.day.auth, rig.day.comp.id, at(0));
  const court = view.courts.find((c) => c.court_id === courtId);
  if (court === undefined) throw new Error(`court ${courtId} is not on the board`);
  return court;
}

describe.skipIf(!HAS_DB).each(MODES)("who is held — the other competition %s", (mode) => {
  const holds = mode === "unarchived";
  let rig: Rig;
  beforeAll(async () => {
    rig = await seedHeldDay(mode);
  });

  it.each(ARMS)("candidates: the waiting match sharing a player with the match $arm elsewhere", async (a) => {
    const found = await candidateOf(rig, rig.waiting[a.waiting]);
    expect(found.blocked).toEqual(holds ? { kind: "player_busy", person_name: a.person, court_name: a.courtName } : null);
    // The negative control: nobody in it is in either hold, so it is never blocked.
    expect((await candidateOf(rig, rig.waiting.nobodysMatch)).blocked).toBeNull();
  });

  it.each(ARMS)("board: the court the match $arm elsewhere is on", async (a) => {
    expect(await courtOn(rig, rig.day.courts[a.court])).toMatchObject(
      holds
        ? { state: "in_use_elsewhere", in_use_by: rig.other.name, current: null }
        : { state: "free", in_use_by: null, current: null },
    );
  });

  it.each(ARMS)("call: onto the court of the match $arm elsewhere (court-busy)", async (a) => {
    expect(await attemptCall(rig.day, rig.waiting.nobodysMatch, rig.day.courts[a.court])).toEqual(
      holds
        ? { status: 409, code: "COURT_BUSY", extra: { court_name: a.courtName, competition_name: rig.other.name } }
        : "called",
    );
  });

  it.each(ARMS)("call: a match sharing a player with the match $arm elsewhere, onto a free court (player-busy)", async (a) => {
    expect(await attemptCall(rig.day, rig.waiting[a.waiting], rig.day.courts.c3)).toEqual(
      holds ? { status: 409, code: "PLAYER_BUSY", extra: { person_name: a.person, court_name: a.courtName } } : "called",
    );
  });
});

// The sequence's other direction: the exclusion is read at the moment of asking, never written down, so restoring brings the
// hold straight back — the court taken, the player busy.
describe.skipIf(!HAS_DB)("who is held — a restore brings the hold back", () => {
  it("division archived, then restored", async () => {
    const rig = await seedHeldDay("division archived");
    const [a] = ARMS;
    expect((await candidateOf(rig, rig.waiting.annsMatch)).blocked).toBeNull();
    await restoreDivision(rig.day.auth, rig.other.divisionId);
    expect((await candidateOf(rig, rig.waiting.annsMatch)).blocked).toEqual({
      kind: "player_busy",
      person_name: a.person,
      court_name: a.courtName,
    });
    expect((await courtOn(rig, rig.day.courts.c1)).state).toBe("in_use_elsewhere");
  });
});

/** The refusal `run` ends in, or "ok". Anything but an HttpError refusal fails the test. */
async function outcome(run: () => Promise<unknown>): Promise<"ok" | { status: number; code: string | undefined; extra: unknown }> {
  try {
    await run();
  } catch (e) {
    if (!(e instanceof HttpError)) throw e;
    return { status: e.status, code: e.code, extra: e.extra };
  }
  return "ok";
}

/** The day's OWN competition: Ann & Bob v Cat & Dan planned on Court 1 today, the other five with no court yet, and a Match
 *  Day code of the whole competition that may call, minted on the seed's day, before anything is archived. */
async function seedOwnDay(): Promise<{ day: Day; match: string; code: MatchDayCodeRow }> {
  const day = await seedDay();
  const [p1, p2] = day.comp.pairs;
  const match = between(day.comp, p1!, p2!).id;
  await place(day, match, 0, day.courts.c1);
  vi.useFakeTimers({ toFake: ["Date"], now: new Date(T0) });
  try {
    const { row } = await mintMatchDayCode(day.auth, day.comp.id, {
      scope: { kind: "competition" }, day: "2026-11-07", canApprove: false, canCall: true,
    });
    return { day, match, code: row };
  } finally {
    vi.useRealTimers();
  }
}

/** R5's refusal, on the desk's wire. */
const NOT_CALLABLE_ARCHIVED = { status: 409, code: "NOT_CALLABLE", extra: { status: "archived" } } as const;

/** The same refusal through a Match Day code. An archived DIVISION's match never reaches it: the code's own scope covers
 *  live divisions only. An archived competition's does, and NOT_CALLABLE is the code contract's `started` word. */
const CODE_DOOR_REFUSAL = {
  "division archived": { status: 403, code: "MD_OUT_OF_SCOPE", extra: undefined },
  "competition archived": { status: 409, code: "MD_CALL_REFUSED", extra: { reason: "started" } },
} as const;

describe.skipIf(!HAS_DB).each(MODES)("calling a match on its own board — %s", (mode) => {
  let own: Awaited<ReturnType<typeof seedOwnDay>>;
  beforeAll(async () => {
    own = await seedOwnDay();
    await archive(own.day, own.day.comp, mode);
    await expectArchiveState(mode, own.day.comp.divisionId);
  });

  it("candidates: this court's own match and the five with no court yet, or nothing once archived", async () => {
    const offered = await matchDayCandidates(own.day.auth, own.day.comp.id, own.day.courts.c1, at(0));
    expect(offered.map((c) => c.source).sort()).toEqual(
      mode === "unarchived" ? ["no_court", "no_court", "no_court", "no_court", "no_court", "this_court"] : [],
    );
  });

  it("preview: a direct request for the match", async () => {
    expect(await outcome(() => previewCall(own.day.auth, own.match, own.day.courts.c1, at(0)))).toEqual(
      mode === "unarchived" ? "ok" : NOT_CALLABLE_ARCHIVED,
    );
  });

  it("call: a direct request for the match, which writes nothing when refused", async () => {
    const before = await slotOf(own.match);
    expect(await attemptCall(own.day, own.match, own.day.courts.c1)).toEqual(
      mode === "unarchived" ? "called" : NOT_CALLABLE_ARCHIVED,
    );
    expect(await slotOf(own.match)).toEqual(before);
    expect(await callRows(own.match)).toEqual([]);
  });

  it("Match Day code: candidates, preview and call", async () => {
    const { day, code, match } = own;
    const offered = (await candidatesForCode(code, day.courts.c1, at(0))).candidates.map((c) => c.match.fixture_id);
    expect(offered.includes(match)).toBe(mode === "unarchived");
    expect(offered).toHaveLength(mode === "unarchived" ? 6 : 0);
    const want = mode === "unarchived" ? "ok" : CODE_DOOR_REFUSAL[mode];
    expect(await outcome(() => previewCallForCode(code, match, day.courts.c1, at(0)))).toEqual(want);
    expect(await outcome(() => callForCode(code, match, day.courts.c1, at(0)))).toEqual(want);
    expect(await callRows(match)).toHaveLength(mode === "unarchived" ? 1 : 0);
    if (mode === "unarchived") await undoCall(day.auth, match);
  });
});

describe.skipIf(!HAS_DB).each(ARCHIVED_MODES)("Undo of a call made before the archive — %s", (mode) => {
  it("still works: the match goes back to the slot it had, and the call is gone", async () => {
    const { day, match } = await seedOwnDay();
    await place(day, match, 120, day.courts.c2); // the planned slot Undo goes back to
    await callFixtureToCourt(day.auth, match, day.courts.c1, at(0));
    await archive(day, day.comp, mode);
    await expectArchiveState(mode, day.comp.divisionId);
    expect(await callRows(match)).toHaveLength(1);

    await undoCall(day.auth, match);

    expect(await slotOf(match)).toEqual({
      court_id: day.courts.c2, venue_id: day.venues.hallA, scheduled_at: iso(120), status: "scheduled",
    });
    expect(await callRows(match)).toEqual([]);
  });
});
