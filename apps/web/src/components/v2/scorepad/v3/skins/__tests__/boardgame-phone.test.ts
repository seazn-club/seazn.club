// What chess's phone board says and offers in each part of a match, from the real fold. What a scorer's answers record through the pad is in
// ../../phone/__tests__/chess-pad.test.tsx.
import { describe, expect, it } from "vitest";
import { ARMAGEDDON_RESULTS, boardgame, DECISIVE_METHODS, DRAWN_METHODS } from "@seazn/engine/sports/boardgame";
import enPublic from "@/dictionaries/en/public.json";
import enUi from "@/dictionaries/en/ui.json";
import esPublic from "@/dictionaries/es/public.json";
import frPublic from "@/dictionaries/fr/public.json";
import nlPublic from "@/dictionaries/nl/public.json";
import { t as sayPublic } from "@/lib/i18n-runtime";
import { buildTimeline, type TimelineArgs } from "@/server/public-site/timeline";
import { liveView, type LiveViewOpts } from "../../__tests__/_views";
import { phoneStartPlates } from "../../registry";
import type { GuidedSheetSpec } from "../../types";
import { cfgOf } from "../boardgame";
import { boardgamePhoneBoard } from "../boardgame-phone";
import { say } from "./_football-phone";

const t = say(enUi);
type Entry = { type: string; payload: unknown };
const START: Entry = { type: "core.start", payload: {} };
const result = (payload: object): Entry => ({ type: "boardgame.result", payload });
const DRAWN = result({ winner: null, method: "agreement" });
const view = (events: readonly Entry[] = [], cfg: Record<string, unknown> = {}, over: LiveViewOpts = {}) =>
  liveView("boardgame", { cfg, events: [START, ...events], entrantNames: { home: "Anna Kovacs", away: "Hugo Laurent" }, ...over });

function board(...of: Parameters<typeof view>) {
  const spec = boardgamePhoneBoard(view(...of), t)!;
  if (spec.board.kind !== "halves") throw new Error("not the halves board");
  const keys = spec.rows.flatMap((row) => row.keys.flatMap((key) => ("board" in key ? [key.board] : [])));
  return { spec, facts: spec.board, halves: spec.board.halves, keys, ids: keys.map(({ id }) => id), sheets: spec.sheets!(undefined) };
}
/** Every way through a sheet, as the payloads it ends in. A step that may be left out is left out once. */
function payloadsOf(sheet: GuidedSheetSpec): Record<string, unknown>[] {
  const walk = (at: number, answers: Record<string, string>): Record<string, unknown>[] => {
    const next = sheet.steps.findIndex((step, i) => i >= at && (step.when?.(answers) ?? true));
    if (next < 0) return [sheet.buildPayload(answers)];
    const step = sheet.steps[next]!;
    const given = step.kind === "choice" ? [...step.options.map(({ id }) => id), ...(step.submit === undefined ? [] : [""])] : step.kind === "number" ? [String(step.min), String(step.max)] : [""];
    return given.flatMap((value) => walk(next + 1, { ...answers, [step.id]: value }));
  };
  return walk(0, {});
}

describe("during the game", () => {
  it("says who has White, what a tap on each half means, and who records a forfeit", () => {
    const { facts, halves, keys } = board();
    expect([facts.tally, facts.left, facts.right]).toEqual(["", "", "Forfeits are the organiser's to record"]);
    expect(halves.map(({ names, plate, lit, big, opens, hint }) => [names[0], plate, lit, big, opens, hint!.text])).toEqual([
      ["Anna Kovacs", "White", true, "", "win-home", "White won · Anna Kovacs"],
      ["Hugo Laurent", "Black", false, "", "win-away", "Black won · Hugo Laurent"],
    ]);
    expect(keys.map(({ label }) => label)).toEqual(["Draw", "Swap colours", "More"]);
  });

  it("without colours in the rules: no plates, no swap, and a half says who won", () => {
    const { halves, ids } = board([], { colors: false });
    expect(halves.map(({ plate, lit, hint }) => [plate, lit, hint!.text])).toEqual([[undefined, false, "Anna Kovacs won"], [undefined, false, "Hugo Laurent won"]]);
    expect(ids).toEqual(["draw", "board"]);
  });

  it("where only the result is recorded: the result alone", () => {
    const { halves, ids } = board([], {}, { band: 0 });
    expect([halves.map(({ opens }) => opens), ids]).toEqual([["win-home", "win-away"], ["draw"]]);
  });
});

describe("after it", () => {
  it.each<[string, Entry[], string, string | null, string]>([
    ["Black won", [result({ winner: "A", method: "resign" })], "0–1", "Hugo Laurent won", "Final"],
    ["the player with White is the second one", [{ type: "boardgame.pairing", payload: { white: "A", board: 4 } }, result({ winner: "A" })], "1–0", "Hugo Laurent won", "Final"],
    ["drawn", [DRAWN], "½", "Drawn", "Final"],
    ["the organiser called it off", [{ type: "core.abandon", payload: { reason: "rain" } }], "", null, ""],
  ])("%s", (_, events, tally, line, left) => {
    const { spec, facts, halves, ids } = board(events);
    expect([facts.tally, facts.left, ids, halves.map(({ opens, tap }) => [opens, tap])]).toEqual([tally, left, [], [[undefined, null], [undefined, null]]]);
    if (line === null) expect(spec.result).toMatch(/\w/);
    else expect(spec.result).toBe(line);
  });

  it("a drawn knockout game the organiser settled says who goes through, and asks nothing more", () => {
    const { spec, ids, facts } = board([DRAWN, { type: "core.settle", payload: { winner: "A", method: "lot" } }], { tiebreak: true }, { stageKind: "knockout" });
    expect([spec.result, ids, facts.tally]).toEqual([t("eventCopy.settled.lot", { name: "Hugo Laurent" }), [], "½"]);
  });
});

it("every sheet a key or a half opens exists, and the engine takes everything that can be recorded from it", () => {
  const LIVE: Entry[][] = [[], [{ type: "boardgame.pairing", payload: { white: "A", board: 4 } }]];
  const seen = { sheets: 0, payloads: 0 };
  const methods = new Set<unknown>();
  const armageddon = new Set<unknown>();
  for (const [events, cfg] of [...LIVE.map((e) => [e, {}] as const), [[], { colors: false }] as const, [[DRAWN], { tiebreak: true }] as const]) {
    const { spec, halves, keys, sheets } = board(events, cfg);
    const opened = [...halves.map(({ opens }) => opens), ...keys.map(({ press }) => (press !== null && "sheet" in press ? press.sheet : undefined))].filter((key) => key !== undefined);
    expect(Object.keys(sheets).sort(), "each has something that opens it").toEqual([...opened].sort());
    const recorded = [...opened.flatMap((key) => payloadsOf(sheets[key]!).map((payload) => ({ type: sheets[key]!.event, payload }))), ...keys.flatMap(({ press }) => (press !== null && "event" in press ? [press.event] : []))];
    const { phase } = view(events, cfg).state as { phase: string };
    for (const { type, payload } of recorded) {
      const next = view([...events, { type, payload }], cfg).state as { phase: string; outcome: unknown };
      expect([type, JSON.stringify(payload), next.phase]).toEqual([type, JSON.stringify(payload), type === "boardgame.pairing" ? phase : "done"]);
      if (type === "boardgame.pairing") expect(spec.records).toContain(type);
      methods.add((payload as { method?: string }).method);
      armageddon.add((payload as { result?: string }).result);
      seen.payloads++;
    }
    seen.sheets += opened.length;
  }
  console.info(`[boardgame-phone] sheets opened: ${seen.sheets}, entries folded: ${seen.payloads}`);
  expect(seen.sheets).toBeGreaterThan(8);
  // The engine's own lists, all of them, and a result without a reason.
  expect(new Set(methods)).toEqual(new Set([undefined, ...DECISIVE_METHODS, ...DRAWN_METHODS]));
  expect(new Set(armageddon)).toEqual(new Set([undefined, ...ARMAGEDDON_RESULTS]));
});

it("the board number says who sits there once, so the player figures count one game", () => {
  const save = (events: Entry[]) => board(events).sheets.board!.buildPayload({ board: "7" });
  const first = save([]);
  expect(first).toEqual({ board: 7, homePerson: expect.any(String), awayPerson: expect.any(String) });
  expect(save([{ type: "boardgame.pairing", payload: first }])).toEqual({ board: 7 });
});

it("the public match page has a whole sentence for what Swap and More record, and for the wide pad's card with both", () => {
  const seat = (entrantId: string) => ({ entrantId, slots: [] });
  const side = (entrantId: string, name: string): TimelineArgs["sides"][0] => ({ entrantId, name, shortName: null, code: null, colour: null, crestUrl: null }) as unknown as TimelineArgs["sides"][0];
  const sentences = (payload: unknown) => {
    const { lines } = buildTimeline({
      sportKey: "boardgame", module: boardgame as unknown as TimelineArgs["module"], cfg: boardgame.configSchema.parse({}), lineups: { home: seat("H"), away: seat("A") },
      sides: [side("H", "Anna Kovacs"), side("A", "Hugo Laurent")], personOf: () => { throw new Error("no player is named"); },
      events: [{ id: "e1", fixtureId: "fx", seq: 1, type: "boardgame.pairing", payload, recordedAt: "2026-12-29T10:00:00.000Z", recordedBy: null }],
    });
    expect(lines).toHaveLength(1);
    return [enPublic, esPublic, frPublic, nlPublic].map((dict) => sayPublic(dict, lines[0]!.text.key, lines[0]!.text.params));
  };
  const { keys, sheets } = board();
  const { press } = keys.find(({ id }) => id === "swap")!;
  const swapped = press !== null && "event" in press ? press.event.payload : null;
  const numbered = sheets.board!.buildPayload({ board: "3" });
  expect(sentences(swapped)).toEqual(["Hugo Laurent has white", "Hugo Laurent lleva blancas", "Hugo Laurent a les blancs", "Hugo Laurent speelt wit"]);
  expect(sentences(numbered)).toEqual(["Board 3", "Tablero 3", "Échiquier 3", "Bord 3"]);
  expect(sentences({ ...numbered, white: "A" })[0]).toBe("Board 3 — Hugo Laurent has white");
});

it("the start screen has White opposite whoever has it: as dealt, as the pairing card says, and not without colours", () => {
  const plates = (cfg: object, state: unknown = null) => phoneStartPlates("boardgame", { state, cfg: boardgame.configSchema.parse(cfg) }, t);
  const paired = liveView("boardgame", { events: [{ type: "boardgame.pairing", payload: { white: "A" } }] });
  expect([plates({}), plates(cfgOf(paired), paired.state), plates({ colors: false })]).toEqual([{ home: "White", away: "Black" }, { home: "Black", away: "White" }, null]);
});
