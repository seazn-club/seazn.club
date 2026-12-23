import { describe, expect, it } from "vitest";
import { llmsTxt } from "@/server/llms-txt";

describe("llms.txt key facts", () => {
  it("lists the key facts between the summary and the first section", () => {
    const body = llmsTxt("https://example.test");
    const summary = body.indexOf("\n> ");
    const facts = body.indexOf("Key facts:");
    const firstSection = body.indexOf("\n## ");
    expect(summary).toBeGreaterThan(0);
    expect(facts).toBeGreaterThan(summary);
    expect(firstSection).toBeGreaterThan(facts);
    const lines = body.slice(facts, firstSection).split("\n").filter((l) => l.startsWith("- "));
    expect(lines.length).toBeGreaterThanOrEqual(10);
    expect(lines.join("\n")).toContain("Languages: English, French, Spanish and Dutch.");
  });
});
