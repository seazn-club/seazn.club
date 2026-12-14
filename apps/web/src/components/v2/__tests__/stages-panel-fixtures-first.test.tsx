// P1 group 3 #170 (owner-picked mock, option B "one fixtures bar"): matches come first on the Fixtures tab. The third-place choice is in
// the knockout card's Match rules panel, the Division rules card folds into a button in the fixtures bar once play has started, and
// Documents sits in that bar.
//
// single-sport: none of this reads the sport; badminton stands in.
import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { propsOf, renderIsland } from "@/components/__tests__/_hook-harness";
import { DivisionRulesStrip } from "@/components/v2/rules/division-rules-strip";
import { StagesPanel } from "@/components/v2/stages-panel";
import { OLD_RATE } from "@/lib/__tests__/_receipt-quote";
import uiEn from "@/dictionaries/en/ui.json";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }) }));
vi.mock("@/components/ui/confirm-provider", () => ({ useConfirm: () => vi.fn(async () => false) }));

const en = uiEn as Record<string, string>;
const stage = (id: string, seq: number, kind: string, config: Record<string, unknown> = {}) => ({ id, seq, kind, name: `Stage ${seq}`, config, progression: null, status: "active" });
const fixture = (stageId: string, no: number, over: Record<string, unknown> = {}) => ({
  id: `f${no}`, stage_id: stageId, pool_id: null, round_no: 1, seq_in_round: no, fixture_no: no, ext_key: null,
  home_entrant_id: "e1", away_entrant_id: "e2", home_slot_label: null, away_slot_label: null, scheduled_at: null,
  venue: null, court_label: null, court_id: null, court_name: null, status: "scheduled", outcome: null, ...over,
});
const bye = (stageId: string, no: number) => fixture(stageId, no, { away_entrant_id: null, status: "forfeited", outcome: { kind: "award", winner: "e1" } });
const PROPS = {
  divisionId: "d1", competitionId: "c1", orgSlug: "org", compSlug: "comp", divSlug: "div",
  entrantNames: { e1: "Alpha", e2: "Bravo" }, canEdit: true, tz: "UTC", orgTz: "UTC", canExport: true,
  viewerPlan: "community" as const, sportKey: "badminton",
};
const STRIP = {
  divisionId: "d1", sportKey: "badminton", variantKey: null, divisionConfig: { bestOf: 3 }, divisionTiebreakers: null,
  tableKinds: [], canEdit: true, variants: [], lockedFields: [], onlineChessOffered: false, viewerPlan: "community" as const,
};
const render = (over: Record<string, unknown> = {}) =>
  renderToStaticMarkup(<StagesPanel {...PROPS} stages={[stage("s1", 1, "league")]} fixtures={[fixture("s1", 1)]} rulesStrip={STRIP} {...over} />);
const count = (h: string, needle: string) => h.split(needle).length - 1;
const CARD = 'data-testid="division-rules-strip"';
const TOGGLE = 'data-testid="fixtures-rules-toggle"';

describe("#170: the third-place choice", () => {
  const CONTROL = 'data-testid="stage-third-place-choice"';
  const ko = { stages: [stage("s1", 1, "knockout", { thirdPlace: true })], activeEntrantIds: ["e1", "e2", "e3", "e4"], rulesStrip: undefined };

  it("renders in the Format panel only; the card says a play-off on its summary line", () => {
    const closed = render(ko);
    expect(closed, "panel closed: no control on the card").not.toContain(CONTROL);
    expect(closed).toContain(en["thirdPlace.summaryPlayoff"]!);
    const open = render({ ...ko, initialOpenPanels: ["format"] });
    expect(count(open, CONTROL)).toBe(1);
    expect(open.indexOf(CONTROL), "inside the Match rules panel").toBeGreaterThan(open.indexOf('data-testid="stage-format-editor"'));
    expect(open).toContain(en["thirdPlace.savedOnPick"]!);
    expect(render({ ...ko, stages: [stage("s1", 1, "knockout")] }), "Shared is the default and is not said").not.toContain(en["thirdPlace.summaryPlayoff"]!);
  });

  it("a plate whose third-place match was dropped does not also say there is one", () => {
    const h = render({ ...ko, thirdPlaceDropped: ["s1"] });
    expect(h).toContain(en["thirdPlace.dropped"]!);
    expect(h).not.toContain(en["thirdPlace.summaryPlayoff"]!);
  });

  it("a Play-off the field can no longer play stays on the card, outside the panel", () => {
    const h = render({ ...ko, activeEntrantIds: ["e1", "e2"] });
    expect(count(h, CONTROL)).toBe(1);
    expect(h).toContain('data-testid="stage-third-place-choice-use-shared"');
  });
});

describe("#170: the Division rules card and the fixtures bar", () => {
  it("is open above the bar before play, and byes alone do not fold it", () => {
    for (const fixtures of [[fixture("s1", 1)], [bye("s1", 1), fixture("s1", 2)]]) {
      const h = render({ fixtures });
      expect(h).not.toContain(TOGGLE);
      expect(h.indexOf(CARD)).toBeGreaterThan(-1);
      expect(h.indexOf(CARD), "above the filter chips").toBeLessThan(h.indexOf('data-testid="run-sheet-filter"'));
    }
  });

  it("folds after the first started match (a folded round's counts too) into a button in the bar, which opens it", () => {
    const foldedRound = { stageId: "s1", round: 2, rows: 1, done: 1, total: 1, counts: { played: 1, inPlay: 0, unplayed: 0 }, unscheduled: 0, begun: 1, played: 1, firstAt: null, lastAt: null, underWay: false, catchUp: false };
    for (const over of [{ fixtures: [fixture("s1", 1, { status: "in_play" })] }, { foldedRounds: [foldedRound] }]) {
      const h = render(over);
      expect(h).toMatch(/data-testid="fixtures-rules-toggle" aria-expanded="false"/);
      expect(h).toContain(en["rulesStrip.title"]!);
      expect(h, "folded away").not.toContain(CARD);
      // the bar: chips, then the two buttons
      expect(h.indexOf(TOGGLE)).toBeGreaterThan(h.indexOf('data-testid="run-sheet-filter"'));
      expect(h.indexOf('data-testid="documents-menu-trigger"')).toBeGreaterThan(h.indexOf(TOGGLE));
    }
    const island = renderIsland(StagesPanel, { ...PROPS, stages: [stage("s1", 1, "league")], fixtures: [fixture("s1", 1, { status: "decided" })], rulesStrip: STRIP } as never);
    const card = () => propsOf(island.tree().find((e) => e.type === DivisionRulesStrip)!);
    expect(card().folded).toBe(true);
    (propsOf(island.tree().find((e) => propsOf(e)["data-testid"] === "fixtures-rules-toggle")!).onClick as () => void)();
    expect(card().folded).toBe(false);
  });

  it("before fixtures exist the bar holds Documents alone", () => {
    const h = render({ fixtures: [] });
    expect(h).toContain('data-testid="documents-menu-trigger"');
    expect(h).not.toContain('data-testid="run-sheet-filter"');
    expect(h).not.toContain(TOGGLE);
  });

  it("a folded card keeps the Online Chess payment line on screen", () => {
    const onlinePackage = {
      planCap: null, held: 0, rounds: 0, cameras: false, creditsPer16: OLD_RATE, balance: 11, buyMoreHref: "/x", stageKinds: ["swiss"],
      stored: { size: 16 as const, paid: null, frozen: false }, receipt: null, buy: null,
    };
    const h = renderToStaticMarkup(
      <DivisionRulesStrip {...STRIP} sportKey="boardgame" divisionConfig={{ onlinePlay: "lichess" }} onlineChessOffered onlinePackage={onlinePackage} folded />,
    );
    expect(h).toContain('data-testid="division-online-package-line"');
    expect(h).toContain('data-testid="online-package-host"');
    expect(h).not.toContain(CARD);
    expect(h).not.toContain("division-rules-toggle-");
  });
});
