// Posts #22 (how-americano-works) and #23 (how-mexicano-works) are HELD: written, reviewed and fixed, but not published,
// because the product cannot yet finish an evening of either format (owner ruling 2026-11-23; findings D1 and D2 in the
// batch 5 review; D2 closed by W7a Task 11). Their final text and examples are in git history, not in a side folder (the SDD ledger directory is not
// tracked): commit 6d6a8322b9 is the one that held them, and it deleted them, so its PARENT holds every file. To release a post,
// restore its files from there, for example
//   git show 6d6a8322b9^:apps/web/content/blog/how-americano-works.md
//   git checkout 6d6a8322b9^ -- apps/web/src/blog/examples/americano-rotation.ts apps/web/src/blog/examples/__golden__/americano-rotation.json
// (`git show --stat 6d6a8322b9` lists all 17 files: the two posts, their two examples and goldens, the americano partner
// grid component, and the registrations in goldens.ts, index.ts, types.ts and blog-diagram.tsx), then re-register the examples.
//
// The D1 test is a TRIPWIRE. It passes while the defect stands and FAILS the day it is fixed, so a fix cannot ship without
// someone being told that a held post is now ready to release. A tripwire is not a pin on the defect for its own sake: when
// it goes red, release the posts (the commit named above), then delete this file's matching test.
//
//   D1: score entry in americano. The division page's score boxes (`americano-panel.tsx` scoreMatch) post the event
//       `generic.result`; only the catch-all sport declares it, so in every other sport the boxes are refused. It stands
//       while (a) the panel still posts `generic.result` AND (b) no offered sport other than the catch-all declares it.
//       A fix that changes (a) or (b) turns the test red. The expected set is read from the sport registry's own
//       declarations (`eventSchemas`) and the builder's own offer (`templatesForSport`), never typed here.
//   D2 (mexicano round two) is CLOSED: W7a app PR A Task 11 put "Draw next round" on a mexicano's rail (`desk/stage-rail.tsx`,
//       `stage-draw-next`; its render test is `RB7-M5 the rail renders Draw next round` in desk/__tests__/stage-rail.test.tsx).
//       Its two tripwire legs were deleted in that commit, so the gate stays green. D2 is fixed by W7a PR A; post #23 handed to the
//       blog session (the help page is help/divisions/americano-and-mexicano; the hand-off names the recipe above). D1 below still waits on app PR B's per-sport scoring.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { effectiveEntrantModel } from "@seazn/engine/sport";
import { builtinModules } from "@seazn/engine/sports";
import { describe, expect, it } from "vitest";
import { templatesForSport } from "@/lib/format-templates";
import { BLOG_PLANNED_SLUGS, allBlogPosts } from "@/server/blog-content";

const HELD = ["how-americano-works", "how-mexicano-works"] as const;
const PANEL = join(__dirname, "..", "..", "components", "v2", "americano-panel.tsx");

/** The sports the builder offers americano to, by the product's own offer. */
function offeredAmericano(): string[] {
  return builtinModules
    .filter((m) => templatesForSport(m.key, effectiveEntrantModel(m.entrantModel, null).kinds).some((t) => t.key === "americano"))
    .map((m) => m.key);
}

describe("held posts #22 and #23: tripwires that go red when the product defect they wait on is fixed", () => {
  // W7a app PR B Task 5 (RB7-S6; M9): D1 is fixed - the panel no longer posts the catch-all sport's `generic.result` to every sport; a court
  // row opens the sport's own scorer. The tripwire it was (held posts #22/#23 wait on it) is retired here; the header text and the hand-off
  // of the posts are Task 13's. What stands is the cause's absence: the panel names no event type of its own.
  it("RB7-S6 the americano panel posts no scoring event of its own", () => {
    const offered = offeredAmericano();
    expect(offered, "anti-vacuity: americano is offered in the catch-all sport and in others").toContain("generic");
    expect(offered.length, "the offered set is the five that declare a points entry").toBe(5);
    const source = readFileSync(PANEL, "utf8");
    expect(source.length, "anti-vacuity: the panel source was read").toBeGreaterThan(5000);
    expect(source.match(/type:\s*"/g) ?? [], "zero `type: \"` literals in the panel").toEqual([]);
    expect(source).not.toContain("generic.result");
  });

  it("the two held slugs are planned (so related: links to them resolve) and are not published posts", () => {
    const written = new Set(allBlogPosts().map((p) => p.slug));
    let checked = 0;
    for (const slug of HELD) {
      expect(BLOG_PLANNED_SLUGS.has(slug), `${slug} is on the planned list`).toBe(true);
      expect(written.has(slug), `${slug} is held, not published`).toBe(false);
      checked++;
    }
    expect(checked).toBe(2);
  });
});
