import "server-only";
// P2 #8/#210: the match page's header said "Round 3" for a knockout final while the stage card's bar said "Final". The page's read of
// its match's round, in the words the bar uses. Its own module beside `fixtures.ts`: one statement - the match's stage's fixtures
// (the positions a round role is read from) - then the ONE namer, `fixtureRoundLabel` (lib/round-role-label.ts), which the run
// sheet's row reads too.
import { BRACKET_STAGE_KINDS } from "@seazn/engine/competition";
import { withTenant } from "@/lib/db";
import type { AuthCtx } from "@/server/api-v1/auth";
import type { MessageKey } from "@/lib/messages";
import { fixtureRoundLabel, type RoundRoleFixture } from "@/lib/round-role-label";

type Msg = (key: MessageKey, vars?: Record<string, string | number>) => string;
type StageRow = RoundRoleFixture & { id: string };

/** The match's round as its stage card's bar names it ("Final", "Semi-finals", "Third place"), "Challenge" on a ladder, or null for a
 *  stage numbered by rounds (a league, groups, Swiss: the page says "Round N" itself, and nothing is read). */
export async function fixtureRoundLabelOf(
  auth: Pick<AuthCtx, "orgId">,
  fixtureId: string,
  stageKind: string | null,
  msg: Msg,
): Promise<string | null> {
  if (stageKind === "ladder") return msg("schedule.challenge");
  if (stageKind === null || !BRACKET_STAGE_KINDS.has(stageKind)) return null;
  const rows = await withTenant(auth.orgId, (tx) => tx<StageRow[]>`
    select f.id, f.round_no, f.lane, f.is_final, f.third_place, f.conditional, f.ext_key
      from fixtures t
      join fixtures f on f.stage_id = t.stage_id
     where t.id = ${fixtureId}`);
  const self = rows.find((r) => r.id === fixtureId);
  // The rows are read THROUGH the match's own stage, so it is among them; a match with no stage row says "Round N".
  if (self === undefined) return null;
  return fixtureRoundLabel(msg, stageKind, self, rows);
}
