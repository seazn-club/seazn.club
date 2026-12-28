import "server-only";
// The result of a challenge, from the players (RB7-D9, D10, D11): either side reports it, the other confirms or disputes it. A report scores
// nothing. A confirmation writes the report's events to the match's ledger by the one append path, and then a ladder result is a ladder result:
// the same hook, table, outbox and live updates as when the organiser scores it.
import { EngineError } from "@seazn/engine/core";
import type { Tx } from "@/lib/db";
import { HttpError } from "@/lib/errors";
import { finalScoreEvents, type FinalScoreEvent, type FinalScoreInput, type FinalScoreOnTopOf } from "@/lib/ladder/final-score";
import { REPORT_STANDS_AFTER_HOURS } from "@/lib/ladder/self-serve";
import type { AuthCtx } from "@/server/api-v1/auth";
import { appendEventInTx, type AppendInput } from "@/server/engine-db/append-event";
import { afterResultWritten, type WrittenResult } from "../after-result";
import { loadFixturePadCfg } from "../fixtures";
import { noticeLadder } from "../ladder";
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

/** What stands on the match's ledger before anybody plays, which a report is built on top of: a cricket toss the organiser recorded and did not take
 *  back. A match with only that is still unplayed. */
async function standingToss(tx: Tx, fixtureId: string): Promise<FinalScoreOnTopOf> {
  const [toss] = await tx<{ payload: NonNullable<FinalScoreOnTopOf["recordedToss"]> }[]>`
    select e.payload from score_events e
     where e.fixture_id = ${fixtureId} and e.type = 'cricket.toss'
       and not exists (select 1 from score_events v where v.fixture_id = e.fixture_id and v.voids_event_id = e.id)
     order by e.seq desc limit 1`;
  return { recordedToss: toss?.payload ?? null };
}

/** Either side of an accepted challenge reports its final score (RB7-D9). It waits on the challenge for the other side; the match is untouched. */
export async function reportResult(
  userId: string,
  fixtureId: string,
  score: FinalScoreInput,
): Promise<{ fixture_id: string; status: "reported"; headline: string | null; winner_entrant_id: string | null }> {
  const home = await challengeHome(fixtureId);
  // Before the transaction: it reads on a connection of its own. The rehearsal folds by the rules as they stand then.
  const { cfg } = await loadFixturePadCfg(asPlayer(home.orgId, userId), fixtureId);
  const { headline, winner } = await onChallenge(home, fixtureId, async (tx, c) => {
    const [side] = await mySides(tx, c, userId);
    if (side === undefined) throw selfServeRefusal("LADDER_NOT_YOURS");
    assertOpen(c);
    if (c.status !== "accepted") throw selfServeRefusal("LADDER_CHALLENGE_NOT_ACCEPTED");
    if (!c.started) throw selfServeRefusal("LADDER_NOT_STARTED");
    if (c.report_live) throw selfServeRefusal(c.disputed_at === null ? "LADDER_ALREADY_REPORTED" : "LADDER_REPORT_DISPUTED");
    const built = finalScoreEvents(c.sport_key, cfg, score, { home: c.challenger, away: c.defender }, await standingToss(tx, fixtureId));
    if (!built.ok) {
      throw selfServeRefusal(built.reason === "toss_differs" ? "LADDER_TOSS_DIFFERS" : "LADDER_SCORE_INVALID", { reason: built.reason, at: built.at ?? null });
    }
    const shown = await rehearse(tx, c, built.events);
    const reported: ReportedResult = { score, events: built.events, ...shown };
    await tx`
      update ladder_challenges
         set reported_result = ${tx.json(reported as never)}, reported_by_entrant_id = ${side}, reported_by_user_id = ${userId}, reported_at = now(),
             reported_seq = ${c.tip}, reported_rules_version = ${c.rules_version}, report_asked = false, disputed_by_user_id = null, disputed_at = null, dispute_note = null
       where fixture_id = ${fixtureId}`;
    const mails = await noticeLadder(tx, { kind: "reported", fixtureId });
    const sent = { ...c, reported_by_entrant_id: side, reported_by_user_id: userId };
    if (mails > 0 && canBeAnswered(sent, await ladderActorsOf(tx, [c.challenger, c.defender]))) {
      await tx`update ladder_challenges set report_asked = true where fixture_id = ${fixtureId}`;
    }
    return shown;
  });
  refreshOpenScreens(home.divisionId);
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

/** The other side says the reported result is wrong: the organiser decides it (RB7-D11). */
export async function disputeResult(userId: string, fixtureId: string, note: string | null): Promise<{ fixture_id: string; status: "disputed" }> {
  const home = await challengeHome(fixtureId);
  await onChallenge(home, fixtureId, async (tx, c) => {
    await assertAnswers(tx, c, userId);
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

/** The other side agrees (RB7-D10). */
export async function confirmResult(userId: string, fixtureId: string): Promise<Confirmed> {
  const home = await challengeHome(fixtureId);
  return confirm(asPlayer(home.orgId, userId), home, fixtureId, (tx, c) => assertAnswers(tx, c, userId));
}

/** The organiser confirms the result as reported, disputed or not (RB7-D11, D12). A different score they enter on the match itself. */
export async function confirmResultAsOrganiser(auth: AuthCtx, stageId: string, fixtureId: string): Promise<Confirmed> {
  const home = await challengeHomeOn(auth, stageId, fixtureId);
  return confirm(auth, home, fixtureId, (_tx, c) => assertReported(c));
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
