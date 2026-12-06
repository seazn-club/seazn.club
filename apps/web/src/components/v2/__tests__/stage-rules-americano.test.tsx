// W7a app PR B Task 5 (RB7-S4, ruling 329): match length is a stage rule, set in the stage's own editor - so the editor must open on an
// americano and a mexicano stage in every sport that offers the format, and offer the engine's match-length keys. Node env, no DOM: this
// settles what a static render can (the editor mounts; its fields are the declared ones); the save itself is the DB test's and the e2e's.
import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { StagesPanel } from "@/components/v2/stages-panel";
import { effectiveEntrantModel, stageTopKeysFor } from "@seazn/engine/sport";
import { builtinModules } from "@seazn/engine/sports";
import { templatesForSport } from "@/lib/format-templates";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }));
vi.mock("@/components/ui/confirm-provider", () => ({ useConfirm: () => vi.fn(async () => false) }));

const STAGE_ID = "11111111-1111-4111-8111-111111111111";
/** The offered set, as blog-held-posts derives it: the sports whose builder offers the americano template. */
const OFFERED = builtinModules.filter((m) => templatesForSport(m.key, effectiveEntrantModel(m.entrantModel, null).kinds).some((t) => t.key === "americano"));
/** The engine's match-length rule names (RB7-S4): a stage key of one of these is how a shorter match is set. */
const MATCH_LENGTH = ["bestOf", "setTo", "set", "gameTo"] as const;

function editor(sportKey: string, kind: "americano", mode: "americano" | "mexicano"): string {
  return renderToStaticMarkup(
    <StagesPanel
      divisionId="d1" competitionId="c1" orgSlug="o" compSlug="c" divSlug="d"
      stages={[{ id: STAGE_ID, seq: 1, kind, name: "Rotation", config: { mode }, progression: null, status: "active" }] as never}
      fixtures={[]} entrantNames={{}} canEdit sportKey={sportKey} divisionConfig={{}} tz="UTC" orgTz="UTC" canExport={false}
      viewerPlan={{ plan: "pro", isStaff: false } as never}
      initialOpenPanels={["format"]}
    />,
  );
}

describe("RB7-S4 the stage-rules editor on americano and mexicano stages", () => {
  it("the offered set is the five sports that declare americano", () => {
    expect(OFFERED.map((m) => m.key).sort()).toEqual(builtinModules.filter((m) => m.americano !== undefined).map((m) => m.key).sort());
    expect(OFFERED).toHaveLength(5);
  });

  it("RB7-S4 the stage-rules editor opens on americano and mexicano stages for every offered sport and offers the engine's match-length keys", () => {
    let cells = 0;
    let lengthKeysChecked = 0;
    for (const m of OFFERED) {
      const declared = stageTopKeysFor(m as never, "americano", null);
      const expected = MATCH_LENGTH.filter((k) => declared.has(k));
      for (const mode of ["americano", "mexicano"] as const) {
        const html = editor(m.key, "americano", mode);
        expect(html, `${m.key}/${mode}: the editor opens`).toContain('data-testid="stage-format-editor"');
        expect(html, `${m.key}/${mode}: it can be saved`).toContain('data-testid="stage-format-save"');
        const offered = [...html.matchAll(/data-testid="stage-rule-field-([A-Za-z]+)"/g)].map((x) => x[1]!);
        for (const k of expected) {
          expect(offered, `${m.key}/${mode}: offers ${k}`).toContain(k);
          lengthKeysChecked++;
        }
        cells++;
      }
      // Generic declares no match-scope key (repin finding 2); every other offered sport declares bestOf.
      if (m.key === "generic") expect(expected, "generic has nothing to carry a shorter match").toEqual([]);
      else expect(expected, `${m.key} declares bestOf`).toContain("bestOf");
    }
    expect(cells, "5 sports x 2 kinds").toBe(10);
    expect(lengthKeysChecked, "anti-vacuity: the four non-generic sports each checked at least bestOf, twice").toBeGreaterThanOrEqual(8);
  });
});
