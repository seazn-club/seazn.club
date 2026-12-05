// Groups 1-2 G4a — the clock-and-goal design's test frames: a REAL ledger (`server/overlay/__tests__/_ledgers.ts`, every payload
// parsed by the module's own schema and folded under the write path's gate) through the loader's own steps — the fold, the
// cached replay (`replayDerived`), the group 1 bundle (`group1FoldOf` → `group1WireOf`), the recent window
// (`buildOverlayRecent`), the wire (`projectOverlayLiveData`), the model (`overlayModel`) and the moment rules (`momentsFor`)
// mapped to an on-air item by the core's own `onAirOf` — so a frame here is one the page could be handed.
//
// INPUTS only. Every expected value in the tests that use this comes from the engine (the module's own `playPhases`,
// `summary()`, `naturalBreaks`), the rulings' forms or the dictionary — never from the design under test.
//
// Every person and team name is made up. Leading underscore = helper, not a suite.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { forfeitCopyOf } from "@/lib/forfeit-tag";
import { overlayModel, type OverlayMsg, type OverlaySideInput } from "@/lib/overlay-model";
import { momentsFor, type OverlayMoment } from "@/lib/overlay-moments";
import { decidedOutcomeTemplates } from "@/lib/scoring-vocab";
import { wireScoringStarted } from "@/lib/overlay-toss";
import { t } from "@/lib/i18n-runtime";
import { clockLabelAt, clockReadingAt } from "@/components/overlay/use-overlay-clock";
import type { OverlayLiveData } from "@/components/public-site/live-score-data";
import { projectOverlayLiveData } from "@/server/overlay/project";
import { group1FoldOf, group1WireOf } from "@/server/overlay/clock-sport";
import { buildOverlayRecent, correctionRootOf, replayDerived } from "@/server/overlay/recent";
import { SIM_CONFIGS } from "@seazn/engine/testkit";
import { HOME, AWAY, moduleOf, type LedgerRig } from "@/server/overlay/__tests__/_ledgers";
import { onAirOf } from "../../../core/on-air";
import type { Phase } from "../../../moment-queue";
import { frameOf } from "../../__tests__/_frame";
import type { OverlayFrame } from "../../types";
import { clockGoalDesign, type ClockGoalSport } from "../clock-goal-design";

const DICT = join(dirname(fileURLToPath(import.meta.url)), "../../../../../dictionaries");
/** A locale's public dictionary, as the page's own `msg` (`overlay-core.tsx`: `t(props.dict, key, vars)`) reads it. */
export const dictOf = (locale: string): Record<string, string> =>
  JSON.parse(readFileSync(join(DICT, locale, "public.json"), "utf8")) as Record<string, string>;
export const msgOf = (locale: string): OverlayMsg => {
  const dict = dictOf(locale);
  return (key, vars) => t(dict, key, vars);
};
/** The UI dictionary's words (the decided sentences' templates live there). */
export const uiMsgOf = (locale: string): OverlayMsg => {
  const dict = JSON.parse(readFileSync(join(DICT, locale, "ui.json"), "utf8")) as Record<string, string>;
  return (key, vars) => t(dict, key, vars);
};

export const SIDES: [OverlaySideInput, OverlaySideInput] = [
  { id: HOME, name: "Harbour Hawks", kind: "team", masked: false },
  { id: AWAY, name: "Riverside Royals", kind: "team", masked: false },
];

const HOME_PEOPLE = ["Ravi Okafor", "Tom Ashdown", "Kit Merrow", "Ollie Pellow", "Dev Ranade", "Sam Quill", "Ned Harrow", "Luca Benn", "Finn Tarrant", "Abe Lusk", "Cal Dunmore"];
const AWAY_PEOPLE = ["Ike Varga", "Rory Penn", "Max Ostler", "Joel Fenn", "Arlo Tusk", "Hal Breck", "Ivo Strand", "Zed Marlow", "Lev Okoro", "Jonah Cole", "Wes Barrow"];
/** `H-p1` … `A-p11` (the testkit's line-up persons) → a made-up full name. */
export const NAMES: Readonly<Record<string, string>> = Object.fromEntries([
  ...HOME_PEOPLE.map((n, i) => [`H-p${i + 1}`, n]),
  ...AWAY_PEOPLE.map((n, i) => [`A-p${i + 1}`, n]),
]);

export interface Group1FrameOpts {
  /** Names the people resolve to (consent-resolved by the loader; here a table). */
  names?: Readonly<Record<string, string>>;
  /** Ids the consent layer masked (`RecentPerson.masked`): their names arrive already shortened. */
  masked?: ReadonlySet<string>;
  sides?: [OverlaySideInput, OverlaySideInput];
  msg?: OverlayMsg;
  /** Seconds after the clock's anchor the page reads it at (the core's one timer). Default 0. */
  clockAfterS?: number;
  over?: Partial<OverlayFrame>;
  /** The fixture row's status as the write path would have stored it (default `in_play`); `decided` for a finished match. */
  status?: string;
}

/** The live wire of `rig` as the loader would assemble it. */
export function liveOf(rig: LedgerRig, opts: Group1FrameOpts = {}): OverlayLiveData {
  const names = opts.names ?? NAMES;
  const personOf = (id: unknown) =>
    typeof id === "string" && names[id] !== undefined ? { name: names[id], masked: opts.masked?.has(id) ?? false } : undefined;
  const folded = rig.fold();
  const rootOf = correctionRootOf(rig.events);
  const replay = replayDerived({ sportKey: rig.key, module: rig.module, cfg: rig.cfg, lineups: rig.lineups, active: folded.active, rootOf });
  const recent = buildOverlayRecent({ active: folded.active, sides: [HOME, AWAY], personOf, derived: replay.bySeq, rootOf });
  const group1 = group1WireOf({ fold: group1FoldOf(rig.module, folded), replay, personOf });
  return projectOverlayLiveData({
    sportKey: rig.key,
    row: { status: opts.status ?? "in_play", summary: folded.summary as never, outcome: folded.outcome as never, last_seq: rig.events.length },
    folded,
    venueTz: "UTC",
    recent,
    group1,
    // The loader's own line (`load.ts`): has play begun on the void-resolved ledger (R59 b reads it for the pre-start bug).
    scoringStarted: wireScoringStarted(rig.key, false, folded.active),
  });
}

/** The page's frame for `rig`: the model over the wire, and the core's one timer's reading in the DESIGN's own direction. */
export function group1Frame(rig: LedgerRig, opts: Group1FrameOpts = {}): OverlayFrame {
  const sport = rig.key as ClockGoalSport;
  const msg = opts.msg ?? msgOf("en");
  const live = liveOf(rig, opts);
  const model = overlayModel({
    sportKey: rig.key,
    data: live,
    sides: opts.sides ?? SIDES,
    startLabel: null,
    clockLabel: null,
    msg,
    decidedTemplates: decidedOutcomeTemplates(opts.msg ?? uiMsgOf("en")),
    // The page hands the model its forfeit copy the way `overlay-core.tsx` does (the public dictionary over `forfeitCopyOf`): a credited
    // result's SENTENCE is `forfeitWords`', and a frame without it would word a walkover "X won".
    forfeitCopy: forfeitCopyOf((key) => msg(key)),
  });
  const now = (live.clock?.anchorAtWallMs ?? 0) + (opts.clockAfterS ?? 0) * 1000;
  const direction = clockGoalDesign(sport).clock;
  return frameOf({
    sportKey: rig.key,
    live,
    model,
    msg,
    clock: { label: live.clock ? clockLabelAt(live.clock, now, 0, 0, direction) : null, reading: clockReadingAt(live.clock, now, 0, 0) },
    ...opts.over,
  });
}

/** The moments the REAL rules raise for the ledger's event at `seq` (both beats), in `frame`'s words and sides. */
export function momentsAt(frame: OverlayFrame, seq: number): OverlayMoment[] {
  return momentsFor(frame.sportKey, frame.live.recent ?? [], seq - 1, frame.msg, [HOME, AWAY]).filter((m) => m.seq === seq);
}

/** `frame` with `moment` on air, mapped by the core's own `onAirOf`. */
export function withMoment(frame: OverlayFrame, moment: OverlayMoment, phase: Phase = "hold"): OverlayFrame {
  const item = onAirOf(moment, frame.faces.plan);
  if (item === null) throw new Error("premise: the core maps the moment to an on-air item");
  return { ...frame, onAir: item, phase };
}

/** Each sport's cfgs: every variant the module declares, plus the shapes the period kernel can take (two periods -> halves,
 *  periods-mode overtime -> OT1..OTk, sudden death) and football's extra time. Inputs only: the plans, phases and intervals
 *  a test reads off them are the ENGINE's (`periodPlanOf`, the replay). */
export function reachableCfgs(sport: ClockGoalSport): [name: string, cfg: unknown][] {
  const mod = moduleOf(sport);
  const base = (SIM_CONFIGS[sport] ?? {}) as Record<string, unknown>;
  const out: [string, unknown][] = Object.entries((mod.variants ?? {}) as Record<string, unknown>).map(([k, v]) => [`variant ${k}`, v]);
  out.push(["default", base]);
  if (sport === "football") out.push(["extra time", { ...base, extraTime: { enabled: true, halfMinutes: 15 } }]);
  if (sport !== "football") {
    out.push(["two periods", { ...base, periods: { count: 2, minutes: 30 } }]);
    out.push(["periods overtime x2", { ...base, overtime: { kind: "periods", count: 2, minutes: 5 } }]);
    out.push(["sudden-death overtime", { ...base, overtime: { kind: "sudden_death", minutes: 5 } }]);
  }
  return out;
}
