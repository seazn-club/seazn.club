import "server-only";
// The hall TV channel's organiser deck builds: two at a time for the whole process, and one a key.
//
// WHY. A cached deck gone stale is answered at once and rebuilt BEHIND the answer, so one screen's read can start a rebuild of every
// division in the same instant, each of which reads in parallel from the pool the scoring writes use too. Every build of an
// organiser's deck (signed in, TV link) waits here, however it was asked for. A public deck does not: it is put together from the
// public read already in hand.
//
// SHARING A BUILD. An asker takes the build of its key that is still waiting, or one that started after the asker took its ticket.
// It never takes one already running by then: that one may have read the database before a write the asker must see, and what it
// answers would be stored again as new. A key runs once at a time, so the newer build also ends, and is stored, last.
//
// A BUILD THAT RUNS TOO LONG gives up its lane, but what it started cannot be stopped. So nothing more of that key is run, and
// every ask for it is refused at once, until the old work has ended: polls must not pile queries beside it.

/** How long a build may run before it gives up its lane. */
export const DECK_BUILD_LIMIT_MS = 20_000;
const LANES = 2;

let order = 0;
/** A place in the order of asks and starts. Taken just before a deck is asked for. */
export const deckTicket = (): number => ++order;

type Job = { key: string; startedAt: number; result: Promise<unknown>; admit: () => void; refuse: (error: Error) => void };
/** Not yet started, in the order asked: at most one a key. */
const waiting: Job[] = [];
/** Holding a lane: at most one a key, at most `LANES` in all. */
const running = new Map<string, Job>();
/** Keys whose work is past its limit and has not ended. */
const overdue = new Set<string>();

const refusal = (key: string): Error => new Error(`a deck build of ${key} ran past its limit and has not ended`);

function admitNext(): void {
  while (running.size < LANES) {
    const next = waiting.findIndex((job) => !running.has(job.key));
    if (next === -1) return;
    const [job] = waiting.splice(next, 1) as [Job];
    job.startedAt = deckTicket();
    running.set(job.key, job);
    job.admit();
  }
}

async function inLane<T>(key: string, build: () => Promise<T>, limitMs: number): Promise<T> {
  const work = (async () => build())(); // one that throws at once rejects like any other
  let timer: ReturnType<typeof setTimeout> | undefined;
  const limit = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      overdue.add(key);
      const ended = () => void overdue.delete(key);
      void work.then(ended, ended);
      for (const job of waiting.filter((w) => w.key === key)) {
        waiting.splice(waiting.indexOf(job), 1);
        job.refuse(refusal(key));
      }
      reject(new Error(`a deck build ran past ${limitMs} ms`));
    }, limitMs);
  });
  try {
    return await Promise.race([work, limit]);
  } finally {
    clearTimeout(timer);
    running.delete(key);
    admitNext();
  }
}

/** `askedAt` is the asker's `deckTicket`. A failed build rejects for everyone sharing it, and is forgotten. */
export function queuedBuild<T>(key: string, askedAt: number, build: () => Promise<T>, limitMs: number = DECK_BUILD_LIMIT_MS): Promise<T> {
  if (overdue.has(key)) return Promise.reject(refusal(key));
  const current = running.get(key);
  if (current !== undefined && current.startedAt > askedAt) return current.result as Promise<T>;
  const queued = waiting.find((job) => job.key === key);
  if (queued !== undefined) return queued.result as Promise<T>;

  let admit!: () => void;
  let refuse!: (error: Error) => void;
  const turn = new Promise<void>((resolve, reject) => {
    admit = resolve;
    refuse = reject;
  });
  // The build is called from this function's own continuation, so it runs in the asker's async context (the cache scope Next
  // opened around it), whoever's finishing build gave it the lane.
  const result = (async () => {
    await turn;
    return inLane(key, build, limitMs);
  })();
  waiting.push({ key, startedAt: 0, result, admit, refuse });
  admitNext();
  return result;
}
