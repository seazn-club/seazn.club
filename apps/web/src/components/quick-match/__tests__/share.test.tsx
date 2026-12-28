// Quick match plan 2, Task 7 (spec docs/superpowers/specs/2026-11-03-quick-match-design.md §5 step 3, O3; pre-flight B7): the
// home's Share island, `QuickMatchShare`. No DOM here (vitest `environment: "node"`): the island is driven through the no-DOM
// `renderIsland` harness, its handlers called as a browser calls them. What a browser paints (the row at 320, 768 and 1280) is
// the e2e's. Show on a TV, in the same row, is tv-sheet.test.tsx's.
//
// The contract:
//   - First paint: Copy; the link itself is painted nowhere.
//   - The link is the HOME's: `routes.quickMatch(token)` on the page's own origin (`window.location.origin`, B7: no
//     x-forwarded-host trust), never the pad's device link.
//   - Copy puts that URL on the clipboard and says "Copied" only when the clipboard took it; with no clipboard (an insecure
//     page, an old browser) or a refusal, the link appears in a read-only field, focused and selected, and a later Copy that
//     works takes it away.
//   - Every element that holds the URL carries `ph-no-capture`.
//
// Expected values are typed from the spec and the dictionaries (the home is `/q/<token>` on the page's origin; the words are
// T1's keys), never read back from the island. Sport: not applicable (the island shares a path; it knows no sport).
import { Children, isValidElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { propsOf, renderIsland, textOf, walk } from "@/components/__tests__/_hook-harness";
import en from "@/dictionaries/en/ui.json";
import { routes } from "@/lib/routes";
import { CopyLinkField } from "../copy-link";
import { QuickMatchShare, type QuickMatchShareProps } from "../share";
import { QuickMatchTv } from "../tv-sheet";

const TOKEN = "qm_AbCdEfGhIjKlMnOpQrStUvWxYz0123456789-_abcde";
const ORIGIN = "https://play.seazn.example";
/** The spec's home link: `/q/<token>` on the page's own origin. Typed here, not built by the island. */
const HOME_URL = `${ORIGIN}/q/${TOKEN}`;
const NAME = "Sunday doubles, court 3";

const LABELS: QuickMatchShareProps["labels"] = {
  share: en["quickMatch.home.share"],
  copy: en["quickMatch.home.copy"],
  copied: en["quickMatch.home.copied"],
};
const PROPS: QuickMatchShareProps = { path: routes.quickMatch(TOKEN), labels: LABELS };

type Island = ReturnType<typeof renderIsland<QuickMatchShareProps>>;
/** As a hydrating browser mounts it: the server's snapshot first, then the live origin and capabilities. */
/** The island's tree with the link field, a component of its own (copy-link.tsx), opened in it. */
const withField = (node: ReactNode) =>
  walk(node).flatMap((el) => (el.type === CopyLinkField ? walk(CopyLinkField(el.props as Parameters<typeof CopyLinkField>[0])) : [el]));
const mount = (props: QuickMatchShareProps = PROPS): Island => renderIsland(QuickMatchShare, props, withField, { hydrate: true });

/** Settle the clipboard's promises: each await lands on its own macrotask turn. */
async function flush() {
  for (let i = 0; i < 20; i++) await new Promise((resolve) => setTimeout(resolve, 0));
}
const byTestId = (tree: ReactElement[], id: string) => tree.filter((el) => propsOf(el)["data-testid"] === id);
const one = (tree: ReactElement[], id: string): ReactElement => {
  const hits = byTestId(tree, id);
  expect(hits, `exactly one [data-testid=${id}]`).toHaveLength(1);
  return hits[0]!;
};
const click = (el: ReactElement) => (propsOf(el).onClick as () => unknown)();
const classOf = (el: ReactElement) => String(propsOf(el).className ?? "").split(/\s+/);
const copyOf = (i: Island) => one(i.tree(), "qm-share-copy");
const fieldOf = (i: Island) => one(i.tree(), "qm-share-url");

/** What a browser hands the island: its page origin, and the navigator capabilities each case sets. */
function browser(nav: Record<string, unknown>) {
  vi.stubGlobal("window", { location: { origin: ORIGIN } });
  vi.stubGlobal("navigator", nav);
}
const clipboardTaking = () => ({ writeText: vi.fn<(text: string) => Promise<void>>(async () => {}) });

/** A stand-in for the field's DOM node, handed to the island's ref as React does when it puts the field in the page. */
function attachField(i: Island) {
  const node = { focus: vi.fn(), select: vi.fn(), setSelectionRange: vi.fn(), value: String(propsOf(fieldOf(i)).value) };
  (propsOf(fieldOf(i)).ref as (el: unknown) => void)(node);
  return node;
}
const fieldShown = (i: Island) => byTestId(i.tree(), "qm-share-url").length > 0;

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("first paint: Copy at once", () => {
  it("the server's HTML: Copy, in the viewer's words, and the link's token nowhere (O3)", () => {
    const html = renderToStaticMarkup(<QuickMatchShare {...PROPS} />);
    expect(html).toContain('data-testid="qm-share-copy"');
    expect(html).toContain(`>${LABELS.copy}</button>`);
    expect(html).not.toContain(TOKEN);
  });
});

describe("Copy", () => {
  it("puts exactly the home URL on the clipboard and says Copied, then Copy link again; a second Copy copies again", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const clipboard = clipboardTaking();
    browser({ clipboard });
    const i = mount();
    await click(copyOf(i));
    expect(clipboard.writeText.mock.calls).toEqual([[HOME_URL]]);
    // It is the home's link, never the pad's device link.
    expect(HOME_URL).not.toMatch(/\/score\//);
    expect(textOf(copyOf(i))).toBe(LABELS.copied);
    expect(textOf(one(i.tree(), "qm-share-status")), "announced, not only shown").toBe(LABELS.copied);
    expect(fieldShown(i), "the clipboard took it: no link to select by hand").toBe(false);
    await vi.advanceTimersByTimeAsync(5000);
    expect(textOf(copyOf(i))).toBe(LABELS.copy);
    expect(textOf(one(i.tree(), "qm-share-status"))).toBe("");
    await click(copyOf(i));
    expect(clipboard.writeText.mock.calls).toEqual([[HOME_URL], [HOME_URL]]);
    expect(textOf(copyOf(i))).toBe(LABELS.copied);
  });

  it("a second Copy while 'Copied' still shows is announced again: the live region stays, its words are a NEW node per copy", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    browser({ clipboard: clipboardTaking() });
    const i = mount();
    // The region is there from first paint: a live region inserted with its words already in it is not announced.
    expect(textOf(one(i.tree(), "qm-share-status"))).toBe("");
    const words = () => {
      const nodes = Children.toArray(propsOf(one(i.tree(), "qm-share-status")).children as ReactNode).filter(isValidElement);
      expect(nodes, "the status holds its words in one node").toHaveLength(1);
      return nodes[0]!;
    };
    await click(copyOf(i));
    const first = words();
    expect(textOf(first)).toBe(LABELS.copied);
    await vi.advanceTimersByTimeAsync(500);
    expect(textOf(copyOf(i)), "inside the 2 s: the button still says Copied").toBe(LABELS.copied);
    await click(copyOf(i));
    const second = words();
    expect(textOf(second)).toBe(LABELS.copied);
    // Same words, so only a replaced node is a change a screen reader hears.
    expect(second.key, "the second copy's words are a new node").not.toBe(first.key);
    await click(copyOf(i));
    expect(new Set([first.key, second.key, words().key]).size, "and a third, a third").toBe(3);
  });

  it.each([
    ["no clipboard at all (an insecure page, an old browser)", () => ({})],
    ["a clipboard that refuses (no permission)", () => ({ clipboard: { writeText: vi.fn(async () => Promise.reject(new Error("NotAllowedError"))) } })],
  ])("%s: Copy shows the whole link in a read-only field, focused and selected, and never claims Copied; a second refusal selects it again", async (_why, nav) => {
    browser(nav());
    const i = mount();
    expect(fieldShown(i), "premise: not there before the refusal").toBe(false);
    await click(copyOf(i));
    await flush();
    expect(propsOf(fieldOf(i))).toMatchObject({ value: HOME_URL, readOnly: true, "aria-label": LABELS.share });
    const field = attachField(i);
    expect(field.focus).toHaveBeenCalledTimes(1);
    expect(field.select).toHaveBeenCalledTimes(1);
    expect(field.setSelectionRange.mock.calls).toEqual([[0, HOME_URL.length]]);
    expect(textOf(copyOf(i))).toBe(LABELS.copy);
    expect(textOf(one(i.tree(), "qm-share-status"))).toBe("");
    // A second refusal is a NEW field, so React hands it to the ref again: focused and selected again.
    const first = fieldOf(i).key;
    await click(copyOf(i));
    await flush();
    expect(fieldOf(i).key, "a new field per refusal").not.toBe(first);
  });

  it("a refusal, then a Copy the clipboard takes: Copied, and the field goes away", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const writeText = vi.fn<(text: string) => Promise<void>>(async () => {});
    writeText.mockRejectedValueOnce(new Error("NotAllowedError"));
    browser({ clipboard: { writeText } });
    const i = mount();
    await click(copyOf(i));
    expect(fieldShown(i), "premise: the first Copy was refused").toBe(true);
    await click(copyOf(i));
    expect(writeText.mock.calls).toEqual([[HOME_URL], [HOME_URL]]);
    expect(textOf(copyOf(i))).toBe(LABELS.copied);
    expect(fieldShown(i)).toBe(false);
  });
});

describe("session replay never records the link (O3)", () => {
  it("every element that holds the URL, or an ancestor, carries ph-no-capture; the only component handed it paints none", async () => {
    browser({});
    const i = mount({ ...PROPS, tv: { base: routes.quickMatchTv(TOKEN), name: NAME } });
    await click(copyOf(i)); // refused: the field is the one place the link is painted
    await flush();
    const tree = i.tree();
    const holds = (el: ReactElement) =>
      Object.entries(propsOf(el)).some(
        ([k, v]) => (k !== "children" && typeof v === "string" && v.includes(TOKEN)) || (k === "children" && typeof v === "string" && v.includes(TOKEN)),
      );
    // Every element's ancestors, found by walking the tree from its root.
    const parents = new Map<ReactElement, ReactElement | null>();
    const visit = (n: ReactNode, parent: ReactElement | null) => {
      if (Array.isArray(n)) return n.forEach((c) => visit(c, parent));
      if (!isValidElement(n)) return;
      parents.set(n as ReactElement, parent);
      visit((n.props as { children?: ReactNode }).children, n as ReactElement);
    };
    visit(tree[0], null);
    const blocked = (el: ReactElement) => {
      for (let p: ReactElement | null = el; p; p = parents.get(p) ?? null) if (classOf(p).includes("ph-no-capture")) return true;
      return false;
    };
    let checked = 0;
    const holders: string[] = [];
    for (const el of tree) {
      if (!holds(el)) continue;
      if (typeof el.type === "string") {
        checked++;
        expect(blocked(el), `<${el.type} data-testid=${String(propsOf(el)["data-testid"])}> holds the link`).toBe(true);
      } else holders.push((el.type as { name: string }).name);
    }
    expect(checked, "anti-vacuity: the field holds the link").toBeGreaterThanOrEqual(1);
    // Show on a TV is handed the doors' base, which holds the token, and paints none of it (tv-sheet.test.tsx).
    expect(holders).toEqual([QuickMatchTv.name]);
    expect(classOf(fieldOf(i))).toContain("ph-no-capture");
  });
});

describe("phone first", () => {
  it("every control is a 44px target, and the link field shrinks inside its box instead of widening the page", async () => {
    browser({});
    const i = mount();
    await click(copyOf(i)); // refused: the field shows
    await flush();
    let checked = 0;
    for (const el of [copyOf(i), fieldOf(i)]) {
      expect(classOf(el), String(propsOf(el)["data-testid"])).toContain("min-h-11");
      checked++;
    }
    expect(checked).toBe(2);
    expect(classOf(fieldOf(i))).toEqual(expect.arrayContaining(["w-full", "min-w-0"]));
    expect(classOf(one(i.tree(), "qm-share"))).toContain("min-w-0");
    expect(classOf(one(i.tree(), "qm-share-actions"))).toEqual(expect.arrayContaining(["min-w-0", "flex-wrap"]));
  });
});
