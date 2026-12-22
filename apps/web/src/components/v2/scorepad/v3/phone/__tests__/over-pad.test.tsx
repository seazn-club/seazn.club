// A dialog of the page over the open phone pad: where it is drawn, and that it does not take the second tap of a quick double on the
// button that opened it. This environment has no DOM; the taps themselves are in e2e/mobile/phone-pad-console.spec.ts.
import type { ReactElement, ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { propsOf, renderIsland, walk } from "@/components/__tests__/_hook-harness";
import { ConfirmDialog } from "@/components/v2/confirm-dialog";
import { OverPad } from "../over-pad";
import { DOUBLE_TAP_MS, TapGuard } from "../tap-guard";

const body = { nodeType: 1 };
beforeEach(() => vi.stubGlobal("document", { body, addEventListener: () => {}, removeEventListener: () => {} }));
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const onOutside = vi.fn();
const portal = (dialog: string | null) => OverPad({ up: true, dialog, onOutside, children: "a dialog" }) as unknown as { containerInfo: unknown; children: ReactNode };
const guard = (dialog: string | null): ReactElement => walk(portal(dialog).children).find((el) => el.type === TapGuard)!;

describe("a dialog of the page, over the pad", () => {
  it("is drawn at the end of the body while the pad is up, and in its own place, with nothing over it, otherwise", () => {
    expect(portal("confirm").containerInfo).toBe(body);
    expect(propsOf(walk(portal("confirm").children)[0]!).children).toContain("a dialog");
    expect(OverPad({ up: false, dialog: "confirm", onOutside, children: "a dialog" })).toBe("a dialog");
  });

  it("the taps are taken afresh when it opens, when another one follows it, and when it closes", () => {
    const keys = [null, "confirm", null, "gate"].map((dialog) => guard(dialog).key);
    expect(keys[1]).not.toBe(keys[0]);
    expect(keys[2]).not.toBe(keys[1]);
    expect(keys[3]).not.toBe(keys[2]);
    expect(keys[3], "one dialog straight after the other").not.toBe(keys[1]);
    expect(guard("confirm").key, "not on every render").toBe(keys[1]);
  });

  it("a tap beside the dialog closes it once the finger is up, not before; one on the dialog does neither", () => {
    const around = propsOf(walk(portal("confirm").children)[0]!) as Record<"onPointerDownCapture" | "onClick", (event: unknown) => void>;
    const ground = renderIsland(ConfirmDialog, { open: true, title: "Start", children: null, onConfirm: () => {}, onCancel: () => {} }).tree()[0]!;
    const tap = (role: unknown) => ({ target: { matches: (selector: string) => selector === `[role="${String(role)}"]` }, stopPropagation: vi.fn() });
    const [beside, on] = [tap(propsOf(ground).role), tap("button")];
    around.onPointerDownCapture(beside);
    expect(beside.stopPropagation, "the dialog itself would go at once").toHaveBeenCalledTimes(1);
    expect(onOutside).not.toHaveBeenCalled();
    around.onClick(beside);
    expect(onOutside).toHaveBeenCalledTimes(1);
    around.onPointerDownCapture(on);
    around.onClick(on);
    expect(on.stopPropagation).not.toHaveBeenCalled();
    expect(onOutside).toHaveBeenCalledTimes(1);
  });

  it("a second tap within the guard meets the guard, over the dialog and the whole screen; a later one does not", () => {
    vi.useFakeTimers();
    const drawn = renderIsland(TapGuard, propsOf(guard("confirm")));
    const up = () => drawn.tree().find((el) => propsOf(el)["data-role"] === "phone-tap-guard");
    const layer = (el: ReactElement) => Number(/(?:^|\s)z-\[?(\d+)/.exec(String(propsOf(el).className))![1]);
    const dialog = renderIsland(ConfirmDialog, { open: true, title: "Start", children: null, onConfirm: () => {}, onCancel: () => {} }).tree()[0]!;
    vi.advanceTimersByTime(DOUBLE_TAP_MS - 1);
    expect(String(propsOf(up()!).className)).toMatch(/(^|\s)fixed inset-0(\s|$)/);
    expect(layer(up()!)).toBeGreaterThan(layer(dialog));
    vi.advanceTimersByTime(1);
    expect(up()).toBeUndefined();
  });
});
