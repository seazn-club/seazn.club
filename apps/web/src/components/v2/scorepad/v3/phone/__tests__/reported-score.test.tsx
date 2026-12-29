// W7b PR 2: the pad over a match whose score a player reported. `final-score.ts` made the goals, whistles and toss up to carry it, so the pad's list, its
// last line and the ribbon name none of them, while the score is still folded from all of them. What the organiser entered afterwards is listed. The real
// host over the real engine, at a phone and at a wide screen. Football and the two hockeys, whose whole report is made up, and cricket, where only the
// toss is.
import { renderToStaticMarkup } from "react-dom/server";
import { createElement, type ComponentProps, type ReactElement } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { cricket } from "@seazn/engine/sports/cricket";
import { hockey } from "@seazn/engine/sports/hockey";
import { icehockey } from "@seazn/engine/sports/icehockey";
import { DictProvider } from "@/components/i18n/dict-provider";
import enUi from "@/dictionaries/en/ui.json";
import { finalScoreEvents, type FinalScoreInput } from "@/lib/ladder/final-score";
import type { Dict } from "@/lib/i18n-constants";
import { footballCfg, lineupsFor } from "../../__tests__/_football-fold";
import { lineupsFor as hockeyLineupsFor, shootoutCfgOf } from "../../__tests__/_period-fold";
import type { PadHostV3Props } from "../../pad-host";
import { resolvePad } from "../../registry";
import { KNOCKOUT, say } from "../../skins/__tests__/_football-phone";
import type { Spec } from "./_ledger";
import { all, mount, mountHost, plain, takeDown, type Match } from "./_pad-rig";

const screen = vi.hoisted((): { mode: "phone" | null } => ({ mode: "phone" }));
vi.mock("../use-phone-pad", () => ({ usePhonePad: () => screen.mode }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }));
vi.mock("../../../queue-store", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../queue-store")>();
  return { ...actual, indexedDbQueueStore: () => actual.memoryQueueStore() };
});
vi.mock("@/lib/supabase-browser", () => ({ realtimeClient: () => null }));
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

const ONLY_THE_SCORE = "A player reported this result, so only the final score is known.";
const NAMES = { home: "Westbrook", away: "Eastfield" };
const reported = (sport: string, cfg: unknown, score: FinalScoreInput): Spec[] => {
  const out = finalScoreEvents(sport, cfg, score, { home: "H", away: "A" });
  if (!out.ok) throw new Error(out.reason);
  return out.events.map((e) => [e.type, e.payload as Record<string, unknown>]);
};
const FOOTBALL = footballCfg();
const THREE_ONE = reported("football", FOOTBALL, { kind: "totals", home: 3, away: 1 });
const football = (opened: Spec[], reportedSpan = { from: 1, to: THREE_ONE.length, stands: true }): Match => ({
  skin: resolvePad("football", say(enUi)), cfg: FOOTBALL, lineups: lineupsFor(FOOTBALL), names: NAMES, opened, reportedSpan,
});

const page = (el: ReactElement) => renderToStaticMarkup(createElement(DictProvider, { dict: enUi as unknown as Dict, locale: "en" } as ComponentProps<typeof DictProvider>, el));
/** The numbers of the entries a list has, oldest first: the rig's ids are `srv-<seq>`. */
const listed = (html: string) => [...html.matchAll(/data-event-id="srv-(\d+)"/g)].map((m) => Number(m[1])).sort((a, b) => a - b);
/** The pad as a wide screen has it. */
const wide = async (match: Match) => {
  screen.mode = null;
  const { host } = await mountHost(match);
  return page(host.tree()[0]!);
};
const ribbon = (html: string) => /data-role="v3-ribbon"[^>]*>\s*<span[^>]*>([^<]*)</.exec(html)![1];

it("football on a phone: the list has the start alone and says why, the last line says it too, and the score is all of it", async () => {
  expect(THREE_ONE.map(([type]) => type), "premise: a report is goals and whistles").toEqual([
    "core.start", "football.goal", "football.goal", "football.goal", "football.goal", "football.period", "football.period",
  ]);
  const pad = await mount(football(THREE_ONE));
  const { activity, last } = pad.fromHost();
  const list = page(createElement("div", null, activity(() => {})));
  expect(listed(list)).toEqual([1]);
  expect(list).toContain(ONLY_THE_SCORE);
  expect(last).toBe(ONLY_THE_SCORE);
  expect(pad.html().match(/data-role="phone-score"[^>]*>(\d+)</g)!.map((s) => s.match(/(\d+)<$/)![1])).toEqual(["3", "1"]);
});

it("a shoot-out on a phone: its score and why there are no kicks, then the kick the organiser put in place of the last one, alone", async () => {
  // 2-2, and 4-3 on kicks: ten of them, the last one away's miss.
  const opened = reported("football", KNOCKOUT, { kind: "totals", home: 2, away: 2, shootout: { home: 4, away: 3 } });
  const kicks = opened.filter(([type]) => type === "football.shootout.kick");
  expect(kicks, "premise: the report made the kicks up").toHaveLength(10);
  expect(kicks.at(-1)![1]).toEqual({ by: "A", scored: false });
  const pad = await mount({ ...football(opened, { from: 1, to: opened.length, stands: true }), cfg: KNOCKOUT, lineups: lineupsFor(KNOCKOUT) });
  const rows = () => all(pad.html(), "data-role", "phone-kick-marks").map(({ inside }) => [...inside.matchAll(/data-mark="(\w+)"/g)].map((m) => m[1]));
  const scores = () => all(pad.html(), "data-role", "phone-kick-score").map(({ text }) => text);
  expect(scores()).toEqual(["4", "3"]);
  expect(rows()).toEqual([[], []]);
  expect(plain(pad.html())).toContain(ONLY_THE_SCORE);
  expect(plain(pad.html()), "nor for somebody who hears the board").not.toContain("scored of");

  pad.server.takeBack(`srv-${opened.length}`);
  await pad.refresh();
  expect(rows(), "it is that team's turn again").toEqual([[], ["next"]]);
  const { id } = pad.server.theirs("football.shootout.kick", { by: "A", scored: false });
  await pad.refresh();
  expect([scores(), rows()]).toEqual([["4", "3"], [[], ["missed"]]]);
  pad.server.takeBack(id);
  pad.server.theirs("football.shootout.kick", { by: "A", scored: true });
  await pad.refresh();
  expect([scores(), rows()[1]![0]], "or one that went in").toEqual([["4", "4"], "scored"]);
});

it("football on a wide pad: a goal taken back and one put in its place are listed, the report's other goals are not", async () => {
  const html = await wide(football(THREE_ONE));
  expect(listed(html)).toEqual([1]);
  expect(ribbon(html)).toBe(ONLY_THE_SCORE);

  // The final whistle taken back, a goal of the organiser's own: entries 8 and 9.
  const { host, server, refresh } = await mountHost(football(THREE_ONE));
  server.takeBack("srv-7");
  server.theirs("football.goal", { by: "A" });
  await refresh();
  const after = page(host.tree()[0]!);
  expect(listed(after)).toEqual([1, 8, 9]);
  expect(after).toContain(ONLY_THE_SCORE);
  expect(ribbon(after)).toContain("Goal");
});

it("football on a wide pad: the whole score taken back and a goal of the organiser's own: nothing says that a player reported it", async () => {
  screen.mode = null;
  const { host, server, refresh } = await mountHost(football(THREE_ONE, { from: 1, to: THREE_ONE.length, stands: false }));
  for (let seq = THREE_ONE.length; seq > 1; seq--) server.takeBack(`srv-${seq}`);
  server.theirs("football.goal", { by: "A" });
  await refresh();
  const html = page(host.tree()[0]!);
  expect(listed(html), "the start, the six taken back, the goal").toEqual([1, 8, 9, 10, 11, 12, 13, 14]);
  expect(html).not.toContain(ONLY_THE_SCORE);
});

it("cricket: a toss made up to say who batted first is not listed, the innings the player typed are", async () => {
  const cfg = cricket.configSchema.parse(cricket.variants.t20);
  const score: FinalScoreInput = { kind: "innings", battedFirst: "away", innings: [{ runs: 150, wickets: 7, balls: 120 }, { runs: 151, wickets: 4, balls: 112 }] };
  const opened = reported("cricket", cfg, score);
  const toss = opened.findIndex(([type]) => type === "cricket.toss") + 1;
  expect(toss, "premise: the report has a toss").toBeGreaterThan(0);
  const html = await wide({
    sport: "cricket", skin: resolvePad("cricket", say(enUi)), cfg, names: NAMES, opened, reportedSpan: { from: 1, to: opened.length, stands: true },
    lineups: { home: { entrantId: "H", slots: [] }, away: { entrantId: "A", slots: [] } } as unknown as PadHostV3Props["lineups"],
  });
  expect(listed(html)).toEqual(opened.map((_, i) => i + 1).filter((seq) => seq !== toss));
  expect(html).toContain(ONLY_THE_SCORE);
});

it("football on a phone at full time: a reported match nobody timed reads no time; one the organiser timed reads it", async () => {
  const digits = (html: string) => all(html, "data-role", "phone-clock-digits").map(({ text }) => text);
  const pad = await mount(football(THREE_ONE));
  expect(digits(pad.html())).toEqual(["–"]);

  // The final whistle taken back, a goal ten minutes into the second half, and the whistle again.
  pad.server.takeBack(`srv-${THREE_ONE.length}`);
  pad.server.theirs("football.goal", { by: "A", at: { period: "H2", elapsed: 600 } });
  pad.server.theirs("football.period", THREE_ONE.at(-1)![1]!);
  await pad.refresh();
  expect(digits(pad.html())).toEqual(["55:00"]);

  // None of the report's score stands any more: the pad reads as over any match nobody timed, the second half from 45:00.
  await takeDown();
  const taken = await mount(football(THREE_ONE, { from: 1, to: THREE_ONE.length, stands: false }));
  expect(digits(taken.html())).toEqual(["45:00"]);
});

const HOCKEYS = [{ sport: "hockey", module: hockey }, { sport: "icehockey", module: icehockey }] as const;
const hockeyMatch = ({ sport, module }: (typeof HOCKEYS)[number], score: FinalScoreInput): Match & { opened: Spec[] } => {
  const { cfg } = shootoutCfgOf(module as never);
  const opened = reported(sport, cfg, score);
  return { sport, skin: resolvePad(sport, say(enUi)), cfg, lineups: hockeyLineupsFor(module as never, cfg as never), names: NAMES, opened, reportedSpan: { from: 1, to: opened.length, stands: true } };
};

it.each(HOCKEYS)("$sport on a phone at full time: the score, no time, the start alone in the list, and why", async (row) => {
  const pad = await mount(hockeyMatch(row, { kind: "totals", home: 3, away: 1 }));
  const { activity, last } = pad.fromHost();
  expect(listed(page(createElement("div", null, activity(() => {}))))).toEqual([1]);
  expect(last).toBe(ONLY_THE_SCORE);
  expect(pad.html().match(/data-role="phone-score"[^>]*>(\d+)</g)!.map((s) => s.match(/(\d+)<$/)![1])).toEqual(["3", "1"]);
  expect(all(pad.html(), "data-role", "phone-clock-digits").map(({ text }) => text), "the word for full time stands where the time was").toEqual(["Full time"]);
});

it.each(HOCKEYS)("$sport's shoot-out on a phone: its score and no attempts, then the one the organiser put in place of the last, alone", async (row) => {
  // 2-2, and 6-5: five each, all in, then away's miss and home's.
  const match = hockeyMatch(row, { kind: "totals", home: 2, away: 2, shootout: { home: 6, away: 5 } });
  const attempt = `${row.sport}.shootout.attempt`;
  const made = match.opened.filter(([type]) => type === attempt);
  expect(made, "premise: the report made the attempts up").toHaveLength(12);
  expect(made.at(-1)![1]).toEqual({ by: "H", scored: true });
  const pad = await mount(match);
  const rows = () => all(pad.html(), "data-role", "phone-kick-marks").map(({ inside }) => [...inside.matchAll(/data-mark="(\w+)"/g)].map((m) => m[1]));
  const scores = () => all(pad.html(), "data-role", "phone-kick-score").map(({ text }) => text);
  const count = () => all(pad.html(), "data-role", "phone-kicks-count").map(({ text }) => text);
  expect(scores()).toEqual(["6", "5"]);
  expect(rows()).toEqual([[], []]);
  expect(plain(pad.html())).toContain(ONLY_THE_SCORE);
  expect(plain(pad.html()), "nor for somebody who hears the board").not.toContain("scored of");

  pad.server.takeBack(`srv-${match.opened.length}`);
  await pad.refresh();
  expect([scores(), rows(), count()], "it is that team's turn again, and which attempt it is nobody knows").toEqual([["5", "5"], [["next"], []], []]);
  pad.server.theirs(attempt, { by: "H", scored: false, void: true });
  await pad.refresh();
  expect([scores(), rows()], "a retake is no attempt").toEqual([["5", "5"], [["next"], []]]);
  for (const [scored, home, mark] of [[true, "6", "scored"], [false, "5", "missed"]] as const) {
    const { id } = pad.server.theirs(attempt, { by: "H", scored });
    await pad.refresh();
    expect(scores(), `${mark}: the engine's score`).toEqual([home, "5"]);
    expect(rows()[0], `${mark}: the organiser's own attempt, as it went`).toEqual([mark]);
    if (!scored) expect(rows()[1], "and now away has the next one").toEqual(["next"]);
    pad.server.takeBack(id);
    await pad.refresh();
    expect([scores(), rows()], "that one taken back too").toEqual([["5", "5"], [["next"], []]]);
  }

  // Away's, the eleventh, too. Five each are left, and in the made-up order away had the tenth.
  pad.server.takeBack(`srv-${match.opened.length - 1}`);
  await pad.refresh();
  expect(rows(), "premise: away has two in a row, for which any other shoot-out says who goes first now").toEqual([[], ["next"]]);
  expect(plain(pad.html()), "nobody knows who went before").not.toContain("goes first now");

  // The other ten as well, and the first of the organiser's own: a shoot-out like any other.
  for (let seq = match.opened.length - 2; seq > match.opened.length - made.length; seq--) pad.server.takeBack(`srv-${seq}`);
  pad.server.theirs(attempt, { by: "H", scored: true });
  await pad.refresh();
  const open = ["open", "open", "open", "open"];
  expect([scores(), rows(), count()]).toEqual([["1", "0"], [["scored", ...open], ["next", ...open]], ["Attempt 1 of 5"]]);
});
