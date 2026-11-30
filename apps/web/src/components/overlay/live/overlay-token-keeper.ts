// The overlay channel's realtime token for a whole match, and the ONE mint-retry policy every mint obeys (Task 4b).
//
// The token is applied with `setAuth(token)`, which the installed realtime-js pushes to the joined channel as
// `access_token` and writes into the join payload every rejoin sends. A token set that way is "manual", so the client
// never asks its `accessToken` callback for another: renewing it is ours.
//
//   when        re-minted once due (`tokenClock`), asked on a heartbeat reply, a leave, or a replacement; never on a timer
//   transient   a 5xx, 408, 429 or network failure, or a failed `setAuth`: one more try at the next ask (a heartbeat
//               reply), then nothing until the next join or the next leave from joined, each of which re-arms the
//               tries: at most `MINT_TRIES` mints per joined channel
//   refused     any other 4xx (a revoked phone key, a finished fixture): no mint again for this page's life; the page
//               keeps the token it holds until it expires, then goes stale and the phone's reload takes over
//   one at a time  a re-mint and a replacement share the one mint in flight
// A mint is never a read and never tells the hook anything. Nothing here logs: not the token, not the phone key.
import { ApiError } from "@/lib/client";
import type { PublicRealtimeToken } from "@/components/public-site/live-score-data";
import { tokenClock } from "./overlay-token-life";

/** A transient failure is tried once more; after that, nothing until the next join. */
export const MINT_TRIES = 2;

type MintPolicy = { kind: "open"; misses: number } | { kind: "refused" };

/** A 4xx the route will give again (the key or the fixture said no); a rate limit or a timeout is transient. */
export function isRefusal(err: unknown): boolean {
  return err instanceof ApiError && err.status >= 400 && err.status < 500 && err.status !== 408 && err.status !== 429;
}

export type TokenKeeper = ReturnType<typeof tokenKeeper>;

export function tokenKeeper(opts: {
  mint: () => Promise<PublicRealtimeToken>;
  apply: (token: string) => Promise<void>;
  now: () => number;
  first: string;
  isClosed: () => boolean;
}) {
  let clock = tokenClock(opts.first, opts.now());
  let policy: MintPolicy = { kind: "open", misses: 0 };
  let inflight: Promise<boolean> | null = null;

  const mayMint = () => policy.kind === "open" && policy.misses < MINT_TRIES;
  const due = () => opts.now() >= clock.remintAt;
  const settle = async (fresh: PublicRealtimeToken) => {
    if (opts.isClosed()) return false;
    await opts.apply(fresh.token);
    clock = tokenClock(fresh.token, opts.now());
    policy = { kind: "open", misses: 0 };
    return true;
  };
  const fail = (err: unknown) => {
    if (isRefusal(err)) policy = { kind: "refused" };
    else if (policy.kind === "open") policy = { kind: "open", misses: policy.misses + 1 };
    return false;
  };
  /** Resolves whether a fresh token was applied; never rejects: a failed mint AND a failed `apply` are both a miss. */
  const renew = (): Promise<boolean> =>
    (inflight ??= opts
      .mint()
      .then(settle)
      .catch(fail)
      .finally(() => {
        inflight = null;
      }));
  const rearm = () => {
    if (policy.kind === "open") policy = { kind: "open", misses: 0 };
  };

  return {
    /** A heartbeat reply or a leave: re-mint if due and the policy allows. */
    ifDue() {
      if (opts.isClosed() || !due() || !mayMint()) return;
      void renew(); // shares a mint already in flight
    },
    /** A replacement may open on a token that is not expired: a fresh one if due and allowed, else the one held. Whether
     *  the page is still there is the caller's to ask: this answers only for the token. */
    async readyForReplacement(): Promise<boolean> {
      if (due() && (inflight || mayMint())) await renew();
      return opts.now() < clock.expiresAt;
    },
    /** A join re-arms a transient policy's tries: a socket event, never a timer. A refusal stands. */
    joined: rearm,
    /** So does any leave from joined (fix rounds 2 and 3): a token-route blip near the re-mint point must not leave a
     *  channel the server dropped at expiry, by a close OR a channel error, with no token to rejoin or be replaced on.
     *  An event, never a timer: at most `MINT_TRIES` mints per joined channel. The caller must not call it for an
     *  errored -> errored refusal. A refusal stands. */
    leftJoined: rearm,
  };
}
