// "Take back" stands beside the line of the newest entry, so that is the entry it takes back, also while a point before it still waits for the answer to
// its question. Through the REAL host of the wide pad, over a real match; what is read is what the server has (`phone/__tests__/_ledger.ts`).
// Volleyball stands for every pad with a question after a point: the rule is the host's and asks no sport.
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { LineupPair } from "@seazn/engine/core";
import { volleyball } from "@seazn/engine/sports/setbased";
import enUi from "@/dictionaries/en/ui.json";
import { propsOf } from "@/components/__tests__/_hook-harness";
import type { QueueStore } from "../../queue-store";
import { all, mountHost, pass, plain, takeDown } from "../phone/__tests__/_pad-rig";
import { resolvePad } from "../registry";
import { say } from "../skins/__tests__/_football-phone";
import { TileGrid } from "../tile-grid";
import type { TileSpec } from "../types";

vi.mock("../phone/use-phone-pad", () => ({ usePhonePad: () => null }));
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

const six = (entrantId: string): LineupPair["home"] => ({ entrantId, slots: ["S", "OH", "MB", "OPP", "OH", "MB"].map((positionKey, i) => ({ personId: `${entrantId}${i + 1}`, slot: "starting", orderNo: i + 1, squadNumber: i + 1, positionKey })) });
const POINT = { type: "volleyball.rally", payload: { wonBy: "H", serving: "H" } };
const TIME_OUT = { type: "volleyball.timeout", payload: { by: "A" } };

const open = async () => {
  const { host, server } = await mountHost({
    sport: "volleyball",
    skin: resolvePad("volleyball", say(enUi))!,
    cfg: volleyball.configSchema.parse({}),
    lineups: { home: six("H"), away: six("A") },
    names: { home: "Falcons", away: "Harbour Sharks" },
  });
  await pass(400);
  const line = () => plain(all(renderToStaticMarkup(host.tree()[0]!), "data-role", "v3-ribbon")[0]?.inside ?? "");
  return {
    server,
    line,
    send: async (event: { type: string; payload: Record<string, unknown> }) => {
      (propsOf(host.tree().find((e) => e.type === TileGrid)!).onAction as (action: TileSpec["action"]) => void)({ event });
      await pass(600);
    },
    takeBack: async () => {
      (propsOf(host.tree().find((e) => propsOf(e)["data-role"] === "v3-ribbon-undo")!).onClick as () => void)();
      await pass(600);
    },
  };
};

describe("Take back beside the newest entry", () => {
  it("a time-out right after a point: the time-out goes and the point stays", async () => {
    const pad = await open();
    await pad.send(POINT);
    await pad.send(TIME_OUT);
    expect([pad.line(), pad.server.standing()], "the point waits for its answer, and the time-out behind it").toEqual([expect.stringMatching(/^Time-out recorded.*Take back$/), []]);
    await pad.takeBack();
    await pass(12_000);
    expect(pad.server.standing()).toEqual([POINT]);
  });

  it("the point alone is dropped before it is sent, as ever", async () => {
    const pad = await open();
    await pad.send(POINT);
    await pad.takeBack();
    await pass(12_000);
    expect([pad.server.posts, pad.server.standing()]).toEqual([[], []]);
  });
});
