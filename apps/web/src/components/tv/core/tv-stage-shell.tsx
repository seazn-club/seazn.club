// The screen-shaped box every TV draws into, on its own so a screen that is not the court's (the slideshow channel) can sit in it
// without pulling the court stage's design table behind it. Hookless; its sheet is the stage's (`tv-stage.css`).
import type { ReactElement, ReactNode } from "react";
import "./tv-stage.css";

/** The screen-shaped box a TV draws into: black, 16:9 at any screen shape, the page's whole viewport. The court board, the wall and the
 *  channel all sit in this one frame. */
export function TvStageShell({ children }: { children: ReactNode }): ReactElement {
  return (
    <div className="tv-stage" data-testid="tv-stage">
      <div className="tv-stage-frame">{children}</div>
    </div>
  );
}
