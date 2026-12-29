// apps/web/src/components/v2/scorepad/v3/__tests__/activity-void-confirm.test.tsx
// Void is a single scroll-tap away on a phone, so it is two-step: the first tap
// arms the row, the second (`v3-activity-void-confirm`) writes the void. The
// tap flow itself needs a DOM — this workspace's vitest is `environment: "node"`
// — and is proved by e2e/scorepad-v3-cricket.spec.ts. This pins the resting
// state: every voidable row offers Void, and NO row starts out armed.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { propsOf, renderIsland, walk } from "@/components/__tests__/_hook-harness";
import { ActivityPanel, type ActivityEvent, type ActivityPanelProps } from "../activity";
import { FreshPanel } from "../phone/tap-guard";
import en from "../../../../../dictionaries/en/ui.json";
import es from "../../../../../dictionaries/es/ui.json";
import fr from "../../../../../dictionaries/fr/ui.json";
import nl from "../../../../../dictionaries/nl/ui.json";

const events: ActivityEvent[] = [
  { id: "a", seq: 1, type: "core.point", payload: {}, voids: null },
  { id: "b", seq: 2, type: "core.point", payload: {}, voids: null },
];
const t = ((key: string) => key) as unknown as ActivityPanelProps["t"];
const ball = (id: string, seq: number, extra = {}): ActivityEvent => ({ id, seq, type: "cricket.ball", payload: { over: 0, ballInOver: seq, striker: "h1", nonStriker: "h2", bowler: "a7", runs: { bat: 0 }, ...extra }, voids: null });
/** An older wicket has "Void back to here" in the place of Void. */
const WICKET = [ball("a", 1, { wicket: { kind: "bowled", out: "h1", bowlerCredited: true } }), ball("b", 2)];

beforeEach(() => void vi.useFakeTimers());
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("ActivityPanel two-step void", () => {
  it("rests unarmed: each row offers Void and none offers Confirm", () => {
    const html = renderToStaticMarkup(
      <ActivityPanel
        events={events}
        ownEventIds={new Set()}
        deviceLinkId={null}
        personNames={{}}
        t={t}
        onVoid={() => {}}
        authority
      />,
    );
    expect(html.match(/data-role="v3-activity-void"/g)).toHaveLength(2);
    expect(html).not.toContain('data-role="v3-activity-void-confirm"');
    expect(html).not.toContain('data-role="v3-activity-void-cancel"');
  });

  // Below 768px the keys come up on a line of their own under the row: at the lower edge of a phone's sheet that is behind Close. From 768px they come up
  // where Void was, and what moves there moves from under the pointer. In a browser: e2e/scorepad-v3-void-confirm.spec.ts, and the Activity test of
  // e2e/mobile/phone-pad-icehockey.spec.ts.
  it.each(
    ([
      { name: "Void", ledger: events, opens: "v3-activity-void", confirms: "v3-activity-void-confirm" },
      { name: "Void back to here", ledger: WICKET, opens: "v3-activity-void-back", confirms: "v3-activity-void-back-confirm" },
    ]).flatMap((row) => [{ ...row, width: 767, moves: true }, { ...row, width: 768, moves: false }]),
  )("$name at $width px: the second half of a double tap does not press its confirm key, and its keys are brought into view: $moves", ({ ledger, opens, confirms, width, moves }) => {
    vi.stubGlobal("window", { matchMedia: (query: string) => ({ matches: query === "not all and (min-width: 48rem)" && width < 768 }) });
    const island = renderIsland(ActivityPanel, {
      events: ledger, ownEventIds: new Set<string>(), deviceLinkId: null, personNames: {}, t, authority: true, onVoid: () => {}, onVoidBack: () => {},
    } as unknown as ActivityPanelProps);
    const role = (tree: ReactElement[], name: string) => tree.filter((e) => propsOf(e)["data-role"] === name);
    (propsOf(role(island.tree(), opens).at(-1)!).onClick as () => void)();
    const armed = island.tree();
    expect(role(armed, confirms)).toHaveLength(1);

    const drawn = armed.flatMap((e) => (typeof e.type === "function" && role(walk(e), confirms).length > 0 ? walk((e.type as (props: unknown) => ReactElement)(e.props)) : []));
    const fresh = drawn.filter((e) => e.type === FreshPanel);
    expect(fresh.map((e) => propsOf(e).shown), "a panel that is new for this row").toEqual(["a"]);
    expect(role(walk(propsOf(fresh[0]!).children as ReactElement), confirms)).toHaveLength(1);

    // Void goes, and the focus it had goes to the line of the two keys: the next Tab is Cancel and the one after it Confirm. It moves nothing by itself.
    const reached = [...armed, ...drawn].flatMap((e) => {
      const { ref } = propsOf(e) as { ref?: unknown };
      if (typeof ref !== "function") return [];
      const [scrollIntoView, focus] = [vi.fn(), vi.fn()];
      ref({ scrollIntoView, focus });
      ref(null); // React says so when the keys go
      const keys = walk(e).filter((key) => key.type === "button").map((key) => propsOf(key)["data-role"]);
      return [{ scrolled: scrollIntoView.mock.calls, focused: focus.mock.calls, takesFocus: propsOf(e).tabIndex, keys }];
    });
    // "nearest" moves nothing that is in view already.
    expect(reached).toEqual([
      { scrolled: moves ? [[{ block: "nearest" }]] : [], focused: [[{ preventScroll: true }]], takesFocus: -1, keys: ["v3-activity-void-cancel", confirms] },
    ]);
  });

  it("has both new strings in every locale", () => {
    for (const dict of [en, es, fr, nl] as Record<string, string>[]) {
      expect(dict["pad.activity.voidConfirm"]).toBeTruthy();
      expect(dict["pad.activity.voidCancel"]).toBeTruthy();
    }
  });
});
