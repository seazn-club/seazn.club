// /product/streaming, rendered: the feature-page shape, in every locale, with the claims it is allowed to make.
import { describe, expect, it, vi } from "vitest";
import { LOCALES } from "@/lib/i18n-constants";
import en from "@/dictionaries/en/marketing.json";
import fr from "@/dictionaries/fr/marketing.json";
import es from "@/dictionaries/es/marketing.json";
import nl from "@/dictionaries/nl/marketing.json";
import { h1Of, renderPage, sectionOrder, textOf } from "./_render";

vi.mock("@/components/marketing/marketing-shell", () => ({
  MarketingShell: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));
vi.mock("next/navigation", () => ({ notFound: () => { throw new Error("NOT_FOUND"); } }));

const DICTS: Record<string, Record<string, string>> = { en, fr, es, nl };
const { default: Page, generateMetadata } = await import("../streaming/page");
const plain = (s: string) => s.replace(/\*/g, "");

describe("/product/streaming", () => {
  it.each(LOCALES.map((l) => [l]))("%s: one h1, the dictionary's headline, and no raw key or placeholder", async (lang) => {
    const html = await renderPage(Page, { lang });
    expect(html.split("<h1")).toHaveLength(2);
    expect(h1Of(html)).toBe(plain(DICTS[lang]!["product.streaming.h1"]!));
    const text = textOf(html);
    expect(text).not.toMatch(/product\.(streaming|demo|shared)\./);
    expect(text).not.toMatch(/\{[a-z]+\}/);
    expect(text).not.toContain("*");
  });

  it("sections come in the feature-page order", async () => {
    const html = await renderPage(Page, { lang: "en" });
    expect(sectionOrder(html)).toEqual(["hero", "demo", "road", "camera", "app", "ticket", "club", "questions", "closing"]);
    // Nothing between the closing call and the footer: no second list of product links.
    expect(html.slice(html.indexOf('data-section="closing"'))).not.toMatch(/<nav|mkp-more|mkp-chips/);
  });

  it.each(LOCALES.map((l) => [l]))("%s: quotes no price", async (lang) => {
    const text = textOf(await renderPage(Page, { lang }));
    expect(text).not.toMatch(/[$£€]\s?\d|\d\s?(USD|GBP|EUR|€|£|\$)/);
  });

  it("never claims offline scoring (that is the app's claim, made on sport pages)", async () => {
    for (const lang of LOCALES) expect(textOf(await renderPage(Page, { lang })).toLowerCase(), lang).not.toMatch(/offline|hors ligne|sin conexión|sin cobertura/);
  });

  it("the camera picture is declared illustrated, in every locale", async () => {
    let checked = 0;
    for (const lang of LOCALES) {
      const html = await renderPage(Page, { lang });
      const cam = html.slice(html.indexOf('data-section="camera"'), html.indexOf('data-section="ticket"'));
      expect(textOf(cam), lang).toContain(DICTS[lang]!["product.shared.illustrated"]!);
      checked++;
    }
    expect(checked).toBe(4);
  });

  it("the proof block has no link while there is no demo club to open", async () => {
    const html = await renderPage(Page, { lang: "en" });
    const club = html.slice(html.indexOf('data-section="club"'), html.indexOf('data-section="questions"'));
    expect(club).not.toContain("<a ");
  });

  it("the demo renders the pad and the stream, with the stream's switches", async () => {
    const html = await renderPage(Page, { lang: "en" });
    expect(html).toContain('data-testid="chase-tile-pad"');
    expect(html).toContain('data-testid="chase-seg-state-recon"');
    expect(html).not.toContain('data-testid="chase-tile-table"');
    // The stream opens live on the cricket design's strip: both batters, the plate with the score, the bowler.
    expect(html).toContain('data-stream-state="live"');
    expect(html.match(/data-testid="chase-batter"/g)).toHaveLength(2);
    for (const id of ["chase-strip", "chase-plate", "chase-bowler", "chase-stream-score"]) expect(html, id).toContain(`data-testid="${id}"`);
  });

  it("the lede, the demo note and the look step print the dictionary's words, in every locale", async () => {
    let checked = 0;
    for (const lang of LOCALES) {
      const d = DICTS[lang]!;
      const text = textOf(await renderPage(Page, { lang }));
      for (const k of ["product.streaming.lede", "product.streaming.demo.note", "product.streaming.road.2.p"]) {
        expect(text, `${lang} ${k}`).toContain(d[k]!);
        checked++;
      }
    }
    expect(checked).toBe(LOCALES.length * 3);
  });

  // The cricket design's selling lines: what the design is made of (the overlay's own moment words, the cards, the scenes, the
  // sponsor looks by tier), said for cricket alone, in every locale. FOUR, SIX and WICKET are the overlay's own words
  // (`overlay.moment.*`), the same in all four dictionaries.
  it("the look step names the cricket design's parts, and the lede and note name cricket, in every locale", () => {
    const SPONSOR = { en: /sponsor looks by tier/, nl: /sponsorlooks per niveau/, fr: /rendus de sponsor selon le niveau/, es: /aspectos de patrocinador según el nivel/ } as const;
    // R83 (owner, 2026-12-01): an over-total entry opens no over break, so the design follows scoring ball by ball, and the copy says so
    const BALL_BY_BALL = { en: /ball by ball/, nl: /bal voor bal/, fr: /balle par balle/, es: /bola a bola/ } as const;
    const CRICKET = /cricket|críquet/i;
    let checked = 0;
    for (const lang of LOCALES) {
      const d = DICTS[lang]!;
      const step = d["product.streaming.road.2.p"]!;
      expect(step, `${lang} says ball by ball`).toMatch(BALL_BY_BALL[lang as keyof typeof BALL_BY_BALL]);
      for (const word of ["FOUR", "SIX", "WICKET"]) expect(step, `${lang} ${word}`).toContain(word);
      expect(step, `${lang} sponsor looks`).toMatch(SPONSOR[lang as keyof typeof SPONSOR]);
      expect(step, `${lang} says cricket`).toMatch(CRICKET);
      expect(d["product.streaming.lede"]!, `${lang} lede`).toMatch(CRICKET);
      expect(d["product.streaming.demo.note"]!, `${lang} note`).toMatch(CRICKET);
      checked++;
    }
    expect(checked).toBe(LOCALES.length);
  });

  // T7 retired the score-style picker: the panel now previews the sport's one design. Step 2 says to look, not to pick.
  it("step 2's heading invites a look at the preview, in every locale", async () => {
    const LOOK = { en: /^See how the score looks$/, nl: /^Bekijk hoe de score eruitziet$/, fr: /^Voyez l'apparence du score$/, es: /^Mira cómo se ve el marcador$/ } as const;
    let checked = 0;
    for (const lang of LOCALES) {
      const text = textOf(await renderPage(Page, { lang }));
      const heading = DICTS[lang]!["product.streaming.road.2.h"]!;
      expect(heading, `${lang} step 2 heading`).toMatch(LOOK[lang as keyof typeof LOOK]);
      expect(text, `${lang} prints it`).toContain(heading);
      checked++;
    }
    expect(checked).toBe(LOCALES.length);
  });

  it("metadata: canonical and hreflang for all four locales", async () => {
    const meta = await generateMetadata({ params: Promise.resolve({ lang: "fr" }) });
    expect(meta.alternates?.canonical).toBe("/fr/product/streaming");
    expect(Object.keys(meta.alternates!.languages as object).sort()).toEqual(["en", "es", "fr", "nl", "x-default"]);
  });

  it("an unknown locale is a 404", async () => {
    await expect(renderPage(Page, { lang: "de" })).rejects.toThrow("NOT_FOUND");
  });
});
