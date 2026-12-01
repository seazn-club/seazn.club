// The title queue (airtime emitter, plan T4b, R61): the card words `card-on:<momentId>` / `card-off:<momentId>` and the
// rules that put them in the ONE value the phone reads, `document.title` — `capture-overlay-title.v1` §6.3's queue rule.
//
// Where each expected value comes from (TEST-STRATEGY rule 2). Every word is read from the CONTRACT's own module
// (`lib/overlay-title.ts`: the prefix, the vocabulary, the hold, the id encoding, the cap) and every written word must
// parse against the contract's own schema (`CaptureOverlayTitle`). The health words are never typed: they are what
// Stage A's own `nextHealth` returns for an event script (the way `title-protocol.test.tsx` gets them).
//
// Rows are named HW0-HW7 (the plan's), counted. HW0 is the empty case (no card on air, no card word). The shell
// (`createTitleChannel`) is driven with fake timers and NO `requestAnimationFrame`, as vitest's node environment is.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  CaptureOverlayTitle,
  OVERLAY_MOMENT_ID_MAX,
  OVERLAY_TITLE_HOLD_MS,
  OVERLAY_TITLE_MAX_LENGTH,
  OVERLAY_TITLE_PREFIX,
  OVERLAY_TITLE_WORDS,
} from "@/lib/overlay-title";
import { sceneMomentId, sponsorMomentId } from "@/lib/sponsor-moment-id";
import { initialHealth, nextHealth, type HealthEvent, type HealthState } from "../overlay-health";
import { createTitleChannel, INITIAL_TITLE_QUEUE, nextTitleQueue, type TitleQueueEvent, type TitleQueueState } from "../overlay-title-queue";

const OVER_A = sponsorMomentId(43, "over_end");
const OVER_B = sponsorMomentId(49, "over_end");
const SHOWING = sceneMomentId("starting", 179_606_160);

/** The two card words, built from the contract's prefix and vocabulary: the cards' words are the last two of the six. */
const CARD_WORDS = OVERLAY_TITLE_WORDS.filter((w) => w.startsWith("card-"));
const on = (id: string) => `${OVERLAY_TITLE_PREFIX}${CARD_WORDS[0]}:${id}`;
const off = (id: string) => `${OVERLAY_TITLE_PREFIX}${CARD_WORDS[1]}:${id}`;

/** One health word, as Stage A's own rules write it: feed `events` to `nextHealth` and read what it returns, with the
 *  phase it left the page in (`stale` is what the hook tells the queue). */
function health(...events: HealthEvent[]): { title: string; stale: boolean }[] {
  let state: HealthState = initialHealth(0);
  const out: { title: string; stale: boolean }[] = [];
  for (const e of events) {
    const r = nextHealth(state, e);
    state = r.state;
    if (r.title !== null) out.push({ title: r.title, stale: state.phase === "stale" });
  }
  return out;
}
const [READY] = health({ kind: "drawn" });
const [, STALE] = health({ kind: "drawn" }, { kind: "silence" });
const [, , FRESH] = health({ kind: "drawn" }, { kind: "silence" }, { kind: "drawn" });
const [, ALIVE, ALIVE2] = health({ kind: "drawn" }, { kind: "tick", nowMs: 10_000 }, { kind: "tick", nowMs: 20_000 });

/** The pure queue, driven by hand: every step is `(event, nowMs)`, and what it writes is collected with its time. */
function drive() {
  let state: TitleQueueState = INITIAL_TITLE_QUEUE;
  const written: { at: number; title: string }[] = [];
  let wake: number | null = null;
  const apply = (event: TitleQueueEvent, at: number) => {
    const r = nextTitleQueue(state, event, at);
    state = r.state;
    wake = r.wakeAtMs;
    if (r.write !== null) written.push({ at, title: r.write });
    return r;
  };
  /** Let time pass to `until`: every wake the queue asked for, in order, until it asks for none. */
  const settle = (until: number) => {
    while (wake !== null && wake <= until) apply({ kind: "drain" }, wake);
  };
  /** An event at `at`: the timer's wakes BEFORE it have fired first, as the shell's one `setTimeout` would. */
  const step = (event: TitleQueueEvent, at: number) => {
    settle(at - 1);
    return apply(event, at);
  };
  return { step, settle, written, state: () => state, wake: () => wake };
}
const HOLD = OVERLAY_TITLE_HOLD_MS;

describe("the title queue (pure)", () => {
  it("premises: the contract's vocabulary has exactly the two card words, and the health words parse against it", () => {
    expect(CARD_WORDS, "the contract's card words").toHaveLength(2);
    for (const w of [READY, STALE, FRESH, ALIVE]) expect(CaptureOverlayTitle.safeParse(w?.title).success, String(w?.title)).toBe(true);
    expect([READY?.stale, STALE?.stale, FRESH?.stale, ALIVE?.stale]).toEqual([false, true, false, false]);
    for (const id of [OVER_A, OVER_B, SHOWING]) {
      expect(CaptureOverlayTitle.safeParse(on(id)).success, on(id)).toBe(true);
      expect(CaptureOverlayTitle.safeParse(off(id)).success, off(id)).toBe(true);
    }
  });

  it("HW0 (the empty case): no card on air writes no card word, ever — health alone passes straight through, in order", () => {
    const d = drive();
    d.step({ kind: "health", ...READY! }, 0);
    d.step({ kind: "health", ...ALIVE! }, 10_000);
    d.settle(60_000);
    expect(d.written.map((w) => w.title)).toEqual([READY!.title, ALIVE!.title]);
    expect(d.written.some((w) => w.title.includes(CARD_WORDS[0]!) || w.title.includes(CARD_WORDS[1]!)), "no card word").toBe(false);
    expect(d.wake(), "nothing pending, no timer wanted").toBeNull();
  });

  it("a card word on an idle queue (the page ready, its hold over) is written at once, and the next one waits out the hold", () => {
    const d = drive();
    d.step({ kind: "health", ...READY! }, 0);
    d.step({ kind: "cardOn", momentId: OVER_A }, 1_000);
    expect(d.written, "ready, then the card word at once").toEqual([
      { at: 0, title: READY!.title },
      { at: 1_000, title: on(OVER_A) },
    ]);
    d.step({ kind: "cardOff", momentId: OVER_A }, 1_000 + 10);
    expect(d.written, "the off waits behind the hold").toHaveLength(2);
    expect(d.wake()).toBe(1_000 + HOLD);
    d.settle(1_000 + HOLD);
    expect(d.written).toEqual([
      { at: 0, title: READY!.title },
      { at: 1_000, title: on(OVER_A) },
      { at: 1_000 + HOLD, title: off(OVER_A) },
    ]);
  });

  // I1 (T4b review): Next rewrites `document.title` while the page hydrates, 15-56 ms after a word written at mount. The
  // Starting-soon carousel renders from the server, so its first card-on is queued at mount, before the first read: a card
  // word written then loses that race. No card word is written until `ready` has been written and held.
  describe("I1: no card word before `ready`, and none until `ready` has had its hold", () => {
    it("a card on air before ready is written BEHIND ready, one full hold later — never before it, never together", () => {
      const d = drive();
      d.step({ kind: "cardOn", momentId: SHOWING }, 0); // queued at mount
      expect(d.written, "nothing is written at mount").toEqual([]);
      expect(d.wake(), "and no timer is wanted for a card nothing may write").toBeNull();
      d.step({ kind: "health", ...READY! }, 1_200); // the first read lands: ready
      d.settle(10 * HOLD);
      expect(d.written).toEqual([
        { at: 1_200, title: READY!.title },
        { at: 1_200 + HOLD, title: on(SHOWING) },
      ]);
      expect(d.state().phoneOpen, "the phone was told of it, once").toBe(SHOWING);
    });

    it("a card that began AND ended before ready is never written: the phone was never told of it, so no card-off either", () => {
      const d = drive();
      d.step({ kind: "cardOn", momentId: SHOWING }, 0);
      d.step({ kind: "cardOff", momentId: SHOWING }, 10_000); // one whole showing, and still not ready
      d.step({ kind: "health", ...READY! }, 12_000);
      d.settle(60_000);
      expect(d.written.map((w) => w.title)).toEqual([READY!.title]);
      expect(d.state().onAir).toBeNull();
      expect(d.state().phoneOpen).toBeNull();
    });

    it("of several cards before ready only the one on air at ready is written", () => {
      const d = drive();
      d.step({ kind: "cardOn", momentId: SHOWING }, 0);
      d.step({ kind: "cardOff", momentId: SHOWING }, 10_000);
      d.step({ kind: "cardOn", momentId: OVER_B }, 10_010);
      d.step({ kind: "health", ...READY! }, 12_000);
      d.settle(60_000);
      expect(d.written.map((w) => w.title)).toEqual([READY!.title, on(OVER_B)]);
    });

    it("a page that never becomes ready writes no card word at all, however many cards it shows (the empty case)", () => {
      const d = drive();
      let shown = 0;
      for (const id of [SHOWING, OVER_A, OVER_B]) {
        d.step({ kind: "cardOn", momentId: id }, shown * 20_000);
        d.step({ kind: "cardOff", momentId: id }, shown * 20_000 + 10_000);
        shown++;
      }
      d.settle(600_000);
      expect(shown, "cards shown").toBe(3);
      expect(d.written).toEqual([]);
      expect(d.wake()).toBeNull();
    });

    it("a stale word first (the page never was ready) keeps the card words withheld; `fresh` then ends it like ready", () => {
      const d = drive();
      d.step({ kind: "cardOn", momentId: OVER_A }, 0);
      d.step({ kind: "health", ...STALE! }, 100);
      expect(d.state().opened, "a stale word does not open the queue").toBe(false);
      d.step({ kind: "health", ...FRESH! }, 20_000);
      d.settle(60_000);
      expect(d.written.map((w) => w.title)).toEqual([STALE!.title, FRESH!.title, on(OVER_A)]);
    });

    it("after ready the cards flow as before: the first word goes at once on an idle queue", () => {
      const d = drive();
      d.step({ kind: "health", ...READY! }, 0);
      d.step({ kind: "cardOn", momentId: OVER_A }, 5_000);
      expect(d.written.map((w) => w.title)).toEqual([READY!.title, on(OVER_A)]);
      expect(d.written[1]!.at).toBe(5_000);
    });
  });

  it("HW1: a health word due while a card word is pending is written FIRST; health words keep their own order", () => {
    const d = drive();
    d.step({ kind: "health", ...READY! }, 0);
    d.step({ kind: "cardOn", momentId: OVER_A }, 1_000); // written, the hold starts
    d.step({ kind: "cardOff", momentId: OVER_A }, 1_010); // pending
    d.step({ kind: "health", ...ALIVE! }, 1_020);
    d.step({ kind: "health", ...ALIVE2! }, 1_030);
    d.settle(1_000 + 10 * HOLD);
    expect(d.written.map((w) => w.title)).toEqual([READY!.title, on(OVER_A), ALIVE!.title, ALIVE2!.title, off(OVER_A)]);
    const gaps = d.written.slice(1).map((w, i) => w.at - d.written[i]!.at);
    expect(Math.min(...gaps), "each written word holds").toBeGreaterThanOrEqual(HOLD);
  });

  it("HW1 (the bound): a health word waits at most one hold behind a card word already written", () => {
    const d = drive();
    d.step({ kind: "health", ...READY! }, 0);
    d.step({ kind: "cardOn", momentId: OVER_A }, 1_000);
    d.step({ kind: "health", ...ALIVE! }, 1_001);
    d.settle(1_000 + HOLD);
    const alive = d.written.find((w) => w.title === ALIVE!.title);
    expect(alive?.at, "ALIVE written").toBeDefined();
    expect(alive!.at - 1_001).toBeLessThanOrEqual(HOLD);
  });

  it("HW2: two card words pending leave only the latest", () => {
    const d = drive();
    d.step({ kind: "health", ...READY! }, 0); // the hold is running
    d.step({ kind: "cardOn", momentId: OVER_A }, 10);
    d.step({ kind: "cardOff", momentId: OVER_A }, 20);
    d.step({ kind: "cardOn", momentId: OVER_B }, 30);
    d.settle(10 * HOLD);
    expect(d.written.map((w) => w.title)).toEqual([READY!.title, on(OVER_B)]);
  });

  it("HW4: a card word leaves the health state alone — a stale page stays stale, and no card word is a health word", () => {
    const d = drive();
    d.step({ kind: "health", ...READY! }, 0);
    d.step({ kind: "health", ...STALE! }, 1_000);
    expect(d.state().stale, "stale after the stale word").toBe(true);
    d.step({ kind: "cardOn", momentId: OVER_A }, 2_000);
    d.step({ kind: "cardOff", momentId: OVER_A }, 3_000);
    d.settle(60_000);
    expect(d.state().stale, "card words did not lift stale").toBe(true);
    expect(d.written.map((w) => w.title)).toEqual([READY!.title, STALE!.title]);
  });

  it("HW5: while stale, no card word is written — not one pending when the page went stale, not one raised after", () => {
    const d = drive();
    d.step({ kind: "health", ...READY! }, 0);
    d.step({ kind: "cardOn", momentId: OVER_A }, 10); // pending behind READY's hold
    d.step({ kind: "health", ...STALE! }, 20); // the page goes stale: A's pending word is dropped
    d.step({ kind: "cardOn", momentId: OVER_B }, 30); // raised while stale
    d.settle(60_000);
    expect(d.written.map((w) => w.title)).toEqual([READY!.title, STALE!.title]);
  });

  it("HW5 (alone): a card word pending when the page goes stale is never written — nothing after it covers for the drop", () => {
    // No later card event: the drop at the stale word is the ONLY thing between the pending card and the title.
    const d = drive();
    d.step({ kind: "health", ...READY! }, 0);
    d.step({ kind: "cardOn", momentId: OVER_A }, 10); // pending behind READY's hold
    d.step({ kind: "health", ...STALE! }, 20);
    expect(d.state().card, "premise: the stale word took the pending card out of the slot").toBeNull();
    d.settle(60_000);
    expect(d.written.map((w) => w.title)).toEqual([READY!.title, STALE!.title]);
  });

  it("HW6: on fresh, the card that ended while stale gets its card-off; nothing else (no card on air now)", () => {
    const d = drive();
    d.step({ kind: "health", ...READY! }, 0);
    d.step({ kind: "cardOn", momentId: OVER_A }, 500); // written: the phone knows A is open
    d.step({ kind: "health", ...STALE! }, 10_000);
    d.step({ kind: "cardOff", momentId: OVER_A }, 11_000); // ended while stale: written nowhere
    d.step({ kind: "health", ...FRESH! }, 30_000);
    d.settle(60_000);
    expect(d.written.map((w) => w.title)).toEqual([READY!.title, on(OVER_A), STALE!.title, FRESH!.title, off(OVER_A)]);
  });

  it("HW6: on fresh with a DIFFERENT card on air now, the resync card-on replaces the unsent card-off (it closes the old card) — one word", () => {
    const d = drive();
    d.step({ kind: "health", ...READY! }, 0);
    d.step({ kind: "cardOn", momentId: OVER_A }, 500);
    d.step({ kind: "health", ...STALE! }, 10_000);
    d.step({ kind: "cardOff", momentId: OVER_A }, 11_000);
    d.step({ kind: "cardOn", momentId: OVER_B }, 12_000); // the next card, while stale
    d.step({ kind: "health", ...FRESH! }, 30_000);
    d.settle(60_000);
    expect(d.written.map((w) => w.title)).toEqual([READY!.title, on(OVER_A), STALE!.title, FRESH!.title, on(OVER_B)]);
  });

  it("HW6 (AE5's shape): the card still on at fresh gets its card-on again — a repeat, which is the same airing", () => {
    const d = drive();
    d.step({ kind: "health", ...READY! }, 0);
    d.step({ kind: "cardOn", momentId: OVER_A }, 500);
    d.step({ kind: "health", ...STALE! }, 10_000);
    d.step({ kind: "health", ...FRESH! }, 30_000);
    d.settle(60_000);
    expect(d.written.map((w) => w.title)).toEqual([READY!.title, on(OVER_A), STALE!.title, FRESH!.title, on(OVER_A)]);
  });

  it("HW6 (sequence): a second stale episode resyncs from what the phone was told, not from the first one", () => {
    const d = drive();
    d.step({ kind: "health", ...READY! }, 0);
    d.step({ kind: "cardOn", momentId: OVER_A }, 500);
    d.step({ kind: "health", ...STALE! }, 10_000);
    d.step({ kind: "health", ...FRESH! }, 30_000); // resync: on(A) again
    d.step({ kind: "cardOff", momentId: OVER_A }, 40_000);
    d.step({ kind: "health", ...STALE! }, 50_000);
    d.step({ kind: "health", ...FRESH! }, 70_000);
    d.settle(120_000);
    expect(d.written.map((w) => w.title)).toEqual([
      READY!.title, on(OVER_A), STALE!.title, FRESH!.title, on(OVER_A), off(OVER_A), STALE!.title, FRESH!.title,
    ]);
  });

  it("a card that ends after a LATER card started is already closed by that card-on: its off writes nothing and never displaces the on", () => {
    const d = drive();
    d.step({ kind: "health", ...READY! }, 0);
    d.step({ kind: "cardOn", momentId: SHOWING }, 100); // pending behind READY's hold
    d.step({ kind: "cardOn", momentId: OVER_A }, 110); // the break card takes the stage: the carousel's end follows it
    d.step({ kind: "cardOff", momentId: SHOWING }, 120);
    d.settle(10 * HOLD);
    expect(d.written.map((w) => w.title)).toEqual([READY!.title, on(OVER_A)]);
  });

  it("a second break, after the first fully ended, is its own pair", () => {
    const d = drive();
    d.step({ kind: "health", ...READY! }, 0);
    for (const [id, at] of [[OVER_A, 5_000], [OVER_B, 600_000]] as const) {
      d.step({ kind: "cardOn", momentId: id }, at);
      d.step({ kind: "cardOff", momentId: id }, at + 8_000);
      d.settle(at + 9_000);
    }
    expect(d.written.map((w) => w.title)).toEqual([READY!.title, on(OVER_A), off(OVER_A), on(OVER_B), off(OVER_B)]);
  });

  it("HW7: an id outside the contract's encoding, or a title past the cap, writes no word — and is not 'on air'", () => {
    const longest = "a".repeat(OVERLAY_MOMENT_ID_MAX);
    const past = "a".repeat(OVERLAY_MOMENT_ID_MAX + 1);
    const outside = ["a b", "a/b", "a?b=1", "é", "", "a\nb", "a;b"];
    // The cap pins itself: the longest legal id fits the contract's cap, one more character is outside the id's bound.
    expect(on(longest).length).toBeLessThanOrEqual(OVERLAY_TITLE_MAX_LENGTH);
    expect(CaptureOverlayTitle.safeParse(on(longest)).success).toBe(true);
    expect(CaptureOverlayTitle.safeParse(on(past)).success).toBe(false);
    const d = drive();
    d.step({ kind: "health", ...READY! }, 0); // ready, so a legal id WOULD be written: only the id keeps these out
    let tried = 0;
    for (const id of [...outside, past]) {
      d.step({ kind: "cardOn", momentId: id }, tried * 1_000);
      d.step({ kind: "cardOff", momentId: id }, tried * 1_000 + 500);
      tried++;
    }
    d.settle(60_000);
    expect(tried, "ids tried").toBe(outside.length + 1);
    expect(d.written.map((w) => w.title), "no word for any of them").toEqual([READY!.title]);
    expect(d.state().onAir, "none became the page's card on air").toBeNull();
    // ...and the longest legal id is still a word.
    d.step({ kind: "cardOn", momentId: longest }, 100_000);
    expect(d.written.map((w) => w.title)).toEqual([READY!.title, on(longest)]);
  });

  it("every title it writes, over a long mixed sequence, is a branch of the contract (counted)", () => {
    const d = drive();
    const seq: TitleQueueEvent[] = [
      { kind: "health", ...READY! },
      { kind: "cardOn", momentId: OVER_A },
      { kind: "health", ...ALIVE! },
      { kind: "cardOff", momentId: OVER_A },
      { kind: "cardOn", momentId: SHOWING },
      { kind: "health", ...STALE! },
      { kind: "cardOff", momentId: SHOWING },
      { kind: "cardOn", momentId: OVER_B },
      { kind: "health", ...FRESH! },
    ];
    seq.forEach((e, i) => d.step(e, i * 100));
    d.settle(60_000);
    for (const w of d.written) expect(CaptureOverlayTitle.safeParse(w.title).success, w.title).toBe(true);
    expect(d.written.length, "titles checked").toBeGreaterThanOrEqual(5);
  });
});

describe("the title channel (the shell: one timer, health first, the contract's hold)", () => {
  beforeEach(() => vi.useFakeTimers({ now: 1_000_000 }));
  afterEach(() => vi.useRealTimers());

  function channel(queued = true) {
    const titles: { at: number; title: string }[] = [];
    const ch = createTitleChannel({ write: (title) => void titles.push({ at: Date.now(), title }), now: () => Date.now(), queued });
    return { ch, titles };
  }

  it("HW3: the drain steps at TITLE_HOLD_MS on a timer, with no requestAnimationFrame defined", async () => {
    expect(typeof (globalThis as { requestAnimationFrame?: unknown }).requestAnimationFrame, "premise: no rAF here").toBe("undefined");
    const { ch, titles } = channel();
    ch.health(READY!.title, false);
    await vi.advanceTimersByTimeAsync(HOLD); // ready's hold is over: the queue is idle
    const t0 = Date.now();
    ch.cardOn(OVER_A);
    ch.cardOff(OVER_A);
    ch.cardOn(OVER_B);
    expect(titles.map((t) => t.title), "the first is at once; the rest coalesce to the latest").toEqual([READY!.title, on(OVER_A)]);
    await vi.advanceTimersByTimeAsync(HOLD - 1);
    expect(titles, "still held one ms before the hold ends").toHaveLength(2);
    await vi.advanceTimersByTimeAsync(1);
    expect(titles.map((t) => t.title)).toEqual([READY!.title, on(OVER_A), on(OVER_B)]);
    expect(titles[2]!.at - t0).toBe(HOLD);
    await vi.advanceTimersByTimeAsync(10 * HOLD);
    expect(titles, "nothing more is written once the queue is empty").toHaveLength(3);
    expect(vi.getTimerCount(), "no timer left behind").toBe(0);
  });

  it("I1 (the shell): a card word before ready arms no timer and writes nothing; ready is written at once and the card one hold behind it", async () => {
    const { ch, titles } = channel();
    const t0 = Date.now();
    ch.cardOn(OVER_A);
    await vi.advanceTimersByTimeAsync(5_000); // a page that has not read yet: seconds pass
    expect(titles, "nothing written before ready").toEqual([]);
    expect(vi.getTimerCount(), "no timer for a card nothing may write").toBe(0);
    ch.health(READY!.title, false);
    expect(titles.map((t) => t.title), "ready alone, at once").toEqual([READY!.title]);
    await vi.advanceTimersByTimeAsync(HOLD - 1);
    expect(titles, "the card waits out ready's whole hold").toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(titles.map((t) => t.title)).toEqual([READY!.title, on(OVER_A)]);
    expect(titles[1]!.at - t0, "ready at 5 s, the card one hold later").toBe(5_000 + HOLD);
  });

  it("a health word is written at once on an idle queue, and `stop` clears a pending drain", async () => {
    const { ch, titles } = channel();
    ch.health(READY!.title, false);
    expect(titles.map((t) => t.title)).toEqual([READY!.title]);
    ch.cardOn(OVER_A); // waits behind READY's hold (ready is written, so the card IS wanted)
    expect(vi.getTimerCount()).toBe(1);
    ch.stop();
    expect(vi.getTimerCount(), "stop leaves no timer").toBe(0);
    await vi.advanceTimersByTimeAsync(10 * HOLD);
    expect(titles.map((t) => t.title), "the stopped channel wrote nothing more").toEqual([READY!.title]);
  });

  it("an unqueued channel (a host that sends no card words) writes health straight, and ignores card events", async () => {
    const { ch, titles } = channel(false);
    ch.health(READY!.title, false);
    ch.health(ALIVE!.title, false); // a queue would hold this one back a hold; this host's titles never wait
    ch.cardOn(OVER_A);
    ch.cardOff(OVER_A);
    expect(titles.map((t) => t.title)).toEqual([READY!.title, ALIVE!.title]);
    expect(vi.getTimerCount()).toBe(0);
  });
});
