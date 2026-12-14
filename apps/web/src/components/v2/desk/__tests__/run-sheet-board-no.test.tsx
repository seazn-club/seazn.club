// P1 G3 (#281): a board sport's row says its board (`seq_in_round`, the number the round panel calls "Board {n}"), never on a bye.
// Swept over the sport registry, through the panel that decides it from the division's sport.
import { renderToStaticMarkup } from "react-dom/server";
import type { ReactElement } from "react";
import { describe, expect, it, vi } from "vitest";
import { builtinModules } from "@seazn/engine/sports";
import { StagesPanel } from "@/components/v2/stages-panel";
import { DictProvider } from "@/components/i18n/dict-provider";
import en from "@/dictionaries/en/ui.json";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }),
  usePathname: () => "/",
  useSearchParams: () => new URLSearchParams(""),
}));
vi.mock("@/components/ui/confirm-provider", () => ({ useConfirm: () => vi.fn(async () => false) }));

const row = (no: number, seq: number, away: string | null) => ({
  id: `f${no}`, division_id: "d1", stage_id: "s1", pool_id: null, fixture_no: no, round_no: 1, seq_in_round: seq,
  status: "scheduled", scheduled_at: null, home_entrant_id: "e1", away_entrant_id: away, outcome: null,
  home_slot_label: null, away_slot_label: null, court_id: null, court_name: null, venue_name: null, officials: [], lane: null,
  is_final: false, third_place: false, conditional: false, ext_key: null,
});
const Panel = StagesPanel as unknown as (p: Record<string, unknown>) => ReactElement;
const render = (sportKey: string) =>
  renderToStaticMarkup(
    <DictProvider dict={en as Record<string, string>} locale="en">
      <Panel
        divisionId="d1" competitionId="c1" orgSlug="org" compSlug="comp" divSlug="div" tz="UTC" orgTz="UTC" canExport={false}
        viewerPlan="community" canEdit={false} matchMinutes={60} entrantNames={{ e1: "Ann", e2: "Bea" }} sportKey={sportKey}
        /* A swiss stage: the kind whose bye is a row of its own (a league's leaves the sheet). */
        stages={[{ id: "s1", seq: 1, kind: "swiss", name: "Swiss", config: { rounds: 1 }, progression: null, status: "active" }]}
        /* Row 2 is a bye as it is stored: a side empty, forfeited to the one seated (`isBye`). */
        fixtures={[row(1, 3, "e2"), { ...row(2, 4, null), status: "forfeited", outcome: { kind: "award", winner: "e1" } }]}
      />
    </DictProvider>,
  );
const board = (n: number) => (en as Record<string, string>)["arbiter.boardNo"]!.replace("{n}", String(n));

describe("#281: the board number on a row", () => {
  it("board number for boardgame only", () => {
    let checked = 0;
    for (const sport of builtinModules) {
      const html = render(sport.key);
      expect(html, `${sport.key}: premise, the match row is drawn`).toContain('data-fixture-no="1"');
      expect(html, `${sport.key}: premise, the bye row is drawn`).toContain('data-testid="run-sheet-bye"');
      expect(html.includes(board(3)), sport.key).toBe(sport.key === "boardgame");
      expect(html.includes(board(4)), `${sport.key}: a bye says no board`).toBe(false);
      checked += 1;
    }
    console.log(`#281 sports checked: ${checked}`);
    expect(builtinModules.map((m) => m.key), "premise: the registry holds the board sport").toContain("boardgame");
    expect(checked, "anti-vacuity").toBeGreaterThan(5);
  });
});
