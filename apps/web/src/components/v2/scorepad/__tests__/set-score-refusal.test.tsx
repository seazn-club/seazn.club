// G9 #201: a game score no game can end on (badminton 15–14 under the BWF 3×15 trial) was refused as "That entry isn't valid
// for this match". The engine already names the rule it judged by (`{home, away, target, winBy, cap}` on INVALID_EVENT's data,
// setbased kernel); the app dropped it. Now it travels engine -> api-v1 envelope -> transport -> pipeline -> the pad's
// refusal. (The pad's own optimistic fold is a non-strict replay, `foldClientFacts`, which banks an unreachable summary as recorded:
// only the server refuses it, so the server's answer is the one that has to carry the rule.)
//
// Expected numbers come from the sport's own declared variant (`badminton.variants["bwf-3x15"]`), never typed here.
import { describe, expect, it } from "vitest";
import en from "@/dictionaries/en/ui.json";
import { t } from "@/lib/i18n-runtime";
import type { Dict } from "@/lib/i18n-constants";
import type { MessageKey } from "@/lib/messages";
import { scoringErrorText } from "@/lib/scoring-vocab";
import { EngineError, foldMatchWithStoppage, type EventEnvelope } from "@seazn/engine/core";
import { builtinModules } from "@seazn/engine/sports";
import { defaultLineupPair, makeEnvelope } from "@seazn/engine/testkit";
import { renderIsland } from "@/components/__tests__/_hook-harness";
import { v1 } from "@/server/api-v1/http";
import { resolveModuleClient } from "../module-client";
import type { AppendCallResult, AppendEventBody } from "../pipeline";
import { refusalText } from "../refusal-copy";
import { sessionTransport, type PadTransport } from "../transport";
import type { OwnIdentity } from "../types";
import type { RealtimeConnector } from "../use-fixture-stream";
import { usePadPipeline, type UsePadPipelineParams, type UsePadPipelineResult } from "../use-pad-pipeline";
import { SUMMARY_TYPE } from "../v3/skins/badminton";

const m = (key: MessageKey, vars?: Record<string, string | number>) => t(en as unknown as Dict, key, vars);

const version = builtinModules.find((x) => x.key === "badminton")!.version;
const badminton = resolveModuleClient("badminton", version);
const variant = badminton.variants["bwf-3x15"] as { setTo: number; winBy: number; cap: number };
const cfg = badminton.configSchema.parse(variant) as object;
const lineups = defaultLineupPair(badminton.positions);
/** The event the badminton pad's game-score sheet sends. */
const SUMMARY = SUMMARY_TYPE;
const FIFTEEN_FOURTEEN = { home: variant.setTo, away: variant.setTo - 1 };
/** The owner's sentence (#201), with the variant's own numbers. */
const SAYS = `Not recorded — that isn't a possible final score. Play to ${variant.setTo}, win by ${variant.winBy}, up to ${variant.cap}.`;

const started: EventEnvelope[] = [makeEnvelope(1, { type: "core.start", payload: {} })];

function engineRefusal(): unknown {
  try {
    foldMatchWithStoppage(badminton, cfg, lineups, [...started, makeEnvelope(2, { type: SUMMARY, payload: FIFTEEN_FOURTEEN })], {
      strictFromSeq: 2,
    });
  } catch (err) {
    return err;
  }
  return null;
}

function fakeResponse(status: number, body: unknown): Response {
  return { ok: status >= 200 && status < 300, status, headers: { get: () => null }, json: async () => body } as unknown as Response;
}

describe("an impossible game score says the rule it broke (G9 #201)", () => {
  it("premise: the variant is 15 / 2 / 21 and the engine refuses 15–14 with that rule on its data", () => {
    expect(variant).toMatchObject({ setTo: 15, winBy: 2, cap: 21 });
    const err = engineRefusal();
    expect(err).toBeInstanceOf(EngineError);
    expect(err).toMatchObject({ code: "INVALID_EVENT", data: { target: 15, winBy: 2, cap: 21 } });
  });

  it("the server's refusal, through the real envelope and transport, reads the rule", async () => {
    const res = await v1(async () => {
      throw engineRefusal();
    });
    expect(res.status).toBe(422);
    const wire = await res.json();
    const transport = sessionTransport({ fetchFn: (async () => fakeResponse(422, wire)) as unknown as typeof fetch });
    const body: AppendEventBody = { expected_seq: 1, type: SUMMARY, payload: FIFTEEN_FOURTEEN, idempotency_key: "idem-1" };
    const result = await transport.appendEvent("fx-1", body);
    expect(result).toMatchObject({ kind: "rejected", code: "INVALID_EVENT" });
    expect(refusalText(result as Extract<AppendCallResult, { kind: "rejected" }>, m)).toBe(SAYS);
    // The console's reader of the same wire error says it too.
    expect(scoringErrorText(wire.error.code, wire.error.message, m, "scorepad.rejection.fallback", wire.error)).toBe(SAYS);
  });

  it("the pad's drain carries the server's rule to the refusal the scorer reads", async () => {
    const res = await v1(async () => {
      throw engineRefusal();
    });
    const wire = await res.json();
    const server = sessionTransport({ fetchFn: (async () => fakeResponse(422, wire)) as unknown as typeof fetch });
    const confirmed: RealtimeConnector = {
      connect(params) {
        params.onStatus(true);
        return { unsubscribe() {} };
      },
    };
    const transport: PadTransport = {
      appendEvent: (fixtureId, body) => server.appendEvent(fixtureId, body),
      listEventsSince: async () => [],
      getLastSeq: async () => {
        throw new Error("not used");
      },
      fetchState: async () => ({ status: "in_play", last_seq: 1, state: null, summary: null, outcome: null }),
    };
    const ME: OwnIdentity = { recordedBy: "user-1", deviceLinkId: null };
    const params: UsePadPipelineParams = {
      fixtureId: "fx-testkit",
      module: badminton,
      cfg,
      lineups,
      identity: ME,
      transport,
      auth: { kind: "session" },
      streamFetchFn: (async () => fakeResponse(200, { ok: true, data: { token: "t", channel: "c" } })) as unknown as typeof fetch,
      streamConnector: confirmed,
      initialEvents: started,
    };
    let pad!: UsePadPipelineResult;
    function Probe(props: { params: UsePadPipelineParams; onReady: (r: UsePadPipelineResult) => void }) {
      props.onReady(usePadPipeline(props.params));
      return null;
    }
    renderIsland(Probe, { params, onReady: (r) => (pad = r) });
    await pad.submit(SUMMARY, FIFTEEN_FOURTEEN);
    const tick = () => new Promise<void>((r) => setTimeout(r, 0));
    await tick();
    await tick();
    expect(pad.lastRejection).toMatchObject({ code: "INVALID_EVENT" });
    expect(pad.lastRejection).not.toHaveProperty("source");
    expect(refusalText(pad.lastRejection, m)).toBe(SAYS);
  });

  it("a rule with no cap leaves the cap out", () => {
    expect(
      refusalText({ code: "INVALID_EVENT", message: "x", reason: "set_score_unreachable", setRule: { target: 25, winBy: 2, cap: null } }, m),
    ).toBe("Not recorded — that isn't a possible final score. Play to 25, win by 2.");
  });
});
