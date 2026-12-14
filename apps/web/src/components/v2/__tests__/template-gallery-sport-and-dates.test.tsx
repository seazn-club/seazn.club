// The template card and sheet's dates and sport line (P1 group 2, #33 #34 #35). The sheet is a stateful island, driven
// through the hook harness (no jsdom here). useT() is bound to the shipped English catalog, as a provider would.
import { describe, expect, it, vi } from "vitest";
import type { ReactElement, ReactNode } from "react";
import { propsOf, renderIsland, textOf, walk } from "@/components/__tests__/_hook-harness";
import { Modal } from "@/components/modal";
import { DateTimeField } from "../shared/datetime-field";
import { TemplateDetailSheet } from "../template-gallery";
import { getTemplate } from "@/server/templates/catalog";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));
vi.mock("@/components/i18n/dict-provider", async () => {
  const actual = await vi.importActual<typeof import("@/components/i18n/dict-provider")>("@/components/i18n/dict-provider");
  const { t } = await import("@/lib/i18n-runtime");
  const ui = (await import("@/dictionaries/en/ui.json")).default;
  return {
    ...actual,
    useT: () => (key: string, vars?: Record<string, string | number>) =>
      t(ui as unknown as import("@/lib/i18n-constants").Dict, key, vars),
  };
});

const template = getTemplate("league-playoff")!;

/** The footer (where Use this template lives) is a Modal prop, not a child, so walk it too. */
const expand = (node: ReactNode): ReactElement[] =>
  walk(node).flatMap((el) => (el.type === Modal ? [el, ...walk(propsOf(el).footer as ReactNode)] : [el]));

const mountSheet = () =>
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
const submitButton = (island: Island) => island.tree().find((el) => propsOf(el)["data-testid"] === "template-detail-submit")!;

describe("the template sheet's dates", () => {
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
