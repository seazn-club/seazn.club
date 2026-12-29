// A scoring pad's buttons are people: a player's name is in the words of the button, in its `aria-label` and `title`, and in the blocks around it.
// PostHog records a click by itself, and takes all of that along (posthog-js 1.399, autocapture.js: `$el_text`, and of the element and each of its
// parents the text and EVERY attribute, twice: as `$elements` and written out in `$elements_chain`; the same in a `$rageclick` and a `$dead_click`).
//
// So of a click on a pad only what is known to name nobody goes out: which elements, where they stand, and the pad's own names for them. What we
// did not think of stays home, a new attribute too. The click itself is still counted.
//
// Sentry keeps the last clicks as well, and sends them with an error: `stepWithoutPadNames`, below.
import type { CaptureResult, Properties } from "posthog-js";

/** The pages a pad is on: a scorer's link, and the organiser's match page. All of the page: the line-ups and the entries beside the pad name people too. */
const PAD_PAGE = /^\/score\/|^\/o\/[^/]+\/c\/[^/]+\/d\/[^/]+\/f\/[^/]+/;
/** The `data-role` of every sport's pad, at desktop width and on a phone (v3/pad-host.tsx, v3/phone/phone-shell.tsx), so a pad on any other page is known as well. */
const PAD_FRAMES = ["pad-v3", "phone-pad"];
const PAD_FRAME = new RegExp(`attr__data-role="(?:${PAD_FRAMES.join("|")})"`);

/** The pad's own names for its parts: ids from the code. A value with a space or a letter of another alphabet is not one. */
const OWN_NAMES = ["attr__data-testid", "attr__data-role", "attr__data-tile-id", "attr__data-key"] as const;
const OWN_VALUE = /^[\w:.-]*$/;
const PLACES = ["tag_name", "nth_child", "nth_of_type"] as const;

/** An element's tag (it opens the chain, or follows the quote and the `;` that close the one before), or one of the facts that stay, without its last quote.
 *  Taken out, and not what is left after a removal: a value the SDK wrote in a way we did not expect is then missing, and not sent. */
const CHAIN_FACTS = new RegExp(`(?:^|";)([a-z][a-z0-9-]*)(?=[.:])|(?:${OWN_NAMES.join("|")}|nth-child|nth-of-type)="[\\w:.-]*(?=")`, "g");
const chainOf = (chain: string): string =>
  [...chain.matchAll(CHAIN_FACTS)].map(([fact, tag], i) => (tag === undefined ? `${fact}"` : `${i === 0 ? "" : ";"}${tag}:`)).join("");
const elementOf = (element: Properties): Properties =>
  Object.fromEntries(Object.entries(element).filter(([key, value]) => PLACES.includes(key as never) || (OWN_NAMES.includes(key as never) && OWN_VALUE.test(String(value)))));

/** The event without anybody's name, if it is a click on a pad. Any other event is the same object. */
export function withoutPadNames(event: CaptureResult): CaptureResult {
  const chain: unknown = event.properties?.$elements_chain;
  if (typeof chain !== "string" || !(PAD_PAGE.test(String(event.properties.$pathname)) || PAD_FRAME.test(chain))) return event;
  const { $elements: elements } = event.properties;
  const properties: Properties = { ...event.properties, $elements_chain: chainOf(chain) };
  for (const words of ["$el_text", "$selected_content", "$elements"]) delete properties[words];
  if (Array.isArray(elements)) properties.$elements = elements.map(elementOf);
  return { ...event, properties };
}

/** An element by its tag and the pad's own names for it, in the way Sentry writes one. */
const nameOf = (el: Element): string => {
  const names = OWN_NAMES.map((attr) => attr.replace("attr__", "")).filter((name) => OWN_VALUE.test(el.getAttribute(name) ?? " "));
  return el.tagName.toLowerCase() + names.map((name) => `[${name}="${el.getAttribute(name)}"]`).join("");
};

/**
 * One of the last steps Sentry sends with an error (a "breadcrumb"), without anybody's name, if it is a click or a typed key on a pad. Sentry writes
 * the element and four of its parents down (@sentry/core 10.75, utils/browser.js), each with its `aria-label`, `title`, `name` and `alt`. Written
 * again here from the elements themselves (the hook's `hint` has the event); where there is none to read, the step says nothing.
 */
export function stepWithoutPadNames<S extends { category?: string; message?: string }>(step: S, hint?: { event?: unknown }): S {
  if (!step.category?.startsWith("ui.")) return step;
  const path: Element[] = [];
  let at = (hint?.event as Event | undefined)?.target as Element | null | undefined;
  for (; at?.tagName; at = at.parentNode as Element | null) path.push(at);
  const onPad = PAD_PAGE.test(globalThis.location?.pathname ?? "") || path.some((el) => PAD_FRAMES.includes(el.getAttribute("data-role") ?? ""));
  return onPad ? { ...step, message: path.slice(0, 5).reverse().map(nameOf).join(" > ") } : step;
}
