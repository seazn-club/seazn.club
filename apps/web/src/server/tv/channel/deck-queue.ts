import "server-only";
// The hall TV channel's deck builds: one at a time for the whole process, and one per key.
//
// WHY. A cached deck gone stale is answered at once and rebuilt BEHIND the answer, so one screen's read can start a rebuild of every
// division in the same instant, each of which reads in parallel from the pool the scoring writes use too. Every build goes
// through here, however it was asked for.
//
// SHARING A BUILD. A second asker for a key takes a build that is still waiting, or one that started after the asker's own read
// began. It never takes one already running when it arrived: that one may have read the database before a write the asker must
// see, and what it answers would be stored again as new.

/** How long a build may run before its turn goes to the next. What it started cannot be stopped, only left behind. */
export const DECK_BUILD_LIMIT_MS = 20_000;

let order = 0;
/** A place in the order of reads begun and builds started. A screen's read takes one before it reads anything. */
export const deckTicket = (): number => ++order;

type Held = { startedAt: number | null; result: Promise<unknown> };
const held = new Map<string, Held>();
/** Every build chains onto this, which is what makes the queue one at a time. */
let tail: Promise<unknown> = Promise.resolve();
const ignore = (): void => {};

function within<T>(ms: number, work: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const limit = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`a deck build ran past ${ms} ms`)), ms);
  });
  return Promise.race([work, limit]).finally(() => clearTimeout(timer));
}

/** `askedAt` is the asker's `deckTicket`. A failed build rejects for everyone sharing it, and is forgotten. */
export function queuedBuild<T>(key: string, askedAt: number, build: () => Promise<T>, limitMs: number = DECK_BUILD_LIMIT_MS): Promise<T> {
  const shared = held.get(key);
  if (shared !== undefined && (shared.startedAt === null || shared.startedAt > askedAt)) return shared.result as Promise<T>;

  const entry: Held = { startedAt: null, result: tail };
  const result = tail.then(() => {
    entry.startedAt = deckTicket();
    return within(limitMs, build());
  });
  entry.result = result;
  held.set(key, entry);
  const forget = (): void => {
    if (held.get(key) === entry) held.delete(key);
  };
  // The next in line waits for this one to end, however it ends.
  tail = result.then(forget, forget).then(ignore);
  return result;
}
