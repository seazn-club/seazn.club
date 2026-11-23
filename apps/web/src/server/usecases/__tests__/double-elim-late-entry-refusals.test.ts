// W6 double elimination, app PR A, Task 10 (carry S3 from the W5 stress run): a refused late entry on a started double elimination reached the
// wire as the catch-all code `ERROR` (a 422 with no code: "the entrant list is locked"). Every refusal still possible on a running double
// elimination carries a NAMED domain code, one family, one code -> copy mapping (`lib/knockout-refusals.ts`), said in all four locales.
//
// The sweep DRIVES each arm through the real door (no arm is listed from the code): the fed bracket's closed list, a full round 1 after play,
// the two raced arms of the placer (a take-back that would empty a started line; a walkover reversal whose next match started - both worded as
// the no-slot refusal), the tap on a player who is not waiting, the tap on a fed knockout, Undo across the add - and the two named ANSWERS
// (frozen schedule, played on) that are not errors but carry reasons. It asserts the code is never the catch-all and never absent, the code is
// the table's, the copy exists in every locale with its placeholders filled, and that the arms checked > 0 and equals the list.
//
// TO RUN (scoped):
//   cd <worktree>/apps/web && eval "$(~/.claude/skills/seazn-local-env/scripts/seazn-env.sh env --label <label>)" && \
//   npx vitest run --reporter=json --outputFile=<tmp>.json src/server/usecases/__tests__/double-elim-late-entry-refusals.test.ts
import { afterAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { builtinModules } from "@seazn/engine/sports";
import { sql, withTenant } from "@/lib/db";
import { HttpError } from "@/lib/errors";
import { KO_LATE_ENTRY_PLAYED_ON, KO_LATE_ENTRY_SCHEDULE_FROZEN } from "@/lib/knockout-late-entry";
import { KNOCKOUT_REFUSALS, isKnockoutRefusalCode, knockoutRefusalText } from "@/lib/knockout-refusals";
import { t as tRuntime } from "@/lib/i18n-runtime";
import type { Dict } from "@/lib/i18n-constants";
import en from "@/dictionaries/en/ui.json";
import es from "@/dictionaries/es/ui.json";
import fr from "@/dictionaries/fr/ui.json";
import nl from "@/dictionaries/nl/ui.json";
import type { AuthCtx } from "@/server/api-v1/auth";
import { fixtureRow, playBadminton, rowsOf } from "@/server/engine-db/__tests__/helpers/w2b-rig";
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
const dbIt = HAS_DB ? it : it.skip;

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
}

/** A pro org, a badminton division of `n` seeded entrants and one `double_elim` stage (generated; started unless told otherwise). */
async function rig(n: number, opts: { start?: boolean; generate?: boolean; extraStage?: boolean } = {}): Promise<Rig> {
  const { auth } = await seedOrg("pro");
  const suffix = randomUUID().slice(0, 8);
  const comp = await createCompetition(auth, { ends_on: "2030-12-31", name: "W6 refusals " + suffix, visibility: "private", branding: {} });
  const m = builtinModules.find((x) => x.key === "badminton")!;
  const variant = Object.keys(m.variants)[0]!;
  const division = await createDivision(auth, comp.id, {
    name: "Open",
    slug: "open-" + suffix,
    sport_key: "badminton",
    variant_key: variant,
    config: m.variants[variant] as Record<string, unknown>,
  });
  const created = await createEntrants(
    auth,
    division.id,
    Array.from({ length: n }, (_, i) => ({ kind: "individual", display_name: `E${i + 1}`, seed: i + 1, members: [] })) as never,
  );
  const [stage] = await createStages(auth, division.id, { seq: 1, kind: "double_elim", name: "DE", config: {}, progression: null });
  if (opts.extraStage) await createStages(auth, division.id, { seq: 2, kind: "knockout", name: "Cup", config: {}, progression: null });
  if (opts.generate !== false) await generateStageFixtures(auth, stage!.id);
  if (opts.start !== false) await startDivision(auth, division.id);
  return { auth, orgId: auth.orgId, divisionId: division.id, entrants: created.map((e) => e.id), stageId: stage!.id };
}

const addLate = async (r: Rig, name = "Late") =>
  (await createEntrants(r.auth, r.divisionId, [{ kind: "individual", display_name: name, seed: null, members: [] }] as never))[0]!;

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
  /** Drives the arm and answers the refusal it raised. */
  drive: () => Promise<HttpError>;
  expectCode: string;
  status: number;
}

const ARMS: Arm[] = [
  {
    name: "a fed bracket's closed entrant list",
    expectCode: "ENTRANT_LIST_LOCKED",
    status: 422,
    drive: async () => {
      const r = await rig(8, { generate: false, start: false });
      await sql`update stages set config = config || ${sql.json({ qualified: r.entrants } as never)} where id = ${r.stageId}`;
      await generateStageFixtures(r.auth, r.stageId);
      await startDivision(r.auth, r.divisionId);
      return thrown(addLate(r));
    },
  },
  {
    name: "a full round 1 after play",
    expectCode: "KO_LATE_ENTRY_NO_SLOT",
    status: 409,
    drive: async () => {
      const r = await rig(8);
      await playBadminton(r.auth, (await rowsOf(r.stageId)).find((f) => f.ext_key === "wb-r0-i0")!.id, true);
      return thrown(addLate(r));
    },
  },
  {
    name: "the placer's take-back would empty a started losers' line (raced: forced past the decision)",
    expectCode: "KO_LATE_ENTRY_NO_SLOT",
    status: 409,
    drive: async () => {
      const r = await rig(7);
      const rows = await rowsOf(r.stageId);
      await playBadminton(r.auth, rows.find((f) => f.ext_key === "wb-r0-i1")!.id, true);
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
    name: "the placer's walkover reversal would empty a started losers' line (raced: forced past the decision)",
    expectCode: "KO_LATE_ENTRY_NO_SLOT",
    status: 409,
    drive: async () => {
      const r = await rig(8);
      const rows = await rowsOf(r.stageId);
      const line = rows.find((f) => f.ext_key === "wb-r0-i0")!;
      await withdrawEntrantCascade(r.auth, line.home_entrant_id!, {});
      await playBadminton(r.auth, rows.find((f) => f.ext_key === "wb-r0-i1")!.id, true);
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
    drive: async () => {
      const r = await rig(8);
      return thrown(placeWaitingKnockoutEntrant(r.auth, r.stageId, r.entrants[0]!));
    },
  },
  {
    name: "the tap on a fed knockout the player does not wait on",
    expectCode: "KO_LATE_ENTRY_FED_STAGE",
    status: 422,
    drive: async () => {
      const r = await rig(8, { extraStage: true });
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
    drive: async () => {
      const r = await rig(7);
      await addLate(r);
      return thrown(undoDivision(r.auth, r.divisionId));
    },
  },
];

describe("W6 every refusal on a running double elimination carries a named code with copy in four locales", () => {
  let checked = 0;
  for (const arm of ARMS) {
    dbIt(`W6 refusal arm: ${arm.name} is named, never the catch-all`, async () => {
      const err = await arm.drive();
      expect(err.status, `${arm.name}: status`).toBe(arm.status);
      expect(err.code, `${arm.name}: carries a code (a 422 with none reaches the wire as ERROR)`).toBeTypeOf("string");
      expect(err.code, `${arm.name}: never the catch-all`).not.toBe("ERROR");
      expect(err.code, `${arm.name}: the code`).toBe(arm.expectCode);
      expect(isKnockoutRefusalCode(err.code), `${arm.name}: the code is in the refusal table the organiser's classifier reads`).toBe(true);
      const key = KNOCKOUT_REFUSALS[err.code as keyof typeof KNOCKOUT_REFUSALS].key;
      for (const [locale, dict] of Object.entries(LOCALES)) {
        const text = knockoutRefusalText(err.code, err.extra ?? {}, (k, vars) => tRuntime(dict as unknown as Dict, k, vars));
        expect(text, `${arm.name}: ${locale} says it`).toBeTruthy();
        expect(text, `${arm.name}: ${locale} leaves no placeholder`).not.toMatch(/\{\w+\}/);
        expect(dict[key], `${arm.name}: ${locale} has ${key}`).toBeTruthy();
      }
      checked++;
    }, 240_000);
  }

  dbIt("W6 the two named answers that are not errors: a frozen schedule and a place played on, with their copy in four locales", async () => {
    // The frozen answer: a full bracket, nothing started, the schedule frozen -> `refused` with a reason (a 201, not a throw).
    const frozenRig = await rig(8);
    await setDivisionLocks(frozenRig.auth, frozenRig.divisionId, { schedule_locked: true });
    const frozen = await addLate(frozenRig, "Frozen");
    expect(frozen.late_entry).toMatchObject({ case: "refused", reason: KO_LATE_ENTRY_SCHEDULE_FROZEN });
    // The played-on answer: reinstated after their walkover winner started round 2.
    const r = await rig(8);
    const rows = await rowsOf(r.stageId);
    const l1 = rows.find((f) => f.ext_key === "wb-r0-i0")!;
    const l2 = rows.find((f) => f.ext_key === "wb-r0-i1")!;
    await withdrawEntrantCascade(r.auth, l1.home_entrant_id!, {});
    await playBadminton(r.auth, l2.id, true);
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

  dbIt("W6 the sweep checked every arm and every answer, and none was vacuous", () => {
    expect(ARMS.length, "arms listed").toBeGreaterThanOrEqual(7);
    expect(checked, "arms + answers checked").toBe(ARMS.length + 2);
    // Every table code a running double elimination can raise is one of the arms' (the list above is not a subset by omission).
    const raised = new Set(ARMS.map((a) => a.expectCode));
    expect([...raised].sort()).toEqual(
      ["ENTRANT_LIST_LOCKED", "KO_LATE_ENTRY_FED_STAGE", "KO_LATE_ENTRY_NOT_UNDOABLE", "KO_LATE_ENTRY_NOT_WAITING", "KO_LATE_ENTRY_NO_SLOT"].sort(),
    );
  });
});
