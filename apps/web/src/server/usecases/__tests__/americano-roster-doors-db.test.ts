// W7a app PR B, B4 batch-fix (B4 I-2; controller ruling "no table-read failure may block a roster door or the registration webhook"): a
// session whose table holds ONE unreadable row - a counted court with no folded state (B3 PRIORITY), or a malformed stored split (Task 6
// m4) - still lets every roster door through: the withdrawal, the organiser's add, the Reinstate, an import commit, a registration confirm
// and the card payment's webhook. The doors read presence + seats (`americanoFieldAt`, `seatsOnly`), never the folded table; the panel
// names the bad court and stays usable. And the registration door never throws a domain refusal into the webhook (which would redeliver
// for ever while the payment has moved): the arrival is logged, rolled back to a savepoint, and the entry stays confirmed and unseated.
//
// Driven through the real doors only; the rows are read back from the database. Expected values: who is in the field is the rulebook's
// (O5 a joiner is in the field from the late-join round; O8 a leaver is out after her last round; I5 a Reinstate returns her).
import { randomUUID } from "node:crypto";
import postgres from "postgres";
import { afterAll, describe, expect, it, vi } from "vitest";
import { EngineError } from "@seazn/engine/core";
import { sql, withTenant, type Tx } from "@/lib/db";
import { admitAmericanoArrival, readAmericanoLateJoin } from "../americano-roster";
import { resultCarriedForward } from "../carried-forward";
import { promoteFromWaitlist } from "../registration-approval";
import { startDivision } from "../schedule";
import { HttpError } from "@/lib/errors";
import { log } from "@/server/logger";
import { americanoFieldAt, americanoView } from "../americano";
import { createEntrants, patchEntrant } from "../entrants";
import { commitImport, createImport } from "../imports";
import { confirmRegistration, handleRegistrationCheckoutCompleted, putRegistrationSettings, withdrawRegistrationPublic } from "../registrations";
import { generateStageFixtures } from "../stages";
import { appendFixturesGenerated } from "../stages/helpers";
import { withdrawEntrantCascade } from "../withdrawal";
import { fakeSession, seedRegistration } from "./_registration-fixtures";
import { fixturesOf, playRoundGeneric, truthRig, type TruthRig } from "./_americano-truth-rig";

// No network on the arrival doors: a Stripe call is a failure (the webhook is fed its session), and mail never leaves.
const getStripeMock = vi.hoisted(() =>
  vi.fn(() => {
    throw new Error("this suite makes no Stripe call");
  }),
);
vi.mock("@/lib/stripe", async (io) => ({ ...(await io<typeof import("@/lib/stripe")>()), getStripe: getStripeMock }));
vi.mock("@/server/email-outbox/transport", () => ({ deliver: vi.fn() }));

const HAS_DB = !!process.env.DATABASE_URL;

afterAll(async () => {
  if (!HAS_DB) return;
  const g = globalThis as { _sql?: { end(): Promise<void> } };
  const client = g._sql;
  g._sql = undefined;
  await client?.end();
});

type Fault = "no folded state" | "malformed split";
const FAULTS: readonly Fault[] = ["no folded state", "malformed split"];

async function presenceOf(stageId: string, personId: string) {
  return sql<{ joined_before_round: number; left_after_round: number | null; returned_before_round: number | null }[]>`
    select joined_before_round, left_after_round, returned_before_round from americano_presence where stage_id = ${stageId} and person_id = ${personId}`;
}
async function personOfEntrant(entrantId: string): Promise<string> {
  const [m] = await sql<{ person_id: string }[]>`select person_id from entrant_members where entrant_id = ${entrantId}`;
  return m!.person_id;
}

/** A malformed stored split. T15 F13b: the row names a live court, as a draw's own row does - with `fixture_ids: []` (as this rig wrote it) the
 *  reader skips the row (a draw whose courts are all gone split nobody), so every "malformed split" case here met no fault at all. */
async function malformedSplit(r: TruthRig): Promise<void> {
  const [court] = (await fixturesOf(r.stageId)).filter((f) => f.round_no === 1);
  await withTenant(r.auth.orgId, (tx) => appendFixturesGenerated(tx, r.divisionId, { stage_id: r.stageId, fixture_ids: [court!.id], split_by_draw_seed: [[r.persons[0], 1]] }));
}

/** Eight on two courts, round 1 played, then ONE unreadable row seeded. Returns the court left unreadable (none for the split). */
async function brokenSession(mode: "americano" | "mexicano", fault: Fault): Promise<{ r: TruthRig; unreadable: string | null }> {
  const r = await truthRig({ mode, players: 8, rounds: 5 });
  expect(await playRoundGeneric(r, 1), "premise: round 1 played on two courts").toBe(2);
  // A mexicano's round 2 is drawn and open, so the leave below redraws it (the draw reads the table's totals, the bad row degraded).
  if (mode === "mexicano") expect((await generateStageFixtures(r.auth, r.stageId)).created, "premise: round 2 drawn").toBe(2);
  if (fault === "no folded state") {
    const [c1] = (await fixturesOf(r.stageId)).filter((f) => f.round_no === 1);
    await sql`delete from match_states where fixture_id = ${c1!.id}`;
    return { r, unreadable: c1!.id };
  }
  // The ledger is append-only: the malformed row is appended through the real appender, as any writer would.
  await malformedSplit(r);
  return { r, unreadable: null };
}

/** The panel still reads, and names exactly the unreadable court (none for a malformed split). */
async function panelNames(r: TruthRig, unreadable: string | null): Promise<void> {
  const view = await americanoView(r.auth, r.stageId);
  const named = view.rounds.flatMap((x) => x.matches).filter((m) => m.unreadable !== null).map((m) => m.fixture_id);
  expect(named, "the panel names the bad court only").toEqual(unreadable === null ? [] : [unreadable]);
  expect(view.leaderboard.length, "the table still reads").toBeGreaterThan(0);
}

/** A player seated on the court that is still readable: the one who leaves (her own court must not be the broken one). */
async function personOffBrokenCourt(r: TruthRig, unreadable: string | null): Promise<number> {
  const round1 = (await fixturesOf(r.stageId)).filter((f) => f.round_no === 1);
  const readable = round1.find((f) => f.id !== unreadable)!;
  const idx = r.persons.findIndex((p) => readable.people.includes(p));
  expect(idx, "premise: a player on the readable court").toBeGreaterThanOrEqual(0);
  return idx;
}

describe("W7a-B B4 batch-fix I-2: one unreadable row blocks no roster door", () => {
  let doors = 0;
  for (const fault of FAULTS) {
    for (const mode of ["americano", "mexicano"] as const) {
      it.skipIf(!HAS_DB)(`I-2 ${mode}, ${fault}: the withdrawal goes through, her leave is recorded, the panel names the bad court`, async () => {
        const { r, unreadable } = await brokenSession(mode, fault);
        const idx = await personOffBrokenCourt(r, unreadable);
        await withdrawEntrantCascade(r.auth, r.ids[idx]!);
        expect((await presenceOf(r.stageId, r.persons[idx]!))[0]?.left_after_round, "O8: out after round 1").toBe(1);
        const round2 = (await fixturesOf(r.stageId)).filter((f) => f.round_no === 2 && f.status !== "cancelled");
        expect(round2.flatMap((f) => f.people), "round 2 is drawn again without her").not.toContain(r.persons[idx]!);
        // T15 F1 (review I1): a mexicano's open round is never redrawn on a table short of a court's points - with a court unreadable it is
        // cancelled instead (the withdrawal still goes through, B4 I-2), and Draw next round refuses by name until the court reads.
        const all2 = (await fixturesOf(r.stageId)).filter((f) => f.round_no === 2);
        if (mode === "mexicano" && unreadable !== null) expect(all2.length > 0 && round2.length === 0, "F1: the open round is cancelled, not redrawn").toBe(true);
        else expect(round2.length, "the open round is drawn again").toBeGreaterThan(0);
        const [e] = await sql<{ status: string }[]>`select status from entrants where id = ${r.ids[idx]!}`;
        expect(e?.status).toBe("withdrawn");
        await panelNames(r, unreadable);
        doors++;
      });
    }

    it.skipIf(!HAS_DB)(`I-2 americano, ${fault}: the organiser's add seats the late player from round 2`, async () => {
      const { r, unreadable } = await brokenSession("americano", fault);
      const [p] = await sql<{ id: string }[]>`insert into persons (org_id, full_name, consent) values (${r.auth.orgId}, ${"Late " + randomUUID().slice(0, 6)}, ${sql.json({})}) returning id`;
      const [row] = await createEntrants(r.auth, r.divisionId, [{ kind: "individual", display_name: "Late", members: [{ person_id: p!.id, is_captain: false, roles: [] }] }] as never);
      expect((row as { late_entry?: { format: string } }).late_entry?.format).toBe("americano");
      expect((await presenceOf(r.stageId, p!.id))[0]?.joined_before_round, "O5: in from round 2").toBe(2);
      await panelNames(r, unreadable);
      doors++;
    });

    it.skipIf(!HAS_DB)(`I-2 americano, ${fault}: the Reinstate returns the leaver`, async () => {
      const r = await truthRig({ mode: "americano", players: 8, rounds: 5 });
      await playRoundGeneric(r, 1);
      const round1 = (await fixturesOf(r.stageId)).filter((f) => f.round_no === 1);
      const idx = r.persons.findIndex((p) => round1[1]!.people.includes(p));
      await withdrawEntrantCascade(r.auth, r.ids[idx]!);
      await playRoundGeneric(r, 2);
      // The fault, seeded after the leave (on round 1's other court, or the split).
      let unreadable: string | null = null;
      if (fault === "no folded state") {
        await sql`delete from match_states where fixture_id = ${round1[0]!.id}`;
        unreadable = round1[0]!.id;
      } else {
        await malformedSplit(r);
      }
      await patchEntrant(r.auth, r.ids[idx]!, { status: "registered" });
      expect((await presenceOf(r.stageId, r.persons[idx]!))[0], "I5: left after 1, back from 3").toMatchObject({ left_after_round: 1, returned_before_round: 3 });
      await panelNames(r, unreadable);
      doors++;
    });

    it.skipIf(!HAS_DB)(`I-2 americano, ${fault}: an import commit seats the imported player`, async () => {
      const { r, unreadable } = await brokenSession("americano", fault);
      const [{ slug }] = await sql<{ slug: string }[]>`select slug from divisions where id = ${r.divisionId}`;
      const file = {
        filename: "import.csv",
        contentType: "text/csv",
        buffer: Buffer.from(["Club,Team,Player,DOB,Number,Position,Captain,Division", `Imp SC,Imp Nine,Imp Nine,1990-01-01,9,,,${slug}`].join("\r\n"), "utf8"),
      };
      const preview = await createImport(r.auth, file as never);
      expect(preview.plan.issues, "premise: the file plans clean").toEqual([]);
      await commitImport(r.auth, preview.importId, null);
      const [e] = await sql<{ id: string }[]>`select id from entrants where division_id = ${r.divisionId} and display_name = 'Imp Nine'`;
      expect((await presenceOf(r.stageId, await personOfEntrant(e!.id)))[0]?.joined_before_round, "O5: in from round 2").toBe(2);
      await panelNames(r, unreadable);
      doors++;
    });

    it.skipIf(!HAS_DB)(`I-2 americano, ${fault}: a registration confirm seats the registered player`, async () => {
      const { r, unreadable } = await brokenSession("americano", fault);
      const { registration } = await seedRegistration(r.competitionId, r.divisionId, { fee_cents: 0, currency: "eur", payment_method: "offline" }, {
        displayName: "Reg Nine",
        players: [{ name: "Reg Nine" }],
      });
      const confirmed = await confirmRegistration(r.auth, registration.id);
      expect(confirmed.status).toBe("confirmed");
      expect((await presenceOf(r.stageId, await personOfEntrant(confirmed.entrant_id!)))[0]?.joined_before_round, "O5: in from round 2").toBe(2);
      await panelNames(r, unreadable);
      doors++;
    });

    it.skipIf(!HAS_DB)(`I-2 americano, ${fault}: a card payment's webhook confirms and seats, once`, async () => {
      const { r, unreadable } = await brokenSession("americano", fault);
      const reg = await paidRegistration(r, "Paid Nine");
      await handleRegistrationCheckoutCompleted(fakeSession(reg, 500));
      const [row] = await sql<{ status: string; entrant_id: string | null }[]>`select status, entrant_id from registrations where id = ${reg}`;
      expect(row?.status).toBe("confirmed");
      expect((await presenceOf(r.stageId, await personOfEntrant(row!.entrant_id!)))[0]?.joined_before_round, "O5: in from round 2").toBe(2);
      await panelNames(r, unreadable);
      expect(getStripeMock).not.toHaveBeenCalled();
      doors++;
    });
  }

  it.skipIf(!HAS_DB)("I-2 the webhook never retries on a domain refusal: a session the redraw refuses leaves the payment confirmed and unseated, once", async () => {
    // A session the redraw refuses (a stored config of zero courts, which no door writes: the engine's draw refuses it). The organiser's add
    // is refused by name; before the fix the same refusal failed the webhook, which the provider redelivers for ever. Now the arrival is
    // rolled back to a savepoint and logged, and the entry stays confirmed.
    const r = await truthRig({ mode: "americano", players: 8, rounds: 5 });
    await playRoundGeneric(r, 1);
    await sql`update stages set config = jsonb_set(config, '{courtCount}', '0') where id = ${r.stageId}`;
    const [p] = await sql<{ id: string }[]>`insert into persons (org_id, full_name, consent) values (${r.auth.orgId}, ${"Org add " + randomUUID().slice(0, 6)}, ${sql.json({})}) returning id`;
    const refusal = await createEntrants(r.auth, r.divisionId, [{ kind: "individual", display_name: "Org add", members: [{ person_id: p!.id, is_captain: false, roles: [] }] }] as never).then(
      () => null,
      (err: unknown) => err,
    );
    expect(refusal instanceof HttpError || refusal instanceof EngineError, `premise: the organiser's add is refused by a domain refusal: ${String(refusal)}`).toBe(true);
    const reg = await paidRegistration(r, "Paid Ten");
    const entrants = async () => (await sql<{ n: number }[]>`select count(*)::int as n from entrants where division_id = ${r.divisionId}`)[0]!.n;
    const before = await entrants();
    let deliveries = 0;
    for (let i = 0; i < 2; i++) {
      await handleRegistrationCheckoutCompleted(fakeSession(reg, 500));
      deliveries++;
    }
    expect(deliveries, "both deliveries answered, neither threw").toBe(2);
    const [row] = await sql<{ status: string; entrant_id: string | null }[]>`select status, entrant_id from registrations where id = ${reg}`;
    expect(row?.status, "the payment's entry is confirmed").toBe("confirmed");
    expect(await entrants(), "one entrant for one payment").toBe(before + 1);
    const person = await personOfEntrant(row!.entrant_id!);
    // Fix round 4 (m-1): not seated (the savepoint rolled the arrival back: left before the round they were to join), and waiting for the next place.
    const rows = await sql<{ joined_before_round: number; left_after_round: number | null; waits: boolean }[]>`
      select joined_before_round, left_after_round, waiting_since is not null as waits from americano_presence where stage_id = ${r.stageId} and person_id = ${person}`;
    expect([...rows]).toEqual([{ joined_before_round: 2, left_after_round: 1, waits: true }]);
    expect((await fixturesOf(r.stageId)).flatMap((f) => f.people), "in no court of any round").not.toContain(person);
  });

  it.skipIf(!HAS_DB)("I-2 anti-vacuity: every door ran under both faults", () => {
    // Order-dependent counter: this `it` runs after the door tests above (vitest runs a file's tests in order).
    expect(doors, "2 faults × (withdrawal ×2 modes, add, Reinstate, import, confirm, webhook)").toBe(FAULTS.length * 7);
  });
});

describe("T15 F3 an arrival's refusals (review I2, I12)", () => {
  it("I2 the automatic arrival rethrows only a transient fault: a retryable SQLSTATE or a socket fault is redelivered, a deterministic one is a refusal", async () => {
    // differential: today every PostgresError rethrows, so a CHECK (23514) from writeJoin fails the webhook, which is redelivered for ever.
    // The classes are Postgres's own (Appendix A): 40001 serialization_failure, 40P01 deadlock_detected, class 08 connection exception,
    // 57P01-03 admin/crash shutdown and cannot-connect-now, class 53 insufficient resources - retrying can succeed. Every other class (22
    // data, 23 integrity, 42 syntax/undefined, P0 raise) answers the same on every redelivery.
    const pg = (code: string) => new postgres.PostgresError({ message: `pg ${code}`, code } as never);
    const throwing = (err: unknown) => ({ savepoint: async () => { throw err; } }) as unknown as Tx;
    const RETRY = ["40001", "40P01", "08000", "08006", "57P01", "57P02", "57P03", "53100", "53200", "53300"];
    const REFUSE = ["23514", "23505", "23503", "22P02", "22003", "42P01", "P0001", "XX000"];
    let checked = 0;
    for (const code of RETRY) {
      const err = pg(code);
      await expect(admitAmericanoArrival(throwing(err), "d", "e"), `${code} is retried`).rejects.toBe(err);
      checked++;
    }
    for (const code of REFUSE) {
      await expect(admitAmericanoArrival(throwing(pg(code)), "d", "e"), `${code} is a refusal`).resolves.toBeNull();
      checked++;
    }
    // A driver or socket fault (not a PostgresError) carries a string code: transient, rethrown.
    for (const code of ["ECONNRESET", "CONNECTION_CLOSED"]) {
      const err = Object.assign(new Error(code), { code });
      await expect(admitAmericanoArrival(throwing(err), "d", "e"), `${code} is retried`).rejects.toBe(err);
      checked++;
    }
    // A domain refusal is still a refusal (the B4 I-2 contract).
    for (const err of [new HttpError(422, "x", "AMERICANO_FIELD_CAP"), new EngineError("INVALID_EVENT" as never, "x"), new Error("plain")]) {
      await expect(admitAmericanoArrival(throwing(err), "d", "e")).resolves.toBeNull();
      checked++;
    }
    expect(checked, "anti-vacuity").toBe(RETRY.length + REFUSE.length + 2 + 3);
  });

  it.skipIf(!HAS_DB)("I12 RB7-E14 the organiser's confirm into a full session is refused by name; nothing confirmed, nobody seated", async () => {
    // differential: today the organiser's confirm goes through the webhook's door (overCap "skip"): confirmed, unseated, a log line only.
    const r = await truthRig({ mode: "americano", players: 32, rounds: 3, stageConfig: { courtCount: 8 } });
    const { registration } = await seedRegistration(r.competitionId, r.divisionId, { fee_cents: 0, currency: "eur", payment_method: "offline" }, {
      displayName: "Thirty Three",
      players: [{ name: "Thirty Three" }],
    });
    const entrants = async () => (await sql<{ n: number }[]>`select count(*)::int as n from entrants where division_id = ${r.divisionId}`)[0]!.n;
    const before = await entrants();
    await expect(confirmRegistration(r.auth, registration.id)).rejects.toMatchObject({ status: 422, code: "AMERICANO_FIELD_CAP", extra: { players: 33, max: 32 } });
    const [row] = await sql<{ status: string; entrant_id: string | null }[]>`select status, entrant_id from registrations where id = ${registration.id}`;
    expect([row?.status, row?.entrant_id], "nothing confirmed").toEqual(["pending", null]);
    expect(await entrants(), "nobody added").toBe(before);
  }, 120_000);
});

async function paidRegistration(r: TruthRig, name: string): Promise<string> {
  const [{ org_id: orgId }] = await sql<{ org_id: string }[]>`select c.org_id from divisions d join competitions c on c.id = d.competition_id where d.id = ${r.divisionId}`;
  await sql`update organizations set stripe_charges_enabled = true, stripe_account_id = ${"acct_" + randomUUID().slice(0, 8)} where id = ${orgId}`;
  const settings = await putRegistrationSettings(r.auth, r.divisionId, {
    enabled: true, entrant_kind: "individual", payment_method: "stripe", fee_cents: 500, form_fields: [], opens_at: null, closes_at: null, capacity: null, refund_lock_at: null,
  });
  const { registration } = await seedRegistration(r.competitionId, r.divisionId, settings, { displayName: name, players: [{ name }] });
  return registration.id;
}

// T15 F11 (W7a review I13; RB7-R4): an import whose rows a drawn session cannot take says so at the PREVIEW, by row, and its commit is refused
// whole with the same code and rows. Expected rows are the file's own (1-based, the header is row 1, as every preview issue numbers them).
describe("T15 F11 an import into a running session names the rows it refuses, at the preview and at the commit", () => {
  const fileOf = async (r: TruthRig, lines: readonly (readonly [team: string, player: string])[]) => {
    const [{ slug }] = await sql<{ slug: string }[]>`select slug from divisions where id = ${r.divisionId}`;
    return {
      filename: "late.csv",
      contentType: "text/csv",
      buffer: Buffer.from(["Club,Team,Player,DOB,Number,Position,Captain,Division", ...lines.map(([team, player], i) => `Late SC,${team},${player},1990-01-01,${i + 1},,,${slug}`)].join("\r\n"), "utf8"),
    } as never;
  };
  const named = (issues: readonly { rowNo: number; code: string; severity: string; messageArgs?: Record<string, string> }[]) => issues.map((i) => [i.rowNo, i.code, i.severity]);
  const refusedCommit = async (r: TruthRig, importId: string) =>
    (await commitImport(r.auth, importId, null).then(() => null, (e: unknown) => e)) as { status?: number; code?: string; extra?: Record<string, unknown> } | null;
  const entrantCount = async (r: TruthRig) => (await sql<{ n: number }[]>`select count(*)::int as n from entrants where division_id = ${r.divisionId}`)[0]!.n;

  it.skipIf(!HAS_DB)("RB7-O5 R4 a team of two after Start: its rows are named, the single player's is not; the commit is refused with those rows; alone he joins", async () => {
    // differential: today the preview is clean, and the commit answers the refusal with no rows.
    let checked = 0;
    for (const mode of ["americano", "mexicano"] as const) {
      const r = await truthRig({ mode, players: 8, rounds: 3 });
      const before = await entrantCount(r);
      const preview = await createImport(r.auth, await fileOf(r, [["Solo", "Solo Late"], ["Duo", "Duo One"], ["Duo", "Duo Two"]]));
      expect(named(preview.plan.issues), mode).toEqual([[3, "AMERICANO_LATE_ENTRY_NEEDS_PERSON", "error"], [4, "AMERICANO_LATE_ENTRY_NEEDS_PERSON", "error"]]);
      expect(preview.plan.issues[0]!.messageArgs?.division, "the division is named").toBeTruthy();
      expect(await refusedCommit(r, preview.importId)).toMatchObject({ status: 422, code: "AMERICANO_LATE_ENTRY_NEEDS_PERSON", extra: { rows: [3, 4] } });
      expect(await entrantCount(r), "nothing written").toBe(before);
      const alone = await createImport(r.auth, await fileOf(r, [["Solo", "Solo Late"]]));
      expect(alone.plan.issues).toEqual([]);
      expect(await refusedCommit(r, alone.importId), "he is taken").toBeNull();
      expect(await entrantCount(r)).toBe(before + 1);
      checked++;
    }
    expect(checked).toBe(2);
  });

  it.skipIf(!HAS_DB)("RB7-E14 R4 thirty-one in the field: the first imported player fits, the rows past 32 are named with the cap, and the commit names them too", async () => {
    const r = await truthRig({ players: 31, rounds: 2, stageConfig: { courtCount: 1 } });
    const before = await entrantCount(r);
    const preview = await createImport(r.auth, await fileOf(r, [["T1", "Late One"], ["T2", "Late Two"], ["T3", "Late Three"]]));
    expect(named(preview.plan.issues)).toEqual([[3, "AMERICANO_FIELD_CAP", "error"], [4, "AMERICANO_FIELD_CAP", "error"]]);
    expect(preview.plan.issues[0]!.messageArgs?.max).toBe("32");
    expect(await refusedCommit(r, preview.importId)).toMatchObject({ status: 422, code: "AMERICANO_FIELD_CAP", extra: { max: 32, rows: [3, 4] } });
    expect(await entrantCount(r), "nothing written").toBe(before);
  });

  it.skipIf(!HAS_DB)("RB7-O5 before Start a team of two is not refused (it is Generate's to name), drawn or not", async () => {
    const r = await truthRig({ players: 8, rounds: 3, start: false });
    const preview = await createImport(r.auth, await fileOf(r, [["Duo", "Duo One"], ["Duo", "Duo Two"]]));
    expect(preview.plan.issues).toEqual([]);
  });
});

// T15 F13b (B4 :214): `seatsOnly` alone. A degraded court (`catch` -> unreadable) also lets a roster door through, so the doors above stay
// green without it; what only `seatsOnly` does is never READ the fold or the split. A read that fails logs a warning, so: none is logged.
describe("B4 I-2 the roster doors' field read never reads a court's fold or the stored split", () => {
  it.skipIf(!HAS_DB)("I-2 americanoFieldAt over a broken session logs no warning; the panel's read of the same session logs one for each fault", async () => {
    let checked = 0;
    for (const fault of FAULTS) {
      const { r } = await brokenSession("americano", fault);
      const warn = vi.spyOn(log, "warn");
      try {
        const field = await withTenant(r.auth.orgId, (tx) => americanoFieldAt(tx, r.stageId, 2));
        expect(field.present.length, `${fault}: the field reads`).toBe(8);
        expect(warn.mock.calls.filter(([o]) => (o as { stageId?: string }).stageId === r.stageId), `${fault}: nothing read, nothing logged`).toEqual([]);
        await americanoView(r.auth, r.stageId);
        expect(warn.mock.calls.filter(([o]) => (o as { stageId?: string }).stageId === r.stageId).length, `${fault}: positive control, the table's read logs it`).toBe(1);
        checked++;
      } finally {
        warn.mockRestore();
      }
    }
    expect(checked).toBe(FAULTS.length);
  });
});

// T15 F14 (review m-18): every redraw writes its undo barrier (`americano_redraw`) with the user whose act caused it, as every other barrier
// row is written; an arrival nobody signed in caused (the card payment's webhook) has none.
describe("T15 F14 m-18: a redraw's barrier row names who caused it", () => {
  const actorsOf = async (stageId: string) =>
    (await sql<{ actor_id: string | null }[]>`
      select actor_id from division_events where type = 'americano_redraw' and payload->>'stage_id' = ${stageId} order by seq`).map((e) => e.actor_id);
  const played = async (mode: "americano" | "mexicano") => {
    const r = await truthRig({ mode, players: 8, rounds: 5 });
    expect(r.auth.userId, "premise: a signed-in organiser").toEqual(expect.any(String));
    expect(await playRoundGeneric(r, 1), "premise: round 1 played").toBe(2);
    if (mode === "mexicano") expect((await generateStageFixtures(r.auth, r.stageId)).created, "premise: round 2 drawn").toBe(2);
    expect(await actorsOf(r.stageId), "premise: no redraw yet").toEqual([]);
    return r;
  };

  it.skipIf(!HAS_DB)("m-18 the withdrawal (both modes), the bare withdrawn, the Reinstate, the add, the import and the organiser's confirm: the organiser", async () => {
    // differential: today every one of these rows has actor null
    let rows = 0;
    const said = async (r: TruthRig, n: number, door: string) => {
      expect(await actorsOf(r.stageId), door).toEqual(Array.from({ length: n }, () => r.auth.userId));
      rows++;
    };
    const mex = await played("mexicano");
    await withdrawEntrantCascade(mex.auth, mex.ids[0]!);
    await said(mex, 1, "mexicano: the withdrawal");

    const r = await played("americano");
    await withdrawEntrantCascade(r.auth, r.ids[0]!);
    await said(r, 1, "the withdrawal");
    await patchEntrant(r.auth, r.ids[0]!, { status: "registered" });
    await said(r, 2, "the Reinstate");
    await patchEntrant(r.auth, r.ids[1]!, { status: "withdrawn" });
    await said(r, 3, "the bare withdrawn");
    const [p] = await sql<{ id: string }[]>`insert into persons (org_id, full_name, consent) values (${r.auth.orgId}, 'Late Act', ${sql.json({})}) returning id`;
    await createEntrants(r.auth, r.divisionId, [{ kind: "individual", display_name: "Late Act", members: [{ person_id: p!.id, is_captain: false, roles: [] }] }] as never);
    await said(r, 4, "the add");
    const { registration } = await seedRegistration(r.competitionId, r.divisionId, { fee_cents: 0, currency: "eur", payment_method: "offline" }, {
      displayName: "Reg Act",
      players: [{ name: "Reg Act" }],
    });
    await confirmRegistration(r.auth, registration.id);
    await said(r, 5, "the organiser's confirm");
    const [{ slug }] = await sql<{ slug: string }[]>`select slug from divisions where id = ${r.divisionId}`;
    const preview = await createImport(r.auth, {
      filename: "import.csv",
      contentType: "text/csv",
      buffer: Buffer.from(["Club,Team,Player,DOB,Number,Position,Captain,Division", `Act SC,Imp Act,Imp Act,1990-01-01,9,,,${slug}`].join("\r\n"), "utf8"),
    } as never);
    await commitImport(r.auth, preview.importId, null);
    await said(r, 6, "the import");
    expect(rows, "doors checked").toBe(7);
  });

  it.skipIf(!HAS_DB)("m-18 a card payment's webhook redraws with no actor", async () => {
    const r = await played("americano");
    const reg = await paidRegistration(r, "Paid Act");
    await handleRegistrationCheckoutCompleted(fakeSession(reg, 500));
    expect(await actorsOf(r.stageId)).toEqual([null]);
  });
});

// T15 fix round 2 (re-review B-8 and the F3 CALL): a person at the screen is told; a place that frees itself is filled without them.
describe("T15 fix round 2: the organiser's confirm and Promote are refused by name, an automatic promotion never is", () => {
  const regOf = async (id: string) => (await sql<{ status: string; entrant_id: string | null }[]>`select status, entrant_id from registrations where id = ${id}`)[0]!;
  /** A free, auto-approval division: a promotion out of the waitlist confirms and seats at once. */
  const freeAuto = (r: TruthRig, kind: "individual" | "pair" = "individual") =>
    putRegistrationSettings(r.auth, r.divisionId, {
      enabled: true, entrant_kind: kind, payment_method: "offline", fee_cents: 0, form_fields: [], opens_at: null, closes_at: null, capacity: null, refund_lock_at: null, approval: "auto",
    } as never);
  const waiting = async (r: TruthRig, name: string) =>
    (await seedRegistration(r.competitionId, r.divisionId, { fee_cents: 0, currency: "eur", payment_method: "offline" }, { displayName: name, status: "waitlisted", players: [{ name }] })).registration;
  const barriers = (r: TruthRig) => sql<{ actor_id: string | null }[]>`select actor_id from division_events where division_id = ${r.divisionId} and type = 'americano_redraw' order by seq`;

  it.skipIf(!HAS_DB)("B-8 RB7-O5 the organiser's confirm of an entry that is not one person is refused after Start, nothing written; before Start it goes through", async () => {
    // differential: today the two are confirmed and seated nowhere, without a word.
    let checked = 0;
    for (const start of [true, false]) {
      const r = await truthRig({ players: 8, rounds: 4, start });
      await sql`update divisions set config = jsonb_set(coalesce(config, '{}'::jsonb), '{entrants}', '{"kinds":["individual","pair"],"defaultKind":"individual"}'::jsonb) where id = ${r.divisionId}`;
      await freeAuto(r, "pair");
      const { registration } = await seedRegistration(r.competitionId, r.divisionId, { fee_cents: 0, currency: "eur", payment_method: "offline" }, {
        displayName: "Two Of Us", players: [{ name: "One Of Us" }, { name: "Other Of Us" }],
      });
      const before = (await sql<{ n: number }[]>`select count(*)::int as n from entrants where division_id = ${r.divisionId}`)[0]!.n;
      if (start) {
        await expect(confirmRegistration(r.auth, registration.id)).rejects.toMatchObject({ status: 422, code: "AMERICANO_LATE_ENTRY_NEEDS_PERSON" });
        expect(await regOf(registration.id), "nothing confirmed").toEqual({ status: "pending", entrant_id: null });
        expect((await sql<{ n: number }[]>`select count(*)::int as n from entrants where division_id = ${r.divisionId}`)[0]!.n).toBe(before);
      } else {
        expect((await confirmRegistration(r.auth, registration.id)).status, "before Start: Generate and Start name it").toBe("confirmed");
      }
      checked++;
    }
    expect(checked).toBe(2);
  });

  it.skipIf(!HAS_DB)("F3 RB7-E14 the organiser's Promote into a full session is refused by name, by entry and oldest first; the entry keeps its place in the queue", async () => {
    // differential: today the 33rd is confirmed and unseated, a log line only.
    const r = await truthRig({ players: 32, rounds: 3, stageConfig: { courtCount: 8 } });
    await freeAuto(r);
    const reg = await waiting(r, "Thirty Three");
    for (const opts of [{ registrationId: reg.id }, {}]) {
      await expect(promoteFromWaitlist(r.auth, r.divisionId, opts), JSON.stringify(opts)).rejects.toMatchObject({ status: 422, code: "AMERICANO_FIELD_CAP", extra: { players: 33, max: 32 } });
      expect(await regOf(reg.id), "still waiting").toEqual({ status: "waitlisted", entrant_id: null });
    }
    expect((await barriers(r)).length, "nothing redrawn").toBe(0);
  }, 120_000);

  it.skipIf(!HAS_DB)("F14 RB7-O5 a Promote that seats names the organiser on its redraw, by entry and oldest first", async () => {
    const r = await truthRig({ players: 8, rounds: 4 });
    await freeAuto(r);
    const first = await waiting(r, "First In Line");
    expect((await promoteFromWaitlist(r.auth, r.divisionId, { registrationId: first.id }))?.status, "premise: free and auto, so confirmed").toBe("confirmed");
    expect((await barriers(r)).map((b) => b.actor_id), "the button's presser").toEqual([r.auth.userId]);
    // Oldest first, the same presser.
    await waiting(r, "Second In Line");
    expect((await promoteFromWaitlist(r.auth, r.divisionId, {}))?.status).toBe("confirmed");
    expect((await barriers(r)).map((b) => b.actor_id)).toEqual([r.auth.userId, r.auth.userId]);
  });

  it.skipIf(!HAS_DB)("F3 RB7-E14 a withdrawal that frees a place promotes the next in line whatever the session holds: never refused", async () => {
    // A pending entry holds a place and no seat, so withdrawing it frees a place in the division while the session still holds 32.
    const r = await truthRig({ players: 32, rounds: 3, stageConfig: { courtCount: 8 } });
    await freeAuto(r);
    const holder = await seedRegistration(r.competitionId, r.divisionId, { fee_cents: 0, currency: "eur", payment_method: "offline" }, { displayName: "Holds A Place", players: [{ name: "Holds A Place" }] });
    const next = await waiting(r, "Next In Line");
    await withdrawRegistrationPublic(holder.registration.id, holder.access_token);
    expect((await regOf(holder.registration.id)).status, "the withdrawal goes through").toBe("withdrawn");
    expect((await regOf(next.id)).status, "the promotion stays automatic").toBe("confirmed");
    expect((await barriers(r)).length, "seated nowhere: the session is full").toBe(0);
  }, 120_000);
});

describe("T15 fix round 2: a mexicano's drawn round, before Start and cancelled (re-review B-4, B-7)", () => {
  it.skipIf(!HAS_DB)("B-4 RB7-O7 the add form's plan for a mexicano drawn and not started is round 1, which the add then redraws; after Start it redraws nothing", async () => {
    // differential: today the plan is "mexicano" (no notice), and the add redraws round 1 unsaid.
    const r = await truthRig({ mode: "mexicano", players: 7, rounds: 9, start: false });
    expect(await readAmericanoLateJoin(r.auth, r.divisionId)).toEqual({ firstRound: 1, lastRound: 1 });
    const [person] = await sql<{ id: string }[]>`insert into persons (org_id, full_name) values (${r.auth.orgId}, 'Ivy Moreno') returning id`;
    const [row] = await createEntrants(r.auth, r.divisionId, [{ kind: "individual", display_name: "Ivy Moreno", members: [{ person_id: person!.id, is_captain: false, roles: [] }] }] as never);
    expect((row as { late_entry?: { redrawn?: unknown } }).late_entry?.redrawn, "the add does what the notice said").toEqual({ from_round: 1, to_round: 1 });
    await startDivision(r.auth, r.divisionId);
    expect(await readAmericanoLateJoin(r.auth, r.divisionId), "after Start the next draw takes the joiner").toBe("mexicano");
  });

  it.skipIf(!HAS_DB)("B-7 RB7-M5 a next round cancelled whole carried nothing forward; a later round drawn from the same table did", async () => {
    // differential: today round 2's cancelled court still refuses a device that takes back round 1.
    const r = await truthRig({ mode: "mexicano", players: 4, rounds: 9, stageConfig: { courtCount: 1 } });
    await playRoundGeneric(r, 1);
    const [one] = await fixturesOf(r.stageId);
    const carried = () => withTenant(r.auth.orgId, (tx) => resultCarriedForward(tx, one!.id));
    expect(await carried(), "nothing drawn from it yet").toBe(false);
    await generateStageFixtures(r.auth, r.stageId);
    expect(await carried(), "premise: round 2 is drawn from it").toBe(true);
    await withdrawEntrantCascade(r.auth, r.ids[0]!);
    const rounds = async () => (await sql<{ round_no: number; status: string }[]>`select round_no, status from fixtures where stage_id = ${r.stageId} order by round_no`).map((f) => [f.round_no, f.status]);
    expect((await rounds())[1], "premise: below four, round 2 is cancelled").toEqual([2, "cancelled"]);
    expect(await carried(), "no round stands on it").toBe(false);
    await patchEntrant(r.auth, r.ids[0]!, { status: "registered" });
    await generateStageFixtures(r.auth, r.stageId);
    expect((await rounds()).at(-1), "premise: the next draw is round 3, from round 1's table").toEqual([3, "scheduled"]);
    expect(await carried(), "round 3 stands on it").toBe(true);
  });
});
