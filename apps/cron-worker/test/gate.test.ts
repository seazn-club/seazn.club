import { describe, expect, it } from "vitest";
import { DEFAULT_GATE_SCHEMA, GATE_FUNCTION, GATE_KEYS, GATE_TIMEOUT_MS, evaluateGate, gateEnabled, gateRequest, type GateCache, type GateEnv, type GateKey } from "../src/gate";
import { JOBS } from "../src/schedule";

const ENV: GateEnv = { GATE: "true", SUPABASE_URL: "https://proj.supabase.co", SUPABASE_SERVICE_KEY: "sb_secret_test" };
const NOW_MS = Date.parse("2026-12-02T10:00:30Z");
const answer = (over: Record<string, unknown> = {}) => ({ "stream-tick": false, "external-play-close": false, "external-play": false, "external-play-premint": false, "email-outbox": false, ...over });
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

/** One fetch seam that records every call and answers with `reply`. */
function seam(reply: () => Response | Error) {
  const calls: { url: string; init: RequestInit }[] = [];
  const doFetch = async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    const r = reply();
    if (r instanceof Error) throw r;
    return r;
  };
  return { calls, deps: { fetch: doFetch as never, now: () => NOW_MS } };
}

// ─── The request on the wire ─────────────────────────────────────────────────────────────────────────────────────────────

describe("the one request", () => {
  it("is ONE POST of the RPC: the function's path, an empty JSON object body, the schema profile on both headers, the key as apikey", () => {
    const r = gateRequest(ENV)!;
    expect(r.url).toBe(`https://proj.supabase.co/rest/v1/rpc/${GATE_FUNCTION}`);
    expect(GATE_FUNCTION).toBe("cron_gate");
    expect(r.body).toBe("{}");
    expect(r.headers["content-type"]).toBe("application/json");
    expect(r.headers["content-profile"], "a POST picks its schema by Content-Profile").toBe(DEFAULT_GATE_SCHEMA);
    expect(r.headers["accept-profile"]).toBe(DEFAULT_GATE_SCHEMA);
    expect(DEFAULT_GATE_SCHEMA).toBe("seazn_club");
    expect(r.headers.apikey).toBe("sb_secret_test");
    expect(r.headers.authorization, "a non-JWT key is never sent as a bearer").toBeUndefined();
  });

  it("a JWT key is also the bearer; a trailing slash on the URL and a custom schema are honoured", () => {
    const r = gateRequest({ ...ENV, SUPABASE_URL: "https://proj.supabase.co/", SUPABASE_SERVICE_KEY: "eyJhbGciOi.x.y", GATE_SCHEMA: "other" })!;
    expect(r.url).toBe("https://proj.supabase.co/rest/v1/rpc/cron_gate");
    expect(r.headers.authorization).toBe("Bearer eyJhbGciOi.x.y");
    expect(r.headers.apikey).toBe("eyJhbGciOi.x.y");
    expect(r.headers["content-profile"]).toBe("other");
    expect(r.headers["accept-profile"]).toBe("other");
  });

  it("without a URL or a key there is no request at all (null), and the gate is on only for the exact string 'true'", () => {
    expect(gateRequest({ GATE: "true" })).toBeNull();
    expect(gateRequest({ SUPABASE_URL: "https://p.supabase.co" })).toBeNull();
    expect(gateRequest({ SUPABASE_SERVICE_KEY: "k" })).toBeNull();
    for (const [v, want] of [["true", true], ["false", false], ["TRUE", false], ["1", false], ["", false], [undefined, false]] as const) {
      expect(gateEnabled({ GATE: v }), String(v)).toBe(want);
    }
  });

  it("the timeout it gives up at is a few seconds, well inside one invocation's budget, and the call carries the abort signal", async () => {
    expect(GATE_TIMEOUT_MS).toBeGreaterThan(0);
    expect(GATE_TIMEOUT_MS).toBeLessThanOrEqual(10_000);
    const s = seam(() => json(answer()));
    await evaluateGate("stream-tick", ENV, s.deps, {});
    expect(s.calls.length, "the request was made").toBe(1);
    expect(s.calls[0]!.init.method).toBe("POST");
    expect(s.calls[0]!.init.signal).toBeInstanceOf(AbortSignal);
    expect(s.calls[0]!.init.redirect, "a redirecting API is a finding, not something to chase").toBe("manual");
  });
});

// ─── The verdict: true, false, and every way the answer can fail ─────────────────────────────────────────────────────────────

describe("evaluateGate", () => {
  it("anti-vacuity: the Worker knows exactly the five gated jobs' keys", () => {
    expect([...GATE_KEYS].sort()).toEqual(["email-outbox", "external-play", "external-play-close", "external-play-premint", "stream-tick"]);
  });

  it("each key is its own: true is OPEN, false is CLOSED, for every key in turn, with ONE call for the whole sweep", async () => {
    let checked = 0;
    for (const on of GATE_KEYS) {
      const s = seam(() => json(answer({ [on]: true })));
      const cache: GateCache = {};
      for (const k of GATE_KEYS) {
        const v = await evaluateGate(k, ENV, s.deps, cache);
        expect(v.state, `${k} while only ${on} is true`).toBe(k === on ? "open" : "closed");
        expect(v.via).toBe("cron_gate");
        checked++;
      }
      expect(s.calls.length, `one call for five verdicts (only ${on} true)`).toBe(1);
    }
    expect(checked).toBe(GATE_KEYS.length * GATE_KEYS.length);
  });

  it("a KEY missing from the answer is UNKNOWN for that job alone: the others in the same answer are still judged", async () => {
    const { "email-outbox": _dropped, ...partial } = answer({ "stream-tick": true });
    const s = seam(() => json(partial));
    const cache: GateCache = {};
    expect(await evaluateGate("email-outbox", ENV, s.deps, cache)).toEqual({ state: "unknown", via: "missing_key:email-outbox" });
    expect((await evaluateGate("stream-tick", ENV, s.deps, cache)).state).toBe("open");
    expect((await evaluateGate("external-play", ENV, s.deps, cache)).state).toBe("closed");
    expect(s.calls.length).toBe(1);
  });

  it("a key that is present but NOT a boolean is UNKNOWN, never closed and never open: a string, a number, null, an object, an array", async () => {
    for (const bad of ["true", "false", 1, 0, null, {}, [], undefined]) {
      const s = seam(() => json(answer({ "stream-tick": bad })));
      expect((await evaluateGate("stream-tick", ENV, s.deps, {})).state, JSON.stringify(bad) ?? "undefined").toBe("unknown");
    }
  });

  it("every way the call itself can fail is UNKNOWN, never closed: 500, 401, 404, 406 (schema not exposed), a body that is not JSON, an array, a string, null, a network failure, a timeout, an abort", async () => {
    const cases: [string, () => Response | Error, string][] = [
      ["500", () => new Response("boom", { status: 500 }), "http_500"],
      ["401", () => json({}, 401), "http_401"],
      ["404", () => json({}, 404), "http_404"],
      ["406 (PGRST106: the schema is not exposed)", () => json({ code: "PGRST106" }, 406), "http_406"],
      ["not json", () => new Response("<html>", { status: 200 }), "not_object"],
      ["an array", () => json([answer()]), "not_object"],
      ["a string", () => json("true"), "not_object"],
      ["null", () => json(null), "not_object"],
      ["network", () => new TypeError("fetch failed"), "network"],
      ["timeout", () => Object.assign(new Error("t"), { name: "TimeoutError" }), "timeout"],
      ["abort", () => Object.assign(new Error("t"), { name: "AbortError" }), "timeout"],
    ];
    for (const [name, reply, via] of cases) {
      const s = seam(reply);
      const cache: GateCache = {};
      for (const k of GATE_KEYS) expect(await evaluateGate(k, ENV, s.deps, cache), `${name} / ${k}`).toEqual({ state: "unknown", via });
      expect(s.calls.length, `${name}: a failure is remembered for the pass, not retried per job`).toBe(1);
    }
  });

  it("unconfigured (no URL or no key) is UNKNOWN with NO request", async () => {
    const s = seam(() => json(answer()));
    for (const env of [{ GATE: "true" }, { GATE: "true", SUPABASE_URL: "https://p.supabase.co" }, { GATE: "true", SUPABASE_SERVICE_KEY: "k" }]) {
      expect(await evaluateGate("stream-tick", env, s.deps, {})).toEqual({ state: "unknown", via: "unconfigured" });
    }
    expect(s.calls).toEqual([]);
  });

  it("a key the answer does not carry by name is refused by name, never read as closed", async () => {
    const s = seam(() => json(answer()));
    await expect(evaluateGate("billing-quantity" as GateKey, ENV, s.deps, {})).rejects.toThrow(/not a key of the gate's answer/);
    expect(s.calls, "refused before any request").toEqual([]);
  });

  it("a fresh cache is a fresh call: the second pass asks again", async () => {
    const s = seam(() => json(answer()));
    await evaluateGate("stream-tick", ENV, s.deps, {});
    await evaluateGate("stream-tick", ENV, s.deps, {});
    expect(s.calls.length).toBe(2);
  });
});

describe("the gate is declared exactly where the owner named it", () => {
  it("only stream-tick, external-play-close, external-play, external-play-premint and email-outbox carry a gate, each by its own id; every other row is ungated", () => {
    const gated = JOBS.filter((j) => j.gate !== undefined);
    expect(gated.map((j) => j.id).sort()).toEqual(["email-outbox", "external-play", "external-play-close", "external-play-premint", "stream-tick"]);
    for (const j of gated) expect(j.gate, j.id).toBe(j.id);
    const ungated = JOBS.filter((j) => j.gate === undefined);
    expect(ungated.length, "ungated rows checked").toBe(JOBS.length - 5);
    expect(ungated.length).toBeGreaterThan(0);
  });
});
