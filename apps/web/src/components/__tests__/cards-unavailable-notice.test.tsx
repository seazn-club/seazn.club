// The REAL card-read notice (plan-limits C6 point 3, review M6): page-cards-unavailable.test.tsx stubs this component with a marker to
// prove which one the page chose, so nothing yet ran the component itself.
//
// vitest runs `environment: "node"`, so there is no DOM to click. Two things are checked as far as that allows:
//  - the MARKUP, rendered through react-dom/server: the test ids, `role="alert"` (a screen reader announces the failure), exactly one
//    control (the notice carries no Add card button: an empty list would read as "no card on file"), and the sentence and the button label
//    in all four languages, taken from the dictionary files on disk;
//  - the WIRING: the component function is called directly with its three hooks stubbed (`useMsg`, `useRouter`, `useTransition`), the
//    button is found in the element tree it returns, and its own `onClick` is invoked: Try again must ask the router to re-read the page,
//    inside the transition (so the button is disabled while the read is under way), and must not do anything else.
// Another sport: N/A, the notice has no sport input.
import { readFileSync } from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import type { ReactElement, ReactNode } from "react";
import { LOCALES, type Locale } from "@/lib/i18n-constants";

const seam = vi.hoisted(() => ({
  locale: "en",
  pending: false,
  refresh: (() => {}) as () => void,
  inTransition: 0,
}));

const dictOf = (locale: string): Record<string, string> =>
  JSON.parse(readFileSync(path.join(__dirname, "..", "..", "dictionaries", locale, "ui.json"), "utf8"));

vi.mock("react", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react")>();
  return {
    ...actual,
    default: actual,
    useTransition: () => [seam.pending, (cb: () => void) => { seam.inTransition++; try { cb(); } finally { seam.inTransition--; } }] as const,
  };
});
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: seam.refresh }) }));
vi.mock("@/components/i18n/dict-provider", () => ({ useMsg: () => (key: string) => dictOf(seam.locale)[key] ?? `MISSING:${key}` }));
// Importing billing-manage pulls the Stripe browser modules and the confirm provider in; none of them is read by this component.
vi.mock("@/lib/stripe-browser", () => ({ stripeAppearance: {}, stripePromise: null }));
vi.mock("@/components/ui/confirm-provider", () => ({ useConfirm: () => async () => true }));

import { CardsUnavailableNotice } from "@/components/billing-manage";

const unescape = (s: string) => s.replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");

/** Depth-first search of the element tree the component returned, for the element carrying `data-testid`. */
function findByTestId(node: ReactNode, id: string): ReactElement<Record<string, unknown>> | null {
  if (!node || typeof node !== "object") return null;
  if (Array.isArray(node)) {
    for (const n of node) {
      const hit = findByTestId(n, id);
      if (hit) return hit;
    }
    return null;
  }
  const el = node as ReactElement<Record<string, unknown>>;
  if (el.props?.["data-testid"] === id) return el;
  return findByTestId(el.props?.children as ReactNode, id);
}

const refreshedInTransition: boolean[] = [];

beforeEach(() => {
  seam.locale = "en";
  seam.pending = false;
  seam.inTransition = 0;
  seam.refresh = vi.fn(() => {
    // Recorded at call time: the refresh must be made INSIDE the transition, or `pending` never covers it.
    refreshedInTransition.push(seam.inTransition > 0);
  });
  refreshedInTransition.length = 0;
});

describe("CardsUnavailableNotice: the markup", () => {
  it.each(LOCALES)("%s: an alert with the dictionary's sentence, one Try again button, and no way to add a card", (locale: Locale) => {
    seam.locale = locale;
    const dict = dictOf(locale);
    const html = renderToStaticMarkup(<CardsUnavailableNotice />);
    expect(dict["billing.cardsUnavailable"], "premise: the key exists in this language").toBeTruthy();
    expect(dict["billing.cardsRetry"], "premise: the key exists in this language").toBeTruthy();
    expect(html).toMatch(/data-testid="cards-unavailable"/);
    expect(html, "announced to assistive technology").toMatch(/data-testid="cards-unavailable"[^>]*role="alert"|role="alert"[^>]*data-testid="cards-unavailable"/);
    const text = unescape(html.replace(/<[^>]+>/g, "\u0000")).split("\u0000").filter((t) => t.trim() !== "");
    expect(text, "the sentence, then the button label, and nothing else").toEqual([dict["billing.cardsUnavailable"], dict["billing.cardsRetry"]]);
    expect(html.match(/<button\b/g), "one control only").toHaveLength(1);
    expect(html).toMatch(/<button\b[^>]*type="button"[^>]*data-testid="cards-unavailable-retry"|<button\b[^>]*data-testid="cards-unavailable-retry"[^>]*type="button"/);
    expect(html, "enabled while nothing is loading").not.toMatch(/<button\b[^>]*\bdisabled\b/);
    expect(html, "no raw key leaked").not.toContain("MISSING:");
  });

  it("the sentence differs per language (the four dictionaries are not one copied string)", () => {
    const sentences = new Set(LOCALES.map((l) => dictOf(l)["billing.cardsUnavailable"]));
    expect(sentences.size).toBe(LOCALES.length);
  });

  it("while the page is being read again the button is disabled", () => {
    seam.pending = true;
    expect(renderToStaticMarkup(<CardsUnavailableNotice />)).toMatch(/<button\b[^>]*\bdisabled\b/);
  });
});

describe("CardsUnavailableNotice: Try again", () => {
  it("asks the router to re-read the page, inside the transition, once per press", () => {
    const tree = CardsUnavailableNotice();
    const button = findByTestId(tree, "cards-unavailable-retry");
    expect(button, "anti-vacuity: the button was found in the tree").not.toBeNull();
    expect(button!.type).toBe("button");
    expect(seam.refresh, "nothing is requested before the press").not.toHaveBeenCalled();
    (button!.props.onClick as () => void)();
    expect(seam.refresh).toHaveBeenCalledTimes(1);
    expect(refreshedInTransition, "made inside the transition").toEqual([true]);
    (button!.props.onClick as () => void)();
    expect(seam.refresh, "a second press asks again").toHaveBeenCalledTimes(2);
  });

  it("the disabled flag follows the transition's pending state", () => {
    seam.pending = true;
    const button = findByTestId(CardsUnavailableNotice(), "cards-unavailable-retry");
    expect(button!.props.disabled).toBe(true);
    seam.pending = false;
    expect(findByTestId(CardsUnavailableNotice(), "cards-unavailable-retry")!.props.disabled).toBe(false);
  });
});
