// P0 (2026-12): what a page that is going away still sends. A document being torn down gets no further answer from IndexedDB - measured in
// headless Chromium: on a navigation or a reload, a request made straight from `pagehide`, or a microtask after it, reaches the server, and
// one made after a single IndexedDB read never does. So the leave's drain (read the queue, release, write, send) sends nothing from such a
// page. What is held is requested here instead, from what the page itself wrote (`QueueStore.peekSync`), with no wait.
//
// The queue is not touched. A page that goes leaves the entry for its next mount, which sends it again under the same key, and the server
// answers that key from the ledger. A page that lives (frozen, or kept for Back) releases and drains as before, and the drain takes this
// request's answer instead of asking twice.
//
// A held write may go while earlier ones are still unanswered. Order is kept by its own `expected_seq` (the tip plus what was queued
// ahead of it): the server refuses a write whose slot is not yet next, and the drain sends it again in turn.
import { toRequestBody, type AppendCallResult, type ScoringTransport } from "./pipeline";
import type { QueueStore } from "./queue-store";

export interface LeaveSends {
  /** Ask for every held write now. Synchronous: each request is issued before this returns. */
  send(transport: ScoringTransport, store: QueueStore, fixtureId: string): void;
  /** The transport the drain sends through. */
  through(transport: ScoringTransport): ScoringTransport;
}

export function createLeaveSends(): LeaveSends {
  // Keyed by the whole request: the drain takes an answer only for exactly the write it would have made.
  const asked = new Map<string, Promise<AppendCallResult>>();
  return {
    send(transport, store, fixtureId) {
      const queued = store.peekSync?.() ?? [];
      // A write with another bound behind it (`dropWith`: the forfeit behind a sanction) must not land alone, or the match
      // stays live until this device reopens. Both wait for the next mount. A Correct (`replaces`) is one write on the server.
      const followed = new Set(queued.map((e) => e.dropWith));
      for (const entry of queued) {
        if (entry.heldUntil === undefined) continue;
        if (entry.replaces === undefined && followed.has(entry.idempotencyKey)) continue;
        const body = toRequestBody(entry);
        const write = JSON.stringify(body);
        if (!asked.has(write)) asked.set(write, transport.appendEvent(fixtureId, body));
      }
    },
    through(transport) {
      return {
        listEventsSince: (fixtureId, sinceSeq) => transport.listEventsSince(fixtureId, sinceSeq),
        getLastSeq: (fixtureId) => transport.getLastSeq(fixtureId),
        async appendEvent(fixtureId, body) {
          const write = JSON.stringify(body);
          const early = asked.get(write);
          if (early === undefined) return transport.appendEvent(fixtureId, body);
          asked.delete(write);
          const answer = await early;
          // A success, or no answer at all, is this write's answer. A refusal or a conflict was given to a write sent out of turn: ask
          // again, in turn.
          return answer.kind === "ok" || answer.kind === "network-error" || answer.kind === "server-error" ? answer : transport.appendEvent(fixtureId, body);
        },
      };
    },
  };
}
