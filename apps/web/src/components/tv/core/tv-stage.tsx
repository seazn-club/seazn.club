// The TV stage core (hall TV Task 4; the overlay's `core/overlay-core.tsx`, for a full-screen board): it owns what a design must not.
// The 16:9 frame the design is drawn into at any screen shape, the design's sheets, the choice of design by sport (`designFor`) and
// the feed's health marker. A design draws the frame it is handed, nothing more; Task 6 supplies the live feed behind it and Task 7
// mounts it on `/tv/{code}`.
//
// Hookless and not a `"use client"` module: it is client code only by being imported from the client island that owns the feed.
import type { ReactElement, ReactNode } from "react";
import "./design-sheets";
import "./tv-stage.css";
import { designFor } from "../designs";
import type { TvFrame, TvHealth, TvLabels } from "../designs/types";

/** The feed's health marker, in the caller's words: nothing while the feed is live, "reconnecting" while it is late, "offline" once it
 *  is gone. The stage's, never a design's, and shared by the court board and the wall (`wall-stage.tsx` draws it in its own header). */
export function HealthMarker({ health, labels }: { health: TvHealth; labels: Pick<TvLabels, "reconnecting" | "offline"> }): ReactElement | null {
  if (health === "live") return null;
  return (
    <div className="tv-health" data-testid="tv-health" data-health={health} role="status">
      <i className="tv-health-dot" aria-hidden="true" />
      <span>{health === "stale" ? labels.reconnecting : labels.offline}</span>
    </div>
  );
}

/** The screen-shaped box a TV draws into: black, 16:9 at any screen shape, the page's whole viewport. The court board and the wall both
 *  sit in this one frame. */
export function TvStageShell({ children }: { children: ReactNode }): ReactElement {
  return (
    <div className="tv-stage" data-testid="tv-stage">
      <div className="tv-stage-frame">{children}</div>
    </div>
  );
}

export function TvStage({ frame }: { frame: TvFrame }): ReactElement {
  const { Board } = designFor(frame.sportKey);
  return (
    <TvStageShell>
      <Board frame={frame} />
      <HealthMarker health={frame.health} labels={frame.labels} />
    </TvStageShell>
  );
}
