// A3: the on-sale registry (config/on-sale.json + lib/on-sale.ts). One boolean per sellable, read at every sale door
// and every offer. These tests pin the registry's SHAPE against the catalogues that declare what is sold; the doors
// (app/api/billing/__tests__/on-sale-doors.test.ts) and the Seazn-hosted gate prove the switches are consulted.
//
// The expected sellables come from the sources that DECLARE them, never from a list typed here:
//   - Event Pass rungs on sale: SELLABLE_PASS_KEYS (lib/currency.ts, the owner's 2026-09-05 withdrawal of L lives there);
//   - AI credit packs: `packs[].key` in config/stripe-plans.json;
//   - Seazn credit packs: STREAM_CREDIT_PACKS (lib/stream-credit-packs.ts), id `stream_pack_<size>`;
//   - Seazn-hosted is a feature, not a Stripe product, so it is the one declared non-catalogue switch.
import { describe, expect, it } from "vitest";
import stripePlans from "@/config/stripe-plans.json";
import onSaleJson from "@/config/on-sale.json";
import { SELLABLE_PASS_KEYS } from "@/lib/currency";
import { HttpError } from "@/lib/errors";
import { STREAM_CREDIT_PACKS } from "@/lib/stream-credit-packs";
import { NotOnSaleError, SELLABLE_IDS, isSellableId, onSale, requireOnSale, type SellableId } from "@/lib/on-sale";

/** Every id the catalogues say is sold, by source, so a failure names the source. */
function declaredSellables(): { source: string; ids: string[] }[] {
  return [
    { source: "SELLABLE_PASS_KEYS", ids: [...SELLABLE_PASS_KEYS] },
    { source: "stripe-plans.json packs", ids: (stripePlans.packs ?? []).map((p) => p.key) },
    { source: "STREAM_CREDIT_PACKS", ids: STREAM_CREDIT_PACKS.map((p) => `stream_pack_${p.size}`) },
    { source: "declared non-catalogue switch", ids: ["seazn_hosted"] },
  ];
}

describe("the on-sale registry covers every sellable, and nothing else", () => {
  it("every sellable in the catalogues has a registry entry, and no registry entry is orphaned", () => {
    const sources = declaredSellables();
    const declared = sources.flatMap((s) => s.ids);
    // Anti-vacuity: each source contributes, so an emptied catalogue cannot make this pass.
    for (const s of sources) expect(s.ids.length, `${s.source} lists nothing`).toBeGreaterThan(0);
    const registry = [...SELLABLE_IDS];
    console.info(`on-sale: ${declared.length} declared sellables (${sources.map((s) => `${s.source}=${s.ids.length}`).join(", ")}), ${registry.length} registry entries`);
    expect(new Set(declared).size, "the catalogues name one id twice").toBe(declared.length);
    const missing = declared.filter((id) => !registry.includes(id as SellableId));
    const orphaned = registry.filter((id) => !declared.includes(id));
    expect(missing, "sold but not switchable").toEqual([]);
    expect(orphaned, "switchable but not sold").toEqual([]);
    expect(registry.length).toBe(declared.length);
  });

  it("every registry value is a real boolean (a string 'false' or a null would read as a typo, not a switch)", () => {
    let checked = 0;
    for (const id of SELLABLE_IDS) {
      expect(typeof (onSaleJson as Record<string, unknown>)[id], id).toBe("boolean");
      checked++;
    }
    expect(checked).toBe(SELLABLE_IDS.length);
    expect(checked).toBeGreaterThan(0);
  });
});

describe("onSale reads a switch, and fails closed", () => {
  const ids = [...SELLABLE_IDS];
  const all = (v: unknown) => Object.fromEntries(ids.map((id) => [id, v])) as unknown as Record<SellableId, boolean>;

  it("true reads on, false reads off, for every sellable, against an injected registry", () => {
    let checked = 0;
    for (const id of ids) {
      expect(onSale(id, all(true)), `${id} true`).toBe(true);
      expect(onSale(id, all(false)), `${id} false`).toBe(false);
      checked++;
    }
    expect(checked).toBe(ids.length);
    expect(checked).toBeGreaterThan(0);
  });

  it("a switch flips ONE sellable: the others keep their own value", () => {
    let checked = 0;
    for (const target of ids) {
      const reg = { ...all(true), [target]: false } as Record<SellableId, boolean>;
      for (const id of ids) {
        expect(onSale(id, reg), `${id} with only ${target} off`).toBe(id !== target);
        checked++;
      }
    }
    expect(checked).toBe(ids.length * ids.length);
  });

  it("anything but a literal true is off: missing, null, 0, 1, 'true', 'false'", () => {
    let checked = 0;
    for (const bad of [undefined, null, 0, 1, "true", "false", {}, []]) {
      for (const id of ids) {
        expect(onSale(id, all(bad)), `${id} = ${JSON.stringify(bad)}`).toBe(false);
        checked++;
      }
    }
    // A registry that simply lacks the key.
    expect(onSale(ids[0]!, {} as Record<SellableId, boolean>)).toBe(false);
    expect(checked).toBe(8 * ids.length);
  });

  it("with no registry argument it reads the shipped config/on-sale.json, not a constant", () => {
    let checked = 0;
    for (const id of ids) {
      expect(onSale(id), id).toBe((onSaleJson as Record<string, unknown>)[id] === true);
      checked++;
    }
    expect(checked).toBe(ids.length);
  });
});

describe("isSellableId and requireOnSale (the dynamic-id door)", () => {
  it("names a registry entry, and nothing inherited or retired", () => {
    for (const id of SELLABLE_IDS) expect(isSellableId(id), id).toBe(true);
    // Not sellables: a prototype key, a retired rung's id, a size pack, a typo.
    let checked = 0;
    for (const id of ["toString", "__proto__", "constructor", "size_pack_32", "event_pass_l", "credits_11", "", "stream_pack_2"]) {
      expect(isSellableId(id), id).toBe(false);
      checked++;
    }
    expect(isSellableId(5)).toBe(false);
    expect(isSellableId(null)).toBe(false);
    expect(checked).toBe(8);
  });

  it("an off sellable throws NotOnSaleError: 409, code not_on_sale, the id in the message; an on one does not", () => {
    const off = Object.fromEntries([...SELLABLE_IDS].map((id) => [id, false])) as Record<SellableId, boolean>;
    const on = Object.fromEntries([...SELLABLE_IDS].map((id) => [id, true])) as Record<SellableId, boolean>;
    let checked = 0;
    for (const id of SELLABLE_IDS) {
      let thrown: unknown;
      try {
        requireOnSale(id, off);
      } catch (e) {
        thrown = e;
      }
      expect(thrown, id).toBeInstanceOf(NotOnSaleError);
      expect(thrown, id).toBeInstanceOf(HttpError);
      const err = thrown as NotOnSaleError;
      expect([err.status, err.code, err.message.includes(id)], id).toEqual([409, "not_on_sale", true]);
      expect(() => requireOnSale(id, on), `${id} on`).not.toThrow();
      checked++;
    }
    expect(checked).toBe(SELLABLE_IDS.length);
    expect(checked).toBeGreaterThan(0);
  });

  it("an id the registry does not know is NOT on sale: the door fails closed, never open", () => {
    const on = Object.fromEntries([...SELLABLE_IDS].map((id) => [id, true])) as Record<SellableId, boolean>;
    expect(() => requireOnSale("credits_11", on)).toThrow(NotOnSaleError);
    expect(() => requireOnSale("__proto__", on)).toThrow(NotOnSaleError);
  });
});
