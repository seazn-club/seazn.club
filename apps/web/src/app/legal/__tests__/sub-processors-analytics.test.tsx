// The two services that receive records from the app, each listed with the region its config actually sends to
// (fly.toml is the source: the page must move when a host does).
import { describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";

vi.mock("@/components/marketing-nav", () => ({ MarketingNav: () => null }));
vi.mock("@/components/marketing-footer", () => ({ MarketingFooter: () => null }));

import SubProcessorsPage from "../sub-processors/page";

const html = renderToStaticMarkup(<SubProcessorsPage />);
const fly = readFileSync(join(__dirname, "../../../../../../fly.toml"), "utf8");
const envOf = (key: string) => new RegExp(`${key}\\s*=\\s*"([^"]+)"`).exec(fly)?.[1] ?? "";
/** The table row naming one service: from its name cell to the row's end. */
const rowOf = (name: string) => {
  const at = html.indexOf(`>${name}</td>`);
  return at < 0 ? "" : html.slice(at, html.indexOf("</tr>", at));
};

describe("sub-processors: analytics and error monitoring", () => {
  it("lists PostHog in the EU, where the app's PostHog host is", () => {
    expect(new URL(envOf("NEXT_PUBLIC_POSTHOG_HOST")).hostname).toBe("eu.posthog.com");
    expect(rowOf("PostHog")).toContain("<td>EU</td>");
    expect(rowOf("PostHog")).toContain("https://posthog.com/privacy");
  });

  it("lists Sentry in Germany, where its ingest host is", () => {
    expect(new URL(envOf("NEXT_PUBLIC_SENTRY_DSN")).hostname).toMatch(/\.ingest\.de\.sentry\.io$/);
    expect(rowOf("Sentry")).toContain("<td>EU (Germany)</td>");
    expect(rowOf("Sentry")).toContain("https://sentry.io/privacy/");
  });
});
