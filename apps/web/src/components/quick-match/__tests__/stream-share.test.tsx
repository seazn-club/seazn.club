// Quick match streaming, the watch link (spec docs/superpowers/specs/2026-12-27-quick-match-streaming-design.md §12): "Share video" on the camera card. It
// hands on `/watch/<code>` by the phone's share sheet, or copies it where there is none. No DOM here: the island is driven through the
// no-DOM `renderIsland` harness, its button called as a browser calls it. Which steps draw it is stream-card.test.tsx's.
//
// Expected words are the English dictionary's, typed here. Sport: not applicable (a link).
import type { ReactElement, ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { propsOf, renderIsland, textOf, walk } from "@/components/__tests__/_hook-harness";
import { CopyLinkField } from "../copy-link";
import { QuickMatchStreamShare } from "../stream-share";

const CODE = "Ab3-_xYz0123456789QrSt";
const ORIGIN = "https://play.seazn.example";
const LINK = `${ORIGIN}/watch/${CODE}`;

function browser(nav: Record<string, unknown>) {
  vi.stubGlobal("window", { location: { origin: ORIGIN } });
  vi.stubGlobal("navigator", nav);
}
const taking = () => ({ writeText: vi.fn<(text: string) => Promise<void>>(async () => {}) });
const refusing = (name: string) => vi.fn(async () => Promise.reject(Object.assign(new Error(LINK), { name })));
/** The island's tree with the link field, a component of its own (copy-link.tsx), opened in it. */
const withField = (node: ReactNode) =>
  walk(node).flatMap((el) => (el.type === CopyLinkField ? walk(CopyLinkField(el.props as Parameters<typeof CopyLinkField>[0])) : [el]));
const mount = () => renderIsland(QuickMatchStreamShare, { path: `/watch/${CODE}` }, withField, { hydrate: true });
type Island = ReturnType<typeof mount>;
const find = (i: Island, id: string): ReactElement | undefined => i.tree().find((el) => propsOf(el)["data-testid"] === id);
const label = (i: Island) => textOf(find(i, "qm-stream-share"));
const heard = (i: Island) => textOf(find(i, "qm-stream-share-status"));
async function tap(i: Island) {
  (propsOf(find(i, "qm-stream-share")!).onClick as () => void)();
  for (let n = 0; n < 20; n++) await Promise.resolve();
}
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("says what it shares, and that whoever gets it can only watch; the link itself is not painted", () => {
  const html = renderToStaticMarkup(<QuickMatchStreamShare path={`/watch/${CODE}`} />);
  expect(html).toContain("Share video</button>");
  expect(html.replace(/&#x27;/g, "'")).toContain("People with this link can only watch. They can't score.");
  expect(html).not.toContain(CODE);
});

describe("where the phone has a share sheet", () => {
  it("opens it with the link on this page's own origin and a title that names nobody; nothing is copied", async () => {
    const [share, clipboard] = [vi.fn(async () => {}), taking()];
    browser({ share, clipboard });
    const i = mount();
    await tap(i);
    expect(share.mock.calls).toEqual([[{ title: "Watch this match on Seazn Sports", url: LINK }]]);
    expect(clipboard.writeText).not.toHaveBeenCalled();
    expect([label(i), heard(i)]).toEqual(["Share video", ""]);
  });

  it("closed without sharing, or tapped twice, nothing happens behind it; one that does not work copies instead (counted)", async () => {
    let checked = 0;
    for (const [name, copies] of [["AbortError", 0], ["InvalidStateError", 0], ["NotAllowedError", 1], ["TypeError", 1]] as const) {
      const clipboard = taking();
      browser({ share: refusing(name), clipboard });
      const i = mount();
      await tap(i);
      expect(clipboard.writeText.mock.calls, name).toEqual(Array(copies).fill([LINK]));
      expect(label(i), name).toBe(copies ? "Link copied" : "Share video");
      checked++;
    }
    expect(checked).toBe(4);
  });
});

describe("where there is none", () => {
  it("copies the link and says so, on the button and aloud, then reads as before", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const clipboard = taking();
    browser({ clipboard });
    const i = mount();
    await tap(i);
    expect(clipboard.writeText.mock.calls).toEqual([[LINK]]);
    expect([label(i), heard(i)]).toEqual(["Link copied", "Link copied"]);
    await vi.advanceTimersByTimeAsync(5_000);
    expect([label(i), heard(i)]).toEqual(["Share video", ""]);
  });

  it("with no clipboard either, the link appears to copy by hand, kept out of a session recording", async () => {
    browser({});
    const i = mount();
    expect(find(i, "qm-stream-share-url"), "PREMISE: not there before").toBeUndefined();
    await tap(i);
    const field = propsOf(find(i, "qm-stream-share-url")!);
    expect([field.value, field.readOnly, field["aria-label"]]).toEqual([LINK, true, "Video link"]);
    expect(String(field.className).split(" ")).toContain("ph-no-capture");
    expect(label(i), "it never claims a copy").toBe("Share video");
  });
});
