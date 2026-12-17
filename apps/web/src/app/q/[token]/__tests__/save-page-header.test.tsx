// The save page draws the SAME header bar as the quick match home (owner 2026-12-05: the wordmark is a link to the Seazn Sports
// home, 32px high): the page imports `gantry` from the home's module, and this proves it from the page's own output, in
// every locale, on both of its branches that draw the bar (a match that can be saved, and a token that resolves to nothing,
// whose dead screen is the other caller).
//
// No database: the page is rendered as Next renders it, with its one read, `resolveQuickMatchToken`, answered by a stub row
// (the fields the page reads: `name`, `savedByUserId`), and the viewer's locale by `resolveLocale`. The bar's own contract is
// in components/quick-match/__tests__/gantry.test.tsx; the DB-backed page cases are save-page.test.tsx. The expected header
// is the producer's own output (`gantry`), because "the same header" is the claim, plus an independent read of the anchor so
// a header that lost its link on both sides could not pass.
//
// Sport: not applicable (a page chrome; no sport is read). Locales: all four, swept.
import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ locale: "en" as "en" | "es" | "fr" | "nl", row: null as null | { name: string; savedByUserId: string | null } }));
vi.mock("@/lib/resolve-locale", () => ({ resolveLocale: vi.fn(async () => h.locale) }));
vi.mock("@/server/usecases/quick-match-home", async (orig) => ({
  ...(await orig<typeof import("@/server/usecases/quick-match-home")>()),
  resolveQuickMatchToken: vi.fn(async () => h.row),
}));

import enUi from "@/dictionaries/en/ui.json";
import esUi from "@/dictionaries/es/ui.json";
import frUi from "@/dictionaries/fr/ui.json";
import nlUi from "@/dictionaries/nl/ui.json";
import { gantry, type QuickMatchCopy } from "@/components/quick-match/home";
import { LOCALES, type Locale } from "@/lib/i18n-constants";
import { t as tRuntime } from "@/lib/i18n-runtime";
import QuickMatchSavePage from "../save/page";

const UI: Record<Locale, typeof enUi> = { en: enUi, es: esUi, fr: frUi, nl: nlUi };
const tFor = (locale: Locale): QuickMatchCopy["t"] => (key, vars) => tRuntime(UI[locale], key, vars);
const TOKEN = "qm_0000000000000000000000000000000000000000000";

async function pageHtml(): Promise<string> {
  const tree = await QuickMatchSavePage({ params: Promise.resolve({ token: TOKEN }) });
  return renderToStaticMarkup(tree as ReactElement);
}
/** The bar's markup from its `<header>` on: React 19 hoists an `<img>`'s preload hint (a `<link>`) to the front of what it
 *  renders, so a page that holds the bar carries that hint at ITS front, never beside the bar. */
const barOf = (locale: Locale) => {
  const html = renderToStaticMarkup(<>{gantry(tFor(locale))}</>);
  return html.slice(html.indexOf("<header"));
};
/** The first link on the page, read independently of `gantry`: where it goes and what it wraps. */
function firstLink(html: string) {
  const m = /<a\s([^>]*)>([\s\S]*?)<\/a>/.exec(html)!;
  return { href: /(?:^|\s)href="([^"]*)"/.exec(m[1]!)?.[1], img: /<img\s[^>]*src="([^"]*)"[^>]*alt="([^"]*)"/.exec(m[2]!) };
}

beforeEach(() => {
  h.locale = "en";
  h.row = null;
});

describe("the save page's header bar", () => {
  it("is the home's bar, byte for byte, with the wordmark linking to the home, for a match that can be saved", async () => {
    let checked = 0;
    for (const locale of LOCALES) {
      h.locale = locale;
      h.row = { name: "Sunday singles", savedByUserId: null };
      const html = await pageHtml();
      expect(html, `${locale}: the page is the save form's page, not a dead screen`).toContain('data-testid="qm-save-form"');
      expect(html, `${locale}: the shared bar`).toContain(barOf(locale));
      const link = firstLink(html);
      expect(link.href, `${locale}: the bar's link is the page's first, to the home`).toBe("/");
      expect(link.img?.[1]).toBe("/logo-wide-night.png");
      expect(link.img?.[2]).toBe("Seazn Sports");
      checked++;
    }
    expect(checked, "every locale checked").toBe(LOCALES.length);
  });

  it("is the same bar on the dead screen a token that resolves to nothing gets", async () => {
    let checked = 0;
    for (const locale of LOCALES) {
      h.locale = locale;
      h.row = null;
      const html = await pageHtml();
      expect(html, `${locale}: the dead screen`).toContain('data-testid="qm-dead-link"');
      expect(html, `${locale}: the shared bar`).toContain(barOf(locale));
      expect(firstLink(html).href).toBe("/");
      checked++;
    }
    expect(checked).toBe(LOCALES.length);
  });
});
