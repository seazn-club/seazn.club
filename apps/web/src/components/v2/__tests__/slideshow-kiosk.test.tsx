// The noticeboard's full screen button and its held screen (owner 2026-12-06): the hall TV's own kiosk chrome
// (`components/kiosk/kiosk-controls`), mounted in the slideshow's header. The chrome itself - the button's tap, the
// wake lock, the note - is proven in the kiosk-controls suite; here it is the JOIN: the board mounts it, in its words, in
// its header, and Escape does not leave the board while the screen is full. Layout is CSS: e2e/kiosk-phone-card.spec.ts.
import type { ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { propsOf, renderIsland, walk } from "@/components/__tests__/_hook-harness";
import { KioskControls, REVEAL_MS } from "@/components/kiosk/kiosk-controls";
import { Slideshow, SlideshowKiosk } from "@/components/v2/slideshow";
import en from "@/dictionaries/en/public.json";
import es from "@/dictionaries/es/public.json";
import fr from "@/dictionaries/fr/public.json";
import nl from "@/dictionaries/nl/public.json";
import type { Slide } from "@/server/slideshow-data";
import { slideshowLabels } from "@/server/slideshow-labels";

const router = vi.hoisted(() => ({ push: vi.fn(), refresh: () => {} }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));

const keydown = new Set<(e: { key: string }) => void>();

beforeEach(() => {
  router.push.mockClear();
  keydown.clear();
  vi.stubGlobal("window", {
    addEventListener: (type: string, fn: (e: { key: string }) => void) => void (type === "keydown" && keydown.add(fn)),
    removeEventListener: (type: string, fn: (e: { key: string }) => void) => void (type === "keydown" && keydown.delete(fn)),
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const SLIDE: Slide = { kind: "fixtures", key: "results", scene: "results", division: "Open", title: "Round 1", items: [] };
const board = (slides: Slide[]) =>
  renderIsland(Slideshow, { title: "Board", slides, backHref: "/back", liveHref: "/live", labels: slideshowLabels("nl"), competitionId: "c1" });

describe("the slideshow's kiosk words", () => {
  it("are the hall TV's own three, in each of the four languages", () => {
    let checked = 0;
    for (const [locale, dict] of [["en", en], ["es", es], ["fr", fr], ["nl", nl]] as const) {
      expect(slideshowLabels(locale).kiosk, locale).toEqual({
        fullscreenEnter: dict["tv.fullscreen.enter"],
        fullscreenExit: dict["tv.fullscreen.exit"],
        wakeLockUnsupported: dict["tv.wakeLock.unsupported"],
      });
      checked += 1;
    }
    expect(checked).toBe(4);
    expect(slideshowLabels("es").kiosk.fullscreenEnter, "not English under another name").not.toBe(en["tv.fullscreen.enter"]);
  });
});

describe("the board mounts the kiosk chrome", () => {
  it.each([
    { why: "with slides", slides: [SLIDE] },
    { why: "with nothing to show yet", slides: [] as Slide[] },
  ])("once, in its header, in the board's words - $why", ({ slides }) => {
    const tree = board(slides).tree();
    expect(tree.filter((e) => e.type === SlideshowKiosk)).toHaveLength(1);
    const header = tree.find((e) => e.type === "header")!;
    const inHeader = walk(header).find((e) => e.type === SlideshowKiosk) as ReactElement;
    expect(inHeader, "in the header row, not over the slide").toBeDefined();
    expect(propsOf(inHeader).chrome).toEqual(slideshowLabels("nl").kiosk);
  });

  it("the chrome takes a place in the row, and follows the idle clock: up at load, away after it, in the same words", () => {
    vi.useFakeTimers();
    const chrome = slideshowLabels("fr").kiosk;
    const island = renderIsland(SlideshowKiosk, { chrome });
    const controls = () => {
      const found = island.tree().filter((e) => e.type === KioskControls);
      expect(found).toHaveLength(1);
      return propsOf(found[0]!);
    };
    expect(controls()).toMatchObject({ chrome, placement: "inline", revealed: true });
    vi.advanceTimersByTime(REVEAL_MS);
    expect(controls().revealed).toBe(false);
  });
});

describe("Escape and the full screen", () => {
  const press = (key: string) => {
    expect(keydown.size, "premise: the board listens once").toBe(1);
    for (const fn of [...keydown]) fn({ key });
  };

  it("leaves the board - but not while the screen is full, where the key means leave full screen", () => {
    const doc: { fullscreenElement: object | null } = { fullscreenElement: {} };
    vi.stubGlobal("document", doc);
    board([SLIDE]);
    press("Escape");
    expect(router.push, "full screen: the board stays").not.toHaveBeenCalled();
    doc.fullscreenElement = null;
    press("Escape");
    expect(router.push).toHaveBeenCalledExactlyOnceWith("/back");
  });
});
