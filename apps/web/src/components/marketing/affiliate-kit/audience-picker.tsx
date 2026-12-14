"use client";

// "Who buys Seazn": four chips (a radio group: arrow keys move, one is always chosen) and the pitch that follows the choice. The same
// choice switches the three posts and the highlighted share image further down the page, through the kit's shared state.
import { useState } from "react";
import { AUDIENCES, type Audience } from "@/lib/affiliate-kit-audience";
import { interpolate } from "@/lib/i18n-runtime";
import { CheckIcon } from "./kit-icons";
import { shotStyle } from "./kit-static";
import { useKit } from "./kit-context";

export interface PitchCopy {
  title: string;
  who: string;
  points: string[];
  shot: { src: string; width: number; height: number; phone: boolean; alt: string; caption: string };
}

/** The id of the chip group, so "Change" beside the posts can send the affiliate back to the chosen chip. */
export const KIT_WHO_ID = "who";

export function AudiencePicker({
  legend,
  chipLabels,
  liveLabel,
}: {
  legend: string;
  chipLabels: Record<Audience, string>;
  /** Holds `{audience}`. */
  liveLabel: string;
}) {
  const { audience, setAudience } = useKit();
  // What a screen reader is told after the visitor CHANGES the audience. It is set only here, in the change handler: the saved audience
  // that comes back after hydration changes the page without anyone choosing, and must not be announced as if they had.
  const [live, setLive] = useState("");
  return (
    <>
      <fieldset className="ak-chips" data-testid="kit-audience-chips">
        <legend className="ak-vh">{legend}</legend>
        {AUDIENCES.map((aud) => (
          <label key={aud} className="ak-chip">
            <input
              type="radio"
              name="ak-audience"
              value={aud}
              checked={audience === aud}
              data-testid={`kit-audience-${aud}`}
              onChange={() => {
                setAudience(aud);
                setLive(interpolate(liveLabel, { audience: chipLabels[aud] }));
              }}
            />
            <span>{chipLabels[aud]}</span>
          </label>
        ))}
      </fieldset>
      <p className="ak-vh" role="status" aria-live="polite" data-testid="kit-who-live">
        {live}
      </p>
    </>
  );
}

export function AudiencePitch({ pitches }: { pitches: Record<Audience, PitchCopy> }) {
  const { audience } = useKit();
  const pitch = pitches[audience];
  return (
    <div className="ak-pitch" data-testid="kit-pitch" data-audience={audience}>
      <div>
        <h3 className="ak-h3" data-testid="kit-pitch-title">
          {pitch.title}
        </h3>
        <p className="ak-pitch-who">{pitch.who}</p>
        <ul className="ak-ticks">
          {pitch.points.map((point) => (
            <li key={point}>
              <CheckIcon />
              <span>{point}</span>
            </li>
          ))}
        </ul>
      </div>
      <figure className={pitch.shot.phone ? "ak-pitch-shot is-phone" : "ak-pitch-shot"}>
        {/* eslint-disable-next-line @next/next/no-img-element -- fixed, pre-sized product captures */}
        <img src={pitch.shot.src} width={pitch.shot.width} height={pitch.shot.height} style={pitch.shot.phone ? shotStyle(pitch.shot.width, pitch.shot.height) : undefined} alt={pitch.shot.alt} decoding="async" />
        <figcaption>{pitch.shot.caption}</figcaption>
      </figure>
    </div>
  );
}
