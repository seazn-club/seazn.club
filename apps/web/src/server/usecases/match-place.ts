import "server-only";
// Where a match belongs, in words, a line each, for the phone pad's start screen: the competition, the division, then its group or its
// stage with the round and the match's number. Both pages that mount the pad read it, so the two say the same. No name is made here:
// a group is `poolLabel`'s, a round `fixtureRoundLabel`'s (the run sheet's row and the match page's header), the number the breadcrumb's.
import { BRACKET_STAGE_KINDS } from "@seazn/engine/competition";
import { withTenant } from "@/lib/db";
import type { Dict } from "@/lib/i18n-constants";
import type { MessageKey } from "@/lib/messages";
import { poolLabel, poolNaming } from "@/lib/pool-label";
import { fixtureRoundLabel, type RoundRoleFixture } from "@/lib/round-role-label";

type Msg = (key: MessageKey, vars?: Record<string, string | number>) => string;
interface Place extends RoundRoleFixture {
  division_id: string;
  stage_id: string | null;
  pool_id: string | null;
  fixture_no: number;
  stage: string | null;
  stage_kind: string | null;
  division: string;
  sport_key: string;
  competition: string;
  /** A quick match's. Null for every other match. */
  quick_format: string | null;
}

export async function matchPlaceOf(orgId: string, fixtureId: string, msg: Msg, dict: Dict): Promise<string[]> {
  return withTenant(orgId, async (tx) => {
    const [at] = await tx<Place[]>`
      select f.division_id, f.round_no, f.lane, f.is_final, f.third_place, f.conditional, f.ext_key, f.stage_id, f.pool_id, f.fixture_no,
             s.name as stage, s.kind as stage_kind, d.name as division, d.sport_key, c.name as competition,
             (select q.format from quick_matches q where q.competition_id = c.id) as quick_format
        from fixtures f
        left join stages s on s.id = f.stage_id
        join divisions d on d.id = f.division_id
        join competitions c on c.id = d.competition_id
       where f.id = ${fixtureId}`;
    if (at === undefined) return [];
    // A bracket's round is named by its place among the stage's others.
    const others =
      at.stage_kind !== null && BRACKET_STAGE_KINDS.has(at.stage_kind)
        ? await tx<RoundRoleFixture[]>`select round_no, lane from fixtures where stage_id = ${at.stage_id}`
        : [];
    const round = fixtureRoundLabel(msg, at.stage_kind, at, others);
    // A quick match has no competition and no division worth naming, and with one match no round either.
    if (at.quick_format !== null) {
      const what = [`sport.${at.sport_key}`, `quickMatch.format.${at.quick_format}`].map((key) => msg(key as MessageKey)).join(" · ");
      const more = await tx`select 1 from fixtures where division_id = ${at.division_id} limit 2`;
      return [msg("quickMatch.home.title"), what, ...(more.length > 1 ? [round] : [])];
    }
    const pools = at.pool_id === null ? [] : await tx<{ id: string; key: string }[]>`select id, key from pools where stage_id = ${at.stage_id}`;
    const key = at.pool_id === null ? null : poolNaming(pools).get(at.pool_id);
    const part = key ? poolLabel(dict, key) : at.stage;
    return [at.competition, at.division, [part, round, msg("breadcrumb.match", { no: at.fixture_no })].filter(Boolean).join(" · ")];
  });
}
