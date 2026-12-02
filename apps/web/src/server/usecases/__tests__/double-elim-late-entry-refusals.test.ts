// W6 double elimination, app PR A, Task 10 (carry S3 from the W5 stress run): a refused late entry on a started double elimination reached the
// wire as the catch-all code `ERROR` (a 422 with no code: "the entrant list is locked"). Every refusal still possible on a running double
// elimination carries a NAMED domain code, one family, one code -> copy mapping (`lib/knockout-refusals.ts`), said in all four locales.
//
// The sweep DRIVES each arm through the real door, in both sports (badminton: the individual; football: the team): the fed bracket's closed
// list, a full round 1 after play, a table-fed double elimination whose entry table is complete (the table's own refusal, RB5-L8), the tap on a
// player who is not waiting, the tap on a fed knockout, Undo across the add, and the placer's two catches (a take-back that would empty a started
// losers' line; a walkover reversal whose next match started - both worded as the no-slot refusal). Those two are a CONSTRUCTED state: a stale
// decision handed to the placer past its locks, which no interleaving reaches on 10.0.x (they are the forward guard for the crossed drops of
// App PR B), and their titles say so. The two named ANSWERS (frozen schedule, played on) are not errors but carry reasons.
// Each arm asserts the code is never the catch-all and never absent, is the table's, and has copy in every locale with its placeholders filled.
//
// COMPLETENESS is derived, not typed from the arms: every late-entry refusal code the code can raise (the code -> copy tables' KO_LATE_ENTRY_*,
// ENTRANT_LIST_LOCKED and RR_LATE_ENTRY_* rows, and every such literal the three late-entry sources throw) must be an arm here or sit in
// EXCLUDED with the reason and the suite that drives it. A new code with no arm and no exclusion reddens the last test.
//
// TO RUN (scoped):
//   cd <worktree>/apps/web && eval "$(~/.claude/skills/seazn-local-env/scripts/seazn-env.sh env --label <label>)" && \
//   npx vitest run --reporter=json --outputFile=<tmp>.json src/server/usecases/__tests__/double-elim-late-entry-refusals.test.ts
import { afterAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { builtinModules } from "@seazn/engine/sports";
import { sql, withTenant } from "@/lib/db";
import { HttpError } from "@/lib/errors";
import { KO_LATE_ENTRY_PLAYED_ON, KO_LATE_ENTRY_SCHEDULE_FROZEN } from "@/lib/knockout-late-entry";
import { KNOCKOUT_REFUSALS, isKnockoutRefusalCode, knockoutRefusalText } from "@/lib/knockout-refusals";
import { ROUND_ROBIN_REFUSALS, isRoundRobinRefusalCode, roundRobinRefusalText } from "@/lib/roundrobin-refusals";
import { t as tRuntime } from "@/lib/i18n-runtime";
import type { Dict } from "@/lib/i18n-constants";
import en from "@/dictionaries/en/ui.json";
import es from "@/dictionaries/es/ui.json";
import fr from "@/dictionaries/fr/ui.json";
import nl from "@/dictionaries/nl/ui.json";
import type { AuthCtx } from "@/server/api-v1/auth";
import { fixtureRow, playBadminton, post, rowsOf } from "@/server/engine-db/__tests__/helpers/w2b-rig";
import { createCompetition } from "../competitions";
import { createDivision } from "../divisions";
import { createEntrants, patchEntrant } from "../entrants";
import { setDivisionLocks, undoDivision } from "../history";
import { applyKnockoutLateDecision, placeWaitingKnockoutEntrant, rootKnockoutStage } from "../knockout-late-entry";
import { startDivision } from "../schedule";
import { createStages, generateStageFixtures } from "../stages";
import { withdrawEntrantCascade } from "../withdrawal";
import { seedOrg } from "./_seed";

const HAS_DB = !!process.env.DATABASE_URL;

afterAll(async () => {
  if (!HAS_DB) return;
  const g = globalThis as { _sql?: { end(): Promise<void> } };
  const client = g._sql;
  g._sql = undefined;
  await client?.end();
});

const LOCALES = { en, es, fr, nl } as Record<string, Record<string, string>>;

interface Rig {
  auth: AuthCtx;
  orgId: string;
  divisionId: string;
  entrants: string[];
  stageId: string;
  kind: string;
}

/** The two sports this sweep runs: badminton is the individual entrant, football the team (the sport registry's default kinds differ). */
const SPORTS = ["badminton", "football"] as const;
type SportKey = (typeof SPORTS)[number];

/** A pro org and a division of `n` seeded entrants of `sport` (their kind is the sport's own default: a person, or a team). */
async function makeDivision(sport: SportKey, n: number) {
  const { auth } = await seedOrg("pro");
  const suffix = randomUUID().slice(0, 8);
  const comp = await createCompetition(auth, { ends_on: "2030-12-31", name: "W6 refusals " + suffix, visibility: "private", branding: {} });
  const m = builtinModules.find((x) => x.key === sport);
  if (m === undefined) throw new Error(`premise: the engine registry has no ${sport}`);
  const variant = Object.keys(m.variants)[0]!;
  const division = await createDivision(auth, comp.id, {
    name: "Open",
    slug: "open-" + suffix,
    sport_key: sport,
    variant_key: variant,
    config: m.variants[variant] as Record<string, unknown>,
  });
  const kind = m.entrantModel?.defaultKind ?? "individual";
  const created = await createEntrants(
    auth,
    division.id,
    Array.from({ length: n }, (_, i) => ({ kind, display_name: `E${i + 1}`, seed: i + 1, members: [] })) as never,
  );
  return { auth, division, kind, entrants: created.map((e) => e.id) };
}

/** A division of `n` entrants of `sport` and one `double_elim` stage (generated; started unless told otherwise). */
async function rig(sport: SportKey, n: number, opts: { start?: boolean; generate?: boolean; extraStage?: boolean } = {}): Promise<Rig> {
  const { auth, division, kind, entrants } = await makeDivision(sport, n);
  const [stage] = await createStages(auth, division.id, { seq: 1, kind: "double_elim", name: "DE", config: {}, progression: null });
  if (opts.extraStage) await createStages(auth, division.id, { seq: 2, kind: "knockout", name: "Cup", config: {}, progression: null });
  if (opts.generate !== false) await generateStageFixtures(auth, stage!.id);
  if (opts.start !== false) await startDivision(auth, division.id);
  return { auth, orgId: auth.orgId, divisionId: division.id, entrants, stageId: stage!.id, kind };
}

/** A double elimination FED BY A LEAGUE (the realistic fed bracket, RB6-L1): the league is the entry stage, drawn and started. */
async function tableFedRig(sport: SportKey): Promise<Rig & { tableId: string }> {
  const { auth, division, kind, entrants } = await makeDivision(sport, 4);
  const [league, de] = await createStages(auth, division.id, [
    { seq: 1, kind: "league", name: "League", config: { legs: 1 }, progression: null },
    {
      seq: 2,
      kind: "double_elim",
      name: "DE",
      config: {},
      progression: { sources: [{ stage: "previous", take: [{ kind: "rankRange", from: 1, to: 4 }] }], placement: "rank_order", timing: "setup" },
    },
  ] as never);
  await generateStageFixtures(auth, league!.id);
  await startDivision(auth, division.id);
  return { auth, orgId: auth.orgId, divisionId: division.id, entrants, stageId: de!.id, tableId: league!.id, kind };
}

const addLate = async (r: Rig, name = "Late") =>
  (await createEntrants(r.auth, r.divisionId, [{ kind: r.kind, display_name: name, seed: null, members: [] }] as never))[0]!;

/** A played home win in the sport's own vocabulary (badminton and football are the two this sweep drives). */
async function playHome(sport: SportKey, auth: AuthCtx, id: string): Promise<void> {
  if (sport === "badminton") {
    await playBadminton(auth, id, true);
    return;
  }
  const f = await fixtureRow(id);
  await post(auth, id, "core.start");
  await post(auth, id, "football.goal", { by: f.home_entrant_id });
  await post(auth, id, "football.period", { phase: "HT" });
  await post(auth, id, "football.period", { phase: "FT" });
}

async function thrown(p: Promise<unknown>): Promise<HttpError> {
  const err = await p.then(
    () => null,
    (e: unknown) => e,
  );
  expect(err, "the call is refused with an HttpError").toBeInstanceOf(HttpError);
  return err as HttpError;
}

/** A newcomer with no seat and no marker (raw row: the product's own add would place or keep them). */
async function bareEntrant(divisionId: string): Promise<string> {
  const [row] = await sql<{ id: string }[]>`
    insert into entrants (division_id, kind, display_name, seed, status)
    select division_id, kind, 'Raw ' || ${randomUUID().slice(0, 6)}, null, status from entrants where division_id = ${divisionId} limit 1
    returning id`;
  return row!.id;
}

interface Arm {
  name: string;
  /** Drives the arm in `sport` and answers the refusal it raised. */
  drive: (sport: SportKey) => Promise<HttpError>;
  expectCode: string;
  status: number;
}

const ARMS: Arm[] = [
  {
    name: "a fed bracket's closed entrant list (a stored carry-over qualified list)",
    expectCode: "ENTRANT_LIST_LOCKED",
    status: 422,
    drive: async (sport) => {
      const r = await rig(sport, 8, { generate: false, start: false });
      await sql`update stages set config = config || ${sql.json({ qualified: r.entrants } as never)} where id = ${r.stageId}`;
      await generateStageFixtures(r.auth, r.stageId);
      await startDivision(r.auth, r.divisionId);
      return thrown(addLate(r));
    },
  },
  {
    name: "a table-fed double elimination whose entry table is complete (the table's own refusal)",
    expectCode: "RR_LATE_ENTRY_STAGE_COMPLETE",
    status: 422,
    drive: async (sport) => {
      const r = await tableFedRig(sport);
      await sql`update stages set status = 'complete' where id = ${r.tableId}`;
      return thrown(addLate(r));
    },
  },
  {
    name: "a full round 1 after play",
    expectCode: "KO_LATE_ENTRY_NO_SLOT",
    status: 409,
    drive: async (sport) => {
      const r = await rig(sport, 8);
      await playHome(sport, r.auth, (await rowsOf(r.stageId)).find((f) => f.ext_key === "wb-r0-i0")!.id);
      return thrown(addLate(r));
    },
  },
  {
    name: "a stale decision past the placer's locks: its take-back would empty a started losers' line (constructed state, no interleaving reaches it on 10.0.x)",
    expectCode: "KO_LATE_ENTRY_NO_SLOT",
    status: 409,
    drive: async (sport) => {
      const r = await rig(sport, 7);
      const rows = await rowsOf(r.stageId);
      await playHome(sport, r.auth, rows.find((f) => f.ext_key === "wb-r0-i1")!.id);
      const settled = (await rowsOf(r.stageId)).find((f) => f.ext_key === "lb-r0-i0")!;
      expect(settled.status, "premise: LB 1.1 is a settled draw bye").toBe("forfeited");
      await sql`update fixtures set status = 'in_play' where id = ${settled.winner_to_fixture!}`;
      const newcomer = await bareEntrant(r.divisionId);
      const line = rows.find((f) => f.ext_key === "wb-r0-i0")!;
      return thrown(
        withTenant(r.orgId, async (tx) => {
          const stage = (await rootKnockoutStage(tx, r.divisionId))!;
          await applyKnockoutLateDecision(tx, { orgId: r.orgId, divisionId: r.divisionId, actorId: null, source: "organiser" }, stage, newcomer, { case: "bye", lineId: line.id });
        }),
      );
    },
  },
  {
    name: "a stale decision past the placer's locks: its walkover reversal would empty a started losers' line (constructed state, no interleaving reaches it on 10.0.x)",
    expectCode: "KO_LATE_ENTRY_NO_SLOT",
    status: 409,
    drive: async (sport) => {
      const r = await rig(sport, 8);
      const rows = await rowsOf(r.stageId);
      const line = rows.find((f) => f.ext_key === "wb-r0-i0")!;
      await withdrawEntrantCascade(r.auth, line.home_entrant_id!, {});
      await playHome(sport, r.auth, rows.find((f) => f.ext_key === "wb-r0-i1")!.id);
      const lb = await fixtureRow(line.loser_to_fixture!);
      expect(lb.status, "premise: the dead seat settled the losers' line").toBe("forfeited");
      await sql`update fixtures set status = 'in_play' where id = ${lb.winner_to_fixture!}`;
      const newcomer = await bareEntrant(r.divisionId);
      return thrown(
        withTenant(r.orgId, async (tx) => {
          const stage = (await rootKnockoutStage(tx, r.divisionId))!;
          await applyKnockoutLateDecision(tx, { orgId: r.orgId, divisionId: r.divisionId, actorId: null, source: "organiser" }, stage, newcomer, {
            case: "withdrawn_slot",
            lineId: line.id,
            seat: "home",
            reverse: true,
          });
        }),
      );
    },
  },
  {
    name: "the tap on a player who is not waiting",
    expectCode: "KO_LATE_ENTRY_NOT_WAITING",
    status: 409,
    drive: async (sport) => {
      const r = await rig(sport, 8);
      return thrown(placeWaitingKnockoutEntrant(r.auth, r.stageId, r.entrants[0]!));
    },
  },
  {
    name: "the tap on a fed knockout the player does not wait on",
    expectCode: "KO_LATE_ENTRY_FED_STAGE",
    status: 422,
    drive: async (sport) => {
      const r = await rig(sport, 8, { extraStage: true });
      const kept = await addLate(r, "Kept");
      expect(kept.late_entry, "premise: a full bracket keeps the add and the player waits on the bracket").toMatchObject({ case: "rebuild_offered" });
      const [{ id: cupId }] = await sql<{ id: string }[]>`select id from stages where division_id = ${r.divisionId} and kind = 'knockout'`;
      return thrown(placeWaitingKnockoutEntrant(r.auth, cupId!, kept.id));
    },
  },
  {
    name: "Undo across the add",
    expectCode: "KO_LATE_ENTRY_NOT_UNDOABLE",
    status: 409,
    drive: async (sport) => {
      const r = await rig(sport, 7);
      await addLate(r);
      return thrown(undoDivision(r.auth, r.divisionId));
    },
  },
];

/** The copy a code has, whichever family it is in: the knockout table (the organiser's classifier) or the round-robin table (the table's). */
function copyOf(code: string, extra: Readonly<Record<string, unknown>>, dict: Record<string, string>): { key: string; text: string } {
  const msg = (k: string, vars?: Record<string, string | number>) => tRuntime(dict as unknown as Dict, k as never, vars);
  if (isKnockoutRefusalCode(code)) return { key: KNOCKOUT_REFUSALS[code].key, text: knockoutRefusalText(code, extra, msg as never) };
  if (isRoundRobinRefusalCode(code)) return { key: ROUND_ROBIN_REFUSALS[code].key, text: roundRobinRefusalText(code, extra, msg as never, "en") };
  throw new Error(`${code} is in neither refusal table the organiser's classifier reads`);
}

/** Every late-entry refusal code the code can raise: the two tables' rows, and every such literal the three late-entry sources throw. */
const isLateEntryCode = (c: string) => /^(KO_LATE_ENTRY_|RR_LATE_ENTRY_)/.test(c) || c === "ENTRANT_LIST_LOCKED";
const USECASES = join(dirname(fileURLToPath(import.meta.url)), "..");
const SOURCES = ["knockout-late-entry.ts", "entrants.ts", "roundrobin-late-entry.ts"];
const tableCodes = [...Object.keys(KNOCKOUT_REFUSALS), ...Object.keys(ROUND_ROBIN_REFUSALS)].filter(isLateEntryCode);
const sourceCodes = SOURCES.flatMap((f) =>
  [...readFileSync(join(USECASES, f), "utf8").matchAll(/(?:knockoutRefusal|roundRobinRefusal)\(\s*"([A-Z_]+)"/g)].map((m) => m[1]!),
).filter(isLateEntryCode);

/** Codes a table-fed double elimination meets through its TABLE, not through the bracket: swept by the table family's own suites (the file
 *  named is read, and must still mention the code, so an exclusion cannot outlive its test). Every other code must be an arm above. */
const EXCLUDED: Record<string, { why: string; suite: string }> = {
  RR_LATE_ENTRY_NOTHING_TO_ADD: { why: "a pool's player already meets everyone: the table's catch-up rule", suite: "roundrobin-late-entry.test.ts" },
  RR_LATE_ENTRY_NOT_UNDOABLE: { why: "Undo across a table's catch-up add: the table's barrier", suite: "roundrobin-late-entry.test.ts" },
  RR_LATE_ENTRY_NOT_WAITING: { why: "the table's own tap on a player not waiting on it", suite: "table-late-arrival.test.ts" },
  RR_LATE_ENTRY_ALREADY_PLACED: { why: "the table's own tap on a player it already seated", suite: "table-late-arrival.test.ts" },
  RR_LATE_ENTRY_UNKNOWN_POOL: { why: "a group's add naming a pool it does not have", suite: "roundrobin-late-entry.test.ts" },
};

describe("W6 every refusal on a running double elimination carries a named code with copy in four locales", () => {
  let checked = 0;
  for (const sport of SPORTS) {
    for (const arm of ARMS) {
      it.skipIf(!HAS_DB)(`W6 refusal arm (${sport}): ${arm.name} is named, never the catch-all`, async () => {
        const err = await arm.drive(sport);
        expect(err.status, `${arm.name}: status`).toBe(arm.status);
        expect(err.code, `${arm.name}: carries a code (a 422 with none reaches the wire as ERROR)`).toBeTypeOf("string");
        expect(err.code, `${arm.name}: never the catch-all`).not.toBe("ERROR");
        expect(err.code, `${arm.name}: the code`).toBe(arm.expectCode);
        for (const [locale, dict] of Object.entries(LOCALES)) {
          const { key, text } = copyOf(err.code!, err.extra ?? {}, dict);
          expect(text, `${arm.name}: ${locale} says it`).toBeTruthy();
          expect(text, `${arm.name}: ${locale} leaves no placeholder`).not.toMatch(/\{\w+\}/);
          expect(dict[key], `${arm.name}: ${locale} has ${key}`).toBeTruthy();
        }
        checked++;
      }, 240_000);
    }
  }

  for (const sport of SPORTS) {
    it.skipIf(!HAS_DB)(`W6 the two named answers that are not errors (${sport}): a frozen schedule and a place played on, with their copy in four locales`, async () => {
      // The frozen answer: a full bracket, nothing started, the schedule frozen -> `refused` with a reason (a 201, not a throw).
      const frozenRig = await rig(sport, 8);
      await setDivisionLocks(frozenRig.auth, frozenRig.divisionId, { schedule_locked: true });
      const frozen = await addLate(frozenRig, "Frozen");
      expect(frozen.late_entry).toMatchObject({ case: "refused", reason: KO_LATE_ENTRY_SCHEDULE_FROZEN });
      // The played-on answer: reinstated after their walkover winner started round 2.
      const r = await rig(sport, 8);
      const rows = await rowsOf(r.stageId);
      const l1 = rows.find((f) => f.ext_key === "wb-r0-i0")!;
      const l2 = rows.find((f) => f.ext_key === "wb-r0-i1")!;
      await withdrawEntrantCascade(r.auth, l1.home_entrant_id!, {});
      await playHome(sport, r.auth, l2.id);
      await sql`update fixtures set status = 'in_play' where id = ${l1.winner_to_fixture!}`;
      const gone = l1.home_entrant_id!;
      const reinstated = await patchEntrant(r.auth, gone, { status: "registered" });
      expect((reinstated as { late_entry?: unknown }).late_entry, "the reinstate's reply says it").toMatchObject({ case: "refused", reason: KO_LATE_ENTRY_PLAYED_ON });
      // Not flagged (the tap could only refuse): the answer is on the reinstate reply, and the marker stays clear.
      expect(
        (await sql<{ w: string | null }[]>`select knockout_waiting_stage_id as w from entrants where id = ${gone}`)[0]!.w,
        "a player whose place was played on is not left waiting",
      ).toBeNull();
      const answers = [
        { reason: KO_LATE_ENTRY_SCHEDULE_FROZEN, key: "knockout.lateEntry.unfreezeFirst" },
        { reason: KO_LATE_ENTRY_PLAYED_ON, key: "knockout.lateEntry.playedOn" },
      ];
      for (const a of answers) {
        for (const [locale, dict] of Object.entries(LOCALES)) expect(dict[a.key], `${locale} says ${a.reason}`).toBeTruthy();
        checked++;
      }
    }, 240_000);
  }

  it("W6 the arms cover every late-entry refusal code the code can raise (derived from the tables and the sources, not from the arms)", () => {
    expect(tableCodes.length, "table rows found").toBeGreaterThan(0);
    expect(sourceCodes.length, "source throws found").toBeGreaterThan(0);
    const universe = new Set([...tableCodes, ...sourceCodes]);
    const armed = new Set(ARMS.map((a) => a.expectCode));
    // Every code the code can raise is an arm or has a named exclusion: a new code with neither reddens here.
    const unaccounted = [...universe].filter((c) => !armed.has(c) && !(c in EXCLUDED)).sort();
    expect(unaccounted, "late-entry refusal codes with no arm and no exclusion").toEqual([]);
    // No arm for a code the code cannot raise, and no exclusion that is stale, armed too, or not driven by the suite it names.
    expect([...armed].filter((c) => !universe.has(c)).sort(), "arms for codes no table or source holds").toEqual([]);
    for (const [code, { why, suite }] of Object.entries(EXCLUDED)) {
      expect(universe.has(code), `${code} is excluded but nothing raises it (${why})`).toBe(true);
      expect(armed.has(code), `${code} is both an arm and excluded`).toBe(false);
      // An ASSERTED code, not a mention: every named suite asserts it as `code: "X"` (a toMatchObject / error-shape field).
      expect(readFileSync(join(USECASES, "__tests__", suite), "utf8"), `${suite} asserts code: "${code}"`).toMatch(new RegExp(`\\bcode:\\s*"${code}"`));
    }
    expect(ARMS.length, "arms listed").toBeGreaterThanOrEqual(8);
  });

  // Last: it reads what the tests above counted, so it is never vacuous (zero checked is a failure).
  it.skipIf(!HAS_DB)("W6 the sweep ran every arm and every answer in both sports, and none was vacuous", () => {
    expect(checked, "arms x sports + answers x sports checked").toBe(ARMS.length * SPORTS.length + 2 * SPORTS.length);
    expect(checked).toBeGreaterThan(0);
  });
});
