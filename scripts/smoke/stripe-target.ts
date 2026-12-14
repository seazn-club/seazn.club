// scripts/smoke/stripe-target.ts — may a smoke suite let the SERVER mint Stripe objects? Zero imports, so a test can import it under plain vitest.
//
// A smoke suite that drives a staff write with a Stripe side effect (the discount switch mints a coupon) asks the SERVER to do it, with the
// SERVER's own Stripe key. The runner's STRIPE_SECRET_KEY says nothing about that key: it is only the key the suite reads Stripe back with. A run
// with `SMOKE_BASE` pointed at a production server and a local `sk_test_` in the environment would pass the runner's check and make the server
// create a LIVE coupon and switch a live sale on for real buyers (final review m6).
//
// Nothing the server serves reports which Stripe mode it runs in (`/api/health` says only that the database is up), so the mode is not read; the
// TARGET is. A server this machine started (CI's smoke servers, a seazn-env label) answers on the loopback address and runs the sandbox key the
// runner was given; any other address is not vouched for, and the Stripe arm is skipped there, counted as a SKIP and never as a pass.

/** The hostnames of a server started on this machine, as `new URL(...).hostname` spells them (an IPv6 address keeps its brackets). */
const LOOPBACK_HOSTS: ReadonlySet<string> = new Set(["localhost", "127.0.0.1", "[::1]"]);

export type StripeArmTarget = { ok: true } | { ok: false; why: string };

/**
 * Whether the suite may take its Stripe arm against the server at `base` (`SMOKE_BASE`). Anything that is not a loopback URL is refused with the
 * reason, including a URL that does not parse. The host is read from the parsed URL, never matched as a substring, so `http://localhost.example`
 * and `http://localhost@attacker.invalid` (whose host is `attacker.invalid`) are both remote.
 */
export function stripeArmTarget(base: string): StripeArmTarget {
  let host: string;
  try {
    host = new URL(base).hostname;
  } catch {
    return { ok: false, why: `SMOKE_BASE "${base}" is not a URL, so the server's Stripe mode cannot be vouched for` };
  }
  if (LOOPBACK_HOSTS.has(host)) return { ok: true };
  return {
    ok: false,
    why: `the target is ${host}, not a server started on this machine: the coupon is minted by THAT server with its own Stripe key, and nothing it serves reports whether that key is a sandbox`,
  };
}
