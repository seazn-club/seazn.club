import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
// prerender, not renderToStaticMarkup: the shell nests async server components (MarketingNav awaits getCurrentUser).
import { prerender } from "react-dom/static";
import { isValidElement, type ReactElement, type ReactNode } from "react";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

// The contact page (owner 2026-11-22): `?topic=` preselects a card and opens the form; anything else
// (unknown, empty, repeated, absent) is no topic and no form. A signed-in visitor's name, email and active organisation prefill the
// form, read from the SESSION (the active org via pickActiveOrg: a cookie naming someone else's org is not trusted). Rendered whole,
// through the real shell and the real island, in every locale. HTML assertions anchor on `="` (AGENTS.md).
//
// Expected copy is the brief's (en) or the dictionaries on disk; never read back from the page. Sport: not applicable.

const auth = vi.hoisted(() => ({
  getCurrentUser: vi.fn(),
  getUserOrgs: vi.fn(),
  getActiveOrgId: vi.fn(),
}));
vi.mock("next/font/google", () => ({ Barlow_Condensed: () => ({ variable: "--mk-font-display", className: "" }) }));
vi.mock("@/lib/auth", () => auth);
vi.mock("next/navigation", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/navigation")>()),
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
  usePathname: () => "/en/contact",
  useSearchParams: () => new URLSearchParams(),
}));
const logs = vi.hoisted(() => ({ errors: [] as unknown[][] }));
vi.mock("@/server/logger", () => {
  const noop = () => undefined;
  const log: Record<string, unknown> = { error: (...a: unknown[]) => void logs.errors.push(a), warn: noop, info: noop, debug: noop };
  log.child = () => log;
  return { log };
});

import ContactPage, { dynamic, generateMetadata } from "../page";
import { ContactForm, type ContactFormProps } from "@/components/marketing/contact-form";
import { LOCALES, type Locale } from "@/lib/i18n-constants";

type Search = Record<string, string | string[]>;

const page = (search: Search, lang = "en") => ContactPage({ params: Promise.resolve({ lang }), searchParams: Promise.resolve(search) });

async function islandProps(search: Search, lang = "en"): Promise<ContactFormProps> {
  const found: ContactFormProps[] = [];
  const visit = (node: ReactNode) => {
    if (Array.isArray(node)) return node.forEach(visit);
    if (!isValidElement(node)) return;
    const el = node as ReactElement<{ children?: ReactNode }>;
    if (el.type === ContactForm) found.push(el.props as unknown as ContactFormProps);
    visit(el.props.children);
  };
  visit(await page(search, lang));
  expect(found, "the page mounts one form island").toHaveLength(1);
  return found[0]!;
}

async function html(search: Search = {}, lang = "en"): Promise<string> {
  const { prelude } = await prerender(await page(search, lang));
  const reader = (prelude as ReadableStream<Uint8Array>).getReader();
  const decoder = new TextDecoder();
  let out = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    out += decoder.decode(value, { stream: true });
  }
  return out;
}

const dict = (locale: Locale): Record<string, string> =>
  JSON.parse(readFileSync(resolve(import.meta.dirname, "../../../../../dictionaries", locale, "marketing.json"), "utf8")) as Record<string, string>;
const escapeHtml = (s: string) => s.replaceAll("&", "&amp;").replaceAll("'", "&#x27;").replaceAll('"', "&quot;").replaceAll("<", "&lt;");
const pressedCards = (h: string) => [...h.matchAll(/aria-pressed="true"[^>]*data-testid="contact-topic-([a-z-]+)"/g)].map((m) => m[1]);
const cardCount = (h: string) => [...h.matchAll(/data-testid="contact-topic-[a-z-]+"/g)].length;
const hasForm = (h: string) => h.includes('data-testid="contact-form"');
const inputValue = (h: string, id: string) => {
  const tag = new RegExp(`<input[^>]*id="${id}"[^>]*>`).exec(h)?.[0];
  expect(tag, `input #${id} is rendered`).toBeDefined();
  return /value="([^"]*)"/.exec(tag!)?.[1] ?? null;
};

const MEMBER = { id: "11111111-1111-4111-8111-111111111111", slug: "riverside", name: "Riverside SC", role: "owner" };
const OTHER = { id: "22222222-2222-4222-8222-222222222222", slug: "harbour", name: "Harbour Vale", role: "admin" };
const STRANGER_ORG = "33333333-3333-4333-8333-333333333333";

beforeEach(() => {
  auth.getCurrentUser.mockResolvedValue(null);
  auth.getUserOrgs.mockResolvedValue([]);
  auth.getActiveOrgId.mockResolvedValue(null);
  logs.errors.length = 0;
});
afterEach(() => {
  vi.clearAllMocks();
});

describe("/contact", () => {
  it("is rendered per request (searchParams and the session)", () => {
    expect(dynamic).toBe("force-dynamic");
  });

  it("?topic=more-orgs: that card is pressed, the form is rendered and the more-orgs helper is present", async () => {
    const h = await html({ topic: "more-orgs" });
    expect(cardCount(h), "anti-vacuity: the four cards rendered").toBe(4);
    expect(pressedCards(h)).toEqual(["more-orgs"]);
    expect(hasForm(h)).toBe(true);
    expect(h).toContain("Tell us how many organisations you run");
  });

  it("?topic=billing: that card is pressed, the form is rendered, and there is no helper", async () => {
    const h = await html({ topic: "billing" });
    expect(pressedCards(h)).toEqual(["billing"]);
    expect(hasForm(h)).toBe(true);
    expect(h).not.toContain("Tell us how many organisations you run");
  });

  it("?topic=bogus, an empty topic, a repeated topic and no topic: no card pressed and no form", async () => {
    let checked = 0;
    for (const search of [{ topic: "bogus" }, { topic: "" }, { topic: ["billing", "help"] }, {}] as Search[]) {
      const h = await html(search);
      expect(cardCount(h), JSON.stringify(search)).toBe(4);
      expect(pressedCards(h), JSON.stringify(search)).toEqual([]);
      expect(hasForm(h), JSON.stringify(search)).toBe(false);
      checked++;
    }
    expect(checked).toBe(4);
  });

  it("every topic key preselects its own card (the island receives exactly the parsed topic)", async () => {
    let checked = 0;
    for (const topic of ["more-orgs", "billing", "help", "other"] as const) {
      expect((await islandProps({ topic })).initialTopic, topic).toBe(topic);
      checked++;
    }
    expect(checked).toBe(4);
    expect((await islandProps({ topic: "sales" })).initialTopic).toBeNull();
  });

  it("signed in: name, email and organisation inputs carry the session's values (value=\"…\"), the active org from the cookie", async () => {
    auth.getCurrentUser.mockResolvedValue({ id: "u1", display_name: "Dana Payer", email: "dana@riverside.club" });
    auth.getUserOrgs.mockResolvedValue([MEMBER, OTHER]);
    auth.getActiveOrgId.mockResolvedValue(OTHER.id);
    const h = await html({ topic: "billing" });
    expect(inputValue(h, "contact-name")).toBe("Dana Payer");
    expect(inputValue(h, "contact-email")).toBe("dana@riverside.club");
    expect(inputValue(h, "contact-org")).toBe("Harbour Vale");
    expect(h).toContain("Signed in. We filled in your details.");
  });

  it("a cookie naming an org the account is not a member of is not trusted: the first membership prefills", async () => {
    auth.getCurrentUser.mockResolvedValue({ id: "u1", display_name: "Dana Payer", email: "dana@riverside.club" });
    auth.getUserOrgs.mockResolvedValue([MEMBER, OTHER]);
    auth.getActiveOrgId.mockResolvedValue(STRANGER_ORG);
    expect((await islandProps({ topic: "billing" })).prefill).toEqual({ name: "Dana Payer", email: "dana@riverside.club", orgName: "Riverside SC" });
  });

  it("signed in with no organisation: name and email, an empty organisation", async () => {
    auth.getCurrentUser.mockResolvedValue({ id: "u1", display_name: "Solo", email: "solo@x.test" });
    expect((await islandProps({})).prefill).toEqual({ name: "Solo", email: "solo@x.test", orgName: "" });
  });

  it("signed out: every input empty and no signed-in line", async () => {
    const h = await html({ topic: "billing" });
    for (const id of ["contact-name", "contact-email", "contact-org"]) expect(inputValue(h, id), id).toBe("");
    expect(h).not.toContain("Signed in.");
    expect((await islandProps({})).prefill).toBeNull();
  });

  it("a session read that fails is not a 500: the page renders signed out, and the failure is logged", async () => {
    auth.getCurrentUser.mockRejectedValue(new Error("db down"));
    expect((await islandProps({ topic: "billing" })).prefill).toBeNull();
    expect(logs.errors.length).toBeGreaterThan(0);
  });

  it("the page carries \"Prefer email?\" with href=\"mailto:support@seaznsports.com\"", async () => {
    const h = await html({ topic: "help" });
    expect(h).toContain("Prefer email?");
    expect(h).toContain('href="mailto:support@seaznsports.com"');
  });

  // Fix round 1 (ruling 3): before any topic is picked there is no form, and the line used to live only in the form.
  it("with no topic picked the page still carries \"Prefer email?\" and the mailto, once (and with no ?topic= at all)", async () => {
    let checked = 0;
    for (const search of [{}, { topic: "sales" }] as Search[]) {
      const h = await html(search);
      expect(h, JSON.stringify(search)).toContain("Prefer email?");
      expect(h.split('href="mailto:support@seaznsports.com"').length - 1, JSON.stringify(search)).toBe(1);
      expect(h, "premise: no form on this page").not.toContain('data-testid="contact-form"');
      checked++;
    }
    expect(checked).toBe(2);
  });

  it("every locale: the heading and the cards in its own words, the island told the page's language, no raw key", async () => {
    let checked = 0;
    for (const lang of LOCALES) {
      const d = dict(lang);
      const h = await html({ topic: "more-orgs" }, lang);
      expect(h, lang).toContain(escapeHtml(d["contact.title"]!));
      expect(h, lang).toContain(escapeHtml(d["contact.topicsHeading"]!));
      expect(h, lang).toContain(escapeHtml(d["contact.topic.billing.label"]!));
      expect(h, lang).toContain(escapeHtml(d["contact.topic.more-orgs.helper"]!));
      expect(h, `${lang}: no raw key`).not.toMatch(/>contact\.[a-z.-]+</);
      expect((await islandProps({}, lang)).lang).toBe(lang);
      checked++;
    }
    expect(checked).toBe(4);
    // The sweep can tell locales apart (anti-vacuity): French is not English.
    expect(dict("fr")["contact.topicsHeading"]).not.toBe(dict("en")["contact.topicsHeading"]);
  });

  it("metadata: the localized title, canonical at the page's path", async () => {
    let checked = 0;
    for (const lang of LOCALES) {
      const meta = await generateMetadata({ params: Promise.resolve({ lang }) });
      expect(JSON.stringify(meta.title), lang).toContain(dict(lang)["contact.meta.title"]!.replaceAll('"', '\\"'));
      expect(JSON.stringify(meta.alternates?.canonical ?? ""), lang).toContain("/contact");
      checked++;
    }
    expect(checked).toBe(4);
  });
});
