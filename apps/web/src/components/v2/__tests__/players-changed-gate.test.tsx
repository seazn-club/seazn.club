// W7a app PR B, fix round 4 (item 7): what the two scoring pages do when the match under an open screen gets other players. The rules are main's:
// the notice stays until the scorer dismisses it, the screen mounted afresh cannot clear it, and nothing the scorer entered is lost without being said.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { Fragment, isValidElement, type ReactElement, type ReactNode } from "react";
import { PlayersChangedGate } from "@/components/v2/players-changed-gate";
import { propsOf, renderIsland, textOf } from "@/components/__tests__/_hook-harness";

const refresh = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({ useRouter: () => ROUTER }));
const ROUTER = { refresh };

const CHECK = "The players in this match have changed. Check the names before you score.";
const LOST = "The players in this match have changed, so what you entered was not saved. Check the names, then enter the score again.";

type GateProps = { fixtureId: string; home: string | null; away: string | null; children: ReactNode };
const at = (over: Partial<GateProps> = {}): GateProps => ({ fixtureId: "m1", home: "a", away: "b", children: "THE PAD", ...over });

function mount(props = at()) {
  const island = renderIsland(PlayersChangedGate, props);
  const tree = () => island.tree();
  const notice = () => tree().find((e) => propsOf(e)["data-testid"] === "players-changed");
  const screen = () => tree().find((e) => e.type === Fragment && propsOf(e).children === "THE PAD") as ReactElement;
  return {
    rerender: (p: GateProps) => island.rerender(p),
    /** What a screen under the gate is handed: the provider's own value. */
    report: (lost: boolean) => (propsOf(tree().find((e) => "value" in propsOf(e) && isValidElement(e))!).value as (w: { lost: boolean }) => void)({ lost }),
    says: () => (notice() === undefined ? null : textOf(propsOf(notice()!).children as ReactNode).replace("Got it", "").trim()),
    dismiss: () => (propsOf(tree().find((e) => e.type === "button")!).onClick as () => void)(),
    key: () => screen().key,
  };
}

beforeEach(() => refresh.mockClear());

describe("the players of an open screen changed", () => {
  it("says nothing on a page that opened and stayed as it was", () => {
    const g = mount();
    g.rerender(at());
    expect([g.says(), refresh.mock.calls.length]).toEqual([null, 0]);
  });

  it("a re-read that names others reloads the page; the new names come with the notice and a fresh screen", () => {
    const g = mount();
    const before = g.key();
    g.report(false);
    expect([refresh.mock.calls.length, g.says(), g.key()], "asked, and nothing said of names not on screen yet").toEqual([1, null, before]);
    g.rerender(at({ home: "c" }));
    expect(g.says()).toBe(CHECK);
    expect(g.key(), "mounted afresh").not.toBe(before);
  });

  it("the same two the other way round, and a court's new match with them, are changes too", () => {
    for (const next of [at({ home: "b", away: "a" }), at({ fixtureId: "m2" })]) {
      const g = mount();
      const before = g.key();
      g.rerender(next);
      expect([g.says(), g.key() === before]).toEqual([CHECK, false]);
    }
  });

  it("a lost entry is said at once, outlives the fresh screen, and stays until it is dismissed", () => {
    const g = mount();
    g.report(true);
    expect(g.says()).toBe(LOST);
    g.rerender(at({ home: "c" }));
    expect(g.says(), "the new names do not soften it").toBe(LOST);
    g.report(false);
    g.rerender(at({ home: "c" }));
    expect(g.says(), "nor does a later re-read").toBe(LOST);
    g.dismiss();
    expect(g.says()).toBeNull();
    g.rerender(at({ home: "c" }));
    expect(g.says(), "dismissed is dismissed").toBeNull();
    g.report(true);
    expect(g.says(), "the next lost tap of the queue is said again").toBe(LOST);
  });

  it("a seat that was empty is filled without a notice, unless something the scorer entered was refused", () => {
    const quiet = mount(at({ away: null }));
    const before = quiet.key();
    quiet.rerender(at());
    expect([quiet.says(), quiet.key() === before], "the name just loads").toEqual([null, false]);

    const lost = mount(at({ away: null }));
    lost.report(true);
    lost.rerender(at());
    expect(lost.says()).toBe(LOST);
  });
});
