// The time in an entry: the REAL host puts it in before the entry goes, on every route from a key. What is read here is what the server is sent, over a
// real match (`_pad-rig.tsx`). It replaces the check of the host's source text in clock.test.ts that no change of wording could survive.
import { afterEach, describe, expect, it, vi } from "vitest";
import { propsOf } from "@/components/__tests__/_hook-harness";
import enUi from "@/dictionaries/en/ui.json";
import type { QueueStore } from "../../queue-store";
import { PhonePad, type PhonePadProps } from "../phone/phone-pad";
import { mountHost, pass, takeDown } from "../phone/__tests__/_pad-rig";
import type { Payload } from "../phone/__tests__/_ledger";
import { resolvePad } from "../registry";
import { say } from "../skins/__tests__/_football-phone";
import { TileGrid } from "../tile-grid";
import type { SkinDefV3, TileSpec } from "../types";
import { footballCfg, lineupsFor } from "./_football-fold";

const screen = vi.hoisted((): { mode: "phone" | null } => ({ mode: null }));
vi.mock("../phone/use-phone-pad", () => ({ usePhonePad: () => screen.mode }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }));
vi.mock("../../queue-store", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../queue-store")>();
  const stores = new Map<string, QueueStore>();
  return { ...actual, indexedDbQueueStore: (name: string) => stores.get(name) ?? (stores.set(name, actual.memoryQueueStore()), stores.get(name)!) };
});
vi.mock("@/lib/supabase-browser", () => ({
  realtimeClient: () => ({
    realtime: { setAuth: async () => {} },
    channel: () => {
      const channel = { on: () => channel, subscribe: (status: (s: string) => void) => (status("SUBSCRIBED"), channel), unsubscribe: () => {} };
      return channel;
    },
  }),
}));
// The real fold, answered with the same object for the same events (pad-host-open-sheet.test.tsx says why).
vi.mock("../../module-client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../module-client")>();
  const seen = new Map<string, ReturnType<typeof actual.foldClientFacts>>();
  return {
    ...actual,
    foldClientFacts: (...args: Parameters<typeof actual.foldClientFacts>) => {
      const key = JSON.stringify([(args[0] as { key?: string }).key, args[1], args[2], args[3]]);
      if (!seen.has(key)) seen.set(key, actual.foldClientFacts(...args));
      return seen.get(key)!;
    },
  };
});

afterEach(async () => {
  await takeDown();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const GOAL = "football.goal";
const SECOND = { by: "A" };
/** The goal at home is asked about, and its question can record the other one without a question. Neither has a panel, so nothing waits. */
const skin: SkinDefV3 = {
  ...resolvePad("football", say(enUi))!,
  dock: () => null,
  phoneFollowUp: (type, _view, payload) =>
    type === GOAL && payload.by === "H" ? { id: "q", title: "Q", note: null, switches: [], groups: [], skip: "No", adds: { label: "The other", event: { type: GOAL, payload: SECOND }, asks: false } } : null,
};

const pad = async (mode: "phone" | null) => {
  screen.mode = mode;
  const cfg = footballCfg();
  const { host, server, refresh } = await mountHost({ skin, cfg, lineups: lineupsFor(cfg), names: { home: "Riverside", away: "Summit" } });
  await pass(400);
  const phone = () => propsOf(host.tree().find((e) => e.type === PhonePad)!) as unknown as PhonePadProps;
  const grid = () => propsOf(host.tree().find((e) => e.type === TileGrid)!) as unknown as { onAction: (action: TileSpec["action"]) => void };
  return {
    /** The other device's entry. */
    async theirs(type: string, payload: Payload) {
      server.theirs(type, payload);
      await refresh();
    },
    goal: () => (mode === "phone" ? phone() : grid()).onAction({ event: { type: GOAL, payload: { by: "H" } } }),
    addTheOther: () => phone().followUp!.onAdd(),
    sent: async () => (await pass(0), server.posts.map((post) => post.payload)),
  };
};
const kickOff = ["football.clock", { at: { period: "H1", elapsed: 0 }, running: true }] as const;
const at = (elapsed: number) => ({ at: { period: "H1", elapsed } });

describe.each([["the wide pad", null], ["the phone pad", "phone"]] as const)("the time in an entry: %s", (_name, mode) => {
  it("is the time of the press, and not that of the last draw", async () => {
    const own = await pad(mode);
    await own.theirs(...kickOff);
    await pass(61_000);
    vi.setSystemTime(Date.now() + 3_000); // the page is busy: no tick, no draw
    own.goal();
    expect(await own.sent()).toEqual([{ by: "H", ...at(64) }]);
  });

  it("is never before the last entry of a shared clock", async () => {
    const own = await pad(mode);
    await own.theirs(...kickOff);
    await pass(61_000);
    await own.theirs(GOAL, { by: "A", ...at(90) });
    own.goal();
    expect(await own.sent()).toEqual([{ by: "H", ...at(90) }]);
  });

  it("is not there before the clock was started", async () => {
    const own = await pad(mode);
    own.goal();
    await pass(20_000);
    expect(await own.sent()).toEqual([{ by: "H" }]);
  });
});

it("an entry that is recorded with nothing asked about it has the time of its own press", async () => {
  const own = await pad("phone");
  await own.theirs(...kickOff);
  await pass(60_000);
  own.goal();
  await pass(4_000);
  own.addTheOther();
  expect(await own.sent()).toEqual([{ by: "H", ...at(60) }, { ...SECOND, ...at(64) }]);
});
