// Schedule settings: "Different length for a stage". The text a row holds is read by `parseStageMinutes`; the block is one row per stage,
// closed until a stage has a length, and not drawn at all for a division with one stage. Markup only (apps/web has no DOM).
import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { parseStageMinutes, StageMatchLengths, withStageText } from "../stage-match-lengths";

const STAGES = [
  { id: "s-groups", name: "Groups" },
  { id: "s-final", name: "Final" },
  { id: "s-plate", name: "Plate" },
];

const html = (value: Record<string, number>, stages = STAGES) =>
  renderToStaticMarkup(<StageMatchLengths stages={stages} divisionMinutes={30} value={value} onChange={() => {}} />);

describe("parseStageMinutes", () => {
  it("reads empty as no length of its own (never 0) and a whole number of minutes as itself", () => {
    expect(parseStageMinutes("")).toBeNull();
    expect(parseStageMinutes("  ")).toBeNull();
    expect(parseStageMinutes("20")).toBe(20);
    expect(parseStageMinutes("1")).toBe(1);
    expect(parseStageMinutes("1440")).toBe(1440);
  });

  it.each(["0", "-5", "2.5", "1441", "abc", "20 min"])("calls %j invalid", (raw) => {
    expect(parseStageMinutes(raw)).toBe("invalid");
  });
});

describe("withStageText", () => {
  it("sets a stage's length, and clearing the row removes the entry instead of storing 0", () => {
    const set = withStageText({ "s-groups": 15 }, "s-final", "20");
    expect(set).toEqual({ "s-groups": 15, "s-final": 20 });
    const cleared = withStageText(set!, "s-final", "");
    expect(cleared).toEqual({ "s-groups": 15 });
    expect(Object.hasOwn(cleared!, "s-final")).toBe(false);
  });

  it("leaves the lengths alone for text that is not a valid length", () => {
    expect(withStageText({ "s-final": 20 }, "s-final", "0")).toBeNull();
  });
});

describe("StageMatchLengths", () => {
  it("draws nothing for a division with one stage and no stored length", () => {
    expect(html({}, STAGES.slice(0, 1))).toBe("");
    // A length stored for a stage that is gone is not this stage's.
    expect(html({ "s-final": 20 }, STAGES.slice(0, 1))).toBe("");
  });

  it("draws the one stage that still holds a stored length, so it can be seen and cleared", () => {
    const one = html({ "s-groups": 20 }, STAGES.slice(0, 1));
    expect(one).toContain('data-stage-id="s-groups"');
    expect(one).toContain('value="20"');
  });

  it("is closed until a stage has a length, then draws one row per stage with the division's length as the placeholder", () => {
    const closed = html({});
    expect(closed).toContain('data-testid="stage-match-lengths-toggle"');
    expect(closed).toContain('aria-expanded="false"');
    expect(closed).not.toContain('data-testid="stage-match-length"');

    const open = html({ "s-final": 20 });
    expect(open).toContain('aria-expanded="true"');
    const rows = [...open.matchAll(/data-testid="stage-match-length" data-stage-id="([^"]+)"[^>]*?(?:value="([^"]*)")?[^>]*placeholder="([^"]*)"/g)];
    expect(rows.map((m) => m[1])).toEqual(STAGES.map((s) => s.id)); // one per stage, counted against the stages passed in
    expect(rows.every((m) => m[3] === "30")).toBe(true);
    expect(open).toContain('value="20"'); // the stage that has a length shows it
    expect(open.match(/value="20"/g)).toHaveLength(1); // and only that one
    expect(open).toContain("Leave empty to use 30 minutes.");
    expect(open).toContain("Final (minutes)");
  });
});
