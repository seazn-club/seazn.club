// The Event Pass picker (v17 #294, spec A7) — a buyer-facing money surface. One rung is sold, so the ladder renders one option; the
// component still carries a selection from the picker to the checkout call, and that join is what this file protects.
//
// The failure this file exists to catch, in one sentence: **the buyer picks a rung and the POST body names another.** Nothing else
// in the stack can see that. The route happily sells whatever rung it is handed, `recordPassPurchase` records it, Stripe charges for
// it, and every assertion downstream agrees with itself — the only witness that the buyer asked for something else is the click.
//
// ── How this is tested without a DOM ────────────────────────────────────────
// vitest runs `environment: "node"` here and the workspace has no jsdom, so a
// `useState` component cannot be clicked (see competition-pass-entry.test.tsx
// and pass-checkout-parity.test.tsx for the same constraint). Two seams make
// that survivable:
//
//   `PassRungLadder`  hookless, so it can be CALLED and its returned element
//                     tree walked — including invoking the very handlers a
//                     browser would. This is where "which rung the button
//                     means" lives, so this is where the click can be faked.
//   `beginPassCheckout`  the one place a rung becomes money, lifted out of the
//                     component with an injectable fetch.
//
// Those two seams leave one JOIN unwitnessed: the stateful shell that carries
// the selection from the ladder to `beginPassCheckout`. That join is exactly
// the mis-sale above — substituting a literal `"event_pass"` for `passKey`
// inside `PassUpgradeButton.start` used to pass every suite AND `tsc`. So the
// last describe in this file drives the SHELL too, with the ~30-line hook
// harness below. See its comment for why that is not as reckless as it reads.
import { describe, expect, it, vi, beforeEach } from "vitest";
import { isValidElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
// The useState dispatcher shim + tree walkers live in one place now (v17 gap
// #293 needed the same harness for the Add-ons control); see that file's
// comment for why this is not as reckless as it reads.
import { propsOf, renderIsland, walk } from "./_hook-harness";
import {
  PassRungLadder,
  PassUpgradeButton,
  beginPassCheckout,
  type PassCheckoutDeps,
} from "@/components/pass-upgrade";
// Mocked at the MODULE, not injected: the shell calls `beginPassCheckout` with
// its default deps, so this is the only place a spy can sit on the real
// production path from the click to the POST.
import { fetchPassCheckoutClientSecret } from "@/lib/billing-checkout-client";
import {
  PASS_RUNG_SIZE_KEY,
  rungNamingRequired,
  type PassRungOption,
} from "@/lib/pass-ladder";
import { t } from "@/lib/i18n-runtime";
import type { Dict } from "@/lib/i18n-constants";
// The REAL dictionary, not a stub: `t()` returns the KEY on a miss, so this
// also fails if a key the picker needs was never added to en/ui.json.
import ui from "@/dictionaries/en/ui.json";
import uiEs from "@/dictionaries/es/ui.json";
import uiFr from "@/dictionaries/fr/ui.json";
import uiNl from "@/dictionaries/nl/ui.json";
import { passLadderOptions } from "@/lib/pass-ladder";
import { PASS_FLOOR_SALE, PASS_FLOOR_SALE_AT_50 } from "@/lib/__tests__/_pass-sale-literals";
import type { Currency } from "@/lib/currency";

vi.mock("@/lib/billing-checkout-client", () => ({
  fetchPassCheckoutClientSecret: vi.fn(),
}));

const dict = ui as Dict;

const OPTIONS: PassRungOption[] = [{ key: "event_pass", amountMinor: 2900, entrants: 128, divisions: 10 }];

function ladder(overrides: Partial<Parameters<typeof PassRungLadder>[0]> = {}) {
  const props = {
    options: OPTIONS,
    currency: "usd" as const,
    dict,
    selected: "event_pass" as const,
    onSelect: () => {},
    onBuy: () => {},
    canBuy: true,
    loading: false,
    failure: null,
    ...overrides,
  };
  return { tree: walk(PassRungLadder(props)), html: renderToStaticMarkup(PassRungLadder(props)) };
}

/** Rendered copy with the markup taken out, lowercased — for assertions about
 *  what the buyer READS, which must not trip over Tailwind's class names. */
const text = (html: string) =>
  html
    .replace(/<[^>]*>/g, " ")
    .replace(/\s+/g, " ")
    .toLowerCase();

const buyButton = (tree: ReactElement[]) =>
  tree.find((el) => "data-pass-buy" in propsOf(el));
const radios = (tree: ReactElement[]) => tree.filter((el) => el.type === "input");

describe("beginPassCheckout", () => {
  function deps() {
    return {
      fetchSecret: vi.fn<PassCheckoutDeps["fetchSecret"]>(async () => ({
        ok: true as const,
        clientSecret: "cs_test_x",
      })),
      trackEvent: vi.fn<PassCheckoutDeps["trackEvent"]>(),
    } satisfies PassCheckoutDeps;
  }

  it("buys the rung it is given, not a default", async () => {
    const d = deps();
    await beginPassCheckout("comp-1", "event_pass", d);
    expect(d.fetchSecret).toHaveBeenCalledTimes(1);
    // Asserted as a scalar first: `toHaveBeenCalledWith(…)` on the whole arg
    // list elides the rung in the reporter's message, which is the one value
    // this test exists to protect.
    expect(d.fetchSecret.mock.calls[0]![1]).toBe("event_pass");
    expect(d.fetchSecret).toHaveBeenCalledWith("comp-1", "event_pass");
  });

  it("reports the rung actually bought to analytics", async () => {
    // Pre-#294 this was a literal. Left alone, a second rung would land in the funnel as the first and look dead.
    const d = deps();
    await beginPassCheckout("comp-1", "event_pass", d);
    expect((d.trackEvent.mock.calls[0]![1] as { plan_key: string }).plan_key).toBe("event_pass");
  });

  it("hands the caller the checkout result untouched", async () => {
    const d = deps();
    await expect(beginPassCheckout("comp-1", "event_pass", d)).resolves.toEqual({
      ok: true,
      clientSecret: "cs_test_x",
    });
  });
});

describe("PassRungLadder — the rung the button means", () => {
  it("BUYS THE SELECTED RUNG", () => {
    // The regression test for this whole surface. A picker that shows one rung as chosen and posts another is a silent mis-sale:
    // right price on screen, wrong product bought, no error anywhere.
    const selections = OPTIONS.map((o) => o.key);
    expect(selections.length, "anti-vacuity: a rung to select").toBeGreaterThan(0);
    for (const selected of selections) {
      const onBuy = vi.fn();
      const { tree } = ladder({ selected, onBuy });
      (propsOf(buyButton(tree)!).onClick as () => void)();
      expect(onBuy).toHaveBeenCalledTimes(1);
      expect(onBuy.mock.calls[0]![0]).toBe(selected);
    }
  });

  it("checks exactly the selected rung's radio", () => {
    const { tree } = ladder({ selected: "event_pass" });
    const state = radios(tree).map((r) => `${propsOf(r).value}:${propsOf(r).checked}`);
    expect(state.join(" ")).toBe("event_pass:true");
  });

  it("pre-selects nothing of its own — the caller's first option is the default", () => {
    // The first rung being the default is what lets the money-path e2e suite keep clicking
    // [data-pass-buy] straight through to Stripe without knowing this exists.
    const { tree } = ladder();
    const checked = radios(tree).filter((r) => propsOf(r).checked === true);
    expect(checked.map((r) => propsOf(r).value).join(", ")).toBe("event_pass");
  });

  it("asks for a new selection when a rung is chosen", () => {
    const onSelect = vi.fn();
    const { tree } = ladder({ onSelect });
    const radio = radios(tree).find((r) => propsOf(r).value === "event_pass")!;
    (propsOf(radio).onChange as () => void)();
    expect(onSelect.mock.calls[0]![0]).toBe("event_pass");
  });

  it("names NO rung on the button while one rung is on sale", () => {
    // The rule reads the CATALOGUE (`rungNamingRequired(PASS_KEYS.length)`), not the option list it was handed: with one rung sold
    // the button names no size on any surface.
    const { html } = ladder({ selected: "event_pass" });
    expect(html).toContain("Buy the pass");
    expect(html).not.toContain("Buy the pass —");
  });

  it("…and the named form is still intact for the day a second rung is sold", () => {
    // Asserted on the STRING rather than through the component, because no fixture can give the component a two-rung catalogue —
    // `PASS_KEYS` is a module constant. Without this, taking the letter out of the button would also quietly retire the
    // interpolation that puts it back, and nothing would notice until a second rung went on sale.
    expect(rungNamingRequired(2)).toBe(true);
    expect(rungNamingRequired(1)).toBe(false);
    expect(t(ui as Dict, "upgrade.buyCta", { rung: t(ui as Dict, PASS_RUNG_SIZE_KEY.event_pass) })).toBe(
      "Buy the pass — M",
    );
  });
});

describe("PassRungLadder — what the buyer is shown", () => {
  it("prices the rung, formatted in the buyer's currency", () => {
    const { html } = ladder();
    expect(html).toContain("$29");
  });

  it("leads each rung with the entrant and division difference", () => {
    const { html } = ladder();
    expect(html).toContain("Up to 10 divisions");
    expect(html).toContain("128 teams or players each");
  });

  it("says Format maximum, never Unlimited, for a pass whose entrants cap is NULL (the same words as the table below it)", () => {
    // F2-2: one meaning per state. A stored NULL on the entrants row is "no plan cap, the format's own maximum applies"; the comparison
    // table prints it as `upgrade.compare.formatMax`, so the radio must not call the same cell "Unlimited entrants".
    const { html } = ladder({ options: [{ ...OPTIONS[0]!, entrants: null }] });
    const formatMax = t(dict, "upgrade.ladder.entrantsFormatMax");
    expect(formatMax, "the key resolves (t() returns the key on a miss)").not.toBe("upgrade.ladder.entrantsFormatMax");
    expect(html).toContain(formatMax.replace(/'/g, "&#x27;"));
    expect(html).not.toMatch(/Unlimited entrants/i);
    // The positive pair: a finite cap still prints its number, and a NULL DIVISIONS cell is still "Unlimited divisions".
    expect(ladder().html).toContain("128 teams or players each");
    const nullDivisions = ladder({ options: [{ ...OPTIONS[0]!, divisions: null }] }).html;
    expect(nullDivisions).toContain("Unlimited divisions");
  });

  it("prints a dash line for a rung whose caps row is MISSING, apart from both a number and a stored NULL (F2-2)", () => {
    const missing = ladder({ options: [{ ...OPTIONS[0]!, entrants: undefined, divisions: undefined }] }).html;
    const entrantsMissing = t(dict, "upgrade.ladder.entrantsMissing");
    const divisionsMissing = t(dict, "upgrade.ladder.divisionsMissing");
    expect(entrantsMissing).toContain("—");
    expect(divisionsMissing).toContain("—");
    expect(missing).toContain(entrantsMissing);
    expect(missing).toContain(divisionsMissing);
    // A missing row is a data fault, never a promise: no "Unlimited", no "Format maximum"-style words, no stale number.
    expect(missing).not.toMatch(/Unlimited/i);
    expect(missing).not.toContain(t(dict, "upgrade.ladder.entrantsFormatMax").replace(/'/g, "&#x27;"));
    expect(missing).not.toContain("128 entrants");
  });

  it("carries no best-value marker", () => {
    // #294, owner's decision: unlike the credit-pack ladder, this one ships without one.
    const words = text(ladder({ selected: "event_pass" }).html);
    expect(words).not.toContain("best value");
    expect(words).not.toContain("recommended");
    expect(words).not.toContain("popular");
  });

  it("makes no multiplier claim", () => {
    // Per-currency price ratios are not uniform, so "double the size for double the price" is false in some currency. Copy may
    // never say it. Asserted on the rendered TEXT, not the markup: Tailwind ships `text-2xl` and `py-2.5` in every class list, so
    // a naive substring search over HTML reds on the stylesheet rather than on the copy.
    const words = text(ladder({ selected: "event_pass" }).html);
    for (const claim of ["double", "twice", "2×", "2x", "half"]) {
      expect(words).not.toContain(claim);
    }
  });

  it("shows a non-owner the price and no way to spend", () => {
    // The page's own rule: a non-owner's job here is to take a number to whoever can spend it.
    const { tree, html } = ladder({ canBuy: false });
    expect(buyButton(tree)).toBeUndefined();
    expect(html).toContain("$29");
    expect(html).toContain("disabled");
  });

  it("dresses nothing as chosen for a reader who cannot choose", () => {
    // The radio stays checked — a group needs one — but a lime "you picked
    // this" stamp inside a control they cannot operate claims a decision the
    // reader never made. For them the ladder is a price list.
    const { tree, html } = ladder({ canBuy: false });
    expect(html).not.toContain("data-pass-rung-active");
    expect(radios(tree).filter((r) => propsOf(r).checked === true)).toHaveLength(1);
    // …and the owner still gets the marker, so this is not just "never render".
    expect(ladder({ canBuy: true }).html).toContain("data-pass-rung-active");
  });

  it("says checkout is being prepared while it is", () => {
    const { tree, html } = ladder({ loading: true });
    expect(propsOf(buyButton(tree)!).disabled).toBe(true);
    expect(html).toContain("Preparing checkout…");
  });
});

describe("PassRungLadder — failed checkouts", () => {
  const rendered = (status: number | null) => ladder({ failure: { status } }).html;

  it("tells the buyer of an unsynced pass it cannot be bought right now", () => {
    const html = rendered(503);
    expect(html).toContain("The Event Pass can’t be bought right now.");
    expect(html).toContain('role="alert"');
  });

  it("treats every other refusal as a stale page", () => {
    expect(rendered(400)).toContain("the page may be out of date");
  });

  it("says nothing it does not know about a 5xx or a dead network", () => {
    expect(rendered(500)).toContain("Checkout is unavailable right now.");
    expect(rendered(null)).toContain("Checkout is unavailable right now.");
  });

  it("never prints the server's own words", () => {
    // Every message the route can emit is hardcoded English inside a
    // four-locale UI, and lib/http.ts returns a raw `err.message` on an
    // unexpected 500 — a Stripe or Postgres exception string one throw from
    // being rendered to a buyer as purchase advice.
    for (const status of [400, 404, 500, 503, null]) {
      const html = rendered(status);
      expect(html).not.toContain("Billing is not yet configured");
      expect(html).not.toContain("Invalid input");
      expect(html).not.toContain("competition not found");
    }
  });

  it("leaves the buy button live so the buyer can retry", () => {
    const { tree } = ladder({ failure: { status: 503 } });
    expect(propsOf(buyButton(tree)!).disabled).toBe(false);
  });

  it("shows nothing at all until something has failed", () => {
    expect(ladder().html).not.toContain('role="alert"');
  });
});

// ── Driving the stateful shell without a DOM ────────────────────────────────
//
// `PassUpgradeButton` is a `useState` component, and calling it directly throws
// "Invalid hook call" — which is why the three legs above are tested through a
// hookless ladder and an injectable checkout, and why the join between them was
// left to a manual browser check. A manual check is not a regression test: the
// mis-sale can be reintroduced by one token and nothing in CI would say so.
//
// `renderIsland` (./_hook-harness) supplies React's hook dispatcher so that
// join can be driven here. See that file for how it works and how it fails
// loudly on a React upgrade.
/**
 * `walk` plus one deliberate step further: a `PassRungLadder` element is
 * EXPANDED into what it renders, because that is where the radios and the buy
 * button live and this harness has no renderer to do it.
 *
 * Only the ladder, and only because it is hookless. `PassCheckoutSheet` is left
 * opaque on purpose — expanding it would mount Stripe's provider and `Modal`,
 * neither of which this suite stands up.
 */
function expandTree(node: ReactNode, out: ReactElement[] = []): ReactElement[] {
  if (Array.isArray(node)) {
    for (const child of node) expandTree(child, out);
    return out;
  }
  if (!isValidElement(node)) return out;
  out.push(node);
  if (node.type === PassRungLadder) {
    return expandTree(PassRungLadder(node.props as Parameters<typeof PassRungLadder>[0]), out);
  }
  return expandTree((node.props as { children?: ReactNode }).children, out);
}

describe("PassUpgradeButton — the buyer's selection reaches checkout", () => {
  const secret = vi.mocked(fetchPassCheckoutClientSecret);

  beforeEach(() => {
    secret.mockReset();
    secret.mockResolvedValue({ ok: true, clientSecret: "cs_test_x" });
  });

  function mount() {
    // `expandTree`, not the default walk: the radios and the buy button live
    // inside the (hookless) ladder, and the harness has no renderer to reach
    // them.
    return renderIsland(
      PassUpgradeButton,
      {
        competitionId: "comp-1",
        options: OPTIONS,
        currency: "usd" as const,
        dict,
        canBuy: true,
      },
      (node) => expandTree(node),
    );
  }

  const pick = (island: ReturnType<typeof mount>, key: string) => {
    const radio = radios(island.tree()).find((r) => propsOf(r).value === key);
    (propsOf(radio!).onChange as () => void)();
  };
  const press = async (island: ReturnType<typeof mount>) => {
    // `onBuy` returns the shell's async `start`, so awaiting the handler awaits
    // the checkout call itself — no microtask guessing.
    await (propsOf(buyButton(island.tree())!).onClick as () => unknown)();
  };

  it("CHARGES FOR THE RUNG THE BUYER PICKED", async () => {
    // The mis-sale, end to end through the real shell: choose the rung, press the one button, and see which rung crossed into
    // checkout. Every leg of this is production code — the picker's onChange, `useState`, `start`'s parameter forwarding,
    // `beginPassCheckout` — with only the network mocked.
    const island = mount();
    pick(island, "event_pass");
    await press(island);

    expect(secret).toHaveBeenCalledTimes(1);
    // Scalar first: `toHaveBeenCalledWith` elides the rung in the JSON reporter's message, and the rung is the entire point.
    expect(secret.mock.calls[0]![1]).toBe("event_pass");
    expect(secret).toHaveBeenCalledWith("comp-1", "event_pass");
  });

  it("sells the first rung when the picker is left untouched", async () => {
    // This is the exact path apps/web/e2e/event-pass.spec.ts drives — it never touches the picker, so the default must survive an
    // untouched ladder.
    const island = mount();
    await press(island);

    expect(secret.mock.calls[0]![1]).toBe("event_pass");
    expect(secret).toHaveBeenCalledWith("comp-1", "event_pass");
  });

  it("opens Stripe on the first press, with nothing in between", async () => {
    // e2e/event-pass.spec.ts:325,922 click [data-pass-buy] and wait DIRECTLY
    // for the Stripe iframe. This pins that contract: one press, and the very
    // next render is the checkout sheet carrying the secret.
    secret.mockResolvedValue({ ok: true, clientSecret: "cs_test_l" });
    const island = mount();
    await press(island);

    // Asserted on the ELEMENT, not on rendered markup: the sheet mounts
    // Stripe's real provider, which this suite deliberately does not stand up.
    const sheet = island.tree().find((el) => "clientSecret" in propsOf(el));
    expect(propsOf(sheet!).clientSecret).toBe("cs_test_l");
    // …and the ladder is gone, so no second step was inserted before payment.
    expect(buyButton(island.tree())).toBeUndefined();
  });

  it("does not take the whole island down when handed no rungs", () => {
    // Unreachable today — `passLadderOptions()` always returns the rung — but this
    // is a "use client" component, and a throw during its render does not
    // degrade to a blank stub: it takes the island's interactivity with it,
    // buy button included. A non-null assertion on a PROP is a crash waiting
    // for a caller.
    expect(() =>
      renderIsland(PassUpgradeButton, {
        competitionId: "comp-1",
        options: [],
        currency: "usd" as const,
        dict,
        canBuy: true,
      }).tree(),
    ).not.toThrow();
  });

  // Batch A gate I1, through the real shell: the route's 409 `not_on_sale` must reach the buyer as its own sentence, and the mint
  // guard's code-less 409 must still read as "under review". Both come back as the same status; only the code differs.
  it("tells the buyer of a switched-off pass it is not on sale, never that a payment was taken", async () => {
    secret.mockResolvedValue({ ok: false, error: "event_pass is not on sale", status: 409, code: "not_on_sale" });
    const island = mount();
    await press(island);

    const html = renderToStaticMarkup(island.tree().find((el) => "data-pass-buy-error" in propsOf(el))!);
    expect(html).toContain("The Event Pass is not on sale right now.");
    // No apostrophes in the probes: renderToStaticMarkup escapes `'` to `&#x27;`, which would make a "don't" probe vacuous.
    expect(html).not.toContain("pay again");
    expect(html).not.toContain("taken a payment");
    expect(buyButton(island.tree())).toBeDefined();
  });

  it("still tells a buyer whose payment was refused by the mint guard not to pay again (409, no code)", async () => {
    secret.mockResolvedValue({ ok: false, error: "A payment for this competition is under review.", status: 409 });
    const island = mount();
    await press(island);

    const html = renderToStaticMarkup(island.tree().find((el) => "data-pass-buy-error" in propsOf(el))!);
    expect(html).toContain("pay again");
    expect(html).toContain("taken a payment");
    expect(html).not.toContain("not on sale");
  });

  it("surfaces the refusal's status, so the buyer gets localised copy", async () => {
    secret.mockResolvedValue({ ok: false, error: "Billing is not yet configured", status: 503 });
    const island = mount();
    await press(island);

    const alert = island.tree().find((el) => "data-pass-buy-error" in propsOf(el));
    expect(alert).toBeDefined();
    // The ladder is still there — a failed attempt must not swallow the picker.
    expect(buyButton(island.tree())).toBeDefined();
  });
});

// ── The Event Pass sale on the ladder (discount switch spec 2026-12-13, Task 3c) ─────────────────────────────────────────────────────────
//
// The upgrade page is where the buyer commits, so the rung's price is drawn in option A: the list price struck through, the sale price beside it
// and the "N% off" chip (`<DiscountedPrice tone="dark">`, the ladder sits on the night ticket). The percent arrives as `discountPercent`; with
// none the ladder is exactly what it was. The rung's list amount is the ladder's own (`passLadderOptions`, the declared price list), and every
// expected figure is a literal from `_pass-sale-literals.ts`. The page's own read of the setting is proven in upgrade-page.test.tsx.
describe("PassRungLadder — the Event Pass sale (Task 3c)", () => {
  const seedOptions = (currency: Currency): PassRungOption[] =>
    passLadderOptions(currency, { event_pass: { entrants: 128, divisions: 10 } });
  const priceOf = (html: string, id: "price-was" | "price-now" | "discount-chip") => {
    const m = new RegExp(`<(\\w+)[^>]*data-testid="${id}"[^>]*>([\\s\\S]*?)</\\1>`).exec(html);
    return m === null ? null : m[2]!.replace(/<[^>]*>/g, "");
  };

  it("OFF: today's ladder, the element tree and the markup alike, and no sale part is drawn (an explicit null is the same as none)", () => {
    const base = ladder({ options: seedOptions("usd") });
    const explicit = ladder({ options: seedOptions("usd"), discountPercent: null });
    expect(explicit.html).toBe(base.html);
    expect(base.html).toContain("$29.99");
    for (const probe of ['data-testid="price-was"', 'data-testid="price-now"', 'data-testid="discount-chip"']) expect(base.html, probe).not.toContain(probe);
    // The element tree carries the price as plain text, as it always has (no component wrapped round it while no sale is on).
    expect(explicit.tree.some((el) => typeof el.type === "function" && el.type.name === "DiscountedPrice")).toBe(false);
  });

  it("ON at 50 percent: the list price struck, the buyer's price beside it, the chip, and no bare list price left as the price", () => {
    const { html } = ladder({ options: seedOptions("usd"), discountPercent: 50 });
    expect(priceOf(html, "price-was")).toBe("$29.99");
    expect(priceOf(html, "price-now")).toBe("$14.99");
    expect(priceOf(html, "discount-chip")).toBe("50% off");
    // The screen-reader line says what the struck price was, in the dictionary's words.
    expect(text(html)).toContain("was $29.99");
  });

  it("the sale changes ONLY the price: the radio, the caps lines and the buy button are untouched", () => {
    const off = ladder({ options: seedOptions("usd") });
    const on = ladder({ options: seedOptions("usd"), discountPercent: 50 });
    const part = /<span class="app-display block text-2xl[^>]*>[\s\S]*?<\/span>(?=<span class="mt-1\.5)/;
    expect(part.test(off.html), "premise: the price span is where the test looks").toBe(true);
    expect(on.html, "premise: the sale does change the page").not.toBe(off.html);
    expect(on.html.replace(part, "")).toBe(off.html.replace(part, ""));
    expect(buyButton(on.tree)).toBeDefined();
    expect(radios(on.tree)).toHaveLength(1);
  });

  it("every worked row: each percent and each currency prints its own figures (7 rows, the band's ends and a currency with decimals)", () => {
    let checked = 0;
    for (const row of PASS_FLOOR_SALE) {
      const { html } = ladder({ options: seedOptions(row.currency), currency: row.currency, discountPercent: row.percent });
      expect(priceOf(html, "price-was"), `${row.currency} ${row.percent}%: list`).toBe(row.list);
      expect(priceOf(html, "price-now"), `${row.currency} ${row.percent}%: ${row.why}`).toBe(row.pay);
      expect(priceOf(html, "discount-chip"), `${row.currency} ${row.percent}%: chip`).toBe(`${row.percent}% off`);
      checked++;
    }
    expect(checked).toBe(PASS_FLOOR_SALE.length);
    expect(Object.keys(PASS_FLOOR_SALE_AT_50)).toHaveLength(4);
  });

  it("every language: the chip and the struck-price line are that language's own (four distinct chips)", () => {
    const seen = new Set<string>();
    for (const [lang, d] of [["en", ui], ["es", uiEs], ["fr", uiFr], ["nl", uiNl]] as const) {
      const dictionary = d as unknown as Dict;
      const { html } = ladder({ options: seedOptions("usd"), dict: dictionary, discountPercent: 50 });
      const chip = priceOf(html, "discount-chip")!;
      expect(chip, lang).toBe(t(dictionary, "discount.chip", { percent: 50 }));
      expect(chip, `${lang}: no raw key`).not.toMatch(/discount\./);
      expect(html, `${lang}: the was-line`).toContain(t(dictionary, "discount.was", { price: "$29.99" }).replace(/'/g, "&#x27;"));
      seen.add(chip);
    }
    expect(seen.size).toBe(4);
  });

  it("a reader who cannot buy still sees the sale price (the price list stays on screen for whoever takes the number to the owner)", () => {
    const { html, tree } = ladder({ options: seedOptions("usd"), discountPercent: 50, canBuy: false });
    expect(buyButton(tree), "premise: no buy button for this reader").toBeUndefined();
    expect(priceOf(html, "price-now")).toBe("$14.99");
    expect(priceOf(html, "discount-chip")).toBe("50% off");
  });

  it("the percent a stateful shell is given reaches the ladder it draws (a shell that dropped the prop would print the list price)", () => {
    const shell = (discountPercent?: number | null) =>
      renderToStaticMarkup(
        <PassUpgradeButton competitionId="comp-1" options={seedOptions("usd")} currency="usd" dict={dict} canBuy discountPercent={discountPercent} />,
      );
    expect(priceOf(shell(50), "price-now"), "ON through the shell").toBe("$14.99");
    expect(priceOf(shell(50), "discount-chip")).toBe("50% off");
    expect(shell(null), "OFF through the shell is the ladder's own OFF markup").toBe(ladder({ options: seedOptions("usd") }).html);
    expect(shell(), "no prop at all is the same").toBe(shell(null));
  });
});
