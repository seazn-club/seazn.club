// P1 group 2 (#36): the division page opens its Suspense boundary only after the gate, so a refused address still answers
// 404 (a segment `loading.tsx` sends 200 first), and the reads behind the boundary show the skeleton.
import { Suspense, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import en from "@/dictionaries/en/ui.json";

const pageAuth = vi.hoisted(() => ({ requireDivisionPage: vi.fn() }));
vi.mock("@/server/page-auth", () => pageAuth);

import DivisionPage from "../page";

const render = () =>
  DivisionPage({
    params: Promise.resolve({ orgSlug: "org", compSlug: "comp", divSlug: "div" }),
    searchParams: Promise.resolve({}),
  });

describe("the division page's loading boundary", () => {
  it("the gate answers first; the rest waits behind a skeleton that announces itself", async () => {
    pageAuth.requireDivisionPage.mockResolvedValue({ auth: {}, canEdit: true, division: { id: "div-1" } });
    const shell = await render();
    expect(shell.type).toBe(Suspense);
    const html = renderToStaticMarkup((shell.props as { fallback: ReactElement }).fallback);
    expect(html).toContain('role="status"');
    expect(html).toContain(en["div.detail.loading"]);
    // The browser tests wait for this to leave before they measure (`waitForDivisionBody`, e2e/helpers.ts).
    expect(html).toContain('data-testid="division-page-skeleton"');

    // A refusal is the page's own, thrown before anything can be sent.
    pageAuth.requireDivisionPage.mockRejectedValue(new Error("NEXT_NOT_FOUND"));
    await expect(render()).rejects.toThrow("NEXT_NOT_FOUND");
  });
});
