// Which stage kinds a match must end with a winner in: the engine's bracket kinds (X-DR-1), but not a ladder, where a level match stands
// as a draw and nobody moves (RB7-D31, owner ruling 320, 2026-12-24). The engine counts a ladder as a bracket kind, so the harness says the
// rule itself, from the rulebook, and does not read the product's own predicate (apps/web lib/level-result-rule.ts). No matrix cell
// compares the two: a ladder cell never posts a level result. The product's half is tested in apps/web
// (usecases/__tests__/ladder-level-result-w7b-ladder.test.ts). Whether a stage is a points table is another question (a forfeit's credit),
// and still the engine's to answer.
import { forbidsLevelResult } from "@seazn/engine/core";

export const needsWinner = (kind: string | null): boolean => kind !== "ladder" && forbidsLevelResult(kind);
