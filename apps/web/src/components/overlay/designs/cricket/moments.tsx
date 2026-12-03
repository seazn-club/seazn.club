// Per-sport overlay T6a — the cricket moments (spec §6.3, mock v4 option A frames 2–4; the spike's animations as CSS):
// FOUR (the ball races to the rope), SIX (it arcs over and bursts), WICKET (stumps and bails fly, the out panel's two
// lines slide in — T6b: the batter and his figures, then the dismissal in words and the OUT tag), each a banner rising from the strip. Driven by the existing cricket rule (`lib/overlay-moments.ts`
// `ball`): the design reads the moment the queue put on air and draws it; it decides nothing about what airs.
//
// Transforms and opacity only (`cricket.css`). The FIRST beat carries the effect; the `.bis` beat (`doubleBeat`)
// re-enters on the banner alone. The banner is keyed by the moment's id, so the next moment mounts afresh and its effect
// plays from the start.
import type { CSSProperties, ReactNode } from "react";
import type { OverlayMoment } from "@/lib/overlay-moments";
import type { OverlayMsg } from "@/lib/overlay-model";
import { OVERLAY_MOMENT_FOLD_MS } from "../../moment-timing";
import type { OverlayFrame } from "../types";
import { Fit } from "./fit";
import { drawnName } from "../shared/names";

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

/** The dismissal in words, per the ENGINE's `CricketWicket.kind` (T6b; `cricket-strip.test.tsx` holds this table to the
 *  engine's own enum). A kind the engine grows and this table does not name draws no words — the OUT tag still airs. */
export const HOW_KEY: Readonly<Record<string, string>> = {
  bowled: "overlay.cricket.how.bowled",
  caught: "overlay.cricket.how.caught",
  lbw: "overlay.cricket.how.lbw",
  runout: "overlay.cricket.how.runout",
  stumped: "overlay.cricket.how.stumped",
  hitwicket: "overlay.cricket.how.hitwicket",
  retired: "overlay.cricket.how.retired",
  obstructed: "overlay.cricket.how.obstructed",
  timedout: "overlay.cricket.how.timedout",
  hitballtwice: "overlay.cricket.how.hitballtwice",
};

/** Line 2 of the out panel (T6b, the mock's "BOWLED · J. COLE"): the dismissal, then the bowler where the wire carries
 *  one — which it does only where the ENGINE credits him (`wicket.bowlerCredited`), so a run out reads "RUN OUT". The
 *  fielder rides beside a credited bowler only ("CAUGHT M. ROSS · B. J. COLE"). Nothing here decides who is credited. */
export function dismissalLine(out: NonNullable<OverlayMoment["out"]>, msg: OverlayMsg): string {
  if (!Object.hasOwn(HOW_KEY, out.how)) return "";
  const how = msg(HOW_KEY[out.how]!);
  if (out.bowler === undefined) return how;
  const bowler = drawnName(out.bowler);
  if (out.fielder === undefined) return msg("overlay.cricket.dismissal.withBowler", { how, bowler });
  return msg("overlay.cricket.dismissal.withFielder", { how, fielder: drawnName(out.fielder), bowler });
}

/** The out panel (mock v4 frame 4): line 1 the batter (R22) and his figures, line 2 the dismissal and the OUT tag. */
function OutPanel({ out, tag, msg }: { out: NonNullable<OverlayMoment["out"]>; tag: string; msg: OverlayMsg }): ReactNode {
  const batter = drawnName(out.batter);
  const how = dismissalLine(out, msg);
  return (
    <div data-testid="cricket-out" className="cx-out">
      <p className="cx-out-l1">
        {batter !== "" ? (
          <Fit className="cx-out-line" testId="cricket-out-batter">
            {batter}
          </Fit>
        ) : null}
        {out.runs !== undefined && out.balls !== undefined ? (
          <span data-testid="cricket-out-figures" className="cx-out-fig">{`${out.runs} (${out.balls})`}</span>
        ) : null}
      </p>
      <p className="cx-out-l2">
        {how !== "" ? (
          <Fit className="cx-out-how" testId="cricket-out-how">
            {how}
          </Fit>
        ) : null}
        <span data-testid="cricket-out-tag" className="cx-out-tag">
          {tag}
        </span>
      </p>
    </div>
  );
}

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
      {/* The mock's `.event` order — band, word, effect (T6a review m2): the knocked stump and the SIX ball paint OVER the
          band, never behind it; the out panel last, over the stumps. */}
      <div className="cx-ev-band" />
      <div data-testid="cricket-moment-word" className="cx-ev-word">
        {word}
      </div>
      {Effect !== null ? <Effect /> : null}
      {known === "wicket" && m.out !== undefined ? <OutPanel out={m.out} tag={m.headline} msg={msg} /> : null}
    </div>
  );
}
