// W7a app PR B, staging check 2026-12-08: a mexicano is stored as an `americano` stage with `config.mode: "mexicano"` (one engine kind, two
// formats), and its stage card's kind pill read "Americano". The pill, and the division ledger's format line on the competition page, now say
// the format the organiser chose. Expected copy is the dictionaries' own format names (`format.template.<format>.label`, the family the format
// picker reads), never the helper's output. Every sweep reports its count; zero is a failure.
import { describe, expect, it, vi } from "vitest";
import type { ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { StagesPanel } from "@/components/v2/stages-panel";
import { DictProvider } from "@/components/i18n/dict-provider";
import enUi from "@/dictionaries/en/ui.json";
import esUi from "@/dictionaries/es/ui.json";
import frUi from "@/dictionaries/fr/ui.json";
import nlUi from "@/dictionaries/nl/ui.json";
import type { Dict, Locale } from "@/lib/i18n-constants";
import { t } from "@/lib/i18n-runtime";
import { formatLabel } from "@/server/usecases/card-stats";
import { stageLabelKind } from "@/lib/stage-kind-label";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }));
vi.mock("@/components/ui/confirm-provider", () => ({ useConfirm: () => vi.fn(async () => false) }));

const DICTS: [Locale, Dict][] = [
  ["en", enUi as Dict],
  ["es", esUi as Dict],
  ["fr", frUi as Dict],
  ["nl", nlUi as Dict],
];
const FORMAT = (d: Dict, format: "americano" | "mexicano"): string => (d as unknown as Record<string, string>)[`format.template.${format}.label`]!;
const stageRow = (config: Record<string, unknown>, name: string) => ({ id: "s1", seq: 1, kind: "americano", name, config, progression: null, status: "active" });
const baseProps = {
  divisionId: "d1", competitionId: "c1", orgSlug: "org", compSlug: "comp", divSlug: "div",
  fixtures: [],
  entrantNames: {},
  canEdit: true,
  tz: "UTC",
  orgTz: "UTC",
  canExport: false,
  viewerPlan: "community" as const,
  divisionStatus: "active",
};
const panel = (stage: ReturnType<typeof stageRow>, locale: Locale, dict: Dict): string =>
  renderToStaticMarkup(
    <DictProvider dict={dict} locale={locale}>
      <StagesPanel {...({ ...baseProps, stages: [stage] } as unknown as ComponentProps<typeof StagesPanel>)} />
    </DictProvider>,
  );
const pillOf = (html: string): string | null => /data-testid="stage-kind-pill">([^<]*)<\/span>/.exec(html)?.[1] ?? null;

describe("the stage card's kind pill says Mexicano for a mexicano", () => {
  it("premise: the two formats have different names in every locale (so the pill can be wrong)", () => {
    for (const [locale, dict] of DICTS) expect(FORMAT(dict, "mexicano"), locale).not.toBe(FORMAT(dict, "americano"));
  });

  it("sweep: 2 modes x 4 locales — a mexicano reads Mexicano, an americano (and a stage with no mode) still reads Americano", () => {
    let checked = 0;
    for (const [locale, dict] of DICTS) {
      expect(pillOf(panel(stageRow({ mode: "mexicano" }, "Evening"), locale, dict)), `${locale}: mexicano`).toBe(FORMAT(dict, "mexicano"));
      expect(pillOf(panel(stageRow({ mode: "americano" }, "Evening"), locale, dict)), `${locale}: americano`).toBe(FORMAT(dict, "americano"));
      expect(pillOf(panel(stageRow({}, "Evening"), locale, dict)), `${locale}: no mode is an americano`).toBe(FORMAT(dict, "americano"));
      checked += 3;
    }
    expect(checked).toBe(12);
  });

  it("a mexicano stage whose name already says Mexicano draws no pill (the name says it), and never an Americano one", () => {
    const html = panel(stageRow({ mode: "mexicano" }, "Mexicano"), "en", enUi as Dict);
    expect(pillOf(html)).toBeNull();
    expect(html).not.toContain(">Americano</span>");
  });
});

describe("the division ledger's format line says Mexicano for a mexicano", () => {
  it("stageLabelKind: only an americano stage in mexicano mode is said as a mexicano", () => {
    expect(stageLabelKind("americano", { mode: "mexicano" })).toBe("mexicano");
    expect(stageLabelKind("americano", { mode: "americano" })).toBe("americano");
    expect(stageLabelKind("americano", null)).toBe("americano");
    expect(stageLabelKind("league", { mode: "mexicano" }), "a mode on another kind means nothing").toBe("league");
  });

  it("sweep: formatLabel reads the format's own name for the ledger's `mexicano`, in 4 locales", () => {
    let checked = 0;
    for (const [locale, dict] of DICTS) {
      expect(formatLabel(["mexicano"], (k) => t(dict, k)), locale).toBe(FORMAT(dict, "mexicano"));
      expect(formatLabel(["americano"], (k) => t(dict, k)), locale).toBe(FORMAT(dict, "americano"));
      checked++;
    }
    expect(checked).toBe(4);
  });
});
