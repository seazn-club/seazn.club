// Per-sport overlay T6b (slice 2) — what the four scene cards share: the plate they sit alone on, the context line, the two
// totals. Pure markup; `Fit` is the one child that measures.
//
// R20 + R53 (the phone is the primary host): a scene's card sits ALONE on its own plate. The wrapper (`.cx-scene`) is the
// core's card region (`--ovl-card-*`, trimmed to the floor above the strip's plate) and paints nothing; only the plate
// (`.cx-sn`, marked `data-cover="card"`) is painted, so on a host that keeps its camera (the phone, a browser source) the
// video shows everywhere the card is not. Any dimming is the plate's own fill — inside the card's box, never across the
// frame. The compositor's solid cover is the core's (`data-backdrop="solid"`), asserted from the frame, not drawn here.
import type { CSSProperties, ReactNode, Ref } from "react";
import type { OverlayModel, OverlaySide } from "@/lib/overlay-model";
import type { SceneCard } from "../../overlay-scene";
import { Fit } from "./fit";
import { wholeOversSub } from "./overs";

/** A side's tile colour when the model carries none (the legacy slate's pair, so the two cards read alike). */
const FALLBACK_TILE = ["#7f1d1d", "#115e59"] as const;
export const tileOf = (side: OverlaySide, index: 0 | 1): CSSProperties => ({ background: side.colour ?? FALLBACK_TILE[index] });

/** The engine's "181/6" line as the mock draws it, "181-6"; anything else (a dash, a two-innings line) as it came. */
export const dashed = (big: string): string => (/^\d+\/\d+$/.test(big) ? big.replace("/", "-") : big);

/** The competition and stage names the page passed in, joined; an optional lead word first. "" when there is nothing. */
export function metaOf(model: OverlayModel, lead?: string): string {
  return [lead, model.slateMeta?.competition, model.slateMeta?.stage].filter((p): p is string => p !== undefined && p.trim() !== "").join(" · ");
}

/** The card's plate, alone in the region the core laid out. `after` draws beside the plate inside the wrapper (the result
 *  ladder's hidden probes: outside the plate, so the plate's own fit is never measured against them). */
export function ScenePlate({
  kind,
  plateRef,
  after,
  children,
}: {
  kind: SceneCard;
  plateRef?: Ref<HTMLDivElement>;
  after?: ReactNode;
  children: ReactNode;
}): ReactNode {
  return (
    <div data-testid="cricket-scene" data-scene-card={kind} className="cx-scene">
      <div data-testid="cricket-scene-card" data-cover="card" className={`cx-sn cx-sn--${kind}`} ref={plateRef}>
        {children}
      </div>
      {after}
    </div>
  );
}

/** The line above everything: competition · stage (a FIT line; nothing is drawn when there is no text). */
export function SceneCtx({ text }: { text: string }): ReactNode {
  if (text === "") return null;
  return (
    <Fit className="cx-sn-ctx" testId="cricket-scene-context">
      {text}
    </Fit>
  );
}

/** The accent word over a headline (a status word, STREAM ENDED). */
export function SceneKicker({ children }: { children: ReactNode }): ReactNode {
  return (
    <small data-testid="cricket-scene-kicker" className="cx-sn-kicker">
      {children}
    </small>
  );
}

/**
 * The two totals, side by side: each side's code tile and its score as the engine reports it. `markWinner` is the caller's
 * ruling, not the model's `led` alone: a Stream ended card never names a winner, and a void match has none.
 */
export function ScoreBoxes({ model, markWinner }: { model: OverlayModel; markWinner: boolean }): ReactNode {
  return (
    <div className="cx-sn-scores">
      {model.sides.map((side, i) => (
        <div key={i} data-testid="cricket-scene-score-box" data-side={i} data-led={markWinner && side.led ? "true" : "false"} className="cx-sn-box">
          <div className="cx-sn-tile" style={tileOf(side, i as 0 | 1)}>
            <span data-testid="cricket-scene-code" className="cx-sn-code">
              {side.short}
            </span>
          </div>
          <Fit className="cx-sn-fig" testId="cricket-scene-figure">
            <b data-testid="cricket-scene-score">{dashed(side.big)}</b>
            {side.sub === undefined ? null : <span data-testid="cricket-scene-overs">{wholeOversSub(side.sub)}</span>}
          </Fit>
        </div>
      ))}
    </div>
  );
}
