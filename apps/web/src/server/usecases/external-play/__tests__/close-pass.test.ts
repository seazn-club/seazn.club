// The no-show close (sweep/close-pass.ts): the sweep's job 1 on its own, about every 30 seconds.
//
// The RULING (who is absent, what is written, what is held) is the sweep's and is tested with it (usecases/__tests__/external-play-sweep.test.ts);
// here is what the second closer adds: which boards it takes, that two closers never close one board twice, that a board extended at the last
// second is left alone, and that a pass whose time runs out stops and goes on at the next one.
//
// No `now` is given to a pass (but where a case says so): the round is opened in the past, so the DATABASE's clock decides, as in production.
//
// Single-sport by construction: online play exists only for `boardgame` (guard.ts `d.sport_key = 'boardgame'`).
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { DeliverMessage } from "@/server/email-outbox/transport";
import { stubOutboxEnv, type SentInvite } from "@/server/usecases/__tests__/_invite-mail";

const mail = vi.hoisted(() => ({ sent: [] as SentInvite[], fail: new Set<string>() }));
vi.mock("@/lib/email", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/email")>();
  const h = await import("@/server/usecases/__tests__/_invite-mail");
  return { ...actual, externalPlayInviteEmail: h.renderInviteForTest };
});
vi.mock("@/server/email-outbox/transport", async () => {
  const h = await import("@/server/usecases/__tests__/_invite-mail");
  return { deliver: (msg: DeliverMessage) => h.deliverForTest(mail, msg) };
});
vi.mock("@/lib/sentry", () => ({ captureError: vi.fn() }));
vi.mock("@/server/external-play/lichess/board-api", () => ({
  createChallengeToUser: vi.fn(),
  acceptChallenge: vi.fn(),
  listOutgoingChallenges: vi.fn(),
  listOngoingGames: vi.fn(),
  cancelChallenge: vi.fn(),
  exportGameMeta: vi.fn(),
}));
// The real scoreEvent, with a stop in front of it: a test holds a closer at the very moment it is about to write a board's forfeit.
const scoring = vi.hoisted(() => ({
  forfeits: [] as string[],
  before: null as null | ((fixtureId: string) => Promise<void>),
}));
vi.mock("@/server/usecases/scoring", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/server/usecases/scoring")>();
  return {
    ...real,
    scoreEvent: async (...args: Parameters<typeof real.scoreEvent>) => {
      if ((args[2] as { type: string }).type === "core.forfeit") {
        scoring.forfeits.push(args[1]);
        await scoring.before?.(args[1]);
      }
      return real.scoreEvent(...args);
    },
  };
});

// The real fixture state, with a stop in front of it: what an organiser does between the pass's look at a board and its read of the ledger.
const fixtureState = vi.hoisted(() => ({ before: null as null | ((fixtureId: string) => Promise<void>) }));
vi.mock("@/server/usecases/fixtures", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/server/usecases/fixtures")>();
  return {
    ...real,
    getFixtureState: async (...args: Parameters<typeof real.getFixtureState>) => {
      const hook = fixtureState.before;
      fixtureState.before = null;
      await hook?.(args[1]);
      return real.getFixtureState(...args);
    },
  };
});

import { sql } from "@/lib/db";
import { lockCheckinWindow } from "@/server/external-play/round-open";
import { LINE_CLAIM_COST } from "@/server/external-play/seat-line";
import { REALTIMEKIT_TIMEOUT_MS } from "@/server/external-play/video/realtimekit";
import { CHECKIN_EXTEND_STEP_MS, DEADLINE_AFTER_MS, LINE_DEADLINE_GRACE_MS, NO_SHOW_CLOSE_AFTER_MS, NO_SHOW_CLOSE_WITHIN_MS } from "@/server/external-play/window";
import { stampFixtureCheckIn } from "@/server/usecases/me";
import { scoreEvent } from "@/server/usecases/scoring";
import {
  NO_PRUNE,
  NO_WINDOW,
  seedOnlineChessRound,
  type SeedOnlineChessRoundResult,
} from "@/server/usecases/__tests__/_external-play-seed";
import { extendCheckin } from "../checkin-extend";
import { openRound } from "../open-round";
import { holdForOrganiser } from "../result";
import { claimRoomSeat, type RoomDeps } from "../room";
import { NO_SHOW_CLOSE_BUDGET_MS, SWEEP_NO_SHOW_BUDGET_MS, closeNoShows, sweepExternalPlay, type NoShowCloseDeps, type SweepDeps } from "../sweep";
import { backendPid, pollWaitersBehind } from "./_lock-waiters";

const HAS_DB = !!process.env.DATABASE_URL;
const MIN = 60_000;
const at = (d: Date, ms: number) => new Date(d.getTime() + ms);

type Round = SeedOnlineChessRoundResult & { opened: Date; ids: string[] };
/** A round of `fixtures` boards opened `ago` ms ago through the real action. */
async function openedRound(fixtures: number, ago: number): Promise<Round> {
  const r = await seedOnlineChessRound({ fixtures });
  const opened = new Date(Date.now() - ago);
  expect(await openRound({ stageId: r.stageId, roundNo: 1, actorUserId: r.ownerUserId }, { now: opened }), "PREMISE: the round was opened").toMatchObject({ opened: true });
  return { ...r, opened, ids: r.boards.map((b) => b.fixtureId) };
}
/** Past every board's check-in by a minute. */
const ENDED = DEADLINE_AFTER_MS + MIN;
/** One pass over these rounds alone, without the job's own lock (a parallel file must not be able to skip it). */
const close = (r: Round, deps: NoShowCloseDeps = {}) => closeNoShows({ serialise: false, orgIds: [r.orgId], ...deps });
/** The 5-minute sweep over the same rounds. Never its global lock from here: another file's pass would come back `skipped`. */
const sweep = (r: Round, deps: SweepDeps = {}) =>
  sweepExternalPlay({ ...NO_PRUNE, ...NO_WINDOW, serialise: false, orgIds: [r.orgId], endMeeting: async () => undefined, ...deps });
const extend = (r: Round, i: number, when: Date) => extendCheckin(r.owner, r.ids[i]!, { now: () => when, publish: async () => {}, dispatch: async () => {} });

const status = async (id: string) => (await sql<{ status: string }[]>`select status from fixtures where id = ${id}`)[0]!.status;
const forfeits = async (id: string) =>
  (await sql<{ by: string }[]>`select payload ->> 'by' as by from score_events where fixture_id = ${id} and type = 'core.forfeit' order by seq`).map((e) => e.by);
const bridge = async (id: string) =>
  (await sql<{ status: string; needs_reason: string | null; last_error: string | null }[]>`
    select status, needs_reason, last_error from fixture_external_play where fixture_id = ${id}`)[0]!;

/** The longest a claim's camera calls can take: every call a claim can make, each at its own timeout. */
const CLAIM_MAX = LINE_CLAIM_COST * REALTIMEKIT_TIMEOUT_MS;
/** The away player of board `i` presses Check in at `when`, through the real claim; the camera (the seat) answers when `answer` settles. */
function claims(r: Round, i: number, when: Date, answer: Promise<void>) {
  let arrive = () => {};
  const atCamera = new Promise<void>((res) => (arrive = res));
  const deps: RoomDeps = {
    now: when,
    offered: async () => true,
    publish: async () => {},
    mintRealtime: async () => "rt-token",
    create: async () => ({ created: false, reason: "not_ready" }),
    seat: async () => {
      arrive();
      await answer;
      return { seated: true, participant: null };
    },
  };
  return { atCamera, claim: claimRoomSeat({ kind: "session", userId: r.boards[i]!.away.userId }, r.ids[i]!, deps) };
}

/** Holds the next forfeit of `fixtureId` until `go()`; `reached` settles when a closer stands there. */
function stopBefore(fixtureId: string): { reached: Promise<void>; go: () => void } {
  let arrive = () => {};
  let go = () => {};
  const reached = new Promise<void>((res) => (arrive = res));
  const released = new Promise<void>((res) => (go = res));
  scoring.before = async (id) => {
    if (id !== fixtureId) return;
    scoring.before = null; // the other closer walks through
    arrive();
    await released;
  };
  return { reached, go };
}

beforeEach(() => {
  stubOutboxEnv();
  mail.sent.length = 0;
  scoring.forfeits.length = 0;
  scoring.before = null;
  fixtureState.before = null;
});

describe.skipIf(!HAS_DB)("closeNoShows: which boards a pass closes", () => {
  it("closes the boards whose check-in has ended, and no other: an extended one waits for its own end, two players who came are never walked over", async () => {
    const r = await openedRound(4, ENDED);
    const [nobody, homeOnly, extended, bothCame] = r.ids as [string, string, string, string];
    await stampFixtureCheckIn(r.boards[1]!.home.personId, homeOnly, r.orgId, { at: at(r.opened, MIN) });
    await extend(r, 2, at(r.opened, 2 * MIN));
    for (const side of ["home", "away"] as const) await stampFixtureCheckIn(r.boards[3]![side].personId, bothCame, r.orgId, { at: at(r.opened, MIN) });

    const first = await close(r);
    expect(first).toEqual({ skipped: 0, scanned: 3, noShows: 2, extraGameSettled: 0, heldForOrganiser: 0, deferred: 0, failed: 0, failures: [] });
    expect(await forfeits(nobody)).toEqual(["both"]);
    expect(await forfeits(homeOnly), "the absent player's walkover").toEqual([r.boards[1]!.away.entrantId]);
    expect([await status(extended), await status(bothCame)], "left open").toEqual(["scheduled", "scheduled"]);

    // The next pass, with nothing new to close: closed boards are gone from its list.
    expect(await close(r)).toMatchObject({ scanned: 1, noShows: 0, heldForOrganiser: 0, failed: 0 });
    // The board both players came to is held to its cap, then given to the organiser: from there it is nobody's to close again.
    const cap = at(r.opened, DEADLINE_AFTER_MS + LINE_DEADLINE_GRACE_MS - 1);
    expect(await close(r, { now: cap })).toMatchObject({ heldForOrganiser: 0, failed: 0 });
    // At the extended board's own end (one step later, which is also the other board's cap).
    expect(CHECKIN_EXTEND_STEP_MS, "PREMISE: one instant serves both").toBe(LINE_DEADLINE_GRACE_MS);
    const last = await close(r, { now: at(cap, 1 + NO_SHOW_CLOSE_AFTER_MS) });
    expect(last).toMatchObject({ scanned: 2, noShows: 1, heldForOrganiser: 1, failed: 0 });
    expect(await forfeits(extended)).toEqual(["both"]);
    expect(await bridge(bothCame)).toMatchObject({ status: "needs_organiser", needs_reason: "not_started" });
    expect(await close(r, { now: at(cap, 1 + NO_SHOW_CLOSE_AFTER_MS) })).toMatchObject({ scanned: 0 });
  });

  it("neither closer rules on a board before NO_SHOW_CLOSE_AFTER_MS has passed since its check-in ended", async () => {
    const r = await openedRound(1, ENDED);
    const due = at(r.opened, DEADLINE_AFTER_MS + NO_SHOW_CLOSE_AFTER_MS);
    expect(await close(r, { now: at(due, -1) })).toMatchObject({ scanned: 0, noShows: 0 });
    expect(await sweep(r, { now: at(due, -1) })).toMatchObject({ noShows: 0, failed: 0 });
    expect(await status(r.ids[0]!)).toBe("scheduled");
    expect(await close(r, { now: due })).toMatchObject({ scanned: 1, noShows: 1 });
  });

  it("a round still inside its check-in is looked at by no pass, and neither is one that was never opened", async () => {
    const early = await openedRound(1, DEADLINE_AFTER_MS / 2);
    expect(await close(early)).toMatchObject({ scanned: 0, noShows: 0 });
    const unopened = await seedOnlineChessRound({ fixtures: 1 });
    expect(await closeNoShows({ serialise: false, orgIds: [unopened.orgId] })).toMatchObject({ scanned: 0, noShows: 0 });
    expect([await status(early.ids[0]!), await status(unopened.boards[0]!.fixtureId)]).toEqual(["scheduled", "scheduled"]);
  });

  it("a board that cannot be closed is this pass's `failed`, never counted towards the organiser's hold, and left to the sweep after NO_SHOW_CLOSE_WITHIN_MS", async () => {
    const r = await openedRound(1, ENDED);
    const id = r.ids[0]!;
    scoring.before = async () => {
      throw new Error("the forfeit is refused");
    };
    // More passes than the sweep needs to give a board up (NO_SHOW_REFUSALS_BEFORE_HOLD = 3).
    for (let i = 0; i < 4; i++) expect(await close(r)).toMatchObject({ scanned: 1, noShows: 0, heldForOrganiser: 0, failed: 1, failures: [{ job: "no_show", fixtureId: id }] });
    expect(await bridge(id), "not held, nothing counted").toMatchObject({ status: "pending", last_error: null });
    scoring.before = null;
    const end = at(r.opened, DEADLINE_AFTER_MS + NO_SHOW_CLOSE_WITHIN_MS);
    expect(await close(r, { now: at(end, 1) }), "too old for this job").toMatchObject({ scanned: 0, noShows: 0 });
    expect(await sweep(r, { now: at(end, 1) }), "the sweep still closes it").toMatchObject({ noShows: 1, failed: 0 });
    expect(await forfeits(id)).toEqual(["both"]);
  });
});

describe.skipIf(!HAS_DB)("closeNoShows: two closers at once", () => {
  it("a second run while one is working does nothing and says `skipped`; the running one does not hold the 5-minute sweep's lock", async () => {
    const r = await openedRound(2, ENDED);
    const stop = stopBefore([...r.ids].sort()[0]!);
    // Production's form: the job's own lock.
    const running = closeNoShows({ orgIds: [r.orgId] });
    try {
      await Promise.race([stop.reached, running]);
      expect(await closeNoShows({ orgIds: [r.orgId] })).toEqual({ skipped: 1, scanned: 0, noShows: 0, extraGameSettled: 0, heldForOrganiser: 0, deferred: 0, failed: 0, failures: [] });
      // The lock table, read and never touched: the sweep's own lock belongs to another file's tests.
      const held = await sql<{ close: boolean; sweep: boolean }[]>`
        select bool_or(l.objid = (hashtext('external-play-close')::bigint & 4294967295)::oid) as close,
               bool_or(l.objid = (hashtext('external-play-sweep')::bigint & 4294967295)::oid) as sweep
          from pg_locks l
         where l.locktype = 'advisory' and l.granted and l.pid in (
           select pid from pg_locks where locktype = 'advisory' and granted
             and objid = (hashtext('external-play-close')::bigint & 4294967295)::oid)`;
      expect(held[0], "the running pass holds its own lock and not the sweep's").toEqual({ close: true, sweep: false });
    } finally {
      stop.go();
    }
    expect(await running).toMatchObject({ skipped: 0, noShows: 2, failed: 0 });
    for (const id of r.ids) expect(await forfeits(id)).toEqual(["both"]);
  });

  for (const first of ["the close", "the sweep"] as const)
    it(`the sweep at the same moment: ${first} stands at a board the other then closes - one forfeit each, no failure, and the rest of its list is left alone`, async () => {
      const r = await openedRound(3, ENDED);
      const [a, ...rest] = [...r.ids].sort() as [string, string, string]; // the order a pass takes them in: opened together, by id
      const stop = stopBefore(a);
      const [stopped, other] = first === "the close" ? [close, sweep] : [sweep, close];
      const slow = stopped(r);
      let quick;
      try {
        await Promise.race([stop.reached, slow]);
        quick = await other(r);
      } finally {
        stop.go();
      }
      const report = await slow;
      expect(quick).toMatchObject({ skipped: 0, noShows: 3, failed: 0 });
      expect(report, "a board closed meanwhile is not a failure, and the sweep is not `skipped`").toMatchObject({ skipped: 0, failed: 0, heldForOrganiser: 0 });
      for (const id of r.ids) {
        expect(await forfeits(id), "one forfeit").toEqual(["both"]);
        expect(await status(id)).toBe("forfeited");
      }
      expect(scoring.forfeits.filter((id) => id === a), "both asked for the board they met at").toHaveLength(2);
      for (const id of rest) expect(scoring.forfeits.filter((x) => x === id), "asked for once: the slow pass looked again first").toHaveLength(1);
    });

  it("a board put on hold for the organiser while the pass was at another one is not closed from under them", async () => {
    const r = await openedRound(2, ENDED);
    const [a, b] = [...r.ids].sort() as [string, string];
    const stop = stopBefore(a);
    const running = close(r);
    try {
      await Promise.race([stop.reached, running]);
      expect((await holdForOrganiser({ fixtureId: b, reason: "not_started" })).wrote, "PREMISE: held").toBe("needs_organiser");
    } finally {
      stop.go();
    }
    expect(await running).toMatchObject({ scanned: 2, noShows: 1, heldForOrganiser: 0, failed: 0 });
    expect([await forfeits(a), await forfeits(b)]).toEqual([["both"], []]);
    expect([await status(b), (await bridge(b)).status]).toEqual(["scheduled", "needs_organiser"]);
  });

  it("an organiser who settles the board while the pass is at it: their result stands, and it is not a failure", async () => {
    const r = await openedRound(1, ENDED);
    const id = r.ids[0]!;
    fixtureState.before = async () => {
      await scoreEvent(r.owner, id, { expected_seq: 0, type: "core.forfeit", payload: { by: r.boards[0]!.away.entrantId, reason: "walkover" } });
    };
    expect(await close(r)).toMatchObject({ scanned: 1, noShows: 0, heldForOrganiser: 0, failed: 0 });
    expect(fixtureState.before, "PREMISE: the organiser was there").toBeNull();
    expect(await forfeits(id), "the organiser's, alone").toEqual([r.boards[0]!.away.entrantId]);
  });

  it("an organiser's extension that lands while the pass waits for the board: the board stays open", async () => {
    const r = await openedRound(1, ENDED);
    const id = r.ids[0]!;
    const holder = await sql.reserve();
    let pressed: Promise<unknown> | undefined;
    let closing: Promise<Awaited<ReturnType<typeof close>>> | undefined;
    try {
      await holder`begin`;
      await lockCheckinWindow(holder as never, id);
      const pid = await backendPid(holder);
      const waiting = { queryLike: "%pg_advisory_xact_lock%" };
      // The press was made one second before the check-in ended, and is first in line for the board's window ...
      pressed = extend(r, 0, at(r.opened, DEADLINE_AFTER_MS - 1000));
      expect(await pollWaitersBehind(pid, waiting), "PREMISE: the press waits").toBe(1);
      // ... the pass has listed the board with its OLD deadline, over by a minute, and stands behind it.
      closing = close(r);
      expect(await pollWaitersBehind(pid, { ...waiting, atLeast: 2 }), "PREMISE: the pass waits behind the press").toBe(2);
      await holder`commit`;
      expect(await pressed).toMatchObject({ extensions: 1 });
      expect(await closing).toMatchObject({ scanned: 1, noShows: 0, heldForOrganiser: 0, failed: 0 });
    } finally {
      await holder`rollback`.catch(() => undefined);
      holder.release();
      await Promise.allSettled([pressed, closing]);
    }
    expect(await forfeits(id)).toEqual([]);
    expect(await status(id)).toBe("scheduled");
    // And closed once the time the organiser gave is over.
    expect(await close(r, { now: at(r.opened, DEADLINE_AFTER_MS + CHECKIN_EXTEND_STEP_MS + NO_SHOW_CLOSE_AFTER_MS) })).toMatchObject({ noShows: 1, failed: 0 });
  });
});

describe.skipIf(!HAS_DB)("closeNoShows: a check-in still being saved", () => {
  it("a player who pressed Check in a second before the end, whose camera answers after it, is seated: neither closer walks them over", async () => {
    // The end was 20 s ago: past NO_SHOW_CLOSE_AFTER_MS, so the board is due, and inside the time a claim's camera calls can take.
    const ago = 20_000;
    expect(ago > NO_SHOW_CLOSE_AFTER_MS && ago < CLAIM_MAX, "PREMISE: due, and the claim may still be running").toBe(true);
    const r = await openedRound(1, DEADLINE_AFTER_MS + ago);
    const id = r.ids[0]!;
    await stampFixtureCheckIn(r.boards[0]!.home.personId, id, r.orgId, { at: at(r.opened, MIN) });
    let answer = () => {};
    const { atCamera, claim } = claims(r, 0, at(r.opened, DEADLINE_AFTER_MS - 1000), new Promise<void>((res) => (answer = res)));
    try {
      await Promise.race([atCamera, claim]);
      const now = at(r.opened, DEADLINE_AFTER_MS + ago); // fixed: this machine may take longer than the claim's bound to get here
      expect(await close(r, { now }), "the 30-second close").toMatchObject({ scanned: 1, noShows: 0, failed: 0 });
      expect(await sweep(r, { now }), "the 5-minute sweep").toMatchObject({ noShows: 0, failed: 0 });
    } finally {
      answer();
    }
    expect((await claim).seat).toMatchObject({ seated: true });
    expect([await forfeits(id), await status(id)]).toEqual([[], "scheduled"]);
    // The check-in is saved now and counts: both came, so no later pass walks anybody over either.
    expect(await close(r, { now: at(r.opened, DEADLINE_AFTER_MS + CLAIM_MAX) })).toMatchObject({ scanned: 1, noShows: 0, failed: 0 });
    expect(await forfeits(id)).toEqual([]);
  });

  it("a claim that never ends holds the board for as long as its camera calls can take, and no longer; one of an earlier minute holds nothing", async () => {
    const r = await openedRound(2, ENDED);
    const never = new Promise<void>(() => {});
    const lateOne = claims(r, 0, at(r.opened, DEADLINE_AFTER_MS - 1), never);
    const earlyOne = claims(r, 1, at(r.opened, MIN), never);
    for (const c of [lateOne, earlyOne]) await Promise.race([c.atCamera, c.claim]);
    const end = at(r.opened, DEADLINE_AFTER_MS + CLAIM_MAX);
    expect(await close(r, { now: at(end, -1) })).toMatchObject({ scanned: 2, noShows: 1, failed: 0 });
    expect([await forfeits(r.ids[0]!), await forfeits(r.ids[1]!)], "the earlier claim's board is closed").toEqual([[], ["both"]]);
    expect(await close(r, { now: end })).toMatchObject({ scanned: 1, noShows: 1, failed: 0 });
    expect(await forfeits(r.ids[0]!)).toEqual(["both"]);
  });

  it("a game that is being made for a board while the pass is at another one is not walked over", async () => {
    const r = await openedRound(2, ENDED);
    const [a, b] = [...r.ids].sort() as [string, string];
    const stop = stopBefore(a);
    const running = close(r);
    try {
      await Promise.race([stop.reached, running]);
      await sql`update fixture_external_play set mint_claimed_at = clock_timestamp() where fixture_id = ${b}`;
    } finally {
      stop.go();
    }
    expect(await running).toMatchObject({ scanned: 2, noShows: 1, heldForOrganiser: 0, failed: 0 });
    expect([await forfeits(a), await forfeits(b)]).toEqual([["both"], []]);
  });
});

describe.skipIf(!HAS_DB)("closeNoShows: its time", () => {
  /** A clock whose every look is `share` of the job's budget later than the last. */
  const slowClock = (share: number, budget = NO_SHOW_CLOSE_BUDGET_MS) => {
    let looks = -1;
    return () => ++looks * budget * share;
  };

  it("the boards somebody missed come before those both players came to, which only wait: a pass with time for one closes one", async () => {
    const r = await openedRound(2, ENDED);
    const [first, second] = [...r.ids].sort() as [string, string];
    const waiting = r.boards.find((b) => b.fixtureId === first)!;
    for (const side of ["home", "away"] as const) await stampFixtureCheckIn(waiting[side].personId, first, r.orgId, { at: at(r.opened, MIN) });
    expect(await close(r, { wallClock: slowClock(0.6) })).toMatchObject({ noShows: 1, deferred: 1, failed: 0 });
    expect([await forfeits(first), await forfeits(second)]).toEqual([[], ["both"]]);
  });

  it("the sweep's own no-show has the same limit: what it leaves is deferred, not failed, and the close finishes it", async () => {
    const r = await openedRound(4, ENDED);
    expect(await sweep(r, { wallClock: slowClock(0.4, SWEEP_NO_SHOW_BUDGET_MS) })).toMatchObject({ noShows: 2, deferred: 2, failed: 0, skipped: 0 });
    expect(await close(r)).toMatchObject({ noShows: 2, deferred: 0, failed: 0 });
    for (const id of r.ids) expect(await forfeits(id)).toEqual(["both"]);
  });

  it("starts no board once its time is gone, says how many it left, and the next passes finish them: every board closed once", async () => {
    const r = await openedRound(5, ENDED);
    const passes = [];
    for (let i = 0; i < 3; i++) passes.push(await close(r, { wallClock: slowClock(0.4) })); // two boards a pass
    expect(passes.map((p) => [p.noShows, p.deferred, p.failed])).toEqual([[2, 3, 0], [2, 1, 0], [1, 0, 0]]);
    expect(scoring.forfeits.slice().sort(), "no board asked for twice").toEqual([...r.ids].sort());
    for (const id of r.ids) expect(await forfeits(id)).toEqual(["both"]);
  });
});
