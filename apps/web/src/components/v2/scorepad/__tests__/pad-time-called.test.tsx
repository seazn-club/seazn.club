// W7a app PR B Task 2 fix round 1 (review I-3): the pad keeps a Time's reason end to end, and reads the Time of a server override.
//  (a) transport.ts forwards the reason of a 422 TIME_CALLED_NOT_OFFERED (and of ALREADY_DECIDED `time_called_final`), so a rally refused
//      because ANOTHER device called Time reads that sentence (`refusalText`), not the `.unnamed` one - transport -> lastRejection -> copy.
//  (b) the pad's own optimistic fold refuses a tap after a Time with the engine's reason (`time_called_final`), before any request answers.
//  (c) a server-wins override carries the stored outcome's Time (`storedTimeCall`), never a null by default.
// Every Time, score and outcome here is the engine's (`foldMatchWithStoppage`, `outcomeOf`); each locale's sentence is typed by hand.
import { describe, expect, it } from "vitest";
import en from "@/dictionaries/en/ui.json";
import es from "@/dictionaries/es/ui.json";
import fr from "@/dictionaries/fr/ui.json";
import nl from "@/dictionaries/nl/ui.json";
import { LOCALES, type Dict, type Locale } from "@/lib/i18n-constants";
import { t } from "@/lib/i18n-runtime";
import type { MessageKey } from "@/lib/messages";
import { TIME_CALLED_NOT_OFFERED, TIME_CALLED_NOT_OFFERED_REASONS } from "@/lib/time-called-policy";
import { foldedFactsOf } from "@/lib/folded-facts";
import { foldMatchWithStoppage, outcomeOf, summaryOf, TIME_CALLED_METHOD, type EventEnvelope } from "@seazn/engine/core";
import { builtinModules } from "@seazn/engine/sports";
import { defaultLineupPair, makeEnvelope } from "@seazn/engine/testkit";
import { renderIsland } from "@/components/__tests__/_hook-harness";
import { resolveModuleClient } from "../module-client";
import type { AppendCallResult, AppendEventBody } from "../pipeline";
import { refusalText } from "../refusal-copy";
import { sessionTransport, type FixtureStateResult, type PadTransport } from "../transport";
import type { OwnIdentity } from "../types";
import type { RealtimeConnector } from "../use-fixture-stream";
import { usePadPipeline, type UsePadPipelineParams, type UsePadPipelineResult } from "../use-pad-pipeline";

const DICTS: Record<Locale, Dict> = { en, es, fr, nl } as Record<Locale, Dict>;
const msgIn = (locale: Locale) => (key: MessageKey, vars?: Record<string, string | number>) => t(DICTS[locale], key, vars);
const SERVER = "SERVER ENGLISH that must never reach the reader";

/** The rally refused over another device's Time: `americano.err.TIME_CALLED_NOT_OFFERED.time_called`, per locale. */
const TIME_CALLED_SAYS: Record<Locale, string> = {
  en: "Time has already been called on this match; undo it to keep scoring.",
  es: "Ya se ha señalado el final por tiempo en este partido; deshazlo para seguir anotando.",
  fr: "La fin du temps a déjà été sifflée pour ce match ; annulez-la pour continuer à marquer.",
  nl: "De tijd is al afgeroepen voor deze wedstrijd; maak dat ongedaan om verder te scoren.",
};
/** The pad's own fold refusing a tap after a Time: `engineErrorReason.ALREADY_DECIDED.time_called_final`, per locale. */
const TIME_CALLED_FINAL_SAYS: Record<Locale, string> = {
  en: "Time has been called on this match; undo it to keep scoring.",
  es: "Se ha señalado el final por tiempo en este partido; deshazlo para seguir anotando.",
  fr: "La fin du temps a été sifflée pour ce match ; annulez-la pour continuer à marquer.",
  nl: "De tijd is afgeroepen voor deze wedstrijd; maak dat ongedaan om verder te scoren.",
};
const UNNAMED_EN = "Time can only be called in a timed americano or mexicano round that is in play.";

// --- the wire ---------------------------------------------------------------------------------------------------------------------

function fakeResponse(status: number, body: unknown): Response {
  return { ok: status >= 200 && status < 300, status, headers: { get: () => null }, json: async () => body } as unknown as Response;
}
const refusing = (code: string, reason: unknown) =>
  sessionTransport({ fetchFn: (async () => fakeResponse(422, { ok: false, error: { code, message: SERVER, reason } })) as unknown as typeof fetch });
const BODY: AppendEventBody = { expected_seq: 30, type: "badminton.rally", payload: { wonBy: "H" }, idempotency_key: "idem-1" };

describe("X-AM-11 transport forwards a Time refusal's reason (review I-3a)", () => {
  it("X-AM-11 every TIME_CALLED_NOT_OFFERED reason, and ALREADY_DECIDED time_called_final, reach the pad", async () => {
    let forwarded = 0;
    for (const reason of TIME_CALLED_NOT_OFFERED_REASONS) {
      expect(await refusing(TIME_CALLED_NOT_OFFERED, reason).appendEvent("fx-1", BODY), reason).toEqual({
        kind: "rejected",
        code: TIME_CALLED_NOT_OFFERED,
        message: SERVER,
        reason,
      });
      forwarded++;
    }
    expect(forwarded).toBe(6);
    expect(await refusing("ALREADY_DECIDED", "time_called_final").appendEvent("fx-1", BODY)).toEqual({
      kind: "rejected",
      code: "ALREADY_DECIDED",
      message: SERVER,
      reason: "time_called_final",
    });
  });

  it("X-AM-11 a reason this codebase does not name, or a Time reason on another code, is not forwarded", async () => {
    expect(await refusing(TIME_CALLED_NOT_OFFERED, "made_up").appendEvent("fx-1", BODY)).not.toHaveProperty("reason");
    expect(await refusing("INVALID_EVENT", "time_called").appendEvent("fx-1", BODY)).not.toHaveProperty("reason");
    expect(await refusing("ALREADY_DECIDED", "time_called").appendEvent("fx-1", BODY)).not.toHaveProperty("reason");
  });
});

// --- the pipeline -----------------------------------------------------------------------------------------------------------------

const ME: OwnIdentity = { recordedBy: "user-1", deviceLinkId: null };
const FIXTURE = "fx-testkit"; // makeEnvelope's fixture id
const version = builtinModules.find((m) => m.key === "badminton")!.version;
const badminton = resolveModuleClient("badminton", version);
const cfg = { ...(badminton.configSchema.parse(badminton.variants.bwf) as object), timed: true };
const lineups = defaultLineupPair(badminton.positions);

/** Start, then the rallies named (home "H", away "A"); `time` adds the Time after them. */
function ledger(winners: readonly string[], time: boolean): EventEnvelope[] {
  const events: EventEnvelope[] = [makeEnvelope(1, { type: "core.start", payload: {} })];
  for (const wonBy of winners) events.push(makeEnvelope(events.length + 1, { type: "badminton.rally", payload: { wonBy } }));
  if (time) events.push(makeEnvelope(events.length + 1, { type: "core.time_called", payload: {} }));
  return events;
}
const TO_15_12 = [...Array.from({ length: 12 }, () => ["H", "A"]).flat(), "H", "H", "H"];

const tick = () => new Promise<void>((r) => setTimeout(r, 0));
const confirmed: RealtimeConnector = {
  connect(params) {
    params.onStatus(true);
    return { unsubscribe() {} };
  },
};
const streamFetchFn = (async () => fakeResponse(200, { ok: true, data: { token: "t", channel: "c" } })) as unknown as typeof fetch;

function padTransport(append: (body: AppendEventBody) => Promise<AppendCallResult>, fetchState?: () => Promise<FixtureStateResult>): PadTransport {
  return {
    appendEvent: (_fixtureId, body) => append(body),
    listEventsSince: async () => [],
    getLastSeq: async () => {
      throw new Error("not used");
    },
    fetchState: fetchState ?? (async () => ({ status: "in_play", last_seq: 0, state: null, summary: null, outcome: null })),
  };
}

function mount(params: UsePadPipelineParams) {
  let latest!: UsePadPipelineResult;
  function Probe(props: { params: UsePadPipelineParams; onReady: (r: UsePadPipelineResult) => void }) {
    props.onReady(usePadPipeline(props.params));
    return null;
  }
  renderIsland(Probe, { params, onReady: (r) => (latest = r) });
  return {
    get current() {
      return latest;
    },
  };
}
const paramsOf = (transport: PadTransport, initialEvents: readonly EventEnvelope[]): UsePadPipelineParams => ({
  fixtureId: FIXTURE,
  module: badminton,
  cfg,
  lineups,
  identity: ME,
  transport,
  auth: { kind: "session" },
  streamFetchFn,
  streamConnector: confirmed,
  initialEvents,
});

describe("X-AM-11 the pad says a Time refusal by its reason (review I-3a, I-3b)", () => {
  it("X-AM-11 (a) another device's Time: the server's 422 reaches lastRejection with its reason and reads its own sentence", async () => {
    // The pad has not seen the other device's Time: its own fold admits the rally, and the server refuses it.
    const wire = refusing(TIME_CALLED_NOT_OFFERED, "time_called");
    const pad = mount(paramsOf(padTransport((body) => wire.appendEvent(FIXTURE, body)), ledger(TO_15_12, false)));
    await pad.current.submit("badminton.rally", { wonBy: "H" });
    await tick();
    expect(pad.current.lastRejection).toEqual({ code: TIME_CALLED_NOT_OFFERED, message: SERVER, reason: "time_called", lost: [{ type: "badminton.rally", payload: { wonBy: "H" } }] });
    let said = 0;
    for (const locale of LOCALES) {
      expect(refusalText(pad.current.lastRejection, msgIn(locale)), locale).toBe(TIME_CALLED_SAYS[locale]);
      said++;
    }
    expect(said).toBe(4);
    // Without the reason the reader would see the guard's sentence - the defect this pins.
    expect(refusalText({ code: TIME_CALLED_NOT_OFFERED, message: SERVER }, msgIn("en"))).toBe(UNNAMED_EN);
  });

  it("X-AM-11 (b) the pad's own fold refuses a rally after its Time with the engine's reason, before the request answers", async () => {
    const events = ledger(TO_15_12, true);
    // The engine's verdict on the same tap: ALREADY_DECIDED time_called_final.
    const next = makeEnvelope(events.length + 1, { type: "badminton.rally", payload: { wonBy: "H" } });
    let engine: unknown;
    try {
      foldMatchWithStoppage(badminton, cfg, lineups, [...events, next], { strictFromSeq: events.length + 1 });
    } catch (err) {
      engine = err;
    }
    expect(engine).toMatchObject({ code: "ALREADY_DECIDED", data: { reason: "time_called_final" } });
    // The request never answers here: what lastRejection holds is the pad's own fold's refusal.
    const pad = mount(paramsOf(padTransport(() => new Promise<AppendCallResult>(() => {})), events));
    expect(pad.current.facts.timeCall).toMatchObject({ home: 15, away: 12 });
    // Not awaited: the submit's drain waits on the request, which never answers.
    void pad.current.submit("badminton.rally", { wonBy: "H" });
    await tick();
    await tick();
    expect(pad.current.lastRejection).toMatchObject({ code: "ALREADY_DECIDED", reason: "time_called_final" });
    for (const locale of LOCALES) expect(refusalText(pad.current.lastRejection, msgIn(locale)), locale).toBe(TIME_CALLED_FINAL_SAYS[locale]);
    // The degraded fold keeps the Time (the last good fold's facts).
    expect(pad.current.facts.timeCall).toMatchObject({ home: 15, away: 12 });
  });
});

describe("X-AM-11 a server-wins override reads the stored Time (review I-3c)", () => {
  it("X-AM-11 the server's diverged state and time-called outcome give the pad the engine's Time and decided headline", async () => {
    // The server holds a rally this pad never saw and the Time after it: 16–13 on the server, 16–12 here after the pad's own rally.
    const server = ledger([...TO_15_12, "H", "A"], true);
    const fold = foldMatchWithStoppage(badminton, cfg, lineups, server, { strictFromSeq: server.length });
    const outcome = outcomeOf(badminton, foldedFactsOf(fold));
    expect(fold.timeCall).toMatchObject({ home: 16, away: 13 });
    expect(outcome).toEqual({ kind: "win", winner: "H", loser: "A", method: TIME_CALLED_METHOD });
    const ack: AppendCallResult = { kind: "ok", data: { seq: 29, state_summary: { seq: 29 }, outcome: null, status: "in_play" } };
    const pad = mount(
      paramsOf(
        padTransport(
          async () => ack,
          async () => ({ status: "completed", last_seq: server.length, state: fold.state, summary: null, outcome }),
        ),
        ledger(TO_15_12, false),
      ),
    );
    await pad.current.submit("badminton.rally", { wonBy: "H" });
    await tick();
    await tick();
    expect(pad.current.state).toEqual(fold.state); // the override is on screen (anti-vacuity: the branch under test ran)
    expect(pad.current.facts.timeCall).toEqual({ ...fold.timeCall!, eventId: "stored" });
    expect(pad.current.summary).toEqual(summaryOf(badminton, foldedFactsOf(fold)));
  });
});
