// Two devices score one match, and this one's entry loses its number twice in one pass because the other writes in between, both times. It has to go by
// itself, once, with nobody touching the pad (2026-12-28: it stayed on the phone as "1 waiting" until the next tap). The REAL host of every sport in
// the registry, over the real queue and transport, and a ledger that takes an entry only at its own number and only if the engine does (`_ledger.ts`).
// The pauses, and what ends them, are in use-pad-pipeline.test.tsx.
import { afterEach, describe, expect, it, vi } from "vitest";
import type { EventEnvelope } from "@seazn/engine/core";
import { builtinModules } from "@seazn/engine/sports";
import { propsOf, renderIsland } from "@/components/__tests__/_hook-harness";
import type { SideInfo } from "@/components/v2/fixture-console";
import { messages, type MessageKey } from "@/lib/messages";
import { t as tRuntime } from "@/lib/i18n-runtime";
import { resolveModuleClient } from "../../module-client";
import type { QueueStore } from "../../queue-store";
import { lineupPairFrom, personNamesFrom } from "../../registry";
import { deviceLinkTransport, sessionTransport } from "../../transport";
import { PadHostV3, type PadHostV3Props } from "../pad-host";
import { envelopeOf, ledger } from "../phone/__tests__/_ledger";
import { PhonePad } from "../phone/phone-pad";
import { resolvePad } from "../registry";
import { TileGrid } from "../tile-grid";
import type { TileSpec } from "../types";

const screen = vi.hoisted(() => ({ mode: "wide" as "phone" | "wide" }));
vi.mock("../phone/use-phone-pad", () => ({ usePhonePad: () => screen.mode }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }));
vi.mock("../../queue-store", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../queue-store")>();
  const stores = new Map<string, QueueStore>();
  return { ...actual, indexedDbQueueStore: (name: string) => stores.get(name) ?? (stores.set(name, actual.memoryQueueStore()), stores.get(name)!) };
});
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

let unmount: (() => void) | null = null;
afterEach(async () => {
  if (unmount === null) return;
  unmount();
  unmount = null;
  await vi.advanceTimersByTimeAsync(5_000); // what is still being answered
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const side = (id: string, p: string): SideInfo => {
  const members = Array.from({ length: 11 }, (_, i) => ({ person_id: `${id}-${i + 1}`, full_name: `${p} ${i + 1}` }));
  return { id, name: p, members, lineup: members.map((m, i) => ({ ...m, slot: "starting", order_no: i + 1, roles: [], position_key: null })) } as unknown as SideInfo;
};
const SIDES = [side("H", "Riverside"), side("A", "Summit")] as const;
const en = (key: string, params?: Record<string, string | number>) => tRuntime(messages, key as MessageKey, params);
const DOORS = {
  "a device link": { identity: { recordedBy: null, deviceLinkId: "dl-1" }, auth: { kind: "device_link", token: "dl_secret" }, over: (fetchFn: typeof fetch) => deviceLinkTransport("dl_secret", { fetchFn }) },
  "a session": { identity: { recordedBy: "user-1", deviceLinkId: null }, auth: { kind: "session" }, over: (fetchFn: typeof fetch) => sessionTransport({ fetchFn }) },
} as const;
type Door = keyof typeof DOORS;

let n = 0;
function mount(sport: string, layout: "wide" | "phone", door: Door) {
  screen.mode = layout;
  vi.useFakeTimers();
  vi.stubGlobal("window", Object.assign(new EventTarget(), { event: undefined }));
  vi.stubGlobal("document", Object.assign(new EventTarget(), { activeElement: null, visibilityState: "visible", querySelectorAll: () => [] }));
  vi.stubGlobal("fetch", async () => new Response(JSON.stringify({ ok: false, error: { code: "FORBIDDEN", message: "plan" } }), { status: 403 })); // no channel: it polls
  const found = builtinModules.find((m) => m.key === sport)!;
  const engine = resolveModuleClient(sport, found.version);
  const cfg = engine.configSchema.parse(sport === "generic" ? { resultMode: "score", allowDraws: true, points: { w: 3, d: 1, l: 0 }, progressScore: true } : Object.values(found.variants)[0]);
  const lineups = lineupPairFrom(...SIDES);
  const server = ledger(engine, cfg, lineups, [["core.start"]]);
  const { identity, auth, over } = DOORS[door];
  const props: PadHostV3Props = {
    module: engine, cfg, stageKind: null, canOrganise: door === "a session", entrantNames: { home: "Riverside", away: "Summit" }, sideWords: {}, fixtureId: "fx-1", lineups,
    identity, transport: over(server.fetchFn), entitlements: {}, initialEvents: server.rows.map(envelopeOf) as EventEnvelope[], queueDbName: `two-devices-${++n}`,
    skin: resolvePad(sport, en), auth, personNames: personNamesFrom(...SIDES), phone: { open: true, onBack: () => {} },
  };
  const host = renderIsland<PadHostV3Props>(PadHostV3, props);
  unmount = () => host.unmount();
  const pad = () => propsOf((host.tree().find((e) => e.type === (layout === "wide" ? TileGrid : PhonePad)))!) as unknown as { tiles: readonly TileSpec[]; onAction: (action: TileSpec["action"]) => void };
  return { server, pad };
}

/** One entry of each sport as the scorer makes it, in its first minute: a whole one, so that no question stands before it. */
const ENTRIES: Record<string, { type: string; payload: Record<string, unknown> }> = {
  football: { type: "football.goal", payload: { by: "H" } },
  cricket: { type: "cricket.ball", payload: { over: 0, ballInOver: 1, striker: "H-1", nonStriker: "H-2", bowler: "A-11", runs: { bat: 1 } } },
  boardgame: { type: "boardgame.result", payload: { winner: "H", method: "checkmate" } },
  carrom: { type: "carrom.board.summary", payload: { winner: "H", opponentCoinsLeft: 4 } },
  generic: { type: "generic.score", payload: { by: "H", points: 1 } },
  volleyball: { type: "volleyball.rally", payload: { wonBy: "H", serving: "H" } },
  badminton: { type: "badminton.rally", payload: { wonBy: "H" } },
  tabletennis: { type: "tabletennis.rally", payload: { wonBy: "H", serving: "H" } },
  tennis: { type: "tennis.point", payload: { by: "H" } },
  icehockey: { type: "icehockey.goal", payload: { by: "H" } },
  hockey: { type: "hockey.goal", payload: { by: "H", kind: "fg" } },
};
const PHONES = builtinModules.map(({ key }) => key).filter((key) => resolvePad(key, en).phoneBoard !== undefined);
const CASES = (["wide", "phone"] as const).flatMap((layout) => (layout === "wide" ? builtinModules.map(({ key }) => key) : PHONES).flatMap((sport) => (Object.keys(DOORS) as Door[]).map((door) => ({ sport, layout, door }))));

describe("an entry outrun twice in one pass goes by itself", () => {
  it("covers every sport of the registry, and the phone boards there are", () => {
    expect([Object.keys(ENTRIES).sort(), PHONES.length > 2]).toEqual([builtinModules.map(({ key }) => key).sort(), true]);
  });

  it.each(CASES)("$sport, $layout, over $door", async ({ sport, layout, door }) => {
    const { server, pad } = mount(sport, layout, door);
    await vi.advanceTimersByTimeAsync(0);
    let outrun = 0;
    server.refusing = () => {
      if (outrun < 2) server.theirs("core.note", { text: `theirs ${++outrun}` });
      return false;
    };
    const { type, payload } = ENTRIES[sport]!;
    pad().onAction({ event: { type, payload } });
    // Until it is sent, longer than any hold; then ten minutes with nobody at the pad.
    for (let waited = 0; server.posts.length === 0 && waited < 60_000; waited += 100) await vi.advanceTimersByTimeAsync(100);
    expect([outrun, server.posts.length], "rig: it was sent, and outrun twice").toEqual([2, 2]);
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(server.rows.filter((row) => row.type === type).map((row) => row.idempotency_key), "recorded, and once").toEqual([server.posts[0]!.idempotency_key]);
    expect(server.posts.length, "by one request more").toBe(3);
  });
});
