// The schedule row's one help button: closed on load; once open it explains ONLY the buttons this person has on the row (plus the
// pinning line for an editor), Escape closes it, and a private competition's Publish line does not claim a public page. Driven with
// the shared hook harness (vitest here has no DOM): the click is the button's own `onClick`, and Escape is the handler the house
// dismiss hook registered on `document`.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactElement } from "react";
import { propsOf, renderIsland, textOf } from "@/components/__tests__/_hook-harness";
import en from "@/dictionaries/en/ui.json";
import { ScheduleActionsHelp } from "../schedule-actions-help";

const EN = en as Record<string, string>;

type Props = Parameters<typeof ScheduleActionsHelp>[0];
const everything: Props = { lock: true, publish: "public", print: true, pin: true };

const byTestId = (tree: ReactElement[], id: string) => tree.find((e) => propsOf(e)["data-testid"] === id);
const open = (island: { tree: () => ReactElement[] }) =>
  (propsOf(byTestId(island.tree(), "schedule-actions-help")!).onClick as () => void)();
const linesShown = (island: { tree: () => ReactElement[] }) =>
  ["lock", "publish", "print", "pin"].filter((k) => byTestId(island.tree(), `schedule-actions-help-${k}`));

// The dismiss hook listens on `document`; vitest here has none, so a stand-in records what it registers.
const listeners = new Map<string, (e: unknown) => void>();
beforeEach(() => {
  listeners.clear();
  vi.stubGlobal("document", {
    addEventListener: (type: string, fn: (e: unknown) => void) => listeners.set(type, fn),
    removeEventListener: (type: string) => listeners.delete(type),
    documentElement: { clientWidth: 320 },
  });
});
afterEach(() => vi.unstubAllGlobals());

describe("ScheduleActionsHelp", () => {
  it("is closed on load; opens to one line per button the person has, each in the words of the button, and the pinning line last; Escape closes it", () => {
    const island = renderIsland(ScheduleActionsHelp, everything);
    const button = byTestId(island.tree(), "schedule-actions-help")!;
    expect(propsOf(button)["aria-label"]).toBe(EN["board.actionsHelp.toggle"]);
    expect(propsOf(button)["aria-expanded"]).toBe(false);
    expect(byTestId(island.tree(), "schedule-actions-help-panel")).toBeUndefined();

    open(island);
    expect(linesShown(island)).toEqual(["lock", "publish", "print", "pin"]);
    const text = (k: string) => textOf(byTestId(island.tree(), `schedule-actions-help-${k}`)!);
    expect(text("lock")).toBe(`${EN["board.freezeBtn"]} ${EN["board.actionsHelp.lock"]}`);
    expect(text("publish")).toBe(`${EN["board.publish"]} ${EN["board.actionsHelp.publish"]}`);
    expect(text("print")).toBe(`${EN["sheets.print"]} ${EN["board.actionsHelp.print"]}`);
    expect(text("pin")).toContain(EN["board.actionsHelp.pin.body"]);

    expect(listeners.has("keydown"), "the dismiss hook is listening while it is open").toBe(true);
    listeners.get("keydown")!({ key: "Escape" });
    expect(byTestId(island.tree(), "schedule-actions-help-panel")).toBeUndefined();
  });

  it("lists only what is on this person's row, and a private competition's Publish line does not claim a public page", () => {
    // A viewer who can only print is told about printing and nothing else.
    const printOnly = renderIsland(ScheduleActionsHelp, { lock: false, publish: false, print: true, pin: false });
    open(printOnly);
    expect(linesShown(printOnly)).toEqual(["print"]);

    const priv = renderIsland(ScheduleActionsHelp, { ...everything, publish: "private" });
    open(priv);
    const text = textOf(byTestId(priv.tree(), "schedule-actions-help-publish")!);
    expect(text).toContain(EN["board.actionsHelp.publishPrivate"]);
    expect(text).not.toContain("public page");
  });

  it("empty case: nothing to explain, no button", () => {
    const island = renderIsland(ScheduleActionsHelp, { lock: false, publish: false, print: false, pin: false });
    expect(island.tree()).toEqual([]);
  });
});
