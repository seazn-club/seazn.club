// More on the phone pad while it is open: its rows are the ones it opened with. The sheet stands on the bottom of the screen, so one row more pushes
// every other one up, under a thumb that is already on its way. Every sport with a phone board, in the real host over the real engine, with another scorer
// on the same match. Which rows a sport has is in its own tests.
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { builtinModules } from "@seazn/engine/sports";
import { defaultLineupPair } from "@seazn/engine/testkit";
import enUi from "@/dictionaries/en/ui.json";
import { propsOf, renderIsland } from "@/components/__tests__/_hook-harness";
import { HOLD_MS } from "../../../queue";
import type { QueueStore } from "../../../queue-store";
import type { PadActionView } from "../../../view-model";
import { cricketLineups, ballSeq } from "../../__tests__/_cricket-fold";
import { footballCfg, lineupsFor } from "../../__tests__/_football-fold";
import { hockey, icehockey, lineupsFor as periodLineups, shootoutCfgOf } from "../../__tests__/_period-fold";
import { hasPhoneBoard, resolvePad } from "../../registry";
import { numbered, say } from "../../skins/__tests__/_football-phone";
import * as ice from "../../skins/__tests__/_ice-phone";
import { MORE_SHEET_KEY, type TileSpec } from "../../types";
import { PhonePad, type PhonePadProps } from "../phone-pad";
import type { PhoneBoardKey } from "../types";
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

const bodyOf = (html: string) => {
  const body = html.slice(html.indexOf('<div class="flex flex-col gap-2 px-3.5 pb-3.5 pt-2">'));
  return body.slice(0, body.indexOf('<div class="phone-foot'));
};
/** What the open list takes up on the screen: every word and every class in it, in its order. Not whether a row can be tapped, nor what is only read out. */
const drawn = (html: string) =>
  bodyOf(html)
    .replace(/<span class="sr-only">[^<]*<\/span>/g, "")
    .replace(/<span class="invisible">([^<]*)<\/span>/g, "$1")
    .replaceAll(' disabled=""', "");
/** The rows that take a tap, by what they say, and how many there are in all. */
const rowsOf = (html: string) => {
  const rows = [...bodyOf(html).matchAll(/<button([^>]*)>([\s\S]*?)<\/button>/g)];
  return { all: rows.length, on: rows.filter(([, tag]) => !tag!.includes('disabled=""')).map(([, , inside]) => plain(inside!)) };
};
const names = { home: "Westbrook FC", away: "Harbour Town" };
const at = (period: string, elapsed: number) => ({ period, elapsed });
const ball = ballSeq();
const bowled = (bowler = "A-11"): Spec => ball("cricket.ball", { striker: "H-1", nonStriker: "H-2", bowler }) as Spec;
const [HOCKEY, ICE] = [hockey, icehockey].map((module) => shootoutCfgOf(module as never).cfg);
const cricketModule = builtinModules.find(({ key }) => key === "cricket")!;
const T20 = cricketModule.configSchema.parse({});
const TEST_MATCH = cricketModule.configSchema.parse({ inningsPerSide: 2, ballsPerInnings: null });
const [BADMINTON, TENNIS] = ["badminton", "tennis"].map((sport) => builtinModules.find(({ key }) => key === sport)!) as [(typeof builtinModules)[number], (typeof builtinModules)[number]];
const CHESS = builtinModules.find(({ key }) => key === "boardgame")!;
const CARROM = builtinModules.find(({ key }) => key === "carrom")!;
const GENERIC = builtinModules.find(({ key }) => key === "generic")!;
const [TABLETENNIS, VOLLEYBALL] = ["tabletennis", "volleyball"].map((sport) => builtinModules.find(({ key }) => key === sport)!) as [(typeof builtinModules)[number], (typeof builtinModules)[number]];
/** Each match as More opens on it, and what another scorer records then, one entry after the other. `none`: this sport's board has a key for everything,
 *  and nothing is left for More. `fixed`: the rows are the same ones all through a match, and only which of them take a tap changes. `anew`: so are they here, but a row
 *  for what he has just recorded is off, or it would be recorded twice. In a list opened anew it takes a tap again. By the entry, which row that is. */
const MATCHES: Record<string, { match: Match; theirs: readonly Spec[]; none?: true; fixed?: true; anew?: Readonly<Record<string, string>> }> = {
  cricket: {
    match: { sport: "cricket", skin: resolvePad("cricket", en), cfg: T20, lineups: cricketLineups(), names, opened: [["core.start"], bowled()] },
    theirs: [bowled(), bowled(), bowled(), bowled(), bowled(), bowled("A-10"), ["cricket.innings.close", { reason: "other" }]],
  },
  badminton: {
    match: { sport: "badminton", skin: resolvePad("badminton", en), cfg: BADMINTON.configSchema.parse({}), lineups: defaultLineupPair(BADMINTON.positions), names },
    theirs: [["badminton.rally", { wonBy: "H" }]],
    none: true,
  },
  tennis: {
    match: { sport: "tennis", skin: resolvePad("tennis", en), cfg: TENNIS.configSchema.parse({}), lineups: defaultLineupPair(TENNIS.positions), names },
    theirs: [["tennis.point", { by: "H" }]],
    none: true,
  },
  tabletennis: {
    match: { sport: "tabletennis", skin: resolvePad("tabletennis", en), cfg: TABLETENNIS.configSchema.parse({}), lineups: defaultLineupPair(TABLETENNIS.positions), names },
    theirs: [["tabletennis.rally", { wonBy: "H", serving: "H" }], ["tabletennis.sanction", { by: "A", level: "warning" }], ["tabletennis.timeout", { by: "H" }]],
    anew: { "tabletennis.sanction": "card-away", "tabletennis.timeout": "timeout-home" },
  },
  volleyball: {
    match: { sport: "volleyball", skin: resolvePad("volleyball", en), cfg: VOLLEYBALL.configSchema.parse({}), lineups: defaultLineupPair(VOLLEYBALL.positions), names },
    theirs: [["volleyball.rally", { wonBy: "H", serving: "H" }], ["volleyball.timeout", { by: "H" }], ["volleyball.sanction", { by: "A", level: "warning" }]],
    anew: { "volleyball.sanction": "sanction-away" },
  },
  boardgame: {
    match: { sport: "boardgame", skin: resolvePad("boardgame", en), cfg: CHESS.configSchema.parse({}), lineups: defaultLineupPair(CHESS.positions), names },
    theirs: [["boardgame.pairing", { white: "A" }], ["boardgame.pairing", { board: 4 }], ["boardgame.result", { winner: "H" }]],
    none: true,
  },
  carrom: {
    match: { sport: "carrom", skin: resolvePad("carrom", en), cfg: CARROM.configSchema.parse({}), lineups: defaultLineupPair(CARROM.positions), names },
    theirs: [["carrom.board.summary", { winner: "H", opponentCoinsLeft: 6 }], ["carrom.game.adjust", { entrantId: "A", delta: 2, reason: "due_coins" }], ["carrom.game.adjust", { entrantId: "H", delta: -6, reason: "foul" }]],
    fixed: true,
  },
  football: {
    match: { sport: "football", skin: resolvePad("football", en), cfg: footballCfg({ sinBinMinutes: 10 }), lineups: numbered(lineupsFor(footballCfg())), names, opened: [["core.start"], ["football.clock", { at: at("H1", 0), running: true }]] },
    theirs: [["football.sinbin.start", { by: "H", person: "H-p6", at: at("H1", 1) }], ["football.sinbin.start", { by: "A", person: "A-p4", at: at("H1", 2) }], ["football.sinbin.end", { by: "H", person: "H-p6", at: at("H1", 3) }], ["football.period", { phase: "HT", at: at("H1", 4) }]],
  },
  generic: {
    match: { sport: "generic", skin: resolvePad("generic", en), cfg: GENERIC.configSchema.parse(GENERIC.variants.score), lineups: defaultLineupPair(GENERIC.positions), names },
    theirs: [["generic.score", { by: "H", points: 2 }], ["generic.score", { by: "A", points: 5 }], ["generic.score", { by: "H", points: -1 }]],
    fixed: true,
  },
  hockey: {
    match: { sport: "hockey", skin: resolvePad("hockey", en), cfg: HOCKEY, lineups: numbered(periodLineups(hockey as never, HOCKEY)), names, opened: [["core.start"], ["hockey.clock", { at: at("Q1", 0), running: true }]] },
    theirs: [["hockey.suspension.start", { by: "H", class: "green", at: at("Q1", 1) }], ["hockey.suspension.start", { by: "A", class: "yellow", at: at("Q1", 2) }], ["hockey.period.advance", { to: "Q2", at: at("Q1", 3) }]],
  },
  icehockey: {
    match: { sport: "icehockey", skin: ice.skinOf(en), cfg: ICE, lineups: numbered(periodLineups(icehockey as never, ICE)), names, opened: [["core.start"], ["icehockey.clock", { at: at("P1", 0), running: true }]] },
    theirs: [["icehockey.suspension.start", { by: "H", class: "minor", at: at("P1", 1) }], ["icehockey.suspension.start", { by: "A", class: "major", at: at("P1", 2) }], ["icehockey.period.advance", { to: "P2", at: at("P1", 3) }]],
  },
};
const PHONE_SPORTS = builtinModules.map(({ key }) => key).filter(hasPhoneBoard);

describe("another scorer records while More is open", () => {
  // Ice hockey's is not in the registry yet.
  it("every sport with a phone board is here", () => expect(Object.keys(MATCHES).sort()).toEqual([...new Set([...PHONE_SPORTS, "icehockey"])].sort()));

  it.each(Object.keys(MATCHES))("%s: no row comes, goes, moves or says anything else, whatever he records; the next time it opens it is as the match is", async (sport) => {
    const { match, theirs, none, fixed, anew } = MATCHES[sport]!;
    const pad = await mount(match);
    const open = async () => {
      pad.fromHost().onOpenSheet(MORE_SHEET_KEY);
      await pass(400);
      expect(pad.sheet()).toBe("More actions");
      return drawn(pad.html());
    };
    const first = await open();
    const { all, on: atFirst } = rowsOf(pad.html());
    expect(none === true ? all === 0 : all > 2, `${all} rows`).toBe(true);
    for (const [type, payload] of theirs) {
      pad.server.theirs(type, payload as Payload);
      await pad.refresh();
      expect(drawn(pad.html()), type).toBe(first);
    }
    const { on } = rowsOf(pad.html());
    await pad.outside();
    const then = await open();
    if (none === true) return expect(then).toBe(first);
    if (fixed === true) {
      expect(then).toBe(first);
      return expect(rowsOf(pad.html()).on, "rig: what he recorded changes what takes a tap").not.toEqual(atFirst);
    }
    if (anew !== undefined) {
      expect(then).toBe(first);
      expect(on.length, "some of the open one are off by then").toBeLessThan(all);
      return expect(rowsOf(pad.html()).on).toEqual(atFirst);
    }
    expect(then, "rig: what he recorded changes the list").not.toBe(first);
    expect(on.length, "and some of the old one are off by then").toBeLessThan(all);
    expect(rowsOf(pad.html()).on, "what still took a tap is there to be tapped now").toEqual(expect.arrayContaining(on));
  });

  /** The rows that take a tap: a tile and a form of the engine's can have the same name. */
  const live = (html: string) =>
    [...bodyOf(html).matchAll(/<button([^>]*)>([\s\S]*?)<\/button>/g)].filter(([, tag]) => !tag!.includes('disabled=""')).map(([, tag, inside]) => `${/data-more="([^"]*)"/.exec(tag!)?.[1] ?? "form"}: ${plain(inside!)}`);
  /** The list opens on the match, he records these, and it is closed and opened again: what went off in the open one, and what takes a tap in the new one. */
  const through = async (sport: string, theirs: readonly Spec[]) => {
    const { match } = MATCHES[sport]!;
    const pad = await mount(match);
    const open = async () => {
      pad.fromHost().onOpenSheet(MORE_SHEET_KEY);
      await pass(400);
      return live(pad.html());
    };
    const first = await open();
    for (const [type, payload] of theirs) pad.server.theirs(type, payload as Payload);
    await pad.refresh();
    const held = live(pad.html());
    await pad.outside();
    const now = await open();
    return { off: first.filter((row) => !held.includes(row)), now };
  };

  it.each(Object.keys(MATCHES).flatMap((sport) => MATCHES[sport]!.theirs.map((_, i) => ({ sport, n: i + 1 }))))("$sport, after $n of his entries: a row that is off had to be, there is no such row now", async ({ sport, n }) => {
    const { theirs, anew = {} } = MATCHES[sport]!;
    const { off, now } = await through(sport, theirs.slice(0, n));
    const again = off.filter((row) => now.includes(row)).map((row) => row.split(": ")[0]);
    expect(again.sort()).toEqual(theirs.slice(0, n).flatMap(([type]) => anew[type] ?? []).sort());
  });

  // Two innings a side has a tile more, "Declare".
  const CASES: Record<string, { match: Match; theirs: readonly Spec[] }> = {
    ...MATCHES,
    "cricket, two innings a side": { match: { ...MATCHES.cricket!.match, cfg: TEST_MATCH }, theirs: MATCHES.cricket!.theirs },
  };
  it.each(Object.keys(CASES))("%s: however far the match is, the list has each row once", async (name) => {
    const { match, theirs } = CASES[name]!;
    const pad = await mount(match);
    const lists: string[][] = [];
    for (const entry of [null, ...theirs]) {
      if (entry !== null) pad.server.theirs(entry[0], entry[1] as Payload);
      await pad.refresh();
      pad.fromHost().onOpenSheet(MORE_SHEET_KEY);
      await pass(400);
      const rows = [...bodyOf(pad.html()).matchAll(/<button[^>]*>([\s\S]*?)<\/button>/g)].map(([, inside]) => plain(inside!));
      expect(rows.filter((row, i) => rows.indexOf(row) !== i), `after ${entry?.[0] ?? "the start"}`).toEqual([]);
      lists.push(rows);
      await pad.outside();
    }
    expect(lists).toHaveLength(theirs.length + 1);
    // Badminton's list is empty: a match with a list is what this is about. The shortest, any other game's, has three rows.
    expect(lists.every((rows) => rows.length > 2)).toBe(MATCHES[name]?.none !== true);
  });

  // The one case where the same words are another tap: the side that bats has changed.
  it("cricket: Penalty and Swap strike stay on through every ball of his, and not into the next innings", async () => {
    const [close, one] = [["cricket.innings.close", { reason: "other" }] as Spec, ballSeq()("cricket.ball", { striker: "A-1", nonStriker: "A-2", bowler: "H-11" }) as Spec];
    const both = expect.arrayContaining(["extra-penalty: Penalty", "swapStrike: Swap strike"]);
    expect(await through("cricket", MATCHES.cricket!.theirs.slice(0, 2))).toEqual({ off: [], now: both });
    expect(await through("cricket", [close, one])).toEqual({ off: both, now: both });
  });

  it("cricket: Penalty tapped in the list that was open during his ball is recorded for the ball it is now", async () => {
    const pad = await mount(MATCHES.cricket!.match);
    pad.fromHost().onOpenSheet(MORE_SHEET_KEY);
    await pass(400);
    pad.server.theirs(...(MATCHES.cricket!.theirs[0] as [string, Payload]));
    await pad.refresh();
    await pad.tap("data-more", "extra-penalty");
    await pass(HOLD_MS * 2);
    expect(pad.server.standing().slice(-1).map(({ type, payload }) => [type, payload.over, payload.ballInOver, payload.runs])).toEqual([["cricket.ball", 0, 3, { bat: 0, extras: { kind: "penalty", runs: 5 } }]]);
  });
});

describe("the rows of an open list, one by one", () => {
  const tile = (id: string, over: Partial<TileSpec> = {}): TileSpec =>
    ({ id, label: "history.undo", labelText: id, kind: "standard", phases: ["live"], action: { event: { type: "football.goal", payload: { by: id } } }, ...over }) as TileSpec;
  const row = (id: string, over: Partial<PhoneBoardKey> = {}): PhoneBoardKey => ({ id, label: id, says: id, press: { event: { type: "football.goal", payload: { by: id } } }, ...over });
  const action = (type: string): PadActionView => ({ type, labelKey: { key: type, label: type }, fields: [], attribution: [] }) as unknown as PadActionView;
  /** The phone pad alone, with a list of the test's own. */
  const list = async () => {
    const { fromHost } = await mount({ ...MATCHES.football!.match });
    const base = fromHost();
    const did: string[] = [];
    const given = { more: [row("a"), row("b")], extra: ["x", "y"], tiles: [tile("on"), tile("off", { disabled: true })], actions: ["one", "two"] };
    type Given = Partial<{ more: PhoneBoardKey[]; extra: string[]; tiles: TileSpec[]; actions: string[]; open: boolean; started: boolean }>;
    const props = (over: Given): PhonePadProps => {
      const { more, extra, tiles, actions, open = true, started = true } = { ...given, ...over };
      const board = base.spec!.board as Extract<NonNullable<PhonePadProps["spec"]>["board"], { kind: "clock" }>;
      return {
        ...base,
        spec: { ...base.spec!, board: { ...board, clock: { ...board.clock, started } }, more, hidden: [], rows: [], extraActions: extra.map((id) => ({ id, label: id, select: { slotId: id, personId: id } })) },
        tiles,
        moreActions: actions.map(action),
        moreList: (onStep, opened) => <MoreForms actions={(opened?.actions ?? actions.map(action)).map(({ type }) => type)} off={opened?.off ?? []} />,
        openSheet: open ? { kind: "action" } : null,
        guided: null,
        onCloseSheet: () => did.push("closed"),
        onAction: (entry) => did.push(JSON.stringify("event" in entry ? entry.event : entry)),
        onSelect: (slot, person) => did.push(`${slot}=${person}`),
      };
    };
    const pad = renderIsland(PhonePad as (p: PhonePadProps) => ReactNode, props({}));
    const rows = () => pad.tree().filter((e) => typeof propsOf(e)["data-more"] === "string");
    return {
      did,
      show: (over: Given) => pad.rerender(props(over)),
      /** Every row by its id, with a `-` before one that takes no tap. */
      rows: () => rows().map((e) => `${propsOf(e).disabled === true ? "-" : ""}${propsOf(e)["data-more"] as string}`),
      forms: () => pad.tree().filter((e) => e.type === MoreForms).map((e) => propsOf(e)),
      press: (id: string) => (propsOf(rows().find((e) => propsOf(e)["data-more"] === id)!).onClick as () => void)(),
      done: () => pad.unmount(),
    };
  };
  const MoreForms: (props: { actions: string[]; off: readonly string[] }) => null = () => null;
  const OPENED = ["a", "b", "clock", "on", "x", "y", "-off"];

  it("one that goes stays in its place, switched off, whatever kind of row it is; one that is there again can be tapped again", async () => {
    const pad = await list();
    expect([pad.rows(), pad.forms()]).toEqual([OPENED, [{ actions: ["one", "two"], off: [] }]]);
    pad.show({ more: [row("b")], extra: ["y"], tiles: [tile("off", { disabled: true })], actions: ["two"], started: false });
    expect(pad.rows()).toEqual(["-a", "b", "-clock", "-on", "-x", "y", "-off"]);
    expect(pad.forms()).toEqual([{ actions: ["one", "two"], off: ["one"] }]);
    pad.show({});
    expect([pad.rows(), pad.forms()]).toEqual([OPENED, [{ actions: ["one", "two"], off: [] }]]);
    pad.done();
  });

  it("with everything gone they are all there, off, and the list does not say it is empty", async () => {
    const pad = await list();
    pad.show({ more: [], extra: [], tiles: [], actions: [], started: false });
    expect([pad.rows(), pad.forms()]).toEqual([OPENED.map((id) => `-${id.replace("-", "")}`), [{ actions: ["one", "two"], off: ["one", "two"] }]]);
    pad.done();
  });

  it("a new one is not there until the list opens again, and then in its own place", async () => {
    const pad = await list();
    const more = { more: [row("new"), row("a"), row("b")], extra: ["w", "x", "y"], tiles: [tile("late"), tile("on"), tile("off", { disabled: true })], actions: ["zero", "one", "two"] };
    pad.show(more);
    expect([pad.rows(), pad.forms()]).toEqual([OPENED, [{ actions: ["one", "two"], off: [] }]]);
    pad.show({ ...more, open: false });
    pad.show(more);
    expect(pad.rows()).toEqual(["new", "a", "b", "clock", "late", "on", "w", "x", "y", "-off"]);
    expect(pad.forms()).toEqual([{ actions: ["zero", "one", "two"], off: [] }]);
    pad.done();
  });

  it("a tile that goes off, or comes on, does it in its place", async () => {
    const pad = await list();
    pad.show({ tiles: [tile("on", { disabled: true }), tile("off")] });
    expect(pad.rows()).toEqual(["a", "b", "clock", "-on", "x", "y", "off"]);
    pad.press("off");
    expect(pad.did).toEqual(["closed", JSON.stringify({ type: "football.goal", payload: { by: "off" } })]);
    pad.done();
  });

  it("a row whose tap would do something else is off, and so is one that says something else; with only a later time in its entry it is the same row", async () => {
    const pad = await list();
    const goal = (by: string, more = {}) => ({ event: { type: "football.goal", payload: { by, ...more } } });
    pad.show({ more: [row("a", { press: goal("z") }), row("b", { label: "another word" })], tiles: [tile("on", { action: goal("z") }), tile("off", { disabled: true })] });
    expect(pad.rows()).toEqual(["-a", "-b", "clock", "-on", "x", "y", "-off"]);
    pad.show({ tiles: [tile("on", { sublabelText: "Second half" }), tile("off", { disabled: true })] });
    expect(pad.rows()).toEqual(["a", "b", "clock", "-on", "x", "y", "-off"]);
    pad.show({ tiles: [tile("on", { action: goal("z"), means: "a goal" }), tile("off", { disabled: true })] });
    expect(pad.rows(), "and what a tile means goes before its entry").toEqual(["a", "b", "clock", "-on", "x", "y", "-off"]);
    pad.show({ more: [row("a", { press: goal("a", { at: at("H1", 9) }) }), row("b")] });
    expect(pad.rows()).toEqual(OPENED);
    pad.press("a");
    expect(pad.did, "and it sends the time it is now").toEqual(["closed", JSON.stringify(goal("a", { at: at("H1", 9) }).event)]);
    pad.done();
  });
});

// The one row of the list that says something else while a tap on it does the same: a card without a player, and another of its kind behind it. The engine
// keeps the first after its time is up, until an entry with a later time comes, and it takes the first tap.
describe("field hockey, two green cards without a player: one row, and what it says changes", () => {
  const green = (elapsed: number): Spec => ["hockey.suspension.start", { by: "H", class: "green", at: at("Q1", elapsed) }];
  const clockAt = (elapsed: number): Spec => ["hockey.clock", { running: true, at: at("Q1", elapsed) }];
  const [ONE, AGAIN] = ["Green card, Home", "Green card, Home. If it stays, end it again"];
  const saying = (note: string, off = false) => ({ shown: `End a card early ${note}`, read: `End a card early, ${note}`, off });
  const card = (html: string) => {
    const { tag, inside } = one(html, "data-more", "end-home-green");
    return { shown: plain(inside.replace(/<span class="(?:sr-only|invisible)">[^<]*<\/span>/g, "")), read: /<span class="sr-only">([^<]*)</.exec(inside)![1], off: tag.includes('disabled=""') };
  };
  /** At 1:00 both run. They are over at 2:20 and 2:40. */
  const start = async () => {
    const pad = await mount({ ...MATCHES.hockey!.match, opened: [["core.start"], clockAt(0), green(20), green(40), clockAt(60)] });
    const open = async () => {
      await pad.key("more");
      await pass(400);
    };
    return { ...pad, open };
  };

  it("it would say more, for which the row has no room: it is off as it was, and the next time it says it", async () => {
    const pad = await start();
    await pad.open();
    const before = drawn(pad.html());
    expect(card(pad.html())).toEqual(saying(ONE));
    await pass(85_000);
    expect(card(pad.html())).toEqual(saying(ONE, true));
    expect(drawn(pad.html())).toBe(before);
    await pad.outside();
    await pad.open();
    expect(card(pad.html())).toEqual(saying(AGAIN));
  });

  it("it says less: the row keeps the room it had, and its tap ends the card that runs", async () => {
    const pad = await start();
    await pass(85_000);
    await pad.open();
    expect(card(pad.html()), "rig: the first is over").toEqual(saying(AGAIN));
    const before = drawn(pad.html());
    pad.server.theirs("hockey.clock", { running: true, at: at("Q1", 146) });
    await pad.refresh();
    expect(card(pad.html())).toEqual(saying(ONE));
    expect(drawn(pad.html())).toBe(before);
    await pad.tap("data-more", "end-home-green");
    await pass(HOLD_MS * 2);
    expect(pad.server.standing().map(({ type, payload }) => [type, payload.by, payload.class])).toEqual([["hockey.clock", undefined, undefined], ["hockey.suspension.end", "H", "green"]]);
  });
});
