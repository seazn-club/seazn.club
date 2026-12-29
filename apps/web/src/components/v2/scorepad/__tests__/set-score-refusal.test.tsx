// G9 #201: a game score no game can end on (badminton 15–14 under the BWF 3×15 trial) was refused as "That entry isn't valid
// for this match". The engine already names the rule it judged by (`{home, away, target, winBy, cap}` on INVALID_EVENT's data,
// setbased kernel); the app dropped it. Now it travels engine -> api-v1 envelope -> transport -> pipeline -> the pad's
// refusal. (The pad's own optimistic fold is a non-strict replay, `foldClientFacts`, which banks an unreachable summary as recorded:
// only the server refuses it, so the server's answer is the one that has to carry the rule.)
//
// Expected numbers come from the sport's own declared variant (`badminton.variants["bwf-3x15"]`), never typed here.
import { describe, expect, it } from "vitest";
import en from "@/dictionaries/en/ui.json";
import es from "@/dictionaries/es/ui.json";
import fr from "@/dictionaries/fr/ui.json";
import nl from "@/dictionaries/nl/ui.json";
import { t } from "@/lib/i18n-runtime";
import type { Dict } from "@/lib/i18n-constants";
import type { MessageKey } from "@/lib/messages";
import { scoringErrorText } from "@/lib/scoring-vocab";
import { EngineError, foldMatchWithStoppage, type EventEnvelope } from "@seazn/engine/core";
import { builtinModules } from "@seazn/engine/sports";
import { tennis } from "@seazn/engine/sports/tennis";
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

// Tennis has one sentence for every set score its rules do not allow (owner, 2026-12-28). The engine has a code of its own only for a score past the
// end of a set; a set that is not over (6–5) and a tie-break nobody has won are a bare INVALID_EVENT, which read as "That entry isn't valid".
describe("a tennis set score that cannot happen", () => {
  const TYPE = "tennis.set_summary";
  const summary = (seq: number, payload: object) => makeEnvelope(seq, { type: TYPE, payload });
  /** What the server answers to this last entry, and what the pad and the console make of it. */
  async function refused(rules: unknown, last: EventEnvelope, before: EventEnvelope[] = []) {
    const res = await v1(async () => foldMatchWithStoppage(tennis, tennis.configSchema.parse(rules), defaultLineupPair(tennis.positions), [...started, ...before, last], { strictFromSeq: last.seq }));
    const wire = await res.json();
    const transport = sessionTransport({ fetchFn: (async () => fakeResponse(res.status, wire)) as unknown as typeof fetch });
    const result = (await transport.appendEvent("fx-1", { expected_seq: last.seq - 1, type: last.type, payload: last.payload, idempotency_key: "idem-1" } as AppendEventBody)) as Extract<AppendCallResult, { kind: "rejected" }>;
    const says = (dict: object) => {
      const words = (key: MessageKey, vars?: Record<string, string | number>) => t(dict as unknown as Dict, key, vars);
      return [refusalText(result, words), scoringErrorText(wire.error.code, wire.error.message, words, "scorepad.rejection.fallback", wire.error)];
    };
    return { code: result.code, says };
  }
  const { tour, "doubles-noad-mtb10": pairs } = tennis.variants as Record<string, unknown>;

  it.each([
    ["a set that is not over", "INVALID_EVENT", tour, summary(2, { home: 6, away: 5 }), []],
    ["games after the set was won", "SET_SCORE_UNREACHABLE", tour, summary(2, { home: 9, away: 3 }), []],
    ["a tie-break nobody has won", "INVALID_EVENT", tour, summary(2, { home: 7, away: 6, tb: { home: 7, away: 6 } }), []],
    ["a tie-break the other side won", "INVALID_EVENT", tour, summary(2, { home: 7, away: 6, tb: { home: 5, away: 7 } }), []],
    ["a match tie-break nobody has won", "INVALID_EVENT", pairs, summary(4, { home: 10, away: 9 }), [summary(2, { home: 6, away: 4 }), summary(3, { home: 4, away: 6 })]],
  ] as const)("%s says so, on the pad and on the console", async (_, code, rules, last, before) => {
    const answer = await refused(rules, last, [...before]);
    expect(answer.code).toBe(code);
    expect(answer.says(en)).toEqual(Array(2).fill("That set score cannot happen under this set's rules."));
    for (const dict of [es, fr, nl]) expect(answer.says(dict)).toEqual(Array(2).fill(dict["engineError.SET_SCORE_UNREACHABLE"]));
  });

  it("a score that can happen keeps the general sentence when something else is wrong with it: 7–6 without its tie-break, badminton's partial game", async () => {
    const general = Array(2).fill("That entry isn't valid for this match. Check the details and try again.");
    expect((await refused(tour, summary(2, { home: 7, away: 6 }))).says(en)).toEqual(general);
    const partial = await v1(async () => foldMatchWithStoppage(badminton, cfg, lineups, [...started, makeEnvelope(2, { type: SUMMARY, payload: { ...FIFTEEN_FOURTEEN, away: 3, partial: true } })], { strictFromSeq: 2 }));
    const { error } = await partial.json();
    expect(error).toEqual({ code: "INVALID_EVENT", message: expect.stringContaining("partial") });
    expect(scoringErrorText(error.code, error.message, m, "scorepad.rejection.fallback", error)).toBe(general[0]);
  });

  it("an entry that is wrong for another reason keeps the general sentence", async () => {
    const answer = await refused(tour, summary(3, { home: 6, away: 4 }), [makeEnvelope(2, { type: "tennis.game.award", payload: { winner: defaultLineupPair(tennis.positions).home.entrantId } })]);
    expect(answer.says(en)).toEqual(Array(2).fill("That entry isn't valid for this match. Check the details and try again."));
  });
});
