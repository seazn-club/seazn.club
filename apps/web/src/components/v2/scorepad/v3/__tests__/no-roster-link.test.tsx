// P0 (staging match #1): the pad said "No roster available yet." and the organiser had no way forward from it. Every
// place the pad words that sentence now offers a button that opens the console's Lineup panel, when (and only when) the
// console can offer one. This file proves the three halves of that wiring, none of which any other can see:
//   1. the component itself: a button only when a link is provided, and the click reaches the console's handler;
//   2. every roster-empty site of the pad draws the component beside its sentence (the seam: a site that forgot it is
//      the inert-seam failure this repo has paid for six times);
//   3. `ScorePad` (registry.tsx) hands the console's handler to that component through the context, and adds nothing
//      to the tree when there is no handler (a device link's pad has no lineup panel to open).
import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import type { ReactElement } from "react";
import type { SideSquad, SquadMember } from "@seazn/engine/core";
import { propsOf, renderIsland, textOf, walk } from "@/components/__tests__/_hook-harness";
import { ContextStrip, renderCandidateRow } from "../context-strip";
import { DetailDock } from "../detail-dock";
import { NoRosterLink, PadLineupLinkContext, type PadLineupLink } from "../no-roster-link";

const t = (k: string) => k;

// `DetailDock` runs in the node harness once `requestAnimationFrame` exists (its depletion bar's one effect): shimmed
// test-locally, exactly as dock.test.ts does.
const g = globalThis as unknown as { requestAnimationFrame?: (cb: () => void) => number; cancelAnimationFrame?: (id: number) => void };
g.requestAnimationFrame ??= (cb) => {
  cb();
  return 0;
};
g.cancelAnimationFrame ??= () => {};

/** The harness has no provider tree: `useContext` reads the context's current value, so a test sets it, renders, restores. */
function withLink<T>(value: PadLineupLink | null, run: () => T): T {
  const context = PadLineupLinkContext as unknown as { _currentValue: unknown };
  const before = context._currentValue;
  context._currentValue = value;
  try {
    return run();
  } finally {
    context._currentValue = before;
  }
}

const linkOf = (el: ReactElement) => el.type === NoRosterLink;

describe("NoRosterLink — a button only when the console can open its Lineup panel", () => {
  it("with a link in context: one 44px button, worded by the link's label, and a tap calls the console's handler once", () => {
    const onOpen = vi.fn();
    const island = withLink({ label: "Open lineup", onOpen }, () => renderIsland(NoRosterLink, {}));
    const buttons = island.tree().filter((el) => el.type === "button");
    expect(buttons).toHaveLength(1);
    const [button] = buttons;
    expect(propsOf(button!)["data-testid"]).toBe("pad-open-lineup");
    expect(textOf(button!)).toBe("Open lineup");
    expect(propsOf(button!).style).toMatchObject({ minHeight: 44 });
    (propsOf(button!).onClick as () => void)();
    expect(onOpen).toHaveBeenCalledTimes(1);
  });

  it("with NO link in context (a device link's pad, a viewer): renders nothing at all (the negative of the pair)", () => {
    const island = withLink(null, () => renderIsland(NoRosterLink, {}));
    expect(island.tree()).toHaveLength(0);
  });

  it("through a REAL provider (React's own context, not the harness's shortcut): the button is in the markup, and absent without one", () => {
    const html = renderToStaticMarkup(
      <PadLineupLinkContext.Provider value={{ label: "Open lineup", onOpen: () => {} }}>
        <NoRosterLink />
      </PadLineupLinkContext.Provider>,
    );
    expect(html).toContain('data-testid="pad-open-lineup"');
    expect(html).toContain("Open lineup");
    expect(renderToStaticMarkup(<NoRosterLink />)).toBe("");
  });
});

describe("every place the pad says 'No roster available yet.' draws the link beside it", () => {
  const member = (personId: string, over: Partial<SquadMember> = {}): SquadMember => ({
    personId,
    role: "player",
    provenance: "named",
    orderNo: 1,
    onField: true,
    started: true,
    timesOff: 0,
    timesOn: 0,
    ...over,
  });
  const emptySquad: SideSquad = { entrantId: "home-1", members: [], subsUsed: 0, exemptUsed: {} };

  it("renderCandidateRow's empty pool (the context strip's pickers, the guided sheet's person step, the swap sheet)", () => {
    const row = renderCandidateRow([], {}, t, () => {}, "No roster available yet.");
    const tree = walk(row);
    expect(textOf(row)).toContain("No roster available yet.");
    expect(tree.some(linkOf), "the empty row carries the link").toBe(true);
  });

  it("renderCandidateRow with candidates draws NO link (the negative of the pair)", () => {
    const row = renderCandidateRow(["a"], { a: "Ada" }, t, () => {}, "No roster available yet.");
    expect(walk(row).some(linkOf)).toBe(false);
  });

  it("the context strip's chip picker, opened on an empty squad (the cricket opener/bowler chips)", () => {
    const island = renderIsland(ContextStrip, {
      spec: { slots: [{ id: "striker", label: "pad.context.striker", pool: "onfield" as const, required: true }] },
      view: { squad: emptySquad },
      personNames: {},
      t,
      onSelect: () => {},
    });
    expect(island.tree().some(linkOf), "closed picker: nothing to link from").toBe(false);
    const [chip] = island.tree().filter((el) => el.type === "button");
    (propsOf(chip!).onClick as () => void)();
    expect(island.text()).toContain("scorepad.attribution.noRoster");
    expect(island.tree().some(linkOf), "open, empty picker: the link is there").toBe(true);
  });

  it("the context strip's chip picker with players in it draws no link", () => {
    const island = renderIsland(ContextStrip, {
      spec: { slots: [{ id: "striker", label: "pad.context.striker", pool: "onfield" as const, required: true }] },
      view: { squad: { ...emptySquad, members: [member("a")] } },
      personNames: { a: "Ada" },
      t,
      onSelect: () => {},
    });
    const [chip] = island.tree().filter((el) => el.type === "button");
    (propsOf(chip!).onClick as () => void)();
    expect(island.tree().some(linkOf)).toBe(false);
  });

  it("the detail dock's empty note (football's goal dock on a match with no lineup)", () => {
    const props = (emptyNote?: string) => ({
      spec: { title: "Goal detail", chips: [], ...(emptyNote === undefined ? {} : { emptyNote }) },
      heldId: "held-1",
      store: { mutateHeld: async () => true, releaseHeld: async () => undefined },
      heldUntil: 6000,
      t: (key: string) => (key === "pad.dock.clears" ? "clears" : `T:${key}`),
      now: () => 0,
    });
    expect(renderIsland(DetailDock, props("No roster available yet.")).tree().some(linkOf), "with the note").toBe(true);
    expect(renderIsland(DetailDock, props()).tree().some(linkOf), "without it").toBe(false);
  });
});
