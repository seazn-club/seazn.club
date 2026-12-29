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
afterEach(() => void vi.useRealTimers());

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

  // The key comes up on a line of its own, below the row: at the lower edge of a phone's sheet that is behind Close. In a browser: the Activity test
  // of e2e/mobile/phone-pad-icehockey.spec.ts.
  it.each([
    ["Void", events, "v3-activity-void", "v3-activity-void-confirm"],
    ["Void back to here", WICKET, "v3-activity-void-back", "v3-activity-void-back-confirm"],
  ] as const)("%s: its confirm key is brought into view, and the second half of a double tap does not press it", (_name, ledger, opens, confirms) => {
    const island = renderIsland(ActivityPanel, {
      events: ledger, ownEventIds: new Set<string>(), deviceLinkId: null, personNames: {}, t, authority: true, onVoid: () => {}, onVoidBack: () => {},
    } as unknown as ActivityPanelProps);
    const role = (tree: ReactElement[], name: string) => tree.filter((e) => propsOf(e)["data-role"] === name);
    (propsOf(role(island.tree(), opens).at(-1)!).onClick as () => void)();
    const armed = island.tree();
    const [confirm, ...others] = role(armed, confirms);
    expect(others).toEqual([]);

    const scrollIntoView = vi.fn();
    (propsOf(confirm!).ref as (key: unknown) => void)({ scrollIntoView });
    // "nearest" moves nothing that is in view already.
    expect(scrollIntoView.mock.calls).toEqual([[{ block: "nearest" }]]);
    (propsOf(confirm!).ref as (key: unknown) => void)(null); // React says so when the key goes

    const drawn = armed.flatMap((e) => (typeof e.type === "function" && role(walk(e), confirms).length > 0 ? walk((e.type as (props: unknown) => ReactElement)(e.props)) : []));
    const fresh = drawn.filter((e) => e.type === FreshPanel);
    expect(fresh.map((e) => propsOf(e).shown), "a panel that is new for this row").toEqual(["a"]);
    expect(role(walk(propsOf(fresh[0]!).children as ReactElement), confirms)).toHaveLength(1);
  });

  it("has both new strings in every locale", () => {
    for (const dict of [en, es, fr, nl] as Record<string, string>[]) {
      expect(dict["pad.activity.voidConfirm"]).toBeTruthy();
      expect(dict["pad.activity.voidCancel"]).toBeTruthy();
    }
  });
});
