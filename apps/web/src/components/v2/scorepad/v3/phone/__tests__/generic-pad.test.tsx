// Generic's phone pad ("other games") through the REAL host, folded by the real engine on the pad and again on the server below (`_ledger.ts`): what a
// scorer's taps record, when, and what the pad says then. It is two boards: one that counts points, and one that only asks who won.
// single-sport: generic alone has a score in steps of its own and a result somebody types, and is the only sport whose rules choose between two boards.
import { afterEach, describe, expect, it, vi } from "vitest";
import type { LineupPair } from "@seazn/engine/core";
import { genericPadRules } from "@seazn/engine/pad";
import { generic } from "@seazn/engine/sports/generic";
import enUi from "@/dictionaries/en/ui.json";
import type { QueueStore } from "../../../queue-store";
import { HOLD_MS } from "../../../queue";
import { bandStorageKey } from "../../pad-host";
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
/** What the scorer has chosen to record in this match, on this device. */
const chosen = vi.hoisted(() => ({ band: null as string | null }));
vi.mock("@/lib/use-client-snapshot", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/use-client-snapshot")>();
  return { ...actual, useLocalStorageItem: (key: string | null) => (key === bandStorageKey("fx-1") ? chosen.band : actual.useLocalStorageItem(key)) };
});

const en = say(enUi);
afterEach(async () => {
  await takeDown();
  chosen.band = null;
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const side = (entrantId: string, ...people: string[]): LineupPair["home"] => ({ entrantId, slots: people.map((personId, i) => ({ personId, slot: "starting" as const, orderNo: i + 1 })) });
/** Two players a side: who scored is a question. */
const PAIRS: LineupPair = { home: side("H", "H1", "H2"), away: side("A", "A1", "A2") };
/** One each: it is not. */
const SINGLES: LineupPair = { home: side("H", "H1"), away: side("A", "A1") };
const PEOPLE = { H1: "Arjun Mehta", H2: "Dev Patel", A1: "Tom Walsh", A2: "Omar Haddad" };
const names = { home: "Northgate Raiders", away: "Riverside Bulls" };
const START: Spec = ["core.start"];
const points = (by: "H" | "A", n: number): Spec => ["generic.score", { by, points: n }];
/** The two games a new division can be, as the engine has them. */
const [SCORE, WON_LOST] = [generic.variants.score!, generic.variants.win_loss!];

async function open(opened: readonly Spec[] = [START], { lineups = PAIRS, cfg = SCORE, stageKind }: { lineups?: LineupPair; cfg?: Record<string, unknown>; stageKind?: string } = {}) {
  const pad = await mount({ sport: "generic", skin: resolvePad("generic", en), cfg: generic.configSchema.parse(cfg), lineups, names, personNames: PEOPLE, opened, stageKind });
  const press = async (key: string) => {
    await pad.key(key);
    await pass(400);
  };
  return {
    ...pad,
    press,
    more: async (row: string) => {
      await press("more");
      await pad.tap("data-more", row);
      await pass(400);
    },
    confirm: async () => {
      await pad.confirm();
      await pass(400);
    },
    title: () => one(pad.html(), "data-role", "phone-place-title").text,
    /** The line under the title: how the match is played, or what its score says. */
    under: () => one(pad.html(), "data-role", "phone-place-line").text,
    /** Both squares as they are drawn: the score, and the word that says what a tap does. */
    squares: () => [...pad.html().matchAll(/data-role="phone-square-face"[^>]*>([\s\S]*?)<\/span><\/span>/g)].map((face) => plain(face[1]!)),
    /** The answers to "Who won?", from the top. */
    answers: () => all(pad.html(), "data-role", "phone-choice").map(({ text }) => text),
    line: () => all(pad.html(), "aria-live", "polite")[0]!.text,
    /** Why a key of the bottom row is off. */
    note: () => one(pad.html(), "data-role", "phone-keys-note").text,
    result: () => one(pad.html(), "data-role", "phone-result").text,
    /** The open sheet's words. */
    asks: () => plain(pad.inner()),
    /** The two numbers in the open sheet. */
    typed: () => ["home", "away"].map((of) => pad.typed("data-score", of)),
    /** More's own rows: what each says, and whether it is off. */
    rows: () => pad.more().rows.map((id) => [id, plain(one(pad.html(), "data-more", id).inside.replace(/<span class="sr-only">[^<]*<\/span>/g, "")), pad.off("data-more", id)]),
    keys: () => [...pad.html().matchAll(/data-key="([^"]+)"/g)].map((key) => key[1]!),
  };
}

describe("a match that counts points", () => {
  it("the square adds 1 and the keys under it 2, 3 and 5, each with one tap and no question", async () => {
    const pad = await open();
    expect([pad.title(), pad.under(), pad.squares()]).toEqual(["In play", "Running score · Draws allowed", ["0 +1", "0 +1"]]);
    expect(pad.keys()).toEqual(["add1-home", "add2-home", "add3-home", "add5-home", "add1-away", "add2-away", "add3-away", "add5-away", "undo", "end", "more"]);
    expect([keyIn(pad.html(), "end").off, pad.note()], "nothing to end yet").toEqual([true, "Score a point first"]);

    await pad.press("add3-home");
    expect([pad.squares(), pad.line(), keyIn(pad.html(), "end").off, pad.note()]).toEqual([["3 +1", "0 +1"], "+3 · Northgate Raiders · 3–0", false, ""]);
    expect(keyIn(pad.html(), "add5-away").text, "read out whole").toBe("+5 Add 5, Riverside Bulls, 3–0");
    await pad.press("add1-away");
    await pad.press("add5-home");
    await pass(HOLD_MS * 2);
    expect(pad.server.standing()).toEqual([
      { type: "generic.score", payload: { by: "H", points: 3 } },
      { type: "generic.score", payload: { by: "A", points: 1 } },
      { type: "generic.score", payload: { by: "H", points: 5 } },
    ]);
    expect([pad.sheet(), pad.squares()]).toEqual([null, ["8 +1", "1 +1"]]);
  });

  it("Add detail asks who scored, and the points have counted already", async () => {
    const pad = await open([START, points("H", 21), points("A", 21)]);
    await pad.press("add3-home");
    await pad.tap("data-role", "phone-add-detail");
    await pass(400);
    expect([pad.sheet(), pad.html().includes("Northgate Raiders. The points are recorded.")]).toEqual(["Who scored?", true]);
    await pad.tap("data-answer", "H2");
    await pass(HOLD_MS * 2);
    expect([pad.sheet(), pad.server.standing()]).toEqual([null, [{ type: "generic.score", payload: { by: "H", points: 3, person: "H2" } }]]);
  });

  it("one player on a side is in the entry, and there is nothing to add to it", async () => {
    const pad = await open([START], { lineups: SINGLES });
    await pad.press("add2-away");
    expect(pad.server.standing()).toEqual([{ type: "generic.score", payload: { by: "A", points: 2, person: "A1" } }]);
    expect(pad.has("data-role", "phone-add-detail")).toBe(false);
  });

  it("End match asks once, with the score and who wins, and Undo opens the match again", async () => {
    const pad = await open([START, points("H", 31), points("A", 27)]);
    await pad.press("end");
    expect([pad.sheet(), pad.asks()]).toEqual(["End match", "End match End the match? 31–27 · Northgate Raiders wins Confirm Cancel"]);
    expect(pad.server.posts, "not before Confirm").toEqual([]);
    await pad.confirm();
    expect(pad.server.standing()).toEqual([{ type: "generic.result", payload: { winnerId: "H" } }]);
    expect([pad.title(), pad.result(), pad.squares(), pad.line()]).toEqual(["Final", "Northgate Raiders won 31–27", ["31", "27"], "Match ended · 31–27"]);
    expect(pad.keys(), "no key but Undo").toEqual(["undo"]);
    await pad.press("undo");
    expect([pad.title(), pad.squares()]).toEqual(["In play", ["31 +1", "27 +1"]]);
  });

  it("the side that won comes first in the result, and a draw says its score", async () => {
    const away = await open([START, points("H", 2), points("A", 9), ["generic.result", {}]]);
    expect(away.result()).toBe("Riverside Bulls won 9–2");
    await takeDown();
    const level = await open([START, points("H", 4), points("A", 4)]);
    await level.press("end");
    expect(level.asks()).toBe("End match End the match? 4–4 · Draw Confirm Cancel");
    await level.confirm();
    expect(level.server.standing()).toEqual([{ type: "generic.result", payload: { isDraw: true } }]);
    expect([level.title(), level.result(), level.line()]).toEqual(["Final", "Draw 4–4", "Match ended · 4–4"]);
  });

  it.each([
    ["the side that wins", { opened: [points("H", 5), points("A", 3)], theirs: points("A", 3), said: "5–3 · Northgate Raiders wins", sent: { winnerId: "H" } }],
    ["a draw", { opened: [points("H", 5), points("A", 5)], theirs: points("A", 1), said: "5–5 · Draw", sent: { isDraw: true } }],
  ])("another scorer's points land just before Confirm and change the end from %s: the match does not end another way", async (_, { opened, theirs, said, sent }) => {
    const pad = await open([START, ...opened]);
    await pad.press("end");
    expect(pad.asks()).toContain(said);
    pad.server.theirs(...(theirs as [string, Record<string, unknown>]));
    await pad.confirm();
    await pass(HOLD_MS * 2);
    expect(pad.server.refused.map(({ type, payload }) => ({ type, payload }))).toEqual([{ type: "generic.result", payload: sent }]);
    expect(pad.server.standing(), "only the points").toEqual([{ type: theirs[0], payload: theirs[1] }]);
    expect([pad.title(), pad.squares()]).toEqual(["In play", ["5 +1", "6 +1"]]);
    expect(all(pad.html(), "role", "alert").map(({ text }) => text), "the scorer is told").toEqual(["That entry isn&#x27;t valid for this match. Check the details and try again."]);
  });

  it.each([
    ["the rules take no draw", { cfg: { ...SCORE, allowDraws: false } }],
    ["the stage needs a winner, whatever the rules say", { stageKind: "knockout" }],
  ])("level where %s: the match cannot end, by either way, and the pad says why", async (_, where) => {
    const pad = await open([START, points("H", 31), points("A", 31)], where);
    expect([pad.under(), keyIn(pad.html(), "end").off, pad.note()]).toEqual(["Running score · No draws", true, "Level · score the deciding point"]);
    await pad.more("final");
    expect([pad.typed(), pad.asks(), pad.off("data-role", "sheet-confirm")]).toEqual([["31", "31"], "Final score Northgate Raiders Riverside Bulls Level · this match needs a winner Save result Cancel", true]);
    await pad.type("data-score", "home", "32");
    expect([pad.asks(), pad.off("data-role", "sheet-confirm")]).toEqual(["Final score Northgate Raiders Riverside Bulls Save result Cancel", false]);
  });

  it("More takes a point off, one for each tap, and never one that is not there", async () => {
    const pad = await open([START, points("H", 2)]);
    await pad.press("more");
    expect(pad.rows()).toEqual([["off-home", "Take a point off · Northgate Raiders", false], ["off-away", "Take a point off · Riverside Bulls", true], ["final", "Enter final score", false]]);
    await pad.tap("data-more", "off-home");
    await pass(400);
    expect([pad.sheet(), pad.squares(), pad.line(), pad.has("data-role", "phone-add-detail")]).toEqual([null, ["1 +1", "0 +1"], "−1 · Northgate Raiders · 1–0", false]);
    await pad.more("off-home");
    expect(pad.server.standing()).toEqual([{ type: "generic.score", payload: { by: "H", points: -1 } }, { type: "generic.score", payload: { by: "H", points: -1 } }]);
    expect([pad.squares(), keyIn(pad.html(), "end").off, pad.note()], "0–0 again").toEqual([["0 +1", "0 +1"], true, "Score a point first"]);
  });

  it("the final score opens with the points on the board, takes digits only, and records both numbers", async () => {
    const pad = await open([START, points("H", 24), points("A", 21)]);
    await pad.more("final");
    expect([pad.sheet(), pad.typed()]).toEqual(["Final score", ["24", "21"]]);
    await pad.type("data-score", "home", "3a1");
    await pad.type("data-score", "away", "");
    expect([pad.typed(), pad.off("data-role", "sheet-confirm")], "a number is missing").toEqual([["31", ""], true]);
    await pad.type("data-score", "away", String(genericPadRules.maxPlausibleScore + 1));
    expect(pad.off("data-role", "sheet-confirm"), "more than a match can have").toBe(true);
    await pad.type("data-score", "away", "27");
    await pad.confirm();
    expect(pad.server.standing()).toEqual([{ type: "generic.result", payload: { p1Score: 31, p2Score: 27 } }]);
    expect([pad.result(), pad.line()]).toEqual(["Northgate Raiders won 31–27", "Match ended · 31–27"]);
  });

  it("another scorer's points close End match and the typed score, so neither is about an old score", async () => {
    const pad = await open([START, points("H", 24), points("A", 21)]);
    await pad.press("end");
    pad.server.theirs(...(points("A", 2) as [string, Record<string, unknown>]));
    await pad.refresh();
    expect([pad.sheet(), pad.squares()]).toEqual([null, ["24 +1", "23 +1"]]);
    await pass(400);
    await pad.more("final");
    await pad.type("data-score", "away", "22");
    pad.server.theirs(...(points("H", 1) as [string, Record<string, unknown>]));
    await pad.refresh();
    expect([pad.sheet(), pad.squares()]).toEqual([null, ["25 +1", "23 +1"]]);
    await pass(400);
    await pad.more("final");
    expect([pad.typed(), pad.server.posts]).toEqual([["25", "23"], []]);
  });

  it("another scorer ends the match while End match or the typed score is open: it closes and sends nothing", async () => {
    const pad = await open([START, points("H", 24), points("A", 21)]);
    await pad.press("end");
    const { id } = pad.server.theirs("generic.result", { winnerId: "H" });
    await pad.refresh();
    expect([pad.sheet(), pad.title(), pad.result()]).toEqual([null, "Final", "Northgate Raiders won 24–21"]);

    pad.server.takeBack(id);
    await pad.refresh();
    await pass(400);
    await pad.more("final");
    await pad.type("data-score", "away", "22");
    pad.server.theirs("generic.result", { winnerId: "H" });
    await pad.refresh();
    expect([pad.sheet(), pad.title(), pad.server.posts]).toEqual([null, "Final", []]);
  });

  it("result only: no square is a key, and the one key is for the final score", async () => {
    chosen.band = "0";
    const pad = await open();
    expect([pad.title(), pad.under(), pad.squares(), pad.keys()]).toEqual(["In play", "Result only · Draws allowed", ["0", "0"], ["undo", "final"]]);
    await pad.press("final");
    expect(pad.typed()).toEqual(["0", "0"]);
    await pad.type("data-score", "home", "3");
    await pad.confirm();
    expect([pad.server.standing(), pad.result()]).toEqual([[{ type: "generic.result", payload: { p1Score: 3, p2Score: 0 } }], "Northgate Raiders won 3–0"]);
  });
});

describe("a match that records only who won", () => {
  const DRAWS = { ...WON_LOST, allowDraws: true };

  it("two answers, a sheet that asks once more, and the winner", async () => {
    const pad = await open([START], { cfg: WON_LOST });
    expect([pad.title(), pad.under(), pad.answers()]).toEqual(["Who won?", "Result only · No draws", ["Northgate Raiders won", "Riverside Bulls won"]]);
    expect(pad.keys(), "More has Add points, as on the wide pad: they count in the table").toEqual(["won-home", "won-away", "undo", "more"]);
    await pad.press("won-away");
    expect([pad.sheet(), pad.asks(), pad.server.posts]).toEqual(["Record Riverside Bulls won?", "Record Riverside Bulls won? Record Cancel", []]);
    await pad.confirm();
    expect(pad.server.standing()).toEqual([{ type: "generic.result", payload: { winnerId: "A" } }]);
    expect([pad.title(), pad.result(), pad.answers(), pad.line()]).toEqual(["Final", "Riverside Bulls won", ["Northgate Raiders", "Riverside Bulls won"], "Riverside Bulls won"]);
    expect(pad.keys()).toEqual(["undo"]);
    await pad.press("undo");
    await pass(HOLD_MS * 2);
    expect([pad.title(), pad.answers()], "taken back: the question is asked again").toEqual(["Who won?", ["Northgate Raiders won", "Riverside Bulls won"]]);
  });

  it("Draw is there where the rules take one", async () => {
    const pad = await open([START], { cfg: DRAWS });
    expect([pad.under(), pad.answers()]).toEqual(["Result only · Draws allowed", ["Northgate Raiders won", "Riverside Bulls won", "Draw"]]);
    await pad.press("draw");
    expect(pad.sheet()).toBe("Record a draw?");
    await pad.confirm();
    expect([pad.server.standing(), pad.result(), pad.line()]).toEqual([[{ type: "generic.result", payload: { isDraw: true } }], "Draw", "Draw"]);
    expect(pad.answers(), "nobody won").toEqual(["Northgate Raiders", "Riverside Bulls", "Draw"]);
  });

  it("once it is over no answer stands that is not true, however it ended", async () => {
    const over = async (...ending: Spec[]) => (await open([START, ...ending], { cfg: DRAWS })).answers();
    expect(await over(["generic.result", { winnerId: "H" }]), "won: it was no draw").toEqual(["Northgate Raiders won", "Riverside Bulls"]);
    expect(await over(["core.forfeit", { by: "H", reason: "walkover" }]), "a walkover is won too").toEqual(["Northgate Raiders", "Riverside Bulls won"]);
    expect(await over(["core.abandon", { reason: "rain" }]), "abandoned: nobody won and it was no draw").toEqual(["Northgate Raiders", "Riverside Bulls"]);
  });

  it("points recorded in the match decide which answers the engine still takes", async () => {
    const pad = await open([START, points("H", 3), points("A", 1)], { cfg: DRAWS });
    expect([pad.under(), ["won-home", "won-away", "draw"].map((id) => keyIn(pad.html(), id).off)]).toEqual(["The score is 3–1", [false, true, true]]);
    await pad.press("won-home");
    await pad.confirm();
    expect([pad.server.refused, pad.result()]).toEqual([[], "Northgate Raiders won 3–1"]);
  });
});
