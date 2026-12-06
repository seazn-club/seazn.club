// The gate every live-Stripe billing suite under usecases/__tests__ runs behind
// (billing-live-gate.ts). Pure: it reads the environment and nothing else, so
// each row stubs the variables it is about and asserts the answer.
//
// The two properties this pins are the ones a skip hid:
// under BILLING_LIVE=1 a missing prerequisite REFUSES the run (a skipped
// suite reads as a pass in every count), and in CI only the job's own database
// (localhost) is accepted — `GITHUB_ACTIONS=true` alone no longer admits any
// database at all.
import { afterEach, describe, expect, it, vi } from "vitest";
import { billingLiveGate } from "./billing-live-gate";

const TEST_KEY = "sk_test_gate_probe";
const LOCAL_TEST_DB = "postgresql://postgres@127.0.0.1:54704/seazn_probe_test";
const CI_DB = "postgresql://postgres:postgres@localhost:5432/postgres";

type Row = {
  name: string;
  env: Record<string, string | undefined>;
  /** true / false: the gate's answer. A string: the run is refused with a message containing it. */
  want: boolean | string;
};

// Every row sets every variable the gate reads, so no row inherits one from the
// shell or from .env.local (vitest.config loads it).
const base = {
  BILLING_LIVE: "1",
  STRIPE_SECRET_KEY: TEST_KEY,
  STRIPE_MOCK_HOST: undefined,
  DATABASE_URL: LOCAL_TEST_DB,
  DB_SCHEMA: "seazn_club",
  GITHUB_ACTIONS: undefined,
};

const ROWS: Row[] = [
  { name: "not asked for: no BILLING_LIVE", env: { ...base, BILLING_LIVE: undefined }, want: false },
  { name: "not asked for, even with every prerequisite missing", env: { BILLING_LIVE: undefined, STRIPE_SECRET_KEY: undefined, STRIPE_MOCK_HOST: undefined, DATABASE_URL: undefined, DB_SCHEMA: undefined, GITHUB_ACTIONS: undefined }, want: false },
  { name: "local: a *_test database with an explicit schema", env: base, want: true },
  { name: "local: a restricted test key", env: { ...base, STRIPE_SECRET_KEY: "rk_test_gate_probe" }, want: true },
  { name: "asked for, no Stripe key", env: { ...base, STRIPE_SECRET_KEY: undefined }, want: "STRIPE_SECRET_KEY is not set" },
  { name: "asked for, a live key", env: { ...base, STRIPE_SECRET_KEY: "sk_live_gate_probe" }, want: "NON-TEST" },
  { name: "asked for, the Stripe fixture host set", env: { ...base, STRIPE_MOCK_HOST: "127.0.0.1" }, want: "STRIPE_MOCK_HOST" },
  { name: "asked for, no database", env: { ...base, DATABASE_URL: undefined }, want: "DATABASE_URL is not set" },
  { name: "local: not a *_test database", env: { ...base, DATABASE_URL: "postgresql://postgres@127.0.0.1:5432/seazn" }, want: "not a *_test database" },
  { name: "local: a *_test database with no explicit schema", env: { ...base, DB_SCHEMA: undefined }, want: "not a *_test database" },
  { name: "CI: the job's own database (localhost)", env: { ...base, GITHUB_ACTIONS: "true", DATABASE_URL: CI_DB, DB_SCHEMA: undefined }, want: true },
  { name: "CI: the job's own database (127.0.0.1)", env: { ...base, GITHUB_ACTIONS: "true", DATABASE_URL: "postgresql://postgres:postgres@127.0.0.1:5432/postgres", DB_SCHEMA: undefined }, want: true },
  { name: "CI: a remote database is refused", env: { ...base, GITHUB_ACTIONS: "true", DATABASE_URL: "postgresql://u:p@db.example.com:5432/seazn", DB_SCHEMA: undefined }, want: "not the job's own" },
  { name: "CI: a remote *_test database is refused too", env: { ...base, GITHUB_ACTIONS: "true", DATABASE_URL: "postgresql://u:p@db.example.com:5432/seazn_test", DB_SCHEMA: "seazn_club" }, want: "not the job's own" },
  { name: "CI: an unparseable database URL is refused", env: { ...base, GITHUB_ACTIONS: "true", DATABASE_URL: "not a url", DB_SCHEMA: undefined }, want: "not the job's own" },
];

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("billingLiveGate", () => {
  it("answers every row of the table", () => {
    let checked = 0;
    for (const row of ROWS) {
      for (const [k, v] of Object.entries(row.env)) vi.stubEnv(k, v);
      if (typeof row.want === "boolean") {
        expect(billingLiveGate("probe.live"), row.name).toBe(row.want);
      } else {
        expect(() => billingLiveGate("probe.live"), row.name).toThrow(row.want);
        // Names the suite, so a refused CI step says which file stopped it.
        expect(() => billingLiveGate("probe.live"), row.name).toThrow("probe.live");
      }
      vi.unstubAllEnvs();
      checked++;
    }
    console.info(`billingLiveGate: ${checked} rows checked`);
    expect(checked).toBe(ROWS.length);
    expect(checked).toBeGreaterThan(0);
  });
});
