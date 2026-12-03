// Groups 1-2 G6 — the MATCH SCREENS of the clock-and-goal and set designs (football, hockey, ice hockey; tennis, badminton, table tennis,
// volleyball), through each sport's REAL design (`designFor`, never a stand-in) over frames built from REAL ledgers
// (`_group1-frames.ts` / `_set-frames.ts`: the loader's own chain, every payload parsed by the module's schema and the write path's gate).
//
// Expected values come from the ENGINE (`rig.summary()` lines, `detail.periods` / `detail.sets`, the fold's outcome), the DICTIONARIES' own
// words and the script a test wrote (the shoot-out's tally, the goal's minute) — never from what the design draws. Every sweep reports its
// count, and zero checked is a failure. The first-paint render is the server's (`renderToStaticMarkup`): the Result ladder's MEASURED rungs
// (R59 c) are a browser fact (no layout in node) and are settled by `result-lines.test.ts` (the rule) + the captures; here the markup proves
// the ladder's box, its probe and its first rung are drawn.
import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { walkToDecision } from "@/server/overlay/gallery-snapshots";
import { AWAY, HOME, newLedger, type LedgerRig } from "@/server/overlay/__tests__/_ledgers";
import { designFor } from "../../index";
import type { OverlayFrame } from "../../types";
import { SPORTS, VARIANT, started } from "../../clock-goal/__tests__/_break-frames";
import { SIDES, dictOf, group1Frame, msgOf } from "../../clock-goal/__tests__/_group1-frames";
import { decidedByShootout } from "../../clock-goal/__tests__/_shootout-rigs";
import { SET_SPORTS, setFrame, startedLedger, uiMsgOf, winMatch, winSet, points } from "../../set/__tests__/_set-frames";
import { englishRunsIn, forbiddenIn } from "../../clock-goal/__tests__/_english-runs";
import type { ClockGoalSport } from "../../clock-goal/clock-goal-design";

const LOCALES = ["en", "es", "fr", "nl"] as const;
const ALL = [...SPORTS, ...SET_SPORTS] as const;
type Sport = (typeof ALL)[number];

const decode = (s: string): string => s.replaceAll("&#x27;", "'").replaceAll("&quot;", '"').replaceAll("&lt;", "<").replaceAll("&gt;", ">").replaceAll("&amp;", "&");
const draw = (frame: OverlayFrame): string => renderToStaticMarkup(createElement(designFor(frame.sportKey).Component, { frame }));
const countOf = (html: string, id: string): number => (html.match(new RegExp(`data-testid="${id}"`, "g")) ?? []).length;
const textsOf = (html: string, id: string): string[] =>
  [...html.matchAll(new RegExp(`<(\\w+)[^>]*data-testid="${id}"[^>]*>([\\s\\S]*?)</\\1>`, "g"))].map((m) => decode(m[2]!.replace(/<[^>]*>/g, "")));
const fill = (template: string, vars: Record<string, string | number>): string => Object.entries(vars).reduce((s, [k, v]) => s.replaceAll(`{${k}}`, String(v)), template);
const isSet = (sport: string): boolean => (SET_SPORTS as readonly string[]).includes(sport);

/** A frame the core would build for `scene`/`card`, over `base` (the core's `sceneFor` is its own suite's; this draws what it decided). */
const withScene = (base: OverlayFrame, scene: OverlayFrame["scene"], over: Partial<OverlayFrame> = {}): OverlayFrame => ({ ...base, scene, ...over });
const RESULT = { scene: null, card: "result" } as const; // the page card layer (phone, browser): a decided match, no scene
const FINAL = { scene: "final", card: "result" } as const;

/** A match decided by PLAY: set sports win a whole match (the engine's own bestOf); the clock sports walk the module's own generator
 *  to a regulation win. Returns the rig and its frame. */
function decided(sport: Sport, opts: { winner?: 0 | 1 } = {}): { rig: LedgerRig; frame: OverlayFrame } {
  if (isSet(sport)) {
    const rig = startedLedger(sport as (typeof SET_SPORTS)[number]);
    winMatch(rig, opts.winner ?? 1);
    return { rig, frame: setFrame(rig, { status: "finalized" }) };
  }
  const s = sport as ClockGoalSport;
  for (let seed = 1; seed <= 40; seed++) {
    const probe = newLedger(s, { variant: VARIANT[s] });
    const rig = newLedger(s, { variant: VARIANT[s] });
    for (const ev of walkToDecision(s, probe.module, probe.cfg, probe.lineups, seed)) rig.add(ev.type, ev.payload);
    const o = rig.fold().outcome as { kind?: string; winner?: string; method?: string } | null;
    if (o?.kind !== "win" || (o.method !== undefined && o.method !== "regulation")) continue;
    if (opts.winner !== undefined && (o.winner === HOME ? 0 : 1) !== opts.winner) continue;
    return { rig, frame: group1Frame(rig, { status: "decided" }) };
  }
  throw new Error(`premise: no regulation win within 40 seeds for ${s}`);
}
/** A match with `core.start` and nothing else: `scoringStarted` is false on its wire (a `<sport>.*` event - a clock start included - counts as play, `playStartedOf`). */
function preStartRig(sport: Sport): LedgerRig {
  if (isSet(sport)) return startedLedger(sport as (typeof SET_SPORTS)[number]);
  const rig = newLedger(sport, { variant: VARIANT[sport as ClockGoalSport] });
  rig.add("core.start", {});
  return rig;
}
const lines = (rig: LedgerRig): [string, string] => {
  const [a, b] = rig.summary().perSide.map((p) => p.line);
  return [a!, b!];
};
const winnerOfRig = (rig: LedgerRig): 0 | 1 => ((rig.fold().outcome as { winner?: string }).winner === HOME ? 0 : 1);

describe("every sport draws ONE card, alone on its own plate (R20, R53)", () => {
  it("each scene card x sport: exactly one plate carrying data-cover=card, the sport's own key; nothing drawn without a card", () => {
    let checked = 0;
    for (const sport of ALL) {
      const { frame } = decided(sport);
      const upcoming = isSet(sport) ? setFrame(startedLedger(sport as (typeof SET_SPORTS)[number]), { status: "scheduled" }) : group1Frame(started(sport as ClockGoalSport), { status: "scheduled" });
      const cases: [string, OverlayFrame][] = [
        ["upcoming", withScene(upcoming, { scene: "starting", card: "upcoming" } as never, { reconnectingFeed: "camera" })],
        ["result", withScene(frame, RESULT)],
        ["final (decided)", withScene(frame, FINAL)],
        ["ended (not over)", withScene(upcoming, { scene: "final", card: "ended" } as never)],
        ["reconnecting (camera)", withScene(frame, { scene: "reconnecting", card: "reconnecting" } as never, { reconnectingFeed: "camera" })],
      ];
      for (const [name, f] of cases) {
        const html = draw(f);
        expect(countOf(html, "gs-scene-card"), `${sport}/${name}: one plate`).toBe(1);
        expect(html, `${sport}/${name}: the plate covers only itself`).toMatch(/data-testid="gs-scene-card" data-cover="card"/);
        expect(html).toContain(`data-sport="${sport}"`);
        checked++;
      }
      const none = draw(withScene(frame, { scene: null, card: null } as never));
      expect(countOf(none, "gs-scene"), `${sport}: no card named -> none drawn`).toBe(0);
      checked++;
    }
    expect(checked).toBe(ALL.length * 6);
  });

  it("Reconnecting is the COMPOSITOR's (feed camera) card only: on the score feed (phone, browser) none is drawn - the core's stale marker says it (R63)", () => {
    let camera = 0;
    let score = 0;
    for (const sport of ALL) {
      const { frame } = decided(sport);
      const base = withScene(frame, { scene: "reconnecting", card: "reconnecting" } as never);
      const cam = draw({ ...base, reconnectingFeed: "camera" });
      expect(countOf(cam, "gs-scene-card"), `${sport}: camera`).toBe(1);
      expect(textsOf(cam, "gs-scene-line"), `${sport}: the ONE line, in the dictionary's words`).toEqual([msgOf("en")("overlay.scene.reconnecting.line")]);
      camera++;
      const phone = draw({ ...base, reconnectingFeed: "score" });
      expect(countOf(phone, "gs-scene-card"), `${sport}: score feed draws none`).toBe(0);
      score++;
    }
    expect([camera, score]).toEqual([ALL.length, ALL.length]);
  });
});

describe("Starting soon", () => {
  it("both sides by name (R37): a team in full over its code tile; a person initial + surname; the schedule named by the dictionary", () => {
    let checked = 0;
    for (const sport of ALL) {
      const rig = isSet(sport) ? startedLedger(sport as (typeof SET_SPORTS)[number]) : started(sport as ClockGoalSport);
      const base = isSet(sport) ? setFrame(rig, { status: "scheduled" }) : group1Frame(rig, { status: "scheduled" });
      const scheduledAtMs = Date.UTC(2026, 11, 5, 15, 30);
      const f = withScene({ ...base, live: { ...base.live, scheduledAtMs } }, { scene: "starting", card: "upcoming" } as never);
      const html = draw(f);
      expect(textsOf(html, "gs-scene-name"), `${sport}: teams in full`).toEqual(SIDES.map((s) => s.name));
      expect(textsOf(html, "gs-scene-code"), `${sport}: the box labels`).toEqual(f.model.sides.map((s) => s.short));
      expect(html, `${sport}: the countdown is the cricket one`).toContain("cx-count");
      checked++;

      const people = {
        ...f,
        model: {
          ...f.model,
          sides: [
            { ...f.model.sides[0], kind: "person" as const, name: "Nkechi Okonkwo", masked: false },
            { ...f.model.sides[1], kind: "pair" as const, name: "Ike Varga / Rory Penn", masked: false },
          ] as typeof f.model.sides,
        },
      };
      const ph = draw(people);
      expect(textsOf(ph, "gs-scene-name"), `${sport}: person + pair`).toEqual(["N. Okonkwo", "I. Varga / R. Penn"]);
      expect(ph, `${sport}: no raw full name`).not.toContain("Nkechi");
      checked++;
    }
    expect(checked).toBe(ALL.length * 2);
  });

  it("a masked person is drawn as the policy made it, never re-initialled (R22)", () => {
    const rig = startedLedger("badminton");
    const base = setFrame(rig, { status: "scheduled" });
    const f = withScene({ ...base, model: { ...base.model, sides: [{ ...base.model.sides[0], kind: "person" as const, name: "Kit M.", masked: true }, base.model.sides[1]] as typeof base.model.sides } }, { scene: "starting", card: "upcoming" } as never);
    expect(textsOf(draw(f), "gs-scene-name")[0]).toBe("Kit M.");
  });

  it("no start time known: the STARTING SOON word, no countdown; a cancelled fixture says so", () => {
    let checked = 0;
    for (const sport of ALL) {
      const rig = isSet(sport) ? startedLedger(sport as (typeof SET_SPORTS)[number]) : started(sport as ClockGoalSport);
      const base = isSet(sport) ? setFrame(rig, { status: "scheduled" }) : group1Frame(rig, { status: "scheduled" });
      const card = { scene: "starting", card: "upcoming" } as never;
      const html = draw(withScene({ ...base, live: { ...base.live, scheduledAtMs: undefined } }, card));
      expect(textsOf(html, "gs-scene-headline"), sport).toEqual([msgOf("en")("overlay.scene.startingSoon")]);
      expect(html).not.toContain("cx-count");
      const cancelled = draw(withScene({ ...base, live: { ...base.live, scheduledAtMs: undefined, status: "cancelled" } }, card));
      expect(textsOf(cancelled, "gs-scene-headline"), sport).toEqual([msgOf("en")("overlay.status.cancelled")]);
      checked++;
    }
    expect(checked).toBe(ALL.length);
  });
});

describe("Result — the sentence, in every locale", () => {
  it("every sport x locale: '<winner> win <score>' with the ENGINE's figures, the winner first (teams plural)", () => {
    let checked = 0;
    for (const sport of ALL) {
      const { rig, frame: en } = decided(sport);
      const w = winnerOfRig(rig);
      const [a, b] = lines(rig);
      const score = w === 0 ? `${a} – ${b}` : `${b} – ${a}`;
      for (const locale of LOCALES) {
        const frame = isSet(sport)
          ? setFrame(rig, { status: "finalized", msg: msgOf(locale), ui: uiMsgOf(locale) })
          : group1Frame(rig, { status: "decided", msg: msgOf(locale) });
        const html = draw(withScene(frame, RESULT));
        const expected = fill(dictOf(locale)["overlay.result.win"]!, { winner: SIDES[w].name, score });
        expect(textsOf(html, "gs-scene-sentence"), `${sport}/${locale}`).toEqual([expected]);
        expect(html).toContain('data-result-rung="1"');
        checked++;
      }
      expect(en.model.decided, `${sport}: premise`).toBe(true);
    }
    expect(checked).toBe(ALL.length * LOCALES.length);
  });

  it("a PERSON winner takes the singular verb; the card names the winner by R37", () => {
    const { frame } = decided("tennis", { winner: 0 });
    const f = { ...frame, model: { ...frame.model, sides: [{ ...frame.model.sides[0], kind: "person" as const, name: "Nkechi Okonkwo", masked: false }, frame.model.sides[1]] as typeof frame.model.sides } };
    const html = draw(withScene(f, RESULT));
    expect(textsOf(html, "gs-scene-sentence")[0]).toMatch(/^N\. Okonkwo wins /);
  });

  it("decided by the SHOOT-OUT: football and hockey name the shoot-out's TALLY (the official score is level), ice hockey the engine's credited 1 - 0; the method rides the same line while it fits", () => {
    let checked = 0;
    for (const sport of SPORTS) {
      const { rig, scored } = decidedByShootout(sport);
      const frame = withScene(group1Frame(rig, { status: "decided" }), RESULT);
      expect(frame.model.decided, `${sport}: premise`).toBe(true);
      const html = draw(frame);
      const winner = SIDES[0].name; // the script has HOME score every kick and AWAY miss every kick
      // The figures: the tally the SCRIPT wrote (football, hockey); ice hockey's official score is the engine's own line, "1 (3)" -> 1.
      const [hi, lo] = sport === "icehockey" ? lines(rig).map((l) => parseInt(l, 10)) : [scored.home, scored.away];
      expect(hi, `${sport}: premise - the winner's figure beats the loser's`).toBeGreaterThan(lo!);
      const key = sport === "football" ? "overlay.result.onPenalties" : "overlay.result.inShootout";
      const sentence = fill(msgOf("en")("overlay.result.win"), { winner, score: `${hi} – ${lo}` });
      expect(textsOf(html, "gs-scene-sentence"), sport).toEqual([`${sentence} ${msgOf("en")(key)}`]);
      checked++;
    }
    expect(checked).toBe(SPORTS.length);
  });

  it("a set sport's second line is its UNIT line: 'in sets' (tennis, volleyball) or 'in games' (badminton, table tennis)", () => {
    const words = { tennis: "overlay.result.inSets", volleyball: "overlay.result.inSets", badminton: "overlay.result.inGames", tabletennis: "overlay.result.inGames" } as const;
    let checked = 0;
    for (const sport of SET_SPORTS) {
      const html = draw(withScene(decided(sport).frame, RESULT));
      expect(textsOf(html, "gs-scene-unit"), sport).toEqual([msgOf("en")(words[sport])]);
      checked++;
    }
    expect(checked).toBe(SET_SPORTS.length);
  });
});

describe("Group 1 Result — sides, period cells, scorer row (R59 a)", () => {
  it("the side rows carry the engine's lines, the winner's marked; the period cells are the engine's `detail.periods`, in its order", () => {
    let checked = 0;
    for (const sport of SPORTS) {
      const { rig, frame } = decided(sport);
      const html = draw(withScene(frame, RESULT));
      const [a, b] = lines(rig);
      expect(textsOf(html, "gs-scene-figure"), sport).toEqual([a, b]);
      const w = winnerOfRig(rig);
      expect([...html.matchAll(/data-testid="gs-scene-side" data-side="(\d)" data-led="(\w+)"/g)].map((m) => `${m[1]}:${m[2]}`), sport).toEqual([`0:${w === 0}`, `1:${w === 1}`]);
      const periods = (rig.summary().detail as { periods: { phase: string; home: number; away: number }[] }).periods;
      expect(periods.length, `${sport}: premise - the engine records periods`).toBeGreaterThan(0);
      expect(countOf(html, "gs-scene-cell"), sport).toBe(periods.length);
      expect([...html.matchAll(/class="gs-cell-label">[^<]*<\/span><b[^>]*>([^<]*)<\/b>/g)].map((m) => decode(m[1]!)), `${sport}: the cells' scores`).toEqual(periods.map((p) => `${p.home} – ${p.away}`));
      checked++;
    }
    expect(checked).toBe(SPORTS.length);
  });

  it("scorer row: each credited scorer by R37 name and R33/R39 time, per side; one person's goals grouped; an own goal is under the CREDITED side with its marker", () => {
    const rig = started("football");
    rig.add("football.goal", { by: HOME, scorer: "H-p4", at: { period: "H1", elapsed: 8 * 60 + 5 } });
    rig.add("football.goal", { by: HOME, scorer: "H-p4", at: { period: "H1", elapsed: 28 * 60 } });
    // An own goal by an AWAY player (`by: AWAY, ownGoal`) is HOME's goal (the engine's own verdict: C18): the HOME row carries it.
    rig.add("football.goal", { by: AWAY, scorer: "A-p4", ownGoal: true, at: { period: "H1", elapsed: 40 * 60 } });
    rig.add("football.goal", { by: AWAY, scorer: "A-p5", at: { period: "H2", elapsed: 10 * 60 } });
    rig.add("football.period", { phase: "HT" });
    rig.add("football.period", { phase: "FT" });
    const frame = group1Frame(rig, { status: "decided" });
    expect(frame.model.decided, "premise: decided").toBe(true);
    const html = draw(withScene(frame, RESULT));
    const rows = [...html.matchAll(/data-testid="gs-scene-scorer-row" data-side="(\d)"[^>]*>[\s\S]*?data-testid="gs-scene-scorer-list">([^<]*)</g)].map((m) => [m[1], decode(m[2]!)]);
    const og = msgOf("en")("overlay.result.ownGoal");
    expect(rows.map((r) => r[0]), "one row per side that scored, home first").toEqual(["0", "1"]);
    // The wording, by the made-up names: H-p4 = Ollie Pellow, A-p4 = Joel Fenn, A-p5 = Arlo Tusk (`_group1-frames.ts`).
    expect(rows[0]![1], "home: H-p4's two goals grouped, then the own goal's marker on its time").toBe(`O. Pellow 8' · 28' · J. Fenn 40' ${og}`);
    expect(rows[1]![1], "away: one goal in the second half (45' + 10)").toBe("A. Tusk 55'");
  });

  it("no scorer named -> NO row at all (an empty set draws nothing, not a blank line)", () => {
    let checked = 0;
    for (const sport of SPORTS) {
      const { frame } = decided(sport);
      const none = draw(withScene({ ...frame, live: { ...frame.live, scorers: [] } }, RESULT));
      expect(countOf(none, "gs-scene-scorers"), `${sport}: empty`).toBe(0);
      const absent = draw(withScene({ ...frame, live: { ...frame.live, scorers: undefined } }, RESULT));
      expect(countOf(absent, "gs-scene-scorers"), `${sport}: absent`).toBe(0);
      checked++;
    }
    expect(checked).toBe(SPORTS.length);
  });

  it("a goal that names nobody (an unresolved person) has no entry; the rest keep their order", () => {
    const { frame } = decided("football");
    const scorers = [
      { side: "home" as const, person: undefined, minute: "3" },
      { side: "home" as const, person: { name: "Ravi Okafor", masked: false }, minute: "9" },
    ];
    const html = draw(withScene({ ...frame, live: { ...frame.live, scorers: scorers as never } }, RESULT));
    expect(textsOf(html, "gs-scene-scorer-list")).toEqual(["R. Okafor 9'"]);
  });

  it("the decided Stream-ended card (scene final) is the COMPACT one: the result and the two totals, no period cells, no scorers (R16)", () => {
    let checked = 0;
    for (const sport of ALL) {
      const html = draw(withScene(decided(sport).frame, FINAL));
      expect(countOf(html, "gs-scene-cells"), sport).toBe(0);
      expect(countOf(html, "gs-scene-scorers"), sport).toBe(0);
      expect(countOf(html, "gs-scene-unit"), sport).toBe(0);
      expect(textsOf(html, "gs-scene-sentence").length, `${sport}: the sentence stays`).toBe(1);
      checked++;
    }
    expect(checked).toBe(ALL.length);
  });
});

describe("Group 2 Result — the set table (R59 d)", () => {
  it("one column per set the ENGINE's table holds; a best-of-5 tennis match decided 3-2 draws FIVE, 3-0 draws THREE; the totals are the engine's", () => {
    const cases: { name: string; script: (rig: LedgerRig) => void; sets: number }[] = [
      { name: "3-0", script: (rig) => { winSet(rig, 0); winSet(rig, 0); winSet(rig, 0); }, sets: 3 },
      { name: "3-2", script: (rig) => { winSet(rig, 0); winSet(rig, 1); winSet(rig, 0); winSet(rig, 1); winSet(rig, 0); }, sets: 5 },
    ];
    let checked = 0;
    for (const c of cases) {
      const rig = startedLedger("tennis", { cfg: { ...(((newLedger("tennis").cfg as object) ?? {}) as object), bestOf: 5 } });
      c.script(rig);
      const frame = setFrame(rig, { status: "finalized" });
      expect(frame.model.decided, `${c.name}: premise`).toBe(true);
      const engineSets = (rig.summary().detail as { sets: unknown[] }).sets.length;
      expect(engineSets, `${c.name}: the engine's table`).toBe(c.sets);
      const html = draw(withScene(frame, RESULT));
      expect(html, c.name).toContain(`data-columns="${c.sets}"`);
      expect(countOf(html, "gs-scene-th"), `${c.name}: set heads + the totals head`).toBe(c.sets + 1);
      expect(countOf(html, "gs-scene-set"), `${c.name}: two rows of ${c.sets}`).toBe(2 * c.sets);
      expect(textsOf(html, "gs-scene-total"), c.name).toEqual(lines(rig));
      expect(countOf(html, "gs-scene-tick"), `${c.name}: one winner's tick`).toBe(1);
      checked++;
    }
    expect(checked).toBe(2);
  });

  it("every set sport: cell values are the engine's per-set scores, the set winner's brighter; heads are the dictionary's words (SET / GAME)", () => {
    let checked = 0;
    for (const sport of SET_SPORTS) {
      const { rig, frame } = decided(sport, { winner: 1 });
      const sets = (rig.summary().detail as { sets: { home: number; away: number }[] }).sets;
      const html = draw(withScene(frame, RESULT));
      const cells = [...html.matchAll(/data-testid="gs-scene-set" class="gs-td( gs-td--[wd])?">(\d+)</g)];
      expect(cells.length, sport).toBe(sets.length * 2);
      expect(cells.map((m) => m[2]), sport).toEqual([...sets.map((s) => String(s.home)), ...sets.map((s) => String(s.away))]);
      const lead = (i: number) => (cells[i]![1] ?? "").trim();
      sets.forEach((s, i) => {
        expect(lead(i) === "gs-td--w", `${sport}: set ${i + 1} home bright iff won`).toBe(s.home > s.away);
        expect(lead(sets.length + i) === "gs-td--w", `${sport}: set ${i + 1} away bright iff won`).toBe(s.away > s.home);
      });
      const unit = sport === "badminton" || sport === "tabletennis" ? "overlay.header.game" : "overlay.header.set";
      expect(textsOf(html, "gs-scene-th").slice(0, sets.length), sport).toEqual(sets.map((_, i) => fill(msgOf("en")(unit), { n: i + 1 })));
      expect(countOf(html, "gs-scene-cells") + countOf(html, "gs-scene-scorers"), `${sport}: no group-1 pieces`).toBe(0);
      checked++;
    }
    expect(checked).toBe(SET_SPORTS.length);
  });
});

describe("Stream ended — abandoned, undecided and decided (R59)", () => {
  it("an ABANDONED match says so (no winner is named, no tick), over the score as it stood", () => {
    let checked = 0;
    for (const sport of ALL) {
      const rig = isSet(sport) ? startedLedger(sport as (typeof SET_SPORTS)[number]) : started(sport as ClockGoalSport);
      if (isSet(sport)) points(rig, "HAH");
      const frame = isSet(sport) ? setFrame(rig, { status: "cancelled" }) : group1Frame(rig, { status: "cancelled" });
      const html = draw(withScene(frame, FINAL));
      expect(frame.model.decided, `${sport}: premise`).toBe(false);
      expect(countOf(html, "gs-scene-tick"), `${sport}: no tick`).toBe(0);
      expect(html, `${sport}: no winner marker`).not.toContain('data-led="true"');
      expect(textsOf(html, "gs-scene-sentence")[0], `${sport}: the status word`).not.toMatch(/ wins? \d/);
      checked++;
    }
    expect(checked).toBe(ALL.length);
  });

  it("the not-finished Ended card: the dictionary's title and line, the score as it stands, never a winner", () => {
    let checked = 0;
    for (const sport of ALL) {
      const rig = isSet(sport) ? startedLedger(sport as (typeof SET_SPORTS)[number]) : started(sport as ClockGoalSport);
      const frame = isSet(sport) ? setFrame(rig) : group1Frame(rig);
      const html = draw(withScene(frame, { scene: "final", card: "ended" } as never));
      expect(textsOf(html, "gs-scene-kicker"), sport).toEqual([msgOf("en")("overlay.scene.ended.title")]);
      expect(textsOf(html, "gs-scene-sentence"), sport).toEqual([msgOf("en")("overlay.scene.matchNotFinished")]);
      expect(html).not.toContain('data-led="true"');
      checked++;
    }
    expect(checked).toBe(ALL.length);
  });

  it("no venue and no next-fixture lines on any card; no title banner after Result (R59 f/g)", () => {
    let checked = 0;
    for (const sport of ALL) {
      const { frame } = decided(sport);
      for (const card of [RESULT, FINAL]) {
        const html = draw(withScene({ ...frame, live: { ...frame.live, venueName: "Mill Lane" } as never }, card));
        expect(html, `${sport}`).not.toContain("Mill Lane");
        expect(html).not.toMatch(/next[-_ ]?fixture|data-testid="[^"]*venue/i);
        expect(countOf(html, "ovl-title-banner") + countOf(html, "st-tb") + countOf(html, "cg-tb"), `${sport}: no banner`).toBe(0);
        checked++;
      }
    }
    expect(checked).toBe(ALL.length * 2);
  });
});

describe("R59 b — before the start: the scheduled time over NOT STARTED", () => {
  it("the clock cell (group 1) and the box header (group 2) say NOT STARTED in the reader's language, with the page's start label; the first scoring event turns it live", () => {
    let checked = 0;
    for (const sport of ALL) {
      const rig = preStartRig(sport);
      for (const locale of LOCALES) {
        const msg = msgOf(locale);
        const notStarted = dictOf(locale)["overlay.header.notStarted"]!;
        const base = isSet(sport) ? setFrame(rig, { status: "scheduled", msg, ui: uiMsgOf(locale) }) : group1Frame(rig, { status: "scheduled", msg });
        expect(base.live.scoringStarted, `${sport}: premise - the wire says nothing has been scored`).toBe(false);
        const label = "Sat 15:30";
        const html = decode(draw({ ...base, model: { ...base.model, header: { ...base.model.header, context: label } } }));
        expect(html, `${sport}/${locale}: NOT STARTED drawn, in the locale's words`).toContain(notStarted);
        expect(html, `${sport}/${locale}: the scheduled label drawn`).toContain(label);
        const noLabel = decode(draw({ ...base, model: { ...base.model, header: { ...base.model.header, context: notStarted } } }));
        expect(noLabel, `${sport}/${locale}: no label -> NOT STARTED, and no stray separator`).toContain(notStarted);
        expect(noLabel).not.toContain(` · ${notStarted}`);
        checked++;
      }
    }
    expect(checked).toBe(ALL.length * LOCALES.length);
  });

  it("after the first scoring event the same page draws no NOT STARTED (the flag is the wire's, not a guess)", () => {
    let checked = 0;
    for (const sport of ALL) {
      const notStarted = msgOf("en")("overlay.header.notStarted");
      const { frame } = decided(sport);
      const live = isSet(sport)
        ? (() => {
            const rig = startedLedger(sport as (typeof SET_SPORTS)[number]);
            points(rig, "H");
            return setFrame(rig);
          })()
        : (() => {
            const rig = started(sport as ClockGoalSport);
            return group1Frame(rig);
          })();
      for (const f of [frame, live]) {
        expect(f.live.scoringStarted, `${sport}: premise`).toBe(true);
        expect(decode(draw(f)), sport).not.toContain(notStarted);
      }
      checked++;
    }
    expect(checked).toBe(ALL.length);
  });
});

describe("R62 — every word in es / fr / nl, none in English", () => {
  it("every card x sport x locale: the English-run check finds nothing outside the made-up names", () => {
    const names = [...SIDES.map((s) => s.name), "Harbour", "Hawks", "Riverside", "Royals", "Ravi Okafor", "Ollie Pellow", "Joel Fenn", "Arlo Tusk", "Nkechi Okonkwo"];
    let scanned = 0;
    for (const locale of ["es", "fr", "nl"] as const) {
      const forbidden = forbiddenIn(locale);
      expect(forbidden.size, `${locale}: premise - the forbidden set is not empty`).toBeGreaterThan(0);
      for (const sport of ALL) {
        const msg = msgOf(locale);
        const rig = decided(sport).rig;
        const frame = isSet(sport) ? setFrame(rig, { status: "finalized", msg, ui: uiMsgOf(locale) }) : group1Frame(rig, { status: "decided", msg });
        const frames: OverlayFrame[] = [
          withScene(frame, RESULT),
          withScene(frame, FINAL),
          withScene({ ...frame, live: { ...frame.live, scheduledAtMs: Date.UTC(2026, 11, 5, 15, 30) } }, { scene: "starting", card: "upcoming" } as never),
          withScene(frame, { scene: "reconnecting", card: "reconnecting" } as never, { reconnectingFeed: "camera" }),
          // R59 b: the pre-start bug / box (no scene card): the scheduled frame of the same sport in the same locale.
          isSet(sport) ? setFrame(preStartRig(sport), { status: "scheduled", msg, ui: uiMsgOf(locale) }) : group1Frame(preStartRig(sport), { status: "scheduled", msg }),
        ];
        for (const f of frames) {
          const html = draw(f);
          const texts = [...html.matchAll(/>([^<>]+)</g)].map((m) => decode(m[1]!)).filter((t) => t.trim() !== "");
          const { hits, scanned: n } = englishRunsIn(texts, forbidden, names);
          expect(hits, `${locale}/${sport}`).toEqual([]);
          scanned += n;
        }
      }
    }
    expect(scanned, "anti-vacuity: texts scanned").toBeGreaterThan(500);
  });

  it("the new words exist in all four locales, and each non-English one differs from English except the recorded cognates", () => {
    const keys = [
      "overlay.result.win", "overlay.result.wins", "overlay.result.afterExtraTime", "overlay.result.afterOvertime", "overlay.result.onPenalties",
      "overlay.result.inShootout", "overlay.result.inSets", "overlay.result.inGames", "overlay.result.ownGoal",
    ];
    const SAME: Record<string, string[]> = {};
    let checked = 0;
    for (const locale of LOCALES) {
      const d = dictOf(locale);
      for (const key of keys) {
        expect(d[key], `${locale}: ${key}`).toBeTruthy();
        if (locale !== "en" && !(SAME[locale] ?? []).includes(key)) expect(d[key], `${locale}: ${key} is translated`).not.toBe(dictOf("en")[key]);
        checked++;
      }
    }
    expect(checked).toBe(keys.length * LOCALES.length);
  });
});

describe("the sequence: a second call, the late page, the void, another sport", () => {
  it("the same frame drawn twice gives the same markup (pure); a page mounted AFTER the match ended draws the same Result", () => {
    const { frame } = decided("hockey");
    const f = withScene(frame, RESULT);
    expect(draw(f)).toBe(draw(f));
    expect(draw(withScene({ ...frame, matchElapsed: "1:30:00" }, RESULT))).toBe(draw(f));
  });

  it("R40 undo: a deciding event taken back (the match no longer decided) leaves the Result card for the live view's words", () => {
    const rig = startedLedger("volleyball");
    winMatch(rig, 1);
    const decidedFrame = setFrame(rig, { status: "finalized" });
    expect(decidedFrame.model.decided).toBe(true);
    const last = rig.events[rig.events.length - 1]!;
    rig.voidOf(last);
    const undone = setFrame(rig, { status: "in_play" });
    expect(undone.model.decided, "premise: the take-back reopens the match").toBe(false);
    // The core stages the card from the page's phase; a frame whose match is no longer decided names no winner whatever card was held.
    const html = draw(withScene(undone, RESULT));
    expect(html).not.toMatch(/ wins? \d/);
    expect(countOf(html, "gs-scene-tick")).toBe(0);
  });
});
