import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { consumeBackScrollReset, requestBackScrollReset } from "@/components/marketing/back-scroll-reset";

describe("BackScrollReset claim lifecycle", () => {
  it("consumes a freshly requested reset once and leaves subsequent navigations untouched", () => {
    requestBackScrollReset(1_000);
    expect(consumeBackScrollReset(1_200)).toBe(true);
    expect(consumeBackScrollReset(1_300)).toBe(false);
  });

  it("expires stale claims so a cancelled or off-site back never resets later navigation", () => {
    requestBackScrollReset(1_000);
    expect(consumeBackScrollReset(5_000)).toBe(false);
  });

  it("is mounted in the root layout alongside PopStateGuardRoot", () => {
    const layout = readFileSync(join(process.cwd(), "src/app/layout.tsx"), "utf8");
    expect(layout).toContain("<BackScrollReset />");
  });
});
