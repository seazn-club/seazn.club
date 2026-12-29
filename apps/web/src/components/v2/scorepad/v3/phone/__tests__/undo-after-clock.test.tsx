// Undo takes back what the last line names, and the entry before it stands. The entry before can still be on hold here: a goal waits for its scorer for
// ten seconds, and the clock has its own way to the server, which knows nothing of that. The real host of each sport that has a clock on the phone,
// over the real engine on both sides, and the server refuses what the rules refuse (`_ledger.ts`).
import { afterEach, describe, expect, it, vi } from "vitest";
import { propsOf } from "@/components/__tests__/_hook-harness";
import enUi from "@/dictionaries/en/ui.json";
import { HOLD_MS } from "../../../queue";
import type { QueueStore } from "../../../queue-store";
import { footballCfg, lineupsFor } from "../../__tests__/_football-fold";
import { hockey, lineupsFor as periodLineups, shootoutCfgOf } from "../../__tests__/_period-fold";
import { DetailDock } from "../../detail-dock";
import { PadClockBar } from "../../pad-host";
import { resolvePad } from "../../registry";
import { NO_LINEUP, numbered, say } from "../../skins/__tests__/_football-phone";
import { IIHF, TEAMS as ICE_TEAMS, skinOf } from "../../skins/__tests__/_ice-phone";
import { TileGrid } from "../../tile-grid";
import type { TileSpec } from "../../types";
import { all, keyIn, mount as mountPad, mountHost, pass, plain, takeDown, type Match } from "./_pad-rig";

const screen = vi.hoisted((): { mode: "phone" | null; writeMs: number } => ({ mode: "phone", writeMs: 0 }));
vi.mock("../use-phone-pad", () => ({ usePhonePad: () => screen.mode }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }));
vi.mock("../../../queue-store", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../queue-store")>();
  const stores = new Map<string, QueueStore>();
  const slow = (store: QueueStore): QueueStore => {
    const wait = () => (screen.writeMs === 0 ? Promise.resolve() : new Promise<void>((resolve) => setTimeout(resolve, screen.writeMs)));
    return { ...store, put: async (entry) => (await wait(), store.put(entry)), delete: async (id) => (await wait(), store.delete(id)) };
  };
  return { ...actual, indexedDbQueueStore: (name: string) => stores.get(name) ?? (stores.set(name, slow(actual.memoryQueueStore())), stores.get(name)!) };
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
  screen.writeMs = 0;
  await takeDown();
  screen.mode = "phone";
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const mountOn = async (match: Match) => {
  const pad = await mountPad(match);
  return {
    ...pad,
    said: () => plain(pad.html().match(/<p aria-live="polite"[^>]*>([\s\S]*?)<\/p>/)![1]!),
    scores: () => all(pad.html(), "data-role", "phone-score").map(({ text }) => text),
    clockKey: () => keyIn(pad.html(), "clock").text,
    refusal: () => pad.fromHost().refusal?.text ?? null,
    dismiss: () => pad.fromHost().refusal!.onDismiss(),
    async choose(attribute: string, value: string) {
      await pad.tap(attribute, value);
      await pass(400);
    },
    async open(key: string) {
      await pad.key(key);
      await pass(400);
    },
  };
};
type Pad = Awaited<ReturnType<typeof mountOn>>;

interface Sport {
  key: string;
  period: string;
  match: Match;
  /** The step of *Correct the clock* that goes on from the last entry, and not back before it. */
  forward: string;
  /** To Westbrook, and its question is closed again. A goal of a team without a line-up asks nothing. */
  goal: (pad: Pad) => Promise<void>;
  card: (pad: Pad) => Promise<void>;
  types: { goal: string; card: string };
}
const NAMES = { home: "Westbrook", away: "Eastfield" };
const FOOTBALL: Sport = {
  key: "football",
  period: "H1",
  match: { sport: "football", skin: resolvePad("football", en)!, cfg: footballCfg(), lineups: numbered(lineupsFor(footballCfg())), names: NAMES },
  forward: "10",
  goal: (pad) => pad.open("goal-home"),
  card: async (pad) => (await pad.open("yellow-home"), pad.choose("data-candidate-id", "H-p8")),
  types: { goal: "football.goal", card: "football.card" },
};
const HOCKEY_CFG = shootoutCfgOf(hockey as never).cfg;
const HOCKEY: Sport = {
  key: "hockey",
  period: "Q1",
  match: { sport: "hockey", skin: resolvePad("hockey", en)!, cfg: HOCKEY_CFG, lineups: numbered(periodLineups(hockey as never, HOCKEY_CFG)), names: NAMES },
  forward: "10",
  goal: async (pad) => (await pad.open("goal-home"), pad.choose("data-choice-option-id", "fg")),
  card: async (pad) => (await pad.open("card-home"), await pad.choose("data-choice-option-id", "green"), pad.choose("data-candidate-id", "H-p8")),
  types: { goal: "hockey.goal", card: "hockey.suspension.start" },
};
/** Its clock counts down. */
const ICE: Sport = {
  key: "icehockey",
  period: "P1",
  match: { sport: "icehockey", skin: skinOf(), cfg: IIHF, lineups: ICE_TEAMS, names: NAMES },
  forward: "-10",
  goal: (pad) => pad.open("goal-home"),
  card: async (pad) => (await pad.open("card-home"), pad.choose("data-choice-option-id", "minor")),
  types: { goal: "icehockey.goal", card: "icehockey.suspension.start" },
};

/** One minute into the match. `beside`: the other device has the clock. */
const oneMinuteIn = async ({ key, period, match }: Sport, { running = true, beside = false, lineups = match.lineups }: { running?: boolean; beside?: boolean; lineups?: Match["lineups"] } = {}) => {
  const pad = await mountOn({ ...match, lineups });
  const theirs = async (run: boolean, elapsed: number) => {
    pad.server.theirs(`${key}.clock`, { running: run, at: { period, elapsed } });
    await pad.refresh();
  };
  if (beside) await theirs(true, 0);
  else await pad.key("clock");
  await pass(60_000);
  if (!running) await (beside ? theirs(false, 60) : pad.key("clock"));
  await pass(1_000);
  const opened = pad.server.standing().length;
  return {
    ...pad,
    /** What counts on the server since then. */
    since: () => pad.server.standing().slice(opened).map(({ type }) => type),
    look: () => ({ scores: pad.scores(), clock: pad.clockKey(), face: running ? null : pad.face() }),
  };
};
type Own = Awaited<ReturnType<typeof oneMinuteIn>>;
const leaveOpenQuestion = async (pad: Own) => {
  if (pad.sheet() !== null) await pad.outside();
  expect(pad.sheet(), "rig: nothing is open").toBeNull();
};
const correct = async (pad: Own, step: string) => {
  await pad.open("more");
  await pad.choose("data-more", "clock");
  await pad.tap("data-step", step);
  await pad.tap("data-role", "phone-clock-done");
};

describe.each([FOOTBALL, HOCKEY, ICE])("an entry, a press on the clock, Undo and Undo again: $key", (sport) => {
  const ROWS = (["a goal", "a card", "a goal of a team without a line-up"] as const).flatMap((what) =>
    ([["Pause", true], ["Start", false], ["Correct the clock", false]] as const).flatMap(([press, running]) => ([["alone", false], ["beside another device", true]] as const).map(([where, beside]) => ({ what, press, running, where, beside }))),
  );
  it.each(ROWS)("$what, then $press, $where", async ({ what, press, running, beside }) => {
    const pad = await oneMinuteIn(sport, { running, beside, ...(what.endsWith("line-up") ? { lineups: NO_LINEUP } : {}) });
    const start = pad.look();
    const type = what === "a card" ? sport.types.card : sport.types.goal;
    await sport[what === "a card" ? "card" : "goal"](pad);
    await leaveOpenQuestion(pad);
    const before = pad.look();
    expect(before.scores, "rig").toEqual([what === "a card" ? "0" : "1", "0"]);
    if (!beside) expect(pad.since(), "rig: it is still on hold").toEqual([]);

    if (press === "Correct the clock") await correct(pad, sport.forward);
    else await pad.key("clock");
    expect([pad.said(), pad.look()], "rig: the last line is about the clock").toEqual(["Clock updated", expect.not.objectContaining(before)]);
    await pass(300);
    await pad.key("undo");
    expect(pad.look()).toEqual(before);
    await pass(HOLD_MS * 2);
    expect([pad.look(), pad.since(), pad.refusal()]).toEqual([before, [type], null]);

    await pad.key("undo");
    expect(pad.look()).toEqual(start);
    await pass(HOLD_MS * 2);
    expect([pad.look(), pad.since(), pad.refusal()]).toEqual([start, [], null]);
  });
});

describe("the same rule for everything that goes out behind an entry on hold", () => {
  const goalOnHold = async (over: Parameters<typeof oneMinuteIn>[1] = { lineups: NO_LINEUP }) => {
    const pad = await oneMinuteIn(FOOTBALL, over);
    await FOOTBALL.goal(pad);
    await leaveOpenQuestion(pad);
    expect([pad.scores(), pad.since(), pad.has("data-role", "phone-add-detail")], "rig: it is on hold").toEqual([["1", "0"], [], true]);
    return pad;
  };
  const GOAL = "football.goal";

  it("the press on the clock is sent at once, with the goal before it, and Add detail goes: an answer would come behind the clock", async () => {
    const pad = await goalOnHold();
    await pad.key("clock");
    expect([pad.since(), pad.has("data-role", "phone-add-detail")]).toEqual([[GOAL, "football.clock"], false]);
  });

  it("the server refuses the press: the goal stands, the last line is about it again, and Undo takes it", async () => {
    const pad = await goalOnHold();
    const [before, line] = [pad.look(), pad.said()];
    pad.server.refusing = ({ type }) => type === "football.clock";
    await pad.key("clock");
    await pass(400);
    expect([pad.since(), pad.scores(), pad.refusal()]).toEqual([[GOAL], ["1", "0"], expect.any(String)]);
    pad.server.refusing = false;
    pad.dismiss();
    await pass(0);
    expect([pad.said(), pad.look()]).toEqual([line, before]);
    await pad.key("undo");
    await pass(HOLD_MS * 2);
    expect([pad.since(), pad.scores()]).toEqual([[], ["0", "0"]]);
  });

  it("the end of the half: Undo takes that back, and the goal stands", async () => {
    const pad = await goalOnHold();
    await pad.open("period-end");
    await pad.confirm();
    expect(pad.said(), "rig").not.toContain("Goal");
    await pass(300);
    await pad.key("undo");
    await pass(HOLD_MS * 2);
    expect([pad.since(), pad.scores()]).toEqual([[GOAL], ["1", "0"]]);
  });

  it("a name given after the goal was sent, then the clock: the goal keeps the name, and the next Undo takes it whole", async () => {
    const pad = await oneMinuteIn(FOOTBALL);
    await FOOTBALL.goal(pad);
    await pass(HOLD_MS);
    expect([pad.sheet(), pad.since()], "rig: it was sent with its question open").toEqual(["Who scored?", [GOAL]]);
    await pad.choose("data-answer", "H-p8");
    await pad.outside();
    await pad.key("clock");
    await pass(300);
    await pad.key("undo");
    await pass(HOLD_MS * 2);
    expect(pad.server.standing().slice(1)).toEqual([{ type: GOAL, payload: expect.objectContaining({ by: "H", scorer: "H-p8" }) }]);
    await pad.key("undo");
    await pass(HOLD_MS * 2);
    expect([pad.since(), pad.scores()]).toEqual([[], ["0", "0"]]);
  });

  // The phone's storage is slow: for a moment the goal is still on hold here, or not yet.
  it.each([
    ["Undo before the hold has ended", 1_000, 300],
    ["the clock before the goal is stored", 0, 300],
    ["the clock before the goal is stored, Undo later", 0, 4_000],
  ] as const)("slow storage, %s", async (_name, stored, wait) => {
    const pad = await oneMinuteIn(FOOTBALL, { lineups: NO_LINEUP });
    const run = pad.clockKey();
    if (stored === 0) screen.writeMs = 900;
    await pad.key("goal-home");
    await pass(stored === 0 ? 300 : stored);
    screen.writeMs = 900;
    await pad.key("clock");
    await pass(wait);
    await pad.key("undo");
    expect([pad.scores(), pad.clockKey()]).toEqual([["1", "0"], run]);
    await pass(HOLD_MS * 2);
    expect([pad.since(), pad.scores(), pad.clockKey(), pad.refusal()]).toEqual([[GOAL], ["1", "0"], run, null]);
  });

  it("from 768 up nothing changes: the panel stays open over the goal, and the press on the clock waits behind it", async () => {
    screen.mode = null;
    const { host, server } = await mountHost({ ...FOOTBALL.match, lineups: NO_LINEUP });
    await pass(400);
    const bar = () => propsOf(host.tree().find((e) => e.type === PadClockBar)!) as unknown as Parameters<typeof PadClockBar>[0];
    bar().onToggle();
    await pass(60_000);
    const grid = propsOf(host.tree().find((e) => e.type === TileGrid)!) as unknown as { onAction: (action: TileSpec["action"]) => void };
    grid.onAction({ event: { type: GOAL, payload: { by: "H" } } });
    await pass(1_000);
    const onHold = () => [host.tree().some((e) => e.type === DetailDock), server.standing().map(({ type }) => type), bar().running];
    expect(onHold(), "rig").toEqual([true, ["football.clock"], true]);
    bar().onToggle();
    await pass(1_000);
    expect(onHold()).toEqual([true, ["football.clock"], false]);
    await pass(HOLD_MS);
    expect(onHold()).toEqual([false, ["football.clock", GOAL, "football.clock"], false]);
  });
});
