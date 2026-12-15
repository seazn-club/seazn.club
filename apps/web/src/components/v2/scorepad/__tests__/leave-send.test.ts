// P0 (2026-12): what a page that is going away still sends (leave-send.ts). No sport: it moves queued writes, whatever they carry.
import { describe, expect, it } from "vitest";
import { createLeaveSends } from "../leave-send";
import { toRequestBody, type AppendCallResult, type AppendEventBody, type ScoringTransport } from "../pipeline";
import { memoryQueueStore } from "../queue-store";
import type { PendingEvent } from "../types";

const FIXTURE = "fx-1";
const ok: AppendCallResult = { kind: "ok", data: { seq: 1, state_summary: null, outcome: null, status: "in_play" } };
const down: AppendCallResult = { kind: "network-error", message: "page gone" };
const slow: AppendCallResult = { kind: "server-error", message: "deploying" };
const refused: AppendCallResult = { kind: "rejected", code: "INVALID_EVENT", message: "no" };
const conflict: AppendCallResult = { kind: "conflict", currentSeq: 0, message: "behind" };
const throttled: AppendCallResult = { kind: "throttled", message: "slow down", retryAfterMs: null };

function entry(key: string, held: boolean): PendingEvent {
  return {
    localId: `l-${key}`,
    idempotencyKey: key,
    type: "core.note",
    payload: { text: key },
    expectedSeq: 0,
    createdAt: "2026-12-13T12:00:00.000Z",
    attempts: 0,
    ...(held ? { heldUntil: 9e12 } : {}),
  };
}

function transportOf(answers: AppendCallResult[]) {
  const asked: AppendEventBody[] = [];
  const transport: ScoringTransport = {
    async appendEvent(_fixtureId, body) {
      asked.push(body);
      const next = answers[asked.length - 1];
      if (next === undefined) throw new Error(`no scripted answer for request #${asked.length}`);
      return next;
    },
    async listEventsSince() {
      return [];
    },
    async getLastSeq() {
      return 0;
    },
  };
  return { transport, asked };
}

async function queueOf(...entries: PendingEvent[]) {
  const store = memoryQueueStore();
  for (const e of entries) await store.put(e);
  return store;
}

describe("createLeaveSends — the held writes, asked for as the page goes", () => {
  it("asks for every held write inside the call, and for no write that is not held", async () => {
    const store = await queueOf(entry("plain", false), entry("held", true));
    const { transport, asked } = transportOf([ok]);
    createLeaveSends().send(transport, store, FIXTURE);
    expect(asked.map((b) => b.idempotency_key)).toEqual(["held"]);
    expect(asked[0]).toEqual(toRequestBody(entry("held", true)));
  });

  it("holds back a write with another bound behind it, so the pair is never split; a Correct still goes", async () => {
    const card = entry("card", true);
    const forfeit: PendingEvent = { ...entry("forfeit", false), dropWith: "card" };
    const correct: PendingEvent = { ...entry("correct", true), replaces: "wrong" };
    const itsVoid: PendingEvent = { ...entry("void", false), dropWith: "correct" };
    const store = await queueOf(card, forfeit, correct, itsVoid, entry("alone", true));
    const { transport, asked } = transportOf([ok, ok]);
    createLeaveSends().send(transport, store, FIXTURE);
    expect(asked.map((b) => b.idempotency_key).sort()).toEqual(["alone", "correct"]);
  });

  it("an empty queue, or a store that cannot be read without waiting, asks for nothing", async () => {
    const { transport, asked } = transportOf([]);
    createLeaveSends().send(transport, await queueOf(), FIXTURE);
    const blind = await queueOf(entry("held", true));
    delete blind.peekSync;
    createLeaveSends().send(transport, blind, FIXTURE);
    expect(asked).toEqual([]);
  });

  it.each([
    ["a success", ok],
    ["no answer", down],
    ["a 5xx (G4: the server answered, and failed)", slow],
  ])("%s is the write's answer: the drain that follows takes it and asks nothing", async (_name, answer) => {
    const store = await queueOf(entry("held", true));
    const { transport, asked } = transportOf([answer]);
    const sends = createLeaveSends();
    sends.send(transport, store, FIXTURE);
    sends.send(transport, store, FIXTURE);
    expect(await sends.through(transport).appendEvent(FIXTURE, toRequestBody(entry("held", true)))).toBe(answer);
    expect(asked).toHaveLength(1);
  });

  it.each([
    ["a refusal", refused],
    ["a conflict", conflict],
    ["a throttle", throttled],
  ])("%s was given to a write sent out of turn: the drain asks again, in turn", async (_name, early) => {
    const store = await queueOf(entry("held", true));
    const { transport, asked } = transportOf([early, ok]);
    const sends = createLeaveSends();
    sends.send(transport, store, FIXTURE);
    expect(await sends.through(transport).appendEvent(FIXTURE, toRequestBody(entry("held", true)))).toBe(ok);
    expect(asked).toHaveLength(2);
  });

  it("an answer is taken only once, and only by exactly the write it was asked for", async () => {
    const store = await queueOf(entry("held", true));
    const { transport, asked } = transportOf([ok, ok, ok]);
    const sends = createLeaveSends();
    sends.send(transport, store, FIXTURE);
    const through = sends.through(transport);
    const body = toRequestBody(entry("held", true));
    await through.appendEvent(FIXTURE, { ...body, expected_seq: 4 }); // re-aimed since: another write
    expect(asked).toHaveLength(2);
    await through.appendEvent(FIXTURE, body); // taken
    expect(asked).toHaveLength(2);
    await through.appendEvent(FIXTURE, body); // spent
    expect(asked).toHaveLength(3);
  });
});
