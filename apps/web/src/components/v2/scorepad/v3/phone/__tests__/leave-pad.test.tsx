// The way out of the phone pad and back in, on every sport that has one, through the real host: what was open to be read is closed, and what the pad
// asks is still asked. A shoot-out's questions are in kicks-board.test.tsx.
import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { builtinModules } from "@seazn/engine/sports";
import enUi from "@/dictionaries/en/ui.json";
import { resolveModuleClient } from "../../../module-client";
import type { QueueStore } from "../../../queue-store";
import { ballSeq, cricketLineups } from "../../__tests__/_cricket-fold";
import { footballCfg, lineupsFor } from "../../__tests__/_football-fold";
import { ActivityPanel, type ActivityPanelProps } from "../../activity";
import { resolvePad } from "../../registry";
import { say } from "../../skins/__tests__/_football-phone";
import { MORE_SHEET_KEY } from "../../types";
import type { Spec } from "./_ledger";
import { mount, pass, takeDown, type Match } from "./_pad-rig";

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

const names = { home: "Westbrook FC", away: "Harbour Town" };
const cfgOf = (sport: string, cfg: unknown = {}) => resolveModuleClient(sport, builtinModules.find((m) => m.key === sport)!.version).configSchema.parse(cfg);
const player = (id: string) => ({ entrantId: id, slots: [{ personId: `${id}-p1`, slot: "starting" as const, orderNo: 1 }] });
/** Past the questions a match begins with. */
const BALL = ballSeq()("cricket.ball", { striker: "H-1", nonStriker: "H-2", bowler: "A-11" }) as Spec;
const MATCHES = {
  football: { sport: "football", skin: resolvePad("football", en)!, cfg: footballCfg(), lineups: lineupsFor(footballCfg()), names },
  cricket: { sport: "cricket", skin: resolvePad("cricket", en)!, cfg: cfgOf("cricket"), lineups: cricketLineups(), names, opened: [["core.start"], BALL] },
  badminton: { sport: "badminton", skin: resolvePad("badminton", en)!, cfg: cfgOf("badminton"), lineups: { home: player("H"), away: player("A") }, names },
} satisfies Record<string, Match>;

describe.each(Object.keys(MATCHES) as (keyof typeof MATCHES)[])("%s: out of the pad and in again", (sport) => {
  it("More, the match details and the activity list are closed", async () => {
    const pad = await mount(MATCHES[sport]);
    const ways = [
      ["the match details", () => pad.bar("onDetails")],
      ["the activity list", () => pad.bar("onActivity")],
      // As its key does it. Singles in badminton has nothing in More, and no key.
      ["More", async () => (pad.fromHost().onOpenSheet(MORE_SHEET_KEY), pass(400))],
    ] as const;
    for (const [name, open] of ways) {
      await open();
      expect(pad.sheet(), `rig: ${name} is open`).not.toBeNull();
      await pad.away(5_000);
      expect(pad.sheet(), name).toBeNull();
    }
  });
});

it("a question that opened by itself, and one a key opened, are still there", async () => {
  const pad = await mount(MATCHES.football);
  await pad.key("goal-home");
  await pass(400);
  await pad.away(30_000);
  expect(pad.sheet()).toBe("Who scored?");
  await pad.tap("data-role", "phone-follow-up-skip");
  await pass(400);
  await pad.key("yellow-home");
  await pass(400);
  const who = pad.sheet();
  expect(who).toContain("Westbrook FC");
  await pad.away(5_000);
  expect(pad.sheet()).toBe(who);
  await pad.tap("data-candidate-id", "H-p4");
  await pass(400);
  expect(pad.server.standing().map(({ type }) => type)).toEqual(["football.goal"]);
  expect(pad.sheet(), "and is answered as ever").toBe("What was the offence?");
});

// Then the sheet knows that more lies below, and fades there (phone-sheet.test.tsx).
it("the activity list is as long as it is: the sheet scrolls it, over a Close that stays; on the match page the list scrolls by itself", async () => {
  const listOf = (html: string) => /<ul id="v3-activity-list" class="([^"]*)"/.exec(html)![1]!;
  const pad = await mount(MATCHES.football);
  await pad.bar("onActivity");
  const [box, ...others] = [...pad.html().split('data-role="phone-sheet"')[1]!.matchAll(/<div[^>]*overflow-y-auto[^>]*>/g)].map(([tag]) => tag);
  expect(others, "one box scrolls").toEqual([]);
  // A list in which nothing can be pressed is scrolled with the keyboard all the same.
  for (const part of ['role="group"', 'aria-label="Activity"', 'tabindex="0"']) expect(box).toContain(part);
  expect(listOf(pad.html())).not.toMatch(/overflow|max-h/);
  expect(pad.html().split("</ul>")[1]).toMatch(/^<\/section><\/div><div class="phone-foot[^"]*"><button[^>]*>Close</);
  const { props } = pad.fromHost().activity(() => {}) as ReactElement<ActivityPanelProps>;
  expect(listOf(renderToStaticMarkup(<ActivityPanel {...props} titled />))).toBe("max-h-96 divide-y divide-slate-100 overflow-y-auto overscroll-contain");
});
