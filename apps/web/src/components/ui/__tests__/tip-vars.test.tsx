// F2 (plan-limits): two tip bodies quote a platform fee as a `{placeholder}` the CALLER fills from the catalogue
// (`tips.billing.event-pass.body`: {passFee} and {fee}; `tips.billing.downgrade-freeze.body`: {fee}). Two things must hold or the
// placeholder ships raw (the inert seam: declared, typed, unit-green, and nothing in production fills it):
//   1. `Tip` forwards its `vars` into the message it renders, so a caller's figures reach the body;
//   2. every place that renders such a tip passes `vars`, and the placeholders the four locales use are the ones the caller fills.
// `apps/web` vitest is node-only and the popover body is only in the DOM once opened, so (1) is proven on the call `Tip` makes to its
// message function, and (2) on the source that renders the tip.
import { describe, expect, it, vi } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { TIPS, type TipId } from "@/config/tips";
import enUi from "@/dictionaries/en/ui.json";
import esUi from "@/dictionaries/es/ui.json";
import frUi from "@/dictionaries/fr/ui.json";
import nlUi from "@/dictionaries/nl/ui.json";

const seen = vi.hoisted(() => ({ calls: [] as [string, unknown][] }));
vi.mock("@/components/i18n/dict-provider", () => ({
  useMsg: () => (key: string, vars?: unknown) => {
    seen.calls.push([key, vars]);
    return key;
  },
}));

import { Tip } from "../tip";

const DICTS: Record<string, Record<string, string>> = { en: enUi, es: esUi, fr: frUi, nl: nlUi } as never;
const placeholdersOf = (text: string): string[] => [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]!);

/** Every non-test source file under src/, as [path, text]. */
function sources(dir: string, out: [string, string][] = []): [string, string][] {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (name === "__tests__" || name === "node_modules") continue;
    if (statSync(path).isDirectory()) sources(path, out);
    else if (/\.tsx$/.test(name)) out.push([path, readFileSync(path, "utf8")]);
  }
  return out;
}

describe("Tip forwards its vars to the message it renders", () => {
  it("passes the caller's figures to the body, and nothing when it has none", () => {
    seen.calls.length = 0;
    renderToStaticMarkup(<Tip id="billing.event-pass" vars={{ passFee: "2.5", fee: 8 }} />);
    const body = seen.calls.find(([key]) => key === "tips.billing.event-pass.body");
    expect(body, "the body message was requested").toBeDefined();
    expect(body![1]).toEqual({ passFee: "2.5", fee: 8 });
    seen.calls.length = 0;
    renderToStaticMarkup(<Tip id="billing.groups" />);
    expect(seen.calls.find(([key]) => key === "tips.billing.groups.body")![1], "no vars, none invented").toBeUndefined();
  });
});

describe("every tip with a placeholder is rendered with vars that fill it", () => {
  it("the four locales use the same placeholders, and each render site passes vars", () => {
    const ids = (Object.keys(TIPS) as TipId[]).filter((id) => placeholdersOf(enUi[`tips.${id}.body` as keyof typeof enUi] as string).length > 0);
    expect(ids.sort(), "the tips that carry a placeholder (a deliberate, small set)").toEqual(["billing.downgrade-freeze", "billing.event-pass"]);
    const files = sources(join(__dirname, "../../.."));
    let sites = 0;
    for (const id of ids) {
      const en = placeholdersOf(DICTS.en![`tips.${id}.body`]!).sort();
      for (const [locale, dict] of Object.entries(DICTS)) {
        expect(placeholdersOf(dict[`tips.${id}.body`]!).sort(), `${locale} tips.${id}.body uses en's placeholders`).toEqual(en);
      }
      for (const [path, text] of files) {
        for (const tag of text.matchAll(new RegExp(`<Tip\\b[^>]*\\bid="${id.replace(".", "\\.")}"[^>]*>`, "g"))) {
          sites += 1;
          expect(tag[0], `${path}: <Tip id="${id}"> has a {placeholder} body and must pass vars`).toMatch(/\bvars=/);
        }
      }
    }
    // The event-pass tip has exactly one render site today (the upgrade page); the freeze tip has none (it is registered, not
    // rendered). A scan that found no site at all would be vacuous.
    expect(sites, "the scan found the upgrade page's tip").toBeGreaterThanOrEqual(1);
  });
});
