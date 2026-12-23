// The Directory in the top bar: a button that opens the way to the landing page and to the four sections, with how much each holds. The
// numbers are asked for when it opens and by nothing else, and without them the links are all still there.
//
// The island is driven without a DOM (_hook-harness), so what the keyboard does is held against a small stand-in for the open panel; that
// it really opens, moves and closes in a browser is e2e/directory-landing.spec.ts. Sport: not applicable.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { isValidElement, type ReactElement, type ReactNode } from "react";
import { propsOf, renderIsland, textOf } from "./_hook-harness";

const h = vi.hoisted(() => ({ api: vi.fn(), pathname: "/o/riverside" }));
vi.mock("@/lib/client-v1", () => ({ apiV1: h.api }));
vi.mock("next/navigation", () => ({ usePathname: () => h.pathname }));

import { DirectoryMenu } from "../directory-menu";

const SUMMARY = {
  players: 1240, clubs: 38, teams: 121, officials: 46, venues: 2, attention: { duplicates: 3, courtsWithoutHours: 0, invitesPending: 2 },
};
const LABELS = {
  name: "Directory",
  home: "Directory home",
  toCheck: "{count} to check",
  sections: { players: "Players", clubs: "Clubs & Teams", officials: "Officials", venues: "Venues" },
};
const BASE = "/o/riverside/directory";
const SUMMARY_URL = "/api/v1/orgs/org-1/directory/summary";

const PORTAL = Symbol.for("react.portal");
/** The tree with the portal opened up, so the open menu is found where a person finds it. */
function expand(node: ReactNode, out: ReactElement[] = []): ReactElement[] {
  if (node && typeof node === "object" && (node as { $$typeof?: symbol }).$$typeof === PORTAL) {
    return expand((node as unknown as { children: ReactNode }).children, out);
  }
  if (Array.isArray(node)) {
    for (const child of node) expand(child, out);
    return out;
  }
  if (!isValidElement(node)) return out;
  out.push(node);
  return expand((node.props as { children?: ReactNode }).children, out);
}

const listeners = new Map<string, (e: unknown) => void>();
const flush = () => new Promise((done) => setTimeout(done, 0));

function mount(over: { locale?: "en" | "nl" } = {}) {
  const island = renderIsland(
    DirectoryMenu,
    { org: { id: "org-1", slug: "riverside" }, locale: "en", labels: LABELS, className: "link-look", labelClassName: "label-look", ...over },
    (node) => expand(node),
  );
  const byId = (id: string) => island.tree().find((el) => propsOf(el)["data-testid"] === id);
  const trigger = () => byId("nav-directory")!;
  return {
    byId,
    trigger,
    press: () => (propsOf(trigger()).onClick as () => void)(),
    items: () =>
      island.tree().filter((el) => propsOf(el).role === "menuitem").map((el) => [textOf(el).replace(/\s+/g, " ").trim(), propsOf(el).href]),
  };
}

beforeEach(() => {
  h.api.mockReset().mockResolvedValue(SUMMARY);
  h.pathname = "/o/riverside";
  listeners.clear();
  vi.stubGlobal("document", {
    body: { nodeType: 1 },
    documentElement: { clientWidth: 1280 },
    activeElement: null,
    addEventListener: (type: string, listener: (e: unknown) => void) => listeners.set(type, listener),
    removeEventListener: (type: string) => listeners.delete(type),
  });
  vi.stubGlobal("window", { addEventListener: () => {}, removeEventListener: () => {}, requestAnimationFrame: () => 0, cancelAnimationFrame: () => {} });
});
afterEach(() => vi.unstubAllGlobals());

describe("DirectoryMenu", () => {
  it("closed: a named button in the look of its neighbours, no links, and nothing asked for", () => {
    const menu = mount();
    expect(propsOf(menu.trigger())).toMatchObject({ "aria-label": "Directory", title: "Directory", "aria-haspopup": "menu", "aria-expanded": false, className: "link-look" });
    expect(menu.items()).toEqual([]);
    expect(h.api).not.toHaveBeenCalled();
  });

  it("open: the landing page, then the four sections with what each holds, and beside it the way to what is to check there", async () => {
    const menu = mount();
    menu.press();
    expect(propsOf(menu.trigger())["aria-expanded"]).toBe(true);
    // Before the numbers come the links are there already.
    expect(menu.items()).toEqual([
      ["Directory home", BASE], ["Players", `${BASE}/players`], ["Clubs & Teams", `${BASE}/clubs`], ["Officials", `${BASE}/officials`], ["Venues", `${BASE}/venues`],
    ]);
    await flush();
    expect(h.api.mock.calls).toEqual([[SUMMARY_URL]]);
    expect(menu.items()).toEqual([
      ["Directory home", BASE],
      ["Players 1,240", `${BASE}/players`],
      ["3 to check", `${BASE}/players/duplicates`],
      ["Clubs & Teams 38 · 121", `${BASE}/clubs`],
      ["Officials 46", `${BASE}/officials`],
      ["2 to check", `${BASE}/officials?invited=open`],
      ["Venues 2", `${BASE}/venues`],
    ]);
    expect(propsOf(menu.byId("directory-menu-officials-check")!)["aria-label"], "read out by itself").toBe("Officials: 2 to check");
  });

  it("opened again it asks again, and closing asks for nothing", async () => {
    const menu = mount();
    menu.press();
    await flush();
    menu.press();
    expect(menu.items()).toEqual([]);
    await flush();
    expect(h.api).toHaveBeenCalledTimes(1);
    menu.press();
    await flush();
    expect(h.api).toHaveBeenCalledTimes(2);
  });

  it("when the numbers cannot be read the links stay, without them", async () => {
    h.api.mockRejectedValue(new Error("503"));
    const menu = mount();
    menu.press();
    await flush();
    expect(menu.items().map(([name]) => name)).toEqual(["Directory home", "Players", "Clubs & Teams", "Officials", "Venues"]);
  });

  it("a viewer, who is not told what waits, sees how much there is; numbers are written the reader's way", async () => {
    h.api.mockResolvedValue({ ...SUMMARY, attention: null });
    const menu = mount({ locale: "nl" });
    menu.press();
    await flush();
    expect(menu.items().map(([name]) => name)).toEqual(["Directory home", "Players 1.240", "Clubs & Teams 38 · 121", "Officials 46", "Venues 2"]);
  });

  it("Escape closes it and gives the button the focus back; choosing an item and arriving somewhere else close it too", () => {
    const menu = mount();
    const focus = vi.fn();
    menu.press();
    (propsOf(menu.trigger()).ref as { current: unknown }).current = { focus, getBoundingClientRect: () => ({ bottom: 48, right: 700 }) };
    listeners.get("keydown")!({ key: "Escape" });
    expect([menu.items(), focus.mock.calls.length]).toEqual([[], 1]);
    menu.press();
    (propsOf(menu.byId("directory-menu-players")!).onClick as () => void)();
    expect(menu.items()).toEqual([]);
    menu.press();
    expect(menu.items()).toHaveLength(5);
    h.pathname = `${BASE}/players`;
    menu.press();
    expect(menu.items()).toEqual([]);
  });

  it("arrows, Home and End move between the items, round the ends", () => {
    const menu = mount();
    menu.press();
    const rows = [0, 1, 2, 3, 4].map((n) => ({ n, getClientRects: () => [{}], focus: () => ((document as { activeElement: unknown }).activeElement = rows[n]) }));
    const panel = propsOf(menu.byId("directory-menu")!);
    (panel.ref as { current: unknown }).current = { querySelectorAll: () => rows };
    const at = (key: string) => {
      (panel.onKeyDown as (e: unknown) => void)({ key, preventDefault: () => {} });
      return (document.activeElement as unknown as { n: number }).n;
    };
    rows[0]!.focus();
    expect(["ArrowDown", "ArrowDown", "ArrowUp", "End", "ArrowDown", "ArrowUp", "Home"].map(at)).toEqual([1, 2, 1, 4, 0, 4, 0]);
  });
});
