// The Seazn credit tiles in the fixture console (components/v2/fixture-stream-panel/credits.tsx `creditsCard`) while the `stream_credit_packs`
// sale is on (discount switch spec 2026-12-13, Task 3b): the Phone tab's chooser (`PhoneTabBody`) and the flag-off credits section
// (`StreamCreditsBody`) draw the SAME chooser through ONE render function, so both are driven here. Option A on every tile: the list price
// struck through, the sale price beside it, a small "N% off" chip, and the per-match line over what the buyer pays.
//
// Static markup (no DOM in this workspace; the container -> body wiring is proven beside the container's own tests in
// fixture-stream-panel.test.tsx, and the server -> context wiring in server/__tests__/stream-panel-context.test.ts). The dictionaries are the
// REAL files; every expected figure is a hand-worked literal from `_stream-pack-sale-literals.ts`, the list prices the owner's ruling.
//
// Mutant table (each applied once by hand; results in the report):
//   C1 per-match   draw the LIST per-match line on a sale tile                  -> "every pack in every currency" (both hosts)
//   C2 prop        `creditsCard` ignores the `discountPercent` it is handed      -> "the 5-pack tile..." (both hosts)
//   C3 OFF branch  draw the struck price / chip with no sale                    -> "with no sale the markup is today's"
//   C4 hosts       a host that does not hand the percent to the render function  -> "the Phone tab's body" / "the credits section's body"
import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";
import path from "node:path";

vi.mock("next/dynamic", () => ({ default: () => () => null }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/o/org/c/comp/d/div",
  useSearchParams: () => new URLSearchParams(""),
}));

import { PhoneTabBody, StreamCreditsBody, type PhoneTabBodyProps, type StreamCreditsBodyProps } from "@/components/v2/fixture-stream-panel";
import { DictProvider } from "@/components/i18n/dict-provider";
import { formatMinor, type Currency } from "@/lib/currency";
import { STREAM_CREDIT_PACKS } from "@/lib/stream-credit-packs";
import { OWNER_PACK_PRICES } from "@/lib/__tests__/_owner-prices";
import { PACK_SALE_AT_50 } from "@/lib/__tests__/_stream-pack-sale-literals";
import type { Dict } from "@/lib/i18n-constants";

const dictFile = (loc: string): Record<string, string> =>
  JSON.parse(readFileSync(path.join(process.cwd(), "src/dictionaries", loc, "ui.json"), "utf8"));
const EN = dictFile("en");

const PHONE = {
  code: { issuedAt: "2026-09-14T11:00:00.000Z", state: "active", endCause: null },
  phone: {
    present: true, silent: false, notResponding: false, model: "Pixel 8", appVersion: "capture/2", mode: "operator", state: "paired", notReady: null,
    notReadyShown: false, health: null, startFailed: null, pairedAt: "2026-09-14T11:05:00.000Z", lastBeatAt: "2026-09-14T11:59:55.000Z", elapsedMs: 5_000,
    beat: { battery: null, bitrateKbps: null, delivery: null, thermal: null, dataUsedMB: null }, farPoll: false,
  },
  destination: null, lastTakeover: null, auto: null, legacy: false, finished: false, session: null, court: null,
} as unknown as PhoneTabBodyProps["phone"];
const BODY: PhoneTabBodyProps = {
  fixtureId: "f-1", view: null, balance: 0, targets: { status: "ok", list: [] }, busy: false, createError: null, checkoutError: null,
  selectedTargetId: null, phone: PHONE, code: { status: "ok", text: "x", image: null }, codeOpen: false, now: new Date("2026-09-14T12:00:00Z"),
  copied: false, showBuy: false, planGate: false, stopFailed: false, checkoutOpen: false, currency: "gbp", split: null, monthlyAllowance: 0,
  restart: null, youtube: null, pickFailed: false, costs: null, phoneLostMinutes: 20, autoStopMinutes: 3, pasteCodeShown: false, autoPending: null,
  autoFailed: false, takeoverDismissedAt: null, tz: "Europe/London", onToggleAuto: () => {}, onDismissTakeover: () => {}, onSelectTarget: () => {},
  onPickAnother: () => {}, pickerOpenSignal: 0, onRetryTargets: () => {}, onGoLive: () => {}, safetyNotice: false, onDismissSafety: () => {},
  onStop: () => {}, onCancel: () => {}, onBuy: () => {}, onAgain: () => {}, onCopy: () => {}, onToggleCode: () => {}, onReissue: () => {},
  onRetryCode: () => {}, qrFailed: false, onRetryQr: () => {}, onShowBuy: () => {}, onTileIntent: () => {},
  score: { available: true, stored: null, sportKey: "football", modeFailed: false, onMode: () => {} },
  replayActions: { deleting: null, failed: null, gone: new Set(), onDelete: () => {}, downloading: null, downloadFailed: null, onDownload: () => {} },
} as PhoneTabBodyProps;
const CREDITS: StreamCreditsBodyProps = {
  balance: 0, split: null, monthlyAllowance: 0, currency: "gbp", busy: false, showBuy: false, planGate: false, checkoutOpen: false, checkoutError: null,
  onBuy: () => {}, onShowBuy: () => {}, onTileIntent: () => {},
};

/** The two hosts of the chooser: the Phone tab's body and the flag-off credits section's body. Both at balance 0, where the chooser IS the section. */
type Over = { currency?: Currency; discountPercent?: number | null };
const HOSTS: Record<string, (o: Over) => string> = {
  "the Phone tab's body": (o) => renderToStaticMarkup(<PhoneTabBody {...BODY} {...o} />),
  "the credits section's body": (o) => renderToStaticMarkup(<StreamCreditsBody {...CREDITS} {...o} />),
};

/** The markup of one tile (the whole `<button>`), by its pack. */
const tileOf = (markup: string, size: number): string => {
  const m = markup.match(new RegExp(`<button[^>]*data-testid="stream-buy-pack-${size}"[^>]*>([\\s\\S]*?)</button>`));
  if (!m) throw new Error(`no tile for pack ${size}`);
  return m[1]!;
};
const textOf = (markup: string, id: string): string => {
  const m = markup.match(new RegExp(`<(\\w+)[^>]*data-testid="${id}"[^>]*>([\\s\\S]*?)</\\1>`));
  if (!m) throw new Error(`no element carries data-testid="${id}"`);
  return m[2]!.replace(/<[^>]*>/g, "");
};
const perMatchOf = (tile: string): string | null => tile.match(/>([^<>]*per match)</)?.[1] ?? null;
const fmt = (minor: number, currency: Currency, locale?: string) => formatMinor(minor, currency, locale);

describe.each(Object.entries(HOSTS))("%s on sale", (host, render) => {
  it("the 5-pack tile in gbp at 50 percent: the struck list price, the sale price, the chip, and per match over what the buyer pays", () => {
    const tile = tileOf(render({ discountPercent: 50 }), 5);
    expect(textOf(tile, "price-was"), host).toBe("£7.49");
    expect(textOf(tile, "price-now"), host).toBe("£3.74");
    expect(textOf(tile, "discount-chip"), host).toBe("50% off");
    expect(perMatchOf(tile), host).toBe("£0.75 per match");
    expect(tile, `${host}: the list per-match line is gone`).not.toContain("£1.50");
    // The tile's own price is text-sm (14px); a 17px strike beside it would out-shout the price it is struck from.
    expect(tile, host).toMatch(/<s [^>]*class="[^"]*\btext-xs\b/);
    expect(tile, host).not.toContain("text-[17px]");
  });

  it("every pack in every currency: struck list price, sale price and per match are the hand-worked literals", () => {
    let checked = 0;
    for (const row of PACK_SALE_AT_50) {
      const tile = tileOf(render({ currency: row.currency, discountPercent: 50 }), row.size);
      const where = `${host} ${row.size}/${row.currency}`;
      expect(textOf(tile, "price-was"), where).toBe(fmt(OWNER_PACK_PRICES[row.size][row.currency], row.currency));
      expect(textOf(tile, "price-now"), where).toBe(fmt(row.pay, row.currency));
      expect(textOf(tile, "discount-chip"), where).toBe("50% off");
      expect(perMatchOf(tile), where).toBe(EN["stream.credits.perMatch"]!.replace("{price}", fmt(row.perMatch, row.currency)));
      expect(row.perMatch, `${where}: a mutant that kept the list line would pass on a row where the two agree`).not.toBe(row.listPerMatch);
      checked++;
    }
    expect(checked, "anti-vacuity: 3 packs x 4 currencies").toBe(STREAM_CREDIT_PACKS.length * 4);
  });

  it("one switch sales every tile, and the popular tile keeps its own chip beside the sale chip", () => {
    const out = render({ discountPercent: 50 });
    let chips = 0;
    for (const pack of STREAM_CREDIT_PACKS) {
      expect(tileOf(out, pack.size), `${host} pack ${pack.size}`).toContain('data-testid="discount-chip"');
      chips++;
    }
    expect(chips).toBe(3);
    expect(tileOf(out, 5), host).toContain(EN["stream.credits.popular"]!);
  });

  it("a currency the pack has no price in shows no price, no chip and does not throw, with or without a sale", () => {
    let checked = 0;
    for (const discountPercent of [null, 50]) {
      const out = render({ currency: "jpy" as unknown as Currency, discountPercent });
      for (const pack of STREAM_CREDIT_PACKS) {
        const tile = tileOf(out, pack.size);
        for (const needle of ["discount-chip", "price-was", "per match"]) expect(tile, `${host} pack ${pack.size} @ ${discountPercent}: ${needle}`).not.toContain(needle);
        expect(tile).toContain(EN[pack.labelKey]!);
        checked++;
      }
    }
    expect(checked).toBe(STREAM_CREDIT_PACKS.length * 2);
  });

  it("refuses a percent the switch can never store rather than drawing a guessed price", () => {
    for (const discountPercent of [0, 4, 91, 100, 50.5]) {
      expect(() => render({ discountPercent }), `${host} ${discountPercent}`).toThrow(RangeError);
    }
  });
});

describe("the chooser reads its words from the active locale's dictionary", () => {
  it("the chip, the screen-reader line and the money follow the provider (English would collapse the four spellings into one)", () => {
    const chips = new Set<string>();
    let checked = 0;
    for (const loc of ["en", "es", "fr", "nl"] as const) {
      const d = dictFile(loc);
      for (const [host, el] of [
        ["the Phone tab's body", <PhoneTabBody key="p" {...BODY} currency="eur" discountPercent={50} />],
        ["the credits section's body", <StreamCreditsBody key="c" {...CREDITS} currency="eur" discountPercent={50} />],
      ] as const) {
        const tile = tileOf(renderToStaticMarkup(<DictProvider dict={d as Dict} locale={loc}>{el}</DictProvider>), 5);
        const chip = textOf(tile, "discount-chip");
        expect(chip, `${host} ${loc}`).toBe(d["discount.chip"]!.replace("{percent}", "50"));
        expect(tile, `${host} ${loc}: the screen-reader line`).toContain(d["discount.was"]!.replace("{price}", fmt(849, "eur", loc)));
        expect(textOf(tile, "price-now"), `${host} ${loc}: the money`).toBe(fmt(424, "eur", loc));
        chips.add(chip);
        checked++;
      }
    }
    expect(checked).toBe(8);
    expect(chips.size, "four locales, four spellings").toBe(4);
  });
});

describe.each(Object.entries(HOSTS))("%s with no sale (the empty case): the markup is today's", (host, render) => {
  it("omitted, null and undefined are one markup, with no struck price, no chip and no sale wrapper", () => {
    const omitted = render({});
    expect(render({ discountPercent: null }), host).toBe(omitted);
    expect(render({ discountPercent: undefined }), host).toBe(omitted);
    for (const needle of ["discount-chip", "price-was", "price-now", "<s "]) expect(omitted, `${host}: ${needle}`).not.toContain(needle);
  });

  it("the tiles are exactly what they printed before the switch existed (captured from the tree before the change)", () => {
    expect(tileOf(render({}), 5), host).toContain(
      '<span class="block text-sm text-slate-600">£7.49</span><span class="block text-[11px] text-slate-600">£1.50 per match</span>',
    );
    expect(tileOf(render({ currency: "usd" }), 1), host).toContain(
      '<span class="block text-sm text-slate-600">$1.99</span><span class="block text-[11px] text-slate-600">$1.99 per match</span>',
    );
  });

  it("every tile in every currency prints the list price and the list per-match figure", () => {
    let checked = 0;
    for (const row of PACK_SALE_AT_50) {
      const tile = tileOf(render({ currency: row.currency }), row.size);
      const where = `${host} ${row.size}/${row.currency}`;
      expect(tile, where).toContain(`<span class="block text-sm text-slate-600">${fmt(OWNER_PACK_PRICES[row.size][row.currency], row.currency)}</span>`);
      expect(perMatchOf(tile), where).toBe(EN["stream.credits.perMatch"]!.replace("{price}", fmt(row.listPerMatch, row.currency)));
      checked++;
    }
    expect(checked).toBe(12);
  });
});
