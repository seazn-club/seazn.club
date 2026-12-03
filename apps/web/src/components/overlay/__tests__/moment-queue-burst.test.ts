// G10 F1 (capture finding 1, owner 2026-12-03 "all 3 in this PR"): a burst of queued score moments is COMPRESSED, not replayed
// one full dwell at a time.
//
// The finding: taps less than 3 s apart played point by point — bursts landed a median +1.4 s late, up to +9.2 s, and after a
// phone's lock (page stalled ~15 s) the page took ~50 s to catch up. The owner's "never cut animation" (2026-11-28) stands, so
// the rule built (the controller's recommendation, taken in by "all 3 in this PR") touches no fold and no slab's motion:
//   1. every score moment still airs on live play — NONE is dropped;
//   2. each one's HOLD halves for every score moment still waiting behind it, so the holds of a whole backlog sum to less than
//      ONE full hold, however long the backlog; the last one, with nothing behind it, holds in full;
//   3. a page that STALLED (its timer fired more than `OVERLAY_STALL_MS` late) skips the intermediate score moments and airs only
//      the latest, in full; the skipped ones stay seen, so nothing replays them.
// Driven on the PURE reducer through `QueueDrive`'s fake clock (the hook around it is one `setTimeout`; its e2e is owed), with
// expected values typed from the rule's own arithmetic and the exported constants — never read back off the reducer.
import { describe, expect, it } from "vitest";
import { INITIAL, compressedHoldMs, momentIdOf, momentQueueReducer as reduce } from "../moment-queue";
import { OVERLAY_MOMENT_FOLD_MS, OVERLAY_MOMENT_HOLD_MS, OVERLAY_STALL_MS } from "../moment-timing";
import type { OverlayMoment } from "@/lib/overlay-moments";
import { QueueDrive } from "./_queue-drive";
import { LEGACY_BREAK_ORDER } from "./_reads";

const F = OVERLAY_MOMENT_FOLD_MS;
const H = OVERLAY_MOMENT_HOLD_MS;
const T = { foldMs: F, holdMs: H };

const slab = (seq: number, kind = "goal"): OverlayMoment => ({ seq, kind, headline: kind.toUpperCase(), tone: "led" });
/** The toss: rank 0 like a score slab, but not one (it carries its own dwell, `holdMs`). */
const toss = (seq: number): OverlayMoment => ({ ...slab(seq, "toss"), graphic: "toss", holdMs: 8_000 });
const enqueueAt = (d: QueueDrive, moments: OverlayMoment[], now: number) =>
  d.step({ type: "enqueue", moments, now, ...T, breakOrder: LEGACY_BREAK_ORDER });

/** The expected hold of the i-th (0-based) of n queued score slabs, from the rule: halved once for each one behind it. */
const wantHold = (i: number, n: number): number => Math.floor(H / 2 ** (n - 1 - i));

describe("compressedHoldMs — the rule's arithmetic", () => {
  it("halves per slab waiting behind, and 0 waiting is exactly the full hold", () => {
    const table = [2000, 1000, 500, 250, 125, 62, 31, 15, 7];
    expect(table[0], "premise: the table starts at the hold constant").toBe(H);
    table.forEach((want, waiting) => expect(compressedHoldMs(H, waiting), `waiting ${waiting}`).toBe(want));
    expect(table.length).toBe(9);
    // A different base scales the same way (a per-moment override is compressed from ITS hold).
    expect(compressedHoldMs(8_000, 2)).toBe(2_000);
  });

  it("a whole backlog's holds sum to less than one full hold, however long it is", () => {
    let checked = 0;
    for (let n = 2; n <= 40; n++) {
      let sum = 0;
      for (let waiting = n - 1; waiting >= 1; waiting--) sum += compressedHoldMs(H, waiting);
      expect(sum, `${n} slabs: every hold but the last`).toBeLessThan(H);
      checked++;
    }
    expect(checked).toBe(39);
  });
});

describe("a burst of score moments, driven through the reducer on a fake clock", () => {
  it("n = 1..8 queued at once: all n air, each fold is the full fold, each hold is the rule's, the last is in full", () => {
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
      // The whole backlog, but the last slab, drains in its folds plus less than one full hold.
      const lastIn = d.airings.at(-1)!.inAt;
      expect(lastIn, `n=${n}: the last slab starts within (n-1) fold pairs and one hold`).toBeLessThan((n - 1) * 2 * F + H);
    }
    expect(checked, "1+2+…+8 airings").toBe(36);
  });

  it("an uncompressed burst would have taken far longer: 5 slabs land well inside what 5 full dwells cost", () => {
    const d = new QueueDrive(INITIAL, 0);
    enqueueAt(d, Array.from({ length: 5 }, (_, i) => slab(i + 1)), 0);
    d.runOut(F, H);
    const fifthInAt = d.airings[4]!.inAt;
    expect(fifthInAt, "the 5th starts at (4 fold pairs + the four compressed holds)").toBe(4 * 2 * F + (H / 16 + H / 8 + H / 4 + H / 2));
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

  it("the catch-up also fires when the backlog ARRIVES after the stall (the window re-read on return, before any tick)", () => {
    const d = new QueueDrive(INITIAL, 0);
    enqueueAt(d, [slab(1)], 0);
    const lateNow = d.state.deadline! + OVERLAY_STALL_MS + 1;
    enqueueAt(d, [slab(2), slab(3), slab(4)], lateNow);
    expect(d.state.queue.map(momentIdOf), "three arrived at once on a stalled page: only the latest queues").toEqual(["4:goal"]);
    d.runOut(F, H);
    expect(d.airings.map((a) => a.id)).toEqual(["1:goal", "4:goal"]);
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
