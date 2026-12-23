// The comparison pages' share card (/og/alternative/<lang>/<tool>/card.png), driven through its REAL route module and a REAL next/og
// ImageResponse, as pilot-share-image.test.tsx is. A character the brand faces lack would make satori ask a CDN for one, so a request that is
// not a data: URL is a failure.
import sharp from "sharp";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ALTERNATIVES } from "@/lib/alternatives";
import { LOCALES } from "@/lib/i18n-constants";
import { GET } from "../alternative/[lang]/[rival]/card.png/route";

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

const card = (lang: string, rival: string) =>
  GET(new Request(`http://localhost/og/alternative/${lang}/${rival}/card.png`), { params: Promise.resolve({ lang, rival }) });

describe("/og/alternative/<lang>/<tool>/card.png", () => {
  it("is a 1200x630 PNG for every tool in every language, requests nothing but data: URLs, and is a 404 for an unknown tool", async () => {
    let checked = 0;
    for (const lang of LOCALES) {
      for (const tool of Object.keys(ALTERNATIVES)) {
        const res = await card(lang, tool);
        expect(res.status, `${lang} ${tool}`).toBe(200);
        expect(res.headers.get("content-type"), `${lang} ${tool}`).toContain("image/png");
        const meta = await sharp(Buffer.from(await res.arrayBuffer())).metadata();
        expect([meta.format, meta.width, meta.height], `${lang} ${tool}`).toEqual(["png", 1200, 630]);
        checked++;
      }
    }
    expect(requested.filter((u) => !u.startsWith("data:"))).toEqual([]);
    // Four languages, three tools.
    expect(checked).toBe(12);
    expect((await card("en", "toornament")).status).toBe(404);
  });
});
