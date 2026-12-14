// A3 fix round 1 (I1): the Online Chess receipt and its price line when credit packs are OFF sale. A short balance used to read "Buy credits"
// and open a chooser whose body (`BuyStreamCredits`) draws nothing; the line's "Buy more" went to a page that sells nothing. Both are driven the
// way a browser does (the hook harness), with the REAL on-sale registry flipped (the JSON module replaced by a mutable object) and the REAL
// `BuyStreamCredits` standing in the chooser slot, so what is asserted is what the organiser would be left looking at.
//
// Expected figures are the rulebook's (64 with the Fair-play camera costs 8 credits; the packs are 1, 5 and 20), not read from the receipt.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

const reg = vi.hoisted(() => ({ registry: {} as Record<string, boolean> }));
vi.mock("@/config/on-sale.json", async (importOriginal) => {
  const actual = await importOriginal<{ default: Record<string, boolean> }>();
  Object.assign(reg.registry, actual.default);
  return { default: reg.registry };
});

import { propsOf, renderIsland } from "@/components/__tests__/_hook-harness";
import { DictProvider } from "@/components/i18n/dict-provider";
import enUi from "@/dictionaries/en/ui.json";
import esUi from "@/dictionaries/es/ui.json";
import frUi from "@/dictionaries/fr/ui.json";
import nlUi from "@/dictionaries/nl/ui.json";
import type { Dict } from "@/lib/i18n-constants";
import type { PayBody, ReceiptQuote } from "@/lib/online-receipt";
import { quoteOf, OLD_RATE } from "@/lib/__tests__/_receipt-quote";
import { OnlinePriceLine } from "../price-line";
import { OnlineReceipt, type OnlineReceiptProps, type ReceiptFacts } from "../receipt";
import { expandAll, textOfAll } from "./_receipt-tree";

const EN = enUi as Record<string, string>;
const SIZES = [1, 5, 20] as const;
const setPacks = (on: Partial<Record<(typeof SIZES)[number], boolean>>) => {
  for (const s of SIZES) reg.registry[`stream_pack_${s}`] = on[s] ?? true;
};
beforeEach(() => setPacks({}));

const FACTS: ReceiptFacts = { planCap: null, held: 0, rounds: 0, cameras: true, creditsPer16: OLD_RATE, paid: null, storedSize: 64, viewerPlan: "pro" };
const flush = async () => {
  for (let i = 0; i < 6; i++) await new Promise((r) => setTimeout(r, 0));
};
// The org holds `held` credits against the 8 a 64 with the camera costs.
function make(held: number, extra: Partial<OnlineReceiptProps> = {}) {
  const renderBuy = vi.fn(({ pack }: { pack: number }) => <div data-testid="buy-stub" data-pack={pack} />);
  const onConfirm = vi.fn(async (body: PayBody): Promise<void> => { void body; });
  const props: OnlineReceiptProps = {
    mode: "pay",
    facts: FACTS,
    size: 64,
    quote: null,
    readQuote: vi.fn(async (c: { size: 64; cameras: boolean }): Promise<ReceiptQuote> => quoteOf({ size: c.size, cameras: c.cameras, pack: held })) as OnlineReceiptProps["readQuote"],
    onConfirm,
    renderBuy: renderBuy as OnlineReceiptProps["renderBuy"],
    onClose: vi.fn(),
    ...extra,
  };
  const island = renderIsland(OnlineReceipt, props);
  const els = () => expandAll(island.tree());
  const by = (id: string) => els().find((e) => propsOf(e)["data-testid"] === id);
  return {
    renderBuy, onConfirm, by, has: (id: string) => by(id) !== undefined,
    label: () => textOfAll([by("online-receipt-confirm")!]),
    root: () => propsOf(by("online-receipt")!),
    press: () => (propsOf(by("online-receipt-confirm")!).onClick as () => unknown)(),
    text: () => textOfAll([island.tree()[0]!]),
  };
}

describe("a short balance with EVERY pack off sale", () => {
  it("does not read Buy credits: the button is off and says credits are not on sale, the receipt says how short and why, and nothing opens", async () => {
    setPacks({ 1: false, 5: false, 20: false });
    const m = make(5); // 8 owed, 5 held: 3 short
    await flush();
    expect(m.label()).toBe(EN["onlineChess.receipt.confirm.offSale"]);
    expect(m.label()).not.toBe(EN["onlineChess.receipt.confirm.buy"]);
    expect(m.root()["data-confirm"]).toBe("none");
    expect(propsOf(m.by("online-receipt-confirm")!).disabled).toBe(true);
    expect(textOfAll([m.by("online-receipt-off-sale")!])).toBe(`This needs 8 credits and you have 5. You are 3 credits short. ${EN["onlineChess.receipt.offSale"]}`);
    expect(m.has("online-receipt-short"), "the Buy credits sentence is not drawn").toBe(false);
    await m.press();
    expect(m.renderBuy, "no chooser is ever drawn").not.toHaveBeenCalled();
    expect(m.has("buy-stub")).toBe(false);
    expect(m.root()["data-view"]).toBe("receipt");
    expect(m.onConfirm, "and nothing is paid").not.toHaveBeenCalled();
  });

  it("the debit that finds the balance short (402 no credits) reads the same: the receipt stays, no chooser", async () => {
    const { ApiV1Error } = await import("@/lib/client-v1");
    const { ONLINE_PACKAGE_CODES } = await import("@/lib/online-chess-package");
    setPacks({ 1: false, 5: false, 20: false });
    const onConfirm = vi.fn(async (): Promise<void> => {
      throw new ApiV1Error("no credits", 402, ONLINE_PACKAGE_CODES.noCredits, { owed: 8, balance: 5 });
    });
    const m = make(20, { onConfirm }); // the quote says payable; the debit finds only 5
    await flush();
    expect(m.root()["data-confirm"], "premise: a payable quote").toBe("pay");
    await m.press();
    await flush();
    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(m.label()).toBe(EN["onlineChess.receipt.confirm.offSale"]);
    expect(m.root()["data-confirm"]).toBe("none");
    expect(m.renderBuy).not.toHaveBeenCalled();
  });

  it("the new words exist in all four locales (not the English key echoed back)", () => {
    let checked = 0;
    for (const [lang, d] of [["en", enUi], ["es", esUi], ["fr", frUi], ["nl", nlUi]] as const) {
      for (const k of ["onlineChess.receipt.confirm.offSale", "onlineChess.receipt.offSale"]) {
        const v = (d as Record<string, string>)[k];
        expect(typeof v, `${lang} ${k}`).toBe("string");
        expect(v!.length, `${lang} ${k}`).toBeGreaterThan(5);
        if (lang !== "en") expect(v, `${lang} ${k} is translated`).not.toBe(EN[k]);
        checked++;
      }
    }
    expect(checked).toBe(8);
  });
});

describe("a short balance with only the COVERING pack off sale", () => {
  it("still reads Buy credits, and the chooser is handed the next pack up (3 short: the 5 pack is off, so the 20 pack)", async () => {
    setPacks({ 5: false });
    const m = make(5);
    await flush();
    expect(m.label()).toBe(EN["onlineChess.receipt.confirm.buy"]);
    expect(propsOf(m.by("online-receipt-short")!)["data-pack"]).toBe(20);
    await m.press();
    expect(m.renderBuy).toHaveBeenCalledWith({ pack: 20, size: 64, cameras: true });
    expect(propsOf(m.by("buy-stub")!)["data-pack"]).toBe(20);
  });

  it("sweep: the pack handed over is never one that is off sale (every single pack switched off, shortfalls 1, 3 and 6)", async () => {
    let checked = 0;
    for (const off of SIZES) {
      for (const held of [7, 5, 2]) { // 8 owed: 1, 3 and 6 short
        setPacks({ [off]: false });
        const m = make(held);
        await flush();
        const handed = propsOf(m.by("online-receipt-short")!)["data-pack"] as number;
        expect(handed, `pack ${off} off, held ${held}`).not.toBe(off);
        expect(SIZES as readonly number[], `pack ${off} off, held ${held}`).toContain(handed);
        checked++;
      }
    }
    expect(checked).toBe(9);
  });
});

describe("the price line's Buy more", () => {
  const html = (props: Partial<Parameters<typeof OnlinePriceLine>[0]> = {}) =>
    renderToStaticMarkup(
      <DictProvider dict={enUi as Dict} locale="en">
        <OnlinePriceLine quote={{ price: 8, balance: 3 }} buyMoreHref="/o/acme/settings/credits?kind=stream" {...props} />
      </DictProvider>,
    );

  it("is drawn while any pack is on sale, as a link and as a button", () => {
    expect(html()).toContain('data-testid="online-buy-more"');
    expect(html({ buyMoreHref: undefined, onBuyMore: () => {} })).toMatch(/<button[^>]*data-testid="online-buy-more"/);
    setPacks({ 1: false, 5: false });
    expect(html(), "one pack left is enough").toContain('data-testid="online-buy-more"');
  });

  it("is not drawn with every pack off, link or button, and leaves no dangling separator; the price and the balance still read", () => {
    setPacks({ 1: false, 5: false, 20: false });
    for (const markup of [html(), html({ buyMoreHref: undefined, onBuyMore: () => {} })]) {
      expect(markup).not.toContain("online-buy-more");
      expect(markup).not.toContain(EN["stream.phone.buyMore"]!);
      const text = markup.replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim();
      expect(text).toContain("Online Chess: 8 credits · You have 3 credits");
      expect(text, "no separator after the last figure").not.toMatch(/You have 3 credits ·\s*$/);
      expect(markup).toContain('data-short="true"');
    }
  });
});
