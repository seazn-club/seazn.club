// Carrom's phone pad through the REAL host, folded by the real engine on the pad and again on the server below (`_ledger.ts`): what a scorer's taps
// record, when, and what the pad says then.
// single-sport: carrom alone records a board by who won it, the coins left to the other side, and who covered the queen.
import { afterEach, describe, expect, it, vi } from "vitest";
import type { LineupPair } from "@seazn/engine/core";
import { carrom } from "@seazn/engine/sports/carrom";
import enUi from "@/dictionaries/en/ui.json";
import { finalScoreEvents } from "@/lib/ladder/final-score";
import type { ReportedMatch } from "@/lib/ladder/reported-score";
import type { QueueStore } from "../../../queue-store";
import { resolvePad } from "../../registry";
import { say } from "../../skins/__tests__/_football-phone";
import type { Spec } from "./_ledger";
import { all, keyIn, mount, one, pass, plain, takeDown } from "./_pad-rig";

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

const side = (entrantId: string, ...people: string[]): LineupPair["home"] => ({ entrantId, slots: people.map((personId, i) => ({ personId, slot: "starting" as const, orderNo: i + 1 })) });
const SINGLES: LineupPair = { home: side("H", "H1"), away: side("A", "A1") };
const DOUBLES: LineupPair = { home: side("H", "H1", "H2"), away: side("A", "A1", "A2") };
const PEOPLE = { H1: "Meena Arora", H2: "Priya Nair", A1: "Ravi Anand", A2: "Tom Walsh" };
const START: Spec = ["core.start"];
/** A board `winner` won, with so many coins left to the other side. */
const board = (winner: "H" | "A", opponentCoinsLeft: number, queenTo?: "H" | "A"): Spec => ["carrom.board.summary", { winner, opponentCoinsLeft, ...(queenTo === undefined ? {} : { queenTo }) }];
/** The club rules, which a new carrom division has: a game to 29, and the queen worth 5. */
const CLUB = carrom.variants["club-29"]!;
/** A game to 29 in three boards of 14, 14 and 9, all `winner`'s. */
const game = (winner: "H" | "A"): Spec[] => [board(winner, 9, winner), board(winner, 9, winner), board(winner, 9)];

async function open(opened: readonly Spec[] = [START], { lineups = SINGLES, cfg = {}, reportedSpan }: { lineups?: LineupPair; cfg?: Record<string, unknown>; reportedSpan?: ReportedMatch } = {}) {
  const names = lineups === DOUBLES ? { home: "Arora / Nair", away: "Anand / Walsh" } : { home: "Meena Arora", away: "Ravi Anand" };
  const pad = await mount({ sport: "carrom", skin: resolvePad("carrom", en)!, cfg: carrom.configSchema.parse({ ...CLUB, ...cfg }), lineups, names, personNames: PEOPLE, opened, reportedSpan });
  const choose = async (id: string) => {
    await pad.tap("data-choice-option-id", id);
    await pass(400);
  };
  const press = async (key: string) => {
    await pad.key(key);
    await pass(400);
  };
  return {
    ...pad,
    choose,
    press,
    more: async (row: string) => {
      await press("more");
      await pad.tap("data-more", row);
      await pass(400);
    },
    answer: async (id: string) => {
      await pad.tap("data-answer", id);
      await pass(400);
    },
    title: () => one(pad.html(), "data-role", "phone-place-title").text,
    /** Both squares as they are drawn: the score, the games, and the word that says what a tap does. */
    squares: () => [...pad.html().matchAll(/data-role="phone-square-face"[^>]*>([\s\S]*?)<\/span><\/span>/g)].map((face) => plain(face[1]!)),
    /** Whose break it is. */
    breaks: () => all(pad.html(), "data-role", "phone-square-mark").map(({ text }) => text),
    line: () => one(pad.html(), "aria-live", "polite").text,
    result: () => one(pad.html(), "data-role", "phone-result").text,
    /** The open sheet's words: the title, the line under it, and its answers. */
    asks: () => plain(pad.inner()),
  };
}

describe("a board, in three taps", () => {
  it("who won it, the coins left to the other side, who covered the queen: one entry, with the two players singles leaves no doubt about", async () => {
    const pad = await open();
    expect([pad.title(), pad.squares(), pad.breaks()]).toEqual(["Game 1 · Board 1", ["0 (0) Won board", "0 (0) Won board"], ["Break", ""]]);

    await pad.press("board-away");
    expect([pad.sheet(), pad.asks()]).toEqual(["Board to Ravi Anand", "Board to Ravi Anand How many coins has Meena Arora left? 0 1 2 3 4 5 6 7 8 9 Cancel"]);
    await pad.choose("4");
    expect(pad.asks()).toBe("Who covered the queen? Back Board to Ravi Anand · 4 coins left Ravi Anand +5 · board scores 9 Meena Arora board scores 4 Nobody board scores 4 Cancel");
    expect(pad.server.posts, "two of three").toEqual([]);

    await pad.choose("away");
    expect(pad.server.standing()).toEqual([{ type: "carrom.board.summary", payload: { winner: "A", opponentCoinsLeft: 4, queenTo: "A", breaker: "H1", queenBy: "A1" } }]);
    expect([pad.sheet(), pad.title(), pad.squares(), pad.breaks(), pad.line()]).toEqual([
      null, "Game 1 · Board 2", ["0 (0) Won board", "9 (0) Won board"], ["", "Break"], "Board · Ravi Anand · 4 coins + queen · 9 points",
    ]);
    expect(pad.has("data-role", "phone-add-detail"), "singles: nothing left to say").toBe(false);
  });

  it("the queen covered by the side that lost the board scores nothing, and nobody is no side", async () => {
    const pad = await open();
    await pad.press("board-home");
    await pad.choose("1");
    await pad.choose("away");
    expect(pad.line()).toBe("Board · Meena Arora · 1 coin, queen no points · 1 point");
    await pad.press("board-home");
    await pad.choose("3");
    await pad.choose("nobody");
    expect(pad.line()).toBe("Board · Meena Arora · 3 coins · 3 points");
    expect(pad.server.standing().map(({ payload }) => payload)).toEqual([
      { winner: "H", opponentCoinsLeft: 1, queenTo: "A", breaker: "H1", queenBy: "A1" },
      { winner: "H", opponentCoinsLeft: 3, breaker: "A1" },
    ]);
  });

  it("from 22 points on the queen brings the winner nothing (ICF Law 53), and the sheet says so before the tap", async () => {
    const pad = await open([START, board("H", 9, "H"), board("H", 9), board("H", 1)], { cfg: { gameTo: 25, queenPoints: 3, queenCapAt: 22 } });
    expect(pad.squares()[0], "9 + 3, 9 and 1").toBe("22 (0) Won board");
    await pad.press("board-home");
    await pad.choose("2");
    expect(pad.asks()).toContain("Meena Arora board scores 2 Ravi Anand board scores 2 Nobody board scores 2");
  });

  it("Cancel records nothing, and Undo takes the last board back", async () => {
    const pad = await open([START, board("A", 3)]);
    await pad.press("board-home");
    await pad.choose("5");
    await pad.tap("data-role", "sheet-quiet");
    await pass(12_000);
    expect([pad.sheet(), pad.server.posts.length]).toEqual([null, 0]);
    await pad.press("board-home");
    await pad.choose("5");
    await pad.choose("nobody");
    expect(pad.squares()).toEqual(["5 (0) Won board", "3 (0) Won board"]);
    await pad.press("undo");
    expect([pad.squares(), pad.line()]).toEqual([["0 (0) Won board", "3 (0) Won board"], "Board · Ravi Anand · 3 coins · 3 points"]);
  });
});

describe("points of the umpire, in More", () => {
  it("added to a side in three taps, and then who committed it", async () => {
    const pad = await open([START, board("A", 6)]);
    await pad.press("more");
    expect(["add-home", "add-away", "deduct-home", "deduct-away"].map((row) => [one(pad.html(), "data-more", row).text, pad.off("data-more", row)])).toEqual([
      ["Add points · Meena Arora Add points · Meena Arora", false],
      ["Add points · Ravi Anand Add points · Ravi Anand", false],
      ["Deduct points · Meena Arora Deduct points · Meena Arora", true],
      ["Deduct points · Ravi Anand Deduct points · Ravi Anand", false],
    ]);
    await pad.tap("data-more", "add-home");
    await pass(400);
    expect(pad.sheet()).toBe("Add points · Meena Arora");
    expect(pad.asks()).toBe(`Add points · Meena Arora How many points? ${Array.from({ length: 29 }, (_, i) => i + 1).join(" ")} Cancel`);
    await pad.choose("2");
    expect(pad.asks()).toBe("Why? Back Add 2 points · Meena Arora Due coins Foul Other Cancel");
    await pad.choose("due_coins");
    expect([pad.squares()[0], pad.line()]).toEqual(["2 (0) Won board", "+2 · Meena Arora · due coins"]);

    await pad.tap("data-role", "phone-add-detail");
    await pass(400);
    expect([pad.sheet(), pad.html().includes("+2 Meena Arora. The points are recorded.")]).toEqual(["Who committed this?", true]);
    await pad.answer("A1");
    await pass(400);
    expect(pad.server.standing().at(-1)).toEqual({ type: "carrom.game.adjust", payload: { entrantId: "H", delta: 2, reason: "due_coins", person: "A1" } });
  });

  it("taken off a side, never more than it has", async () => {
    const pad = await open([START, board("A", 6)]);
    await pad.more("deduct-away");
    expect(pad.asks()).toBe("Deduct points · Ravi Anand How many points? 1 2 3 4 5 6 Cancel");
    await pad.choose("6");
    await pad.choose("foul");
    await pass(12_000);
    expect(pad.server.standing().at(-1)).toEqual({ type: "carrom.game.adjust", payload: { entrantId: "A", delta: -6, reason: "foul" } });
    expect([pad.squares()[1], pad.line()]).toEqual(["0 (0) Won board", "−6 · Ravi Anand · foul"]);
  });

  it("taken off while another scorer takes back the board they came from: the sheet closes, for they are not there any more", async () => {
    const pad = await open([START, board("A", 6)]);
    await pad.more("deduct-away");
    await pad.choose("5");
    pad.server.takeBack("srv-2");
    await pad.refresh();
    expect([pad.sheet(), pad.squares()[1], pad.server.posts]).toEqual([null, "0 (0) Won board", []]);
  });
});

describe("doubles", () => {
  it("the board counts at once, and Add detail asks who broke and then who covered the queen", async () => {
    const pad = await open([START], { lineups: DOUBLES });
    await pad.press("board-away");
    await pad.choose("4");
    await pad.choose("away");
    expect([pad.sheet(), pad.squares()[1]]).toEqual([null, "9 (0) Won board"]);
    await pad.tap("data-role", "phone-add-detail");
    await pass(400);
    expect(pad.sheet()).toBe("Who broke?");
    expect(pad.html()).toContain("Arora / Nair. The board is recorded.");
    await pad.answer("H2");
    expect(pad.sheet()).toBe("Who covered the queen?");
    expect(pad.html()).toContain("Anand / Walsh. The board is recorded.");
    await pad.answer("A1");
    await pass(400);
    expect(pad.sheet()).toBeNull();
    expect(pad.server.standing()).toEqual([{ type: "carrom.board.summary", payload: { winner: "A", opponentCoinsLeft: 4, queenTo: "A", breaker: "H2", queenBy: "A1" } }]);
  });

  it("nobody saw who broke: the queen is still asked about, and only when a side covered her", async () => {
    const pad = await open([START], { lineups: DOUBLES });
    await pad.press("board-home");
    await pad.choose("2");
    await pad.choose("home");
    await pad.tap("data-role", "phone-add-detail");
    await pass(400);
    await pad.tap("data-role", "phone-follow-up-skip");
    await pass(400);
    expect(pad.sheet()).toBe("Who covered the queen?");
    await pad.answer("H1");
    await pass(400);
    expect(pad.server.standing()[0]!.payload).toEqual({ winner: "H", opponentCoinsLeft: 2, queenTo: "H", queenBy: "H1" });

    await pad.press("board-home");
    await pad.choose("2");
    await pad.choose("nobody");
    await pad.tap("data-role", "phone-add-detail");
    await pass(400);
    await pad.answer("A2");
    await pass(400);
    expect([pad.sheet(), pad.server.standing()[1]!.payload]).toEqual([null, { winner: "H", opponentCoinsLeft: 2, breaker: "A2" }]);
  });
});

describe("a game and the match", () => {
  it("a board that wins the game says so, and the next game begins at 0", async () => {
    const pad = await open([START, ...game("H").slice(0, 2)]);
    expect(pad.squares()[0], "14 + 14").toBe("28 (0) Won board");
    await pad.press("board-home");
    await pad.choose("1");
    await pad.choose("nobody");
    expect([pad.title(), pad.squares(), pad.line()]).toEqual(["Game 2 · Board 1", ["0 (1) Won board", "0 (0) Won board"], "Board · Meena Arora · 1 coin · 1 point · game"]);
  });

  it("level after the last board of a game, an extra board is played", async () => {
    const pad = await open([START, board("H", 5), board("A", 5)], { cfg: { maxBoards: 2 } });
    expect([pad.title(), pad.squares()]).toEqual(["Game 1 · Extra board", ["5 (0) Won board", "5 (0) Won board"]]);
  });

  it("the end: who won and by how many games, no square is a key, and Undo opens the match again", async () => {
    const pad = await open([START, ...game("H"), board("A", 6), ...game("H").slice(0, 2)]);
    await pad.press("board-home");
    await pad.choose("6");
    await pad.choose("nobody");
    expect([pad.title(), pad.result(), pad.squares()]).toEqual(["Final", "Meena Arora won 2–0", ["34 (2)", "6 (0)"]]);
    expect(pad.line()).toBe("Board · Meena Arora · 6 coins · 6 points · game and match");
    expect([pad.has("data-key", "board-home"), pad.has("data-key", "more"), keyIn(pad.html(), "undo").off]).toEqual([false, false, false]);
    await pad.press("undo");
    expect([pad.title(), pad.squares()]).toEqual(["Game 2 · Board 4", ["28 (1) Won board", "6 (0) Won board"]]);
  });

  it("a match that ends level says its games", async () => {
    const pad = await open([START, board("H", 5), board("H", 5), board("A", 5), board("A", 5)], { cfg: { bestOf: 3, maxBoards: 2, tieBoard: "draw" } });
    await pad.press("board-home");
    await pad.choose("5");
    await pad.choose("nobody");
    await pad.press("board-away");
    await pad.choose("5");
    await pad.choose("nobody");
    expect([pad.result(), pad.line()]).toEqual(["Match drawn 1–1", "Board · Ravi Anand · 5 coins · 5 points · match over"]);
  });
});

it.each([
  ["singles", SINGLES, false],
  ["doubles", DOUBLES, true],
])("a match a player reported, open again, in %s: its boards were made up, so nobody is asked who broke", async (_, lineups, asksQueen) => {
  const report = finalScoreEvents("carrom", carrom.configSchema.parse(CLUB), { kind: "sets", sets: [{ home: 29, away: 12 }, { home: 30, away: 8 }] }, { home: "H", away: "A" });
  if (!report.ok) throw new Error(report.reason);
  const opened = report.events.map(({ type, payload }): Spec => [type, payload]);
  const pad = await open(opened, { lineups, reportedSpan: { from: 1, to: opened.length, stands: true } });
  expect(pad.title(), "premise: the report ended it").toBe("Final");
  pad.server.takeBack(`srv-${opened.length}`);
  await pad.refresh();
  expect([pad.title(), pad.breaks()]).toEqual(["Game 2", ["", ""]]);

  await pad.press("board-away");
  await pad.choose("1");
  await pad.choose("nobody");
  expect(pad.server.standing().at(-1), "it goes at once").toEqual({ type: "carrom.board.summary", payload: { winner: "A", opponentCoinsLeft: 1 } });
  expect(pad.has("data-role", "phone-add-detail"), "nothing to add").toBe(false);

  await pad.press("board-away");
  await pad.choose("1");
  await pad.choose("away");
  expect(pad.has("data-role", "phone-add-detail"), "a pair, and one of them covered the queen").toBe(asksQueen);
  if (!asksQueen) return;
  await pad.tap("data-role", "phone-add-detail");
  await pass(400);
  expect(pad.sheet()).toBe("Who covered the queen?");
  await pad.answer("A2");
  await pass(400);
  expect([pad.sheet(), pad.server.standing().at(-1)!.payload]).toEqual([null, { winner: "A", opponentCoinsLeft: 1, queenTo: "A", queenBy: "A2" }]);
});

it("another scorer ends the match while a sheet is open: it closes and sends nothing", async () => {
  const pad = await open([START, board("H", 5)]);
  await pad.press("board-away");
  await pad.choose("4");
  const { id } = pad.server.theirs("core.forfeit", { by: "H", reason: "retired" });
  await pad.refresh();
  expect([pad.sheet(), pad.has("data-key", "board-away")]).toEqual([null, false]);

  pad.server.takeBack(id);
  await pad.refresh();
  await pass(400);
  await pad.more("add-away");
  await pad.choose("2");
  pad.server.theirs("core.forfeit", { by: "H", reason: "retired" });
  await pad.refresh();
  expect([pad.sheet(), pad.has("data-key", "more"), pad.server.posts]).toEqual([null, false, []]);
});

it("another scorer's board closes the sheet for the same one, or it would be recorded twice", async () => {
  const pad = await open();
  await pad.press("board-home");
  await pad.choose("4");
  pad.server.theirs(...(board("H", 4, "H") as [string, Record<string, unknown>]));
  await pad.refresh();
  await pass(400);
  expect([pad.sheet(), pad.title(), pad.squares()[0]]).toEqual([null, "Game 1 · Board 2", "9 (0) Won board"]);
  expect(pad.server.posts).toEqual([]);
});

it("another scorer's umpire points close the sheet for the same ones, and leave the one for a board open", async () => {
  const dues = ["carrom.game.adjust", { entrantId: "H", delta: 2, reason: "due_coins" }] as const;
  const pad = await open();
  await pad.press("board-home");
  pad.server.theirs(...dues);
  await pad.refresh();
  expect([pad.sheet(), pad.squares()[0]]).toEqual(["Board to Meena Arora", "2 (0) Won board"]);
  await pad.outside();
  await pad.more("add-home");
  expect(pad.sheet()).toBe("Add points · Meena Arora");
  pad.server.theirs(...dues);
  await pad.refresh();
  expect([pad.sheet(), pad.squares()[0]]).toEqual([null, "4 (0) Won board"]);
  expect(pad.server.posts).toEqual([]);
});
