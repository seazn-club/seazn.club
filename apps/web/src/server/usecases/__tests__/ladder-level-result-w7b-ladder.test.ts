// W7b PR 1 T4b: a level result stands on a ladder (rulebook-W7-americano-mexicano-ladder.md RB7-D31, owner ruling 320).
//
// "A level result, in a sport that allows one (chess, football, hockey, icehockey, cricket, generic), is recorded as a draw. The
// defender holds and nobody moves." The orders below are written by hand from the RB7-D rows: "123456" reads the ladder top rung
// first, by seed. Which sports can end level is asked of the engine's own declaration for a LEAGUE stage (`reachableResultKinds`),
// which is what a table stage goes by, and the rulebook's list is the expected answer.
//
// The matches are played through the console's door (`scoreEvent`), challenges through `issueChallenge`, rules through the stage PUT.
import { afterAll, describe, expect, it } from "vitest";
import { builtinModules } from "@seazn/engine/sports";
import { stageDefaultsFor, type AnySportModule } from "@seazn/engine/sport";
import { sql } from "@/lib/db";
import { storedStageRules } from "@/lib/stage-decider-off";
import type { AuthCtx } from "@/server/api-v1/auth";
import { seedBracket } from "@/server/engine-db/__tests__/helpers/seed-bracket";
import { liveEvents, post } from "@/server/engine-db/__tests__/helpers/w2b-rig";
import { listEvents } from "../fixtures";
import { putStageRules } from "../stage-rules";
import { completeStage, getStandings, issueChallenge } from "../stages";
import { withdrawEntrantCascade } from "../withdrawal";
import { previewWithdrawal } from "../withdrawal-preview";

const HAS_DB = !!process.env.DATABASE_URL;

afterAll(async () => {
  if (!HAS_DB) return;
  const g = globalThis as { _sql?: { end(): Promise<void> } };
  const c = g._sql;
  g._sql = undefined;
  await c?.end();
});

type Ev = readonly [type: string, payload?: unknown];

/** Each sport's shortest played-out level match, as a drawn league match is recorded. */
const LEVEL_MATCH: Record<string, readonly Ev[]> = {
  boardgame: [["core.start"], ["boardgame.result", { winner: null, method: "agreement" }]],
  football: [["core.start"], ["football.period", { phase: "HT" }], ["football.period", { phase: "FT" }]],
  generic: [["core.start"], ["generic.result", { p1Score: 2, p2Score: 2 }]],
  hockey: [["core.start"], ...["Q2", "Q3", "Q4", "FT"].map((to): Ev => ["hockey.period.advance", { to }])],
  icehockey: [["core.start"], ...["P2", "P3", "FT"].map((to): Ev => ["icehockey.period.advance", { to }])],
  cricket: [["core.start"], ...[5, 7].map((wickets): Ev => ["cricket.innings.summary", { runs: 150, wickets, legalBalls: 120 }])],
};

/** The variants of a sport whose match can end level in a league, by the sport's own declaration. */
const levelVariants = (m: AnySportModule): string[] =>
  Object.entries(m.variants)
    .filter(([, cfg]) => m.reachableResultKinds(m.configSchema.parse(cfg) as never, "league").size > 0)
    .map(([key]) => key);
const LEVEL_SPORTS = (builtinModules as readonly AnySportModule[]).filter((m) => levelVariants(m).length > 0);

interface Rig {
  auth: AuthCtx;
  divisionId: string;
  stageId: string;
  /** Entrant ids by seed: `ids[0]` is P1. */
  ids: string[];
}

/** A new ladder of six in play, as the create door stores it, and one challenge on it: rung 5 (home) challenges rung 2. */
async function ladder(sport: string, variant = levelVariants(LEVEL_SPORTS.find((m) => m.key === sport)!)[0]!): Promise<Rig & { fx: string }> {
  const s = await seedBracket({ sport, variant, stageKind: "ladder", entrants: 6 });
  await sql`delete from fixtures where id = any(${s.fixtureIds}::uuid[])`; // the seed helper's own challenge, not played here
  const rows = await sql<{ id: string }[]>`select id from entrants where division_id = ${s.divisionId} order by seed`;
  const ids = rows.map((e) => e.id);
  const { fixture_id: fx } = await issueChallenge(s.auth, s.stageId, { challenger_id: ids[4]!, opponent_id: ids[1]! });
  return { auth: s.auth, divisionId: s.divisionId, stageId: s.stageId, ids, fx };
}

async function play(r: { auth: AuthCtx }, fixtureId: string, events: readonly Ev[]): Promise<void> {
  for (const [type, payload] of events) await post(r.auth, fixtureId, type, payload ?? {});
}

/** The ladder as the standings door reads it, by seed. */
const order = async (r: Rig) =>
  ((await getStandings(r.auth, r.stageId)).rows as { entrantId: string }[]).map((x) => String(r.ids.indexOf(x.entrantId) + 1)).join("");
const match = async (fixtureId: string) => {
  const [f] = await sql<{ status: string; kind: string | null }[]>`select status, outcome->>'kind' as kind from fixtures where id = ${fixtureId}`;
  return f!;
};
const resultsOf = (stageId: string) =>
  sql<{ id: string; seq: number; outcome: string }[]>`
    select id, seq::int as seq, payload->>'outcome' as outcome from ladder_events where stage_id = ${stageId} and kind = 'result' order by seq`;
const rulesOf = async (stageId: string) => (await sql<{ rules: unknown }[]>`select config->'rules' as rules from stages where id = ${stageId}`)[0]!.rules;

describe("W7b T4b: a level result stands on a ladder", () => {
  it("RB7-D31: the sports that allow a level result are the rulebook's six, by the engine's own declaration for a league", () => {
    expect(LEVEL_SPORTS.map((m) => m.key).sort()).toEqual(["boardgame", "cricket", "football", "generic", "hockey", "icehockey"]);
    expect(Object.keys(LEVEL_MATCH).sort(), "every one of them is played below").toEqual(LEVEL_SPORTS.map((m) => m.key).sort());
  });

  for (const sport of Object.keys(LEVEL_MATCH)) {
    it.skipIf(!HAS_DB)(`RB7-D31: ${sport}: a level match on a new ladder is decided as a draw, and nobody moves`, async () => {
      const r = await ladder(sport);
      await play(r, r.fx, LEVEL_MATCH[sport]!);
      const f = await match(r.fx);
      // Cricket's own word for scores level is a tie; the ladder records it as a draw like any other.
      expect([f.status, f.kind]).toEqual(["decided", sport === "cricket" ? "tie" : "draw"]);
      expect((await resultsOf(r.stageId)).map((e) => e.outcome)).toEqual(["draw"]);
      expect(await order(r)).toBe("123456");
    });
  }

  // Two shapes of an abandon: cricket's records a no-result (CK-AB-2), a level result like any other; football's decides nobody. The format
  // matrix settles the second on every ladder but a cricket one (tools/matrix/lib/scenarios/ladder-loop.ts).
  it.skipIf(!HAS_DB)("RB7-D31, CK-AB-2: an abandoned cricket match is a no-result: it stands, nobody moves, no settle is taken and Finish is not blocked", async () => {
    const r = await ladder("cricket");
    await play(r, r.fx, [["core.start"], ["core.abandon", { reason: "rain" }]]);
    expect(await match(r.fx)).toEqual({ status: "decided", kind: "no_result" });
    expect((await resultsOf(r.stageId)).map((e) => e.outcome)).toEqual(["draw"]);
    await expect(play(r, r.fx, [["core.settle", { winner: r.ids[4]!, method: "lot" }]])).rejects.toMatchObject({ code: "SETTLE_NOT_APPLICABLE" });
    expect(await order(r)).toBe("123456");
    expect((await completeStage(r.auth, r.stageId)).completed).toBe(true);
  });

  it.skipIf(!HAS_DB)("X-AB-5, RB7-D1: an abandoned football match decided nobody: the organiser settles it, and a challenger given the win leapfrogs", async () => {
    const r = await ladder("football");
    await play(r, r.fx, [["core.start"], ["core.abandon", { reason: "rain" }]]);
    expect(await match(r.fx)).toEqual({ status: "abandoned", kind: null });
    expect(await resultsOf(r.stageId)).toEqual([]);
    await play(r, r.fx, [["core.settle", { winner: r.ids[4]!, method: "lot" }]]);
    expect(await match(r.fx)).toEqual({ status: "decided", kind: "win" });
    expect(await order(r)).toBe("152346");
  });

  it.skipIf(!HAS_DB)("RB7-D31, RB7-D4: a draw corrected to a win for the challenger is a leapfrog, on the same row of the log", async () => {
    const r = await ladder("generic");
    await play(r, r.fx, LEVEL_MATCH.generic!);
    const [drawn] = await resultsOf(r.stageId);
    const card = (await listEvents(r.auth, r.fx, 0)).at(-1)!;
    await play(r, r.fx, [["core.void", { event_id: card.id }], ["generic.result", { p1Score: 3, p2Score: 2 }]]);
    expect(await resultsOf(r.stageId)).toEqual([{ id: drawn!.id, seq: drawn!.seq, outcome: "challenger" }]);
    expect(await order(r)).toBe("152346");
  });

  it.skipIf(!HAS_DB)("RB7-D31: a drawn match does not block Finish, and the finished ladder keeps its order", async () => {
    const r = await ladder("football");
    await play(r, r.fx, LEVEL_MATCH.football!);
    expect((await completeStage(r.auth, r.stageId)).completed).toBe(true);
    expect(await order(r)).toBe("123456");
  });

  it.skipIf(!HAS_DB)("RB7-D31: the ladder's table counts a draw as neither a win nor a loss", async () => {
    const r = await ladder("generic");
    await play(r, r.fx, LEVEL_MATCH.generic!);
    const rows = (await getStandings(r.auth, r.stageId)).rows as { won: number; lost: number }[];
    expect(rows).toHaveLength(6);
    expect(rows.map((x) => [x.won, x.lost])).toEqual(Array.from({ length: 6 }, () => [0, 0]));
  });

  it.skipIf(!HAS_DB)("RB7-D24, RB7-D26: a drawn match stays a draw when a player of it withdraws: no walkover, no leapfrog", async () => {
    const r = await ladder("football");
    await play(r, r.fx, LEVEL_MATCH.football!);
    await withdrawEntrantCascade(r.auth, r.ids[1]!);
    expect(await match(r.fx)).toEqual({ status: "decided", kind: "draw" });
    expect((await resultsOf(r.stageId)).map((e) => e.outcome)).toEqual(["draw"]);
    expect(await order(r), "player 2 is out, and nobody else changed places").toBe("13456");
  });

  // A level ladder match held for the organiser before this rule (`needs_decision`), as a deployment finds it stored.
  it.skipIf(!HAS_DB)("RB7-D24, RB7-D26: nor is a level match that was held before the rule, and the Withdraw dialog says so", async () => {
    const r = await ladder("football");
    await play(r, r.fx, LEVEL_MATCH.football!);
    await sql`update fixtures set status = 'needs_decision' where id = ${r.fx}`;
    const before = await liveEvents(r.fx);
    const preview = await previewWithdrawal(r.auth, r.ids[1]!, "withdrawn");
    expect(preview.stages.flatMap((s) => s.pending)).toEqual([]);
    await withdrawEntrantCascade(r.auth, r.ids[1]!);
    expect((await match(r.fx)).kind).toBe("draw");
    expect(await liveEvents(r.fx), "nothing written on the match").toBe(before);
    expect(await order(r)).toBe("13456");
  });
});

describe("W7b T4b: a ladder starts with no deciders, and plays one only when the organiser sets it", () => {
  it("RB7-D31: a new ladder stores no decider in any variant, where a new knockout stores its sport's", () => {
    let ladders = 0;
    const presets: Record<string, number> = {};
    for (const m of builtinModules as readonly AnySportModule[]) {
      for (const variant of Object.keys(m.variants)) {
        expect(storedStageRules(m, "ladder", variant, null), `${m.key}/${variant}`).toEqual({});
        ladders++;
        if (Object.keys(stageDefaultsFor(m, "knockout", variant)).length === 0) continue;
        expect(storedStageRules(m, "knockout", variant, null), `${m.key}/${variant} knockout`).toEqual(stageDefaultsFor(m, "knockout", variant));
        presets[m.key] = (presets[m.key] ?? 0) + 1;
      }
    }
    expect(ladders).toBe(builtinModules.reduce((n, m) => n + Object.keys(m.variants).length, 0));
    // Two-innings cricket has no super over to preset; every other variant of the four sports has a decider.
    expect(presets, "variants with a knockout preset").toEqual({ football: 6, cricket: 3, icehockey: 2, hockey: 3 });
  });

  it.skipIf(!HAS_DB)("RB7-D31: the create door stores a football ladder with no rules of its own, and a knockout with its preset", async () => {
    const lad = await seedBracket({ sport: "football", variant: "11-a-side", stageKind: "ladder", entrants: 2 });
    const ko = await seedBracket({ sport: "football", variant: "11-a-side", stageKind: "knockout", entrants: 2 });
    expect(await rulesOf(lad.stageId)).toBeNull();
    expect(await rulesOf(ko.stageId)).toMatchObject({ shootout: true });
  });

  // The two shapes of a decider: football's is on by its own key, chess's list also needs the tie-break switched on for the stage.
  for (const { sport, rules, wonBy } of [
    // Three kicks to none: with two left each, the other side cannot catch up.
    { sport: "football", rules: { shootout: true }, wonBy: (home: string, away: string): Ev[] => [1, 2, 3].flatMap((): Ev[] => [["football.shootout.kick", { by: home, scored: true }], ["football.shootout.kick", { by: away, scored: false }]]) },
    { sport: "boardgame", rules: { tiebreakRungs: ["blitz"] }, wonBy: (home: string): Ev[] => [["boardgame.tiebreak", { rung: "blitz", winner: home }]] },
  ]) {
    it.skipIf(!HAS_DB)(`RB7-D31, RB7-D1: ${sport}: the organiser's own decider is played after a level match and its winner leapfrogs; once removed a level match stands`, async () => {
      const r = await ladder(sport);
      await putStageRules(r.auth, r.stageId, { rules });
      expect(await rulesOf(r.stageId), "premise: the stage keeps the organiser's decider").toMatchObject(rules);
      await play(r, r.fx, LEVEL_MATCH[sport]!);
      expect((await match(r.fx)).status, "the decider is still to play").toBe("in_play");
      expect(await resultsOf(r.stageId)).toEqual([]);
      await play(r, r.fx, wonBy(r.ids[4]!, r.ids[1]!));
      expect(await match(r.fx)).toEqual({ status: "decided", kind: "win" });
      expect((await resultsOf(r.stageId)).map((e) => e.outcome)).toEqual(["challenger"]);
      expect(await order(r)).toBe("152346");

      const plain = await ladder(sport);
      await putStageRules(plain.auth, plain.stageId, { rules });
      await putStageRules(plain.auth, plain.stageId, { rules: null });
      await play(plain, plain.fx, LEVEL_MATCH[sport]!);
      expect((await match(plain.fx)).status).toBe("decided");
      expect(await order(plain)).toBe("123456");
    });
  }
});

describe("W7b T4b: a decider that leaves a ladder match level", () => {
  // Ice hockey (IIHF) with overtime on and the shoot-out off: its sport allows no draw in a league, yet a scoreless overtime ends level.
  const overtimeOnly = async () => {
    const r = await ladder("icehockey", "iihf");
    await putStageRules(r.auth, r.stageId, { rules: { shootout: false } });
    await play(r, r.fx, LEVEL_MATCH.icehockey!);
    expect((await match(r.fx)).status, "overtime is still to play").toBe("in_play");
    return r;
  };

  it.skipIf(!HAS_DB)("RB7-D31: icehockey: level after the organiser's overtime is a draw, nobody moves, and Finish is not blocked", async () => {
    const r = await overtimeOnly();
    await play(r, r.fx, [["icehockey.period.advance", { to: "FT" }]]);
    expect(await match(r.fx)).toEqual({ status: "decided", kind: "draw" });
    expect((await resultsOf(r.stageId)).map((e) => e.outcome)).toEqual(["draw"]);
    expect(await order(r)).toBe("123456");
    expect((await completeStage(r.auth, r.stageId)).completed).toBe(true);
  });

  it.skipIf(!HAS_DB)("RB7-D1: icehockey: an overtime goal by the challenger is a leapfrog", async () => {
    const r = await overtimeOnly();
    await play(r, r.fx, [["icehockey.goal", { by: r.ids[4]! }]]);
    expect(await match(r.fx)).toEqual({ status: "decided", kind: "win" });
    expect(await order(r)).toBe("152346");
  });

  // The console offers the settle there (fixture-console-ladder-tiebreak.test.tsx), so the server has to take it.
  it.skipIf(!HAS_DB)("RB7-D31: boardgame: while the organiser's tie-break is still to play, the organiser may settle the match instead", async () => {
    const r = await ladder("boardgame");
    await putStageRules(r.auth, r.stageId, { rules: { tiebreakRungs: ["blitz"] } });
    await play(r, r.fx, [...LEVEL_MATCH.boardgame!, ["core.settle", { winner: r.ids[1]!, method: "organiser" }]]);
    expect(await match(r.fx)).toEqual({ status: "decided", kind: "win" });
    expect((await resultsOf(r.stageId)).map((e) => e.outcome)).toEqual(["defender"]);
    expect(await order(r)).toBe("123456");
  });
});

describe("W7b T4b: a knockout still needs a winner", () => {
  it.skipIf(!HAS_DB)("X-BR-2, GN-KO-1: with its deciders off, a level knockout football match is held, and a level generic score is refused", async () => {
    const football = await seedBracket({ sport: "football", variant: "11-a-side", stageKind: "knockout", entrants: 2, stageRules: {} });
    await play(football, football.fixtureIds[0]!, LEVEL_MATCH.football!);
    expect(await match(football.fixtureIds[0]!)).toEqual({ status: "needs_decision", kind: "draw" });
    const generic = await seedBracket({ sport: "generic", variant: "score", stageKind: "knockout", entrants: 2 });
    await expect(play(generic, generic.fixtureIds[0]!, LEVEL_MATCH.generic!)).rejects.toMatchObject({ code: "LEVEL_RESULT_IN_BRACKET" });
  });
});
