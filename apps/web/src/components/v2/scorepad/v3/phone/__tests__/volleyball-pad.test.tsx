// Volleyball's phone pad through the REAL host, folded by the real engine on the pad and again on the server below (`_ledger.ts`): the indoor six and the
// beach pair. What the board says, what each key records, once, and what closes when another scorer was first.
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { LineupPair } from "@seazn/engine/core";
import { volleyballPadRules } from "@seazn/engine/pad";
import { volleyball } from "@seazn/engine/sports/setbased";
import enUi from "@/dictionaries/en/ui.json";
import esUi from "@/dictionaries/es/ui.json";
import frUi from "@/dictionaries/fr/ui.json";
import nlUi from "@/dictionaries/nl/ui.json";
import type { QueueStore } from "../../../queue-store";
import { resolvePad } from "../../registry";
import { say } from "../../skins/__tests__/_football-phone";
import { serveSlot } from "../../skins/serve-pick";
import { HalvesBoard } from "../halves-board";
import type { PhoneHalvesBoard } from "../types";
import { linesOf } from "./_last-line";
import type { Payload, Spec } from "./_ledger";
import { mount, one, pass, plain, takeDown, type Match } from "./_pad-rig";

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

type Slot = LineupPair["home"]["slots"][number];
/** `[number, name, position]`; `L` is the libero. */
type Shirt = readonly [number, string, string];
const slots = (six: readonly Shirt[], bench: readonly Shirt[]): Slot[] =>
  [...six, ...bench].map(([squadNumber, , positionKey], i) => ({ personId: `p${squadNumber}`, slot: i < six.length ? "starting" : "bench", orderNo: i + 1, squadNumber, positionKey, ...(positionKey === "L" ? { roles: ["libero"] } : {}) }));
const OURS: readonly Shirt[] = [[1, "Mara Voss", "S"], [3, "Lea Brandt", "OH"], [5, "Ida Holm", "MB"], [9, "Carla Mendes", "OPP"], [11, "Tessa Boon", "OH"], [12, "Freya Lund", "MB"]];
const OUR_BENCH: readonly Shirt[] = [[2, "Emma Clarke", "OH"], [7, "Yuki Ito", "L"], [8, "Nadia Haas", "OH"]];
const THEIRS: readonly Shirt[] = [[4, "Petra Novak", "S"], [6, "Dana Reyes", "OH"], [10, "Alma Quinn", "MB"], [13, "Sofia Duarte", "OPP"], [15, "Ines Faria", "OH"], [17, "Holly Baker", "MB"]];
const COACH: Slot = { personId: "coach", slot: "bench", orderNo: 9, role: "coach" };
const INDOOR: LineupPair = { home: { entrantId: "H", slots: slots(OURS, OUR_BENCH) }, away: { entrantId: "A", slots: [...slots(THEIRS, []), COACH] } };
const PEOPLE: Record<string, string> = { ...Object.fromEntries([...OURS, ...OUR_BENCH, ...THEIRS].map(([number, name]) => [`p${number}`, name])), coach: "Ruth Ellison", b1: "Lotte Meier", b2: "Anna Krol", b3: "Rita Sousa", b4: "Vera Pinto" };
const pair = (entrantId: string, ...people: string[]): LineupPair["home"] => ({ entrantId, slots: people.map((personId, i) => ({ personId, slot: "starting", orderNo: i + 1, pairOrder: i + 1 })) });
const BEACH: LineupPair = { home: pair("H", "b1", "b2"), away: pair("A", "b3", "b4") };
const TEAMS = { home: "Falcons", away: "Harbour Sharks" };

const rally = (wonBy: "H" | "A", more: Payload = {}): Spec => ["volleyball.rally", { wonBy, ...more }];
const set = (home: number, away: number): Spec => ["volleyball.set.summary", { home, away }];
/** So many points for one, then for the other. `first`: who served the first of them. */
const points = (home: number, away: number, first?: "H" | "A"): Spec[] =>
  [...Array.from({ length: home }, () => "H" as const), ...Array.from({ length: away }, () => "A" as const)].map((side, i) => rally(side, i === 0 && first !== undefined ? { serving: first } : {}));
const START: Spec = ["core.start"];

async function open(opened: readonly Spec[] = [START], { beach = false, ...more }: Partial<Match> & { beach?: boolean } = {}) {
  const pad = await mount({
    sport: "volleyball", skin: resolvePad("volleyball", en)!, cfg: volleyball.configSchema.parse(volleyball.variants[beach ? "beach" : "indoor"]),
    lineups: beach ? BEACH : INDOOR, names: beach ? { home: "Meier / Krol", away: "Sousa / Pinto" } : TEAMS, personNames: PEOPLE, opened, ...more,
  });
  const board = () => pad.fromHost().spec!.board as PhoneHalvesBoard;
  const half = (side: "home" | "away") => board().halves.find((one) => one.side === side)!;
  return {
    ...pad,
    board,
    half,
    /** The half as the screen has it, without its tags. */
    drawn: (side: "home" | "away") => plain(renderToStaticMarkup(<HalvesBoard board={{ ...board(), halves: [half(side), half(side)] }} result={null} covered={false} onTap={() => {}} />).split("<button")[1]!.replace(/^[^>]*>/, "")),
    /** The tap of a half, which draws itself and keeps something between presses, so it is not among the rig's buttons (halves-board.test.tsx). */
    point: async (side: "home" | "away") => {
      const { opens, tap } = half(side);
      if (opens !== undefined) pad.fromHost().onOpenSheet(opens);
      else pad.fromHost().onAction({ event: tap! });
      await pass(400);
    },
    choose: async (attribute: string, value: string) => {
      await pad.tap(attribute, value);
      await pass(400);
    },
    line: () => one(pad.html(), "aria-live", "polite").text,
    keys: () => [...pad.html().split('data-role="phone-keys"')[1]!.matchAll(/data-key="([^"]+)"/g)].map(([, id]) => id),
    /** The open sheet's words. */
    asks: () => plain(pad.inner()),
  };
}
const PLAYED = [START, ...points(1, 0, "H")];

describe("who serves", () => {
  it("the answer given at Start is on the board, goes out with the first point, and brings the rotation", async () => {
    const pad = await open([START], { picks: { [serveSlot(1, 0, 0)]: "away" } });
    expect([pad.half("home").serving, pad.half("away").serving, pad.board().left, pad.board().right]).toEqual([null, "Serving", "Set 1 of 5", "to 25"]);
    await pad.point("home");
    // They won the serve, so they have moved round by one (FIVB 7.6.2).
    expect([pad.line(), pad.half("home").serving, pad.half("home").server, pad.half("away").serving]).toEqual(["Point: Falcons", "Serving", "Rotation 2", null]);
    await pass(12_000);
    expect(pad.server.standing()).toEqual([{ type: "volleyball.rally", payload: { wonBy: "H", serving: "A" } }]);
  });

  it("a wrong answer can be changed in More until the first point", async () => {
    const pad = await open([START], { picks: { [serveSlot(1, 0, 0)]: "home" } });
    await pad.choose("data-key", "more");
    await pad.choose("data-more", "serve");
    expect(pad.sheet()).toBe("Who is serving? / Set 1, 0–0");
    await pad.choose("data-candidate-id", "away");
    expect([pad.half("home").serving, pad.half("away").serving]).toEqual([null, "Serving"]);
  });

  it("the deciding set: nobody has the plate, and the first point asks who served it; both are one entry", async () => {
    const pad = await open([START, ...points(1, 0, "H"), ...points(24, 0), set(20, 25), set(25, 20), set(20, 25)]);
    expect([pad.half("home").serving, pad.half("away").serving, pad.board().left, pad.board().right, pad.board().middle]).toEqual([null, null, "Set 5 of 5", "to 15", null]);
    await pad.point("home");
    expect(pad.sheet()).toBe("Who serves first in set 5?");
    expect(pad.asks()).toMatch(/The first point goes to Falcons\. Falcons Harbour Sharks/);
    await pad.choose("data-choice-option-id", "away");
    expect([pad.sheet(), pad.line(), pad.half("home").serving]).toEqual([null, "Point: Falcons", "Serving"]);
    await pass(12_000);
    expect(pad.server.standing()).toEqual([{ type: "volleyball.rally", payload: { wonBy: "H", serving: "A" } }]);
  });

  it("another scorer has the first point while it is asked: the question closes", async () => {
    const pad = await open();
    await pad.point("home");
    expect(pad.sheet()).toBe("Who serves first in set 1?");
    pad.server.theirs("volleyball.rally", { wonBy: "H", serving: "H" });
    await pad.refresh();
    expect([pad.sheet(), pad.half("home").big]).toEqual([null, "1"]);
  });
});

describe("what the board says", () => {
  it("the finished sets, set point, win by 2, and that the courts changed", async () => {
    const pad = await open([START, set(25, 20), ...points(24, 24, "H")]);
    expect([pad.board().tally, pad.board().left, pad.board().middle]).toEqual(["1:0", "Set 2 of 5", "Win by 2"]);
    expect(pad.half("home").periods).toEqual([{ value: "25", won: false }]);
    await pad.point("away");
    expect([pad.half("home").call, pad.half("away").call]).toEqual([null, "Set point"]);
    await pad.point("away");
    expect([pad.line(), pad.board().left, pad.board().middle, pad.half("away").big]).toEqual(["Set: Harbour Sharks", "Set 3 of 5", "Ends changed", "0"]);
  });

  it("over: a box for each set, the sets, and who won", async () => {
    const pad = await open([START, set(25, 20), set(20, 25), set(25, 18), ...points(24, 3, "A")]);
    expect(pad.half("home").call).toBe("Match point");
    await pad.point("home");
    expect(pad.line()).toBe("Match: Falcons");
    expect(pad.half("home").final).toEqual({ boxes: [["1", "25", true], ["2", "20", false], ["3", "25", true], ["4", "25", true]].map(([label, value, won]) => ({ label, value, won })), total: { label: "Sets", value: "3", won: true } });
    expect(one(pad.html(), "data-role", "phone-result").text).toContain("25–20 20–25 25–18 25–3");
  });

  it("beach: the two players, who of them serves, one time-out in a set, and the ends every seven points", async () => {
    const pad = await open([START, ...points(3, 3, "H")], { beach: true });
    expect([pad.half("home").names, pad.half("away").server, pad.board().left, pad.board().right]).toEqual([["Lotte Meier", "Anna Krol"], "Rita Sousa serves", "Set 1 of 3", "to 21"]);
    expect([pad.keys(), pad.drawn("home")]).toEqual([["timeout", "more"], expect.stringContaining("T/O 0/1")]);
    expect(pad.drawn("home")).not.toContain("Subs");
    expect(pad.board().middle).toBe(null);
    await pad.point("home");
    expect(pad.board().middle).toBe("Ends changed");
  });
});

describe("time-outs, changes and the libero", () => {
  it("a time-out: which team, with what it has used, and it is recorded; the next set starts at none", async () => {
    const pad = await open([...PLAYED, ["volleyball.timeout", { by: "H" }]]);
    expect([pad.keys(), pad.drawn("home"), pad.drawn("away")]).toEqual([["timeout", "sub", "libero", "more"], expect.stringContaining("T/O 1/2"), expect.stringContaining("T/O 0/2")]);
    await pad.choose("data-key", "timeout");
    expect(pad.sheet()).toBe("Time-out");
    expect(pad.asks()).toMatch(/Which team\? Falcons 1 of 2 used Harbour Sharks 0 of 2 used/);
    await pad.choose("data-choice-option-id", "home");
    expect([pad.sheet(), pad.line(), pad.half("home").foot![0]]).toEqual([null, "Time-out: Falcons", { label: "T/O", value: "2/2", says: "Time-out: 2 of 2 used", used: true }]);
    await pass(12_000);
    expect(pad.server.standing()).toEqual([{ type: "volleyball.timeout", payload: { by: "H" } }]);
    const next = await open([...PLAYED, ["volleyball.timeout", { by: "H" }], ...points(24, 0)]);
    expect(next.half("home").foot!.map(({ value }) => value)).toEqual(["0/2", "0/6"]);
  });

  it("a substitution: team, who comes off, who comes on; the next one has the new six", async () => {
    const pad = await open(PLAYED);
    await pad.choose("data-key", "sub");
    expect(pad.asks()).toMatch(/Which team\? Falcons 0 of 6 used/);
    await pad.choose("data-choice-option-id", "home");
    expect(pad.asks()).toMatch(/^Who comes off\? Back Falcons 1 Mara Voss S 3 Lea Brandt OH/);
    expect(pad.people(), "the six, and then the bench").toEqual(["p1", "p3", "p5", "p9", "p11", "p12", "p2", "p8"]);
    await pad.choose("data-candidate-id", "p3");
    expect(pad.asks()).toMatch(/^Who comes on\? Back Falcons\. #3 Lea Brandt comes off\./);
    expect(pad.people(), "the libero has a key of her own").toEqual(["p2", "p8", "p1", "p5", "p9", "p11", "p12"]);
    await pad.choose("data-candidate-id", "p8");
    expect([pad.sheet(), pad.line(), pad.half("home").foot![1]!.value]).toEqual([null, "Sub, Falcons: #8 Nadia Haas for #3 Lea Brandt", "1/6"]);
    await pass(12_000);
    expect(pad.server.standing()).toEqual([{ type: "volleyball.sub", payload: { by: "H", off: "p3", on: "p8" } }]);
    await pad.choose("data-key", "sub");
    await pad.choose("data-choice-option-id", "home");
    expect(pad.people()).toEqual(["p1", "p5", "p8", "p9", "p11", "p12", "p2", "p3"]);
  });

  it("a new set starts with the six again: the same change can be made in it, and the point is hers", async () => {
    const change: Spec = ["volleyball.sub", { by: "H", off: "p3", on: "p8" }];
    const pad = await open([...PLAYED, change, ...points(24, 0), rally("H", { serving: "A" })]);
    expect(pad.half("home").foot!.map(({ value }) => value)).toEqual(["0/2", "0/6"]);
    await pad.point("home");
    await pad.choose("data-role", "phone-add-detail");
    expect(plain(pad.html())).toMatch(/1 Mara Voss 3 Lea Brandt 5 Ida Holm 9 Carla Mendes 11 Tessa Boon 12 Freya Lund Bench 2 Emma Clarke 7 Yuki Ito 8 Nadia Haas/);
    await pad.choose("data-answer", "p3");
    await pad.choose("data-key", "sub");
    await pad.choose("data-choice-option-id", "home");
    await pad.choose("data-candidate-id", "p3");
    await pad.choose("data-candidate-id", "p8");
    await pass(12_000);
    expect(pad.server.standing()).toEqual([
      { type: "volleyball.rally", payload: { wonBy: "H", scorer: "p3" } },
      { type: "volleyball.sub", payload: { by: "H", off: "p3", on: "p8" } },
    ]);
  });

  it("a coach who started another six: whoever is not in the six on the sheet can come off too, and one of the six come on", async () => {
    const pad = await open(PLAYED);
    await pad.choose("data-key", "sub");
    await pad.choose("data-choice-option-id", "home");
    expect(pad.asks()).toMatch(/12 Freya Lund MB Bench 2 Emma Clarke 8 Nadia Haas Cancel$/);
    await pad.choose("data-candidate-id", "p8");
    expect(pad.asks()).toMatch(/#8 Nadia Haas comes off\. 2 Emma Clarke On court 1 Mara Voss S 3 Lea Brandt OH/);
    await pad.choose("data-candidate-id", "p3");
    await pass(12_000);
    expect(pad.server.standing()).toEqual([{ type: "volleyball.sub", payload: { by: "H", off: "p8", on: "p3" } }]);
  });

  it("the libero is in no substitution, and nobody comes on who is out: for the match, or for this set", async () => {
    const liberoOn: Spec = ["core.lineup.replacement", { side: "H", off: "p12", on: { personId: "p7", slot: "starting", orderNo: 8 }, exemption: "libero" }];
    const out = (person: string, level: string): Spec => ["volleyball.sanction", { by: "H", level, person }];
    const pad = await open([...PLAYED, liberoOn, out("p2", "expulsion"), out("p8", "disqualification")]);
    await pad.choose("data-key", "sub");
    await pad.choose("data-choice-option-id", "home");
    expect(pad.people(), "whoever is out can still come off").toEqual(["p1", "p3", "p5", "p9", "p11", "p2", "p8", "p12"]);
    await pad.choose("data-candidate-id", "p3");
    expect(pad.people()).toEqual(["p12", "p1", "p5", "p9", "p11"]);
    const next = await open([...PLAYED, out("p2", "expulsion"), out("p8", "disqualification"), ...points(24, 0)]);
    await next.choose("data-key", "sub");
    await next.choose("data-choice-option-id", "home");
    await next.choose("data-candidate-id", "p3");
    expect(next.people()[0], "her set is over").toBe("p2");
    expect(next.people()).not.toContain("p8");
  });

  it.each(["disqualification", "expulsion"])("a player the coach started from the bench, sent off by %s: she can come off", async (level) => {
    const sentOff: Spec = ["volleyball.sanction", { by: "H", level, person: "p8" }];
    const pad = await open([...PLAYED, sentOff]);
    await pad.choose("data-key", "sub");
    await pad.choose("data-choice-option-id", "home");
    expect(pad.asks()).toMatch(/12 Freya Lund MB Bench 2 Emma Clarke 8 Nadia Haas Cancel$/);
    await pad.choose("data-candidate-id", "p8");
    expect(pad.people()).toEqual(["p2", "p1", "p3", "p5", "p9", "p11", "p12"]);
    await pad.choose("data-candidate-id", "p2");
    expect([pad.sheet(), pad.line()]).toEqual([null, "Sub, Falcons: #2 Emma Clarke for #8 Nadia Haas"]);
    await pass(12_000);
    expect(pad.server.standing()).toEqual([{ type: "volleyball.sub", payload: { by: "H", off: "p8", on: "p2" } }]);
  });

  it("everybody on the bench is out: nobody can come on, so the team is all that is asked", async () => {
    const pad = await open([...PLAYED, ...["p2", "p8"].map((person): Spec => ["volleyball.sanction", { by: "H", level: "disqualification", person }])]);
    await pad.choose("data-key", "sub");
    await pad.choose("data-choice-option-id", "home");
    expect([pad.sheet(), pad.line()]).toEqual([null, "Sub: Falcons"]);
  });

  it("another scorer puts the libero on: an open substitution closes, for one of the six is off", async () => {
    const pad = await open(PLAYED);
    await pad.choose("data-key", "sub");
    await pad.choose("data-choice-option-id", "home");
    pad.server.theirs("core.lineup.replacement", { side: "H", off: "p12", on: { personId: "p7", slot: "starting", orderNo: 8 }, exemption: "libero" });
    await pad.refresh();
    expect(pad.sheet()).toBe(null);
  });

  it("a team without a line-up: its substitution is one tap", async () => {
    const pad = await open(PLAYED, { lineups: { home: INDOOR.home, away: { entrantId: "A", slots: [] } } });
    await pad.choose("data-key", "sub");
    await pad.choose("data-choice-option-id", "away");
    expect([pad.sheet(), pad.line()]).toEqual([null, "Sub: Harbour Sharks"]);
    await pass(12_000);
    expect(pad.server.standing()).toEqual([{ type: "volleyball.sub", payload: { by: "A" } }]);
  });

  it("the libero comes on for one of the six, and off again for her", async () => {
    const pad = await open(PLAYED);
    await pad.choose("data-key", "libero");
    expect(pad.asks()).toMatch(/^Who comes off\? Falcons\. The libero, #7 Yuki Ito, comes on\./);
    await pad.choose("data-candidate-id", "p12");
    expect([pad.sheet(), pad.line()]).toEqual([null, "Libero, Falcons: #7 Yuki Ito for #12 Freya Lund"]);
    await pad.choose("data-key", "libero");
    expect(pad.people()).toEqual(["p7"]);
    await pad.choose("data-candidate-id", "p7");
    expect([pad.asks().startsWith("Who comes on? Back Falcons. #7 Yuki Ito comes off."), pad.people()]).toEqual([true, ["p12"]]);
    await pad.choose("data-candidate-id", "p12");
    expect(pad.line()).toBe("Libero, Falcons: #12 Freya Lund for #7 Yuki Ito");
    await pass(12_000);
    expect(pad.server.standing().map(({ type, payload }) => [type, payload.off, (payload.on as { personId: string }).personId, payload.exemption])).toEqual([
      ["core.lineup.replacement", "p12", "p7", "libero"],
      ["core.lineup.replacement", "p7", "p12", "libero"],
    ]);
    expect(pad.half("home").foot![1]!.value, "no substitution").toBe("0/6");
  });

  it("a libero exchange that is saved can still be taken back, one at a time: she is off again, and may come on for the right player", async () => {
    const pad = await open(PLAYED);
    const comesOn = async (off: string) => {
      await pad.choose("data-key", "libero");
      await pad.choose("data-candidate-id", off);
      await pass(12_000);
    };
    await comesOn("p3");
    expect(pad.server.standing().map(({ payload }) => payload.off), "saved").toEqual(["p3"]);
    await pad.key("undo");
    await pass(12_000);
    expect([pad.server.standing(), pad.line()]).toEqual([[], "Entry undone"]);
    // #12 plays another position than #3: exchanged back in place of taken back, the engine would refuse this.
    await comesOn("p12");
    expect(pad.server.standing().map(({ payload }) => payload.off)).toEqual(["p12"]);
    await pad.choose("data-key", "libero");
    expect(pad.people(), "she is on court").toEqual(["p7"]);
  });

  it("another scorer records the same time-out first: the sheet closes", async () => {
    const pad = await open(PLAYED);
    await pad.choose("data-key", "timeout");
    pad.server.theirs("volleyball.timeout", { by: "H" });
    await pad.refresh();
    expect(pad.sheet()).toBe(null);
  });
});

describe("sanctions and injuries", () => {
  it("a penalty: the level, the player or an official, and then where to tap", async () => {
    const pad = await open(PLAYED);
    await pad.choose("data-key", "more");
    expect(pad.more()).toEqual({ rows: ["sanction-home", "sanction-away", "injured-home", "injured-away"], forms: [] });
    await pad.choose("data-more", "sanction-away");
    expect(pad.asks()).toMatch(/^Sanction Harbour Sharks Warning Penalty Point to the other team Expulsion Out for this set Disqualification Out for the match/);
    await pad.choose("data-choice-option-id", "penalty");
    expect(pad.asks()).toMatch(/^Penalty Back Harbour Sharks\. Who\? 4 Petra Novak S .* 17 Holly Baker MB Ruth Ellison Coach/);
    await pad.choose("data-candidate-id", "p17");
    expect([pad.sheet(), pad.line(), pad.half("away").card]).toEqual([null, "Penalty: #17 Holly Baker. Tap the point to Falcons", { tone: "dismissal", label: "Penalty" }]);
    await pass(12_000);
    expect(pad.server.standing()).toEqual([{ type: "volleyball.sanction", payload: { by: "A", level: "penalty", person: "p17" } }]);
  });

  it("a team with only its coach on the sheet: the sanction is his when the scorer says so, and else the team's", async () => {
    for (const [answer, person] of [["coach", { person: "coach" }], [null, {}]] as const) {
      const pad = await open(PLAYED, { lineups: { home: INDOOR.home, away: { entrantId: "A", slots: [COACH] } } });
      await pad.choose("data-key", "more");
      await pad.choose("data-more", "sanction-away");
      await pad.choose("data-choice-option-id", "warning");
      expect(pad.people()).toEqual(["coach"]);
      if (answer === null) await pad.choose("data-role", "v3-person-none");
      else await pad.choose("data-candidate-id", answer);
      await pass(12_000);
      expect(pad.server.standing()).toEqual([{ type: "volleyball.sanction", payload: { by: "A", level: "warning", ...person } }]);
      await takeDown();
    }
  });

  it("an expulsion asks whether the team can play on: yes is the sanction alone, no ends the match", async () => {
    const pad = await open(PLAYED);
    const expel = async (answer: string) => {
      await pad.choose("data-key", "more");
      await pad.choose("data-more", "sanction-away");
      await pad.choose("data-choice-option-id", "expulsion");
      await pad.choose("data-candidate-id", "p17");
      expect(pad.asks()).toMatch(/^Can Harbour Sharks still field six players\? Back Expulsion: #17 Holly Baker Yes, play on No\./);
      await pad.choose("data-choice-option-id", answer);
    };
    await expel("yes");
    expect([pad.sheet(), pad.line()]).toEqual([null, "Expulsion: #17 Holly Baker"]);
    await pass(12_000);
    expect(pad.server.standing()).toEqual([{ type: "volleyball.sanction", payload: { by: "A", level: "expulsion", person: "p17" } }]);
    await expel("no");
    await pass(12_000);
    expect(pad.fromHost().spec!.result).toContain("Falcons");
  });

  it("a card is for its set", async () => {
    const pad = await open([...PLAYED, ["volleyball.sanction", { by: "A", level: "warning", person: "p17" }], ...points(23, 0)]);
    expect(pad.half("away").card).toEqual({ tone: "caution", label: "Warning" });
    await pad.point("home");
    expect([pad.line(), pad.half("away").card]).toEqual(["Set: Falcons", null]);
  });

  it("injured, no sub: who of the six, and the team is one short", async () => {
    const pad = await open(PLAYED);
    await pad.choose("data-key", "more");
    await pad.choose("data-more", "injured-home");
    await pad.choose("data-candidate-id", "p5");
    expect([pad.sheet(), pad.line()]).toEqual([null, "Injured, no sub: #5 Ida Holm"]);
    await pass(12_000);
    expect(pad.server.standing()).toEqual([{ type: "core.lineup.retirement", payload: { side: "H", personId: "p5", reason: "injured" } }]);
  });
});

describe("Set score", () => {
  it("is the last key before a set's first point, and closes when another scorer starts the set", async () => {
    const pad = await open([START, set(25, 20)]);
    expect(pad.keys()).toEqual(["timeout", "sub", "libero", "more", "setScore"]);
    await pad.choose("data-key", "setScore");
    expect([pad.sheet(), pad.asks().startsWith("Set 2 ")]).toEqual(["Set score", true]);
    await pad.type("aria-label", "Points — Home", "25");
    await pad.type("aria-label", "Points — Away", "17");
    await pad.confirm();
    expect([pad.sheet(), pad.line(), pad.board().tally]).toEqual([null, "Set score: 25–17", "2:0"]);
    await pass(12_000);
    expect(pad.server.standing()).toEqual([{ type: "volleyball.set.summary", payload: { home: 25, away: 17 } }]);
    await pad.choose("data-key", "setScore");
    pad.server.theirs("volleyball.rally", { wonBy: "A", serving: "A" });
    await pad.refresh();
    expect(pad.sheet()).toBe(null);
  });
});

it("Add detail asks who won the point, by number, with whoever came on, and the one entry goes out with the answer", async () => {
  const pad = await open([...PLAYED, ["volleyball.sub", { by: "H", off: "p3", on: "p8" }]]);
  await pad.point("home");
  expect([pad.sheet(), pad.line()]).toEqual([null, "Point: Falcons"]);
  await pad.choose("data-role", "phone-add-detail");
  expect(pad.sheet()).toBe("Which player won it?");
  expect(plain(pad.html())).toMatch(/Falcons\. The point is recorded\. 1 Mara Voss 5 Ida Holm 8 Nadia Haas 9 /);
  await pad.choose("data-answer", "p8");
  expect(pad.line()).toBe("Point: #8 Nadia Haas");
  await pass(12_000);
  expect(pad.server.standing()).toEqual([{ type: "volleyball.rally", payload: { wonBy: "H", scorer: "p8" } }]);
});

it("the line of every entry has room for all its words on the smallest phone, in four languages", async () => {
  let checked = 0;
  for (const dict of [enUi, esUi, frUi, nlUi]) {
    const t = say(dict);
    const entries: Spec[] = [rally("H"), ["volleyball.timeout", { by: "A" }], ["volleyball.sub", { by: "H", off: "p3", on: "p8" }], ...volleyballPadRules.sanctionLevels.map((level): Spec => ["volleyball.sanction", { by: "A", level, person: "p17" }])];
    for (const entry of entries) {
      const pad = await open([...PLAYED, entry], { skin: resolvePad("volleyball", t)! });
      const last = pad.fromHost().spec!.last!;
      expect(last, entry[0]).toBeDefined();
      expect(linesOf(pad.html(), last, 320, t), last).toBeLessThanOrEqual(2);
      checked += 1;
      await takeDown();
    }
  }
  expect(checked).toBe(28);
});
