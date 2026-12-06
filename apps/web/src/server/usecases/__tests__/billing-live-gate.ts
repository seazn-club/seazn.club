// The gate the live-Stripe billing suites in this folder run behind. Not a test
// file: vitest's default include only collects *.test.ts / *.spec.ts.
//
// Suites: billing-groups.live, billing-group-attach-decline.live,
// extra-org-addon.live. Each CREATES Stripe objects and INSERTS rows, so each
// needs a test-mode key and a throwaway database, and each is only worth
// anything when it actually runs.
//
// Under BILLING_LIVE=1 the run was asked for, so a missing prerequisite is a
// REFUSAL, never a skip: a skipped suite reports `numFailedTests: 0` and reads
// as a pass in every summary that counts tests, which is how a CI step that
// sets BILLING_LIVE=1 could go green having proved nothing. Without BILLING_LIVE=1 the suites skip, as every ordinary run must.
//
// Which database is accepted:
//  - in CI (`GITHUB_ACTIONS=true`), only the job's own Postgres service — the
//    host is `localhost` / `127.0.0.1`. CI's step has no `.env.local` and names
//    its database `postgres`, so the `*_test` rule below cannot apply there;
//    before this gate `GITHUB_ACTIONS=true` alone admitted ANY database.
//  - anywhere else, a `*_test` database with an explicit DB_SCHEMA.
//    vitest.config.ts loads the repo-root .env.local, whose DATABASE_URL is the
//    developer's database with DB_SCHEMA unset; `!!DATABASE_URL` would seed it.

const TEST_DB_NAME = /\/[A-Za-z0-9_]*_test(\?|$)/;
const CI_JOB_HOSTS = new Set(["localhost", "127.0.0.1"]);

/**
 * True when the live suite `suite` should run; false when it was not asked for
 * (no BILLING_LIVE=1). Throws — naming the suite and the missing prerequisite —
 * when it was asked for and cannot run safely or truthfully.
 */
export function billingLiveGate(suite: string): boolean {
  if (process.env.BILLING_LIVE !== "1") return false;
  const refuse = (why: string): never => {
    throw new Error(
      `${suite}: BILLING_LIVE=1 ${why} — refusing to run. A skipped live suite reads as a pass, ` +
        "and this one creates Stripe objects and inserts rows.",
    );
  };

  const key = process.env.STRIPE_SECRET_KEY ?? "";
  if (!key) refuse("but STRIPE_SECRET_KEY is not set");
  if (!key.startsWith("sk_test_") && !key.startsWith("rk_test_")) refuse("with a NON-TEST STRIPE_SECRET_KEY");
  // lib/stripe.ts points the client at a local fixture when this is set: the
  // suite would then "prove" Stripe's behaviour against the fixture.
  if (process.env.STRIPE_MOCK_HOST) refuse("with STRIPE_MOCK_HOST set (the client would talk to a fixture, not Stripe)");

  const db = process.env.DATABASE_URL ?? "";
  if (!db) refuse("but DATABASE_URL is not set");
  if (process.env.GITHUB_ACTIONS === "true") {
    let host = "";
    try {
      host = new URL(db).hostname;
    } catch {
      host = "";
    }
    if (!CI_JOB_HOSTS.has(host)) refuse("in CI against a database that is not the job's own (localhost)");
  } else if (!TEST_DB_NAME.test(db) || !process.env.DB_SCHEMA) {
    refuse("against a database that is not a *_test database with an explicit DB_SCHEMA");
  }
  return true;
}
