// Tennis's phone pad through the REAL host, folded by the real engine on the pad and again on the server below (`_ledger.ts`): what a scorer's answers
// record, once, and what opens. What the board says is in ../../skins/__tests__/tennis-phone.test.ts.
import { afterEach, describe, expect, it, vi } from "vitest";
import type { LineupPair } from "@seazn/engine/core";
import { tennis } from "@seazn/engine/sports/tennis";
import enUi from "@/dictionaries/en/ui.json";
import type { QueueStore } from "../../../queue-store";
import { resolvePad } from "../../registry";
import { say } from "../../skins/__tests__/_football-phone";
import type { PhoneHalvesBoard } from "../types";
import { seenOf } from "./_last-line";
import type { Spec } from "./_ledger";
import { keyIn, mount, one, pass, takeDown } from "./_pad-rig";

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

const team = (entrantId: string, ...people: string[]): LineupPair["home"] => ({ entrantId, slots: people.map((personId, i) => ({ personId, slot: "starting", orderNo: i + 1, ...(people.length > 1 ? { pairOrder: i + 1 } : {}) })) });
const SINGLES: LineupPair = { home: team("H", "H1"), away: team("A", "A1") };
const PAIRS: LineupPair = { home: team("H", "H1", "H2"), away: team("A", "A1", "A2") };

async function open(lineups = SINGLES, opened: readonly Spec[] = [["core.start"]]) {
  const pad = await mount({ sport: "tennis", skin: resolvePad("tennis", en)!, cfg: tennis.configSchema.parse(tennis.variants.tour), lineups, names: { home: "Mara Lindqvist", away: "Ines Carvalho" }, opened });
  return {
    ...pad,
    /** The tap of a half, which draws itself and keeps something between presses, so it is not among the rig's buttons (halves-board.test.tsx). */
    point: async (side: "home" | "away") => {
      const { fromHost } = pad;
      const half = (fromHost().spec!.board as PhoneHalvesBoard).halves.find((one) => one.side === side)!;
      fromHost().onAction({ event: half.tap! });
      await pass(400);
    },
    choose: async (attribute: string, value: string) => {
      await pad.tap(attribute, value);
      await pass(400);
    },
    line: () => one(pad.html(), "aria-live", "polite").text,
  };
}

describe("how a point was won", () => {
  it("nothing opens by itself; Add detail asks, and the one entry goes out with the answer", async () => {
    const pad = await open();
    await pad.point("home");
    expect([pad.sheet(), pad.server.posts.length, pad.has("data-role", "phone-add-detail")]).toEqual([null, 0, true]);
    await pad.choose("data-role", "phone-add-detail");
    expect(pad.sheet()).toBe("How was the point won?");
    await pad.choose("data-answer", "winner");
    expect(pad.sheet()).toBeNull();
    await pass(12_000);
    expect(pad.sent()).toEqual([{ type: "tennis.point", payload: { by: "H", server: "H1", scorer: "H1", meta: { kind: "winner" } } }]);
    expect(pad.server.standing()).toEqual(pad.sent());
  });
});

describe("the first seconds after the match is won", () => {
  const MATCH_POINT: Spec[] = [["core.start"], ["tennis.set_summary", { home: 6, away: 4 }], ...Array.from({ length: 23 }, (): Spec => ["tennis.point", { by: "H" }])];

  it("the line is whole on the smallest phone, because Back comes only when Add detail goes", async () => {
    const pad = await open(SINGLES, MATCH_POINT);
    await pad.point("home");
    const seen = () => [seenOf(pad.html(), pad.line(), 320, en), pad.has("data-role", "phone-add-detail"), pad.has("data-role", "phone-result-back")];
    expect(seen()).toEqual(["Match: Mara Lindqvist", true, false]);
    await pass(12_000);
    expect(pad.server.standing()).toHaveLength(1);
    expect(seen()).toEqual(["Match: Mara Lindqvist", false, true]);
  });
});

describe("an answer that comes when the point has been sent", () => {
  // It is a correction then. Until the server has taken it the pad's two lists of entries end differently, and the line has to be about the new one.
  it.each([
    ["singles", SINGLES, { scorer: "A1" }, [], "A1"],
    ["a pair", PAIRS, {}, ["A2"], "A2"],
  ] as const)("%s, with no signal: the line is about who won the point, not who served it", async (_, lineups, known, asked, scorer) => {
    const pad = await open(lineups);
    await pad.point("away");
    await pad.choose("data-role", "phone-add-detail");
    await pass(12_000);
    expect(pad.server.standing(), "the point went without its detail").toEqual([{ type: "tennis.point", payload: { by: "A", server: "H1", ...known } }]);
    pad.server.offline = true;
    await pad.choose("data-answer", "winner");
    for (const person of asked) await pad.choose("data-answer", `scorer:${person}`);
    await pass(12_000);
    // The rig knows no players' names, so it is the side's.
    expect([pad.line(), pad.server.standing().length]).toEqual(["Winner: Ines Carvalho", 1]);
    pad.server.offline = false;
    await pass(60_000);
    expect(pad.server.standing()).toEqual([{ type: "tennis.point", payload: { by: "A", server: "H1", scorer, meta: { kind: "winner" } } }]);
    expect(pad.line()).toBe("Winner: Ines Carvalho");
  });
});

describe("the keys that open a sheet of the phone's own", () => {
  it("a code violation is recorded once, by its last answer, and the line says what comes next", async () => {
    const pad = await open(PAIRS);
    expect(keyIn(pad.html(), "sanction").off).toBe(false);
    await pad.choose("data-key", "sanction");
    expect(pad.sheet()).toBe("Code violation");
    await pad.choose("data-choice-option-id", "away");
    await pad.choose("data-choice-option-id", "point_penalty");
    await pad.choose("data-candidate-id", "A2");
    expect([pad.sheet(), pad.server.posts.length], "it waits for the check").toEqual(["Code violation", 0]);
    await pad.choose("data-choice-option-id", "record");
    expect([pad.sheet(), pad.line()]).toEqual([null, "Tap the point to Mara Lindqvist"]);
    await pass(12_000);
    expect(pad.sent()).toEqual([{ type: "tennis.sanction", payload: { by: "A", level: "point_penalty", person: "A2" } }]);
    expect(pad.server.standing()).toEqual(pad.sent());
  });

  it("an awarded game is, too", async () => {
    const pad = await open();
    await pad.choose("data-key", "gameAward");
    await pad.choose("data-choice-option-id", "home");
    await pad.choose("data-choice-option-id", "record");
    await pass(12_000);
    expect(pad.server.standing()).toEqual([{ type: "tennis.game.award", payload: { winner: "H" } }]);
    expect(pad.line()).toBe("Game awarded: Mara Lindqvist");
  });

  it("an interruption with its minutes, on the phone's sheet and not the wide pad's, which counts seconds", async () => {
    const pad = await open();
    await pad.choose("data-key", "interruption");
    await pad.choose("data-choice-option-id", "medical");
    await pad.choose("data-choice-option-id", "away");
    await pad.tap("aria-label", "Increase How long (minutes)?");
    await pad.tap("aria-label", "Increase How long (minutes)?");
    await pad.confirm();
    await pass(12_000);
    expect(pad.server.standing()).toEqual([{ type: "tennis.interruption", payload: { kind: "medical", by: "A", person: "A1", duration: 120 } }]);
    expect(pad.line()).toBe("Medical time-out: Ines Carvalho · 2 min");
  });

  it("a set score: both sides' games at once, then the tie-break they ask for, and one entry goes out", async () => {
    const pad = await open();
    // The rig gives the pad no words for its sides; on the page they are the entrants' names.
    const up = async (label: string, times: number) => {
      for (let i = 0; i < times; i++) await pad.tap("aria-label", `Increase ${label}`);
    };
    await pad.choose("data-key", "setScore");
    expect(pad.sheet()).toBe("Set score");
    await up("Games — Home", 7);
    await up("Games — Away", 6);
    await pad.confirm();
    expect([pad.sheet(), pad.server.posts.length], "it asks for the tie-break first").toEqual(["Set score", 0]);
    await pass(400);
    await up("Tie-break points — Home", 7);
    await up("Tie-break points — Away", 5);
    await pad.confirm();
    await pass(12_000);
    expect(pad.server.standing()).toEqual([{ type: "tennis.set_summary", payload: { home: 7, away: 6, tb: { home: 7, away: 5 } } }]);
    expect([pad.sheet(), pad.line()]).toEqual([null, "Set score: 7–6(5)"]);
  });

  it("Set score closes when another scorer's point starts the set", async () => {
    const pad = await open();
    await pad.choose("data-key", "setScore");
    pad.server.theirs("tennis.point", { by: "A" });
    await pad.refresh();
    expect([pad.sheet(), pad.has("data-key", "setScore")]).toEqual([null, false]);
    await pass(12_000);
    expect(pad.server.posts).toEqual([]);
  });

  it("Award game closes when another scorer's point starts a tie-break, where no game can be awarded", async () => {
    const pad = await open(SINGLES, [["core.start"], ...[..."HAHAHAHAHAHA"].flatMap((by) => Array.from({ length: 4 }, (): Spec => ["tennis.point", { by }])).slice(0, -1)]);
    await pad.choose("data-key", "gameAward");
    expect(pad.sheet()).toBe("Award game");
    pad.server.theirs("tennis.point", { by: "A" });
    await pad.refresh();
    expect([pad.sheet(), pad.has("data-key", "gameAward"), pad.has("data-key", "sanction")]).toEqual([null, false, true]);
    await pass(12_000);
    expect(pad.server.posts).toEqual([]);
  });
});
