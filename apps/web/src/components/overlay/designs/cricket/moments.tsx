// Per-sport overlay T6a — the cricket moments (spec §6.3, mock v4 option A frames 2–4; the spike's animations as CSS):
// FOUR (the ball races to the rope), SIX (it arcs over and bursts), WICKET (stumps and bails fly, the out batter's line
// slides in), each a banner rising from the strip. Driven by the existing cricket rule (`lib/overlay-moments.ts`
// `ball`): the design reads the moment the queue put on air and draws it; it decides nothing about what airs.
//
// Transforms and opacity only (`cricket.css`). The FIRST beat carries the effect; the `.bis` beat (`doubleBeat`)
// re-enters on the banner alone. The banner is keyed by the moment's id, so the next moment mounts afresh and its effect
// plays from the start.
import type { CSSProperties, ReactNode } from "react";
import { OVERLAY_MOMENT_FOLD_MS } from "../../moment-timing";
import type { OverlayFrame } from "../types";
import { Fit } from "./fit";

/** The banner's word per cricket moment kind — the dictionary's (spec §6.9: FOUR, SIX, WICKET). */
const WORD_KEY = {
  four: "overlay.moment.four",
  six: "overlay.moment.six",
  wicket: "overlay.moment.wicket",
} as const;
type Known = keyof typeof WORD_KEY;

const BIS = ".bis";
const SPARKS = 14;

function FourFx(): ReactNode {
  return (
    <div className="cx-fx" aria-hidden="true">
      <div className="cx-rope" />
      <div className="cx-racer">
        <div className="cx-trail" />
        <div className="cx-ball" />
      </div>
    </div>
  );
}

function SixFx(): ReactNode {
  return (
    <div className="cx-fx" aria-hidden="true">
      <div className="cx-flight">
        <div className="cx-rise">
          <div className="cx-ball" />
        </div>
      </div>
      <div className="cx-burst">
        <div className="cx-ring" />
        {Array.from({ length: SPARKS }, (_, i) => (
          <div
            key={i}
            className={`cx-spark${i % 2 === 1 ? " cx-spark--alt" : ""}`}
            style={{ "--turn": `${(360 / SPARKS) * i}deg` } as CSSProperties}
          />
        ))}
      </div>
    </div>
  );
}

function WicketFx(): ReactNode {
  return (
    <div className="cx-fx" aria-hidden="true">
      <div className="cx-wk">
        <div className="cx-stump cx-stump--1" />
        <div className="cx-stump cx-stump--2" />
        <div className="cx-stump cx-stump--3" />
        <div className="cx-bail cx-bail--1" />
        <div className="cx-bail cx-bail--2" />
        <div className="cx-bowled">
          <div className="cx-ball" />
        </div>
      </div>
    </div>
  );
}

const FX: Record<Known, () => ReactNode> = { four: FourFx, six: SixFx, wicket: WicketFx };

export function CricketMoment({ frame }: { frame: OverlayFrame }): ReactNode {
  const { onAir, phase, msg } = frame;
  if (onAir?.kind !== "moment") return null;
  const m = onAir.moment;
  const bis = m.kind.endsWith(BIS);
  const base = bis ? m.kind.slice(0, -BIS.length) : m.kind;
  const known: Known | null = Object.hasOwn(WORD_KEY, base) ? (base as Known) : null;
  // A kind this table does not name (a rule the engine grows) still airs, on the rule's own headline: losing the moment
  // would be worse than losing its effect.
  const word = known === null ? m.headline : msg(WORD_KEY[known]);
  const look = known ?? "other";
  const Effect = known === null || bis ? null : FX[known];
  return (
    <div
      key={`${m.seq}:${m.kind}`}
      data-testid="cricket-moment"
      data-kind={look}
      data-beat={bis ? "2" : "1"}
      data-moment={`${m.seq}:${m.kind}`}
      className={`cx-event cx-event--${look} cx-phase-${phase}`}
      // The fold's length crosses into CSS from `moment-timing.ts`, so the paint and the queue agree on it.
      style={{ "--cx-fold": `${OVERLAY_MOMENT_FOLD_MS}ms` } as CSSProperties}
    >
      {Effect !== null ? <Effect /> : null}
      <div className="cx-ev-band" />
      <div data-testid="cricket-moment-word" className="cx-ev-word">
        {word}
      </div>
      {known === "wicket" && m.line !== undefined ? (
        <div data-testid="cricket-out" className="cx-out">
          <p>
            <Fit className="cx-out-line" testId="cricket-out-line">
              {m.line}
            </Fit>
            <span data-testid="cricket-out-tag" className="cx-out-tag">
              {m.headline}
            </span>
          </p>
        </div>
      ) : null}
    </div>
  );
}
