// Per-sport overlay group 3 H11 - the frames the "other" design's match-screen tests share (`scenes.test.tsx`, `scenes-geometry.test.ts`): one DECIDED / SCHEDULED / ABANDONED ledger per sport,
// each framed as the page holds it (`setFrame` over the real ledger), and the scene decisions the core would name. A non-test module (leading underscore): importing it registers no suite.
import type { LedgerRig } from "@/server/overlay/__tests__/_ledgers";
import type { OverlayFrame } from "../../types";
import { AWAY, HOME, LOCALES, setFrame, msgOf, uiMsgOf, type FrameOpts } from "./_other-frames";
import {
  carromAbandoned, carromMid, carromWon, chessAbandoned, chessRig, chessWon, genericAbandoned, genericRig, genericWon,
} from "./_scene-rigs";
import { OTHER_CARROM, OTHER_CHESS, OTHER_GENERIC } from "../other-design";

export type Sport = "boardgame" | "carrom" | "generic";
export const SPORTS: readonly Sport[] = ["boardgame", "carrom", "generic"];
export const DESIGN = { boardgame: OTHER_CHESS, carrom: OTHER_CARROM, generic: OTHER_GENERIC } as const;
/** Chess is singles (a PERSON a side); carrom and generic are played by teams here. R37: a person's name is initial + surname. */
export const PERSONS: NonNullable<FrameOpts["sides"]> = [
  { id: HOME, name: "Mirela Dostal", kind: "person", masked: false },
  { id: AWAY, name: "Anselm Rooke", kind: "person", masked: false },
];
export const TEAMS: NonNullable<FrameOpts["sides"]> = [
  { id: HOME, name: "Harbour Hawks", kind: "team", masked: false },
  { id: AWAY, name: "Riverside Royals", kind: "team", masked: false },
];
export const sidesOf = (sport: Sport): NonNullable<FrameOpts["sides"]> => (sport === "boardgame" ? PERSONS : TEAMS);

export const RESULT = { scene: null, card: "result" } as const; // the page card layer (phone, browser): a decided match, no scene
export const FINAL = { scene: "final", card: "result" } as const;
export const ENDED = { scene: "final", card: "ended" } as const;
export const STARTING = { scene: "starting", card: "upcoming" } as const;
export const RECONNECTING = { scene: "reconnecting", card: "reconnecting" } as const;
export const AT = Date.UTC(2026, 11, 6, 18, 30);

export const META = { competition: "Harbour Open", stage: "Round 3" } as const;
export interface Built {
  rig: LedgerRig;
  frame: OverlayFrame;
}
/** The frame of `rig` as the page holds it, in `locale`'s words, with the slate's competition / stage on the model. */
export function frameOfRig(sport: Sport, rig: LedgerRig, status: string, locale: (typeof LOCALES)[number] = "en", over: Partial<OverlayFrame> = {}): OverlayFrame {
  const base = setFrame(rig, { status, sides: sidesOf(sport), msg: msgOf(locale), ui: uiMsgOf(locale) });
  return { ...base, model: { ...base.model, slateMeta: { ...META } }, ...over };
}
export const withScene = (frame: OverlayFrame, scene: OverlayFrame["scene"], over: Partial<OverlayFrame> = {}): OverlayFrame => ({ ...frame, scene, ...over });

/** One DECIDED rig per sport (the headline case) and the sport's other decided states. */
export const DECIDED: Record<Sport, () => LedgerRig> = { boardgame: () => chessWon(), carrom: () => carromWon(), generic: () => genericWon("score") };
export const SCHEDULED: Record<Sport, () => LedgerRig> = { boardgame: () => chessRig(), carrom: () => carromMid(), generic: () => genericRig("score") };
export const ABANDONED: Record<Sport, () => LedgerRig> = { boardgame: () => chessAbandoned(), carrom: () => carromAbandoned(), generic: () => genericAbandoned() };
export const decidedFrame = (sport: Sport, locale: (typeof LOCALES)[number] = "en"): OverlayFrame => frameOfRig(sport, DECIDED[sport](), "finalized", locale);
export const startingFrame = (sport: Sport, locale: (typeof LOCALES)[number] = "en"): OverlayFrame => frameOfRig(sport, SCHEDULED[sport](), "scheduled", locale, { live: { ...frameOfRig(sport, SCHEDULED[sport](), "scheduled", locale).live, scheduledAtMs: AT } });

