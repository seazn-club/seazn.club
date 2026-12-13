// Plan figures in help Markdown: `{{plan:<feature_key>:<plan>}}` is replaced by
// the plan table's integer for that feature and plan (plan_entitlements, read
// through loadPricingMatrix), so a fee or a cap is never typed into a page.
//
// Pure: takes the already-loaded matrix. Loading it is async and needs a
// database, which `next build` does not have, so the caller decides when to load
// (see the freshness note in help-content.ts).
//
// RENDERING RULES
//  - int_value features only: the cell's integer, as written ("5", not "5%").
//    The Markdown keeps its own "%" or unit, so a sentence reads the same as it
//    did when the figure was typed. ONE cell is not printed as written: the card
//    fee (`registration.fee_bps`) is stored in basis points, and its token prints
//    the percent (250 -> "2.5", 300 -> "3") through `feeNumber`, so a table that
//    writes `{{plan:registration.fee_bps:event_pass}}%` reads "2.5%".
//  - A boolean or null cell, an unknown feature or an unknown plan THROWS,
//    naming the token. Never an empty string, never the raw token: a help page
//    showing a hole where a price should be is worse than a failed render.
//    ONE null cell is not an error: a NULL cap is "no limit of the plan's own", and the
//    features in NULL_CELL_PHRASES say what then governs, in words (entrants per division:
//    the format sets it). Any other NULL still throws; a BOOLEAN cell or a MISSING row on
//    a listed feature is not a NULL cap and throws too.
//  - Config-sourced tokens (prices, on-sale blocks, boolean-feature blocks, the stream
//    length) are help-switches.ts; resolveHelpTokens runs that layer first.
//  - Prices and currency amounts are not rendered by this token. There is no
//    single right rendering for them (currency, billing interval, tax), so a
//    price stays typed until a task decides that.
import { FEE_BPS_KEY, LEGACY_FEE_PERCENT_KEY, MAX_FEE_BPS, feeNumber, isFeeBps } from "@/lib/fee-rate";
import { ONLINE_CHESS_MAX_ENTRANTS_PER_DIVISION } from "@/lib/online-chess-cap";
import { ONLINE_SIZES, includedRounds, isOnlineRate, packagePrice } from "@/lib/online-chess-package";
import type { MatrixData } from "@/lib/pricing-matrix";
import { hasFeatureBlocks, resolveHelpSwitches, type HelpSwitchOptions } from "@/server/help-switches";

const TOKEN_OPEN = "{{plan:";

/**
 * What a NULL integer cell prints as, per feature. A NULL cap means the plan sets no limit of its own; for entrants per division
 * the division's format does (a knockout of 64 takes 64, a league the field it was drawn for), so the page says that instead of a
 * number nobody set. Only features listed here may be NULL in a help token; every other NULL throws.
 */
export const NULL_CELL_PHRASES: Readonly<Record<string, string>> = {
  "entrants.per_division.max": "the format's maximum",
};

/** `{{plan:feature.key:plan_key}}` — the feature key is dotted/snake, the plan is snake. */
const TOKEN_SOURCE = String.raw`\{\{plan:([A-Za-z0-9_.-]+):([A-Za-z0-9_]+)\}\}`;

/** True when the page needs the plan table: it carries a plan token (or something that tries to be one), a `{{#feature}}` block or an Online
 *  Chess price (a price is credits per 16 players, a plan figure: `ONLINE_PRICE_TOKEN`). */
export function hasHelpTokens(markdown: string): boolean {
  return markdown.includes(TOKEN_OPEN) || hasFeatureBlocks(markdown) || ONLINE_PRICE_TOKEN.test(markdown);
}

/** Every well-formed plan token in the Markdown, in order (a repeated token is listed each time). */
export function helpTokensIn(markdown: string): { token: string; feature: string; plan: string }[] {
  return [...markdown.matchAll(new RegExp(TOKEN_SOURCE, "g"))].map((m) => ({ token: m[0], feature: m[1]!, plan: m[2]! }));
}

export function resolveHelpTokens(markdown: string, matrix: MatrixData, opts: HelpSwitchOptions = {}): string {
  // The switch layer first: a hidden block takes its plan tokens with it, so a cell that only an off-sale offer reads never throws.
  const switched = resolveHelpSwitches(markdown, matrix, opts);
  const out = switched.replace(new RegExp(TOKEN_SOURCE, "g"), (token, feature: string, plan: string) => {
    // The legacy percent cell still sits in plan_entitlements beside the bps one until the contract batch, and holds numbers that
    // disagree with what a checkout charges (Pro 2 against 300 bps). A token on it would print a rate nobody is billed, so the
    // resolver refuses it by name and says what to write instead.
    if (feature === LEGACY_FEE_PERCENT_KEY) {
      throw new Error(
        `help token ${token}: '${LEGACY_FEE_PERCENT_KEY}' no longer prices anything; write {{plan:${FEE_BPS_KEY}:${plan}}}`,
      );
    }
    const cell = matrix[feature]?.[plan];
    if (!cell) {
      throw new Error(
        `help token ${token}: no plan_entitlements row for feature '${feature}' on plan '${plan}'`,
      );
    }
    if (cell.int_value === null && (cell.bool_value === null || cell.bool_value === undefined) && Object.hasOwn(NULL_CELL_PHRASES, feature)) {
      return NULL_CELL_PHRASES[feature]!;
    }
    if (cell.int_value === null || cell.int_value === undefined) {
      throw new Error(
        `help token ${token}: '${feature}' on plan '${plan}' has no integer value (boolean and null cells are not rendered)`,
      );
    }
    if (feature === FEE_BPS_KEY) {
      // A card rate a page may print: whole basis points inside 1..10 000. Anything else is a corrupt row, and a help page
      // that cannot say its rate fails by naming the token, like every other unreadable cell, never prints a number nobody set.
      if (!isFeeBps(cell.int_value)) {
        throw new Error(
          `help token ${token}: '${feature}' on plan '${plan}' is ${cell.int_value}, not a rate in whole basis points (1 to ${MAX_FEE_BPS})`,
        );
      }
      return feeNumber(cell.int_value);
    }
    return String(cell.int_value);
  });
  // A token that is almost right ("{{plan:fee}}", a space inside) must not ship as raw text.
  const stray = out.indexOf(TOKEN_OPEN);
  if (stray !== -1) {
    throw new Error(`help token malformed near '${out.slice(stray, stray + 60)}': expected {{plan:<feature_key>:<plan>}}`);
  }
  return out;
}

/**
 * Text with every plan token removed — for a surface that cannot load the plan table and must not
 * show a raw `{{plan:…}}` (the search index without a matrix). The figure is dropped, not invented;
 * a near-miss (`{{plan:fee}}`, a space inside) is dropped the same way.
 */
export function stripHelpTokens(text: string): string {
  return text
    .replace(/\{\{(?:plan|price|stream|pass):[^}]*\}\}/g, "")
    .replace(/\{\{[#/][^}]*\}\}/g, "")
    .replace(/ {2,}/g, " ")
    .trim();
}

// ---------------------------------------------------------------------------------------------------------------------
// Online Chess figures: `{{online:...}}` (spec 2026-11-23-online-chess-credits-design.md §15; plan Task 13 carry (3)).
//
// The sizes and the Swiss rounds each includes are the price leaf's (lib/online-chess-package.ts: import-free, no database), so
// they resolve wherever help is rendered, prerendered pages included. A PRICE is credits per 16 players times the size, and credits
// per 16 players is a plan figure (`plan_entitlements` `online_chess.credits_per_16`, plan-limits PR 4), so the two price fields read
// it from the plan table the way a `{{plan:...}}` token does: pass the matrix, or those tokens stay as written (as a plan token does
// without one - `hasHelpTokens` is what makes a page load the table for them).
//
//   {{online:largest}} / {{online:smallest}}                the ends of the sizes on sale (players)
//   {{online:cap}}                                          the most entrants an online division holds (a limit of its own, not a size)
//   {{online:row:<i>:<field>}}   i = 1..ONLINE_SIZES.length, counted from 1 as the help table prints its rows;
//                                field = size | price (credits) | cameras (credits with the Fair-play camera) | rounds (Swiss rounds included)
//
// A token that is not exactly one of those THROWS, naming it (a hole where a price belongs is worse than a failed render), and so
// does a leftover `{{online:` after resolving: a near miss never ships as raw text. The row index, not the size, is the argument, so a
// table written with these tokens types no figure at all; a test pins that the table has one row per size on sale.
// ---------------------------------------------------------------------------------------------------------------------
const ONLINE_TOKEN = /\{\{online:([a-z0-9:]+)\}\}/g;
const ONLINE_FIELDS = ["size", "price", "cameras", "rounds"] as const;
/** The two fields that cost credits, so need the rate (no `g` flag: `.test` keeps no position). */
const ONLINE_PRICE_TOKEN = /\{\{online:row:[0-9]+:(?:price|cameras)\}\}/;
/** The plan row that holds the rate, a package's credits per 16 players. */
export const ONLINE_RATE_FEATURE = "online_chess.credits_per_16";

/** The credits per 16 players the plan table declares: every plan that has the row must say the same whole number from 1 up, because a
 *  help page prints ONE figure. A missing row, a null or boolean cell, an unreadable number, or two plans that disagree THROWS - never a
 *  guess, never a hole. */
export function onlineRateFrom(matrix: MatrixData, token: string): number {
  const cells = Object.entries(matrix[ONLINE_RATE_FEATURE] ?? {});
  if (cells.length === 0) {
    throw new Error(`help token ${token}: no plan_entitlements row for feature '${ONLINE_RATE_FEATURE}' (the credits per 16 players its price is made of)`);
  }
  const rates = new Set<number>();
  for (const [plan, cell] of cells) {
    const v = cell.int_value;
    if (v === null || v === undefined || !isOnlineRate(v)) {
      throw new Error(`help token ${token}: '${ONLINE_RATE_FEATURE}' on plan '${plan}' is ${String(v)}, not a whole number of credits from 1 up`);
    }
    rates.add(v);
  }
  if (rates.size !== 1) {
    throw new Error(`help token ${token}: '${ONLINE_RATE_FEATURE}' differs between plans (${cells.map(([p, c]) => `${p}=${String(c.int_value)}`).join(", ")}); a help page prints one price`);
  }
  return [...rates][0]!;
}

/** What a price token answers when there is no plan table to read the rate from: it stays as written. */
const NEEDS_RATE = Symbol("needs-rate");

function onlineFigure(name: string, rate: (() => number) | null): number | typeof NEEDS_RATE | null {
  if (name === "largest") return ONLINE_SIZES[ONLINE_SIZES.length - 1]!;
  if (name === "smallest") return ONLINE_SIZES[0]!;
  if (name === "cap") return ONLINE_CHESS_MAX_ENTRANTS_PER_DIVISION;
  const m = /^row:([0-9]+):([a-z]+)$/.exec(name);
  if (!m) return null;
  const size = ONLINE_SIZES[Number(m[1]) - 1];
  if (size === undefined) return null;
  switch (m[2] as (typeof ONLINE_FIELDS)[number]) {
    case "size": return size;
    case "rounds": return includedRounds(size);
    case "price": return rate === null ? NEEDS_RATE : packagePrice(size, false, rate());
    case "cameras": return rate === null ? NEEDS_RATE : packagePrice(size, true, rate());
    default: return null;
  }
}

/** Every `{{online:...}}` token in the Markdown rendered from the price leaf and, for a price, the plan table's rate (`matrix`); a near miss
 *  throws naming it. Without a matrix a price token stays as written, like a plan token does. */
export function resolveOnlineTokens(markdown: string, matrix?: MatrixData): string {
  // A price token left as written must not trip the stray-token check below: it is held out as a placeholder, then put back.
  const held: string[] = [];
  const out = markdown.replace(ONLINE_TOKEN, (token, name: string) => {
    const figure = onlineFigure(name, matrix === undefined ? null : () => onlineRateFrom(matrix, token));
    if (figure === null) {
      throw new Error(
        `help token ${token}: not an Online Chess figure (expected {{online:largest}}, {{online:smallest}}, {{online:cap}} or {{online:row:<1-${ONLINE_SIZES.length}>:<${ONLINE_FIELDS.join("|")}>}})`,
      );
    }
    if (figure === NEEDS_RATE) {
      held.push(token);
      return `\u0001${held.length - 1}\u0001`;
    }
    return String(figure);
  });
  // Anything still looking like a token is a near miss and must not ship as raw text: a missing brace (`{{online:row:1:size}`), a
  // space or a capital (`{{ online:...}}`, `{{Online:...}}`), an empty name.
  const stray = /\{\{\s*online\s*:/i.exec(out);
  if (stray) {
    throw new Error(`help token malformed near '${out.slice(stray.index, stray.index + 60)}': expected an Online Chess token such as {{online:row:1:price}}`);
  }
  return out.replace(/\u0001([0-9]+)\u0001/g, (_m, i: string) => held[Number(i)]!);
}
