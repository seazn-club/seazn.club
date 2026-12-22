// The two-part switch both bars mount: Player and App, each a real link, the side you are on marked. /me's own mount is
// app/me/__tests__/me-page-tabs.test.tsx's.
import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { PlayerAppSwitch } from "../player-app-switch";

const LABELS = { label: "Switch view", player: "Player", app: "App" };

describe("PlayerAppSwitch", () => {
  it("marks the side it is told is current, and only that one; both sides stay links to their own place", () => {
    let checked = 0;
    for (const current of ["player", "app"] as const) {
      const html = renderToStaticMarkup(<PlayerAppSwitch current={current} playerHref="/me" appHref="/o/riverside" labels={LABELS} />);
      expect(html).toMatch(/^<nav[^>]*aria-label="Switch view"/);
      const links = [...html.matchAll(/<a([^>]*)>([\s\S]*?)<\/a>/g)].map((m) => ({
        href: /href="([^"]*)"/.exec(m[1]!)?.[1],
        words: m[2]!.replace(/<[^>]+>/g, ""),
        current: /aria-current="true"/.test(m[1]!),
      }));
      expect(links, current).toEqual([
        { href: "/me", words: "Player", current: current === "player" },
        { href: "/o/riverside", words: "App", current: current === "app" },
      ]);
      checked++;
    }
    expect(checked).toBe(2);
  });
});
