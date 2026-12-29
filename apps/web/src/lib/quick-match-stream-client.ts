// Quick match streaming, Task 3: the camera card's side of its doors (`routes.quickMatchStream(token)`, Task 2), the watch page's side of its
// one (`routes.quickMatchWatchStream(code)`), and the loop that asks for the state. Browser code, no React: a test drives it with a fake clock.
//
// The doors' address carries the home token, a scoring credential, or the watch code. Neither is ever put in an error, so nothing that prints
// or reports one can carry it away.
//
// NO REQUEST HANGS: each one is given up after `DOOR_TIMEOUT_MS`. On a weak court network one can go unanswered for minutes, and the card has a
// button, or its next read, behind every one of them.
//
// HOW OFTEN is the caller's (`everyMs`): the person setting up or running a stream asks at the organiser panel's rate, everyone else far less
// often. The loop only promises never to be faster than that, to ask nothing while the tab is hidden (and once when it is shown again), and
// to wait out a 429's Retry-After, whichever read was told it. Every failure leaves the screen as it was.
import type { GuestStream } from "@/server/usecases/quick-match-stream";
import { documentVisibility, type PageVisibility } from "@/components/public-site/match-centre/seazn-video-poll";
import { QUICK_MATCH_STREAM_MINUTES } from "@/lib/quick-match-constants";
import { isWatchedStream, type WatchedStream } from "@/lib/quick-match-watch";

/** A door said no, or did not answer (`status` 0). */
export class StreamDoorError extends Error {
  constructor(
    readonly status: number,
    /** The machine code of the refusal, when it has one. */
    readonly code: string | null = null,
    /** How long a 429 asks to be left alone. */
    readonly retryAfterMs: number | null = null,
  ) {
    super(`quick match stream door answered ${status}${code === null ? "" : ` ${code}`}`);
    this.name = "StreamDoorError";
  }

  /** The quick match's own answer never came: nothing did, or a proxy's instead of it. The server may have done what was asked. */
  get unanswered(): boolean {
    return this.code === null && (this.status === 0 || this.status >= 500);
  }
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null;
const isTextOrNull = (v: unknown): boolean => v === null || typeof v === "string";

/** The state's shape, checked before the card draws from it. */
function isGuestStream(v: unknown): v is GuestStream {
  if (!isObject(v) || typeof v.available !== "boolean" || typeof v.left !== "number") return false;
  if (!isTextOrNull(v.videoFixtureId) || !isTextOrNull(v.replayComingFixtureId)) return false;
  if (!Array.isArray(v.replays) || !v.replays.every((x) => typeof x === "string")) return false;
  if (!isObject(v.phone) || typeof v.phone.standing !== "string") return false;
  const { active } = v;
  return active === null || (isObject(active) && [active.fixtureId, active.sessionId, active.state].every((x) => typeof x === "string") && isTextOrNull(active.endsAt));
}

/** How long a request is waited for. A start or a stop asks the video provider, so it is given the time of a slow one. */
export const DOOR_TIMEOUT_MS = 15_000;

async function door(url: string, method: "GET" | "POST", { json, signal }: { json?: unknown; signal?: AbortSignal } = {}): Promise<unknown> {
  // The limit and the caller's own signal as one, by hand: `AbortSignal.any` is newer than phones still in use.
  const limit = new AbortController();
  const giveUp = () => limit.abort();
  const timer = setTimeout(giveUp, DOOR_TIMEOUT_MS);
  if (signal?.aborted) giveUp();
  signal?.addEventListener("abort", giveUp);
  try {
    const res = await fetch(url, {
      method,
      cache: "no-store",
      signal: limit.signal,
      ...(json === undefined ? {} : { headers: { "content-type": "application/json" }, body: JSON.stringify(json) }),
    });
    if (res.status === 204) return null;
    const body: unknown = await res.json().catch(() => null);
    if (limit.signal.aborted) throw new StreamDoorError(0);   // its headers came, its body did not
    if (!res.ok) {
      const code = isObject(body) && typeof body.code === "string" ? body.code : null;
      const seconds = Number(res.headers.get("retry-after") ?? NaN);
      throw new StreamDoorError(res.status, code, Number.isFinite(seconds) ? seconds * 1000 : null);
    }
    return isObject(body) ? body.data : null;
  } catch (err) {
    // The browser's own message can name the address.
    throw err instanceof StreamDoorError ? err : new StreamDoorError(0);
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", giveUp);
  }
}

/** One page's reads of a state. A 429 told to any of them holds for all of them. */
function stateReads() {
  let toldToWaitUntil = 0;
  return {
    /** Until when a 429 asked for the state to be left alone (ms since the epoch): it holds for every read of this page, whoever was told. */
    notBefore: (): number => toldToWaitUntil,
    read: (url: string, signal?: AbortSignal): Promise<unknown> => door(url, "GET", { signal }).catch((err: StreamDoorError) => {
      if (err.retryAfterMs !== null) toldToWaitUntil = Math.max(toldToWaitUntil, Date.now() + err.retryAfterMs);
      throw err;
    }),
  };
}

/** The one door of a watch link. `base` is `routes.quickMatchWatchStream(code)`, built by the page. */
export function watchDoor(base: string) {
  const { notBefore, read } = stateReads();
  return {
    notBefore,
    async state(signal?: AbortSignal): Promise<WatchedStream> {
      const data = await read(base, signal);
      if (!isWatchedStream(data)) throw new StreamDoorError(502);
      return data;
    },
  };
}

/** The doors of one quick match. `base` is `routes.quickMatchStream(token)`, built by the page. */
export function streamDoors(base: string) {
  const at = (fixtureId: string, last: string) => `${base}/${encodeURIComponent(fixtureId)}/${last}`;
  const { notBefore, read } = stateReads();
  return {
    notBefore,
    /** The card's state. `fixtureId` names the match whose phone is asked about; null, the streaming match's. */
    async state(fixtureId: string | null, signal?: AbortSignal): Promise<GuestStream> {
      const data = await read(fixtureId === null ? base : `${base}?fixture=${encodeURIComponent(fixtureId)}`, signal);
      if (!isGuestStream(data)) throw new StreamDoorError(502);
      return data;
    },
    /** The text of the QR code a phone scans. */
    async code(fixtureId: string): Promise<string> {
      const data = await door(at(fixtureId, "code"), "POST");
      if (!isObject(data) || typeof data.text !== "string" || data.text === "") throw new StreamDoorError(502);
      return data.text;
    },
    /** Go live. The id of the stream it started. */
    async start(fixtureId: string): Promise<string> {
      const data = await door(at(fixtureId, "start"), "POST");
      if (!isObject(data) || typeof data.sessionId !== "string") throw new StreamDoorError(502);
      return data.sessionId;
    },
    async stop(fixtureId: string, sessionId: string): Promise<void> {
      await door(at(fixtureId, "stop"), "POST", { json: { sessionId } });
    },
  };
}

/** Where this tab keeps the id of the stream started in it, or of its match while a Go live has had no answer. An id alone: the token is a
 *  scoring credential, and is not kept. */
const STARTED_KEY = "seazn.quick-match.stream";

/** This tab started that stream. Going to Score and back is a new page, and the person filming still runs their stream on it. `until` (ms):
 *  for a match, whose next stream is only theirs while their start may still be going through. */
export function keepStartedStream(id: string, until?: number): void {
  try {
    sessionStorage.setItem(STARTED_KEY, until === undefined ? id : `${id}|${until}`);
  } catch {
    // A browser that keeps nothing forgets it: the card then treats them as one more viewer until they touch a control.
  }
}

/** How long a stream may take from being asked for to its first picture and still be the one that was asked for. */
const ON_AIR_WITHIN_MS = 60_000;

/** Did this tab start the stream that is running? One kept by its match (see `keepStartedStream`) is theirs while their start may still be
 *  going through, and after that when it was on air in time: they may have scored the whole match before they came back. */
export function startedHere(active: GuestStream["active"]): boolean {
  if (active === null) return false;
  try {
    const [id, until] = (sessionStorage.getItem(STARTED_KEY) ?? "").split("|");
    if (id === active.sessionId) return true;
    if (id !== active.fixtureId) return false;
    if (Date.now() < Number(until)) return true;
    return active.endsAt !== null && Date.parse(active.endsAt) - QUICK_MATCH_STREAM_MINUTES * 60_000 < Number(until) + ON_AIR_WITHIN_MS;
  } catch {
    return false;
  }
}

const foldKey = (quickMatchId: string) => `seazn.quick-match.stream.folded.${quickMatchId}`;

/** This device keeps that the card of this quick match was folded away, with what there was to play then (`foldMark`); null, that it was
 *  opened again. By the quick match's id, never its token. */
export function keepFold(quickMatchId: string, mark: string | null): void {
  try {
    if (mark === null) localStorage.removeItem(foldKey(quickMatchId));
    else localStorage.setItem(foldKey(quickMatchId), mark);
  } catch {
    // A browser that keeps nothing shows the card open again on the next visit.
  }
}

export function keptFold(quickMatchId: string): string | null {
  try {
    return localStorage.getItem(foldKey(quickMatchId));
  } catch {
    return null;
  }
}

/** Ask every `everyMs` until the returned function is called. The caller has just read the state, so the first read is one interval away.
 *  A function is asked anew for each interval: a page may slow down as it stays open.
 *  `read` must settle (a door does). `notBefore`: no read is made before it, asked anew each time. */
export function startStreamPoll({ everyMs, read, notBefore = () => 0, visibility = documentVisibility() }: {
  everyMs: number | (() => number);
  read: (signal: AbortSignal) => Promise<void>;
  notBefore?: () => number;
  visibility?: PageVisibility | null;
}): () => void {
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let inFlight: AbortController | null = null;
  const interval = typeof everyMs === "number" ? () => everyMs : everyMs;
  let dueAt = Date.now() + interval();
  const nextAt = () => Math.max(dueAt, notBefore());

  const wait = () => {
    if (timer !== null) clearTimeout(timer);
    timer = null;
    if (stopped || inFlight !== null || visibility?.hidden()) return;
    timer = setTimeout(() => void ask(), Math.max(0, nextAt() - Date.now()));
  };

  async function ask() {
    timer = null;
    // Another read of the page was told to wait while this timer ran.
    if (nextAt() > Date.now()) return wait();
    const mine = new AbortController();
    inFlight = mine;
    dueAt = Date.now() + interval();
    await read(mine.signal).catch(() => undefined);
    inFlight = null;
    wait();
  }

  const unlisten = visibility?.onChange(wait);
  wait();
  return () => {
    stopped = true;
    if (timer !== null) clearTimeout(timer);
    inFlight?.abort();
    unlisten?.();
  };
}
