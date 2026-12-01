// The title queue (sponsor airtime plan T4b, R61; capture spec 2026-11-30 §6.3, `capture-overlay-title.v1`): the page's
// `document.title` is ONE value the phone reads, so every write goes through here — Stage A's four health words
// (`overlay-health.ts`, unchanged: it still decides WHEN and WHAT each is) and the two card words this module adds,
// `card-on:<momentId>` and `card-off:<momentId>`. Pure: `nextTitleQueue` is a reducer and `createTitleChannel` the one thin
// shell (one timer) the live module and the stage share.
//
// THE CONTRACT'S QUEUE RULE, as built (every number and word is read from `lib/overlay-title.ts`, never typed here):
//   - health words go first, and keep their own order: a pending health word is written before any pending card word;
//   - at most ONE card word is pending: a newer one replaces an unsent one (a `card-on` closes whatever card is still open
//     on the phone, so a replaced `card-off` costs nothing);
//   - each written word holds for `OVERLAY_TITLE_HOLD_MS` before the next replaces it, drained on a TIMER, never on
//     `requestAnimationFrame` and never on the 1 s health tick;
//   - card words are not health: they change nothing `nextHealth` holds, and no stale page turns fresh because of one;
//   - while the page's own health is stale it writes NO card word (its airing report is unaffected — that is not this
//     module's); on `fresh` it writes a `card-off` for the card the phone was told is open and that is no longer on air,
//     then the `card-on` of the card on air now, through the same queue, behind the `fresh` word: the phone resynchronises
//     by state, not by replay. A resync `card-off` still unsent when the resync `card-on` is queued is replaced by it.
//   - and NONE BEFORE `ready` (the first health word) either, and not until `ready` has had its hold: the page is not yet
//     the page the phone trusts, and Next rewrites `document.title` with the route's metadata while it hydrates (measured:
//     15-56 ms after a word written at mount, 8 loads of 8, T4b review I1) — a card word written then loses the race and the
//     phone never reads it. The Starting-soon carousel renders from the server, so its first showing's `card-on` is queued
//     at mount, before anything is read; it waits. `ready` is the same resync as `fresh`: the card on air by then is written
//     behind it, a card that began and ended before it is never written at all (the phone was never told of it), and a page
//     that never gets ready writes no card word, as a stale one does not.
//
// Two facts the queue keeps, and the resync reads: `onAir` (the card the page shows now, by the tracker's own events) and
// `phoneOpen` (the card the phone was told is open: the last card word WRITTEN, a `card-on` not followed by its `card-off`).
// They differ exactly while a card word is pending or while the page is stale.
//
// WHY THIS IS NOT IN `overlay-health.ts` (the plan said it would be): that file is the four health words and their two
// timings, and the contract's own sweeps hold it to them. The queue wraps what it returns. The card words' text is built
// from the contract's prefix (`OVERLAY_TITLE_PREFIX`), so the prefix is still spelled in exactly two source files.
import { OVERLAY_MOMENT_ID_RE, OVERLAY_TITLE_HOLD_MS, OVERLAY_TITLE_PREFIX } from "@/lib/overlay-title";

type CardWord = "card-on" | "card-off";

/** A card word, built from the contract's prefix, or null when its id is no signal: outside the id encoding (§6.3: "a moment
 *  id with anything outside [A-Za-z0-9:._-] is no signal"). The id's own bound (`OVERLAY_MOMENT_ID_MAX`, in the same regex)
 *  keeps every word under the contract's title cap, which `overlay-title-queue.test.ts` (HW7) pins from the constants. */
function cardTitle(word: CardWord, momentId: string): string | null {
  if (!OVERLAY_MOMENT_ID_RE.test(momentId)) return null;
  return `${OVERLAY_TITLE_PREFIX}${word}:${momentId}`;
}

export type TitleQueueState = {
  /** The page's health is stale (the last health word enqueued left it so): no card word is written. */
  stale: boolean;
  /** A health word that left the page not stale (`ready`) has been enqueued: until then no card word is written. */
  opened: boolean;
  /** The card the page shows now, by the tracker's own events; null when none. */
  onAir: string | null;
  /** The card the phone was told is open: the last WRITTEN `card-on` not since closed by a written `card-off`. */
  phoneOpen: string | null;
  /** Health words not yet written, in their own order. */
  health: readonly string[];
  /** THE one pending card word. */
  card: { word: CardWord; momentId: string } | null;
  /** A written word holds until then; null before the first write. */
  heldUntilMs: number | null;
};

export const INITIAL_TITLE_QUEUE: TitleQueueState = {
  stale: false,
  opened: false,
  onAir: null,
  phoneOpen: null,
  health: [],
  card: null,
  heldUntilMs: null,
};

export type TitleQueueEvent =
  /** A health word `nextHealth` returned; `stale` is whether it left the page stale. */
  | { kind: "health"; title: string; stale: boolean }
  | { kind: "cardOn"; momentId: string }
  | { kind: "cardOff"; momentId: string }
  /** The drain timer fired. */
  | { kind: "drain" };

export type TitleQueueStep = {
  state: TitleQueueState;
  /** The title to write now, or null. At most one per step: a written word holds. */
  write: string | null;
  /** When the queue next has something to write (a hold ends with a word pending), or null. */
  wakeAtMs: number | null;
};

export function nextTitleQueue(before: TitleQueueState, e: TitleQueueEvent, nowMs: number): TitleQueueStep {
  let s = before;
  switch (e.kind) {
    case "health": {
      const wasWithheld = withheld(s);
      s = { ...s, health: [...s.health, e.title] };
      if (e.stale && !s.stale) {
        // The page went stale: a pending card word is dropped, since none is written while stale; `fresh` resyncs.
        s = { ...s, stale: true, card: null };
      } else if (!e.stale) {
        s = { ...s, stale: false, opened: true };
      }
      // `ready` (the first word) and `fresh` both end a withholding: what the phone was told and what is on air are
      // reconciled through the one pending slot, behind the health word.
      if (wasWithheld && !withheld(s)) s = { ...s, card: resyncCard(s) };
      break;
    }
    case "cardOn": {
      if (cardTitle("card-on", e.momentId) === null) break; // no signal: not a card the phone can be told about
      s = { ...s, onAir: e.momentId, card: withheld(s) ? null : { word: "card-on", momentId: e.momentId } };
      break;
    }
    case "cardOff": {
      if (cardTitle("card-off", e.momentId) === null) break;
      // The end of a card a LATER card-on has already closed on the phone (the carousel's end after a break card's start):
      // it writes nothing, and never displaces the newer card's pending `card-on`.
      if (s.onAir !== e.momentId) break;
      s = { ...s, onAir: null, card: withheld(s) ? null : { word: "card-off", momentId: e.momentId } };
      break;
    }
    case "drain":
      break;
  }
  return drain(s, nowMs);
}

/** No card word is written: the page's health is stale, or it has not yet written `ready`. */
const withheld = (s: TitleQueueState): boolean => s.stale || !s.opened;

/** On `fresh`: a `card-off` for the card the phone holds open that is no longer on air, then the `card-on` of the card on
 *  air now, if any — through the one pending slot, so the `card-on` replaces the unsent `card-off` (contract: costs nothing). */
function resyncCard(s: TitleQueueState): TitleQueueState["card"] {
  let card: TitleQueueState["card"] = null;
  if (s.phoneOpen !== null && s.phoneOpen !== s.onAir) card = { word: "card-off", momentId: s.phoneOpen };
  if (s.onAir !== null) card = { word: "card-on", momentId: s.onAir };
  return card;
}

function drain(s: TitleQueueState, nowMs: number): TitleQueueStep {
  const pending = s.health.length > 0 || s.card !== null;
  if (!pending) return { state: s, write: null, wakeAtMs: null };
  if (s.heldUntilMs !== null && nowMs < s.heldUntilMs) return { state: s, write: null, wakeAtMs: s.heldUntilMs };
  let write: string;
  let next: TitleQueueState;
  if (s.health.length > 0) {
    write = s.health[0]!;
    next = { ...s, health: s.health.slice(1) };
  } else {
    const card = s.card!;
    // Pending cards were validated when queued, so this builds a word every time.
    write = cardTitle(card.word, card.momentId)!;
    next = {
      ...s,
      card: null,
      phoneOpen: card.word === "card-on" ? card.momentId : s.phoneOpen === card.momentId ? null : s.phoneOpen,
    };
  }
  const heldUntilMs = nowMs + OVERLAY_TITLE_HOLD_MS;
  next = { ...next, heldUntilMs };
  const more = next.health.length > 0 || next.card !== null;
  return { state: next, write, wakeAtMs: more ? heldUntilMs : null };
}

export interface TitleChannel {
  /** A health word `nextHealth` returned, and whether it left the page stale. */
  health(title: string, stale: boolean): void;
  cardOn(momentId: string): void;
  cardOff(momentId: string): void;
  /** Clears the drain timer (the page unmounts): a word still pending is not written. */
  stop(): void;
}

/**
 * The shell: one reducer state, one `setTimeout`. `queued: false` is every host that sends no card words (the browser
 * source, the compositor): its health words are written straight, at Stage A's times, and card events are ignored — the
 * queue's hold would only delay them.
 */
export function createTitleChannel(deps: { write: (title: string) => void; now: () => number; queued: boolean }): TitleChannel {
  let state = INITIAL_TITLE_QUEUE;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const clear = () => {
    if (timer !== null) clearTimeout(timer);
    timer = null;
  };
  const run = (e: TitleQueueEvent) => {
    clear();
    const at = deps.now();
    const step = nextTitleQueue(state, e, at);
    state = step.state;
    if (step.write !== null) deps.write(step.write);
    if (step.wakeAtMs !== null) timer = setTimeout(() => run({ kind: "drain" }), Math.max(0, step.wakeAtMs - at));
  };
  return {
    health: (title, stale) => {
      if (deps.queued) run({ kind: "health", title, stale });
      else deps.write(title);
    },
    cardOn: (momentId) => {
      if (deps.queued) run({ kind: "cardOn", momentId });
    },
    cardOff: (momentId) => {
      if (deps.queued) run({ kind: "cardOff", momentId });
    },
    stop: clear,
  };
}
