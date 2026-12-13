// The one rule for what a channel airs, at every address (`../channel/on-air.ts`): a division in setup goes on none. The statuses are
// read from the database's own check constraint, not typed here, so a status added later is counted and has to be ruled on. The
// three addresses' use of the rule is `channel-view.test.ts` (DB), through the real reads.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { isOnAir } from "../channel/on-air";

const MIGRATION = new URL("../../../../../../db/migration/v2-engine/tables/V209__divisions.sql", import.meta.url);

function declaredStatuses(): string[] {
  const sql = readFileSync(MIGRATION, "utf8");
  const checks = [...sql.matchAll(/check \(status in \(([^)]*)\)\)/g)];
  const last = checks.at(-1)?.[1] ?? "";
  return [...last.matchAll(/'([a-z_]+)'/g)].map((m) => m[1]!);
}

describe("what a channel airs", () => {
  it("every status a division can have is aired except setup (the statuses are the database's own)", () => {
    const statuses = declaredStatuses();
    expect(statuses.length, "anti-vacuity: the declared statuses were read").toBeGreaterThanOrEqual(4);
    expect(statuses, "the migration still declares setup").toContain("setup");
    const aired = statuses.filter((status) => isOnAir({ status }));
    expect(aired, "setup is the one status left off").toEqual(statuses.filter((status) => status !== "setup"));
    expect(aired.length).toBe(statuses.length - 1);
    // The pair: setup is refused, and a status the rule has never heard of is aired, never silently dropped.
    expect(isOnAir({ status: "setup" })).toBe(false);
    expect(isOnAir({ status: "a-status-added-later" })).toBe(true);
  });
});
