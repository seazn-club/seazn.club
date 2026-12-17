// Open in app (spec 2026-11-25 §5.3): the bare-HTML fallback pages `/app/stream`, `/app/score`, `/app/day`, seen only when
// the Android app did not take the link. The URL FRAGMENT IS A LIVE CREDENTIAL, so the page asks for nothing but its own
// document, runs one nonce'd script that drops the fragment, and sets no cookie. On /app/score alone that script first
// keeps a device-link token in its closure, for the one tap that opens the remote pad (owner, 2026-11-26); the other
// pages never read the fragment. The served script is RUN below in a bare realm where any access it was not given throws.
// On an Android browser with the release switch on, /app/score also offers Open in app (owner, 2026-12-07): the same
// token, handed to the app alone by an intent URL, and only on a tap.
// The sweep is over the three pages, not over sports: no sport reaches them. The browser half (served headers, requests,
// CSP, the cascade, the real pad) is e2e/open-in-app.spec.ts's.
import { readFileSync, readdirSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { afterEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { buildCustomRoute } from "next/dist/server/lib/router-utils/filesystem";
import { nextConfig } from "../../../next.config.js";
import { appFallbackResponse } from "@/lib/app-fallback-page";
import { PLAY_STORE_URL } from "@/lib/app-store";
import { visibleArt } from "@/lib/__tests__/_badge-art";
import { captureQrV2Text } from "@/lib/capture-qr";
import { dayAppLink, scoreAppLink, streamAppLink } from "@/lib/open-in-app";
import { mintDeviceLinkSecret } from "@/server/usecases/device-links";
import { proxy } from "@/proxy";
import { GET as dayGet } from "@/app/app/day/route";
import { GET as scoreGet } from "@/app/app/score/route";
import { GET as streamGet } from "@/app/app/stream/route";
import { GET as strayGet } from "@/app/app/[[...rest]]/route";
import en from "@/dictionaries/en/ui.json";
import es from "@/dictionaries/es/ui.json";
import fr from "@/dictionaries/fr/ui.json";
import nl from "@/dictionaries/nl/ui.json";
import marketingEn from "@/dictionaries/en/marketing.json";
import marketingEs from "@/dictionaries/es/marketing.json";
import marketingFr from "@/dictionaries/fr/marketing.json";
import marketingNl from "@/dictionaries/nl/marketing.json";

const KINDS = ["stream", "score", "day"] as const;
/** "stray": any other path under /app, answered by the catch-all route. */
type Kind = (typeof KINDS)[number] | "stray";
const DICTS: Record<string, Record<string, string>> = { en, es, fr, nl };
const LOCALES = Object.keys(DICTS);
/** The badge's name is the footer badge's own (components/marketing/play-badge.tsx): the words in Google's art. */
const MARKETING: Record<string, Record<string, string>> = { en: marketingEn, es: marketingEs, fr: marketingFr, nl: marketingNl };
const KEYS = [
  "openApp.fallback.title",
  "openApp.fallback.retry",
  "openApp.fallback.scoreInBrowser",
  "openApp.fallback.titleApp",
  "openApp.fallback.getIt",
];
// Typed here from the task brief, never read from lib/app-store.
const PLAY = "https://play.google.com/store/apps/details?id=com.seazn.capture";
const ENGLISH = [
  "Seazn Sports Mobile App isn't on this phone yet",
  "Then come back and tap Open in app again",
  "Score in browser instead",
  // The scoring page once it offers Open in app (final review, 2026-12-07): it cannot say the app is not installed.
  "Open this match in the Seazn Sports Mobile App",
  "Don't have it? Get it, then come back",
];
const NONCE = "bm9uY2UtMTIz";
/** What no fallback page's script may name, the scoring page's included: every other way a held credential could leave
 *  the closure (a request, storage, history state, the DOM, a message, a log). */
const LEAKY =
  /location\.href|\.href\b|\.src\b|localStorage|sessionStorage|indexedDB|cookie|fetch|XMLHttpRequest|sendBeacon|WebSocket|Image|innerHTML|outerHTML|textContent|innerText|setAttribute|createElement|dataset|console|postMessage|pushState|window|globalThis|navigator|eval|Function\(/;

const ANDROID = "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126 Mobile Safari/537.36";
const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1";
const DESKTOP = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126 Safari/537.36";
// Typed from the owner's task (2026-12-07), never read from the code: the app's own package, over https.
const intentFor = (token: string) => `intent://seazn.club/app/score#${token}#Intent;scheme=https;package=com.seazn.capture;end`;
const openButton = (html: string) => html.match(/<button\b[^>]*\bdata-testid="score-open-in-app"[^>]*>/)?.[0] ?? null;

const request = (kind: Kind, headers: Record<string, string> = {}) =>
  new Request(`https://seazn.club/app/${kind}`, { headers });
const render = async (kind: Kind, headers: Record<string, string> = {}) => {
  const res = await appFallbackResponse(kind, request(kind, headers));
  return { res, html: await res.text() };
};
/** Everything in `html` that would make the browser ask for something besides the document. A `data:` URI asks for
 *  nothing, so it is the one thing a `url(` or a loading attribute may hold. An attribute name may follow white space, a
 *  slash, or the quote that closed the value before it: the HTML parser takes all three. */
function outsideReferences(html: string): string[] {
  const targets = [
    ...html.matchAll(/\burl\(\s*["']?([^"')]*)/gi),
    ...html.matchAll(/[\s/"'](?:src|poster|data|background|action|formaction|xlink:href)\s*=\s*["']?([^"'\s>]*)/gi),
  ].map((m) => m[1]!);
  const loaders = html.match(/@import|image-set\(|[\s/"']srcset\s*=|<(?:iframe|object|embed|video|audio|source)\b|http-equiv/gi);
  return [...targets.filter((target) => !target.startsWith("data:")), ...(loaders ?? [])];
}

const scriptsOf = (html: string) => [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g)];

describe("copy", () => {
  it("the Play listing is the capture app's", () => expect(PLAY_STORE_URL).toBe(PLAY));

  it("English is the brief's, and fr/es/nl each carry their own five strings — counted", () => {
    expect(KEYS.map((k) => DICTS.en![k])).toEqual(ENGLISH);
    let checked = 0;
    for (const locale of LOCALES.filter((l) => l !== "en")) {
      for (const key of KEYS) {
        expect(DICTS[locale]![key], `${locale} ${key}`).toBeTruthy();
        expect(DICTS[locale]![key], `${locale} ${key} is not left in English`).not.toBe(DICTS.en![key]);
        checked += 1;
      }
    }
    expect(checked).toBe(15);
  });
});

describe("the outside-reference scan itself", () => {
  it("catches every way this page could fetch something, and lets data: through — counted", () => {
    const fetching = [
      "<style>a{background:url(https://x.test/a.png)}</style>",
      '<style>@font-face{src:url("/f.woff2")}</style>',
      "<style>a{background:url( 'b.png' )}</style>",
      '<img src="/brand/logo.png">',
      '<img alt="" src=//x.test/a.png>',
      // HTML also separates attributes with a slash, or with nothing after a closing quote.
      "<img/src=//x.test/a.png>",
      '<img alt=""src=//x.test/a.png>',
      '<img src="data:," srcset="/a.png 2x">',
      '<img src="data:,"srcset="/a.png 2x">',
      '<style>@import "a.css";</style>',
      '<style>a{background:image-set("a.png" 1x)}</style>',
      '<iframe></iframe>',
      '<object data="/a"></object>',
      '<meta http-equiv="refresh" content="0;url=/a">',
    ];
    let checked = 0;
    for (const html of fetching) {
      expect(outsideReferences(html), html).not.toEqual([]);
      checked += 1;
    }
    expect(checked).toBe(14);
    expect(outsideReferences('<img src="data:image/png;base64,AA//"><style>a{src:url(data:font/woff2;base64,AA)}</style>')).toEqual([]);
    expect(outsideReferences('<style>a{src:url("data:font/woff2;base64,AA")}</style><b data-testid="x">')).toEqual([]);
  });
});

/** Width and height from a PNG's IHDR chunk. */
const pngSize = (png: Buffer) => ({ width: png.readUInt32BE(16), height: png.readUInt32BE(20) });

describe("the approved look's inlined assets", () => {
  it("the logo is the brand file's own bytes as a data: URI, 30px high at its own aspect — counted", async () => {
    const file = readFileSync("public/brand/seazn-logo-night-tight.png");
    const { width, height } = pngSize(file);
    let checked = 0;
    for (const kind of KINDS) {
      for (const locale of LOCALES) {
        const at = `${kind}/${locale}`;
        const { html } = await render(kind, { "x-seazn-locale": locale });
        const images = html.match(/<img\b[^>]*>/g) ?? [];
        // The logo, then the Play badge (below).
        expect(images, at).toHaveLength(2);
        // Exactly one: the browser keeps the FIRST of a repeated attribute, so a second one could pass the check below
        // while the first is what gets fetched.
        expect(images[0]!.match(/[\s/"']src\s*=/gi), at).toHaveLength(1);
        const src = images[0]!.match(/\ssrc="data:image\/png;base64,([A-Za-z0-9+/=]+)"/)?.[1];
        expect(src, at).toBeTruthy();
        expect(Buffer.from(src!, "base64").equals(file), at).toBe(true);
        expect(images[0], at).toContain('alt="Seazn Sports"');
        expect(images[0], at).toContain(`width="${Math.round((30 * width) / height)}" height="30"`);
        checked += 1;
      }
    }
    expect(checked).toBe(12);
  });

  // Owner, 2026-12-07: Google's own "Get it on Google Play" badge, which carries the Play symbol. The page may fetch
  // nothing, so the art is inlined; "unaltered" is Google's condition, so it is the file's own bytes.
  it("the Play badge is Google's file for the page's language, byte for byte, and no other language's — counted", async () => {
    const files = new Map(LOCALES.map((l) => [l, readFileSync(`public/badges/google-play-${l}.png`).toString("base64")]));
    expect(new Set(files.values()).size, "premise: four different files").toBe(4);
    let checked = 0;
    for (const kind of [...KINDS, "stray"] as const) {
      for (const locale of LOCALES) {
        const at = `${kind}/${locale}`;
        const { html } = await render(kind, { "x-seazn-locale": locale });
        const links = [...html.matchAll(/<a\b([^>]*\bdata-testid="app-fallback-play"[^>]*)>([\s\S]*?)<\/a>/g)];
        expect(links, at).toHaveLength(1);
        expect(links[0]![1], at).toContain(`href="${PLAY}"`);
        // The badge and nothing else: no typed label beside Google's art.
        const img = links[0]![2]!.match(/^<img\b[^>]*>$/)?.[0];
        expect(img, at).toBeTruthy();
        expect(img!.match(/[\s/"']src\s*=/gi), at).toHaveLength(1);
        expect(img!.includes(` src="data:image/png;base64,${files.get(locale)}"`), `${at}: its own file's bytes`).toBe(true);
        expect(img, at).toContain(` alt="${MARKETING[locale]!["app.playBadge.alt"]}"`);
        for (const [other, data] of files) if (other !== locale) expect(html.includes(data), `${at}: ${other}'s art is sent too`).toBe(false);
        checked += 1;
      }
    }
    expect(checked).toBe(16);
  });

  // The footer badge's own rule (play-badge.test.tsx): Google's four canvases do not hold the badge at one scale.
  it("the badge a person sees is 48px tall in every language, with Google's clear space inside one link box — counted", async () => {
    const boxes = new Set<string>();
    let checked = 0;
    for (const locale of LOCALES) {
      const { html } = await render("score", { "x-seazn-locale": locale });
      const img = html.match(/data-testid="app-fallback-play"[^>]*>(<img\b[^>]*>)/)![1]!;
      const [width, height] = ["width", "height"].map((side) => Number(img.match(new RegExp(`\\s${side}="(\\d+)"`))![1]));
      const rule = html.match(/(?<=\}|<style>)\.play\{([^}]*)\}/)![1]!;
      const box = { width: Number(rule.match(/(?:^|;)width:(\d+)px/)![1]), height: Number(rule.match(/(?:^|;)height:(\d+)px/)![1]) };
      const art = await visibleArt(`public/badges/google-play-${locale}.png`);
      const scale = width! / art.canvasW;
      expect(Math.abs(art.h * scale - 48), `${locale} visible height ${art.h * scale}`).toBeLessThanOrEqual(0.5);
      expect(Math.abs(art.canvasH * scale - height!), `${locale} is not stretched`).toBeLessThan(1);
      expect((box.width - width!) / 2 + Math.min(art.left, art.right) * scale, `${locale} clear space across`).toBeGreaterThanOrEqual(11.5);
      expect((box.height - height!) / 2 + Math.min(art.top, art.bottom) * scale, `${locale} clear space above and below`).toBeGreaterThanOrEqual(11.5);
      expect(box.height).toBeGreaterThanOrEqual(44);
      // The room inside the dashed box on a 320 screen: 320 less the page's 24, the box's 16 and its 1.5 border, twice.
      expect(box.width).toBeLessThanOrEqual(237);
      boxes.add(`${box.width}x${box.height}`);
      checked += 1;
    }
    expect(checked).toBe(4);
    expect([...boxes]).toHaveLength(1);
  });

  it("the condensed face is inlined woff2, one face per weight the heading and buttons ask for — counted", async () => {
    const { html } = await render("score");
    const faces = [...html.matchAll(/@font-face\{([^}]*)\}/g)].map((m) => m[1]!);
    const weights: string[] = [];
    const payloads = new Set<string>();
    let family = "";
    for (const face of faces) {
      family = face.match(/font-family:"([^"]+)"/)![1]!;
      weights.push(face.match(/font-weight:(\d+)/)![1]!);
      const data = face.match(/src:url\(data:font\/woff2;base64,([A-Za-z0-9+/=]+)\) format\("woff2"\)/)![1]!;
      const font = Buffer.from(data, "base64");
      expect(font.subarray(0, 4).toString("latin1")).toBe("wOF2");
      // The header's own total length: a truncated paste is not a font.
      expect(font.readUInt32BE(8)).toBe(font.length);
      payloads.add(data);
    }
    expect(faces).toHaveLength(2);
    expect(payloads.size).toBe(2);
    let checked = 0;
    for (const selector of ["h1", ".open"]) {
      // The rules that style `selector` alone or in a list, joined.
      const rules = [...html.matchAll(/(?<=\}|<style>)([^{}@]+)\{([^}]*)\}/g)]
        .filter((m) => m[1]!.split(",").includes(selector))
        .map((m) => m[2]!)
        .join(";");
      expect(rules, selector).toContain(`font-family:"${family}","Arial Narrow",sans-serif`);
      expect(weights, selector).toContain(rules.match(/font-weight:(\d+)/)?.[1]);
      checked += 1;
    }
    expect(checked).toBe(2);
  });
});

describe("the page, every kind in every locale", () => {
  it("is localized, self-contained, uncacheable, unindexable, cookie-free and carries exactly one nonce'd script — counted", async () => {
    let checked = 0;
    for (const kind of KINDS) {
      for (const locale of LOCALES) {
        const at = `${kind}/${locale}`;
        const { res, html } = await render(kind, { "x-seazn-locale": locale, "x-nonce": NONCE });
        expect(res.status, at).toBe(200);
        expect(res.headers.get("content-type"), at).toBe("text/html; charset=utf-8");
        expect(res.headers.get("cache-control"), at).toBe("no-store");
        expect(res.headers.get("x-robots-tag"), at).toBe("noindex");
        expect(res.headers.getSetCookie(), at).toEqual([]);
        // next.config.js owns it (below): a second copy here would be a second authority for one header.
        expect(res.headers.get("referrer-policy"), at).toBeNull();

        expect(html.startsWith("<!DOCTYPE html>"), at).toBe(true);
        expect(html, at).toContain(`<html lang="${locale}">`);
        expect(html, at).toContain(`>${DICTS[locale]!["openApp.fallback.title"]}</h1>`);
        expect(html, at).toContain(DICTS[locale]!["openApp.fallback.retry"]);
        expect(html, at).toContain(`href="${PLAY}"`);

        // Nothing is fetched but the document: every url() and loading attribute holds a data: URI, the only absolute
        // URL anywhere is the Play listing, and the only hrefs are that and the empty icon.
        expect(outsideReferences(html), at).toEqual([]);
        expect(html.match(/https?:/gi), at).toEqual(["https:"]);
        const hrefs = [...html.matchAll(/\shref="([^"]*)"/g)].map((m) => m[1]!);
        expect(hrefs.sort(), at).toEqual(["data:,", PLAY]);

        const scripts = scriptsOf(html);
        expect(scripts, at).toHaveLength(1);
        expect(html.match(/<script/g), at).toHaveLength(1);
        expect(scripts[0]![1], at).toBe(` nonce="${NONCE}"`);
        expect(scripts[0]![2], at).not.toMatch(LEAKY);
        // Only the scoring page reads the fragment or knows the pad's address.
        if (kind === "score") {
          expect(scripts[0]![2], at).toMatch(/location\.hash/);
          expect(scripts[0]![2], at).toContain('"/score/"');
        } else {
          expect(scripts[0]![2], at).not.toMatch(/hash|\/score\//);
        }
        // No inline handler: CSP's nonce does not cover one.
        expect(html, at).not.toMatch(/\son[a-z]+=/i);

        // The request carries no browser name, so no Open in app.
        expect(openButton(html), at).toBeNull();
        expect(html.includes('data-testid="score-in-browser"'), at).toBe(kind === "score");
        expect(html.includes(DICTS[locale]!["openApp.fallback.scoreInBrowser"]!), at).toBe(kind === "score");
        checked += 1;
      }
    }
    expect(checked).toBe(12);
  });

  // Google's guideline wherever its badge is shown. The sentence is the marketing footer's second one, in all four.
  it("Google's trademark line closes every page, in the reader's language — counted", async () => {
    expect(MARKETING.en!["app.playBadge.legal"]).toBe("Google Play and the Google Play logo are trademarks of Google LLC.");
    let checked = 0;
    for (const kind of [...KINDS, "stray"] as const) {
      for (const locale of LOCALES) {
        const at = `${kind}/${locale}`;
        const line = MARKETING[locale]!["app.playBadge.legal"]!;
        expect(MARKETING[locale]!["app.playBadge.trademark"]!.endsWith(` ${line}`), `${at}: the footer says the same`).toBe(true);
        const { html } = await render(kind, { "x-seazn-locale": locale });
        expect(html.split(`<p class="legal">${line}</p>\n</main>`), at).toHaveLength(2);
        checked += 1;
      }
    }
    expect(checked).toBe(16);
    expect(new Set(LOCALES.map((l) => MARKETING[l]!["app.playBadge.legal"])).size).toBe(4);
  });

  it("no locale header, an unknown one and the pseudolocale all read English — counted", async () => {
    let checked = 0;
    for (const headers of [{}, { "x-seazn-locale": "de" }, { "x-seazn-locale": "en-XA" }, { "x-seazn-locale": "" }]) {
      const { html } = await render("stream", headers as Record<string, string>);
      expect(html).toContain('<html lang="en">');
      expect(html).toContain(ENGLISH[0]);
      checked += 1;
    }
    expect(checked).toBe(4);
  });

  it("with no nonce header the script carries no nonce attribute (never an empty or invented one)", async () => {
    const [script] = scriptsOf((await render("score")).html);
    expect(script![1]).toBe("");
  });

  it("a nonce header cannot break out of its attribute", async () => {
    const { html } = await render("score", { "x-nonce": '"><script>alert(1)</script>' });
    expect(html.match(/<script/g)).toHaveLength(1);
  });
});

/** An object that answers only the members given: any other read, and any write that is not allowed, throws. */
function only(name: string, members: Record<string, () => unknown>, writable: Record<string, (v: unknown) => void> = {}) {
  return new Proxy({} as Record<string, unknown>, {
    get: (_t, prop) => {
      const member = members[String(prop)];
      if (member) return member();
      throw new Error(`the script read ${name}.${String(prop)}`);
    },
    set: (_t, prop, value) => {
      const write = writable[String(prop)];
      if (!write) throw new Error(`the script wrote ${name}.${String(prop)}`);
      write(value);
      return true;
    },
    defineProperty: (_t, prop) => {
      throw new Error(`the script defined ${name}.${String(prop)}`);
    },
  });
}

/** Runs the served script in a realm of its own, which holds `history`, `location` and `document` and nothing else of a
 *  browser: `window`, `fetch`, storage and the rest do not exist there, so naming one throws. As in a browser, the hash
 *  reads empty once `replaceState` has been given the bare path. Only the scoring page may read it, and only it may
 *  navigate: to the pad by `location.replace`, and to the app by `location.assign`. `android`: the page as an Android
 *  browser is served it. `globals` is what the script left behind in the realm. */
async function run(kind: Kind, hash = "", opts: { android?: boolean; locale?: string } = {}) {
  vi.stubEnv("NEXT_PUBLIC_OPEN_IN_APP", "1");
  const { html } = await render(kind, {
    "x-nonce": NONCE,
    ...(opts.android ? { "user-agent": ANDROID } : {}),
    ...(opts.locale ? { "x-seazn-locale": opts.locale } : {}),
  });
  vi.unstubAllEnvs();
  const calls: unknown[][] = [];
  let live = hash;
  const history = only("history", {
    replaceState: () => (...args: unknown[]) => {
      calls.push(["replaceState", ...args]);
      live = "";
    },
  });
  const score = kind === "score";
  const location = only("location", {
    pathname: () => `/app/${kind}`,
    ...(score
      ? {
          hash: () => live,
          host: () => "seazn.club",
          replace: () => (url: unknown) => void calls.push(["replace", url]),
          assign: () => (url: unknown) => void calls.push(["assign", url]),
        }
      : {}),
  });
  const buttonFor = (testid: string) => {
    const tag = html.match(new RegExp(`<button\\b[^>]*\\bdata-testid="${testid}"[^>]*>`))?.[0] ?? null;
    const clicks: (() => void)[] = [];
    const state = { hidden: tag !== null && /\shidden[\s>]/.test(tag) };
    const element = tag
      ? only(
          testid,
          {
            hidden: () => state.hidden,
            addEventListener: () => (type: string, fn: () => void) => {
              expect(type).toBe("click");
              clicks.push(fn);
            },
          },
          { hidden: (value) => void (state.hidden = value as boolean) },
        )
      : null;
    return { id: tag?.match(/\bid="([^"]+)"/)?.[1] ?? null, element, state, clicks, tap: () => clicks.forEach((fn) => fn()) };
  };
  const pad = buttonFor("score-in-browser");
  const app = buttonFor("score-open-in-app");
  // The heading and the line by the badge, as served: each may only be hidden or shown.
  const lines = [...html.matchAll(/<(h1|p)\b([^>]*\sid="([^"]+)"[^>]*)>([^<]*)<\/\1>/g)].map((m) => {
    const state = { hidden: /\shidden(?:\s|$)/.test(m[2]!) };
    const element = only(m[3]!, { hidden: () => state.hidden }, { hidden: (value) => void (state.hidden = value as boolean) });
    return { id: m[3]!, text: m[4]!, state, element };
  });
  const document = only("document", {
    getElementById: () => (wanted: string) => [pad, app, ...lines].find((b) => b.id === wanted)?.element ?? null,
  });
  const realm: Record<string, unknown> = { history, location, document };
  runInNewContext(scriptsOf(html)[0]![2]!, realm);
  return {
    calls,
    hasButton: pad.element !== null,
    state: pad.state,
    tap: pad.tap,
    listeners: pad.clicks.length,
    app: { has: app.element !== null, state: app.state, tap: app.tap, listeners: app.clicks.length },
    globals: Object.keys(realm),
    /** What the reader sees of the heading and the lines around the badge, in page order. */
    reads: () => lines.filter((l) => !l.state.hidden).map((l) => l.text),
  };
}

const ORIGIN = "https://seazn.club";
/** A token from the one thing that mints them, and the fragment the real link builder puts it in. */
const minted = () => mintDeviceLinkSecret();
const hashOf = (link: string) => new URL(link).hash;

/** Every fragment that is not exactly one device-link token. The look-alikes are built from a real token, so each differs
 *  from an accepted one by the thing its name says and nothing else. */
function refusedFragments(): [string, string][] {
  const token = minted();
  const body = token.slice(3);
  const qr = captureQrV2Text({ v: 2, code: "0123456789ab", slot: 0, tok: "A".repeat(22) });
  const day = `md_${body}`;
  return [
    ["none", ""],
    ["a lone #", "#"],
    ["junk percents", "#%%%"],
    ["the prefix alone", "#dl_"],
    ["one character short", `#${token.slice(0, -1)}`],
    ["one character long", `#${token}a`],
    ["an encoded first letter", `#%64l_${body}`],
    ["the real Match Day link", hashOf(dayAppLink(ORIGIN, `${ORIGIN}/day/${day}`)!)],
    ["the real stream link", hashOf(streamAppLink(ORIGIN, qr))],
    ["a quick match home token", `#qm_${body}`],
    ["another prefix", `#xl_${body}`],
    ["an upper-case prefix", `#DL_${body}`],
    ["no prefix", `#${body}`],
    ["traversal of a token's own length", `#dl_${"../".repeat(14)}a`],
    ["traversal after the token", `#${token}/../../dashboard`],
    ["traversal before it", `#../${token}`],
    ["a trailing slash", `#${token}/`],
    ["an extra segment", `#${token}/events`],
    ["a query", `#${token}?next=//evil.test`],
    ["a parameter", `#${token}&x=1`],
    ["a second fragment", `#${token}#x`],
    ["a doubled #", `##${token}`],
    ["the token twice", `#${token}${token}`],
    ["an encoded underscore", `#dl%5F${body}`],
    ["an encoded slash inside", `#dl_${body.slice(0, -3)}%2F`],
    ["an encoded trailing slash", `#${token}%2F`],
    ["a trailing space", `#${token}%20`],
    ["a raw trailing newline", `#${token}\n`],
    ["a raw leading space", `# ${token}`],
    ["standard base64's + and /", `#dl_${body.slice(0, -2)}+/`],
    ["padding", `#dl_${body.slice(0, -1)}=`],
    ["a dot", `#dl_${body.slice(0, -1)}.`],
    ["a backslash", `#dl_${body.slice(0, -1)}\\`],
    ["a non-ASCII letter", `#dl_${body.slice(0, -1)}é`],
    ["a path to the pad", `#/score/${token}`],
    ["another origin", `#https://evil.test/score/${token}`],
  ];
}

describe("the one inline script", () => {
  it("is one static constant: the scoring page's and the bare one, whatever the request holds — counted", async () => {
    const bodies = new Map<Kind, Set<string>>();
    let checked = 0;
    for (const kind of [...KINDS, "stray"] as Kind[]) {
      for (const [i, locale] of LOCALES.entries()) {
        const res = await appFallbackResponse(
          kind === "stray" ? "stray" : kind,
          new Request(`https://host-${i}.test/app/${kind}?x=${minted()}`, {
            headers: { "x-seazn-locale": locale, "x-nonce": `nonce${i}` },
          }),
        );
        const set = bodies.get(kind) ?? new Set<string>();
        bodies.set(kind, set.add(scriptsOf(await res.text())[0]![2]!));
        checked += 1;
      }
    }
    expect(checked).toBe(16);
    for (const [kind, set] of bodies) expect([...set], kind).toHaveLength(1);
    const body = (kind: Kind) => [...bodies.get(kind)!][0];
    expect(body("day")).toBe(body("stream"));
    expect(body("stray")).toBe(body("stream"));
    expect(body("score")).not.toBe(body("stream"));
  });

  it("every other page drops the fragment, never reads it, and wires nothing — counted", async () => {
    let checked = 0;
    for (const kind of ["stream", "day", "stray"] as Kind[]) {
      for (const hash of ["", `#${minted()}`]) {
        // `run` gives these pages no `location.hash`: reading it throws.
        const { calls, hasButton, listeners, app, globals } = await run(kind, hash, { android: true });
        expect(calls, `${kind} ${hash}`).toEqual([["replaceState", null, "", `/app/${kind}`]]);
        expect([hasButton, listeners, app.has, app.listeners], kind).toEqual([false, 0, false, 0]);
        expect(globals, kind).toEqual(["history", "location", "document"]);
        checked += 1;
      }
    }
    expect(checked).toBe(6);
  });

  it("the scoring button is served hidden, so it is never there without a script that wired it", async () => {
    expect((await render("score")).html).toMatch(/<button\b[^>]*data-testid="score-in-browser"[^>]*\shidden>/);
  });

  it("every minted token: stripped at once, the button shown, nothing until the tap, then the same-origin pad — counted", async () => {
    let checked = 0;
    const seen = new Set<string>();
    for (let i = 0; i < 300; i += 1) {
      const token = minted();
      for (const char of token.slice(3)) seen.add(char);
      // Through the real producer of the link: what the panel's Open in app button carries.
      const { calls, state, listeners, tap, globals } = await run("score", hashOf(scoreAppLink(ORIGIN, token)));
      // The bare path and null state: the history entry keeps nothing.
      expect(calls, token).toEqual([["replaceState", null, "", "/app/score"]]);
      expect([state.hidden, listeners], token).toEqual([false, 1]);
      // Held in the closure alone: the script leaves no global behind.
      expect(globals).toEqual(["history", "location", "document"]);
      tap();
      // `replace`: Back from the pad must not land on this page without its token. Relative: the same origin.
      expect(calls.slice(1), token).toEqual([["replace", `/score/${token}`]]);
      checked += 1;
    }
    expect(checked).toBe(300);
    // The premise of the loop: minted tokens really do use the whole base64url alphabet, `-` and `_` included.
    expect(seen.has("-") && seen.has("_")).toBe(true);
    expect(seen.size).toBe(64);
  });

  it("a second tap asks for the same pad, so a double tap cannot go anywhere else", async () => {
    const token = minted();
    const { calls, tap } = await run("score", `#${token}`);
    tap();
    tap();
    expect(calls.slice(1)).toEqual([
      ["replace", `/score/${token}`],
      ["replace", `/score/${token}`],
    ]);
  });

  it("anything that is not exactly one device-link token: still stripped, the button stays hidden and unwired — counted", async () => {
    const table = refusedFragments();
    let checked = 0;
    for (const [name, hash] of table) {
      const { calls, state, listeners, tap, app, globals } = await run("score", hash, { android: true });
      tap();
      app.tap();
      expect(calls, name).toEqual([["replaceState", null, "", "/app/score"]]);
      expect([state.hidden, listeners], name).toEqual([true, 0]);
      expect([app.has, app.state.hidden, app.listeners], name).toEqual([true, true, 0]);
      expect(globals, name).toEqual(["history", "location", "document"]);
      checked += 1;
    }
    expect(checked).toBe(36);
    expect(new Set(table.map(([, hash]) => hash)).size).toBe(36);
  });
});

describe("Open in app on the scoring page (Android, owner 2026-12-07)", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("is served hidden, above Play, in the reader's language, only to Android on the scoring page with the switch on — counted", async () => {
    vi.stubEnv("NEXT_PUBLIC_OPEN_IN_APP", "1");
    let checked = 0;
    for (const locale of LOCALES) {
      const { html } = await render("score", { "user-agent": ANDROID, "x-seazn-locale": locale });
      const tag = openButton(html);
      expect(tag, locale).toMatch(/\stype="button"[^>]*\shidden>$/);
      expect(html, locale).toContain(`${tag}${DICTS[locale]!["openApp.button"]}</button>`);
      expect(html.indexOf(tag!), `${locale}: the primary way, before Play`).toBeLessThan(html.indexOf('data-testid="app-fallback-play"'));
      checked += 1;
    }
    expect(checked).toBe(4);
    let refused = 0;
    const others: [Kind, string, string][] = [
      ["score", IPHONE, "1"],
      ["score", DESKTOP, "1"],
      ["score", ANDROID, ""],
      ["stream", ANDROID, "1"],
      ["day", ANDROID, "1"],
      ["stray", ANDROID, "1"],
    ];
    for (const [kind, agent, flag] of others) {
      vi.stubEnv("NEXT_PUBLIC_OPEN_IN_APP", flag);
      const { html } = await render(kind, { "user-agent": agent });
      expect(openButton(html), `${kind} flag=${flag} ${agent.slice(13, 30)}`).toBeNull();
      refused += 1;
    }
    expect(refused).toBe(6);
  });

  it("every minted token: shown, nothing until the tap, then the app's own intent for this token and nothing else — counted", async () => {
    let checked = 0;
    for (let i = 0; i < 100; i += 1) {
      const token = minted();
      const { calls, app, globals } = await run("score", hashOf(scoreAppLink(ORIGIN, token)), { android: true });
      expect([app.has, app.state.hidden, app.listeners], token).toEqual([true, false, 1]);
      expect(calls, "nothing but the strip before the tap").toEqual([["replaceState", null, "", "/app/score"]]);
      expect(globals).toEqual(["history", "location", "document"]);
      app.tap();
      expect(calls.slice(1), token).toEqual([["assign", intentFor(token)]]);
      checked += 1;
    }
    expect(checked).toBe(100);
  });

  /** What the page says in `locale`: before Open in app is shown, and with it (HTML-escaped as served). */
  const asServed = (value: string) => value.replace(/&/g, "&amp;").replace(/"/g, "&quot;");
  const notInstalled = (locale: string) => ["openApp.fallback.title", "openApp.fallback.retry"].map((k) => asServed(DICTS[locale]![k]!));
  const withButton = (locale: string) => ["openApp.fallback.titleApp", "openApp.fallback.getIt"].map((k) => asServed(DICTS[locale]![k]!));

  it("once the button shows, no line says the app is missing; without a code the page reads as before — counted", async () => {
    let checked = 0;
    for (const locale of LOCALES) {
      const held = await run("score", hashOf(scoreAppLink(ORIGIN, minted())), { android: true, locale });
      expect(held.app.state.hidden, locale).toBe(false);
      expect(held.reads(), locale).toEqual(withButton(locale));
      // A reload, junk, or no code at all: no button, and today's words.
      for (const hash of ["", "#dl_short"]) {
        const none = await run("score", hash, { android: true, locale });
        expect(none.app.state.hidden, `${locale} ${hash}`).toBe(true);
        expect(none.reads(), `${locale} ${hash}`).toEqual(notInstalled(locale));
      }
      // No button on a desktop or iPhone browser, so today's words with a code too.
      const desktop = await run("score", hashOf(scoreAppLink(ORIGIN, minted())), { locale });
      expect(desktop.reads(), locale).toEqual(notInstalled(locale));
      checked += 1;
    }
    expect(checked).toBe(4);
  });

  it("where the button may show, the tab is named after the app; elsewhere it keeps today's words — counted", async () => {
    let checked = 0;
    for (const locale of LOCALES) {
      vi.stubEnv("NEXT_PUBLIC_OPEN_IN_APP", "1");
      const android = await render("score", { "x-nonce": NONCE, "x-seazn-locale": locale, "user-agent": ANDROID });
      const desktop = await render("score", { "x-nonce": NONCE, "x-seazn-locale": locale });
      vi.unstubAllEnvs();
      expect(android.html, locale).toContain("<title>Seazn Sports Mobile App</title>");
      expect(desktop.html, locale).toContain(`<title>${notInstalled(locale)[0]}</title>`);
      checked += 1;
    }
    expect(checked).toBe(4);
  });

  it("the line about getting the app sits between Open in app and the badge", async () => {
    vi.stubEnv("NEXT_PUBLIC_OPEN_IN_APP", "1");
    const { html } = await render("score", { "user-agent": ANDROID });
    const at = [openButton(html)!, "Get it, then come back", 'data-testid="app-fallback-play"'].map((s) => html.indexOf(s));
    expect(at.every((i) => i > 0)).toBe(true);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
  });

  // The server's own origin decides, as for assetlinks.json (lib/assetlinks.ts): staging's build is the dev twin.
  it("the intent names the app of the server's origin, never of the request's Host — counted", async () => {
    const token = minted();
    const table = [
      ["https://stg.seazn.club", "com.seazn.capture.dev"],
      ["https://seazn.club", "com.seazn.capture"],
      ["http://localhost:3000", "com.seazn.capture"],
    ] as const;
    let checked = 0;
    for (const [origin, pkg] of table) {
      vi.stubEnv("OAUTH_BASE_URL", origin);
      const { calls, app } = await run("score", hashOf(scoreAppLink(ORIGIN, token)), { android: true });
      app.tap();
      expect(calls.at(-1), origin).toEqual(["assign", `intent://seazn.club/app/score#${token}#Intent;scheme=https;package=${pkg};end`]);
      checked += 1;
    }
    expect(checked).toBe(3);
    vi.stubEnv("OAUTH_BASE_URL", "https://seazn.club");
    const { html } = await render("score", { host: "stg.seazn.club", "x-forwarded-host": "stg.seazn.club" });
    expect(scriptsOf(html)[0]![2]).toContain("package=com.seazn.capture;end");
  });

  it("the intent is for the app on the Play listing", () => {
    expect(intentFor("x")).toContain(`package=${new URL(PLAY).searchParams.get("id")};`);
  });

  it("a second tap asks for the same app link, and the browser way still opens the pad", async () => {
    const token = minted();
    const { calls, app, tap } = await run("score", `#${token}`, { android: true });
    app.tap();
    app.tap();
    tap();
    expect(calls.slice(1)).toEqual([
      ["assign", intentFor(token)],
      ["assign", intentFor(token)],
      ["replace", `/score/${token}`],
    ]);
  });
});

describe("the real producers: proxy, then each route", () => {
  const ROUTES: Record<(typeof KINDS)[number], (r: Request) => Promise<Response>> = { stream: streamGet, score: scoreGet, day: dayGet };

  it("the nonce the proxy puts in the CSP is the one on the script, and its negotiated locale is the page's — counted", async () => {
    let checked = 0;
    for (const kind of KINDS) {
      const through = proxy(
        new NextRequest(`http://localhost:3000/app/${kind}`, { headers: { "accept-language": "fr-FR,fr;q=0.9" } }),
      );
      const forwarded = new Headers();
      for (const name of ["x-nonce", "x-seazn-locale"]) {
        const value = through.headers.get(`x-middleware-request-${name}`);
        expect(value, `${kind}: the proxy forwards ${name}`).toBeTruthy();
        forwarded.set(name, value!);
      }
      const csp =
        through.headers.get("content-security-policy") ?? through.headers.get("content-security-policy-report-only");
      const nonce = csp?.match(/'nonce-([^']+)'/)?.[1];
      expect(nonce, kind).toBeTruthy();
      const html = await (await ROUTES[kind](request(kind, Object.fromEntries(forwarded)))).text();
      expect(scriptsOf(html)[0]![1], kind).toBe(` nonce="${nonce}"`);
      expect(html, kind).toContain(DICTS.fr!["openApp.fallback.title"]);
      expect(html.includes('data-testid="score-in-browser"'), `${kind}: each folder serves its own kind`).toBe(kind === "score");
      checked += 1;
    }
    expect(checked).toBe(3);
  });
});

// Every OTHER path under /app. Left to Next, each would be the not-found page inside the root layout, which loads
// analytics and a third-party tracking script while the fragment is still in the address.
const STRAY = ["/app", "/app/", "/app/other", "/app/other/", "/app/score/deeper", "/app/score/deeper/", "/app/a/b/c", "/app/day.json"];
const SLASHED = KINDS.map((k) => `/app/${k}/`);

describe("any other path under /app", () => {
  it("nothing under app/app/ renders through a layout: route handlers only, the three pages and one catch-all — counted", () => {
    const files = (readdirSync("src/app/app", { recursive: true, withFileTypes: true }) as import("node:fs").Dirent[])
      .filter((e) => e.isFile())
      .map((e) => `${e.parentPath.split("src/app/app")[1]}/${e.name}`)
      .sort();
    expect(files).toEqual(["/[[...rest]]/route.ts", "/day/route.ts", "/score/route.ts", "/stream/route.ts"]);
  });

  it("the catch-all serves the same bare page, as a 404: localized, nonce'd, no outside reference, no way back — counted", async () => {
    let checked = 0;
    for (const locale of LOCALES) {
      const res = await strayGet(
        new Request("https://seazn.club/app/other/deeper", { headers: { "x-seazn-locale": locale, "x-nonce": NONCE } }),
      );
      const html = await res.text();
      expect(res.status, locale).toBe(404);
      expect(res.headers.get("content-type"), locale).toBe("text/html; charset=utf-8");
      expect(res.headers.get("cache-control"), locale).toBe("no-store");
      expect(res.headers.get("x-robots-tag"), locale).toBe("noindex");
      expect(res.headers.getSetCookie(), locale).toEqual([]);
      expect(html, locale).toContain(`<html lang="${locale}">`);
      expect(html, locale).toContain(`>${DICTS[locale]!["openApp.fallback.title"]}</h1>`);
      expect(outsideReferences(html), locale).toEqual([]);
      expect(html.match(/https?:/gi), locale).toEqual(["https:"]);
      expect(html.match(/<script/g), locale).toHaveLength(1);
      expect(scriptsOf(html)[0]![1], locale).toBe(` nonce="${NONCE}"`);
      expect(scriptsOf(html)[0]![2], locale).not.toMatch(LEAKY);
      expect(scriptsOf(html)[0]![2], locale).not.toMatch(/hash|\/score\//);
      expect(html, locale).not.toContain('data-testid="score-in-browser"');
      checked += 1;
    }
    expect(checked).toBe(4);
  });

  it("on the games host too, no /app path is taken for a game's slug — counted", () => {
    const rewriteOf = (path: string, host: string) =>
      proxy(new NextRequest(`http://localhost:3000${path}`, { headers: { "x-forwarded-host": host } })).headers.get(
        "x-middleware-rewrite",
      );
    // Premise: on that host a one-segment path IS rewritten into /games, which renders through the root layout.
    expect(rewriteOf("/chess-quest", "games.seazn.club")).toContain("/games/chess-quest");
    expect(rewriteOf("/apps", "games.seazn.club")).toContain("/games/apps");
    let checked = 0;
    for (const path of [...STRAY, ...SLASHED, ...KINDS.map((k) => `/app/${k}`)]) {
      expect(rewriteOf(path, "games.seazn.club"), path).toBeNull();
      checked += 1;
    }
    expect(checked).toBe(14);
  });
});

type HeaderRule = { source: string; headers: { key: string; value: string }[] };

/** The headers next.config serves `pathname` with, resolved the way Next does (see permissions-policy-headers.test.ts). */
async function servedHeaders(pathname: string): Promise<Record<string, string>> {
  const rules = await (nextConfig as { headers: () => Promise<HeaderRule[]> }).headers();
  const headers: Record<string, string> = {};
  for (const rule of rules) {
    if (buildCustomRoute("header", rule).match(pathname) === false) continue;
    for (const h of rule.headers) headers[h.key] = h.value;
  }
  return headers;
}

describe("Referrer-Policy (next.config.js)", () => {
  const referrerKeys = (h: Record<string, string>) => Object.keys(h).filter((k) => k.toLowerCase() === "referrer-policy");

  it("/app/* sends no referrer — one header, replacing the catch-all's — and keeps the other security headers — counted", async () => {
    let checked = 0;
    for (const path of [...STRAY, ...SLASHED, ...KINDS.map((k) => `/app/${k}`)]) {
      const headers = await servedHeaders(path);
      expect(referrerKeys(headers), path).toEqual(["Referrer-Policy"]);
      expect(headers["Referrer-Policy"], path).toBe("no-referrer");
      expect(headers["X-Content-Type-Options"], path).toBe("nosniff");
      expect(headers["X-Frame-Options"], path).toBe("SAMEORIGIN");
      checked += 1;
    }
    expect(checked).toBe(14);
  });

  it("every other path keeps the site's policy, including ones that only look like /app — counted", async () => {
    const others = ["/", "/apps", "/application/score", "/o/app/c/cup", "/live/app/cup", "/score/dl_x", "/dashboard"];
    let checked = 0;
    for (const path of others) {
      expect((await servedHeaders(path))["Referrer-Policy"], path).toBe("strict-origin-when-cross-origin");
      checked += 1;
    }
    expect(checked).toBe(others.length);
  });
});
