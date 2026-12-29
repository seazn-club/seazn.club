// What the next point or goal can decide, as the scorer reads it: the REAL host over a real match, folded by the real engine, on the phone's own board
// and on the pad from 768 up. The scores are the rulebooks': BWF Law 7 (21, two clear, the 30th point wins), ITTF 2.11 (11, two clear), FIVB 6 (25,
// two clear, the fifth set to 15) and IIHF 84.1 (the first goal of overtime). Table tennis and volleyball have no board of their own for a phone, so
// the second pad is what a phone gets too.
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { LineupPair } from "@seazn/engine/core";
import { builtinModules } from "@seazn/engine/sports";
import { propsOf } from "@/components/__tests__/_hook-harness";
import enUi from "@/dictionaries/en/ui.json";
import type { QueueStore } from "../../../queue-store";
import { resolvePad } from "../../registry";
import { Scorebug, type ScorebugProps } from "../../scorebug";
import { say } from "../../skins/__tests__/_football-phone";
import { hockey, lineupsFor, periodCfg } from "../../__tests__/_period-fold";
import { IIHF, TEAMS } from "../../skins/__tests__/_ice-phone";
import type { Spec } from "./_ledger";
import { all, mount, mountHost, one, pass, takeDown, type Match } from "./_pad-rig";

const screen = vi.hoisted((): { mode: "phone" | "wide" } => ({ mode: "phone" }));
vi.mock("../use-phone-pad", () => ({ usePhonePad: () => screen.mode }));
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
  screen.mode = "phone";
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const team = (entrantId: string, ...people: string[]): LineupPair["home"] => ({ entrantId, slots: people.map((personId, i) => ({ personId, slot: "starting", orderNo: i + 1 })) });
const SINGLES: LineupPair = { home: team("H", "H1"), away: team("A", "A1") };
const PAIRS: LineupPair = { home: team("H", "H1", "H2"), away: team("A", "A1", "A2") };
const PEOPLE = { H1: "Mara Lindqvist", H2: "Tola Okafor", A1: "Ines Carvalho", A2: "Petra Moreau" };

type Sport = "badminton" | "tabletennis" | "volleyball";
const summaryOf: Readonly<Record<Sport, string>> = { badminton: "badminton.game.summary", tabletennis: "tabletennis.game.summary", volleyball: "volleyball.set.summary" };
const matchOf = (sport: Sport, opened: readonly Spec[], over: { cfg?: Record<string, unknown>; lineups?: LineupPair } = {}): Match => {
  const { configSchema } = builtinModules.find(({ key }) => key === sport)!;
  return { sport, skin: resolvePad(sport, say(enUi))!, cfg: configSchema.parse(over.cfg ?? {}), lineups: over.lineups ?? SINGLES, names: { home: "Lindqvist", away: "Carvalho" }, personNames: PEOPLE, opened };
};
/** The finished games or sets, then the rallies of this one: level for as long as both have points, and the rest for the side that has more. */
const at = (sport: Sport, done: readonly (readonly [number, number])[], [home, away]: readonly [number, number]): Spec[] => {
  const rally = (wonBy: string): Spec => [`${sport}.rally`, { wonBy }];
  const level = Math.min(home, away);
  return [
    ["core.start"],
    ...done.map(([h, a]): Spec => [summaryOf[sport], { home: h, away: a }]),
    ...Array.from({ length: level }, () => [rally("H"), rally("A")]).flat(),
    ...Array.from({ length: Math.max(home, away) - level }, () => rally(home > away ? "H" : "A")),
  ];
};

/** The call of each half, home first, and whether its button says it too. */
type Calls = readonly [string | null, string | null];
const wide = async (match: Match) => {
  screen.mode = "wide";
  const { host } = await mountHost(match);
  const bug = () => propsOf(host.tree().find((e) => e.type === Scorebug)!) as unknown as ScorebugProps;
  const halves = () => {
    const html = renderToStaticMarkup(<Scorebug {...bug()} />);
    return (["home", "away"] as const).map((side) => one(html, "data-side", side));
  };
  return {
    calls: () => halves().map(({ inside }) => all(inside, "data-role", "v3-scorebug-call")[0]?.text ?? null) as unknown as Calls,
    halves,
    strip: () => bug().spec.strip.map(({ value }) => value),
    point: async (side: 0 | 1) => {
      bug().onTap!(bug().spec.halves[side]!.tapEvent!);
      await pass(400);
    },
  };
};
const phone = async (match: Match) => {
  const pad = await mount(match);
  return { ...pad, calls: () => (["home", "away"] as const).map((side) => (all(one(pad.html(), "data-half", side).inside, "data-role", "phone-call")[0]?.text ?? "") || null) as unknown as Calls };
};

const NONE: Calls = [null, null];
const ROWS: readonly (readonly [says: string, sport: Sport, done: readonly (readonly [number, number])[], points: readonly [number, number], calls: Calls, over?: Parameters<typeof matchOf>[2]])[] = [
  ["badminton, 20–18", "badminton", [], [20, 18], ["Game point", null]],
  ["badminton, 20–20: setting, and nobody has one", "badminton", [], [20, 20], NONE],
  ["badminton, 20–21 in it", "badminton", [], [20, 21], [null, "Game point"]],
  ["badminton, the golden point at 29–29: both have it", "badminton", [], [29, 29], ["Game point", "Game point"]],
  ["badminton, a game up: match point", "badminton", [[21, 12]], [20, 3], ["Match point", null]],
  ["badminton, a game down it is game point", "badminton", [[12, 21]], [20, 3], ["Game point", null]],
  ["badminton, the golden point of the last game: match point for both", "badminton", [[21, 12], [12, 21]], [29, 29], ["Match point", "Match point"]],
  ["badminton doubles", "badminton", [], [18, 20], [null, "Game point"], { lineups: PAIRS }],
  ["badminton, between two games", "badminton", [[21, 12]], [0, 0], NONE],
  ["badminton, the match is over", "badminton", [[21, 12], [21, 12]], [0, 0], NONE],
  ["table tennis, 10–9", "tabletennis", [], [10, 9], ["Game point", null]],
  ["table tennis, 10–10", "tabletennis", [], [10, 10], NONE],
  ["table tennis doubles, 11–12 in the third with two games won", "tabletennis", [[5, 11], [5, 11]], [11, 12], [null, "Match point"], { lineups: PAIRS }],
  ["table tennis, the match is over", "tabletennis", [[5, 11], [5, 11], [5, 11]], [0, 0], NONE],
  ["volleyball, 24–20", "volleyball", [], [24, 20], ["Set point", null]],
  ["volleyball, 24–24", "volleyball", [], [24, 24], NONE],
  ["volleyball, 14–13 in the fifth", "volleyball", [[25, 20], [20, 25], [25, 20], [20, 25]], [14, 13], ["Match point", null]],
  ["volleyball with a cap of 27: at 26–26 both have it", "volleyball", [], [26, 26], ["Set point", "Set point"], { cfg: { cap: 27 } }],
  ["volleyball, the match is over", "volleyball", [[25, 20], [25, 20], [25, 20]], [0, 0], NONE],
];

describe("game point, set point and match point", () => {
  for (const [says, sport, done, points, calls, over] of ROWS) {
    it(`the pad from 768 up: ${says}`, async () => {
      const pad = await wide(matchOf(sport, at(sport, done, points), over));
      expect(pad.calls()).toEqual(calls);
    });
    if (sport !== "badminton") continue;
    it(`the phone board: ${says}`, async () => {
      const pad = await phone(matchOf(sport, at(sport, done, points), over));
      expect(pad.calls()).toEqual(calls);
    });
  }

  it("it comes and goes with the points, on both", async () => {
    const opened = at("badminton", [], [20, 20]);
    const pad = await wide(matchOf("badminton", opened));
    const seen = [pad.calls()];
    for (const side of [0, 1, 1] as const) {
      await pad.point(side);
      seen.push(pad.calls());
    }
    expect(seen).toEqual([NONE, ["Game point", null], NONE, [null, "Game point"]]);
    await takeDown();

    screen.mode = "phone";
    const small = await phone(matchOf("badminton", opened));
    for (const tap of ["home", "away"] as const) {
      const { board } = small.fromHost().spec!;
      if (board.kind !== "halves") throw new Error("a board of two halves");
      small.fromHost().onAction({ event: board.halves[tap === "home" ? 0 : 1]!.tap! });
      await pass(400);
      expect(small.calls(), tap).toEqual(tap === "home" ? ["Game point", null] : NONE);
    }
  });

  it("Time is called at 20–18: the match is over, and there is no next point", async () => {
    const timed = matchOf("badminton", [...at("badminton", [], [20, 18]), ["core.time_called"]], { cfg: { timed: true } });
    expect((await wide(timed)).calls()).toEqual(NONE);
    await takeDown();
    screen.mode = "phone";
    expect((await phone(timed)).calls()).toEqual(NONE);
  });

  it("the half's button says it with the name, and still what a tap does", async () => {
    const pad = await wide(matchOf("badminton", at("badminton", [], [20, 18])));
    const names = pad.halves().map(({ tag }) => tag.match(/aria-label="([^"]*)"/)![1]);
    expect(names).toEqual(["Mara Lindqvist, Serving, Game point Tap to award the rally", "Ines Carvalho Tap to award the rally"]);
  });
});

describe("the games in the bar of badminton's phone pad", () => {
  it("the word stands beside the score, and not only for a screen reader", async () => {
    const pad = await phone(matchOf("badminton", at("badminton", [[21, 12], [12, 21]], [0, 0])));
    const bar = pad.html().split('data-role="phone-tally"')[1]!.split('data-role="v3-queue-status"')[0]!;
    const [word, figures] = [...bar.matchAll(/<span class="([^"]*)">([^<]*)<\/span>/g)].map(([, look, text]) => ({ look: look!.split(" "), text }));
    expect([word!.text, figures!.text]).toEqual(["Games ", "1:1"]);
    expect(word!.look).not.toContain("sr-only");
  });
});

describe("overtime that the next goal ends", () => {
  const advance = (to: string): Spec => ["icehockey.period.advance", { to }];
  const regulation: Spec[] = [["core.start"], advance("P2"), advance("P3")];
  const clock = (period: string): Spec => ["icehockey.clock", { running: true, at: { period, elapsed: 0 } }];
  const match = (opened: readonly Spec[], cfg: unknown = IIHF): Match => ({ sport: "icehockey", skin: resolvePad("icehockey", say(enUi))!, cfg, lineups: TEAMS, names: { home: "Westbrook", away: "Eastfield" }, opened });
  const SAYS = "Next goal wins";
  const PLAYED_OUT = { ...(IIHF as object), overtime: { kind: "periods", count: 1, minutes: 10 } };
  const STAGES: readonly (readonly [string, readonly Spec[], unknown, boolean])[] = [
    ["the third period, level", [...regulation, clock("P3")], IIHF, false],
    ["sudden-death overtime", [...regulation, advance("FT"), clock("OT")], IIHF, true],
    ["overtime that is played to its end", [...regulation, advance("FT"), clock("OT")], PLAYED_OUT, false],
    ["the shoot-out", [...regulation, advance("FT"), advance("FT")], IIHF, false],
    ["a goal has ended it", [...regulation, advance("FT"), ["icehockey.goal", { by: "H" }]], IIHF, false],
  ];

  it.each(STAGES)("%s", async (_stage, opened, cfg, says) => {
    const pad = await wide(match(opened, cfg));
    expect(pad.strip().includes(SAYS), "from 768 up").toBe(says);
    await takeDown();
    screen.mode = "phone";
    const small = await mount(match(opened, cfg));
    expect(small.html().includes(SAYS), "on the phone").toBe(says);
    if (says) expect(one(small.html(), "data-role", "phone-clock-words").text).toBe(SAYS);
  });

  it("field hockey with the same overtime says it too", async () => {
    const cfg = periodCfg(hockey, { overtime: { kind: "sudden_death", minutes: 5, skaters: 7 }, shootout: { attempts: 5 } });
    const opened: Spec[] = [["core.start"], ...["Q2", "Q3", "Q4", "FT"].map((to): Spec => ["hockey.period.advance", { to }])];
    const pad = await wide({ ...match(opened, cfg), sport: "hockey", skin: resolvePad("hockey", say(enUi))!, lineups: lineupsFor(hockey, cfg) });
    expect(pad.strip()).toContain(SAYS);
  });
});
