// Which layout the pad takes: the app-style one on a phone held upright, today's everywhere else. The choice is made again
// only when the WIDTH changes, so an on-screen keyboard cannot swap the layout in the middle of an entry.
//
// Sport-agnostic: a viewport rule, so no sport sweep. `apps/web` vitest has no DOM, so the hook is driven through the hook
// harness (`hydrate: true`) with `window` stubbed, and the server render is real React's `renderToStaticMarkup`.
import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { propsOf, renderIsland, walk } from "@/components/__tests__/_hook-harness";
import { isPhoneViewport, nextPhoneMode, usePhonePad } from "../use-phone-pad";

describe("isPhoneViewport", () => {
  it("is a phone below 768 wide and from 440 high", () => {
    expect(isPhoneViewport(767, 440)).toBe(true);
    expect(isPhoneViewport(768, 900)).toBe(false);
    expect(isPhoneViewport(767, 439)).toBe(false);
  });

  it("is not a phone when a phone lies on its side", () => {
    expect(isPhoneViewport(667, 375)).toBe(false);
  });
});

describe("nextPhoneMode", () => {
  it("decides from the viewport when nothing was decided before", () => {
    expect(nextPhoneMode(null, 390, 844)).toEqual({ width: 390, phone: true });
    expect(nextPhoneMode(null, 1280, 800)).toEqual({ width: 1280, phone: false });
  });

  it("keeps the layout when only the height changes (the on-screen keyboard)", () => {
    expect(nextPhoneMode({ width: 390, phone: true }, 390, 300)).toEqual({ width: 390, phone: true });
  });

  it("a window that was too short gets the phone pad once it is tall enough: the height came after the width, or the window was dragged taller", () => {
    expect(nextPhoneMode({ width: 390, phone: false }, 390, 844)).toEqual({ width: 390, phone: true });
    expect(nextPhoneMode({ width: 390, phone: false }, 390, 439).phone, "still too short").toBe(false);
    expect(nextPhoneMode({ width: 1280, phone: false }, 1280, 2000).phone, "wide at every height").toBe(false);
  });

  it("decides again when the width changes (the phone is turned)", () => {
    expect(nextPhoneMode({ width: 390, phone: true }, 844, 390).phone).toBe(false);
    expect(nextPhoneMode({ width: 844, phone: false }, 390, 844)).toEqual({ width: 390, phone: true });
  });
});

function Probe(): ReactElement {
  return createElement("div", { "data-mode": usePhonePad() });
}
const modeOf = (tree: ReactElement[]): string => String(propsOf(tree[0]!)["data-mode"]);

/** A window that can be resized the way a keyboard or a rotation resizes it. */
function stubWindow(width: number, height: number) {
  const listeners = new Set<() => void>();
  const win = {
    innerWidth: width,
    innerHeight: height,
    addEventListener: (type: string, cb: () => void) => {
      expect(type).toBe("resize");
      listeners.add(cb);
    },
    removeEventListener: (_type: string, cb: () => void) => void listeners.delete(cb),
  };
  vi.stubGlobal("window", win);
  return {
    listeners,
    resize(nextWidth: number, nextHeight: number) {
      win.innerWidth = nextWidth;
      win.innerHeight = nextHeight;
      for (const cb of [...listeners]) cb();
    },
  };
}

describe("usePhonePad", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("is unknown on the server, which cannot know the width", () => {
    expect(typeof window, "premise: this environment has no window").toBe("undefined");
    expect(renderToStaticMarkup(createElement(Probe))).toContain('data-mode="unknown"');
  });

  it("follows the window: phone, still phone with the keyboard open, wide once turned, phone again", () => {
    const win = stubWindow(390, 844);
    const island = renderIsland(Probe, {}, walk, { hydrate: true });
    expect(modeOf(island.tree())).toBe("phone");
    win.resize(390, 300);
    expect(modeOf(island.tree())).toBe("phone");
    win.resize(844, 390);
    expect(modeOf(island.tree())).toBe("wide");
    win.resize(390, 844);
    expect(modeOf(island.tree())).toBe("phone");
    island.unmount();
  });

  it("decides afresh for the next pad once nothing is listening", () => {
    const first = stubWindow(390, 844);
    const pad = renderIsland(Probe, {}, walk, { hydrate: true });
    expect(modeOf(pad.tree())).toBe("phone");
    pad.unmount();
    expect(first.listeners.size).toBe(0);

    // Same width, too short from the start: only a kept decision could still say "phone".
    stubWindow(390, 400);
    const next = renderIsland(Probe, {}, walk, { hydrate: true });
    expect(modeOf(next.tree())).toBe("wide");
    next.unmount();
  });
});
