// The pilot pages' share card (/og/pilot/<lang>/<sport>/card.png), driven through its REAL route module and a REAL next/og ImageResponse, as
// chess-share-image.test.tsx is: every sport in every language is a PNG of the right size, drawn from what the app ships. A character the
// brand faces lack would make satori ask a CDN for one, so a request that is not a data: URL is a failure.
import sharp from "sharp";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LOCALES } from "@/lib/i18n-constants";
import { livePilotSlugs } from "@/lib/pilot";
import { GET } from "../pilot/[lang]/[sport]/card.png/route";

let requested: string[] = [];

beforeEach(() => {
  requested = [];
  const real = globalThis.fetch;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: URL | RequestInfo, init?: RequestInit) => {
      const url = input instanceof Request ? input.url : String(input);
      requested.push(url);
      if (url.startsWith("data:")) return real(input as RequestInfo, init);
      return new Response("not served in tests", { status: 404 });
    }),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
});

const card = (lang: string, sport: string) =>
  GET(new Request(`http://localhost/og/pilot/${lang}/${sport}/card.png`), { params: Promise.resolve({ lang, sport }) });

describe("/og/pilot/<lang>/<sport>/card.png", () => {
  it("is a 1200x630 PNG for every live sport in every language, and requests nothing but data: URLs", async () => {
    let checked = 0;
    for (const lang of LOCALES) {
      for (const sport of livePilotSlugs()) {
        const res = await card(lang, sport);
        expect(res.status, `${lang} ${sport}`).toBe(200);
        expect(res.headers.get("content-type"), `${lang} ${sport}`).toContain("image/png");
        const meta = await sharp(Buffer.from(await res.arrayBuffer())).metadata();
        expect([meta.format, meta.width, meta.height], `${lang} ${sport}`).toEqual(["png", 1200, 630]);
        checked++;
      }
    }
    expect(requested.filter((u) => !u.startsWith("data:"))).toEqual([]);
    // Four languages, seven sports.
    expect(checked).toBe(28);
  });

  it("an unknown sport is a 404", async () => {
    expect((await card("en", "darts")).status).toBe(404);
  });
});
