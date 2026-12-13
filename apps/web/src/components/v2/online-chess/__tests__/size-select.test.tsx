// The Online Chess "Players, up to" select and its price line (spec 2026-11-23-online-chess-credits-design.md §8.1, §8.6; plan Task 11).
// Node render (`renderToStaticMarkup`, assertions anchored on `="` - an omitted prop is serialised as `"$undefined"` in a Next body) for
// what the organiser SEES, and the hook harness for what a pick DOES. The words are the English dictionary's; the numbers are the
// leaf's (the ladder, the rounds each size includes, the price table), never typed into the component and never read back from it.
//
// Anti-vacuity: every sweep reports how many options it checked, and zero is a failure.
import { CATALOGUE_RATE, OLD_RATE } from "@/lib/__tests__/_receipt-quote";
import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import type { ReactElement } from "react";
import { propsOf, renderIsland } from "@/components/__tests__/_hook-harness";
import { DictProvider } from "@/components/i18n/dict-provider";
import { CompetitionPassProvider } from "@/components/competition-pass-provider";
import type { ComponentProps } from "react";
import enUi from "@/dictionaries/en/ui.json";
import type { Dict } from "@/lib/i18n-constants";
import { ONLINE_SIZES, includedRounds, packagePrice, type OnlineSize } from "@/lib/online-chess-package";

import { OnlineSizeSelect, type OnlineSizeSelectProps } from "../size-select";
import { OnlinePriceLine } from "../price-line";

const EN = enUi as Record<string, string>;
const fill = (s: string, v: Record<string, string | number>) => s.replace(/\{(\w+)\}/g, (_m, k: string) => String(v[k]));

const BASE: OnlineSizeSelectProps = {
  value: 16,
  planCap: null,
  viewerPlan: "pro",
  held: 0,
  rounds: 0,
  cameras: false,
  creditsPer16: OLD_RATE,
  paid: null,
  onChange: () => {},
};
const html = (props: Partial<OnlineSizeSelectProps> = {}, layout?: Partial<ComponentProps<typeof CompetitionPassProvider>>) =>
  renderToStaticMarkup(
    <DictProvider dict={enUi as Dict} locale="en">
      {layout === undefined ? (
        <OnlineSizeSelect {...BASE} {...props} />
      ) : (
        <CompetitionPassProvider passKey={null} {...layout}>
          <OnlineSizeSelect {...BASE} {...props} />
        </CompetitionPassProvider>
      )}
    </DictProvider>,
  );
/** The select's options as the browser reads them: value, disabled, selected, text. Anchored on `="`. */
function optionsOf(markup: string): { value: string; disabled: boolean; selected: boolean; text: string }[] {
  return [...markup.matchAll(/<option value="([^"]*)"([^>]*)>([^<]*)<\/option>/g)].map((m) => ({
    value: m[1]!,
    disabled: /\sdisabled=""/.test(m[2]!),
    selected: /\sselected=""/.test(m[2]!),
    text: m[3]!.replaceAll("&amp;", "&"),
  }));
}
const optionText = (size: OnlineSize, rounds = includedRounds(size)) => fill(EN["onlineChess.size.option"]!, { size, rounds });

describe("OnlineSizeSelect: the four sizes on sale, each with its included rounds", () => {
  it("renders one option per size on the ladder, in order, each with the leaf's rounds, and the value selected", () => {
    const options = optionsOf(html({ value: 32 }));
    expect(options.map((o) => o.value)).toEqual(ONLINE_SIZES.map(String));
    expect(options.map((o) => o.text)).toEqual(ONLINE_SIZES.map((s) => optionText(s)));
    expect(options.map((o) => o.text)).toEqual(["16 · up to 6 rounds", "32 · up to 7 rounds", "64 · up to 8 rounds", "128 · up to 9 rounds"]);
    expect(options.filter((o) => o.selected).map((o) => o.value)).toEqual(["32"]);
    expect(options.every((o) => !o.disabled)).toBe(true);
  });

  it("carries the test id, the label and the help, and the select is the field's own control", () => {
    const markup = html();
    expect(markup).toContain('data-testid="online-size-select"');
    expect(markup).toContain(`>${EN["onlineChess.size.label"]}</span>`);
    expect(markup).toContain(EN["onlineChess.size.help"]!);
    expect(markup).toMatch(/<label[^>]*>[\s\S]*<select[^>]*data-testid="online-size-select"/); // label wraps its select
  });

  it("a size above the plan is disabled and names the plan; the others stay open (P17)", () => {
    const options = optionsOf(html({ planCap: 32, viewerPlan: "community" }));
    const plan = fill(EN["onlineChess.size.note.plan"]!, { plan: EN["onlineChess.size.plan.community"]! });
    expect(options.map((o) => o.disabled)).toEqual([false, false, true, true]);
    for (const o of options.filter((x) => x.disabled)) expect(o.text, o.value).toBe(`${optionText(Number(o.value) as OnlineSize)} · ${plan}`);
    for (const o of options.filter((x) => !x.disabled)) expect(o.text, o.value).not.toContain(plan);
    expect(plan).toBe("not on Community");
  });

  it("the plan reason names Community's own name, and an unknown plan says 'your plan'", () => {
    const text = (viewerPlan: OnlineSizeSelectProps["viewerPlan"]) => optionsOf(html({ planCap: 16, viewerPlan })).find((o) => o.value === "128")!.text;
    expect(text("community")).toContain("not on Community");
    expect(text("unknown")).toContain("not on your plan");
  });

  // Plan limits PR 4, D8 fix 1 (review I3): Pro holds 64, so "not on Pro" at 128 and 256 named no way on. The note names the next step
  // (`limitStep`): Pro with a pass on sale the Event Pass; a held pass bigger than Pro, or a plan above Pro, only that the size is above the
  // limit. The rows are the owner's rule; the sizes past a cap of 64 come from the ladder.
  it("a size past the limit names the next step: Pro the Event Pass, a held pass or Enterprise only the limit, never 'not on Pro'", () => {
    const pass = EN["onlineChess.size.note.pass"]!;
    const limit = EN["onlineChess.size.note.limit"]!;
    const cases: { name: string; props: Partial<OnlineSizeSelectProps>; layout?: Partial<ComponentProps<typeof CompetitionPassProvider>>; want: string }[] = [
      { name: "Pro, pass on sale (nothing mounted: the whole ladder is)", props: { viewerPlan: "pro" }, want: pass },
      { name: "Pro, the layout offers a rung", props: { viewerPlan: "pro" }, layout: { viewerPlan: "pro" }, want: pass },
      { name: "Pro, nothing left to sell (the layout says paid_plan)", props: { viewerPlan: "pro" }, layout: { viewerPlan: "pro", paidPlan: true, sellableRungs: [] }, want: limit },
      { name: "Enterprise", props: { viewerPlan: "enterprise" }, want: limit },
      { name: "Community holding a pass bigger than Pro", props: { viewerPlan: "community" }, layout: { passKey: "event_pass", passAbovePro: true }, want: limit },
    ];
    let checked = 0;
    for (const c of cases) {
      const past = optionsOf(html({ planCap: 64, ...c.props }, c.layout)).filter((o) => o.disabled);
      expect(past.map((o) => o.value), `${c.name}: the sizes past a cap of 64`).toEqual(["128"]);
      for (const o of past) {
        expect(o.text, `${c.name} / ${o.value}`).toBe(`${optionText(Number(o.value) as OnlineSize)} · ${c.want}`);
        expect(o.text).not.toContain("not on");
        checked++;
      }
    }
    expect(checked, "anti-vacuity: every case judged the size past the cap").toBe(cases.length);
  });

  it("a size below the places already held is disabled and says how many are held", () => {
    const options = optionsOf(html({ value: 64, held: 40 }));
    expect(options.map((o) => o.disabled)).toEqual([true, true, false, false]);
    expect(options[0]!.text).toBe(`${optionText(16)} · ${fill(EN["onlineChess.size.note.held"]!, { held: 40 })}`);
    expect(options[0]!.text).toContain("40 already entered");
  });

  it("a size with fewer rounds than the division counts is disabled and says so", () => {
    const options = optionsOf(html({ value: 64, rounds: 8 }));
    expect(options.map((o) => o.disabled)).toEqual([true, true, false, false]);
    expect(options[1]!.text).toBe(`${optionText(32)} · ${fill(EN["onlineChess.size.note.rounds"]!, { rounds: 8 })}`);
  });

  it("no value (no size holds the places and rounds): an empty option is selected, nothing is picked for the organiser", () => {
    const options = optionsOf(html({ value: null, rounds: 11 }));
    expect(options.filter((o) => o.selected).map((o) => o.value)).toEqual([""]);
    expect(options.filter((o) => o.value !== "")).toHaveLength(ONLINE_SIZES.length);
    expect(options.filter((o) => o.value !== "").every((o) => o.disabled)).toBe(true);
  });

  it("a PAID row labels each size with what moving to it costs or returns, and its own size 'paid'", () => {
    // Paid at 32 without cameras (2 credits at the old rate): 16 gives 1 back, 64 asks 2 more, 128 asks 6 more.
    const options = optionsOf(html({ value: 32, paid: { size: 32, camerasPaid: false, creditsPer16: OLD_RATE } }));
    const note = (size: OnlineSize) => options.find((o) => o.value === String(size))!.text.replace(`${optionText(size)} · `, "");
    expect(note(32)).toBe("paid");
    expect(note(16)).toBe("1 credit back");
    expect(note(64)).toBe("pay 2 more credits");
    expect(note(128)).toBe("pay 6 more credits");
    expect(options.filter((o) => o.selected).map((o) => o.value)).toEqual(["32"]);
  });

  it("a paid row's differences follow the leaf's price table, every size (sweep)", () => {
    let checked = 0;
    for (const paid of ONLINE_SIZES) {
      for (const camerasPaid of [false, true]) {
        const options = optionsOf(html({ value: paid, cameras: camerasPaid, paid: { size: paid, camerasPaid, creditsPer16: OLD_RATE } }));
        expect(options).toHaveLength(ONLINE_SIZES.length);
        for (const o of options) {
          const size = Number(o.value) as OnlineSize;
          const diff = packagePrice(size, camerasPaid, OLD_RATE) - packagePrice(paid, camerasPaid, OLD_RATE);
          const expected = diff === 0 ? "paid" : diff > 0 ? `pay ${diff} more credit${diff === 1 ? "" : "s"}` : `${-diff} credit${diff === -1 ? "" : "s"} back`;
          expect(o.text, `paid ${paid}${camerasPaid ? " + cameras" : ""} → ${size}`).toBe(`${optionText(size)} · ${expected}`);
          checked += 1;
        }
      }
    }
    expect(checked).toBe(ONLINE_SIZES.length * 2 * ONLINE_SIZES.length);
  });

  it("a frozen package reads only: the select is disabled", () => {
    const frozen = html({ value: 64, paid: { size: 64, camerasPaid: false, creditsPer16: OLD_RATE }, frozen: true });
    expect(frozen).toMatch(/<select[^>]*\sdisabled=""/);
    expect(html({ value: 64 })).not.toMatch(/<select[^>]*\sdisabled=""/);
  });

  it("disabled (a save in flight) greys the select, and option text carries no raw key", () => {
    expect(html({ disabled: true })).toMatch(/<select[^>]*\sdisabled=""/);
    expect(html({ planCap: 16, held: 20, rounds: 9, paid: { size: 32, camerasPaid: false, creditsPer16: OLD_RATE } })).not.toMatch(/onlineChess\./);
  });
});

describe("OnlineSizeSelect: the rate and a package bought while 256 was on sale", () => {
  it("a PAID row at the old rate shows its own value at that rate and every other size at the catalogue's (typed: 16 -> 2, 32 -> 4, 64 -> 8, 128 -> 16 at 2)", () => {
    // 32 without cameras bought at 1 holds 2 credits (its own value, at its own rate). 64 at the catalogue rate costs 8 (6 more), 128 costs 16 (14 more).
    const options = optionsOf(html({ value: 32, creditsPer16: CATALOGUE_RATE, paid: { size: 32, camerasPaid: false, creditsPer16: OLD_RATE } }));
    const note = (size: OnlineSize) => options.find((o) => o.value === String(size))!.text.replace(`${optionText(size)} · `, "");
    expect([note(32), note(64), note(128)]).toEqual(["paid", "pay 6 more credits", "pay 14 more credits"]);
  });

  it("a paid 256 is shown selected and not pickable, beside the four on sale, each priced against what the 256 holds", () => {
    // 256 without cameras bought at 1 holds 16 credits: 16 gives 14 back at the catalogue rate (2), 32 gives 12, 64 gives 8, 128 costs the same.
    const options = optionsOf(html({ value: 256, creditsPer16: CATALOGUE_RATE, paid: { size: 256, camerasPaid: false, creditsPer16: OLD_RATE } }));
    expect(options.map((o) => o.value), "the kept size first, then the sizes on sale").toEqual(["256", "16", "32", "64", "128"]);
    expect(options.filter((o) => o.selected).map((o) => o.value), "the kept size is the one shown").toEqual(["256"]);
    expect(options[0]!.disabled, "and cannot be picked again").toBe(true);
    expect(options[0]!.text).toBe(`${optionText(256)} · paid`);
    const note = (size: number) => options.find((o) => o.value === String(size))!.text.replace(`${optionText(size as OnlineSize)} · `, "");
    expect([note(16), note(32), note(64), note(128)]).toEqual(["14 credits back", "12 credits back", "8 credits back", "paid"]);
  });

  it("a frozen 256 with nothing paid says it is no longer sold, and a size on sale is still not pickable under a frozen package", () => {
    const options = optionsOf(html({ value: 256, creditsPer16: CATALOGUE_RATE, paid: null, frozen: true }));
    expect(options.map((o) => o.value)).toEqual(["256", "16", "32", "64", "128"]);
    expect(options[0]!.text).toBe(`${optionText(256)} · ${EN["onlineChess.size.note.offSale"]}`);
    expect(options[0]!.text).toContain("no longer sold");
    expect(optionsOf(html({ value: 64 })).map((o) => o.value), "positive pair: a size on sale adds no extra option").toEqual(["16", "32", "64", "128"]);
  });
});

describe("OnlineSizeSelect: what a pick does", () => {
  const pick = (island: { tree: () => ReactElement[] }, size: number) => {
    const select = island.tree().find((e) => propsOf(e)["data-testid"] === "online-size-select") as ReactElement;
    (propsOf(select).onChange as (e: { target: { value: string } }) => void)({ target: { value: String(size) } });
  };

  it("an unpaid pick calls onChange with the size as a number, once", () => {
    const onChange = vi.fn();
    const onPaidPick = vi.fn();
    pick(renderIsland(OnlineSizeSelect, { ...BASE, onChange, onPaidPick }), 64);
    expect(onChange).toHaveBeenCalledExactlyOnceWith(64);
    expect(onPaidPick).not.toHaveBeenCalled();
  });

  it("on a paid division a pick calls onPaidPick and NEVER onChange (the strip's save refuses a paid row)", () => {
    const onChange = vi.fn();
    const onPaidPick = vi.fn();
    pick(renderIsland(OnlineSizeSelect, { ...BASE, value: 32, paid: { size: 32, camerasPaid: false, creditsPer16: OLD_RATE }, onChange, onPaidPick }), 128);
    expect(onPaidPick).toHaveBeenCalledExactlyOnceWith(128);
    expect(onChange).not.toHaveBeenCalled();
  });

  it("a paid pick with no receipt callback is swallowed, never saved", () => {
    const onChange = vi.fn();
    pick(renderIsland(OnlineSizeSelect, { ...BASE, value: 32, paid: { size: 32, camerasPaid: false, creditsPer16: OLD_RATE }, onChange }), 128);
    expect(onChange).not.toHaveBeenCalled();
  });

  it("the empty value and a size off the ladder pick nothing", () => {
    const onChange = vi.fn();
    const island = renderIsland(OnlineSizeSelect, { ...BASE, onChange });
    pick(island, 0);
    pick(island, 48);
    const select = island.tree().find((e) => propsOf(e)["data-testid"] === "online-size-select") as ReactElement;
    (propsOf(select).onChange as (e: { target: { value: string } }) => void)({ target: { value: "" } });
    expect(onChange).not.toHaveBeenCalled();
  });

  it("a greyed size is never picked, even by a hand-made event (below the held places, over the plan, short of the rounds)", () => {
    const onChange = vi.fn();
    const island = renderIsland(OnlineSizeSelect, { ...BASE, value: 128, held: 40, rounds: 9, planCap: 128, onChange });
    // 16 and 32 are under the 40 held, 64 is under the 9 rounds, 256 is over the 128 plan cap: only 128 is open.
    for (const size of [16, 32, 64, 256]) pick(island, size);
    expect(onChange).not.toHaveBeenCalled();
    pick(island, 128);
    expect(onChange).toHaveBeenCalledExactlyOnceWith(128);
  });

  it("a paid pick of the row's own size is nothing to do", () => {
    const onChange = vi.fn();
    const onPaidPick = vi.fn();
    pick(renderIsland(OnlineSizeSelect, { ...BASE, value: 32, paid: { size: 32, camerasPaid: false, creditsPer16: OLD_RATE }, onChange, onPaidPick }), 32);
    expect(onChange).not.toHaveBeenCalled();
    expect(onPaidPick).not.toHaveBeenCalled();
  });

  it("the options are real <option>s the tree can see (premise for the handler tests above)", () => {
    const island = renderIsland(OnlineSizeSelect, BASE);
    expect(island.tree().filter((e) => e.type === "option")).toHaveLength(ONLINE_SIZES.length);
  });
});

describe("OnlinePriceLine: '{price} credits · You have {balance} · Buy more'", () => {
  const line = (props: Partial<Parameters<typeof OnlinePriceLine>[0]> = {}) =>
    renderToStaticMarkup(
      <DictProvider dict={enUi as Dict} locale="en">
        <OnlinePriceLine quote={{ price: 8, balance: 11 }} buyMoreHref="/o/acme/settings/credits?kind=stream" {...props} />
      </DictProvider>,
    );
  const text = (markup: string) => markup.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();

  it("reads the price, the balance and Buy more, in that order, with the test id", () => {
    const markup = line();
    expect(markup).toContain('data-testid="online-price-line"');
    expect(text(markup)).toContain("Online Chess: 8 credits · You have 11 credits · Buy more");
    // The reassurance that nothing is spent here comes after the figures.
    expect(text(markup).indexOf("Buy more")).toBeLessThan(text(markup).indexOf(EN["onlineChess.price.later"]!));
  });

  it("the price is the quote's, whatever the size: 1 credit is singular, 0 balance reads '0 credits'", () => {
    expect(text(line({ quote: { price: 1, balance: 1 } }))).toContain("Online Chess: 1 credit · You have 1 credit · Buy more");
    expect(text(line({ quote: { price: 2, balance: 0 } }))).toContain("You have 0 credits");
  });

  it("Buy more is a real link to where credits are bought, opening a new tab so a half-made division survives", () => {
    const markup = line();
    expect(markup).toMatch(/<a [^>]*href="\/o\/acme\/settings\/credits\?kind=stream"/);
    expect(markup).toMatch(/<a [^>]*target="_blank"/);
    expect(markup).toMatch(/<a [^>]*rel="noopener noreferrer"/);
  });

  it("with a callback instead of a link, Buy more is a button that calls it", () => {
    const onBuyMore = vi.fn();
    const island = renderIsland(OnlinePriceLine, { quote: { price: 8, balance: 11 }, onBuyMore });
    const button = island.tree().find((e) => e.type === "button" && propsOf(e)["data-testid"] === "online-buy-more") as ReactElement;
    expect(button).toBeDefined();
    (propsOf(button).onClick as () => void)();
    expect(onBuyMore).toHaveBeenCalledOnce();
    expect(renderToStaticMarkup(<DictProvider dict={enUi as Dict} locale="en"><OnlinePriceLine quote={{ price: 8, balance: 11 }} onBuyMore={onBuyMore} /></DictProvider>)).not.toMatch(/<a /);
  });

  it("a short balance is marked (the price is more than the balance), an enough one is not", () => {
    expect(line({ quote: { price: 8, balance: 3 } })).toContain('data-short="true"');
    expect(line({ quote: { price: 8, balance: 8 } })).not.toContain('data-short="true"');
    expect(line({ quote: { price: 8, balance: 8 } })).toContain('data-short="false"');
  });

  it("has no pay control: nothing here spends (a button, a form or a pay word)", () => {
    const markup = line();
    expect(markup).not.toMatch(/<button/);
    expect(markup).not.toMatch(/<form/);
    expect(text(markup).toLowerCase()).not.toMatch(/\bpay now\b|\bpurchase\b|\bspend\b/);
  });
});
