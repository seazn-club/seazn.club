// The other scorer's entry takes the number of this phone's goal, and the pad learns of it only by the refusal. From then on the pad is the one it would
// have been had the entry arrived in the ordinary way, before the tap: the board, the question that is open, what Undo takes back and what the server
// has. The real pad and the real engine, on both sides. For the three sports with a clock on the phone board, whose questions, cards and
// periods can be about the missing entry. Every sport's list and score after a lost race: two-devices.test.tsx.
import type { ReactElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { LineupPair } from "@seazn/engine/core";
import { builtinModules } from "@seazn/engine/sports";
import { propsOf, renderIsland, walk } from "@/components/__tests__/_hook-harness";
import enUi from "@/dictionaries/en/ui.json";
import { HOLD_MS } from "../../../queue";
import type { QueueStore } from "../../../queue-store";
import { lineupsFor } from "../../__tests__/_period-fold";
import { resolvePad } from "../../registry";
import { ActivityPanel, type ActivityPanelProps } from "../../activity";
import { sideWordsFrom, withSideWords } from "../../side-words";
import { numbered, say } from "../../skins/__tests__/_football-phone";
import type { Payload, Spec } from "./_ledger";
import { look } from "./_match-walk";
import { mount as mountPad, pass, takeDown } from "./_pad-rig";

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

afterEach(async () => {
  await takeDown();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const NAMES = { home: "Westbrook", away: "Eastfield" };
const WORDS = sideWordsFrom(NAMES);
const en = withSideWords(say(enUi), WORDS);
/** The clock stands at 4:00 of the first period, so an entry of either phone has the same time. Ice hockey's card takes no player off the ice, or a pad that
 *  has heard of it would write our goal down as a power play. */
const SPORTS = {
  football: { first: "H1", kind: {}, whistle: ["football.period", { phase: "HT" }], card: ["football.card", { by: "A", color: "yellow" }] },
  hockey: { first: "Q1", kind: { kind: "fg" }, whistle: ["hockey.period.advance", { to: "Q2" }], card: ["hockey.suspension.start", { by: "A", class: "green" }] },
  icehockey: { first: "P1", kind: {}, whistle: ["icehockey.period.advance", { to: "P2" }], card: ["icehockey.suspension.start", { by: "A", class: "misconduct" }] },
} as const;
type Sport = keyof typeof SPORTS;
const teams = (sport: Sport): { cfg: unknown; lineups: LineupPair; people: Record<string, string> } => {
  const found = builtinModules.find(({ key }) => key === sport)!;
  const cfg = found.configSchema.parse(Object.values(found.variants)[0]);
  const lineups = numbered(lineupsFor(found as never, cfg as never));
  return { cfg, lineups, people: Object.fromEntries([...lineups.home.slots, ...lineups.away.slots].map(({ personId }, i) => [personId, `Player ${i + 1}`])) };
};

const MISSING = ["a goal", "a card", "the end of the period", "a goal that is taken back", "their Undo of an entry this phone has seen"] as const;
type Missing = (typeof MISSING)[number];

/** Our goal, with what is done after it. `race`: the pad meets their entry by the refusal. Otherwise it is read before the tap. */
async function play(sport: Sport, missing: Missing, race: boolean, then: "nothing" | "Undo" | "the scorer is named") {
  const { first, kind, whistle, card } = SPORTS[sport];
  const time = { at: { period: first, elapsed: 240 } };
  const seen: Spec = [`${sport}.goal`, { by: "A", ...kind, ...time }];
  const { cfg, lineups, people } = teams(sport);
  const pad = await mountPad({
    sport, skin: resolvePad(sport, en)!, cfg, lineups, names: NAMES, sideWords: WORDS, personNames: people,
    opened: [["core.start"], [`${sport}.clock`, { running: false, ...time }], ...(missing.startsWith("their Undo") ? [seen] : [])],
  });
  const write = () => {
    const { server } = pad;
    if (missing === "a card") server.theirs(card[0], { ...card[1], person: lineups.away.slots[4]!.personId, ...time });
    else if (missing === "the end of the period") server.theirs(whistle[0], whistle[1]);
    else if (missing.startsWith("their Undo")) server.takeBack(server.rows.at(-1)!.id);
    else {
      const { id } = server.theirs(...(seen as [string, Payload]));
      if (missing === "a goal that is taken back") server.takeBack(id);
    }
  };
  let lost = 0;
  if (race) pad.server.refusing = () => (lost === 0 && (lost++, write()), false);
  else {
    write();
    await pad.refresh();
  }
  await pad.key("goal-home");
  await pass(400);
  if (sport === "hockey") {
    await pad.tap("data-choice-option-id", "fg");
    await pass(400);
  }
  // Beside another device a goal goes at its tap, with its question open.
  await pass(1_000);
  const asked = pad.sheet();
  const posts = pad.server.posts.length;
  if (then === "Undo") {
    if (asked !== null) await pad.outside();
    if (pad.fromHost().onUndo !== null) await pad.key("undo");
  } else if (then === "the scorer is named" && asked !== null) {
    await pad.tap("data-answer", sport === "football" ? lineups.home.slots[8]!.personId : "player-2");
    await pass(400);
    if (pad.sheet() !== null) await pad.outside();
  }
  // Less than the 15 s of a tick, and there is no signal in this rig: what is on the pad came by the refusal.
  await pass(HOLD_MS * 2);
  if (pad.sheet() !== null) await pad.outside();
  const now = { board: look(pad), asked, undo: pad.fromHost().onUndo !== null, said: pad.fromHost().refusal?.text ?? null };
  const standing = pad.server.standing();
  await pad.reloaded(HOLD_MS * 2);
  const reloaded = look(pad);
  const { rows } = pad.server;
  await takeDown();
  return { now, standing, reloaded, posts, lost, rows: rows.map(({ seq, type, voids_event_id }) => [seq, type, voids_event_id]) };
}

describe.each(Object.keys(SPORTS) as Sport[])("%s", (sport) => {
  it.each(MISSING.flatMap((missing) => (["nothing", "Undo", "the scorer is named"] as const).map((then) => ({ missing, then }))))(
    "$missing took the number of our goal, then $then",
    async ({ missing, then }) => {
      const raced = await play(sport, missing, true, then);
      // Undo is for what was entered since the page was loaded.
      const keys = (board: typeof raced.reloaded) => ({ ...board, keys: board.keys.map((key) => key.replace("undo (off)", "undo")) });
      expect(keys(raced.now.board), "what the page shows when it is loaded again").toEqual(keys(raced.reloaded));
      const ours = raced.standing.filter(({ type, payload }) => type === `${sport}.goal` && payload.by === "H");
      expect([raced.lost, raced.posts, raced.now.asked, raced.now.said], "rig: one try more, for the number that was lost").toEqual([1, 2, "Who scored?", null]);
      expect([ours.length, raced.now.undo]).toEqual(then === "Undo" ? [0, false] : [1, true]);
      expect(ours[0]?.payload[sport === "football" ? "scorer" : "person"] !== undefined, "the name went with it").toBe(then === "the scorer is named");
      // The goal belongs to the period it was tapped in, which a pad that has heard of its end does not offer any more.
      if (missing === "the end of the period") return;
      const heard = await play(sport, missing, false, then);
      expect(heard.posts).toBe(1);
      expect({ ...raced.now, standing: raced.standing, rows: raced.rows }).toEqual({ ...heard.now, standing: heard.standing, rows: heard.rows });
    },
  );
});

// The answer to an entry gives its row the server's id (`append-event.ts` makes one for every entry), so the row the scorer has just armed is another one to a
// list that knows it by its old id: Confirm went from under his finger, and nothing was voided.
it.each(Object.keys(SPORTS) as Sport[])("%s: a goal armed for Void in the Activity stays armed when its answer comes, and Confirm voids it", async (sport) => {
  const { first, kind } = SPORTS[sport];
  const { cfg, lineups, people } = teams(sport);
  const time = { at: { period: first, elapsed: 240 } };
  const pad = await mountPad({
    sport, skin: resolvePad(sport, en)!, cfg, lineups, names: NAMES, sideWords: WORDS, personNames: people,
    opened: [["core.start"], [`${sport}.clock`, { running: false, ...time }], [`${sport}.goal`, { by: "A", ...kind, ...time }]],
  });
  pad.server.answerMs = 3_000;
  await pad.key("goal-home");
  await pass(400);
  if (sport === "hockey") await pad.tap("data-choice-option-id", "fg");
  await pass(400);
  if (pad.sheet() !== null) await pad.outside();
  for (let i = 0; pad.server.posts.length === 0 && i < 100; i++) await pass(100);
  expect(pad.server.posts.map(({ type }) => type), "rig: the goal is on its way").toEqual([`${sport}.goal`]);

  const props = () => propsOf(pad.fromHost().activity(() => {}) as ReactElement) as unknown as ActivityPanelProps;
  const list = renderIsland(ActivityPanel, props());
  const newest = () => list.tree().find((e) => propsOf(e)["data-role"] === "v3-activity-row")!;
  const press = (role: string) => {
    const [key] = walk(newest()).filter((e) => propsOf(e)["data-role"] === role);
    expect(key, `${role} in the newest row`).toBeDefined();
    (propsOf(key!).onClick as () => void)();
  };
  const sentAs = propsOf(newest())["data-event-id"];
  press("v3-activity-void");
  await pass(3_100);
  list.rerender(props());
  const recordedAs = pad.server.rows.at(-1)!.id;
  expect([propsOf(newest())["data-event-id"], sentAs === recordedAs], "rig: the row has the server's id now, which is not the one it was armed by").toEqual([recordedAs, false]);
  press("v3-activity-void-confirm");
  await pass(HOLD_MS + 5_000);
  expect(pad.server.standing(), "our goal is taken back, and no other").toEqual([]);
  expect(pad.server.rows.at(-1)!.voids_event_id).toBe(recordedAs);
  list.unmount();
});
