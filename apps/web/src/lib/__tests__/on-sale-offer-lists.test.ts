// A3: the pure readers of the on-sale registry that feed the offers: `upgradePageState` (the /upgrade page's `off_sale` state),
// `ticketTiers` (the home finale's three stubs) and `streamPacksOnSale` (every Seazn-credit tile). The registry is the JSON module
// itself, replaced by a mutable object, so the real `onSale` reads a flipped switch.
//
// Expected values come from the rules in `upgrade-page-state.ts`'s header and from the catalogues (STREAM_CREDIT_PACKS), never from
// the function under test: a held pass keeps owned / ceiling / ended whatever the switch says; a paid plan with no pass is
// `paid_plan`; a community competition with no pass is `off_sale` BEFORE the line's `closed`.
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ registry: {} as Record<string, boolean> }));
vi.mock("@/config/on-sale.json", async (importOriginal) => {
  const actual = await importOriginal<{ default: Record<string, boolean> }>();
  Object.assign(h.registry, actual.default);
  return { default: h.registry };
});

import { upgradePageState } from "@/lib/upgrade-page-state";
import { ticketTiers, PASS_CARD_BULLETS } from "@/lib/pricing-cards";
import { streamPacksOnSale } from "@/lib/stream-packs-on-sale";
import { STREAM_CREDIT_PACKS } from "@/lib/stream-credit-packs";
import { SELLABLE_IDS, type SellableId } from "@/lib/on-sale";
import enMarketing from "@/dictionaries/en/marketing.json";
import type { MatrixData } from "@/lib/pricing-matrix";
import type { PassLockReason } from "@/lib/entitlements";

const allOn = () => {
  for (const id of SELLABLE_IDS) h.registry[id] = true;
};
beforeEach(allOn);

type In = Parameters<typeof upgradePageState>[0];
const state = (over: Partial<In> = {}) =>
  upgradePageState({ paidPlan: false, hasPass: false, lockReason: null, isOwner: true, passOnSale: true, ...over });
const LOCKS: (PassLockReason | null)[] = [null, "terminal", "past_ends_on"];

describe("upgradePageState with the Event Pass off sale", () => {
  it("a competition with NO pass is `off_sale` for every viewer, feature key and lock — the lock's advice would be false off sale", () => {
    let checked = 0;
    for (const isOwner of [true, false]) {
      for (const lockReason of LOCKS) {
        for (const feature of [null, "entrants.per_division.max"]) {
          expect(state({ passOnSale: false, isOwner, lockReason, feature }), `owner=${isOwner} lock=${lockReason} feature=${feature}`).toEqual({ kind: "off_sale" });
          checked++;
        }
      }
    }
    expect(checked).toBe(12);
  });

  it("on sale the same inputs are the ordinary offer / closed states (the premise the row above flips)", () => {
    expect(state({ passOnSale: true })).toEqual({ kind: "offer", canBuy: true, beyondPlan: false });
    expect(state({ passOnSale: true, lockReason: "terminal" })).toEqual({ kind: "closed", reason: "terminal", canBuy: true });
    expect(state(), "omitting the input is 'on sale'").toEqual({ kind: "offer", canBuy: true, beyondPlan: false });
  });

  it("a held pass keeps its own state, on or off sale: owned, ceiling, ended", () => {
    const rows: { name: string; over: Partial<In>; want: unknown }[] = [
      { name: "owned", over: { hasPass: true }, want: { kind: "owned" } },
      { name: "ceiling", over: { hasPass: true, feature: "entrants.per_division.max" }, want: { kind: "ceiling", feature: "entrants.per_division.max", liftable: true } },
      { name: "ended (terminal)", over: { hasPass: true, lockReason: "terminal" }, want: { kind: "ended", reason: "terminal" } },
      { name: "ended (past end date)", over: { hasPass: true, lockReason: "past_ends_on" }, want: { kind: "ended", reason: "past_ends_on" } },
    ];
    let checked = 0;
    for (const r of rows) {
      for (const passOnSale of [true, false]) {
        expect(state({ ...r.over, passOnSale }), `${r.name} passOnSale=${passOnSale}`).toEqual(r.want);
        checked++;
      }
    }
    expect(checked).toBe(rows.length * 2);
  });

  it("a paid plan is `paid_plan` off sale — and the #327 beyond-plan offer is a SALE, so it goes with the switch", () => {
    const beyond = { paidPlan: true, exceedingRungs: ["event_pass"] };
    expect(state({ ...beyond, passOnSale: true }), "PREMISE: on sale the paying org is offered the exceeding rung").toEqual({ kind: "offer", canBuy: true, beyondPlan: true });
    expect(state({ ...beyond, passOnSale: false })).toEqual({ kind: "paid_plan" });
    expect(state({ paidPlan: true, passOnSale: false })).toEqual({ kind: "paid_plan" });
    expect(state({ paidPlan: true, hasPass: true, passOnSale: false })).toEqual({ kind: "paid_plan" });
  });
});

describe("the home finale's ticket stubs", () => {
  // `ticketTiers` reads the dictionary and the matrix; the stub NAMES are what is asserted, so an empty matrix is enough.
  const matrix: MatrixData = {};
  const names = () => ticketTiers("usd", enMarketing, matrix).map((t) => t.tier);
  const passName = (enMarketing as Record<string, string>)["pricing.pass.name"]!;

  it("on sale: Community, Event Pass (glowing), Pro; off sale: the two that can still be bought, none glowing", () => {
    const on = ticketTiers("usd", enMarketing, matrix);
    expect(on.length, "PREMISE: three stubs on sale").toBe(3);
    expect(on.map((t) => t.tier)).toContain(passName);
    expect(on.filter((t) => t.glow).map((t) => t.tier)).toEqual([passName]);
    h.registry.event_pass = false;
    const off = ticketTiers("usd", enMarketing, matrix);
    expect(off.map((t) => t.tier)).toEqual(on.map((t) => t.tier).filter((n) => n !== passName));
    expect(off.some((t) => t.glow)).toBe(false);
    expect(PASS_CARD_BULLETS.length, "the pass card still has its bullets (the stub, not the catalogue, left)").toBeGreaterThan(0);
  });

  it("every OTHER switch off leaves all three stubs", () => {
    let checked = 0;
    for (const id of SELLABLE_IDS) {
      if (id === "event_pass") continue;
      allOn();
      h.registry[id] = false;
      expect(names().length, `${id} off`).toBe(3);
      checked++;
    }
    expect(checked).toBe(SELLABLE_IDS.length - 1);
  });
});

describe("streamPacksOnSale", () => {
  it("is the catalogue minus the packs off sale, in catalogue order; one switch moves one pack", () => {
    expect(streamPacksOnSale().map((p) => p.size), "PREMISE: all on").toEqual(STREAM_CREDIT_PACKS.map((p) => p.size));
    let checked = 0;
    for (const off of STREAM_CREDIT_PACKS) {
      allOn();
      h.registry[`stream_pack_${off.size}` as SellableId] = false;
      expect(streamPacksOnSale().map((p) => p.size), `${off.size} off`).toEqual(STREAM_CREDIT_PACKS.filter((p) => p.size !== off.size).map((p) => p.size));
      checked++;
    }
    expect(checked).toBe(STREAM_CREDIT_PACKS.length);
    for (const p of STREAM_CREDIT_PACKS) h.registry[`stream_pack_${p.size}` as SellableId] = false;
    expect(streamPacksOnSale()).toEqual([]);
  });

  it("the Seazn-credit packs follow their own switches, not the AI packs' or the pass's", () => {
    for (const id of SELLABLE_IDS.filter((s) => !s.startsWith("stream_pack_"))) h.registry[id] = false;
    expect(streamPacksOnSale().length).toBe(STREAM_CREDIT_PACKS.length);
  });
});
