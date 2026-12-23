// Which organisation is the active one while its pages are on screen: told once when the page finds another one, and again each time the
// window comes back, because another tab can have changed it meanwhile. Sport: not applicable.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderIsland } from "@/components/__tests__/_hook-harness";
import { ActiveOrgSync } from "../active-org-sync";

const fetched = vi.fn();
let page: EventTarget & { visibilityState: string };

beforeEach(() => {
  fetched.mockReset().mockResolvedValue({ ok: true });
  page = Object.assign(new EventTarget(), { visibilityState: "visible" });
  vi.stubGlobal("fetch", fetched);
  vi.stubGlobal("window", new EventTarget());
  vi.stubGlobal("document", page);
});
afterEach(() => vi.unstubAllGlobals());

const told = () => fetched.mock.calls.map(([url, init]) => [url, init.method, JSON.parse(init.body)]);
const post = (org_id: string) => ["/api/orgs/active", "POST", { org_id }];
const focus = () => window.dispatchEvent(new Event("focus"));
const blur = () => window.dispatchEvent(new Event("blur"));
const turn = (state: "visible" | "hidden") => {
  page.visibilityState = state;
  page.dispatchEvent(new Event("visibilitychange"));
};
/** What a browser fires when its reader goes to another tab, and when they come back. */
const leave = () => {
  blur();
  turn("hidden");
};
const comeBack = () => {
  turn("visible");
  focus();
};

describe("ActiveOrgSync", () => {
  it("tells it when the page finds another organisation active, and otherwise nothing while the page is not left", () => {
    renderIsland(ActiveOrgSync, { orgId: "org-1", stale: true });
    expect(told()).toEqual([post("org-1")]);
    fetched.mockClear();
    renderIsland(ActiveOrgSync, { orgId: "org-1", stale: false });
    focus();
    turn("visible");
    expect(told()).toEqual([]);
  });

  it("tells it once for each return, by the tab or by the window alone, and for the organisation on screen", () => {
    const island = renderIsland(ActiveOrgSync, { orgId: "org-1", stale: false });
    leave();
    expect(told(), "nothing on the way out").toEqual([]);
    comeBack();
    expect(told(), "both events are one return").toEqual([post("org-1")]);
    island.rerender({ orgId: "org-2", stale: false });
    blur();
    focus();
    expect(told()).toEqual([post("org-1"), post("org-2")]);
    island.unmount();
    leave();
    comeBack();
    expect(told()).toHaveLength(2);
  });

  it.each([true, false])("a page opened in a tab behind this one tells it once, when it is first looked at (another one active: %s)", (stale) => {
    page.visibilityState = "hidden";
    renderIsland(ActiveOrgSync, { orgId: "org-1", stale });
    expect(told()).toEqual([]);
    comeBack();
    expect(told()).toEqual([post("org-1")]);
  });

  it.each([["in a tab behind", leave], ["in a window beside", blur]])(
    "a page %s that reads itself again and finds another organisation active leaves it, and tells it once on the return",
    (_where, away) => {
      const island = renderIsland(ActiveOrgSync, { orgId: "org-1", stale: false });
      away();
      island.rerender({ orgId: "org-1", stale: true });
      expect(told()).toEqual([]);
      comeBack();
      expect(told()).toEqual([post("org-1")]);
    },
  );

  it("a failed one is silent, and the next return tries again", async () => {
    const unhandled = vi.fn();
    process.on("unhandledRejection", unhandled);
    fetched.mockRejectedValue(new Error("offline"));
    renderIsland(ActiveOrgSync, { orgId: "org-1", stale: true });
    leave();
    comeBack();
    await new Promise((r) => setTimeout(r, 0));
    leave();
    comeBack();
    await new Promise((r) => setTimeout(r, 0));
    process.off("unhandledRejection", unhandled);
    expect(told()).toHaveLength(3);
    expect(unhandled).not.toHaveBeenCalled();
  });
});
