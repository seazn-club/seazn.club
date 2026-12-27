import "server-only";
// W7b T7 (RB7-D27): the ladder a public page draws. One read for the division page (cached) and the website embed (whose page is itself
// regenerated every 30 s and reads uncached, like the rest of its data).
import type { StageKind } from "@seazn/engine/core";
import { sql } from "@/lib/db";
import { levelResultKind } from "@/lib/level-result-rule";
import { resolveModule } from "@/server/engine-db";
import { resolveFixtureCfg } from "@/server/engine-db/fixture-cfg";
import { publicLadder, type PublicLadder } from "@/server/usecases/ladder/public-view";
import { cachedIfFound } from "./cache-found";
import { competitionTag, divisionTag } from "./cache-tags";
import { REVALIDATE_FAST } from "./data";

export interface ShownLadder extends PublicLadder {
  /** A match of this ladder can end level: a draw moves nobody (RB7-D31), and the rules line says so. */
  draws: boolean;
  /** The order is still the one it began in: no challenge was ever made on it and nobody was placed by hand. */
  starting: boolean;
}

/** The ladder as the public pages show it, straight from the database; null where the public views show no such ladder (a private competition, an
 *  archived division, another kind of stage). A ladder nobody has challenged on stands in the order of its seeds, so a division that keeps its
 *  seeds private (V416 `show_seeds`) has no rungs to show until the first challenge: the order would publish them. A player placed by hand
 *  before that moves alone, and the rest would still read as seeded. */
export async function readPublicLadder(stageId: string): Promise<ShownLadder | null> {
  const [stage] = await sql<LadderStageRow[]>`
    select d.show_seeds, exists (select 1 from fixtures f where f.stage_id = s.id) as challenged,
           exists (select 1 from ladder_events e where e.stage_id = s.id and e.kind = 'place') as placed,
           s.kind, s.config->'rules' as rules, d.config, d.sport_key, d.module_version
      from public_stages_v v
      join public_divisions_v pd on pd.id = v.division_id
      join stages s on s.id = v.id
      join divisions d on d.id = v.division_id
     where v.id = ${stageId} and v.kind = 'ladder'`;
  if (stage === undefined) return null;
  const ladder = await publicLadder(stageId);
  if (ladder === null) return null;
  const hidden = !stage.show_seeds && !stage.challenged;
  return { ...ladder, ...(hidden ? { rungs: [] } : {}), draws: canEndLevel(stage), starting: !stage.challenged && !stage.placed };
}

interface LadderStageRow {
  show_seeds: boolean;
  /** Every match of a ladder is a challenge, and a cancelled one keeps its row. */
  challenged: boolean;
  placed: boolean;
  kind: string;
  rules: unknown;
  config: unknown;
  sport_key: string;
  module_version: string;
}

/** A match of this ladder can end level. Asked as the scoring door asks it (`appendEvent`), in its two questions: a draw the sport allows, and
 *  one its rules can still end in, as cricket's tie. A sport build the server no longer carries answers no. */
export function canEndLevel(stage: Pick<LadderStageRow, "kind" | "rules" | "config" | "sport_key" | "module_version">): boolean {
  try {
    const sport = resolveModule(stage.sport_key, stage.module_version);
    const cfg = resolveFixtureCfg({ config_snapshot: null, rules_override: null }, stage.config, { kind: stage.kind, config: { rules: stage.rules } }, sport);
    return sport.supportsDraws(cfg as never, levelResultKind(stage.kind as StageKind)) || sport.canEndLevel?.(cfg as never) === true;
  } catch {
    return false;
  }
}

/** `readPublicLadder`, cached as the division's document is (`getPublicDivision`): the same tags, so every write that drops that document drops
 *  this one with it - a result or its correction, a challenge sent or cancelled, a placement, an Away mark, a player joining or leaving. */
export function getPublicLadder(division: { id: string; competition_id: string }, stageId: string): Promise<ShownLadder | null> {
  return cachedIfFound(() => readPublicLadder(stageId), ["pub-ladder-v1", stageId], {
    tags: [divisionTag(division.id), competitionTag(division.competition_id)],
    revalidate: REVALIDATE_FAST,
  });
}
