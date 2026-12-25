import "server-only";
// Stage use-cases (doc 08 §3): define the stage graph, generate fixtures
// (idempotent — regeneration diffs against what exists, keyed by the pure
// generator's stable ids), guarded completion, standings reads. This folder
// replaces the single `stages.ts` module; importers keep
// `from "@/server/usecases/stages"` and land here. The barrel re-exports exactly
// the names that file exported, no more.
//
//   types.ts           row types, column lists, fixture shapes, outcomes, table/bracket kind sets
//   helpers.ts         division-started check, public revalidate, departed entrants, standings refold
//   generators.ts      americano rotation, bracket/round-robin generators, `generate`, pool/draw helpers
//   stage-graph.ts     list, create, replace (format-change preview and lock) and delete stages
//   swiss-reconcile.ts Swiss reshape counters and the round-shell reconcile
//   swiss-gen.ts       Swiss pairing: rounds judgement, refusals, history fold (+ the engine's per-round facts), `swissGen`
//   swiss-boards.ts    Swiss board seat locks, clearing, unseating, and un-pairing a round
//   preview.ts         the builder's example preview (`generate()` over synthetic entrants), and the draw as structure (previewStageDraw)
//   roster-drift.ts    roster drift, sealed-setup and attachment counts
//   roundrobin-reconcile.ts  a root league's or group's Generate over existing lines (patch by pair and leg), round_byes, delete cleanup
//   bracket-seats.ts   bracket seat writes: fillSlot, departed seats, seeded byes, resolveBracketSeats
//   setup-fixtures.ts  TBD-shape fixtures for a `timing: "setup"` progression
//   draw-dead.ts       a late entry into a double elimination: the draw's dead seats read off stored rows, planned and re-worked
//   generate-tx.ts     in-transaction generate/rebuild core, root-knockout reconcile, cross feeds, the format-max gates
//   carry-over.ts      carry-over into the next stage: bracket losers, placement tables, seedNextStage
//   generate.ts        public generate/rebuild doors: write, commit + revalidate, Unpublished, rebuild (+ its shared body), the mexicano's Draw next round
//   seed-proposal.ts   seed proposals: compute, read, confirm
//   seed-stale.ts      marking seed proposals stale on a source-stage or field change
//   completion.ts      guarded completion and its progression, standings reads, rank overrides
//   ad-hoc.ts          ladder challenges and ad-hoc single fixtures (writes outside bulk generation)
//   ladder-organiser.ts the organiser's writes on a running ladder (rung, Away, cancel a challenge) and the opening every ladder write shares
//   ladder-settings.ts a ladder's challenge limits: PATCH usecase, locked at its first challenge, and the same lock on a Format change
//   reset-setting.ts   the double elimination's grand-final reset setting: PATCH usecase, and the rows-agree-with-setting call every history step makes
//   americano-settings.ts  an americano or mexicano session's settings (bye credit, round format): PATCH usecase, locked once a fixture starts
//   americano-redraw.ts    an americano's late join / early leave: the unstarted rounds redrawn in place for the present field, below four cancelled

export { FIXTURE_COLS, BOARD_FIXTURE_COLS, REAL_TABLE_KINDS, BRACKET_KINDS } from "./types";
export type {
  StageRow,
  BoardFixtureRow,
  FixtureRow,
  ActiveEntrant,
  SwissExistingFixture,
  SwissGenResult,
  SwissReshape,
  GenerateOutcome,
  ReconcileOutcome,
  GenerateWrite,
  GenerateOptions,
  StageRosterDriftEntrant,
  StageRosterDrift,
  SealedSetupCounts,
} from "./types";
export { divisionHasStarted, refoldStageTable, departedEntrantIds } from "./helpers";
export {
  BRACKET_WALKOVER_KINDS,
  knockoutDraws,
  knockoutDrawOrder,
  readStageDrawSeed,
  americanoDrawSeed,
  // W7a app PR B Task 8: the pairs a round seats, minted or found (the americano redraw seats through them too).
  pairEntrantsFor,
  snakeDistribute,
  POOL_KEYS,
  poolCount,
} from "./generators";
export {
  listStages,
  listStagesWithTableRules,
  getStageWithTableRules,
  assertStageBatchGates,
  prepareStageBatch,
  insertStageBatch,
  createStages,
  divisionFormatLocked,
  replaceStages,
  previewReplaceStages,
  DELETE_STAGE_NOT_LAST_MESSAGE,
  deleteStage,
} from "./stage-graph";
export type { StageTableRulesWire, StageWithTableRulesRow, StageCarry } from "./stage-graph";
export { isEmptySwissReshape, reconcileSwissRoundShells } from "./swiss-reconcile";
export {
  DECIDED,
  judgeSwissRoundsAt,
  judgeSwissPairAt,
  refuseFormatTooSmall,
  refuseSwissRoundsAboveMaxAtStart,
  swissFieldForRound,
  swissActiveEntrants,
  refuseSwissFieldUnderTwo,
  buildSwissHistory,
  loadSwissHistory,
  swissFactRounds,
  swissPairsInColour,
  swissGen,
} from "./swiss-gen";
export type { SwissHistoryState, SwissPointsBefore, SwissRoundFactsAsk } from "./swiss-gen";
export {
  lockSwissBoardAppends,
  clearSwissFixtureSeats,
  unseatSwissRoundsSeatingEntrant,
  unpairSwissRound,
} from "./swiss-boards";
export { dropEntrantFromRoundRobins } from "./roundrobin-reconcile";
export { patchKnockoutStage } from "./third-place";
export type { PatchKnockoutStageResult } from "./third-place";
export { patchDoubleElimStage, applyResetSetting } from "./reset-setting";
export { patchAmericanoStage } from "./americano-settings";
export { AMERICANO_REDRAW_REASON, lockAmericanoSession, redrawAmericanoRemaining, redrawMexicanoOpenRound } from "./americano-redraw";
export type { PatchAmericanoStageResult } from "./americano-settings";
export type { PatchDoubleElimStageResult, ApplyResetSettingResult } from "./reset-setting";
export { previewDivisionFixtures, previewStageDraw } from "./preview";
export type {
  PreviewMatch,
  PreviewSection,
  PreviewPhase,
  PreviewStageInput,
  PreviewDrawFeed,
  PreviewDrawFixture,
} from "./preview";
export {
  getStageRosterDrift,
  sealedStageSetupCounts,
  stageAttachmentCounts,
  ROSTER_DRIFT_INELIGIBLE_KINDS,
  isRosterDriftEligible,
} from "./roster-drift";
export { fillSlot, stampDepartedSeat, writeDepartedSeat, resolveBracketSeats } from "./bracket-seats";
export { writeProgressionSetupFixtures } from "./setup-fixtures";
export { drawLinesOfStage, loadDrawRework, planDrawRework, reworkDrawDeadSeats, DrawReworkBlockedError } from "./draw-dead";
export { generateStageFixturesTx, refuseFormatTooManyAtStart, regenerateStageInTx, wireCrossFeeds } from "./generate-tx";
export { loadBracketFixtures, americanoPlacementTables } from "./carry-over";
export type { SeededStage } from "./carry-over";
export {
  generateStageFixtures,
  // W7a Task 10 (RB7-M5..M7): the mexicano "Draw next round" door - Generate with `requireNextRound`.
  drawNextMexicanoRound,
  generateStageFixturesUnpublished,
  afterGenerateCommit,
  rebuildStageFixtures,
  // W5 B5 fix wave G1: the ONE Rebuild body, run by the card's Rebuild and the late-entry strip's prefer_rebuild.
  rebuildStageInTx,
  // MD-1 Task 5: the Match Day Swiss approval (preview, pair, and the refusal codes it answers).
  MD_STALE_CODE,
  MD_ALREADY_CODE,
  swissInputHash,
  previewSwissNextRound,
  pairSwissNextRound,
} from "./generate";
export type { RebuildOutcome, RebuildWrite, SwissPreviewPairing, SwissRoundPreview } from "./generate";
export { computeSeedProposal, getSeedProposal, confirmSeedProposal } from "./seed-proposal";
export type { SeedProposalOut, ConfirmSeedProposalOut } from "./seed-proposal";
export {
  markDependentSeedProposalsStale,
  setupDependentsOf,
  markFieldChangeSeedProposalsStale,
  staleConfirmedProposalsOfDeparting,
  reproposeStaleDependents,
} from "./seed-stale";
export { undecidedBracketFixtures, completeStage, getStandings, overrideStandings } from "./completion";
export type { CompleteStageResult, StandingsOut } from "./completion";
export { issueChallenge, addFixture } from "./ad-hoc";
export { cancelLadderChallenge, placeOnLadder, setLadderAway } from "./ladder-organiser";
export { patchLadderStage } from "./ladder-settings";
export type { PatchLadderStageResult } from "./ladder-settings";
