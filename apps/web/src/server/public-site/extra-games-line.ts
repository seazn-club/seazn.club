import "server-only";
// What settles a drawn match in a stage of an ONLINE chess knockout, as the public format line says it (plan 2026-12-22, Task 11).
//
// Over the board a drawn knockout game is settled by the rung list the engine holds (rapid, blitz, Armageddon), and `describeDeciders` says it.
// Online nobody plays that list: Seazn makes the stage's own extra games (`stages.config.extraGames`), and the engine's cfg cannot say which -
// it holds the one rung every extra game is played on. So the line reads the SETTING, and its clauses stand where the deciders' would.
import { forbidsLevelResult } from "@seazn/engine/core";
import { extraGameClocks, extraGamesOf } from "@/lib/extra-games";
import { divisionPlaysOnline } from "@/server/external-play/online-play";
import { clockLabel } from "@/server/external-play/public-tiebreak";
import type { RulesLineT } from "./describe-rules";

/**
 * The clauses of a stage that plays online and cannot end level, or null for every other stage: the config's own deciders are its line. The
 * same stages as the organiser's card (`stageExtraGames`, stage-row-model.ts). A stage from before the setting has none, and plays no extra
 * game: the organiser decides, which is also what a setting of "none" says.
 */
export function extraGamesLine(sportKey: string, divisionCfg: unknown, kind: string | null | undefined, stageCfg: unknown): RulesLineT | null {
  if (!divisionPlaysOnline({ sport_key: sportKey, config: divisionCfg }) || !forbidsLevelResult(kind)) return null;
  const [first, second] = extraGameClocks(extraGamesOf(stageCfg)).map(clockLabel);
  if (first === undefined) return [{ key: "format.rules.decider.none" }];
  return [
    second === undefined
      ? { key: "format.rules.decider.oneExtraGame", params: { first } }
      : { key: "format.rules.decider.twoExtraGames", params: { first, second } },
    { key: "format.rules.decider.thenOrganiser" },
  ];
}
