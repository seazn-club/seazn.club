// The scoring QR of a court board: the right-corner rail (spec §5.4; owner rulings 2026-12-06: it is the ONLY QR on any TV screen,
// there is no follow QR, and the wall never draws one). A design draws it only when `frame.qr.scoring` carries a URL, and only on a
// screen with a match to score (the callers' decision, `qrOf`); the core already refused a URL the read model does not offer.
//
// DRAWN, NOT FETCHED: a design is hookless and draws its frame whole, so the symbol is `lib/seazn-qr`'s own sync drawing
// (`seaznQrSvg`, the SAME encoder behind `renderSeaznQr`: error correction H, the app icon over a knocked-out square, owner ruling
// D7), inline in the page. Inline, so the icon loads by its public path; an `<img>` of an SVG may not fetch one, which is why
// `renderSeaznQr` embeds it as data. The symbol holds the link and the DOM does not: the secret is never text in the page, and the
// slot is blocked from the analytics replay (`ph-no-capture`, as every Seazn QR that paints a live secret is).
import type { ReactElement } from "react";
import { SEAZN_QR_LOGO_PATH, seaznQrSvg } from "@/lib/seazn-qr";
import type { TvLabels } from "../types";

/** The replay-blocking class every QR painting a live secret carries (`components/v2/seazn-qr-image.tsx` QR_NO_CAPTURE). */
const NO_CAPTURE = "ph-no-capture";

/** The symbol for `url`, or null when none can be drawn: the URL is empty or blank, is not a string at all (a frame is data and
 *  can be wrong at run time whatever its type says), or is more than a symbol holds. FAILS CLOSED: a design is hookless and has no
 *  error boundary of its own, so the encoder's throw must never leave here, or one bad link would blank a hall's screen. */
export function qrSymbolOf(url: unknown): string | null {
  if (typeof url !== "string" || url.trim() === "") return null;
  try {
    return seaznQrSvg(url, { logoHref: SEAZN_QR_LOGO_PATH });
  } catch {
    return null;
  }
}

/** The scoring QR rail, or nothing: `url` is `qrOf`'s answer (null when the screen has nothing to score or the link cannot be drawn), and this is the
 *  ONE place that turns a missing or undrawable link into an absent slot, so a caller mounts it unconditionally and cannot forget the gate. */
export function ScoringQr({ url, labels }: { url: string | null; labels: Pick<TvLabels, "scoreThisMatch" | "scoreThisMatchHint" | "qrAlt"> }): ReactElement | null {
  const symbol = qrSymbolOf(url);
  if (symbol === null) return null;
  return (
    <div data-testid="tv-qr" className={`tv-qr ${NO_CAPTURE}`}>
      <b className="tv-qr-title">{labels.scoreThisMatch}</b>
      <div
        data-testid="tv-qr-symbol"
        className="tv-qr-symbol"
        role="img"
        aria-label={labels.qrAlt}
        // The markup is `qrcode`'s module path plus a constant icon href: nothing of the link, nothing of the caller, is in it.
        dangerouslySetInnerHTML={{ __html: symbol }}
      />
      <span className="tv-qr-hint">{labels.scoreThisMatchHint}</span>
    </div>
  );
}
