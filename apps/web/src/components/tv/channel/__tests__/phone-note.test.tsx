// The phone note (owner, 2026-12-13): a phone opening a channel address is shown a short note with the page's own address to open on
// the TV, and the screen is not mounted at all, so none of its feeds starts. A phone is a NARROW, TOUCH viewport; a desktop, a laptop and
// a TV load the board exactly as before. The viewports are judged by a stub that EVALUATES the media query it is asked against a
// width and a pointer, so what is pinned is the rule (narrow and touch), not the query's spelling.
// The channel is drawn for a 1920x1080 TV and nothing here measures the board; the note is the one phone surface (a deliberate
// exception to the owner's 1080p-only rule for TV screens, because it is not the board).
import { afterEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

vi.mock("next/font/google", () => ({ Archivo: () => ({ variable: "font-tv-sentinel", className: "" }) }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));

import { propsOf, renderIsland } from "@/components/__tests__/_hook-harness";
import { LOCALES } from "@/lib/i18n-constants";
import { channelWords } from "@/server/slideshow-labels";
import { keyLabels } from "../../designs/__tests__/_frame";
import type { ChannelFeed } from "../channel-clock";
import { ChannelScreen, PageFedChannel, TvFedChannel, type ChannelScreenProps } from "../channel-screen";
import { PHONE_QUERY, PhoneNote } from "../phone-note";
import { channel, deck, table } from "./_data";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const WORDS = channelWords("en");
const PAGE: ChannelFeed = { kind: "page", realtime: false, liveMs: 5_000, idleMs: 10_000, safetyMs: 60_000 };
const TV: ChannelFeed = { kind: "tv", code: "ABCDEFGH", realtime: true, serverTime: "2026-12-13T10:00:00.000Z", lang: "en" };
const props = (feed: ChannelFeed): ChannelScreenProps => ({
  data: channel([deck("a", [table("s1")])], []),
  feed,
  words: WORDS,
  tvLabels: keyLabels,
  clockLocale: "en-GB",
  chrome: WORDS.kiosk,
  backHref: "/back",
  matchTime: true,
});

/** A browser of this width and primary pointer. Only the three media features the rule can use are understood; any other is a failure,
 *  never a silent "no". */
function browser(width: number, pointer: "coarse" | "fine" | "none") {
  const judge = (query: string) =>
    query.split(/\s+and\s+/).every((part) => {
      const size = /^\(\s*(max|min)-width:\s*([\d.]+)px\s*\)$/.exec(part.trim());
      if (size) return size[1] === "max" ? width <= Number(size[2]) : width >= Number(size[2]);
      const asked = /^\(\s*pointer:\s*(\w+)\s*\)$/.exec(part.trim());
      if (asked) return asked[1] === pointer;
      throw new Error(`the test browser cannot judge "${part}"`);
    });
  vi.stubGlobal("window", {
    matchMedia: (query: string) => ({ matches: judge(query), addEventListener: () => {}, removeEventListener: () => {} }),
  });
}

const VIEWPORTS = [
  { who: "a phone, upright", width: 390, pointer: "coarse", note: true },
  { who: "a phone, on its side", width: 844, pointer: "coarse", note: true },
  { who: "a tablet, upright", width: 768, pointer: "coarse", note: true },
  { who: "a tablet, on its side", width: 1180, pointer: "coarse", note: false },
  { who: "a laptop", width: 1440, pointer: "fine", note: false },
  { who: "a desktop browser dragged narrow", width: 800, pointer: "fine", note: false },
  { who: "a TV browser", width: 1920, pointer: "none", note: false },
  { who: "a TV browser that reports half its pixels and no pointer", width: 960, pointer: "none", note: false },
] as const;

describe("who is shown the phone note", () => {
  it("a narrow, touch viewport is shown the note and nothing of the screen; every other viewport mounts the screen, for both feeds", () => {
    let notes = 0;
    let boards = 0;
    for (const v of VIEWPORTS) {
      for (const feed of [PAGE, TV]) {
        browser(v.width, v.pointer);
        const island = renderIsland(ChannelScreen, props(feed), undefined, { clientMount: true });
        const types = island.tree().map((e) => e.type);
        const label = `${v.who} (${feed.kind} feed)`;
        if (v.note) {
          expect(types[0], label).toBe(PhoneNote);
          // The feeds live in these two: not mounted, nothing is read, polled or joined.
          expect(types, `${label}: no feed is mounted`).not.toContain(PageFedChannel);
          expect(types, `${label}: no feed is mounted`).not.toContain(TvFedChannel);
          notes++;
        } else {
          expect(types[0], label).toBe(feed.kind === "page" ? PageFedChannel : TvFedChannel);
          expect(types, `${label}: no note`).not.toContain(PhoneNote);
          boards++;
        }
        island.unmount();
      }
    }
    // anti-vacuity: both branches were reached, in every row of the table, for both feeds
    expect([notes, boards]).toEqual([VIEWPORTS.filter((v) => v.note).length * 2, VIEWPORTS.filter((v) => !v.note).length * 2]);
    expect(notes, "the note was shown").toBeGreaterThan(0);
    expect(boards, "the board was mounted").toBeGreaterThan(0);
  });

  it("the server's markup is the screen, whoever asks: no guess about the visitor, and the CSS that keeps it off a phone's first paint is on it", () => {
    let checked = 0;
    for (const v of VIEWPORTS) {
      for (const feed of [PAGE, TV]) {
        browser(v.width, v.pointer);
        const html = renderToStaticMarkup(createElement(ChannelScreen, props(feed)));
        expect(html, `${v.who} (${feed.kind})`).toContain('data-testid="tvc-screen"');
        expect(html, `${v.who} (${feed.kind})`).toMatch(/class="[^"]*\btvc-root\b/);
        expect(html, `${v.who} (${feed.kind})`).not.toContain("tvc-phone-note");
        checked++;
      }
    }
    expect(checked).toBe(VIEWPORTS.length * 2);
  });

  it("channel.css keeps the server's screen off a phone with the very query the hook asks, on the class the screen carries", () => {
    const css = readFileSync(new URL("../channel.css", import.meta.url), "utf8");
    const rule = new RegExp(`@media ${PHONE_QUERY.replace(/[().]/g, "\\$&")}\\s*\\{\\s*\\.tv-screen\\.tvc-root\\s*\\{\\s*display:\\s*none;`);
    expect(css).toMatch(rule);
  });

  it("a phone that is hydrating is handed the screen's own markup first, then swaps it for the note", () => {
    browser(390, "coarse");
    const island = renderIsland(ChannelScreen, props(PAGE), undefined, { hydrate: true });
    expect(island.tree()[0]!.type, "after the hydration check").toBe(PhoneNote);
    island.unmount();
  });

  it("the note speaks the screen's language: its words are the dictionary's, in every language", () => {
    for (const locale of LOCALES) {
      browser(390, "coarse");
      const words = channelWords(locale);
      const island = renderIsland(ChannelScreen, { ...props(PAGE), words, data: { ...props(PAGE).data, locale } }, undefined, { clientMount: true });
      expect(propsOf(island.tree()[0]!), locale).toMatchObject({ words: words.phoneNote, lang: locale });
      island.unmount();
    }
  });
});

// ── the note itself ──────────────────────────────────────────────────────────────────────────────────────────────────────────

/** All the text under an element. */
const textOf = (node: unknown): string => {
  if (node === null || node === undefined || typeof node === "boolean") return "";
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(textOf).join("");
  const children = (node as { props?: { children?: unknown } }).props?.children;
  return textOf(children);
};
const byId = (island: { tree: () => ReactElement[] }, id: string) => island.tree().find((e) => propsOf(e)["data-testid"] === id)!;

function note(location: { origin: string; pathname: string; search?: string; hash?: string }, writeText: (text: string) => Promise<void>) {
  vi.stubGlobal("window", { location: { search: "", hash: "", ...location } });
  vi.stubGlobal("navigator", { clipboard: { writeText } });
  return renderIsland(PhoneNote, { words: WORDS.phoneNote, lang: "en" }, undefined, { clientMount: true });
}

describe("the phone note", () => {
  it("says the screen is made for a TV and shows this page's own address, with no query and no hash", () => {
    const island = note({ origin: "https://seazn.club", pathname: "/tv/ABCDEFGH", search: "?lang=es&t=secret-token", hash: "#x" }, async () => {});
    expect(textOf(byId(island, "tvc-phone-note-title"))).toBe(WORDS.phoneNote.title);
    expect(textOf(byId(island, "tvc-phone-note-body"))).toBe(WORDS.phoneNote.body);
    const address = textOf(byId(island, "tvc-phone-note-address"));
    expect(address, "origin and path, the code included").toBe("https://seazn.club/tv/ABCDEFGH");
    expect(address).not.toContain("secret-token");
    island.unmount();
  });

  it("copies the address, says so, and goes back to Copy after two seconds; a refused copy says nothing", async () => {
    vi.useFakeTimers();
    const copied: string[] = [];
    const island = note({ origin: "https://seazn.club", pathname: "/live/club/cup/open/present" }, async (text) => void copied.push(text));
    expect(textOf(byId(island, "tvc-phone-note-copy"))).toBe(WORDS.phoneNote.copy);
    await (propsOf(byId(island, "tvc-phone-note-copy")).onClick as () => Promise<void>)();
    expect(copied).toEqual(["https://seazn.club/live/club/cup/open/present"]);
    expect(textOf(byId(island, "tvc-phone-note-copy"))).toBe(WORDS.phoneNote.copied);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(textOf(byId(island, "tvc-phone-note-copy")), "back to Copy").toBe(WORDS.phoneNote.copy);
    island.unmount();

    const refused = note({ origin: "https://seazn.club", pathname: "/tv/ABCDEFGH" }, async () => Promise.reject(new Error("blocked")));
    await (propsOf(byId(refused, "tvc-phone-note-copy")).onClick as () => Promise<void>)();
    expect(textOf(byId(refused, "tvc-phone-note-copy")), "a refused copy is not announced as done").toBe(WORDS.phoneNote.copy);
    refused.unmount();
  });
});
