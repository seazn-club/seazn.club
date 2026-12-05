// Groups 1-2 G5b - the set design's BREAK-CARD test frames: a REAL ledger walked to the whistle that opens each break (`_set-frames.ts`'s
// chain: the loader's own fold, replay, recent window and wire), the card the REAL producer raises for it (`breakCardMoment`, over the loader's
// own `recent`), staged by the core's own `onAirOf`. INPUTS only: the break kinds, sizes and the set table are the engine's, never typed here.
//
// Leading underscore = helper, not a suite.
import { breakCardMoment } from "@/lib/overlay-break-card";
import type { OverlayMoment } from "@/lib/overlay-moments";
import { sponsorMomentId } from "@/lib/sponsor-moment-id";
import { SPONSOR_STYLE_BY_TIER, type SponsorCard } from "@/lib/sponsor-plan";
import { GALLERY_SPONSOR_CARDS } from "../../../gallery-matrix";
import type { LedgerRig } from "@/server/overlay/__tests__/_ledgers";
import type { OverlayFrame } from "../../types";
import { SET_BREAK_CARDS } from "../break-cards";
import type { SetSport } from "../box";
import { setDesign } from "../set-design";
import { game, point, points, setFrame, startedLedger, winSet, withMoment, type SetFrameOpts } from "./_set-frames";

export interface SetWalk {
  /** What this walk is, in the failure message. */
  name: string;
  sport: SetSport;
  /** The break kind the walk's LAST event opens (the engine's own `naturalBreaks.opensAt`, read by the test, not asserted here). */
  kind: string;
  rig: LedgerRig;
}

/** Every break kind a set sport's engine declares carded, each reached by playing the engine's own game: one walk per (sport, kind).
 *  `only` (`<sport>/<kind>`) plays just that walk (G5c: a row that needs one ledger does not build the other seven). */
export function setWalks(only?: string): SetWalk[] {
  const out: SetWalk[] = [];
  const walk = (sport: SetSport, kind: string, name: string, play: (rig: LedgerRig) => void, opts: { variant?: string; cfg?: unknown } = {}): void => {
    if (only !== undefined && only !== `${sport}/${kind}`) return;
    const rig = startedLedger(sport, opts);
    play(rig);
    out.push({ name: `${sport}/${kind}: ${name}`, sport, kind, rig });
  };
  // Tennis: the third game of a set is the first change of ends (ITF Rule 29(a): none after game 1); a won set is the set break.
  walk("tennis", "changeover", "three games played", (r) => {
    game(r, 0);
    game(r, 1);
    game(r, 0);
  });
  walk("tennis", "set_end", "one set won", (r) => winSet(r, 0));
  // Badminton: the leader reaching half the target opens the mid-game interval; the game won is the break between games.
  walk("badminton", "interval", "the leader on 11", (r) => points(r, "H".repeat(11)));
  walk("badminton", "game_end", "one game won", (r) => winSet(r, 1));
  // Table tennis and volleyball record timeouts (`records.timeouts`): a timeout after a few rallies; a set or game won is the break.
  walk("tabletennis", "timeout", "a timeout after three rallies", (r) => {
    points(r, "HAH");
    r.add("tabletennis.timeout", { by: r.away });
  });
  walk("tabletennis", "game_end", "one game won", (r) => winSet(r, 0));
  walk("volleyball", "timeout", "a timeout after four rallies", (r) => {
    points(r, "AHHA");
    r.add("volleyball.timeout", { by: r.home });
  });
  walk("volleyball", "set_end", "one set won", (r) => winSet(r, 0));
  return out;
}

/** The LOADED walks: the longest cards each sport's variants can raise - every set (game) before the break already closed, the live cell
 *  and the server on top - so the fit sweeps measure the card at its fullest (the cells the engine's own best-of lets a card carry). */
export function loadedSetWalks(): SetWalk[] {
  const out: SetWalk[] = [];
  const alternate = (rig: LedgerRig, n: number): void => {
    for (let i = 0; i < n; i++) winSet(rig, (i % 2) as 0 | 1);
  };
  const walk = (sport: SetSport, kind: string, name: string, variant: string | undefined, play: (rig: LedgerRig) => void): void => {
    const rig = startedLedger(sport, variant === undefined ? {} : { variant });
    play(rig);
    out.push({ name: `${sport}/${variant ?? "default"}/${kind}: ${name}`, sport, kind, rig });
  };
  // Tennis, grand slam (best of five): two sets each, then a fifth; the change of ends in it carries four closed sets + live + server.
  walk("tennis", "set_end", "four sets played", "grand-slam", (r) => alternate(r, 4));
  walk("tennis", "changeover", "three games into the fifth set", "grand-slam", (r) => {
    alternate(r, 4);
    game(r, 0);
    game(r, 1);
    game(r, 0);
  });
  // Volleyball, indoor (best of five).
  walk("volleyball", "set_end", "four sets played", "indoor", (r) => alternate(r, 4));
  walk("volleyball", "timeout", "a timeout in the fifth set", "indoor", (r) => {
    alternate(r, 4);
    points(r, "HAH");
    r.add("volleyball.timeout", { by: r.home });
  });
  // Table tennis, best of seven: three games each, then the seventh.
  walk("tabletennis", "game_end", "six games played", "bo7", (r) => alternate(r, 6));
  walk("tabletennis", "timeout", "a timeout in the seventh game", "bo7", (r) => {
    alternate(r, 6);
    points(r, "HAH");
    r.add("tabletennis.timeout", { by: r.away });
  });
  // Badminton, BWF: one game each, then the decider's interval.
  walk("badminton", "game_end", "two games played", "bwf", (r) => alternate(r, 2));
  walk("badminton", "interval", "the decider's interval", "bwf", (r) => {
    alternate(r, 2);
    points(r, "H".repeat(11));
  });
  return out;
}

/** Every break card the real producer raises over `frame`'s window, oldest first (baseline 0: a page mounted before the match). */
export function breakCardsOf(frame: OverlayFrame): OverlayMoment[] {
  return breakCardMoment({ recent: frame.live.recent, baselineSeq: 0, breakCards: setDesign(frame.sportKey as SetSport).breakCards, msg: frame.msg });
}

/** `frame` with the break card of `kind` (the last one the window raises for it) on air, or a thrown premise when none was raised. */
export function onAirBreakCard(frame: OverlayFrame, kind: string, phase: "in" | "hold" | "out" = "hold"): OverlayFrame {
  const card = breakCardsOf(frame).filter((m) => m.breakCard?.kind === kind).at(-1);
  if (card === undefined) throw new Error(`premise: the window raises no ${kind} break card (${frame.live.recent?.length ?? 0} recent events)`);
  return withMoment(frame, card, phase);
}

/** The frame of `walk` with its card on air. */
export function cardFrame(walk: SetWalk, opts: SetFrameOpts = {}): OverlayFrame {
  return onAirBreakCard(setFrame(walk.rig, opts), walk.kind);
}

/** The kinds the data file cards for a sport (the walks must cover every one - counted by the suite). */
export const cardedKinds = (sport: SetSport): readonly string[] => SET_BREAK_CARDS[sport]!;

export { game, point, points };

/** `sport`'s started match with a `tier` sponsor on air at `breakKind` (the plan holds the card, as the core guarantees). */
export function sponsorOnSet(sport: SetSport, tier: SponsorCard["tier"], breakKind: string, opts: { name?: string; held?: boolean } = {}): OverlayFrame {
  const card: SponsorCard = { ...GALLERY_SPONSOR_CARDS[0]!, id: `c-${tier}`, sponsorId: `s-${tier}`, tier, ...(opts.name === undefined ? {} : { name: opts.name }) };
  const base = setFrame(startedLedger(sport));
  return {
    ...base,
    onAir: { kind: "sponsor", momentId: sponsorMomentId(7, breakKind), card, style: SPONSOR_STYLE_BY_TIER[tier] },
    faces: { ...base.faces, plan: { cards: opts.held === false ? [] : [card], airings: [] } },
  };
}
