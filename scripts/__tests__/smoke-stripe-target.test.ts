// Final review m6: the smoke `discountSwitch` suite's Stripe arm checked the RUNNER's key (`sk_test_`), but the accepted write it sends is performed by
// the SERVER with the server's own key. A run with SMOKE_BASE at a production server and a local test key would have minted a LIVE coupon and put a
// live sale on for real buyers. The arm now refuses any target that is not a server started on this machine (`stripeArmTarget`), and says so as a
// counted SKIP.
//
// Two halves. The pure rule is swept over hosts, including the look-alikes a substring match would pass. Then the suite itself is RUN, over a fake
// harness, against each kind of target and the requests it sends are read back: the accepted write (`{ product: "event_pass", on: true, percent: 50 }`
// by the staff session, a body only the Stripe arm sends) must reach a local server and NEVER a remote one, so the guard is proven where it matters
// (the suite's own call sites), not just as a function that nothing calls.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const box = vi.hoisted(() => ({
  base: "http://localhost:3000",
  skips: [] as string[],
  checks: [] as string[],
  calls: [] as { path: string; method: string; body: unknown }[],
  stripeClients: 0,
}));

vi.mock("../smoke/harness.ts", () => {
  const db = Object.assign(() => Promise.resolve(Object.assign([{ n: 0 }], { count: 0 })), {
    json: (v: unknown) => v,
    end: async () => {},
  });
  return {
    get BASE() {
      return box.base;
    },
    tag: "abc123",
    check: (label: string) => void box.checks.push(label),
    skip: (label: string) => void box.skips.push(label),
    newSession: () => ({ cookies: {} as Record<string, string> }),
    signIn: async () => ({ org_id: "org_probe" }),
    setStaff: async () => {},
    smokeDb: () => db,
    v1: async () => ({ status: 201, json: { data: { id: "comp_probe" } } }),
    raw: async (_s: unknown, path: string, method: string, body: unknown) => {
      box.calls.push({ path, method, body });
      // The pass checkout answers with a session the fake Stripe can read back, so the arm gets past its baseline to the accepted write.
      if (path === "/api/billing/pass-checkout") return { status: 200, json: { data: { client_secret: "cs_probe_secret_x" } } };
      return { status: 200, json: {} };
    },
    smokeStripe: async () => {
      box.stripeClients += 1;
      return {
        coupons: { list: async () => ({ data: [] }), retrieve: async () => null, del: async () => ({}) },
        checkout: { sessions: { retrieve: async () => ({ allow_promotion_codes: true, discounts: [] }) } },
      };
    },
  };
});

import { stripeArmGate, stripeArmTarget } from "../smoke/stripe-target.ts";
import { discountSwitchSuite } from "../smoke/suites/discountSwitch.ts";

const LOCAL = ["http://localhost:3000", "http://127.0.0.1:3001", "http://[::1]:3002", "http://localhost"];
const REMOTE = [
  "https://seazn.club",
  "https://www.seazn.club/some/path",
  "https://staging.example.com",
  // look-alikes a substring or prefix match would let through
  "http://localhost.example.com",
  "http://127.0.0.1.nip.io",
  "http://localhost@attacker.invalid", // userinfo: the host is attacker.invalid
  "http://example.com/localhost",
  "http://192.168.1.20:3000", // another machine on the LAN
];

describe("stripeArmTarget: only a server started on this machine may take the Stripe arm", () => {
  it("lets every loopback spelling through (checked = the loopback list)", () => {
    for (const base of LOCAL) expect(stripeArmTarget(base), base).toEqual({ ok: true });
    expect(LOCAL.length).toBeGreaterThan(0);
  });

  it("refuses everything else, each with a reason that names the host, including look-alikes and a URL that does not parse (checked = remote list + 2)", () => {
    let checked = 0;
    for (const base of [...REMOTE, "not a url", ""]) {
      const r = stripeArmTarget(base);
      expect(r.ok, base).toBe(false);
      if (!r.ok) expect(r.why.length, `${base}: the refusal says why`).toBeGreaterThan(30);
      checked++;
    }
    expect(checked).toBe(REMOTE.length + 2);
    const remote = stripeArmTarget("https://seazn.club");
    expect(!remote.ok && remote.why, "the reason names the host the run would have hit").toContain("seazn.club");
  });
});

describe("stripeArmGate: the one gate every smoke Stripe arm shares (loopback target AND a test-mode key)", () => {
  it("lets a server started on this machine take the arm when the runner holds a test-mode key", () => {
    // Fake literal, never the environment's own key.
    expect(stripeArmGate("http://localhost:3000", "sk_test_x")).toEqual({ ok: true });
  });
});

/** Run the suite against `base` with a test-mode runner key and report what it sent. */
async function runSuite(base: string): Promise<{ acceptedOn: number; offs: number; completed: boolean }> {
  box.base = base;
  let completed = true;
  try {
    await discountSwitchSuite();
  } catch {
    // Past the accepted write the fake Stripe runs out of answers; what matters is what was SENT before that, read below.
    completed = false;
  }
  const staffPuts = box.calls.filter((c) => c.path === "/api/admin/settings" && c.method === "PUT").map((c) => (c.body as { discount: Record<string, unknown> }).discount);
  return {
    // The body only the Stripe arm sends: the Event Pass ON at the arm's own percent, by the staff session.
    acceptedOn: staffPuts.filter((d) => d.product === "event_pass" && d.on === true && d.percent === 50).length,
    offs: staffPuts.filter((d) => d.product === "event_pass" && d.on === false).length,
    completed,
  };
}

describe("discountSwitchSuite: the accepted write reaches a local server and never a remote one", () => {
  beforeEach(() => {
    box.skips = [];
    box.checks = [];
    box.calls = [];
    box.stripeClients = 0;
    vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_probe");
  });
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("POSITIVE PAIR: on a local server with a test key the arm runs and the accepted ON write is sent (so the remote cases below can be read as an absence)", async () => {
    let checked = 0;
    for (const base of LOCAL) {
      box.calls = [];
      box.skips = [];
      const sent = await runSuite(base);
      expect(sent.acceptedOn, `${base}: the accepted write was sent`).toBeGreaterThanOrEqual(1);
      expect(box.skips.filter((s) => /Stripe arm skipped/.test(s)), `${base}: the arm was not skipped`).toEqual([]);
      checked++;
    }
    expect(checked).toBe(LOCAL.length);
  });

  it("a remote server is sent NO accepted write and NO switch-off, makes no Stripe client, and the arm is skipped as a counted SKIP naming why (checked = remote list)", async () => {
    let checked = 0;
    for (const base of REMOTE) {
      box.calls = [];
      box.skips = [];
      box.stripeClients = 0;
      const sent = await runSuite(base);
      expect(sent.completed, `${base}: the suite finished cleanly`).toBe(true);
      expect(sent.acceptedOn, `${base}: no accepted ON write`).toBe(0);
      expect(sent.offs, `${base}: no cleanup OFF, which would switch off somebody else's sale`).toBe(0);
      expect(box.stripeClients, `${base}: no Stripe client was made`).toBe(0);
      const armSkips = box.skips.filter((s) => /Stripe arm skipped/.test(s));
      expect(armSkips, `${base}: exactly one counted SKIP for the arm`).toHaveLength(1);
      expect(armSkips[0], `${base}: and it says why`).toMatch(/not a server started on this machine/);
      checked++;
    }
    expect(checked).toBe(REMOTE.length);
    expect(checked).toBeGreaterThan(0);
  });
});
