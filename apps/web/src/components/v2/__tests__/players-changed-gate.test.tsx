// W7a app PR B, fix round 4 (item 7): what the two scoring pages do when the match under an open screen gets other players. The rules are main's:
// the notice stays until the scorer dismisses it, the screen mounted afresh cannot clear it, and nothing the scorer entered is lost without being said.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Fragment, isValidElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { NoticeOverPad, OVER_PAD } from "@/components/v2/scorepad/v3/phone/cover-page";
import { refreshIsDone, refreshIsOwed } from "@/components/v2/scorepad/v3/phone/held-refresh";
import { PhoneShell } from "@/components/v2/scorepad/v3/phone/phone-shell";
import { PlayersChangedGate } from "@/components/v2/players-changed-gate";
import { propsOf, renderIsland, textOf } from "@/components/__tests__/_hook-harness";

const refresh = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({ useRouter: () => ROUTER }));
const ROUTER = { refresh };

const CHECK = "The players in this match have changed. Check the names before you score.";
const LOST = "The players in this match have changed, so what you entered was not saved. Check the names, then enter the score again.";
const UNSAVED = "The players in this match have changed, so your last action was not saved. Check the names before you go on.";

type GateProps = { fixtureId: string; home: string | null; away: string | null; children: ReactNode };
const at = (over: Partial<GateProps> = {}): GateProps => ({ fixtureId: "m1", home: "a", away: "b", children: "THE PAD", ...over });

type Told = { lost: boolean; unsaved?: boolean; gone?: boolean };

function mount(props = at()) {
  // `transitionPending` is read at every render, so a test says when the reload is under way and when it is done.
  const options = { transitionPending: false };
  const island = renderIsland(PlayersChangedGate, props, undefined, options);
  const tree = () => island.tree();
  const notice = () => tree().find((e) => propsOf(e)["data-testid"] === "players-changed");
  const screen = () => tree().find((e) => e.type === Fragment && propsOf(e).children === "THE PAD") as ReactElement;
  /** What a screen under the gate is handed: the provider's own value. */
  const handed = () => propsOf(tree().find((e) => "value" in propsOf(e) && isValidElement(e))!).value as (w: Told) => void;
  return {
    rerender: (p: GateProps) => island.rerender(p),
    handed,
    report: (lost: boolean) => handed()({ lost }),
    tell: (what: Told) => handed()(what),
    /** The reload `report` asked for: under way, then done with what the page now says. */
    reload: (p: GateProps) => {
      options.transitionPending = true;
      island.rerender(at());
      options.transitionPending = false;
      island.rerender(p);
    },
    says: () => (notice() === undefined ? null : textOf(propsOf(notice()!).children as ReactNode).replace("Got it", "").trim()),
    className: () => propsOf(notice()!).className as string,
    text: () => island.text(),
    dismiss: () => (propsOf(tree().find((e) => e.type === "button")!).onClick as () => void)(),
    key: () => screen().key,
    marked: () => OVER_PAD in propsOf(notice()!),
    sheetsKnow: () => propsOf(tree().find((e) => e.type === NoticeOverPad)!).value,
  };
}

/** The address of the page, which says whether the organiser's phone pad is open on it. */
const addressIs = (search: string) => vi.stubGlobal("window", { location: { href: `https://test.local/f/5${search}`, search } });
beforeEach(() => {
  refresh.mockClear();
  refreshIsDone("m1");
  addressIs("");
});
afterEach(() => vi.unstubAllGlobals());

describe("the players of an open screen changed", () => {
  it("the names are loaded at once under the open phone pad too, and the page is then owed one more refresh for when it is back", () => {
    for (const [search, owed] of [["", false], ["?pad=open", true]] as const) {
      refresh.mockClear();
      addressIs(search);
      mount().report(false);
      expect([refresh.mock.calls.length, refreshIsOwed("m1")], search).toEqual([1, owed]);
    }
  });

  it("says nothing on a page that opened and stayed as it was", () => {
    const g = mount();
    g.rerender(at());
    expect([g.says(), refresh.mock.calls.length]).toEqual([null, 0]);
  });

  it("a re-read that names others reloads the page; the new names come with the notice and a fresh screen", () => {
    const g = mount();
    const before = g.key();
    g.report(false);
    expect([refresh.mock.calls.length, g.says(), g.key()], "asked, and nothing said of names not on screen yet").toEqual([1, null, before]);
    g.rerender(at({ home: "c" }));
    expect(g.says()).toBe(CHECK);
    expect(g.key(), "mounted afresh").not.toBe(before);
  });

  it("the same two the other way round, and a court's new match with them, are changes too", () => {
    for (const next of [at({ home: "b", away: "a" }), at({ fixtureId: "m2" })]) {
      const g = mount();
      const before = g.key();
      g.rerender(next);
      expect([g.says(), g.key() === before]).toEqual([CHECK, false]);
    }
  });

  it("a lost entry is said at once, outlives the fresh screen, and stays until it is dismissed", () => {
    const g = mount();
    g.report(true);
    expect(g.says()).toBe(LOST);
    g.rerender(at({ home: "c" }));
    expect(g.says(), "the new names do not soften it").toBe(LOST);
    g.report(false);
    g.rerender(at({ home: "c" }));
    expect(g.says(), "nor does a later re-read").toBe(LOST);
    g.dismiss();
    expect(g.says()).toBeNull();
    g.rerender(at({ home: "c" }));
    expect(g.says(), "dismissed is dismissed").toBeNull();
    g.report(true);
    expect(g.says(), "the next lost tap of the queue is said again").toBe(LOST);
  });

  it("marks itself as over the phone pad, and tells the sheets in there while it is up", () => {
    const g = mount();
    expect(g.sheetsKnow()).toBe(false);
    g.report(true);
    expect(g.sheetsKnow()).toBe(true);
    expect(g.marked()).toBe(true);
    g.dismiss();
    expect(g.sheetsKnow()).toBe(false);
  });

  it("is read over the full-screen phone pad, which covers the page the notice is on", () => {
    const g = mount();
    g.report(true);
    const over = /\[:root:has\(\[data-role=phone-pad\]\)_&\]:z-(\d+)/.exec(g.className());
    const frame = /data-role="phone-pad"[^>]*class="[^"]*\bz-(\d+)/.exec(renderToStaticMarkup(<PhoneShell onBack={null} status={null}>pad</PhoneShell>));
    expect(Number(over?.[1])).toBeGreaterThan(Number(frame?.[1]));
    // The bar is 48px (h-12) under the safe area, and the notice starts lower, so Back and Match stay free.
    expect(g.className()).toContain("[:root:has([data-role=phone-pad])_&]:fixed");
    expect(g.className()).toContain("[:root:has([data-role=phone-pad])_&]:top-[calc(env(safe-area-inset-top)+3.5rem)]");
  });

  it("a seat that was empty is filled without a notice, unless something the scorer entered was refused", () => {
    const quiet = mount(at({ away: null }));
    const before = quiet.key();
    quiet.rerender(at());
    expect([quiet.says(), quiet.key() === before], "the name just loads").toEqual([null, false]);

    const lost = mount(at({ away: null }));
    lost.report(true);
    lost.rerender(at());
    expect(lost.says()).toBe(LOST);
  });
});

it("says it in the page's own words when the page hands them down (the scan page, outside its dictionary)", () => {
  const words = { "pad.playersChanged": "ÉCRAN", "pad.playersChangedUnsaved": "ACTION", "pad.playersChangedLost": "SCORE", "pad.rulesChangedDismiss": "COMPRIS" };
  const island = renderIsland(PlayersChangedGate, { ...at(), words });
  const tell = () => propsOf(island.tree().find((e) => "value" in propsOf(e) && isValidElement(e))!).value as (w: Told) => void;
  for (const [what, says] of [[{ lost: false, unsaved: true }, "ACTION"], [{ lost: true }, "SCORE"]] as const) {
    tell()(what);
    expect(island.text()).toContain(says);
    expect(island.text()).toContain("COMPRIS");
  }
});

describe("what was refused decides what is said (M-4)", () => {
  it("an undo or a toss was not saved, and there is no score to enter again", () => {
    const g = mount();
    g.tell({ lost: false, unsaved: true });
    expect(g.says()).toBe(UNSAVED);
    g.rerender(at({ home: "c" }));
    expect(g.says(), "the new names do not soften it").toBe(UNSAVED);
    g.tell({ lost: true });
    expect(g.says(), "a lost score outranks it").toBe(LOST);
    g.tell({ lost: false, unsaved: true });
    expect(g.says(), "and is not softened by the next refused undo").toBe(LOST);
  });
});

describe("one reload for a run of refused taps (M-7)", () => {
  it("asks once while a reload is under way, and says every loss", () => {
    const g = mount();
    for (let i = 0; i < 5; i++) g.report(true);
    expect([refresh.mock.calls.length, g.says()]).toEqual([1, LOST]);
  });

  it("asks again after a reload that came back with the same players: it may have read them too early", () => {
    const g = mount();
    g.report(false);
    g.reload(at());
    g.report(false);
    expect(refresh).toHaveBeenCalledTimes(2);
  });

  it("a screen already replaced says its losses and asks for nothing", () => {
    const g = mount();
    const old = g.handed();
    old({ lost: true });
    g.reload(at({ home: "c" }));
    g.dismiss();
    old({ lost: true });
    expect([refresh.mock.calls.length, g.says()]).toEqual([1, LOST]);
  });
});

describe("a match that is gone (I-3)", () => {
  /** What the page's own address answers when the gate asks whether a match still stands there. */
  const asked: [string, string | undefined][] = [];
  const address = (status: number | "offline") => {
    asked.length = 0;
    addressIs("");
    vi.stubGlobal("fetch", (url: string, init?: { method?: string }) => {
      asked.push([url, init?.method]);
      return status === "offline" ? Promise.reject(new TypeError("offline")) : Promise.resolve(new Response(null, { status }));
    });
  };
  const settle = async () => {
    for (let i = 0; i < 5; i++) await Promise.resolve();
  };
  const GONE = "This match no longer exists";
  afterEach(() => vi.unstubAllGlobals());

  it("is looked for once, and nothing is said of players until the new match is there", async () => {
    for (const [what, says] of [[{ lost: false }, CHECK], [{ lost: false, unsaved: true }, UNSAVED], [{ lost: true }, LOST]] as const) {
      refresh.mockClear();
      address(200);
      const g = mount();
      g.tell({ ...what, gone: true });
      g.tell({ lost: false, gone: true });
      await settle();
      expect([asked, refresh.mock.calls.length, g.says()], "asked, nothing said").toEqual([[["https://test.local/f/5", "HEAD"]], 1, null]);
      g.reload(at({ fixtureId: "m2", home: "c" }));
      expect(g.says()).toBe(says);
      g.dismiss();
      g.reload(at({ fixtureId: "m3", home: "d" }));
      expect(g.says(), "said once, not again at the next change").toBe(CHECK);
    }
  });

  it("with nothing in its place is said in place of the screen, once, and the page is not loaded again", async () => {
    address(404);
    const g = mount();
    g.tell({ lost: true, gone: true });
    await settle();
    expect([g.text().includes(GONE), g.text().includes("THE PAD"), g.says(), refresh.mock.calls.length]).toEqual([true, false, null, 0]);
    g.tell({ lost: false, gone: true });
    await settle();
    expect([asked.length, refresh.mock.calls.length], "no loop").toEqual([1, 0]);
    g.rerender(at({ fixtureId: "m2", home: "c" }));
    expect([g.text().includes(GONE), g.text().includes("THE PAD"), g.says()], "a match drawn there later is shown").toEqual([false, true, LOST]);
  });

  it("when the address cannot be asked, or is failing, the page is loaded again as for any change", async () => {
    for (const status of ["offline", 500] as const) {
      refresh.mockClear();
      address(status);
      const g = mount();
      g.tell({ lost: false, gone: true });
      await settle();
      expect([refresh.mock.calls.length, g.text().includes("THE PAD")], String(status)).toEqual([1, true]);
    }
  });
});
