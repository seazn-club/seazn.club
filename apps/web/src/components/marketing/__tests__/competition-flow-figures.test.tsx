// The home flow's streaming step quotes how long one credit's match may run. It reads it from the relay's cap
// (lib/stream-figures.ts), so this file renders with the cap changed to a value that is NOT today's (4 hours): a flow that
// kept a typed "3 hours" fails here, where a render against the real constant would agree with it by luck.
import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { LOCALES, type Dict, type Locale } from "@/lib/i18n-constants";
import en from "@/dictionaries/en/marketing.json";
import fr from "@/dictionaries/fr/marketing.json";
import es from "@/dictionaries/es/marketing.json";
import nl from "@/dictionaries/nl/marketing.json";

const MOCK_MINUTES = 240;
vi.mock("@/server/relay/config", () => ({ MAX_DURATION_MINUTES: 240 }));

const { CompetitionFlow } = await import("../competition-flow");
const DICTS: Record<Locale, Record<string, string>> = { en, fr, es, nl };
const render = (lang: Locale) =>
  renderToStaticMarkup(<CompetitionFlow dict={DICTS[lang] as unknown as Dict} lang={lang} currency="usd" />);
const decode = (s: string) => s.replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, "&");
const streamStep = (html: string) => html.slice(html.indexOf('id="flow-stream"'), html.indexOf('id="flow-winner"'));
/** The mocked cap in the locale's words, worked from the dictionary's plural unit: 240 minutes is 4 hours, "other" in all four. */
const lengthWords = (lang: Locale) => DICTS[lang]["pricing.streams.matchHours.other"]!.replace("{count}", String(MOCK_MINUTES / 60));

describe("the home flow's streaming step reads the match length from the relay's cap", () => {
  it("premise: the mocked cap differs from the shipped one", async () => {
    const real = await vi.importActual<{ MAX_DURATION_MINUTES: number }>("@/server/relay/config");
    expect(real.MAX_DURATION_MINUTES).not.toBe(MOCK_MINUTES);
  });

  it.each(LOCALES.map((l) => [l]))("%s: the price line says the mocked length, with no placeholder left", (lang) => {
    const step = decode(streamStep(render(lang)));
    const want = DICTS[lang]["home.flow.stream.offerDetail"]!.replace("{length}", lengthWords(lang));
    expect(want, "the line must actually carry the number").toContain(String(MOCK_MINUTES / 60));
    expect(step).toContain(want);
    expect(step).not.toMatch(/\{[a-zA-Z]+\}/);
  });

  it("anti-vacuity: every locale's template has the placeholder to fill", () => {
    let checked = 0;
    for (const lang of LOCALES) {
      expect(DICTS[lang]["home.flow.stream.offerDetail"], lang).toContain("{length}");
      checked += 1;
    }
    expect(checked).toBe(4);
  });
});
