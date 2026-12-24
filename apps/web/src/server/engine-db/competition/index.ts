import "server-only";
// The stage-completion and standings adapter (was competition.ts, split 2026-11-21 per MODULARIZATION.md):
//   kinds.ts         TABLE_KINDS, BRACKET_KINDS and the raw-kind parse every branch reads
//   types.ts         the row shapes, the loaded StageInputs, Tx, SnapshotCause
//   stage-inputs.ts  loadStageInputs (a stage's fixtures paid by its rules), the bye award, the table-stage fold input
//   standings.ts     snapshot writes, recompute, ranked/points reads, best-Nth source, Adjust points target
//   bracket-stage.ts ext_key parse, a bracket's engine shape, decided/placement reads and refresh
//   complete.ts      completeStageIfReady, the stage_completed wire event, appendDivisionEvent
//   final-places.ts       a knockout's / double elimination's places that are FINAL right now (the "Final places" card's one reader; pure)
//   final-places-read.ts  the same, read for a stage (or a division's stages) from its stored rows
export {
  TABLE_KINDS,
  BRACKET_KINDS,
  parseStageKind,
} from "./kinds";
export {
  type SnapshotCause,
} from "./types";
export {
  awardByeDelta,
  foldedAdjustments,
  gamePointsReader,
  scheduledPairsOf,
} from "./stage-inputs";
export {
  adjustmentTarget,
  loadBestNthSource,
  recomputeStandings,
  refoldLadderTable,
  rankedStageStandings,
  stageTablePoints,
  stageTablePointsBefore,
  tableStageCompletable,
} from "./standings";
export {
  parseExtKey,
  bracketWinnerLoser,
  bracketStageIsDecided,
  refreshCompletedBracketPlacement,
  refreshCompletedBracketPlacementTx,
  PLACEMENT_REFRESH_KINDS,
} from "./bracket-stage";
export {
  appendDivisionEvent,
  type WireTitle,
  type WireDivisionEvent,
  toWireEvent,
  type CompleteResult,
  completeStageIfReady,
} from "./complete";
export {
  finalPlacesOf,
  withoutExits,
  type FinalPlacesRead,
  type PlaceExit,
  type PlaceGroup,
  type PlaceHolder,
} from "./final-places";
export { readDivisionFinalPlaces, readStageFinalPlaces } from "./final-places-read";
