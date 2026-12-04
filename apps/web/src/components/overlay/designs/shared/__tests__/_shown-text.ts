// What a PERSON SEES of one element's text, with the overlay's own stylesheets applied: the real markup (`renderToStaticMarkup`) is
// parsed into an element's ancestor chain, the cascade is read from the sheets the page loads (`core/design-sheets.ts`, in that order)
// by the repo's one cascade-aware reader, and `text-transform` is INHERITED up the chain the way the browser does. `apps/web` vitest is
// `environment: "node"` - there is no layout - so this is the closest a unit test gets to "what the viewer reads": a line whose JS is
// right and whose stylesheet then upper-cases the connector is invisible to a markup assertion and visible here.
//
// Leading underscore = helper, not a suite.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { cascadeWinner, declaredValue, parseCss, type CssRule, type ElementSpec } from "@/components/v2/scorepad/v3/__tests__/_globals-css";

const DESIGNS = join(dirname(fileURLToPath(import.meta.url)), "../..");

/** The design sheets, in the order `core/design-sheets.ts` imports them (cricket's own sheet touches none of these classes). */
const SHEETS = ["clock-goal/clock-goal.css", "set/set.css", "set/set-cards.css", "shared/scene-cards.css"] as const;

/** One flat rule list in load order (comments stripped, as the browser ignores them - a `;` inside one must not split a declaration): `order` renumbered across sheets, so a later sheet wins a tie as it does in the page. */
export const OVERLAY_RULES: readonly CssRule[] = SHEETS.flatMap((sheet) => parseCss(readFileSync(join(DESIGNS, sheet), "utf8").replace(/\/\*[\s\S]*?\*\//g, ""))).map((rule, order) => ({ ...rule, order }));

const VOID = new Set(["area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "param", "source", "track", "wbr"]);
const decode = (s: string): string => s.replaceAll("&#x27;", "'").replaceAll("&quot;", '"').replaceAll("&lt;", "<").replaceAll("&gt;", ">").replaceAll("&amp;", "&");

export interface Found {
  /** The element's ancestors outermost first, then the element itself last. */
  chain: ElementSpec[];
  /** Its text content as the markup carries it (tags dropped, entities decoded) - BEFORE any stylesheet. */
  text: string;
}

/** Every element carrying `data-testid="testId"` in `html`, each with its chain and text. */
export function findAll(html: string, testId: string): Found[] {
  return findWhere(html, (spec) => spec.attrs?.["data-testid"] === testId);
}

/** Every element carrying class `className` in `html`, each with its chain and text (a descendant that has no test id: a design's label, name or monogram). */
export function findByClass(html: string, className: string): Found[] {
  return findWhere(html, (spec) => spec.classes.includes(className));
}

function findWhere(html: string, wanted: (spec: ElementSpec) => boolean): Found[] {
  const found: Found[] = [];
  const stack: { spec: ElementSpec; texts: string[] | null }[] = [];
  const token = /<(\/?)([a-zA-Z][\w:-]*)((?:"[^"]*"|[^>"])*?)(\/?)>|([^<]+)/g;
  for (const m of html.matchAll(token)) {
    if (m[5] !== undefined) {
      for (const open of stack) open.texts?.push(m[5]);
      continue;
    }
    const closing = m[1] === "/";
    const tag = m[2]!.toLowerCase();
    if (closing) {
      const top = stack.pop();
      if (top === undefined || top.spec.tag !== tag) throw new Error(`premise: the markup is well formed (closing </${tag}>)`);
      if (top.texts !== null) found.push({ chain: [...stack.map((e) => e.spec), top.spec], text: decode(top.texts.join("")) });
      continue;
    }
    const attrs: Record<string, string> = {};
    for (const a of m[3]!.matchAll(/([\w:-]+)="([^"]*)"/g)) attrs[a[1]!] = decode(a[2]!);
    const spec: ElementSpec = { tag, classes: (attrs.class ?? "").split(/\s+/).filter((c) => c !== ""), attrs };
    if (VOID.has(tag) || m[4] === "/") continue;
    stack.push({ spec, texts: wanted(spec) ? [] : null });
  }
  return found;
}

/** The `text-transform` that applies to the last element of `chain`: its own winning rule, else the nearest ancestor's (it inherits). */
export function transformOf(chain: readonly ElementSpec[]): string {
  for (let i = chain.length - 1; i >= 0; i--) {
    const winner = cascadeWinner(OVERLAY_RULES, "text-transform", chain[i]!, chain.slice(0, i));
    if (winner !== undefined) return declaredValue(winner, "text-transform")!;
  }
  return "none";
}

/** The text of `found` as the viewer reads it: the markup's text under the cascade's `text-transform` (`none` and `uppercase` only -
 *  any other value is named, never guessed at). */
export function shownText(found: Found): string {
  const transform = transformOf(found.chain);
  if (transform === "uppercase") return found.text.toUpperCase();
  if (transform === "none") return found.text;
  throw new Error(`premise: text-transform ${transform} is not one this helper reads (add it, do not guess)`);
}
