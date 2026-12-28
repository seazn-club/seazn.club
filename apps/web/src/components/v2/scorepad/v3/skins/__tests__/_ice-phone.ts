// Ice hockey on a phone, for its tests: a match, and one scorer's phone beside it. A helper, not a suite.
//
// Every entry is folded by the engine with the rules the server takes a new one by (`strictFromSeq: 0`), so one that could not have been recorded
// throws here. `Phone` does what `pad-host.tsx` does with a key, a sheet and a question, in the same order and with the same functions, but holds
// nothing back: an entry is recorded at its tap, and what a question adds is put into it. What needs the hold, a finger or a page is in
// `phone/__tests__/icehockey-pad.test.tsx`, on the real pad.
//
// Field hockey's files have rigs of their own (`hockey-phone.test.ts`, `period-phone-flows.test.ts`). This one is for a sport whose goal is saved at
// its tap, whose questions follow each other, and which can record a second entry from one.
import { expect } from "vitest";
import { foldMatch, initSquads, type EventEnvelope, type LineupPair } from "@seazn/engine/core";
import type { AnySportModule, FidelityBand } from "@seazn/engine/sport";
import { makeEnvelope } from "@seazn/engine/testkit";
import uiEn from "@/dictionaries/en/ui.json";
import type { Dict } from "@/lib/i18n-constants";
import { interpolate, lookup } from "@/lib/i18n-runtime";
import type { GameTimeShape } from "@/lib/period-clock";
import { latestClockAnchor, reconcileClock, stampOf, stampPayload, stampStillGood, type PadClock } from "../../clock";
import { answerStep, currentStep, initialSheetState, stepTitle, type GuidedSheetState } from "../../guided-sheet";
import { isPartialDockAnswer } from "../../pad-host";
import type { PhoneAsks, PhoneBoardKey, PhoneFollowUp } from "../../phone/types";
import { withSideWords } from "../../side-words";
import type { GuidedSheetSpec, GuidedSheetStep, PadHostView, SkinDefV3 } from "../../types";
import { icehockey, lineupsFor, nextAdvanceOf, periodCfg, summaryOf, type PeriodStateLike } from "../../__tests__/_period-fold";
import { icehockeySpec } from "../icehockey";
import { icehockeyPhoneFacts } from "../icehockey-phone";
import { makePeriodPhone, type PeriodBoardSpec } from "../period-phone";
import { buildClock, makePeriodSkin, type Side, type TFn } from "../period-shared";

export const MODULE = icehockey as AnySportModule;
/** Three periods of 20 minutes, sudden death of five with three skaters, then five shots each (IIHF, and the engine's default). */
export const IIHF = periodCfg(MODULE);
export const KNOCKOUT = periodCfg(MODULE, { overtime: { kind: "sudden_death", minutes: 10, skaters: 3 } });
export const RECREATIONAL = periodCfg(MODULE, icehockey.variants.recreational as Record<string, unknown>);

export const spokenIn =
  (dictionary: unknown): TFn =>
  (key, vars) => {
    const words = lookup(dictionary as Dict, key);
    return typeof words === "string" ? interpolate(words, vars) : key;
  };
export const t = withSideWords(spokenIn(uiEn), { home: "Westbrook", away: "Eastfield" });

/** The board as the skin has it. Not the registered skin: ice hockey gets its phone board there once all of it is built. */
export const phone = makePeriodPhone(icehockeySpec, icehockeyPhoneFacts);
export const skinOf = (words: TFn = t): SkinDefV3<PadHostView> => makePeriodSkin(icehockeySpec, phone)(words);

export type Payload = Record<string, unknown>;
/** `takesBack`: the place in the ledger of the entry a `core.void` takes back. */
export type Entry = readonly [type: string, payload?: Payload, takesBack?: number];

/** By shirt. The first six are on the ice, 1 in goal; 7 and 8 sit on the bench. */
const CALLED: Readonly<Record<Side, Readonly<Record<number, string>>>> = {
  home: { 3: "Silva", 4: "Hughes", 5: "Park", 7: "Kaya" },
  away: { 3: "Reid", 5: "Costa", 7: "Novak" },
};
export const called = (side: Side, shirt: number) => CALLED[side][shirt] ?? `${side === "home" ? "Westbrook" : "Eastfield"} ${shirt}`;
/** The shirt number is the place in the list. An id is in "~", which is in no word of a pad, so one that gets there is seen wherever it stands. */
export const TEAMS: LineupPair = (() => {
  const { home, away } = lineupsFor(MODULE, IIHF);
  const numbered = (side: typeof home) => ({ ...side, slots: side.slots.map((slot, i) => ({ ...slot, personId: `~${slot.personId}~`, squadNumber: i + 1 })) });
  return { home: numbered(home), away: numbered(away) };
})();
/** This team, or both, with nobody entered. */
export const without = (...sides: readonly Side[]): LineupPair => ({
  home: sides.includes("home") ? { ...TEAMS.home, slots: [] } : TEAMS.home,
  away: sides.includes("away") ? { ...TEAMS.away, slots: [] } : TEAMS.away,
});
export const no = (side: Side, shirt: number) => TEAMS[side].slots[shirt - 1]!.personId;
export const id = (name: string) => {
  const found = (["home", "away"] as const).flatMap((side) => TEAMS[side].slots.filter((slot) => called(side, slot.squadNumber!) === name));
  expect(found, `one player called ${name}`).toHaveLength(1);
  return found[0]!.personId;
};

export const at = (period: string, elapsed: number): GameTimeShape => ({ period, elapsed });
const timed = (time?: GameTimeShape) => (time === undefined ? {} : { at: time });
export const START: Entry = ["core.start"];
export const clock = (running: boolean, time: GameTimeShape): Entry => ["icehockey.clock", { running, at: time }];
export const whistle = (to: string, time?: GameTimeShape): Entry => ["icehockey.period.advance", { to, ...timed(time) }];
export const goal = (by: "H" | "A", time?: GameTimeShape): Entry => ["icehockey.goal", { by, ...timed(time) }];
export const penalty = (side: Side, classKey: string, shirt: number | null, time?: GameTimeShape): Entry => [
  "icehockey.suspension.start",
  { by: side === "home" ? "H" : "A", class: classKey, ...(shirt === null ? {} : { person: no(side, shirt) }), ...timed(time) },
];
export const undo = (place: number): Entry => ["core.void", {}, place];
/** Start match and the clock from 0:00. */
export const RUNNING: readonly Entry[] = [START, clock(true, at("P1", 0))];
export const TO_OVERTIME: readonly Entry[] = [START, whistle("P2"), whistle("P3"), whistle("FT")];

export interface Match {
  cfg?: unknown;
  band?: FidelityBand;
  lineups?: LineupPair;
  t?: TFn;
}

export class Phone {
  private readonly cfg: unknown;
  private readonly band: FidelityBand;
  private readonly lineups: LineupPair;
  private readonly t: TFn;
  private readonly ledger: EventEnvelope[] = [];
  private readonly own = new Set<string>();
  /** Real time. A running clock counts on with it. */
  private seconds = 0;
  private clock: PadClock | null = null;
  private open: { key: string; pressedAt: GameTimeShape | undefined; state: GuidedSheetState } | null = null;
  private about: { place: number; type: string; payload: Payload } | null = null;
  /** What the question on the screen is asked by. Null: there is none on it. */
  private ask: ((payload: Payload, view: PadHostView) => PhoneAsks) | null = null;

  /** These entries are this phone's own. One with a time is made when the clock reads it. */
  constructor(entries: readonly Entry[], { cfg = IIHF, band = 3, lineups = TEAMS, t: words = t }: Match = {}) {
    this.cfg = cfg;
    this.band = band;
    this.lineups = lineups;
    this.t = words;
    const phases = MODULE.playPhases!(cfg);
    for (const [type, payload = {}, takesBack] of entries) {
      const time = payload.at as GameTimeShape | undefined;
      if (time !== undefined) this.seconds = Math.max(this.seconds, phases.indexOf(time.period) * 10_000 + time.elapsed);
      this.record(type, payload, true, takesBack);
    }
  }

  // ---- The match

  private fold(events: readonly EventEnvelope[]): PeriodStateLike {
    return foldMatch(MODULE as never, this.cfg as never, this.lineups, events, { strictFromSeq: 0 }) as PeriodStateLike;
  }
  private record(type: string, payload: Payload, mine: boolean, takesBack?: number): void {
    // Frozen: an answer that changes the entry in place, not a copy of it, throws.
    const made = makeEnvelope(this.ledger.length, { type, payload: Object.freeze({ ...payload }) }, takesBack === undefined ? undefined : `e-${takesBack}`);
    const event = { ...made, recordedAt: new Date(this.seconds * 1000).toISOString() };
    this.fold([...this.ledger, event]);
    this.ledger.push(event);
    if (mine) this.own.add(event.id);
    this.clock = reconcileClock(this.clock, buildClock(this.view), latestClockAnchor(this.ledger, "icehockey.clock", this.own), 0);
  }
  get view(): PadHostView {
    const state = this.fold(this.ledger);
    const reading = stampOf(this.clock, this.seconds * 1000);
    // A copy: what a question kept from an older view must not learn of later entries.
    const events = [...this.ledger];
    return {
      cfg: this.cfg,
      state,
      summary: summaryOf(MODULE, state),
      phase: "live",
      band: this.band,
      entitlements: {},
      personNames: Object.fromEntries((["home", "away"] as const).flatMap((side) => this.lineups[side].slots.map((slot) => [slot.personId, called(side, slot.squadNumber!)]))),
      squads: (state.squads ?? initSquads(this.lineups)) as PadHostView["squads"],
      events,
      foldedEvents: events,
      lineups: this.lineups,
      contextOverrides: {},
      stageKind: null,
      canOrganise: true,
      entrantNames: { home: "Westbrook", away: "Eastfield" },
      ...(reading === undefined ? {} : { clockAt: reading }),
    };
  }
  wait(seconds: number): this {
    this.seconds += seconds;
    return this;
  }
  /** Entries of another scorer's, made now. */
  theirs(...entries: readonly Entry[]): this {
    for (const [type, payload = {}] of entries) this.record(type, payload, false);
    return this;
  }
  /** On by whistles alone, each where the engine says it goes, until it has none left or play is in this phase. */
  playOn(until?: string): this {
    for (let step = 0; step < 8; step++) {
      const state = this.fold(this.ledger);
      const next = nextAdvanceOf(MODULE, state);
      if (next === null || state.phase === until) return this;
      this.record("icehockey.period.advance", { to: next }, true);
    }
    throw new Error("eight whistles did not get there");
  }
  /** The newest entry that stands is taken back. */
  undo(): this {
    const place = this.ledger.findLastIndex(({ type, id: one }) => type !== "core.void" && !this.ledger.some(({ voids }) => voids === one));
    this.record("core.void", {}, true, place);
    this.ask = null;
    return this;
  }
  /** The entries that stand, without the start and the clock's. */
  get standing(): readonly (readonly [string, unknown])[] {
    return this.ledger
      .filter(({ type, id: one }) => !["core.void", "core.start", "icehockey.clock"].includes(type) && !this.ledger.some(({ voids }) => voids === one))
      .map(({ type, payload }) => [type.replace("icehockey.", ""), payload] as const);
  }

  // ---- The board

  get board(): PeriodBoardSpec {
    const spec = phone.board(this.view, this.t);
    expect(spec?.board.kind, "a board with a clock").toBe("clock");
    return spec as PeriodBoardSpec;
  }
  /** The face as it reads now, with its words, and what the wide key says. */
  get face(): { digits: string | null; words: string; key: string | undefined } {
    const { shown, face, words, button } = this.board.board.clock;
    return { digits: shown ?? face(this.view.clockAt?.elapsed ?? 0), words, key: this.clock?.runningSince == null ? button?.stopped : button?.running };
  }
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
  /** The penalties the engine still holds, those too whose time is up. */
  get held(): readonly string[] {
    const { suspensions = [] } = this.fold(this.ledger) as { suspensions?: { side: Side; classKey: string }[] };
    return suspensions.map(({ side, classKey }) => `${side} ${classKey}`);
  }
  key(name: string): PhoneBoardKey | null {
    return keysOf(this.board).find((key) => key.id === name) ?? null;
  }

  // ---- A key, and its sheet

  press(name: string): this {
    const press = this.key(name)?.press ?? null;
    expect(press, `${name} can be tapped`).not.toBeNull();
    this.ask = null;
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
    return this.board.sheets?.(stampStillGood(this.open.pressedAt, buildClock(this.view)))[this.open.key];
  }
  private get asking(): GuidedSheetStep {
    const step = this.sheet === undefined ? null : currentStep(this.sheet, this.open!.state);
    expect(step, "a step to answer").not.toBeNull();
    return step!;
  }
  get title(): string {
    return stepTitle(this.asking, this.t);
  }
  /** The lines under the title. */
  get says(): readonly string[] {
    const step = this.asking;
    return "context" in step ? (step.context?.(this.open!.state.answers) ?? []).map(({ text }) => text) : [];
  }
  private get options(): readonly { text: string; value: string }[] {
    const [step, view] = [this.asking, this.view];
    if (step.kind === "choice") return step.options.map(({ id: value, label, labelText }) => ({ text: labelText ?? this.t(label), value }));
    if (step.kind !== "person") throw new Error(`a ${step.kind} step`);
    return step.groups!.flatMap(({ ids }) => ids).map((value) => ({ text: [step.candidateMeta?.[value]?.lead, view.personNames[value]].filter(Boolean).join(" "), value }));
  }
  get offers(): readonly string[] {
    return this.options.map(({ text }) => text);
  }
  pick(word: string): this {
    const chosen = this.options.filter(({ text }) => text === word);
    expect(chosen, `"${word}" in ${JSON.stringify(this.offers)}`).toHaveLength(1);
    const next = answerStep(this.sheet!, this.open!.state, chosen[0]!.value);
    if (next.done) {
      this.open = null;
      this.send(next.event.type, next.event.payload as Payload);
    } else this.open = { ...this.open!, state: next.state };
    return this;
  }

  // ---- The entry, and the questions about it

  /** The pad adds its own time where the entry has none. `quiet`: no question opens about it by itself. */
  private send(type: string, payload: Payload, { quiet = false }: { quiet?: boolean } = {}): void {
    const spec = buildClock(this.view);
    const floor = spec?.seed === undefined ? undefined : { period: spec.period, elapsed: spec.seed };
    const stamped = stampPayload(payload, stampOf(this.clock, this.seconds * 1000, floor), MODULE.eventSchemas?.[type]) as Payload;
    this.record(type, stamped, true);
    this.about = { place: this.ledger.length - 1, type, payload: this.ledger.at(-1)!.payload as Payload };
    const first = quiet ? null : this.asks(this.about.payload, this.view);
    this.ask = first === null || first === "nothing" || first.onRequest === true ? null : this.asks;
  }
  private readonly asks = (payload: Payload, view: PadHostView): PhoneAsks => phone.followUp(this.about!.type, view, payload, this.t);
  get type(): string {
    return this.about!.type;
  }
  /** The entry with every answer so far. */
  get entry(): Payload {
    expect(this.about, "an entry").not.toBeNull();
    return this.about!.payload;
  }
  /** The one on the screen. */
  get question(): PhoneFollowUp | null {
    const asked = this.ask?.(this.entry, this.view) ?? null;
    return asked === "nothing" ? null : asked;
  }
  /** A tap on *Add detail*. */
  addDetail(): this {
    this.ask = this.asks;
    return this;
  }
  /** Whether the pad's own panel is kept shut as well: the entry goes at once. */
  get silent(): boolean {
    return this.asks(this.entry, this.view) === "nothing";
  }
  /** What the list of entries says of it, as the host on a phone works it out. */
  get partial(): boolean {
    return !this.silent && this.partialOnWide;
  }
  /** What it says on a wide pad, which has no questions of its own to be done with. */
  get partialOnWide(): boolean {
    return isPartialDockAnswer(skinOf(this.t), this.type, this.entry, this.view);
  }
  private get asked(): PhoneFollowUp {
    const { question } = this;
    expect(question, "a question to answer").not.toBeNull();
    return question!;
  }
  /** What there is to tap in the question, in order. A heading is in brackets. */
  get answers(): readonly string[] {
    return this.asked.groups.flatMap(({ heading, rows }) => [...(heading === undefined ? [] : [`[${heading}]`]), ...rows.map(({ lead, label, note }) => [lead, label, note].filter((part) => part !== undefined).join(" "))]);
  }
  answer(...words: readonly string[]): this {
    for (const word of words) {
      const rows = this.asked.groups.flatMap(({ rows: all }) => all).filter(({ label }) => label === word);
      expect(rows, `"${word}" in ${JSON.stringify(this.answers)}`).toHaveLength(1);
      this.put(rows[0]!.answer(this.entry));
    }
    return this;
  }
  /** The switches that are on. */
  get on(): readonly string[] {
    return this.asked.switches.filter(({ on }) => on).map(({ label }) => label);
  }
  /** One of the two keys beside a number, so many times. The question stays. */
  step(by: number): this {
    for (let tap = 0; tap < Math.abs(by); tap++) {
      const { stepper } = this.asked;
      const value = stepper!.value + Math.sign(by);
      expect(value >= stepper!.min && value <= stepper!.max, `${value} can be reached`).toBe(true);
      this.put(stepper!.answer(value)(this.entry));
    }
    return this;
  }
  toggle(word: string): this {
    const found = this.asked.switches.find(({ label }) => label === word);
    expect(found, word).toBeDefined();
    return this.put(found!.answer(this.entry));
  }
  /** The way out without an answer, by its own words. */
  skip(word: string): this {
    const { skip, afterSkip } = this.asked;
    expect(skip).toBe(word);
    this.ask = afterSkip ?? (() => null);
    return this;
  }
  /** The row that records an entry of its own, by its own words. */
  add(word: string): this {
    const { adds } = this.asked;
    expect(adds?.label).toBe(word);
    this.done();
    this.send(adds!.event.type, adds!.event.payload as Payload, { quiet: !adds!.asks });
    return this;
  }
  private put(payload: Payload): this {
    this.about = { ...this.about!, payload: Object.freeze(payload) };
    return this;
  }
  /** The entry goes out as it is by now. */
  done(): this {
    const { place, payload } = this.about!;
    this.ledger[place] = { ...this.ledger[place]!, payload };
    this.fold(this.ledger); // throws what the server would refuse
    return this;
  }
}

/** Every key of the board in reading order, and then More's own rows. */
export const keysOf = ({ board, rows, more = [] }: PeriodBoardSpec): readonly PhoneBoardKey[] => [
  ...board.columns.flatMap(({ main, small }) => [main, ...small]).filter((key) => key !== null),
  ...rows.flatMap(({ keys }) => keys.flatMap((key) => ("board" in key ? [key.board] : []))),
  ...more,
];
