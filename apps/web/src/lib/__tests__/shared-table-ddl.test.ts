// `ddlOnSharedTable` (./_shared-table-ddl.ts): a trigger drop that has to wait must not make every reader of the table wait with it.
// On a table of its own in a schema of its own, so this file never queues the real tables it exists to protect.
//
// single-sport: no sport is involved; the claim is about Postgres table locks.
import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { sql } from "@/lib/db";
import { ddlOnSharedTable } from "./_shared-table-ddl";

const HAS_DB = !!process.env.DATABASE_URL;
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

afterAll(async () => {
  if (HAS_DB) await sql.end({ timeout: 2 }).catch(() => undefined);
});

describe.skipIf(!HAS_DB)("ddlOnSharedTable", () => {
  it("lets a reader through while the drop waits for an open transaction, and drops the trigger once that transaction ends", async () => {
    const schema = `shared_ddl_${randomUUID().replaceAll("-", "").slice(0, 12)}`;
    await sql.unsafe(`create schema ${schema}`);
    let release!: () => void;
    const released = new Promise<void>((resolve) => (release = resolve));
    try {
      await sql.unsafe(`create table ${schema}.t (id int)`);
      await sql.unsafe(`insert into ${schema}.t values (1)`);
      await sql.unsafe(`create function ${schema}.keep() returns trigger language plpgsql as $$ begin return new; end $$`);
      await ddlOnSharedTable(`create trigger keep before update on ${schema}.t for each row execute function ${schema}.keep()`);
      const triggers = async () =>
        (await sql<{ n: number }[]>`select count(*)::int as n from pg_trigger where tgrelid = ${`${schema}.t`}::regclass`)[0]!.n;
      expect(await triggers(), "premise: the trigger was created").toBe(1);

      // A transaction that has read the table and stays open, as a test holding a gate does.
      let entered!: () => void;
      const reading = new Promise<void>((resolve) => (entered = resolve));
      const holder = sql.begin(async (tx) => {
        await tx.unsafe(`select id from ${schema}.t`);
        entered();
        await released;
      });
      await reading;

      let dropped = false;
      const drop = ddlOnSharedTable(`drop trigger keep on ${schema}.t`).then(() => {
        dropped = true;
      });
      let queued = false;
      for (let i = 0; i < 400 && !queued; i += 1) {
        const [w] = await sql`select 1 from pg_locks where relation = ${`${schema}.t`}::regclass and not granted limit 1`;
        queued = w !== undefined;
        if (!queued) await sleep(10);
      }
      expect(queued, "premise: the drop is waiting for the open transaction").toBe(true);

      const read = await Promise.race([sql.unsafe(`select id from ${schema}.t`), sleep(5_000).then(() => "still queued behind the drop")]);
      expect(read).toEqual([{ id: 1 }]);
      expect(dropped, "premise: the transaction was still open, so the drop had not landed").toBe(false);

      release();
      await holder;
      await drop;
      expect(await triggers(), "the drop landed").toBe(0);
    } finally {
      release();
      await ddlOnSharedTable(`drop schema ${schema} cascade`);
    }
  });
});
