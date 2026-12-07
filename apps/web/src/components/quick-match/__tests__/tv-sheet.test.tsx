// Hall TV court screens, plan Task 10: the quick match home's "Show on a TV" (`QuickMatchTv`, and where it sits in `QuickMatchShare`). No DOM here
// (vitest `environment: "node"`): the island is driven through the no-DOM `renderIsland` harness against a FAKE SERVER that behaves as the routes do
// (a tap makes the link ON or shows the live one, a switch reads back, a regenerate retires a code and mints another, a revoked link is a 404), so
// what the sheet shows after an action is what the server said, not what the test typed. What a browser paints (the sheet at 320, 768 and 1280) is
// the screenshots' and the e2e's; the seam to the REAL routes is src/app/q/[token]/__tests__/tv-seam.test.tsx.
//
// The contract pinned here:
//   - First paint: ONE button, "Show on a TV", closed; no address, no link made (nothing is asked until the tap).
//   - The first tap asks the server once and the sheet shows its answer: the address on the page's origin in a field replay never records, the scoring
//     QR checkbox CHECKED because the server answered ON (and unchecked when it answered OFF: the island assumes nothing), the Private badge while ON.
//   - Later taps open and close the sheet without asking again; the checkbox shows the tap at once and settles on the server's answer; a refused or
//     failed request snaps back and says so; a 404 forgets the link and the next tap asks again.
//   - Regenerate and Revoke ask first (nothing is sent before the confirm); a revoked screen closes and a later tap makes a new one.
//   - One request at a time; a double tap is one request.
//   - The island refuses an answer that is not a screen (a code of the wrong shape, a missing switch) rather than paint it.
// Expected words are the dictionary's (the owner's `tvScoringQr.*` copy); expected URLs come from the route builders and the spec (`/tv/<code>`).
// Sport: not applicable (the island knows no sport).
import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { propsOf, renderIsland, textOf, walk } from "@/components/__tests__/_hook-harness";
import { PHONE_HANDOVER_QR_MAX_PX, SeaznQrImage } from "@/components/v2/seazn-qr-image";
import en from "@/dictionaries/en/ui.json";
import { t as tRuntime } from "@/lib/i18n-runtime";
import { routes } from "@/lib/routes";
import { QuickMatchShare, type QuickMatchShareProps } from "../share";
import { QuickMatchTv, type QuickMatchTvProps } from "../tv-sheet";

const TOKEN = "qm_AbCdEfGhIjKlMnOpQrStUvWxYz0123456789-_abcde";
const ORIGIN = "https://play.seazn.example";
const NAME = "Sunday doubles, court 3";
const BASE = routes.quickMatchTv(TOKEN);
const PROPS: QuickMatchTvProps = { base: BASE, name: NAME };
const SYMBOL = { src: "data:image/svg+xml;charset=utf-8,QM-TV", modules: 49 };

// ---- the fake server ---------------------------------------------------------------------------------------------------------------
type Row = { id: string; code: string; scoring_qr: boolean; revoked: boolean };
const server = vi.hoisted(() => ({
  calls: [] as { method: string; url: string; json: unknown }[],
  links: [] as { id: string; code: string; scoring_qr: boolean; revoked: boolean }[],
  n: 0,
  /** When set, the next call answers this status (a 404 is "gone"; 500 a fault). */
  failNext: null as number | null,
  /** A PATCH answers OFF whatever was asked: the sheet must show the SERVER's answer. */
  forceOff: false,
  /** The next 2xx answers this body instead of the link (a malformed answer). */
  bodyNext: null as { body: unknown } | null,
  /** Holds every answer until released: the request is "in flight". */
  gate: null as Promise<void> | null,
}));
const CODES = ["ABCD2345", "EFGH6723", "JKLM4567", "NPQR2345", "STUV6723"];
const mint = (qr: boolean): Row => {
  const row = { id: `a000000${server.n + 1}-0000-4000-8000-00000000000${server.n + 1}`, code: CODES[server.n]!, scoring_qr: qr, revoked: false };
  server.n += 1;
  server.links.push(row);
  return row;
};
const live = (): Row | undefined => server.links.find((l) => !l.revoked);
const wire = (l: Row) => ({ ok: true, data: { id: l.id, kind: "court", code: l.code, court_id: null, scoring_qr: l.scoring_qr } });
const reply = (status: number, body?: unknown) =>
  ({ ok: status < 400, status, json: async () => body }) as unknown as Response;

const fakeFetch = vi.fn(async (url: string, init?: { method?: string; body?: string }): Promise<Response> => {
  const method = init?.method ?? "GET";
  server.calls.push({ method, url, json: init?.body === undefined ? undefined : JSON.parse(init.body) });
  if (server.gate) await server.gate;
  if (server.failNext !== null) {
    const status = server.failNext;
    server.failNext = null;
    return reply(status, { ok: false });
  }
  if (server.bodyNext !== null) {
    const { body } = server.bodyNext;
    server.bodyNext = null;
    return reply(200, body);
  }
  if (method === "POST" && url === BASE) return reply(200, wire(live() ?? mint(true)));
  const regen = new RegExp(`^${BASE}/([^/]+)/regenerate$`).exec(url);
  if (method === "POST" && regen) {
    const old = live();
    if (!old || old.id !== regen[1]) return reply(404, { ok: false });
    old.revoked = true;
    return reply(201, wire(mint(old.scoring_qr)));
  }
  const one = new RegExp(`^${BASE}/([^/]+)$`).exec(url);
  if (method === "PATCH" && one) {
    const row = live();
    if (!row || row.id !== one[1]) return reply(404, { ok: false });
    row.scoring_qr = server.forceOff ? false : (JSON.parse(init!.body!) as { scoring_qr: boolean }).scoring_qr;
    return reply(200, wire(row));
  }
  if (method === "DELETE" && one) {
    const row = server.links.find((l) => l.id === one[1]);
    if (row) row.revoked = true;
    return reply(204);
  }
  throw new Error(`unexpected call ${method} ${url}`);
});

const seaznQr = vi.hoisted(() => ({ renderSeaznQr: vi.fn<(text: string) => Promise<{ src: string; modules: number }>>() }));
vi.mock("@/lib/seazn-qr", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/seazn-qr")>()),
  renderSeaznQr: seaznQr.renderSeaznQr,
}));
beforeAll(async () => {
  expect((await import("@/lib/seazn-qr")).renderSeaznQr, "the double, for a lone import").toBe(seaznQr.renderSeaznQr);
});

// ---- the island --------------------------------------------------------------------------------------------------------------------
type Island = ReturnType<typeof renderIsland<QuickMatchTvProps>>;
/** `doc` stands in for `document`; it always has a `getElementById` (every browser's does; the island focuses through it), answering null. */
function browser(nav: Record<string, unknown> = {}, doc: Record<string, unknown> = { getElementById: () => null }) {
  vi.stubGlobal("window", { location: { origin: ORIGIN } });
  vi.stubGlobal("navigator", nav);
  vi.stubGlobal("document", doc);
}
const mount = (): Island => renderIsland(QuickMatchTv, PROPS, undefined, { hydrate: true });

async function flush() {
  for (let i = 0; i < 20; i++) await new Promise((resolve) => setTimeout(resolve, 0));
}
const byId = (tree: ReactElement[], id: string) => tree.filter((el) => propsOf(el)["data-testid"] === id);
const one = (i: Island, id: string): ReactElement => {
  const hits = byId(i.tree(), id);
  expect(hits, `exactly one [data-testid=${id}]`).toHaveLength(1);
  return hits[0]!;
};
const has = (i: Island, id: string) => byId(i.tree(), id).length > 0;
const click = (el: ReactElement) => (propsOf(el).onClick as () => unknown)();
const classOf = (el: ReactElement) => String(propsOf(el).className ?? "").split(/\s+/);
const calls = (method: string) => server.calls.filter((c) => c.method === method);
const tick = (i: Island, on: boolean) =>
  (propsOf(one(i, "qm-tv-scoring")).onChange as (e: { currentTarget: { checked: boolean } }) => unknown)({ currentTarget: { checked: on } });
const checked = (i: Island) => propsOf(one(i, "qm-tv-scoring")).checked;
const fieldValue = (i: Island) => String(propsOf(one(i, "qm-tv-url")).value);
/** Tap Show on a TV and let the server answer. */
async function open(i: Island) {
  click(one(i, "qm-tv-toggle"));
  await flush();
}

beforeEach(() => {
  server.calls.length = 0;
  server.links.length = 0;
  server.n = 0;
  server.failNext = null;
  server.forceOff = false;
  server.bodyNext = null;
  server.gate = null;
  fakeFetch.mockClear();
  seaznQr.renderSeaznQr.mockReset();
  seaznQr.renderSeaznQr.mockImplementation(async () => SYMBOL);
  vi.stubGlobal("fetch", fakeFetch);
});
afterEach(async () => {
  vi.useRealTimers();
  await flush();
  vi.unstubAllGlobals();
});

describe("first paint", () => {
  it("the server's HTML: the one button, closed, in the viewer's words; no address, no sheet, nothing asked of the server", () => {
    const html = renderToStaticMarkup(<QuickMatchTv {...PROPS} />);
    const tag = /<button[^>]*data-testid="qm-tv-toggle"[^>]*>/.exec(html)?.[0] ?? "";
    expect(tag, "the toggle is on first paint").not.toBe("");
    expect(tag).toContain('aria-expanded="false"');
    expect(html).toContain(en["tvScreens.create"]);
    expect(en["tvScreens.create"], "the owner's name for it").toBe("Show on a TV");
    for (const absent of ["qm-tv-sheet", "qm-tv-panel", "qm-tv-url", "qm-tv-scoring", "qm-tv-private"]) {
      expect(html, absent).not.toContain(`data-testid="${absent}"`);
    }
    expect(html, "the token is not painted by this island").not.toContain(TOKEN);
    expect(fakeFetch, "nothing is made until the tap").not.toHaveBeenCalled();
  });

  it("hydrated and untouched: still nothing asked, the toggle closed", () => {
    browser();
    const i = mount();
    expect(propsOf(one(i, "qm-tv-toggle"))["aria-expanded"]).toBe(false);
    expect(has(i, "qm-tv-sheet")).toBe(false);
    expect(server.calls).toHaveLength(0);
  });
});

describe("the first tap makes the screen; the sheet shows what the server answered", () => {
  it("one POST to the doors' base; the address on the page's origin in a field replay never records; the checkbox CHECKED and the Private badge up (the server answered ON)", async () => {
    browser();
    const i = mount();
    await open(i);
    expect(server.calls).toEqual([{ method: "POST", url: BASE, json: undefined }]);
    expect(propsOf(one(i, "qm-tv-toggle"))["aria-expanded"]).toBe(true);
    expect(fieldValue(i), "the address, on the page's own origin").toBe(`${ORIGIN}/tv/${CODES[0]}`);
    expect(classOf(one(i, "qm-tv-url"))).toContain("ph-no-capture");
    expect(propsOf(one(i, "qm-tv-url")).readOnly).toBe(true);
    expect(checked(i), "ON by default: the box is ticked").toBe(true);
    expect(propsOf(one(i, "qm-tv-scoring")).type).toBe("checkbox");
    expect(textOf(one(i, "qm-tv-private")), "the owner's badge").toBe("Private: anyone with this screen can score");
    // The owner's label and help, verbatim, from the shared keys.
    const sheet = walk(one(i, "qm-tv-sheet"));
    const words = sheet.map((el) => (typeof propsOf(el).children === "string" ? (propsOf(el).children as string) : "")).join("|");
    expect(words).toContain("Score from a phone by scanning the QR");
    expect(words).toContain("The TV shows a QR code. Anyone who can see the screen can scan it and score this match. Untick to show the score only.");
    // The address as it is typed on a TV, the code set apart.
    expect(textOf(one(i, "qm-tv-text")).replace(/\s+/g, "")).toBe(`play.seazn.example/tv/${CODES[0]}`);
  });

  it("every element that paints the address or its picture carries ph-no-capture, the QR is drawn sensitive, Open is a new tab on the SCREEN's address", async () => {
    browser();
    const i = mount();
    await open(i);
    for (const id of ["qm-tv-url", "qm-tv-text", "qm-tv-open", "qm-tv-panel"]) expect(classOf(one(i, id)), id).toContain("ph-no-capture");
    const open_ = propsOf(one(i, "qm-tv-open"));
    expect(open_.href).toBe(`${ORIGIN}/tv/${CODES[0]}`);
    expect(open_.target).toBe("_blank");
    expect(String(open_.rel)).toContain("noopener");
    expect(open_["aria-label"]).toBe(tRuntime(en, "tvScreens.openAria", { name: NAME }));
    click(one(i, "qm-tv-qr-toggle"));
    await flush();
    expect(classOf(one(i, "qm-tv-qr"))).toContain("ph-no-capture");
    const image = walk(one(i, "qm-tv-qr")).find((el) => el.type === SeaznQrImage)!;
    expect(propsOf(image).sensitive).toBe(true);
    expect(propsOf(image).maxSize).toBe(PHONE_HANDOVER_QR_MAX_PX);
    expect(seaznQr.renderSeaznQr).toHaveBeenCalledTimes(1);
    expect(seaznQr.renderSeaznQr, "the QR carries the screen's address, never a score link").toHaveBeenCalledWith(`${ORIGIN}/tv/${CODES[0]}`);
  });

  it("the island assumes nothing about the switch: a link the server holds OFF is shown unchecked with no badge", async () => {
    browser();
    mint(false);
    const i = mount();
    await open(i);
    expect(fieldValue(i)).toBe(`${ORIGIN}/tv/${CODES[0]}`);
    expect(checked(i)).toBe(false);
    expect(has(i, "qm-tv-private")).toBe(false);
  });

  it("later taps only open and close the sheet: still one POST after open, close, open; a double tap before the answer is one request", async () => {
    browser();
    const i = mount();
    server.gate = new Promise<void>((resolve) => setTimeout(resolve, 5));
    click(one(i, "qm-tv-toggle"));
    click(one(i, "qm-tv-toggle"));
    await flush();
    server.gate = null;
    expect(calls("POST"), "a double tap before the answer").toHaveLength(1);
    // The second tap of the pair CLOSED the sheet (it was open), which is a tap like any other: open it again to read.
    if (!has(i, "qm-tv-sheet")) click(one(i, "qm-tv-toggle"));
    expect(has(i, "qm-tv-sheet")).toBe(true);
    click(one(i, "qm-tv-toggle"));
    expect(has(i, "qm-tv-sheet"), "closed").toBe(false);
    click(one(i, "qm-tv-toggle"));
    expect(has(i, "qm-tv-sheet"), "open again, the link already known").toBe(true);
    expect(calls("POST"), "no second ask").toHaveLength(1);
    expect(server.links).toHaveLength(1);
  });

  it("a failed first tap says so and makes nothing; the next tap tries again", async () => {
    browser();
    const i = mount();
    server.failNext = 500;
    await open(i);
    expect(textOf(one(i, "qm-tv-error"))).toBe(en["tvScreens.error"]);
    expect(has(i, "qm-tv-url"), "no link, no address").toBe(false);
    click(one(i, "qm-tv-toggle")); // close
    await open(i); // open again: asks again
    expect(calls("POST")).toHaveLength(2);
    expect(has(i, "qm-tv-error"), "the retry worked").toBe(false);
    expect(fieldValue(i)).toBe(`${ORIGIN}/tv/${CODES[0]}`);
  });

  it("an answer that is not a screen is a failure, never painted: a code of the wrong shape, a missing switch, no data", async () => {
    browser();
    let refusals = 0;
    for (const bad of [
      { ok: true, data: { id: "x", code: "abc", scoring_qr: true } },
      { ok: true, data: { id: "x", code: "ABCD2345" } },
      { ok: true, data: { id: 7, code: "ABCD2345", scoring_qr: true } },
      { ok: true },
      null,
    ]) {
      const i = mount();
      server.bodyNext = { body: bad };
      await open(i);
      expect(has(i, "qm-tv-url"), JSON.stringify(bad)).toBe(false);
      expect(has(i, "qm-tv-error"), JSON.stringify(bad)).toBe(true);
      refusals += 1;
    }
    expect(refusals).toBe(5);
  });
});

describe("the scoring QR checkbox", () => {
  it("untick patches THIS link with scoring_qr false and takes the badge away; tick patches true and brings it back", async () => {
    browser();
    const i = mount();
    await open(i);
    const id = server.links[0]!.id;
    tick(i, false);
    await flush();
    expect(calls("PATCH")).toEqual([{ method: "PATCH", url: routes.quickMatchTvLink(TOKEN, id), json: { scoring_qr: false } }]);
    expect(checked(i)).toBe(false);
    expect(has(i, "qm-tv-private")).toBe(false);
    tick(i, true);
    await flush();
    expect(calls("PATCH").map((c) => c.json)).toEqual([{ scoring_qr: false }, { scoring_qr: true }]);
    expect(checked(i)).toBe(true);
    expect(has(i, "qm-tv-private")).toBe(true);
    expect(server.links[0]!.scoring_qr, "the server's row, not the island's guess").toBe(true);
  });

  it("the tap shows at once, and every control waits for the one request that is out", async () => {
    browser();
    const i = mount();
    await open(i);
    server.gate = new Promise<void>((resolve) => setTimeout(resolve, 5));
    tick(i, false);
    expect(checked(i), "shown as tapped before the server answers").toBe(false);
    // The checkbox holds keyboard focus through its own request (review m2): it SAYS it is waiting, and is never `disabled` (a disabled
    // control drops focus). The other two have no focus to keep and are disabled outright.
    expect(propsOf(one(i, "qm-tv-scoring"))["aria-disabled"], "the checkbox says it is waiting").toBe(true);
    expect(propsOf(one(i, "qm-tv-scoring")).disabled, "and keeps its focus").toBeFalsy();
    expect(["qm-tv-regenerate", "qm-tv-revoke"].map((id) => propsOf(one(i, id)).disabled), "the others wait").toEqual([true, true]);
    await flush();
    server.gate = null;
    expect(propsOf(one(i, "qm-tv-scoring"))["aria-disabled"], "settled").toBeFalsy();
    expect(["qm-tv-regenerate", "qm-tv-revoke"].map((id) => propsOf(one(i, id)).disabled)).toEqual([false, false]);
    expect(calls("PATCH"), "one request").toHaveLength(1);
  });

  it("a second tap that beats the disabled attribute is not sent: the guard is the ref, one request is out at a time (switch, then Regenerate's confirm)", async () => {
    browser();
    const i = mount();
    await open(i);
    server.gate = new Promise<void>((resolve) => setTimeout(resolve, 5));
    tick(i, false);
    tick(i, true); // a second tap before the answer: the checkbox is disabled in a browser, but a tap can beat state
    click(one(i, "qm-tv-regenerate"));
    await flush();
    server.gate = null;
    expect(calls("PATCH"), "the second tick was never sent").toHaveLength(1);
    expect(calls("PATCH")[0]!.json).toEqual({ scoring_qr: false });
    // The same for the confirm button: two taps on Yes is one regenerate.
    click(one(i, "qm-tv-regenerate"));
    server.gate = new Promise<void>((resolve) => setTimeout(resolve, 5));
    const yes = one(i, "qm-tv-confirm-yes");
    click(yes);
    click(yes);
    await flush();
    server.gate = null;
    expect(calls("POST").filter((c) => c.url.endsWith("/regenerate")), "one regenerate for two taps").toHaveLength(1);
    expect(server.links.filter((l) => !l.revoked), "one live link").toHaveLength(1);
  });

  it("shows what the SERVER holds: a tick the server answers OFF to is not shown as ticked", async () => {
    browser();
    mint(false);
    const i = mount();
    await open(i);
    server.forceOff = true;
    tick(i, true);
    await flush();
    expect(checked(i)).toBe(false);
    expect(has(i, "qm-tv-private")).toBe(false);
  });

  it("a failed switch snaps back to what the server holds and says so; a 404 (the link is gone) forgets it, and the next tap asks again", async () => {
    browser();
    const i = mount();
    await open(i);
    server.failNext = 500;
    tick(i, false);
    await flush();
    expect(checked(i), "a failed untick is not kept").toBe(true);
    expect(has(i, "qm-tv-private")).toBe(true);
    expect(textOf(one(i, "qm-tv-error"))).toBe(en["tvScreens.error"]);
    // The link vanishes server-side (the sweep, another phone's Revoke): the 404 forgets it here.
    server.links[0]!.revoked = true;
    tick(i, false);
    await flush();
    expect(has(i, "qm-tv-url"), "the stale link is gone from the sheet").toBe(false);
    expect(has(i, "qm-tv-error")).toBe(true);
    click(one(i, "qm-tv-toggle")); // close
    await open(i); // open: a new ask
    expect(calls("POST")).toHaveLength(2);
    expect(fieldValue(i), "a new link, a new code").toBe(`${ORIGIN}/tv/${CODES[1]}`);
  });
});

describe("Regenerate and Revoke", () => {
  it("each asks first: nothing is sent before the confirm, Keep it cancels, and the question is an on-screen alert (never a native dialog)", async () => {
    browser();
    const i = mount();
    await open(i);
    for (const [door, words] of [["regenerate", en["tvScreens.regenerate.warn"]], ["revoke", en["tvScreens.revoke.warn"]]] as const) {
      click(one(i, `qm-tv-${door}`));
      expect(textOf(one(i, "qm-tv-confirm"))).toContain(words);
      expect(propsOf(walk(one(i, "qm-tv-confirm")).find((el) => el.type === "p")!).role).toBe("alert");
      expect(server.calls.filter((c) => c.method !== "POST")).toHaveLength(0);
      click(one(i, "qm-tv-confirm-keep"));
      expect(has(i, "qm-tv-confirm")).toBe(false);
    }
    expect(server.calls, "nothing was sent but the first tap").toHaveLength(1);
  });

  it("Regenerate posts THIS link's regenerate, shows the NEW code with the switch kept, closes an open QR (no stale picture), and a second regenerate works on the new link", async () => {
    browser();
    const i = mount();
    await open(i);
    tick(i, false);
    await flush();
    click(one(i, "qm-tv-qr-toggle"));
    await flush();
    expect(has(i, "qm-tv-qr")).toBe(true);
    const first = server.links[0]!;
    click(one(i, "qm-tv-regenerate"));
    click(one(i, "qm-tv-confirm-yes"));
    await flush();
    expect(calls("POST").at(-1)).toEqual({ method: "POST", url: routes.quickMatchTvRegenerate(TOKEN, first.id), json: undefined });
    expect(fieldValue(i)).toBe(`${ORIGIN}/tv/${CODES[1]}`);
    expect(checked(i), "the switch the guest left is kept").toBe(false);
    expect(has(i, "qm-tv-qr"), "the old code's picture is closed").toBe(false);
    click(one(i, "qm-tv-regenerate"));
    click(one(i, "qm-tv-confirm-yes"));
    await flush();
    expect(calls("POST").at(-1)!.url).toBe(routes.quickMatchTvRegenerate(TOKEN, server.links[1]!.id));
    expect(fieldValue(i)).toBe(`${ORIGIN}/tv/${CODES[2]}`);
    expect(server.links.filter((l) => !l.revoked)).toHaveLength(1);
  });

  it("Revoke deletes THIS link, closes the sheet and forgets the screen; a later tap makes a NEW one under a new code (ON again)", async () => {
    browser();
    const i = mount();
    await open(i);
    tick(i, false);
    await flush();
    const first = server.links[0]!;
    click(one(i, "qm-tv-revoke"));
    click(one(i, "qm-tv-confirm-yes"));
    await flush();
    expect(calls("DELETE")).toEqual([{ method: "DELETE", url: routes.quickMatchTvLink(TOKEN, first.id), json: undefined }]);
    expect(has(i, "qm-tv-sheet")).toBe(false);
    expect(propsOf(one(i, "qm-tv-toggle"))["aria-expanded"]).toBe(false);
    await open(i);
    expect(calls("POST").filter((c) => c.url === BASE), "the tap after Revoke asks again").toHaveLength(2);
    expect(fieldValue(i)).toBe(`${ORIGIN}/tv/${CODES[1]}`);
    expect(checked(i), "a new link is ON").toBe(true);
  });
});

// Task 10 review m2 and m3: a keyboard user is never dropped on the page's body by the sheet, and the toggle never points at a panel that
// is not drawn. No DOM here, so focus is read off a fake `document.getElementById`: each id it is asked for gets its own node, whose
// `focus` is recorded, and the ids are the ones the island put on its own controls.
describe("keyboard focus and the panel the toggle controls (review m2, m3)", () => {
  /** A fake document whose every element records its own focus. */
  function focusRecorder() {
    const nodes = new Map<string, { focus: ReturnType<typeof vi.fn> }>();
    const doc = { getElementById: (id: string) => nodes.get(id) ?? nodes.set(id, { focus: vi.fn() }).get(id)! };
    /** The ids focused so far, in order. */
    const focused = () =>
      [...nodes.entries()].flatMap(([id, n]) => n.focus.mock.invocationCallOrder.map((at) => ({ id, at }))).sort((a, b) => a.at - b.at).map((f) => f.id);
    return { doc, focused };
  }
  const idOf = (i: Island, testId: string) => String(propsOf(one(i, testId)).id);

  it("PREMISE: the toggle, Regenerate and Revoke each carry their own id for focus to come back to", async () => {
    browser();
    const i = mount();
    await open(i);
    const ids = ["qm-tv-toggle", "qm-tv-regenerate", "qm-tv-revoke"].map((t) => idOf(i, t));
    expect(ids.every((id) => id !== "undefined" && id !== ""), "every one has an id").toBe(true);
    expect(new Set(ids).size, "three different ids").toBe(3);
  });

  it("after Revoke the sheet is gone and focus is back on Show on a TV; nothing else was focused", async () => {
    const rec = focusRecorder();
    browser({}, rec.doc);
    const i = mount();
    await open(i);
    click(one(i, "qm-tv-revoke"));
    click(one(i, "qm-tv-confirm-yes"));
    await flush();
    expect(has(i, "qm-tv-sheet"), "premise: revoked, the sheet closed").toBe(false);
    expect(rec.focused()).toEqual([idOf(i, "qm-tv-toggle")]);
  });

  it("the question closes back onto the button that opened it: Keep it on Regenerate or Revoke, and a Regenerate that went through", async () => {
    const rec = focusRecorder();
    browser({}, rec.doc);
    const i = mount();
    await open(i);
    click(one(i, "qm-tv-regenerate"));
    click(one(i, "qm-tv-confirm-keep"));
    await flush();
    click(one(i, "qm-tv-revoke"));
    click(one(i, "qm-tv-confirm-keep"));
    await flush();
    click(one(i, "qm-tv-regenerate"));
    click(one(i, "qm-tv-confirm-yes"));
    await flush();
    expect(fieldValue(i), "premise: the regenerate went through").toBe(`${ORIGIN}/tv/${CODES[1]}`);
    expect(rec.focused()).toEqual([idOf(i, "qm-tv-regenerate"), idOf(i, "qm-tv-revoke"), idOf(i, "qm-tv-regenerate")]);
  });

  it("a request out keeps focus where it is: the confirm's Yes says it is waiting and is never disabled; a failed Revoke closes the question back onto Revoke", async () => {
    const rec = focusRecorder();
    browser({}, rec.doc);
    const i = mount();
    await open(i);
    click(one(i, "qm-tv-revoke"));
    server.gate = new Promise<void>((resolve) => setTimeout(resolve, 5));
    server.failNext = 500;
    click(one(i, "qm-tv-confirm-yes"));
    expect(propsOf(one(i, "qm-tv-confirm-yes"))["aria-disabled"], "Yes says it is waiting").toBe(true);
    expect(propsOf(one(i, "qm-tv-confirm-yes")).disabled, "and keeps its focus").toBeFalsy();
    await flush();
    server.gate = null;
    expect(has(i, "qm-tv-sheet"), "premise: the revoke failed, the screen is kept").toBe(true);
    expect(rec.focused()).toEqual([idOf(i, "qm-tv-revoke")]);
  });

  it("a 404 that forgets the screen sends focus to Show on a TV (the control it was on is gone)", async () => {
    const rec = focusRecorder();
    browser({}, rec.doc);
    const i = mount();
    await open(i);
    server.links[0]!.revoked = true;
    tick(i, false);
    await flush();
    expect(has(i, "qm-tv-url"), "premise: the screen is forgotten").toBe(false);
    expect(rec.focused()).toEqual([idOf(i, "qm-tv-toggle")]);
  });

  it("a tick that goes through moves focus nowhere (the checkbox keeps it)", async () => {
    const rec = focusRecorder();
    browser({}, rec.doc);
    const i = mount();
    await open(i);
    tick(i, false);
    await flush();
    expect(checked(i), "premise: the untick went through").toBe(false);
    expect(rec.focused()).toEqual([]);
  });

  it("aria-controls names the panel only while it is drawn: not while the first tap is out, the panel's own id once it is, none when closed", async () => {
    browser();
    const i = mount();
    server.gate = new Promise<void>((resolve) => setTimeout(resolve, 5));
    click(one(i, "qm-tv-toggle"));
    expect(propsOf(one(i, "qm-tv-toggle"))["aria-expanded"], "premise: open").toBe(true);
    expect(has(i, "qm-tv-panel"), "premise: nothing drawn yet").toBe(false);
    expect(propsOf(one(i, "qm-tv-toggle"))["aria-controls"], "no id that is not in the page").toBeUndefined();
    await flush();
    server.gate = null;
    expect(propsOf(one(i, "qm-tv-toggle"))["aria-controls"], "the drawn panel's own id").toBe(propsOf(one(i, "qm-tv-panel")).id);
    click(one(i, "qm-tv-toggle"));
    expect(propsOf(one(i, "qm-tv-toggle"))["aria-controls"], "closed").toBeUndefined();
    // A failed first tap draws the panel with its error: the toggle names it.
    const j = mount();
    server.failNext = 500;
    await open(j);
    expect(has(j, "qm-tv-error")).toBe(true);
    expect(propsOf(one(j, "qm-tv-toggle"))["aria-controls"]).toBe(propsOf(one(j, "qm-tv-panel")).id);
  });
});

describe("Copy", () => {
  it("says Link copied only when the clipboard took the address; with no clipboard it selects the field instead", async () => {
    const writeText = vi.fn(async (url: string) => void url);
    browser({ clipboard: { writeText } });
    const i = mount();
    await open(i);
    click(one(i, "qm-tv-copy"));
    await flush();
    expect(writeText).toHaveBeenCalledWith(`${ORIGIN}/tv/${CODES[0]}`);
    expect(textOf(one(i, "qm-tv-copy"))).toBe(en["tvScreens.copied"]);

    const node = { focus: vi.fn(), select: vi.fn(), setSelectionRange: vi.fn() };
    browser({}, { getElementById: () => node });
    const j = mount();
    await open(j);
    click(one(j, "qm-tv-copy"));
    await flush();
    expect(textOf(one(j, "qm-tv-copy")), "no clipboard: not claimed").toBe(en["tvScreens.copy"]);
    expect(node.select).toHaveBeenCalled();
  });
});

describe("Copy's confirmation expires", () => {
  it("Link copied goes back to Copy link two seconds after the last copy, and a second copy re-arms it", async () => {
    vi.useFakeTimers();
    try {
      browser({ clipboard: { writeText: vi.fn(async (url: string) => void url) } });
      const i = mount();
      click(one(i, "qm-tv-toggle"));
      await vi.advanceTimersByTimeAsync(10);
      click(one(i, "qm-tv-copy"));
      await vi.advanceTimersByTimeAsync(10);
      expect(textOf(one(i, "qm-tv-copy"))).toBe(en["tvScreens.copied"]);
      await vi.advanceTimersByTimeAsync(1500);
      click(one(i, "qm-tv-copy")); // a second copy before the first expired: the clock restarts
      await vi.advanceTimersByTimeAsync(1500);
      expect(textOf(one(i, "qm-tv-copy")), "3 s after the first copy but 1.5 s after the last").toBe(en["tvScreens.copied"]);
      await vi.advanceTimersByTimeAsync(600);
      expect(textOf(one(i, "qm-tv-copy"))).toBe(en["tvScreens.copy"]);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("where it sits: beside Show QR in Share's row", () => {
  const LABELS: QuickMatchShareProps["labels"] = { share: "Share link", copy: "Copy link", copied: "Copied", qrAlt: "QR", showQr: "Show QR", shareNative: "Join" };
  it("with `tv` the row ends with Show on a TV after Show QR; without it the row is exactly what it was (no TV control at all)", () => {
    const withTv = renderToStaticMarkup(<QuickMatchShare path={routes.quickMatch(TOKEN)} title={NAME} labels={LABELS} tv={PROPS} />);
    const without = renderToStaticMarkup(<QuickMatchShare path={routes.quickMatch(TOKEN)} title={NAME} labels={LABELS} />);
    const order = (html: string) => [...html.matchAll(/data-testid="(qm-share-copy|qm-share-toggle|qm-tv-toggle)"/g)].map((m) => m[1]);
    expect(order(withTv)).toEqual(["qm-share-copy", "qm-share-toggle", "qm-tv-toggle"]);
    expect(order(without)).toEqual(["qm-share-copy", "qm-share-toggle"]);
    expect(without).not.toContain("qm-tv-");
    expect(withTv.split(TOKEN).length - 1, "the token is still in the field alone: the island paints no address of its own").toBe(1);
  });
});
