import "server-only";
import type { ScoreLevels } from "@/lib/score/levels";

export type CourtState = "live" | "upnext" | "standings" | "unavailable";
export type Side = { name: string; colour: string | null };
export type CourtMatch = {
  fixtureId: string;
  divisionId: string;
  sides: [Side, Side];
  serving: 0 | 1 | null;
  levels: ScoreLevels | null;
  lines: [string, string] | null;
  status: "in_play" | "scheduled";
  elapsed: number | null;
};
export type CourtView = {
  state: CourtState;
  sportKey: string;
  courtName: string;
  match: CourtMatch | null;
  realtime: boolean;
  palette: { sportKey: string };
  scoringQr: { enabled: boolean; fixtureId: string | null };
  divisionIds: string[];
};
export type WallView = { state: "ready" | "unavailable"; courts: CourtView[]; competitionName: string; realtime: boolean; divisionIds: string[] };

export function passesContrast(_colour: string, _boardColour: string): boolean {
  return false;
}
export async function getCourtView(_code: string, _now: Date = new Date()): Promise<CourtView> {
  return { state: "unavailable", sportKey: "generic", courtName: "", match: null, realtime: false, palette: { sportKey: "generic" }, scoringQr: { enabled: false, fixtureId: null }, divisionIds: [] };
}
export async function getWallView(_code: string, _now: Date = new Date()): Promise<WallView> {
  return { state: "unavailable", courts: [], competitionName: "", realtime: false, divisionIds: [] };
}
