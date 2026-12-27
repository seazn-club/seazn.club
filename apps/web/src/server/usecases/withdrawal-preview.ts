// W5 T8b Part 3 (X-WDT-10, owner ruling 289's condition) — what a departure WOULD do, before it is confirmed. Read-only.
//
// The table stages read the rows the way the cascade reads them and call the cascade's own decision (`decideTableWithdrawal`),
// so the copy's count is the count the rule then acts on (withdrawal-preview.test.ts drives both and compares). The skips are
// the cascade's too: an entrant already departed is owed no cascade (`patchEntrant`'s C6), a finished league or group takes
// nothing (W5 T8 C1), and before Start a departure is a plain status flip - but on a ladder, which takes challenges before Start too.
//
// `fixtureId`: the disqualification is being recorded IN that match (the pad's sanction ending). The match is then one she has
// played (RB5-W4: its forfeit decides it), so it is read as decided and is not one of the remaining; on a bracket fixture the
// forfeit is the bracket's own and nothing else follows (W4; Part 2's `disqualifyFromMatch` runs only on a table stage).
//
// A bracket stage lists the lines the cascade's own planner walks over (`decideBracketWithdrawal`, over the lines built by
// `bracketLineFor`: a held level result, a tie-break owed and a scorer's abandon are among them, which a status test alone missed).
// The planner needs a line's ledger only to tell an ACTIVE abandon, read here for abandoned lines alone. Two things it cannot
// know without writing: a lucky loser may take her seat (W4 T13) and a vacant final becomes a double walkover. Those, and the open
// formats (americano), which are not previewed, set `partial`: the answer then leaves something out and the Withdraw dialog keeps
// its general words (`withdrawalEffectOf` returns null).
import { withTenant } from "@/lib/db";
import { HttpError } from "@/lib/errors";
import { countsAsPlayed } from "@/lib/table-withdrawal";
import type { WithdrawalPreview, WithdrawalPreviewStage } from "@/lib/withdrawal-consequence";
import type { AuthCtx } from "@/server/api-v1/auth";
import { getDivision } from "./divisions";
import { DEPARTED_STATUSES, getEntrant, listEntrants } from "./entrants";
import { listDivisionFixtures, listEvents } from "./fixtures";
import { divisionHasStarted, listStages } from "./stages";
import { mayTakeLuckyLoser } from "./lucky-loser";
import { ladderInUse } from "./ladder";
import { WITHDRAWAL_WALKOVER_KINDS, activeAbandons, bracketLineFor, decideBracketWithdrawal, decideTableWithdrawal } from "./withdrawal";
import type { BracketFixture } from "@seazn/engine/competition";

const TABLE_KINDS: ReadonlySet<string> = new Set(["league", "group", "swiss"]);
const ROUND_ROBIN_KINDS: ReadonlySet<string> = new Set(["league", "group"]);

interface Row {
  id: string;
  stage_id: string;
  round_no: number;
  status: string;
  home_entrant_id: string | null;
  away_entrant_id: string | null;
  outcome: unknown;
  /** The bracket-role flags, carried by `listDivisionFixtures` rows. */
  is_final?: boolean;
  third_place?: boolean;
}

/** An `award` outcome whose winner is `entrantId`: the walkover an earlier departure gave her. */
const awardedTo = (outcome: unknown, entrantId: string): boolean => {
  const o = outcome as { kind?: unknown; winner?: unknown } | null;
  return o?.kind === "award" && o.winner === entrantId;
};

export async function previewWithdrawal(
  auth: AuthCtx,
  entrantId: string,
  as: "withdrawn" | "disqualified",
  opts: { fixtureId?: string } = {},
): Promise<WithdrawalPreview> {
  if (opts.fixtureId !== undefined) {
    // The fixture door admits an actor for ONE match: before anything about the entrant is read, she must sit on it, so the
    // route never answers for an entrant elsewhere in the org (not even that she has left).
    const [seated] = await withTenant(auth.orgId, (tx) =>
      tx<{ id: string }[]>`select id from fixtures where id = ${opts.fixtureId!} and ${entrantId} in (home_entrant_id, away_entrant_id)`,
    );
    if (seated === undefined) throw new HttpError(404, "entrant is not on this fixture");
  }
  const entrant = await getEntrant(auth, entrantId);
  const base: WithdrawalPreview = { entrant_id: entrantId, name: entrant.display_name, as, started: false, cascade: true, stages: [] };
  if (DEPARTED_STATUSES.has(entrant.status)) return { ...base, cascade: false };
  const division = await getDivision(auth, entrant.division_id);
  const started = await withTenant(auth.orgId, (tx) => divisionHasStarted(tx, division.id));
  if (!started && opts.fixtureId !== undefined) throw new HttpError(404, "fixture not found");
  // Before Start only a ladder has anything to say (`leaveLadders`); every other stage is generated again from the field.
  const stages = (await listStages(auth, division.id)).filter((s) => started || s.kind === "ladder");
  if (stages.length === 0) return { ...base, started };
  const [fixtures, entrants] = await Promise.all([
    listDivisionFixtures(auth, division.id),
    listEntrants(auth, division.id),
  ]);
  const nameOf = new Map(entrants.map((e) => [e.id, e.display_name]));
  let mine = (fixtures as unknown as Row[]).filter((f) => f.home_entrant_id === entrantId || f.away_entrant_id === entrantId);

  if (opts.fixtureId !== undefined) {
    const line = mine.find((f) => f.id === opts.fixtureId);
    if (line === undefined) throw new HttpError(404, "entrant is not on this fixture");
    const kind = stages.find((s) => s.id === line.stage_id)?.kind;
    if (kind === undefined || !TABLE_KINDS.has(kind)) return { ...base, started: true, cascade: false };
    // RB5-W4: the match her disqualification is recorded in is decided by it — played, and not one of the remaining.
    const winner = line.home_entrant_id === entrantId ? line.away_entrant_id : line.home_entrant_id;
    mine = mine.map((f) =>
      f.id === line.id ? { ...f, status: "forfeited", outcome: f.outcome ?? { kind: "award", winner, loser: entrantId, reason: as } } : f,
    );
  }

  const opponentOf = (f: Row): string | null => {
    const id = f.home_entrant_id === entrantId ? f.away_entrant_id : f.home_entrant_id;
    return id ? (nameOf.get(id) ?? null) : null;
  };
  const out: WithdrawalPreviewStage[] = [];
  // Set where the answer leaves something out (see the header): the Withdraw dialog then says nothing specific.
  let partial = false;
  for (const stage of stages) {
    // An americano or mexicano stage seats people on its courts, not her entrant: the cascade's per-court handling is not previewed.
    if (!TABLE_KINDS.has(stage.kind) && !WITHDRAWAL_WALKOVER_KINDS.has(stage.kind) && stage.kind !== "ladder" && stage.status !== "complete") partial = true;
    const rows = mine.filter((f) => f.stage_id === stage.id);
    if (stage.kind === "ladder") {
      // RB7-D24, D26: `cancelOpenChallenges`'s own reading of a challenge still owed a result, and `leaveLadders`' of a ladder she leaves.
      // Listed with no challenge open too: she leaves her rung, and comes back at the bottom.
      if (stage.status === "complete" || !(await withTenant(auth.orgId, (tx) => ladderInUse(tx, stage.id)))) continue;
      const pending = rows.filter((f) => f.outcome === null && f.status !== "cancelled");
      const played = rows.filter((f) => f.outcome !== null).length;
      out.push({
        stage_id: stage.id,
        stage_kind: stage.kind,
        mode: "challenges_cancelled",
        played,
        scheduled: played + pending.length,
        pending: pending.map((f) => ({ fixture_id: f.id, opponent: opponentOf(f), round_no: f.round_no })),
        undo: "bottom_rung",
      });
      continue;
    }
    if (rows.length === 0) continue;
    const roundOf = new Map(rows.map((f) => [f.id, f.round_no]));
    if (TABLE_KINDS.has(stage.kind)) {
      if (ROUND_ROBIN_KINDS.has(stage.kind) && stage.status === "complete") continue; // W5 T8 C1: a finished table takes nothing
      const d = decideTableWithdrawal({ id: stage.id, kind: stage.kind as "league" | "group" | "swiss" }, entrantId, rows);
      out.push({
        stage_id: stage.id,
        stage_kind: stage.kind,
        mode: d.mode === "expunge" ? "expunge" : "award",
        played: d.played,
        scheduled: d.scheduled,
        pending: d.pending.map((p) => ({
          fixture_id: p.id,
          opponent: p.opponent === "" ? null : (nameOf.get(p.opponent) ?? null),
          round_no: roundOf.get(p.id) ?? 0,
        })),
        undo: stage.kind === "swiss" ? "rejoins" : "restores",
      });
    } else if (WITHDRAWAL_WALKOVER_KINDS.has(stage.kind)) {
      const lines: BracketFixture[] = [];
      for (const f of rows) {
        const abandoned = f.status === "abandoned" && activeAbandons(await listEvents(auth, f.id, 0)).length > 0;
        lines.push(bracketLineFor(f, abandoned));
      }
      const planned = new Set(
        decideBracketWithdrawal({ id: stage.id, kind: stage.kind as "knockout" | "double_elim" | "stepladder" }, entrantId, lines).updates.map((u) => u.fixtureId),
      );
      const pending = rows.filter((f) => planned.has(f.id));
      // The cascade also re-opens a final (or third-place line) an earlier withdrawal awarded to HER - the vacant title: a double walkover.
      // It needs that line's ledger to be sure; a line of this shape is enough to say the answer is partial.
      if (
        (stage.kind === "knockout" || stage.kind === "double_elim") &&
        stage.status !== "complete" &&
        rows.some((f) => (f.is_final === true || f.third_place === true) && f.status === "forfeited" && awardedTo(f.outcome, entrantId))
      ) {
        partial = true;
      }
      const played = rows.filter(countsAsPlayed).length;
      out.push({
        stage_id: stage.id,
        stage_kind: stage.kind,
        mode: "bracket_walkover",
        played,
        scheduled: played + pending.length,
        pending: pending.map((f) => ({ fixture_id: f.id, opponent: opponentOf(f), round_no: f.round_no })),
        undo: "waits",
      });
    }
  }
  // A lucky loser may take her seat in a knockout fed by another knockout's cut: only a stage with a progression can be such a seat.
  if (!partial && stages.some((s) => s.kind === "knockout" && s.progression != null) && (await withTenant(auth.orgId, (tx) => mayTakeLuckyLoser(tx, entrantId)))) {
    partial = true;
  }
  return { ...base, started, stages: out, ...(partial ? { partial: true as const } : {}) };
}
