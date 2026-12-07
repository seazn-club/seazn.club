// The "Open in app" fallback pages, `/app/stream`, `/app/score` and `/app/day` (spec 2026-11-25 §5.3), and the answer to
// every other path under /app. Seen only when the Android app did not take the link. THE URL FRAGMENT IS A LIVE CREDENTIAL, so this is bare HTML from a route handler —
// no layout, so no analytics and no app bundle — and it must stay that way:
//   * nothing is requested but the document: no external script, style, font or image — the logo and the condensed face
//     are inline `data:` URIs (app-fallback-assets.ts), the Android robot is inline SVG — and an empty `data:` icon so the
//     browser does not ask for /favicon.ico;
//   * one inline script under the proxy's nonce, which drops the fragment. On /app/stream, /app/day and the stray 404 it
//     is that and nothing else: they NEVER READ IT. On /app/score alone it first keeps a device-link token in its closure
//     — never in storage, history state, the DOM or a global — and wires Score in browser instead to the remote pad for
//     that code, `/score/<token>` (owner, 2026-11-26). On an Android browser with the release switch on, it also wires
//     Open in app (owner, 2026-12-07: after installing from Play the page had no way back into the app) to an intent URL
//     for that code that only the app's package may take. Nothing carries the token until the person taps;
//   * no cookie (proxy.ts skips its session hint under /app).
// `Referrer-Policy: no-referrer` is next.config.js's `/app/:path*` rule, which replaces the site-wide value; it is not
// set here too, so the header has one authority.
import { DISPLAY_500_DATA_URI, DISPLAY_700_DATA_URI, LOGO_DATA_URI } from "@/lib/app-fallback-assets";
import { isAndroidUa } from "@/lib/android-ua";
import { PLAY_STORE_URL } from "@/lib/app-store";
import { getDictionary, t, toLocale } from "@/lib/i18n";
import { openInAppEnabled } from "@/lib/open-in-app";

/** The app's three links, and "stray": any other path under /app. */
export type AppFallbackKind = "stream" | "score" | "day" | "stray";

const PAD_BUTTON_ID = "pad";
const APP_BUTTON_ID = "app";

/** The app as Play knows it (the listing above). The staging build is `com.seazn.capture.dev` (lib/assetlinks.ts), which
 *  this intent does not name: Open in app on a staging page opens the production app, or Play. */
const APP_PACKAGE = "com.seazn.capture";

/** The Android robot head, Google's own flat artwork (CC BY 3.0, credited at the foot of the page). Inline, so nothing is
 *  fetched; no `xmlns` (inline SVG needs none) and no clip path (`url(#…)`). */
const DROID =
  `<svg class="droid" viewBox="0 0 152 89" width="68" height="40" role="img" aria-label="Android">` +
  `<path fill="#34A853" d="M151.025 85.224q-.071-.464-.147-.92a75.665 75.665 0 0 0-7.546-22.597 76.5 76.5 0 0 0-5.511-8.995 76 76 0 0 0-8.322-9.808 76.034 76.034 0 0 0-13.398-10.626q.042-.074.085-.148 2.286-3.948 4.572-7.897l4.47-7.712a3946 3946 0 0 0 3.208-5.54q.38-.658.604-1.355a6.97 6.97 0 0 0-.652-5.702 6.9 6.9 0 0 0-2.406-2.398 7 7 0 0 0-2.954-.95 7 7 0 0 0-2.376.206 6.93 6.93 0 0 0-4.22 3.227q-1.606 2.77-3.208 5.54l-4.47 7.712c-1.523 2.634-3.05 5.263-4.573 7.897q-.25.43-.5.865c-.232-.092-.46-.184-.692-.272-8.398-3.205-17.511-4.958-27.036-4.958q-.39-.001-.78.004A75.7 75.7 0 0 0 50.977 25q-1.317.46-2.608.968-.234-.404-.467-.806-2.286-3.95-4.573-7.897l-4.47-7.713a4385 4385 0 0 1-3.208-5.54A6.93 6.93 0 0 0 29.055.58a6.9 6.9 0 0 0-2.954.95 6.92 6.92 0 0 0-3.157 4.185 6.96 6.96 0 0 0 .703 5.27l3.208 5.54 4.47 7.713c1.523 2.634 3.05 5.263 4.573 7.897.01.022.025.044.036.066a76.3 76.3 0 0 0-13.527 10.711 76.5 76.5 0 0 0-8.322 9.808 75.4 75.4 0 0 0-5.51 8.995 75.7 75.7 0 0 0-7.546 22.597 76.038 76.038 0 0 0-.581 4.247h151a77 77 0 0 0-.434-3.327z"/>` +
  `<path fill="#202124" d="M115.225 67.663c3.022-2.012 3.461-6.668.981-10.4-2.48-3.73-6.939-5.123-9.96-3.11-3.021 2.012-3.46 6.668-.98 10.4 2.479 3.73 6.938 5.123 9.959 3.11M46.762 64.564c2.48-3.73 2.04-8.387-.98-10.4-3.022-2.012-7.481-.619-9.96 3.112s-2.041 8.387.98 10.4 7.48.62 9.96-3.112"/>` +
  `</svg>`;

// Both scripts are constants: nothing from a request is written into either. The query goes with the fragment, because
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
const SCORE_SCRIPT =
  `(function(){` +
  `var f=location.hash;` +
  STRIP_SCRIPT +
  `;` +
  `var m=/^#(dl_[A-Za-z0-9_-]{43})$/.exec(f),b=document.getElementById("${PAD_BUTTON_ID}"),o=document.getElementById("${APP_BUTTON_ID}");` +
  `if(m&&b){b.addEventListener("click",function(){location.replace("/score/"+m[1])});b.hidden=false}` +
  `if(m&&o){o.addEventListener("click",function(){location.assign("intent://"+location.host+"/app/score#"+m[1]+"#Intent;scheme=https;package=${APP_PACKAGE};end")});o.hidden=false}` +
  `})()`;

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
  `.droid{display:block;margin:0 auto 12px}` +
  `h1,.play,.open{font-family:"sz-display","Arial Narrow",sans-serif;text-transform:uppercase}` +
  `h1{margin:0 0 16px;font-size:25px;font-weight:500;line-height:1.1;letter-spacing:.02em}` +
  `.play{display:block;min-height:44px;padding:12px;border-radius:8px;background:#a3e635;color:#150b36;font-size:16px;font-weight:700;line-height:20px;letter-spacing:.04em;text-decoration:none}` +
  // Open in app is the primary way once it is shown, and Play then steps back to an outline (same 44px).
  `.open{display:block;width:100%;min-height:44px;margin:0 0 8px;padding:12px;border:0;border-radius:8px;background:#a3e635;color:#150b36;font-size:16px;font-weight:700;line-height:20px;letter-spacing:.04em;cursor:pointer}` +
  `.open:not([hidden])~.play{padding:10.5px;border:1.5px solid #4a378c;background:none;color:#f5f0e8}` +
  `.retry{margin:12px 0 0;color:#c9bfee;font-size:13px}` +
  `.credit{margin:24px 0 0;color:#9d93c7;font-size:10.5px;line-height:1.4}` +
  `.pad{display:block;width:100%;min-height:44px;margin:8px 0 0;padding:8px;border:0;background:none;color:#f5f0e8;font:inherit;font-size:13.5px;font-weight:600;text-decoration:underline;cursor:pointer}` +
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
  const copy = (key: string) => escape(t(dict, `openApp.fallback.${key}`));
  const title = copy("title");
  const score = kind === "score";
  // The browser's name is read here, not by the script: the script names nothing it does not have to.
  const appButton =
    score && openInAppEnabled() && isAndroidUa(request.headers.get("user-agent") ?? "")
      ? `<button type="button" class="open" id="${APP_BUTTON_ID}" data-testid="score-open-in-app" hidden>${escape(t(dict, "openApp.button"))}</button>\n`
      : "";
  const padButton = score
    ? `<button type="button" class="pad" id="${PAD_BUTTON_ID}" data-testid="score-in-browser" hidden>${copy("scoreInBrowser")}</button>\n`
    : "";
  const html = `<!DOCTYPE html>
<html lang="${locale}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>${title}</title>
<link rel="icon" href="data:,">
<style>${STYLE}</style>
</head>
<body>
<main>
<img class="brand" src="${LOGO_DATA_URI}" alt="Seazn Club" width="130" height="30">
<div class="box">
${DROID}
<h1>${title}</h1>
${appButton}<a class="play" data-testid="app-fallback-play" href="${PLAY_STORE_URL}" rel="noreferrer">${copy("play")}</a>
<p class="retry">${copy("retry")}</p>
</div>
${padButton}<p class="credit">${copy("androidCredit")}</p>
</main>
<script${nonce ? ` nonce="${escape(nonce)}"` : ""}>${score ? SCORE_SCRIPT : STRIP_SCRIPT}</script>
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
