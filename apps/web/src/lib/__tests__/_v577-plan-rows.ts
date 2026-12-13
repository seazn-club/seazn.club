// The plan rows V577 INSERTS, read out of the migration file itself, for tests that need a figure the plan table declares (plan limits D7:
// the pricing page's "Courts streaming at once" and "Free on an Event Pass" rows).
//
// A figure typed into a test is a second copy of the plan table. The migration is the declaration, so the expectation is read from it:
// a row the file does not insert is an error here, never a quiet default, and the parser reports how many rows it found so a changed
// call shape (a renamed helper function) reds instead of matching nothing.
//
// Only what `pg_temp.v577_add(plan, key, bool, int)` inserts is read, which is every key V577 INTRODUCES (`streaming.own_channel_free`,
// `streaming.courts_at_once.max`, `online_chess.credits_per_16`, the pass's `ai.credits.monthly`). The in-place figure changes
// (`v577_set_int`) are not rows it declares whole, and a later migration may move them; none is read here.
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

let cached: Map<string, MatrixCell> | undefined;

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
