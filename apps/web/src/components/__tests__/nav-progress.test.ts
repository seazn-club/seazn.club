// G4 T4 (#157): "Pages take a few seconds to change with no loading sign. I clicked twice more than once."
//
// Two layers, and the node environment (`environment: "node"`, no jsdom) bounds both:
//   1. `navTargetOf` is the pure decision - which clicks are a navigation worth a sign.
//   2. The island is driven through `_hook-harness` against a stubbed `document` and `window`, so the capture-then-bubble
//      listener pair, the pending store, the poll that ends it and the toast run for real, and the toast is fed by the
//      real `emitSavingSlow`. What this CANNOT see: the browser's own event propagation (the stub is TOLD the order -
//      capture, the page's handlers, bubble - and never shown it), CSS (the bar's crawl, the 2 px height, the safe-area
//      inset) and real tap area. Those are the browser check's job.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import common from "@/dictionaries/en/common.json";
import commonFr from "@/dictionaries/fr/common.json";
import { propsOf, renderIsland } from "@/components/__tests__/_hook-harness";
import { NavProgress, navTargetOf } from "@/components/nav-progress";
import { emitSavingSlow } from "@/lib/saving-status";

const HERE = "https://seazn.test/o/acme/c/spring?tab=teams";
const anchor = (href: string, extra: { target?: string; download?: string } = {}) => ({
  href,
  target: extra.target ?? null,
  download: extra.download ?? null,
});

describe("navTargetOf: which clicks are a navigation worth a loading sign", () => {
  it("a same-origin link to another page is a target; everything else is null", () => {
    // The target is path + search (a hash is not sent to the server).
    expect(navTargetOf(anchor("https://seazn.test/o/acme/c/spring/divisions"), HERE)).toBe("/o/acme/c/spring/divisions");
    expect(navTargetOf(anchor("https://seazn.test/o/acme/c/spring?tab=fixtures"), HERE)).toBe("/o/acme/c/spring?tab=fixtures");
    // A path-relative href resolves against the current page, as the browser does.
    expect(navTargetOf(anchor("/o/acme/settings"), HERE)).toBe("/o/acme/settings");

    const nulls: [string, ReturnType<typeof navTargetOf>][] = [
      ["a modified click (new tab)", navTargetOf(anchor("/o/acme/settings"), HERE, { button: 0, metaKey: true })],
      ["ctrl", navTargetOf(anchor("/o/acme/settings"), HERE, { ctrlKey: true })],
      ["shift", navTargetOf(anchor("/o/acme/settings"), HERE, { shiftKey: true })],
      ["alt", navTargetOf(anchor("/o/acme/settings"), HERE, { altKey: true })],
      ["a middle click", navTargetOf(anchor("/o/acme/settings"), HERE, { button: 1 })],
      ["target=_blank", navTargetOf(anchor("/o/acme/settings", { target: "_blank" }), HERE)],
      ["a download link", navTargetOf(anchor("/files/draw.pdf", { download: "" }), HERE)],
      ["the same URL", navTargetOf(anchor("https://seazn.test/o/acme/c/spring?tab=teams"), HERE)],
      ["the same URL with a hash", navTargetOf(anchor("https://seazn.test/o/acme/c/spring?tab=teams#row-3"), HERE)],
      ["a hash-only link", navTargetOf(anchor("#row-3"), HERE)],
      ["another origin", navTargetOf(anchor("https://elsewhere.test/o/acme/settings"), HERE)],
      ["mailto", navTargetOf(anchor("mailto:desk@seazn.test"), HERE)],
      // /api/ answers a file or a redirect the browser may not navigate to; a bar for it would hang to the cap and swallow
      // the re-click of an export link.
      ["an /api/ link", navTargetOf(anchor("/api/export/standings.csv"), HERE)],
    ];
    // Anti-vacuity: every row above is an assertion that ran, and none of them is a target.
    expect(nulls).toHaveLength(13);
    for (const [why, got] of nulls) expect(got, why).toBeNull();
    // The positive pair for the modifier rows: the same link, left-click, is a target.
    expect(navTargetOf(anchor("/o/acme/settings"), HERE, { button: 0 })).toBe("/o/acme/settings");
  });
});

// ---- the island, against a stubbed browser ------------------------------------------------------------------------------

type Listener = (event: FakeClick) => void;

/** The part of a click the island reads. A plain object, not a real `Event`: Node's `EventTarget` has no capture/bubble
 *  phases, and the order of the phases is exactly what the "guard wins" step turns on - so `FakeDoc.dispatch` runs them
 *  in the browser's order itself: capture listeners, then the page's own handlers, then bubble listeners. */
interface FakeClick {
  target: FakeDoc;
  button: number;
  defaultPrevented: boolean;
  preventDefault(): void;
}

interface FakeDoc {
  nextAnchor: ReturnType<typeof anchor> | null;
  cookie: string;
  body: { attrs: Record<string, string>; setAttribute(k: string, v: string): void; removeAttribute(k: string): void };
  closest: () => { href: string; getAttribute(name: string): string | null } | null;
  /** What was added and removed through `document.addEventListener`, as "click:capture" / "click:bubble". */
  listeners: { added: string[]; removed: string[] };
  /** The page's own click handlers (React's root listener, a guard): they run between capture and bubble. */
  page: Listener[];
  addEventListener(type: string, fn: Listener, capture?: boolean): void;
  removeEventListener(type: string, fn: Listener, capture?: boolean): void;
  dispatch(event: FakeClick): void;
}

function makeDoc(): FakeDoc {
  const capture = new Set<Listener>();
  const bubble = new Set<Listener>();
  const doc: FakeDoc = {
    nextAnchor: null,
    cookie: "",
    body: {
      attrs: {},
      setAttribute(k, v) {
        this.attrs[k] = v;
      },
      removeAttribute(k) {
        delete this.attrs[k];
      },
    },
    // What `event.target.closest("a[href]")` hands back in a browser: an element with a resolved `href` and attributes.
    closest: () => {
      const a = doc.nextAnchor;
      if (!a) return null;
      return { href: a.href, getAttribute: (name) => (name === "target" ? (a.target ?? null) : name === "download" ? (a.download ?? null) : null) };
    },
    listeners: { added: [], removed: [] },
    page: [],
    addEventListener(type, fn, useCapture) {
      doc.listeners.added.push(`${type}:${useCapture === true ? "capture" : "bubble"}`);
      (useCapture === true ? capture : bubble).add(fn);
    },
    removeEventListener(type, fn, useCapture) {
      doc.listeners.removed.push(`${type}:${useCapture === true ? "capture" : "bubble"}`);
      (useCapture === true ? capture : bubble).delete(fn);
    },
    dispatch(event) {
      for (const fn of [...capture]) fn(event);
      for (const fn of doc.page) fn(event);
      for (const fn of [...bubble]) fn(event);
    },
  };
  return doc;
}

interface FakeWin extends EventTarget {
  location: { href: string; pathname: string; search: string };
}

function makeWin(href: string): FakeWin {
  const win = new EventTarget() as FakeWin;
  win.location = { href: "", pathname: "", search: "" };
  setUrl(win, href);
  return win;
}

function setUrl(win: FakeWin, href: string) {
  const u = new URL(href);
  win.location.href = u.href;
  win.location.pathname = u.pathname;
  win.location.search = u.search;
}

let doc: FakeDoc;
let win: FakeWin;

/** One user click on `doc` (the stub is its own target, so `event.target.closest` finds the anchor). */
function click(a: ReturnType<typeof anchor>, init: { button?: number } = {}): FakeClick {
  doc.nextAnchor = a;
  const event: FakeClick = {
    target: doc,
    button: init.button ?? 0,
    defaultPrevented: false,
    preventDefault() {
      this.defaultPrevented = true;
    },
  };
  doc.dispatch(event);
  return event;
}

const bar = (island: ReturnType<typeof mount>) =>
  island.tree().filter((el) => propsOf(el).role === "progressbar");
const toast = (island: ReturnType<typeof mount>) =>
  island.tree().filter((el) => propsOf(el)["data-testid"] === "saving-slow-toast");

function mount() {
  return renderIsland(NavProgress, {}, undefined, { hydrate: true });
}

beforeEach(() => {
  vi.useFakeTimers();
  doc = makeDoc();
  win = makeWin(HERE);
  vi.stubGlobal("document", doc);
  vi.stubGlobal("window", win);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("NavProgress: the listener pair, the bar's lifecycle and the toast", () => {
  it("a click starts the bar, a repeat of it is swallowed, the guard wins, and a URL change or the cap ends it", () => {
    // The unsaved-changes guard: a page's own handler that holds a click. It runs after the island's capture listener and
    // before its bubble one, which is where React's root listener and a link's `onClick` sit in a browser.
    let hold = false;
    doc.page.push((e) => {
      if (hold) e.preventDefault();
    });
    const guardsAdded = doc.listeners.added.length;
    const island = mount();
    expect(island.tree().some((el) => propsOf(el)["aria-live"] === "polite"), "the live region is mounted even when empty").toBe(true);
    expect(bar(island)).toHaveLength(0);
    expect(doc.listeners.added.slice(guardsAdded).sort(), "the island adds exactly the capture and the bubble listener").toEqual(["click:bubble", "click:capture"]);

    // 1. The first click on a link to another page: no refusal, the bar is up, the body says it is busy.
    const first = click(anchor("https://seazn.test/o/acme/c/spring/divisions"));
    expect(first.defaultPrevented, "the first click is never taken").toBe(false);
    expect(bar(island)).toHaveLength(1);
    expect(propsOf(bar(island)[0]!)["aria-label"]).toBe(common["nav.loading"]);
    expect(doc.body.attrs["aria-busy"]).toBe("true");

    // 2. The second click on the SAME pending page is swallowed; a click on a DIFFERENT page is not.
    const repeat = click(anchor("https://seazn.test/o/acme/c/spring/divisions"));
    expect(repeat.defaultPrevented, "a repeat of the pending click is swallowed").toBe(true);
    const other = click(anchor("https://seazn.test/o/acme/settings"));
    expect(other.defaultPrevented, "another destination is its own navigation").toBe(false);
    expect(bar(island)).toHaveLength(1);

    // 3. The page changes: the poll sees the URL move and the bar and the busy flag go.
    setUrl(win, "https://seazn.test/o/acme/settings");
    vi.advanceTimersByTime(150);
    expect(bar(island)).toHaveLength(0);
    expect(doc.body.attrs["aria-busy"]).toBeUndefined();

    // 4. The guard wins: a click the page's handler held (defaultPrevented after bubble) is not a navigation.
    hold = true;
    const held = click(anchor("https://seazn.test/o/acme/c/spring"));
    expect(held.defaultPrevented).toBe(true);
    expect(bar(island), "a held click shows no bar").toHaveLength(0);
    // ... and it was not left half-registered: the same link, now free, still starts the bar and is not swallowed.
    hold = false;
    const free = click(anchor("https://seazn.test/o/acme/c/spring"));
    expect(free.defaultPrevented).toBe(false);
    expect(bar(island)).toHaveLength(1);

    // 5. A navigation that never lands is capped (10 s), and its link can then be clicked again. First the case where the
    //    poll has not run (a background tab throttles timers): the click itself must see the pending one has expired.
    vi.setSystemTime(Date.now() + 11_000);
    const late = click(anchor("https://seazn.test/o/acme/c/spring"));
    expect(late.defaultPrevented, "a pending one past the cap swallows nothing, even before the poll has noticed").toBe(false);
    expect(bar(island)).toHaveLength(1);
    // Then the poll: the cap alone ends the bar.
    vi.advanceTimersByTime(10_500);
    expect(bar(island)).toHaveLength(0);
    expect(doc.body.attrs["aria-busy"]).toBeUndefined();
    const again = click(anchor("https://seazn.test/o/acme/c/spring"));
    expect(again.defaultPrevented, "after the cap the link works again").toBe(false);
    expect(bar(island)).toHaveLength(1);

    // 6. Unmount takes both listeners away and leaves the body clean.
    island.unmount();
    expect(doc.listeners.removed.filter((l) => l.startsWith("click:")).sort()).toEqual(["click:bubble", "click:capture"]);
    expect(doc.body.attrs["aria-busy"]).toBeUndefined();
  });

  it("the sign reads in the visitor's language, and a click that is not a navigation shows nothing", () => {
    doc.cookie = "seazn_locale=fr";
    const island = mount();
    click(anchor("https://seazn.test/o/acme/settings"), { button: 1 });
    click(anchor("https://seazn.test/o/acme/c/spring?tab=teams#row-3"));
    click(anchor("https://elsewhere.test/"));
    // The attributes are read off the real element: a link to another window and a download are not this window's navigation.
    click(anchor("https://seazn.test/o/acme/settings", { target: "_blank" }));
    click(anchor("https://seazn.test/files/draw.pdf", { download: "" }));
    expect(bar(island), "middle click, hash-only, cross-origin, _blank and download start nothing").toHaveLength(0);
    click(anchor("https://seazn.test/o/acme/settings"));
    expect(bar(island)).toHaveLength(1);
    expect(propsOf(bar(island)[0]!)["aria-label"]).toBe(commonFr["nav.loading"]);
    expect(commonFr["nav.loading"]).not.toBe(common["nav.loading"]);
  });

  it("the saving-slow toast follows the real emitter: on while ANY write retries, off when the last settles", () => {
    const island = mount();
    expect(toast(island)).toHaveLength(0);
    emitSavingSlow(true);
    expect(toast(island)).toHaveLength(1);
    expect(island.text()).toContain(common["net.savingSlow"]);
    // A second writer starts, the first settles: the toast stays (detail.on is the aggregate).
    emitSavingSlow(true);
    emitSavingSlow(false);
    expect(toast(island), "one write is still retrying").toHaveLength(1);
    emitSavingSlow(false);
    expect(toast(island)).toHaveLength(0);
    expect(island.text()).not.toContain(common["net.savingSlow"]);
    // The live region stays mounted through all of it (a region inserted with its text announces unreliably).
    expect(island.tree().some((el) => propsOf(el)["aria-live"] === "polite")).toBe(true);
  });
});
