// Help tokens that read CONFIG, not the plan table (plan-limits F4): what a sellable costs, whether it is on sale, whether a boolean
// plan cell is on, and how long one Seazn credit's match may run. A figure or a switch is never typed into a help page; the page
// names it and this module prints it, so a price change, a sale switch or a plan flag moves the page with it.
//
//   {{price:<SellableId>}}               every currency of that sellable, one formatted amount per currency (dollars, euros, pounds, rupees), from its own catalogue:
//                                          event_pass        stripePlans.passes (the rung the one switch sells)
//                                          stream_pack_<n>   STREAM_CREDIT_PACKS
//                                          credits_<n>       stripePlans.packs (AI credit packs)
//   {{#onsale <SellableId>}} … {{/onsale}}   the body renders only while config/on-sale.json says the id is on sale
//   {{#feature <key> <plan>}} … {{/feature}} the body renders only while that BOOLEAN plan cell is true (needs the plan table)
//   {{stream:length}}                    the match length one credit covers ("3 hours"), from MAX_DURATION_MINUTES
//   {{stream:restart_window}}            how long after a credit is used the same match restarts free ("24 hours"), from CREDIT_REUSE_HOURS
//   {{stream:free_restarts}}             how many free restarts that window holds ("3 times"), from FREE_RESTARTS_PER_WINDOW
//   {{pass:window}} / {{pass:stop}} / {{pass:underway}} / {{pass:soon}}
//                                        the Event Pass's four lengths of time ("30 days", "90 days", "90 days", "7 days"), from
//                                        lib/event-pass-window.ts: the window from the first match, the stop after the purchase, the time
//                                        a division still under way stays out of the active count, and the last days the screens warn in
//
// RULES
//  - A bare {{price:<id>}} for an id that is OFF sale throws, naming the token, the id and the page: a price for a thing nobody can
//    buy is an offer. Wrap it in its own {{#onsale <id>}} block, which hides the body (and so the price) while it is off.
//  - Blocks are strict: one open tag per kind, a closer of the same kind, balanced. An unknown sellable, a malformed tag, an unclosed
//    block, a stray closer all throw. A near miss never ships as raw text.
//  - A hidden block's inner tags are not evaluated (an inner feature cell that does not exist cannot throw while the outer id is off).
//  - Write a tag on its OWN line and the line goes with it, so a hidden block leaves no blank line to split a table or a list.
//  - {{#feature}} with no plan table (a headings-only walk) drops the markers and keeps the body: nothing here is served from that
//    path, and help-tree-shape pins that no heading sits inside a {{#feature}} block, so the heading list is the same either way.
//    An {{#onsale}} block needs no table, so a heading inside one is hidden in the headings walk exactly as it is in the page.
//
// FRESHNESS: the on-sale JSON, the prices and the stream figures are build-time config, so `{{price}}`, `{{#onsale}}` and
// `{{stream}}` need no database and a page that carries only these is prerendered at build (a flip is a reviewed change to the
// JSON, hence a redeploy). `{{#feature}}` reads the plan table, so `hasHelpTokens` counts it and the page renders on demand.
import enMarketing from "@/dictionaries/en/marketing.json";
import enUi from "@/dictionaries/en/ui.json";
import { passDaysSpan } from "@/lib/event-pass-dates";
import { PASS_ENDING_SOON_DAYS, PASS_SAFETY_STOP_DAYS, PASS_UNDER_WAY_DAYS, PASS_WINDOW_DAYS } from "@/lib/event-pass-window";
import { SUPPORTED_CURRENCIES, creditPackOptions, formatMinor, passPrice, type Currency } from "@/lib/currency";
import type { Dict } from "@/lib/i18n-constants";
import { isSellableId, onSale, type SellableId } from "@/lib/on-sale";
import type { MatrixData } from "@/lib/pricing-matrix";
import { streamLength, streamRestartRule, UI_LENGTH_KEYS } from "@/lib/stream-figures";
import { STREAM_CREDIT_PACKS, streamPackAmountMinor } from "@/lib/stream-credit-packs";

export interface HelpSwitchOptions {
  /** The on-sale registry. Omitted, the shipped `config/on-sale.json` is read at call time (a seam for tests). */
  registry?: Readonly<Record<SellableId, boolean>>;
  /** The page being rendered (its slug), named in an error. */
  where?: string;
}

const at = (opts: HelpSwitchOptions) => (opts.where ? ` in ${opts.where}` : "");

const BLOCK_TAG = /\{\{[#/][^}]*\}\}/g;
const OPEN_ONSALE = /^\{\{#onsale ([A-Za-z0-9_]+)\}\}$/;
const OPEN_FEATURE = /^\{\{#feature ([A-Za-z0-9_.-]+) ([A-Za-z0-9_]+)\}\}$/;
const CLOSE = /^\{\{\/(onsale|feature)\}\}$/;
const PRICE_TOKEN = /\{\{price:([A-Za-z0-9_]+)\}\}/g;
const STREAM_TOKEN = /\{\{stream:([A-Za-z0-9_]+)\}\}/g;
const PASS_TOKEN = /\{\{pass:([A-Za-z0-9_]+)\}\}/g;

/** The Event Pass's lengths of time a help page may name, each from its own constant in lib/event-pass-window.ts. */
const PASS_FIGURES: Readonly<Record<string, number>> = {
  window: PASS_WINDOW_DAYS,
  stop: PASS_SAFETY_STOP_DAYS,
  underway: PASS_UNDER_WAY_DAYS,
  soon: PASS_ENDING_SOON_DAYS,
};

interface Open {
  kind: "onsale" | "feature";
  tag: string;
  visible: boolean;
}

/** Resolve the blocks: keep a body only while every block around it is visible. Own-line tags take their newline with them. */
function resolveBlocks(markdown: string, matrix: MatrixData | undefined, opts: HelpSwitchOptions): string {
  const stack: Open[] = [];
  let out = "";
  let last = 0;
  for (const m of markdown.matchAll(BLOCK_TAG)) {
    const tag = m[0];
    const start = m.index!;
    let end = start + tag.length;
    if (stack.every((s) => s.visible)) out += markdown.slice(last, start);
    if ((start === 0 || markdown[start - 1] === "\n") && markdown[end] === "\n") end += 1;
    last = end;

    const close = CLOSE.exec(tag);
    if (close) {
      const top = stack.pop();
      if (!top) throw new Error(`help token ${tag}${at(opts)} closes nothing: there is no open block`);
      if (top.kind !== close[1]) {
        throw new Error(`help token ${tag}${at(opts)} closes the wrong block: the open one is ${top.tag}`);
      }
      continue;
    }
    const insideHidden = !stack.every((s) => s.visible);
    const sale = OPEN_ONSALE.exec(tag);
    if (sale) {
      const id = sale[1]!;
      if (!isSellableId(id)) throw new Error(`help token ${tag}${at(opts)}: '${id}' is not a sellable in config/on-sale.json`);
      stack.push({ kind: "onsale", tag, visible: !insideHidden && onSale(id, opts.registry) });
      continue;
    }
    const feature = OPEN_FEATURE.exec(tag);
    if (feature) {
      const [, key, plan] = feature;
      if (insideHidden || !matrix) {
        // Not evaluated: either an outer block already hides it, or there is no plan table (a headings-only walk).
        stack.push({ kind: "feature", tag, visible: !insideHidden });
        continue;
      }
      const cell = matrix[key!]?.[plan!];
      if (!cell) throw new Error(`help token ${tag}${at(opts)}: no plan_entitlements row for feature '${key}' on plan '${plan}'`);
      if (cell.bool_value === null || cell.bool_value === undefined) {
        throw new Error(`help token ${tag}${at(opts)}: '${key}' on plan '${plan}' is not a boolean cell`);
      }
      stack.push({ kind: "feature", tag, visible: cell.bool_value === true });
      continue;
    }
    throw new Error(
      `help token malformed${at(opts)}: '${tag}' is not {{#onsale <sellable>}}, {{#feature <key> <plan>}}, {{/onsale}} or {{/feature}}`,
    );
  }
  if (stack.length > 0) {
    const top = stack[stack.length - 1]!;
    throw new Error(`help block ${top.tag}${at(opts)} is unclosed: expected {{/${top.kind}}}`);
  }
  return out + markdown.slice(last);
}

/** Every `{{pass:<name>}}` in the Markdown as the pass's length of time in English ("30 days"); an unknown name throws, naming the token. */
export function resolvePassTokens(markdown: string, opts: HelpSwitchOptions = {}): string {
  return markdown.replace(PASS_TOKEN, (token, name: string) => {
    const days = PASS_FIGURES[name];
    if (days === undefined) {
      throw new Error(`help token ${token}${at(opts)}: only ${Object.keys(PASS_FIGURES).map((k) => `{{pass:${k}}}`).join(", ")} exist`);
    }
    return passDaysSpan(enUi as unknown as Dict, "en", days);
  });
}

/** The minor-unit amount a sellable charges in a currency, or undefined when its catalogue has no point for it. */
function amountFor(id: SellableId, currency: Currency): number | undefined {
  if (id === "event_pass") return passPrice(currency, "event_pass");
  const pack = /^stream_pack_(\d+)$/.exec(id);
  if (pack) {
    const found = STREAM_CREDIT_PACKS.find((p) => p.size === Number(pack[1]));
    return found ? streamPackAmountMinor(found, currency) : undefined;
  }
  if (/^credits_\d+$/.test(id)) return creditPackOptions(currency).find((o) => o.key === id)?.amountMinor;
  return undefined;
}

function priceOf(token: string, id: string, opts: HelpSwitchOptions): string {
  if (!isSellableId(id)) throw new Error(`help token ${token}${at(opts)}: '${id}' is not a sellable in config/on-sale.json`);
  if (!onSale(id, opts.registry)) {
    throw new Error(
      `help token ${token}${at(opts)}: '${id}' is off sale, so its price must not be printed; wrap it in {{#onsale ${id}}}…{{/onsale}}`,
    );
  }
  // Pass rungs and packs share one catalogue each; a sellable that has no price at all (a feature switch) is named, never guessed.
  if (id === "seazn_hosted") throw new Error(`help token ${token}${at(opts)}: '${id}' has no price (it is a feature switch, not a product)`);
  const parts = SUPPORTED_CURRENCIES.map((currency) => {
    const minor = amountFor(id, currency);
    if (minor === undefined) throw new Error(`help token ${token}${at(opts)}: '${id}' has no ${currency} price in its catalogue`);
    return formatMinor(minor, currency, "en");
  });
  return parts.join(" / ");
}

/** `{{stream:<name>}}` as the English words of its own constant. An unknown name is refused by name. */
function streamFigure(token: string, name: string, opts: HelpSwitchOptions): string {
  if (name === "length") return streamLength(enMarketing as unknown as Dict, "en");
  if (name === "restart_window" || name === "free_restarts") {
    const rule = streamRestartRule(enUi as unknown as Dict, "en", UI_LENGTH_KEYS);
    if (name === "restart_window") return rule.window;
    return rule.times === 1 ? "once" : `${rule.times} times`;
  }
  throw new Error(`help token ${token}${at(opts)}: only {{stream:length}}, {{stream:restart_window}} and {{stream:free_restarts}} exist`);
}

/**
 * Every config-sourced help token in the Markdown: the blocks first (so a hidden block's price never evaluates), then the prices
 * and the stream figures. `matrix` is the plan table, needed only by `{{#feature}}`; without it feature blocks keep their body.
 */
export function resolveHelpSwitches(markdown: string, matrix: MatrixData | undefined, opts: HelpSwitchOptions = {}): string {
  const visible = resolveBlocks(markdown, matrix, opts);
  const priced = visible.replace(PRICE_TOKEN, (token, id: string) => priceOf(token, id, opts));
  const out = priced.replace(STREAM_TOKEN, (token, name: string) => streamFigure(token, name, opts));
  const passed = resolvePassTokens(out, opts);
  // A near miss ({{ #onsale x}}, {{price}}, {{price:}}, {{stream}}, {{pass}}, any letter case) must not ship as raw text.
  const stray = /\{\{\s*(?:[#/]|price\b|stream\b|pass\b)/i.exec(passed);
  if (stray) throw new Error(`help token malformed${at(opts)} near '${passed.slice(stray.index, stray.index + 60)}'`);
  return passed;
}

/** True when the Markdown carries a config-sourced token (the switch layer has something to do). */
export function hasHelpSwitches(markdown: string): boolean {
  return /\{\{(?:#|\/|price:|stream:|pass:)/.test(markdown);
}

/** True when the Markdown has a `{{#feature}}` block: the plan table is needed, so the page renders on demand. */
export function hasFeatureBlocks(markdown: string): boolean {
  return markdown.includes("{{#feature ");
}
