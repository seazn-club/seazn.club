// lichess.org itself, as probes/real-lichess-tiebreak.spec.ts asks it: one request at a time, a second apart, and a full minute's silence after
// a 429. Two promises to the owner of the two real accounts, whatever goes wrong: no token and no account name is in anything thrown or printed
// here (an account is "home" or "away"), and `endIfRunning` ends a game of the run even when the rest of the run is over.
import { readFileSync } from "node:fs";
import type { Colour } from "./lichess-fixture-server";

export type Side = "home" | "away";
export type Account = { side: Side; user: string; token: string };
/** The two accounts, `home` the first of the two players of every match. */
export type Accounts = Record<Side, Account>;

export const LICHESS = "https://lichess.org";
const GAP_MS = 1_200;
/** Lichess asks for a full minute without a request after a 429. */
const AFTER_429_MS = 65_000;
const RUN_OVER = "lichess.org answered 429 twice: the run is over";
const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));

/** The one token a file holds. `what` names the file in the refusal, which never says what the file held. */
export function readToken(file: string, what: string): string {
  const token = readFileSync(file, "utf8").trim();
  if (!/^[A-Za-z0-9_-]{8,128}$/.test(token)) throw new Error(`${what}: not one Lichess token on one line (letters, digits, "_" and "-")`);
  return token;
}

export const sideOf = (accounts: Accounts, user: string | undefined): Side | "someone else" =>
  user === accounts.home.user ? "home" : user === accounts.away.user ? "away" : "someone else";

/** Text from elsewhere (what the server keeps of a Lichess refusal), without the two accounts' names and tokens. */
export function unnamed(accounts: Accounts, text: string): string {
  return [accounts.home, accounts.away].reduce(
    (t, a) => t.replaceAll(a.token, `<${a.side} token>`).replace(new RegExp(a.user.replace(/\W/g, "\\$&"), "gi"), `<${a.side}>`),
    text,
  );
}

type Ask = {
  /** What is asked, for a message: a path can hold an account's name. */
  what: string;
  token?: string;
  method?: "GET" | "POST";
  accept?: string;
  /** The clean-up asks on when the run is over, and gets the answer whatever it is. */
  cleanUp?: boolean;
};
type Answer = { status: number; text: string; scopes: string };

/** An answer's JSON. The parser's own refusal quotes the text, which can hold an account's name. */
export function json<T>(text: string, what: string): T {
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new Error(`lichess.org's answer to ${what} is not JSON`);
  }
}

let turn: Promise<unknown> = Promise.resolve();
let throttled = 0;
let quietUntil = 0;

async function send(path: string, o: Ask): Promise<Answer> {
  try {
    const res = await fetch(`${LICHESS}${path}`, {
      method: o.method ?? "GET",
      headers: { Accept: o.accept ?? "application/json", "User-Agent": "e2e-probe/1.0", ...(o.token ? { Authorization: `Bearer ${o.token}` } : {}) },
      signal: AbortSignal.timeout(30_000),
    });
    return { status: res.status, text: await res.text(), scopes: res.headers.get("x-oauth-scopes") ?? "" };
  } catch (err) {
    // Its own words can quote the header, and a `cause` is printed with an error: only its kind is kept.
    throw new Error(`lichess.org gave no answer to ${o.what} (${err instanceof Error ? err.name : "not an error"})`);
  }
}

/** One request at a time, a second apart. After a 429 the same request is sent once more, a minute later; the second 429 of a run ends it, for
 *  everything but the clean-up. */
export function lichess(path: string, o: Ask): Promise<Answer> {
  const ask = async (again: boolean): Promise<Answer> => {
    if (throttled > 1 && !o.cleanUp) throw new Error(RUN_OVER);
    await sleep(Math.max(GAP_MS, quietUntil - Date.now()));
    const answer = await send(path, o);
    if (answer.status !== 429) return answer;
    throttled += 1;
    quietUntil = Date.now() + AFTER_429_MS;
    console.log(`lichess.org answered 429 (${throttled}) to ${o.what}`);
    return o.cleanUp && again ? answer : ask(true);
  };
  const mine = turn.then(() => ask(false));
  turn = mine.catch(() => undefined);
  return mine;
}

/** A game as its public export tells it. */
export type Export = {
  id: string;
  rated: boolean;
  variant: string;
  speed: string;
  source?: string;
  status: string;
  winner?: Colour;
  moves?: string;
  clock?: { initial: number; increment: number };
  players: Record<Colour, { user?: { id: string } }>;
};
const askExport = (gameId: string, cleanUp: boolean) => lichess(`/game/export/${gameId}?clocks=true&pgnInJson=false`, { what: `game ${gameId}`, cleanUp });
export async function exported(gameId: string): Promise<Export | null> {
  const res = await askExport(gameId, false);
  return res.status === 200 ? json<Export>(res.text, `game ${gameId}`) : null;
}
const running = (g: Export) => g.status === "created" || g.status === "started";

/** The ids of an account's ongoing games. */
export async function ongoing(a: Account, o: { cleanUp?: boolean } = {}): Promise<{ ids: string[]; scopes: string }> {
  const what = `the ${a.side} account's ongoing games`;
  const res = await lichess("/api/account/playing?nb=50", { what, token: a.token, ...o });
  if (res.status !== 200) throw new Error(`lichess.org answered HTTP ${res.status} to the ${a.side} account's token`);
  return { ids: json<{ nowPlaying: { gameId: string }[] }>(res.text, what).nowPlaying.map((g) => g.gameId), scopes: res.scopes };
}

/** The clean-up's look at a game. `none`: Lichess has no such game. `unread`: it did not say. */
async function look(gameId: string): Promise<Export | "none" | "unread"> {
  try {
    const res = await askExport(gameId, true);
    return res.status === 200 ? json<Export>(res.text, `game ${gameId}`) : res.status === 404 ? "none" : "unread";
  } catch {
    return "unread";
  }
}

/** Ends a game of the run if it is still on, or if Lichess does not say: aborted before each side has moved, else resigned (an abort that comes
 *  too late is refused), by the home account, then by the away one, until Lichess takes it. Answers how Lichess has the game afterwards. */
export async function endIfRunning(accounts: Accounts, gameId: string, say: (line: string) => void): Promise<{ over: boolean; game: Export | null }> {
  let seen = await look(gameId);
  const over = () => seen === "none" || (seen !== "unread" && !running(seen));
  if (!over()) {
    const plies = typeof seen === "object" ? (seen.moves ?? "").split(" ").filter(Boolean).length : 0;
    const ends = plies < 2 ? ["abort", "resign"] : ["resign"];
    const was = seen === "unread" ? "could not be read" : "was still on";
    press: for (const a of [accounts.home, accounts.away]) {
      for (const end of ends) {
        const ask = { what: `${end} game ${gameId} as ${a.side}`, method: "POST", token: a.token, cleanUp: true } as const;
        const status = await lichess(`/api/board/game/${gameId}/${end}`, ask).then((r) => `HTTP ${r.status}`, () => "no answer");
        say(`game ${gameId} ${was}: ${end} as ${a.side}: ${status}`);
        if (status === "HTTP 200") break press;
      }
    }
    seen = await look(gameId);
  }
  return { over: over(), game: typeof seen === "object" ? seen : null };
}
