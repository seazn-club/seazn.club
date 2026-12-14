// The plan rows V577 INSERTS, read out of the migration file itself, for tests that need a figure the plan table declares (plan limits D7:
// the pricing page's "Courts streaming at once" and "Streaming to your own channel" rows).
//
// A figure typed into a test is a second copy of the plan table. The migration is the declaration, so the expectation is read from it:
// a row the file does not insert is an error here, never a quiet default, and the parser reports how many rows it found so a changed
// call shape (a renamed helper function) reds instead of matching nothing.
//
// `v577InsertedRows` reads what `pg_temp.v577_add(plan, key, bool, int)` inserts, which is every key V577 INTRODUCES
// (`streaming.own_channel_free`, `streaming.courts_at_once.max`, `online_chess.credits_per_16`, the pass's `ai.credits.monthly`).
// `v577SetInt` / `v577Count` read the in-place figure changes (`v577_set_int(plan, key, n)`: the credits each plan is granted, the divisions
// ladder), for a test that needs the number a plan is given and would otherwise type it. A later migration may move such a figure: these
// read what V577 SAYS, never what a database holds today, so a test that must follow the live row reads the table.
//
// The file is found by its SUFFIX, never by its number: whichever branch merges second renumbers (`server/__tests__/_v577-harness.ts`
// does the same for the DB tests).
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import type { MatrixCell, MatrixData } from "@/lib/pricing-matrix";

/** The repository's migration folder, from apps/web/src/lib/__tests__. */
const MIGRATIONS = resolve(__dirname, "../../../../../db/migration");
const V577_SUFFIX = "__plan_limits_and_streaming_credits.sql";

function findBySuffix(dir: string, suffix: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) findBySuffix(path, suffix, out);
    else if (name.endsWith(suffix)) out.push(path);
  }
  return out;
}

const ADD = /pg_temp\.v577_add\(\s*'([^']+)'\s*,\s*'([^']+)'\s*,\s*(true|false|null)\s*,\s*(-?\d+|null)\s*\)/g;

const SET_INT = /pg_temp\.v577_set_int\(\s*'([^']+)'\s*,\s*'([^']+)'\s*,\s*(-?\d+|null)\s*\)/g;

let cached: Map<string, MatrixCell> | undefined;
let cachedSetInt: Map<string, number | null> | undefined;

/** Every row V577 inserts, keyed `<feature> <plan>`. */
export function v577InsertedRows(): Map<string, MatrixCell> {
  if (cached) return cached;
  const files = findBySuffix(MIGRATIONS, V577_SUFFIX);
  if (files.length !== 1) throw new Error(`expected exactly one *${V577_SUFFIX} under db/migration, found ${files.length}`);
  const rows = new Map<string, MatrixCell>();
  for (const m of readFileSync(files[0]!, "utf8").matchAll(ADD)) {
    const [, plan, feature, bool, int] = m;
    rows.set(`${feature} ${plan}`, {
      bool_value: bool === "null" ? null : bool === "true",
      int_value: int === "null" ? null : Number(int),
    });
  }
  // Anti-vacuity: V577 inserts a dozen-odd rows. A parser that matched none (the helper was renamed) must not read as "no figures".
  if (rows.size < 8) throw new Error(`parsed only ${rows.size} inserted rows from V577: the v577_add call shape changed`);
  cached = rows;
  return rows;
}

/** One row V577 inserts. Throws for a row it does not insert. */
export function v577Row(plan: string, feature: string): MatrixCell {
  const row = v577InsertedRows().get(`${feature} ${plan}`);
  if (!row) throw new Error(`V577 inserts no ${plan} / ${feature} row`);
  return row;
}

/** The V577 rows of `features` on `plans`, in the shape the pricing matrix is built from. A row V577 does not insert is left out, as the
 *  database leaves it out. */
export function v577Matrix(features: readonly string[], plans: readonly string[]): MatrixData {
  const data: MatrixData = {};
  for (const feature of features) {
    for (const plan of plans) {
      const row = v577InsertedRows().get(`${feature} ${plan}`);
      if (row) (data[feature] ??= {})[plan] = { ...row };
    }
  }
  return data;
}

/** Every in-place integer V577 sets, keyed `<feature> <plan>` (null is a NULL, "no figure of the plan's own"). */
export function v577SetIntRows(): Map<string, number | null> {
  if (cachedSetInt) return cachedSetInt;
  const files = findBySuffix(MIGRATIONS, V577_SUFFIX);
  if (files.length !== 1) throw new Error(`expected exactly one *${V577_SUFFIX} under db/migration, found ${files.length}`);
  const rows = new Map<string, number | null>();
  for (const m of readFileSync(files[0]!, "utf8").matchAll(SET_INT)) rows.set(`${m[2]} ${m[1]}`, m[3] === "null" ? null : Number(m[3]));
  // Anti-vacuity: V577 sets a dozen figures. A parser that matched none (the helper was renamed) must not read as "no figures".
  if (rows.size < 6) throw new Error(`parsed only ${rows.size} v577_set_int rows from V577: the call shape changed`);
  cachedSetInt = rows;
  return rows;
}

/** The whole number V577 sets `feature` to on `plan` (Community's and Pro's `streaming.credits.monthly`, the pass's one-off grant). Throws
 *  for a figure V577 does not set, or sets to NULL. */
export function v577Count(plan: string, feature: string): number {
  const n = v577SetIntRows().get(`${feature} ${plan}`);
  if (n === undefined || n === null) throw new Error(`V577 sets no ${plan} / ${feature} figure`);
  return n;
}
