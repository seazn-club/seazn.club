// Groups 1-2 G5a - the set design's test frames: a REAL ledger (`server/overlay/__tests__/_ledgers.ts`: every payload parsed by the
// module's own schema and folded under the write path's gate) through the loader's own assembly (`_wire.ts`: the fold, the replay's
// `derived`, the recent window, the projection - `serve` included), then the model and the moment rules, so a frame here is one the
// page could be handed. INPUTS only: every expected value in the tests that use this comes from the engine (the module's own
// `summary()`, its `serveRotation`, the rules' `derived`), the dictionary or the rulings, never from the design under test.
//
// Every person and team name is made up. Leading underscore = helper, not a suite.
import { forfeitCopyOf } from "@/lib/forfeit-tag";
import { overlayModel, type OverlayMsg, type OverlaySideInput } from "@/lib/overlay-model";
import { momentsFor, type OverlayMoment } from "@/lib/overlay-moments";
import type { RecentPerson } from "@/lib/overlay-recent-types";
import { decidedOutcomeTemplates } from "@/lib/scoring-vocab";
import type { OverlayLiveData } from "@/components/public-site/live-score-data";
import { HOME, AWAY, newLedger, type LedgerRig } from "@/server/overlay/__tests__/_ledgers";
import { wireOf } from "@/server/overlay/__tests__/_wire";
import { onAirOf } from "../../../core/on-air";
import type { Phase } from "../../../moment-queue";
import { frameOf } from "../../__tests__/_frame";
import type { OverlayFrame } from "../../types";
import { msgOf, uiMsgOf } from "../../clock-goal/__tests__/_group1-frames";
import type { SetSport } from "../box";

export { HOME, AWAY, msgOf, uiMsgOf };

/** The four sports the design draws: the SPORT REGISTRY's own set sports (`GAME_UNIT_SPORTS` + tennis + volleyball), named here because
 *  the test sweeps them; `set-design.test.tsx` pins this list to the design factory's sports. */
export const SET_SPORTS: readonly SetSport[] = ["tennis", "badminton", "tabletennis", "volleyball"];

export const SIDES: [OverlaySideInput, OverlaySideInput] = [
  { id: HOME, name: "Harbour Hawks", kind: "team", masked: false },
  { id: AWAY, name: "Riverside Royals", kind: "team", masked: false },
];

/** Made-up full names for the line-up persons. */
export const NAMES: Readonly<Record<string, string>> = {
  "H-p1": "Nkechi Okonkwo",
  "H-p2": "Tom Ashdown",
  "A-p1": "Ike Varga",
  "A-p2": "Rory Penn",
};

export interface SetFrameOpts {
  sides?: [OverlaySideInput, OverlaySideInput];
  msg?: OverlayMsg;
  /** The fixture row's status as the write path would have stored it (default `in_play`). */
  status?: string;
  names?: Readonly<Record<string, string>>;
  masked?: ReadonlySet<string>;
  matchElapsed?: string | null;
  /** The row's verdict, replacing the one the engine folded (a forfeit's award, a double walkover, a decided method): the model words it
   *  through the page's own templates. Left out, the wire's own. */
  outcome?: unknown;
  /** The UI dictionary's words for the decided sentences (default English): the page hands the model `decidedOutcomeTemplates(ui)`. */
  ui?: OverlayMsg;
  /** The row's `last_seq`: the fold (and the 8-event recent window) is bounded at it - the page's view at that moment of the match. */
  lastSeq?: number;
  over?: Partial<OverlayFrame>;
}

/** The wire of `rig` as the loader would assemble it. */
export function liveOf(rig: LedgerRig, opts: SetFrameOpts = {}): OverlayLiveData {
  const names = opts.names ?? NAMES;
  // Every person id the ledger names reads as a made-up name (the loader's consent read is a DB read): the table's, else `Player <id>`.
  const personOf = (id: unknown): RecentPerson | undefined =>
    typeof id === "string" ? { name: names[id] ?? `Player ${id}`, masked: opts.masked?.has(id) ?? false } : undefined;
  const wire = wireOf(rig, { personOf, ...(opts.status === undefined ? {} : { status: opts.status }), ...(opts.lastSeq === undefined ? {} : { lastSeq: opts.lastSeq }) });
  return opts.outcome === undefined ? wire : { ...wire, outcome: opts.outcome as OverlayLiveData["outcome"] };
}

/** The page's frame for `rig`: the model over the wire, in the reader's words. */
export function setFrame(rig: LedgerRig, opts: SetFrameOpts = {}): OverlayFrame {
  const msg = opts.msg ?? msgOf("en");
  const live = liveOf(rig, opts);
  const model = overlayModel({
    sportKey: rig.key,
    data: live,
    sides: opts.sides ?? SIDES,
    startLabel: null,
    clockLabel: null,
    msg,
    decidedTemplates: decidedOutcomeTemplates(opts.ui ?? uiMsgOf("en")),
    forfeitCopy: forfeitCopyOf((key) => msg(key)),
  });
  return frameOf({ sportKey: rig.key, live, model, msg, matchElapsed: opts.matchElapsed ?? null, ...opts.over });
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

const idOf = (side: 0 | 1): string => (side === 0 ? HOME : AWAY);

/** A fresh ledger for `sport` with `core.start` written. `variant` is the module's own. */
export function startedLedger(sport: SetSport, opts: { variant?: string; cfg?: unknown } = {}): LedgerRig {
  const rig = newLedger(sport, opts);
  rig.add("core.start", {});
  return rig;
}

/** One point (a rally) won by `side`, as the console writes it: tennis `tennis.point { by }`, the others `<sport>.rally { wonBy }`. */
export function point(rig: LedgerRig, side: 0 | 1): ReturnType<LedgerRig["add"]> {
  if (rig.key === "tennis") return rig.add("tennis.point", { by: idOf(side) });
  // The set-based sports know who serves only once a rally says so (the pad asks who serves first): the first rally of the match declares
  // HOME the server, as `serve.test.ts` does (`rally(wonBy, serving)`); every later serve is the engine's own rotation.
  const first = !rig.events.some((e) => e.type === `${rig.key}.rally`);
  return rig.add(`${rig.key}.rally`, { wonBy: idOf(side), ...(first ? { serving: HOME } : {}) });
}

/** `sides` is a string of "H" / "A": the points in order. */
export function points(rig: LedgerRig, sides: string): void {
  for (const ch of sides) point(rig, ch === "H" ? 0 : 1);
}

/** A tennis game won love: four points. */
export const game = (rig: LedgerRig, side: 0 | 1): void => points(rig, (side === 0 ? "H" : "A").repeat(4));

interface SetCfg {
  bestOf: number;
  setTo: number;
  finalSetTo: number;
}
export interface EngineSummary {
  perSide: { entrantId: string; line: string }[];
  detail: {
    sets: { home: number; away: number; closed: boolean }[];
    game?: string;
    gameKind?: string;
    games?: { home: number; away: number };
    serving?: "home" | "away";
  };
}
/** The ENGINE's own summary of the ledger (`summaryOf`), never the design's reading of it. */
export const engineOf = (rig: LedgerRig): EngineSummary => rig.summary() as unknown as EngineSummary;

/** The points the NEXT set (or game won love, in tennis) takes, as a string of "H" / "A", at the engine's own targets (never a typed
 *  number): a set sport's open set plays to the cfg's `setTo` (the deciding set's `finalSetTo`); tennis plays six love games - or,
 *  once the engine has put a match tie-break in play (`detail.gameKind`), the ten points of it. A point already scored in the open set
 *  is taken into account. */
export function setScript(rig: LedgerRig, side: 0 | 1): string {
  const ch = side === 0 ? "H" : "A";
  const d = engineOf(rig).detail;
  const open = d.sets.find((s) => !s.closed);
  const have = open === undefined ? 0 : side === 0 ? open.home : open.away;
  if (rig.key === "tennis") {
    if (d.gameKind === "matchTiebreak") return ch.repeat(10 - have);
    return (ch.repeat(4)).repeat(6 - have);
  }
  const cfg = rig.cfg as SetCfg;
  const index = d.sets.filter((s) => s.closed).length;
  const target = index === cfg.bestOf - 1 ? cfg.finalSetTo : cfg.setTo;
  return ch.repeat(target - have);
}

/** One whole set won by `side` (see `setScript`). */
export const winSet = (rig: LedgerRig, side: 0 | 1): void => points(rig, setScript(rig, side));

/** The side wins sets until the engine's own bestOf says the match is theirs. */
export function winMatch(rig: LedgerRig, side: 0 | 1): void {
  const need = Math.ceil((rig.cfg as SetCfg).bestOf / 2);
  for (let i = 0; i < need; i++) winSet(rig, side);
}

/** One point-state moment (`point.break|set|game|match`) the REAL rules raise on a REAL ledger, with the page's view at that moment. */
export interface PointMoment {
  sport: SetSport;
  rig: LedgerRig;
  /** The event that raised it. */
  seq: number;
  kind: string;
  moment: OverlayMoment;
  /** The frame as the page held it when `seq` was the tip (the recent window holds the event, as it did live). */
  frame: OverlayFrame;
}

/** Every point-state moment the rules raise while `sport` plays: a serve to break (tennis: the away side three points up on HOME's serve),
 *  and a match with a set each way and then the deciding stretch (set / game / match point). The first of each KIND is kept per ledger. */
export function pointMomentsOf(sport: SetSport, opts: SetFrameOpts = {}): PointMoment[] {
  const breaker = startedLedger(sport);
  if (sport === "tennis") points(breaker, "AAA");
  const played = startedLedger(sport);
  winSet(played, 1);
  winMatch(played, 0);
  const out: PointMoment[] = [];
  for (const rig of [breaker, played]) {
    const seen = new Set<string>();
    for (let seq = 1; seq <= rig.events.length; seq++) {
      const frame = setFrame(rig, { ...opts, lastSeq: seq });
      for (const moment of momentsAt(frame, seq).filter((m) => m.kind.startsWith("point."))) {
        if (seen.has(moment.kind)) continue;
        seen.add(moment.kind);
        out.push({ sport, rig, seq, kind: moment.kind, moment, frame });
      }
    }
  }
  return out;
}
