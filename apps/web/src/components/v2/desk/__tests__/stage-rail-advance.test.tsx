// P1 group 3 (#1, #2): "Start the knockout" / "Start the Super groups" stands in the rail where Complete stage stood. Whether
// it is offered is `advanceOffer`'s answer (lib/advance-stage.ts) and its flags `stageActions`'; here only what the rail draws
// and what a press sends.
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { propsOf, renderIsland } from "@/components/__tests__/_hook-harness";
import en from "@/dictionaries/en/ui.json";
import type { AdvanceOffer } from "@/lib/advance-stage";
import { StageRail, stageRailActions, type StageRailProps } from "../stage-rail";

const EN = en as unknown as Record<string, string>;

const stageOf = (status: "active" | "complete") =>
  ({ id: "s1", name: "Groups", kind: "group", seq: 1, status, config: {}, progression: null }) as never;

const OFFER: AdvanceOffer = {
  nextStageId: "s2",
  nextStageName: "Knockout",
  target: "knockout",
  restorable: true,
  unfinished: 0,
  waitingOn: null,
  state: "finish",
};

function propsFor(over: {
  status?: "active" | "complete";
  counts?: StageRailProps["counts"];
  advance?: AdvanceOffer;
  onAct?: StageRailProps["onAct"];
}): StageRailProps {
  return {
    stage: stageOf(over.status ?? "active"),
    canEdit: true,
    busy: null,
    fixtureCount: 6,
    counts: over.counts ?? { played: 6, inPlay: 0, unplayed: 0 },
    matchCount: 6,
    deletable: false,
    onAct: over.onAct ?? (async () => true),
    onDelete: () => {},
    addingTo: null,
    onToggleAddMatch: () => {},
    adhoc: true,
    open: false,
    onToggleOpen: () => {},
    swissHasUnseated: false,
    canUnpairSwiss: false,
    swissPairingMenu: null,
    ...(over.advance === undefined ? {} : { advance: over.advance }),
  };
}

const render = (over: Parameters<typeof propsFor>[0]) => renderToStaticMarkup(<StageRail {...propsFor(over)} />);
const button = (html: string) => /<button[^>]*data-testid="stage-advance"[^>]*>([^<]*)</.exec(html);
const ONE_OPEN = { played: 5, inPlay: 0, unplayed: 1 };

describe("StageRail — start the next stage", () => {
  it("shows stage-advance, not stage-complete, with the reason and aria-disabled while games are open", () => {
    const html = render({ counts: ONE_OPEN, advance: { ...OFFER, unfinished: 1 } });
    expect(html).not.toContain('data-testid="stage-complete"');
    const got = button(html);
    expect(got, "the start button is drawn").not.toBeNull();
    expect(got![0]).toContain('aria-disabled="true"');
    expect(got![0]).toContain('aria-describedby="stage-advance-hint-s1"');
    expect(got![0]).not.toMatch(/\sdisabled=""/);
    expect(got![1]).toBe(EN["schedule.startKnockout"]);
    expect(html).toContain('data-testid="stage-advance-hint"');
    expect(html).toContain("1 game still to finish");

    const three = render({ counts: { played: 3, inPlay: 0, unplayed: 3 }, advance: { ...OFFER, unfinished: 3 } });
    expect(three).toContain("3 games still to finish");
  });

  it("every match played: enabled, the lead, no reason", () => {
    const html = render({ advance: OFFER });
    const got = button(html)!;
    expect(got[0]).toMatch(/\bbtn-primary\b/);
    expect(got[0]).not.toMatch(/\saria-disabled=/);
    expect(html).not.toContain("stage-advance-hint");
    expect(html).not.toContain('data-testid="stage-complete"');
  });

  it("into groups it names them", () => {
    const html = render({ advance: { ...OFFER, target: "group", nextStageName: "Super groups" } });
    expect(button(html)![1]).toBe(EN["schedule.startNextGroups"]!.replace("{stage}", "Super groups"));
  });

  it("a press while disabled calls nothing; an enabled press sends advance", () => {
    for (const [unfinished, counts, calls] of [
      [1, ONE_OPEN, 0],
      [0, { played: 6, inPlay: 0, unplayed: 0 }, 1],
    ] as const) {
      const onAct = vi.fn(async () => true);
      const island = renderIsland(StageRail, propsFor({ counts, advance: { ...OFFER, unfinished }, onAct }));
      const el = island.tree().find((e) => propsOf(e)["data-testid"] === "stage-advance")!;
      (propsOf(el).onClick as () => void)();
      expect(onAct.mock.calls, `unfinished ${unfinished}`).toHaveLength(calls);
      if (calls === 1) expect(onAct.mock.calls[0]!.slice(0, 2)).toEqual(["s1", "advance"]);
    }
  });

  it("a completed source with an unconfirmed draw still shows the button", () => {
    const html = render({ status: "complete", advance: { ...OFFER, state: "open" } });
    expect(button(html), "drawn on a complete stage").not.toBeNull();
    expect(button(html)![0]).not.toMatch(/\saria-disabled=/);
    expect(html).not.toContain('data-testid="stage-complete"');
    expect(
      stageRailActions({
        advance: { ...OFFER, state: "open" },
        stage: { kind: "group", status: "complete" },
        counts: { played: 6, inPlay: 0, unplayed: 0 },
        fixtureCount: 6,
        adhoc: true,
        swissHasUnseated: false,
        canUnpairSwiss: false,
        deletable: false,
      }).hasActions,
      "the header draws its divider beside it",
    ).toBe(true);
    // Negative pair: no offer, nothing on a complete stage.
    expect(render({ status: "complete" })).not.toContain('data-testid="stage-advance"');
  });

  // Review m2: nothing named to wait on, yet not every match is closed. The hint sits under "Start the knockout" and must not name
  // the Complete stage button that is not there.
  it("the fallback reason names no other button", () => {
    const html = render({ counts: ONE_OPEN, advance: { ...OFFER, unfinished: 0 } });
    expect(button(html)![0], "premise: still disabled").toContain('aria-disabled="true"');
    expect(html).toContain(EN["stageCard.advanceHint.other"]!.replace("{count}", "6"));
    expect(html).not.toContain(EN["stageCard.completeHint.other"]!.replace("{count}", "6"));
  });

  it("a completed source waiting on another says which", () => {
    const html = render({ status: "complete", advance: { ...OFFER, state: "open", waitingOn: "Group B" } });
    expect(button(html)![0]).toContain('aria-disabled="true"');
    expect(html).toContain(EN["stageCard.waitingOn"]!.replace("{stage}", "Group B"));
  });
});
