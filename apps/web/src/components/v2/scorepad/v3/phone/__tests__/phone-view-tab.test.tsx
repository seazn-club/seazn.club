// The tab that "Phone view" opens. The browser is a fake: the tab's own address, and a frame with an address of its own that says where it is about to go,
// as a real one does. That the pad takes its phone layout in the frame is `e2e/open-phone-view.spec.ts`.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactElement } from "react";
import { propsOf, renderIsland } from "@/components/__tests__/_hook-harness";
import { isPhoneViewport } from "../use-phone-pad";

const view = vi.hoisted(() => ({ mode: "wide" as "unknown" | "phone" | "wide" }));
vi.mock("../use-phone-pad", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../use-phone-pad")>()),
  usePhonePad: () => view.mode,
}));

import { PhoneViewTab } from "../phone-view-tab";

const SITE = "https://club.test";
const LINK = "/score/dl_secret";
const MATCH = "/o/acme/c/cup/d/open/f/7";
const TITLE = { title: "Vue téléphone" };

let went: [how: string, to: string][] = [];
function openTab(path: string, search = "?pad=open&view=phone") {
  const { origin, pathname } = new URL(path, SITE);
  went = [];
  const location = { origin, pathname, search, assign: (to: string) => went.push(["assign", to]), replace: (to: string) => went.push(["replace", to]) };
  /** Every new address the tab gave itself, as the browser reads it. No page is loaded for one. */
  const renamed: string[] = [];
  const replaceState = (_state: unknown, _unused: string, to: string) => {
    const at = new URL(to, origin + location.pathname + location.search);
    Object.assign(location, { pathname: at.pathname, search: at.search });
    renamed.push(at.pathname + at.search);
  };
  vi.stubGlobal("window", { location, history: { state: null, replaceState } });
  const island = renderIsland(PhoneViewTab, TITLE);
  const frame = (): ReactElement | undefined => island.tree().find((el) => el.type === "iframe");
  return { island, frame, renamed };
}
/** The tab's address, loaded again: which page its frame asks for. */
function reload(address: string): string {
  const { pathname, search } = new URL(address, SITE);
  const src = String(propsOf(openTab(pathname, search).frame()!).src);
  const { pathname: path, searchParams } = new URL(src, SITE + pathname + search);
  return `${path} ${searchParams.get("pad")}`;
}

/** A page that has loaded in the frame. */
function load(frame: ReactElement, address: string) {
  const at = new URL(address, SITE);
  const navigation = new EventTarget();
  const element = { focus: vi.fn(), contentWindow: { location: at, navigation } };
  (propsOf(frame).onLoad as (event: unknown) => void)({ currentTarget: element });
  return {
    element,
    /** The page in the frame writes its own address: a step of the pad, there or back. */
    step(to: string) {
      at.href = new URL(to, at).href;
      navigation.dispatchEvent(new Event("currententrychange"));
    },
    /** The frame is about to go somewhere: did it? */
    go(to: string, more: { formData?: unknown; downloadRequest?: string | null } = {}): boolean {
      const event = Object.assign(new Event("navigate", { cancelable: true }), { destination: { url: new URL(to, at).href }, formData: null, downloadRequest: null, ...more });
      navigation.dispatchEvent(event);
      return !event.defaultPrevented;
    },
  };
}

beforeEach(() => void (view.mode = "wide"));
afterEach(() => vi.unstubAllGlobals());

describe("PhoneViewTab", () => {
  it("shows the same page at its phone pad in one frame, by an address that does not name the link's secret; it asks for the pad, never for another frame", () => {
    let checked = 0;
    for (const [asked, shown] of [["?pad=open&view=phone", "?pad=open"], ["?pad=start&view=phone", "?pad=start"], ["?view=phone", "?"]] as const) {
      const { island, frame } = openTab(LINK, asked);
      expect(island.tree().filter((el) => el.type === "iframe"), asked).toHaveLength(1);
      expect(propsOf(frame()!).src, asked).toBe(shown);
      expect(propsOf(frame()!).title).toBe(TITLE.title);
      expect(JSON.stringify(island.tree().map(propsOf)), asked).not.toContain("dl_secret");
      expect(String(propsOf(frame()!).className).split(" "), "a recording of the tab leaves the frame out").toContain("ph-no-capture");
      expect(went, asked).toEqual([]);
      checked += 1;
    }
    expect(checked).toBe(3);
  });

  it("the frame is a phone's screen, and never so low that the pad would leave its phone layout", () => {
    const classes = String(propsOf(openTab(LINK).frame()!).className);
    const [, width] = /w-\[min\((\d+)px,/.exec(classes)!.map(Number);
    const [, lowest, highest] = /h-\[clamp\((\d+)px,.*,(\d+)px\)\]/.exec(classes)!.map(Number);
    expect([width, highest]).toEqual([390, 844]);
    expect(isPhoneViewport(width!, lowest!)).toBe(true);
    expect(classes.split(" "), "its edge is outside that size").toContain("box-content");
  });

  it("a tab that is as narrow as a phone gets the pad itself, with no frame; nothing is loaded before the width is known", () => {
    view.mode = "unknown";
    const { island, frame } = openTab(LINK, "?pad=start&view=phone");
    expect([frame(), went]).toEqual([undefined, []]);
    view.mode = "phone";
    island.rerender(TITLE);
    expect([frame(), went]).toEqual([undefined, [["replace", "?pad=start"]]]);
  });

  it("a tab made narrow later keeps the frame, and the pad in it", () => {
    const { island, frame } = openTab(LINK);
    expect(frame()).toBeDefined();
    view.mode = "phone";
    island.rerender(TITLE);
    expect(frame()).toBeDefined();
    expect(went).toEqual([]);
  });

  it("the keyboard goes into the frame", () => {
    expect(load(openTab(LINK).frame()!, `${LINK}?pad=open`).element.focus).toHaveBeenCalledTimes(1);
  });
});

describe("a reload shows the match that was in the frame, where it was", () => {
  it("the quick match's next match, scored after the first one's Back: the tab has its address, the frame is not loaded again for it", () => {
    const { frame, renamed } = openTab(LINK);
    load(frame()!, `${LINK}?pad=open`);
    load(frame()!, "/q/qm_home");
    expect(renamed, "the quick match's page has no phone view: a reload is the last match").toEqual([]);
    load(frame()!, "/score/dl_next");
    expect(renamed).toEqual(["/score/dl_next?view=phone"]);
    expect(reload(renamed.at(-1)!), "a scoring link that does not say where opens where it does on a phone").toBe("/score/dl_next null");

    const again = openTab(LINK);
    const src = propsOf(again.frame()!).src;
    // The address a frame starts from is read by its page: a new one would load it again.
    const drawnAgain = () => {
      again.island.rerender(TITLE);
      expect(propsOf(again.frame()!).src, again.renamed.at(-1)).toBe(src);
    };
    const inside = load(again.frame()!, "/score/dl_next");
    drawnAgain();
    for (const step of ["?pad=start", "?pad=open"]) {
      inside.step(step);
      drawnAgain();
    }
    expect(again.renamed).toEqual(["/score/dl_next?view=phone", "/score/dl_next?pad=start&view=phone", "/score/dl_next?pad=open&view=phone"]);
    expect(went, "no page is loaded for it").toEqual([]);
    expect(reload(again.renamed.at(-1)!)).toBe("/score/dl_next open");
  });

  it("the organiser's match page: its steps are followed, and no other page's", () => {
    const { frame, renamed } = openTab(MATCH, "?pad=start&view=phone");
    const inside = load(frame()!, `${MATCH}?pad=start`);
    inside.step("?pad=open");
    inside.step(MATCH);
    expect(renamed).toEqual([`${MATCH}?pad=open&view=phone`, `${MATCH}?view=phone`]);
    expect(reload(renamed.at(-1)!)).toBe(`${MATCH} null`);
    const other = openTab(MATCH);
    load(other.frame()!, "/o/acme/c/cup/d/open/f/8");
    expect([other.renamed, went], "another match is not the frame's to show").toEqual([[], [["replace", `${SITE}/o/acme/c/cup/d/open/f/8`]]]);
  });
});

describe("what leaves the match goes to the whole tab", () => {
  it("on a scoring link the frame keeps the quick match: its page, its other matches, a form that is sent; all else is for the tab", () => {
    const { frame } = openTab(LINK);
    const inside = load(frame()!, `${LINK}?pad=open`);
    const stays = [`${LINK}?pad=start`, `${LINK}`, "/q/qm_home", "/q/qm_home?e=won#top", "/score/dl_other?pad=open"];
    for (const to of stays) expect(inside.go(to), to).toBe(true);
    expect(inside.go("/q/qm_home/score/f2", { formData: {} }), "Score, on the quick match's page").toBe(true);
    expect(inside.go("/q/qm_home/table.csv", { downloadRequest: "" }), "a download shows no page").toBe(true);
    expect(went).toEqual([]);

    const leaves = ["/", "/start?sport=badminton", "/q/qm_home/save", "/login?next=%2Fq%2Fqm_home%2Fsave", "/me", "/scores", "/quick", "https://elsewhere.test/q/qm_home"];
    for (const to of leaves) expect(inside.go(to), to).toBe(false);
    expect(went).toEqual(leaves.map((to) => ["assign", new URL(to, SITE).href]));
  });

  it("on the organiser's match page the frame keeps that page, and the rest of the site is for the tab", () => {
    const { frame } = openTab(MATCH);
    const inside = load(frame()!, `${MATCH}?pad=open`);
    for (const to of [MATCH, `${MATCH}?pad=start`]) expect(inside.go(to), to).toBe(true);
    expect(went).toEqual([]);
    const leaves = ["/o/acme/c/cup/d/open?tab=fixtures", "/o/acme/c/cup/d/open/f/8", "/o/acme", "/me"];
    for (const to of leaves) expect(inside.go(to), to).toBe(false);
    expect(went.map(([, to]) => to)).toEqual(leaves.map((to) => SITE + to));
  });

  it("a page the server sent the frame to, sign-in above all, moves to the tab when it has loaded, and is not listened to", () => {
    const { frame } = openTab(MATCH);
    const inside = load(frame()!, "/login");
    expect(went).toEqual([["replace", `${SITE}/login`]]);
    inside.go("/me");
    expect(went).toHaveLength(1);
  });

  it("the browser's own page for a lost connection stays where it is: its address cannot be read", () => {
    const { frame } = openTab(LINK);
    const contentWindow = {
      get location(): Location {
        throw new DOMException("Blocked a frame from accessing a cross-origin frame.", "SecurityError");
      },
    };
    expect(() => (propsOf(frame()!).onLoad as (event: unknown) => void)({ currentTarget: { focus: vi.fn(), contentWindow } })).not.toThrow();
    (propsOf(frame()!).onLoad as (event: unknown) => void)({ currentTarget: { focus: vi.fn(), contentWindow: { location: new URL("about:blank") } } });
    expect(went).toEqual([]);
  });

  it("a browser that does not say where a frame goes still moves what loads outside the match", () => {
    const { frame } = openTab(LINK);
    const at = (address: string) =>
      (propsOf(frame()!).onLoad as (event: unknown) => void)({ currentTarget: { focus: vi.fn(), contentWindow: { location: new URL(address, SITE) } } });
    at("/q/qm_home");
    expect(went).toEqual([]);
    at("/start");
    expect(went).toEqual([["replace", `${SITE}/start`]]);
  });
});
