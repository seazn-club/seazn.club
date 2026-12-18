// /for, /for/{role}, and /compare/spreadsheets: rendered output, JSON-LD, fee/cap table binding, and PO holds.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { LOCALES } from "@/lib/i18n-constants";
import {
  COMPARE_SPREADSHEETS_PATH,
  FOR_INDEX_PATH,
  ROLE_CONFIG,
  ROLE_PAGES,
  isRolePage,
  roleKeyOf,
} from "@/lib/marketing/part4-pages";
import { loadPart4Ticket } from "@/lib/marketing/part4-ticket";
import { getDictionary } from "@/lib/i18n";
import en from "@/dictionaries/en/marketing.json";
import fr from "@/dictionaries/fr/marketing.json";
import es from "@/dictionaries/es/marketing.json";
import nl from "@/dictionaries/nl/marketing.json";
import { h1Of, renderPage, sectionOrder, textOf } from "../../product/__tests__/_render";

const mockMatrix = vi.hoisted(() => ({
  value: {
    "registration.fee_bps": {
      community: { int_value: 500 },
      event_pass: { int_value: 400 },
      pro: { int_value: 300 },
    },
    "divisions.per_competition.max": {
      community: { int_value: 4 },
      event_pass: { int_value: 15 },
      pro: { int_value: 10 },
    },
    "entrants.per_division.max": {
      community: { int_value: 16 },
      event_pass: { int_value: 128 },
      pro: { int_value: 64 },
    },
  } as Record<string, Record<string, { int_value: number }>>,
  fail: false,
}));
const mockSale = vi.hoisted(() => ({ eventPass: true }));

vi.mock("@/components/marketing/marketing-shell", () => ({
  MarketingShell: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));
vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("NOT_FOUND");
  },
}));
vi.mock("@/lib/pricing-matrix-server", () => ({
  loadPricingMatrix: async () => {
    if (mockMatrix.fail) throw new Error("DB_DOWN");
    return mockMatrix.value;
  },
}));
vi.mock("@/lib/on-sale", () => ({
  onSale: (plan: string) => (plan === "event_pass" ? mockSale.eventPass : false),
}));

const DICTS: Record<string, Record<string, string>> = { en, fr, es, nl };
const plain = (s: string) => s.replace(/\*/g, "");
const KEY_LEAK = /\b(?:for|compare|product|sport)\.[a-zA-Z0-9]+\.[a-zA-Z0-9.]+\b(?<!\.png|\.webp)/;

const {
  default: ForIndexPage,
  generateMetadata: forIndexMeta,
} = await import("../page");
const {
  default: RolePage,
  generateMetadata: roleMeta,
  generateStaticParams: roleStaticParams,
} = await import("../[role]/page");
const {
  default: ComparePage,
  generateMetadata: compareMeta,
} = await import("../../compare/spreadsheets/page");

beforeEach(() => {
  mockMatrix.fail = false;
  mockSale.eventPass = true;
});

describe("/for index", () => {
  it.each(LOCALES.map((l) => [l]))("%s: renders 1 h1, all 6 role cards + comparison link, descriptive alts, and FAQ JSON-LD", async (lang) => {
    const html = await renderPage(ForIndexPage, { lang });
    const d = DICTS[lang]!;
    expect(html.split("<h1")).toHaveLength(2);
    expect(h1Of(html)).toBe(plain(d["for.index.h1"]!));
    expect(sectionOrder(html)).toEqual(["hero", "roles", "questions", "closing"]);
    expect(html.slice(html.indexOf('data-section="closing"'))).not.toMatch(/<nav|mkp-more|mkp-chips/);

    for (const role of ROLE_PAGES) {
      expect(html, role).toContain(`data-testid="role-card-${role}"`);
      expect(html, role).toContain(`href="/${lang}/for/${role}"`);
      const name = d[`for.${roleKeyOf(role)}.name`]!.replace(/&/g, "&amp;").replace(/'/g, "&#x27;");
      expect(html, role).toContain(`alt="${name} — `);
    }
    expect(html).toContain('data-testid="role-card-compare"');
    expect(html).toContain(`href="/${lang}${COMPARE_SPREADSHEETS_PATH}"`);

    const text = textOf(html);
    expect(text).not.toMatch(KEY_LEAK);
    expect(text).not.toMatch(/\{[a-zA-Z0-9_]+\}/);
    expect(text).not.toMatch(/\bpadel\b/i);
    expect(html).not.toContain("/use-cases/");
    expect(html).toContain('"@type":"BreadcrumbList"');
    expect(html).toContain('"@type":"FAQPage"');
    expect(html).not.toContain('"@type":"MobileApplication"');

    const meta = await forIndexMeta({ params: Promise.resolve({ lang }) });
    expect(JSON.stringify(meta.title)).toContain(d["for.index.meta.title"]!);
    expect(d["for.index.meta.title"]!.length).toBeLessThanOrEqual(45);
    expect(meta.alternates?.canonical).toContain(`/${lang}${FOR_INDEX_PATH}`);
    expect(meta.alternates?.languages?.en).toContain(`/en${FOR_INDEX_PATH}`);
  });
});

describe("/for/[role] role pages", () => {
  it("generateStaticParams lists exactly the six eligible role pages (no chess arbiters)", () => {
    expect(roleStaticParams()).toEqual(ROLE_PAGES.map((role) => ({ role })));
    expect(isRolePage("chess-arbiters")).toBe(false);
    expect(isRolePage("padel")).toBe(false);
  });

  it("rejects unknown role or locale via notFound()", async () => {
    await expect(renderPage(RolePage, { lang: "en", role: "chess-arbiters" })).rejects.toThrow("NOT_FOUND");
    await expect(renderPage(RolePage, { lang: "en", role: "clubs" })).rejects.toThrow("NOT_FOUND");
    await expect(renderPage(RolePage, { lang: "de", role: "club-nights" })).rejects.toThrow("NOT_FOUND");
    expect(await roleMeta({ params: Promise.resolve({ lang: "en", role: "bad-role" }) })).toEqual({});
  });

  it("every role × every locale renders clean sections, CTA handoff, live fee/cap rows, metadata, and zero unresolved keys", async () => {
    let checked = 0;
    for (const role of ROLE_PAGES) {
      const cfg = ROLE_CONFIG[role];
      const dictKey = roleKeyOf(role);
      for (const lang of LOCALES) {
        const d = DICTS[lang]!;
        const html = await renderPage(RolePage, { lang, role });
        expect(html.split("<h1"), `${role} ${lang}`).toHaveLength(2);
        expect(h1Of(html), `${role} ${lang}`).toBe(plain(d[`for.${dictKey}.h1`]!));
        expect(sectionOrder(html), `${role} ${lang}`).toEqual([
          "hero",
          "demo",
          "road",
          "phones",
          "ticket",
          "club",
          "questions",
          "closing",
        ]);
        expect(html.slice(html.indexOf('data-section="closing"'))).not.toMatch(/<nav|mkp-more|mkp-chips/);

        // Interactive demo initial render matches primary scenario and uses real button class
        expect(html).toContain('data-testid="role-demo"');
        expect(html).toContain('data-testid="role-scenario-primary"');
        expect(html).toContain('data-testid="role-scenario-secondary"');
        expect(html).toContain("mkp-btn mkp-btn-l");
        const expectedPrimaryHref = cfg.scenarios[0].handoffHref.startsWith("/start")
          ? `/${lang}${cfg.scenarios[0].handoffHref}`
          : cfg.scenarios[0].handoffHref;
        expect(html, `${role} ${lang}`).toContain(`href="${expectedPrimaryHref.replace(/&/g, "&amp;")}"`);

        // Ticket quotes mocked live matrix fees AND caps (zero hardcoded numbers, zero placeholder leaks)
        const ticket = html.slice(html.indexOf('data-section="ticket"'), html.indexOf('data-section="club"'));
        const ticketText = textOf(ticket);
        expect(ticketText, `${role} ${lang}`).toMatch(/5\s?%/);
        expect(ticketText, `${role} ${lang}`).toMatch(/4\s?%/);
        expect(ticketText, `${role} ${lang}`).toMatch(/3\s?%/);
        expect(ticketText, `${role} ${lang}`).toContain("4 ");
        expect(ticketText, `${role} ${lang}`).toContain("16 ");
        expect(ticketText, `${role} ${lang}`).toContain("15 ");
        expect(ticketText, `${role} ${lang}`).toContain("128 ");
        expect(ticketText, `${role} ${lang}`).toContain("10 ");
        expect(ticketText, `${role} ${lang}`).toContain("64 ");
        expect(ticketText, `${role} ${lang}`).not.toMatch(/[$£€]\s?\d/);

        // Schema markup: venues carries MobileApplication alongside BreadcrumbList + FAQPage; others do not
        expect(html).toContain('"@type":"BreadcrumbList"');
        expect(html).toContain('"@type":"FAQPage"');
        if (role === "venues") {
          expect(html).toContain('"@type":"MobileApplication"');
        } else {
          expect(html).not.toContain('"@type":"MobileApplication"');
        }

        const text = textOf(html);
        expect(text, `${role} ${lang}`).not.toMatch(KEY_LEAK);
        expect(text, `${role} ${lang}`).not.toMatch(/\{[a-zA-Z0-9_]+\}/);
        expect(text, `${role} ${lang}`).not.toMatch(/\bpadel\b/i);
        expect(html, `${role} ${lang}`).not.toContain("/use-cases/");

        const meta = await roleMeta({ params: Promise.resolve({ lang, role }) });
        expect(JSON.stringify(meta.title)).toContain(d[`for.${dictKey}.meta.title`]!);
        expect(d[`for.${dictKey}.meta.title`]!.length).toBeLessThanOrEqual(45);
        expect(meta.alternates?.canonical).toContain(`/${lang}${FOR_INDEX_PATH}/${role}`);
        expect(meta.alternates?.languages?.en).toContain(`/en${FOR_INDEX_PATH}/${role}`);
        checked++;
      }
    }
    expect(checked).toBe(ROLE_PAGES.length * LOCALES.length);
  });
});

describe("loadPart4Ticket fallbacks", () => {
  it("falls back to See /pricing and plain plan labels when matrix fails (never Included free or stale caps)", async () => {
    mockMatrix.fail = true;
    const d = await getDictionary("en", "marketing");
    const ticket = await loadPart4Ticket(d, "en");
    expect(ticket.rows.map((r) => r.label)).toEqual(["Community", "Event Pass", "Pro"]);
    expect(ticket.rows.every((r) => r.value === d["for.shared.ticket.seePricing"])).toBe(true);
    expect(ticket.rows.every((r) => !/\d/.test(r.label))).toBe(true);
  });

  it("hides Event Pass row and stub when Event Pass is off sale", async () => {
    mockSale.eventPass = false;
    const d = await getDictionary("en", "marketing");
    const ticket = await loadPart4Ticket(d, "en", { usesAdvancedFormats: false });
    expect(ticket.rows.some((r) => r.label.includes("Event Pass"))).toBe(false);
    expect(ticket.stub.big).toBe("Pro");
  });
});

describe("/compare/spreadsheets", () => {
  it.each(LOCALES.map((l) => [l]))("%s: renders 4-tab comparison, live fees/caps, FAQs, and zero PO hold violations", async (lang) => {
    const html = await renderPage(ComparePage, { lang });
    const d = DICTS[lang]!;
    expect(html.split("<h1")).toHaveLength(2);
    expect(h1Of(html)).toBe(plain(d["compare.spreadsheets.h1"]!));
    expect(sectionOrder(html)).toEqual(["hero", "demo", "road", "phones", "ticket", "club", "questions", "closing"]);
    expect(html.slice(html.indexOf('data-section="closing"'))).not.toMatch(/<nav|mkp-more|mkp-chips/);

    expect(html).toContain('data-testid="compare-demo"');
    expect(html).toContain("mkp-btn mkp-btn-l");
    for (const id of ["draw", "scoring", "withdrawals", "parents"]) {
      expect(html, id).toContain(`data-testid="compare-tab-${id}"`);
    }
    expect(html).toContain(`href="/${lang}/start"`);
    expect(textOf(html)).toContain(d["compare.spreadsheets.demo.draw.before"]!);
    expect(textOf(html)).toContain(d["compare.spreadsheets.demo.draw.after"]!);

    const ticket = html.slice(html.indexOf('data-section="ticket"'), html.indexOf('data-section="club"'));
    const ticketText = textOf(ticket);
    expect(ticketText).toMatch(/5\s?%/);
    expect(ticketText).toMatch(/4\s?%/);
    expect(ticketText).toMatch(/3\s?%/);
    expect(ticketText).not.toMatch(/[$£€]\s?\d/);
    expect(textOf(html)).not.toMatch(KEY_LEAK);
    expect(textOf(html)).not.toMatch(/\{[a-zA-Z0-9_]+\}/);
    expect(textOf(html)).not.toMatch(/\bpadel\b/i);
    expect(html).not.toContain("/use-cases/");
    expect(html).toContain('"@type":"BreadcrumbList"');
    expect(html).toContain('"@type":"FAQPage"');
    expect(html).not.toContain('"@type":"MobileApplication"');

    const meta = await compareMeta({ params: Promise.resolve({ lang }) });
    expect(JSON.stringify(meta.title)).toContain(d["compare.spreadsheets.meta.title"]!);
    expect(d["compare.spreadsheets.meta.title"]!.length).toBeLessThanOrEqual(45);
    expect(meta.alternates?.canonical).toContain(`/${lang}${COMPARE_SPREADSHEETS_PATH}`);
    expect(meta.alternates?.languages?.en).toContain(`/en${COMPARE_SPREADSHEETS_PATH}`);
  });
});
