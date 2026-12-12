// The two refusals of an import's commit that mean "the divisions this file fills are not the ones it was planned against": the
// division is gone (`assertImportEntrantRoom`, server/usecases/entrant-plan-cap.ts), or the divisions it fills changed since the
// preview. The server's sentence is English only, so each carries a CODE and the wizard says it in the organiser's language
// (`importStalePlanText`, components/v2/import-refusal-text.ts). One list, read by both ends, so the code a refusal throws and the
// code the wizard answers are one constant.
/** A division the import fills no longer exists. */
export const IMPORT_DIVISION_GONE = "IMPORT_DIVISION_GONE";
/** The divisions the import fills changed since it was planned (a division the file names exists now, or moved). */
export const IMPORT_DIVISIONS_CHANGED = "IMPORT_DIVISIONS_CHANGED";

/** The dictionary key of each code's sentence. */
export const IMPORT_STALE_PLAN_TEXT = {
  [IMPORT_DIVISION_GONE]: "import.refused.divisionGone",
  [IMPORT_DIVISIONS_CHANGED]: "import.refused.divisionsChanged",
} as const;

export type ImportStalePlanCode = keyof typeof IMPORT_STALE_PLAN_TEXT;
