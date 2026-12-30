// The shoot-out of a period sport on the phone pad: whose turn it is, who takes it, the marks, Retake, More, the result, and what only this phone
// keeps (who goes first, and who takes the next one).
//
// Each test taps like a scorer, and every entry is folded by the engine with the rules the server takes a new one by (`strictFromSeq: 0`). Whose turn it
// should be is written here by hand from the two rulebooks (`OPENS`); the rest is typed from the phone pad's hockey design (section 8).
//
// Field hockey, and what ice hockey has in common with it is run for both. "Ice hockey" has what is its own. NOT IN HERE, because it is the pad's: the
// 700 ms the keys rest (phone/__tests__/kicks-board.test.tsx), and the hold itself.
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { foldMatch, initSquads, mulberry32, type LineupPair } from "@seazn/engine/core";
import type { AnySportModule, FidelityBand } from "@seazn/engine/sport";
import { makeEnvelope } from "@seazn/engine/testkit";
import { openFace, textWidth } from "@/components/public-site/__tests__/font-advance";
import uiEn from "@/dictionaries/en/ui.json";
import uiEs from "@/dictionaries/es/ui.json";
import uiFr from "@/dictionaries/fr/ui.json";
import uiNl from "@/dictionaries/nl/ui.json";
import type { Dict } from "@/lib/i18n-constants";
import { interpolate, lookup } from "@/lib/i18n-runtime";
import { hockey, icehockey, lineupsFor, nextAdvanceOf, periodCfg, shootoutCfgOf, shootoutNextOf, summaryOf, type PeriodStateLike } from "../../__tests__/_period-fold";
import { answerStep, currentStep, initialSheetState } from "../../guided-sheet";
import { claimPadClockDedicated, dedicatedEventTypes, isPartialDockAnswer, moreActions, softCommitPlan } from "../../pad-host";
import { coveredBy, placeKeys } from "../../phone/place-keys";
import type { PhoneAsks, PhoneBoardKey, PhoneBoardSpec, PhoneFollowUp } from "../../phone/types";
import { withSideWords } from "../../side-words";
import type { ContextSlot, PadHostView } from "../../types";
import { hockeySpec } from "../hockey";
import { hockeyPhoneFacts } from "../hockey-phone";
import { icehockeySpec } from "../icehockey";
import { icehockeyPhoneFacts } from "../icehockey-phone";
import { makePeriodPhone, takersGone, type PeriodKicksSpec, type PeriodPhoneFacts } from "../period-phone";
import { makePeriodSkin, type PeriodSkinSpec, type Side, type TFn } from "../period-shared";

const english: TFn = (key, vars) => {
  const words = lookup(uiEn as Dict, key);
  return typeof words === "string" ? interpolate(words, vars) : key;
};
const NAMES = { home: "Westbrook", away: "Eastfield" } as const;
const t = withSideWords(english, NAMES);

interface Sport {
  readonly module: AnySportModule;
  readonly spec: PeriodSkinSpec;
  readonly facts: PeriodPhoneFacts;
}
const FIELD: Sport = { module: hockey as AnySportModule, spec: hockeySpec, facts: hockeyPhoneFacts };
const ICE: Sport = { module: icehockey as AnySportModule, spec: icehockeySpec, facts: icehockeyPhoneFacts };
const BOTH = [["field hockey", FIELD], ["ice hockey", ICE]] as const;
/** So many each, and then as many more as it takes. */
const cfgOf = (sport: Sport, attempts: number) => ({ ...(shootoutCfgOf(sport.module).cfg as object), shootout: { attempts } });
const FIVE = cfgOf(FIELD, 5);
const THREE = cfgOf(FIELD, 3);

type Payload = Record<string, unknown>;
type Entry = readonly [type: string, payload?: Payload, takesBack?: string];
const SIDES = ["home", "away"] as const;
const BANDS = [0, 1, 2, 3] as const;
const by = (side: Side) => (side === "home" ? "H" : "A");
const other = (side: Side): Side => (side === "home" ? "away" : "home");

/** The shirt number is the place in the list, and the last two sit on the bench: 12 and 13, in ice hockey 7 and 8. An id is in "~", which is in no word
 *  of a pad. */
function teams(sport: Sport, cfg: unknown): LineupPair {
  const { home, away } = lineupsFor(sport.module, cfg);
  const numbered = (side: typeof home) => ({ ...side, slots: side.slots.map((slot, i) => ({ ...slot, personId: `~${slot.personId}~`, squadNumber: i + 1 })) });
  return { home: numbered(home), away: numbered(away) };
}
const TEAMS = teams(FIELD, FIVE);
const no = (side: Side, shirt: number) => TEAMS[side].slots[shirt - 1]!.personId;
const called = (side: Side, shirt: number) => `${NAMES[side]} ${shirt}`;

/** The team that opens this pair of attempts, counted from 0. The teams take turns, and once each has had its series the order changes: in field hockey
 *  for a whole series (FIH, Tournament Regulations, Appendix 12), in ice hockey for every pair from then on (IIHF, Rule 84). */
const OPENS = {
  hockey: (first: Side, pair: number, series: number) => (Math.floor(pair / series) % 2 === 0 ? first : other(first)),
  icehockey: (first: Side, pair: number, series: number) => (pair < series ? first : other(first)),
};
const turnOf = ({ module }: Sport, first: Side, taken: number, series: number): Side => {
  const opens = OPENS[module.key as keyof typeof OPENS](first, Math.floor(taken / 2), series);
  return taken % 2 === 0 ? opens : other(opens);
};
/** What stands in place of the attempt's number once each has had its series. */
const EXTRA = { hockey: "Sudden death", icehockey: "Extra attempts" } as Readonly<Record<string, string>>;

interface Match {
  cfg?: unknown;
  band?: FidelityBand;
  lineups?: LineupPair;
  sport?: Sport;
  /** Before the last whistle. */
  before?: readonly Entry[];
}

/** One scorer's phone, from the first moment of the shoot-out. What it picked is kept or dropped by the skin's own `contextOverridesSurvive`. */
class Phone {
  readonly sport: Sport;
  readonly cfg: unknown;
  private readonly band: FidelityBand;
  private readonly lineups: LineupPair;
  private ledger: ReturnType<typeof makeEnvelope>[] = [];
  private picks: Record<string, string> = {};
  /** The newest entry of this phone's: what its key made. */
  private made: { type: string; payload: Payload; held: boolean } | null = null;

  constructor({ sport = FIELD, cfg = cfgOf(sport, 5), band = 3, lineups = teams(sport, cfg), before = [] }: Match = {}) {
    this.sport = sport;
    this.cfg = cfg;
    this.band = band;
    this.lineups = lineups;
    for (const entry of [["core.start"], ...before] as readonly Entry[]) this.record(...entry);
    for (let whistles = 0; this.phase !== "SHOOTOUT"; whistles++) {
      const next = nextAdvanceOf(sport.module, this.state);
      if (next === null || whistles > 8) throw new Error(`no shoot-out: the match is at ${this.phase}`);
      this.record(`${sport.module.key}.period.advance`, { to: next });
    }
  }

  private fold(events = this.ledger): PeriodStateLike {
    return foldMatch(this.sport.module as never, this.cfg as never, this.lineups, events, { strictFromSeq: 0 }) as PeriodStateLike;
  }
  get state(): PeriodStateLike {
    return this.fold();
  }
  get phase(): string {
    return String(this.state.phase);
  }
  private get skin() {
    return makePeriodSkin(this.sport.spec)(t);
  }
  get view(): PadHostView {
    const { state } = this;
    return {
      cfg: this.cfg,
      state,
      summary: summaryOf(this.sport.module, state),
      phase: "live",
      band: this.band,
      entitlements: {},
      personNames: Object.fromEntries(SIDES.flatMap((side) => this.lineups[side].slots.map((slot) => [slot.personId, called(side, slot.squadNumber!)]))),
      squads: (state.squads ?? initSquads(this.lineups)) as PadHostView["squads"],
      events: this.ledger,
      foldedEvents: this.ledger,
      lineups: this.lineups,
      contextOverrides: this.picks,
      stageKind: null,
      canOrganise: true,
      entrantNames: NAMES,
    };
  }
  record(type: string, payload: Payload = {}, takesBack?: string): this {
    const before = this.ledger.length === 0 ? null : this.state;
    const next = [...this.ledger, makeEnvelope(this.ledger.length, { type, payload: Object.freeze({ ...payload }) }, takesBack)];
    const after = this.fold(next); // throws what the server would refuse
    this.ledger = next;
    if (before !== null && this.skin.contextOverridesSurvive?.(before, after) !== true) this.picks = {};
    return this;
  }
  /** Attempts of whichever team it is, by another scorer: "+" went in, "-" did not, "r" is a retake. The number after it is a shirt. */
  theirs(line: string, first: Side = "home"): this {
    for (const [, how, shirt] of line.matchAll(/([-+r])(\d*)/g)) {
      const side = shootoutNextOf(this.sport.module, this.state) ?? first;
      this.record(`${this.sport.module.key}.shootout.attempt`, {
        by: by(side),
        scored: how === "+",
        ...(how === "r" ? { void: true } : {}),
        ...(shirt === "" ? {} : { person: this.lineups[side].slots[Number(shirt) - 1]!.personId }),
      });
    }
    return this;
  }
  /** Undo: the newest entry that stands is taken back. */
  undo(): this {
    const gone = new Set(this.ledger.map(({ voids }) => voids));
    const { id } = this.ledger.findLast((entry) => entry.type !== "core.void" && !gone.has(entry.id))!;
    return this.record("core.void", {}, id);
  }

  get spec(): PeriodKicksSpec {
    const spec = makePeriodPhone(this.sport.spec, this.sport.facts).board(this.view, t);
    if (spec?.board.kind !== "kicks") throw new Error(`a board of a shoot-out, not ${spec?.board.kind}`);
    return spec as PeriodKicksSpec;
  }
  get board() {
    return this.spec.board;
  }
  /** The places under the board, from the left. An empty one is in brackets. */
  get bottom(): readonly string[] {
    return this.spec.rows.flatMap(({ keys }) => keys.map((key) => ("board" in key ? key.board.id : "control" in key ? key.control : "gap" in key ? `(${key.gap})` : `?${key.tile}`)));
  }
  key(id: string): PhoneBoardKey {
    const { board, rows, more = [] } = this.spec;
    const all = [...(board.keys ?? []), ...(board.taker === null ? [] : [board.taker]), ...rows.flatMap(({ keys }) => keys.flatMap((key) => ("board" in key ? [key.board] : []))), ...more];
    const found = all.filter((key) => key.id === id);
    expect(found, `one key ${id} of ${all.map((key) => key.id).join(", ")}`).toHaveLength(1);
    return found[0]!;
  }
  has(id: string): boolean {
    const { board, rows } = this.spec;
    return [...(board.keys ?? []), board.taker, ...rows.flatMap(({ keys }) => keys.map((key) => ("board" in key ? key.board : null)))].some((key) => key?.id === id);
  }
  press(id: string): this {
    const { press } = this.key(id);
    if (press === null) throw new Error(`${id} is off`);
    if ("select" in press) this.picks = { ...this.picks, [press.select.slotId]: press.select.value };
    else if ("event" in press) this.send(press.event.type, press.event.payload as Payload);
    else throw new Error(`${id} does something else`);
    return this;
  }
  private send(type: string, payload: Payload): void {
    // As the pad does: what is left to ask is decided at the tap, by the skin's own panel, unless the phone says there is nothing.
    const panel = softCommitPlan(this.skin.dock!(type, this.view, payload), payload) !== "send";
    this.record(type, payload);
    this.made = { type, payload, held: false };
    this.made = { type, payload, held: panel && this.asked !== "nothing" };
  }
  /** The entry this phone made last. */
  get entry(): Payload {
    return this.made!.payload;
  }
  /** Whether it waits on this phone, with *Add detail* beside it. */
  get held(): boolean {
    return this.made!.held;
  }
  private get asked(): PhoneAsks {
    return makePeriodPhone(this.sport.spec, this.sport.facts).followUp(this.made!.type, this.view, this.made!.payload, t);
  }
  /** What *Add detail* opens. */
  get question(): PhoneFollowUp | null {
    return this.asked === "nothing" ? null : this.asked;
  }
  /** The panel of the pad from 768 up about this entry. */
  dock(payload: Payload = this.entry) {
    return this.skin.dock!(this.made!.type, this.view, payload);
  }

  /** The slot *Who is taking it?* is answered through. */
  get slot(): ContextSlot {
    const { press } = this.key("taker");
    if (press === null || !("question" in press)) throw new Error("nobody is asked for");
    const slot = this.spec.context?.slots.find(({ id }) => id === press.question.slots[0]);
    if (slot === undefined) throw new Error("no slot to answer through");
    return slot;
  }
  /** Whom it offers, in order. */
  get takers(): readonly string[] {
    const { candidates = [], candidateMeta } = this.slot;
    return candidates.map((id) => [candidateMeta?.[id]?.lead, candidateMeta?.[id]?.tag].filter((part) => part !== undefined).join(" "));
  }
  choose(shirt: number): this {
    const { slot } = this;
    const found = slot.candidates!.filter((id) => slot.candidateMeta?.[id]?.lead === String(shirt));
    expect(found, `#${shirt}`).toHaveLength(1);
    this.picks = { ...this.picks, [slot.id]: found[0]! };
    return this;
  }

  /** More's rows: the board's own, and in brackets what no key stands for, tiles and entries of the engine's. */
  get more(): readonly string[] {
    const { spec, skin, view } = this;
    const covered = coveredBy(spec as PhoneBoardSpec);
    const tiles = skin.tiles(view);
    const pad = this.sport.module.padSpec!(this.cfg);
    const reached = claimPadClockDedicated(dedicatedEventTypes(tiles, skin.sheets!(view), skin.swap!(view), skin.scorebug(view)), skin, pad.fidelity);
    const actions = moreActions(pad, { state: view.state, summary: view.summary, phase: view.phase, band: this.band }, reached, new Set(skin.refusedEventTypes!(view)));
    return [
      ...(spec.more ?? []).map(({ label, note }) => `${label} | ${note}`),
      ...placeKeys((spec as PhoneBoardSpec).rows, tiles, covered).more.map((tile) => `(${tile.id})`),
      ...actions.filter(({ type }) => !covered.has(type)).map(({ type }) => `(${type})`),
    ];
  }
  /** A row of More, and the answers on the sheet it opens. */
  row(id: string, ...answers: readonly string[]): this {
    const { press } = this.key(id);
    if (press === null || !("sheet" in press)) return this.press(id);
    const sheet = this.spec.sheets!(undefined)[press.sheet]!;
    let state = initialSheetState();
    for (const answer of answers) {
      expect(currentStep(sheet, state), answer).not.toBeNull();
      const next = answerStep(sheet, state, answer);
      if (next.done) {
        this.send(next.event.type, next.event.payload as Payload);
        return this;
      }
      state = next.state;
    }
    throw new Error(`${id}: the sheet asks for more`);
  }
}

const MARKS = { "+": "scored", "-": "missed", ">": "next", o: "open", "|": "gap" } as const;
/** "++-+o" as the marks of a row. */
const marks = (line: string) => [...line].map((one) => MARKS[one as keyof typeof MARKS]);
const drawn = (phone: Phone) => phone.board.rows.map((row) => row.marks);
/** Everything that says how far it is. */
const standing = ({ board: { rows, count, ask, note, taken } }: Phone) => ({ rows, count, ask, note, taken });

// ---------------------------------------------------------------------------
// Who goes first
// ---------------------------------------------------------------------------

describe("before the first attempt", () => {
  it("asks which team goes first, and only More is under it: the two other places are empty", () => {
    const { board, spec, bottom } = new Phone({ before: [["hockey.goal", { by: "H", kind: "fg" }], ["hockey.goal", { by: "A", kind: "fg" }]] });
    expect([board.title, board.count, board.ask, board.note, board.taker, board.rest, board.taken]).toEqual(["Shoot-out, match score 1–1", "Attempt 1 of 5", "Which team goes first?", undefined, null, false, 0]);
    expect(board.keys!.map(({ id, label, press }) => [id, label, press])).toEqual([
      ["first-home", "Westbrook", { select: { slotId: "firstKicker", value: "home" } }],
      ["first-away", "Eastfield", { select: { slotId: "firstKicker", value: "away" } }],
    ]);
    expect(board.rows.map(({ side, name, marks: line, score, says }) => [side, name, line, score, says])).toEqual([
      ["home", "Westbrook", marks("ooooo"), "0", "0 scored of 0"],
      ["away", "Eastfield", marks("ooooo"), "0", "0 scored of 0"],
    ]);
    expect(bottom).toEqual(["(other-first)", "(retake)", "more"]);
    expect([spec.result, spec.question, spec.undo, spec.rows.map(({ height, stays }) => [height, stays])]).toEqual([null, null, "line", [["action", true]]]);
  });

  it.each(SIDES)("%s is picked: nothing is recorded, and every key is there for that team", (side) => {
    const phone = new Phone();
    const before = phone.view.events.length;
    phone.press(`first-${side}`);
    expect(phone.view.events).toHaveLength(before);
    expect([phone.board.ask, phone.board.rest, phone.bottom]).toEqual([`Next: ${NAMES[side]}`, true, ["other-first", "retake", "more"]]);
    expect(phone.board.keys!.map(({ id, label, says }) => [id, label, says])).toEqual([["scored", "Scored", `Scored, ${NAMES[side]}`], ["missed", "Missed", `Missed, ${NAMES[side]}`]]);
    expect(drawn(phone)).toEqual(side === "home" ? [marks(">oooo"), marks("ooooo")] : [marks("ooooo"), marks(">oooo")]);
    expect([phone.key("retake").label, phone.key("retake").says, phone.key("other-first").label]).toEqual(["Retake", `Retake, ${NAMES[side]}`, "Other team first"]);
  });

  it("Other team first asks again, and the taker of the first team is not the other's", () => {
    const phone = new Phone().press("first-home").choose(9).press("other-first");
    expect([phone.board.ask, phone.board.taker, phone.bottom]).toEqual(["Which team goes first?", null, ["(other-first)", "(retake)", "more"]]);
    phone.press("first-away");
    expect(phone.key("taker").label).toBe("Who is taking it?");
    expect(phone.press("scored").entry).toEqual({ by: "A", scored: true });
  });

  it("the first attempt settles it, whatever was picked here, and another scorer's too", () => {
    const own = new Phone().press("first-away").press("scored");
    expect([own.board.ask, own.bottom]).toEqual(["Next: Westbrook", ["(other-first)", "retake", "more"]]);
    const theirs = new Phone().press("first-home").theirs("-", "away");
    expect([theirs.board.ask, theirs.bottom]).toEqual(["Next: Westbrook", ["(other-first)", "retake", "more"]]);
  });
});

// ---------------------------------------------------------------------------
// The attempts
// ---------------------------------------------------------------------------

describe("an attempt", () => {
  it("with a taker goes out at once, with his name and no time, and there is nothing more to ask", () => {
    let checked = 0;
    for (const side of SIDES) {
      for (const [key, scored] of [["scored", true], ["missed", false]] as const) {
        const phone = new Phone().press(`first-${side}`).choose(9).press(key);
        expect(phone.entry).toEqual({ by: by(side), scored, person: no(side, 9) });
        expect([phone.held, phone.question]).toEqual([false, null]);
        expect(phone.spec.last).toBe(`${scored ? "Scored" : "Missed"} · ${NAMES[side]} · #9 ${called(side, 9)}`);
        checked++;
      }
    }
    expect(checked).toBe(4);
  });

  it("without one it waits with Add detail, which opens the list there is before an attempt; no list opens by itself", () => {
    const phone = new Phone().theirs("+9 -4 -3 +5").press("scored");
    expect([phone.entry, phone.held, phone.spec.last]).toEqual([{ by: "H", scored: true }, true, "Scored · Westbrook"]);
    expect(phone.question).toMatchObject({ title: "Who took it?", note: "Scored, Westbrook", switches: [], skip: "Don't know", onRequest: true });
    const [group] = phone.question!.groups;
    expect(phone.question!.groups).toHaveLength(1);
    expect(group!.rows.map(({ lead, note }) => [lead, note].filter(Boolean).join(" "))).toEqual(["1", "2", "4", "5", "6", "7", "8", "10", "11", "12", "13", "3 Has taken one", "9 Has taken one"]);
    const answered = group!.rows.find(({ lead }) => lead === "7")!.answer(phone.entry);
    expect(answered).toEqual({ by: "H", scored: true, person: no("home", 7) });
    // The id of a row gets into the page.
    expect(JSON.stringify(phone.question)).not.toContain("~");
  });

  it("the list after it is as it was before it, also when that attempt ended a series", () => {
    const phone = new Phone({ cfg: THREE }).theirs("+1 +1 +2 +2").press("scored");
    expect(phone.question!.groups[0]!.rows.flatMap(({ lead, note }) => (note === undefined ? [] : [lead]))).toEqual(["1", "2"]);
    expect([...takersGone(phone.view, "home")], "the series is full, so for the next one nobody has gone").toEqual([]);
  });

  it("the list about a retake keeps the mark of the team's last taker: a retake is no attempt", () => {
    const phone = new Phone().theirs("+9 -4").press("retake");
    expect(phone.question!.note).toBe("Retake, Westbrook");
    const last = () => phone.question!.groups[0]!.rows.flatMap(({ lead, note }) => (note === undefined ? [] : [`${lead} ${note}`]));
    expect(last()).toEqual(["9 Has taken one"]);
    // Of the attempt itself: he had not gone before it.
    phone.undo().press("scored");
    expect(last()).toEqual(["9 Has taken one"]);
    expect(new Phone().theirs("+ -").press("scored").question!.groups[0]!.rows.filter(({ note }) => note !== undefined)).toEqual([]);
  });

  it("says whether it went in, or that it is taken again, on the question and beside Undo; of another entry the history says it", () => {
    const missed = new Phone().press("first-home").press("missed");
    expect([missed.question!.note, missed.spec.last]).toEqual(["Missed, Westbrook", "Missed · Westbrook"]);
    const again = new Phone().press("first-away").press("retake");
    expect([again.question!.note, again.spec.last]).toEqual(["Retake, Eastfield", "Retake · Eastfield"]);
    expect(again.record("hockey.suspension.start", { by: "H", class: "green" }).spec.last).toBeUndefined();
    expect(new Phone().spec.last, "a whistle").toBeUndefined();
  });

  it("a match without a line-up, and the levels that record no players: nobody is asked for, and the attempt is there all the same", () => {
    const nobody: LineupPair = { home: { ...TEAMS.home, slots: [] }, away: { ...TEAMS.away, slots: [] } };
    let checked = 0;
    for (const match of [{ lineups: nobody }, ...BANDS.map((band) => ({ band }))] as const) {
      const phone = new Phone(match).press("first-home");
      const asks = !("lineups" in match) && match.band >= 2;
      const where = "band" in match ? `level ${match.band}` : "no line-up";
      expect([phone.has("taker"), phone.spec.context?.slots.length ?? 0], where).toEqual([asks, asks ? 1 : 0]);
      phone.press("missed");
      expect([phone.entry, phone.question !== null, phone.held], where).toEqual([{ by: "H", scored: false }, asks, asks]);
      checked++;
    }
    expect(checked).toBe(5);
  });

  it("one team without a line-up: its attempts go at once, and the pad's panel, with Retake and the other team's players, never opens about them", () => {
    let checked = 0;
    for (const side of SIDES) {
      const phone = new Phone({ lineups: { ...TEAMS, [side]: { ...TEAMS[side], slots: [] } } }).press(`first-${side}`);
      for (const key of ["scored", "missed", "retake"]) {
        const goesOn = phone.board.ask;
        phone.press(key);
        expect([phone.entry.by, phone.held, phone.question, phone.entry.person], `${side} ${key}`).toEqual([by(side), false, null, undefined]);
        expect(phone.dock()!.chips.some(({ id }) => id.startsWith("goalkeeper:")), "it has them").toBe(true);
        // The other team has a line-up, so its attempt is asked about as ever.
        if (key !== "retake") expect(phone.press("scored").held, `after ${goesOn}`).toBe(true);
        checked++;
      }
    }
    expect(checked).toBe(6);
  });
});

describe("whose turn it is", () => {
  it("3–3 after five each: the team that went second opens the next five, and the pad says so", () => {
    const phone = new Phone().theirs("+ + - + + - + - - +");
    expect(phone.board).toMatchObject({ count: "Sudden death", ask: "Next: Eastfield", note: "Eastfield goes first now" });
    expect(phone.board.rows.map(({ score }) => score)).toEqual(["3", "3"]);
    expect(drawn(phone)).toEqual([marks("+-++-|"), marks("++--+|>")]);
    phone.press("scored");
    expect(phone.entry).toEqual({ by: "A", scored: true });
    expect([phone.board.ask, phone.board.note, drawn(phone)]).toEqual(["Next: Westbrook", undefined, [marks("+-++-|>"), marks("++--+|+")]]);
  });

  it.each(BOTH)("%s: the entry, the dashed mark and the words are of the team the rulebook names, over two series and into a third, whoever is first, with five and with three", (_name, sport) => {
    const seen = { turns: 0, changes: 0 };
    for (const series of [5, 3]) {
      for (const first of SIDES) {
        const phone = new Phone({ sport, cfg: cfgOf(sport, series) }).press(`first-${first}`);
        for (let taken = 0; taken < 4 * series + 3; taken++) {
          const side = turnOf(sport, first, taken, series);
          const where = `${series} each, ${first} first, ${taken} taken`;
          const { board } = phone;
          expect(board.ask, where).toBe(`Next: ${NAMES[side]}`);
          const changes = taken > 0 && turnOf(sport, first, taken - 1, series) === side;
          expect(board.note, where).toBe(changes ? `${NAMES[side]} goes first now` : undefined);
          if (changes) seen.changes++;
          expect(board.rows.map((row) => row.marks.filter((mark) => mark === "next").length), where).toEqual(side === "home" ? [1, 0] : [0, 1]);
          expect(board.count, where).toBe(taken < 2 * series ? `Attempt ${Math.floor(taken / 2) + 1} of ${series}` : EXTRA[sport.module.key]);
          expect([board.taken, phone.bottom], where).toEqual([taken, [taken === 0 ? "other-first" : "(other-first)", "retake", "more"]]);
          // Every pair level, so it goes on.
          phone.press(taken % 4 < 2 ? "scored" : "missed");
          expect(phone.entry, where).toEqual({ by: by(side), scored: taken % 4 < 2 });
          seen.turns++;
        }
      }
    }
    console.info(`[period-phone-shootout] ${sport.module.key} turns: ${JSON.stringify(seen)}`);
    // In field hockey the order changes after each series, in ice hockey once.
    expect(seen).toEqual({ turns: 2 * (23 + 15), changes: 2 * 2 * (sport === FIELD ? 2 : 1) });
  });

  it("the keys keep their names from one attempt to the next: new ones would take no tap for a moment", () => {
    const phone = new Phone().press("first-home");
    for (let i = 0; i < 12; i++) expect(phone.press("scored").board.keys!.map(({ id }) => id)).toEqual(["scored", "missed"]);
  });
});

describe("the marks", () => {
  it.each([
    ["in the middle", "+ + - + -", "+--oo", "++>oo", ["1", "2"], "Attempt 3 of 5"],
    ["into sudden death", "+ + + - - + + + + + +", "++-++|>", "+-+++|+", ["4", "5"], "Sudden death"],
    ["the last two rounds after the line", "+ + + - - + + + + + + + - - + +", "++-++|-+", "+-+++|-+>", ["6", "6"], "Sudden death"],
    ["the same two rounds in both rows, also when one team is an attempt ahead", "+ + + - - + + + + + + + - - + + +", "++-++|+>", "+-+++|++", ["6", "7"], "Sudden death"],
  ])("%s", (_name, line, home, away, scores, count) => {
    const { board } = new Phone().theirs(line);
    // Eastfield opens the sixth round, so an odd number of attempts after five each is Eastfield's one ahead.
    expect(board.rows.map((row) => row.marks)).toEqual([marks(home), marks(away)]);
    expect([board.rows.map(({ score }) => score), board.count]).toEqual([scores, count]);
  });

  it("each row says how many of how many", () => {
    expect(new Phone().theirs("+ - + r").board.rows.map(({ says }) => says)).toEqual(["2 scored of 2", "0 scored of 1"]);
  });

  it("three each", () => {
    const { board } = new Phone({ cfg: THREE }).theirs("+");
    expect([board.count, board.rows.map((row) => row.marks)]).toEqual(["Attempt 1 of 3", [marks("+oo"), marks(">oo")]]);
  });

  it("the engine's config cannot leave out how many there are, so the board has no number of its own", () => {
    expect(() => periodCfg(FIELD.module, { shootout: {} })).toThrow();
    expect(() => periodCfg(FIELD.module, { shootout: { attempts: 0 } })).toThrow();
    expect(new Phone({ cfg: { ...(FIVE as object), shootout: { attempts: 1 } } }).board).toMatchObject({ count: "Attempt 1 of 1", rows: [{ marks: marks("o") }, { marks: marks("o") }] });
  });
});

// ---------------------------------------------------------------------------
// Retake
// ---------------------------------------------------------------------------

describe("Retake", () => {
  it("is for the team whose turn it is, and moves no mark, no count and no turn; the taker stays", () => {
    let checked = 0;
    for (const line of ["+", "+ -", "+ + - + + - + - - +"]) {
      const phone = new Phone().theirs(line).choose(9);
      const side = shootoutNextOf(FIELD.module, phone.state)!;
      const before = standing(phone);
      for (const time of ["once", "twice"]) {
        phone.press("retake");
        expect(phone.entry, time).toEqual({ by: by(side), scored: false, void: true, person: no(side, 9) });
        expect([standing(phone), phone.key("taker").label, phone.held], time).toEqual([before, called(side, 9), false]);
        checked++;
      }
      expect(phone.press("scored").entry).toEqual({ by: by(side), scored: true, person: no(side, 9) });
    }
    expect(checked).toBe(6);
  });

  it("without a taker names nobody", () => {
    expect(new Phone().theirs("+").press("retake").entry).toEqual({ by: "A", scored: false, void: true });
  });

  it("as the very first entry settles who goes first: Other team first is gone, and its place is empty", () => {
    const phone = new Phone().press("first-away").press("retake");
    expect([phone.board.ask, phone.board.count, phone.bottom, phone.board.taken]).toEqual(["Next: Eastfield", "Attempt 1 of 5", ["(other-first)", "retake", "more"], 0]);
    expect(shootoutNextOf(FIELD.module, phone.state), "for every other pad too").toBe("away");
  });

  it("rests with the keys over it, and nothing else in the row does", () => {
    const phone = new Phone().press("first-home");
    const rests = phone.spec.rows.flatMap(({ keys }) => keys.flatMap((key) => ("board" in key ? [[key.board.id, "rests" in key.board && key.board.rests]] : [])));
    expect(rests).toEqual([["other-first", false], ["retake", true]]);
  });
});

// ---------------------------------------------------------------------------
// Who takes it
// ---------------------------------------------------------------------------

describe("who takes it", () => {
  const FRESH = Array.from({ length: 13 }, (_, i) => String(i + 1));
  /** All thirteen, with these last. */
  const after = (...gone: readonly number[]) => [...FRESH.filter((shirt) => !gone.includes(Number(shirt))), ...gone.map((shirt) => `${shirt} Has taken one`)];

  it("the key asks, then says the player; it is a pick for this attempt only, and the bench is on the list", () => {
    const phone = new Phone().press("first-home");
    const { press, ...asks } = phone.key("taker");
    expect(asks).toEqual({ id: "taker", label: "Who is taking it?", note: "Optional", says: "Who is taking it? Optional" });
    expect(press).toEqual({ question: { id: "taker:0", title: "Who is taking it?", of: "Westbrook", slots: ["taker:0"], preselect: {} } });
    expect([phone.slot.required, phone.slot.personId, phone.takers]).toEqual([false, undefined, FRESH]);
    phone.choose(12);
    expect(phone.key("taker")).toMatchObject({ lead: "12", label: "Westbrook 12", note: "Change", says: "Who is taking it? #12 Westbrook 12. Change" });
    expect(phone.slot.personId).toBe(no("home", 12));
    phone.press("scored");
    expect([phone.key("taker").label, phone.press("missed").entry]).toEqual(["Who is taking it?", { by: "A", scored: false }]);
  });

  it("who has gone stands last and says so: three each, a retake and an attempt without a name add nobody", () => {
    const phone = new Phone().theirs("+4 +1 -9 -2 +2 +3");
    expect([phone.board.ask, phone.takers]).toEqual(["Next: Westbrook", after(2, 4, 9)]);
    expect(phone.theirs("r7").takers, "a retake").toEqual(after(2, 4, 9));
    phone.theirs("- -11");
    expect([phone.board.ask, phone.takers], "nobody was named").toEqual(["Next: Westbrook", after(2, 4, 9)]);
    expect([...takersGone(phone.view, "away")].sort()).toEqual([no("away", 1), no("away", 11), no("away", 2), no("away", 3)].sort());
  });

  it("after a whole series nobody has gone; then only those of the new one", () => {
    const level = "+1 +1 +2 +2 +3 +3 +4 +4";
    expect(new Phone().theirs(level).takers).toEqual(after(1, 2, 3, 4));
    const five = new Phone().theirs(`${level} +5 +5`);
    expect([five.board.ask, five.takers]).toEqual(["Next: Eastfield", FRESH]);
    expect(five.theirs("+7 +8").takers, "the sixth").toEqual(after(7));
    expect(new Phone({ cfg: THREE }).theirs("+1 +1 +2 +2 +3 +3").takers, "a series of three").toEqual(FRESH);
  });

  it("Undo takes the mark off again", () => {
    const phone = new Phone().theirs("+4 +1 -9 -2").undo().undo();
    expect([phone.board.ask, phone.takers]).toEqual(["Next: Westbrook", after(4)]);
  });

  // FIH Outdoor Tournament Regulations, Appendix 12, 16a: who gets a yellow during the shoot-out takes no further part in it. The pad says it and stops nobody.
  it("a player with a yellow card of the shoot-out says so by his name, before the attempt and after it; one of the match does not", () => {
    const yellow = (shirt: number, side: Side = "home"): Entry => ["hockey.suspension.start", { by: by(side), class: "yellow", person: no(side, shirt) }];
    const phone = new Phone({ before: [yellow(3)] }).press("first-home");
    expect(phone.takers, "given in the match").toEqual(FRESH);
    phone.record(...yellow(5)).record(...yellow(6, "away"));
    const tagged = FRESH.map((shirt) => (shirt === "5" ? "5 Has a yellow card" : shirt));
    expect(phone.takers).toEqual(tagged);
    phone.press("scored");
    expect(phone.question!.groups[0]!.rows.map(({ lead, note }) => [lead, note].filter(Boolean).join(" "))).toEqual(tagged);
    expect(phone.takers, "the other team's own").toEqual(FRESH.map((shirt) => (shirt === "6" ? "6 Has a yellow card" : shirt)));
    // Taken back, it says nothing any more. A green one says nothing at all.
    const wrong = new Phone().press("first-home").record(...yellow(5));
    expect(wrong.takers).toEqual(tagged);
    expect(wrong.undo().record("hockey.suspension.start", { by: "H", class: "green", person: no("home", 5) }).takers).toEqual(FRESH);
  });

  // Appendix 12, 3: after a green or yellow he may take part, "even if the period ... has not been completed".
  it("a yellow card that was still running at the last whistle says nothing", () => {
    const phone = new Phone({ before: [...["Q2", "Q3", "Q4"].map((to): Entry => ["hockey.period.advance", { to }]), ["hockey.suspension.start", { by: "H", class: "yellow", person: no("home", 3), at: { period: "Q4", elapsed: 880 } }]] });
    expect(phone.press("first-home").takers).toEqual(FRESH);
  });

  it("a yellow card that somebody else is said to serve, as the pad from 768 up can say: only the player who got it takes no further part", () => {
    const phone = new Phone().press("first-home").record("hockey.suspension.start", { by: "H", class: "yellow", person: no("home", 5), servedBy: no("home", 6) });
    expect(phone.takers).toEqual(FRESH.map((shirt) => (shirt === "5" ? "5 Has a yellow card" : shirt)));
  });

  it("who has gone and then got a yellow says the card, which matters more, and still stands last", () => {
    const phone = new Phone().theirs("+4 +1").record("hockey.suspension.start", { by: "H", class: "yellow", person: no("home", 4) });
    expect(phone.takers).toEqual([...FRESH.filter((shirt) => shirt !== "4"), "4 Has a yellow card"]);
  });

  it("a player with a red card is not on it, and one picked before he got it is picked no more", () => {
    const phone = new Phone({ before: [["hockey.suspension.start", { by: "H", class: "red", person: no("home", 9) }]] }).press("first-home");
    expect(phone.takers).toEqual(FRESH.filter((shirt) => shirt !== "9"));
    phone.choose(10).record("hockey.suspension.start", { by: "H", class: "red", person: no("home", 10) });
    expect([phone.key("taker").label, phone.press("scored").entry]).toEqual(["Who is taking it?", { by: "H", scored: true }]);
  });
});

// ---------------------------------------------------------------------------
// The panel of the pad from 768 up
// ---------------------------------------------------------------------------

describe("the panel about an attempt", () => {
  const kinds = (phone: Phone, payload?: Payload) => {
    const chips = phone.dock(payload)?.chips.map(({ id }) => id.split(":")[0]!) ?? [];
    return Object.fromEntries([...new Set(chips)].map((kind) => [kind, chips.filter((one) => one === kind).length]));
  };

  it("a player named on it leaves the goalkeeper to pick, and both are on the entry", () => {
    const phone = new Phone().theirs("+ -").press("scored");
    // The eleven and the bench: anybody of the team may take one.
    const all = { person: 13, void: 1, goalkeeper: 11 };
    expect(kinds(phone)).toEqual(all);
    const tap = (id: string, payload: Payload) => phone.dock(payload)!.chips.find((chip) => chip.id === id)!.mutate(payload) as Payload;
    const named = tap(`person:${no("home", 9)}`, phone.entry);
    expect(kinds(phone, named), "nobody picked him on a phone before it").toEqual(all);
    expect(tap(`goalkeeper:${no("away", 1)}`, named)).toEqual({ by: "H", scored: true, person: no("home", 9), goalkeeper: no("away", 1) });
  });

  it("is gone only for whoever was picked before the attempt: not for a name given on it, nor for one picked for an earlier one", () => {
    const phone = new Phone().press("first-home").choose(9).press("scored");
    expect(phone.dock()).toBeNull();
    expect(phone.dock({ by: "H", scored: true, person: no("home", 10) })).not.toBeNull();
    phone.press("missed").press("scored");
    expect(phone.dock({ by: "H", scored: true, person: no("home", 9) }), "two attempts later").not.toBeNull();
  });

  it("the picks are kept from attempt to attempt, over the end of the shoot-out and back, and nowhere else", () => {
    let checked = 0;
    for (const sport of [FIELD, ICE]) {
      const keeps = makePeriodSkin(sport.spec)(t).contextOverridesSurvive!;
      const phone = new Phone({ sport });
      const open = phone.state;
      const one = phone.theirs("+").state;
      const over = phone.theirs("- + - + -").state;
      expect(over.phase).toBe("done");
      const play = foldMatch(sport.module as never, phone.cfg as never, teams(sport, phone.cfg), [makeEnvelope(0, { type: "core.start", payload: {} })]);
      expect([keeps(open, one), keeps(one, open), keeps(one, over), keeps(over, one)]).toEqual([true, true, true, true]);
      expect([keeps(play, open), keeps(open, play), keeps(play, play)]).toEqual([false, false, false]);
      checked++;
    }
    expect(checked).toBe(2);
  });
});

// ---------------------------------------------------------------------------
// The end, and back
// ---------------------------------------------------------------------------

describe("the result", () => {
  it.each([
    ["Westbrook", "+ - + - + -", ["3", "0"], "Westbrook won 3–0 in the shoot-out"],
    ["Westbrook, with an attempt left", "+ + + - + - +", ["4", "1"], "Westbrook won 4–1 in the shoot-out"],
    ["Eastfield, its attempts first", "- + + + - + -", ["1", "3"], "Eastfield won 3–1 in the shoot-out"],
  ])("%s: the winner's attempts first, and the match score stays level", (_name, line, scores, result) => {
    const { board, spec } = new Phone({ before: [["hockey.goal", { by: "H", kind: "fg" }], ["hockey.goal", { by: "A", kind: "fg" }]] }).theirs(line);
    expect([spec.result, board.rows.map(({ score }) => score), board.title]).toEqual([result, scores, "Shoot-out, match score 1–1"]);
    expect([board.count, board.ask, board.note, board.taker, board.keys, board.rest, spec.rows]).toEqual([null, "", undefined, null, null, false, []]);
    expect([spec.more, spec.sheets!(undefined), spec.context]).toEqual([[], {}, undefined]);
    expect(board.rows.flatMap((row) => row.marks).filter((mark) => mark === "next")).toEqual([]);
  });

  it("won 3–2 with the last attempt, and lost by it", () => {
    const won = new Phone().theirs("+ + + + + - - - -").theirs("-");
    expect([won.phase, won.spec.result, won.board.rows.map(({ score }) => score)]).toEqual(["done", "Westbrook won 3–2 in the shoot-out", ["3", "2"]]);
    expect(new Phone().theirs("+ + + + - + - - -").spec.result).toBe("Eastfield won 3–2 in the shoot-out");
  });

  it("in sudden death: the first series, and after the line the last two rounds, on the result too", () => {
    const { board, spec } = new Phone().theirs("+ + + - - + + + + + + + - - + -");
    expect([spec.result, board.count, board.rows.map(({ score }) => score)]).toEqual(["Eastfield won 6–5 in the shoot-out", null, ["5", "6"]]);
    expect(drawn({ board } as Phone)).toEqual([marks("++-++|--"), marks("+-+++|-+")]);
  });

  it("whoever the list names, from the bench too, the attempt is complete", () => {
    const of = () => new Phone().press("first-home").press("scored");
    const complete = (phone: Phone, payload: Payload) => !isPartialDockAnswer(makePeriodSkin(phone.sport.spec)(t), "hockey.shootout.attempt", payload, phone.view);
    const rows = of().question!.groups.flatMap((group) => group.rows);
    expect(rows).toHaveLength(13);
    expect(complete(of(), of().entry), "nobody named yet").toBe(false);
    for (const { label, answer } of rows) {
      const phone = of();
      expect(complete(phone, answer(phone.entry)), label).toBe(true);
    }
  });

  it("the deciding attempt without a taker: the result is there at once, and Add detail still opens the list", () => {
    const phone = new Phone().theirs("-1 +1 -2 +2 -3").press("scored");
    expect([phone.phase, phone.spec.result, phone.spec.rows, phone.held]).toEqual(["done", "Eastfield won 3–0 in the shoot-out", [], true]);
    expect(phone.question).toMatchObject({ title: "Who took it?", note: "Scored, Eastfield", onRequest: true });
    const rows = phone.question!.groups.flatMap((group) => group.rows);
    expect(rows.map(({ lead, note }) => [lead, note].filter(Boolean).join(" ")).slice(-3)).toEqual(["13", "1 Has taken one", "2 Has taken one"]);
    expect(rows).toHaveLength(13);
    const named = rows.find(({ lead }) => lead === "3")!.answer(phone.entry);
    // Left open or answered late, the attempt counts already. Answered, it is taken back and recorded again with the name.
    phone.undo().record("hockey.shootout.attempt", named);
    expect([phone.phase, phone.spec.result, phone.spec.last]).toEqual(["done", "Eastfield won 3–0 in the shoot-out", "Scored · Eastfield · #3 Eastfield 3"]);
  });

  it("abandoned in the middle: its attempts, no keys, and the words every sport has for it", () => {
    const { board, spec } = new Phone().theirs("+ - +").record("core.abandon", { reason: "floodlight failure" });
    expect([board.keys, board.taker, spec.rows, board.rows.map((row) => row.marks)]).toEqual([null, null, [], [marks("++ooo"), marks("-oooo")]]);
    expect(spec.result).toMatch(/^This match was abandoned\./);
  });
});

describe("Undo", () => {
  it("of an attempt: the same team and the same taker again", () => {
    const phone = new Phone().press("first-home").press("scored").choose(7);
    const before = standing(phone);
    phone.press("missed").undo();
    expect([standing(phone), phone.key("taker").label]).toEqual([before, "Eastfield 7"]);
    expect(phone.press("missed").entry).toEqual({ by: "A", scored: false, person: no("away", 7) });
  });

  it("of the first: who goes first is kept, and can be changed again", () => {
    const phone = new Phone().press("first-away").choose(9).press("scored").undo();
    expect([phone.board.ask, phone.key("taker").label, phone.bottom]).toEqual(["Next: Eastfield", "Eastfield 9", ["other-first", "retake", "more"]]);
  });

  it("of the deciding one: the board is back, with its taker", () => {
    const phone = new Phone().theirs("- + - + -").choose(9);
    const before = [standing(phone), phone.bottom];
    phone.press("scored");
    expect(phone.phase).toBe("done");
    phone.undo();
    expect([standing(phone), phone.bottom]).toEqual(before);
    expect(phone.press("missed").entry).toEqual({ by: "A", scored: false, person: no("away", 9) });
  });

  it("of the whistle before it: this board is gone, and what was picked on it too", () => {
    const phone = new Phone().press("first-away").undo();
    expect([phone.phase, makePeriodPhone(hockeySpec, hockeyPhoneFacts).board(phone.view, t)!.board.kind]).toEqual(["Q4", "clock"]);
    expect(phone.record("hockey.period.advance", { to: "FT" }).board.ask).toBe("Which team goes first?");
  });
});

// ---------------------------------------------------------------------------
// More
// ---------------------------------------------------------------------------

describe("More", () => {
  const CARDS = ["Card | Westbrook", "Card | Eastfield"];
  const SWAPS = ["Substitution | Westbrook", "Substitution | Eastfield"];
  const given = (side: Side, classKey: string, shirt: number): Entry => ["hockey.suspension.start", { by: by(side), class: classKey, person: no(side, shirt) }];

  it("a card, a card that can be ended, a substitution, each with its team, and nothing of the pad's own left over; before the first attempt and after it", () => {
    const phone = new Phone({ before: [given("away", "yellow", 7)] });
    const rows = [...CARDS, "End a card early | Yellow card, #7 Eastfield 7, Eastfield", ...SWAPS];
    expect(phone.more).toEqual(rows);
    expect(phone.theirs("+").more).toEqual(rows);
  });

  it("by the recording level: a card from 1, a substitution from 2; with nothing in it its place is empty", () => {
    const rows = BANDS.map((band) => new Phone({ band, before: [given("away", "green", 7)] }).press("first-home"));
    const end = "End a card early | Green card, #7 Eastfield 7, Eastfield";
    expect(rows.map((phone) => phone.more)).toEqual([[], [...CARDS, end], [...CARDS, end, ...SWAPS], [...CARDS, end, ...SWAPS]]);
    expect(rows.map((phone) => phone.bottom.at(-1))).toEqual(["(more)", "more", "more", "more"]);
  });

  it("a card with a time is over here, one from the match and one given here; a red has no row; one without a time is there until it is ended", () => {
    const at = { period: "Q4", elapsed: 890 };
    const timed: Entry = ["hockey.suspension.start", { by: "H", class: "yellow", person: no("home", 4), at }];
    const phone = new Phone({ before: [["hockey.period.advance", { to: "Q2" }], ["hockey.period.advance", { to: "Q3" }], ["hockey.period.advance", { to: "Q4" }], timed, given("home", "red", 5), given("away", "green", 7)] });
    const ends = () => phone.more.filter((row) => row.startsWith("End"));
    expect(ends()).toEqual(["End a card early | Green card, #7 Eastfield 7, Eastfield"]);
    phone.row("card-home", "yellow", no("home", 9));
    expect(phone.entry).toEqual({ by: "H", class: "yellow", person: no("home", 9), at: { period: "SHOOTOUT", elapsed: 0 } });
    expect(ends(), "given here").toHaveLength(1);
    phone.row(phone.spec.more!.find(({ label }) => label === "End a card early")!.id);
    expect(phone.entry).toEqual({ by: "A", class: "green", person: no("away", 7) });
    expect(ends()).toEqual([]);
  });

  it("every row at every level is one the engine takes, before the first attempt and after it, and the turn stays where it was", () => {
    let taken = 0;
    for (const band of BANDS) {
      for (const line of ["", "+ -4 +"]) {
        const at = () => new Phone({ band, before: [given("away", "green", 7), given("home", "yellow", 3)] }).theirs(line);
        const turn = standing(at());
        for (const { id } of at().spec.more!) {
          const side: Side = id.endsWith("home") ? "home" : "away";
          const named = band >= 2 ? [no(side, 9)] : [];
          const cards = ["green", "yellow", "red"].map((classKey) => [classKey, ...named]);
          for (const answers of id.startsWith("card") ? cards : id.startsWith("swap") ? [[no(side, 9), no(side, 12)]] : [[]]) {
            const phone = at().row(id, ...answers);
            expect(standing(phone), `level ${band}, ${id} ${answers.join(" ")}`).toEqual(turn);
            taken++;
          }
        }
      }
    }
    console.info(`[period-phone-shootout] rows of More tapped: ${taken}`);
    // Level 1: two teams with three cards, and two cards to end. Levels 2 and 3: two substitutions more. Each before and after.
    expect(taken).toBe(2 * (6 + 2 + 2 * (6 + 2 + 2)));
  });
});

// ---------------------------------------------------------------------------
// A whole shoot-out, by chance
// ---------------------------------------------------------------------------

/** What the pad says once a team has won, from the goals before and the attempts. */
const WON: Readonly<Record<string, (won: Side, attempts: string) => readonly [string, string | undefined, string]>> = {
  hockey: (won, attempts) => [`${NAMES[won]} won ${attempts} in the shoot-out`, undefined, "0–0"],
  // The winner gets one goal for all of it (IIHF, Rule 84).
  icehockey: (won, attempts) => [`${NAMES[won]} won 1–0 after the shoot-out`, `Shoot-out ${attempts}`, won === "home" ? "1–0" : "0–1"],
};

it.each(BOTH)("%s: whole shoot-outs with retakes, takers and Undo, five and three each: the board has the count, the score, the turn and the winner of a sheet of paper", (_name, sport) => {
  const seen = { matches: 0, looks: 0, retakes: 0, undone: 0, sudden: 0, wonBySecond: 0 };
  const random = mulberry32(20271227);
  const chance = (one: number) => random() < one;
  for (let match = 0; match < 60; match++) {
    const series = match % 2 === 0 ? 5 : 3;
    const first = SIDES[match % 4 < 2 ? 0 : 1];
    const phone = new Phone({ sport, cfg: cfgOf(sport, series) }).press(`first-${first}`);
    const players = lineupsFor(sport.module, phone.cfg).home.slots.length;
    /** The sheet of paper: what each attempt was, without the retakes. */
    let paper: { side: Side; scored: boolean }[] = [];
    const undos: { side: Side; scored: boolean }[][] = [];
    const of = (side: Side) => paper.filter((one) => one.side === side);
    const goals = (side: Side) => of(side).filter(({ scored }) => scored).length;
    const left = (side: Side) => (of(side).length < series ? series - of(side).length : Math.max(0, of(other(side)).length - of(side).length));
    const winner = () => SIDES.find((side) => goals(side) > goals(other(side)) + left(other(side))) ?? null;
    for (let step = 0; step < 60; step++) {
      const { board, spec } = phone;
      const where = `match ${match}, step ${step}`;
      const won = winner();
      expect([board.rows.map(({ score }) => Number(score)), board.taken], where).toEqual([SIDES.map(goals), paper.length]);
      const [result, note, score] = won === null ? [null, undefined, "0–0"] : WON[sport.module.key]!(won, `${goals(won)}–${goals(other(won))}`);
      expect([spec.result, spec.resultNote, board.title], where).toEqual([result, note, `Shoot-out, match score ${score}`]);
      seen.looks++;
      if (won !== null) {
        // The deciding attempt taken back once in a while, and played again.
        if (undos.length === 0 || chance(0.7)) {
          if (won !== first) seen.wonBySecond++;
          break;
        }
        phone.undo();
        paper = undos.pop()!;
        seen.undone++;
        continue;
      }
      const side = turnOf(sport, first, paper.length, series);
      expect(board.ask, where).toBe(`Next: ${NAMES[side]}`);
      if (of(side).length >= series) seen.sudden++;
      if (undos.length > 0 && chance(0.1)) {
        phone.undo();
        paper = undos.pop()!;
        seen.undone++;
        continue;
      }
      if (chance(0.3)) phone.choose(1 + Math.floor(random() * players));
      undos.push([...paper]);
      if (chance(0.15)) {
        phone.press("retake");
        seen.retakes++;
        continue;
      }
      const scored = chance(0.6);
      phone.press(scored ? "scored" : "missed");
      paper.push({ side, scored });
    }
    seen.matches++;
  }
  console.info(`[period-phone-shootout] by chance, ${sport.module.key}: ${JSON.stringify(seen)}`);
  expect(seen.matches).toBe(60);
  expect(Object.entries(seen).filter(([, count]) => count < 10)).toEqual([]);
}, 120_000);

// ---------------------------------------------------------------------------
// Ice hockey
// ---------------------------------------------------------------------------

describe("ice hockey", () => {
  const scored = (by: "H" | "A"): Entry => ["icehockey.goal", { by }];
  const TWO_ALL = [scored("H"), scored("H"), scored("A"), scored("A")];
  const ice = (match: Match = {}) => new Phone({ sport: ICE, before: TWO_ALL, ...match });
  const PEOPLE = teams(ICE, cfgOf(ICE, 5));
  const id = (side: Side, shirt: number) => PEOPLE[side].slots[shirt - 1]!.personId;
  const given = (side: Side, classKey: string, shirt: number, elapsed?: number): Entry => [
    "icehockey.suspension.start",
    { by: by(side), class: classKey, person: id(side, shirt), ...(elapsed === undefined ? {} : { at: { period: "P3", elapsed } }) },
  ];

  it("asks which team goes first, over the score of the match", () => {
    const { board, bottom } = ice();
    expect([board.title, board.count, board.ask, board.keys!.map(({ label }) => label), bottom]).toEqual([
      "Shoot-out, match score 2–2",
      "Attempt 1 of 5",
      "Which team goes first?",
      ["Westbrook", "Eastfield"],
      ["(other-first)", "(retake)", "more"],
    ]);
  });

  it("level after five each: Extra attempts, the team that shot second opens every pair, and it is said once", () => {
    const phone = ice().theirs("+ + + + + + + + + +");
    const said: (string | undefined)[] = [];
    for (let i = 0; i < 6; i++) {
      expect([phone.board.ask, phone.board.count]).toEqual([`Next: ${i % 2 === 0 ? "Eastfield" : "Westbrook"}`, "Extra attempts"]);
      said.push(phone.board.note);
      phone.press("scored");
      expect(phone.entry).toEqual({ by: i % 2 === 0 ? "A" : "H", scored: true });
    }
    expect(said).toEqual(["Eastfield goes first now", undefined, undefined, undefined, undefined, undefined]);
  });

  it("who has gone says so, until the team has had its series", () => {
    const phone = ice().theirs("+2 +2 -3 -3 +4 +4 -5 -5");
    expect(phone.takers.slice(-4)).toEqual(["2 Has shot", "3 Has shot", "4 Has shot", "5 Has shot"]);
    expect(phone.takers).toHaveLength(8);
    phone.press("scored").press("scored");
    expect(phone.takers.filter((one) => one.includes("Has shot"))).toEqual([]);
  });

  it.each([
    ["home", "+ - + + - - - - -", "-", "Westbrook won 3–2 after the shoot-out", "3–2"],
    ["away", "+ + - - - - - - -", "+", "Eastfield won 3–2 after the shoot-out", "2–3"],
  ])("won by the %s team: no attempt is a goal before the last one, and then the winner has one more", (_side, line, last, result, score) => {
    const phone = ice();
    let checked = 0;
    for (const attempt of line.split(" ")) {
      phone.theirs(attempt);
      expect([phone.board.title, phone.spec.result, phone.spec.resultNote], `${checked + 1} taken`).toEqual(["Shoot-out, match score 2–2", null, undefined]);
      checked++;
    }
    expect(checked).toBe(9);
    const before = [standing(phone), phone.bottom];
    phone.theirs(last);
    expect([phone.phase, phone.spec.result, phone.spec.resultNote, phone.board.title]).toEqual(["done", result, "Shoot-out 2–1", `Shoot-out, match score ${score}`]);
    expect([phone.board.keys, phone.spec.rows, phone.spec.more]).toEqual([null, [], []]);
    phone.undo();
    expect([phone.board.title, phone.spec.result, standing(phone), phone.bottom], "the last one taken back").toEqual(["Shoot-out, match score 2–2", null, ...before]);
  });

  it("abandoned in the middle: nobody won it, and the score is the one of the match", () => {
    const { spec, board } = ice().theirs("+ - +").record("core.abandon", { reason: "floodlight failure" });
    expect([spec.result, spec.resultNote, board.title]).toEqual([expect.stringMatching(/^This match was abandoned\./), undefined, "Shoot-out, match score 2–2"]);
  });

  it("More has the penalties and what ends one early, no line change and nobody injured, before the first attempt and after it", () => {
    const phone = ice({ before: [...TWO_ALL, ["icehockey.period.advance", { to: "P2" }], ["icehockey.period.advance", { to: "P3" }], given("home", "misconduct", 5)] });
    const rows = ["Penalty | Westbrook", "Penalty | Eastfield", "End early: #5 Westbrook 5 | Misconduct, Westbrook"];
    expect(phone.more).toEqual(rows);
    expect(phone.theirs("+").more).toEqual(rows);
    phone.row(phone.spec.more!.at(-1)!.id);
    expect([phone.entry, phone.more]).toEqual([{ by: "H", class: "misconduct", person: id("home", 5) }, rows.slice(0, 2)]);
  });

  it("no penalty of the match with a time is left at the last whistle, as in the engine; one for the rest of the match has no row, and its player is no taker", () => {
    const late = [given("away", "misconduct", 3, 1190), given("home", "minor", 4, 1195), given("away", "game_misconduct", 5, 1195)];
    const phone = ice({ before: [...TWO_ALL, ["icehockey.period.advance", { to: "P2" }], ["icehockey.period.advance", { to: "P3" }], ...late] });
    expect(phone.more).toEqual(["Penalty | Westbrook", "Penalty | Eastfield"]);
    expect(phone.press("first-away").takers).toEqual(["1", "2", "3 May not shoot", "4", "6", "7", "8"]);
  });

  // IIHF Official Rule Book, 84.4 (III): a skater "whose penalty had not been completed when the Overtime period ended is not eligible to be one of the Players
  // selected to take the shots". The same goes for "Players serving penalties assessed during" the shoot-out. The pad says it and stops nobody.
  describe("a skater who may not shoot", () => {
    /** Overtime has five minutes. */
    const TO_OVERTIME: readonly Entry[] = [...TWO_ALL, ...["P2", "P3", "FT"].map((to): Entry => ["icehockey.period.advance", { to }])];
    const TO_THIRD = TO_OVERTIME.slice(0, -1);
    const at = (period: string, elapsed: number) => ({ at: { period, elapsed } });
    const penalty = (side: Side, classKey: string, shirt: number | null, more: Payload = {}): Entry => [
      "icehockey.suspension.start",
      { by: by(side), class: classKey, ...(shirt === null ? {} : { person: id(side, shirt) }), ...more },
    ];
    /** Who has the tag, by shirt, on the list of the team that goes first. */
    const outOf = (phone: Phone, side: Side = "home") =>
      phone.press(`first-${side}`).takers.flatMap((one) => (one.endsWith(" May not shoot") ? [Number(one.split(" ")[0])] : []));

    it("his penalty was running when overtime ended: he keeps his place with a tag that says so, and can be picked", () => {
      const phone = ice({ before: [...TO_OVERTIME, penalty("home", "minor", 3, at("OT", 200)), penalty("away", "minor", 4, at("OT", 210))] }).press("first-home");
      expect(phone.takers).toEqual(["1", "2", "3 May not shoot", "4", "5", "6", "7", "8"]);
      phone.choose(3).press("missed");
      expect(phone.entry).toEqual({ by: "H", scored: false, person: id("home", 3) });
      expect(phone.takers, "the other team's own").toEqual(["1", "2", "3", "4 May not shoot", "5", "6", "7", "8"]);
      // Without a taker: the list after the attempt says it too.
      phone.press("missed");
      expect(phone.question!.groups[0]!.rows.map(({ lead, note }) => [lead, note].filter(Boolean).join(" "))).toEqual(["1", "2", "3", "4 May not shoot", "5", "6", "7", "8"]);
      expect(phone.takers.at(-1), "and over that he has gone").toBe("3 May not shoot");
    });

    it.each<[name: string, before: readonly Entry[], out: readonly number[]]>([
      ["over in the last second of overtime", [...TO_OVERTIME, penalty("home", "minor", 3, at("OT", 180))], []],
      ["one second more", [...TO_OVERTIME, penalty("home", "minor", 3, at("OT", 181))], [3]],
      ["from the third period, served in overtime", [...TO_THIRD, penalty("home", "major", 3, at("P3", 1200))], []],
      ["from the third period, longer than overtime", [...TO_THIRD, penalty("home", "misconduct", 3, at("P3", 1100))], [3]],
      ["overtime was ended on the clock before its time, and the penalty is over in what was left of it", [...TO_OVERTIME, penalty("home", "minor", 3, at("OT", 100)), ["icehockey.period.advance", { to: "FT", ...at("OT", 150) }]], []],
      ["the clock ran on past the end of overtime", [...TO_OVERTIME, penalty("home", "minor", 3, at("OT", 185)), ["icehockey.period.advance", { to: "FT", ...at("OT", 330) }]], [3]],
      ["ended early by the scorer", [...TO_OVERTIME, penalty("home", "minor", 3, at("OT", 200)), ["icehockey.suspension.end", { by: "H", class: "minor", person: id("home", 3), ...at("OT", 210) }]], []],
      ["with no time, so nobody can say", [...TO_OVERTIME, penalty("home", "minor", 3)], []],
      ["one for his team, which he serves", [...TO_OVERTIME, penalty("home", "bench_minor", null, { servedBy: id("home", 5), ...at("OT", 200) })], [5]],
      ["the goalkeeper's is served by another, and he is no skater", [...TO_OVERTIME, penalty("home", "minor", 1, { servedBy: id("home", 5), ...at("OT", 200) })], [5]],
      ["a match penalty: its player is not on the list, and whoever serves it says so", [...TO_OVERTIME, penalty("home", "match", 3, { servedBy: id("home", 5), ...at("OT", 200) })], [5]],
    ])("%s", (_name, before, out) => {
      expect(outOf(ice({ before }))).toEqual(out);
    });

    it("a goal that ended his penalty ends it here as well: a shoot-out straight after the third period", () => {
      const cfg = { ...(cfgOf(ICE, 5) as object), overtime: null };
      const late = [penalty("home", "minor", 3, at("P3", 1150)), penalty("home", "minor", 4, at("P3", 1160))];
      const third = [["icehockey.period.advance", { to: "P2" }], ["icehockey.period.advance", { to: "P3" }]] as const;
      const levelled = (goals: readonly Entry[]) => outOf(new Phone({ sport: ICE, cfg, before: [["icehockey.goal", { by: "H" }], ...third, ...late, ...goals] }));
      expect(levelled([["icehockey.goal", { by: "A" }]]), "a goal without a time ends no penalty").toEqual([3, 4]);
      expect(levelled([["icehockey.goal", { by: "A", ...at("P3", 1170) }]])).toEqual([4]);
    });

    it.each(["minor", "major", "misconduct"])("a %s given in the shoot-out: whoever got it says so to the end of it", (classKey) => {
      const phone = ice().press("first-home").record(...penalty("home", classKey, 6, at("SHOOTOUT", 0)));
      const tagged = ["1", "2", "3", "4", "5", "6 May not shoot", "7", "8"];
      expect(phone.takers).toEqual(tagged);
      expect(phone.theirs("+ -").takers).toEqual(tagged);
      const wrong = ice().press("first-home").record(...penalty("home", classKey, 6, at("SHOOTOUT", 0)));
      expect(wrong.undo().takers, "taken back").not.toContain("6 May not shoot");
    });

    it("a misconduct of the shoot-out that the scorer has ended still says so", () => {
      const phone = ice().press("first-home").record(...penalty("home", "misconduct", 6, at("SHOOTOUT", 0)));
      expect(phone.row(phone.spec.more!.at(-1)!.id).takers[5]).toBe("6 May not shoot");
    });

    it("the penalty taken back, or the whistle taken back, his penalty ended and the whistle blown again: no tag", () => {
      const running = penalty("home", "minor", 3, at("OT", 200));
      expect(outOf(ice({ before: [...TO_OVERTIME, running, ["core.void", {}, "e-8"]] }))).toEqual([]);
      const phone = ice({ before: [...TO_OVERTIME, running] });
      expect(outOf(phone)).toEqual([3]);
      phone.undo();
      expect(phone.phase).toBe("OT");
      phone.record("icehockey.suspension.end", { by: "H", class: "minor", person: id("home", 3), ...at("OT", 210) }).record("icehockey.period.advance", { to: "FT" });
      expect(outOf(phone)).toEqual([]);
    });

    it("a pad that does not know the line-ups leaves out what it cannot work out", () => {
      const phone = ice({ before: [...TO_OVERTIME, penalty("home", "minor", 3, at("OT", 200))] }).press("first-home");
      const spec = makePeriodPhone(ICE.spec, ICE.facts).board({ ...phone.view, lineups: undefined }, t) as PeriodKicksSpec;
      expect(Object.values(spec.context!.slots[0]!.candidateMeta!).map(({ tag }) => tag)).toEqual(Array.from({ length: 8 }, () => undefined));
    });
  });

  it("a misconduct given here stays until it is ended", () => {
    const phone = ice().press("first-home").row("card-away", "misconduct");
    expect(phone.more.slice(2)).toEqual(["End early: Misconduct | Eastfield"]);
    expect(phone.row(phone.spec.more!.at(-1)!.id).more).toHaveLength(2);
  });

  it("a minor given here is asked about, is over at once, and changes neither the turn nor the rows of More", () => {
    const phone = ice().press("first-home");
    const [turn, rows] = [standing(phone), phone.more];
    phone.row("card-away", "minor");
    expect(phone.entry).toEqual({ by: "A", class: "minor", at: { period: "SHOOTOUT", elapsed: 0 } });
    expect(phone.question).toMatchObject({ title: "Who was penalised?", note: "Minor, Eastfield. The penalty is recorded." });
    expect([standing(phone), phone.more]).toEqual([turn, rows]);
  });

  it("by the recording level: with no penalty to give the place of More is empty", () => {
    expect(BANDS.map((band) => [ice({ band }).more, ice({ band }).bottom.at(-1)])).toEqual([[[], "(more)"], ...[1, 2, 3].map(() => [["Penalty | Westbrook", "Penalty | Eastfield"], "more"])]);
  });
});

it("the line over the rows holds the match score and which attempt it is, whole, on the narrowest phone in four languages", () => {
  const type = openFace(join(process.cwd(), "assets/fonts/Geist-Regular.ttf"), "Geist");
  let checked = 0;
  for (const [language, dictionary] of Object.entries({ en: uiEn, es: uiEs, fr: uiFr, nl: uiNl })) {
    const words: TFn = (key, vars) => {
      const text = lookup(dictionary as Dict, key);
      return typeof text === "string" ? interpolate(text, vars) : key;
    };
    for (const [name, { facts }] of BOTH) {
      const title = facts.words.shootoutScore("9–9", words);
      for (const count of [facts.words.extraAttempts(words), words("pad.phone.shootout.attemptOf", { n: 5, total: 5 })]) {
        // As football's is measured (phone/__tests__/kicks-board.test.tsx): 13 px on 320 less 8 at each side, 14 px on 360 less 12, and 8 between the two.
        for (const [size, room] of [[13, 320 - 2 * 8 - 8], [14, 360 - 2 * 12 - 8]] as const) {
          expect(textWidth(type, title, size) + textWidth(type, count, size), `${language}, ${name}: ${title} ${count}`).toBeLessThanOrEqual(room);
          checked++;
        }
      }
    }
  }
  expect(checked).toBe(4 * 2 * 2 * 2);
});

// ---------------------------------------------------------------------------
// What a board must never hold
// ---------------------------------------------------------------------------

it.each(BOTH)("%s: nothing a person reads, and no name of a key, has a player's id or a text without its words; no field is there without a value", (_name, sport) => {
  const empty = (value: unknown, path = ""): string[] =>
    value === undefined ? [path] : value !== null && typeof value === "object" ? Object.entries(value).flatMap(([key, inner]) => empty(inner, `${path}.${key}`)) : [];
  let checked = 0;
  for (const band of BANDS) {
    const phones = [new Phone({ sport, band }), new Phone({ sport, band }).press("first-home"), new Phone({ sport, band }).theirs("+4 -5 +"), new Phone({ sport, band }).theirs("+ - + - + -"), new Phone({ sport, band }).theirs("+ -").press("scored")];
    if (band >= 2) phones.push(new Phone({ sport, band }).press("first-home").choose(7), new Phone({ sport, band }).theirs("+ + - - + + - - + +").choose(7));
    for (const phone of phones) {
      const { spec } = phone;
      const rest = Object.fromEntries(Object.entries(spec).filter(([field]) => field !== "sheets" && field !== "context"));
      expect(empty(rest)).toEqual([]);
      // What a tap sends has to name the player, and so has the list he is picked from. What is drawn does not.
      const said = JSON.stringify(rest, (key, value) => (key === "press" ? undefined : value));
      expect(said).not.toMatch(/~|[{]\w+[}]|\bpad\.|\bfixture\./);
      const ids = [...phone.bottom, ...(phone.board.keys ?? []).map(({ id }) => id)];
      expect(new Set(ids).size).toBe(ids.length);
      checked++;
    }
  }
  expect(checked).toBe(4 * 5 + 2 * 2);
});
