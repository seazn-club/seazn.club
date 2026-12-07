// /product/streaming quotes two figures that are not its own: how long a credit's match may run, and the credit pack sizes.
// This file renders the page with BOTH sources changed to values that are not today's (4 hours, packs of 2 / 10 / 50), so a
// page that still types "3 hours" or "1 · 5 · 20" fails here — a render against the real constants would agree with a typed
// figure by luck and prove nothing.
import { describe, expect, it, vi } from "vitest";
import { LOCALES } from "@/lib/i18n-constants";
import en from "@/dictionaries/en/marketing.json";
import fr from "@/dictionaries/fr/marketing.json";
import es from "@/dictionaries/es/marketing.json";
import nl from "@/dictionaries/nl/marketing.json";
import { renderPage, textOf } from "./_render";

const MOCK_MINUTES = 240;
const MOCK_PACKS = [2, 10, 50];

vi.mock("@/components/marketing/marketing-shell", () => ({
  MarketingShell: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));
vi.mock("next/navigation", () => ({ notFound: () => { throw new Error("NOT_FOUND"); } }));
vi.mock("@/server/relay/config", () => ({ MAX_DURATION_MINUTES: 240 }));
vi.mock("@/lib/stream-credit-packs", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/stream-credit-packs")>();
  return { ...real, STREAM_CREDIT_PACKS: real.STREAM_CREDIT_PACKS.map((p, i) => ({ ...p, credits: [2, 10, 50][i]! })) };
});

const DICTS: Record<string, Record<string, string>> = { en, fr, es, nl };
const { default: Page } = await import("../streaming/page");
/** The mocked cap in the locale's words, worked from the dictionary's plural unit: 240 minutes is 4 hours, "other" in all four. */
const lengthWords = (lang: string) => DICTS[lang]!["pricing.streams.matchHours.other"]!.replace("{count}", String(MOCK_MINUTES / 60));

describe("/product/streaming reads the match length and the pack sizes from their sources", () => {
  it("premise: the mocked figures differ from the shipped ones", async () => {
    const real = await vi.importActual<{ MAX_DURATION_MINUTES: number }>("@/server/relay/config");
    expect(real.MAX_DURATION_MINUTES, "the match-length differential needs a different number").not.toBe(MOCK_MINUTES);
    const packs = await vi.importActual<typeof import("@/lib/stream-credit-packs")>("@/lib/stream-credit-packs");
    expect(packs.STREAM_CREDIT_PACKS.map((p) => p.credits), "the pack differential needs different sizes").not.toEqual(MOCK_PACKS);
    expect(packs.STREAM_CREDIT_PACKS.length, "one mocked size per real pack").toBe(MOCK_PACKS.length);
  });

  it.each(LOCALES.map((l) => [l]))("%s: the ticket's length row and the FAQ answer say the mocked length, and no placeholder is left", async (lang) => {
    const d = DICTS[lang]!;
    const text = textOf(await renderPage(Page, { lang }));
    const lengthRow = d["product.streaming.ticket.lengthV"]!.replace("{length}", lengthWords(lang));
    const faq = d["product.streaming.faq.3.a"]!.replace("{length}", lengthWords(lang));
    expect(text, `${lang} length row`).toContain(lengthRow);
    expect(text, `${lang} faq`).toContain(faq);
    // The literal the page used to type: the real constant's hours, which are NOT the mocked ones.
    expect(lengthRow, "the row carries the mocked number, not the shipped 3").not.toMatch(/\b3\b/);
    expect(text).not.toMatch(/\{[a-z]+\}/);
  });

  it("the ticket stub's big line is the pack sizes from the catalogue, in order", async () => {
    let checked = 0;
    for (const lang of LOCALES) {
      const text = textOf(await renderPage(Page, { lang }));
      expect(text, lang).toContain("2 · 10 · 50");
      expect(text, `${lang}: the shipped sizes must not survive`).not.toContain("1 · 5 · 20");
      checked += 1;
    }
    expect(checked, "anti-vacuity: every locale was rendered").toBe(LOCALES.length);
  });
});
