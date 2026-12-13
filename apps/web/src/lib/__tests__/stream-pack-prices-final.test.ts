// THE RULEBOOK for the Seazn-credit pack prices and the Event Pass price (design 2026-12-06 §2 and §6).
//
// The figures are the owner's, typed ONCE as literals in `_owner-prices.ts` and copied from the ruling, never read back from
// the module under test. Every surface that shows a price derives it from its source (`passPrice`, `streamPackAmountMinor`,
// a help `{{price:...}}` token), so no other test types them.
//
// Three things are pinned here:
//   1. The FINAL tripwire (M-3, the m10 residual). Once `STREAM_PACK_PRICES_FINAL` is true the table is money the owner ruled,
//      and it must equal the owner's literals. Flip the flag without them and it fails loudly, naming what to add.
//   2. The pack table and the Event Pass seed charge the owner's amount in every currency (a count is reported, and a
//      zero count fails).
//   3. Both drift guards (the pack's `streamPackPriceDrift` behind `resolveStreamPackPriceId`, the pass's `passPriceDrift`
//      behind `requirePassPriceInSync`) REFUSE a live Stripe price still at the superseded amount and ACCEPT one at the new
//      amount. That is the state between a deploy and `stripe:sync`: the table quotes the new price while Stripe still
//      carries the old one, and nobody may be charged an amount the page did not quote.
// "Credits bought at the old price stay spendable" is `server/usecases/__tests__/stream-credits-old-price.test.ts` (a ledger,
// so it needs a database).
// Sport: not applicable (billing and streaming copy, not a sport rule).
import { beforeEach, describe, expect, it, vi } from "vitest";
import stripePlans from "@/config/stripe-plans.json";
import { PASS_KEYS, SUPPORTED_CURRENCIES, passPrice } from "@/lib/currency";
import {
  STREAM_CREDIT_PACKS,
  STREAM_PACK_OPTION_CURRENCIES,
  STREAM_PACK_PRICES_FINAL,
  streamPackPriceDrift,
  type StreamCreditPack,
  type StreamPackSize,
} from "../stream-credit-packs";
import { passPriceDrift } from "../pass-price-drift";
import { forgetPassPriceDriftAlertsForTests, PassPriceDriftError, requirePassPriceInSync } from "../pass-price-guard";
import { forgetStreamPackDriftAlertsForTests, resolveStreamPackPriceId, StreamPackPriceDriftError } from "../relay-checkout";
import { tablePassPrice } from "./_pass-price-fixture";
import {
  OWNER_CURRENCIES,
  OWNER_PACK_PRICES,
  OWNER_PACK_SIZES,
  OWNER_PASS_PRICES,
  SUPERSEDED_PACK_PRICES,
  SUPERSEDED_PASS_PRICES,
  type OwnerCurrency,
  type OwnerPackSize,
} from "./_owner-prices";

// Only Stripe and the two reporting seams are doubled: the comparators and both guards are real.
const stripeMock = vi.hoisted(() => ({ list: vi.fn(), retrieve: vi.fn() }));
vi.mock("@/lib/stripe", () => ({ getStripe: () => ({ prices: { list: stripeMock.list, retrieve: stripeMock.retrieve } }) }));
const alertMock = vi.hoisted(() => ({ queue: vi.fn(async () => "row-id"), capture: vi.fn() }));
vi.mock("@/server/usecases/staff-alert", () => ({ queueStaffAlert: alertMock.queue }));
vi.mock("@/lib/sentry", () => ({ captureError: alertMock.capture }));

/** The owner-ruled price of each pack in every currency it is sold in, in that currency's minor unit (`gbp` included). */
type OwnerFinalPrices = Readonly<Record<StreamPackSize, Readonly<Record<string, number>>>>;

/** THE OWNER'S FINAL PRICES, the literals of `_owner-prices.ts` (2026-12-06; the 2026-11-17 "real" ruling they replace is there too). */
const OWNER_FINAL_PRICES: OwnerFinalPrices | null = OWNER_PACK_PRICES;

interface TablePack {
  size: StreamPackSize;
  gbpPence: number;
  options: Readonly<Record<string, number>>;
}

/** Every problem with the table, given the flag and the declared literals. Empty means the tripwire holds. `checked`
 *  counts the comparisons made, so a flipped flag that compared nothing cannot pass. */
function finalPriceProblems(
  final: boolean,
  declared: OwnerFinalPrices | null,
  packs: readonly TablePack[],
): { problems: string[]; checked: number } {
  if (!final) return { problems: [], checked: 0 };
  if (declared === null) {
    return {
      problems: [
        "STREAM_PACK_PRICES_FINAL is true, but stream-pack-prices-final.test.ts declares no owner-ruled prices: " +
          "write the ruled amount per pack and per currency into OWNER_FINAL_PRICES, as literals from the ruling",
      ],
      checked: 0,
    };
  }
  const problems: string[] = [];
  let checked = 0;
  for (const pack of packs) {
    const table: Record<string, number> = { gbp: pack.gbpPence, ...pack.options };
    const want = declared[pack.size] ?? {};
    for (const code of new Set([...Object.keys(table), ...Object.keys(want)])) {
      if (table[code] !== want[code]) {
        problems.push(`the ${pack.size}-pack charges ${table[code]} in ${code}; the owner ruled ${want[code]}`);
      }
      checked++;
    }
  }
  if (checked === 0) problems.push("the tripwire compared nothing");
  return { problems, checked };
}

describe("match-credit pack prices: the FINAL tripwire (M-3)", () => {
  it("the live table: passes while the prices are not final; once final, equals the owner's declared literals", ({ annotate }) => {
    const { problems, checked } = finalPriceProblems(STREAM_PACK_PRICES_FINAL, OWNER_FINAL_PRICES, STREAM_CREDIT_PACKS);
    // Failed as a message, so a red prints every problem IN FULL, remedy included - an equality diff truncates it.
    if (problems.length > 0) expect.fail(`the FINAL tripwire:\n${problems.join("\n")}`);
    if (STREAM_PACK_PRICES_FINAL) {
      expect(checked, "one comparison per pack and per currency").toBe(
        STREAM_CREDIT_PACKS.length * (1 + STREAM_PACK_OPTION_CURRENCIES.length),
      );
    } else {
      void annotate(
        "STREAM_PACK_PRICES_FINAL is false: the pack prices are not cleared for live Stripe and are not pinned here. " +
          "Flipping it to true forces the pin: this test then fails until OWNER_FINAL_PRICES holds the owner's ruled literals.",
      );
    }
  });

  it("the tripwire itself fires: flipped with no literals, flipped with a wrong or missing amount, and holds when they match", () => {
    // A synthetic table: the owner's amounts for the first two packs and no `inr` option, so a currency the ruling names and
    // the table lacks is a case, and the table is not a copy of the live one.
    const packs: TablePack[] = ([1, 5] as const).map((size) => ({
      size,
      gbpPence: OWNER_PACK_PRICES[size].gbp,
      options: { eur: OWNER_PACK_PRICES[size].eur, usd: OWNER_PACK_PRICES[size].usd },
    }));
    const withoutInr = (size: OwnerPackSize): Record<string, number> =>
      Object.fromEntries(Object.entries(OWNER_PACK_PRICES[size]).filter(([c]) => c !== "inr"));
    const exact: OwnerFinalPrices = { 1: withoutInr(1), 5: withoutInr(5), 20: withoutInr(20) };
    const wantGbp1 = OWNER_PACK_PRICES[1].gbp + 100;
    const wantEur5 = OWNER_PACK_PRICES[5].eur + 100;
    const cases: [string, boolean, OwnerFinalPrices | null, RegExp[]][] = [
      ["not final: nothing is pinned", false, null, []],
      ["flipped, nothing declared: fails loudly", true, null, [/declares no owner-ruled prices/]],
      [
        "flipped, a base price differs",
        true,
        { ...exact, 1: { ...exact[1], gbp: wantGbp1 } },
        [new RegExp(`1-pack charges ${OWNER_PACK_PRICES[1].gbp} in gbp; the owner ruled ${wantGbp1}`)],
      ],
      [
        "flipped, another currency's amount differs",
        true,
        { ...exact, 5: { ...exact[5], eur: wantEur5 } },
        [new RegExp(`5-pack charges ${OWNER_PACK_PRICES[5].eur} in eur; the owner ruled ${wantEur5}`)],
      ],
      [
        "flipped, a currency the ruling names is missing from the table",
        true,
        { ...exact, 1: { ...exact[1], inr: OWNER_PACK_PRICES[1].inr } },
        [new RegExp(`1-pack charges undefined in inr; the owner ruled ${OWNER_PACK_PRICES[1].inr}`)],
      ],
      ["flipped, and the table matches", true, exact, []],
    ];
    let checked = 0;
    for (const [name, final, declared, want] of cases) {
      const { problems } = finalPriceProblems(final, declared, packs);
      expect(problems.length, name).toBe(want.length);
      want.forEach((re, i) => expect(problems[i], name).toMatch(re));
      checked++;
    }
    expect(checked).toBe(cases.length);
  });
});

describe("the 2026-12-06 prices: the pack table and the Event Pass seed charge the owner's amount in every currency", () => {
  it("the owner's literals are a complete, moved table (the oracle can witness a regression)", () => {
    let checked = 0;
    for (const size of OWNER_PACK_SIZES) {
      for (const c of OWNER_CURRENCIES) {
        expect(OWNER_PACK_PRICES[size][c], `${size}-pack ${c}`).toBeGreaterThan(0);
        expect(OWNER_PACK_PRICES[size][c], `${size}-pack ${c} must differ from the superseded price`).not.toBe(SUPERSEDED_PACK_PRICES[size][c]);
        checked++;
      }
    }
    for (const c of OWNER_CURRENCIES) {
      expect(OWNER_PASS_PRICES[c], `pass ${c}`).toBeGreaterThan(0);
      expect(OWNER_PASS_PRICES[c], `pass ${c} must differ from the superseded price`).not.toBe(SUPERSEDED_PASS_PRICES[c]);
      checked++;
    }
    expect(checked).toBe(OWNER_PACK_SIZES.length * OWNER_CURRENCIES.length + OWNER_CURRENCIES.length);
    // The currencies the platform sells in are exactly the ones the ruling prices: a fifth one added without a ruling reds here.
    expect([...SUPPORTED_CURRENCIES].sort()).toEqual([...OWNER_CURRENCIES].sort());
  });

  it("every pack charges the owner's amount in gbp (the base) and in every option currency, and no pack is added or dropped", () => {
    expect(STREAM_CREDIT_PACKS.map((p) => p.size)).toEqual([...OWNER_PACK_SIZES]);
    expect([...STREAM_PACK_OPTION_CURRENCIES].sort()).toEqual(OWNER_CURRENCIES.filter((c) => c !== "gbp").sort());
    let checked = 0;
    for (const pack of STREAM_CREDIT_PACKS) {
      const want = OWNER_PACK_PRICES[pack.size as OwnerPackSize];
      expect(pack.gbpPence, `${pack.size}-pack gbp`).toBe(want.gbp);
      checked++;
      for (const c of STREAM_PACK_OPTION_CURRENCIES) {
        expect(pack.options[c], `${pack.size}-pack ${c}`).toBe(want[c]);
        checked++;
      }
    }
    expect(checked).toBe(OWNER_PACK_SIZES.length * OWNER_CURRENCIES.length);
  });

  it("the Event Pass seed carries the owner's amount in its base currency and in every other, and passPrice reads the same", () => {
    expect(stripePlans.passes, "one rung").toHaveLength(1);
    const pass = stripePlans.passes![0]!;
    const base = stripePlans.currency as OwnerCurrency;
    const seed: Record<string, number> = { [base]: pass.price.unit_amount, ...pass.price.currency_options };
    expect(Object.keys(seed).sort(), "an amount for every platform currency, and no stray one").toEqual([...OWNER_CURRENCIES].sort());
    expect(PASS_KEYS).toEqual(["event_pass"]);
    let checked = 0;
    for (const c of OWNER_CURRENCIES) {
      expect(seed[c], `seed ${c}`).toBe(OWNER_PASS_PRICES[c]);
      expect(passPrice(c, "event_pass"), `passPrice ${c}`).toBe(OWNER_PASS_PRICES[c]);
      checked++;
    }
    expect(checked).toBe(OWNER_CURRENCIES.length);
  });
});

/** A Stripe price as `prices.list` / `prices.retrieve` return it with `currency_options` expanded: gbp is the base, and Stripe
 *  echoes the base currency in the options once expanded. */
function livePackPrice(id: string, amounts: Readonly<Record<OwnerCurrency, number>>) {
  return {
    id,
    currency: "gbp",
    unit_amount: amounts.gbp,
    currency_options: Object.fromEntries(OWNER_CURRENCIES.map((c) => [c, { unit_amount: amounts[c] }])),
  };
}

const livePassPrice = (id: string, amounts: Readonly<Record<OwnerCurrency, number>>) => tablePassPrice("event_pass", id, { ...amounts });

describe("the Seazn-credit pack drift guard: a live price at the superseded amount is refused, one at the new amount is accepted", () => {
  beforeEach(() => {
    stripeMock.list.mockReset();
    stripeMock.retrieve.mockReset();
    alertMock.queue.mockClear();
    alertMock.capture.mockClear();
    forgetStreamPackDriftAlertsForTests();
    forgetPassPriceDriftAlertsForTests();
  });

  it("streamPackPriceDrift names every currency of a superseded price, with both numbers, and nothing for the new one", () => {
    let checked = 0;
    for (const pack of STREAM_CREDIT_PACKS) {
      const size = pack.size as OwnerPackSize;
      const stale = streamPackPriceDrift(pack, livePackPrice("price_old", SUPERSEDED_PACK_PRICES[size]));
      expect(
        [...stale].sort((a, b) => a.at.localeCompare(b.at)),
        `${size}-pack at the superseded amounts`,
      ).toEqual(
        OWNER_CURRENCIES.map((c) => ({ at: c, live: SUPERSEDED_PACK_PRICES[size][c], want: OWNER_PACK_PRICES[size][c] })).sort((a, b) =>
          a.at.localeCompare(b.at),
        ),
      );
      expect(streamPackPriceDrift(pack, livePackPrice("price_new", OWNER_PACK_PRICES[size])), `${size}-pack at the new amounts`).toEqual([]);
      checked++;
    }
    expect(checked).toBe(OWNER_PACK_SIZES.length);
  });

  it("one currency left at the old amount is enough to refuse (a price half-moved by hand)", () => {
    let checked = 0;
    for (const pack of STREAM_CREDIT_PACKS) {
      const size = pack.size as OwnerPackSize;
      for (const c of OWNER_CURRENCIES) {
        const half = { ...OWNER_PACK_PRICES[size], [c]: SUPERSEDED_PACK_PRICES[size][c] };
        expect(streamPackPriceDrift(pack, livePackPrice("price_half", half)), `${size}-pack, only ${c} stale`).toEqual([
          { at: c, live: SUPERSEDED_PACK_PRICES[size][c], want: OWNER_PACK_PRICES[size][c] },
        ]);
        checked++;
      }
    }
    expect(checked).toBe(OWNER_PACK_SIZES.length * OWNER_CURRENCIES.length);
  });

  it("the checkout's price resolver refuses a superseded live price (502, staff paged once) and resolves the new one, in sequence", async () => {
    let checked = 0;
    for (const pack of STREAM_CREDIT_PACKS as readonly StreamCreditPack[]) {
      const size = pack.size as OwnerPackSize;
      stripeMock.list.mockResolvedValue({ data: [livePackPrice(`price_old_${size}`, SUPERSEDED_PACK_PRICES[size])] });
      const refused = await resolveStreamPackPriceId(pack).then(() => null, (e: unknown) => e);
      expect(refused, `${size}-pack: the superseded price is refused`).toBeInstanceOf(StreamPackPriceDriftError);
      expect(refused).toMatchObject({ status: 502, code: "checkout_unavailable", lookupKey: pack.lookupKey, priceId: `price_old_${size}` });
      // The second call: still refused (the once-a-day alert does not make the guard once-only).
      await expect(resolveStreamPackPriceId(pack), `${size}-pack: the second call`).rejects.toBeInstanceOf(StreamPackPriceDriftError);
      // The sync re-mints the price: the same process now meets the new one and resolves it.
      stripeMock.list.mockResolvedValue({ data: [livePackPrice(`price_new_${size}`, OWNER_PACK_PRICES[size])] });
      await expect(resolveStreamPackPriceId(pack), `${size}-pack: the new price`).resolves.toBe(`price_new_${size}`);
      checked++;
    }
    expect(checked).toBe(OWNER_PACK_SIZES.length);
    expect(alertMock.queue, "one alert per drifted price, and none for an accepted one").toHaveBeenCalledTimes(OWNER_PACK_SIZES.length);
  });
});

describe("the Event Pass drift guard: a live price at the superseded amount is refused, one at the new amount is accepted", () => {
  beforeEach(() => {
    stripeMock.list.mockReset();
    stripeMock.retrieve.mockReset();
    alertMock.queue.mockClear();
    alertMock.capture.mockClear();
    forgetPassPriceDriftAlertsForTests();
  });

  it("passPriceDrift names every currency of a superseded price, with both numbers, and nothing for the new one", () => {
    const stale = passPriceDrift("event_pass", livePassPrice("price_old", SUPERSEDED_PASS_PRICES));
    expect([...stale].sort((a, b) => a.at.localeCompare(b.at))).toEqual(
      OWNER_CURRENCIES.map((c) => ({ at: c, live: SUPERSEDED_PASS_PRICES[c], want: OWNER_PASS_PRICES[c] })).sort((a, b) =>
        a.at.localeCompare(b.at),
      ),
    );
    expect(stale.length, "every currency moved").toBe(OWNER_CURRENCIES.length);
    expect(passPriceDrift("event_pass", livePassPrice("price_new", OWNER_PASS_PRICES))).toEqual([]);
  });

  it("one currency left at the old amount is enough to refuse (a price half-moved by hand)", () => {
    let checked = 0;
    for (const c of OWNER_CURRENCIES) {
      const half = { ...OWNER_PASS_PRICES, [c]: SUPERSEDED_PASS_PRICES[c] };
      expect(passPriceDrift("event_pass", livePassPrice("price_half", half)), `only ${c} stale`).toEqual([
        { at: c, live: SUPERSEDED_PASS_PRICES[c], want: OWNER_PASS_PRICES[c] },
      ]);
      checked++;
    }
    expect(checked).toBe(OWNER_CURRENCIES.length);
  });

  it("the checkout's guard refuses a superseded live price (502, staff paged once) and accepts the new one, in sequence", async () => {
    stripeMock.retrieve.mockResolvedValue(livePassPrice("price_old_pass", SUPERSEDED_PASS_PRICES));
    const refused = await requirePassPriceInSync("event_pass", "price_old_pass").then(() => null, (e: unknown) => e);
    expect(refused).toBeInstanceOf(PassPriceDriftError);
    expect(refused).toMatchObject({ status: 502, code: "checkout_unavailable", passKey: "event_pass", priceId: "price_old_pass" });
    // Every currency's superseded and new amount is named in the refusal the staff alert carries.
    for (const c of OWNER_CURRENCIES) {
      expect((refused as PassPriceDriftError).drift, c).toContain(`${c}: live ${SUPERSEDED_PASS_PRICES[c]}, table ${OWNER_PASS_PRICES[c]}`);
    }
    // The second call is refused again; the alert is once per price per day.
    await expect(requirePassPriceInSync("event_pass", "price_old_pass")).rejects.toBeInstanceOf(PassPriceDriftError);
    expect(alertMock.queue).toHaveBeenCalledTimes(1);
    // The sync re-mints the price: the same process now meets the new one.
    stripeMock.retrieve.mockResolvedValue(livePassPrice("price_new_pass", OWNER_PASS_PRICES));
    await expect(requirePassPriceInSync("event_pass", "price_new_pass")).resolves.toBeUndefined();
    expect(alertMock.queue, "an accepted price pages nobody").toHaveBeenCalledTimes(1);
  });
});
