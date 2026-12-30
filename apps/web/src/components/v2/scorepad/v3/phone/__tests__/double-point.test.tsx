// A quick double press on a half, through the REAL host and the real engine, in every sport whose board is two halves that take points. The first point
// of a match is the one to watch: it takes the answer given at Start with it, and the second press, a moment later, does not.
import { afterEach, expect, it, vi } from "vitest";
import type { LineupPair } from "@seazn/engine/core";
import { builtinModules } from "@seazn/engine/sports";
import enUi from "@/dictionaries/en/ui.json";
import type { QueueStore } from "../../../queue-store";
import { resolvePad } from "../../registry";
import { say } from "../../skins/__tests__/_football-phone";
import { serveSlot } from "../../skins/serve-pick";
import type { PhoneHalvesBoard } from "../types";
import type { Spec } from "./_ledger";
import { mount, pass, takeDown } from "./_pad-rig";

vi.mock("../use-phone-pad", () => ({ usePhonePad: () => "phone" }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }));
vi.mock("../../../queue-store", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../queue-store")>();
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
vi.mock("../../../module-client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../module-client")>();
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

const en = say(enUi);
afterEach(async () => {
  await takeDown();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const team = (entrantId: string, people: number): LineupPair["home"] => ({
  entrantId,
  slots: Array.from({ length: people }, (_, i) => ({ personId: `${entrantId}${i + 1}`, slot: "starting" as const, orderNo: i + 1, ...(people === 2 ? { pairOrder: i + 1 } : {}) })),
});
const START: Spec = ["core.start"];
/** The answer given at Start, which goes out with the first point. */
const AWAY_SERVES = { [serveSlot(1, 0, 0)]: "away" };
const MATCHES: readonly { name: string; sport: string; players: number; variant?: string; opened?: Spec[]; picks?: Record<string, string>; first: object }[] = [
  { name: "table tennis", sport: "tabletennis", players: 1, picks: AWAY_SERVES, first: { wonBy: "H", serving: "A" } },
  { name: "table tennis, pairs", sport: "tabletennis", players: 2, picks: AWAY_SERVES, first: { wonBy: "H", serving: "A" } },
  { name: "volleyball", sport: "volleyball", players: 6, picks: AWAY_SERVES, first: { wonBy: "H", serving: "A" } },
  { name: "beach volleyball", sport: "volleyball", players: 2, variant: "beach", picks: AWAY_SERVES, first: { wonBy: "H", serving: "A" } },
  { name: "badminton", sport: "badminton", players: 1, first: { wonBy: "H" } },
  { name: "badminton, pairs", sport: "badminton", players: 2, first: { wonBy: "H" } },
  // Its answer at Start is an entry of its own.
  { name: "tennis", sport: "tennis", players: 1, opened: [START, ["tennis.toss", { serving: "A" }]], first: { by: "H", server: "A1" } },
];

it.each(MATCHES)("$name: two quick presses on the first point are one point, and the next press is the next point", async ({ sport, players, variant, opened = [START], picks, first }) => {
  const engine = builtinModules.find(({ key }) => key === sport)!;
  const variants = engine.variants as Record<string, object>;
  for (const apart of [0, 100, 200]) {
    const pad = await mount({
      sport, skin: resolvePad(sport, en)!, cfg: engine.configSchema.parse(variant === undefined ? {} : variants[variant]), opened, picks,
      lineups: { home: team("H", players), away: team("A", players) }, names: { home: "Falcons", away: "Sharks" },
    });
    const press = () => pad.fromHost().onAction({ event: (pad.fromHost().spec!.board as PhoneHalvesBoard).halves[0]!.tap! });
    press();
    await pass(apart);
    press();
    await pass(400);
    expect(pad.fromHost().refusal?.text, `${apart} ms`).toBe("Pressed twice. Counted once.");
    press();
    await pass(12_000);
    expect(pad.server.standing(), `${apart} ms`).toEqual([{ type: expect.any(String), payload: expect.objectContaining(first) }, { type: expect.any(String), payload: expect.any(Object) }]);
    await takeDown();
  }
});
