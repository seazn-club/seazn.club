// Per-sport overlay PR 2 (defect found on stg 2026-12-01): an on-air sponsor card was cut at 5.9 s of a 15 s hold when eight
// rallies were scored during it — its break had scrolled out of the 8-event `recent` window, and the page read the card's
// absence from the plan as an undo of its break.
//
// THE SEQUENCE, through the real producers and the real consumer — never a hand-built plan:
//   engine events → `replayDerived` (the sport's own natural breaks) → `recentWindow` (the window) → `planSponsors`
//   (assignments persisted between polls, as `loadSponsorPlan` persists them) → `stageIncoming` (the stage's own incoming
//   list: score moments, over card, sponsor card) → `sync` then `enqueue` on the real queue reducer (the hook's order).
//
// Where the expected values come from — never from the code under test:
//   - the break's size, from the sport's own declaration as the replay reports it; the hold it airs, `SPONSOR_HOLD_MS_BY_SIZE`;
//   - how many events push a break out of the window: `OVERLAY_RECENT_WINDOW`;
//   - the stale limit, `SPONSOR_STALE_MS`.
// Two sports, each with its own break and size (badminton game end, major; cricket over end, minor): a ledger needs a real
// event script per sport, and the planner-level registry sweep (`lib/__tests__/sponsor-plan-rolloff.test.ts`) covers every
// declared kind.
import { describe, expect, it } from "vitest";
import { foldMatch, type EventEnvelope } from "@seazn/engine/core";
import { builtinModules } from "@seazn/engine/sports";
import { defaultLineupPair, makeEnvelope, SIM_CONFIGS } from "@seazn/engine/testkit";
import { buildOverlayRecent, overlayCricketBundleIds, recentWindow, replayDerived } from "@/server/overlay/recent";
import { CLOSED_OVER_BASELINE_NONE } from "@/lib/overlay-end-of-over";
import { stageIncoming, stageRead } from "@/lib/overlay-incoming";
import { isSponsorMomentId } from "@/lib/overlay-moments";
import { OVERLAY_RECENT_WINDOW } from "@/lib/overlay-recent-types";
import {
  SPONSOR_HOLD_MS_BY_SIZE,
  SPONSOR_STALE_MS,
  planSponsors,
  sponsorMomentId,
  type BreakDecl,
  type SponsorAssignment,
  type SponsorCard,
} from "@/lib/sponsor-plan";
import { designFor } from "../designs";
import { OVERLAY_MOMENT_FOLD_MS, OVERLAY_MOMENT_HOLD_MS } from "../moment-timing";
import { INITIAL, momentIdOf } from "../moment-queue";
import { QueueDrive } from "./_queue-drive";
import { snapshot } from "./_reads";

const T0 = Date.parse("2026-12-01T10:00:00.000Z");
const F = OVERLAY_MOMENT_FOLD_MS;
const H = OVERLAY_MOMENT_HOLD_MS;
const msg = ((key: string, vars?: Record<string, string | number>) => `${key}${vars ? JSON.stringify(vars) : ""}`) as never;
const SIDES: [string, string] = ["HOM", "AWY"];
/** A page polls this long after the event that changed the fixture. */
const POLL_LAG_MS = 100;

const TITLE: SponsorCard = { id: "card-title", sponsorId: "sponsor-title", name: "Title sponsor", logoUrl: null, tier: "title", onStream: true };

interface Beat {
  type: string;
  payload: unknown;
  /** ms after T0 */
  at: number;
  /** The `seq` of the event this one voids. */
  voids?: number;
}

interface Script {
  sportKey: "badminton" | "cricket";
  cfg?: Record<string, unknown>;
  /** The beats that precede the break's event, ending WITH the event that opens it. */
  lead: Beat[];
  /** The kind of break the last lead event opens. */
  kind: string;
  /** A beat `n` events after the break (n ≥ 1) at `at` ms after the break. */
  after: (n: number, at: number) => Beat;
}

const BADMINTON: Script = {
  sportKey: "badminton",
  kind: "game_end",
  lead: [
    { type: "core.start", payload: {}, at: 0 },
    // 21 rallies: the game-winning one opens the major break `game_end`.
    ...Array.from({ length: 21 }, (_, i): Beat => ({ type: "badminton.rally", payload: { wonBy: "H" }, at: 1_000 + i * 20_000 })),
  ],
  // The next game's first rallies: none raises a moment.
  after: (_n, at) => ({ type: "badminton.rally", payload: { wonBy: "A" }, at }),
};

/** An over longer than the window (`ballsPerOver` is configurable: the Hundred plays 5-ball sets), so the window can move past
 *  the over's closing ball with no second over closing — a closing over would raise an over card, which legitimately cuts a card. */
const BALLS_PER_OVER = OVERLAY_RECENT_WINDOW * 2 + 2;
const ball = (over: number, ballInOver: number, striker: string, nonStriker: string, bowler: string, at: number): Beat => ({
  type: "cricket.ball",
  payload: { over, ballInOver, striker, nonStriker, bowler, runs: { bat: 0 } },
  at,
});
const CRICKET: Script = {
  sportKey: "cricket",
  kind: "over_end",
  cfg: { ballsPerOver: BALLS_PER_OVER, ballsPerInnings: BALLS_PER_OVER * 20 },
  lead: [
    { type: "cricket.toss", payload: { wonBy: "H", elected: "bat" }, at: 0 },
    { type: "core.start", payload: {}, at: 500 },
    ...Array.from({ length: BALLS_PER_OVER }, (_, i) => ball(0, i + 1, "H-p1", "H-p2", "A-p11", 1_000 + i * 20_000)),
  ],
  // The next over (the ends changed): dot balls.
  after: (n, at) => ball(1, n, "H-p2", "H-p1", "A-p10", at),
};

interface Run {
  drive: QueueDrive;
  sponsorId: string;
  size: BreakDecl["size"];
  breakSeq: number;
  /** The poll instants at which the break was out of the window, with the card on air. */
  rolledOffOnAir: number;
  polls: number;
  assignments: SponsorAssignment[];
  /** Every id the stage handed the queue that is not a sponsor card, with the poll it first arrived at. */
  scoreArrivals: { id: string; at: number }[];
}

/** One page's whole session over the script: polls at the given instants (ms after T0), the assignments persisted by EVERY
 *  poll (the fixture's other viewers, too) but handed to the page only by `pageSees` ones. */
function session(
  script: Script,
  o: {
    /** Events after the break, each at the offset given (ms after the break's event). A `voids` names a lead/after event by seq. */
    afterAt: readonly number[];
    /** A void beat of the BREAK's event, at this offset after the break. */
    voidAt?: number;
    /** Polls that the page does not see: the plan is still computed and its assignments persisted. */
    pagePolls?: (t: number) => boolean;
    /** Extra polls (ms after the break), beyond one per beat. */
    extraPollsAt?: readonly number[];
  },
): Run {
  const mod = builtinModules.find((x) => x.key === script.sportKey)!;
  const cfg = mod.configSchema.parse({ ...(SIM_CONFIGS[script.sportKey] ?? {}), ...(script.cfg ?? {}) });
  const lineups = defaultLineupPair(mod.positions);
  const breakAt = T0 + script.lead.at(-1)!.at;
  const beats: Beat[] = [...script.lead];
  const breakSeq = beats.length;
  o.afterAt.forEach((off, k) => beats.push(script.after(k + 1, breakAt - T0 + off)));
  if (o.voidAt !== undefined) beats.push({ type: "core.void", payload: {}, at: breakAt - T0 + o.voidAt, voids: breakSeq });
  const events: EventEnvelope[] = beats.map((b, i) => ({
    ...makeEnvelope(i + 1, { type: b.type, payload: b.payload } as never, b.voids === undefined ? undefined : `e-${b.voids}`),
    recordedAt: new Date(T0 + b.at).toISOString(),
  }));
  // Folding is the assertion that every payload is a shape the engine accepts.
  foldMatch(mod as never, cfg as never, lineups, events);

  const design = designFor(script.sportKey);
  const drive = new QueueDrive(INITIAL, T0);
  const assigned: SponsorAssignment[] = [];
  const scoreArrivals: Run["scoreArrivals"] = [];
  const seenScore = new Set<string>();
  let size: BreakDecl["size"] | null = null;
  let rolledOffOnAir = 0;
  let polls = 0;
  const pollTimes = [...new Set([...beats.map((b) => T0 + b.at + POLL_LAG_MS), ...(o.extraPollsAt ?? []).map((x) => breakAt + x)])].sort(
    (a, b) => a - b,
  );
  for (const t of pollTimes) {
    const active = events.filter((e) => Date.parse(e.recordedAt) <= t);
    const derived = replayDerived({ sportKey: script.sportKey, module: mod as never, cfg: cfg as never, lineups, active });
    const result = planSponsors({
      breaks: derived.breaks,
      windowSeqs: recentWindow(active).map((e) => e.seq),
      settings: { enabled: true, frequency: "busy" },
      cards: [TITLE],
      assignedCards: [],
      assigned,
      operatorLog: [],
      nextPosition: assigned.filter((a) => a.position !== null).length,
      titleCursor: assigned.filter((a) => a.source === "title").length,
      now: t,
      complete: derived.breaksComplete,
      breakKinds: (mod.naturalBreaks?.kinds ?? []).map((k) => ({ kind: k.kind, size: k.size })),
    });
    assigned.push(...result.newAssignments);
    size ??= derived.breaks.find((b) => b.seq === breakSeq && b.kind === script.kind)?.size ?? null;
    polls++;
    // The drive runs to this instant first: the queue's own timers fire between polls.
    drive.runUntil(t, F, H);
    if (o.pagePolls !== undefined && !o.pagePolls(t - breakAt)) continue;

    const recent = buildOverlayRecent({ active, sides: [lineups.home.entrantId, lineups.away.entrantId], personOf: () => undefined, derived: derived.bySeq });
    const lastClosedOver =
      script.sportKey === "cricket"
        ? overlayCricketBundleIds({ sportKey: "cricket", module: mod as never, cfg, lineups }, active).lastClosedOver
        : null;
    const snap = snapshot({ lastSeq: active.at(-1)?.seq ?? 0, recent, sponsorPlan: result.plan, lastClosedOver });
    const read = stageRead(snap, script.sportKey);
    const incoming = stageIncoming({
      sportKey: script.sportKey,
      recent,
      lastClosedOver,
      toss: null,
      scoringStarted: true,
      sponsorPlan: result.plan,
      momentBaseline: 0,
      sponsorsAtMount: new Set(),
      closedOverBaseline: script.sportKey === "cricket" ? CLOSED_OVER_BASELINE_NONE : null,
      cricketLive: null,
      cricketInningsBreak: null,
      inningsBreaksAtMount: new Set(),
      batterBaseline: null,
      overCard: design.overCard,
      draws: design.draws,
      read,
      msg,
      sideShorts: SIDES,
      sideNames: ["Home", "Away"] as never,
      showMatchCard: false,
      awaitingDelay: false,
      // Groups 1-2 (G3): a design with no break card and no outcome moment (the legacy bug, cricket), nothing decided.
      breakCards: [],
      outcomeMoments: [],
      decision: { outcome: null, decidedSeq: null, decidedType: null },
      departed: false,
    });
    for (const m of incoming) {
      const id = momentIdOf(m);
      if (!isSponsorMomentId(id) && !seenScore.has(id)) {
        seenScore.add(id);
        scoreArrivals.push({ id, at: t - T0 });
      }
    }
    const onAirBefore = drive.state.current !== null && isSponsorMomentId(momentIdOf(drive.state.current));
    // The hook's order: sync, then enqueue.
    drive.step({ type: "sync", live: incoming, read, now: t, foldMs: F, holdMs: H });
    drive.step({ type: "enqueue", moments: incoming, now: t, foldMs: F, holdMs: H, breakOrder: design.breakOrder });
    if (onAirBefore && !recentWindow(active).some((e) => e.seq === breakSeq) && !active.some((e) => e.voids === `e-${breakSeq}`)) rolledOffOnAir++;
  }
  drive.runUntil(Number.MAX_SAFE_INTEGER, F, H);
  if (size === null) throw new Error(`premise: the replay opened no ${script.kind} break at seq ${breakSeq}`);
  return { drive, sponsorId: sponsorMomentId(breakSeq, script.kind), size, breakSeq, rolledOffOnAir, polls, assignments: assigned, scoreArrivals };
}

/** `k` events after the break, evenly spaced inside the hold so every one lands while the card is on air or queued. */
const spread = (script: Script, k: number, size: BreakDecl["size"]): number[] => {
  const step = Math.floor(SPONSOR_HOLD_MS_BY_SIZE[size] / (OVERLAY_RECENT_WINDOW + 3));
  void script;
  return Array.from({ length: k }, (_, i) => (i + 1) * step);
};

const sizeOfKind = (script: Script): BreakDecl["size"] => {
  const mod = builtinModules.find((x) => x.key === script.sportKey)!;
  return mod.naturalBreaks!.kinds.find((k) => k.kind === script.kind)!.size;
};

describe.each([BADMINTON, CRICKET])("$sportKey $kind: the window rolls past the break during the card's hold", (script) => {
  const size = sizeOfKind(script);
  const hold = SPONSOR_HOLD_MS_BY_SIZE[size];

  it("every distance from no further event to two past the window: the card runs its FULL hold and is never in cutShort", () => {
    let checked = 0;
    let rolled = 0;
    let latestEnd = 0;
    for (let k = 0; k <= OVERLAY_RECENT_WINDOW + 2; k++) {
      const r = session(script, { afterAt: spread(script, k, size) });
      expect(r.size, "the replay's size is the declaration's").toBe(size);
      const aired = r.drive.airings.filter((a) => a.id === r.sponsorId);
      expect(aired, `k=${k}: the card aired once`).toHaveLength(1);
      const a = aired[0]!;
      expect(a.outAt! - a.holdAt!, `k=${k}: the hold it was sold`).toBe(hold);
      expect(r.drive.state.cutShort, `k=${k}`).not.toContain(r.sponsorId);
      // Premise: nothing but the card's own break items (the slabs and the over card ahead of it) ever came to the queue — so a
      // score moment's pre-empt is not what is being tested, and no later one hid a cut.
      for (const s of r.scoreArrivals) {
        expect(s.at, `k=${k}: ${s.id} arrived after the break was polled`).toBeLessThanOrEqual(script.lead.at(-1)!.at + POLL_LAG_MS);
      }
      // The card's inAt is inside the stale limit of its break (rule 3 stays what it was).
      expect(a.inAt - (T0 + script.lead.at(-1)!.at)).toBeLessThanOrEqual(SPONSOR_STALE_MS);
      rolled += r.rolledOffOnAir > 0 ? 1 : 0;
      latestEnd = Math.max(latestEnd, a.outAt! + F - (T0 + script.lead.at(-1)!.at));
      checked++;
    }
    console.log(
      `${script.sportKey}: ${checked} distances checked, ${rolled} with the break rolled off while the card was on air; the card's last frame is ${latestEnd} ms after its break (the plan carries a rolled-off card for ${SPONSOR_STALE_MS} ms)`,
    );
    expect(checked).toBe(OVERLAY_RECENT_WINDOW + 3);
    // Anti-vacuity: the rolled-off half of the sweep really had the card on air as the break left the window.
    expect(rolled, "the sweep must include polls with the break rolled off and the card on air").toBeGreaterThanOrEqual(3);
  });

  it("an UNDO of the card's break during the hold still folds it early and records it — in the window, and after it rolled off", () => {
    let checked = 0;
    for (const k of [1, OVERLAY_RECENT_WINDOW - 1, OVERLAY_RECENT_WINDOW + 1]) {
      // The void lands after the k-th event and one second into the card's showing (read off an undisturbed run of the same
      // ledger), so the card is ON AIR when its break is struck — queued behind the slabs it would only be dropped.
      const afterAt = spread(script, k, size);
      const undisturbed = session(script, { afterAt });
      const inAt = undisturbed.drive.airings.find((x) => x.id === undisturbed.sponsorId)!.inAt - (T0 + script.lead.at(-1)!.at);
      const voidAt = Math.max(afterAt.at(-1)! + 50, inAt + 1_000);
      expect(voidAt, `k=${k}: premise: the void lands inside the hold`).toBeLessThan(inAt + hold);
      const r = session(script, { afterAt, voidAt });
      expect(r.drive.state.cutShort, `k=${k}: undone`).toContain(r.sponsorId);
      const a = r.drive.airings.find((x) => x.id === r.sponsorId)!;
      expect(a.outAt! - a.holdAt!, `k=${k}: it ran short of its hold`).toBeLessThan(hold);
      if (k > OVERLAY_RECENT_WINDOW) expect(undisturbed.rolledOffOnAir, `k=${k}: premise: the break had rolled off first`).toBeGreaterThan(0);
      checked++;
    }
    expect(checked).toBe(3);
  });

  it("a card its page never saw (the page's polls were lost) is not aired once its break is older than SPONSOR_STALE_MS and out of the window", () => {
    let checked = 0;
    for (const lateBy of [SPONSOR_STALE_MS, SPONSOR_STALE_MS + 1_000]) {
      // Another viewer's poll assigned the card at the break; this page hears nothing until `lateBy` after it, by which time
      // 8+ events have moved the window past the break.
      const afterAt = Array.from({ length: OVERLAY_RECENT_WINDOW + 1 }, (_, i) => 500 + i * 100);
      const r = session(script, { afterAt, extraPollsAt: [lateBy], pagePolls: (off) => off >= lateBy });
      expect(r.assignments.map((x) => x.momentId), "premise: the break was assigned by a poll the page did not see").toContain(r.sponsorId);
      const aired = r.drive.airings.filter((a) => a.id === r.sponsorId);
      if (lateBy <= SPONSOR_STALE_MS) expect(aired, `late by ${lateBy}: exactly the limit still airs`).toHaveLength(1);
      else expect(aired, `late by ${lateBy}: too old`).toHaveLength(0);
      checked++;
    }
    expect(checked).toBe(2);
  });
});
