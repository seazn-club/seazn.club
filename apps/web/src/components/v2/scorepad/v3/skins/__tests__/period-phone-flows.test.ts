// What field hockey's keys ask on the phone pad, and the entry that comes out: a goal, a card, a corner, the end of a quarter.
//
// Each test taps like a scorer: a key of the board, then the words on the sheet, then the words of the question after it. The sheet moves by the
// pad's own step machine (`guided-sheet.tsx`), the time comes from the pad's own clock, and every entry is folded by the engine with the rules the
// server takes a new one by (`strictFromSeq: 0`). So an entry that could not have been recorded fails here. What it should be is typed from the
// phone pad's hockey design (section 6) and the rulebook (FIH 14.1), minutes and bounds from the engine's own config and pad rules.
//
// NOT IN HERE, because it is the pad's and nothing is wired yet: the hold and what happens when it runs out, the guard against a double tap, and
// that a sheet is closed on the screen once its key is gone (here only that the key is gone).
//
// Field hockey, because these are its flows. "A sport that saves the penalty first" gives the same builder ice hockey's way of asking.
import { describe, expect, it } from "vitest";
import { foldMatch, initSquads, type EventEnvelope, type LineupPair } from "@seazn/engine/core";
import { hockeyPadRules, icehockeyPadRules } from "@seazn/engine/pad";
import type { AnySportModule, FidelityBand } from "@seazn/engine/sport";
import { makeEnvelope } from "@seazn/engine/testkit";
import uiEn from "@/dictionaries/en/ui.json";
import type { Dict } from "@/lib/i18n-constants";
import { interpolate, lookup } from "@/lib/i18n-runtime";
import type { GameTimeShape } from "@/lib/period-clock";
import { latestClockAnchor, reconcileClock, stampOf, stampPayload, stampStillGood, type PadClock } from "../../clock";
import { answerStep, backStep, currentStep, initialSheetState, stepTitle, type GuidedSheetState } from "../../guided-sheet";
import { withSideWords } from "../../side-words";
import type { GuidedSheetSpec, GuidedSheetStep, PadHostView } from "../../types";
import { hockey, icehockey, lineupsFor, periodCfg, shippedVariantCfgs, shootoutCfgOf, summaryOf, type PeriodStateLike } from "../../__tests__/_period-fold";
import { hockeySpec } from "../hockey";
import { hockeyPhoneFacts } from "../hockey-phone";
import { icehockeySpec } from "../icehockey";
import { makePeriodPhone, phoneText, type PeriodBoardSpec, type PeriodFollowUp, type PeriodPhoneFacts } from "../period-phone";
import { buildClock, type PeriodSkinSpec, type Side, type TFn } from "../period-shared";

// ---------------------------------------------------------------------------
// A match, and a phone beside it
// ---------------------------------------------------------------------------

const english: TFn = (key, vars) => {
  const words = lookup(uiEn as Dict, key);
  return typeof words === "string" ? interpolate(words, vars) : key;
};
const t = withSideWords(english, { home: "Westbrook", away: "Eastfield" });

interface Sport {
  readonly module: AnySportModule;
  readonly spec: PeriodSkinSpec;
  readonly facts: PeriodPhoneFacts;
}
const FIELD: Sport = { module: hockey as AnySportModule, spec: hockeySpec, facts: hockeyPhoneFacts };
const OUTDOOR = periodCfg(FIELD.module);
const SHOOTOUT = shootoutCfgOf(FIELD.module).cfg;
const HALVES = periodCfg(FIELD.module, { periods: { count: 2, minutes: 35 } });

type Payload = Record<string, unknown>;
type Entry = readonly [type: string, payload?: Payload];

/** The players the design's table names, by shirt. 12 and 13 sit on the bench. */
const CALLED: Readonly<Record<Side, Readonly<Record<number, string>>>> = {
  home: { 9: "Silva", 10: "Park", 12: "Kaya" },
  away: { 7: "Reid", 10: "Costa", 12: "Novak" },
};
/** The shirt number is the place in the list. An id is in "~", which is in no word of a pad, so one that gets there is seen wherever it stands. */
function teams(sport: Sport, cfg: unknown): LineupPair {
  const { home, away } = lineupsFor(sport.module, cfg);
  const numbered = (side: typeof home) => ({ ...side, slots: side.slots.map((slot, i) => ({ ...slot, personId: `~${slot.personId}~`, squadNumber: i + 1 })) });
  return { home: numbered(home), away: numbered(away) };
}
const TEAMS = teams(FIELD, OUTDOOR);
const without = (side: Side): LineupPair => ({ ...TEAMS, [side]: { ...TEAMS[side], slots: [] } });
const called = (side: Side, shirt: number) => CALLED[side][shirt] ?? `${side === "home" ? "Westbrook" : "Eastfield"} ${shirt}`;
/** The id of a player by his name. */
const id = (name: string) => {
  const found = (["home", "away"] as const).flatMap((side) => TEAMS[side].slots.filter((slot) => called(side, slot.squadNumber!) === name));
  expect(found, `one player called ${name}`).toHaveLength(1);
  return found[0]!.personId;
};

interface Match {
  cfg?: unknown;
  band?: FidelityBand;
  lineups?: LineupPair;
  sport?: Sport;
}

const at = (period: string, elapsed: number): GameTimeShape => ({ period, elapsed });
const START: Entry = ["core.start"];
const clock = (running: boolean, time: GameTimeShape): Entry => ["hockey.clock", { running, at: time }];
/** Start match and the clock from 0:00. Entries one after the other are made in the same second. */
const RUNNING: readonly Entry[] = [START, clock(true, at("Q1", 0))];

/** One scorer's phone. It does what `pad-host.tsx` does with a key, a sheet and a question, in the same order and with the same functions, but holds
 *  nothing back: an entry is recorded at its tap, and what the question adds is put into it. */
class Phone {
  private readonly sport: Sport;
  private readonly cfg: unknown;
  private readonly band: FidelityBand;
  private readonly lineups: LineupPair;
  private readonly made: ReturnType<typeof makePeriodPhone>;
  private readonly ledger: EventEnvelope[] = [];
  private readonly own = new Set<string>();
  private seconds = 0;
  private clock: PadClock | null = null;
  private open: { key: string; pressedAt: GameTimeShape | undefined; state: GuidedSheetState } | null = null;
  private about: { place: number; type: string; payload: Payload } | null = null;

  constructor(entries: readonly Entry[], { sport = FIELD, cfg = sport === FIELD ? OUTDOOR : periodCfg(sport.module), band = 3, lineups = teams(sport, cfg) }: Match = {}) {
    this.sport = sport;
    this.cfg = cfg;
    this.band = band;
    this.lineups = lineups;
    this.made = makePeriodPhone(sport.spec, sport.facts);
    for (const [type, payload = {}] of entries) this.record(type, payload, true);
  }

  // ---- The match

  private fold(events: readonly EventEnvelope[]): PeriodStateLike {
    return foldMatch(this.sport.module as never, this.cfg as never, this.lineups, events, { strictFromSeq: 0 }) as PeriodStateLike;
  }
  private record(type: string, payload: Payload, mine: boolean): void {
    // Frozen: an answer that changes the entry in place, not a copy of it, throws.
    const event = { ...makeEnvelope(this.ledger.length, { type, payload: Object.freeze({ ...payload }) }), recordedAt: new Date(this.seconds * 1000).toISOString() };
    this.fold([...this.ledger, event]);
    this.ledger.push(event);
    if (mine) this.own.add(event.id);
    this.clock = reconcileClock(this.clock, buildClock(this.view), latestClockAnchor(this.ledger, `${this.sport.module.key}.clock`, this.own), 0);
  }
  /** What the pad has folded, without the answers of an open question, and the time on its clock. */
  get view(): PadHostView {
    const state = this.fold(this.ledger);
    const reading = stampOf(this.clock, this.seconds * 1000);
    return {
      cfg: this.cfg,
      state,
      summary: summaryOf(this.sport.module, state),
      phase: "live",
      band: this.band,
      entitlements: {},
      personNames: Object.fromEntries((["home", "away"] as const).flatMap((side) => this.lineups[side].slots.map((slot) => [slot.personId, called(side, slot.squadNumber!)]))),
      squads: (state.squads ?? initSquads(this.lineups)) as PadHostView["squads"],
      events: this.ledger,
      foldedEvents: this.ledger,
      contextOverrides: {},
      stageKind: null,
      canOrganise: true,
      entrantNames: { home: "Westbrook", away: "Eastfield" },
      ...(reading === undefined ? {} : { clockAt: reading }),
    };
  }
  get board(): PeriodBoardSpec {
    const spec = this.made.board(this.view, t);
    expect(spec, "a board to draw").not.toBeNull();
    return spec!;
  }
  /** Seconds go by. */
  wait(seconds: number): this {
    this.seconds += seconds;
    return this;
  }
  /** An entry of another scorer's, made now. */
  theirs(...[type, payload = {}]: Entry): this {
    this.record(type, payload, false);
    return this;
  }

  /** Somebody takes the newest entry of this kind back. */
  takeBack(type: string): this {
    const { id: taken } = this.ledger.findLast((entry) => entry.type === type)!;
    this.ledger.push(makeEnvelope(this.ledger.length, { type: "core.void", payload: {} }, taken));
    this.fold(this.ledger);
    return this;
  }

  // ---- A key, and its sheet

  key(name: string) {
    const { board, rows } = this.board;
    const keys = [...board.columns.flatMap(({ main, small }) => [main, ...small]), ...rows.flatMap(({ keys }) => keys.flatMap((key) => ("board" in key ? [key.board] : [])))];
    return keys.find((key) => key?.id === name) ?? null;
  }
  press(name: string): this {
    const press = this.key(name)?.press ?? null;
    expect(press, `${name} can be tapped`).not.toBeNull();
    if ("event" in press!) this.send(press.event.type, press.event.payload as Payload);
    else if ("sheet" in press!) {
      this.open = { key: press.sheet, pressedAt: this.view.clockAt, state: initialSheetState() };
      expect(this.sheet, `${press.sheet} has a sheet`).toBeDefined();
    } else throw new Error(`${name} does something else`);
    return this;
  }
  /** The open sheet as the pad draws it now. Undefined once its key is gone: the pad closes it then. */
  get sheet(): GuidedSheetSpec | undefined {
    if (this.open === null) return undefined;
    const pressedAt = stampStillGood(this.open.pressedAt, buildClock(this.view));
    return this.board.sheets?.(pressedAt)[this.open.key];
  }
  private get step(): GuidedSheetStep {
    const step = this.sheet === undefined ? null : currentStep(this.sheet, this.open!.state);
    expect(step, "a step to answer").not.toBeNull();
    return step!;
  }
  get title(): string {
    return stepTitle(this.step, t);
  }
  /** The lines under the title. */
  get says(): readonly string[] {
    const { step } = this;
    return "context" in step ? (step.context?.(this.open!.state.answers) ?? []).map(({ text }) => text) : [];
  }
  /** What there is to tap, in order. A heading is in brackets. */
  private get options(): readonly { text: string; value: string | null }[] {
    const { step, view } = this;
    if (step.kind === "choice") return step.options.map(({ id: value, label, labelText }) => ({ text: labelText ?? t(label), value }));
    if (step.kind !== "person") throw new Error(`a ${step.kind} step`);
    const people = (step.groups ?? []).flatMap(({ heading, ids }) => [
      ...(heading === undefined ? [] : [{ text: `[${heading}]`, value: null }]),
      ...ids.map((value) => {
        const { lead, tag } = step.candidateMeta?.[value] ?? {};
        return { text: [lead, view.personNames[value], tag].filter((part) => part !== undefined).join(" "), value };
      }),
    ]);
    return [...people, ...(step.optional === true && step.noneLabel !== undefined ? [{ text: phoneText(t, step.noneLabel), value: "" }] : [])];
  }
  get offers(): readonly string[] {
    return this.options.map(({ text }) => text);
  }
  /** A tap on what the sheet offers. A player by his name alone. */
  pick(...words: readonly string[]): this {
    for (const word of words) {
      const chosen = this.options.filter(({ text, value }) => value !== null && (text === word || text.replace(/^\d+ /, "") === word));
      expect(chosen, `"${word}" in ${JSON.stringify(this.offers)}`).toHaveLength(1);
      const next = answerStep(this.sheet!, this.open!.state, chosen[0]!.value!);
      if (next.done) {
        this.open = null;
        this.send(next.event.type, next.event.payload as Payload);
      } else this.open = { ...this.open!, state: next.state };
    }
    return this;
  }
  back(): this {
    this.open = { ...this.open!, state: backStep(this.sheet!, this.open!.state) };
    return this;
  }

  // ---- The entry, and the question about it

  /** The pad adds its own time where the entry has none. */
  private send(type: string, payload: Payload): void {
    const spec = buildClock(this.view);
    const floor = spec?.seed === undefined ? undefined : { period: spec.period, elapsed: spec.seed };
    const stamped = stampPayload(payload, stampOf(this.clock, this.seconds * 1000, floor), this.sport.module.eventSchemas?.[type]) as Payload;
    this.record(type, stamped, true);
    this.about = { place: this.ledger.length - 1, type, payload: this.ledger.at(-1)!.payload as Payload };
  }
  /** The entry with every answer so far. */
  get entry(): Payload {
    expect(this.about, "an entry").not.toBeNull();
    return this.about!.payload;
  }
  /** Null: nothing (more) to ask. */
  get question(): PeriodFollowUp | null {
    return this.made.followUp(this.about!.type, this.view, this.about!.payload, t);
  }
  private get asked(): PeriodFollowUp {
    const { question } = this;
    expect(question, "a question to answer").not.toBeNull();
    return question!;
  }
  private put(payload: Payload): this {
    this.about = { ...this.about!, payload: Object.freeze(payload) };
    return this;
  }
  /** What there is to tap in the question, in order. */
  get answers(): readonly string[] {
    return this.asked.groups.flatMap(({ heading, rows }) => [...(heading === undefined ? [] : [`[${heading}]`]), ...rows.map(({ lead, label, note }) => [lead, label, note].filter((part) => part !== undefined).join(" "))]);
  }
  answer(word: string): this {
    const rows = this.asked.groups.flatMap(({ rows: all }) => all).filter(({ label }) => label === word);
    expect(rows, `"${word}" in ${JSON.stringify(this.answers)}`).toHaveLength(1);
    return this.put(rows[0]!.answer(this.entry));
  }
  toggle(word: string): this {
    const found = this.asked.switches.find(({ label }) => label === word);
    expect(found, word).toBeDefined();
    return this.put(found!.answer(this.entry));
  }
  /** One press of a step key. */
  minutes(by: 1 | -1): this {
    const { stepper } = this.asked;
    expect(stepper, "a step for the minutes").toBeDefined();
    return this.put(stepper!.answer(stepper!.value + by)(this.entry));
  }
  /** The entry goes out as it is by now. `corrects`: it was sent already, so it is taken back and recorded again, after whatever came since. */
  done({ corrects = false }: { corrects?: boolean } = {}): this {
    const { place, type, payload } = this.about!;
    if (corrects) {
      const { length } = this.ledger;
      this.ledger.push(makeEnvelope(length, { type: "core.void", payload: {} }, this.ledger[place]!.id), makeEnvelope(length + 1, { type, payload }));
    } else this.ledger[place] = { ...this.ledger[place]!, payload };
    this.fold(this.ledger); // throws what the server would refuse
    return this;
  }

  // ---- The board after it

  get score(): string {
    return this.board.board.columns.map(({ score }) => score).join("–");
  }
  get strength(): string | undefined {
    return this.board.board.clock.beside?.says;
  }
  /** When each card ends, as the engine has it. */
  get ends(): readonly (GameTimeShape | undefined)[] {
    return ((this.fold(this.ledger) as { suspensions?: { expiresAt?: GameTimeShape }[] }).suspensions ?? []).map(({ expiresAt }) => expiresAt);
  }
}

/** The clock has run for five minutes. */
const fiveMinutesIn = (match?: Match) => new Phone(RUNNING, match).wait(300);
const AT_5 = at("Q1", 300);

// ---------------------------------------------------------------------------
// The design's table
// ---------------------------------------------------------------------------

describe("each tap of the design's table, with the clock at 5:00", () => {
  it("Goal, Penalty corner, Silva: counted at the kind, and nothing more to ask after the name", () => {
    const phone = fiveMinutesIn().press("goal-home");
    expect([phone.title, phone.offers]).toEqual(["What kind of goal?", ["Field goal", "Penalty corner", "Penalty stroke", "Own goal, by Eastfield"]]);
    phone.pick("Penalty corner");
    expect(phone.score).toBe("1–0");
    expect(phone.question).toMatchObject({ title: "Who scored?", note: "Westbrook. The goal is recorded.", skip: "Don't know" });
    phone.answer("Silva");
    expect(phone.question).toBeNull();
    expect(phone.entry).toEqual({ by: "H", kind: "pc", at: AT_5, person: id("Silva") });
    expect(phone.done().score).toBe("1–0");
  });

  it("Goal, Field goal, Don't know: as it was made", () => {
    const phone = fiveMinutesIn().press("goal-home").pick("Field goal");
    expect(phone.question).not.toBeNull();
    expect(phone.entry).toEqual({ by: "H", kind: "fg", at: AT_5 });
    expect(phone.done().score).toBe("1–0");
  });

  it("Empty net on, off, on, Silva: a switch goes both ways and the question stays", () => {
    const phone = fiveMinutesIn().press("goal-home").pick("Field goal");
    const bare = phone.entry;
    const isOn = () => phone.question?.switches.map(({ label, on }) => [label, on]);
    expect(isOn()).toEqual([["Empty net", false]]);
    phone.toggle("Empty net");
    expect(isOn()).toEqual([["Empty net", true]]);
    expect(phone.entry).toEqual({ ...bare, emptyNet: true });
    phone.toggle("Empty net");
    expect(isOn()).toEqual([["Empty net", false]]);
    expect(phone.entry, "off is no field at all").toEqual(bare);
    phone.toggle("Empty net").answer("Silva");
    expect(phone.entry).toEqual({ by: "H", kind: "fg", at: AT_5, emptyNet: true, person: id("Silva") });
    expect(phone.question).toBeNull();
    phone.done();
  });

  it("Own goal, by Eastfield, Costa: Westbrook has the goal, and Eastfield's players are asked about", () => {
    const phone = fiveMinutesIn().press("goal-home").pick("Own goal, by Eastfield");
    expect(phone.score, "the side tapped").toBe("1–0");
    expect(phone.question).toMatchObject({ title: "Who put it in?", note: "The goal counts for Westbrook.", switches: [], skip: "Don't know" });
    expect(phone.answers).toContain("10 Costa");
    expect(phone.answers).not.toContain("9 Silva");
    phone.answer("Costa");
    expect(phone.entry).toEqual({ by: "A", kind: "og", at: AT_5, person: id("Costa") });
    expect(phone.question).toBeNull();
    expect(phone.done().score).toBe("1–0");
  });

  it("the same from the other column: the goal is Eastfield's", () => {
    const phone = fiveMinutesIn().press("goal-away").pick("Own goal, by Westbrook");
    expect(phone.score).toBe("0–1");
    expect(phone.question).toMatchObject({ note: "The goal counts for Eastfield." });
    phone.answer("Silva");
    expect(phone.entry).toEqual({ by: "H", kind: "og", at: AT_5, person: id("Silva") });
    expect(phone.done().score).toBe("0–1");
  });

  it("Card, Green, Reid, No reason: recorded at the name, without minutes, and Eastfield is one short", () => {
    const phone = fiveMinutesIn().press("card-away");
    expect([phone.title, phone.offers]).toEqual(["Which card?", ["Green card · 2 min", "Yellow card · 5 min", "Red card · Rest of match"]]);
    phone.pick("Green card · 2 min");
    expect(phone.title).toBe("Who was carded?");
    phone.pick("Reid");
    expect(phone.strength).toBe("11 v 10");
    expect(phone.question).toMatchObject({ title: "What for?", note: "Green card, Reid. The card is recorded.", skip: "No reason", switches: [] });
    expect(phone.question, "a green card has its minutes").not.toHaveProperty("stepper");
    expect(phone.answers).toEqual(["Tripping", "Hooking", "Obstruction", "Dangerous play", "Dissent", "Time-wasting", "Other"]);
    expect(phone.entry).toEqual({ by: "A", class: "green", person: id("Reid"), at: AT_5 });
    expect(phone.done().ends).toEqual([at("Q1", 420)]);
  });

  it("Card, Yellow, Reid, one minute more, Tripping: six minutes", () => {
    const phone = fiveMinutesIn().press("card-away").pick("Yellow card · 5 min", "Reid");
    expect(phone.question?.stepper).toMatchObject({ label: "Minutes", value: 5, min: 1, max: 10, usual: "The usual time" });
    phone.minutes(1);
    expect(phone.question?.stepper).toMatchObject({ value: 6, usual: "Usually 5 min" });
    phone.answer("Tripping");
    expect(phone.question).toBeNull();
    expect(phone.entry).toEqual({ by: "A", class: "yellow", person: id("Reid"), at: AT_5, minutes: 6, reason: "tripping" });
    expect(phone.done().ends).toEqual([at("Q1", 660)]);
  });

  it("one more and one less again: no minutes in the entry", () => {
    const phone = fiveMinutesIn().press("card-away").pick("Yellow card · 5 min", "Reid").minutes(1).minutes(-1);
    expect(phone.question?.stepper).toMatchObject({ value: 5, usual: "The usual time" });
    phone.answer("Tripping");
    expect(phone.entry).toEqual({ by: "A", class: "yellow", person: id("Reid"), at: AT_5, reason: "tripping" });
    expect(phone.done().ends).toEqual([at("Q1", 600)]);
  });

  it("Card, Red, Reid: no step for minutes, for the rest of the match, and he is offered nowhere after it", () => {
    const phone = fiveMinutesIn();
    const lists = () => {
      const card = phone.press("card-away").pick("Yellow card · 5 min").offers;
      const own = phone.press("goal-home").pick("Own goal, by Eastfield").answers;
      const goal = phone.press("goal-away").pick("Field goal").answers;
      return [card, own, goal].map((names) => names.some((name) => name.includes("Reid")));
    };
    expect(lists(), "in all three before it").toEqual([true, true, true]);
    phone.press("card-away").pick("Red card · Rest of match", "Reid");
    expect(phone.question?.note).toBe("Red card, Reid. The card is recorded. Off for the rest of the match.");
    expect(phone.question).not.toHaveProperty("stepper");
    expect(phone.entry).toEqual({ by: "A", class: "red", person: id("Reid"), at: AT_5 });
    expect(phone.done().ends, "it has no end").toEqual([undefined]);
    expect(lists()).toEqual([false, false, false]);
  });

  it("Card, Yellow, Don't know: recorded without a name, and still asked what for", () => {
    const phone = fiveMinutesIn().press("card-away").pick("Yellow card · 5 min");
    expect(phone.offers.at(-1)).toBe("Don't know");
    phone.pick("Don't know");
    expect(phone.entry).toEqual({ by: "A", class: "yellow", at: AT_5 });
    expect([phone.strength, phone.question?.title, phone.question?.note]).toEqual(["11 v 10", "What for?", "Yellow card, Eastfield. The card is recorded."]);
    phone.done();
  });

  it("Corner: one tap, the pad's own time, and no question", () => {
    const phone = fiveMinutesIn().press("corner-home");
    expect(phone.entry).toEqual({ by: "H", kind: "pc", at: AT_5 });
    expect(phone.question).toBeNull();
  });

  it("End Q1: one question, then the break", () => {
    const phone = fiveMinutesIn().press("period-end");
    expect([phone.title, phone.offers]).toEqual(["End the quarter?", ["End Q1"]]);
    phone.pick("End Q1");
    expect(phone.entry).toEqual({ to: "Q2", at: AT_5 });
    expect(phone.question).toBeNull();
    expect(phone.board.board.clock).toMatchObject({ shown: "Quarter-time", words: "Next: 2nd quarter" });
  });

  it("Back on the card goes to the three cards, and the second choice is the one that counts", () => {
    const phone = fiveMinutesIn().press("card-away").pick("Red card · Rest of match").back();
    expect(phone.title).toBe("Which card?");
    expect(phone.pick("Green card · 2 min", "Reid").entry).toEqual({ by: "A", class: "green", person: id("Reid"), at: AT_5 });
  });
});

// ---------------------------------------------------------------------------
// Who is asked about
// ---------------------------------------------------------------------------

describe("who can be named", () => {
  const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => from + i);
  const names = (side: Side, shirts: readonly number[]) => shirts.map((shirt) => `${shirt} ${called(side, shirt)}`);

  it("those on the field first, then the bench under its heading, with their numbers; whoever goes on is in the first part", () => {
    const phone = fiveMinutesIn();
    const list = (side: Side) => [...names(side, range(1, 11)), "[Bench]", ...names(side, [12, 13])];
    expect(phone.press("card-away").pick("Green card · 2 min").offers).toEqual([...list("away"), "Don't know"]);
    expect(phone.press("goal-home").pick("Field goal").answers).toEqual(list("home"));
    const off = TEAMS.home.slots[8]!;
    phone.theirs("core.lineup.substitution", { side: "H", off: off.personId, on: { personId: id("Kaya"), slot: off.slot, positionKey: off.positionKey, orderNo: off.orderNo } });
    const after = phone.press("goal-home").pick("Field goal").answers;
    const bench = after.indexOf("[Bench]");
    expect([after.indexOf("12 Kaya") < bench, after.indexOf("9 Silva") > bench, after.length]).toEqual([true, true, 14]);
  });

  it("both lists are in shirt order, also where the team sheet is not", () => {
    // The first on the sheet has 13 and the last has 1, so 13 to 3 start and 2 and 1 are on the bench.
    const reversed: LineupPair = { ...TEAMS, away: { ...TEAMS.away, slots: TEAMS.away.slots.map((slot, i) => ({ ...slot, squadNumber: 13 - i })) } };
    const inOrder = [...names("away", range(3, 13)), "[Bench]", ...names("away", [1, 2])];
    const phone = fiveMinutesIn({ lineups: reversed });
    expect(phone.press("card-away").pick("Green card · 2 min").offers).toEqual([...inOrder, "Don't know"]);
    expect(phone.press("goal-away").pick("Field goal").answers).toEqual(inOrder);
  });

  it("a player who has a green card says so on the next card, and can still get it", () => {
    const phone = fiveMinutesIn().press("card-away").pick("Green card · 2 min", "Reid").done().press("card-away").pick("Yellow card · 5 min");
    expect(phone.offers.filter((name) => name.includes("green"))).toEqual(["7 Reid Has a green card"]);
    expect(phone.pick("Reid Has a green card").entry).toMatchObject({ class: "yellow", person: id("Reid") });
    expect(phone.press("goal-away").pick("Field goal").answers, "a goal has nothing to do with it").toContain("7 Reid");
  });

  it("a red card taken back brings the player back into the lists", () => {
    const phone = fiveMinutesIn();
    const there = () => phone.press("card-away").pick("Green card · 2 min").offers.includes("7 Reid");
    phone.press("card-away").pick("Red card · Rest of match", "Reid").done();
    expect(there()).toBe(false);
    phone.takeBack("hockey.suspension.start");
    expect(there()).toBe(true);
  });

  it("every name offered is one the engine takes", () => {
    let tried = 0;
    for (const side of ["home", "away"] as const) {
      const other = side === "home" ? "Eastfield" : "Westbrook";
      for (const kind of ["Field goal", `Own goal, by ${other}`]) {
        const { answers } = fiveMinutesIn().press(`goal-${side}`).pick(kind);
        for (const name of answers.filter((one) => !one.startsWith("["))) {
          fiveMinutesIn().press(`goal-${side}`).pick(kind).answer(name.replace(/^\d+ /, "")).done();
          tried++;
        }
      }
      for (const card of ["Green card · 2 min", "Red card · Rest of match"]) {
        const { offers } = fiveMinutesIn().press(`card-${side}`).pick(card);
        for (const name of offers.filter((one) => !one.startsWith("["))) {
          fiveMinutesIn().press(`card-${side}`).pick(card, name.replace(/^\d+ /, "")).done();
          tried++;
        }
      }
    }
    console.info(`names offered and folded: ${tried}`);
    // 13 players a side in four lists, and Don't know in the two of the cards.
    expect(tried).toBe(2 * (4 * 13 + 2));
  });

  it("no question has a player's id in what it says or in the id of a row", () => {
    const phone = fiveMinutesIn();
    const questions = [phone.press("goal-home").pick("Field goal").question, phone.press("goal-home").pick("Own goal, by Eastfield").question, phone.press("card-away").pick("Yellow card · 5 min", "Reid").question];
    for (const question of questions) {
      const drawn = JSON.stringify(question);
      expect(drawn.length).toBeGreaterThan(100);
      expect(drawn).not.toContain("~");
      const rows = question!.groups.flatMap(({ rows: all }) => all.map((row) => row.id));
      expect(new Set(rows).size, "each row its own").toBe(rows.length);
    }
  });
});

// ---------------------------------------------------------------------------
// A team without a line-up, and the lower recording levels
// ---------------------------------------------------------------------------

describe("nobody to name", () => {
  it("a team without a line-up: the goal asks only its kind, the card is recorded at the card and still asks what for", () => {
    const phone = fiveMinutesIn({ lineups: without("away") }).press("goal-away").pick("Field goal");
    expect(phone.entry).toEqual({ by: "A", kind: "fg", at: AT_5 });
    expect(phone.question).toBeNull();
    phone.press("card-away").pick("Yellow card · 5 min");
    expect(phone.entry).toEqual({ by: "A", class: "yellow", at: AT_5 });
    expect(phone.question).toMatchObject({ title: "What for?", stepper: { value: 5 } });
    expect(phone.answer("Dissent").done().entry).toEqual({ by: "A", class: "yellow", at: AT_5, reason: "dissent" });
  });

  it("an own goal asks about the team that put it in, so it is that team's line-up that counts", () => {
    const own = (missing: Side) => fiveMinutesIn({ lineups: without(missing) }).press("goal-home").pick("Own goal, by Eastfield");
    expect(own("away").question).toBeNull();
    expect(own("home").question?.title).toBe("Who put it in?");
  });

  it("everybody of a team sent off: like a team without a line-up", () => {
    const only: LineupPair = { ...TEAMS, away: { ...TEAMS.away, slots: TEAMS.away.slots.filter(({ squadNumber }) => squadNumber === 7) } };
    const phone = fiveMinutesIn({ lineups: only }).press("card-away").pick("Red card · Rest of match", "Reid").done();
    expect(phone.press("card-away").pick("Green card · 2 min").entry).toEqual({ by: "A", class: "green", at: AT_5 });
    expect(phone.press("goal-away").pick("Field goal").question).toBeNull();
  });

  it("level 1: recorded at the card, then the minutes alone, and only for a yellow", () => {
    const level1 = () => fiveMinutesIn({ band: 1 });
    const phone = level1().press("card-away").pick("Yellow card · 5 min");
    expect(phone.entry).toEqual({ by: "A", class: "yellow", at: AT_5 });
    expect(phone.question).toMatchObject({ title: "Minutes", note: "Yellow card, Eastfield. The card is recorded.", switches: [], groups: [], skip: "Done", stepper: { value: 5 } });
    phone.minutes(1);
    expect(phone.question?.stepper?.value, "it stays for the next press").toBe(6);
    expect(phone.done().ends).toEqual([at("Q1", 660)]);
    for (const [card, key] of [["Green card · 2 min", "green"], ["Red card · Rest of match", "red"]] as const) {
      const other = level1().press("card-away").pick(card);
      expect([other.entry, other.question]).toEqual([{ by: "A", class: key, at: AT_5 }, null]);
    }
  });

  it("level 1 and level 0: a goal asks its kind, because the engine wants it, and no name; at level 0 there is no card", () => {
    for (const band of [0, 1] as const) {
      const phone = fiveMinutesIn({ band }).press("goal-home").pick("Penalty stroke");
      expect([phone.entry, phone.question]).toEqual([{ by: "H", kind: "stroke", at: AT_5 }, null]);
      const sheets = Object.keys(phone.board.sheets?.(AT_5) ?? {}).sort();
      expect(sheets).toEqual([...(band === 1 ? ["card:away", "card:home"] : []), "goal:away", "goal:home", "period-end:Q1"]);
    }
  });
});

// ---------------------------------------------------------------------------
// Minutes
// ---------------------------------------------------------------------------

it("minutes are in the entry only where the scorer changed them, for every card of every format, and both ends of the step are taken", () => {
  let cards = 0;
  let steps = 0;
  for (const { variant, cfg } of shippedVariantCfgs(FIELD.module)) {
    const { classes } = (cfg as { suspensions: { classes: Record<string, { minutes: number | null }> } }).suspensions;
    const { min, max } = hockeyPadRules.suspensionMinutes(cfg);
    for (const [place, [classKey, { minutes: usual }]] of Object.entries(classes).entries()) {
      const given = () => {
        const phone = fiveMinutesIn({ cfg }).press("card-away");
        return phone.pick(phone.offers[place]!, "Reid");
      };
      const untouched = given();
      expect(untouched.entry, `${variant} ${classKey}`).toEqual({ by: "A", class: classKey, person: id("Reid"), at: AT_5 });
      cards++;
      if (classKey !== "yellow") {
        expect(untouched.question).not.toHaveProperty("stepper");
        continue;
      }
      expect(untouched.question?.stepper).toMatchObject({ value: usual, min, max });
      for (let chosen = min; chosen <= max; chosen++) {
        const phone = given();
        while (phone.question!.stepper!.value !== chosen) phone.minutes(chosen > phone.question!.stepper!.value ? 1 : -1);
        expect(phone.entry).toEqual({ ...untouched.entry, ...(chosen === usual ? {} : { minutes: chosen }) });
        // Ten minutes a period in the youth format, so the longest of its yellows ends in the second.
        const length = 60 * (cfg as { periods: { minutes: number } }).periods.minutes;
        const end = 300 + chosen * 60;
        expect(phone.done().ends).toEqual([end > length ? at("Q2", end - length) : at("Q1", end)]);
        steps++;
      }
    }
  }
  console.info(`cards given: ${cards}, yellows with a number of minutes: ${steps}`);
  expect(cards).toBe(9);
  expect(steps).toBeGreaterThanOrEqual(20);
});

// ---------------------------------------------------------------------------
// A card in a break
// ---------------------------------------------------------------------------

describe("a card in a break", () => {
  const whistle = (to: string, time?: GameTimeShape): Entry => ["hockey.period.advance", { to, ...(time === undefined ? {} : { at: time }) }];
  const afterQ1: readonly Entry[] = [...RUNNING, whistle("Q2", at("Q1", 900))];

  it("says when its time starts, and starts it there", () => {
    const phone = new Phone(afterQ1).wait(60).press("card-away");
    expect(phone.says).toEqual(["Its time starts with the 2nd quarter."]);
    phone.pick("Green card · 2 min", "Reid");
    expect(phone.entry).toEqual({ by: "A", class: "green", person: id("Reid"), at: at("Q2", 0) });
    expect(phone.ends).toEqual([at("Q2", 120)]);
    expect(phone.press("card-home").says, "a second one too").toEqual(["Its time starts with the 2nd quarter."]);
  });

  it("names the period that comes, in each break", () => {
    const quarters = [["Q2", "2nd quarter"], ["Q3", "3rd quarter"], ["Q4", "4th quarter"]] as const;
    quarters.forEach(([, name], i) => {
      const phone = new Phone([START, ...quarters.slice(0, i + 1).map(([to]) => whistle(to))]);
      expect(phone.press("card-home").says).toEqual([`Its time starts with the ${name}.`]);
    });
    expect(new Phone([START, whistle("H2")], { cfg: HALVES }).press("card-home").says).toEqual(["Its time starts with the 2nd half."]);
  });

  it("says nothing in play, nor in a break where the card gets no time", () => {
    expect(fiveMinutesIn().press("card-away").says).toEqual([]);
    expect(new Phone([...afterQ1, clock(true, at("Q2", 0))]).press("card-away").says).toEqual([]);
    // Nobody reads a clock, and a corner says that play is on: the board still has the word of the break.
    const phone = new Phone([START, whistle("Q2"), ["hockey.set_piece", { by: "H", kind: "pc" }]]);
    expect(phone.board.board.clock.shown).toBe("Quarter-time");
    expect(phone.press("card-away").says).toEqual([]);
    expect(phone.pick("Green card · 2 min", "Reid").entry).toEqual({ by: "A", class: "green", person: id("Reid") });
  });
});

// ---------------------------------------------------------------------------
// The time of the first tap
// ---------------------------------------------------------------------------

describe("R2: an entry has the time of its first tap", () => {
  /** Every key that asks before it saves. `then`: an answer in the question after it. */
  const FLOWS: readonly { name: string; key: string; picks: readonly string[]; then?: (phone: Phone) => Phone; match?: Match }[] = [
    { name: "a goal", key: "goal-home", picks: ["Field goal"], then: (phone) => phone.answer("Silva") },
    { name: "a goal into an empty net", key: "goal-home", picks: ["Penalty corner"], then: (phone) => phone.toggle("Empty net") },
    { name: "an own goal", key: "goal-home", picks: ["Own goal, by Eastfield"], then: (phone) => phone.answer("Costa") },
    { name: "a card", key: "card-away", picks: ["Yellow card · 5 min", "Reid"], then: (phone) => phone.minutes(1).answer("Dissent") },
    { name: "a red card", key: "card-away", picks: ["Red card · Rest of match", "Reid"], then: (phone) => phone.answer("Dissent") },
    { name: "a card for nobody", key: "card-home", picks: ["Green card · 2 min", "Don't know"] },
    { name: "a card without a line-up", key: "card-away", picks: ["Yellow card · 5 min"], match: { lineups: without("away") } },
    { name: "the end of a quarter", key: "period-end", picks: ["End Q1"] },
  ];
  const isCard = ({ key }: (typeof FLOWS)[number]) => key.startsWith("card");
  const isEnd = ({ key }: (typeof FLOWS)[number]) => key === "period-end";
  /** Each answer ten seconds after the one before, the last of the sheet at 20 seconds or later. */
  const answered = (phone: Phone, { picks, then }: (typeof FLOWS)[number]) => {
    for (const word of picks) phone.wait(20 / picks.length).pick(word);
    const { entry } = phone;
    phone.wait(20);
    then?.(phone);
    return { first: entry.at, last: phone.done().entry };
  };

  let ran = 0;
  for (const flow of FLOWS) {
    it(`${flow.name}: at the tap, and not at an answer`, () => {
      const { first, last } = answered(fiveMinutesIn(flow.match).press(flow.key), flow);
      expect([first, last.at]).toEqual([AT_5, AT_5]);
      ran++;
    });
    it(`${flow.name}: never before what another scorer recorded meanwhile`, () => {
      const phone = fiveMinutesIn(flow.match).press(flow.key).wait(10).theirs("hockey.set_piece", { by: "A", kind: "pc", at: at("Q1", 310) });
      expect(answered(phone, flow).first).toEqual(at("Q1", 310));
      ran++;
    });
    it(`${flow.name}: with no clock in the match`, () => {
      const phone = new Phone([START, ["hockey.set_piece", { by: "A", kind: "pc" }]], flow.match).press(flow.key);
      const { last } = answered(phone, flow);
      // Time has passed and nobody knows how much. The end of a period alone has to say which one: 0:00 of it.
      if (isEnd(flow)) expect(last.at).toEqual(at("Q1", 0));
      else expect(last).not.toHaveProperty("at");
      ran++;
    });
    it(`${flow.name}: a clock another scorer starts while it is asked is not the time of the tap`, () => {
      const phone = new Phone([START, ["hockey.set_piece", { by: "A", kind: "pc" }]], flow.match).press(flow.key).theirs(...clock(true, at("Q1", 0)));
      expect(answered(phone, flow).first, "the clock reads 0:20 by now").toEqual(at("Q1", 0));
      ran++;
    });
  }
  it("a card with no clock starts at 0:00 while nothing says that time has passed", () => {
    const cards = FLOWS.filter(isCard);
    expect(cards.length).toBeGreaterThanOrEqual(4);
    for (const flow of cards) expect(answered(new Phone([START], flow.match).press(flow.key), flow).last.at).toEqual(at("Q1", 0));
  });
  it("ran all of them", () => {
    console.info(`R2: ${FLOWS.length} flows, ${ran} runs`);
    expect(FLOWS.length).toBeGreaterThanOrEqual(8);
    expect(ran).toBe(FLOWS.length * 4);
  });
});

// ---------------------------------------------------------------------------
// Somebody else scores too
// ---------------------------------------------------------------------------

describe("another scorer goes on while something is open", () => {
  const theirWhistle: Entry = ["hockey.period.advance", { to: "Q2", at: at("Q1", 310) }];

  it("the period ends under an open card: the card is taken, at 0:00 of the new period", () => {
    const phone = fiveMinutesIn().press("card-away").pick("Yellow card · 5 min").wait(10).theirs(...theirWhistle).wait(5).pick("Reid");
    expect(phone.entry).toEqual({ by: "A", class: "yellow", person: id("Reid"), at: at("Q2", 0) });
    expect(phone.ends).toEqual([at("Q2", 300)]);
  });

  it("the period ends under an open goal: the goal is taken, without a time nobody knows", () => {
    const phone = fiveMinutesIn().press("goal-home").wait(10).theirs(...theirWhistle).wait(5).pick("Field goal");
    expect(phone.entry).toEqual({ by: "H", kind: "fg" });
    expect(phone.score).toBe("1–0");
  });

  it("the period ends under its own question: that question is gone, and the next period's is another one", () => {
    const phone = fiveMinutesIn().press("period-end");
    expect(phone.sheet).toBeDefined();
    phone.theirs(...theirWhistle);
    expect(phone.sheet).toBeUndefined();
    expect(Object.keys(phone.board.sheets!(undefined)).filter((key) => key.startsWith("period-end"))).toEqual(["period-end:Q2"]);
  });

  it("the clock's start is taken back under the question, and nothing has happened yet: that question is gone with its key", () => {
    const phone = fiveMinutesIn().press("period-end");
    expect(phone.sheet).toBeDefined();
    phone.takeBack("hockey.clock");
    expect(phone.key("period-end")?.press).toBeNull();
    expect(phone.sheet).toBeUndefined();
  });

  it("a goal at 14:58 under the question at 14:57: the period ends at 14:58", () => {
    const phone = new Phone(RUNNING).wait(897).press("period-end").wait(1).theirs("hockey.goal", { by: "A", kind: "fg", at: at("Q1", 898) }).wait(4);
    expect(phone.says).toEqual(["1st quarter · 14:58", "0–1", "0:02 left to play"]);
    expect(phone.pick("End Q1").entry).toEqual({ to: "Q2", at: at("Q1", 898) });
  });

  it("the match ends: no key asks anything any more", () => {
    const phone = new Phone([START, ["hockey.goal", { by: "H", kind: "fg" }], ...["Q2", "Q3", "Q4"].map((to): Entry => ["hockey.period.advance", { to }])]).press("goal-away");
    expect(phone.sheet).toBeDefined();
    phone.theirs("hockey.period.advance", { to: "FT" });
    expect(phone.sheet).toBeUndefined();
    expect(phone.board.sheets!(undefined)).toEqual({});
  });

  // With another device's entry in the match a hold ends at once, so the question can be about an entry that was sent already. The answer then goes
  // out as a correction: the entry is taken back and recorded again, after theirs.
  const ASKED: readonly { name: string; made: (phone: Phone) => Phone; answer: (phone: Phone) => Phone; gives: Payload }[] = [
    { name: "a scorer's name", made: (phone) => phone.press("goal-home").pick("Field goal"), answer: (phone) => phone.answer("Silva"), gives: { by: "H", kind: "fg", at: AT_5, person: id("Silva") } },
    { name: "an empty net", made: (phone) => phone.press("goal-home").pick("Field goal"), answer: (phone) => phone.toggle("Empty net"), gives: { by: "H", kind: "fg", at: AT_5, emptyNet: true } },
    { name: "who put it in", made: (phone) => phone.press("goal-home").pick("Own goal, by Eastfield"), answer: (phone) => phone.answer("Costa"), gives: { by: "A", kind: "og", at: AT_5, person: id("Costa") } },
    { name: "a card's reason", made: (phone) => phone.press("card-away").pick("Green card · 2 min", "Reid"), answer: (phone) => phone.answer("Hooking"), gives: { by: "A", class: "green", person: id("Reid"), at: AT_5, reason: "hooking" } },
    { name: "a card's minutes", made: (phone) => phone.press("card-away").pick("Yellow card · 5 min", "Reid"), answer: (phone) => phone.minutes(-1), gives: { by: "A", class: "yellow", person: id("Reid"), at: AT_5, minutes: 4 } },
  ];
  it.each(ASKED)("$name is the same answer on hold and after the entry went out", ({ made, answer, gives }) => {
    const held = answer(made(fiveMinutesIn())).done();
    const sent = made(fiveMinutesIn()).theirs("hockey.set_piece", { by: "A", kind: "pc", at: AT_5 });
    expect(answer(sent).done({ corrects: true }).entry).toEqual(gives);
    expect(held.entry).toEqual(gives);
    expect([sent.score, sent.ends]).toEqual([held.score, held.ends]);
  });
});

// ---------------------------------------------------------------------------
// The end of a period
// ---------------------------------------------------------------------------

describe("the question before a period ends", () => {
  it("has the period with the time, the score, and what is left to play", () => {
    const says = (seconds: number) => new Phone(RUNNING).wait(seconds).press("period-end").says;
    expect(says(650)).toEqual(["1st quarter · 10:50", "0–0", "4:10 left to play"]);
    expect(says(899)).toEqual(["1st quarter · 14:59", "0–0", "0:01 left to play"]);
    expect(says(900), "nothing is left").toEqual(["1st quarter · 15:00", "0–0"]);
    expect(says(930)).toEqual(["1st quarter · 15:30", "0–0"]);
  });

  it("has no time where nobody reads a clock: all of it left would be wrong", () => {
    expect(new Phone([START, ["hockey.goal", { by: "H", kind: "fg" }]]).press("period-end").says).toEqual(["1st quarter", "1–0"]);
  });

  it("asks about the period it ends", () => {
    const asks = (cfg: unknown, whistles: readonly string[]) => new Phone([START, ["hockey.set_piece", { by: "H", kind: "pc" }], ...whistles.map((to): Entry => ["hockey.period.advance", { to }])], { cfg }).press("period-end");
    const words = (phone: Phone) => [phone.title, ...phone.offers];
    expect(words(asks(OUTDOOR, []))).toEqual(["End the quarter?", "End Q1"]);
    expect(words(asks(OUTDOOR, ["Q2"]))).toEqual(["End the quarter?", "End Q2"]);
    expect(words(asks(OUTDOOR, ["Q2", "Q3"]))).toEqual(["End the quarter?", "End Q3"]);
    expect(words(asks(OUTDOOR, ["Q2", "Q3", "Q4"]))).toEqual(["End the match?", "Full time"]);
    expect(words(asks(HALVES, []))).toEqual(["End the 1st half?", "End H1"]);
    expect(words(asks(HALVES, ["H2"]))).toEqual(["End the match?", "Full time"]);
  });

  it("the last one says how the match ends, and the engine ends it like that", () => {
    const OVERTIME = periodCfg(FIELD.module, { overtime: { kind: "sudden_death", minutes: 5, skaters: 7 }, shootout: { attempts: 5 } });
    const formats = [...shippedVariantCfgs(FIELD.module), { variant: "halves", cfg: HALVES }, { variant: "overtime", cfg: OVERTIME }];
    const met = { won: 0, level: 0, shootout: 0, overtime: 0, on: 0 };
    for (const { variant, cfg } of formats) {
      for (const goals of [["H"], ["A"], [], ["H", "A"], ["A", "H", "A"]]) {
        const phone = new Phone([START, ...goals.map((by): Entry => ["hockey.goal", { by, kind: "fg" }]), ["hockey.set_piece", { by: "H", kind: "pc" }]], { cfg });
        for (let whistles = 0; whistles < 8 && phone.key("period-end") !== null; whistles++) {
          phone.press("period-end");
          const { title } = phone;
          const [, score, ...follows] = phone.says;
          expect(score).toBe(`${goals.filter((by) => by === "H").length}–${goals.filter((by) => by === "A").length}`);
          const before = phone.view.state as { phase: string };
          phone.pick(phone.offers[0]!);
          const { phase, outcome } = phone.view.state as { phase: string; outcome?: { kind: string; winner?: string } | null };
          const where = `${variant} ${goals.join("")} ${before.phase}`;
          if (outcome?.kind === "win") {
            expect([title, follows], where).toEqual(["End the match?", [`${outcome.winner === "H" ? "Westbrook" : "Eastfield"} wins.`]]);
            met.won++;
          } else if (outcome?.kind === "draw") {
            expect([title, follows], where).toEqual(["End the match?", ["The match ends level."]]);
            met.level++;
          } else if (phase === "SHOOTOUT") {
            expect([title, follows], where).toEqual(["End the match?", ["The score is level, so the shoot-out comes next."]]);
            met.shootout++;
            break; // its board comes with Task 12
          } else if (phase === "OT") {
            expect(title, where).not.toBe("End the match?");
            expect(follows, where).toEqual(["Next: OT"]);
            met.overtime++;
          } else {
            expect(title, where).not.toBe("End the match?");
            expect(follows, where).toEqual([]);
            met.on++;
          }
        }
      }
    }
    console.info(`whistles asked about and blown: ${JSON.stringify(met)}`);
    expect(Object.entries(met).filter(([, count]) => count < 2)).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// Another sport
// ---------------------------------------------------------------------------

describe("a sport that saves the penalty first and asks after it", () => {
  // Ice hockey's way of asking (design section 6), with stand-in facts: its real ones, its own words, and what follows a Don't know come with the
  // ice pad.
  const ICE: Sport = {
    module: icehockey as AnySportModule,
    spec: icehockeySpec,
    facts: {
      ...hockeyPhoneFacts,
      module: icehockey as AnySportModule,
      direction: "down",
      small: ["card"],
      goal: { kindFirst: false, switches: [] },
      cardSavedAt: "class",
      sendsOff: ["match"],
      minutesChange: "all",
      servedByOf: ["bench_minor"],
    },
  };
  const P1_5 = at("P1", 300);
  const start: readonly Entry[] = [START, ["icehockey.clock", { running: true, at: at("P1", 0) }]];
  const ice = (match: Match = {}) => new Phone(start, { sport: ICE, ...match }).wait(300);
  const iceId = (name: string) => {
    const lineups = teams(ICE, periodCfg(ICE.module));
    return lineups.away.slots.find(({ squadNumber }) => called("away", squadNumber!) === name)!.personId;
  };

  it("one step on the sheet; then who, then what for, with the minutes of every class that has any", () => {
    const phone = ice().press("card-away");
    expect(phone.title).toBe("Which penalty?");
    phone.pick("Minor · 2 min");
    expect(phone.entry, "saved at the penalty").toEqual({ by: "A", class: "minor", at: P1_5 });
    expect(phone.question).toMatchObject({ title: "Who was penalised?", skip: "Don't know" });
    phone.wait(20).answer("Reid");
    expect(phone.question).toMatchObject({ title: "What for?", stepper: { value: 2, max: icehockeyPadRules.suspensionMinutes(periodCfg(ICE.module)).max } });
    phone.minutes(1).answer("Tripping");
    expect(phone.done().entry).toEqual({ by: "A", class: "minor", at: P1_5, person: iceId("Reid"), minutes: 3, reason: "tripping" });
    expect(phone.question).toBeNull();
  });

  it("a penalty of the whole team asks who serves it, in place of who it was", () => {
    const phone = ice().press("card-away").pick("Bench minor · 2 min");
    expect(phone.question?.title).toBe("Served by");
    phone.answer("Reid");
    expect(phone.entry).toEqual({ by: "A", class: "bench_minor", at: P1_5, servedBy: iceId("Reid") });
    expect(phone.question?.title).toBe("What for?");
    phone.done();
  });

  it("without a line-up, or below level 2, nobody is asked for", () => {
    expect(ice({ lineups: { ...teams(ICE, periodCfg(ICE.module)), away: { ...TEAMS.away, slots: [] } } }).press("card-away").pick("Minor · 2 min").question?.title).toBe("What for?");
    expect(ice({ band: 1 }).press("card-away").pick("Minor · 2 min").question).toMatchObject({ title: "Minutes", groups: [] });
  });

  it("a goal sent at its tap opens the question about it, and has no sheet", () => {
    const phone = ice().press("goal-away");
    expect(phone.entry).toEqual({ by: "A", at: P1_5 });
    expect(phone.question).toMatchObject({ title: "Who scored?", switches: [] });
    expect(Object.keys(phone.board.sheets!(P1_5)).filter((key) => key.startsWith("goal"))).toEqual([]);
  });
});

it("an entry of a kind that has no question, or of neither team, asks nothing", () => {
  const { followUp } = makePeriodPhone(hockeySpec, hockeyPhoneFacts);
  const { view } = fiveMinutesIn();
  const entries: readonly Entry[] = [
    ["core.start", {}],
    ["hockey.clock", { running: false }],
    ["hockey.period.advance", { to: "Q2" }],
    ["hockey.goal", { kind: "fg" }],
    ["hockey.goal", { by: "somebody else", kind: "fg" }],
    ["hockey.suspension.start", { by: "A" }],
    ["core.lineup.substitution", { side: "H" }],
  ];
  for (const [type, payload = {}] of entries) expect(followUp(type, view, payload, t), type).toBeNull();
  expect(followUp("hockey.goal", view, { by: "H", kind: "fg" }, t)).not.toBeNull();
  // An old goal without its kind, and a named one, opened again from the activity: the pad's own panel takes them.
  expect(followUp("hockey.goal", view, { by: "H" }, t)).toBeNull();
  expect(followUp("hockey.goal", view, { by: "H", kind: "fg", person: id("Silva") }, t)).toBeNull();
});

it("the shoot-out has no board of this kind, so none of these sheets", () => {
  const phone = new Phone([START, ...["Q2", "Q3", "Q4", "FT"].map((to): Entry => ["hockey.period.advance", { to }])], { cfg: SHOOTOUT });
  expect(makePeriodPhone(hockeySpec, hockeyPhoneFacts).board(phone.view, t)).toBeNull();
});
