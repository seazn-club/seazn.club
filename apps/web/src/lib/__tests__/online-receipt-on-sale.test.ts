// A3 fix round 1 (I1): the receipt's Buy credits is offered only while a stream pack is ON SALE, and it names a covering pack only from the
// packs on sale. The switch is the registry itself (the JSON module replaced by a mutable object), so the REAL `streamPacksOnSale` and the
// real `confirmOf` run against a flipped switch.
//
// Expected values are the rulebook's: the pack catalogue is 1, 5 and 20 credits (lib/stream-credit-packs.ts declares it; asserted below against
// the catalogue itself, so a changed catalogue reds here instead of leaving a stale table), and a shortfall is covered by the smallest pack on sale
// that holds it, else the largest on sale.
import { beforeEach, describe, expect, it, vi } from "vitest";

const reg = vi.hoisted(() => ({ registry: {} as Record<string, boolean> }));
vi.mock("@/config/on-sale.json", async (importOriginal) => {
  const actual = await importOriginal<{ default: Record<string, boolean> }>();
  Object.assign(reg.registry, actual.default);
  return { default: reg.registry };
});

import { STREAM_CREDIT_PACKS } from "@/lib/stream-credit-packs";
import { confirmOf, payBodyOf, smallestCoveringPack } from "@/lib/online-receipt";
import { initialReceipt, receiptReducer } from "@/lib/online-receipt-state";
import { quoteOf } from "./_receipt-quote";

const SIZES = [1, 5, 20] as const;
const setPacks = (on: Partial<Record<(typeof SIZES)[number], boolean>>) => {
  for (const s of SIZES) reg.registry[`stream_pack_${s}`] = on[s] ?? true;
};
beforeEach(() => setPacks({}));

// 64 with the camera costs 8 credits; an org holding `pack` credits is `8 - pack` short.
const shortQuote = (held: number) => quoteOf({ size: 64, cameras: true, pack: held });

describe("the catalogue the tables below stand on", () => {
  it("is the 1 / 5 / 20 credit packs, each a pack of as many credits as its size", () => {
    expect(STREAM_CREDIT_PACKS.map((p) => [p.size, p.credits])).toEqual([[1, 1], [5, 5], [20, 20]]);
  });
});

describe("smallestCoveringPack chooses among the packs ON SALE", () => {
  it("all on: the smallest that holds the shortfall (1 -> 1, 3 -> 5, 6 -> 20, 40 -> the largest)", () => {
    let checked = 0;
    for (const [short, pack] of [[1, 1], [3, 5], [5, 5], [6, 20], [40, 20]] as const) {
      expect(smallestCoveringPack(short), `short ${short}`).toBe(pack);
      checked++;
    }
    expect(checked).toBe(5);
  });

  it("the covering pack off: the next one up covers it; the largest off: the largest left (sweep, 5 cells)", () => {
    let checked = 0;
    // [shortfall, the pack that covers it with all on, the packs off, the pack chosen instead]
    const cells = [
      [1, 1, { 1: false }, 5],
      [3, 5, { 5: false }, 20],
      [5, 5, { 5: false }, 20],
      [6, 20, { 20: false }, 5],
      [40, 20, { 20: false }, 5],
    ] as const;
    for (const [short, covers, off, instead] of cells) {
      expect(smallestCoveringPack(short), `premise: ${short} is covered by ${covers} while all are on`).toBe(covers);
      setPacks(off);
      expect(smallestCoveringPack(short), `short ${short} with ${JSON.stringify(off)} off`).toBe(instead);
      setPacks({});
      checked++;
    }
    expect(checked).toBe(5);
  });

  it("only one pack on sale is every answer, and none on sale is a refusal, never a pack nobody can buy", () => {
    setPacks({ 1: false, 5: false });
    expect([1, 5, 20].map((n) => smallestCoveringPack(n))).toEqual([20, 20, 20]);
    setPacks({ 1: false, 5: false, 20: false });
    expect(() => smallestCoveringPack(3)).toThrow(RangeError);
  });

  it("the shortfall guard still holds with packs off (0, a fraction and NaN are refused first)", () => {
    setPacks({ 5: false });
    for (const bad of [0, 0.5, Number.NaN, -1]) expect(() => smallestCoveringPack(bad), String(bad)).toThrow(RangeError);
  });
});

describe("confirmOf: Buy credits only while some pack is on sale", () => {
  it("a short balance with every pack on sale is Buy credits, carrying the covering pack (the positive pair)", () => {
    expect(confirmOf(shortQuote(5))).toEqual({ kind: "buy", shortBy: 3, owed: 8, balance: 5, pack: 5 });
  });

  it("the same short balance with every pack OFF sale confirms nothing: none / off_sale, and sends nothing", () => {
    setPacks({ 1: false, 5: false, 20: false });
    expect(confirmOf(shortQuote(5))).toEqual({ kind: "none", why: "off_sale" });
    expect(payBodyOf(shortQuote(5))).toBeNull();
  });

  it("with only the covering pack off it still buys, from the next pack up", () => {
    setPacks({ 5: false });
    expect(confirmOf(shortQuote(5))).toEqual({ kind: "buy", shortBy: 3, owed: 8, balance: 5, pack: 20 });
  });

  it("the sale switch speaks only for a SHORT balance: a payable, a move-down and a no-money quote read the same with every pack off", () => {
    const on = [quoteOf({ size: 64, cameras: true, pack: 10 }), quoteOf({ size: 16, paid: { size: 64, camerasPaid: false }, pack: 0, monthly: 0 }), quoteOf({ size: 64, paid: { size: 64, camerasPaid: false } })];
    const before = on.map((q) => confirmOf(q));
    setPacks({ 1: false, 5: false, 20: false });
    expect(on.map((q) => confirmOf(q))).toEqual(before);
    expect(before.map((c) => c.kind)).toEqual(["pay", "moveDown", "change"]);
  });

  it("an inconsistent short quote stays inconsistent: the figures disagree before the shop is asked about", () => {
    setPacks({ 1: false, 5: false, 20: false });
    const q = { ...shortQuote(5), shortBy: 2 };
    expect(confirmOf(q)).toEqual({ kind: "none", why: "inconsistent" });
  });
});

describe("the receipt's state never opens a chooser with nothing in it", () => {
  const start = (quote: ReturnType<typeof shortQuote>) =>
    initialReceipt({ mode: "pay", size: 64, quote, paid: null, cameras: true, setting: true });

  it("Buy credits press: with the packs on the view turns to buy; with every pack off it stays on the receipt", () => {
    const q = shortQuote(5);
    expect(receiptReducer(start(q), { type: "buy" }).view, "premise: on sale it opens").toBe("buy");
    setPacks({ 1: false, 5: false, 20: false });
    expect(receiptReducer(start(q), { type: "buy" }).view).toBe("receipt");
  });
});
