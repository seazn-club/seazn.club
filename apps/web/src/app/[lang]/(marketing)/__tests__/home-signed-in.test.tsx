import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
// prerender, not renderToStaticMarkup: the page nests async server components
// (MarketingNav awaits getCurrentUser), and the synchronous renderer cannot
// await those — it throws "a component suspended while responding to
// synchronous input".
import { prerender } from "react-dom/static";

// The home page used to redirect signed-in visitors to /dashboard, which made
// it unreachable once you had an account: no way to re-read the pitch, check
// what a prospect sees, or follow your own marketing link. These tests pin the
// page open for both states — a returning redirect would fail them loudly
// rather than quietly bouncing users again.
// Hoisted: vi.mock factories run before module-level consts initialise.
const { getCurrentUser, redirect } = vi.hoisted(() => ({
  getCurrentUser: vi.fn(),
  redirect: vi.fn(() => {
    throw new Error("redirect() must not be called from the marketing home");
  }),
}));

// The discount switch (spec 2026-12-13): what the READ of the sale switches answers. Mocked at the seam the page imports it from;
// the real read and its strict decode are proven by lib/__tests__/discount-settings.test.ts. Every switch is off unless a case turns
// one on (and `afterEach` puts it back).
const sale = vi.hoisted(() => ({
  discounts: { stream_credit_packs: null, pro: null, event_pass: null } as Record<
    "stream_credit_packs" | "pro" | "event_pass",
    { percent: number; couponId: string } | null
  >,
  fail: false,
}));
vi.mock("@/lib/discount-read", () => ({
  activeDiscounts: async () => {
    if (sale.fail) throw new Error("the database is down");
    return sale.discounts;
  },
}));

// next/font/google needs the Next build pipeline; the shell only uses the
// returned CSS-variable name.
vi.mock("next/font/google", () => ({
  Barlow_Condensed: () => ({ variable: "--mk-font-display", className: "" }),
}));
vi.mock("@/lib/auth", () => ({ getCurrentUser }));
// The footer mounts the LocaleSwitcher, a client island using router hooks;
// stub them so this stays router-free (same approach as marketing-shell.test).
vi.mock("next/navigation", async (importOriginal) => {
  const actual = await importOriginal<typeof import("next/navigation")>();
  return {
    ...actual,
    redirect,
    useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
    usePathname: () => "/en",
    useSearchParams: () => new URLSearchParams(),
  };
});

import HomePage from "../page";
import { formatMinor } from "@/lib/currency";
import { OWNER_PASS_PRICES } from "@/lib/__tests__/_owner-prices";
import enUi from "@/dictionaries/en/ui.json";

async function render(): Promise<string> {
  const element = await HomePage({ params: Promise.resolve({ lang: "en" }) });
  const { prelude } = await prerender(element);
  const reader = (prelude as ReadableStream<Uint8Array>).getReader();
  const decoder = new TextDecoder();
  let html = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    html += decoder.decode(value, { stream: true });
  }
  return html;
}

// Without this the redirect spy carries calls between cases, so a case that
// asserts "not called" passes or fails depending on what ran before it. That
// only shows up when a redirect actually exists — i.e. exactly when the test is
// supposed to be catching one.
beforeEach(() => {
  vi.clearAllMocks();
});

afterEach(() => {
  sale.discounts = { stream_credit_packs: null, pro: null, event_pass: null };
  sale.fail = false;
});

describe("marketing home — signed in", () => {
  it("renders for a signed-in visitor instead of redirecting to the dashboard", async () => {
    getCurrentUser.mockResolvedValue({ id: "u1", email: "organiser@example.com" });
    const html = await render();
    expect(redirect).not.toHaveBeenCalled();
    // The hero's secondary CTA points at the console, not a signup form.
    expect(html).toContain('href="/dashboard"');
    expect(html).not.toContain('href="/login?tab=signup"');
  });

  it("still asks an anonymous visitor to create an account", async () => {
    getCurrentUser.mockResolvedValue(null);
    const html = await render();
    expect(redirect).not.toHaveBeenCalled();
    expect(html).toContain('href="/login?tab=signup"');
  });

  it("survives an auth lookup failure — the page is public, so it renders anyway", async () => {
    getCurrentUser.mockRejectedValue(new Error("session store down"));
    const html = await render();
    expect(html).toContain('href="/login?tab=signup"');
  });
});

// The home page's finale draws three ticket stubs. With the Event Pass on sale the pass stub (and only it) shows the struck list
// price, the sale price and the chip; every switch off, it is the plain price. This is the case that proves the page itself reads
// the switch and hands it to the stubs: `ticket-stubs.test.tsx` drives the component with the prop, and nothing else would notice
// a page that never passed it.
describe("marketing home — the Event Pass stub under the discount switch", () => {
  /** The three stubs' price lines, in order: community, pass, pro. */
  const priceLines = (html: string): string[] =>
    [...html.matchAll(/<p class="mk-display my-1 text-4xl[^>]*>[\s\S]*?<\/p>/g)].map((m) => m[0]);
  const textIn = (html: string, id: string): string => {
    const m = new RegExp(`data-testid="${id}"[^>]*>([^<]*)<`).exec(html);
    if (!m) throw new Error(`no ${id} in ${html}`);
    return m[1]!;
  };
  /** What Stripe took off the pass at 50% in usd (Task 0: 2999 -> 1500 off). */
  const STRIPE_OFF_AT_50_USD = 1500;

  it("ON at 50%: the pass stub carries the struck list price, the sale price and the chip, and the other two stubs do not", async () => {
    getCurrentUser.mockResolvedValue(null);
    sale.discounts = { stream_credit_packs: null, pro: null, event_pass: { percent: 50, couponId: "coupon_test" } };
    const lines = priceLines(await render());
    expect(lines, "three stubs: community, pass, pro").toHaveLength(3);
    const pass = lines[1]!;
    expect(textIn(pass, "price-was")).toBe(formatMinor(OWNER_PASS_PRICES.usd, "usd"));
    expect(textIn(pass, "price-now")).toBe(formatMinor(OWNER_PASS_PRICES.usd - STRIPE_OFF_AT_50_USD, "usd"));
    expect(textIn(pass, "discount-chip")).toBe((enUi as Record<string, string>)["discount.chip"]!.replace("{percent}", "50"));
    expect(textIn(pass, "discount-chip")).toBe("50% off");
    for (const other of [lines[0]!, lines[2]!]) {
      expect(other).not.toContain("discount-chip");
      expect(other).not.toContain("price-was");
    }
  });

  it("OFF: the pass stub is the plain list price, with no chip and no strike anywhere on the page", async () => {
    getCurrentUser.mockResolvedValue(null);
    const html = await render();
    const lines = priceLines(html);
    expect(lines, "the pass stub is there to be checked").toHaveLength(3);
    expect(lines[1]).toContain(formatMinor(OWNER_PASS_PRICES.usd, "usd"));
    for (const probe of ['data-testid="discount-chip"', 'data-testid="price-was"', 'data-testid="price-now"']) {
      expect(html, probe).not.toContain(probe);
    }
  });

  it("the sequence: on, then off again, is the OFF page again", async () => {
    getCurrentUser.mockResolvedValue(null);
    sale.discounts = { stream_credit_packs: null, pro: null, event_pass: { percent: 50, couponId: "coupon_test" } };
    expect(await render()).toContain('data-testid="discount-chip"');
    sale.discounts = { stream_credit_packs: null, pro: null, event_pass: null };
    expect(await render()).not.toContain('data-testid="discount-chip"');
  });

  it("another product's switch (Pro and the Seazn packs on) does not put the pass stub on sale", async () => {
    getCurrentUser.mockResolvedValue(null);
    sale.discounts = {
      stream_credit_packs: { percent: 50, couponId: "coupon_packs" },
      pro: { percent: 50, couponId: "coupon_pro" },
      event_pass: null,
    };
    const html = await render();
    expect(priceLines(html)).toHaveLength(3);
    expect(html).not.toContain('data-testid="discount-chip"');
  });

  it("a read that fails leaves the stub at its list price and the page standing", async () => {
    getCurrentUser.mockResolvedValue(null);
    sale.fail = true;
    const html = await render();
    expect(priceLines(html)[1]).toContain(formatMinor(OWNER_PASS_PRICES.usd, "usd"));
    expect(html).not.toContain('data-testid="discount-chip"');
    expect(html).toContain('href="/login?tab=signup"');
  });
});
