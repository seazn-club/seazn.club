/**
 * Shared request/response types for the free tournament tools (/tools/* and POST /api/public/tools/draw).
 * Pure types + small Zod-free helpers safe for both client islands and server rendering.
 */

export type BracketVariant = "single" | "double";
export type RoundRobinVariant = "league" | "groups-knockout";
export type SwissPairingMode = "fold" | "rank_adjacent";
export type AmericanoVariant = "americano" | "mexicano";

export interface ToolEntrant {
  id: string;
  seed: number;
  name: string;
}

export interface BracketDrawFixture {
  id: string;
  bracket?: "WB" | "LB" | "GF";
  roundNo: number;
  layoutRoundNo: number;
  seqInRound: number;
  isFinal?: boolean;
  thirdPlace?: boolean;
  conditional?: boolean;
  /** Its number on the sheet. Absent on a line that is never played (a bye, or `phantom`). */
  matchNo?: number;
  /** A losers-bracket line the first-round byes leave with at most one player: kept so the layout stays whole, but never
   *  counted, drawn or copied. Later slots already point past it. */
  phantom?: boolean;
  homeId: string | null;
  awayId: string | null;
  homeName: string | null;
  awayName: string | null;
  homeFrom?: { fixtureId: string; side: "winner" | "loser" };
  awayFrom?: { fixtureId: string; side: "winner" | "loser" };
  awardName?: string;
}

export interface BracketDrawResult {
  tool: "bracket-generator";
  variant: BracketVariant;
  thirdPlace: boolean;
  bracketReset: boolean;
  entrants: ToolEntrant[];
  rounds: number;
  fixtures: BracketDrawFixture[];
  matchCount: number;
}

export interface RoundRobinDrawMatch {
  id: string;
  court: number;
  homeName: string;
  awayName: string;
}

export interface RoundRobinDrawRound {
  roundNo: number;
  leg: number;
  byeName: string | null;
  matches: RoundRobinDrawMatch[];
}

export interface RoundRobinDrawGroup {
  key: string;
  entrants: ToolEntrant[];
  rounds: RoundRobinDrawRound[];
}

export interface RoundRobinDrawResult {
  tool: "round-robin-generator";
  variant: RoundRobinVariant;
  legs: 1 | 2;
  entrants: ToolEntrant[];
  groups: RoundRobinDrawGroup[];
  knockoutPreview: { qualifiedCount: number; bracketRounds: number; bracketMatches: number } | null;
  matchCount: number;
}

export interface SwissSampleOutcome {
  board: number;
  result: "white" | "draw" | "black";
}

export interface SwissDrawPairing {
  board: number;
  whiteId: string;
  blackId: string;
  whiteName: string;
  blackName: string;
  whiteScore: number;
  blackScore: number;
}

export interface SwissDrawResult {
  tool: "swiss-pairing";
  pairing: SwissPairingMode;
  roundNo: 1 | 2;
  /** Always in seed order: this is the list the visitor keeps, shuffles and takes live. */
  entrants: ToolEntrant[];
  /** The same players in table order after the sample results. */
  standings: { id: string; rank: number; name: string; score: number }[];
  pairings: SwissDrawPairing[];
  byeName: string | null;
  round1Results: SwissSampleOutcome[];
}

export interface AmericanoDrawMatch {
  id: string;
  court: number;
  team1: [string, string];
  team2: [string, string];
}

export interface AmericanoDrawRound {
  roundNo: number;
  matches: AmericanoDrawMatch[];
  byes: string[];
  partnerRepeat: boolean;
}

export interface AmericanoDrawResult {
  tool: "americano-generator";
  variant: AmericanoVariant;
  courtCount: number;
  roundsRequested: number;
  entrants: ToolEntrant[];
  rounds: AmericanoDrawRound[];
  matchCount: number;
}

export type ToolDrawResult =
  | BracketDrawResult
  | RoundRobinDrawResult
  | SwissDrawResult
  | AmericanoDrawResult;

/** Parse newline- or comma-separated entrant names, capped and de-blanked. */
export function parseEntrantLines(raw: string, max = 64, maxLen = 60): string[] {
  return raw
    .split(/[\r\n,]+/)
    .map((line) => line.trim().slice(0, maxLen))
    .filter((line) => line.length > 0)
    .slice(0, max);
}
