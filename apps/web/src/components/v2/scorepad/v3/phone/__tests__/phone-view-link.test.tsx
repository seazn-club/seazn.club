// "Open phone view": a small window of its own on the match page. The browser is a fake that keeps its windows by name, as a real one
// does; that a real one gives a window this wide is `e2e/open-phone-view.spec.ts`.
import { afterEach, describe, expect, it, vi } from "vitest";
import { propsOf, renderIsland } from "@/components/__tests__/_hook-harness";
import { PhoneViewLink } from "../phone-view-link";
import { isPhoneViewport } from "../use-phone-pad";

const PAGE = "https://club.test/o/acme/c/cup/d/open/f/7";
const NAME = "seazn-phone-f1";

function browser({ blocked = false } = {}) {
  const windows = new Map<string, { features: string; loads: string[]; focused: number }>();
  vi.stubGlobal("window", {
    open: (url: string, name: string, features: string) => {
      if (blocked) return null;
      const found = windows.get(name) ?? { features, loads: [], focused: 0 };
      windows.set(name, found);
      if (url !== "") found.loads.push(url);
      return {
        get location() {
          return { pathname: new URL(found.loads.at(-1) ?? "about:blank").pathname, replace: (to: string) => void found.loads.push(to) };
        },
        focus: () => void (found.focused += 1),
      };
    },
  });
  return windows;
}

/** The link on the match page, and a click on it: does the browser still follow the link itself? */
function link(place: "start" | "pad") {
  const island = renderIsland(PhoneViewLink, { fixtureId: "f1", place, label: "Open phone view" });
  const props = propsOf(island.tree()[0]!);
  const url = new URL(props.href as string, `${PAGE}?stream=open#start-match`);
  return {
    props,
    url,
    click: (keys: { metaKey?: boolean } = {}) => {
      const preventDefault = vi.fn();
      (props.onClick as (event: unknown) => void)({ currentTarget: { href: url.href, pathname: url.pathname }, preventDefault, ...keys });
      return { followed: preventDefault.mock.calls.length === 0 };
    },
  };
}

afterEach(() => vi.unstubAllGlobals());

describe("PhoneViewLink", () => {
  it("opens the match page at its phone pad in a window of a phone's size", () => {
    const windows = browser();
    expect(link("pad").click()).toEqual({ followed: false });
    const { features, loads, focused } = windows.get(NAME)!;
    expect({ loads, focused }).toEqual({ loads: [`${PAGE}?pad=open`], focused: 1 });
    const [, width, height] = /width=(\d+),height=(\d+)/.exec(features)!.map(Number);
    expect([width, height]).toEqual([390, 844]);
    expect(isPhoneViewport(width!, height!), "the pad takes its phone layout at this size").toBe(true);
  });

  it("pressed again it brings that window forward, and does not load it again under a scorer who is using it", () => {
    const windows = browser();
    link("start").click();
    link("pad").click();
    expect([...windows.keys()]).toEqual([NAME]);
    expect(windows.get(NAME)).toMatchObject({ loads: [`${PAGE}?pad=start`], focused: 2 });
  });

  it("is not offered below the pad's own width, or to a finger: a tablet would only open the same page in a tab", () => {
    const classes = String(link("pad").props.className).split(" ");
    expect(classes).toEqual(expect.arrayContaining(["max-md:hidden", "pointer-coarse:hidden"]));
  });

  it("is a link all the same: the browser follows it when it blocks the window, and when a key asks for a tab", () => {
    browser({ blocked: true });
    const { props, url, click } = link("pad");
    expect(click()).toEqual({ followed: true });
    expect({ href: url.href, target: props.target }).toEqual({ href: `${PAGE}?pad=open`, target: NAME });
    const windows = browser();
    expect(click({ metaKey: true })).toEqual({ followed: true });
    expect(windows.size).toBe(0);
  });
});
