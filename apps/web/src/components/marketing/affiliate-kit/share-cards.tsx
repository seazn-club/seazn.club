"use client";

// The four share images, one per audience. The one that matches the chosen audience moves to the front and says so.
import { AUDIENCES, type Audience } from "@/lib/affiliate-kit-audience";
import { DownloadIcon } from "./kit-icons";
import { useKit } from "./kit-context";

export interface ShareCopy {
  /** The full-size PNG: what the download link gives. */
  src: string;
  /** The small WebP the card shows. */
  thumb: { src: string; width: number; height: number };
  alt: string;
  label: string;
}

export function ShareCards({
  cards,
  matchLabel,
  downloadLabel,
}: {
  cards: Record<Audience, ShareCopy>;
  matchLabel: string;
  downloadLabel: string;
}) {
  const { audience } = useKit();
  return (
    <div className="ak-shares" data-testid="kit-shares">
      {AUDIENCES.map((aud) => {
        const card = cards[aud];
        const match = aud === audience;
        return (
          <div className={match ? "ak-share-card is-match" : "ak-share-card"} key={aud} data-share={aud} data-match={match ? "true" : "false"}>
            {/* eslint-disable-next-line @next/next/no-img-element -- fixed, pre-sized share thumbnails; the link below downloads the full PNG */}
            <img src={card.thumb.src} width={card.thumb.width} height={card.thumb.height} loading="lazy" decoding="async" alt={card.alt} />
            {match ? <span className="ak-match">{matchLabel}</span> : null}
            <p>{card.label}</p>
            <a className="ak-dl" href={card.src} download>
              <DownloadIcon />
              {downloadLabel}
            </a>
          </div>
        );
      })}
    </div>
  );
}
