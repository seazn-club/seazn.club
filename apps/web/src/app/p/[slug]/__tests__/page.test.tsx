// /p/<address>: the page, the page that says there is none, and the picture a chat draws, all behind one reader
// (`readPublicPlayerProfile`, whose own tests say when it answers null). The picture is a real PNG from the real route.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import sharp from "sharp";
import fr from "@/dictionaries/fr/ui.json";
import { __setRateLimitCounterForTests } from "@/lib/rate-limit";
import type { PublicPlayerProfile } from "@/server/usecases/player-profile";

const h = vi.hoisted(() => ({
  profile: null as unknown,
  locale: "en",
  viewer: null as { id: string } | null,
  read: vi.fn(),
}));
vi.mock("@/server/usecases/player-profile", () => ({
  readPublicPlayerProfile: async (...asked: unknown[]) => {
    h.read(...asked);
    return h.profile;
  },
}));
vi.mock("@/lib/resolve-locale", () => ({ resolveLocale: async () => h.locale }));
vi.mock("@/lib/auth", () => ({ getCurrentUser: async () => h.viewer }));
vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("NOT FOUND");
  },
  usePathname: () => "/p/ada-player",
}));

import PlayerProfilePage, { dynamic, generateMetadata } from "../page";
import PlayerProfileNotFound, { generateMetadata as notFoundMetadata } from "../not-found";
import { GET, dynamic as imageDynamic } from "../card.png/route";

const ADA: PublicPlayerProfile = {
  name: "Ada Player", photo: null, matches: 3, clubs: 1, results: [],
  sports: [{ key: "badminton", label: "Badminton", matches: 3, headline: { kind: "games", won: 4, lost: 2 } }],
};
const params = Promise.resolve({ slug: "ada-player" });
const page = async () => renderToStaticMarkup((await PlayerProfilePage({ params })) as ReactElement);
const picture = (query = "", ip = "203.0.113.7") =>
  GET(new Request(`http://localhost/p/ada-player/card.png${query}`, { headers: { "x-forwarded-for": ip } }), { params });

beforeEach(() => {
  h.profile = ADA;
  h.locale = "en";
  h.viewer = null;
  h.read.mockClear();
});

describe("the page", () => {
  it("is the card, in the visitor's language, made afresh for each visit", async () => {
    h.locale = "fr";
    const html = await page();
    expect(html).toContain(">Ada Player</h1>");
    expect(html).toContain(fr["playerProfile.headline.games"]);
    expect(h.read).toHaveBeenCalledWith("ada-player", "fr");
    expect([dynamic, imageDynamic]).toEqual(["force-dynamic", "force-dynamic"]);
  });

  it("asks a visitor to sign in only if they have not", async () => {
    expect(await page()).toContain('href="/login"');
    h.viewer = { id: "u1" };
    expect(await page()).not.toContain('href="/login"');
  });

  it("is kept out of search engines, and gives a chat its title and picture in the language of the page", async () => {
    h.locale = "fr";
    const head = await generateMetadata({ params });
    expect(head.robots).toEqual({ index: false, follow: false });
    expect(head.title).toEqual({ absolute: "Ada Player sur Seazn Sports" });
    for (const said of [head.openGraph, head.twitter]) {
      expect(said).toMatchObject({
        title: "Ada Player sur Seazn Sports", description: fr["playerProfile.meta.description"],
        images: [{ url: "/p/ada-player/card.png?lang=fr", width: 1200, height: 630 }],
      });
    }
  });
});

describe("no profile there", () => {
  beforeEach(() => {
    h.profile = null;
  });

  it("is Next's not found, whose page has the same words for every reason", async () => {
    await expect(page()).rejects.toThrow("NOT FOUND");
    h.locale = "fr";
    const html = renderToStaticMarkup(await PlayerProfileNotFound()).replaceAll("&#x27;", "'");
    expect(html).toContain(fr["playerProfile.notFound.title"]);
    expect(await notFoundMetadata()).toMatchObject({ title: fr["playerProfile.notFound.title"], robots: { index: false, follow: false } });
    // It is told nothing, so it can say nothing about which it was.
    expect(PlayerProfileNotFound.length).toBe(0);
  });

  it("has no picture either", async () => {
    const res = await picture();
    expect(res.status).toBe(404);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect((await res.arrayBuffer()).byteLength).toBe(0);
  });
});

describe("the picture", () => {
  it("is a picture of the size the page says, and nobody may keep it", async () => {
    const res = await picture("?lang=fr");
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(await sharp(Buffer.from(await res.arrayBuffer())).metadata()).toMatchObject({ format: "png", width: 1200, height: 630 });
  });

  it("is in the language its address names, or in English", async () => {
    for (const query of ["?lang=fr", "?lang=xx", ""]) await picture(query);
    expect(h.read.mock.calls).toEqual([["ada-player", "fr"], ["ada-player", "en"], ["ada-player", "en"]]);
  });

  describe("asked for again and again", () => {
    const counts = new Map<string, number>();
    beforeEach(() => {
      counts.clear();
      __setRateLimitCounterForTests(async (key, windowSeconds) => {
        counts.set(key, (counts.get(key) ?? 0) + 1);
        return { count: counts.get(key)!, ttlMs: windowSeconds * 1000 };
      });
    });
    afterEach(() => __setRateLimitCounterForTests(null));

    it("is refused to one visitor before anything is read, kept by nobody, and still there for the next", async () => {
      h.profile = null; // The same limit where there is no profile, so it says nothing about which addresses exist.
      const answers: number[] = [];
      for (let i = 0; i < 121; i++) answers.push((await picture()).status);
      expect([answers.filter((s) => s === 404).length, answers.at(-1)]).toEqual([120, 429]);
      expect(h.read).toHaveBeenCalledTimes(120);

      const refused = await picture();
      expect([refused.status, refused.headers.get("cache-control"), refused.headers.get("retry-after")]).toEqual([429, "no-store", "60"]);
      expect((await picture("", "203.0.113.8")).status).toBe(404);
    });
  });
});
