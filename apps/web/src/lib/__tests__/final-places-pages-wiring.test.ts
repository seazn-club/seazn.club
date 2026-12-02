// Final places (Option A, review minors): two things about the pages that carry the card, which no unit can see (the pages are server components with no DOM
// here, and the failures are silent by design - a failed read leaves the cards OFF and the page up).
//
// (1) A failed read must say so. The public page once swallowed it with a bare `.catch(() => ({}))` while the console logged it, so a card that never
//     appeared on the public side left nothing to find. Both reads are checked, and the count is pinned: a third reader that forgets would not be seen.
// (2) A knockout's card sits in the stage body ABOVE the Bracket panel, not inside it (review I-3): behind the folded Bracket button the places would be
//     hidden by default, which is not "a place shows as soon as it is final". The desktop and phone e2e prove it on screen; this pins the shape.
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";

const PAGES = {
  "organiser console division page": "src/app/o/[orgSlug]/c/[compSlug]/d/[divSlug]/page.tsx",
  "public division page": "src/app/(public)/live/[orgSlug]/[competitionSlug]/[divisionSlug]/page.tsx",
} as const;

/** The text of the `.catch(` handler that follows the first `finalPlacesOfDivision(` call, up to the first line that closes it with `})`. */
function catchBodyOf(src: string): string | null {
  const call = src.indexOf("finalPlacesOfDivision(");
  if (call < 0) return null;
  const at = src.indexOf(".catch(", call);
  if (at < 0) return null;
  const end = /\n\s*\}\)/.exec(src.slice(at));
  return end === null ? null : src.slice(at, at + end.index);
}

describe("final places: the pages that read it", () => {
  it("each logs a failed read (log.warn naming final-places), and there are exactly two readers", () => {
    let checked = 0;
    for (const [label, path] of Object.entries(PAGES)) {
      const body = catchBodyOf(readFileSync(path, "utf8"));
      expect(body, `${label}: a .catch handler follows the read`).not.toBeNull();
      expect(body!, `${label}: the handler logs`).toMatch(/log\.warn\(/);
      expect(body!, `${label}: the log names the feature`).toContain("final-places");
      checked++;
    }
    expect(checked, "both pages were read").toBe(2);
  });

  it("the stage card mounts a knockout's card above the Bracket panel, outside it", () => {
    const src = readFileSync("src/components/v2/stages-panel.tsx", "utf8");
    const mounts = [...src.matchAll(/<FinalPlacesCard\b/g)];
    expect(mounts.length, "one mount in the stage card").toBe(1);
    const card = mounts[0]!.index!;
    const panel = src.indexOf('data-testid="stage-bracket"');
    expect(panel, "premise: the Bracket panel is in the file").toBeGreaterThan(0);
    expect(card, "the card comes before the Bracket panel opens").toBeLessThan(panel);
    expect(src.slice(card - 400, card), "and is gated on the stage having a card, not on the panel being open").not.toMatch(/panelOpen\(stage\.id, "bracket"\)/);
  });
});
