import "server-only";
// The result of a challenge, from the players (RB7-D9, D10, D11): either side reports it, the other confirms or disputes it. A report scores
// nothing. A confirmation writes the report's events to the match's ledger by the one append path, and then a ladder result is a ladder result:
// the same hook, table, outbox and live updates as when the organiser scores it.
import { isDeepStrictEqual } from "node:util";
import { EngineError } from "@seazn/engine/core";
import type { Tx } from "@/lib/db";
import { HttpError } from "@/lib/errors";
import { finalScoreEvents, type FinalScoreEvent, type FinalScoreInput, type FinalScoreOnTopOf } from "@/lib/ladder/final-score";
import { REPORT_CHANGES_MAX, REPORT_STANDS_AFTER_HOURS } from "@/lib/ladder/self-serve";
import { publishFixtureUpdate } from "@/lib/realtime";
import type { AuthCtx } from "@/server/api-v1/auth";
import { appendEventInTx, type AppendInput } from "@/server/engine-db/append-event";
import { afterResultWritten, type WrittenResult } from "../after-result";
import { loadFixturePadCfg } from "../fixtures";
import { noticeLadder } from "../ladder";
import { reportedSpanSql } from "../ladder/reported-span";
import { ladderActorsOf, ladderSeatsOf } from "./acting";
import { asPlayer, refreshOpenScreens } from "./challenge";
import {
  assertOpen, canBeAnswered, challengeHome, challengeHomeOn, countsByItself, onChallenge, selfServeRefusal, walkoverHeld,
  type ChallengeRow, type ReportedResult, type WalkoverHeld,
} from "./challenge-row";

/** The two sides of a challenge this account acts for: none for an outsider, both for one who plays in both entries. */
async function mySides(tx: Tx, c: ChallengeRow, userId: string): Promise<Set<string>> {
  const seats = await ladderSeatsOf(tx, userId, c.stage_id);
  return new Set(seats.map((s) => s.entrantId).filter((id) => id === c.challenger || id === c.defender));
}

/** The events, written to the match's ledger. Refused unless they end it: a report is a final score, never the first half of one. */
async function writeScore(tx: Tx, c: ChallengeRow, events: readonly FinalScoreEvent[], by: string | null, source: AppendInput["source"]): Promise<WrittenResult> {
  const appends: WrittenResult["appends"] = [];
  let seq = c.tip;
  for (const { type, payload } of events) {
    const written = await appendEventInTx(tx, c.org_id, c.fixture_id, seq, { type, payload, recordedBy: by, source });
    seq = written.appended.seq;
    appends.push(written);
  }
  const last = appends.at(-1)?.appended;
  if (!last || last.outcome === null || last.status === "needs_decision") throw selfServeRefusal("LADDER_SCORE_INVALID", { reason: "unfinished", at: null });
  return { divisionId: c.division_id, appends, released: appends.flatMap((a) => a.appended.released) };
}

/** Carries a rehearsal's result out of the savepoint it takes back. */
class Rehearsed extends Error {
  constructor(readonly written: WrittenResult) {
    super("rehearsed");
  }
}

/** The events through the real scoring path, and then taken back: what the match would be if they were confirmed now, or why they cannot be. In the
 *  report's own transaction, so nothing changes between the check and the row. */
async function rehearse(tx: Tx, c: ChallengeRow, events: readonly FinalScoreEvent[]): Promise<Pick<ReportedResult, "headline" | "winner">> {
  try {
    await tx.savepoint(async (sp) => {
      throw new Rehearsed(await writeScore(sp, c, events, null, "player"));
    });
  } catch (err) {
    if (err instanceof Rehearsed) {
      const { summary, outcome } = err.written.appends.at(-1)!.appended;
      const winner = (outcome as { winner?: unknown } | null)?.winner;
      return { headline: typeof summary.headline === "string" ? summary.headline : null, winner: typeof winner === "string" ? winner : null };
    }
    // The match's own rules refuse this score: that is the player's to correct, whatever the engine calls it.
    if (err instanceof EngineError) throw selfServeRefusal("LADDER_SCORE_INVALID", { reason: err.code, at: null });
    if (err instanceof HttpError && err.code !== "LADDER_SCORE_INVALID") throw selfServeRefusal("LADDER_SCORE_INVALID", { reason: err.code ?? null, at: null });
    throw err;
  }
  throw new Error("rehearse: the savepoint ended without a result");
}

/** What stands on the match's ledger before anybody plays, a cricket toss: a match with only that is still unplayed. A report is built on top of the
 *  one the organiser recorded. `madeUp`: an earlier report made this one up to carry its score, and the organiser took back the rest of it. */
async function standingToss(tx: Tx, fixtureId: string) {
  const [toss] = await tx<{ id: string; payload: NonNullable<FinalScoreOnTopOf["recordedToss"]>; madeUp: boolean }[]>`
    select e.id, e.payload, coalesce(e.seq between (r.span ->> 'from')::int and (r.span ->> 'to')::int, false) as "madeUp"
      from score_events e
      join fixtures f on f.id = e.fixture_id
      cross join lateral (select ${reportedSpanSql(tx, "f")} as span) r
     where e.fixture_id = ${fixtureId} and e.type = 'cricket.toss'
       and not exists (select 1 from score_events v where v.fixture_id = e.fixture_id and v.voids_event_id = e.id)
     order by e.seq desc limit 1`;
  return toss ?? null;
}

/** The score somebody acts on is the one that waits. A reporter may change theirs at any moment, so nobody confirms, disputes or replaces one they have not
 *  seen. The order of the keys says nothing: jsonb keeps its own. */
function assertSeen(c: ChallengeRow, seen: FinalScoreInput): void {
  if (!isDeepStrictEqual(c.reported_result!.score, seen)) throw selfServeRefusal("LADDER_REPORT_CHANGED");
}

/** Which side this report is from. A second report is refused while one waits, unless it `replaces` it: the side that sent it, and nobody else, may
 *  change its score until the other side has answered (owner, 2026-12-28). */
function reportingSide(c: ChallengeRow, sides: ReadonlySet<string>, replaces: FinalScoreInput | undefined): string {
  if (replaces !== undefined) assertReported(c);
  if (!c.report_live) return [...sides][0]!;
  if (c.disputed_at !== null) throw selfServeRefusal("LADDER_REPORT_DISPUTED");
  if (replaces === undefined || !sides.has(c.reported_by_entrant_id!)) throw selfServeRefusal("LADDER_ALREADY_REPORTED");
  assertSeen(c, replaces);
  return c.reported_by_entrant_id!;
}

/** Either side of an accepted challenge reports its final score (RB7-D9). It waits on the challenge for the other side; the match is untouched.
 *  `replaces`: the waiting score that this one corrects. The changed score is a new report in every way: its 48 hours, its mail and who was asked. So
 *  it may be done `REPORT_CHANGES_MAX` times on one challenge: nobody puts off the 48 hours for good, or mails the other side without end. */
export async function reportResult(
  userId: string,
  fixtureId: string,
  score: FinalScoreInput,
  replaces?: FinalScoreInput,
): Promise<{ fixture_id: string; status: "reported"; headline: string | null; winner_entrant_id: string | null }> {
  const home = await challengeHome(fixtureId);
  // Before the transaction: it reads on a connection of its own. The rehearsal folds by the rules as they stand then.
  const { cfg } = await loadFixturePadCfg(asPlayer(home.orgId, userId), fixtureId);
  const { headline, winner, ledgerMoved } = await onChallenge(home, fixtureId, async (tx, c) => {
    const sides = await mySides(tx, c, userId);
    if (sides.size === 0) throw selfServeRefusal("LADDER_NOT_YOURS");
    assertOpen(c);
    if (c.status !== "accepted") throw selfServeRefusal("LADDER_CHALLENGE_NOT_ACCEPTED");
    if (!c.started) throw selfServeRefusal("LADDER_NOT_STARTED");
    const side = reportingSide(c, sides, replaces);
    if (replaces !== undefined && isDeepStrictEqual(score, replaces)) return { ...c.reported_result!, ledgerMoved: false };
    if (replaces !== undefined && c.report_changes >= REPORT_CHANGES_MAX) throw selfServeRefusal("LADDER_REPORT_CHANGE_LIMIT");
    const toss = await standingToss(tx, fixtureId);
    const built = finalScoreEvents(c.sport_key, cfg, score, { home: c.challenger, away: c.defender }, { recordedToss: toss === null || toss.madeUp ? null : toss.payload });
    if (!built.ok) {
      throw selfServeRefusal(built.reason === "toss_differs" ? "LADDER_TOSS_DIFFERS" : "LADDER_SCORE_INVALID", { reason: built.reason, at: built.at ?? null });
    }
    // Nobody recorded that toss, and no screen lists it. Left there it would say who batted first in this score too, and pass for a real one.
    const leftover = toss?.madeUp === true ? toss.id : null;
    const tip = leftover === null ? c.tip : (await appendEventInTx(tx, c.org_id, fixtureId, c.tip, {
      type: "core.void", payload: { event_id: leftover }, voids: leftover, recordedBy: userId, source: "player",
    })).appended.seq;
    const shown = await rehearse(tx, { ...c, tip }, built.events);
    const reported: ReportedResult = { score, events: built.events, ...shown };
    await tx`
      update ladder_challenges
         set reported_result = ${tx.json(reported as never)}, reported_by_entrant_id = ${side}, reported_by_user_id = ${userId}, reported_at = now(),
             reported_seq = ${tip}, reported_rules_version = ${c.rules_version}, report_asked = false,
             report_changes = report_changes + ${replaces === undefined ? 0 : 1}, disputed_by_user_id = null, disputed_at = null, dispute_note = null
       where fixture_id = ${fixtureId}`;
    const mails = await noticeLadder(tx, { kind: "reported", fixtureId, changed: replaces !== undefined });
    const sent = { ...c, reported_by_entrant_id: side, reported_by_user_id: userId };
    if (mails > 0 && canBeAnswered(sent, await ladderActorsOf(tx, [c.challenger, c.defender]))) {
      await tx`update ladder_challenges set report_asked = true where fixture_id = ${fixtureId}`;
    }
    return { ...shown, ledgerMoved: leftover !== null };
  });
  refreshOpenScreens(home.divisionId);
  if (ledgerMoved) void publishFixtureUpdate(fixtureId, "event");
  return { fixture_id: fixtureId, status: "reported", headline, winner_entrant_id: winner };
}

/** The other side of the report, and only they, answer it. Somebody who acts for both sides answers neither: it would be their own word. */
async function assertAnswers(tx: Tx, c: ChallengeRow, userId: string): Promise<void> {
  const sides = await mySides(tx, c, userId);
  if (sides.size === 0) throw selfServeRefusal("LADDER_NOT_YOURS");
  assertReported(c);
  if (c.reported_by_user_id === userId || sides.has(c.reported_by_entrant_id!)) throw selfServeRefusal("LADDER_OWN_REPORT");
  if (c.disputed_at !== null) throw selfServeRefusal("LADDER_REPORT_DISPUTED");
}

function assertReported(c: ChallengeRow): void {
  assertOpen(c);
  if (!c.report_live) throw selfServeRefusal("LADDER_NO_REPORT");
}

/** The other side says the reported result, `seen` on their screen, is wrong: the organiser decides it (RB7-D11). */
export async function disputeResult(userId: string, fixtureId: string, seen: FinalScoreInput, note: string | null): Promise<{ fixture_id: string; status: "disputed" }> {
  const home = await challengeHome(fixtureId);
  await onChallenge(home, fixtureId, async (tx, c) => {
    await assertAnswers(tx, c, userId);
    assertSeen(c, seen);
    await tx`update ladder_challenges set disputed_by_user_id = ${userId}, disputed_at = now(), dispute_note = ${note} where fixture_id = ${fixtureId}`;
    await noticeLadder(tx, { kind: "disputed", fixtureId });
  });
  refreshOpenScreens(home.divisionId);
  return { fixture_id: fixtureId, status: "disputed" };
}

export interface Confirmed {
  fixture_id: string;
  status: "played";
}

/** The reported result becomes the match's: every confirmation is this one. `may` throws to refuse, under the locks; `auth.userId` is who the
 *  ledger and the ladder's log name, nobody for the clock's. */
async function confirm(auth: AuthCtx, home: { orgId: string; divisionId: string }, fixtureId: string, may: (tx: Tx, c: ChallengeRow) => Promise<void> | void): Promise<Confirmed> {
  const written = await onChallenge(home, fixtureId, async (tx, c) => {
    await may(tx, c);
    if (!c.started) throw selfServeRefusal("LADDER_NOT_STARTED");
    return writeScore(tx, c, c.reported_result!.events, auth.userId, "player");
  });
  await afterResultWritten(auth, fixtureId, written, "ladder result");
  return { fixture_id: fixtureId, status: "played" };
}

/** The other side agrees (RB7-D10) to `seen`, the score on their screen. */
export async function confirmResult(userId: string, fixtureId: string, seen: FinalScoreInput): Promise<Confirmed> {
  const home = await challengeHome(fixtureId);
  return confirm(asPlayer(home.orgId, userId), home, fixtureId, async (tx, c) => {
    await assertAnswers(tx, c, userId);
    assertSeen(c, seen);
  });
}

/** The organiser confirms the result as reported, disputed or not (RB7-D11, D12): `seen`, the score on their screen. A different score they enter on
 *  the match itself. */
export async function confirmResultAsOrganiser(auth: AuthCtx, stageId: string, fixtureId: string, seen: FinalScoreInput): Promise<Confirmed> {
  const home = await challengeHomeOn(auth, stageId, fixtureId);
  return confirm(auth, home, fixtureId, (_tx, c) => {
    assertReported(c);
    assertSeen(c, seen);
  });
}

/** The clock as the actor of a write: nobody, in the club's own name. */
const asNobody = (orgId: string): AuthCtx => ({ orgId, via: "session", userId: null, role: null, keyId: null });

/** Nobody answered in time, so the result counts, by nobody (RB7-D10). For the hourly pass (deadline-sweep.ts); it asks again under the lock, so a
 *  dispute or a score that came first wins. Refused where it does not count by itself. */
export async function confirmUnansweredResult(fixtureId: string): Promise<Confirmed> {
  const home = await challengeHome(fixtureId);
  const auth = asNobody(home.orgId);
  return confirm(auth, home, fixtureId, async (tx, c) => {
    assertReported(c);
    if (c.disputed_at !== null) throw selfServeRefusal("LADDER_REPORT_DISPUTED");
    const [{ due }] = await tx<{ due: boolean }[]>`select now() >= ${c.reported_at!}::timestamptz + make_interval(hours => ${REPORT_STANDS_AFTER_HOURS}) as due`;
    if (!due) throw selfServeRefusal("LADDER_REPORT_TOO_NEW");
    if (!countsByItself(c, await ladderActorsOf(tx, [c.challenger, c.defender]))) throw selfServeRefusal("LADDER_NOBODY_TO_ANSWER");
  });
}

/** Nobody accepted by the last day to reply, so the challenger wins by walkover, by nobody (RB7-D16): the forfeit an organiser records, on the match's
 *  own ledger, so an undo opens the challenge again. For the hourly pass, asked again under the lock: an answer or a cancel that came first wins
 *  (`moved_on`). */
export async function walkOverUnanswered(fixtureId: string): Promise<"walkover" | "moved_on" | WalkoverHeld> {
  const home = await challengeHome(fixtureId);
  const written = await onChallenge(home, fixtureId, async (tx, c) => {
    const [{ due }] = await tx<{ due: boolean }[]>`select reply_due_at < now() as due from ladder_challenges where fixture_id = ${fixtureId}`;
    if (c.finished || c.status !== "open" || c.match_status !== "scheduled" || c.decided || !due) return "moved_on" as const;
    const held = walkoverHeld(c, await ladderActorsOf(tx, [c.defender]));
    if (held !== null) return held;
    const result = await writeScore(tx, c, [{ type: "core.forfeit", payload: { by: c.defender, reason: "walkover" } }], null, "clock");
    await tx`update ladder_challenges set status = 'walkover', closed_at = now() where fixture_id = ${fixtureId}`;
    return result;
  });
  if (typeof written === "string") return written;
  await afterResultWritten(asNobody(home.orgId), fixtureId, written, "ladder walkover");
  return "walkover";
}
