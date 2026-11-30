// W6 double elimination, app PR A, Task 14d fix 3: the Add stage form's format list named its three kinds in English in every locale
// (`ADD_KINDS` carried literal labels "Knockout" / "Stepladder" / "Double elimination"). Driven through the real form (`AddStageForm`, opened by its
// own button) with the copy bound per locale by replacing `useMsg()`, the technique launch-actions-double-elim-refusal uses. Expected copy is the
// dictionaries' `format.template.<kind>.label` / `format.stepladder.title` entries - families this form never reads.
import { describe, expect, it, vi } from "vitest";

const locale = vi.hoisted(() => ({ current: "en" as "en" | "es" | "fr" | "nl" }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }));
vi.mock("@/components/i18n/dict-provider", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/components/i18n/dict-provider")>();
  const { plural, t } = await import("@/lib/i18n-runtime");
  const dicts = {
    en: (await import("@/dictionaries/en/ui.json")).default,
    es: (await import("@/dictionaries/es/ui.json")).default,
    fr: (await import("@/dictionaries/fr/ui.json")).default,
    nl: (await import("@/dictionaries/nl/ui.json")).default,
  } as unknown as Record<string, Parameters<typeof t>[0]>;
  const msg = (key: string, vars?: Record<string, string | number>) => t(dicts[locale.current]!, key, vars);
  const msgPlural = (key: string, count: number, vars?: Record<string, string | number>) => plural(dicts[locale.current]!, key, count, locale.current, vars);
  return { ...actual, useMsg: () => msg, useMsgPlural: () => msgPlural, useLocaleOrDefault: () => locale.current };
});

import type { ReactElement } from "react";
import enUi from "@/dictionaries/en/ui.json";
import esUi from "@/dictionaries/es/ui.json";
import frUi from "@/dictionaries/fr/ui.json";
import nlUi from "@/dictionaries/nl/ui.json";
import { propsOf, renderIsland, textOf } from "@/components/__tests__/_hook-harness";
import { AddStageForm } from "@/components/v2/stages-panel";

const DICTS = { en: enUi, es: esUi, fr: frUi, nl: nlUi } as unknown as Record<"en" | "es" | "fr" | "nl", Record<string, string>>;

function formatOptions(): Record<string, string> {
  const island = renderIsland(AddStageForm, { divisionId: "d1", nextSeq: 2, onDone: vi.fn(), onError: vi.fn(), onPaywall: vi.fn(), onRefresh: vi.fn() } as never);
  const toggle = island.tree().find((n) => propsOf(n).type === "button" && typeof propsOf(n).onClick === "function") as ReactElement;
  (propsOf(toggle).onClick as () => void)();
  const out: Record<string, string> = {};
  for (const n of island.tree()) {
    // The form also lists Top N counts; the format select is the one whose options are stage kinds (the wire enum's own tokens).
    if (n.type === "option" && ["knockout", "stepladder", "double_elim"].includes(String(propsOf(n).value))) out[String(propsOf(n).value)] = textOf(n);
  }
  return out;
}

describe("W6 the Add stage form names its formats in the reader's language", () => {
  it("W6 Knockout, Stepladder and Double elimination read their dictionary names in en, es, fr and nl", () => {
    let checked = 0;
    for (const loc of ["en", "es", "fr", "nl"] as const) {
      locale.current = loc;
      const d = DICTS[loc]!;
      const got = formatOptions();
      expect(Object.keys(got).sort(), `${loc}: the three kinds`).toEqual(["double_elim", "knockout", "stepladder"]);
      expect(got.double_elim, `${loc}: double elimination`).toBe(d["format.template.double_elim.label"]);
      expect(got.knockout, `${loc}: knockout`).toBe(d["templates.stageKind.knockout"]);
      expect(got.stepladder, `${loc}: stepladder`).toBe(d["templates.stageKind.stepladder"]);
      checked += 3;
    }
    expect(checked).toBe(12);
    expect(DICTS.es!["format.template.double_elim.label"], "premise: Spanish is not English").not.toBe(DICTS.en!["format.template.double_elim.label"]);
  });
});
