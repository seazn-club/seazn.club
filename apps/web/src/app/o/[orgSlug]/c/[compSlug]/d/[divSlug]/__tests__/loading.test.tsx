// P1 group 2 (#36): the division page has a loading state, announced as a status.
import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import uiEn from "@/dictionaries/en/ui.json";
import Loading from "../loading";

describe("the division page's loading state", () => {
  it("is a named status with placeholder blocks", () => {
    const html = renderToStaticMarkup(<Loading />);
    expect(html).toContain('role="status"');
    expect(html).toContain((uiEn as Record<string, string>)["div.detail.loading"]!);
    expect(html).toContain("animate-pulse");
  });
});
