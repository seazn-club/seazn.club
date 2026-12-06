// The moment queue (stream overlay W2 Task 4) — a PURE reducer over a clock
// the caller supplies.
//
// PURE ON PURPOSE, and the purity is what makes it testable at all: `apps/web`
// vitest is `environment: "node"`, so no test in this repo can watch a slab
// animate. Every timing rule therefore lives here, where a test can drive it
// one deadline at a time, and the hook around it is thin enough that the e2e
// can carry the rest.
//
// THE CLOCK IS AN ARGUMENT, never `Date.now()` read inside. A reducer that read
// the clock itself could only be tested by moving real time.
//
// R4 S6 (sponsors on stream, spec 2026-10-27 §3.4): sponsor cards ride this SAME
// queue, behind score moments. Three rules, and nothing else changes for a
// queue that holds no sponsor moment:
//   1. Score first, then the break in the DESIGN's order (per-sport overlay T3, spec §6.4). The queue is kept
//      partitioned by `queueRank` — score moments, the toss and the batter card first (rank 0), then each break item
//      at its index in the design's `breakOrder` (cricket: over card, innings card, sponsor), each rank in arrival
//      order — so a score moment arriving while a card waits jumps it, and the break's own items air in the design's
//      order whatever order the stage hands them over in. Nothing preempts a showing over or innings card: a score
//      moment queues behind it (C3); only a sponsor card yields to the score (rule 2).
//   2. The pre-empt guard. A fresh score moment arriving while a card is on air
//      (folding in or holding) sends the card straight to `out` and records it
//      in `cutShort`. "Never covering a score change" is this guard.
//   3. The stale cut. A card that has waited longer than `SPONSOR_STALE_MS` by
//      the time it would air has missed its break: it is dropped, and stays
//      seen. The wait is timed on THIS page's clock from the later of when the card was
//      queued and when the last break card ahead of it (an over or innings card) left the air — its SLOT opening
//      (per-sport overlay T3, C3) — never against the event's server timestamp, which `?delay=`
//      (up to 5 min) and an OBS machine's own clock would both skew.
//
// R4 S7 fix round 1 (ruling m4): a fourth, `holdSponsors`. While the stage
// shows a match card (a scene's — Starting soon, Reconnecting, Final — or the
// slate's), no break card airs over it: a card on air folds off early
// (`cutShort`), and queued cards WAIT rather than leave — score moments still
// air past them. When the card goes, the next promotion airs a card that has
// waited no longer than `SPONSOR_STALE_MS`; one that waited longer is dropped by
// rule 3. The scene's own sponsor path is the carousel.
import type { MomentPriority, OverlayMoment, PositionProducer } from "@/lib/overlay-moments";
import { SPONSOR_STALE_MS } from "@/lib/sponsor-plan";
import { isProvenUndone, momentSource, onAirKindOf, type MomentRead } from "@/lib/overlay-incoming";
import type { BreakItemKind } from "./designs/types";
import { OVERLAY_HOLD_FLOOR_DIVISOR, OVERLAY_STALL_MS } from "./moment-timing";

/** `in` — folding on. `hold` — fully shown. `out` — folding off. The three are
 *  a CONTRACT, not an implementation detail: they reach the DOM as
 *  `data-phase`, and the e2e reads them. */
export type Phase = "in" | "hold" | "out";

export interface MomentQueueState {
  current: OverlayMoment | null;
  phase: Phase;
  queue: OverlayMoment[];
  /** When the current phase ends, on the caller's clock. `null` when idle. */
  deadline: number | null;
  /**
   * Every moment identity this queue has ever accepted.
   *
   * NOT an optimisation — it is the whole reason the slab does not fire on
   * every poll. The transport re-sends the entire `recent` window each tick, so
   * without a memory of what has been shown a six would raise a slab every 15
   * seconds for as long as it stayed in the window.
   */
  seen: string[];
  /**
   * Bumped on every state CHANGE, and never otherwise.
   *
   * The hook arms one `setTimeout` from `nextDeadline`, so the deadline is its
   * effect dependency — and a deadline can REPEAT. Under reduced motion
   * `foldMs` is 0, so `out → promote` computes `now + 0`, which equals the
   * deadline that just fired whenever the tick lands exactly on it. React sees
   * an unchanged dependency, does not re-run the effect, arms no timer, and
   * `enqueue` never touches `deadline` while `current` is set — so the slab
   * freezes and NO FURTHER MOMENT airs for the rest of the broadcast.
   *
   * A monotonic counter cannot collide, so the effect re-runs whatever the
   * clock does.
   */
  revision: number;
  /**
   * R4 S6: when each QUEUED sponsor moment was accepted, on the caller's clock,
   * by moment id — the stale cut's only input. Holds exactly the sponsor
   * moments in `queue`: every action that takes a card out of the queue takes
   * its time with it (`waitsOf`).
   */
  queuedAt: Readonly<Record<string, number>>;
  /**
   * R4 S6: the ids of sponsor moments folded off EARLY — by the pre-empt guard,
   * a `skip`, or an undo of the card's break (`sync`). History, like `seen`: it is never cleared, because S7's end
   * line is written when the card has FINISHED folding out, after it has left
   * `current`.
   */
  cutShort: string[];
  /** R4 S7 fix round 1 (ruling m4): a match card is up, so no sponsor card airs (see the header, rule 4). */
  holdSponsors: boolean;
  /**
   * Per-sport overlay T3 (R40 rule 2): every accepted POSITION-keyed id (`OverlayMoment.retractBy`), with the producer
   * whose position proves it undone. Keys ⊆ `seen`. These are the ONLY ids `sync` ever forgets — and only when the
   * read's position for that producer falls below the id's seq. A ledger-keyed id (a slab, a sponsor, the innings card)
   * is never in here and never leaves `seen` (rule 1): a voided event never returns, and a redo is a new seq.
   */
  retractBy: Readonly<Record<string, PositionProducer>>;
  /**
   * G10 F1 (review I-3): until when a late tick's stall is still remembered. A page that wakes from a lock fires its overdue timer FIRST
   * and reads second, so the read that brings the backlog finds a fresh slab on air and no overdue deadline to detect; the tick that
   * saw the stall leaves `now + OVERLAY_STALL_MS` here, and the next `enqueue` inside it jumps to the latest event and spends it
   * (`null`). It expires on its own after one `OVERLAY_STALL_MS`, so a read that never comes cannot make a later, ordinary burst skip.
   */
  stallUntil: number | null;
}

export type QueueAction =
  | {
      type: "enqueue";
      moments: readonly OverlayMoment[];
      now: number;
      foldMs: number;
      holdMs: number;
      /** The design's break order (`SportDesign.breakOrder`): the queue's rank for each break item (`queueRank`). */
      breakOrder: readonly BreakItemKind[];
    }
  | { type: "tick"; now: number; foldMs: number; holdMs: number }
  /** Per-sport overlay T3 (R40 rule 3): drop / fold away an id the read no longer lists — ONLY when that id's source is
   *  known on the read (`read`, `stageRead` over the same snapshot); forget a position-keyed id whose position fell. */
  | { type: "sync"; live: readonly OverlayMoment[]; read: MomentRead; now: number; foldMs: number; holdMs: number }
  /** R2005 (spec §4.8, D14): a scene whose `momentsFire` is false (Final) marks every new moment SEEN and queues none
   *  of them, so none can air later either — not when the scene ends, not on the next poll. */
  | { type: "discard"; moments: readonly OverlayMoment[] }
  /** Owner ruling (4), 2026-10-19 (PR #982 review round 1, item 8): Final arrives — a moment already QUEUED must not
   *  play under it. The queue is dropped; every dropped id stays SEEN (a re-sent window cannot queue it again). Only a
   *  position-keyed id (an over card) is ever forgotten after it, by `sync` once its position falls (R40 rule 2); a
   *  ledger id never is, so a flushed slab or card never airs, undo or not. The slab already on air keeps its own run. */
  | { type: "flush" }
  /** R4 S6, for the operator console's "Skip this card" (C4 dispatches it — inert until then). Folds ONLY the named
   *  sponsor moment: on air → `out` and `cutShort`; queued → removed (it stays seen, so it never airs). A score moment
   *  is never skipped. */
  | { type: "skip"; momentId: string; now: number; foldMs: number }
  /** Rule 4: the stage's match card came up (`hold: true`) or went (`false`). */
  | { type: "holdSponsors"; hold: boolean; now: number; foldMs: number };


export const INITIAL: MomentQueueState = {
  current: null,
  phase: "in",
  queue: [],
  deadline: null,
  seen: [],
  revision: 0,
  queuedAt: {},
  cutShort: [],
  holdSponsors: false,
  retractBy: {},
  stallUntil: null,
};

/**
 * A moment's identity.
 *
 * `seq` AND a second half, because ONE event can raise TWO moments: a set-winning
 * point carries both the set won and the match point it opens, on the same
 * sequence number. Keyed on `seq` alone, one of them would be silently dropped.
 *
 * Per-sport overlay T3 (R58): the second half is the moment's SLOT — its rule's declared family — when it has one, so a
 * correction that changes the kind (a FOUR corrected to a SIX, both `ball`) keeps the id and never re-airs. A moment
 * with no slot (a sponsor, the over card, the toss) keys on its kind, exactly as before; a sponsor's id is therefore
 * still `lib/sponsor-moment-id.ts`'s `<seq>:sponsor.<breakKind>`.
 */
export const momentIdOf = (moment: OverlayMoment): string => `${moment.seq}:${moment.slot ?? moment.kind}`;

/**
 * Per-sport overlay T3 (R56, R58): what a moment LOOKS like — everything but its identity. `sync` swaps a kept id's
 * moment for the read's when this differs (a correction: the dismissal changed, the FOUR became a SIX), keeping its
 * phase, its hold's start and its place in the queue. The same producer builds the same object for the same facts, so
 * an unchanged face compares equal and `sync` returns the same state.
 */
export function faceKey(m: OverlayMoment): string {
  return JSON.stringify(m);
}

/** The break item a moment is, or null for a score moment, the toss and the batter card (they are not break items). */
function breakItemOf(m: OverlayMoment): BreakItemKind | null {
  const kind = onAirKindOf(m);
  return kind === "over-card" || kind === "innings-card" || kind === "break-card" || kind === "sponsor" ? kind : null;
}

/**
 * Per-sport overlay T3 (spec §6.4, C3): the queue's partition key. Score moments, the toss and the batter card rank 0;
 * a break item ranks at its index in the design's `breakOrder` + 1. A break item the design does not order THROWS, by
 * name: the core stages only what the design draws (`draws`), so reaching here with one is a design whose `draws` and
 * `breakOrder` disagree — and a guessed rank would air a sponsor over its break card.
 */
export function queueRank(m: OverlayMoment, breakOrder: readonly BreakItemKind[]): number {
  const item = breakItemOf(m);
  if (item === null) return 0;
  const at = breakOrder.indexOf(item);
  if (at < 0) throw new Error(`queueRank: break item "${item}" (${momentIdOf(m)}) is not in the design's breakOrder`);
  return at + 1;
}

const idOf = momentIdOf;

/**
 * The timer's only input: when the current phase ends. `null` = nothing armed.
 *
 * Just the deadline. An earlier version also checked `current === null`, which
 * is unreachable — `promote` nulls the deadline in the same breath as it clears
 * `current`, so a guard for the pair disagreeing was a branch no test could
 * reach and no mutant could kill.
 */
export function nextDeadline(state: MomentQueueState): number | null {
  return state.deadline;
}

/** R4 S6: how the queue ranks a moment. Absent = score (see `OverlayMoment.priority`). */
const priorityOf = (moment: OverlayMoment): MomentPriority => moment.priority ?? "score";

const isSponsor = (moment: OverlayMoment): boolean => priorityOf(moment) === "sponsor";

/** G10 F1: a SCORE slab — a plain moment (a goal, a FOUR, a set won), not the toss, a batter card, a break item, a sponsor, MATCH WON or
 *  DRAW (the decisive card is drawn in full and never skipped: review owner call 3; DRAW is the level result's card, H1). Only these
 *  compress and only these are skipped on a catch-up: every other item has its own dwell and its own rule. */
const isScoreSlab = (moment: OverlayMoment): boolean =>
  onAirKindOf(moment) === "moment" && priorityOf(moment) === "score" && moment.graphic !== "matchWon" && moment.graphic !== "matchDrawn";

/** G10 F1: how many OTHER events have a score slab waiting behind `current`. One event can raise several slabs on one `seq` (a
 *  cricket FOUR's two beats; a set-winning point's SET WON and the match point it opens): that is ONE tap, not a backlog, so
 *  they count once — and never against themselves. */
function eventsWaitingBehind(current: OverlayMoment, queue: readonly OverlayMoment[]): number {
  return new Set(queue.filter((m) => isScoreSlab(m) && m.seq !== current.seq).map((m) => m.seq)).size;
}

/**
 * G10 F1: the hold of a score slab with `waiting` more events' score slabs queued behind it — halved for each, but never below
 * `holdMs / OVERLAY_HOLD_FLOOR_DIVISOR`; `waiting` 0 (the last event, or the only one) is exactly `holdMs`. Above the floor the holds
 * of every slab but the last sum to less than one full hold; at it each slab costs the floor. Exported for the tests.
 */
export function compressedHoldMs(holdMs: number, waiting: number): number {
  return Math.max(Math.floor(holdMs / OVERLAY_HOLD_FLOOR_DIVISOR), Math.floor(holdMs / 2 ** waiting));
}

/** G10 F1: is the slab on air overdue by more than `OVERLAY_STALL_MS`? Its timer did not fire, so the page was not running (a locked
 *  phone). A tick that is merely late by jitter is nowhere near. (A deadline is armed whenever something is on air, so this needs no
 *  `current` check.) */
function stalled(state: MomentQueueState, now: number): boolean {
  return state.deadline !== null && now - state.deadline > OVERLAY_STALL_MS;
}

/** G10 F1: should an enqueue at `now` jump to the latest event — the slab on air is itself overdue, OR a late tick already said the
 *  page was asleep and its read is the one arriving behind it (`stallUntil`, set by the tick, spent by the next enqueue). */
const jumps = (state: MomentQueueState, now: number): boolean => stalled(state, now) || (state.stallUntil !== null && now <= state.stallUntil);

/** G10 F1: a stalled page's catch-up — of the queued score slabs only the LATEST EVENT's stay (all its beats); every other item
 *  keeps its place. The skipped ones stay in `seen`, so a re-sent window can never queue them again. */
function catchUp(queue: readonly OverlayMoment[]): OverlayMoment[] {
  let latest: number | null = null;
  for (const m of queue) if (isScoreSlab(m)) latest = m.seq;
  return queue.filter((m) => !isScoreSlab(m) || m.seq === latest);
}

/** Rule 1: the queue partitioned by `queueRank`, each rank in its own arrival order (a stable sort). */
function byRank(queue: readonly OverlayMoment[], breakOrder: readonly BreakItemKind[]): OverlayMoment[] {
  return queue
    .map((m, i) => ({ m, i, r: queueRank(m, breakOrder) }))
    .sort((a, b) => a.r - b.r || a.i - b.i)
    .map((x) => x.m);
}

/** C3: a break card (over, innings or — groups 1-2 — break card) leaving the air opens the slot behind it — each queued
 *  sponsor's stale clock restarts at `now` unless it was queued later. */
function openSlot(state: MomentQueueState, leaving: OverlayMoment | null, now: number): MomentQueueState {
  const item = leaving === null ? null : breakItemOf(leaving);
  if (item !== "over-card" && item !== "innings-card" && item !== "break-card") return state;
  const queuedAt: Record<string, number> = { ...state.queuedAt };
  for (const id of Object.keys(queuedAt)) queuedAt[id] = Math.max(queuedAt[id]!, now);
  return { ...state, queuedAt };
}

/** The `retractBy` entries of the newly accepted moments that carry one (rule 2). */
function retractByOf(
  base: Readonly<Record<string, PositionProducer>>,
  accepted: readonly OverlayMoment[],
): Readonly<Record<string, PositionProducer>> {
  const positional = accepted.filter((m) => m.retractBy !== undefined);
  if (positional.length === 0) return base;
  const out: Record<string, PositionProducer> = { ...base };
  for (const m of positional) out[idOf(m)] = m.retractBy!;
  return out;
}

/** The outcome family: the decisive cards ONE decision (one deciding seq) can raise, each its own id on that seq (`<seq>:matchWon:<winner>`,
 *  `<seq>:matchDrawn`). A Correct of the deciding event can move a decision between them. */
const OUTCOME_KINDS_OF_A_DECISION = ["matchWon", "matchDrawn"] as const;

/**
 * An outcome card airs when the verdict it names differs from the LAST one this page accepted for that decision (groups 1-2, G5c review
 * I-4; group 3, H1 follow-up). The verdict is part of the id (`<decided seq>:matchWon:<winner>`, `lib/overlay-match-won.ts`;
 * `<decided seq>:matchDrawn`, `lib/overlay-match-drawn.ts`), so a Correct that FLIPS it — the winner, or win <-> draw — is a new id and
 * airs. Flipping BACK (H -> A -> H, win -> draw -> win) names a verdict whose id is already `seen`, which would leave the viewer's last
 * card naming the wrong one. So accepting an outcome card forgets the OTHER outcome ids of the same decision seq, across the whole
 * family: the id shape is unchanged, and the same verdict again (a same-winner Correct, a settle redone to the same side) is still the
 * id the queue already holds. Another decision's ids are never touched.
 */
function withoutSupersededWinners(seen: readonly string[], fresh: readonly OverlayMoment[]): readonly string[] {
  const decided = fresh.filter((m) => (OUTCOME_KINDS_OF_A_DECISION as readonly string[]).includes(m.kind));
  if (decided.length === 0) return seen;
  const ofDecision = (id: string): boolean =>
    decided.some((m) => OUTCOME_KINDS_OF_A_DECISION.some((kind) => id === `${m.seq}:${kind}` || id.startsWith(`${m.seq}:${kind}:`)));
  return seen.filter((id) => !ofDecision(id));
}

/**
 * Group 3 (H5 rule 2, R58): a moment whose `twin` the page already HOLDS is the same moment as that one, corrected into the other kind
 * (carrom's GAME n WON <-> BOARD n: two keyings, one corrected event). It is not a fresh arrival: GAME 1 WON that rode out and a Correct
 * that makes its board a non-closer must not air an unannounced BOARD 5 slab afterwards. `twin` is stamped only on a replacement
 * (`OverlayMoment.twin`), so a redo or a new event never matches.
 */
const isTwinOfSeen = (m: OverlayMoment, seen: ReadonlySet<string>): boolean => m.twin !== undefined && seen.has(m.twin);

/**
 * R58: `listed` is what the read lists NOW; a kept item is "listed" under its own id, or — when its event was corrected into the other
 * kind — as the listed moment whose `twin` names it. The item keeps its IDENTITY (seq, slot, position registration, source: its id,
 * its hold, its queue place) and takes the listed moment's FACE, so an on-air slab swaps in place within the same hold and a queued
 * one airs once, as the new kind.
 */
function standsFor(m: OverlayMoment, listed: ReadonlyMap<string, OverlayMoment>, twinned: ReadonlyMap<string, OverlayMoment>): OverlayMoment | undefined {
  return listed.get(idOf(m)) ?? twinned.get(idOf(m));
}
function withFaceOf(m: OverlayMoment, listed: OverlayMoment): OverlayMoment {
  if (listed.twin === undefined) return listed; // the same id: the read's moment IS the item's new face (R56)
  const { twin: _twin, retractBy: _retractBy, source: _source, slot: _slot, seq: _seq, ...face } = listed;
  void _twin;
  void _retractBy;
  void _source;
  void _slot;
  void _seq;
  return {
    ...face,
    seq: m.seq,
    ...(m.slot === undefined ? {} : { slot: m.slot }),
    ...(m.retractBy === undefined ? {} : { retractBy: m.retractBy }),
    ...(m.source === undefined ? {} : { source: m.source }),
  };
}

/** The waits of the cards still in `queue` — so `queuedAt` never outlives its card. */
function waitsOf(queue: readonly OverlayMoment[], from: Readonly<Record<string, number>>): Record<string, number> {
  const out: Record<string, number> = {};
  for (const m of queue) {
    const at = from[idOf(m)];
    if (at !== undefined) out[idOf(m)] = at;
  }
  return out;
}

/**
 * Rule 3, the stale cut: a card that waited MORE than `SPONSOR_STALE_MS` (exactly the limit still airs).
 *
 * A queued card with no recorded wait counts as stale. `enqueue` times every card it queues, so that state is
 * unreachable through the reducer's own actions — but a card of unknown age is exactly the "shown late" case this
 * rule exists to refuse, so the guard refuses it rather than assuming it away.
 */
function isStale(moment: OverlayMoment, queuedAt: Readonly<Record<string, number>>, now: number): boolean {
  if (!isSponsor(moment)) return false;
  const at = queuedAt[idOf(moment)];
  return at === undefined || now - at > SPONSOR_STALE_MS;
}

/** Rule 2, the pre-empt guard: a fresh score moment sends a card that is folding in or holding straight to `out`. A
 *  card already folding out has run its hold; it is left to finish. */
function scoreCutsCard(state: MomentQueueState, fresh: readonly OverlayMoment[]): boolean {
  if (state.current === null || !isSponsor(state.current) || state.phase === "out") return false;
  return fresh.some((m) => !isSponsor(m));
}

/** Fold the card on air off now, early, and say so. */
function foldEarly(state: MomentQueueState, current: OverlayMoment, now: number, foldMs: number): MomentQueueState {
  return {
    ...state,
    phase: "out",
    deadline: now + foldMs,
    cutShort: [...state.cutShort, idOf(current)],
    revision: state.revision + 1,
  };
}

function promote(state: MomentQueueState, now: number, foldMs: number): MomentQueueState {
  // A stale card at the head is dropped — it stays seen, so a re-sent window cannot queue it again. The queue is
  // partitioned, so once the head is a card every moment behind it is one too.
  let queue = state.queue;
  while (queue.length > 0 && isStale(queue[0]!, state.queuedAt, now)) queue = queue.slice(1);
  const [head, ...rest] = queue;
  const revision = state.revision + 1;
  // Rule 4: a card at the head while sponsors are held — and so every moment behind it a card too — waits, idle.
  if (head === undefined || (state.holdSponsors && isSponsor(head))) {
    return {
      ...INITIAL,
      queue,
      queuedAt: waitsOf(queue, state.queuedAt),
      seen: state.seen,
      cutShort: state.cutShort,
      holdSponsors: state.holdSponsors,
      retractBy: state.retractBy,
      stallUntil: state.stallUntil,
      revision,
    };
  }
  return {
    current: head,
    phase: "in",
    queue: rest,
    deadline: now + foldMs,
    seen: state.seen,
    revision,
    queuedAt: waitsOf(rest, state.queuedAt),
    cutShort: state.cutShort,
    holdSponsors: state.holdSponsors,
    retractBy: state.retractBy,
    stallUntil: state.stallUntil,
  };
}

export function momentQueueReducer(
  state: MomentQueueState,
  action: QueueAction,
): MomentQueueState {
  if (action.type === "sync") {
    // Per-sport overlay T3 (R40, Calls rules 1–3; R56). An id the read no longer lists is dropped (queued) or pulled
    // (on air) ONLY when the source that produces it is KNOWN on this read: an empty or short answer from a source that
    // fell back proves nothing (a false empty window, a plan that threw), so its items keep their place and their hold.
    //
    // `seen` forgets ONLY a position-keyed id whose producer's position fell below it (`isProvenUndone`) — the over
    // card of an over that was undone, so its redo airs once. A LEDGER id (a slab, a sponsor, the innings card) is never
    // forgotten: a voided event never returns and a redo is a new seq, so forgetting one could only re-air a finished
    // moment (P17: a FOUR back in the window after the newest event was undone).
    //
    // R56: a kept id whose listed moment LOOKS different (a correction: the same id, a new face) is swapped in place —
    // the phase, the hold's start and the queue order are kept, so it never airs twice and is never cut.
    const read = action.read;
    const listed = new Map(action.live.map((m) => [idOf(m), m]));
    // R58 (H5 rule 2): the listed moments that are a kept item's corrected-kind twin, by the id they stand in for.
    const twinned = new Map(action.live.filter((m) => m.twin !== undefined).map((m) => [m.twin!, m]));
    const keep = (m: OverlayMoment): boolean => standsFor(m, listed, twinned) !== undefined || !read.known[momentSource(m)];
    const faceOf = (m: OverlayMoment): OverlayMoment => {
      const l = standsFor(m, listed, twinned);
      if (l === undefined || l === m) return m;
      const face = withFaceOf(m, l);
      return faceKey(face) !== faceKey(m) ? face : m;
    };
    const kept = state.queue.filter(keep);
    const queue = kept.map(faceOf);
    const queueChanged = kept.length !== state.queue.length || queue.some((m, i) => m !== kept[i]);
    const currentGone = state.current !== null && !keep(state.current);
    const current = state.current === null || currentGone ? state.current : faceOf(state.current);
    const currentSwapped = current !== state.current;
    const forget = new Set(
      Object.entries(state.retractBy)
        .filter(([id, by]) => isProvenUndone(id, by, read))
        .map(([id]) => id),
    );
    if (!currentGone && !currentSwapped && !queueChanged && forget.size === 0) return state;

    const revision = state.revision + 1;
    const queuedAt = waitsOf(queue, state.queuedAt);
    const seen = forget.size === 0 ? state.seen : state.seen.filter((id) => !forget.has(id));
    const retractBy =
      forget.size === 0 ? state.retractBy : Object.fromEntries(Object.entries(state.retractBy).filter(([id]) => !forget.has(id)));
    const base = { ...state, current, queue, queuedAt, seen, retractBy, revision };

    if (currentGone && state.current !== null && state.phase !== "out") {
      return {
        ...base,
        phase: "out",
        deadline: action.now + action.foldMs,
        // Controller ruling 2026-10-31: a sponsor card struck off air by an undo of its break ran short too — the
        // sponsor report must not claim a full showing.
        cutShort: isSponsor(state.current) ? [...state.cutShort, idOf(state.current)] : state.cutShort,
      };
    }
    // Already folding out keeps its out phase; a swapped face keeps its phase and deadline.
    return base;
  }

  if (action.type === "holdSponsors") {
    if (action.hold === state.holdSponsors) return state;
    const next: MomentQueueState = { ...state, holdSponsors: action.hold, revision: state.revision + 1 };
    if (action.hold) {
      // A card on air folds off now, early; one already folding out is already leaving.
      const current = next.current;
      if (current !== null && isSponsor(current) && next.phase !== "out") {
        return foldEarly(next, current, action.now, action.foldMs);
      }
      return next;
    }
    // Released while idle: the waiting card (if it is still fresh) airs now — nothing else would promote it.
    return next.current === null ? promote(next, action.now, action.foldMs) : next;
  }

  if (action.type === "flush") {
    // Nothing queued: the same state, so a re-render under Final arms no timer and re-renders nothing.
    if (state.queue.length === 0) return state;
    return { ...state, queue: [], queuedAt: {}, revision: state.revision + 1 };
  }

  if (action.type === "skip") {
    const current = state.current;
    if (current !== null && idOf(current) === action.momentId) {
      // A score moment is never skipped; a card already folding out is already leaving.
      if (!isSponsor(current) || state.phase === "out") return state;
      return foldEarly(state, current, action.now, action.foldMs);
    }
    const queue = state.queue.filter((m) => !(isSponsor(m) && idOf(m) === action.momentId));
    // Not on air, not queued (never arrived, already gone, or a score moment): nothing to fold.
    if (queue.length === state.queue.length) return state;
    return { ...state, queue, queuedAt: waitsOf(queue, state.queuedAt), revision: state.revision + 1 };
  }

  if (action.type === "discard") {
    // Seen, never queued. The batch is deduped the way `enqueue` dedupes it, and an id already seen changes nothing —
    // so a poll that re-sends the window is not a state change (no re-render, no timer).
    const seen = new Set(state.seen);
    const fresh: OverlayMoment[] = [];
    for (const moment of action.moments) {
      const id = idOf(moment);
      if (seen.has(id) || isTwinOfSeen(moment, seen)) continue;
      seen.add(id);
      fresh.push(moment);
    }
    if (fresh.length === 0) return state;
    return {
      ...state,
      seen: [...withoutSupersededWinners(state.seen, fresh), ...fresh.map(idOf)],
      retractBy: retractByOf(state.retractBy, fresh),
      revision: state.revision + 1,
    };
  }

  if (action.type === "enqueue") {
    // Deduped against history AND against the batch itself. Checking only
    // `seen` left a gap: two identical moments arriving in ONE array would both
    // queue, because `seen` does not grow until the batch is accepted.
    const accepted = new Set(state.seen);
    const fresh: OverlayMoment[] = [];
    for (const moment of action.moments) {
      const id = idOf(moment);
      if (accepted.has(id) || isTwinOfSeen(moment, accepted)) continue;
      accepted.add(id);
      fresh.push(moment);
    }
    if (fresh.length === 0) return state;
    const queuedAt = { ...state.queuedAt };
    for (const moment of fresh) if (isSponsor(moment)) queuedAt[idOf(moment)] = action.now;
    const ranked = byRank([...state.queue, ...fresh], action.breakOrder);
    const next: MomentQueueState = {
      ...state,
      queue: jumps(state, action.now) ? catchUp(ranked) : ranked,
      // The read that followed a late tick has landed: the remembered stall is spent.
      stallUntil: null,
      queuedAt,
      seen: [...withoutSupersededWinners(state.seen, fresh), ...fresh.map(idOf)],
      retractBy: retractByOf(state.retractBy, fresh),
      revision: state.revision + 1,
    };
    // A moment arriving while one is on air QUEUES. Interrupting the slab on
    // screen would cut a wicket off mid-sentence. The one exception is a
    // sponsor card, which yields to the score (rule 2).
    if (next.current === null) return promote(next, action.now, action.foldMs);
    if (scoreCutsCard(next, fresh)) return foldEarly(next, next.current, action.now, action.foldMs);
    return next;
  }

  if (action.type !== "tick") return state;

  // A tick before the deadline changes no PHASE — but it must still change the
  // state, or the slab freezes for the rest of the broadcast.
  //
  // The hook arms one timer per state and re-arms only when the state changes
  // (`use-moment-queue.ts`). Returning `state` itself means `useReducer` bails
  // out, nothing re-renders, no timer is armed — and the timer that dispatched
  // this tick is already spent. `revision` is the fix R-2 introduced for the
  // EQUAL-deadline case; a tick that lands BELOW the deadline needs it too.
  //
  // Reachable when the wall clock steps backwards between arming and firing —
  // an NTP correction on a machine that has been running OBS for hours. The
  // re-arm cannot loop: the effect schedules `max(0, deadline - now)`, which is
  // positive exactly while this branch is taken.
  const current = state.current;
  if (current === null || state.deadline === null) return state;
  if (action.now < state.deadline) return { ...state, revision: state.revision + 1 };
  // G10 F1: a page whose timer fired this late was not running — it skips to the latest score slab (see `catchUp`), and it
  // remembers that for one more `OVERLAY_STALL_MS`: on a real wake the read lands right AFTER the late tick, not before it.
  if (stalled(state, action.now)) state = { ...state, queue: catchUp(state.queue), stallUntil: action.now + OVERLAY_STALL_MS };
  // EXACTLY ONE phase per tick, however late the tick is. A backgrounded OBS
  // source gets no timers at all; on return the clock has jumped minutes, and
  // collapsing three phases into one frame would flash the slab rather than
  // fold it.
  if (state.phase === "in") {
    // G10 F1: a score slab's hold halves for each score slab waiting behind it; every other item holds in full.
    const base = current.holdMs ?? action.holdMs;
    const holdMs = isScoreSlab(current) ? compressedHoldMs(base, eventsWaitingBehind(current, state.queue)) : base;
    return {
      ...state,
      phase: "hold",
      deadline: action.now + holdMs,
      revision: state.revision + 1,
    };
  }
  if (state.phase === "hold") {
    return {
      ...state,
      phase: "out",
      deadline: action.now + action.foldMs,
      revision: state.revision + 1,
    };
  }
  return promote(openSlot(state, state.current, action.now), action.now, action.foldMs);
}
