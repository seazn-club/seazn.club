// The billing page's five usage rows, as a pure builder (plan-billing-redesign PR 6, Task 8; addendum 2026-12-14 section 2.3).
// Happy path only (owner 12-14). Another sport: N/A, the rows have no sport input. The expected figures are plain arithmetic on the inputs
// below (5 of 10 is half), never read back out of the builder.
import { describe, expect, it } from "vitest";
import { usageRows } from "@/lib/billing-usage";

const meter = (current: number, limit: number | null) => ({ current, limit });

describe("usageRows", () => {
  it("returns the five rows in the order the page draws them, each carrying its own figures", () => {
    const rows = usageRows({
      competitions: meter(1, 2),
      dashboards: meter(2, 10),
      members: meter(6, 10),
      teams: meter(38, 100),
      clubs: meter(6, 25),
    });
    expect(rows.map((r) => r.key)).toEqual(["competitions", "dashboards", "members", "teams", "clubs"]);
    expect(rows.map((r) => [r.current, r.limit])).toEqual([[1, 2], [2, 10], [6, 10], [38, 100], [6, 25]]);
    expect(rows.map((r) => r.pct)).toEqual([50, 20, 60, 38, 24]);
    expect(rows.map((r) => r.tone), "none of these is near its cap").toEqual(["ok", "ok", "ok", "ok", "ok"]);
  });

  it("an unlimited row has no fill, and a row from 90 percent up is near", () => {
    const rows = usageRows({
      competitions: meter(4, null),
      dashboards: meter(9, 10),
      members: meter(10, 10),
      teams: meter(12, 10),
      clubs: meter(8, 10),
    });
    const by = Object.fromEntries(rows.map((r) => [r.key, r]));
    expect(by.competitions).toMatchObject({ current: 4, limit: null, pct: null, tone: "ok" });
    expect(by.dashboards, "9 of 10 is 90 percent").toMatchObject({ pct: 90, tone: "near" });
    expect(by.members, "full is near").toMatchObject({ pct: 100, tone: "near" });
    expect(by.teams, "over the cap still fills the bar once, never past it").toMatchObject({ pct: 100, tone: "near" });
    expect(by.clubs, "8 of 10 is below the line").toMatchObject({ pct: 80, tone: "ok" });
  });
});
