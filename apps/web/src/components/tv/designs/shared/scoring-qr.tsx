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

export function ScoringQr({ url, labels }: { url: string; labels: Pick<TvLabels, "scoreThisMatch" | "scoreThisMatchHint" | "qrAlt"> }): ReactElement {
  return (
    <div data-testid="tv-qr" className={`tv-qr ${NO_CAPTURE}`}>
      <b className="tv-qr-title">{labels.scoreThisMatch}</b>
      <div
        data-testid="tv-qr-symbol"
        className="tv-qr-symbol"
        role="img"
        aria-label={labels.qrAlt}
        // The markup is `qrcode`'s module path plus a constant icon href: nothing of the link, nothing of the caller, is in it.
        dangerouslySetInnerHTML={{ __html: seaznQrSvg(url, { logoHref: SEAZN_QR_LOGO_PATH }) }}
      />
      <span className="tv-qr-hint">{labels.scoreThisMatchHint}</span>
    </div>
  );
}
