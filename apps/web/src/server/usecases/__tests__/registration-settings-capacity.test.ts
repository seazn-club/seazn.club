// The registration capacity an organiser may promise, against the plan's per-division entrant limit (`entrants.per_division.max`).
//
// The rule (plan limits PR 2, B2): a capacity ABOVE the plan's limit is refused 422 CAPACITY_OVER_PLAN, carrying `limit`, when it is
// a NEW promise. A capacity the division already holds above the limit (stored when the plan was wider, or before the figure dropped)
// is not a new promise: re-saving it unchanged, or lowering it towards the limit, saves; raising it is refused. So an organiser who is
// above the limit can still change the window, the fee or the approval without first having to lower a number they did not touch.
// A division that has started is not judged by the plan at all (B1: the plan's cap is judged before Start only), and a stored
// capacity above the limit never advertises a place nobody can take: the public page's places left follow the plan's cap.
//
// Where the expected numbers come from - never from the door under test:
//   * the plan's figure is the `plan_entitlements` row (`planFiniteInt`), read back through the resolver as a premise;
//   * "above the limit" is `cap + 1` and `2 * cap`, built from that figure, never a typed 33 or 64;
//   * the places held are counted by hand from the tables (`heldOf`), and the places left are the hand subtraction of them;
//   * the code string and the status are the wire contract (docs: 422 CAPACITY_OVER_PLAN), typed here on purpose.
// Every case drives the REAL save (`putRegistrationSettings`) and the REAL public read (`publicRegistrationInfo`) on a real Postgres.
// Two sports (a generic scored division and football) share every case: the rule does not depend on the sport. Skipped without DATABASE_URL.
import { afterAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { sql, type Tx } from "@/lib/db";
import { getLimit, invalidateOrgEntitlements } from "@/lib/entitlements";
import { setOrgPlan } from "@/lib/__tests__/_billing-group";
import { planFiniteInt } from "@/lib/__tests__/_plan-catalogue";
import type { AuthCtx } from "@/server/api-v1/auth";
import { createCompetition } from "../competitions";
import { createDivision } from "../divisions";
import { publicRegistrationInfo, putRegistrationSettings } from "../registrations";
import { heldOf, outcomeOf, sizeRig } from "./_online-size-rig";
import { SETTINGS_BASE, seedRegistration } from "./_registration-fixtures";
import { seedOwner } from "./_external-play-seed";

const HAS_DB = !!process.env.DATABASE_URL;
const KEY = "entrants.per_division.max";

afterAll(async () => {
  if (HAS_DB) await sql.end({ timeout: 2 }).catch(() => undefined);
});

// `kind` is the entrant shape the sport's divisions take at sign-up (football's are teams; a generic scored division takes individuals).
const SPORTS = {
  generic: { kind: "individual", division: { sport_key: "generic", variant_key: "score", config: { points: { w: 3, d: 1, l: 0 }, progressScore: false } } },
  football: { kind: "team", division: { sport_key: "football", variant_key: "11-a-side", config: {} } },
} as const;
type SportName = keyof typeof SPORTS;

/** A Community organisation, a public competition and one division of `sport`, made through the real doors. */
async function rigOf(sport: SportName) {
  const auth: AuthCtx = await seedOwner();
  await setOrgPlan(auth.orgId, "community");
  await invalidateOrgEntitlements(auth.orgId);
  const competition = await createCompetition(auth, {
    name: "Cap Cup " + randomUUID().slice(0, 6),
    visibility: "public",
    branding: {},
    starts_on: "2030-11-01",
    ends_on: "2030-11-02",
  });
  const cap = await planFiniteInt(sql, "community", KEY);
  expect(await getLimit(auth.orgId, KEY, competition.id), "premise: the resolver reads Community's catalogue figure").toBe(cap);
  expect(cap, "premise: a figure with room above and below").toBeGreaterThan(2);
  const division = await createDivision(auth, competition.id, { name: "Open", ...SPORTS[sport].division } as never);
  const [org] = await sql<{ slug: string }[]>`select slug from organizations where id = ${auth.orgId}`;
  return { auth, cap, competition, division, orgSlug: org!.slug, kind: SPORTS[sport].kind };
}
type Rig = Awaited<ReturnType<typeof rigOf>>;

/** One save through the real door; `over` is what the case changes from an empty offline sign-up. */
const save = (r: Rig, over: Record<string, unknown>) =>
  putRegistrationSettings(r.auth, r.division.id, {
    ...SETTINGS_BASE,
    entrant_kind: r.kind,
    payment_method: "offline",
    fee_cents: 0,
    approval: "auto",
    allow_free_agents: false,
    ...over,
  } as never);

const storedRow = async (divisionId: string) =>
  (await sql<{ capacity: number | null; closes_at: Date | null }[]>`select capacity, closes_at from registration_settings where division_id = ${divisionId}`)[0] ?? null;
const rowCount = async (divisionId: string): Promise<number> =>
  (await sql<{ n: number }[]>`select count(*)::int as n from registration_settings where division_id = ${divisionId}`)[0]!.n;

/** `n` confirmed sign-ups, each with its entrant (what a confirmed registration IS once materialised): the places the capacity AND the plan's cap
 *  both count. */
async function holders(r: Rig, n: number): Promise<void> {
  for (let i = 0; i < n; i++) {
    const { registration } = await seedRegistration(r.competition.id, r.division.id, { fee_cents: 0, currency: "gbp", payment_method: "offline" }, {
      status: "confirmed",
      displayName: `Holder ${randomUUID().slice(0, 6)}`,
    });
    const [entrant] = await sql<{ id: string }[]>`
      insert into entrants (division_id, kind, display_name, status) values (${r.division.id}, ${r.kind}, ${`Holder ${i + 1}`}, 'confirmed') returning id`;
    await sql`update registrations set entrant_id = ${entrant!.id} where id = ${registration.id}`;
  }
}

/** The capacity as it was stored when the plan was wider: put straight into the row, the way an earlier plan or figure left it. */
async function storeCapacity(r: Rig, capacity: number | null): Promise<void> {
  await save(r, { capacity: null }); // the row, saved through the door
  await sql`update registration_settings set capacity = ${capacity} where division_id = ${r.division.id}`;
}

/** Hold the settings row's lock from ANOTHER connection, start `door`, change the row while the door is queued, then commit and answer what
 *  the door did. `waited` is read from the server (`pg_blocking_pids`: some backend is blocked by the holder), never assumed. The change
 *  runs on the holder's own transaction, so it commits when the holder does - the shape of a concurrent save that lowers the capacity. */
async function holdingSettingsRow<T>(
  divisionId: string,
  door: () => Promise<T>,
  whileWaiting: (tx: Tx) => Promise<void>,
): Promise<{ waited: boolean; outcome: PromiseSettledResult<T> }> {
  let held!: () => void;
  const holding = new Promise<void>((r) => (held = r));
  let queued!: () => void;
  const queuedSignal = new Promise<void>((r) => (queued = r));
  let holderPid = 0;
  let waited = false;
  let settled = false;
  const holder = sql.begin(async (tx) => {
    await tx`select 1 from registration_settings where division_id = ${divisionId} for update`;
    holderPid = (await tx<{ pid: number }[]>`select pg_backend_pid() as pid`)[0]!.pid;
    held();
    await queuedSignal;
    if (waited && !settled) await whileWaiting(tx);
  });
  await holding;
  const run = door().then(
    (value): PromiseSettledResult<T> => ((settled = true), { status: "fulfilled", value }),
    (reason): PromiseSettledResult<T> => ((settled = true), { status: "rejected", reason }),
  );
  for (let i = 0; i < 200 && !waited && !settled; i++) {
    const [w] = await sql<{ x: number }[]>`select 1 as x from pg_stat_activity where ${holderPid} = any(pg_blocking_pids(pid)) limit 1`;
    waited = w !== undefined;
    if (!waited) await new Promise((r) => setTimeout(r, 50));
  }
  queued();
  await holder;
  return { waited, outcome: await run };
}

const overPlan = (limit: number) => ({ kind: "refused", status: 422, code: "CAPACITY_OVER_PLAN", extra: { limit } });
const OK = { kind: "ok" };
const CLOSES = "2031-01-01T00:00:00.000Z";

describe.skipIf(!HAS_DB).each(Object.keys(SPORTS) as SportName[])("registration capacity against the plan's limit: %s division", (sport) => {
  it("a new capacity of the limit saves and one past it is refused 422 CAPACITY_OVER_PLAN carrying the limit, writing nothing; a second call is refused the same", async () => {
    const r = await rigOf(sport);
    expect(await rowCount(r.division.id), "premise: no settings row yet").toBe(0);
    expect(await outcomeOf(() => save(r, { capacity: r.cap + 1 })), "past the limit on a division with no stored capacity").toEqual(overPlan(r.cap));
    expect(await rowCount(r.division.id), "the refused save wrote no row").toBe(0);
    expect(await outcomeOf(() => save(r, { capacity: r.cap })), "exactly the limit").toMatchObject(OK);
    expect((await storedRow(r.division.id))!.capacity).toBe(r.cap);
    expect(await outcomeOf(() => save(r, { capacity: r.cap + 1 })), "past it again, with a stored capacity at the limit").toEqual(overPlan(r.cap));
    expect(await outcomeOf(() => save(r, { capacity: r.cap + 1 })), "a second call is refused the same").toEqual(overPlan(r.cap));
    expect((await storedRow(r.division.id))!.capacity, "the refused saves changed nothing").toBe(r.cap);
    expect(await outcomeOf(() => save(r, { capacity: null })), "no capacity at all").toMatchObject(OK);
    expect((await storedRow(r.division.id))!.capacity).toBeNull();
    expect(await outcomeOf(() => save(r, { capacity: r.cap + 1 })), "a stored null is not a promise of anything").toEqual(overPlan(r.cap));
  }, 120_000);

  it("the stored capacity is above the limit: re-saving it unchanged saves, with an unrelated change and without one, and twice", async () => {
    const r = await rigOf(sport);
    const above = 2 * r.cap;
    await storeCapacity(r, above);
    expect(await outcomeOf(() => save(r, { capacity: above, closes_at: CLOSES })), "the stored value and a new closes_at").toMatchObject(OK);
    const after = await storedRow(r.division.id);
    expect(after!.capacity, "the capacity stays what it was").toBe(above);
    expect(after!.closes_at?.toISOString(), "and the unrelated change landed").toBe(CLOSES);
    expect(await outcomeOf(() => save(r, { capacity: above, closes_at: CLOSES })), "a second identical call").toMatchObject(OK);
    expect(await outcomeOf(() => save(r, { capacity: above, fee_cents: 0, approval: "manual" })), "another unrelated change").toMatchObject(OK);
    expect((await storedRow(r.division.id))!.capacity).toBe(above);
  }, 120_000);

  it("above the limit, lowering to another value still above it saves, raising is refused, and lowering to the limit then closes the door behind it", async () => {
    const r = await rigOf(sport);
    const above = 2 * r.cap;
    await storeCapacity(r, above);
    expect(await outcomeOf(() => save(r, { capacity: above + 1 })), "raising it").toEqual(overPlan(r.cap));
    expect((await storedRow(r.division.id))!.capacity, "the refused raise changed nothing").toBe(above);
    expect(await outcomeOf(() => save(r, { capacity: above - 1 })), "lowering it, still above the limit").toMatchObject(OK);
    expect((await storedRow(r.division.id))!.capacity).toBe(above - 1);
    expect(await outcomeOf(() => save(r, { capacity: above })), "putting it back up is a raise now").toEqual(overPlan(r.cap));
    expect(await outcomeOf(() => save(r, { capacity: r.cap + 1 })), "the smallest value above the limit, lowered to").toMatchObject(OK);
    expect(await outcomeOf(() => save(r, { capacity: r.cap })), "down to the limit").toMatchObject(OK);
    expect(await outcomeOf(() => save(r, { capacity: r.cap + 1 })), "once at the limit, past it is a new promise again").toEqual(overPlan(r.cap));
  }, 120_000);

  it("above the limit, clearing the capacity saves, and below the limit a raise within it saves", async () => {
    const r = await rigOf(sport);
    await storeCapacity(r, 2 * r.cap);
    expect(await outcomeOf(() => save(r, { capacity: null })), "cleared").toMatchObject(OK);
    expect((await storedRow(r.division.id))!.capacity).toBeNull();
    expect(await outcomeOf(() => save(r, { capacity: 2 })), "a small capacity").toMatchObject(OK);
    expect(await outcomeOf(() => save(r, { capacity: r.cap - 1 })), "raised, still within the limit").toMatchObject(OK);
    expect((await storedRow(r.division.id))!.capacity).toBe(r.cap - 1);
  }, 120_000);

  it("a division that has started is not judged by the plan: a capacity past the limit saves", async () => {
    const r = await rigOf(sport);
    await save(r, { capacity: r.cap });
    expect(await outcomeOf(() => save(r, { capacity: r.cap + 1 })), "premise: before Start, past the limit is refused").toEqual(overPlan(r.cap));
    // A started division has a stage (Start refuses one without); with none, nothing could take a late sign-up and the save is
    // refused for that (registration-started-division.test.ts), which is not this case's question.
    await sql`insert into stages (division_id, seq, kind, name, status) values (${r.division.id}, 1, 'league', 'League', 'active')`;
    await sql`update divisions set status = 'active' where id = ${r.division.id}`;
    expect(await outcomeOf(() => save(r, { capacity: r.cap + 1 })), "after Start").toMatchObject(OK);
    expect((await storedRow(r.division.id))!.capacity).toBe(r.cap + 1);
  }, 120_000);

  it("a stored capacity above the limit advertises only the places the plan allows on the public page; below the limit the capacity decides", async () => {
    const r = await rigOf(sport);
    const placesOf = async () => (await publicRegistrationInfo(r.orgSlug, r.competition.slug)).divisions.find((d) => d.division_id === r.division.id)!;
    await storeCapacity(r, 2 * r.cap);
    const held = 3;
    await holders(r, held);
    expect(await heldOf(r.division.id), "premise: the places held, counted by hand").toBe(held);
    const above = await placesOf();
    expect(above.capacity, "the stored capacity is shown as saved").toBe(2 * r.cap);
    expect(above.remaining, "but the places left are the plan's cap less the held, never the capacity's").toBe(r.cap - held);
    expect(above.remaining!, "never more than a place the plan lets in").toBeLessThanOrEqual(r.cap - held);
    await sql`update registration_settings set capacity = ${r.cap - 1} where division_id = ${r.division.id}`;
    expect((await placesOf()).remaining, "a capacity below the limit decides").toBe(r.cap - 1 - held);
    await holders(r, r.cap); // past the cap in held places
    const full = await placesOf();
    expect(full.remaining, "full, never negative").toBe(0);
    expect(full.closed_reason, "still open, it joins the waitlist").toBe("full");
  }, 120_000);
});

describe.skipIf(!HAS_DB)("registration capacity against the plan's limit: concurrent saves and the online arm", () => {
  it("a stale re-save of the stored capacity cannot undo a concurrent lowering: the settings row is read under its lock, so a net raise past the limit is refused", async () => {
    const r = await rigOf("generic");
    const above = 2 * r.cap;
    const lowered = r.cap + 1;
    await storeCapacity(r, above);
    expect(await outcomeOf(() => save(r, { capacity: above })), "control: with nothing racing, the unchanged re-save saves").toMatchObject(OK);
    // The stale save re-sends what it read (`above`) while another save lowers the stored value to `lowered` (still above the limit).
    // Judged on the committed row after the lock, the re-save is now a RAISE (lowered -> above) and is refused; judged on the value it
    // read before the lock, it would be written over the lowering.
    const { waited, outcome } = await holdingSettingsRow(
      r.division.id,
      () => save(r, { capacity: above }),
      async (tx) => {
        await tx`update registration_settings set capacity = ${lowered} where division_id = ${r.division.id}`;
      },
    );
    expect(waited, "premise: the stale save queued behind the row's lock").toBe(true);
    expect(outcome.status, "the stale re-save is refused").toBe("rejected");
    expect((outcome as PromiseRejectedResult).reason).toMatchObject({ status: 422, code: "CAPACITY_OVER_PLAN", extra: { limit: r.cap } });
    expect((await storedRow(r.division.id))!.capacity, "the lowering stands: nothing wrote the stale value back").toBe(lowered);
  }, 120_000);

  it("an online chess division (sport: boardgame, size 64) on a plan with a lower cap: the stored 64 re-saves unchanged, and a raise is the plan's refusal, not the size's", async () => {
    // The size-64 package is bought while the plan is wide (a package larger than the plan's cap is refused at creation); the plan then
    // drops to Community's, which leaves the division with a promise above its limit: the shape the rule keeps and does not widen.
    const r = await sizeRig({ size: 64, approval: "auto" });
    // The rig lifts the limit by staff override (an override wins over any plan); this case is about the PLAN's own limit, so it drops the override
    // before the plan drops to Community's.
    await sql`delete from org_entitlement_overrides where org_id = ${r.auth.orgId} and feature_key = ${KEY}`;
    await setOrgPlan(r.auth.orgId, "community");
    await invalidateOrgEntitlements(r.auth.orgId);
    const cap = await planFiniteInt(sql, "community", KEY);
    expect(r.online, "premise: the division plays online").toBe(true);
    expect(await r.sizeNow(), "premise: the package is the size-64 one").toBe(64);
    expect(await getLimit(r.auth.orgId, KEY, r.competition.id), "premise: the plan's limit reads back as Community's figure").toBe(cap);
    expect(cap, "premise: a figure below the size, so the plan binds before the size").toBeLessThan(64);
    const saveOnline = (capacity: number | null, extra: Record<string, unknown> = {}) =>
      putRegistrationSettings(r.auth, r.division.id, {
        ...SETTINGS_BASE,
        entrant_kind: "individual",
        payment_method: "offline",
        fee_cents: 0,
        approval: "auto",
        allow_free_agents: false,
        capacity,
        ...extra,
      } as never);
    await saveOnline(null);
    await sql`update registration_settings set capacity = 64 where division_id = ${r.division.id}`; // stored when the plan was wider
    expect(await outcomeOf(() => saveOnline(64)), "the stored 64, re-sent unchanged").toMatchObject(OK);
    expect(await outcomeOf(() => saveOnline(64, { closes_at: CLOSES })), "and again with an unrelated change").toMatchObject(OK);
    expect((await storedRow(r.division.id))!.capacity).toBe(64);
    expect(await outcomeOf(() => saveOnline(65)), "a raise: the plan's refusal answers before the size's (65 is past both)").toEqual(overPlan(cap));
    expect(await outcomeOf(() => saveOnline(63)), "a lowering that is still above the limit saves").toMatchObject(OK);
    expect(await outcomeOf(() => saveOnline(64)), "and putting it back up is a raise now").toEqual(overPlan(cap));
    expect((await storedRow(r.division.id))!.capacity, "the refused saves changed nothing").toBe(63);
  }, 120_000);
});
