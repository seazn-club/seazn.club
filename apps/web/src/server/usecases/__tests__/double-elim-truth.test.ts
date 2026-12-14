// W6 double elimination, app PR A, Task 1 (R5, R20): the TRUTH RUN on the `double_elim` row, and the pins that hold today.
//
// Two kinds of test live here.
//
//  1. PINS (green on main, kept): n=2 and n=3 stay offered (RB6-E3, E4; ruling 304), a double elimination offers no third
//     place (RB6-M4), the gate still covers exactly double elimination and page playoff (RB6-N1). Expected values are
//     the rulebook's (`rulebook-W6-double-elim.md` §5) and the engine's own generator output, never a count typed from what
//     the app stores today.
//
//  2. OBSERVATIONS (8, one `it` each): every "today" the W6 design states was a READ of the code. A behavioural gap only
//     enters the backlog once it is SEEN (R5), so each observation drives the real usecases and prints one
//     `OBSERVED <id>: <what>` line the controller copies into the truth-run record. An observation asserts nothing about
//     the gap it looks at (it must not turn red the day the gap is fixed); it asserts only that it reached the state it
//     describes (a premise guard), so a rig that silently stopped reaching it fails loudly instead of printing a lie.
//     The file's last `it` counts the lines: eight.
//     Task 12 flipped observation 4's MB-007 and MB-010 sweeps: they now assert the FIXED truth (no size throws) and say which sizes used to.
//
// Real Postgres; skipped without DATABASE_URL. single-sport notes: badminton carries the bracket observations (the
// bracket reads no sport field); chess (boardgame) is used once, for the drawn-game observation; generic carries the fed
// draw (the league feeding it needs a cheap result writer); the MB-009 pin runs both badminton and generic (the catalogue
// cell is `double_elim|generic`).
//
// TO RUN (scoped, never the full suite; needs the seazn-local-env label's database):
//   cd <worktree>/apps/web && eval "$(~/.claude/skills/seazn-local-env/scripts/seazn-env.sh env --label <label>)" && \
//   npx vitest run --reporter=default --reporter=json --outputFile.json=<tmp>/t1.json \
//     src/server/usecases/__tests__/double-elim-truth.test.ts; echo EXIT=$?
// Read `numPassedTests` / `numTotalTests` / `numFailedTestSuites` from the JSON; the `OBSERVED` lines are `console.log` output,
// which only the default reporter shows. The last `it` reads the lines the observations printed, so it is red under a `-t`
// filter and without a database (zero observations is a failure, not a pass).
import { afterAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { EngineError } from "@seazn/engine/core";
import { generateDoubleElim } from "@seazn/engine/scheduling";
import { sql } from "@/lib/db";
import { isByeLine } from "@/lib/bye-line";
import { doubleElimDeadLines } from "../../../../../../packages/reference/src/index.ts";
import { formatKnobsShown } from "@/lib/division-builder/format-choice";
import { invalidateOrgEntitlements } from "@/lib/entitlements";
import { HttpError } from "@/lib/errors";
import type { AuthCtx } from "@/server/api-v1/auth";
import { ENGINE_HTTP } from "@/server/api-v1/http";
import { appendEvent } from "@/server/engine-db";
import { fixtureRow, playBadminton, post, rowsOf, type FixtureRow } from "@/server/engine-db/__tests__/helpers/w2b-rig";
import { createCompetition } from "../competitions";
import { createDivision, patchDivision } from "../divisions";
import { createEntrants, patchEntrant } from "../entrants";
import { stageNeedsDoubleElimGate } from "../format-gates";
import { applySchedule, autoSchedule, putScheduleSettings, startDivision } from "../schedule";
import { completeStage, confirmSeedProposal, createStages, generateStageFixtures } from "../stages";
import { createCourt, createVenue } from "../venues";
import { withdrawEntrantCascade } from "../withdrawal";
import { GENERIC_CONFIG, seedOrg } from "./_seed";

const HAS_DB = !!process.env.DATABASE_URL;

afterAll(async () => {
  if (!HAS_DB) return;
  const g = globalThis as { _sql?: { end(): Promise<void> } };
  const client = g._sql;
  g._sql = undefined;
  await client?.end();
});

// ─── the OBSERVED ledger ───────────────────────────────────────────────────────────────────────────────────────────────

const observed: string[] = [];
function observe(id: string, what: string): void {
  const line = `OBSERVED ${id}: ${what}`;
  observed.push(line);
  console.log(line);
}

/** An error as the answer a caller would get: class, the HTTP status the API would send, the code, the message. */
function answer(err: unknown): string {
  if (err instanceof HttpError) {
    const e = err as HttpError & { code?: string; featureKey?: string; extra?: unknown };
    return `HttpError status=${e.status} code=${e.code ?? "-"} featureKey=${e.featureKey ?? "-"} message=${JSON.stringify(e.message)}`;
  }
  if (EngineError.is(err)) {
    return `EngineError code=${err.code} httpStatus=${ENGINE_HTTP[err.code] ?? "unmapped"} message=${JSON.stringify(err.message)} data=${JSON.stringify(err.data ?? null)}`;
  }
  const e = err as Error;
  return `${e?.constructor?.name ?? typeof err} message=${JSON.stringify(e?.message ?? String(err))}`;
}

async function attempt<T>(run: () => Promise<T>): Promise<{ ok: true; value: T } | { ok: false; says: string }> {
  try {
    return { ok: true, value: await run() };
  } catch (err) {
    return { ok: false, says: answer(err) };
  }
}

// ─── the rig ───────────────────────────────────────────────────────────────────────────────────────────────────────────

interface SportPick { sport_key: string; variant_key: string; config: Record<string, unknown> }
const BADMINTON: SportPick = { sport_key: "badminton", variant_key: "bwf", config: {} };
const GENERIC: SportPick = { sport_key: "generic", variant_key: "score", config: GENERIC_CONFIG };

interface Rig {
  auth: AuthCtx;
  divisionId: string;
  competitionId: string;
  entrants: string[];
  stageId: string;
  courts: string[];
}

/** A pro org, a division of `n` seeded individuals, two courts and saved schedule settings, and one stage of `kind`
 *  (generated unless `generate` is false). */
async function rig(
  n: number,
  opts: { generate?: boolean; kind?: "double_elim"; config?: Record<string, unknown>; sport?: SportPick } = {},
): Promise<Rig> {
  const { auth } = await seedOrg("pro");
  const suffix = randomUUID().slice(0, 8);
  const comp = await createCompetition(auth, { ends_on: "2030-12-31", name: "W6 truth " + suffix, visibility: "private", branding: {} });
  const sport = opts.sport ?? BADMINTON;
  const division = await createDivision(auth, comp.id, { name: "Open", slug: "open-" + suffix, ...sport });
  const created = await createEntrants(
    auth,
    division.id,
    Array.from({ length: n }, (_, i) => ({ kind: "individual" as const, display_name: `E${i + 1}`, seed: i + 1, members: [] })),
  );
  const venue = await createVenue(auth, { name: "Main " + suffix, sort: 0 });
  const courts = [
    (await createCourt(auth, venue.id, { name: "Court 1", sort: 0, tags: [] })).id,
    (await createCourt(auth, venue.id, { name: "Court 2", sort: 1, tags: [] })).id,
  ];
  await putScheduleSettings(auth, division.id, {
    config: { startAt: "2030-08-01T09:00:00.000Z", matchMinutes: 30, gapMinutes: 0, courts, perEntrantMinRest: 0, blackouts: [], sessionWindows: [] },
    tz: "UTC",
  });
  const [stage] = await createStages(auth, division.id, { seq: 1, kind: opts.kind ?? "double_elim", name: "DE", config: opts.config ?? {}, progression: null });
  if (opts.generate !== false) await generateStageFixtures(auth, stage!.id);
  return { auth, divisionId: division.id, competitionId: comp.id, entrants: created.map((e) => e.id), stageId: stage!.id, courts };
}

/** Generate's rows with the court each holds, keyed by `ext_key`. */
async function laidOut(stageId: string) {
  return sql<{ ext_key: string; status: string; court_id: string | null; scheduled_at: Date | null; home: string | null; away: string | null; home_label: string | null; away_label: string | null }[]>`
    select ext_key, status, court_id, scheduled_at, home_entrant_id as home, away_entrant_id as away,
           home_slot_label ->> 'key' as home_label, away_slot_label ->> 'key' as away_label
      from fixtures where stage_id = ${stageId} order by round_no, seq_in_round`;
}

/** BUILD the whole stage and apply it, the way the Schedule tab's "Build" does. */
async function buildAndApply(auth: AuthCtx, stageId: string): Promise<number> {
  const build = await autoSchedule(auth, stageId, { only_unlocked: false, mode: "build" });
  await applySchedule(auth, stageId, {
    assignments: build.assignments.map((a) => ({ fixture_id: a.fixture_id, scheduled_at: a.scheduled_at, court_id: a.court_id })),
    source: "auto",
  });
  return build.assignments.length;
}

const extKeys = async (stageId: string) => (await rowsOf(stageId)).map((r) => r.ext_key!).sort();

// ─── PINS ──────────────────────────────────────────────────────────────────────────────────────────────────────────────

/** The decided-by-home-win writer for the two sports the MB-009 sweep runs. */
async function homeWinsLine(auth: AuthCtx, sport: SportPick, id: string): Promise<void> {
  if (sport === BADMINTON) {
    await playBadminton(auth, id, true);
    return;
  }
  await post(auth, id, "core.start");
  await post(auth, id, "generic.result", { p1Score: 2, p2Score: 1 });
  const row = await fixtureRow(id);
  if (row.status !== "decided") throw new Error(`rig: generic line ${row.ext_key} did not decide (${row.status})`);
}

/** The first scheduled line of `prefix`'s lane with exactly one entrant seated and a real (not bye-stamped) empty seat: the entrant
 *  there waits on a TBD opponent. */
async function waiterIn(stageId: string, prefix: "wb-" | "lb-"): Promise<{ line: FixtureRow; entrant: string } | undefined> {
  for (const f of await rowsOf(stageId)) {
    if (!f.ext_key?.startsWith(prefix) || f.status !== "scheduled") continue;
    const homeSeated = f.home_entrant_id !== null;
    if (homeSeated === (f.away_entrant_id !== null)) continue;
    const emptyLabel = homeSeated ? f.away_slot_label?.key : f.home_slot_label?.key;
    if (emptyLabel === "bracket.slot.bye") continue;
    return { line: f, entrant: (homeSeated ? f.home_entrant_id : f.away_entrant_id)! };
  }
  return undefined;
}

type Mb009Result = { combos: number; checked: number; lines: string[]; failures: string[] };
const MB009_SPORTS = [BADMINTON, GENERIC];
const MB009_SIZES = [5, 8];
const MB009_ROLES = ["wb-", "lb-"] as const;
const MB009_DOORS = ["patchEntrant", "withdrawEntrantCascade"] as const;
const MB009_COMBOS = MB009_SPORTS.length * MB009_SIZES.length * MB009_ROLES.length * MB009_DOORS.length;
const MB007_SIZES = [2, 3, 4, 5, 6, 7, 8, 16];
const MB010_SIZES = [3, 4, 5, 6, 7, 8, 16];
/** A test's wall-clock budget from the rigs it drives: a floor plus a per-rig cost (a rig is a pro org, a division, a Generate, and
 *  usually a Start). Measured ~20 s a rig under load; 25 s leaves headroom. A flat number beside a derived count is a latent red. */
function rigBudget(rigs: number): number {
  return 60_000 + rigs * 25_000;
}
let mb009Memo: Promise<Mb009Result> | undefined;
/** MB-009 (catalogue: "double elim withdraw of an entrant waiting on a TBD opponent is refused, 422 WRONG_PHASE"). Every combination of
 *  sport (badminton, generic), field size (5, 8), seat role (an entrant waiting on a winners'-bracket seat, one waiting on a losers'-
 *  bracket seat) and door (`patchEntrant`, `withdrawEntrantCascade`): Start, find who waits on a TBD seat (playing the first seated
 *  line first when nobody does yet), withdraw them. Memoised: the pin and observation 4 read the same run. */
function mb009Sweep(): Promise<Mb009Result> {
  mb009Memo ??= (async () => {
    const out: Mb009Result = { combos: 0, checked: 0, lines: [], failures: [] };
    for (const sport of MB009_SPORTS) for (const n of MB009_SIZES) for (const role of MB009_ROLES) for (const door of MB009_DOORS) {
      out.combos++;
      const tag = `${sport.sport_key} n=${n} ${role === "wb-" ? "WB" : "LB"}-waiter via ${door}`;
      const r = await rig(n, { sport });
      await startDivision(r.auth, r.divisionId);
      let w = role === "wb-" ? await waiterIn(r.stageId, role) : undefined;
      if (w === undefined) {
        const first = (await rowsOf(r.stageId)).find((f) => f.status === "scheduled" && f.home_entrant_id !== null && f.away_entrant_id !== null);
        if (first === undefined) throw new Error(`rig: ${tag}: no seated line to play`);
        await homeWinsLine(r.auth, sport, first.id);
        w = await waiterIn(r.stageId, role);
      }
      if (w === undefined) throw new Error(`rig: ${tag}: nobody waits on a TBD ${role} seat`);
      const target = w.entrant;
      const res = await attempt(async () => (door === "patchEntrant" ? await patchEntrant(r.auth, target, { status: "withdrawn" }) : await withdrawEntrantCascade(r.auth, target, {})));
      const [e] = await sql<{ status: string }[]>`select status from entrants where id = ${target}`;
      const ok = res.ok && e!.status === "withdrawn";
      out.lines.push(`${tag} (waiting in ${w.line.ext_key}): ${res.ok ? "accepted" : res.says}; status=${e!.status}`);
      if (ok) out.checked++;
      else out.failures.push(out.lines[out.lines.length - 1]!);
    }
    return out;
  })();
  return mb009Memo;
}

describe.skipIf(!HAS_DB)("W6 truth run: the pins that hold on main", () => {
  // W6 app B Task 9: a stage created with no setting is stored with the reset ON; these three pins are the rulebook's line sets WITHOUT the reset (RB6-E3, E4:
  // "one winners' match and a grand final"), so the rig says "single match". The reset-on shapes are double-elim-reset-setting.test.ts's differential.
  it("X-DE-16 W6 n=2: one winners' match, no losers' match, a grand final of the same pair", async () => {
    const r = await rig(2, { config: { bracketReset: false } });
    const keys = await extKeys(r.stageId);
    // RB6-E3 (rulebook §5, "Small fields"): two entrants play one winners' match and a grand final. Both lines are real.
    expect(keys, "RB6-E3: the stored line set at n=2").toEqual(["gf", "wb-r0-i0"]);
    // The engine's own declaration of the same shape (derived from the generator, not from the stored rows).
    const engineKeys = generateDoubleElim({ entrants: ["a", "b"] }).fixtures.map((f) => f.id).sort();
    expect(engineKeys, "the engine draws the same two lines").toEqual(keys);
    const rows = await rowsOf(r.stageId);
    const wb = rows.find((x) => x.ext_key === "wb-r0-i0")!;
    const gf = rows.find((x) => x.ext_key === "gf")!;
    expect([wb.home_entrant_id, wb.away_entrant_id].sort(), "RB6-E3: the winners' match seats both entrants").toEqual([...r.entrants].sort());
    expect(isByeLine(wb), "the winners' match is a real match").toBe(false);
    expect(wb.winner_to_fixture, "its winner goes to the grand final").toBe(gf.id);
    expect(wb.loser_to_fixture, "its loser goes to the grand final too (the grand final's other seat)").toBe(gf.id);
  });

  it("X-DE-16 W6 n=3: seed 1 holds the bye; six lines, four of them matches", async () => {
    const r = await rig(3, { config: { bracketReset: false } });
    const keys = await extKeys(r.stageId);
    // RB6-E4 and the engine's bracket shape: k = 2 winners' rounds, two losers' rounds, so the losers' final `lb-r1-i0` exists.
    const SIX = ["gf", "lb-r0-i0", "lb-r1-i0", "wb-r0-i0", "wb-r0-i1", "wb-r1-i0"];
    expect(keys, "RB6-E4: the stored line set at n=3").toEqual(SIX);
    expect(generateDoubleElim({ entrants: ["a", "b", "c"] }).fixtures.map((f) => f.id).sort(), "the engine draws the same six").toEqual(SIX);

    const rows = await rowsOf(r.stageId);
    const by = new Map(rows.map((x) => [x.ext_key!, x]));
    const seed1 = r.entrants[0]!;
    // wb-r0-i0 is the bye: seed 1's line, no opponent, decided without play.
    const bye = by.get("wb-r0-i0")!;
    expect(isByeLine(bye), "wb-r0-i0 is the bye line").toBe(true);
    expect([bye.home_entrant_id, bye.away_entrant_id].filter((x) => x !== null), "seed 1 holds the bye").toEqual([seed1]);
    // Seed 1 already sits in winners' round 2 (the WB final).
    const wbFinal = by.get("wb-r1-i0")!;
    expect([wbFinal.home_entrant_id, wbFinal.away_entrant_id].includes(seed1), "RB6-E4: seed 1 sits in the winners' final").toBe(true);
    // lb-r0-i0 has ONE dead seat: it is fed, on one side, by the LOSER of the bye line (a bye names no loser).
    const lb0 = by.get("lb-r0-i0")!;
    expect(bye.loser_to_fixture, "the bye line's loser edge points at lb-r0-i0").toBe(lb0.id);
    const lb0FedByBye = rows.filter((x) => x.loser_to_fixture === lb0.id || x.winner_to_fixture === lb0.id);
    expect(lb0FedByBye.map((x) => x.ext_key).sort(), "lb-r0-i0 is fed by the two round-1 lines").toEqual(["wb-r0-i0", "wb-r0-i1"]);
    // RB6-E4 / rulebook B1: `lb-r0-i0` has exactly ONE dead seat, and it is the seat the bye line's loser edge feeds. Read off the stored
    // rows and the engine's own feed declaration, not typed: the engine says which two lines feed `lb-r0-i0`, the stored edge says
    // which seat each feeds, and a feeder that is a bye line names no loser.
    const engineLb0 = generateDoubleElim({ entrants: ["a", "b", "c"] }).fixtures.find((f) => f.id === "lb-r0-i0")!;
    expect(engineLb0.homeFrom !== undefined && engineLb0.awayFrom !== undefined, "the engine feeds lb-r0-i0 from two lines").toBe(true);
    const seatFeeders = rows.filter((x) => x.loser_to_fixture === lb0.id);
    expect(seatFeeders.map((x) => [x.ext_key, x.loser_to_slot]).sort(), "each seat of lb-r0-i0 is fed by one round-1 loser edge").toEqual([["wb-r0-i0", 1], ["wb-r0-i1", 2]]);
    expect(seatFeeders.filter((x) => isByeLine(x)).map((x) => x.ext_key), "RB6-E4: exactly one dead seat, fed by the bye").toEqual(["wb-r0-i0"]);
    expect([lb0.home_entrant_id, lb0.away_entrant_id], "no one sits on lb-r0-i0 before play").toEqual([null, null]);
    // The four matches to play: 2 v 3, the winners' final, the losers' final, the grand final. Every other line is the bye or the
    // one-dead line; the bye lines of the whole stage are exactly `wb-r0-i0`.
    const match = ["wb-r0-i1", "wb-r1-i0", "lb-r1-i0", "gf"];
    const twoVThree = by.get("wb-r0-i1")!;
    expect([twoVThree.home_entrant_id, twoVThree.away_entrant_id].sort(), "RB6-E4: the one real round-1 match is 2 v 3").toEqual([r.entrants[1], r.entrants[2]].sort());
    let checked = 0;
    for (const k of match) {
      expect(isByeLine(by.get(k)!), `${k} is not a bye line`).toBe(false);
      checked++;
    }
    expect(checked, "anti-vacuity: four lines checked").toBe(4);
  });

  it("X-DE-16 W6 at n=3 the drawn bye and the one-dead LB 1.1 are the bye lines", async () => {
    // Flipped by W6 app A Task 4 (it pinned today's defect: only `wb-r0-i0` was a bye line). RB6-E4 / RB6-B1: `lb-r0-i0` (LB 1.1) has one dead
    // seat, so it is a bye line to the one predicate (it carries the draw mark, the bye key with params.from "draw"); the reference
    // (`doubleElimDeadLines(3)`) names it as the one dead line. The expected set is the drawn bye plus the reference's lines.
    const r = await rig(3, { config: { bracketReset: false } });
    const rows = await rowsOf(r.stageId);
    expect(rows.length, "anti-vacuity: six lines read").toBe(6);
    const ref = doubleElimDeadLines(3).map((d) => `lb-r${d.round - 1}-i${d.game - 1}`);
    expect(ref, "premise: the reference names one dead line at n=3").toEqual(["lb-r0-i0"]);
    expect(rows.filter((x) => isByeLine(x)).map((x) => x.ext_key).sort(), "the drawn bye and the reference's dead line").toEqual(["wb-r0-i0", ...ref].sort());
  }, rigBudget(1));

  it("W6 MB-009: an entrant waiting on a TBD seat can be withdrawn, in both lanes, through both doors (pin of today's accepted behaviour)", async () => {
    // MB-009 ("double elim withdraw of an entrant waiting on a TBD opponent is refused, 422 WRONG_PHASE") did not reproduce through
    // the usecases. This is the counted check behind that verdict, 2 sports x 2 sizes x 2 lanes x 2 doors; if a combination fails it
    // IS the reproduction (the failing lines are the message). A later task that changes withdrawal flips it knowingly.
    const res = await mb009Sweep();
    expect(res.combos, "anti-vacuity: every combination of the four lists was enumerated").toBe(MB009_COMBOS);
    expect(MB009_COMBOS, "anti-vacuity: the lists give 16").toBe(16);
    expect(res.failures, "MB-009: no combination is refused").toEqual([]);
    expect(res.checked, "every enumerated combination was driven and accepted").toBe(res.combos);
    expect(res.checked).toBeGreaterThan(0);
  }, rigBudget(MB009_COMBOS));

  it("X-TP-8 W6 third place is not offered on a double elimination", () => {
    // RB6-M4 (rulebook §5): no third-place match is offered on a double elimination. The builder's knob is shown only for a
    // template that draws a `knockout` stage (format-choice.ts `hasKnockoutStage`).
    expect(formatKnobsShown("double_elim").thirdPlace, "RB6-M4: the double_elim template shows no Third place control").toBe(false);
    // The positive pair: a knockout template does show it, so the false above is not an artefact of the question.
    expect(formatKnobsShown("knockout").thirdPlace, "positive pair: the knockout template shows it").toBe(true);
  });

  it("X-TP-8 W6 the stage card mounts Third place for a knockout stage only", async () => {
    // A SOURCE pin on `components/v2/stages-panel.tsx`: #170 mounts <StageThirdPlace> twice (the control inside Match rules, through
    // a prop; the problems on the card) and a prop mount cannot render in this node-environment suite. Every mount sits directly
    // behind `thirdPlace &&`, and `thirdPlace` is null for every stage but a `stage.kind === "knockout"` one. Widening that
    // condition (to `!== "double_elim"`, or dropping it), or mounting past it, turns this red.
    const { readFileSync } = await import("node:fs");
    const { resolve } = await import("node:path");
    const src = readFileSync(resolve(__dirname, "../../../components/v2/stages-panel.tsx"), "utf8");
    const mounts = src.match(/<StageThirdPlace\b/g) ?? [];
    expect(mounts.length, "anti-vacuity: the panel mounts <StageThirdPlace> twice").toBe(2);
    const guarded = src.match(/\bthirdPlace && \(?\s*<StageThirdPlace\b/g) ?? [];
    expect(guarded.length, "RB6-M4: every mount sits behind `thirdPlace &&`").toBe(mounts.length);
    expect((src.match(/\bconst thirdPlace\b/g) ?? []).length, "one declaration to guard").toBe(1);
    expect(src, "RB6-M4: `thirdPlace` is knockout-only, null otherwise").toMatch(/const thirdPlace =\s*stage\.kind === "knockout"\s*\?\s*\{[^{}]*\}\s*:\s*null;/);
  });
});

describe("W6 truth run: the gate pin", () => {
  it("W6 the double-elimination gate still covers exactly double elimination and page playoff", () => {
    // RB6-N1 (rulebook §5): one entitlement (`formats.double_elim`) covers the two kinds, on purpose. Nothing in W6 edits it.
    const gated = ["double_elim", "page_playoff", "knockout", "stepladder", "league", "group", "swiss", "americano", "ladder"].filter((k) => stageNeedsDoubleElimGate(k));
    expect(gated.sort(), "RB6-N1: exactly these two kinds").toEqual(["double_elim", "page_playoff"]);
  });
});

// ─── OBSERVATIONS ──────────────────────────────────────────────────────────────────────────────────────────────────────

describe.skipIf(!HAS_DB)("W6 truth run: the driving observations (design §6.2, §9, §11)", () => {
  it("W6 observation 1 (carried 1): which lines of a field of five hold a court after Generate, BUILD and apply", async () => {
    const r = await rig(5);
    const before = await laidOut(r.stageId);
    const lb = (k: string) => before.find((x) => x.ext_key === k)!;
    // premise: the three lines the design names are stored, and `lb-r0-i1` (both feeders dead) is already void at Generate
    expect(before.map((x) => x.ext_key).sort(), "premise: n=5 stores the 5-field double elimination").toContain("lb-r0-i1");
    const placed = await buildAndApply(r.auth, r.stageId);
    const after = await laidOut(r.stageId);
    const held = after.filter((x) => x.court_id !== null).map((x) => x.ext_key);
    const heldLb = ["lb-r0-i0", "lb-r0-i1", "lb-r1-i0", "lb-r1-i1", "lb-r2-i0", "lb-r3-i0"].filter((k) => after.some((x) => x.ext_key === k));
    expect(after.length, "premise: the board was read back").toBeGreaterThan(0);
    observe(
      "carried-1",
      `n=5 Generate -> BUILD(${placed} assignments) -> apply: lines holding a court_id = [${held.join(", ")}]; ` +
        `before BUILD lb-r0-i0=${lb("lb-r0-i0").status}/${lb("lb-r0-i0").home_label ?? "-"}|${lb("lb-r0-i0").away_label ?? "-"}, ` +
        `lb-r0-i1=${lb("lb-r0-i1").status}/${lb("lb-r0-i1").home_label ?? "-"}|${lb("lb-r0-i1").away_label ?? "-"}, ` +
        `lb-r1-i1=${lb("lb-r1-i1")?.status ?? "(absent)"}; court held by lb-r0-i0=${after.find((x) => x.ext_key === "lb-r0-i0")?.court_id !== null}, ` +
        `lb-r0-i1=${after.find((x) => x.ext_key === "lb-r0-i1")?.court_id !== null}, lb-r1-i1=${after.find((x) => x.ext_key === "lb-r1-i1")?.court_id !== null}; ` +
        `statuses=${after.map((x) => `${x.ext_key}:${x.status}`).join(" ")}; (losers' lines present: ${heldLb.join(",")})`,
    );
  }, 180_000);

  it("W6 observation 2 (void lines and auto-advance): a field of five, auto_progress on, every match played", async () => {
    const r = await rig(5);
    await patchDivision(r.auth, r.divisionId, { auto_progress: true });
    await startDivision(r.auth, r.divisionId);
    let played = 0;
    for (let pass = 0; pass < 40; pass++) {
      const next = (await rowsOf(r.stageId)).find((f) => f.status === "scheduled" && f.home_entrant_id !== null && f.away_entrant_id !== null);
      if (next === undefined) break;
      await playBadminton(r.auth, next.id, true);
      played++;
    }
    expect(played, "premise: the field of five plays matches").toBeGreaterThan(0);
    const [stage] = await sql<{ status: string }[]>`select status from stages where id = ${r.stageId}`;
    const [{ n: advanced }] = await sql<{ n: number }[]>`
      select count(*)::int as n from division_events where division_id = ${r.divisionId} and type = 'stage_auto_advanced'`;
    const rows = await rowsOf(r.stageId);
    const open = rows.filter((f) => !["decided", "forfeited", "finalized", "cancelled"].includes(f.status));
    observe(
      "void-lines-auto-advance",
      `n=5 auto_progress on, ${played} matches played (home wins): stage.status=${stage!.status}, stage_auto_advanced events=${advanced}, ` +
        `lines still open to the open count = [${open.map((f) => `${f.ext_key}:${f.status}`).join(", ")}]`,
    );
  }, 240_000);

  it("W6 observation 3 (small fields): Generate with 0 and with 1 entrant", async () => {
    const zero = await rig(0, { generate: false });
    const a = await attempt(() => generateStageFixtures(zero.auth, zero.stageId));
    const one = await rig(1, { generate: false });
    const b = await attempt(() => generateStageFixtures(one.auth, one.stageId));
    expect(zero.entrants.length + one.entrants.length, "premise: the two rigs hold 0 and 1 entrants").toBe(1);
    const [{ n }] = await sql<{ n: number }[]>`select count(*)::int as n from fixtures where stage_id in (${zero.stageId}, ${one.stageId})`;
    observe("small-fields", `Generate at 0 entrants -> ${a.ok ? "no refusal (generated)" : a.says}; at 1 entrant -> ${b.ok ? "no refusal (generated)" : b.says}; fixtures written by the two Generates: ${n}`);
  }, 120_000);

  it("W6 observation 4 (MB-007 / MB-010 / MB-009): MB-007 and MB-010 no longer 500 at any size (Task 12); MB-009 was never reproduced", async () => {
    // Task 1 saw the Generate refuse (HTTP 500) exactly when the regenerated bracket had MORE bye lines than the one stored, i.e. a line that was
    // a real match is redrawn as a bye. Task 12 FLIPPED the two sweeps below from "these sizes threw" to "no size throws": a Generate over a
    // double elimination that already has lines is a reconcile (`double-elim-reconcile.test.ts` drives what it WRITES).
    const byes = (n: number) => { let frame = 1; while (frame < n) frame *= 2; return frame - n; };
    // MB-007: an entrant ADDED after Generate and before Start, then Generate again — a sweep, counted.
    const ADDED = MB007_SIZES;
    const addedRes: { n: number; error: boolean; says: string }[] = [];
    for (const n of ADDED) {
      const r = await rig(n);
      await createEntrants(r.auth, r.divisionId, [{ kind: "individual", display_name: "Late", seed: n + 1, members: [] }]);
      const out = await attempt(() => generateStageFixtures(r.auth, r.stageId));
      addedRes.push({ n, error: !out.ok, says: out.ok ? `ok (${(await rowsOf(r.stageId)).length} lines)` : out.says });
    }
    // The sizes that threw before Task 12 (expected from the bye arithmetic, not from the run): the sweep still reaches every one of them,
    // and none throws now.
    const addedThrow = ADDED.filter((n) => byes(n + 1) > byes(n));
    expect(addedThrow, "anti-vacuity: the sweep still reaches the sizes that used to throw").toEqual([2, 4, 8, 16]);
    expect(addedRes.length, "MB-007: every size driven").toBe(ADDED.length);
    expect(addedRes.filter((x) => x.error).map((x) => x.n), "MB-007 closed: no size throws").toEqual([]);
    const mb007 = `add an entrant before Start, then Generate (${addedRes.length} sizes) -> ${addedRes.map((x) => `n=${x.n}+1: ${x.says}`).join(" | ")}; ` +
      `errors at n=[${addedRes.filter((x) => x.error).map((x) => x.n).join(",")}] (sizes that threw before Task 12: [${addedThrow.join(",")}])`;

    // MB-010: an entrant WITHDRAWN after Start, then Generate again — a sweep, counted.
    const WITHDRAWN = MB010_SIZES;
    const withdrawnRes: { n: number; error: boolean; says: string }[] = [];
    for (const n of WITHDRAWN) {
      const r = await rig(n);
      await startDivision(r.auth, r.divisionId);
      const gone = await attempt(() => patchEntrant(r.auth, r.entrants[n - 1]!, { status: "withdrawn" }));
      expect(gone.ok, `premise: the withdrawal at n=${n} is accepted`).toBe(true);
      const out = await attempt(() => generateStageFixtures(r.auth, r.stageId));
      withdrawnRes.push({ n, error: !out.ok, says: out.ok ? `Generate ok (${(await rowsOf(r.stageId)).length} lines)` : out.says });
    }
    const withdrawnThrow = WITHDRAWN.filter((n) => byes(n - 1) > byes(n));
    expect(withdrawnThrow, "anti-vacuity: the sweep still reaches the sizes that used to throw").toEqual([4, 6, 7, 8, 16]);
    expect(withdrawnRes.length, "MB-010: every size driven").toBe(WITHDRAWN.length);
    expect(withdrawnRes.filter((x) => x.error).map((x) => x.n), "MB-010 closed: no size throws").toEqual([]);
    const mb010 = `withdraw an entrant after Start, then Generate (${withdrawnRes.length} sizes) -> ${withdrawnRes.map((x) => `n=${x.n}-1: ${x.says}`).join(" | ")}; ` +
      `errors at n=[${withdrawnRes.filter((x) => x.error).map((x) => x.n).join(",")}] (sizes that threw before Task 12: [${withdrawnThrow.join(",")}])`;

    const mb009 = await mb009Sweep();
    observe("MB", `MB-007: ${mb007} || MB-010: ${mb010} || MB-009: ${mb009.checked} of ${mb009.combos} combinations accepted (see the pin): ${mb009.lines.join(" | ")}`);
  }, rigBudget(MB007_SIZES.length + MB010_SIZES.length + MB009_COMBOS));

  it("W6 observation 5 (a fed double elimination): a league of six feeding a double elimination of five, timing setup", async () => {
    const { auth } = await seedOrg("pro");
    const suffix = randomUUID().slice(0, 8);
    const comp = await createCompetition(auth, { ends_on: "2030-12-31", name: "W6 fed " + suffix, visibility: "private", branding: {} });
    const division = await createDivision(auth, comp.id, { name: "Open", slug: "open-" + suffix, sport_key: "generic", variant_key: "score", config: { resultMode: "score", allowDraws: true, points: { w: 3, d: 1, l: 0 }, progressScore: false } });
    await createEntrants(auth, division.id, Array.from({ length: 6 }, (_, i) => ({ kind: "individual" as const, display_name: `E${i + 1}`, seed: i + 1, members: [] })));
    const venue = await createVenue(auth, { name: "Main " + suffix, sort: 0 });
    const courts = [
      (await createCourt(auth, venue.id, { name: "Court 1", sort: 0, tags: [] })).id,
      (await createCourt(auth, venue.id, { name: "Court 2", sort: 1, tags: [] })).id,
    ];
    await putScheduleSettings(auth, division.id, {
      config: { startAt: "2030-08-01T09:00:00.000Z", matchMinutes: 30, gapMinutes: 0, courts, perEntrantMinRest: 0, blackouts: [], sessionWindows: [] },
      tz: "UTC",
    });
    const league = await attempt(() => createStages(auth, division.id, { seq: 1, kind: "league", name: "League", config: {}, progression: null }));
    expect(league.ok, "premise: the league stage is created").toBe(true);
    const leagueId = (league as { ok: true; value: { id: string }[] }).value[0]!.id;
    const created = await attempt(() =>
      createStages(auth, division.id, {
        seq: 2, kind: "double_elim", name: "Finals", config: {},
        progression: { sources: [{ stage: "previous", take: [{ kind: "rankRange", from: 1, to: 5 }] }], placement: "rank_order", timing: "setup" },
      }),
    );
    if (!created.ok) {
      observe("fed-path", `create a double_elim taking 5 with timing "setup" -> REFUSED: ${created.says}`);
      return;
    }
    const finalsId = created.value[0]!.id;
    await generateStageFixtures(auth, leagueId);
    // Activation through the product's Start (the first draft flipped the status by raw SQL, as competition-desk.test.ts does;
    // Start works on this graph and gives the same lines, so the raw flip is not needed).
    await startDivision(auth, division.id);
    const [dv] = await sql<{ status: string }[]>`select status from divisions where id = ${division.id}`;
    expect(dv!.status, "premise: the product's Start leaves the division active").toBe("active");
    const activation = "startDivision (the product door)";
    const gen = await attempt(() => generateStageFixtures(auth, finalsId));
    const day1 = await laidOut(finalsId);
    expect(gen.ok || day1.length > 0, "premise: the fed stage drew or refused by name").toBe(true);
    const beforePlaced = gen.ok ? await attempt(() => buildAndApply(auth, finalsId)) : null;
    const dayOneHeld = (await laidOut(finalsId)).filter((x) => x.court_id !== null).map((x) => x.ext_key);
    // Play the league (strict table: lower seed number wins), complete it, confirm the proposal.
    const lf = await sql<{ id: string; h: string; a: string }[]>`
      select f.id, h.display_name as h, a.display_name as a from fixtures f
        join entrants h on h.id = f.home_entrant_id join entrants a on a.id = f.away_entrant_id
       where f.stage_id = ${leagueId} order by f.fixture_no`;
    expect(lf.length, "premise: a six-entrant round robin has 15 fixtures").toBe(15);
    for (const f of lf) {
      const homeWins = Number(f.h.slice(1)) < Number(f.a.slice(1));
      await appendEvent(auth.orgId, f.id, 0, { type: "core.start", payload: {} });
      await appendEvent(auth.orgId, f.id, 1, { type: "generic.result", payload: homeWins ? { p1Score: 2, p2Score: 1 } : { p1Score: 1, p2Score: 2 } });
    }
    const done = await attempt(() => completeStage(auth, leagueId));
    let confirmSays = "league complete refused";
    let afterHeld: string[] = [];
    if (done.ok && done.value.seed_proposal) {
      const c = await attempt(() => confirmSeedProposal(auth, finalsId, { proposalId: done.value.seed_proposal!.id }));
      confirmSays = c.ok ? `confirm ok (filled ${c.value.filled})` : c.says;
      const second = await attempt(() => buildAndApply(auth, finalsId));
      afterHeld = (await laidOut(finalsId)).filter((x) => x.court_id !== null).map((x) => x.ext_key);
      confirmSays += `; BUILD after confirm ${second.ok ? `placed ${second.value}` : second.says}`;
    }
    const final = await laidOut(finalsId);
    observe(
      "fed-path",
      `[activation: ${activation}] create double_elim taking 5 timing "setup" -> accepted; day-one Generate -> ${gen.ok ? "ok" : gen.says} (${day1.length} lines: ` +
        `${day1.map((x) => `${x.ext_key}:${x.status}`).join(" ")}); BUILD before confirm ${beforePlaced === null ? "skipped" : beforePlaced.ok ? `placed ${beforePlaced.value}` : beforePlaced.says}; ` +
        `lines holding a court BEFORE the confirm = [${dayOneHeld.join(", ")}]; ${confirmSays}; lines holding a court AFTER = [${afterHeld.join(", ")}]; ` +
        `final statuses = ${final.map((x) => `${x.ext_key}:${x.status}`).join(" ")}`,
    );
  }, 300_000);

  it("W6 observation 6 (a live entrant's arrival on a one-dead line): n=7, decide wb-r0-i1, read lb-r0-i0", async () => {
    const r = await rig(7);
    await startDivision(r.auth, r.divisionId);
    const rows = await rowsOf(r.stageId);
    const lb0Before = rows.find((x) => x.ext_key === "lb-r0-i0")!;
    const line = rows.find((x) => x.ext_key === "wb-r0-i1")!;
    expect([line.home_entrant_id !== null, line.away_entrant_id !== null], "premise: wb-r0-i1 is a seated match").toEqual([true, true]);
    await playBadminton(r.auth, line.id, true);
    const lb0 = await fixtureRow(lb0Before.id);
    const events = (await sql<{ n: number }[]>`select count(*)::int as n from score_events where fixture_id = ${lb0.id}`)[0]!.n;
    observe(
      "one-dead-line",
      `n=7 after wb-r0-i1 decided: lb-r0-i0 status=${lb0.status} outcome=${JSON.stringify(lb0.outcome)} home=${lb0.home_entrant_id ?? "-"} away=${lb0.away_entrant_id ?? "-"} ` +
        `labels=${lb0.home_slot_label?.key ?? "-"}|${lb0.away_slot_label?.key ?? "-"} score_events=${events}; before: status=${lb0Before.status}`,
    );
  }, 120_000);

  it("W6 observation 7 (record only): an organiser's award reason, gf-reset settled without a result, a drawn chess game", async () => {
    // (a) an organiser's walkover: the stored outcome reason.
    const r = await rig(4);
    await startDivision(r.auth, r.divisionId);
    const line = (await rowsOf(r.stageId)).find((x) => x.ext_key === "wb-r0-i0")!;
    const walk = await attempt(() =>
      post(r.auth, line.id, "core.forfeit", { by: line.home_entrant_id, reason: "walkover" }),
    );
    const afterWalk = await fixtureRow(line.id);
    // (b) gf-reset: cancel / void / abandon on the reset line of a bracketReset double elimination — first UNSEATED (the
    // reset's seats are empty until a grand final won from the losers' side), then SEATED (that final played, away wins).
    const tries: string[] = [];
    for (const seated of [false, true]) {
      for (const type of ["core.abandon", "core.void", "core.cancel"] as const) {
        const rr = await rig(4, { config: { bracketReset: true } });
        await startDivision(rr.auth, rr.divisionId);
        if (seated) {
          for (let pass = 0; pass < 20; pass++) {
            const next = (await rowsOf(rr.stageId)).find((f) => f.ext_key !== "gf-reset" && f.status === "scheduled" && f.home_entrant_id !== null && f.away_entrant_id !== null);
            if (next === undefined) break;
            await playBadminton(rr.auth, next.id, next.ext_key !== "gf");
          }
        }
        const reset = (await rowsOf(rr.stageId)).find((x) => x.ext_key === "gf-reset")!;
        expect(reset, "premise: a bracketReset stage stores a gf-reset line").toBeDefined();
        const isSeated = reset.home_entrant_id !== null && reset.away_entrant_id !== null;
        expect(isSeated, `premise: the reset is ${seated ? "seated" : "unseated"}`).toBe(seated);
        const out = await attempt(() => post(rr.auth, reset.id, type, type === "core.abandon" ? { reason: "test" } : {}));
        const row = await fixtureRow(reset.id);
        tries.push(`${seated ? "seated" : "unseated"} ${type}: ${out.ok ? `accepted -> status=${row.status} outcome=${JSON.stringify(row.outcome)}` : out.says}`);
      }
    }
    // (c) a drawn boardgame (chess) game on a double elimination.
    const { auth } = await seedOrg("pro");
    const suffix = randomUUID().slice(0, 8);
    const comp = await createCompetition(auth, { ends_on: "2030-12-31", name: "W6 chess " + suffix, visibility: "private", branding: {} });
    const division = await createDivision(auth, comp.id, { name: "Open", slug: "open-" + suffix, sport_key: "boardgame", variant_key: "classical", config: {} });
    await createEntrants(auth, division.id, Array.from({ length: 4 }, (_, i) => ({ kind: "individual" as const, display_name: `E${i + 1}`, seed: i + 1, members: [] })));
    const [stage] = await createStages(auth, division.id, { seq: 1, kind: "double_elim", name: "DE", config: {}, progression: null });
    await generateStageFixtures(auth, stage!.id);
    await startDivision(auth, division.id);
    const first = (await rowsOf(stage!.id)).find((x) => x.ext_key === "wb-r0-i0")!;
    await post(auth, first.id, "core.start");
    const drawn = await attempt(() => post(auth, first.id, "boardgame.result", { winner: null, method: "agreement" }));
    const drawnRow: FixtureRow = await fixtureRow(first.id);
    observe(
      "record-only",
      `(a) organiser walkover core.forfeit{reason:"walkover"} -> ${walk.ok ? "accepted" : walk.says}; stored status=${afterWalk.status} outcome=${JSON.stringify(afterWalk.outcome)} | ` +
        `(b) gf-reset ${tries.join("; ")} | (c) chess boardgame.result{winner:null,method:"agreement"} on wb-r0-i0 -> ${drawn.ok ? "accepted" : drawn.says}; status=${drawnRow.status} outcome=${JSON.stringify(drawnRow.outcome)}`,
    );
  }, 240_000);

  it("W6 observation 8 (the denied state): the refusal creating a double_elim stage answers with, formats.double_elim denied", async () => {
    const auth = (await seedOrg("pro")).auth;
    await sql`
      insert into org_entitlement_overrides (org_id, feature_key, bool_value, reason)
      values (${auth.orgId}, 'formats.double_elim', false, 'test')
      on conflict (org_id, feature_key) do update set bool_value = false`;
    await invalidateOrgEntitlements(auth.orgId);
    const suffix = randomUUID().slice(0, 8);
    const comp = await createCompetition(auth, { ends_on: "2030-12-31", name: "W6 deny " + suffix, visibility: "private", branding: {} });
    const division = await createDivision(auth, comp.id, { name: "Open", slug: "open-" + suffix, ...BADMINTON });
    const out = await attempt(() => createStages(auth, division.id, { seq: 1, kind: "double_elim", name: "DE", config: {}, progression: null }));
    expect(out.ok, "the gate refuses a double_elim stage").toBe(false);
    const [{ n }] = await sql<{ n: number }[]>`select count(*)::int as n from stages where division_id = ${division.id}`;
    // the positive pair: a knockout stage is not gated by this key
    const ko = await attempt(() => createStages(auth, division.id, { seq: 1, kind: "knockout", name: "KO", config: {}, progression: null }));
    expect(ko.ok, "positive pair: a knockout is not refused by the same denial").toBe(true);
    observe("denied-gate", `createStages double_elim with formats.double_elim denied -> ${out.ok ? "accepted" : out.says}; stages written by the refused call: ${n}; the usecase answer carries the raw feature key in its message - the UI guidance copy was NOT driven (finding for Task 11)`);
  }, 120_000);

  it("W6 the truth run printed exactly eight OBSERVED lines", () => {
    // Anti-vacuity: a rig that stopped before an observation (or an observation that stopped printing) fails here, not silently.
    const ids = observed.map((l) => l.split(":")[0]!.replace("OBSERVED ", ""));
    expect(ids.sort(), "one line per observation, by id").toEqual(
      ["MB", "carried-1", "denied-gate", "fed-path", "one-dead-line", "record-only", "small-fields", "void-lines-auto-advance"].sort(),
    );
    expect(observed.length, "eight OBSERVED lines").toBe(8);
  });
});
