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
// Task 2: EVERY match that blocks is on the wire (match-day-blockers.ts): a blocked candidate's `blocked.blockers`, and
// `in_use_blockers` on a court another competition has in use. One row per match, oldest activity first; who of the waiting match
// is in it; and the Match Day code's answers carry none of it. Who may read a list is the doors' own test
// (lib/match-day/__tests__/reader-strip.test.ts, and app/api/v1/competitions/[id]/match-day/__tests__/blockers-by-role.test.ts
// over HTTP).
//
// single-sport: who is held is judged from fixtures, calls and rosters, never a sport column; one doubles rig is a person held.
// (The team rigs of Task 2 are football only because that is the seed's door to NAMED teams, with or without a roster.)
//
// The DB suites need real Postgres; skipped without DATABASE_URL (CI runs them).
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { randomBytes } from "node:crypto";
import type postgres from "postgres";
import { sql, withTenant } from "@/lib/db";
import { HttpError } from "@/lib/errors";
import type { MatchDayBlocker, MatchDayCandidate } from "@/lib/match-day/types";
import { routes } from "@/lib/routes";
import { CaptureMatchdayCandidates } from "@/server/api-v1/capture-schemas";
import { patchCompetition } from "../competitions";
import { archiveDivision, restoreDivision } from "../divisions";
import { byOldestActivity, candidateBlockers, courtBlockers, heldPeople } from "../match-day-blockers";
import { callFixtureToCourt, previewCall, undoCall, whoIsBusy, type Hold } from "../match-day-call";
import { findCourtForDivision, getMatchDay, matchDayCandidates } from "../match-day";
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
type Tx = postgres.TransactionSql;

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
    expect(found.blocked).toEqual(
      holds
        ? { kind: "player_busy", person_name: a.person, court_name: a.courtName, blockers: expect.any(Array) }
        : null,
    );
    // The list names the other competition's one match that holds this arm's person, and nothing else.
    expect(found.blocked?.blockers.map((b) => [b.competition_name, b.court_name]) ?? []).toEqual(
      holds ? [[rig.other.name, a.courtName]] : [],
    );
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
      blockers: [expect.objectContaining({ competition_name: rig.other.name, court_name: a.courtName })],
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

/** A Match Day code of the day's whole competition that may call, minted on the seed's day. */
async function mintCallCode(day: Day): Promise<MatchDayCodeRow> {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date(T0) });
  try {
    const { row } = await mintMatchDayCode(day.auth, day.comp.id, {
      scope: { kind: "competition" }, day: "2026-11-07", canApprove: false, canCall: true,
    });
    return row;
  } finally {
    vi.useRealTimers();
  }
}

/** The day's OWN competition: Ann & Bob v Cat & Dan planned on Court 1 today, the other five with no court yet, and a Match
 *  Day code of the whole competition that may call, minted before anything is archived. */
async function seedOwnDay(): Promise<{ day: Day; match: string; code: MatchDayCodeRow }> {
  const day = await seedDay();
  const [p1, p2] = day.comp.pairs;
  const match = between(day.comp, p1!, p2!).id;
  await place(day, match, 0, day.courts.c1);
  return { day, match, code: await mintCallCode(day) };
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

// "Find a court" (Needs you's link on an unscheduled division, and the division run sheet's): it offers a court for a ready match
// with no court yet. An archived competition's own board still lists those matches, but none of them can be called (R5), so the
// link would lead to a court whose list is empty: it is offered for none. (An archived DIVISION's matches are already off its
// board, so that mode is the other half of the same answer, and the unarchived mode is the positive pair.)
describe.skipIf(!HAS_DB).each(MODES)("Find a court on its own board — %s", (mode) => {
  const offered = mode === "unarchived";
  let own: Awaited<ReturnType<typeof seedOwnDay>>;
  beforeAll(async () => {
    own = await seedOwnDay();
    await archive(own.day, own.day.comp, mode);
    await expectArchiveState(mode, own.day.comp.divisionId);
  });

  it("the division run sheet's link: a free court the ready matches may be called onto, or none once archived", async () => {
    const found = await findCourtForDivision(own.day.auth, own.day.comp.id, own.day.comp.divisionId, at(0));
    if (!offered) {
      expect(found).toBeNull();
      return;
    }
    expect(found, "premise: the seed has ready matches with no court and free courts").not.toBeNull();
    expect(Object.values(own.day.courts)).toContain(found!.court_id);
  });

  it("Needs you: the unscheduled row carries the link on a live board, and no row does once archived", async () => {
    const view = await getMatchDay(own.day.auth, own.day.comp.id, at(0));
    const rows = view.needs_you.filter((it) => it.kind === "unscheduled");
    if (!offered) {
      expect(rows.filter((it) => it.alt !== undefined)).toEqual([]);
      return;
    }
    expect(rows, "premise: the unarchived board has the row").toHaveLength(1);
    expect(Object.values(own.day.courts)).toContain(rows[0]!.alt?.court_id);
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

// ---- Task 2: every blocking match is listed ------------------------------------------------------------------------------

/** A match's own facts as the database holds them: its address (`routes.fixture`, from the slugs), its names and its number.
 *  The expected values of a blocker come from here, never from the module under test. */
async function factsOf(fixtureId: string) {
  const [r] = await sql<
    {
      org_slug: string; comp_slug: string; competition_name: string; div_slug: string; division_name: string;
      fixture_no: number; home: string | null; away: string | null;
    }[]
  >`
    select o.slug as org_slug, c.slug as comp_slug, c.name as competition_name, d.slug as div_slug, d.name as division_name,
           f.fixture_no, h.display_name as home, a.display_name as away
      from fixtures f join divisions d on d.id = f.division_id join competitions c on c.id = d.competition_id
      join organizations o on o.id = c.org_id
      left join entrants h on h.id = f.home_entrant_id left join entrants a on a.id = f.away_entrant_id
     where f.id = ${fixtureId}`;
  if (!r) throw new Error(`factsOf: no fixture ${fixtureId}`);
  return {
    fixture_id: fixtureId,
    competition_name: r.competition_name,
    division_name: r.division_name,
    fixture_no: r.fixture_no,
    path: routes.fixture(r.org_slug, r.comp_slug, r.div_slug, r.fixture_no),
    home: r.home,
    away: r.away,
  };
}

/** One score event as the ledger stores it: `recorded_at` is minute `m`; `voids` names the event it takes back. */
async function scoreEvent(day: Day, fixtureId: string, seq: number, type: string, m: number, voids?: string): Promise<string> {
  const [r] = await sql<{ id: string }[]>`
    insert into score_events (fixture_id, org_id, seq, type, payload, recorded_at, voids_event_id)
    values (${fixtureId}, ${day.orgId}, ${seq}, ${type}, '{}', ${at(m)}, ${voids ?? null}) returning id`;
  return r!.id;
}

const idOrder = (ids: readonly string[]): string[] => [...ids].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));

/** Matches by id, as the busy readers take them. */
async function heldRows(ids: string[]) {
  const rows = await sql<{ id: string; home_entrant_id: string | null; away_entrant_id: string | null }[]>`
    select id, home_entrant_id, away_entrant_id from fixtures where id in ${sql(ids)}`;
  if (rows.length !== ids.length) throw new Error(`heldRows: ${rows.length} rows for ${ids.length} ids`);
  return [...rows];
}

async function candidatesOf(day: Day, compId: string): Promise<MatchDayCandidate[]> {
  return matchDayCandidates(day.auth, compId, day.courts.c3, at(0));
}

function blockersOf(list: readonly MatchDayCandidate[], fixtureId: string): MatchDayBlocker[] {
  const found = list.find((c) => c.fixture.id === fixtureId);
  if (found === undefined) throw new Error(`candidate ${fixtureId} is not offered (${list.length} offered)`);
  if (found.blocked === null) throw new Error(`candidate ${fixtureId} is not blocked`);
  return found.blocked.blockers;
}

describe("byOldestActivity — the order never moves between polls", () => {
  const blocker = (fixture_id: string, minute: number | null): MatchDayBlocker =>
    ({ fixture_id, activity: minute === null ? null : { kind: "scored", at: iso(minute) } }) as MatchDayBlocker;

  it("oldest activity first, a match with none last, ties by match id — whatever order the rows arrive in", () => {
    const rows = [blocker("e", -50), blocker("c", -10), blocker("d", -10), blocker("a", null), blocker("b", null)];
    const want = ["e", "c", "d", "a", "b"];
    const permutations = <T,>(xs: T[]): T[][] =>
      xs.length === 0 ? [[]] : xs.flatMap((x, i) => permutations([...xs.slice(0, i), ...xs.slice(i + 1)]).map((p) => [x, ...p]));
    let checked = 0;
    for (const order of permutations(rows)) {
      expect([...order].sort(byOldestActivity).map((b) => b.fixture_id)).toEqual(want);
      checked++;
    }
    expect(checked, "anti-vacuity: every arrival order of five rows").toBe(120);
  });
});

describe("heldPeople — who of the waiting match one held match keeps", () => {
  const hold = (personIds: string[], entrantIds: string[]): Hold => ({
    match: { id: "m", home_entrant_id: "h", away_entrant_id: "a", court_id: null, rank: 0 },
    personIds,
    entrantIds,
  });
  const persons = [{ id: "p2", full_name: "Ann Archer" }, { id: "p1", full_name: "Bob Bell" }, { id: "p9", full_name: "Zed" }];
  const entrantName = (id: string): string => ({ h: "Home Side", a: "Away Side" })[id as "h" | "a"];

  it("one person on BOTH sides of the held match (a roster mistake) is named once, with the home side", () => {
    const rosters = new Map([["h", ["p1", "p2"]], ["a", ["p2"]]]);
    expect(heldPeople(hold(["p1", "p2"], []), rosters, persons, entrantName)).toEqual([
      { person_name: "Ann Archer", entrant_name: "Home Side" },
      { person_name: "Bob Bell", entrant_name: "Home Side" },
    ]);
  });

  it("a shared side with no roster is the entrant itself; a shared side WITH a roster is only its people", () => {
    const rosters = new Map([["h", ["p1"]]]);
    expect(heldPeople(hold(["p1"], ["h", "a"]), rosters, persons, entrantName)).toEqual([
      { person_name: "Bob Bell", entrant_name: "Home Side" },
      { person_name: "Away Side", entrant_name: "Away Side" },
    ]);
  });

  it("a held person on neither side's roster is refused loudly, never shown under a side they do not play for", () => {
    expect(() => heldPeople(hold(["p9"], []), new Map([["h", ["p1"]]]), persons, entrantName)).toThrow(/p9 is on neither side/);
  });
});

/** The day's competition is NAMED teams, one with a roster (Anns: Ann and Bob) and four name-only. Three matches in play hold
 *  "Solo Stars v Anns": Solo Stars' own other match (the ENTRANT: it has no roster), and one team match each of two other
 *  competitions, where Ann plays for "B Side" and Bob for "C Side". */
async function seedThreeHolds() {
  const day = await seedDay();
  const [ann, bob] = day.people;
  const ivo = await person(day.orgId, "Ivo Ince");
  const jo = await person(day.orgId, "Jo Judd");
  const courts = [day.courts.c1, day.courts.c2, day.courts.c3];
  const own = await seedCompetition(day.auth, "Own Teams", [[], [ann!, bob!], [], [], []], {
    courts, teams: ["Solo Stars", "Anns", "Guests", "Free A", "Free B"],
  });
  const [solo, anns, guests, freeA, freeB] = own.pairs;
  const beta = await seedCompetition(day.auth, "Beta League", [[ann!, ivo], []], { courts, teams: ["B Side", "B Other"] });
  const gamma = await seedCompetition(day.auth, "Gamma League", [[bob!, jo], []], { courts, teams: ["C Side", "C Other"] });
  const holds = {
    entrant: between(own, solo!, guests!).id,
    beta: beta.fixtures[0]!.id,
    gamma: gamma.fixtures[0]!.id,
  };
  await place(day, holds.beta, -60, day.courts.c1);
  await place(day, holds.gamma, -60, day.courts.c2);
  for (const id of Object.values(holds)) await setStatus(id, "in_play");
  return {
    day,
    own,
    holds,
    candidate: between(own, solo!, anns!).id,
    nobodysMatch: between(own, freeA!, freeB!).id,
  };
}

describe.skipIf(!HAS_DB)("every blocking match is listed — three matches in play hold one waiting match", () => {
  let rig: Awaited<ReturnType<typeof seedThreeHolds>>;
  beforeAll(async () => {
    rig = await seedThreeHolds();
  });

  it("one row per match: whose it is, where to open it, its court and sides, and who of the waiting match is in it", async () => {
    const blockers = blockersOf(await candidatesOf(rig.day, rig.own.id), rig.candidate);
    expect(blockers).toHaveLength(3);
    const want: Record<string, Pick<MatchDayBlocker, "court_name" | "people">> = {
      // The entrant itself: no roster, so both names are the entrant's.
      [rig.holds.entrant]: { court_name: null, people: [{ person_name: "Solo Stars", entrant_name: "Solo Stars" }] },
      [rig.holds.beta]: { court_name: "Court 1", people: [{ person_name: "Ann Archer", entrant_name: "B Side" }] },
      [rig.holds.gamma]: { court_name: "Court 2", people: [{ person_name: "Bob Bell", entrant_name: "C Side" }] },
    };
    // No match has a score event or a kick-off: no date on any, so the order is by match id.
    expect(blockers.map((b) => b.fixture_id)).toEqual(idOrder(Object.values(rig.holds)));
    let checked = 0;
    for (const b of blockers) {
      expect(b).toEqual({ ...(await factsOf(b.fixture_id)), held: "playing", activity: null, ...want[b.fixture_id] });
      checked++;
    }
    expect(checked, "anti-vacuity: every blocker compared whole").toBe(3);
  });

  it("parity with the judge: a candidate is blocked exactly when the list and `whoIsBusy` both have it — and the name the judge gives is one the list names, on that row's court", async () => {
    const offered = await candidatesOf(rig.day, rig.own.id);
    const rows = offered.map((c) => ({
      id: c.fixture.id, home_entrant_id: c.fixture.home_entrant_id, away_entrant_id: c.fixture.away_entrant_id,
    }));
    const { lists, judged } = await withTenant(rig.day.orgId, async (tx) => ({
      lists: await candidateBlockers(tx, rows),
      judged: await whoIsBusy(tx, rows),
    }));
    const kinds = { blocked: 0, free: 0 };
    for (const c of offered) {
      const listed = lists.get(c.fixture.id) ?? [];
      expect(c.blocked !== null, c.fixture.id).toBe(listed.length > 0);
      expect(judged.has(c.fixture.id), c.fixture.id).toBe(listed.length > 0);
      expect(c.blocked?.blockers ?? [], c.fixture.id).toEqual(listed);
      if (c.blocked === null) {
        kinds.free++;
        continue;
      }
      kinds.blocked++;
      const { person_name, court_name } = c.blocked;
      expect(
        listed.some((b) => b.court_name === court_name && b.people.some((p) => p.person_name === person_name)),
        `${c.fixture.id}: ${person_name} on ${court_name}`,
      ).toBe(true);
    }
    // Five teams: ten matches, one of them held. Nine candidates, and only "Free A v Free B" shares nobody.
    expect(kinds, "anti-vacuity: both kinds, every candidate").toEqual({ blocked: 8, free: 1 });
    expect(offered.find((c) => c.fixture.id === rig.nobodysMatch)!.blocked).toBeNull();
  });

  it("a held match that nothing ELSE holds is free: asked about, none of the three blocks itself — for the list and the judge", async () => {
    const held = await heldRows(Object.values(rig.holds));
    expect(held, "anti-vacuity: held matches asked about").toHaveLength(3);
    const { lists, judged } = await withTenant(rig.day.orgId, async (tx) => ({
      lists: await candidateBlockers(tx, held),
      judged: await whoIsBusy(tx, held),
    }));
    expect(lists).toEqual(new Map());
    expect(judged).toEqual(new Map());
  });

  it("no match asked about, no list: an empty call reads nothing and answers nothing", async () => {
    expect(await withTenant(rig.day.orgId, (tx) => candidateBlockers(tx, []))).toEqual(new Map());
  });
});

describe.skipIf(!HAS_DB)("every blocking match is listed — one match holding two of the waiting match's people", () => {
  it("one row, both people, each with the side they play for in it", async () => {
    const day = await seedDay();
    const [ann, , cat] = day.people;
    const mixed = await seedCompetition(
      day.auth,
      "Mixed Cup",
      [[ann!, cat!], [await person(day.orgId, "Ivo Ince"), await person(day.orgId, "Jo Judd")]],
      { courts: [day.courts.c1] },
    );
    const held = mixed.fixtures[0]!.id;
    await setStatus(held, "in_play");
    const [p1, p2] = day.comp.pairs;
    const blockers = blockersOf(await candidatesOf(day, day.comp.id), between(day.comp, p1!, p2!).id);
    expect(blockers).toHaveLength(1);
    expect(blockers[0]).toEqual({
      ...(await factsOf(held)),
      court_name: null,
      held: "playing",
      activity: null,
      people: [
        { person_name: "Ann Archer", entrant_name: "Ann & Cat" },
        { person_name: "Cat Cole", entrant_name: "Ann & Cat" },
      ],
    });
  });
});

/** Six matches of one other competition hold the day's waiting match through Ann ("Anns Club" plays six), each with its own
 *  kind of activity. The times are handed out AGAINST the held read's own order (the called one oldest, though called sorts
 *  after playing; the playing ones newest-first by id), so a list left in read order cannot pass. */
async function seedActivity() {
  const day = await seedDay();
  const [ann] = day.people;
  const club = await seedCompetition(day.auth, "Hold Cup", [[ann!], [], [], [], [], [], []], {
    courts: [day.courts.c1, day.courts.c2, day.courts.c3],
    teams: ["Anns Club", "T1", "T2", "T3", "T4", "T5", "T6"],
  });
  const anns = club.pairs[0]!.id;
  const hers = idOrder(club.fixtures.filter((f) => f.home === anns || f.away === anns).map((f) => f.id));
  if (hers.length !== 6) throw new Error(`seedActivity: Anns Club plays ${hers.length} matches, expected 6`);
  const [called, none, voided, scored, restarted, started] = hers as [string, string, string, string, string, string];
  // The called one first, through the real producer: once another of Ann's matches is in play, a call would be refused.
  await callFixtureToCourt(day.auth, called, day.courts.c2, at(-90));

  await scoreEvent(day, started, 1, "core.start", -45);

  const falseStart = await scoreEvent(day, restarted, 1, "core.start", -50);
  await scoreEvent(day, restarted, 2, "core.void", -49, falseStart);
  await scoreEvent(day, restarted, 3, "core.start", -40);

  await scoreEvent(day, scored, 1, "core.start", -60);
  await scoreEvent(day, scored, 2, "generic.point", -20);
  await scoreEvent(day, scored, 3, "generic.point", -30); // recorded earlier, filed later (a queued tap): the LATEST time wins

  await scoreEvent(day, voided, 1, "core.start", -60);
  const point = await scoreEvent(day, voided, 2, "generic.point", -25);
  await scoreEvent(day, voided, 3, "core.void", -15, point); // taking a score back IS scoring: only a Start's void is not

  for (const id of [none, voided, scored, restarted, started]) await setStatus(id, "in_play");

  const [p1, , p3] = day.comp.pairs;
  return { day, waiting: between(day.comp, p1!, p3!).id, ids: { called, none, voided, scored, restarted, started } };
}

describe.skipIf(!HAS_DB)("a blocker's activity — the latest score event, else the call or the kick-off, else none; oldest first", () => {
  let rig: Awaited<ReturnType<typeof seedActivity>>;
  beforeAll(async () => {
    rig = await seedActivity();
  });

  const read = async () =>
    blockersOf(await candidatesOf(rig.day, rig.day.comp.id), rig.waiting).map((b) => [b.fixture_id, b.held, b.activity]);

  // One sequence: each step adds to the same ledgers, as a day does.
  it("each kind, ordered; then a tie broken by match id; then a score on a called match", async () => {
    const { called, none, voided, scored, restarted, started } = rig.ids;
    const first = [
      [called, "called", { kind: "called", at: iso(-90) }],
      [started, "playing", { kind: "started", at: iso(-45) }],
      [restarted, "playing", { kind: "started", at: iso(-40) }],
      [scored, "playing", { kind: "scored", at: iso(-20) }],
      [voided, "playing", { kind: "scored", at: iso(-15) }],
      [none, "playing", null],
    ];
    expect(await read()).toEqual(first);

    // The match with nothing scores at the very instant the oldest kick-off was recorded: no longer last, and tied.
    await scoreEvent(rig.day, none, 1, "generic.point", -45);
    expect(none < started, "premise: the tie's ids are in this order").toBe(true);
    expect(await read()).toEqual([
      first[0],
      [none, "playing", { kind: "scored", at: iso(-45) }],
      ...first.slice(1, 5),
    ]);

    // A score on the called match outranks its call time.
    await scoreEvent(rig.day, called, 1, "generic.point", -10);
    const last = await read();
    expect(last.at(-1)).toEqual([called, "called", { kind: "scored", at: iso(-10) }]);
    expect(last.map((r) => r[0])).toEqual([none, started, restarted, scored, voided, called]);
  });

  // The held matches asked about themselves (a called match is still a candidate on another free court, and its preview asks
  // about it): all six of Anns Club's hold Ann, so each is held by the other five.
  it("a held match is never its own blocker, called or playing: each of the six lists the other five", async () => {
    const all = Object.values(rig.ids);
    const rows = await heldRows(all);
    const lists = await withTenant(rig.day.orgId, (tx) => candidateBlockers(tx, rows));
    let checked = 0;
    for (const id of all) {
      expect(idOrder((lists.get(id) ?? []).map((b) => b.fixture_id)), id).toEqual(idOrder(all.filter((other) => other !== id)));
      checked++;
    }
    expect(checked, "anti-vacuity: held matches asked about").toBe(6);
  });
});

describe.skipIf(!HAS_DB)("a court another competition has in use — every match holding it", () => {
  it("both holders, oldest first, with their sides and nobody named; every other court's list is empty", async () => {
    const day = await seedDay();
    const four = async (labels: string[]) => Promise.all(labels.map((n) => person(day.orgId, n)));
    const [ivo, jo, kai, lia] = await four(["Ivo Ince", "Jo Judd", "Kai Kerr", "Lia Lowe"]);
    const [max, nia, oto, pia] = await four(["Max Moss", "Nia Nash", "Oto Orr", "Pia Park"]);
    const courts = [day.courts.c1, day.courts.c2, day.courts.c3];
    const north = await seedCompetition(day.auth, "North Cup", [[ivo!], [jo!], [kai!], [lia!]], { courts });
    const south = await seedCompetition(day.auth, "South Cup", [[max!], [nia!], [oto!], [pia!]], { courts });
    const [n1, n2, n3, n4] = north.pairs;
    const calledOn1 = between(north, n1!, n2!).id;
    // Court 1: a call (through its producer, older), then a second competition's match put in play on it too, as stg had.
    await callFixtureToCourt(day.auth, calledOn1, day.courts.c1, at(-50));
    const playingOn1 = south.fixtures[0]!.id;
    await place(day, playingOn1, -30, day.courts.c1);
    await scoreEvent(day, playingOn1, 1, "core.start", -30);
    await setStatus(playingOn1, "in_play");
    // Court 2: this competition's own match in play, and another's in play beside it: the court reads `playing`.
    const [p1, p2] = day.comp.pairs;
    const ownOn2 = between(day.comp, p1!, p2!).id;
    await place(day, ownOn2, -20, day.courts.c2);
    await setStatus(ownOn2, "in_play");
    const besideOn2 = between(north, n3!, n4!).id;
    await place(day, besideOn2, -20, day.courts.c2);
    await setStatus(besideOn2, "in_play");

    const view = await getMatchDay(day.auth, day.comp.id, at(0));
    const byCourt = new Map(view.courts.map((c) => [c.court_id, c]));
    const one = byCourt.get(day.courts.c1)!;
    expect(one.state).toBe("in_use_elsewhere");
    expect(one.in_use_blockers).toHaveLength(2);
    expect(one.in_use_blockers).toEqual([
      { ...(await factsOf(calledOn1)), court_name: "Court 1", held: "called", activity: { kind: "called", at: iso(-50) }, people: [] },
      { ...(await factsOf(playingOn1)), court_name: "Court 1", held: "playing", activity: { kind: "started", at: iso(-30) }, people: [] },
    ]);
    expect(one.in_use_blockers.every((b) => b.home !== null && b.away !== null), "both sides are named").toBe(true);

    expect(byCourt.get(day.courts.c2)!.state).toBe("playing");
    expect(byCourt.get(day.courts.c3)!.state).toBe("free");
    let checked = 0;
    for (const courtId of [day.courts.c2, day.courts.c3]) {
      expect(byCourt.get(courtId)!.in_use_blockers, courtId).toEqual([]);
      checked++;
    }
    expect(checked).toBe(2);
  });
});

// Task 1's rule, on the lists themselves: a candidate and a court each held by TWO other competitions list both, and lose
// exactly the archived one — its match in play AND its call, one arm of the held read each. The competition that stays is the
// positive pair on the same rig.
describe.skipIf(!HAS_DB).each(ARCHIVED_MODES)("the lists leave an archived match out — %s", (mode) => {
  it("every holder listed; after the archive only the live one's, on the candidate and on the court — the archived call too", async () => {
    const day = await seedDay();
    const [ann] = day.people;
    const names = ["Ivo Ince", "Jo Judd", "Kai Kerr", "Lia Lowe", "Max Moss", "Nia Nash", "Ora Orr", "Pim Pike"];
    const [ivo, jo, kai, lia, max, nia, ora, pim] = await Promise.all(names.map((n) => person(day.orgId, n)));
    const courts = [day.courts.c1];
    const live = await seedCompetition(day.auth, "Live Cup", [[ann!, ivo!], [jo!, kai!]], { courts });
    const stuck = await seedCompetition(day.auth, "Stuck Cup", [[ann!, lia!], [max!, nia!], [ora!, pim!]], { courts });
    const [hers, second, third] = stuck.pairs;
    // The call first, through the real producer: once another of Ann's matches is in play it would be refused.
    await callFixtureToCourt(day.auth, between(stuck, hers!, second!).id, day.courts.c1, at(-70));
    for (const id of [live.fixtures[0]!.id, between(stuck, hers!, third!).id]) {
      await place(day, id, -60, day.courts.c1);
      await setStatus(id, "in_play");
    }
    const [p1, , p3] = day.comp.pairs;
    const waiting = between(day.comp, p1!, p3!).id;
    const rowsOf = (blockers: readonly MatchDayBlocker[]) => blockers.map((b) => `${b.competition_name} ${b.held}`).sort();
    const listed = async () => ({
      candidate: rowsOf(blockersOf(await candidatesOf(day, day.comp.id), waiting)),
      court: rowsOf((await getMatchDay(day.auth, day.comp.id, at(0))).courts.find((c) => c.court_id === day.courts.c1)!.in_use_blockers),
    });
    const every = [`${live.name} playing`, `${stuck.name} called`, `${stuck.name} playing`].sort();
    const liveOnly = [`${live.name} playing`];
    expect(await listed()).toEqual({ candidate: every, court: every });

    await archive(day, stuck, mode);
    await expectArchiveState(mode, stuck.divisionId);
    expect(await listed()).toEqual({ candidate: liveOnly, court: liveOnly });

    if (mode === "division archived") {
      await restoreDivision(day.auth, stuck.divisionId);
      expect(await listed()).toEqual({ candidate: every, court: every });
    }
  });
});

/** The tenant transaction, with `during` committed on another connection just before the ONE statement that reads the held
 *  matches' entrant names: a write in the READ COMMITTED gap between the held read and the names. `ran` counts how often. */
function writingBeforeTheNames(tx: Tx, during: () => Promise<unknown>, ran: { count: number }): Tx {
  return new Proxy(tx, {
    apply(target, self, args: unknown[]) {
      const [strings] = args;
      const isStatement = Array.isArray(strings) && "raw" in strings;
      if (!isStatement || !strings.join("?").includes("select id, display_name from entrants")) {
        return Reflect.apply(target, self, args) as unknown;
      }
      return (async () => {
        ran.count++;
        await during();
        return (await Reflect.apply(target, self, args)) as unknown;
      })();
    },
  });
}

// One stale side must cost that one row, as a vanished match does, never the whole polled answer. An entrant's delete sets
// its matches' side to null (`on delete set null`), so the match is still there and still holds, with a side the held read
// named and the names read cannot find. The board's read hook (`__setBoardReadHookForTests`) fires inside `readBoard`, before
// either list sends its first statement, so it cannot reach this gap: the transaction is wrapped instead.
describe.skipIf(!HAS_DB).each(["candidate", "court"] as const)("an entrant deleted between two statements — the %s list", (list) => {
  it("costs the one match that had it as a side: the other holder is still listed, and the next read lists both again", async () => {
    const day = await seedDay();
    const [ann, bob] = day.people;
    const names = ["Ivo Ince", "Jo Judd", "Kai Kerr", "Lia Lowe", "Max Moss", "Nia Nash"];
    const [ivo, jo, kai, lia, max, nia] = await Promise.all(names.map((n) => person(day.orgId, n)));
    const courts = [day.courts.c1];
    const live = await seedCompetition(day.auth, "Live Cup", [[ann!, ivo!], [jo!, kai!]], { courts });
    const shrinking = await seedCompetition(day.auth, "Shrinking Cup", [[bob!, lia!], [max!, nia!]], { courts });
    for (const other of [live, shrinking]) {
      await place(day, other.fixtures[0]!.id, -60, day.courts.c1);
      await setStatus(other.fixtures[0]!.id, "in_play");
    }
    const [p1, , p3] = day.comp.pairs;
    const [waiting] = await heldRows([between(day.comp, p1!, p3!).id]);
    const key = list === "court" ? day.courts.c1 : waiting!.id;
    const read = (tx: Tx) => (list === "court" ? courtBlockers(tx, [day.courts.c1]) : candidateBlockers(tx, [waiting!]));
    const sidesListed = (rows: readonly MatchDayBlocker[]) =>
      rows.map((b) => `${b.competition_name}: ${[b.home, b.away].map((side) => side ?? "-").sort().join(" / ")}`).sort();
    const before = await withTenant(day.orgId, read);
    const whole = [`${live.name}: Ann & Ivo / Jo & Kai`, `${shrinking.name}: Bob & Lia / Max & Nia`].sort();
    expect(sidesListed(before.get(key) ?? []), "premise: both holders listed, whole").toEqual(whole);

    // The opponents of the pair that holds Bob leave, mid-read.
    const leaving = shrinking.pairs.find((p) => p.name === "Max & Nia")!.id;
    const ran = { count: 0 };
    const during = await withTenant(day.orgId, (tx) =>
      read(writingBeforeTheNames(tx, () => sql`delete from entrants where id = ${leaving}`, ran)),
    );
    expect(ran.count, "anti-vacuity: the delete ran inside the read, before the names statement").toBe(1);
    expect(sidesListed(during.get(key) ?? [])).toEqual([`${live.name}: Ann & Ivo / Jo & Kai`]);

    // The next poll reads the match as it now is: still holding, its other side open.
    const after = await withTenant(day.orgId, read);
    expect(sidesListed(after.get(key) ?? [])).toEqual(
      [`${live.name}: Ann & Ivo / Jo & Kai`, `${shrinking.name}: - / Bob & Lia`].sort(),
    );
  });
});

describe.skipIf(!HAS_DB)("a Match Day code's candidates carry no blocker list", () => {
  it("the strict capture shape holds on a blocked day, and no other competition's name is in the answer", async () => {
    const rig = await seedHeldDay("unarchived");
    const code = await mintCallCode(rig.day);
    const answer = await candidatesForCode(code, rig.day.courts.c3, at(0));
    // Strict at every level: a `blockers` key on `blocked` would be refused here.
    const parsed = CaptureMatchdayCandidates.parse(answer);
    // Ann's pair and Cat's pair play three matches each, one of them against each other: five of the six are blocked.
    expect(parsed.candidates.filter((c) => c.blocked !== null).length, "anti-vacuity: blocked candidates in the answer").toBe(5);
    expect(JSON.stringify(answer)).not.toContain(rig.other.name);
    // The positive pair: the desk's list for the same court DOES name it, so there was something to keep out.
    expect(JSON.stringify(await candidatesOf(rig.day, rig.day.comp.id))).toContain(rig.other.name);
  });
});
