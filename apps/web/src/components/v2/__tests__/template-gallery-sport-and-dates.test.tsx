// The template card and sheet's sport line and dates (P1 group 2, #33 #34 #35). The sheet is a stateful island, driven
// through the hook harness (no jsdom here). useT() is bound to the shipped catalog of `h.locale`, as a provider would.
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";
import type { ReactElement, ReactNode } from "react";
import { propsOf, renderIsland, textOf, walk } from "@/components/__tests__/_hook-harness";
import { Modal } from "@/components/modal";
import { DateTimeField } from "../shared/datetime-field";
import { TemplateCard, TemplateDetailSheet } from "../template-gallery";
import { ApiV1Error } from "@/lib/client-v1";
import { getTemplate } from "@/server/templates/catalog";
import type { CompetitionTemplate } from "@/server/templates/schema";
import enUi from "@/dictionaries/en/ui.json";
import esUi from "@/dictionaries/es/ui.json";
import frUi from "@/dictionaries/fr/ui.json";
import nlUi from "@/dictionaries/nl/ui.json";
import { t as tRuntime } from "@/lib/i18n-runtime";
import type { Dict, Locale } from "@/lib/i18n-constants";

const h = vi.hoisted(() => ({ locale: "en", refusal: null as unknown }));
const DICTS: Record<string, Dict> = { en: enUi as Dict, es: esUi as Dict, fr: frUi as Dict, nl: nlUi as Dict };
const msgOf = (locale: string) => (key: string, vars?: Record<string, string | number>) => tRuntime(DICTS[locale]!, key, vars);

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));
// Only the create is refused here; no other case sends a request.
vi.mock("@/lib/client-v1", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/client-v1")>()),
  apiV1: () => Promise.reject(h.refusal),
}));
vi.mock("@/components/i18n/dict-provider", async () => {
  const actual = await vi.importActual<typeof import("@/components/i18n/dict-provider")>("@/components/i18n/dict-provider");
  return { ...actual, useT: () => msgOf(h.locale) };
});

/** The footer (where Use this template lives) is a Modal prop, not a child, so walk it too. */
const expand = (node: ReactNode): ReactElement[] =>
  walk(node).flatMap((el) => (el.type === Modal ? [el, ...walk(propsOf(el).footer as ReactNode)] : [el]));

const mountSheet = (template: CompetitionTemplate = getTemplate("league-playoff")!) =>
  renderIsland(
    TemplateDetailSheet,
    { orgSlug: "riverside", template, sports: [], onClose: () => {}, publicDashboardUpgrade: null, viewerPlan: "community" },
    expand,
  );
type Island = ReturnType<typeof mountSheet>;

/** [starts, ends], as both create forms render the pair. */
const dates = (island: Island) =>
  island
    .tree()
    .filter((el) => el.type === DateTimeField)
    .map((el) => propsOf(el) as { value: string; max?: string; onChange: (v: string) => void });
const byTestId = (els: ReactElement[], id: string) => els.find((el) => propsOf(el)["data-testid"] === id);
const submitButton = (island: Island) => byTestId(island.tree(), "template-detail-submit")!;

/** Every catalog file, read as the JSON it is: the expected sport names come from it and the sport dictionary. */
const CATALOG = fileURLToPath(new URL("../../../server/templates/catalog/", import.meta.url));
const FILES = readdirSync(CATALOG)
  .filter((f) => f.endsWith(".json"))
  .map((f) => JSON.parse(readFileSync(`${CATALOG}${f}`, "utf8")) as { key: string; divisions: { sportKey: string }[] });

describe("a template names its sport", () => {
  it("every catalog template names its sport on card and sheet, in four locales", () => {
    let checked = 0;
    for (const file of FILES) {
      const template = getTemplate(file.key)!;
      for (const locale of ["en", "es", "fr", "nl"] as Locale[]) {
        const dict = DICTS[locale] as unknown as Record<string, string>;
        const names = file.divisions.map((d) => dict[d.sportKey === "any" ? "templates.gallery.anySport" : `sport.${d.sportKey}`]);
        expect(names.every(Boolean), `${locale} ${file.key}: the dictionary names every sport`).toBe(true);
        const want = [...new Set(names)].join(", ");
        const card = walk(TemplateCard({ template, msg: msgOf(locale), onSelect: () => {} }));
        expect(textOf(byTestId(card, "template-card-sport")!), `${locale} ${file.key} card`).toBe(want);
        h.locale = locale;
        const sheet = byTestId(mountSheet(template).tree(), "template-detail-sport")!;
        expect(textOf(sheet), `${locale} ${file.key} sheet`).toBe(want);
        h.locale = "en";
        checked++;
      }
    }
    console.log(`template sport line: ${checked} template × locale pairs`);
    expect(checked).toBe(FILES.length * 4);
    expect(FILES.length).toBeGreaterThan(0);
  });
});

describe("the template sheet's dates", () => {
  it("choosing Starts on fills Ends on", () => {
    const island = mountSheet();
    dates(island)[0]!.onChange("2027-03-01");
    expect(dates(island).map((f) => f.value)).toEqual(["2027-03-01", "2027-03-01"]);
  });

  it("moving Starts on past Ends on moves Ends on", () => {
    const island = mountSheet();
    dates(island)[0]!.onChange("2027-03-01");
    dates(island)[1]!.onChange("2027-03-03");
    dates(island)[0]!.onChange("2027-03-10");
    expect(dates(island).map((f) => f.value)).toEqual(["2027-03-10", "2027-03-10"]);
  });

  it("a later Ends on the user chose is kept", () => {
    const island = mountSheet();
    dates(island)[0]!.onChange("2027-03-01");
    dates(island)[1]!.onChange("2027-03-20");
    dates(island)[0]!.onChange("2027-03-05");
    expect(dates(island).map((f) => f.value)).toEqual(["2027-03-05", "2027-03-20"]);
  });

  it("a date past five years leaves Use this template off and says why; both boxes stop there", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-14T10:00:00Z"));
    const island = mountSheet();
    expect(dates(island).map((f) => f.max)).toEqual(["2031-12-14", "2031-12-14"]);
    expect(propsOf(submitButton(island)).disabled).toBe(false);
    dates(island)[1]!.onChange("2031-12-15");
    vi.useRealTimers();
    expect(propsOf(submitButton(island)).disabled).toBe(true);
    expect(textOf(island.tree())).toContain("Pick a date no later than 14 Dec 2031.");
  });
});

describe("a refused create is said in the organiser's language", () => {
  it("a retired template version, and any other refusal, ask for a reload in four locales; the server's English never shows", async () => {
    const REFUSALS = [
      [new ApiV1Error("template 'wc32' version 1 is retired — current is 2", 409, "TEMPLATE_VERSION_RETIRED", { live_version: 2 }), "templates.detail.retired"],
      [new ApiV1Error("unexpected server words", 500, "INTERNAL", {}), "templates.detail.failed"],
    ] as const;
    let checked = 0;
    for (const locale of ["en", "es", "fr", "nl"] as Locale[]) {
      h.locale = locale;
      for (const [refusal, key] of REFUSALS) {
        const want = (DICTS[locale] as unknown as Record<string, string>)[key];
        expect(want, `${locale} has ${key}`).toBeTruthy();
        h.refusal = refusal;
        const island = mountSheet();
        dates(island)[0]!.onChange("2027-03-01");
        const form = island.tree().find((el) => el.type === "form")!;
        await (propsOf(form) as { onSubmit: (e: { preventDefault: () => void }) => Promise<void> }).onSubmit({ preventDefault: () => {} });
        expect(textOf(island.tree()), `${locale} ${refusal.code}`).toContain(want);
        expect(textOf(island.tree()), `${locale} ${refusal.code}`).not.toContain(refusal.message);
        checked++;
      }
    }
    h.locale = "en";
    expect(checked).toBe(8);
  });
});
