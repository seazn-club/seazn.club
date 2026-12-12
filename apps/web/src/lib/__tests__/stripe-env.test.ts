// Every Stripe object the web creates carries `metadata.seazn_env` (stg 2026-11-30): staging and local dev share one
// Stripe test account, and Stripe delivers each event to every endpoint on it, so the tag is how a webhook tells its own
// deployment's objects from another's (billing-events/foreign-event.ts reads it).
import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import type Stripe from "stripe";
import { seaznEnvName, withSeaznEnv } from "@/lib/stripe-env";

describe("seaznEnvName — this deployment's name", () => {
  it("is ENV_NAME, trimmed", () => {
    expect(seaznEnvName({ ENV_NAME: " stg " })).toBe("stg");
    expect(seaznEnvName({ ENV_NAME: "prod" })).toBe("prod");
  });
  it("is \"local\" when ENV_NAME is unset or blank (a developer's machine)", () => {
    expect(seaznEnvName({})).toBe("local");
    expect(seaznEnvName({ ENV_NAME: "  " })).toBe("local");
  });
});

describe("withSeaznEnv — a Checkout Session's params, tagged", () => {
  it("payment mode: the session and its PaymentIntent carry the tag, and nothing already there is lost", () => {
    const params: Stripe.Checkout.SessionCreateParams = {
      mode: "payment",
      metadata: { kind: "stream_credits", org_id: "o1" },
      payment_intent_data: { metadata: { kind: "stream_credits" }, transfer_data: { destination: "acct_1" } },
    };
    const out = withSeaznEnv(params, "stg");
    expect(out.metadata).toEqual({ kind: "stream_credits", org_id: "o1", seazn_env: "stg" });
    expect(out.payment_intent_data).toEqual({
      metadata: { kind: "stream_credits", seazn_env: "stg" },
      transfer_data: { destination: "acct_1" },
    });
    expect(out.subscription_data, "a payment session must not grow subscription params").toBeUndefined();
    // Never mutates the caller's params: relay-checkout hashes them into its idempotency key.
    expect(params.metadata).toEqual({ kind: "stream_credits", org_id: "o1" });
  });

  it("subscription mode: the session and its Subscription carry the tag (and so every invoice's parent details)", () => {
    const out = withSeaznEnv({ mode: "subscription", subscription_data: { trial_period_days: 14, metadata: { org_id: "o1" } } }, "stg");
    expect(out.metadata).toEqual({ seazn_env: "stg" });
    expect(out.subscription_data).toEqual({ trial_period_days: 14, metadata: { org_id: "o1", seazn_env: "stg" } });
    expect(out.payment_intent_data, "Stripe refuses payment_intent_data in subscription mode").toBeUndefined();
  });

  it("setup mode: the session and its SetupIntent carry the tag", () => {
    const out = withSeaznEnv({ mode: "setup", currency: "gbp" }, "stg");
    expect(out.metadata).toEqual({ seazn_env: "stg" });
    expect(out.setup_intent_data).toEqual({ metadata: { seazn_env: "stg" } });
    expect(out.payment_intent_data).toBeUndefined();
  });

  it("defaults to this deployment's name", () => {
    const saved = process.env.ENV_NAME;
    process.env.ENV_NAME = "stg";
    try {
      expect(withSeaznEnv({ mode: "payment" }).metadata).toEqual({ seazn_env: "stg" });
    } finally {
      if (saved === undefined) delete process.env.ENV_NAME;
      else process.env.ENV_NAME = saved;
    }
  });
});

// The tag is only as good as its coverage: a new checkout that forgets it is an object staging cannot tell apart. Every
// `checkout.sessions.create(` in production source must pass its params through withSeaznEnv.
describe("every Checkout Session the web creates is tagged (source sweep)", () => {
  const SRC = path.resolve(__dirname, "../..");
  function sources(dir: string): string[] {
    return readdirSync(dir).flatMap((name) => {
      const p = path.join(dir, name);
      if (statSync(p).isDirectory()) return name === "__tests__" || name === "node_modules" ? [] : sources(p);
      return /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) ? [p] : [];
    });
  }

  it("each create call wraps its params in withSeaznEnv", () => {
    const sites: string[] = [];
    const untagged: string[] = [];
    for (const file of sources(SRC)) {
      const text = readFileSync(file, "utf8");
      for (const m of text.matchAll(/checkout\.sessions\.create\(/g)) {
        const at = `${path.relative(SRC, file)}:${text.slice(0, m.index).split("\n").length}`;
        sites.push(at);
        // The first argument starts within the next few characters: `create(withSeaznEnv(` on the same or next line.
        if (!/^\s*withSeaznEnv\(/.test(text.slice(m.index + m[0].length))) untagged.push(at);
      }
    }
    expect(untagged).toEqual([]);
    // Anti-vacuity: the six sites as of 2026-12-10 (seven on 2026-11-30; the size-pack checkout went with the one-rung change). A new one raises this; a removed one lowers it in the same change.
    expect(sites.length).toBe(6);
  });

  it("the Connect account the web creates is tagged too", () => {
    const text = readFileSync(path.join(SRC, "server/usecases/stripe-connect.ts"), "utf8");
    const create = text.indexOf("stripe.v2.core.accounts.create(");
    expect(create).toBeGreaterThan(-1);
    const metadataLine = text.slice(create).match(/metadata: \{[^\n]*\}/)?.[0] ?? "";
    expect(metadataLine).toContain("[SEAZN_ENV_KEY]: seaznEnvName()");
  });
});
