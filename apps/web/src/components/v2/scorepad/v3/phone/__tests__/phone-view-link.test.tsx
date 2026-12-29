// "Phone view": the link on a wide page that opens the match at its phone pad in a new tab. What that tab shows is phone-view-tab.test.tsx, and that a
// real browser gives the pad a phone's width there is `e2e/open-phone-view.spec.ts`.
import { afterEach, describe, expect, it, vi } from "vitest";
import { ArrowUpRight, Smartphone } from "lucide-react";
import { propsOf, renderIsland, textOf, walk } from "@/components/__tests__/_hook-harness";
import en from "@/dictionaries/en/ui.json";
import es from "@/dictionaries/es/ui.json";
import fr from "@/dictionaries/fr/ui.json";
import nl from "@/dictionaries/nl/ui.json";
import { registerPadFlush } from "../../../pad-flush";
import { asksPhoneView } from "../phone-view";
import { PhoneViewLink } from "../phone-view-link";

const PAGE = "https://club.test/score/dl_secret?stream=open#start-match";

function link(place: "start" | "pad", onDark = false) {
  const anchor = renderIsland(PhoneViewLink, { place, onDark }).tree()[0]!;
  const props = propsOf(anchor);
  return { anchor, props, url: new URL(props.href as string, PAGE) };
}

afterEach(() => vi.unstubAllGlobals());

describe("PhoneViewLink", () => {
  it("is an ordinary link to a new tab: the same page, asked for its phone view at the pad or at the start screen", () => {
    let checked = 0;
    for (const [place, value] of [["pad", "open"], ["start", "start"]] as const) {
      const { props, url } = link(place);
      expect(url.pathname, place).toBe("/score/dl_secret");
      expect(url.searchParams.get("pad"), place).toBe(value);
      expect(asksPhoneView(Object.fromEntries(url.searchParams)), `${place}: the page reads it back`).toBe(true);
      expect({ target: props.target, rel: props.rel }, place).toEqual({ target: "_blank", rel: "noopener" });
      checked += 1;
    }
    expect(checked).toBe(2);
  });

  it("a press sends what is on hold on this page, opens no window by itself, and leaves the browser to follow the link", () => {
    const open = vi.fn();
    vi.stubGlobal("window", { open });
    const flush = vi.fn(async () => undefined);
    const off = registerPadFlush(flush);
    try {
      const preventDefault = vi.fn();
      const { props } = link("pad");
      (props.onClick as (event: unknown) => void)({ preventDefault });
      expect(flush).toHaveBeenCalledTimes(1);
      // The middle button opens a link in a new tab too, and is no click to a browser.
      (props.onAuxClick as (event: unknown) => void)({ preventDefault });
      expect(flush).toHaveBeenCalledTimes(2);
      expect([open.mock.calls, preventDefault.mock.calls]).toEqual([[], []]);
    } finally {
      off();
    }
  });

  it("has a phone, the words and a new-tab arrow; its name says that it is a new tab, in every language", () => {
    const { anchor, props } = link("pad");
    const icons = walk(anchor).filter((el) => el.type === Smartphone || el.type === ArrowUpRight);
    expect(icons.map((el) => el.type)).toEqual([Smartphone, ArrowUpRight]);
    for (const icon of icons) expect(propsOf(icon)["aria-hidden"]).toBe(true);
    expect(textOf(anchor)).toBe("Phone view");
    expect(props["aria-label"]).toBe("Phone view (opens in a new tab)");
    let checked = 0;
    for (const words of [en, es, fr, nl]) {
      // What is read out starts with what is seen, for somebody who says the button's words (WCAG 2.5.3).
      expect(words["console.phone.openViewAria"].startsWith(`${words["console.phone.openView"]} (`)).toBe(true);
      checked += 1;
    }
    expect(checked).toBe(4);
  });

  it("is a button with an edge on the white page and on the dark one, and not offered below the pad's own width, or to a finger", () => {
    const looks = [false, true].map((onDark) => String(link("pad", onDark).props.className).split(" "));
    for (const classes of looks) {
      expect(classes).toEqual(expect.arrayContaining(["max-md:hidden", "pointer-coarse:hidden"]));
      expect(classes.some((name) => name === "btn-ghost" || name === "border"), classes.join(" ")).toBe(true);
    }
    expect(looks[0]).not.toEqual(looks[1]);
  });
});
