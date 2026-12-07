// Groups 1-2 G4b/G5b — the TITLE BANNER (mock `.ttl`): the title sponsor at a MAJOR break, drawn by both group designs. One element tree, three
// stylesheet prefixes (`cg` for the clock-and-goal design, `st` for the set design, `ot` for the "other" design's carrom), so the designs read as one product and a fix lands
// once: the plate (the sponsor's logo, or its name's first letter), a caption "TITLE SPONSOR · HALF-TIME" (C12 — the tier and the break,
// ONE dictionary phrase, with the break's word as its own element), the sponsor's name large and apart (R23 fit, cricket's own `Fit`),
// and the short link. The CALLER decides that this IS a title banner (a title card at a major break) and what the caption says; this
// draws what it is handed. Hookless but for `Fit`, a child. Writes nothing, logs nothing.
import type { ReactNode } from "react";
import { sponsorShortLinkText } from "@/lib/sponsor-clicks";
import type { SponsorCard } from "@/lib/sponsor-plan";
import type { Phase } from "../../moment-queue";
import { Fit } from "../cricket/fit";

/** A logo-less sponsor gets its name's first letter on a plate — the same rule as `SponsorCardView`'s (which does not export it). */
const initialOf = (name: string): string => (Array.from(name.trim())[0] ?? "").toUpperCase();

export function TitleBanner({ prefix, card, caption, phase }: { prefix: "cg" | "st" | "ot"; card: SponsorCard; caption: string; phase: Phase }): ReactNode {
  const link = sponsorShortLinkText(card.shortCode);
  return (
    <div data-testid="ovl-sponsor-slot" data-slot="banner" data-look="title" className={`${prefix}-tb ${prefix}-tb--${phase}`}>
      <div data-testid="ovl-sponsor-card" data-style="banner" data-tier="title" data-phase={phase} className={`${prefix}-tb-card`}>
        {card.logoUrl ? (
          // A sponsor's logo URL is any https host the organiser uploaded to; decorative, the name beside it says who it is.
          // eslint-disable-next-line @next/next/no-img-element
          <img className={`${prefix}-tb-logo`} src={card.logoUrl} alt="" />
        ) : (
          <span className={`${prefix}-tb-mono`} aria-hidden="true">
            {initialOf(card.name)}
          </span>
        )}
        <div className={`${prefix}-tb-text`}>
          <small data-testid="ovl-sponsor-caption" className={`${prefix}-tb-caption`}>
            {caption}
          </small>
          <Fit className={`${prefix}-tb-name`} testId="ovl-sponsor-name">
            {card.name}
          </Fit>
          {link !== null ? (
            <span data-testid="ovl-sponsor-link" className={`${prefix}-tb-link`}>
              {link}
            </span>
          ) : null}
        </div>
      </div>
    </div>
  );
}
