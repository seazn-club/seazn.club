// A3: every OFFER reads the on-sale registry (config/on-sale.json) — the same switch the sale doors check — and a hidden offer leaves
// NOTHING behind: no empty wrapper, no heading over an empty list, no price for a thing that cannot be bought.
//
// The registry is the JSON module itself, replaced by a mutable object, so the REAL `onSale` reads a flipped switch and each
// component runs unmodified. Rendered through react-dom/server (this workspace has no DOM). Every sweep counts what it checked.
//
// What an off switch must NOT take away is asserted beside it: a held / ended / closed pass card is a fact about a competition, not an
// offer, so it stays whatever the switch says (I10's offer-side twin).
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import type { ReactNode } from "react";

const h = vi.hoisted(() => ({ registry: {} as Record<string, boolean> }));
vi.mock("@/config/on-sale.json", async (importOriginal) => {
  const actual = await importOriginal<{ default: Record<string, boolean> }>();
  Object.assign(h.registry, actual.default);
  return { default: h.registry };
});
let pathname: string | null = "/o/riverside/c/summer-league/d/new";
vi.mock("next/navigation", () => ({ usePathname: () => pathname }));
vi.mock("next/dynamic", () => ({ default: () => () => null }));

import { CompetitionPassProvider } from "@/components/competition-pass-provider";
import { CompetitionPassEntry } from "@/components/competition-pass-entry";
import { UpgradeGate } from "@/components/upgrade-gate";
import { BillingPassOffer } from "@/components/billing-pass-offer";
import { BuyStreamCredits } from "@/components/buy-stream-credits";
import { BuyCredits } from "@/components/buy-credits";
import { BillingStreamCredits } from "@/components/billing-stream-credits";
import { getDictionary } from "@/lib/i18n";
import type { StreamCreditsTabView } from "@/server/usecases/stream-credits-tab";
import { StreamCreditsBody, type StreamCreditsBodyProps } from "@/components/v2/fixture-stream-panel/credits";
import { passActiveLabels, passEndedReasons } from "@/lib/pass-ladder";
import { SELLABLE_IDS, type SellableId } from "@/lib/on-sale";
import { STREAM_CREDIT_PACKS } from "@/lib/stream-credit-packs";
import { onSaleCreditPackOptions, creditPackOptions, type PassKey } from "@/lib/currency";
import type { PassLockReason } from "@/lib/entitlements";
import { t } from "@/lib/i18n-runtime";
import { routes } from "@/lib/routes";
import uiEn from "@/dictionaries/en/ui.json";

const sale = (id: SellableId, on: boolean) => {
  h.registry[id] = on;
};
const allOn = () => {
  for (const id of SELLABLE_IDS) h.registry[id] = true;
};
beforeEach(() => {
  allOn();
  pathname = "/o/riverside/c/summer-league/d/new";
});

// ---- the competition's pass chip -------------------------------------------------------------------------------------------------

const ACTIVE_LABELS = passActiveLabels(uiEn);
const entry = (
  state: { passKey?: PassKey | null; paidPlan?: boolean; lockReason?: PassLockReason | null } = {},
  props: { canBuy?: boolean; wrapperClassName?: string } = {},
): string =>
  renderToStaticMarkup(
    <CompetitionPassProvider passKey={state.passKey ?? null} paidPlan={state.paidPlan ?? false} lockReason={state.lockReason ?? null}>
      <CompetitionPassEntry
        href={routes.competitionUpgrade("riverside", "summer-league")}
        buyLabel="Event Pass — from $29 one-time"
        activeLabels={ACTIVE_LABELS}
        endedLabel={t(uiEn, "pass.entry.ended")}
        endedReasons={passEndedReasons(uiEn)}
        closedLinks={{
          terminal: { href: routes.competitionNew("riverside"), label: t(uiEn, "pass.entry.ended.nextEdition") },
          past_ends_on: { href: routes.competitionSettings("riverside", "summer-league"), label: t(uiEn, "pass.entry.closed.updateEndDate") },
        }}
        nextEditionHref={routes.competitionNew("riverside")}
        nextEditionLabel={t(uiEn, "pass.entry.ended.nextEdition")}
        goProHref={routes.billing("riverside")}
        goProLabel={t(uiEn, "upgrade.proCard.cta")}
        canBuy={props.canBuy ?? true}
        wrapperClassName={props.wrapperClassName}
      />
    </CompetitionPassProvider>,
  );

describe("the competition's Event Pass chip", () => {
  it("on sale: the buy chip; off sale: no chip at all (an empty string, not an empty element)", () => {
    expect(entry(), "PREMISE: on sale, the chip is there").toContain("data-pass-entry");
    sale("event_pass", false);
    expect(entry(), "off sale, nothing is rendered").toBe("");
  });

  it("the layout wrapper exists only while the chip does: no empty box in a gapped flex row", () => {
    const WRAP = "max-md:order-5";
    const on = entry({}, { wrapperClassName: WRAP });
    expect(on, "PREMISE: on sale, the chip sits inside its wrapper").toContain(`<div class="${WRAP}"><a`);
    sale("event_pass", false);
    expect(entry({}, { wrapperClassName: WRAP }), "off sale: no wrapper either").toBe("");
    sale("event_pass", true);
    // Every other state that says nothing must not leave the wrapper behind either (the pre-existing empty box on a paid plan).
    expect(entry({ paidPlan: true }, { wrapperClassName: WRAP }), "paid plan: nothing, no wrapper").toBe("");
    expect(entry({}, { wrapperClassName: WRAP, canBuy: false }), "a viewer who cannot buy: nothing, no wrapper").toBe("");
  });

  it("a held, ended or closed pass card is a fact about the competition, so it shows off sale exactly as on sale", () => {
    const cases: { name: string; state: Parameters<typeof entry>[0]; marker: string }[] = [
      { name: "held", state: { passKey: "event_pass" }, marker: "data-pass-held" },
      { name: "ended (terminal)", state: { passKey: "event_pass", lockReason: "terminal" }, marker: "data-pass-ended" },
      { name: "ended (past end date)", state: { passKey: "event_pass", lockReason: "past_ends_on" }, marker: "data-pass-ended" },
      { name: "closed (terminal)", state: { lockReason: "terminal" }, marker: "data-pass-closed" },
      { name: "closed (past end date)", state: { lockReason: "past_ends_on" }, marker: "data-pass-closed" },
    ];
    let checked = 0;
    for (const c of cases) {
      const on = entry(c.state);
      expect(on, `${c.name}: PREMISE on sale`).toContain(c.marker);
      sale("event_pass", false);
      expect(entry(c.state), `${c.name}: off sale`).toBe(on);
      sale("event_pass", true);
      checked++;
    }
    expect(checked).toBe(cases.length);
    expect(checked).toBeGreaterThan(0);
  });

  it("only the Event Pass switch turns it off: every OTHER sellable off leaves the chip", () => {
    let checked = 0;
    for (const id of SELLABLE_IDS) {
      if (id === "event_pass") continue;
      allOn();
      sale(id, false);
      expect(entry(), `${id} off`).toContain("data-pass-entry");
      checked++;
    }
    expect(checked).toBe(SELLABLE_IDS.length - 1);
    expect(checked).toBeGreaterThan(0);
  });
});

// ---- the paywall's pass card ----------------------------------------------------------------------------------------------------

const LIFTABLE = "divisions.per_competition.max";
const gate = (node: ReactNode) =>
  renderToStaticMarkup(
    <CompetitionPassProvider passKey={null} paidPlan={false}>
      {node}
    </CompetitionPassProvider>,
  );

describe("the paywall's Event Pass card", () => {
  it("on sale: the pass CTA beside Pro; off sale: no pass card, no pass CTA, the plan path stays", () => {
    const on = gate(<UpgradeGate feature={LIFTABLE} viewerPlan="community" />);
    expect(on, "PREMISE: on sale").toContain("data-pass-cta");
    expect(on).toContain("data-pass-gate");
    sale("event_pass", false);
    const off = gate(<UpgradeGate feature={LIFTABLE} viewerPlan="community" />);
    expect(off).not.toContain("data-pass-cta");
    expect(off).not.toContain("data-pass-gate");
    expect(off, "the plan is a different sale and is still offered").toContain("/settings/billing");
    expect(off).not.toContain("/upgrade?feature=");
  });

  it("the compact pill points at billing, not the pass page, off sale", () => {
    const on = gate(<UpgradeGate feature={LIFTABLE} viewerPlan="community" compact />);
    expect(on, "PREMISE: on sale the pill leads to the pass page").toContain(`/upgrade?feature=${LIFTABLE}`);
    sale("event_pass", false);
    const off = gate(<UpgradeGate feature={LIFTABLE} viewerPlan="community" compact />);
    expect(off).not.toContain("/upgrade?feature=");
    expect(off).toContain('href="/settings/billing"');
  });
});

// ---- the billing page's pass offer -----------------------------------------------------------------------------------------------

describe("the billing page's Event Pass offer", () => {
  const ROWS = [{ id: "c1", name: "Summer League", slug: "summer-league" }];
  const offer = () => renderToStaticMarkup(<BillingPassOffer rows={ROWS} orgSlug="riverside" price="$29" dict={uiEn} />);

  it("on sale it lists the competition; off sale it renders nothing at all", () => {
    expect(offer(), "PREMISE: on sale").toContain("data-pass-offer");
    sale("event_pass", false);
    expect(offer()).toBe("");
  });
});

// ---- the Seazn credit tiles ------------------------------------------------------------------------------------------------------

describe("the Seazn credit tiles (Settings, the receipt and the Phone tab share this list)", () => {
  const tiles = () => renderToStaticMarkup(<BuyStreamCredits orgId="org-1" currency="usd" />);

  it("one tile per pack on sale: switching ONE pack off removes exactly that tile", () => {
    let checked = 0;
    for (const pack of STREAM_CREDIT_PACKS) {
      allOn();
      sale(`stream_pack_${pack.size}`, false);
      const html = tiles();
      for (const other of STREAM_CREDIT_PACKS) {
        const has = html.includes(`data-testid="credits-stream-buy-pack-${other.size}"`);
        expect(has, `pack ${other.size} with only ${pack.size} off`).toBe(other.size !== pack.size);
        checked++;
      }
      expect(html, "the block is still there while any pack is").toContain('data-testid="credits-stream-buy"');
    }
    expect(checked).toBe(STREAM_CREDIT_PACKS.length * STREAM_CREDIT_PACKS.length);
    expect(checked).toBeGreaterThan(0);
  });

  it("every pack off: no block at all — no heading over an empty grid", () => {
    expect(tiles(), "PREMISE: on sale").toContain('data-testid="credits-stream-buy"');
    for (const pack of STREAM_CREDIT_PACKS) sale(`stream_pack_${pack.size}`, false);
    expect(tiles()).toBe("");
  });

  it("the Event Pass and AI-pack switches do not touch them", () => {
    sale("event_pass", false);
    for (const id of SELLABLE_IDS.filter((s) => s.startsWith("credits_"))) sale(id, false);
    for (const pack of STREAM_CREDIT_PACKS) {
      expect(tiles(), `pack ${pack.size}`).toContain(`data-testid="credits-stream-buy-pack-${pack.size}"`);
    }
  });
});

// ---- the AI credit packs ---------------------------------------------------------------------------------------------------------

describe("the AI credit-pack list", () => {
  const all = creditPackOptions("usd");

  it("the list is the ladder minus the packs off sale, and a remaining pack's bonus does not move", () => {
    expect(all.length, "PREMISE: the catalogue has packs").toBeGreaterThan(1);
    let checked = 0;
    for (const off of all) {
      allOn();
      sale(off.key as SellableId, false);
      const shown = onSaleCreditPackOptions("usd");
      expect(shown.map((o) => o.key), `${off.key} off`).toEqual(all.filter((o) => o.key !== off.key).map((o) => o.key));
      for (const o of shown) {
        expect(o.bonusPct, `${o.key} keeps its advertised bonus with ${off.key} hidden`).toBe(all.find((a) => a.key === o.key)!.bonusPct);
        checked++;
      }
    }
    expect(checked).toBe(all.length * (all.length - 1));
  });

  it("every pack off: an empty list, and the Buy Credits trigger renders nothing", () => {
    for (const o of all) sale(o.key as SellableId, false);
    expect(onSaleCreditPackOptions("usd")).toEqual([]);
    const html = renderToStaticMarkup(<BuyCredits packs={onSaleCreditPackOptions("usd")} currency="usd" dict={uiEn} locale="en" />);
    expect(html).toBe("");
    allOn();
    const on = renderToStaticMarkup(<BuyCredits packs={onSaleCreditPackOptions("usd")} currency="usd" dict={uiEn} locale="en" />);
    expect(on, "PREMISE: on sale the trigger is there").not.toBe("");
  });
});

// ---- the fixture page's credits section (the Phone tab's chooser) -----------------------------------------------------------------

describe("the fixture page's credits section", () => {
  const props = (over: Partial<StreamCreditsBodyProps> = {}): StreamCreditsBodyProps => ({
    balance: 0,
    split: null,
    monthlyAllowance: 0,
    currency: "usd",
    busy: false,
    showBuy: false,
    planGate: false,
    checkoutOpen: false,
    checkoutError: null,
    onBuy: () => {},
    onShowBuy: () => {},
    onTileIntent: () => {},
    ...over,
  });
  const render = (over: Partial<StreamCreditsBodyProps> = {}) => renderToStaticMarkup(<StreamCreditsBody {...props(over)} />);
  const tile = (size: number) => `data-testid="stream-buy-pack-${size}"`;

  it("at balance 0 the chooser is forced: one tile per pack on sale, so ONE switch removes exactly that tile", () => {
    let checked = 0;
    for (const off of STREAM_CREDIT_PACKS) {
      allOn();
      sale(`stream_pack_${off.size}`, false);
      const html = render();
      for (const pack of STREAM_CREDIT_PACKS) {
        expect(html.includes(tile(pack.size)), `pack ${pack.size} with only ${off.size} off`).toBe(pack.size !== off.size);
        checked++;
      }
    }
    expect(checked).toBe(STREAM_CREDIT_PACKS.length * STREAM_CREDIT_PACKS.length);
  });

  it("every pack off at balance 0: the section is not rendered at all — no rule and margin around nothing", () => {
    expect(render(), "PREMISE: on sale the chooser is there").toContain(tile(1));
    for (const pack of STREAM_CREDIT_PACKS) sale(`stream_pack_${pack.size}`, false);
    expect(render()).toBe("");
  });

  it("every pack off with credits left: the balance line stays, with no 'Buy more' and no chooser", () => {
    const on = render({ balance: 3 });
    expect(on, "PREMISE: on sale, 'Buy more' sits in the line").toContain('data-testid="stream-buy-more"');
    for (const pack of STREAM_CREDIT_PACKS) sale(`stream_pack_${pack.size}`, false);
    const off = render({ balance: 3, showBuy: true });
    expect(off, "the balance is still reported").toContain('data-testid="stream-credits-line"');
    expect(off).not.toContain('data-testid="stream-buy-more"');
    expect(off).not.toContain(tile(1));
  });
});

// ---- Settings -> Credits -> Streaming (the card around the tiles) ------------------------------------------------------------------

describe("the Streaming credits card", () => {
  const view = (over: Partial<StreamCreditsTabView> = {}): StreamCreditsTabView => ({
    offer: "on", total: 7, monthly: 2, pack: 5, freeAllowance: 5, freeUsed: 3, freeResetsInDays: 11,
    history: { rows: [], nextCursor: null },
    ...over,
  });
  const card = async (v: StreamCreditsTabView) =>
    renderToStaticMarkup(
      <BillingStreamCredits view={v} dict={await getDictionary("en", "ui")} locale="en" orgId="org-1" orgSlug="riverside" currency="gbp" notice={null} cursor={undefined} />,
    );
  const EMPTY_BLOCK = /<div class="mt-5">\s*<\/div>/;

  it("on sale: the tiles sit in their block; every pack off: the block (and its margin) is not rendered, the balance and history stay", async () => {
    const on = await card(view());
    expect(on, "PREMISE: on sale, the buy block carries the tiles").toContain('<div class="mt-5"><div data-testid="credits-stream-buy">');
    for (const pack of STREAM_CREDIT_PACKS) sale(`stream_pack_${pack.size}`, false);
    const off = await card(view());
    expect(off).not.toContain('data-testid="credits-stream-buy"');
    expect(off, "no empty wrapper left behind").not.toMatch(EMPTY_BLOCK);
    expect(off, "no wrapper at all in front of the history").not.toContain('<div class="mt-5">');
    expect(off, "the balance is still reported").toContain('data-testid="credits-stream-free-used"');
  });

  it("an org whose plan has no streaming still reads its reason, whatever the packs say (the notice is not an offer)", async () => {
    for (const pack of STREAM_CREDIT_PACKS) sale(`stream_pack_${pack.size}`, false);
    const html = await card(view({ offer: "notIncluded" }));
    expect(html).toContain('data-testid="credits-stream-notice"');
  });
});
