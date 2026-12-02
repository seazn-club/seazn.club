import "server-only";
// Final places (Option A): `finalPlacesOf` over a stage's STORED rows - the same `readBracketStage` Complete and a correction after it read,
// so the card and the Table tab's snapshot are one rebuild of one bracket. Total over a stage's own fault: a stage whose rows cannot be
// rebuilt into a bracket (CONFIG_INVALID, an outcome kind the engine does not know) has no card and is logged, never a 500 on a public
// page or the organiser's fixtures tab; a database or socket error is not that and is rethrown (the transaction is already lost).
import { EngineError } from "@seazn/engine/core";
import { isDriverError } from "@/server/api-v1/http";
import { log } from "@/server/logger";
import { finalPlacesOf, type FinalPlacesRead } from "./final-places";
import { readBracketStage } from "./bracket-stage";
import { loadStageInputs } from "./stage-inputs";
import type { Tx } from "./types";

/** The stage's final places, or null for a stage kind with no card (a table, a stepladder, a page playoff). */
export async function readStageFinalPlaces(tx: Tx, stageId: string): Promise<FinalPlacesRead | null> {
  const inputs = await loadStageInputs(tx, stageId);
  if (inputs.kind !== "knockout" && inputs.kind !== "double_elim") return null;
  // Nothing is out before a line is settled: the cheap exit that keeps a fresh bracket's page free of the rebuild.
  if (!inputs.fixtures.some((f) => f.status !== "scheduled")) return { kind: inputs.kind, complete: false, entrants: 0, vacantTitle: false, groups: [] };
  const { bracketStage, bracketFixtures } = await readBracketStage(tx, inputs, stageId);
  return finalPlacesOf(bracketStage, bracketFixtures);
}

/** Every knockout / double elimination of a division that has at least one FINAL place now, by stage id. A stage that cannot be read is absent. */
export async function readDivisionFinalPlaces(tx: Tx, divisionId: string): Promise<Map<string, FinalPlacesRead>> {
  const stages = await tx<{ id: string }[]>`select id from stages where division_id = ${divisionId} and kind in ('knockout', 'double_elim') order by seq`;
  const out = new Map<string, FinalPlacesRead>();
  const unreadable: { stageId: string; err: unknown }[] = [];
  for (const s of stages) {
    try {
      const read = await readStageFinalPlaces(tx, s.id);
      if (read !== null && read.groups.length > 0) out.set(s.id, read);
    } catch (err) {
      if (!(err instanceof EngineError) && err instanceof Error && isDriverError(err)) throw err;
      unreadable.push({ stageId: s.id, err });
    }
  }
  if (unreadable.length > 0) {
    log.warn({ divisionId, stageIds: unreadable.map((u) => u.stageId), err: unreadable[0]!.err }, "final-places: a bracket's rows cannot be read; its card is left off");
  }
  return out;
}
