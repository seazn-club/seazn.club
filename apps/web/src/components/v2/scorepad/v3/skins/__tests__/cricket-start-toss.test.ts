// Quick match cricket (decision log 2026-11-13): a guest scores a cricket match with toss, over summaries, innings totals
// and closes (bands 0–1). The engine takes a toss only before `core.start` ("toss must precede core.start", the fold's own
// WRONG_PHASE), and the remote pad mounts the live pad only once the match has started, so its "pre" Toss tile is never on
// screen there. The quick match pad therefore asks the toss AS PART OF STARTING, the way tennis asks "Who serves first?"
// (S2-7): "Who won the toss?", then "Bat or bowl?", then the toss and the Start (`runTossThenStart`). Only a quick match
// pad asks it (`quickMatchToss`): the console mounts its pad before the Start and keeps its own Toss tile, and an organiser's
// remote pad is unchanged.
//
// Every state is a REAL fold of the public cricket module with a quick match's own seats (two name-only sides): which side
// bats first is the ENGINE's answer to the toss the chips build, never this file's.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createElement } from "react";
import { describe, expect, it, vi } from "vitest";
import { foldMatch, type EventEnvelope, type LineupPair } from "@seazn/engine/core";
import { cricketPadRules } from "@seazn/engine/pad";
import { cricket } from "@seazn/engine/sports/cricket";
import { makeEnvelope } from "@seazn/engine/testkit";
import uiEn from "@/dictionaries/en/ui.json";
import { propsOf, renderIsland, walk } from "@/components/__tests__/_hook-harness";
import { ChoiceDock } from "../../detail-dock";
import { StartTossQuestion, tossQuestion, useStartWithToss, type StartWithToss, type StartWithTossInput } from "../../start-match-control";
import type { DockChip, DockSpec } from "../../types";
import { cricketTossElectedQuestion, cricketTossOpen, cricketTossWonQuestion } from "../cricket-start-toss";

const en = uiEn as Record<string, string>;
const t = (key: string) => key;
const HOME = { id: "H", name: "Falcons" };
const AWAY = { id: "A", name: "Kites" };
const NAMELESS: LineupPair = { home: { entrantId: "H", slots: [] }, away: { entrantId: "A", slots: [] } };
const CFG = cricket.configSchema.parse(cricket.variants.t20);
type Ev = { type: string; payload: Record<string, unknown>; voids?: string };
const envelopes = (events: readonly Ev[]): EventEnvelope[] =>
  events.map((e, i) => makeEnvelope(i, { type: e.type, payload: e.payload } as never, e.voids));
const fold = (events: readonly Ev[]) => foldMatch(cricket, CFG, NAMELESS, envelopes(events)) as unknown as Record<string, unknown>;
const toss = (wonBy: string, elected: string): Ev => ({ type: "cricket.toss", payload: { wonBy, elected } });
const START: Ev = { type: "core.start", payload: {} };

describe("cricketTossOpen: does Start still owe the toss?", () => {
  it("the empty case first: an empty /state (null) and a fresh pre-start fold both owe it", () => {
    expect(cricketTossOpen(null)).toBe(true);
    expect(cricketTossOpen(undefined)).toBe(true);
    expect(cricketTossOpen(fold([]))).toBe(true);
  });
  it("a held toss is not asked again; a voided one is", () => {
    expect(cricketTossOpen(fold([toss("A", "bowl")]))).toBe(false);
    expect(cricketTossOpen(fold([toss("A", "bowl"), { type: "core.void", payload: {}, voids: "e-0" }]))).toBe(true);
  });
  it("a started match is never asked: the engine refuses a toss after the Start", () => {
    expect(cricketTossOpen(fold([START]))).toBe(false);
    expect(() => foldMatch(cricket, CFG, NAMELESS, envelopes([START, toss("A", "bat")]))).toThrow(/toss must precede core.start/);
  });
});

describe("the two questions", () => {
  it("'Who won the toss?' names both sides as typed, home first; 'Bat or bowl?' offers the engine's own elections", () => {
    const won = cricketTossWonQuestion(HOME, AWAY, t);
    expect(won.title).toBe("pad.cricket.sheet.toss.wonBy.title");
    expect(won.requires).toBe("wonBy");
    expect(won.chips.map((c) => c.labelText)).toEqual(["Falcons", "Kites"]);
    expect(won.chips.map((c) => c.mutate({}))).toEqual([{ wonBy: "H" }, { wonBy: "A" }]);
    const elected = cricketTossElectedQuestion(t);
    expect(elected.title).toBe("pad.cricket.sheet.toss.elected.title");
    expect(elected.requires).toBe("elected");
    expect(cricketPadRules.tossElections.length, "premise: the engine declares the elections").toBeGreaterThan(0);
    expect(elected.chips.map((c) => c.id)).toEqual([...cricketPadRules.tossElections]);
    for (const c of [...won.chips, ...elected.chips]) {
      expect(en[c.label], `${c.id}: ${c.label} is an English key`).toBeTruthy();
    }
  });
});

describe("useStartWithToss / StartTossQuestion: the quick match cricket Start", () => {
  type Toss = { type: string; payload: Record<string, unknown> };
  const msg = (key: string) => key;

  function Page(props: StartWithTossInput) {
    const start = useStartWithToss(props);
    return start.asking
      ? createElement(StartTossQuestion, { home: HOME, away: AWAY, msg, start })
      : createElement("button", { type: "button", "data-testid": "score-start-match", onClick: start.press }, "Start match");
  }

  function page(over: Partial<StartWithTossInput> = {}) {
    const onStart = vi.fn();
    let settle: () => void = () => {};
    const sent: Toss[] = [];
    const onTossThenStart = vi.fn((tossEvent: Toss) => {
      sent.push(tossEvent);
      return new Promise<void>((resolve) => {
        settle = resolve;
      });
    });
    const island = renderIsland(Page, { sportKey: "cricket", state: null, quickMatchToss: true, onStart, onTossThenStart, ...over });
    const startButton = () => island.tree().find((el) => el.type === "button" && propsOf(el)["data-testid"] === "score-start-match");
    const question = () => island.tree().find((el) => el.type === StartTossQuestion);
    const dock = () => {
      const el = question();
      expect(el, "the question is up").toBeDefined();
      const rendered = StartTossQuestion(el!.props as Parameters<typeof StartTossQuestion>[0]);
      expect(propsOf(rendered)["data-testid"]).toBe("score-start-toss");
      const d = walk(rendered).find((e) => e.type === ChoiceDock)!;
      expect(d, "in the pad's own dock").toBeDefined();
      return { spec: propsOf(d).spec as DockSpec, choose: propsOf(d).onChoose as (c: DockChip) => void, cancel: propsOf(d).onCancel as () => void, key: d.key };
    };
    const press = () => (propsOf(startButton()!).onClick as () => void)();
    return { onStart, onTossThenStart, sent, startButton, question, dock, press, settle: () => settle() };
  }

  it("Start asks who won, then bat or bowl, and the answers send ONE toss the real fold seats", async () => {
    const c = page();
    c.press();
    expect(c.onStart).not.toHaveBeenCalled();
    const first = c.dock();
    expect(first.spec.title).toBe("pad.cricket.sheet.toss.wonBy.title");
    first.choose(first.spec.chips[1]!); // Kites won
    expect(c.sent, "the first answer sends nothing").toEqual([]);
    const second = c.dock();
    expect(second.spec.title).toBe("pad.cricket.sheet.toss.elected.title");
    expect(second.key, "a fresh dock for the second question (its own single claim)").not.toBe(first.key);
    second.choose(second.spec.chips.find((x) => x.id === "bowl")!);
    expect(c.sent).toEqual([{ type: "cricket.toss", payload: { wonBy: "A", elected: "bowl" } }]);
    // The engine's answer: Kites won and bowled, so the Falcons bat first. The other election flips it (witness).
    expect(fold([c.sent[0]! as Ev, START]).battingFirst).toBe("home");
    expect(fold([toss("A", "bat"), START]).battingFirst).toBe("away");
    expect(c.startButton(), "mid-sequence the question stays up").toBeUndefined();
    c.settle();
    await Promise.resolve();
    await Promise.resolve();
    expect(c.startButton(), "once both writes settle the button is back").toBeDefined();
    expect(c.onTossThenStart).toHaveBeenCalledTimes(1);
    expect(c.onStart).not.toHaveBeenCalled();
  });

  it("Cancel on the second question sends nothing, and the next Start asks from the first question again", () => {
    const c = page();
    c.press();
    const first = c.dock();
    first.choose(first.spec.chips[0]!);
    c.dock().cancel();
    expect(c.startButton()).toBeDefined();
    expect(c.onTossThenStart).not.toHaveBeenCalled();
    c.press();
    expect(c.dock().spec.title, "a second Start starts over").toBe("pad.cricket.sheet.toss.wonBy.title");
  });

  it("a held toss: Start only starts", () => {
    const c = page({ state: fold([toss("H", "bat")]) });
    c.press();
    expect(c.onStart).toHaveBeenCalledTimes(1);
    expect(c.question()).toBeUndefined();
  });

  it("not a quick match pad (the console, an organiser's remote pad): the plain Start, as before", () => {
    const c = page({ quickMatchToss: undefined });
    c.press();
    expect(c.onStart).toHaveBeenCalledTimes(1);
    expect(c.question()).toBeUndefined();
    expect(c.onTossThenStart).not.toHaveBeenCalled();
  });

  it("another sport with the flag on: unchanged (tennis still asks its own question, badminton just starts)", () => {
    const b = page({ sportKey: "badminton" });
    b.press();
    expect(b.onStart).toHaveBeenCalledTimes(1);
    const tn = page({ sportKey: "tennis" });
    tn.press();
    expect(tn.dock().spec.title).toBe("pad.tennis.start.toss.title");
  });
});

// Whole review I-1 (2026-11-14): the device page resyncs `/state` after the toss write lands and before the Start settles.
// The question is still up (its answer marked), but the fold now holds the toss, so a kind read off it live fell through
// to tennis: "Who serves first?" over the cricket pad, a fresh dock (new key, new claim) whose tap posted a tennis toss to
// a cricket match. The kind is frozen at the press: the question on screen is the one the scorer answered.
describe("the question on screen stays the one the press asked (whole review I-1)", () => {
  const msg = (key: string) => key;
  function Page(props: StartWithTossInput) {
    const start = useStartWithToss(props);
    return start.asking
      ? createElement(StartTossQuestion, { home: HOME, away: AWAY, msg, start })
      : createElement("button", { type: "button", "data-testid": "score-start-match", onClick: start.press }, "Start match");
  }
  function harness(sportKey: string) {
    const sent: { type: string; payload: Record<string, unknown> }[] = [];
    let settle: () => void = () => {};
    const base: StartWithTossInput = {
      sportKey,
      state: null,
      quickMatchToss: true,
      onStart: vi.fn(),
      onTossThenStart: (tossEvent) => {
        sent.push(tossEvent);
        return new Promise<void>((r) => {
          settle = r;
        });
      },
    };
    const island = renderIsland(Page, base);
    const dock = () => {
      const el = island.tree().find((e) => e.type === StartTossQuestion);
      if (!el) return null;
      const r = StartTossQuestion(el.props as Parameters<typeof StartTossQuestion>[0]);
      const d = walk(r).find((e) => e.type === ChoiceDock)!;
      return { spec: propsOf(d).spec as DockSpec, key: d.key, choose: propsOf(d).onChoose as (c: DockChip) => void };
    };
    const press = () => (propsOf(island.tree().find((e) => e.type === "button")!).onClick as () => void)();
    return { island, base, sent, dock, press, settle: () => settle() };
  }

  it("cricket: the toss lands and /state resyncs mid-sequence; the question stays 'Bat or bowl?', never tennis's", async () => {
    const h = harness("cricket");
    h.press();
    const won = h.dock()!;
    won.choose(won.spec.chips[1]!);
    const elected = h.dock()!;
    elected.choose(elected.spec.chips.find((x) => x.id === "bat")!);
    expect(h.sent).toEqual([{ type: "cricket.toss", payload: { wonBy: "A", elected: "bat" } }]);
    // The resync: the fold now holds the toss (so the live reading owes none), the Start not yet.
    const resynced = fold([toss("A", "bat")]);
    expect(cricketTossOpen(resynced), "premise: the resynced fold owes no toss").toBe(false);
    h.island.rerender({ ...h.base, state: resynced });
    const after = h.dock();
    expect(after, "the question is still up until the writes settle").not.toBeNull();
    expect(after!.spec.title).toBe("pad.cricket.sheet.toss.elected.title");
    expect(after!.spec.title).not.toBe("pad.tennis.start.toss.title");
    expect(after!.key, "the same dock, so its one claim still holds").toBe(elected.key);
    expect(h.sent, "nothing more sent").toHaveLength(1);
    h.settle();
    await Promise.resolve();
    await Promise.resolve();
    expect(h.dock(), "settled: the button is back").toBeNull();
  });
});

describe("only the quick match pad must ask, with no way to skip it (the seam, read in the source)", () => {
  // The harness cannot mount either page; the e2e cricket leg (e2e/mobile/quick-match.spec.ts) drives the remote pad.
  const read = (rel: string) => readFileSync(resolve(import.meta.dirname, rel), "utf8");
  it("the remote pad passes its quick match flag; the console passes none", () => {
    expect(read("../../../../device-score-pad.tsx")).toMatch(/useStartWithToss\(\{[^;]*quickMatchToss: quickMatch,\n\s*\}\);/);
    const console_ = read("../../../../fixture-console.tsx");
    expect(console_, "premise: the console mounts the Start hook").toContain("useStartWithToss({");
    expect(console_).not.toContain("quickMatchToss");
  });
});

// The phone pad (2026-12-21) asks the toss on an ordinary cricket link too, and there it can be skipped.
describe("an ordinary cricket link in phone mode (`cricketToss`)", () => {
  type Toss = { type: string; payload: Record<string, unknown> };
  const chipOf = (question: DockSpec, id: string) => question.chips.find((chip) => chip.id === id)!;

  /** The hook as a page holds it: `start()` is what the page would draw from now. */
  function link(over: Partial<StartWithTossInput> = {}) {
    const sent: string[] = [];
    const settles: (() => void)[] = [];
    const write = (what: string) => {
      sent.push(what);
      return new Promise<void>((resolve) => settles.push(resolve));
    };
    const Page = (props: StartWithTossInput) => createElement("i", { start: useStartWithToss(props) } as object);
    const base: StartWithTossInput = {
      sportKey: "cricket",
      state: null,
      cricketToss: true,
      onStart: () => write("core.start"),
      onTossThenStart: (tossEvent: Toss) => write(`${tossEvent.type} ${JSON.stringify(tossEvent.payload)}`),
      ...over,
    };
    const island = renderIsland(Page, base);
    const start = () => propsOf(island.tree().find((el) => el.type === "i")!).start as StartWithToss;
    const question = () => tossQuestion(start(), HOME, AWAY, t);
    const settle = async () => {
      settles.shift()!();
      for (let i = 0; i < 3; i++) await Promise.resolve();
    };
    return { island, base, start, question, sent, settle };
  }

  it("asks who won, then bat or bowl under the winner's name, and sends the toss before any Start", () => {
    const page = link();
    page.start().press();
    expect(page.question()).toMatchObject({ step: "cricket-won", about: null });
    page.start().choose(chipOf(page.question().spec, "away"));
    expect(page.sent, "nothing is sent on the first answer").toEqual([]);
    expect(page.question()).toMatchObject({ step: "cricket-elected", about: "Kites" });
    page.start().choose(chipOf(page.question().spec, "bat"));
    expect(page.sent).toEqual(['cricket.toss {"wonBy":"A","elected":"bat"}']);
  });

  it("skip sends the Start alone, from either question, and the question stays up until it has settled", async () => {
    let checked = 0;
    for (const first of [false, true]) {
      const page = link();
      page.start().press();
      if (first) page.start().choose(chipOf(page.question().spec, "home"));
      page.start().skip!();
      expect(page.sent).toEqual(["core.start"]);
      expect(page.start().asking).toBe(true);
      await page.settle();
      expect(page.start().asking).toBe(false);
      checked++;
    }
    expect(checked).toBe(2);
  });

  it("two quick taps on an answer, on skip or on Start send one request, and a later one is sent", async () => {
    const answer = link();
    answer.start().press();
    answer.start().choose(chipOf(answer.question().spec, "home"));
    const [before, bowl] = [answer.start(), chipOf(answer.question().spec, "bowl")];
    before.choose(bowl);
    before.choose(bowl);
    before.skip!();
    expect(answer.sent).toHaveLength(1);

    const plain = link({ state: fold([toss("H", "bat")]) });
    const held = plain.start();
    held.press();
    held.press();
    expect(plain.sent).toEqual(["core.start"]);
    await plain.settle();
    plain.start().press();
    expect(plain.sent, "the first was refused: Start works again").toEqual(["core.start", "core.start"]);
  });

  it("a toss already held is not asked again, and there is then nothing to skip", () => {
    const page = link({ state: fold([toss("A", "bowl")]) });
    expect(page.start().skip).toBeNull();
    page.start().press();
    expect(page.start().asking).toBe(false);
    expect(page.sent).toEqual(["core.start"]);
  });

  it("a quick match has no skip, in phone mode or not; badminton takes no notice of the flag, and carrom has a question of its own (carrom-start-toss.test.ts)", () => {
    for (const cricketToss of [true, undefined]) {
      const quick = link({ quickMatchToss: true, cricketToss });
      quick.start().press();
      expect(quick.start()).toMatchObject({ asking: true, kind: "cricket", skip: null });
    }
    const badminton = link({ sportKey: "badminton" });
    expect(badminton.start().skip).toBeNull();
    badminton.start().press();
    expect(badminton.sent, "badminton starts plainly").toEqual(["core.start"]);
    const carrom = link({ sportKey: "carrom" });
    carrom.start().press();
    expect(carrom.start()).toMatchObject({ asking: true, kind: "carrom", skip: null });
  });
});
