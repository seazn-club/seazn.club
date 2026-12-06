// The staff "Extra organisation places" panel on /admin/orgs/[id]. vitest is `environment: "node"`; the
// hook harness (components/__tests__/_hook-harness.tsx) supplies React's dispatcher and hands back the element tree, so the Save
// button's own handler can be called and what it POSTs read. The network, router.refresh() and the page are the walkthrough's
// (e2e/walkthrough/admin-extra-org-places.spec.ts).
import type { ReactElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { propsOf, renderIsland } from "@/components/__tests__/_hook-harness";
import { AdminExtraOrgPlaces, type ExtraOrgPlaces } from "../admin-extra-org-places";

const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh, push: vi.fn() }) }));

// A count and a ceiling that are NOT the product's (MAX_EXTRA_ORGS), so a panel that retyped its own bound fails.
const PLACES: ExtraOrgPlaces = { places: 3, paidThisPeriod: 4, interval: "month", priceMinor: 699, currency: "usd" };
const PROPS = { orgId: "org-1", places: PLACES as ExtraOrgPlaces | null | "unavailable", max: 7 };

type Island = { tree: () => ReactElement[]; text: () => string };
const island = (props: Partial<typeof PROPS> = {}) => renderIsland(AdminExtraOrgPlaces, { ...PROPS, ...props }) as Island;
const must = (is: Island, testid: string): ReactElement => {
  const el = is.tree().find((e) => propsOf(e)["data-testid"] === testid);
  expect(el, `${testid} is not in the tree`).toBeTruthy();
  return el!;
};
const change = (is: Island, testid: string, value: string) =>
  (propsOf(must(is, testid)).onChange as (e: { target: { value: string } }) => void)({ target: { value } });
const disabled = (is: Island) => propsOf(must(is, "extra-org-places-save")).disabled as boolean;

afterEach(() => {
  vi.unstubAllGlobals();
  refresh.mockClear();
});

describe("AdminExtraOrgPlaces", () => {
  it("renders the places from props, what this period paid for, and one place's price per cycle", () => {
    const html = renderToStaticMarkup(<AdminExtraOrgPlaces {...PROPS} />);
    expect(html).toMatch(/data-testid="extra-org-places-count"[^>]*>Extra organisation places: 3</);
    expect(html).toMatch(/data-testid="extra-org-places-paid"[^>]*>paid this period: 4</);
    expect(html).toContain("$6.99 per place per month");
    // The field OPENS AT the current count, bounded by the prop.
    const is = island();
    expect(propsOf(must(is, "extra-org-places-input"))).toMatchObject({ value: "3", min: 0, max: 7 });
  });

  it("the empty cases: no live paid subscription, and Stripe unreadable — no control at all", () => {
    for (const places of [null, "unavailable"] as const) {
      const html = renderToStaticMarkup(<AdminExtraOrgPlaces {...PROPS} places={places} />);
      expect(html).toContain('data-testid="extra-org-places-none"');
      expect(html).not.toContain('data-testid="extra-org-places-save"');
      expect(html).not.toContain('data-testid="extra-org-places-input"');
    }
    expect(renderToStaticMarkup(<AdminExtraOrgPlaces {...PROPS} places={"unavailable"} />)).toContain("Could not read");
  });

  it("Save is disabled while the reason is empty or blank, and while the count is not a whole number in 0..max", () => {
    const is = island();
    expect(disabled(is), "no reason").toBe(true);
    change(is, "extra-org-places-reason", "   ");
    expect(disabled(is), "a blank reason").toBe(true);
    change(is, "extra-org-places-reason", "agreed on a call");
    expect(disabled(is), "a reason and the current count").toBe(false);
    for (const bad of ["8", "-1", "1.5", ""]) {
      change(is, "extra-org-places-input", bad);
      expect(disabled(is), `count ${JSON.stringify(bad)}`).toBe(true);
    }
    change(is, "extra-org-places-input", "7");
    expect(disabled(is), "the max itself").toBe(false);
  });

  it("Save posts {count, reason} to the admin route, shows what was charged, and refreshes", async () => {
    const fetchMock = vi.fn(async () =>
      new Response(JSON.stringify({ ok: true, data: { previous: 3, extraOrgs: 5, charged: true, timing: "next_invoice" } }), {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const is = island();
    change(is, "extra-org-places-input", "5");
    change(is, "extra-org-places-reason", "  agreed on a call  ");

    await (propsOf(must(is, "extra-org-places-save")).onClick as () => Promise<void>)();

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("/api/admin/orgs/org-1/extra-org-places");
    expect(init.method).toBe("POST");
    expect(JSON.parse(init.body as string)).toEqual({ count: 5, reason: "agreed on a call" });
    expect(is.text()).toContain("Saved: 3 → 5, charged on the next invoice.");
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("a refusal shows the server's sentence and does not refresh", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify({ ok: false, error: "Your card was declined." }), { status: 409 })),
    );
    const is = island();
    change(is, "extra-org-places-reason", "agreed on a call");
    await (propsOf(must(is, "extra-org-places-save")).onClick as () => Promise<void>)();
    expect(is.text()).toContain("Your card was declined.");
    expect(refresh).not.toHaveBeenCalled();
  });
});
