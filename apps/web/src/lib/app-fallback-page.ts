// The "Open in app" fallback pages, `/app/stream`, `/app/score` and `/app/day` (spec 2026-11-25 §5.3), and the answer to
// every other path under /app. Seen only when the Android app did not take the link. THE URL FRAGMENT IS A LIVE CREDENTIAL, so this is bare HTML from a route handler —
// no layout, so no analytics and no app bundle — and it must stay that way:
//   * nothing is requested but the document: no external script, style, font or image — the logo, the condensed face and
//     Google's Play badge in the page's language are inline `data:` URIs (app-fallback-assets.ts) — and an empty `data:`
//     icon so the browser does not ask for /favicon.ico;
//   * one inline script under the proxy's nonce, which drops the fragment. On /app/stream, /app/day and the stray 404 it
//     is that and nothing else: they NEVER READ IT. On /app/score alone it first keeps a device-link token in its closure
//     — never in storage, history state, the DOM or a global — and wires Score in browser instead to the remote pad for
//     that code, `/score/<token>` (owner, 2026-11-26). On an Android browser with the release switch on, it also wires
//     Open in app (owner, 2026-12-07: after installing from Play the page had no way back into the app) to an intent URL
//     for that code that only the app's package may take, and swaps the "isn't on this phone yet" words for ones that fit
//     the button. Nothing carries the token until the person taps;
//   * no cookie (proxy.ts skips its session hint under /app).
// `Referrer-Policy: no-referrer` is next.config.js's `/app/:path*` rule, which replaces the site-wide value; it is not
// set here too, so the header has one authority.
import { DISPLAY_500_DATA_URI, DISPLAY_700_DATA_URI, LOGO_DATA_URI, PLAY_BADGE_DATA_URIS } from "@/lib/app-fallback-assets";
import { isAndroidUa } from "@/lib/android-ua";
import { PLAY_STORE_URL } from "@/lib/app-store";
import { appPackageFor, type AppPackage } from "@/lib/assetlinks";
import { getDictionary, t, toLocale } from "@/lib/i18n";
import { openInAppEnabled } from "@/lib/open-in-app";
import { BADGE_HEIGHT, boxAt, canvasAt } from "@/lib/play-badge-size";
import { siteOrigin } from "@/lib/site-origin";

/** The app's three links, and "stray": any other path under /app. */
export type AppFallbackKind = "stream" | "score" | "day" | "stray";

const PAD_BUTTON_ID = "pad";
const APP_BUTTON_ID = "app";
/** The words the scoring page swaps when it shows Open in app: heading and retry line out, their two stand-ins in. */
const TITLE_ID = "title";
const RETRY_ID = "retry";
const APP_TITLE_ID = "app-title";
const GET_ID = "get";

// Every script is a constant: nothing from a request is written into one. The query goes with the fragment, because
// replaceState is given the bare path.
const STRIP_SCRIPT = `history.replaceState(null,"",location.pathname)`;

// /app/score. The order matters: the fragment is read, then dropped at once, whatever it holds. The button is unhidden
// only when the WHOLE fragment is one device-link token — `mintDeviceLinkSecret` (server/usecases/device-links.ts):
// "dl_" and 32 random bytes as base64url, so 43 characters of its alphabet, the same shape `CAPTURE_SCORING_LINK_URL_RE`
// pins. That alphabet has no ".", "/", "?", "#" or "%", so what is appended to "/score/" is always one path segment of
// this origin. With no such token (none, junk, a reload after the strip) the button stays hidden: it is never dead.
// `replace`, not `assign`: `assign` would leave this page behind the pad, and Back would land on it without its token —
// "isn't on this phone yet" and no button. With `replace`, Back goes to wherever the person came from. A page restored
// from the back/forward cache keeps its closure, so its button still works.
// Open in app (served to Android only) goes to `intent://<this host>/app/score#<token>#Intent;…`. Android's
// `Intent.parseUri` splits at the LAST "#", so the app receives `https://<host>/app/score#<token>`, the link it already
// handles; `package=` stops any other app taking it. A same-origin https navigation would not leave the browser. With the
// app missing, Chrome decides what happens (UNVERIFIED on a real phone), and Play sits below it.
const scoreScript = (appPackage: AppPackage) =>
  `(function(){` +
  `var f=location.hash;` +
  STRIP_SCRIPT +
  `;` +
  `var m=/^#(dl_[A-Za-z0-9_-]{43})$/.exec(f),b=document.getElementById("${PAD_BUTTON_ID}"),o=document.getElementById("${APP_BUTTON_ID}");` +
  `if(m&&b){b.addEventListener("click",function(){location.replace("/score/"+m[1])});b.hidden=false}` +
  `if(m&&o){o.addEventListener("click",function(){location.assign("intent://"+location.host+"/app/score#"+m[1]+"#Intent;scheme=https;package=${appPackage};end")});o.hidden=false;` +
  `document.getElementById("${TITLE_ID}").hidden=document.getElementById("${RETRY_ID}").hidden=true;` +
  `document.getElementById("${APP_TITLE_ID}").hidden=document.getElementById("${GET_ID}").hidden=false}` +
  `})()`;

// One per app, built here and never from a request. Which one is served is the SERVER's own origin's, as for
// assetlinks.json: staging's build is the dev twin, and a Host header chooses nothing.
const SCORE_SCRIPTS: Record<AppPackage, string> = {
  "com.seazn.capture": scoreScript("com.seazn.capture"),
  "com.seazn.capture.dev": scoreScript("com.seazn.capture.dev"),
};

/** The Play link's box: one size whatever the language (lib/play-badge-size.ts). */
const PLAY_BOX = boxAt(BADGE_HEIGHT.md);

/** The app's own name, the same in every language (as the logo's alt is). */
const APP_NAME = "Seazn Sports Mobile App";

const face = (weight: number, uri: string) =>
  `@font-face{font-family:"sz-display";font-weight:${weight};font-display:swap;src:url(${uri}) format("woff2")}`;

// The approved look (owner, 2026-11-25). The house night theme's colours (globals.css `--mk-*`) are typed here because
// this page may not fetch a stylesheet. `sz-display` is a private name, so an installed copy of the face is not picked
// up in its place. `[hidden]` needs the !important: a class that sets `display` would otherwise show a hidden button.
const STYLE =
  face(500, DISPLAY_500_DATA_URI) +
  face(700, DISPLAY_700_DATA_URI) +
  `[hidden]{display:none!important}` +
  `*{box-sizing:border-box}` +
  `body{margin:0;background:#150b36;color:#f5f0e8;font:16px/1.5 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;text-align:center;-webkit-font-smoothing:antialiased}` +
  `main{max-width:24rem;margin:0 auto;padding:28px 24px}` +
  `.brand{display:block;height:30px;width:auto;margin:0 auto 20px}` +
  `.box{padding:20px 16px;border:1.5px dashed #a3e635;border-radius:12px}` +
  `h1,.open{font-family:"sz-display","Arial Narrow",sans-serif;text-transform:uppercase}` +
  `h1{margin:0 0 16px;font-size:25px;font-weight:500;line-height:1.1;letter-spacing:.02em}` +
  `.open{display:block;width:100%;min-height:44px;margin:0 0 8px;padding:12px;border:0;border-radius:8px;background:#a3e635;color:#150b36;font-size:16px;font-weight:700;line-height:20px;letter-spacing:.04em;cursor:pointer}` +
  // Google's badge as shipped, in its clear space: Open in app, when it is shown, stays the one lime button above it.
  `.play{display:flex;align-items:center;justify-content:center;width:${PLAY_BOX.width}px;max-width:100%;height:${PLAY_BOX.height}px;margin:0 auto;border-radius:8px}` +
  `.play img{display:block;flex:none}` +
  `.retry,.get{margin:12px 0 0;color:#c9bfee;font-size:13px}` +
  `.pad{display:block;width:100%;min-height:44px;margin:8px 0 0;padding:8px;border:0;background:none;color:#f5f0e8;font:inherit;font-size:13.5px;font-weight:600;text-decoration:underline;cursor:pointer}` +
  `.legal{margin:24px 0 0;color:#9d93c7;font-size:10.5px;line-height:1.4}` +
  `a:focus-visible,button:focus-visible{outline:3px solid #f5f0e8;outline-offset:2px}`;

const ENTITIES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" };
/** For text content and double-quoted attributes, the only two places a value lands below. */
const escape = (value: string) => value.replace(/[&<>"]/g, (c) => ENTITIES[c]!);

/** The fallback document for `kind`. The locale and the CSP nonce are the request headers proxy.ts sets. With no nonce
 *  the script carries none, so an enforced policy blocks it rather than running it under an invented one. */
export async function appFallbackResponse(kind: AppFallbackKind, request: Request): Promise<Response> {
  const locale = toLocale(request.headers.get("x-seazn-locale"));
  const nonce = request.headers.get("x-nonce");
  const dict = await getDictionary(locale, "ui");
  // The badge is named as the footer's is (the words in Google's art), and carries Google's trademark line.
  const marketing = await getDictionary(locale, "marketing");
  const badgeName = escape(t(marketing, "app.playBadge.alt"));
  const trademark = escape(t(marketing, "app.playBadge.legal"));
  const badge = canvasAt(locale, BADGE_HEIGHT.md);
  const copy = (key: string) => escape(t(dict, `openApp.fallback.${key}`));
  const title = copy("title");
  const score = kind === "score";
  // The browser's name is read here, not by the script: the script names nothing it does not have to.
  const offersApp = score && openInAppEnabled() && isAndroidUa(request.headers.get("user-agent") ?? "");
  const appButton = offersApp
    ? `<button type="button" class="open" id="${APP_BUTTON_ID}" data-testid="score-open-in-app" hidden>${escape(t(dict, "openApp.button"))}</button>\n`
    : "";
  // Where the button may show, the tab is named after the app: "isn't on this phone yet" would sit over Open in app, and
  // the script may not write the tab's name (a place a code could leak).
  // Served hidden: the script shows them only with the button, which it shows only for a code it holds.
  const appTitle = offersApp ? `<h1 id="${APP_TITLE_ID}" hidden>${copy("titleApp")}</h1>\n` : "";
  const getLine = offersApp ? `<p class="get" id="${GET_ID}" hidden>${copy("getIt")}</p>\n` : "";
  const padButton = score
    ? `<button type="button" class="pad" id="${PAD_BUTTON_ID}" data-testid="score-in-browser" hidden>${copy("scoreInBrowser")}</button>\n`
    : "";
  const html = `<!DOCTYPE html>
<html lang="${locale}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>${offersApp ? APP_NAME : title}</title>
<link rel="icon" href="data:,">
<style>${STYLE}</style>
</head>
<body>
<main>
<img class="brand" src="${LOGO_DATA_URI}" alt="Seazn Sports" width="133" height="30">
<div class="box">
<h1 id="${TITLE_ID}">${title}</h1>
${appTitle}${appButton}${getLine}<a class="play" data-testid="app-fallback-play" href="${PLAY_STORE_URL}" rel="noreferrer"><img src="${PLAY_BADGE_DATA_URIS[locale]}" alt="${badgeName}" width="${badge.width}" height="${badge.height}"></a>
<p class="retry" id="${RETRY_ID}">${copy("retry")}</p>
</div>
${padButton}<p class="legal">${trademark}</p>
</main>
<script${nonce ? ` nonce="${escape(nonce)}"` : ""}>${score ? SCORE_SCRIPTS[appPackageFor(siteOrigin())] : STRIP_SCRIPT}</script>
</body>
</html>
`;
  return new Response(html, {
    status: kind === "stray" ? 404 : 200,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Robots-Tag": "noindex",
    },
  });
}
