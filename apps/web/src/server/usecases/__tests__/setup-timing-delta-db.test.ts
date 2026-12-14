// P1 group 3, Task 3 (owner answer 1, 13 Dec 2026): the delta that makes an UNSTARTED "Add stage" knockout wait for Confirm, as a
// new one does. It moves `progression.timing` from `on_complete` to `setup` on exactly the rows that meet every one of:
// a knockout-kind stage, never seeded (`config.qualified` absent), no fixtures, one source "previous", and that previous stage
// (greatest lower seq in the division) a group, league or Swiss that is not complete. Everything else is left alone.
//
// The expected set is the ruling's, row by row - never read from the delta. The delta runs inside a rolled-back transaction on its
// own connection (w4-migration.test.ts's pattern), so no other suite's rows move.
// Read by glob, so a renumbered delta keeps its test. single-sport (generic): the delta reads stage shape, never a sport.
// Real Postgres required; skipped without DATABASE_URL.
import { randomUUID } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import postgres from "postgres";
import { afterAll, describe, expect, it } from "vitest";
import { connectionOptions, sql } from "@/lib/db";
import { createCompetition } from "../competitions";
import { seedOrg } from "./_seed";

const HAS_DB = !!process.env.DATABASE_URL;
const DELTAS = resolve(fileURLToPath(new URL("../../../../../../db/migration/deltas", import.meta.url)));
const NAME = /^V\d+__setup_timing_for_unstarted_knockouts\.sql$/;
const files = readdirSync(DELTAS).filter((f) => NAME.test(f));
const delta = files.length === 1 ? readFileSync(resolve(DELTAS, files[0]!), "utf8") : "";

afterAll(async () => {
  if (!HAS_DB) return;
  const g = globalThis as { _sql?: { end(): Promise<void> } };
  const c = g._sql;
  g._sql = undefined;
  await c?.end();
});

type Kind = "group" | "league" | "swiss" | "knockout" | "double_elim" | "stepladder" | "page_playoff";
interface Row {
  kind: Kind;
  status?: "pending" | "active" | "complete";
  config?: Record<string, unknown>;
  timing?: "setup" | "on_complete";
  /** `"previous"` unless given. */
  sources?: (stageIds: readonly string[]) => unknown[];
  /** The stage already holds a match. */
  fixtures?: boolean;
}

/** One division per case, its stages written as rows exactly as given (a stored shape, never the door's). The LAST is the one judged. */
interface Case {
  name: string;
  converts: boolean;
  stages: Row[];
  /** The division advances by itself (`divisions.auto_progress`, set over the API only). */
  autoProgress?: boolean;
}

const TAKE = [{ kind: "rankRange", from: 1, to: 4 }];
const previous = () => [{ stage: "previous", take: TAKE }];
const target = (over: Partial<Row> = {}): Row => ({ kind: "knockout", ...over });
const table = (kind: Kind = "league", status: Row["status"] = "active"): Row => ({ kind, status });

const CASES: Case[] = [
  // Every convertible shape: each table kind feeding each knockout kind, and a source not yet started.
  ...(["group", "league", "swiss"] as const).flatMap((source) =>
    (["knockout", "double_elim", "stepladder", "page_playoff"] as const).map((kind) => ({
      name: `${source} -> ${kind}`,
      converts: true,
      stages: [table(source), target({ kind })],
    })),
  ),
  { name: "the source not started yet (pending)", converts: true, stages: [table("league", "pending"), target()] },
  { name: "the previous stage by seq is the open table, an earlier one is a finished knockout", converts: true, stages: [table("knockout", "complete"), table("league"), target()] },
  // Each of these fails exactly one condition.
  { name: "the source is complete", converts: false, stages: [table("league", "complete"), target()] },
  { name: "it holds a match", converts: false, stages: [table(), target({ fixtures: true })] },
  { name: "a knockout source", converts: false, stages: [table("knockout"), target()] },
  { name: "already seeded (config.qualified)", converts: false, stages: [table(), target({ config: { qualified: ["a", "b"] } })] },
  { name: "a named source", converts: false, stages: [table(), target({ sources: (ids) => [{ stage: { stageId: ids[0] }, take: TAKE }] })] },
  { name: "two sources, the first previous", converts: false, stages: [table(), target({ sources: (ids) => [...previous(), { stage: { stageId: ids[0] }, take: TAKE }] })] },
  { name: "a group target, not a knockout", converts: false, stages: [table("group"), target({ kind: "group" })] },
  { name: "the previous stage by seq is a knockout, an earlier one is the open table", converts: false, stages: [table("league"), table("knockout"), target()] },
  { name: "no stage before it", converts: false, stages: [target()] },
  { name: "already setup", converts: false, stages: [table(), target({ timing: "setup" })] },
  // Its last league result must go on drawing the knockout with nobody there to confirm it.
  { name: "the division advances by itself (auto_progress)", converts: false, autoProgress: true, stages: [table(), target()] },
];

/** The judged stage of each case, written row by row, under one competition of its own org. */
async function seed(): Promise<{ name: string; converts: boolean; stageId: string }[]> {
  const { auth } = await seedOrg("pro");
  const comp = await createCompetition(auth, { ends_on: "2030-12-31", name: "Delta " + randomUUID().slice(0, 6), visibility: "private", branding: {} });
  const out: { name: string; converts: boolean; stageId: string }[] = [];
  for (const c of CASES) {
    const [division] = await sql<{ id: string }[]>`
      insert into divisions (competition_id, org_id, name, slug, sport_key, variant_key, config, module_version, auto_progress)
      values (${comp.id}, ${auth.orgId}, ${c.name}, ${"d-" + randomUUID().slice(0, 8)}, 'generic', 'score', ${sql.json({})}, '1.0.0', ${c.autoProgress ?? false})
      returning id`;
    const ids: string[] = [];
    for (const [i, row] of c.stages.entries()) {
      const fed = i === c.stages.length - 1;
      const progression = fed
        ? { sources: (row.sources ?? previous)(ids), placement: "rank_order", timing: row.timing ?? "on_complete" }
        : null;
      const [stage] = await sql<{ id: string }[]>`
        insert into stages (division_id, org_id, seq, kind, name, config, progression, status)
        values (${division!.id}, ${auth.orgId}, ${i + 1}, ${row.kind}, ${`S${i + 1}`}, ${sql.json((row.config ?? {}) as never)},
                ${progression === null ? null : sql.json(progression as never)}, ${row.status ?? "pending"})
        returning id`;
      ids.push(stage!.id);
      if (row.fixtures) {
        await sql`insert into fixtures (stage_id, division_id, org_id, round_no, seq_in_round, fixture_no)
          values (${stage!.id}, ${division!.id}, ${auth.orgId}, 1, 1, 1)`;
      }
    }
    out.push({ name: c.name, converts: c.converts, stageId: ids.at(-1)! });
  }
  return out;
}

const ROLLBACK = new Error("rollback");

describe("the delta file", () => {
  it("exactly one delta carries the name, and it says how many rows it moved", () => {
    expect(files, "one delta named *__setup_timing_for_unstarted_knockouts.sql").toHaveLength(1);
    expect(delta).toContain("raise notice 'setup timing: converted % stages, left % on_complete'");
  });
});

describe.skipIf(!HAS_DB)("delta converts only the qualifying row", () => {
  it("every convertible shape moves to setup, every other row keeps its progression; a second run moves nothing", async () => {
    const rows = await seed();
    const url = process.env.DATABASE_URL!;
    const notices: string[] = [];
    const client = postgres(url, {
      max: 1,
      ssl: connectionOptions(url).ssl,
      connection: { search_path: connectionOptions(url).schema },
      onnotice: (n) => notices.push(n.message ?? ""),
    });
    type Snapshot = { id: string; progression: Record<string, unknown> | null; ctid: string }[];
    let before: Snapshot = [];
    let first: Snapshot = [];
    let second: Snapshot = [];
    try {
      await expect(
        client.begin(async (tx) => {
          const read = async () =>
            (await tx`select id, progression, ctid::text as ctid from stages where id = any(${rows.map((r) => r.stageId)}) order by id`) as unknown as Snapshot;
          before = await read();
          await tx.unsafe(delta);
          first = await read();
          await tx.unsafe(delta);
          second = await read();
          throw ROLLBACK;
        }),
      ).rejects.toBe(ROLLBACK);
    } finally {
      await client.end();
    }

    const at = (s: Snapshot, id: string) => s.find((r) => r.id === id)!;
    let converted = 0;
    let kept = 0;
    for (const r of rows) {
      const was = at(before, r.stageId);
      const now = at(first, r.stageId);
      if (r.converts) {
        expect(now.progression, r.name).toEqual({ ...was.progression, timing: "setup" });
        converted += 1;
      } else {
        expect(now.progression, r.name).toEqual(was.progression);
        expect(now.ctid, `${r.name}: the row was not rewritten`).toBe(was.ctid);
        kept += 1;
      }
      // Idempotent: the second run rewrites none of these rows.
      expect(at(second, r.stageId).ctid, `${r.name}: second run`).toBe(now.ctid);
    }
    expect(converted, "anti-vacuity: every convertible shape was checked").toBe(CASES.filter((c) => c.converts).length);
    expect(kept, "anti-vacuity: every other row was checked").toBe(CASES.filter((c) => !c.converts).length);
    console.info(`setup-timing delta: ${converted} rows converted, ${kept} left, both runs checked`);
    // The notice counts the whole database, so only its shape and a floor of what this scene added are asserted.
    const said = /^setup timing: converted (\d+) stages, left (\d+) on_complete$/.exec(notices[0] ?? "");
    expect(said, `the delta's own notice: ${notices.join(" | ")}`).not.toBeNull();
    expect(Number(said![1])).toBeGreaterThanOrEqual(converted);
  }, 120_000);
});
