// "1 entry is still saved on this device": the screen of a link that has ended says so when something waits in this browser, and only then. The screen is the
// real one of the scoring page, over the server's refusal, and the queue is filled by the queue's own `enqueue`. That a pad leaves its entry where this looks
// for it: two-devices.test.tsx, every sport, phone and wide. The page's own screen after a reload: page.dead-link.test.tsx.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { propsOf, renderIsland, textOf } from "@/components/__tests__/_hook-harness";
import { DeviceScorePad } from "@/components/v2/device-score-pad";
import type { SideInfo } from "@/components/v2/fixture-console";
import en from "@/dictionaries/en/ui.json";
import es from "@/dictionaries/es/ui.json";
import fr from "@/dictionaries/fr/ui.json";
import nl from "@/dictionaries/nl/ui.json";
import { ApiV1Error } from "@/lib/client-v1";
import { EntriesStillHere, type EntriesStillHereProps } from "../entries-still-here";
import { enqueue, markAcked } from "../queue";
import { indexedDbQueueStore, type QueueStore } from "../queue-store";
import type { PendingEvent } from "../types";

const screen = vi.hoisted(() => ({ mode: "phone" as "phone" | null, refusal: "" }));
vi.mock("../v3/phone/use-phone-pad", () => ({ usePhonePad: () => screen.mode }));
vi.mock("@/lib/client-v1", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/client-v1")>();
  return { ...actual, apiV1: vi.fn(async () => Promise.reject(new actual.ApiV1Error("raw", 401, screen.refusal))) };
});
vi.mock("../queue-store", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../queue-store")>();
  const stores = new Map<string, QueueStore>();
  return { ...actual, indexedDbQueueStore: (name: string) => stores.get(name) ?? (stores.set(name, actual.memoryQueueStore()), stores.get(name)!) };
});

const undo: (() => void)[] = [];
beforeEach(() => void vi.useFakeTimers());
afterEach(() => {
  for (const leave of undo.splice(0)) leave();
  vi.useRealTimers();
});

const ONE = "1 entry is still saved on this device. It will be sent when you open this match here again to score it, so nobody should enter it again.";
const TWO = "2 entries are still saved on this device. They will be sent when you open this match here again to score it, so nobody should enter them again.";
let n = 0;
/** The queue of a match, by the name it has in a scorer's browser. Typed, not read from the code: entries wait under it on real devices. */
const queueOf = (fixtureId: string) => indexedDbQueueStore(`scorepad-${fixtureId}`);
const entry = (key: string, over: Partial<PendingEvent> = {}): PendingEvent => ({ idempotencyKey: key, expectedSeq: 2, type: "generic.score", payload: { by: "H", points: 1 }, attempts: 1, createdAt: 0, ...over }) as PendingEvent;
const line = async (props: EntriesStillHereProps) => {
  const island = renderIsland(EntriesStillHere, props);
  undo.push(() => island.unmount());
  const said = () => textOf(island.tree()[0]) ?? "";
  await vi.advanceTimersByTimeAsync(900);
  expect(said(), "it does not speak before the pad that left is done").toBe("");
  await vi.advanceTimersByTimeAsync(100);
  return said;
};
const inWords = (d: typeof en) => ({ one: d["device.dead.waiting.one"], other: d["device.dead.waiting.other"] });

describe("the line", () => {
  it("nothing waits: nothing; then one, then two, and nothing once they are sent by another tab", async () => {
    const fixtureId = `fx-${++n}`;
    const said = await line({ fixtureId, ...inWords(en) });
    const queue = queueOf(fixtureId);
    const after = async () => (await vi.advanceTimersByTimeAsync(1_000), said());
    expect(said()).toBe("");
    await enqueue(queue, entry("a"));
    expect(await after()).toBe(ONE);
    await enqueue(queue, entry("b"));
    expect(await after()).toBe(TWO);
    await markAcked(queue, "a");
    await markAcked(queue, "b");
    expect(await after()).toBe("");
  });

  it("a change to an entry that waits too is one entry, as the pad counts it; and another match's entries are not this one's", async () => {
    const fixtureId = `fx-${++n}`;
    await enqueue(queueOf(fixtureId), entry("a"));
    await enqueue(queueOf(fixtureId), entry("b", { replaces: "a" }));
    await enqueue(queueOf(`fx-${++n}`), entry("c"));
    expect((await line({ fixtureId, ...inWords(en) }))()).toBe(ONE);
  });

  it.each(Object.entries({ en, es, fr, nl }))("%s: one and three, with the number and no placeholder", async (_locale, dictionary) => {
    const fixtureId = `fx-${++n}`;
    await enqueue(queueOf(fixtureId), entry("a"));
    const said = await line({ fixtureId, ...inWords(dictionary as typeof en) });
    const one = said();
    for (const key of ["b", "c"]) await enqueue(queueOf(fixtureId), entry(key));
    await vi.advanceTimersByTimeAsync(1_000);
    expect([one.startsWith("1 "), said().startsWith("3 "), one === said(), /[{}]/.test(one + said())]).toEqual([true, true, false, false]);
  });
});

describe("the screen of a link that has ended", () => {
  const side = (id: string): SideInfo => ({ id, name: id, members: [], lineup: [] });
  /** The page's pad, whose own request (*Void my last entry*) is refused with this code. */
  const ended = async (fixtureId: string, code: string) => {
    screen.refusal = code;
    const at = "2026-12-29T10:00:00.000Z";
    const island = renderIsland(DeviceScorePad, {
      token: "dl_secret", deviceLinkId: "me", home: side("H"), away: side("A"),
      fixture: { id: fixtureId, round_no: 1, venue: null, court_label: null, competition_name: "Cup", division_name: "Open" },
      sport: { key: "generic", config: {}, scorerLabel: "Umpire", positionGroups: [], roles: [], lineupSize: 1, benchMax: 0 },
      initialState: { status: "in_play", last_seq: 2, summary: null, state: {}, outcome: null },
      initialEvents: [{ id: "e2", seq: 2, type: "generic.score", payload: { by: "H", points: 1 }, recorded_at: at, voids_event_id: null, device_link_id: "me" }],
    });
    undo.push(() => island.unmount());
    const named = (id: string) => island.tree().find((el) => propsOf(el)["data-testid"] === id);
    expect(named("scan-dead-link"), "premise: a live link").toBeUndefined();
    (propsOf(named("device-void-mine")!).onClick as () => void)();
    await vi.advanceTimersByTimeAsync(0);
    expect(named("scan-dead-link"), "premise: the screen").toBeDefined();
    return island.tree().find((el) => el.type === EntriesStillHere)?.props as EntriesStillHereProps | undefined;
  };

  it.each((["phone", null] as const).flatMap((mode) => ["LINK_REVOKED", "LINK_EXPIRED", "LINK_INVALID", "UNAUTHENTICATED"].map((code) => ({ mode, on: mode ?? "wide", code }))))(
    "$code, $on: it says what waits for this match, without the link's secret, and nothing when nothing waits",
    async ({ mode, code }) => {
      screen.mode = mode;
      const [waits, sent] = [`fx-${++n}`, `fx-${++n}`];
      await enqueue(queueOf(waits), entry("a"));
      const props = await ended(waits, code);
      expect(props, "the line is on it").toBeDefined();
      expect((await line(props!))()).toBe(ONE);
      expect(JSON.stringify(props)).not.toContain("dl_secret");
      expect((await line((await ended(sent, code))!))()).toBe("");
    },
  );
  it("premise: the refusal is the server's", () => expect(new ApiV1Error("raw", 401, "LINK_REVOKED").code).toBe("LINK_REVOKED"));
});
