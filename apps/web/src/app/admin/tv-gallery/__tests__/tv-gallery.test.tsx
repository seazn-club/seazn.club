// Hall TV Task 11: the staff TV gallery, happy path only (owner 2026-12-07: one small test per /admin page). The page offers every
// engine sport, draws ONE design at a time (generic and live by default, badminton's own court when asked), and an unknown sport or
// screen is the default. Sport sweep: the selector is held to the engine's own registry (`forEachSport`).
import { forEachSport } from "@seazn/engine/testkit";
import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/admin", () => ({ requireStaff: vi.fn(async () => ({ id: "staff-1", is_staff: true })) }));
vi.mock("@/lib/resolve-locale", () => ({ resolveLocale: vi.fn(async () => "en") }));
vi.mock("next/font/google", () => ({ Archivo: () => ({ variable: "font-tv-sentinel", className: "font-tv-class" }) }));

import { requireStaff } from "@/lib/admin";
import Page from "../page";

const markupOf = async (query: Record<string, string>) =>
  renderToStaticMarkup((await Page({ searchParams: Promise.resolve(query) })) as ReactElement);

/** The chips marked current, and the one board drawn: how many, and its sport and screen. */
function drawn(markup: string) {
  const current = [...markup.matchAll(/<a [^>]*>/g)].filter((m) => m[0].includes('aria-current="page"')).map((m) => /data-chip="([^"]+)"/.exec(m[0])![1]);
  const boards = [...markup.matchAll(/<div class="tv-board"[^>]*>/g)].map((m) => ({
    sport: /data-sport="([^"]+)"/.exec(m[0])![1],
    state: /data-state="([^"]+)"/.exec(m[0])![1],
  }));
  return { current, boards };
}

describe("/admin/tv-gallery", () => {
  it("offers every engine sport, draws one design at a time, and reads an unknown sport or screen as the default", async () => {
    const landing = await markupOf({});
    expect(requireStaff).toHaveBeenCalled();
    let offered = 0;
    const sports = forEachSport(({ key }) => {
      expect(landing, `${key} has a chip`).toContain(`data-chip="sport-${key}"`);
      offered++;
    });
    expect(sports, "anti-vacuity: the registry has sports").toBeGreaterThan(0);
    expect(offered).toBe(sports);
    expect([...landing.matchAll(/data-chip="sport-/g)]).toHaveLength(sports);
    // The default: generic, live, one board with its scoring QR and one wall cell.
    expect(drawn(landing)).toEqual({ current: ["sport-generic", "state-live"], boards: [{ sport: "generic", state: "live" }] });
    expect([...landing.matchAll(/data-testid="tv-cell"/g)]).toHaveLength(1);
    expect(landing).toContain('data-testid="tv-qr"');
    expect(landing).not.toContain('data-court="badminton"');

    // A chip's own address swaps the design, and the other choice is kept.
    expect(landing).toContain('href="/admin/tv-gallery?sport=badminton&amp;state=live"');
    const badminton = await markupOf({ sport: "badminton", state: "upnext" });
    expect(drawn(badminton)).toEqual({ current: ["sport-badminton", "state-upnext"], boards: [{ sport: "badminton", state: "upnext" }] });
    expect(badminton).toContain('data-court="badminton"');
    expect(badminton).toContain('href="/admin/tv-gallery?sport=tennis&amp;state=upnext"');

    // An unknown value (a prototype member among them) is the default, not an error and not a blank page.
    const junk = await markupOf({ sport: "toString", state: "finished" });
    expect(drawn(junk)).toEqual(drawn(landing));
  });
});
