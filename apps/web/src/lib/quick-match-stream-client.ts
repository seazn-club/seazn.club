// Quick match streaming, Task 3: the camera card's side of its doors (`routes.quickMatchStream(token)`, Task 2) and the loop that asks for the
// state. Browser code, no React: a test drives it with a fake clock.
//
// The doors' address carries the home token, a scoring credential. It is never put in an error, so nothing that prints or reports one can
// carry it away.
//
// HOW OFTEN is the caller's (`everyMs`): the person setting up or running a stream asks at the organiser panel's rate, everyone else far less
// often. The loop only promises never to be faster than that, to ask nothing while the tab is hidden (and once when it is shown again), and
// to wait out a 429's Retry-After. Every failure leaves the screen as it was.
import type { GuestStream } from "@/server/usecases/quick-match-stream";
import { documentVisibility, type PageVisibility } from "@/components/public-site/match-centre/seazn-video-poll";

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
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null;
const isTextOrNull = (v: unknown): boolean => v === null || typeof v === "string";

/** The state's shape, checked before the card draws from it. */
function isGuestStream(v: unknown): v is GuestStream {
  if (!isObject(v) || typeof v.available !== "boolean" || typeof v.left !== "number") return false;
  if (!isTextOrNull(v.videoFixtureId) || !isTextOrNull(v.replayComingFixtureId)) return false;
  if (!isObject(v.phone) || typeof v.phone.standing !== "string") return false;
  const { active } = v;
  return active === null || (isObject(active) && [active.fixtureId, active.sessionId, active.state].every((x) => typeof x === "string") && isTextOrNull(active.endsAt));
}

async function door(url: string, method: "GET" | "POST", { json, signal }: { json?: unknown; signal?: AbortSignal } = {}): Promise<unknown> {
  let res: Response;
  try {
    res = await fetch(url, {
      method,
      cache: "no-store",
      signal,
      ...(json === undefined ? {} : { headers: { "content-type": "application/json" }, body: JSON.stringify(json) }),
    });
  } catch {
    // The browser's own message can name the address.
    throw new StreamDoorError(0);
  }
  if (res.status === 204) return null;
  const body: unknown = await res.json().catch(() => null);
  if (!res.ok) {
    const code = isObject(body) && typeof body.code === "string" ? body.code : null;
    const seconds = Number(res.headers.get("retry-after") ?? NaN);
    throw new StreamDoorError(res.status, code, Number.isFinite(seconds) ? seconds * 1000 : null);
  }
  return isObject(body) ? body.data : null;
}

/** The doors of one quick match. `base` is `routes.quickMatchStream(token)`, built by the page. */
export function streamDoors(base: string) {
  const at = (fixtureId: string, last: string) => `${base}/${encodeURIComponent(fixtureId)}/${last}`;
  return {
    /** The card's state. `fixtureId` names the match whose phone is asked about; null, the streaming match's. */
    async state(fixtureId: string | null, signal?: AbortSignal): Promise<GuestStream> {
      const data = await door(fixtureId === null ? base : `${base}?fixture=${encodeURIComponent(fixtureId)}`, "GET", { signal });
      if (!isGuestStream(data)) throw new StreamDoorError(502);
      return data;
    },
    /** The text of the QR code a phone scans. */
    async code(fixtureId: string): Promise<string> {
      const data = await door(at(fixtureId, "code"), "POST");
      if (!isObject(data) || typeof data.text !== "string" || data.text === "") throw new StreamDoorError(502);
      return data.text;
    },
    async start(fixtureId: string): Promise<void> {
      await door(at(fixtureId, "start"), "POST");
    },
    async stop(fixtureId: string, sessionId: string): Promise<void> {
      await door(at(fixtureId, "stop"), "POST", { json: { sessionId } });
    },
  };
}

/** A read not answered by then is given up, so a hung request cannot freeze the card. */
const READ_TIMEOUT_MS = 15_000;

/** Ask every `everyMs` until the returned function is called. The caller has just read the state, so the first read is one interval away. */
export function startStreamPoll({ everyMs, read, visibility = documentVisibility() }: {
  everyMs: number;
  read: (signal: AbortSignal) => Promise<void>;
  visibility?: PageVisibility | null;
}): () => void {
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let inFlight: AbortController | null = null;
  let dueAt = Date.now() + everyMs;

  const wait = () => {
    if (timer !== null) clearTimeout(timer);
    timer = null;
    if (stopped || inFlight !== null || visibility?.hidden()) return;
    timer = setTimeout(() => void ask(), Math.max(0, dueAt - Date.now()));
  };

  async function ask() {
    timer = null;
    const mine = new AbortController();
    inFlight = mine;
    const askedAt = Date.now();
    dueAt = askedAt + everyMs;
    const giveUp = setTimeout(() => mine.abort(), READ_TIMEOUT_MS);
    try {
      await read(mine.signal);
    } catch (err) {
      if (err instanceof StreamDoorError && err.retryAfterMs !== null) dueAt = Math.max(dueAt, Date.now() + err.retryAfterMs);
    }
    clearTimeout(giveUp);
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
