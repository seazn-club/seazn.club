import { describe, expect, it, vi } from "vitest";
import en from "@/dictionaries/en/marketing.json";
import es from "@/dictionaries/es/marketing.json";
import fr from "@/dictionaries/fr/marketing.json";
import nl from "@/dictionaries/nl/marketing.json";
import { FORMAT_FAMILIES } from "@/config/format-gallery";
import { LOCALES } from "@/lib/i18n-constants";
import { TOOL_CONFIG, TOOL_PAGES, isToolPage, toolKeyOf } from "@/lib/marketing/tool-pages";
import { stageNeedsAdvancedFormatsGate } from "@/server/usecases/format-gates";
import { h1Of, renderPage, sectionOrder, textOf } from "../../product/__tests__/_render";

vi.mock("@/components/marketing/marketing-shell", () => ({
  MarketingShell: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));
vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("NOT_FOUND");
  },
}));

const DICTS: Record<string, Record<string, string>> = { en, es, fr, nl };
const { default: ToolPage, generateMetadata, generateStaticParams } = await import("../[tool]/page");
const { default: ToolsIndexPage, generateMetadata: indexMetadata } = await import("../page");
const plain = (s: string) => s.replace(/\*/g, "");

describe("/tools index and /tools/[tool] pages", () => {
  it("generateStaticParams covers every TOOL_PAGES slug", () => {
    expect(generateStaticParams()).toEqual(TOOL_PAGES.map((tool) => ({ tool })));
    expect(isToolPage("bracket-generator")).toBe(true);
    expect(isToolPage("not-a-tool")).toBe(false);
  });

  it("renders /tools index cleanly across all 4 locales with links to all Wave 1 tools", async () => {
    let checked = 0;
    for (const lang of LOCALES) {
      const html = await renderPage(ToolsIndexPage, { lang });
      const d = DICTS[lang]!;
      expect(html.split("<h1")).toHaveLength(2);
      expect(h1Of(html)).toBe(plain(d["tool.index.h1"]!));
      const meta = await indexMetadata({ params: Promise.resolve({ lang }) });
      expect(JSON.stringify(meta.title)).toContain(d["tool.index.meta.title"]!);
      expect(meta.keywords).toBe(d["tool.index.meta.keywords"]);
      for (const slug of TOOL_PAGES) {
        expect(html).toContain(`/${lang}/tools/${slug}`);
      }
      checked++;
    }
    expect(checked).toBe(4);
  });

  it("renders every tool × every locale with 1 h1, valid meta, no leaked keys, no Padel, no prices, and exact section order", async () => {
    let checked = 0;
    for (const tool of TOOL_PAGES) {
      const key = toolKeyOf(tool);
      for (const lang of LOCALES) {
        const html = await renderPage(ToolPage, { lang, tool });
        const d = DICTS[lang]!;
        expect(html.split("<h1"), `${lang}/${tool}`).toHaveLength(2);
        expect(h1Of(html), `${lang}/${tool}`).toBe(plain(d[`tool.${key}.h1`]!));

        const meta = await generateMetadata({ params: Promise.resolve({ lang, tool }) });
        expect(JSON.stringify(meta.title)).toContain(d[`tool.${key}.meta.title`]!);
        expect(meta.keywords).toBe(d[`tool.${key}.meta.keywords`]);
        expect(d[`tool.${key}.meta.description`]!.length, `${lang}/${tool} meta description`).toBeLessThanOrEqual(165);

        const text = textOf(html);
        expect(html, `${lang}/${tool} crumb back-link`).toContain(`href="/${lang}/tools"`);
        expect(html, `${lang}/${tool} links live`).toContain(`href="/${lang}/live"`);
        for (const fam of TOOL_CONFIG[tool].helpFamilies) {
          expect(html, `${lang}/${tool} help link ${fam}`).toContain(`href="/help/formats/${fam}"`);
        }
        expect(text).toContain(d[`tool.${key}.lede`]!);
        expect(text).not.toMatch(/tool\.(index|common|bracket|roundRobin|swiss|americano)\./);
        expect(text).not.toMatch(/\{[a-z]+\}/);
        expect(text).not.toContain("*");

        // PO decision 2 (2026-12-17): no Padel marketing until a Padel sport module exists.
        expect(text.toLowerCase(), `${lang}/${tool} must not mention padel`).not.toContain("padel");
        // No hardcoded prices, fee percentages, or legacy brand in copy.
        expect(text, `${lang}/${tool} no price symbols`).not.toMatch(/[$£€₹]\s?\d/);
        expect(text, `${lang}/${tool} no hardcoded % rates`).not.toMatch(/\d\s*%/);
        expect(text.toLowerCase(), `${lang}/${tool} no legacy brand`).not.toContain("seazn club");
        expect(JSON.stringify(d).toLowerCase(), `${lang} marketing.json no legacy domain`).not.toContain("seazn.club");

        expect(sectionOrder(html), `${lang}/${tool}`).toEqual([
          "hero",
          "demo",
          "road",
          "ticket",
          "club",
          "questions",
          "closing",
        ]);
        expect(html.slice(html.indexOf('data-section="closing"'))).not.toMatch(/<nav|mkp-more|mkp-chips/);
        checked++;
      }
    }
    expect(checked).toBe(TOOL_PAGES.length * LOCALES.length);
  });

  it("404s on unknown tool slug or unsupported locale", async () => {
    await expect(renderPage(ToolPage, { lang: "en", tool: "not-a-tool" })).rejects.toThrow("NOT_FOUND");
    await expect(renderPage(ToolPage, { lang: "de", tool: "bracket-generator" })).rejects.toThrow("NOT_FOUND");
  });

  it("format-gate truth matches Community vs Pro claims for every tool page", () => {
    let checked = 0;
    for (const slug of TOOL_PAGES) {
      const expectGated = slug === "americano-generator";
      for (const famSlug of TOOL_CONFIG[slug].helpFamilies) {
        const fam = FORMAT_FAMILIES.find((f) => f.slug === famSlug);
        expect(fam, `${famSlug} in FORMAT_FAMILIES`).toBeDefined();
        const gated = fam!.kinds.some((k) => stageNeedsAdvancedFormatsGate({ kind: k }));
        expect(gated, `${famSlug} gate truth`).toBe(expectGated);
        checked++;
      }
    }
    expect(checked).toBe(6);
  });
});
