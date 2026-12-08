// The feed's health marker, drawn by every TV screen: the court board, the wall and the slideshow channel. A module of its own,
// so a screen that wants the marker takes it without the court stage and the designs and scoring QR behind that.
import type { ReactElement } from "react";
import type { TvHealth, TvLabels } from "../designs/types";
import "./health-marker.css";

/** In the caller's words: nothing while the feed is live, "reconnecting" while it is late, "offline" once it is gone. The
 *  screen's, never a design's. */
export function HealthMarker({ health, labels }: { health: TvHealth; labels: Pick<TvLabels, "reconnecting" | "offline"> }): ReactElement | null {
  if (health === "live") return null;
  return (
    <div className="tv-health" data-testid="tv-health" data-health={health} role="status">
      <i className="tv-health-dot" aria-hidden="true" />
      <span>{health === "stale" ? labels.reconnecting : labels.offline}</span>
    </div>
  );
}
