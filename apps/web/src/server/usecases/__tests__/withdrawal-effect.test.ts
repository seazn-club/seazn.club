// #254 (owner decision D7) — the Withdraw dialog's one sentence says what the withdrawal WILL do to this entrant's matches: "played 2 of 4, so the 2 still
// to play become walkovers". `withdrawalEffectOf` turns the cascade's own decision (`previewWithdrawal`, which calls `decideTableWithdrawal` and
// `decideBracketWithdrawal`, the functions the cascade applies) into that sentence's numbers, so the dialog and the withdrawal cannot differ.
//
// Each case asks the preview FIRST and then really withdraws, and compares with what the withdrawal REPORTS having done (`WithdrawCascadeOut.walkovers` /
// `voided`): the reference is the withdrawal's own result, never a number worked out here. The expected effects come from the rulebook: RB5-W2 (under half of
// the lines scheduled so far: every match is struck), RB5-W3 (half or more: the rest walk over), the Swiss ruling of 2026-09-24 (never struck), a bracket
// (the opponent advances). Single sport (generic): the decision counts involvement and is sport-blind; the held-line case needs a sport that can hold
// (football) and is read through the screen in e2e/withdrawal-walkover.spec.ts.
import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { sql } from "@/lib/db";
import { withdrawalEffectOf } from "@/lib/withdrawal-consequence";
import type { AuthCtx } from "@/server/api-v1/auth";
import { post } from "@/server/engine-db/__tests__/helpers/w2b-rig";
import { createCompetition } from "../competitions";
import { createDivision } from "../divisions";
import { createEntrants } from "../entrants";
import { startDivision } from "../schedule";
import { createStages, generateStageFixtures } from "../stages";
import { previewWithdrawal } from "../withdrawal-preview";
import { withdrawEntrantCascade } from "../withdrawal";
import { seedOrg } from "./_seed";

const HAS_DB = !!process.env.DATABASE_URL;

afterAll(async () => {
  if (!HAS_DB) return;
  const g = globalThis as { _sql?: { end(): Promise<void> } };
  const c = g._sql;
  g._sql = undefined;
  await c?.end();
});

interface Line {
  id: string;
  home_entrant_id: string | null;
  away_entrant_id: string | null;
}
const linesOf = (stageId: string) =>
  sql<Line[]>`select id, home_entrant_id, away_entrant_id from fixtures where stage_id = ${stageId} order by round_no, seq_in_round, id`;
const involves = (l: Line, e: string) => l.home_entrant_id === e || l.away_entrant_id === e;
const otherSide = (l: Line, e: string) => (l.home_entrant_id === e ? l.away_entrant_id! : l.home_entrant_id!);

interface Rig { auth: AuthCtx; stageId: string; ids: string[] }
async function started(n: number, kind: "league" | "swiss" | "knockout"): Promise<Rig> {
  const { auth } = await seedOrg("pro");
  const comp = await createCompetition(auth, { ends_on: "2030-12-31", name: "D7 effect " + randomUUID().slice(0, 6), visibility: "private", branding: {} });
  const d = await createDivision(auth, comp.id, { name: "Open", slug: "o-" + randomUUID().slice(0, 6), sport_key: "generic", variant_key: "score", config: {} });
  const es = await createEntrants(
    auth,
    d.id,
    Array.from({ length: n }, (_, i) => ({ kind: "individual" as const, display_name: `P${i + 1}`, seed: i + 1, members: [] })),
  );
  const config = kind === "league" ? { legs: 1 } : kind === "swiss" ? { rounds: 3 } : {};
  const [stage] = await createStages(auth, d.id, { seq: 1, kind, name: "Stage", config, progression: null } as never);
  await startDivision(auth, d.id);
  if (kind === "swiss") await generateStageFixtures(auth, stage!.id);
  return { auth, stageId: stage!.id, ids: es.map((e) => e.id) };
}

/** League of five (four lines each): P1 has played `k` - the first finalized, the rest walkovers she won (a recorded result is played, RB5-W4). */
async function leagueWhereP1Played(k: number) {
  const r = await started(5, "league");
  const v = r.ids[0]!;
  const mine = (await linesOf(r.stageId)).filter((l) => involves(l, v));
  expect(mine, "rig: four lines each").toHaveLength(4);
  for (const [i, l] of mine.slice(0, k).entries()) {
    if (i === 0) {
      await post(r.auth, l.id, "core.start", {});
      await post(r.auth, l.id, "generic.result", l.home_entrant_id === v ? { p1Score: 3, p2Score: 0 } : { p1Score: 0, p2Score: 3 });
      expect((await post(r.auth, l.id, "core.finalize", {})).status, "rig: a finalized result").toBe("finalized");
    } else {
      expect((await post(r.auth, l.id, "core.forfeit", { by: otherSide(l, v), reason: "walkover" })).status, "rig: an ordinary walkover").toBe("forfeited");
    }
  }
  return { r, v };
}

/** The effect the dialog would state, then the withdrawal's own report. */
async function previewThenWithdraw(r: Rig, entrantId: string) {
  const effect = withdrawalEffectOf(await previewWithdrawal(r.auth, entrantId, "withdrawn"));
  const done = await withdrawEntrantCascade(r.auth, entrantId);
  return { effect, done };
}

describe.skipIf(!HAS_DB)("#254 the Withdraw dialog's sentence is what the withdrawal then does", () => {
  it("2 of 4 played is half: the 2 still to play become walkovers, and the withdrawal walks over exactly 2", async () => {
    const { r, v } = await leagueWhereP1Played(2);
    const { effect, done } = await previewThenWithdraw(r, v);
    expect(effect).toEqual({ effect: "walkovers", played: 2, total: 4, matches: 2 });
    expect([done.policy, done.walkovers, done.voided], "the withdrawal's own report").toEqual(["walkover", effect!.matches, 0]);
  }, 240_000);

  it("1 of 4 played is under half: all 4 matches are voided, and the withdrawal voids exactly 4", async () => {
    const { r, v } = await leagueWhereP1Played(1);
    const { effect, done } = await previewThenWithdraw(r, v);
    expect(effect).toEqual({ effect: "voided", played: 1, total: 4, matches: 4 });
    expect([done.policy, done.voided, done.walkovers], "the withdrawal's own report").toEqual(["expunge", effect!.matches, 0]);
  }, 240_000);

  it("nobody has played: a league voids all 4, but a Swiss and a knockout only walk over the one line they have", async () => {
    const league = await started(5, "league");
    const l = await previewThenWithdraw(league, league.ids[0]!);
    expect(l.effect, "0 of 4 is under half").toEqual({ effect: "voided", played: 0, total: 4, matches: 4 });
    expect(l.done.voided).toBe(4);

    const swiss = await started(4, "swiss");
    const onBoard = (await linesOf(swiss.stageId)).find((x) => x.home_entrant_id !== null && x.away_entrant_id !== null)!.home_entrant_id!;
    const s = await previewThenWithdraw(swiss, onBoard);
    expect(s.effect, "a Swiss never voids (2026-09-24)").toEqual({ effect: "walkovers", played: 0, total: 1, matches: 1 });
    expect([s.done.policy, s.done.walkovers, s.done.voided]).toEqual(["walkover", 1, 0]);

    const knockout = await started(4, "knockout");
    const seated = (await linesOf(knockout.stageId)).find((x) => x.home_entrant_id !== null && x.away_entrant_id !== null)!.home_entrant_id!;
    const k = await previewThenWithdraw(knockout, seated);
    expect(k.effect, "the opponent advances").toEqual({ effect: "walkovers", played: 0, total: 1, matches: 1 });
    expect([k.done.policy, k.done.walkovers, k.done.voided]).toEqual(["walkover", 1, 0]);
  }, 480_000);
});
