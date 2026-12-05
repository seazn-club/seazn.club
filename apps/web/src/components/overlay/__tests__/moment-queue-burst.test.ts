// G10 F1 (capture finding 1, owner 2026-12-03 "all 3 in this PR"): a burst of queued score moments is COMPRESSED, not replayed
// one full dwell at a time.
//
// The finding: taps less than 3 s apart played point by point — bursts landed a median +1.4 s late, up to +9.2 s, and after a
// phone's lock (page stalled ~15 s) the page took ~50 s to catch up. The owner's "never cut animation" (2026-11-28) stands, so
// the rule built (the controller's recommendation, taken in by "all 3 in this PR"; reviewed 2026-12-03) touches no fold and no
// slab's motion:
//   1. every score moment still airs on live play — NONE is dropped;
//   2. each one's HOLD halves for every score moment still waiting behind it, but never below a QUARTER of the full hold (the floor,
//      review owner call 2: n = 8 once held its first slab 15 ms). Above the floor the holds of every slab but the last sum to less
//      than one full hold (n <= 3); at it each further slab costs its two folds plus the floor, so n slabs drain in about
//      (n-1) x 2 folds + H/2 + (n-2) x H/4 before the last starts, and the last holds in full;
//   3. a page that STALLED (its timer fired more than `OVERLAY_STALL_MS` late) skips the intermediate score moments and airs only
//      the latest EVENT's, in full; the skipped ones stay seen, so nothing replays them. A real wake fires the late tick FIRST and
//      the read second, so the tick remembers the stall for one more `OVERLAY_STALL_MS` (or until the next enqueue that queues
//      anything) and the read jumps too (review I-3). A page IDLE at lock has no timer, so no evidence: it compresses, never skips;
//   4. MATCH WON, the toss and every break card are never compressed and never skipped (review owner call 3).
// Driven on the PURE reducer through `QueueDrive`'s fake clock (the hook around it is one `setTimeout`; the stage-level drive is
// `overlay-stage-burst.test.tsx`), with expected values typed from the rule's own arithmetic and the exported constants — never
// read back off the reducer.
import { describe, expect, it } from "vitest";
import { INITIAL, compressedHoldMs, momentIdOf, momentQueueReducer as reduce } from "../moment-queue";
import { matchWonMoment } from "@/lib/overlay-match-won";
import { matchDrawnMoment } from "@/lib/overlay-match-drawn";
import { OVERLAY_MOMENT_FOLD_MS, OVERLAY_MOMENT_HOLD_FLOOR_MS, OVERLAY_MOMENT_HOLD_MS, OVERLAY_STALL_MS } from "../moment-timing";
import type { OverlayMoment } from "@/lib/overlay-moments";
import { QueueDrive } from "./_queue-drive";
import { LEGACY_BREAK_ORDER, readOf } from "./_reads";

const F = OVERLAY_MOMENT_FOLD_MS;
const H = OVERLAY_MOMENT_HOLD_MS;
const T = { foldMs: F, holdMs: H };

const slab = (seq: number, kind = "goal"): OverlayMoment => ({ seq, kind, headline: kind.toUpperCase(), tone: "led" });
/** The toss: rank 0 like a score slab, but not one (it carries its own dwell, `holdMs`). */
const toss = (seq: number): OverlayMoment => ({ ...slab(seq, "toss"), graphic: "toss", holdMs: 8_000 });
const enqueueAt = (d: QueueDrive, moments: OverlayMoment[], now: number) =>
  d.step({ type: "enqueue", moments, now, ...T, breakOrder: LEGACY_BREAK_ORDER });

/** A quarter of the full hold, typed from the rule (the floor, review owner call 2). */
const FLOOR = H / 4;
/** The expected hold of the i-th (0-based) of n queued score slabs, from the rule: halved once for each one behind it, never below the floor. */
const wantHold = (i: number, n: number): number => Math.max(FLOOR, Math.floor(H / 2 ** (n - 1 - i)));
/** What the n-1 slabs ahead of the last cost before it starts: each one's two folds and its hold, from the rule's arithmetic. */
const timeToLast = (n: number): number => (n < 2 ? 0 : (n - 1) * 2 * F + H / 2 + (n - 2) * FLOOR);

describe("compressedHoldMs — the rule's arithmetic", () => {
  it("halves per slab waiting behind down to the floor, and 0 waiting is exactly the full hold", () => {
    const table = [2000, 1000, 500, 500, 500, 500, 500, 500, 500];
    expect(table[0], "premise: the table starts at the hold constant").toBe(H);
    expect(OVERLAY_MOMENT_HOLD_FLOOR_MS, "the exported floor is a quarter of the hold").toBe(500);
    table.forEach((want, waiting) => expect(compressedHoldMs(H, waiting), `waiting ${waiting}`).toBe(want));
    expect(table.length).toBe(9);
    // A different base scales the same way (a per-moment override is compressed from ITS hold, and floored at a quarter of ITS hold).
    expect(compressedHoldMs(8_000, 2)).toBe(2_000);
    expect(compressedHoldMs(8_000, 9), "the floor follows the slab's own hold").toBe(2_000);
  });

  it("no slab flashes: not at n = 8 (it was 15 ms), not at n = 40 — every hold is at least the floor, only the last is the full hold", () => {
    let checked = 0;
    for (let waiting = 0; waiting <= 40; waiting++) {
      expect(compressedHoldMs(H, waiting), `waiting ${waiting}`).toBeGreaterThanOrEqual(OVERLAY_MOMENT_HOLD_FLOOR_MS);
      if (waiting >= 1) expect(compressedHoldMs(H, waiting), `waiting ${waiting}`).toBeLessThan(H);
      checked++;
    }
    expect(checked).toBe(41);
    expect(compressedHoldMs(H, 7), "n = 8: the first slab's hold").toBe(500);
  });

  it("the holds of every slab but the last sum to less than one hold for n <= 3, and to H/2 + (n-2) x floor beyond it", () => {
    let checked = 0;
    for (let n = 2; n <= 40; n++) {
      let sum = 0;
      for (let waiting = n - 1; waiting >= 1; waiting--) sum += compressedHoldMs(H, waiting);
      expect(sum, `${n} slabs: every hold but the last`).toBe(H / 2 + (n - 2) * FLOOR);
      if (n <= 3) expect(sum, `${n} slabs`).toBeLessThan(H);
      else expect(sum, `${n} slabs: past the floor the backlog costs its floors`).toBeGreaterThanOrEqual(H);
      checked++;
    }
    expect(checked).toBe(39);
  });
});

describe("a burst of score moments, driven through the reducer on a fake clock", () => {
  it("n = 1..8 queued at once: all n air, each fold is the full fold, each hold is the rule's (floored), the last is in full", () => {
    let checked = 0;
    for (let n = 1; n <= 8; n++) {
      const d = new QueueDrive(INITIAL, 0);
      const moments = Array.from({ length: n }, (_, i) => slab(i + 1));
      enqueueAt(d, moments, 0);
      d.runOut(F, H);
      expect(d.airings.map((a) => a.id), `n=${n}: every moment airs, in order — none dropped`).toEqual(moments.map(momentIdOf));
      d.airings.forEach((a, i) => {
        expect(a.holdAt! - a.inAt, `n=${n} #${i}: the fold in is never shortened`).toBe(F);
        expect(a.outAt! - a.holdAt!, `n=${n} #${i}: the hold, halved once per slab behind`).toBe(wantHold(i, n));
        expect(a.endAt! - a.outAt!, `n=${n} #${i}: the fold out is never shortened`).toBe(F);
        checked++;
      });
      expect(d.airings.at(-1)!.outAt! - d.airings.at(-1)!.holdAt!, `n=${n}: the last holds in full`).toBe(H);
      // The slabs ahead of the last cost their folds and their compressed holds, exactly.
      const lastIn = d.airings.at(-1)!.inAt;
      expect(lastIn, `n=${n}: the last slab starts after (n-1) fold pairs and the compressed holds`).toBe(timeToLast(n));
    }
    expect(checked, "1+2+…+8 airings").toBe(36);
  });

  it("an uncompressed burst would have taken far longer: 5 slabs land well inside what 5 full dwells cost", () => {
    const d = new QueueDrive(INITIAL, 0);
    enqueueAt(d, Array.from({ length: 5 }, (_, i) => slab(i + 1)), 0);
    d.runOut(F, H);
    const fifthInAt = d.airings[4]!.inAt;
    expect(fifthInAt, "the 5th starts at (4 fold pairs + the four compressed holds: three at the floor, one at half)").toBe(4 * 2 * F + (FLOOR + FLOOR + FLOOR + H / 2));
    expect(fifthInAt, "pinned: 4500 ms").toBe(4_500);
    expect(fifthInAt, "against 4 full dwells before it, each (2 folds + a full hold)").toBeLessThan(4 * (2 * F + H));
  });

  it("burst, then single: after the backlog drains the next lone moment holds in full — no residual compression", () => {
    const d = new QueueDrive(INITIAL, 0);
    enqueueAt(d, [slab(1), slab(2), slab(3)], 0);
    d.runOut(F, H);
    const after = d.now + 5_000;
    enqueueAt(d, [slab(4)], after);
    d.runOut(F, H);
    const lone = d.airings.at(-1)!;
    expect(lone.id).toBe("4:goal");
    expect(lone.outAt! - lone.holdAt!, "the single moment holds the full constant").toBe(H);
    expect(d.airings.length).toBe(4);
  });

  it("a second burst arriving while the first drains: everything still airs, and the holds follow the CURRENT queue", () => {
    const d = new QueueDrive(INITIAL, 0);
    enqueueAt(d, [slab(1), slab(2)], 0);
    // #1 is folding in; two more arrive before it holds.
    enqueueAt(d, [slab(3), slab(4)], F / 2);
    d.runOut(F, H);
    expect(d.airings.map((a) => a.id)).toEqual(["1:goal", "2:goal", "3:goal", "4:goal"]);
    d.airings.forEach((a, i) => expect(a.outAt! - a.holdAt!, `#${i}`).toBe(wantHold(i, 4)));
  });

  it("one event's own beats are not a backlog: a two-beat FOUR holds each beat in full, and a burst of two such events halves only the first event's beats", () => {
    // `.bis` is the second beat of ONE event (same seq): one tap, never a queue of points (and a set-winning point's SET WON and the
    // match point it opens share a seq the same way).
    const beats = (seq: number): OverlayMoment[] => [slab(seq, "four"), slab(seq, "four.bis")];
    const one = new QueueDrive(INITIAL, 0);
    enqueueAt(one, beats(1), 0);
    one.runOut(F, H);
    expect(one.airings.length, "both beats air").toBe(2);
    one.airings.forEach((a, i) => expect(a.outAt! - a.holdAt!, `lone event, beat ${i}`).toBe(H));
    const two = new QueueDrive(INITIAL, 0);
    enqueueAt(two, [...beats(1), ...beats(2)], 0);
    two.runOut(F, H);
    expect(two.airings.length, "four beats air — none dropped").toBe(4);
    const holds = two.airings.map((a) => a.outAt! - a.holdAt!);
    expect(holds, "event 1 has event 2 behind it (halved, both beats); event 2 is the last (full, both beats)").toEqual([H / 2, H / 2, H, H]);
  });

  it("the empty queue, and a repeat: re-sending the same window queues nothing and compresses nothing", () => {
    const d = new QueueDrive(INITIAL, 0);
    enqueueAt(d, [], 0);
    expect(d.airings.length, "an empty batch airs nothing").toBe(0);
    enqueueAt(d, [slab(1), slab(2)], 0);
    d.runOut(F, H);
    const before = d.airings.length;
    enqueueAt(d, [slab(1), slab(2)], d.now + 1);
    d.runOut(F, H);
    expect(d.airings.length, "the same window again: nothing new").toBe(before);
  });

  it("only SCORE slabs compress: a toss on air holds its own dwell with slabs behind it, and a slab does not count the toss", () => {
    const d = new QueueDrive(INITIAL, 0);
    enqueueAt(d, [toss(1), slab(2), slab(3)], 0);
    d.runOut(F, H);
    const [t, s2, s3] = d.airings;
    expect(t!.outAt! - t!.holdAt!, "the toss is never compressed").toBe(8_000);
    expect(s2!.outAt! - s2!.holdAt!, "a slab counts only the score slab behind it").toBe(H / 2);
    expect(s3!.outAt! - s3!.holdAt!).toBe(H);
    // And a slab with only a toss behind it holds in full: the toss is no backlog of score moments.
    const e = new QueueDrive(INITIAL, 0);
    enqueueAt(e, [slab(1), toss(2)], 0);
    e.runOut(F, H);
    expect(e.airings[0]!.outAt! - e.airings[0]!.holdAt!).toBe(H);
  });
});

describe("a stalled page (a locked phone) jumps to the latest score moment", () => {
  /** A page on air with `n` score slabs queued behind the first, whose timer then fires `lateBy` ms after its deadline. */
  function stalledDrive(n: number, lateBy: number): QueueDrive {
    const d = new QueueDrive(INITIAL, 0);
    enqueueAt(d, Array.from({ length: n }, (_, i) => slab(i + 1)), 0);
    const deadline = d.state.deadline!;
    d.step({ type: "tick", now: deadline + lateBy, ...T });
    return d;
  }

  it("a tick later than OVERLAY_STALL_MS keeps only the latest queued score slab; the one on air finishes, then the latest airs in full", () => {
    const d = stalledDrive(6, OVERLAY_STALL_MS + 1);
    expect(d.state.queue.map(momentIdOf), "5 were queued behind the first: only the latest is left").toEqual(["6:goal"]);
    d.runOut(F, H);
    expect(d.airings.map((a) => a.id), "the first (on air) and the latest").toEqual(["1:goal", "6:goal"]);
    const last = d.airings.at(-1)!;
    expect(last.outAt! - last.holdAt!, "the latest animates in full").toBe(H);
    // The skipped moments are SEEN: a re-sent window cannot bring them back.
    enqueueAt(d, [slab(2), slab(3), slab(4), slab(5)], d.now + 1);
    d.runOut(F, H);
    expect(d.airings.length, "nothing replays").toBe(2);
  });

  it("exactly OVERLAY_STALL_MS late is a slow page, not a stalled one: nothing is skipped (the boundary, both sides)", () => {
    const at = stalledDrive(6, OVERLAY_STALL_MS);
    expect(at.state.queue.length, "5 queued behind, all kept").toBe(5);
    expect(at.state.stallUntil, "and no stall is remembered").toBeNull();
    const over = stalledDrive(6, OVERLAY_STALL_MS + 1);
    expect(over.state.queue.length, "one ms more and only the latest stays").toBe(1);
  });

  it("a stalled page keeps ALL the beats of the latest event, and only that event's", () => {
    const d = new QueueDrive(INITIAL, 0);
    const beats = (seq: number): OverlayMoment[] => [slab(seq, "four"), slab(seq, "four.bis")];
    enqueueAt(d, [slab(1), ...beats(2), ...beats(3)], 0);
    d.step({ type: "tick", now: d.state.deadline! + OVERLAY_STALL_MS + 1, ...T });
    expect(d.state.queue.map((m) => m.seq), "event 2 skipped; event 3's two beats stay").toEqual([3, 3]);
  });

  it("a stalled page keeps the toss and every non-score item in its place; only score slabs collapse", () => {
    const d = new QueueDrive(INITIAL, 0);
    enqueueAt(d, [slab(1), slab(2), toss(3), slab(4)], 0);
    d.step({ type: "tick", now: d.state.deadline! + OVERLAY_STALL_MS + 1, ...T });
    expect(d.state.queue.map(momentIdOf), "slab 2 skipped; the toss and the latest slab stay, in order").toEqual(["3:toss", "4:goal"]);
  });

  it("MATCH WON and a break card are never skipped (the decisive card is drawn), and only the score slabs around them collapse", () => {
    const matchWon = (seq: number): OverlayMoment => ({ ...slab(seq, "matchWon"), graphic: "matchWon" });
    const breakCard = (seq: number): OverlayMoment => ({ ...slab(seq, "halfTime"), graphic: "breakCard", breakCard: { kind: "half_time", size: "major" } });
    const d = new QueueDrive(INITIAL, 0);
    enqueueAt(d, [slab(1), slab(2), matchWon(3), breakCard(4), slab(5)], 0);
    d.step({ type: "tick", now: d.state.deadline! + OVERLAY_STALL_MS + 1, ...T });
    expect(d.state.queue.map(momentIdOf), "goals 2 skipped; MATCH WON, the latest goal and the break card (ranked behind the score moments) stay").toEqual(["3:matchWon", "5:goal", "4:halfTime"]);
    d.runOut(F, H);
    expect(d.airings.map((a) => a.id), "everything that stayed airs, in rank order").toEqual(["1:goal", "3:matchWon", "5:goal", "4:halfTime"]);
    // MATCH WON is no backlog: a goal with only MATCH WON behind it holds in full, and MATCH WON itself holds in full with a goal behind it.
    const e = new QueueDrive(INITIAL, 0);
    enqueueAt(e, [slab(1), matchWon(2), slab(3)], 0);
    e.runOut(F, H);
    expect(e.airings.map((a) => a.id)).toEqual(["1:goal", "2:matchWon", "3:goal"]);
    expect(e.airings.map((a) => a.outAt! - a.holdAt!), "goal 1 counts only goal 3 behind it (halved); MATCH WON holds in full").toEqual([H / 2, H, H]);
  });

  it("the catch-up also fires when the backlog ARRIVES after the stall with the slab on air overdue (read BEFORE the late tick)", () => {
    const d = new QueueDrive(INITIAL, 0);
    enqueueAt(d, [slab(1)], 0);
    const lateNow = d.state.deadline! + OVERLAY_STALL_MS + 1;
    enqueueAt(d, [slab(2), slab(3), slab(4)], lateNow);
    expect(d.state.queue.map(momentIdOf), "three arrived at once on a stalled page: only the latest queues").toEqual(["4:goal"]);
    d.runOut(F, H);
    expect(d.airings.map((a) => a.id)).toEqual(["1:goal", "4:goal"]);
  });

  it("the enqueue-path catch-up also leaves the skipped moments SEEN: re-sending the window afterwards queues none of them (review M1)", () => {
    const d = new QueueDrive(INITIAL, 0);
    enqueueAt(d, [slab(1)], 0);
    const lateNow = d.state.deadline! + OVERLAY_STALL_MS + 1;
    enqueueAt(d, [slab(2), slab(3), slab(4)], lateNow);
    expect(d.state.seen, "all four are seen though only 1 and 4 can air").toEqual(["1:goal", "2:goal", "3:goal", "4:goal"]);
    enqueueAt(d, [slab(1), slab(2), slab(3), slab(4)], lateNow + 1);
    expect(d.state.queue.map(momentIdOf), "the re-sent window queues nothing new").toEqual(["4:goal"]);
    d.runOut(F, H);
    expect(d.airings.map((a) => a.id), "and nothing replays").toEqual(["1:goal", "4:goal"]);
  });

  it("an idle queue has no stall to detect: a burst on an idle page compresses but drops nothing", () => {
    const d = new QueueDrive(INITIAL, 0);
    enqueueAt(d, [slab(1), slab(2), slab(3)], 1_000_000);
    d.runOut(F, H);
    expect(d.airings.length).toBe(3);
  });

  it("a prompt timer never skips: the same burst on a page ticking on time airs every moment", () => {
    const d = new QueueDrive(INITIAL, 0);
    enqueueAt(d, Array.from({ length: 6 }, (_, i) => slab(i + 1)), 0);
    d.runOut(F, H);
    expect(d.airings.length).toBe(6);
  });

  it("the reducer's own state is untouched by a catch-up it does not need (reference equality on a late-but-not-stalled idle tick)", () => {
    const next = reduce(INITIAL, { type: "tick", now: 5, ...T });
    expect(next, "no current: the same state").toBe(INITIAL);
  });
});

// Review I-3: the real wake order. A locked phone's overdue timer fires FIRST and the read that brings the backlog lands second, so
// the read finds a fresh slab on air and no overdue deadline: the first build's jump never fired there and a 20-event backlog replayed
// in full (compression alone). Three orders, one scene: slab 1 holds when the phone locks, 20 more events happen while it sleeps (seq 2..21),
// and the page wakes 50 s after slab 1's hold deadline. `timeToLatest` is measured from the WAKE (the first thing the page does).
describe("the real wake orders (a locked phone with 20 events behind it) — time to the latest score moment", () => {
  const LOCK_OVERDUE = 50_000;
  const backlog = Array.from({ length: 20 }, (_, i) => slab(i + 2));
  const latest = "21:goal";

  /** Slab 1 on air and holding when the phone locks; the clock and the overdue deadline it wakes to. */
  function lockedMidHold(): { d: QueueDrive; wake: number } {
    const d = new QueueDrive(INITIAL, 0);
    enqueueAt(d, [slab(1)], 0);
    d.fire(F, H); // in -> hold at 250: the hold's deadline is 2250
    expect(d.state.phase, "premise: slab 1 is holding when the phone locks").toBe("hold");
    return { d, wake: d.state.deadline! + LOCK_OVERDUE };
  }

  it("(b) the late tick THEN the read (the real wake): the read jumps — the latest airs one fold after the tick; nothing replays", () => {
    const { d, wake } = lockedMidHold();
    d.step({ type: "tick", now: wake, ...T });
    expect(d.state.stallUntil, "the tick remembers the stall for one OVERLAY_STALL_MS").toBe(wake + OVERLAY_STALL_MS);
    enqueueAt(d, backlog, wake + 40);
    expect(d.state.queue.map(momentIdOf), "20 events arrived behind the tick: only the latest queues").toEqual([latest]);
    expect(d.state.stallUntil, "the read spent the remembered stall").toBeNull();
    d.runOut(F, H);
    expect(d.airings.map((a) => a.id), "slab 1 finishes its fold out, then the latest").toEqual(["1:goal", latest]);
    expect(d.airings[1]!.inAt - wake, "time to latest from the wake: one fold").toBe(F);
    expect(d.airings[1]!.outAt! - d.airings[1]!.holdAt!, "the latest holds in full").toBe(H);
    expect(d.state.seen.length, "the 19 skipped stay seen: 21 ids").toBe(21);
    enqueueAt(d, [slab(1), ...backlog], d.now + 1);
    d.runOut(F, H);
    expect(d.airings.length, "the window re-sent: nothing replays").toBe(2);
  });

  it("(c) the read THEN the late tick: the overdue slab on air makes the read jump — the latest airs 40 ms + one fold after the wake", () => {
    const { d, wake } = lockedMidHold();
    enqueueAt(d, backlog, wake);
    expect(d.state.queue.map(momentIdOf), "the slab on air is 50 s overdue: the read jumps").toEqual([latest]);
    d.step({ type: "tick", now: wake + 40, ...T });
    d.runOut(F, H);
    expect(d.airings.map((a) => a.id)).toEqual(["1:goal", latest]);
    expect(d.airings[1]!.inAt - wake, "time to latest from the wake: the 40 ms before the tick, plus one fold").toBe(40 + F);
    expect(d.state.seen.length).toBe(21);
  });

  it("(a) IDLE at the lock (nothing on air, no timer): there is no stall to see, so 20 events compress and all 20 air — no skipping", () => {
    const d = new QueueDrive(INITIAL, 0);
    const wake = 100_000;
    enqueueAt(d, [slab(1), ...backlog], wake);
    d.runOut(F, H);
    expect(d.airings.length, "all 21 air: an idle page has no evidence of a stall").toBe(21);
    const n = 21;
    expect(d.airings.at(-1)!.inAt - wake, "time to latest: 20 fold pairs + H/2 + 19 floors").toBe(timeToLast(n));
    expect(timeToLast(n), "pinned: 20 x 500 + 1000 + 19 x 500 = 20.5 s (uncompressed it would be 20 x 2500 = 50 s)").toBe(20_500);
    expect(timeToLast(n), "against the uncompressed replay of the same backlog").toBeLessThan((n - 1) * (2 * F + H) / 2);
  });

  it("a stall expires: a late tick whose read never comes cannot make a LATER, ordinary burst skip (both sides of OVERLAY_STALL_MS)", () => {
    for (const [after, skips] of [[OVERLAY_STALL_MS, true], [OVERLAY_STALL_MS + 1, false]] as const) {
      const { d, wake } = lockedMidHold();
      d.step({ type: "tick", now: wake, ...T });
      enqueueAt(d, [slab(2), slab(3), slab(4)], wake + after);
      expect(d.state.queue.length, `a read ${after} ms after the late tick`).toBe(skips ? 1 : 3);
    }
  });

  it("the remembered stall is spent by the FIRST enqueue that queues anything: the next read is an ordinary burst (compressed, none skipped)", () => {
    const { d, wake } = lockedMidHold();
    d.step({ type: "tick", now: wake, ...T });
    enqueueAt(d, backlog, wake + 40);
    expect(d.state.queue.length, "the first read jumped").toBe(1);
    enqueueAt(d, [slab(30), slab(31), slab(32)], wake + 80);
    expect(d.state.queue.map(momentIdOf), "the second read: all three queue behind the latest").toEqual([latest, "30:goal", "31:goal", "32:goal"]);
  });

  it("an enqueue that queues NOTHING (the same window re-sent) does not spend it: the read behind it still jumps", () => {
    const { d, wake } = lockedMidHold();
    d.step({ type: "tick", now: wake, ...T });
    enqueueAt(d, [slab(1)], wake + 10);
    expect(d.state.stallUntil, "a window of already-seen ids changes nothing").toBe(wake + OVERLAY_STALL_MS);
    enqueueAt(d, backlog, wake + 40);
    expect(d.state.queue.map(momentIdOf)).toEqual([latest]);
  });

  it("an on-time tick remembers nothing (no stall, no state change beyond the phase)", () => {
    const d = new QueueDrive(INITIAL, 0);
    enqueueAt(d, [slab(1)], 0);
    d.step({ type: "tick", now: d.state.deadline!, ...T });
    expect(d.state.stallUntil).toBeNull();
  });
});

// G10 x G5c review I-4: a Correct that flips the winner (H -> A -> H) on a page that was ASLEEP. The queue forgets the older winners' ids of
// the decision when a different winner's card is accepted (`withoutSupersededWinners`), so the flip back is a fresh id; the stalled-page
// catch-up skips score slabs only, never MATCH WON (review owner call 3). Both must hold at once: the decisive card for the CURRENT winner
// airs, in full, and only the older score slabs collapse. The cards come from the real producer (`matchWonMoment`), never a typed shape.
describe("a flip-back (H -> A -> H) on a stalled page airs the current winner's MATCH WON", () => {
  const DECISION = 40;
  const ONE_SIDE = "H";
  const OTHER = "A";
  const cardFor = (winner: string): OverlayMoment =>
    matchWonMoment({ live: { outcome: { kind: "win", winner }, decidedSeq: DECISION, decidedType: "core.test" }, baselineSeq: 0, departed: false, msg: (k) => k })!;
  const backlog = [slab(31), slab(32), slab(33), slab(34), slab(35)];
  const KNOWN = readOf();
  const wonId = (w: string) => `${DECISION}:matchWon:${w}`;
  /** The scorer's Correct as one read: the live window now lists only `winner`'s card (the sync drops a queued card the read no longer lists),
   *  then the enqueue of what is new. */
  function read(d: QueueDrive, winner: string, now: number, extra: OverlayMoment[] = []): void {
    d.step({ type: "sync", live: [slab(30), ...backlog, cardFor(winner)], read: KNOWN, now, ...T }); // the window still lists slab 30, on air
    enqueueAt(d, [...extra, cardFor(winner)], now);
  }

  it.each([
    ["the reads land BEFORE the late tick (the slab on air is overdue, every enqueue jumps)", "read-first"],
    ["the late tick lands FIRST and remembers the stall (only the first read jumps)", "tick-first"],
  ] as const)("%s", (_why, order) => {
    const d = new QueueDrive(INITIAL, 0);
    enqueueAt(d, [slab(30)], 0);
    d.fire(F, H); // slab 30 holds when the phone locks
    const wake = d.state.deadline! + 50_000; // its timer never fired: 50 s overdue
    if (order === "tick-first") d.step({ type: "tick", now: wake, ...T });
    // The first read after the wake: the backlog and H's MATCH WON (the decision), all at once.
    read(d, ONE_SIDE, wake + 10, backlog);
    expect(d.state.queue.map(momentIdOf), "the backlog collapsed to its latest event; the decisive card stayed").toEqual(["35:goal", wonId(ONE_SIDE)]);
    // The Correct flips the winner, then flips it BACK, each one a read on the same stalled page.
    read(d, OTHER, wake + 20);
    expect(d.state.queue.map(momentIdOf), "the flip: H's queued card is replaced by A's").toEqual(["35:goal", wonId(OTHER)]);
    read(d, ONE_SIDE, wake + 30);
    expect(d.state.queue.map(momentIdOf), "the flip BACK: A's card is dropped and H's is queued again, not eaten by `seen`").toEqual(["35:goal", wonId(ONE_SIDE)]);
    expect(d.state.seen.filter((id) => id.startsWith(`${DECISION}:matchWon`)), "one id of the decision stays seen: the winner now standing").toEqual([wonId(ONE_SIDE)]);
    if (order === "read-first") d.step({ type: "tick", now: wake + 40, ...T });
    d.runOut(F, H);
    expect(d.airings.map((a) => a.id), "slab 30 finishes, the latest event airs, then the CURRENT winner's card — the flip's A card never reached the air").toEqual([
      "30:goal",
      "35:goal",
      wonId(ONE_SIDE),
    ]);
    const card = d.airings.at(-1)!;
    expect(card.outAt! - card.holdAt!, "MATCH WON holds in full, uncompressed").toBe(card.face.holdMs);
    // A re-sent window (the poll) changes nothing: nothing replays, and H's card is the id the queue now holds.
    read(d, ONE_SIDE, d.now + 1, backlog);
    d.runOut(F, H);
    expect(d.airings.length, "nothing replays").toBe(3);
  });
});

// Group 3, H1: DRAW is the decisive card of a level result, drawn exactly as MATCH WON is: never compressed, never skipped (review owner
// call 3 stands for it). The card is the REAL producer's (`matchDrawnMoment`), so the queue's rule is read off the moment's own graphic.
describe("DRAW is a decisive card: never compressed and never skipped (H1)", () => {
  const drawCard = (seq: number): OverlayMoment =>
    matchDrawnMoment({ live: { outcome: { kind: "draw" }, decidedSeq: seq, decidedType: "football.period" }, baselineSeq: 0, departed: false, msg: (k) => k })!;

  it("DRAW is no score slab: a backlog around it collapses on a stalled page, the card and the latest goal stay, and every kept item airs", () => {
    const d = new QueueDrive(INITIAL, 0);
    enqueueAt(d, [slab(1), slab(2), drawCard(3), slab(5)], 0);
    expect(d.state.queue.map(momentIdOf), "premise: the real producer's id").toContain("3:matchDrawn");
    d.fire(F, H); // goal 1 holds
    d.step({ type: "tick", now: d.state.deadline! + OVERLAY_STALL_MS + 1, ...T }); // the page was asleep
    enqueueAt(d, [slab(6)], d.now + 1);
    expect(d.state.queue.map(momentIdOf), "the intermediate goals were skipped; DRAW and the latest goal stay").toEqual(["3:matchDrawn", "6:goal"]);
    d.runOut(F, H);
    const card = d.airings.find((a) => a.id === "3:matchDrawn")!;
    expect(card, "DRAW aired").toBeDefined();
    expect(card.outAt! - card.holdAt!, "in full: its own dwell, uncompressed").toBe(card.face.holdMs);
  });

  it("DRAW holds in full with goals waiting behind it, and a goal ahead of it counts only goals behind IT (DRAW is no backlog)", () => {
    const d = new QueueDrive(INITIAL, 0);
    enqueueAt(d, [slab(1), drawCard(2), slab(3)], 0);
    d.runOut(F, H);
    expect(d.airings.map((a) => a.id)).toEqual(["1:goal", "2:matchDrawn", "3:goal"]);
    expect(d.airings.map((a) => a.outAt! - a.holdAt!), "goal 1 counts only goal 3 behind it (halved); DRAW holds in full").toEqual([H / 2, d.airings[1]!.face.holdMs, H]);
    expect(d.airings[1]!.face.holdMs).toBe(8_000);
  });
});
