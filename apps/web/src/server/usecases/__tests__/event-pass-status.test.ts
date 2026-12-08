// Where an Event Pass stands, read the way every screen reads it (plan 2026-12-06 Task C2b): `readPassRow` (what the layout and the competition
// page call) read through `passStatusOfRow`, and a bare query over the three columns a screen adds (`pass_live`, `pass_started`, `pass_at`),
// must agree, at the boundaries, against the database's clock.
//
// Where the expected values come from: the owner's rule as C2 built it and C2b prints it - 30 days from the first match, 90 days after the
// purchase at the latest, the earlier of the two; a pass ends AT its end, not after it. The figures are read from lib/event-pass-window.ts
// (the one TypeScript owner of 30 and 90), never typed here.
//
// Every boundary is forged INSIDE one transaction, so `now()` is the same instant for the insert and the read, then rolled back: a pass whose
// first match was exactly 30 days ago ends exactly now, and one microsecond either side of that is the whole of what these cases pin.
// Real Postgres; skipped without DATABASE_URL.
import { randomUUID } from "node:crypto";
import type postgres from "postgres";
import { afterAll, describe, expect, it } from "vitest";
import { sql } from "@/lib/db";
import { PASS_SAFETY_STOP_DAYS, PASS_WINDOW_DAYS, passDatesSql, passLiveSql, passStatusOfRow } from "@/lib/event-pass-window";
import { readPassRow } from "../event-pass";

const HAS_DB = !!process.env.DATABASE_URL;
/** A SQL fragment: an instant written as an expression of the transaction's own `now()`. */
type Frag = postgres.PendingQuery<postgres.Row[]>;
const ROLLBACK = new Error("rollback");

interface Rig {
  orgId: string;
  competitionId: string;
}
async function seed(tx: typeof sql): Promise<Rig> {
  const s = randomUUID().slice(0, 8);
  const [{ id: orgId }] = await tx<{ id: string }[]>`insert into organizations (name, slug) values (${"Status " + s}, ${"status-" + s}) returning id`;
  const [{ id: competitionId }] = await tx<{ id: string }[]>`
    insert into competitions (org_id, name, slug) values (${orgId}, ${"Status " + s}, ${"status-" + s}) returning id`;
  return { orgId, competitionId };
}

/** Run `body` in a transaction that is always rolled back, so nothing it forges outlives it. */
async function inRolledBackTx<T>(body: (tx: typeof sql) => Promise<T>): Promise<T> {
  let out: T | undefined;
  try {
    await sql.begin(async (tx) => {
      out = await body(tx as unknown as typeof sql);
      throw ROLLBACK;
    });
  } catch (e) {
    if (e !== ROLLBACK) throw e;
  }
  return out as T;
}

/** The pass row as the writer makes it: bought at `bought`, the clock at `clock` (null: waiting), the stop 90 days after the purchase. */
async function forge(tx: typeof sql, rig: Rig, bought: Frag, clock: Frag | null) {
  await tx`
    insert into competition_passes (competition_id, org_id, purchased_at, clock_started_at, safety_stop_at)
    values (${rig.competitionId}, ${rig.orgId}, ${bought}, ${clock}, ${bought}::timestamptz + make_interval(hours => ${PASS_SAFETY_STOP_DAYS * 24}))`;
}

/** What every production screen reads: the pass row through `readPassRow` and `passStatusOfRow`. `tx` makes `now()` the transaction's own. */
async function statusOf(tx: typeof sql, rig: Rig) {
  const row = await readPassRow(rig.orgId, rig.competitionId, tx);
  expect(row, "the competition exists, so its row does").toBeDefined();
  return passStatusOfRow(row!);
}

/** The bare query: the same three columns, from the same fragments, written out here beside the competition. */
async function screenRead(tx: typeof sql, competitionId: string) {
  const [row] = await tx<{ pass_live: boolean | null; pass_started: boolean | null; pass_at: Date | null }[]>`
    select ${passLiveSql(tx)} as pass_live, ${passDatesSql(tx)}
      from competitions c left join competition_passes cp on cp.competition_id = c.id
     where c.id = ${competitionId}`;
  return passStatusOfRow(row!);
}

const ago = (tx: typeof sql, hours: number, plusMicros = 0) =>
  tx`(now() - make_interval(hours => ${hours}) + make_interval(secs => ${plusMicros / 1_000_000}))`;

describe.skipIf(!HAS_DB)("readPassRow and a bare read of the three columns agree, at the boundaries of the pass", () => {
  afterAll(async () => {
    const g = globalThis as { _sql?: { end(): Promise<void> } };
    const c = g._sql;
    g._sql = undefined;
    await c?.end();
  });

  it("a competition that holds no pass is `none`, both ways", async () => {
    await inRolledBackTx(async (tx) => {
      const rig = await seed(tx);
      expect(await statusOf(tx, rig)).toEqual({ kind: "none" });
      expect(await screenRead(tx, rig.competitionId)).toEqual({ kind: "none" });
    });
  });

  // Review m3. The organisation is part of the question: a competition id that did not come from a lookup scoped to the organisation (a
  // forged URL, a slug-history row, a future caller that forgets) must answer nothing, never another organisation's pass and its dates.
  it("a foreign organisation gets nothing: the row is the competition's own organisation's, and only theirs", async () => {
    await inRolledBackTx(async (tx) => {
      const mine = await seed(tx);
      const theirs = await seed(tx);
      await forge(tx, mine, ago(tx, 24), ago(tx, 12));
      expect(await readPassRow(mine.orgId, mine.competitionId, tx), "premise: the owner reads its own pass").toMatchObject({ pass_key: "event_pass" });
      expect(await readPassRow(theirs.orgId, mine.competitionId, tx), "another organisation, this competition's id").toBeUndefined();
      expect(await readPassRow(randomUUID(), mine.competitionId, tx), "an organisation that does not exist").toBeUndefined();
      expect(await readPassRow(mine.orgId, theirs.competitionId, tx), "this organisation, another's competition (no pass of its own)").toBeUndefined();
    });
  });

  it("the window's last instant: running one microsecond before its end, ended AT it", async () => {
    // The first match was exactly the window ago, less one microsecond: the pass ends one microsecond from now.
    const hours = PASS_WINDOW_DAYS * 24;
    const seen: Record<string, string> = {};
    for (const [name, micros] of [["a microsecond before the end", 1], ["at the end", 0], ["a microsecond after the end", -1]] as const) {
      await inRolledBackTx(async (tx) => {
        const rig = await seed(tx);
        await forge(tx, rig, ago(tx, 24), ago(tx, hours, micros));
        const a = await statusOf(tx, rig);
        const b = await screenRead(tx, rig.competitionId);
        expect(a, name).toEqual(b);
        seen[name] = a.kind;
      });
    }
    expect(seen).toEqual({ "a microsecond before the end": "running", "at the end": "ended", "a microsecond after the end": "ended" });
  });

  it("the latest date: waiting one microsecond before it, ended AT it, when nothing has been played", async () => {
    const hours = PASS_SAFETY_STOP_DAYS * 24;
    const seen: Record<string, string> = {};
    for (const [name, micros] of [["a microsecond before the latest date", 1], ["at the latest date", 0]] as const) {
      await inRolledBackTx(async (tx) => {
        const rig = await seed(tx);
        await forge(tx, rig, ago(tx, hours, micros), null);
        const a = await statusOf(tx, rig);
        expect(a, name).toEqual(await screenRead(tx, rig.competitionId));
        seen[name] = a.kind;
      });
    }
    expect(seen).toEqual({ "a microsecond before the latest date": "waiting", "at the latest date": "ended" });
  });

  it("the stop wins when the first match came late: a pass whose window outlasts the stop ends AT the stop", async () => {
    await inRolledBackTx(async (tx) => {
      const rig = await seed(tx);
      // Bought so that the stop is 2 days away, first match yesterday: the window would end 29 days from now, 27 days after the stop.
      const hours = PASS_SAFETY_STOP_DAYS * 24 - 48;
      await forge(tx, rig, ago(tx, hours), ago(tx, 24));
      const status = await statusOf(tx, rig);
      expect(status.kind).toBe("running");
      const [{ stop, now }] = await tx<{ stop: Date; now: Date }[]>`
        select safety_stop_at as stop, now() as now from competition_passes where competition_id = ${rig.competitionId}`;
      expect(status.kind === "running" && status.endsAt.getTime()).toBe(stop.getTime());
      expect(stop.getTime() - now.getTime()).toBe(48 * 3_600_000);
    });
  });

  it("an ended pass names the day it ended: the window's end, or the stop, whichever came first", async () => {
    await inRolledBackTx(async (tx) => {
      const rig = await seed(tx);
      const first = PASS_WINDOW_DAYS * 24 + 5 * 24;
      await forge(tx, rig, ago(tx, first + 24), ago(tx, first));
      const status = await statusOf(tx, rig);
      const [{ now }] = await tx<{ now: Date }[]>`select now() as now`;
      expect(status).toEqual({ kind: "ended", endedAt: new Date(now.getTime() - 5 * 24 * 3_600_000) });
    });
  });

  it("anti-vacuity: every state was reached", async () => {
    const kinds = new Set<string>();
    for (const [bought, clock] of [
      [24, null],
      [24 * 5, 24 * 2],
      [24 * 400, 24 * 399],
      [24 * 400, null],
    ] as const) {
      await inRolledBackTx(async (tx) => {
        const rig = await seed(tx);
        await forge(tx, rig, ago(tx, bought), clock === null ? null : ago(tx, clock));
        kinds.add((await statusOf(tx, rig)).kind);
      });
    }
    console.log(`event pass status: states reached=${[...kinds].sort().join(",")}`);
    expect([...kinds].sort()).toEqual(["ended", "running", "waiting"]);
  });
});
