// The TV stage core (hall TV Task 4; the overlay's `core/overlay-core.tsx`, for a full-screen board): it owns what a design must not.
// The 16:9 frame the design is drawn into at any screen shape, the design's sheets, the choice of design by sport (`designFor`) and
// the feed's health marker. A design draws the frame it is handed, nothing more; Task 6 supplies the live feed behind it and Task 7
// mounts it on `/tv/{code}`.
//
// Hookless and not a `"use client"` module: it is client code only by being imported from the client island that owns the feed.
import type { ReactElement } from "react";
import "./design-sheets";
import "./tv-stage.css";
import { designFor } from "../designs";
import type { TvFrame } from "../designs/types";
import { HealthMarker } from "./health-marker";
import { TvStageShell } from "./tv-stage-shell";

// The shell is its own module (the slideshow channel sits in it too); the wall's import of it from here is unchanged.
export { TvStageShell };

export function TvStage({ frame }: { frame: TvFrame }): ReactElement {
  const { Board } = designFor(frame.sportKey);
  return (
    <TvStageShell>
      <Board frame={frame} />
      <HealthMarker health={frame.health} labels={frame.labels} />
    </TvStageShell>
  );
}
