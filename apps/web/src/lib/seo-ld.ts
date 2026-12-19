import { PLAY_STORE_URL } from "@/lib/app-store";
import { CONTACT_EMAIL } from "@/lib/contact";
import { LOCALES } from "@/lib/i18n-constants";
import { siteOrigin } from "@/lib/site-origin";

const GITHUB_ORG_URL = "https://github.com/seazn-club";

/** `<` escaped so a string value can never close the script element. */
export function serializeJsonLd(data: unknown): string {
  return JSON.stringify(data).replace(/</g, "\\u003c");
}

/** Site Name signal for Google Search. */
export function websiteLd() {
  const origin = siteOrigin();
  return {
    "@context": "https://schema.org",
    "@type": "WebSite",
    name: "Seazn Sports",
    alternateName: "Seazn",
    url: `${origin}/`,
    inLanguage: [...LOCALES],
    publisher: { "@type": "Organization", name: "Seazn Sports", url: `${origin}/` },
  };
}

/** Site-wide identity, rendered once on the home page. */
export function organizationLd() {
  const origin = siteOrigin();
  return {
    "@context": "https://schema.org",
    "@type": "Organization",
    name: "Seazn Sports",
    alternateName: "Seazn",
    description:
      "Multi-sport tournament, league, scheduling, registration, live scoring, and match livestreaming software for sports clubs and organisers.",
    url: `${origin}/`,
    logo: `${origin}/icons/icon-512.png`,
    email: CONTACT_EMAIL,
    sameAs: [PLAY_STORE_URL, GITHUB_ORG_URL],
  };
}

/** Free-plan offer only: paid prices live in the plan catalog, and a copy here would drift from it. */
export function softwareApplicationLd(description: string) {
  const origin = siteOrigin();
  return {
    "@context": "https://schema.org",
    "@type": "SoftwareApplication",
    name: "Seazn Sports",
    applicationCategory: "SportsApplication",
    operatingSystem: "Web, Android",
    url: `${origin}/`,
    description,
    offers: { "@type": "Offer", name: "Community", price: "0", priceCurrency: "USD" },
  };
}

export interface PricingOfferInput {
  name: string;
  price: string;
  priceCurrency: string;
}

/** Live catalog offers for /pricing, derived directly from the server-resolved currency and plan matrix. */
export function pricingSoftwareApplicationLd(opts: {
  description: string;
  path: string;
  offers: PricingOfferInput[];
}) {
  const origin = siteOrigin();
  return {
    "@context": "https://schema.org",
    "@type": "SoftwareApplication",
    name: "Seazn Sports",
    applicationCategory: "SportsApplication",
    operatingSystem: "Web, Android",
    url: `${origin}${opts.path}`,
    description: opts.description,
    offers: opts.offers.map((o) => ({
      "@type": "Offer",
      name: o.name,
      price: o.price,
      priceCurrency: o.priceCurrency,
    })),
  };
}

/** Companion Android app schema for the pages that feature streaming, match-day cameras or offline scoring. */
export function mobileApplicationLd(opts: { description: string; path: string }) {
  const origin = siteOrigin();
  return {
    "@context": "https://schema.org",
    "@type": "MobileApplication",
    name: "Seazn Sports Mobile App",
    applicationCategory: "SportsApplication",
    operatingSystem: "Android 12+",
    installUrl: PLAY_STORE_URL,
    url: `${origin}${opts.path}`,
    description: opts.description,
  };
}

/** Free-tool WebApplication schema for /tools/* pages (zero cost, browser-run). */
export function webToolApplicationLd(opts: { name: string; description: string; path: string; keywords?: string }) {
  const origin = siteOrigin();
  return {
    "@context": "https://schema.org",
    "@type": "WebApplication",
    name: opts.name,
    applicationCategory: "SportsApplication",
    operatingSystem: "Any",
    isAccessibleForFree: true,
    url: `${origin}${opts.path}`,
    description: opts.description,
    ...(opts.keywords ? { keywords: opts.keywords } : {}),
    offers: { "@type": "Offer", price: "0", priceCurrency: "USD" },
    publisher: { "@type": "Organization", name: "Seazn Sports", url: `${origin}/` },
  };
}

export function breadcrumbLd(crumbs: { name: string; path: string }[]) {
  const origin = siteOrigin();
  return {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: crumbs.map((c, i) => ({
      "@type": "ListItem",
      position: i + 1,
      name: c.name,
      item: `${origin}${c.path}`,
    })),
  };
}

/** A page's visible questions and answers, word for word: search engines only accept FAQ data the page also shows. */
export function faqLd(items: { q: string; a: string }[]) {
  return {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    mainEntity: items.map((it) => ({ "@type": "Question", name: it.q, acceptedAnswer: { "@type": "Answer", text: it.a } })),
  };
}
