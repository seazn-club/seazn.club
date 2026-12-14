// The Seazn credit tiles on Settings → Credits → Streaming (components/buy-stream-credits.tsx) while the `stream_credit_packs` sale is
// on (discount switch spec 2026-12-13, Task 3b): option A on every tile (the list price struck through, the sale price beside it, a
// small "N% off" chip), and the per-match line over what the buyer pays.
//
// Two harnesses, because the component has two jobs: static markup (what a buyer reads: no DOM in this workspace, `renderToStaticMarkup`
// is the reader) and the hook harness (what the tap POSTs: the click is only witnessable there). The dictionaries are the REAL files
// and the expected figures are the hand-worked literals in `_stream-pack-sale-literals.ts`; the list prices are the owner's ruling
// (`_owner-prices.ts`). Nothing is recomputed with the code under test.
//
// Mutant table (each applied once by hand; results in the report):
//   D1 per-match   draw the LIST per-match line on a sale tile            -> "the 5-pack tile..." and "every pack in every currency"
//   D2 percent     drop the `discountPercent` the tile reads (always null) -> "the 5-pack tile..." and "every pack in every currency"
//   D3 OFF branch  draw the struck price / chip with no sale              -> "with no sale the markup is today's"
//   D4 body        send the percent (or a coupon) in the checkout request  -> "the checkout request is the same body"
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";
import path from "node:path";
import type { ReactElement } from "react";
import { propsOf, renderIsland } from "./_hook-harness";

const lazy = vi.hoisted(() => ({ made: [] as { C: (props: Record<string, unknown>) => null }[] }));
vi.mock("next/dynamic", () => ({
  default: () => {
    const C: (props: Record<string, unknown>) => null = () => null;
    lazy.made.push({ C });
    return C;
  },
}));
const sheetLoader = vi.hoisted(() => ({ load: vi.fn<() => Promise<unknown>>() }));
vi.mock("@/components/v2/stream-checkout-sheet-loader", () => ({ loadCheckoutSheet: () => sheetLoader.load() }));
const checkout = vi.hoisted(() => ({ fetch: vi.fn() }));
vi.mock("@/lib/billing-checkout-client", () => ({ fetchRelayCheckoutClientSecret: (args: unknown) => checkout.fetch(args) }));

import { BuyStreamCredits } from "../buy-stream-credits";
import { DictProvider } from "@/components/i18n/dict-provider";
import { formatMinor, type Currency } from "@/lib/currency";
import { STREAM_CREDIT_PACKS } from "@/lib/stream-credit-packs";
import { OWNER_PACK_PRICES } from "@/lib/__tests__/_owner-prices";
import { PACK_SALE_AT_50 } from "@/lib/__tests__/_stream-pack-sale-literals";
import type { Dict } from "@/lib/i18n-constants";

const dictFile = (loc: string): Record<string, string> =>
  JSON.parse(readFileSync(path.join(process.cwd(), "src/dictionaries", loc, "ui.json"), "utf8"));
const EN = dictFile("en");

type Props = Partial<Parameters<typeof BuyStreamCredits>[0]>;
const html = (props: Props = {}): string => renderToStaticMarkup(<BuyStreamCredits orgId="org-1" currency="gbp" {...props} />);

/** The markup of one tile (the whole `<button>`), by its pack. */
const tileOf = (markup: string, size: number): string => {
  const m = markup.match(new RegExp(`<button[^>]*data-testid="credits-stream-buy-pack-${size}"[^>]*>([\\s\\S]*?)</button>`));
  if (!m) throw new Error(`no tile for pack ${size}`);
  return m[1]!;
};
/** The text of the first element in `markup` carrying `data-testid="id"`. */
const textOf = (markup: string, id: string): string => {
  const m = markup.match(new RegExp(`<(\\w+)[^>]*data-testid="${id}"[^>]*>([\\s\\S]*?)</\\1>`));
  if (!m) throw new Error(`no element carries data-testid="${id}"`);
  return m[2]!.replace(/<[^>]*>/g, "");
};
/** The per-match line of a tile: the one element whose text says "per match". */
const perMatchOf = (tile: string): string | null => tile.match(/>([^<>]*per match)</)?.[1] ?? null;
const fmt = (minor: number, currency: Currency, locale?: string) => formatMinor(minor, currency, locale);

beforeEach(() => {
  vi.clearAllMocks();
  sheetLoader.load.mockResolvedValue({});
  checkout.fetch.mockResolvedValue({ ok: true, clientSecret: "cs_secret_1" });
});

describe("BuyStreamCredits on sale", () => {
  it("the 5-pack tile in gbp at 50 percent: the struck list price, the sale price, the chip, and per match over what the buyer pays", () => {
    const tile = tileOf(html({ discountPercent: 50 }), 5);
    // Literals: the 749p list price is the owner's ruling, 374p is what Stripe charges, and 75p is 374 over 5 credits (the list line says 150p).
    expect(textOf(tile, "price-was")).toBe("£7.49");
    expect(textOf(tile, "price-now")).toBe("£3.74");
    expect(textOf(tile, "discount-chip")).toBe("50% off");
    expect(perMatchOf(tile)).toBe("£0.75 per match");
    expect(tile, "the list per-match line is gone").not.toContain("£1.50");
    expect(OWNER_PACK_PRICES[5].gbp, "premise: the struck figure is the owner's list price").toBe(749);
    // The tile's own price is text-sm (14px); a 17px strike beside it would out-shout the price it is struck from.
    expect(tile).toMatch(/<s [^>]*class="[^"]*\btext-xs\b/);
    expect(tile).not.toContain("text-[17px]");
  });

  it("every pack in every currency: struck list price, sale price and per match are the hand-worked literals (and the list per-match is never drawn)", () => {
    let checked = 0;
    for (const row of PACK_SALE_AT_50) {
      const tile = tileOf(html({ currency: row.currency, discountPercent: 50 }), row.size);
      const where = `${row.size}/${row.currency}`;
      expect(textOf(tile, "price-was"), where).toBe(fmt(OWNER_PACK_PRICES[row.size][row.currency], row.currency));
      expect(textOf(tile, "price-now"), where).toBe(fmt(row.pay, row.currency));
      expect(textOf(tile, "discount-chip"), where).toBe("50% off");
      expect(perMatchOf(tile), where).toBe(EN["stream.credits.perMatch"]!.replace("{price}", fmt(row.perMatch, row.currency)));
      // The per-match line differs from the list one in every row (a one-credit pack's list per-match is its list price): a mutant
      // that kept the list line would otherwise pass on a row where the two figures happen to agree.
      expect(row.perMatch, where).not.toBe(row.listPerMatch);
      checked++;
    }
    expect(checked, "anti-vacuity: 3 packs x 4 currencies").toBe(STREAM_CREDIT_PACKS.length * 4);
  });

  it("one switch sales every tile: all three packs show the chip, and the popular and preselected marks still stand beside it", () => {
    const out = html({ discountPercent: 50, preselect: 5 });
    let chips = 0;
    for (const pack of STREAM_CREDIT_PACKS) {
      expect(tileOf(out, pack.size), `pack ${pack.size}`).toContain('data-testid="discount-chip"');
      chips++;
    }
    expect(chips).toBe(3);
    expect(tileOf(out, 5), "the preselected tile keeps its 'covers' chip").toContain(EN["onlineChess.receipt.buy.covers"]!);
    expect(tileOf(html({ discountPercent: 50 }), 5), "the popular tile keeps its 'Most clubs' chip").toContain(EN["stream.credits.popular"]!);
  });

  it("reads the chip and the screen-reader line in the active locale (the provider's dictionary, not English), and the money in its format", () => {
    let checked = 0;
    for (const loc of ["en", "es", "fr", "nl"] as const) {
      const d = dictFile(loc);
      const out = renderToStaticMarkup(
        <DictProvider dict={d as Dict} locale={loc}>
          <BuyStreamCredits orgId="org-1" currency="eur" discountPercent={50} />
        </DictProvider>,
      );
      const tile = tileOf(out, 5);
      expect(textOf(tile, "discount-chip"), loc).toBe(d["discount.chip"]!.replace("{percent}", "50"));
      expect(tile, `${loc}: the screen-reader line`).toContain(d["discount.was"]!.replace("{price}", fmt(849, "eur", loc)));
      expect(textOf(tile, "price-now"), `${loc}: the money`).toBe(fmt(424, "eur", loc));
      checked++;
    }
    expect(checked).toBe(4);
  });

  it("names the old price to a screen reader once, and hides the struck copy from it", () => {
    const tile = tileOf(html({ discountPercent: 50 }), 5);
    expect(tile).toContain(`<s data-testid="price-was" aria-hidden="true"`);
    expect(tile.split(EN["discount.was"]!.replace("{price}", "£7.49")).length - 1, "the 'Was' line, once").toBe(1);
  });

  it("a currency the pack has no price in shows no price, no chip and does not throw (the tile quotes nothing, with or without a sale)", () => {
    let checked = 0;
    for (const discountPercent of [null, 50]) {
      const out = html({ currency: "jpy" as unknown as Currency, discountPercent });
      for (const pack of STREAM_CREDIT_PACKS) {
        const tile = tileOf(out, pack.size);
        expect(tile, `pack ${pack.size} @ ${discountPercent}`).not.toContain("discount-chip");
        expect(tile, `pack ${pack.size} @ ${discountPercent}`).not.toContain("price-was");
        expect(tile, `pack ${pack.size} @ ${discountPercent}`).not.toContain("per match");
        expect(tile).toContain(EN[pack.labelKey]!);
        checked++;
      }
    }
    expect(checked).toBe(STREAM_CREDIT_PACKS.length * 2);
  });

  it("refuses a percent the switch can never store rather than drawing a guessed price", () => {
    for (const discountPercent of [0, 4, 91, 100, 50.5]) {
      expect(() => html({ discountPercent }), String(discountPercent)).toThrow(RangeError);
    }
  });
});

describe("BuyStreamCredits with no sale (the empty case): the markup is today's", () => {
  it("omitted, null and undefined are one markup, and it has no struck price, no chip and no wrapper", () => {
    const omitted = html();
    expect(html({ discountPercent: null })).toBe(omitted);
    expect(html({ discountPercent: undefined })).toBe(omitted);
    for (const needle of ["discount-chip", "price-was", "price-now", "<s ", "sr-only"]) expect(omitted, needle).not.toContain(needle);
  });

  it("the 5-pack tile is exactly what it printed before the switch existed (captured from the tree before the change)", () => {
    // Pinned as a literal: the price and the per-match lines are the touched elements; the surrounding classes are not.
    expect(tileOf(html(), 5)).toContain(
      '<span class="block text-sm text-slate-600">£7.49</span><span class="block text-xs text-slate-600">£1.50 per match</span>',
    );
    expect(tileOf(html({ currency: "usd" }), 1)).toContain(
      '<span class="block text-sm text-slate-600">$1.99</span><span class="block text-xs text-slate-600">$1.99 per match</span>',
    );
  });

  it("every tile in every currency prints the list price and the list per-match figure", () => {
    let checked = 0;
    for (const row of PACK_SALE_AT_50) {
      const tile = tileOf(html({ currency: row.currency }), row.size);
      expect(tile, `${row.size}/${row.currency}`).toContain(
        `<span class="block text-sm text-slate-600">${fmt(OWNER_PACK_PRICES[row.size][row.currency], row.currency)}</span>`,
      );
      expect(perMatchOf(tile), `${row.size}/${row.currency}`).toBe(EN["stream.credits.perMatch"]!.replace("{price}", fmt(row.listPerMatch, row.currency)));
      checked++;
    }
    expect(checked).toBe(12);
  });
});

describe("BuyStreamCredits: the checkout request on sale", () => {
  const flush = () => new Promise<void>((r) => setImmediate(r));
  const byTestId = (tree: ReactElement[], id: string) => tree.find((el) => propsOf(el)["data-testid"] === id);
  const tap = async (discountPercent: number | null, size: number): Promise<unknown> => {
    checkout.fetch.mockClear();
    const island = renderIsland(BuyStreamCredits, { orgId: "org-1", currency: "gbp", discountPercent });
    const tile = byTestId(island.tree(), `credits-stream-buy-pack-${size}`);
    (propsOf(tile!).onClick as () => void)();
    await flush();
    expect(checkout.fetch).toHaveBeenCalledTimes(1);
    return checkout.fetch.mock.calls[0]![0];
  };

  it("is the same body as today's: org, pack and the Settings return - no percent, no coupon, no price (the server reads the sale at the click)", async () => {
    let checked = 0;
    for (const size of [1, 5, 20]) {
      const onSale = await tap(50, size);
      const off = await tap(null, size);
      expect(onSale, `pack ${size}`).toEqual({ orgId: "org-1", pack: size, returnTo: "settings" });
      expect(onSale, `pack ${size}: identical to the no-sale body`).toEqual(off);
      expect(Object.keys(onSale as object).sort(), `pack ${size}`).toEqual(["orgId", "pack", "returnTo"]);
      checked++;
    }
    expect(checked).toBe(3);
  });
});
