// W7a app PR B Task 5 (RB7-S4, S7; ruling 329): match length reaches an americano/mexicano court ONLY through the stage's rules (the
// existing editor's door, `putStageRules`), and `americano-night` carries its one short set there. Expected values come from the rulebook
// and this file's own arithmetic over the events it types (a 21-15 game is 21 and 15 points; 4-2 in games is 4 and 2) - never the code
// under test; the offered set (R26) and the declared keys come from the engine.
import { afterAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { effectiveEntrantModel, stageTopKeysFor } from "@seazn/engine/sport";
import { builtinModules } from "@seazn/engine/sports";
import { sql } from "@/lib/db";
import { templatesForSport } from "@/lib/format-templates";
import type { AuthCtx } from "@/server/api-v1/auth";
import { americanoView } from "../americano";
import { createEntrants } from "../entrants";
import { startDivision } from "../schedule";
import { scoreEvent } from "../scoring";
import { generateStageFixtures } from "../stages";
import { putStageRules } from "../stage-rules";
import { createFromTemplate } from "../templates";
import { fixturesOf, truthRig } from "./_americano-truth-rig";
import { seedOrg } from "./_seed";

const HAS_DB = !!process.env.DATABASE_URL;

afterAll(async () => {
  if (!HAS_DB) return;
  const globalForDb = globalThis as { _sql?: { end(): Promise<void> } };
  const client = globalForDb._sql;
  globalForDb._sql = undefined;
  await client?.end();
});

const OFFERED = builtinModules.filter((m) => templatesForSport(m.key, effectiveEntrantModel(m.entrantModel, null).kinds).some((t) => t.key === "americano"));
const STANDARD: Readonly<Record<string, string>> = { badminton: "bwf", carrom: "icf", generic: "score", tabletennis: "bo5", tennis: "tour" };

type Side = "home" | "away";
interface Ev {
  type: string;
  payload: Record<string, unknown>;
}
/** Who wins each unit of a game won `h`-`a`: alternating while both are short of the lower score, then the winner's rest. */
function race(h: number, a: number): Side[] {
  const out: Side[] = [];
  for (let i = 0; i < Math.min(h, a); i++) out.push("home", "away");
  for (let i = 0; i < Math.abs(h - a); i++) out.push(h > a ? "home" : "away");
  return out;
}
const tennisGames = (h: number, a: number, ids: Record<Side, string>): Ev[] =>
  race(h, a).flatMap((s) => Array.from({ length: 4 }, () => ({ type: "tennis.point", payload: { by: ids[s] } })));

async function post(auth: AuthCtx, fixtureId: string, events: readonly Ev[]): Promise<void> {
  const [{ s }] = await sql<{ s: number }[]>`select coalesce(max(seq), 0)::int as s from score_events where fixture_id = ${fixtureId}`;
  let seq = s;
  for (const ev of [...(seq === 0 ? [{ type: "core.start", payload: {} }] : []), ...events])
    seq = (await scoreEvent(auth, fixtureId, { expected_seq: seq, type: ev.type, payload: ev.payload } as never)).seq;
}
const statusOf = async (id: string) => (await sql<{ status: string }[]>`select status from fixtures where id = ${id}`)[0]!.status;

describe("W7a PR B Task 5: match length through the stage's rules (RB7-S4, 329)", () => {
  it.skipIf(!HAS_DB)("RB7-S4 a stage bestOf 1 saves on americano and mexicano stages in each offered sport", async () => {
    // differential: Task 1 row 9 - generic declares no match-scope key (engine 12.0.0 ruleKeys), so its two cells are refused by name
    // (UNKNOWN_RULE_KEY), never saved; the other eight save and read back.
    let saved = 0;
    let refused = 0;
    for (const m of OFFERED) {
      const declares = stageTopKeysFor(m as never, "americano", null).has("bestOf");
      for (const mode of ["americano", "mexicano"] as const) {
        const r = await truthRig({ sport: m.key, variant: STANDARD[m.key], mode, generate: false, start: false });
        if (declares) {
          await putStageRules(r.auth, r.stageId, { rules: { bestOf: 1 } });
          const [st] = await sql<{ config: { rules?: Record<string, unknown> } }[]>`select config from stages where id = ${r.stageId}`;
          expect(st!.config.rules, `${m.key}/${mode}: stored`).toMatchObject({ bestOf: 1 });
          saved++;
        } else {
          await expect(putStageRules(r.auth, r.stageId, { rules: { bestOf: 1 } }), `${m.key}/${mode}`).rejects.toMatchObject({ code: "UNKNOWN_RULE_KEY" });
          refused++;
        }
      }
    }
    expect([saved, refused], "10 cells: eight save, generic's two are refused").toEqual([8, 2]);
  }, 300_000);

  it.skipIf(!HAS_DB)("RB7-S4 a badminton americano under stage bestOf 1 decides after one game and the table banks 21 / 15", async () => {
    // differential: without the rule the same 21-15 game leaves the court in play (bwf is best of 3).
    const r = await truthRig({ sport: "badminton", variant: "bwf", rounds: 1, generate: false, start: false });
    await putStageRules(r.auth, r.stageId, { rules: { bestOf: 1 } });
    await generateStageFixtures(r.auth, r.stageId);
    await startDivision(r.auth, r.divisionId);
    const [c] = (await fixturesOf(r.stageId)).filter((f) => f.round_no === 1);
    const game = (ids: Record<Side, string>): Ev[] => race(21, 15).map((s) => ({ type: "badminton.rally", payload: { wonBy: ids[s] } }));
    await post(r.auth, c!.id, game({ home: c!.home, away: c!.away }));
    expect(await statusOf(c!.id), "one game decides the court").toBe("decided");
    const view = await americanoView(r.auth, r.stageId);
    const m = view.rounds.flatMap((x) => x.matches).find((x) => x.fixture_id === c!.id)!;
    expect([m.team1.score, m.team2.score], "the court's own figures").toEqual([21, 15]);
    const homeP = view.leaderboard.filter((row) => m.team1.players.some((p) => p.person_id === row.person_id));
    expect(homeP.map((row) => row.points), "both home players bank 21").toEqual([21, 21]);
    // The view hands the panel the scorer's address (fixture number and href).
    expect(m.fixture_no, "the fixture's own number").toBeGreaterThan(0);
    expect(m.href).toMatch(new RegExp(`^/o/[^/]+/c/[^/]+/d/[^/]+/f/${m.fixture_no}$`));
  }, 300_000);
});

describe("W7a PR B Task 5: americano-night's one short set (RB7-S7, 329)", () => {
  async function night() {
    for (const key of ["tennis"]) {
      const mod = builtinModules.find((m) => m.key === key)!;
      await sql`insert into sports (key, name, module_version, position_catalog) values (${mod.key}, ${mod.key}, ${mod.version}, ${sql.json(mod.positions as never)}) on conflict (key) do nothing`;
      for (const [variantKey, config] of Object.entries(mod.variants))
        await sql`insert into sport_variants (sport_key, key, name, config, is_system) values (${mod.key}, ${variantKey}, ${variantKey}, ${sql.json((config ?? {}) as never)}, true) on conflict do nothing`;
    }
    const { auth } = await seedOrg("pro");
    const res = await createFromTemplate(auth, { template_key: "americano-night", name: `night ${randomUUID().slice(0, 6)}`, ends_on: "2030-12-31", visibility: "private" });
    const stageId = res.divisions[0]!.stages[0]!.id;
    const [stage] = await sql<{ division_id: string; config: Record<string, unknown> }[]>`select division_id, config from stages where id = ${stageId}`;
    const persons: string[] = [];
    for (let i = 0; i < 8; i++) {
      const [p] = await sql<{ id: string }[]>`insert into persons (org_id, full_name, consent) values (${auth.orgId}, ${"Night " + (i + 1)}, ${sql.json({})}) returning id`;
      persons.push(p!.id);
    }
    await createEntrants(auth, stage!.division_id, persons.map((person_id, i) => ({ kind: "individual" as const, display_name: `Player ${i + 1}`, seed: i + 1, members: [{ person_id, is_captain: false, roles: [] }] })));
    await generateStageFixtures(auth, stageId);
    await startDivision(auth, stage!.division_id);
    return { auth, stageId, divisionId: stage!.division_id, config: stage!.config };
  }

  it.skipIf(!HAS_DB)("RB7-S7 americano-night instantiates and a court plays one short set: 4-2 banks 4 / 2 games; 4-4 goes to a tie-break to 5, never a 10-point match tie-break", async () => {
    // differential: Task 1 rows 8, 10 - under the variant alone (best of 3, match tie-break to 10) a 4-2 set leaves the court in play.
    const t = await night();
    expect(t.config.rules, "the stage carries the template's rules").toMatchObject({ bestOf: 1, finalSet: "same" });
    const [division] = await sql<{ variant_key: string }[]>`select variant_key from divisions where id = ${t.divisionId}`;
    expect(division!.variant_key, "329: the variant is kept").toBe("doubles-noad-mtb10");
    const [a, b] = (await fixturesOf(t.stageId)).filter((f) => f.round_no === 1);
    const ids = (f: { home: string; away: string }) => ({ home: f.home, away: f.away });

    // 4-2: one short set decides, banking games 4 and 2.
    await post(t.auth, a!.id, tennisGames(4, 2, ids(a!)));
    expect(await statusOf(a!.id), "4-2 in games decides the court").toBe("decided");
    const view = await americanoView(t.auth, t.stageId);
    const m = view.rounds.flatMap((x) => x.matches).find((x) => x.fixture_id === a!.id)!;
    expect([m.team1.score, m.team2.score]).toEqual([4, 2]);

    // 4-4: the set's own tie-break, to 5. Four straight points do not end it; the fifth does (a 10-point match tie-break would still be open).
    await post(t.auth, b!.id, tennisGames(4, 4, ids(b!)));
    expect(await statusOf(b!.id), "4-4 is level: the court is still in play").toBe("in_play");
    const tb = (n: number): Ev[] => Array.from({ length: n }, () => ({ type: "tennis.point", payload: { by: b!.home } }));
    await post(t.auth, b!.id, tb(4));
    expect(await statusOf(b!.id), "4-0 in the tie-break is short of 5").toBe("in_play");
    await post(t.auth, b!.id, tb(1));
    expect(await statusOf(b!.id), "5 points end the tie-break and the set").toBe("decided");
    const after = await americanoView(t.auth, t.stageId);
    const m2 = after.rounds.flatMap((x) => x.matches).find((x) => x.fixture_id === b!.id)!;
    expect([m2.team1.score, m2.team2.score], "the tie-break winner's set is 5-4 in games").toEqual([5, 4]);
  }, 300_000);
});
