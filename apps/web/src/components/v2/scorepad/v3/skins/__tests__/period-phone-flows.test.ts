// What field hockey's keys ask on the phone pad, and the entry that comes out: a goal, a card, a corner, the end of a quarter, and what is in More.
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
import { coveredBy, placeKeys } from "../../phone/place-keys";
import { answerStep, backStep, currentStep, initialSheetState, resolveInitial, stepTitle, type GuidedSheetState } from "../../guided-sheet";
import { claimPadClockDedicated, dedicatedEventTypes, isPartialDockAnswer, moreActions } from "../../pad-host";
import { withSideWords } from "../../side-words";
import type { GuidedSheetSpec, GuidedSheetStep, PadHostView } from "../../types";
import { hockey, icehockey, lineupsFor, periodCfg, shippedVariantCfgs, shootoutCfgOf, summaryOf, type PeriodStateLike } from "../../__tests__/_period-fold";
import { hockeySpec } from "../hockey";
import { hockeyPhoneFacts } from "../hockey-phone";
import { icehockeySpec } from "../icehockey";
import type { PhoneAsks, PhoneFollowUp } from "../../phone/types";
import { makePeriodPhone, type PeriodBoardSpec, type PeriodPhoneFacts } from "../period-phone";
import { buildClock, buildSwap, makePeriodSkin, type PeriodSkinSpec, type Side, type TFn } from "../period-shared";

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
  /** The last match folded and its board, kept until an entry, a second or the clock changes: one tap reads both many times. */
  private seen: { readonly events: readonly EventEnvelope[]; readonly seconds: number; readonly clock: PadClock | null; readonly view: PadHostView; board?: PeriodBoardSpec } | null = null;
  private get now() {
    const { seen, ledger, seconds, clock } = this;
    if (seen !== null && seen.seconds === seconds && seen.clock === clock && seen.events.length === ledger.length && seen.events.every((event, i) => event === ledger[i])) return seen;
    const events = [...ledger];
    return (this.seen = { events, seconds, clock, view: this.look(events) });
  }
  /** What the pad has folded, without the answers of an open question, and the time on its clock. */
  get view(): PadHostView {
    return this.now.view;
  }
  private look(events: readonly EventEnvelope[]): PadHostView {
    const state = this.fold(events);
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
      events,
      foldedEvents: events,
      contextOverrides: {},
      stageKind: null,
      canOrganise: true,
      entrantNames: { home: "Westbrook", away: "Eastfield" },
      ...(reading === undefined ? {} : { clockAt: reading }),
    };
  }
  get board(): PeriodBoardSpec {
    const { now } = this;
    if (now.board === undefined) {
      const spec = this.made.board(now.view, t);
      expect(spec?.board.kind, "a board to draw").toBe("clock");
      now.board = spec as PeriodBoardSpec;
    }
    return now.board;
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

  /** Another phone at the same match, where it is now. */
  copy(): Phone {
    return Object.assign(Object.create(Phone.prototype) as Phone, this, { ledger: [...this.ledger], own: new Set(this.own) });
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
    const { board, rows, more = [] } = this.board;
    const keys = [...board.columns.flatMap(({ main, small }) => [main, ...small]), ...rows.flatMap(({ keys }) => keys.flatMap((key) => ("board" in key ? [key.board] : []))), ...more];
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
    return [...people, ...(step.optional === true && step.noneLabel !== undefined ? [{ text: t(step.noneLabel), value: "" }] : [])];
  }
  get offers(): readonly string[] {
    return this.options.map(({ text }) => text);
  }
  /** A tap on what the sheet offers. A player by his name alone. */
  pick(...words: readonly string[]): this {
    for (const word of words) {
      const chosen = this.options.filter(({ text, value }) => value !== null && (text === word || text.replace(/^\d+ /, "") === word));
      expect(chosen, `"${word}" in ${JSON.stringify(this.offers)}`).toHaveLength(1);
      this.say(chosen[0]!.value!);
    }
    return this;
  }
  private say(value: string): void {
    const next = answerStep(this.sheet!, this.open!.state, value);
    if (next.done) {
      this.open = null;
      this.send(next.event.type, next.event.payload as Payload);
    } else this.open = { ...this.open!, state: next.state };
  }
  /** A step that asks for a number: the one it opens at, and how far it goes. */
  get number(): readonly [opensAt: number, min: number | undefined, max: number | undefined] {
    const { step } = this;
    if (step.kind !== "number") throw new Error(`a ${step.kind} step`);
    return [resolveInitial(step, this.open!.state.answers), step.min, step.max];
  }
  /** The number it opens at, changed by this much, is the answer. */
  count(by: number): this {
    this.say(String(this.number[0] + by));
    return this;
  }
  back(): this {
    this.open = { ...this.open!, state: backStep(this.sheet!, this.open!.state) };
    return this;
  }

  // ---- More

  /** Its rows as the pad draws them: the board's own, *Correct the clock*, and what no key stands for, tiles and entries of the engine's. */
  get more(): readonly string[] {
    const { board, view } = this;
    const { started, button } = board.board.clock;
    const covered = coveredBy(board);
    const skin = makePeriodSkin(this.sport.spec)(t);
    const tiles = skin.tiles(view);
    const pad = this.sport.module.padSpec!(this.cfg);
    const reached = claimPadClockDedicated(dedicatedEventTypes(tiles, skin.sheets!(view), skin.swap!(view), skin.scorebug(view)), skin, pad.fidelity);
    const actions = moreActions(pad, { state: view.state, summary: view.summary, phase: view.phase, band: this.band }, reached, new Set(skin.refusedEventTypes!(view)));
    return [
      ...(board.more ?? []).map(({ label, note }) => `${label} | ${note}`),
      ...(started && button !== null ? ["Correct the clock"] : []),
      ...placeKeys(board.rows, tiles, covered).more.map((tile) => `(${tile.id})`),
      ...actions.filter(({ type }) => !covered.has(type)).map(({ type }) => `(${type})`),
    ];
  }
  /** The rows that end a card, by what stands beside them. */
  get endings(): readonly string[] {
    return (this.board.more ?? []).flatMap(({ label, note = "" }) => (label === "End a card early" ? [note] : []));
  }
  /** A tap on one of them. */
  end(note: string): this {
    const rows = (this.board.more ?? []).filter((row) => row.note === note);
    expect(rows, `"${note}" in ${JSON.stringify(this.endings)}`).toHaveLength(1);
    return this.press(rows[0]!.id);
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
  private get asks(): PhoneAsks {
    return this.made.followUp(this.about!.type, this.view, this.about!.payload, t);
  }
  /** Null: nothing (more) to ask. */
  get question(): PhoneFollowUp | null {
    return this.asks === "nothing" ? null : this.asks;
  }
  /** There is no question, and the pad's own panel does not take its place: the entry goes at once. */
  get silent(): boolean {
    return this.asks === "nothing";
  }
  private get asked(): PhoneFollowUp {
    const { question } = this;
    expect(question, "a question to answer").not.toBeNull();
    return question!;
  }
  get skin() {
    return makePeriodSkin(this.sport.spec)(t);
  }
  /** The names in the pad's own panel about the entry, without the word that says who sits on the bench. It opens where there is no question. */
  get panel(): readonly string[] {
    const { chips = [] } = this.skin.dock(this.about!.type, this.view, this.entry) ?? {};
    return chips.flatMap(({ kind, labelText }) => (kind === "flag" || labelText === undefined ? [] : [labelText.replace(/ · Bench$/, "")]));
  }
  /** What the list of entries says of it. */
  get partial(): boolean {
    return isPartialDockAnswer(this.skin, this.about!.type, this.entry, this.view);
  }
  /** A tap on a name in that panel. */
  name(word: string): this {
    const { chips = [] } = this.skin.dock(this.about!.type, this.view, this.entry) ?? {};
    const chosen = chips.filter(({ labelText }) => labelText?.replace(/ · Bench$/, "") === word);
    expect(chosen, `"${word}" in ${JSON.stringify(this.panel)}`).toHaveLength(1);
    return this.put(chosen[0]!.mutate(this.entry) as Payload);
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
  /** The marks in a team's column. */
  marks(side: Side): readonly string[] {
    const { lines, rest } = this.board.board.columns[side === "home" ? 0 : 1].running!;
    return [...lines.flatMap((mark) => (mark === null ? [] : [[mark.text, mark.time].filter(Boolean).join(" ")])), ...(rest === null ? [] : [rest])];
  }
  /** The cards the engine still holds, those too whose time is up: class, player and team. */
  get held(): readonly string[] {
    const { suspensions = [] } = this.view.state as { suspensions?: { side: Side; classKey: string; person?: string }[] };
    return suspensions.map(({ side, classKey, person }) => `${side} ${classKey} ${person === undefined ? "nobody" : this.view.personNames[person]}`);
  }
  /** When each card ends, as the engine has it. */
  get ends(): readonly (GameTimeShape | undefined)[] {
    return ((this.view.state as { suspensions?: { expiresAt?: GameTimeShape }[] }).suspensions ?? []).map(({ expiresAt }) => expiresAt);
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

  // Football's little cards and ice hockey's words are what their officials show. From 768 up the three cards are as they were.
  it("only field hockey's phone sheet has the official's shapes", () => {
    const shapesOf = (sheets: Readonly<Record<string, GuidedSheetSpec>>) =>
      Object.values(sheets).flatMap(({ steps }) => steps.flatMap((step) => (step.kind === "choice" ? step.options.filter(({ tone }) => tone !== undefined).map(({ id: option, shape }) => [option, shape]) : [])));
    const shapes = [["green", "triangle"], ["yellow", "square"], ["red", "circle"]];
    const pad = fiveMinutesIn();
    expect(shapesOf(pad.board.sheets!(AT_5)), "both teams").toEqual([...shapes, ...shapes]);
    const wide = shapesOf(pad.skin.sheets!(pad.view));
    expect([wide.length, wide.filter(([, shape]) => shape !== undefined)], "the same cards on a wide pad").toEqual([6, []]);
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

  it("Card, Yellow, Don't know: the rest is asked before it is recorded, and what is left is the name", () => {
    const phone = fiveMinutesIn().press("card-away").pick("Yellow card · 5 min");
    expect(phone.offers.at(-1)).toBe("Don't know");
    phone.pick("Don't know");
    expect([phone.title, phone.offers]).toEqual(["What for?", ["No reason", "Tripping", "Hooking", "Obstruction", "Dangerous play", "Dissent", "Time-wasting", "Other"]]);
    phone.pick("Tripping");
    expect([phone.title, phone.number]).toEqual(["Minutes", [5, 1, 10]]);
    phone.count(1);
    expect(phone.entry).toEqual({ by: "A", class: "yellow", at: AT_5, reason: "tripping", minutes: 6 });
    expect([phone.strength, phone.question, phone.partial]).toEqual(["11 v 10", null, true]);
    phone.name("Reid");
    expect(phone.partial).toBe(false);
    expect(phone.done().entry).toEqual({ by: "A", class: "yellow", at: AT_5, reason: "tripping", minutes: 6, person: id("Reid") });
    expect(phone.ends).toEqual([at("Q1", 660)]);
  });

  it("Yellow, Don't know, No reason, the usual minutes: nothing of either in the entry, no question, and names in what opens", () => {
    const phone = fiveMinutesIn().press("card-away").pick("Yellow card · 5 min", "Don't know", "No reason").count(0);
    expect(phone.entry).toEqual({ by: "A", class: "yellow", at: AT_5 });
    expect(phone.question).toBeNull();
    expect(phone.partial).toBe(true);
    expect(phone.panel).toContain("Reid");
    expect(phone.panel, "a player on the bench too").toContain("Novak");
    expect(phone.name("Novak").partial).toBe(false);
    phone.done();
  });

  it("Green or Red, Don't know: what for, and no minutes", () => {
    for (const [card, key] of [["Green card · 2 min", "green"], ["Red card · Rest of match", "red"]] as const) {
      const phone = fiveMinutesIn().press("card-away").pick(card, "Don't know", "Dissent");
      expect(phone.entry, card).toEqual({ by: "A", class: key, at: AT_5, reason: "dissent" });
      expect([phone.question, phone.partial]).toEqual([null, true]);
      phone.done();
    }
  });

  it("Don't know, a reason, and back to a name: the sheet ends at him, and the question after it asks what for", () => {
    const phone = fiveMinutesIn().press("card-away").pick("Yellow card · 5 min", "Don't know", "Tripping").back().back();
    expect(phone.title).toBe("Who was carded?");
    phone.pick("Reid");
    expect(phone.entry).toEqual({ by: "A", class: "yellow", person: id("Reid"), at: AT_5 });
    expect(phone.question).toMatchObject({ title: "What for?", stepper: { value: 5 } });
  });

  it("Corner: one tap, the pad's own time, and no question", () => {
    const phone = fiveMinutesIn().press("corner-home");
    expect(phone.entry).toEqual({ by: "H", kind: "pc", at: AT_5 });
    expect(phone.question).toBeNull();
  });

  it("at level 2, the first with names, the same is asked", () => {
    const level2 = () => fiveMinutesIn({ band: 2 });
    const goal = level2().press("goal-home").pick("Penalty corner");
    expect([goal.question?.title, goal.answers.includes("9 Silva"), goal.answers.includes("12 Kaya")]).toEqual(["Who scored?", true, true]);
    expect(goal.answer("Silva").done().entry).toEqual({ by: "H", kind: "pc", at: AT_5, person: id("Silva") });
    expect(level2().press("goal-home").pick("Own goal, by Eastfield").answer("Costa").entry).toMatchObject({ by: "A", kind: "og", person: id("Costa") });
    const card = level2().press("card-away").pick("Yellow card · 5 min", "Reid");
    expect(card.question).toMatchObject({ title: "What for?", stepper: { value: 5 } });
    expect(card.minutes(1).answer("Tripping").done().entry).toEqual({ by: "A", class: "yellow", person: id("Reid"), at: AT_5, minutes: 6, reason: "tripping" });
    expect(level2().press("card-away").pick("Red card · Rest of match", "Reid").question).toMatchObject({ title: "What for?" });
    expect(level2().press("card-away").pick("Green card · 2 min", "Don't know", "Hooking").entry).toEqual({ by: "A", class: "green", at: AT_5, reason: "hooking" });
    expect(level2().press("stroke-home").pick("Saved").question?.title).toBe("Who took it?");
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

  it("a player on the bench with a red card is in none of them either, and the other bench players are", () => {
    const phone = fiveMinutesIn();
    const lists = () => [phone.press("card-away").pick("Green card · 2 min").offers, phone.press("goal-away").pick("Field goal").answers, phone.press("goal-home").pick("Own goal, by Eastfield").answers];
    const listed = (word: string) => lists().map((names) => names.includes(word));
    expect([listed("12 Novak"), listed("13 Eastfield 13")]).toEqual([[true, true, true], [true, true, true]]);
    phone.press("card-away").pick("Red card · Rest of match", "Novak").done();
    expect([listed("12 Novak"), listed("13 Eastfield 13")]).toEqual([[false, false, false], [true, true, true]]);
  });

  it("with a card, whoever the sheet offers, and with a stroke, whoever the question offers: nothing is missing once he is named", () => {
    let checked = 0;
    const bare = (names: readonly string[]) => names.filter((name) => !name.startsWith("[") && name !== "Don't know").map((name) => name.replace(/^\d+ /, ""));
    for (const side of ["home", "away"] as const) {
      for (const card of ["Green card · 2 min", "Yellow card · 5 min", "Red card · Rest of match"]) {
        for (const name of bare(fiveMinutesIn().press(`card-${side}`).pick(card).offers)) {
          const phone = fiveMinutesIn().press(`card-${side}`).pick(card, name);
          expect([phone.partial, phone.panel.includes(name)], `${card}, ${name}`).toEqual([false, true]);
          checked++;
        }
      }
      for (const name of bare(fiveMinutesIn().press(`stroke-${side}`).pick("Saved").answers)) {
        const phone = fiveMinutesIn().press(`stroke-${side}`).pick("Saved");
        expect(phone.partial, "nobody named yet").toBe(true);
        expect(phone.answer(name).partial, `stroke, ${name}`).toBe(false);
        checked++;
      }
    }
    console.info(`named and complete: ${checked}`);
    expect(checked).toBe(2 * 4 * 13);
  });

  it("the names offered are the team's own players, all of them, less those with a red card", () => {
    let tried = 0;
    const bare = (names: readonly string[]) => names.filter((name) => !name.startsWith("[") && name !== "Don't know");
    const inShirtOrder = (names: readonly string[]) => names.toSorted((a, b) => parseInt(a, 10) - parseInt(b, 10));
    for (const side of ["home", "away"] as const) {
      const other: Side = side === "home" ? "away" : "home";
      const NAME = { home: "Westbrook", away: "Eastfield" };
      // One who plays and one on the bench.
      for (const gone of [[], [5], [13], [5, 13]]) {
        const phone = fiveMinutesIn();
        for (const shirt of gone) phone.press(`card-${side}`).pick("Red card · Rest of match", called(side, shirt)).done();
        const squad = names(side, range(1, 13).filter((shirt) => !gone.includes(shirt)));
        const lists: Record<string, readonly string[]> = {
          goal: phone.press(`goal-${side}`).pick("Field goal").answers,
          "own goal": phone.press(`goal-${other}`).pick(`Own goal, by ${NAME[side]}`).answers,
          card: phone.press(`card-${side}`).pick("Green card · 2 min").offers,
          stroke: phone.press(`stroke-${side}`).pick("Saved").answers,
          shot: phone.press(`shot-${side}`).pick("Blocked").answers,
        };
        for (const [list, offered] of Object.entries(lists)) {
          expect(inShirtOrder(bare(offered)), `${side}, ${list}, without ${gone.join(" and ") || "nobody"}`).toEqual(squad);
          tried += squad.length;
        }
      }
    }
    console.info(`names offered and compared: ${tried}`);
    expect(tried).toBe(2 * 5 * (13 + 12 + 12 + 11));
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
// More
// ---------------------------------------------------------------------------

describe("More", () => {
  const green = (side: Side, shirt: number | null, time?: GameTimeShape) => cardOf("green", side, shirt, time);
  const yellow = (side: Side, shirt: number | null, time?: GameTimeShape) => cardOf("yellow", side, shirt, time);
  function cardOf(classKey: string, side: Side, shirt: number | null, time?: GameTimeShape): Entry {
    const person = shirt === null ? {} : { person: TEAMS[side].slots[shirt - 1]!.personId };
    return ["hockey.suspension.start", { by: side === "home" ? "H" : "A", class: classKey, ...person, ...(time === undefined ? {} : { at: time }) }];
  }
  const ASKING = ["Penalty stroke", "Shot", "Substitution"].flatMap((what) => ["Westbrook", "Eastfield"].map((team) => `${what} | ${team}`));

  describe("its rows", () => {
    it("in the design's order, each with its team, and nothing of the pad's own left over", () => {
      const phone = fiveMinutesIn().press("card-away").pick("Yellow card · 5 min", "Reid").done().press("card-home").pick("Green card · 2 min", "Don't know", "No reason").done();
      expect(phone.more).toEqual([...ASKING, "End a card early | Green card, Westbrook", "End a card early | Yellow card, #7 Reid, Eastfield", "Correct the clock"]);
      const said = phone.board.more!.map(({ says }) => says);
      expect(said).toEqual([
        ...["Penalty stroke", "Shot", "Substitution"].flatMap((what) => [`${what}, Westbrook`, `${what}, Eastfield`]),
        "End a card early, Green card, Westbrook",
        "End a card early, Yellow card, #7 Reid, Eastfield",
      ]);
    });

    it("Correct the clock comes with the first Start of each period", () => {
      const phone = new Phone([START]);
      expect(phone.more).toEqual(ASKING);
      phone.theirs(...clock(true, at("Q1", 0)));
      expect(phone.more).toEqual([...ASKING, "Correct the clock"]);
      phone.theirs("hockey.period.advance", { to: "Q2", at: at("Q1", 0) });
      expect(phone.more, "a break").toEqual(ASKING);
      phone.theirs(...clock(true, at("Q2", 0)));
      expect(phone.more).toEqual([...ASKING, "Correct the clock"]);
    });

    it("by the recording level: a card from 1, the stroke and the substitution from 2, the shot from 3", () => {
      const rows = ([0, 1, 2, 3] as const).map((band) => new Phone([...RUNNING, green("away", 7, at("Q1", 0))], { band }).more);
      const [stroke, shot, swap] = [ASKING.slice(0, 2), ASKING.slice(2, 4), ASKING.slice(4)];
      const card = "End a card early | Green card, #7 Reid, Eastfield";
      expect(rows).toEqual([["Correct the clock"], [card, "Correct the clock"], [...stroke, ...swap, card, "Correct the clock"], [...stroke, ...shot, ...swap, card, "Correct the clock"]]);
    });

    it("no Substitution where nobody can go off or nobody can go on, and no grey row in its place", () => {
      const noBench: LineupPair = { ...TEAMS, away: { ...TEAMS.away, slots: TEAMS.away.slots.filter(({ slot }) => slot !== "bench") } };
      const without2 = ASKING.filter((row) => row !== "Substitution | Eastfield");
      for (const lineups of [without("away"), noBench]) expect(new Phone([START], { lineups }).more).toEqual(without2);
      // Both on the bench get a red card.
      const reds = [12, 13].map((shirt) => cardOf("red", "away", shirt));
      expect(new Phone([START, ...reds]).more).toEqual(without2);
      // The one who played has a red card, and there is somebody on the bench.
      const two: LineupPair = { ...TEAMS, away: { ...TEAMS.away, slots: TEAMS.away.slots.filter(({ squadNumber }) => squadNumber === 7 || squadNumber === 12) } };
      expect(new Phone([START], { lineups: two }).more).toEqual(ASKING);
      expect(new Phone([START, cardOf("red", "away", 7)], { lineups: two }).more).toEqual(without2);
      const nobody: LineupPair = { home: without("home").home, away: without("away").away };
      expect(new Phone([START], { lineups: nobody }).more).toEqual(ASKING.slice(0, 4));
    });

    it("without set pieces, with one kind alone, and with one this pad does not know", () => {
      const rows = (setPieceKinds: readonly string[]) => new Phone([START], { cfg: periodCfg(FIELD.module, { setPieceKinds }) }).more;
      const others = ASKING.slice(2);
      expect(rows([])).toEqual(others);
      expect(rows(["pc"]), "Corner records it").toEqual(others);
      expect(rows(["stroke"])).toEqual(ASKING);
      expect(rows(["pc", "stroke", "long corner"]), "the pad's own panel has all three").toEqual([...ASKING, "(set-piece)"]);
    });

    it("over: none, and no sheet", () => {
      const phone = new Phone([START, green("home", 9), ["hockey.goal", { by: "H", kind: "fg" }], ...["Q2", "Q3", "Q4", "FT"].map((to): Entry => ["hockey.period.advance", { to }])]);
      expect([phone.more, phone.board.sheets!(undefined)]).toEqual([[], {}]);
    });

    it("no two have one name, none has the pad's own or a player's id, and every one can be tapped", () => {
      const phone = new Phone([...RUNNING, ...[7, 9, null].flatMap((shirt) => (["home", "away"] as const).flatMap((side) => [green(side, shirt, at("Q1", 0)), yellow(side, shirt, at("Q1", 0))]))]);
      const rows = phone.board.more!;
      const ids = rows.map(({ id: name }) => name);
      // Six that ask, and four of each team that end a card: a card without a player waits for #7's.
      expect([rows.length, new Set(ids).size]).toEqual([14, 14]);
      expect(ids.filter((name) => ["clock", "undo", "more"].includes(name))).toEqual([]);
      expect(rows.filter(({ press }) => press === null)).toEqual([]);
      // What a tap sends has to name the player. What is drawn does not.
      expect(JSON.stringify(rows.map((row) => ({ ...row, press: undefined })))).not.toContain("~");
    });
  });

  describe("a stroke and a shot", () => {
    it("Penalty stroke, Saved, Park: recorded at the outcome, and then who took it", () => {
      const phone = fiveMinutesIn().press("stroke-home");
      expect([phone.title, phone.says, phone.offers]).toEqual(["How did the stroke end?", ["This adds no goal. If it went in, tap Goal too."], ["Scored", "Saved", "Missed", "Hit the post"]]);
      phone.pick("Saved");
      expect(phone.entry).toEqual({ by: "H", kind: "stroke", outcome: "saved", at: AT_5 });
      expect(phone.question).toMatchObject({ title: "Who took it?", note: "Penalty stroke, saved. It is recorded.", switches: [], skip: "Don't know" });
      expect(phone.answers).toEqual(expect.arrayContaining(["10 Park", "[Bench]", "12 Kaya"]));
      phone.answer("Park");
      expect(phone.question).toBeNull();
      expect(phone.done().entry).toEqual({ by: "H", kind: "stroke", outcome: "saved", at: AT_5, person: id("Park") });
    });

    it("Shot, Blocked, Don't know: as it was made", () => {
      const phone = fiveMinutesIn().press("shot-home");
      expect([phone.title, phone.says, phone.offers]).toEqual(["How did it end?", ["This adds no goal. If it went in, tap Goal too."], ["Scored", "Saved", "Missed", "Blocked"]]);
      phone.pick("Blocked");
      expect(phone.question).toMatchObject({ title: "Who took it?", note: "Shot, blocked. It is recorded." });
      expect(phone.done().entry).toEqual({ by: "H", outcome: "blocked", at: AT_5 });
    });

    it("every outcome of both is one the engine takes, and a scored one adds no goal", () => {
      const tally = { stroke: 0, shot: 0 };
      for (const row of ["stroke", "shot"] as const) {
        for (const side of ["home", "away"] as const) {
          for (const outcome of fiveMinutesIn().press(`${row}-${side}`).offers) {
            const phone = fiveMinutesIn().press(`${row}-${side}`).pick(outcome).done();
            expect(phone.score, `${row}, ${outcome}`).toBe("0–0");
            const { setPieces, shots = [] } = phone.view.state as { setPieces?: Record<Side, { stroke?: { awarded: number; resolved: number } }>; shots?: { side: Side }[] };
            if (row === "stroke") expect(setPieces?.[side].stroke).toMatchObject({ awarded: 1, resolved: 1 });
            else expect(shots.map((shot) => shot.side)).toEqual([side]);
            tally[row]++;
          }
        }
      }
      expect(tally).toEqual({ stroke: 8, shot: 8 });
    });

    it("nobody to name, or a corner: nothing is asked after it", () => {
      expect(fiveMinutesIn({ lineups: without("home") }).press("stroke-home").pick("Missed").question).toBeNull();
      expect(fiveMinutesIn({ band: 2, lineups: without("away") }).press("stroke-home").pick("Missed").question?.title, "the other team's line-up has nothing to do with it").toBe("Who took it?");
      expect(fiveMinutesIn().press("corner-home").question).toBeNull();
    });
  });

  describe("a substitution", () => {
    it("Silva off, Kaya on: those on the field, then the bench, and today's entry with the time of the first tap", () => {
      const phone = fiveMinutesIn().press("swap-home");
      expect([phone.title, phone.offers]).toEqual(["Coming off", TEAMS.home.slots.slice(0, 11).map(({ squadNumber }) => `${squadNumber} ${called("home", squadNumber!)}`)]);
      phone.pick("Silva");
      expect([phone.title, phone.offers]).toEqual(["Going on", ["12 Kaya", "13 Westbrook 13"]]);
      phone.wait(20).pick("Kaya");
      const [silva, kaya] = [TEAMS.home.slots[8]!, TEAMS.home.slots[11]!];
      expect(phone.entry).toEqual({ side: "H", off: silva.personId, on: { personId: kaya.personId, slot: "starting", orderNo: kaya.orderNo, positionKey: silva.positionKey }, at: AT_5 });
      expect(phone.question).toBeNull();
      expect(phone.press("swap-home").offers).not.toContain("9 Silva");
      expect(phone.pick("Kaya").offers, "he can come back").toContain("9 Silva");
    });

    it("a player with a red card is in neither list", () => {
      const phone = fiveMinutesIn().theirs(...cardOf("red", "home", 9)).theirs(...cardOf("red", "home", 12)).press("swap-home");
      expect(phone.offers).not.toContain("9 Silva");
      expect(phone.pick("Park").offers).toEqual(["13 Westbrook 13"]);
    });

    it("everybody on the field for everybody on the bench: the entry the pad from 768 up sends, and one the engine takes", () => {
      let checked = 0;
      for (const side of ["home", "away"] as const) {
        const by = side === "home" ? "H" : "A";
        const [on, bench] = ["starting", "bench"].map((place) => TEAMS[side].slots.filter(({ slot }) => slot === place)) as [typeof TEAMS.home.slots, typeof TEAMS.home.slots];
        for (const off of on) {
          for (const next of bench) {
            const phone = fiveMinutesIn();
            const { payload } = buildSwap(FIELD.spec, phone.view, t).find((slot) => slot.side === side)!.buildEvent(off.personId, next.personId);
            expect(payload).toEqual({ side: by, off: off.personId, on: { personId: next.personId, slot: "starting", orderNo: next.orderNo, positionKey: off.positionKey } });
            phone.press(`swap-${side}`).pick(called(side, off.squadNumber!), called(side, next.squadNumber!));
            expect(phone.entry).toEqual({ ...(payload as Payload), at: AT_5 });
            checked++;
          }
        }
      }
      expect(checked).toBe(2 * 11 * 2);
    });

    it("in the shoot-out too, with no time, because there is no clock", () => {
      const level = ["Q2", "Q3", "Q4", "FT"].map((to): Entry => ["hockey.period.advance", { to }]);
      const phone = new Phone([...RUNNING, ...level, ["hockey.shootout.attempt", { by: "H", scored: true }]], { cfg: SHOOTOUT });
      const { more, sheets } = makePeriodPhone(FIELD.spec, FIELD.facts).board(phone.view, t)!;
      expect(more!.map(({ label, note }) => `${label} | ${note}`), "no stroke and no shot there").toEqual(["Card | Westbrook", "Card | Eastfield", "Substitution | Westbrook", "Substitution | Eastfield"]);
      const [silva, kaya] = [TEAMS.home.slots[8]!, TEAMS.home.slots[11]!];
      const payload = sheets!(phone.view.clockAt)["swap:home"]!.buildPayload({ off: silva.personId, on: kaya.personId }) as Payload;
      expect(payload).toStrictEqual({ side: "H", off: silva.personId, on: { personId: kaya.personId, slot: "starting", orderNo: kaya.orderNo, positionKey: silva.positionKey } });
      phone.theirs("core.lineup.substitution", payload);
      const { members } = phone.view.squads.home;
      expect(["Silva", "Kaya"].map((name) => members.find(({ personId }) => personId === id(name))?.onField)).toEqual([false, true]);
    });
  });

  describe("R4: ending a card early", () => {
    it("one tap: the player and the class, the pad's own time, no question, and the team is full again", () => {
      const phone = fiveMinutesIn().press("card-away").pick("Yellow card · 5 min", "Reid").done().wait(60);
      expect(phone.strength).toBe("11 v 10");
      phone.end("Yellow card, #7 Reid, Eastfield");
      expect(phone.entry).toEqual({ by: "A", person: id("Reid"), class: "yellow", at: at("Q1", 360) });
      expect([phone.question, phone.held, phone.strength, phone.endings, phone.marks("away")]).toEqual([null, [], undefined, [], []]);
    });

    it("a card without a player: the class alone", () => {
      const phone = new Phone([...RUNNING, green("home", null, at("Q1", 0))]).wait(60).end("Green card, Westbrook");
      expect(phone.entry).toEqual({ by: "H", class: "green", at: at("Q1", 60) });
      expect(phone.held).toEqual([]);
    });

    it("a red card has no row", () => {
      const phone = new Phone([...RUNNING, cardOf("red", "home", 9, at("Q1", 0)), green("home", 10, at("Q1", 0))]);
      expect(phone.endings).toEqual(["Green card, #10 Park, Westbrook"]);
      expect(phone.end("Green card, #10 Park, Westbrook").held).toEqual(["home red Silva"]);
    });

    it("one whose time is up is still held by the engine and takes the first tap: the row says so, the mark stays after one tap and goes after two", () => {
      // Two greens without a player, at 5:00 and 6:00. At 7:30 the first is over, and nothing with a time has come since.
      const phone = new Phone([...RUNNING, green("home", null, at("Q1", 300))]).wait(360).theirs(...green("home", null, at("Q1", 360))).wait(90);
      expect([phone.held.length, phone.marks("home"), phone.endings]).toEqual([2, ["0:30"], ["Green card, Westbrook. If it stays, end it again"]]);
      phone.end("Green card, Westbrook. If it stays, end it again");
      expect([phone.held.length, phone.marks("home"), phone.endings]).toEqual([1, ["0:30"], ["Green card, Westbrook"]]);
      phone.end("Green card, Westbrook");
      expect([phone.held, phone.marks("home"), phone.endings]).toEqual([[], [], []]);
    });

    it("O3: a card that has to wait has no row. The one before it names it, and after that one it has a row that ends it", () => {
      const phone = new Phone([...RUNNING, yellow("away", 7, at("Q1", 0)), yellow("away", null, at("Q1", 0))]).wait(60);
      expect(phone.endings).toEqual(["Yellow card, #7 Reid, Eastfield. Then: Yellow card"]);
      expect(phone.end("Yellow card, #7 Reid, Eastfield. Then: Yellow card").held).toEqual(["away yellow nobody"]);
      expect(phone.endings).toEqual(["Yellow card, Eastfield"]);
      expect(phone.end("Yellow card, Eastfield").held).toEqual([]);
    });

    it("two that wait and are the same are named once", () => {
      const phone = new Phone([...RUNNING, yellow("away", 7, at("Q1", 0)), yellow("away", null, at("Q1", 0)), yellow("away", null, at("Q1", 0))]);
      expect(phone.endings).toEqual(["Yellow card, #7 Reid, Eastfield. Then: Yellow card"]);
      phone.end("Yellow card, #7 Reid, Eastfield. Then: Yellow card").end("Yellow card, Eastfield");
      expect([phone.held, phone.endings]).toEqual([["away yellow nobody"], ["Yellow card, Eastfield"]]);
    });

    it("a card that is over and still held by the engine alone leaves nothing in More", () => {
      const phone = new Phone([...RUNNING, green("home", 9, at("Q1", 0))]).wait(121);
      expect([phone.held, phone.more]).toEqual([["home green Silva"], [...ASKING, "Correct the clock"]]);
    });

    it("three cards of a team in every order: each that runs is a row or named under exactly one, every row can be tapped, and a tap ends no other card", () => {
      interface Given {
        readonly classKey: "green" | "yellow" | "red";
        readonly shirt: number | null;
        readonly over: boolean;
      }
      const words = ({ classKey, shirt }: Given) => `${classKey === "green" ? "Green" : "Yellow"} card${shirt === null ? "" : `, #${shirt} ${called("away", shirt)}`}`;
      const asHeld = ({ classKey, shirt }: Given) => `away ${classKey} ${shirt === null ? "nobody" : called("away", shirt)}`;
      const kinds = (["green", "yellow", "red"] as const).flatMap((classKey) => [7, 9, null].map((shirt) => ({ classKey, shirt })));
      const seen = { matches: 0, taps: 0, waits: 0, again: 0 };
      // At 1:00, 2:00 and 2:30, seen at 3:30. The two minutes of a green of 1:00 are over by then, and the engine still holds it.
      const matches = [60, 120, 150].reduce<readonly { cards: readonly Given[]; phone: Phone }[]>(
        (soFar, elapsed) =>
          soFar.flatMap(({ cards, phone }) =>
            kinds.map((kind) => ({
              cards: [...cards, { ...kind, over: elapsed === 60 && kind.classKey === "green" }],
              phone: phone.copy().theirs(...cardOf(kind.classKey, "away", kind.shirt, at("Q1", elapsed))),
            })),
          ),
        [{ cards: [], phone: new Phone(RUNNING) }],
      );
      for (const { cards, phone } of matches) {
        phone.wait(210);
        const match = cards.map(asHeld).join(", ");
        const [still, running] = [cards.filter(({ over }) => !over), cards.filter(({ over, classKey }) => !over && classKey !== "red")];
        expect(phone.board.more!.filter(({ press }) => press === null), match).toEqual([]);
        const rows = phone.endings.map((note) => ({ note, card: running.find((one) => note.startsWith(`${words(one)}, Eastfield`))!, waits: note.split(". Then: ").slice(1) }));
        expect([...rows.map(({ card }) => words(card)), ...rows.flatMap(({ waits }) => waits)].sort(), match).toEqual([...new Set(running.map(words))].sort());
        for (const { note, card, waits } of rows) {
          // The entry has a time, so the engine lets go of what is over as well. Of the others only this card may go, or none where the row says so.
          const again = note.includes(". If it stays, end it again");
          const left = still.map(asHeld);
          if (!again) left.splice(left.indexOf(asHeld(card)), 1);
          expect(phone.copy().end(note).held, `${match}: ${note}`).toEqual(left);
          seen.taps++;
          if (again) seen.again++;
          if (waits.length > 0) seen.waits++;
        }
        seen.matches++;
      }
      console.info(`ending a card early: ${JSON.stringify(seen)}`);
      expect(seen.matches).toBe(9 ** 3);
      expect(Object.entries(seen).filter(([, count]) => count < 50)).toEqual([]);
    });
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
    { name: "a card for nobody", key: "card-home", picks: ["Green card · 2 min", "Don't know", "No reason"] },
    { name: "a card without a line-up", key: "card-away", picks: ["Yellow card · 5 min"], match: { lineups: without("away") } },
    { name: "the end of a quarter", key: "period-end", picks: ["End Q1"] },
    { name: "a penalty stroke", key: "stroke-home", picks: ["Saved"], then: (phone) => phone.answer("Park") },
    { name: "a shot", key: "shot-away", picks: ["Blocked"], then: (phone) => phone.answer("Costa") },
    { name: "a substitution", key: "swap-home", picks: ["Silva", "Kaya"] },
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
    expect(FLOWS.length).toBeGreaterThanOrEqual(11);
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

  it("says in a break that the whole period is left, once a clock was read in the match", () => {
    const whistle = (to: string, time: GameTimeShape): Entry => ["hockey.period.advance", { to, at: time }];
    const afterQ1 = () => new Phone([...RUNNING, whistle("Q2", at("Q1", 900))]).wait(60);
    const says = (phone: Phone) => phone.press("period-end").says;
    expect(says(afterQ1())).toEqual(["2nd quarter", "0–0", "15:00 left to play"]);
    // The last one ends the match, and says that too.
    expect(says(new Phone([START, clock(true, at("H1", 0)), whistle("H2", at("H1", 2100))], { cfg: HALVES }))).toEqual(["2nd half", "0–0", "35:00 left to play", "The match ends level."]);
    // A card and a corner are things of a break.
    expect(says(afterQ1().theirs("hockey.suspension.start", { by: "H", class: "green", at: at("Q2", 0) }))).toEqual(["2nd quarter", "0–0", "15:00 left to play"]);
    // A goal without a time: play is on, and nobody knows how much of it is left.
    expect(says(afterQ1().theirs("hockey.goal", { by: "H", kind: "fg" }))).toEqual(["2nd quarter", "1–0"]);
    // The goal of the last second, saved after the whistle, is the first quarter's.
    expect(says(afterQ1().theirs("hockey.goal", { by: "H", kind: "fg", at: at("Q1", 900) }))).toEqual(["2nd quarter", "1–0", "15:00 left to play"]);
    // Nobody reads a clock in this match.
    expect(says(new Phone([START, whistle("Q2", at("Q1", 0))]))).toEqual(["2nd quarter", "0–0"]);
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
            break; // period-phone-shootout.test.ts goes on from here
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
      noMoreCards: [],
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

  it("a player sent off can get another penalty where the sport says so, and is asked about nowhere else", () => {
    const phone = ice();
    const lists = () => {
      const carded = phone.press("card-away").pick("Minor · 2 min").answers;
      const serves = phone.press("card-away").pick("Bench minor · 2 min").answers;
      const scored = phone.press("goal-away").answers;
      return [carded, serves, scored].map((names) => names.some((name) => name.startsWith("7 Reid")));
    };
    expect(lists()).toEqual([true, true, true]);
    phone.press("card-away").pick("Match penalty · 5 min").answer("Reid").done();
    expect(lists()).toEqual([true, false, false]);
  });

  it("whoever the question offers is one the pad's panel has too, also from the bench", () => {
    let checked = 0;
    for (const name of ice().press("card-away").pick("Minor · 2 min").answers.filter((one) => !one.startsWith("["))) {
      const phone = ice().press("card-away").pick("Minor · 2 min").answer(name.replace(/^\d+ /, ""));
      expect([phone.partial, phone.panel.includes(name.replace(/^\d+ /, ""))], name).toEqual([false, true]);
      checked++;
    }
    const slots = teams(ICE, periodCfg(ICE.module)).away.slots.length;
    expect([checked, slots > 6], "all of the team, more than the six on the ice").toEqual([slots, true]);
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

describe("what the phone does not ask, the pad's own panel does not ask either", () => {
  it.each<[string, (phone: Phone) => Phone, Match]>([
    ["a corner", (phone) => phone.press("corner-home"), {}],
    ["a green card below level 2", (phone) => phone.press("card-home").pick("Green card · 2 min"), { band: 1 }],
    ["a red card below level 2", (phone) => phone.press("card-home").pick("Red card · Rest of match"), { band: 1 }],
    ["a stroke of a team without a line-up", (phone) => phone.press("stroke-home").pick("Saved"), { lineups: without("home") }],
  ])("%s goes at once", (_name, make, match) => {
    const phone = make(fiveMinutesIn(match));
    expect([phone.question, phone.silent]).toEqual([null, true]);
  });

  it("a card without a line-up asks what for, and then nothing", () => {
    const phone = fiveMinutesIn({ lineups: without("home") }).press("card-home").pick("Green card · 2 min");
    expect([phone.question?.title, phone.silent]).toEqual(["What for?", false]);
    phone.answer(phone.answers[0]!);
    expect([phone.question, phone.silent]).toEqual([null, true]);
  });

  it("a card nobody could name still has the panel, for the name", () => {
    const phone = fiveMinutesIn().press("card-home").pick("Green card · 2 min", "Don't know");
    phone.pick(phone.offers[0]!);
    expect([phone.question, phone.silent, phone.panel.length > 0]).toEqual([null, false, true]);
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

it("the shoot-out has a board of its own, and of these sheets the card and the substitution", () => {
  const phone = new Phone([START, ...["Q2", "Q3", "Q4", "FT"].map((to): Entry => ["hockey.period.advance", { to }])], { cfg: SHOOTOUT });
  const { board, sheets } = makePeriodPhone(hockeySpec, hockeyPhoneFacts).board(phone.view, t)!;
  expect([board.kind, Object.keys(sheets!(undefined)).sort()]).toEqual(["kicks", ["card:away", "card:home", "swap:away", "swap:home"]]);
});
